// server/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import crypto from "crypto";

dotenv.config();

// ✅ Node 18+ required (global fetch). On Render set NODE_VERSION=18 to be safe.

const PORT = Number(process.env.PORT || 8787);

// ✅ รองรับหลาย origin (comma-separated)
// ตัวอย่างบน Render:
// CORS_ORIGIN=https://your-admin.vercel.app,https://your-presenter.vercel.app,http://localhost:5173
const CORS_ORIGIN = (process.env.CORS_ORIGIN || "http://localhost:5173").trim();
const ALLOWED_ORIGINS = CORS_ORIGIN.split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const SHEET_ID = process.env.SHEET_ID;
const SHEET_PARTICIPANTS = process.env.SHEET_PARTICIPANTS || "Participants";
const SHEET_PRIZES = process.env.SHEET_PRIZES || "Prizes";
const SHEET_WINNERS = process.env.SHEET_WINNERS || "winners_log";
const WRITE_WEBAPP_URL = (process.env.WRITE_WEBAPP_URL || "").trim();
const RNG_SALT = (process.env.RNG_SALT || "").trim();

if (!SHEET_ID) {
  console.error("Missing SHEET_ID in .env");
  process.exit(1);
}

const app = express();

// ✅ CORS แบบ robust: allow multiple origins + allow no-origin (server-to-server)
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: false,
  })
);
app.use(express.json({ limit: "1mb" }));

function nowISO() {
  return new Date().toISOString();
}

const FETCH_TIMEOUT_MS = 8_000;

// ---- GViz fetch (public read) ----
async function fetchGViz(sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    SHEET_ID
  )}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;

  // never wait on Google forever: a stuck request must not hold up a draw
  const res = await fetch(url, {
    headers: { "User-Agent": "led-lucky-draw-server" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GViz HTTP ${res.status} for sheet=${sheetName}`);

  const txt = await res.text();
  const m = txt.match(/setResponse\((.*)\);?\s*$/s);
  if (!m) throw new Error("Invalid GViz response");
  return JSON.parse(m[1]);
}

function gvizToRows(gvizJson) {
  const table = gvizJson?.table;
  const cols = (table?.cols || []).map((c) => (c?.label || c?.id || "").trim());
  const rows = (table?.rows || []).map((r) => {
    const obj = {};
    (r.c || []).forEach((cell, i) => {
      const key = cols[i] || `col_${i}`;
      const v = cell?.v ?? "";
      obj[key] = v;
    });
    return obj;
  });
  return { columns: cols, rows };
}

// Simple in-memory cache
const cache = {
  participants: { at: 0, data: null },
  prizes: { at: 0, data: null },
  winners: { at: 0, data: null },
};
const CACHE_MS = 10_000;

// One request per sheet at a time, however many callers ask for it.
const inflight = {};
function loadFresh(kind, loader) {
  if (!inflight[kind]) {
    inflight[kind] = loader()
      .then((data) => {
        cache[kind] = { at: Date.now(), data };
        return data;
      })
      .finally(() => {
        inflight[kind] = null;
      });
  }
  return inflight[kind];
}

// Stale-while-revalidate: once a sheet has loaded, callers get the copy in memory straight away and a refresh
// runs in the background when it is older than CACHE_MS. Only the very first load is waited for. This is what
// keeps STOP instant: it never waits on Google.
async function getCached(kind, loader) {
  const c = cache[kind];
  if (c.data) {
    if (Date.now() - c.at >= CACHE_MS) {
      loadFresh(kind, loader).catch((e) => console.warn(`[cache] refresh ${kind} failed:`, e?.message || e));
    }
    return c.data;
  }
  return loadFresh(kind, loader);
}

const loaders = {
  participants: async () => gvizToRows(await fetchGViz(SHEET_PARTICIPANTS)),
  prizes: async () => gvizToRows(await fetchGViz(SHEET_PRIZES)),
  winners: async () => gvizToRows(await fetchGViz(SHEET_WINNERS)),
};

/** Fetch the sheets again in the background (not waited for). */
function warm(...kinds) {
  for (const k of kinds) {
    loadFresh(k, loaders[k]).catch((e) => console.warn(`[cache] warm ${k} failed:`, e?.message || e));
  }
}

// ---- Optional write-back via Apps Script Web App ----
async function writeBack(action, payload) {
  if (!WRITE_WEBAPP_URL) return { ok: false, reason: "WRITE_WEBAPP_URL not set" };

  const url = `${WRITE_WEBAPP_URL}?action=${encodeURIComponent(action)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, json };
  return { ok: true, json };
}

// Winner rows go to the sheet one at a time, in order, in the background, retried if Google is slow or down.
// The draw itself never waits for this: the winner is already on screen and remembered in memory.
const writeQueue = [];
let writing = false;
function queueWrite(action, payload) {
  if (!WRITE_WEBAPP_URL) return;
  writeQueue.push({ action, payload, tries: 0 });
  drainWrites();
}
async function drainWrites() {
  if (writing) return;
  writing = true;
  try {
    while (writeQueue.length) {
      const job = writeQueue[0];
      let ok = false;
      try {
        ok = (await writeBack(job.action, job.payload)).ok;
      } catch (e) {
        console.warn("[write] failed:", e?.message || e);
      }
      if (ok || ++job.tries >= 5) {
        if (!ok) console.error("[write] gave up after 5 tries:", JSON.stringify(job.payload));
        writeQueue.shift();
        if (ok) warm("winners");
      } else {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** job.tries));
      }
    }
  } finally {
    writing = false;
  }
}

// ---- API endpoints ----
app.get("/api/health", (req, res) => res.json({ ok: true, now: nowISO() }));

app.get("/api/sheets/participants", async (req, res) => {
  try {
    const data = await getCached("participants", loaders.participants);
    res.json({ ok: true, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

app.get("/api/sheets/prizes", async (req, res) => {
  try {
    const data = await getCached("prizes", loaders.prizes);
    res.json({ ok: true, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

app.get("/api/sheets/winners", async (req, res) => {
  try {
    const data = await getCached("winners", loaders.winners);
    res.json({ ok: true, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
});

app.post("/api/write/add-prize", async (req, res) => {
  const body = req.body || {};
  const out = await writeBack("add_prize", body);
  res.status(out.ok ? 200 : 400).json(out);
});

app.post("/api/write/append-winner", async (req, res) => {
  const body = req.body || {};
  const out = await writeBack("append_winner", body);
  res.status(out.ok ? 200 : 400).json(out);
});

// ---- Realtime State + Winner Selection ----
const state = {
  mode: "exclude", // exclude | repeat
  prize: null,
  spinning: false,
  countdown: 3,
  lastWinner: null,

  // ✅ ติดตามผู้ชนะแยกตามรางวัล (prizeId → Winner[]) รองรับ qty > 1
  prizeWinners: {},

  // ✅ UI flags for Presenter preview
  ui: {
    showPrizePreview: false,
    selectedPrizeIndex: undefined,
    previewHint: "",
  },
};

// "idle" → START → "spinning" → STOP → "stopping" → "idle". Commands that don't fit the phase are ignored.
let spinPhase = "idle";

function sendState(ws) {
  try {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "STATE", payload: state }));
  } catch {}
}

function broadcast(wss, msg) {
  const s = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(s);
  }
}

function pickRandomInt(maxExclusive) {
  const b = crypto.randomBytes(4).readUInt32BE(0);
  return b % maxExclusive;
}

function normalizeKey(v) {
  return String(v ?? "").trim().toLowerCase();
}

// ✅ helper: รองรับ winners sheet ที่ตั้งชื่อคอลัมน์ไม่เหมือนกัน
function firstKey(obj, keys) {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  return "";
}

async function computeWinner({ mapping, prizeId }) {
  const p = await getCached("participants", loaders.participants);
  // the winners sheet is a backup for exclusion; if it can't be read right now, the in-memory list still applies
  const winnerSheet = await getCached("winners", loaders.winners).catch(() => ({ rows: [] }));

  const idKey = mapping?.idKey || "id";
  const nameKey = mapping?.nameKey || "name";
  const teamKey = mapping?.teamKey || "";
  const deptKey = mapping?.deptKey || "";
  const eligibleKey = mapping?.eligibleKey || "";

  // ✅ แยก set ระหว่าง id และ name ป้องกันการ cross-match ผิดพลาด
  const excludedIds   = new Set(); // เก็บ participant_id ที่ได้รางวัลไปแล้ว
  const excludedNames = new Set(); // เก็บ name ที่ได้รางวัลไปแล้ว

  // 1) จากชีต winners_log (persistent — รองรับ server restart)
  (winnerSheet.rows || []).forEach((row) => {
    const pid  = normalizeKey(firstKey(row, ["participant_id", "participantId", idKey]));
    const nm   = normalizeKey(firstKey(row, ["name", nameKey]));
    if (pid) excludedIds.add(pid);
    if (nm)  excludedNames.add(nm);
  });

  // 2) จาก in-memory prizeWinners ทุกรางวัล (เร็ว ไม่ต้องรอ sheet sync)
  Object.values(state.prizeWinners).forEach((prizeWinnerList) => {
    prizeWinnerList.forEach((winner) => {
      const pid = normalizeKey(winner.participant_id || "");
      const nm  = normalizeKey(winner.name || "");
      if (pid) excludedIds.add(pid);
      if (nm)  excludedNames.add(nm);
    });
  });

  const eligible = (p.rows || []).filter((r) => {
    const idv   = normalizeKey(r[idKey]);
    const namev = normalizeKey(r[nameKey]);
    if (!idv && !namev) return false;

    // ✅ ตัดออกทันที ถ้า id หรือ name ตรงกับคนที่เคยได้รางวัลแล้ว (ทุกรางวัล)
    if (idv   && excludedIds.has(idv))     return false;
    if (namev && excludedNames.has(namev)) return false;

    if (eligibleKey && r[eligibleKey] !== "" && r[eligibleKey] !== null && r[eligibleKey] !== undefined) {
      const ev = normalizeKey(r[eligibleKey]);
      const truthy = ["true", "1", "yes", "y", "ok", "ผ่าน", "มีสิทธิ์", "eligible"];
      const falsy  = ["false", "0", "no", "n", "x", "ไม่ผ่าน", "ไม่มีสิทธิ์", "ineligible"];
      if (falsy.includes(ev))  return false;
      if (truthy.includes(ev)) return true;
    }

    return true;
  });

  if (!eligible.length) return null;

  const idx = pickRandomInt(eligible.length);
  const row = eligible[idx];

  const winner = {
    participant_id: row[idKey] ?? "",
    name: row[nameKey] ?? "",
    team: teamKey ? row[teamKey] ?? "" : "",
    department: deptKey ? row[deptKey] ?? "" : "",
    raw: row,
  };

  if (!String(winner.participant_id || "").trim()) winner.participant_id = winner.name;

  // Optional deterministic-ish salt mode
  if (RNG_SALT) {
    const h = crypto
      .createHash("sha256")
      .update(JSON.stringify({ eligible, salt: RNG_SALT, t: Date.now() }))
      .digest("hex");
    const n = parseInt(h.slice(0, 8), 16);
    const j = n % eligible.length;
    const r2 = eligible[j];

    winner.participant_id = r2[idKey] ?? (r2[nameKey] ?? "");
    winner.name = r2[nameKey] ?? "";
    winner.team = teamKey ? r2[teamKey] ?? "" : "";
    winner.department = deptKey ? r2[deptKey] ?? "" : "";
    winner.raw = r2;
  }

  return winner;
}

// ---- Start HTTP + WS ----
const server = app.listen(PORT, () => {
  console.log(`[server] listening on :${PORT}`);
  console.log(`[server] ALLOWED_ORIGINS=${ALLOWED_ORIGINS.join(",") || "(none)"}`);
  console.log(`[server] SHEET_ID=${SHEET_ID}`);
  console.log(`[server] WRITE_WEBAPP_URL=${WRITE_WEBAPP_URL ? "set" : "(not set)"} (optional)`);
  // load the sheets now, so the first draw doesn't wait for them
  warm("participants", "prizes", "winners");
});

process.on("unhandledRejection", (e) => console.error("[server] unhandled rejection:", e));

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  // ✅ IMPORTANT: ให้ client รู้ว่าเชื่อมแล้ว (กันปุ่ม disabled ถ้าฝั่ง client รอ CONNECTED)
  ws.send(JSON.stringify({ type: "CONNECTED", payload: { t: Date.now() } }));

  // ส่ง state ปัจจุบันให้ทันที
  ws.send(JSON.stringify({ type: "STATE", payload: state }));

  ws.on("message", (buf) => {
    handleMessage(ws, buf).catch((e) => {
      // a bad message or a bug must never leave the draw stuck
      console.error("[ws] handler error:", e?.stack || e);
      if (spinPhase === "stopping") {
        spinPhase = "idle";
        state.spinning = false;
        broadcast(wss, { type: "STATE", payload: state });
      } else sendState(ws);
    });
  });

  async function handleMessage(ws, buf) {
    let msg;
    try {
      msg = JSON.parse(String(buf || ""));
    } catch {
      return;
    }
    const { type, payload } = msg || {};

    if (type === "PING") {
      ws.send(JSON.stringify({ type: "PONG", payload: { t: Date.now() } }));
      return;
    }

    if (type === "SET_MODE") {
      state.mode = payload?.mode === "repeat" ? "repeat" : "exclude";
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }

    if (type === "SET_PRIZE") {
      // the prize can't change under a draw in progress: the winner would be filed under the wrong prize
      if (spinPhase !== "idle") {
        sendState(ws);
        return;
      }
      state.prize = payload?.prize || null;
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }

    // ✅ SET_UI (Presenter Preview)
    if (type === "SET_UI") {
      const ui = payload?.ui || {};
      state.ui = {
        ...state.ui,
        ...ui,
      };
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }

    if (type === "START_SPIN") {
      // one draw at a time: a second START (double click, two admins) just gets the current state back
      if (spinPhase !== "idle") {
        sendState(ws);
        return;
      }
      const prizeId = String(state.prize?.prize_id ?? state.prize?.id ?? "").trim();
      const qty = Math.max(1, parseInt(String(state.prize?.qty ?? "1"), 10) || 1);
      if (!prizeId || (state.prizeWinners[prizeId]?.length || 0) >= qty) {
        sendState(ws);
        return;
      }
      spinPhase = "spinning";

      // ปิด preview กันบังจอ Presenter
      state.ui = { ...state.ui, showPrizePreview: false };
      state.spinning = true;
      state.lastWinner = null;
      broadcast(wss, { type: "STARTED", payload: { ...state } });

      // fetch the newest participants and winners while the ball spins, so STOP can pick from memory at once
      warm("participants", "winners");
      return;
    }

    if (type === "STOP_SPIN") {
      // only a spinning draw can stop, and only once: a double click can't pick two winners
      if (spinPhase !== "spinning") {
        sendState(ws);
        return;
      }
      spinPhase = "stopping";

      const mapping = payload?.mapping || {};
      const prizeId = String(state.prize?.prize_id ?? state.prize?.id ?? "").trim();
      let winner = null;
      try {
        winner = await computeWinner({ mapping, prizeId });
      } catch (e) {
        // no data at all (first load failed): stop cleanly with no winner rather than spin forever
        console.error("[draw] could not pick a winner:", e?.message || e);
      }

      state.spinning = false;
      state.lastWinner = winner;

      // ✅ บันทึกผู้ชนะในรายรางวัล (รองรับ qty > 1)
      if (winner && prizeId) {
        if (!state.prizeWinners[prizeId]) state.prizeWinners[prizeId] = [];
        state.prizeWinners[prizeId].push(winner);
      }
      spinPhase = "idle";

      // แจ้ง client ทันที
      broadcast(wss, { type: "STOPPING", payload: { ...state, winner } });

      // เขียน log ลงชีต (ถ้าตั้ง WRITE_WEBAPP_URL) — in the background, never holding up the next draw
      if (winner && state.prize) {
        queueWrite("append_winner", {
          row: {
            ts: nowISO(),
            prize_id: state.prize.prize_id ?? state.prize.id ?? "",
            prize_name: state.prize.prize_name ?? state.prize.name ?? "",
            participant_id: winner.participant_id ?? "",
            name: winner.name ?? "",
            mode: state.mode,
            operator: payload?.operator || "",
          },
        });
      }
      return;
    }

    // ✅ ลบผู้ชนะรายคนออกจากรางวัล (ไม่ล้างทั้งหมด)
    if (type === "REMOVE_WINNER") {
      const prizeId = String(payload?.prizeId ?? "").trim();
      const idx = Number(payload?.idx ?? -1);
      if (prizeId && state.prizeWinners[prizeId] && idx >= 0 && idx < state.prizeWinners[prizeId].length) {
        state.prizeWinners[prizeId].splice(idx, 1);
        if (state.prizeWinners[prizeId].length === 0) {
          delete state.prizeWinners[prizeId];
        }
      }
      state.spinning = false;
      state.lastWinner = null;
      if (spinPhase === "spinning") spinPhase = "idle";
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }

    // ✅ รีเซ็ตเฉพาะรางวัลที่เลือก (ไม่ล้างทั้งหมด)
    if (type === "RESET_PRIZE") {
      const prizeId = String(payload?.prizeId ?? "").trim();
      if (prizeId) {
        delete state.prizeWinners[prizeId];
      }
      state.spinning = false;
      state.lastWinner = null;
      if (spinPhase === "spinning") spinPhase = "idle";
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }

    if (type === "RESET") {
      state.spinning = false;
      state.lastWinner = null;
      state.prizeWinners = {}; // ล้างผู้ชนะทั้งหมด
      if (spinPhase === "spinning") spinPhase = "idle";
      state.ui = { ...state.ui, showPrizePreview: false, previewHint: "" };
      broadcast(wss, { type: "STATE", payload: state });
      return;
    }
  }

  // ✅ optional: ส่ง DISCONNECTED ให้ client (ถ้าฝั่ง client ต้องการ)
  ws.on("close", () => {
    // หมายเหตุ: broadcast DISCONNECTED ให้ทุกคนอาจไม่จำเป็น
    // แต่ถ้าต้องการให้ client ที่หลุดรู้เอง ฝั่ง client มัก handle จาก socket close อยู่แล้ว
  });
});