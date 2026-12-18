// server/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { WebSocketServer } from "ws";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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
// The registration site's export link (it carries a key: keep it in .env / Render, never in the client).
// When set, the people in the draw come from there instead of the Participants tab.
const PARTICIPANTS_URL = (process.env.PARTICIPANTS_URL || "").trim();
// The private sheet (extras/winners-store.gs) that holds winners and prizes. When set, the old public sheet isn't used.
const STORE_URL = (process.env.STORE_URL || "").trim();
const STORE_KEY = (process.env.STORE_KEY || "").trim();
// Only winners logged from this day on count as "already won": earlier rows belong to a past event.
const WINNERS_SINCE = Date.parse(process.env.WINNERS_SINCE || "2026-12-01");
const WRITE_WEBAPP_URL = (process.env.WRITE_WEBAPP_URL || "").trim();
const RNG_SALT = (process.env.RNG_SALT || "").trim();
// Employee codes that may never win. More can be added in .env as EXCLUDE_IDS, comma separated.
const BARRED_IDS = [
  // left the company, Dec 2026
  "68000050", "69000103", "69000086", "69000285", "67000131", "69000001",
];
const EXCLUDE_IDS = new Set(
  [...BARRED_IDS, ...(process.env.EXCLUDE_IDS || "").split(",")].map((s) => s.trim().toLowerCase()).filter(Boolean)
);

if (!SHEET_ID && !STORE_URL) {
  console.error("Missing SHEET_ID (or STORE_URL) in .env");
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

// ---- Registration site (people who checked in and may win) ----
const FEED_COLUMNS = ["id", "name", "team", "department", "eligible"];
async function fetchRegistered() {
  const res = await fetch(PARTICIPANTS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`registration HTTP ${res.status}`);
  const json = await res.json();
  if (!json?.ok || !Array.isArray(json.items)) throw new Error("registration: unexpected response");
  // same columns as the Participants tab, so everything downstream works the same for both
  const rows = json.items.map((p) => ({
    id: String(p.emp_code || (p.reg_no ? `REG-${p.reg_no}` : "")).trim(),
    name: String(p.name || "").trim(),
    team: String(p.team || "").trim(),
    department: "",
    eligible: p.in_draw ?? true,
  }));
  return { columns: FEED_COLUMNS, rows };
}

// ---- Private sheet ----
async function store(action, payload = {}) {
  const res = await fetch(STORE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, action, key: STORE_KEY }),
    signal: AbortSignal.timeout(30_000), // Apps Script can take a while to wake up; nothing on screen waits for it
  });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw new Error(`private sheet: ${json?.error || `HTTP ${res.status}`}`);
  return json;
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
  participants: async () =>
    PARTICIPANTS_URL ? fetchRegistered() : gvizToRows(await fetchGViz(SHEET_PARTICIPANTS)),
  prizes: async () => {
    if (!STORE_URL) return gvizToRows(await fetchGViz(SHEET_PRIZES));
    const rows = (await store("read")).prizes;
    return { columns: Object.keys(rows[0] || {}), rows };
  },
  // with the private sheet, state.prizeWinners already holds every winner of this event
  winners: async () => (STORE_URL ? { columns: [], rows: [] } : gvizToRows(await fetchGViz(SHEET_WINNERS))),
};

/** Fetch the sheets again in the background (not waited for). */
function warm(...kinds) {
  for (const k of kinds) {
    loadFresh(k, loaders[k]).catch((e) => console.warn(`[cache] warm ${k} failed:`, e?.message || e));
  }
}

// ---- Optional write-back via Apps Script Web App ----
async function writeBack(action, payload) {
  if (STORE_URL) {
    if (action !== "add_prize") return { ok: false, reason: "winners are saved by the draw itself" };
    try {
      await store("add_prize", { row: payload?.row });
      await loadFresh("prizes", loaders.prizes);
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }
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
  if (STORE_URL || !WRITE_WEBAPP_URL) return;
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

// how many people are left to draw from, so Admin can warn before START
app.get("/api/draw-status", async (req, res) => {
  try {
    const { total, eligible } = await eligiblePeople({ eligibleKey: "eligible" });
    res.json({ ok: true, total, left: eligible.length });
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
    // sound on the LED wall, controlled from /admin
    soundOn: true,
    volume: 1,
    // a break between draws: only the globe turning slowly on the wall; ends with START or a prize card.
    // The server starts in it, so opening or reloading the wall (or a restart mid-event) never gives a prize away
    intermission: true,
    // the prize whose card the audience has seen: a draw only starts for that prize
    shownPrizeId: "",
    // the winners of this prize, all on one screen for the group photo ("" = not showing)
    summaryPrizeId: "",
  },
};

// Winners are also kept in a file, so a restart doesn't put people who already won back in the draw.
// (On Render's disk this survives a crash, not a redeploy or sleep: winners_log covers those, via WRITE_WEBAPP_URL.)
const WINNERS_FILE =
  process.env.WINNERS_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "winners.json");
let savedWinners = "{}";
try {
  savedWinners = fs.readFileSync(WINNERS_FILE, "utf8");
  state.prizeWinners = JSON.parse(savedWinners);
} catch (e) {
  if (e.code !== "ENOENT") console.error("[winners] could not read the saved winners:", e.message);
}
function saveWinners() {
  const now = JSON.stringify(state.prizeWinners);
  if (now === savedWinners) return;
  try {
    fs.mkdirSync(path.dirname(WINNERS_FILE), { recursive: true });
    fs.writeFileSync(`${WINNERS_FILE}.tmp`, now);
    fs.renameSync(`${WINNERS_FILE}.tmp`, WINNERS_FILE); // whole file or nothing, even if the power goes
    savedWinners = now;
  } catch (e) {
    console.error("[winners] could not save:", e.message);
  }
}

// ---- Winners in the private sheet ----
// The whole list is written each time, so a retry can't add anyone twice and a removal in Admin carries over too.
// Nothing is written until the sheet has been read once: a server that just started must not wipe it.
let storeRead = false;
let storeWritten = null; // what the sheet holds, as JSON
let storeBusy = false;
const winnerRows = () =>
  Object.entries(state.prizeWinners).flatMap(([prize_id, list]) =>
    list.map((w) => ({
      at: w.at || "",
      prize_id,
      prize_name: w.prize_name || "",
      participant_id: w.participant_id || "",
      name: w.name || "",
      team: w.team || "",
    }))
  );
function setUnsaved(v) {
  if (!!state.unsaved === v) return;
  state.unsaved = v; // Admin warns the operator
  broadcast(wss, { type: "STATE", payload: state });
}
async function syncStore() {
  if (!STORE_URL || storeBusy) return;
  storeBusy = true;
  for (let tries = 0; ; ) {
    try {
      if (!storeRead) {
        const { winners, prizes } = await store("read");
        cache.prizes = { at: Date.now(), data: { columns: Object.keys(prizes[0] || {}), rows: prizes } };
        // add to what we have (the local file, or a draw made while the sheet was slow) rather than replace it
        const have = new Set(winnerRows().map((w) => `${w.prize_id}|${normalizeKey(w.participant_id)}`));
        const all = {};
        for (const { prize_id, ...w } of winners) {
          if (!have.has(`${prize_id}|${normalizeKey(w.participant_id)}`)) (all[prize_id] ||= []).push(w);
        }
        for (const [id, list] of Object.entries(state.prizeWinners)) all[id] = [...(all[id] || []), ...list];
        state.prizeWinners = all;
        storeWritten = JSON.stringify(winners);
        storeRead = true;
        if (spinPhase === "idle") broadcast(wss, { type: "STATE", payload: state });
        else saveWinners();
      }
      const rows = winnerRows();
      const now = JSON.stringify(rows);
      if (now === storeWritten) break;
      await store("save_winners", { rows });
      storeWritten = now;
      tries = 0;
    } catch (e) {
      console.warn("[store]", e?.message || e);
      if (++tries >= 2) setUnsaved(true);
      await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** tries)));
    }
  }
  storeBusy = false;
  setUnsaved(false);
}

// "idle" → START → "spinning" → STOP → "stopping" → "idle". Commands that don't fit the phase are ignored.
let spinPhase = "idle";

function sendState(ws) {
  try {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "STATE", payload: state }));
  } catch {}
}

function broadcast(wss, msg) {
  saveWinners(); // every change to the winners is followed by a broadcast
  if (storeRead) void syncStore();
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

/** When a winners_log row was written: ISO text, or GViz's "Date(2026,2,20,11,38,29)" (months from 0). */
function rowTime(row) {
  const v = String(row?.ts ?? "").trim();
  const g = v.match(/^Date\(([\d,\s]+)\)$/);
  return g ? new Date(...g[1].split(",").map(Number)).getTime() : Date.parse(v);
}

// People who won but didn't come up for the prize. Kept beside the real prizes so they stay out of the draw, and are
// saved and restored the same way.
const ABSENT = "absent";

/** Everyone who can still win, from the lists in memory. */
async function eligiblePeople(mapping) {
  const p = await getCached("participants", loaders.participants);
  // the winners sheet is a backup for exclusion; if it can't be read right now, the in-memory list still applies
  const winnerSheet = await getCached("winners", loaders.winners).catch(() => ({ rows: [] }));
  const idKey = mapping?.idKey || "id";
  const nameKey = mapping?.nameKey || "name";
  const eligibleKey = mapping?.eligibleKey || "";

  // ✅ แยก set ระหว่าง id และ name ป้องกันการ cross-match ผิดพลาด
  const excludedIds   = new Set(); // เก็บ participant_id ที่ได้รางวัลไปแล้ว
  const excludedNames = new Set(); // เก็บ name ที่ได้รางวัลไปแล้ว

  // 1) จากชีต winners_log (persistent — รองรับ server restart)
  (winnerSheet.rows || []).forEach((row) => {
    if (rowTime(row) < WINNERS_SINCE) return; // past event (a row with no readable date still counts)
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
    if (idv && EXCLUDE_IDS.has(idv)) return false; // barred by EXCLUDE_IDS in .env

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
  return { total: (p.rows || []).length, eligible };
}

async function computeWinner({ mapping, prizeId }) {
  // START asked for the newest people. If STOP came before they arrived, give them a moment so nobody who just
  // registered is left out; after that, or if the site is down, draw from the last list we have.
  if (inflight.participants && cache.participants.data) {
    await Promise.race([inflight.participants.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  }
  const { eligible } = await eligiblePeople(mapping);

  const idKey = mapping?.idKey || "id";
  const nameKey = mapping?.nameKey || "name";
  const teamKey = mapping?.teamKey || "";
  const deptKey = mapping?.deptKey || "";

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
  console.log(`[server] winners and prizes: ${STORE_URL ? "private sheet" : `SHEET_ID=${SHEET_ID}`}`);
  console.log(`[server] participants from ${PARTICIPANTS_URL ? "registration site" : `sheet tab ${SHEET_PARTICIPANTS}`}`);
  console.log(`[server] EXCLUDE_IDS: ${EXCLUDE_IDS.size} people barred from winning`);
  console.log(`[server] WRITE_WEBAPP_URL=${WRITE_WEBAPP_URL ? "set" : "(not set)"} (optional)`);
  // load the sheets now, so the first draw doesn't wait for them
  warm("participants", "winners");
  if (STORE_URL) void syncStore();
  else warm("prizes");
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
      // the prize card and the break never share the screen: whichever was asked for last wins.
      // The card opening counts as the prize being shown. A break doesn't undo that: back from it, the same prize
      // carries on without its card again.
      if (ui.showPrizePreview === true) {
        state.ui.intermission = false;
        state.ui.summaryPrizeId = "";
        state.ui.shownPrizeId = String(state.prize?.prize_id ?? state.prize?.id ?? "").trim();
      } else if (ui.intermission === true) {
        state.ui.showPrizePreview = false;
        state.ui.summaryPrizeId = "";
      }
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
      // not during a break, and not before the audience has seen this prize's card
      if (state.ui.intermission || state.ui.shownPrizeId !== prizeId) {
        sendState(ws);
        return;
      }
      spinPhase = "spinning";

      // ปิด preview กันบังจอ Presenter
      state.ui = { ...state.ui, showPrizePreview: false, intermission: false, summaryPrizeId: "" };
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
        winner.at = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" });
        winner.prize_name = String(state.prize?.prize_name ?? state.prize?.name ?? "").trim();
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
        const [gone] = state.prizeWinners[prizeId].splice(idx, 1);
        if (payload?.absent && prizeId !== ABSENT) {
          (state.prizeWinners[ABSENT] ||= []).push({ ...gone, prize_name: `ไม่มารับ: ${gone.prize_name || prizeId}` });
        }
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
      // back to the start of the show: the slow globe, and the big button says "start the draw" again
      state.ui = { ...state.ui, showPrizePreview: false, previewHint: "", intermission: true, shownPrizeId: "", summaryPrizeId: "" };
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