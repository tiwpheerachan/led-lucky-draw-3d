// client/src/admin/AdminPage.tsx
// Operator console for the draw. One screen, one flow: pick a prize → START → STOP → next.
import React, { useEffect, useMemo, useRef, useState } from "react";
import "@fontsource/kanit/400.css";
import "@fontsource/kanit/500.css";
import "@fontsource/kanit/600.css";
import "@fontsource/trirong/700.css";
import "./admin.css";
import { realtime } from "../shared/ws";
import {
  getJSON,
  isDeadPicture,
  resolvePrizeImage,
  REVEAL_MS,
  safeStr,
  unitOf,
  winnerName,
  SheetPayload,
  Prize,
  RealtimeState,
  SERVER_HTTP,
  Winner,
} from "../shared/api";

/* =========================
   Helpers
========================= */
const idOf = (p: Prize | null | undefined) => safeStr(p?.prize_id ?? p?.id);
const nameOf = (p: Prize | null | undefined) => safeStr(p?.prize_name || p?.name) || "ไม่มีชื่อรางวัล";
const qtyOf = (p: Prize | null | undefined) => Math.max(1, parseInt(safeStr(p?.qty), 10) || 1);

function isActive(p: Prize) {
  const a = safeStr(p.active).toLowerCase();
  return !a || !["false", "0", "no", "n", "x", "ปิด"].includes(a);
}
function clamp01(n: number) {
  return Number.isNaN(n) ? 0 : Math.max(0, Math.min(1, n));
}

const SOUND = {
  click: "/sounds/ui-click.mp3",
  previewOn: "/sounds/ui-preview-on.mp3",
  previewOff: "/sounds/ui-preview-off.mp3",
  start: "/sounds/ui-start.mp3",
  stop: "/sounds/ui-stop.mp3",
  reset: "/sounds/ui-reset.mp3",
};

/** The big button does START, STOP and "next prize" in the same spot, so after each change it ignores
 *  presses for a moment: a double click must not start a draw and stop it straight away. */
const GUARD_MS = 1200;

/** Where the server keeps winners who didn't come up for their prize. */
const ABSENT = "absent";

type Mapping = { idKey: string; nameKey: string; teamKey: string; deptKey: string; eligibleKey: string };
const DEFAULT_MAPPING: Mapping = { idKey: "id", nameKey: "name", teamKey: "", deptKey: "", eligibleKey: "" };

type Filter = "all" | "todo" | "done";
type Confirm = {
  title: string;
  body: string;
  action: string;
  run: () => void;
  /** a second way to do it */
  alt?: { action: string; run: () => void };
  /** a word to type first, for what must never happen by accident */
  typed?: string;
};

/* =========================
   Page
========================= */
export default function AdminPage() {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<RealtimeState | null>(null);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ok" | "error">("loading");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [typed, setTyped] = useState("");
  useEffect(() => setTyped(""), [confirm]);
  const [noWinner, setNoWinner] = useState(false);
  // the LED globe is slowing down and the audience hasn't seen the winner yet
  const [revealing, setRevealing] = useState(false);

  const [mapping, setMapping] = useState<Mapping>(() => {
    try {
      return { ...DEFAULT_MAPPING, ...JSON.parse(localStorage.getItem("ld_mapping") || "{}") };
    } catch {
      return DEFAULT_MAPPING;
    }
  });
  const operator = localStorage.getItem("ld_operator") || "Admin";

  const mainBtn = useRef<HTMLButtonElement>(null);
  const lastPrizeId = useRef("");

  /* ---- sound ---- */
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem("ld_sound_on") !== "false");
  const [volume, setVolume] = useState(() => clamp01(Number(localStorage.getItem("ld_sound_volume") ?? "0.7")));
  useEffect(() => localStorage.setItem("ld_sound_on", String(soundOn)), [soundOn]);
  useEffect(() => localStorage.setItem("ld_sound_volume", String(volume)), [volume]);
  function playSound(name: keyof typeof SOUND) {
    if (!soundOn) return;
    try {
      const a = new Audio(SOUND[name]);
      a.volume = volume;
      void a.play().catch(() => {});
    } catch {}
  }

  /* ---- lock: from a press until the server answers, then a short guard ---- */
  const [locked, setLocked] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function lockFor(ms: number) {
    setLocked(true);
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => setLocked(false), ms);
  }

  /* ---- realtime ---- */
  useEffect(() => {
    realtime.connect();
    let revealTimer: ReturnType<typeof setTimeout> | undefined;
    const off = realtime.on((msg) => {
      if (msg.type === "CONNECTED") setConnected(true);
      if (msg.type === "DISCONNECTED") setConnected(false);
      if (msg.type === "STATE") setState(msg.payload);
      if (msg.type === "STARTED") {
        setState(msg.payload);
        setNoWinner(false);
        clearTimeout(revealTimer);
        setRevealing(false);
        lockFor(GUARD_MS);
      }
      if (msg.type === "STOPPING") {
        setState(msg.payload);
        const won = !!msg.payload?.winner;
        setNoWinner(!won);
        setRevealing(won);
        if (won) revealTimer = setTimeout(() => setRevealing(false), REVEAL_MS);
        lockFor(won ? REVEAL_MS + GUARD_MS : GUARD_MS);
      }
    });
    return () => {
      off();
      clearTimeout(revealTimer);
      if (lockTimer.current) clearTimeout(lockTimer.current);
    };
  }, []);

  /* ---- how many people are in the draw; they keep registering, so look again now and then ---- */
  const [people, setPeople] = useState<{ total: number; left: number } | null>(null);
  const nobodyLeft = people?.left === 0;
  const winnersKey = JSON.stringify(Object.values(state?.prizeWinners ?? {}).map((ws) => ws.length));
  useEffect(() => {
    let live = true;
    const load = () =>
      getJSON<{ ok: boolean; total: number; left: number }>("/api/draw-status")
        .then((s) => live && s.ok && setPeople({ total: s.total, left: s.left }))
        .catch(() => {});
    void load();
    // nobody left blocks START, so notice a latecomer quickly
    const every = setInterval(load, nobodyLeft ? 4_000 : 20_000);
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [winnersKey, nobodyLeft]);

  /* ---- sheets ---- */
  useEffect(() => {
    (async () => {
      const p = await getJSON<SheetPayload>("/api/sheets/participants").catch(() => null);
      if (!p?.ok) return;
      const cols = p.columns || [];
      const pick = (cur: string, re: RegExp) => (cur && cols.includes(cur) ? cur : cols.find((c) => re.test(c)) || cur);
      setMapping((prev) => {
        const next = {
          nameKey: pick(prev.nameKey, /name|ชื่อ/i),
          idKey: pick(prev.idKey, /^id$|participant/i),
          teamKey: pick(prev.teamKey, /team|ทีม/i),
          deptKey: pick(prev.deptKey, /dept|department|ฝ่าย|แผนก/i),
          eligibleKey: pick(prev.eligibleKey, /eligible|สิทธิ|allow/i),
        };
        localStorage.setItem("ld_mapping", JSON.stringify(next));
        return next;
      });
    })();
  }, []);

  async function loadPrizes() {
    setLoadStatus("loading");
    const r = await getJSON<SheetPayload>("/api/sheets/prizes").catch(() => null);
    if (!r?.ok) {
      setLoadStatus("error");
      return;
    }
    setPrizes((r.rows || []) as Prize[]); // sheet order is the running order
    setLoadStatus("ok");
  }
  useEffect(() => {
    void loadPrizes();
  }, []);

  /* ---- what is selected: the server decides, so a refresh or a second admin never moves the LED ---- */
  const prizeWinners = state?.prizeWinners ?? {};
  const spinning = !!state?.spinning;
  const previewOpen = !!state?.ui?.showPrizePreview && !spinning;
  const selectedId = idOf(state?.prize);
  const selectedIndex = prizes.findIndex((p) => idOf(p) === selectedId);
  const selected = selectedIndex >= 0 ? prizes[selectedIndex] : state?.prize ?? null;

  const wonBy = (p: Prize) => prizeWinners[idOf(p)] ?? [];
  const isFull = (p: Prize) => wonBy(p).length >= qtyOf(p);

  function selectPrize(p: Prize) {
    if (spinning || revealing) return;
    lastPrizeId.current = idOf(p);
    setNoWinner(false);
    realtime.send("SET_PRIZE", { prize: p });
    realtime.send("SET_UI", {
      ui: {
        showPrizePreview: true,
        selectedPrizeIndex: prizes.indexOf(p) + 1,
        previewHint: "เตรียมพร้อม… กด START เพื่อเริ่มสุ่ม",
      },
    });
    playSound("click");
    // the spacebar now works the big button
    mainBtn.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!connected || !state || spinning || !prizes.length) return;
    if (!state.prize) {
      // fresh server (first run, or it restarted mid-event): put back the prize we were on
      const back = prizes.find((p) => idOf(p) === lastPrizeId.current) ?? prizes[0];
      selectPrize(back);
      return;
    }
    lastPrizeId.current = selectedId;
    // the sheet was edited (name, qty, picture): give the server the new row
    if (selectedIndex >= 0 && JSON.stringify(prizes[selectedIndex]) !== JSON.stringify(state.prize)) {
      realtime.send("SET_PRIZE", { prize: prizes[selectedIndex] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, !!state, selectedId, spinning, prizes]);

  const winners = selected ? wonBy(selected) : [];
  const qty = qtyOf(selected);
  const full = !!selected && winners.length >= qty;
  const open = prizes.filter(isActive);
  const nextPrize =
    open.find((p) => prizes.indexOf(p) > selectedIndex && !isFull(p)) ?? open.find((p) => !isFull(p)) ?? null;

  const totalSeats = open.reduce((n, p) => n + qtyOf(p), 0);
  const absent = prizeWinners[ABSENT] ?? [];
  const totalWon = Object.values(prizeWinners).reduce((n, ws) => n + ws.length, 0) - absent.length;
  const prizesDone = prizes.filter(isFull).length;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return prizes
      .map((p, i) => ({ p, n: i + 1 }))
      .filter(({ p, n }) => {
        if (filter === "todo" && isFull(p)) return false;
        if (filter === "done" && !isFull(p)) return false;
        if (!q) return true;
        return (
          nameOf(p).toLowerCase().includes(q) ||
          idOf(p).toLowerCase().includes(q) ||
          String(n) === q ||
          wonBy(p).some((w) => winnerName(w).toLowerCase().includes(q))
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prizes, filter, query, state]);

  useEffect(() => {
    document.querySelector(".adm-row[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [selectedId, prizes.length]);

  /* ---- actions ---- */
  function togglePreview() {
    realtime.send("SET_UI", {
      ui: {
        showPrizePreview: !previewOpen,
        selectedPrizeIndex: selectedIndex >= 0 ? selectedIndex + 1 : undefined,
        previewHint: "กด START เพื่อเริ่มสุ่ม",
      },
    });
    playSound(previewOpen ? "previewOff" : "previewOn");
  }

  const main = !connected
    ? { kind: "wait", label: "กำลังเชื่อมต่อ", cn: "连接中", sub: "รอสัญญาณจาก server", run: null }
    : spinning
    ? {
        kind: "stop",
        label: "หยุด",
        cn: "STOP 停止",
        sub: "ลูกแก้วจะค่อยๆ หยุด แล้วชื่อขึ้นจอ",
        run: () => {
          realtime.send("STOP_SPIN", { mapping, operator });
          playSound("stop");
        },
      }
    : revealing
    ? { kind: "wait", label: "ลูกแก้วกำลังหยุด", cn: "", sub: "ชื่อผู้โชคดีกำลังจะขึ้นจอ LED", run: null }
    : !selected
    ? { kind: "wait", label: "เลือกรางวัลก่อน", cn: "", sub: "กดรางวัลจากรายการ", run: null }
    : !full && nobodyLeft
    ? {
        kind: "wait",
        label: people?.total ? "ไม่เหลือคนให้สุ่ม" : "ยังไม่มีคนลงทะเบียน",
        cn: "",
        sub: people?.total ? "ทุกคนที่ลงทะเบียนได้รางวัลหรือถูกตัดสิทธิ์แล้ว" : "มีคนลงทะเบียนแล้วปุ่มจะกดได้เอง",
        run: null,
      }
    : !full
    ? {
        kind: "start",
        label: "เริ่มสุ่ม",
        cn: "START 开始",
        sub: qty > 1 ? `ผู้ชนะคนที่ ${winners.length + 1} จาก ${qty}` : "รางวัลนี้มีผู้ชนะ 1 คน",
        run: () => {
          realtime.send("START_SPIN");
          playSound("start");
        },
      }
    : nextPrize
    ? {
        kind: "next",
        label: "รางวัลถัดไป",
        cn: "下一个",
        sub: `${prizes.indexOf(nextPrize) + 1}. ${nameOf(nextPrize)}`,
        run: () => selectPrize(nextPrize),
      }
    : { kind: "wait", label: "สุ่มครบทุกรางวัลแล้ว", cn: "", sub: `ผู้ชนะทั้งหมด ${totalWon} คน`, run: null };

  const mainOff = locked || !main.run;
  function pressMain() {
    if (mainOff || !main.run) return;
    // START/STOP: hold until the server answers, or 6 s if the connection drops
    lockFor(main.kind === "next" ? GUARD_MS : 6000);
    main.run();
  }

  function askRemove(w: Winner, idx: number) {
    setConfirm({
      title: `เอา ${winnerName(w)} ออก?`,
      body: `ช่องนี้ของ “${nameOf(selected)}” จะว่างให้สุ่มใหม่ ถ้าไม่มารับรางวัล ชื่อนี้จะไม่ถูกสุ่มอีก ถ้ากดผิด ให้คืนสิทธิ์`,
      action: "ไม่มารับ ตัดสิทธิ์",
      run: () => realtime.send("REMOVE_WINNER", { prizeId: selectedId, idx, absent: true }),
      alt: { action: "คืนสิทธิ์ ให้สุ่มได้อีก", run: () => realtime.send("REMOVE_WINNER", { prizeId: selectedId, idx }) },
    });
  }
  function askResetPrize() {
    setConfirm({
      title: "ล้างผลของรางวัลนี้?",
      body: `ผู้ชนะ ${winners.length} คนของ “${nameOf(selected)}” จะหายไป และต้องสุ่มใหม่`,
      action: "ล้างผลรางวัลนี้",
      run: () => realtime.send("RESET_PRIZE", { prizeId: selectedId }),
    });
  }
  function askResetAll() {
    setConfirm({
      title: "ล้างผลทั้งหมด?",
      body: `ผู้ชนะ ${totalWon} คนจากทุกรางวัล${absent.length ? ` และคนที่ไม่มารับ ${absent.length} คน` : ""} จะหายไป ทั้งในหน้านี้และในชีตผู้ชนะ ทุกคนจะกลับมามีสิทธิ์สุ่ม`,
      action: "ล้างผลทั้งหมด",
      typed: "ล้าง",
      run: () => realtime.send("RESET"),
    });
  }

  const img = resolvePrizeImage(selected);

  return (
    <div className="adm">
      <header className="adm-top">
        <div className="adm-brand">
          <h1>Lucky Draw</h1>
          <span className={`adm-conn ${connected ? "is-on" : "is-off"}`} role="status" title={SERVER_HTTP}>
            {connected ? "เชื่อมต่อแล้ว" : "ขาดการเชื่อมต่อ กำลังลองใหม่"}
          </span>
          {state?.unsaved && <span className="adm-people is-none">ยังบันทึกผู้ชนะลงชีตไม่ได้ กำลังลองใหม่</span>}
          {people !== null && (
            <span className={`adm-people ${people.left ? "" : "is-none"}`}>
              {people.total ? (
                <>
                  ลงทะเบียนแล้ว <b>{people.total}</b> คน · เหลือสิทธิ์สุ่ม <b>{people.left}</b> คน
                </>
              ) : (
                "ยังไม่มีคนลงทะเบียน"
              )}
            </span>
          )}
        </div>

        <div className="adm-progress">
          <span>
            ได้ผู้ชนะแล้ว <b>{totalWon}</b> จาก {totalSeats} คน
          </span>
          <progress max={totalSeats || 1} value={totalWon} aria-label="ความคืบหน้า" />
        </div>

        <div className="adm-tools">
          <div className="adm-sound">
            <button type="button" className="adm-link" aria-pressed={soundOn} onClick={() => setSoundOn((v) => !v)}>
              {soundOn ? "เสียงเปิด" : "เสียงปิด"}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(volume * 100)}
              disabled={!soundOn}
              onChange={(e) => setVolume(clamp01(Number(e.target.value) / 100))}
              aria-label="ความดังเสียงหน้า Admin"
            />
          </div>
          <a className="adm-btn" href="/presenter" target="_blank" rel="noreferrer">
            เปิดจอ LED
          </a>
          <button
            type="button"
            className="adm-btn is-danger"
            disabled={spinning || !connected || !(totalWon || absent.length)}
            onClick={askResetAll}
          >
            ล้างผลทั้งหมด <small>重置</small>
          </button>
        </div>
      </header>

      <main className="adm-main">
        {/* ---------- prize on stage ---------- */}
        <section className={`adm-stage ${spinning ? "is-spinning" : ""}`} aria-label="รางวัลที่กำลังสุ่ม">
          <div className="adm-show">
            <div className="adm-mirror">
              <div className="adm-glass">
                {img ? <PrizeImg key={img} src={img} /> : <span className="adm-noimg">ไม่มีรูป</span>}
              </div>
            </div>

            <div className="adm-info">
              <p className="adm-no">{selectedIndex >= 0 ? `รางวัลที่ ${selectedIndex + 1}` : "รางวัล"}</p>
              <h2>{selected ? nameOf(selected) : "เลือกรางวัลจากรายการ"}</h2>
              <button
                type="button"
                role="switch"
                aria-checked={previewOpen}
                className="adm-switch"
                disabled={!selected || spinning || revealing || !connected}
                onClick={togglePreview}
              >
                <i aria-hidden />
                โชว์รางวัลนี้บนจอ LED <small>预览</small>
              </button>
            </div>
          </div>

          <div className="adm-seats">
            <div className="adm-seats-head">
              <h3>
                ผู้ชนะ {winners.length} จาก {qty} คน
              </h3>
              {winners.length > 0 && (
                <button type="button" className="adm-link is-danger" disabled={spinning} onClick={askResetPrize}>
                  ล้างผลรางวัลนี้
                </button>
              )}
            </div>
            <ol aria-live="polite">
              {Array.from({ length: Math.max(qty, winners.length) }, (_, i) => {
                const w = winners[i];
                if (!w) {
                  const next = i === winners.length;
                  return (
                    <li key={i} className={`adm-seat ${next ? "is-next" : ""}`}>
                      <span className="adm-seat-n">{i + 1}</span>
                      <span className="adm-seat-empty">{next && spinning ? "กำลังสุ่ม…" : "ว่าง"}</span>
                    </li>
                  );
                }
                const latest = !spinning && !!state?.lastWinner && i === winners.length - 1;
                return (
                  <li key={`${i}-${w.participant_id}`} className={`adm-seat is-won ${latest ? "is-latest" : ""}`}>
                    <span className="adm-seat-n">{i + 1}</span>
                    <span className="adm-seat-who">
                      <b>{winnerName(w)}</b>
                      <small>{unitOf(w)}</small>
                    </span>
                    <button
                      type="button"
                      className="adm-link is-danger"
                      disabled={spinning}
                      aria-label={`เอา ${winnerName(w)} ออก`}
                      onClick={() => askRemove(w, i)}
                    >
                      เอาออก
                    </button>
                  </li>
                );
              })}
            </ol>
            {absent.length > 0 && (
              <details className="adm-absent">
                <summary>ไม่มารับรางวัล {absent.length} คน</summary>
                <ul>
                  {absent.map((w, i) => (
                    <li key={`${i}-${w.participant_id}`}>
                      <span>{winnerName(w)}</span>
                      <button
                        type="button"
                        className="adm-link"
                        disabled={spinning || revealing}
                        aria-label={`คืนสิทธิ์ให้ ${winnerName(w)}`}
                        onClick={() => realtime.send("REMOVE_WINNER", { prizeId: ABSENT, idx: i })}
                      >
                        คืนสิทธิ์
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <div className="adm-action">
            {noWinner && !spinning && (
              <p className="adm-alert" role="alert">
                รอบนี้ไม่ได้ผู้ชนะ เพราะไม่เหลือคนที่มีสิทธิ์ หรืออ่านรายชื่อจากระบบลงทะเบียนไม่ได้
              </p>
            )}
            <button
              ref={mainBtn}
              type="button"
              className={`adm-go is-${main.kind}`}
              aria-disabled={mainOff}
              onClick={pressMain}
              onKeyDown={(e) => {
                if (e.repeat) e.preventDefault(); // holding a key is one press
              }}
            >
              <span className="adm-go-label">
                {main.label} {main.cn && <small>{main.cn}</small>}
              </span>
              <span className="adm-go-sub">{main.sub}</span>
            </button>
          </div>
        </section>

        {/* ---------- prize list ---------- */}
        <section className="adm-list" aria-label="รายการรางวัล">
          <div className="adm-list-head">
            <h2>รางวัลทั้งหมด</h2>
            <button type="button" className="adm-link" disabled={spinning || loadStatus === "loading"} onClick={loadPrizes}>
              {loadStatus === "loading" ? "กำลังโหลด…" : "โหลดใหม่"}
            </button>
            <button type="button" className="adm-link" disabled={spinning} onClick={() => setAddOpen(true)}>
              เพิ่มรางวัล
            </button>
          </div>
          <div className="adm-list-tools">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ค้นหารางวัล เลข หรือชื่อผู้ชนะ"
              aria-label="ค้นหารางวัล เลข หรือชื่อผู้ชนะ"
            />
            <div className="adm-seg" role="group" aria-label="กรองรายการ">
              {(
                [
                  ["all", `ทั้งหมด ${prizes.length}`],
                  ["todo", `ยังไม่ครบ ${prizes.length - prizesDone}`],
                  ["done", `ครบแล้ว ${prizesDone}`],
                ] as [Filter, string][]
              ).map(([f, label]) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="adm-rows">
            {shown.map(({ p, n }) => {
              const won = wonBy(p).length;
              const q = qtyOf(p);
              const src = resolvePrizeImage(p);
              return (
                <button
                  key={`${n}-${idOf(p)}`}
                  type="button"
                  className={`adm-row ${won >= q ? "is-done" : ""}`}
                  aria-current={idOf(p) === selectedId || undefined}
                  disabled={spinning || revealing || !connected}
                  onClick={() => selectPrize(p)}
                >
                  <span className="adm-row-n">{n}</span>
                  <span className="adm-thumb">{src && <PrizeImg key={src} src={src} lazy />}</span>
                  <span className="adm-row-name">
                    {nameOf(p)}
                    {!isActive(p) && <small>ปิดไว้ในชีต</small>}
                  </span>
                  <span className="adm-row-count">{won >= q ? `ครบ ${q}` : `${won}/${q}`}</span>
                </button>
              );
            })}
            {!shown.length && (
              <p className="adm-empty">
                {loadStatus === "error"
                  ? "โหลดรางวัลจาก Google Sheet ไม่ได้ ตรวจว่า server ทำงานอยู่ แล้วกด “โหลดใหม่”"
                  : loadStatus === "loading"
                  ? "กำลังโหลดรางวัล…"
                  : prizes.length
                  ? "ไม่มีรางวัลที่ตรงกับตัวกรองนี้"
                  : "แท็บ Prizes ยังว่าง เพิ่มรางวัลในชีต แล้วกด “โหลดใหม่”"}
              </p>
            )}
          </div>
        </section>
      </main>

      {confirm && (
        <Dialog title={confirm.title} onClose={() => setConfirm(null)}>
          <p>{confirm.body}</p>
          {confirm.typed && (
            <label className="adm-typed">
              พิมพ์ “{confirm.typed}” เพื่อยืนยัน
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </label>
          )}
          <div className="adm-dialog-actions">
            <button type="button" className="adm-btn" autoFocus onClick={() => setConfirm(null)}>
              ยกเลิก
            </button>
            {confirm.alt && (
              <button
                type="button"
                className="adm-btn"
                onClick={() => {
                  confirm.alt?.run();
                  playSound("click");
                  setConfirm(null);
                }}
              >
                {confirm.alt.action}
              </button>
            )}
            <button
              type="button"
              className="adm-btn is-danger-solid"
              disabled={!!confirm.typed && typed.trim() !== confirm.typed}
              onClick={() => {
                confirm.run();
                playSound("reset");
                setConfirm(null);
              }}
            >
              {confirm.action}
            </button>
          </div>
        </Dialog>
      )}

      {addOpen && (
        <AddPrizeDialog
          onClose={() => setAddOpen(false)}
          onSaved={() => {
            setAddOpen(false);
            playSound("click");
            void loadPrizes();
          }}
        />
      )}
    </div>
  );
}

/* =========================
   Pieces
========================= */
function PrizeImg({ src, lazy }: { src: string; lazy?: boolean }) {
  const [bad, setBad] = useState(false);
  if (bad) return <span className="adm-noimg">{lazy ? "" : "โหลดรูปไม่ได้"}</span>;
  return (
    <img
      src={src}
      alt=""
      loading={lazy ? "lazy" : undefined}
      onLoad={(e) => isDeadPicture(e.currentTarget) && setBad(true)}
      onError={() => setBad(true)}
    />
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="adm-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

function AddPrizeDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ prize_id: "", prize_name: "", prize_image_url: "", qty: "1", active: "TRUE", priority: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const img = resolvePrizeImage(f);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${SERVER_HTTP}/api/write/add-prize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ row: { ...f, prize_id: f.prize_id || undefined } }),
      });
      const json = await res.json().catch(() => ({}));
      if (json.ok) return onSaved();
      setError(
        /WRITE_WEBAPP_URL/.test(json.reason || "")
          ? "server ยังไม่ได้ตั้งค่าให้เขียนลงชีต ระหว่างนี้ให้เพิ่มแถวในแท็บ Prizes เอง แล้วกด “โหลดใหม่”"
          : "Google Sheet ไม่รับข้อมูล ตรวจ Apps Script แล้วลองอีกครั้ง"
      );
    } catch {
      setError("ติดต่อ server ไม่ได้ ตรวจว่า server ทำงานอยู่ แล้วลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="เพิ่มรางวัล" onClose={onClose}>
      <form onSubmit={submit} className="adm-form">
        <label className="is-wide">
          ชื่อรางวัล
          <input autoFocus required value={f.prize_name} onChange={set("prize_name")} placeholder="เช่น iPad 10th Gen" />
        </label>
        <label className="is-wide">
          ลิงก์รูป (ไม่ใส่ก็ได้)
          <input value={f.prize_image_url} onChange={set("prize_image_url")} placeholder="https://… หรือ /images/…" />
        </label>
        {img && (
          <div className="adm-form-img is-wide">
            <PrizeImg key={img} src={img} />
          </div>
        )}
        <label>
          จำนวนผู้ชนะ
          <input type="number" min={1} required value={f.qty} onChange={set("qty")} />
        </label>
        <label>
          รหัสรางวัล (ไม่ใส่ก็ได้)
          <input value={f.prize_id} onChange={set("prize_id")} placeholder="เช่น R004" />
        </label>
        <label>
          ลำดับ (ไม่ใส่ก็ได้)
          <input type="number" min={1} value={f.priority} onChange={set("priority")} />
        </label>
        <label className="adm-check">
          <input
            type="checkbox"
            checked={f.active === "TRUE"}
            onChange={(e) => setF({ ...f, active: e.target.checked ? "TRUE" : "FALSE" })}
          />
          เปิดใช้รางวัลนี้
        </label>
        {error && (
          <p className="adm-alert is-wide" role="alert">
            {error}
          </p>
        )}
        <div className="adm-dialog-actions is-wide">
          <button type="button" className="adm-btn" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" className="adm-btn is-gold" disabled={busy || !f.prize_name.trim()}>
            {busy ? "กำลังบันทึก…" : "บันทึกลงชีต"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
