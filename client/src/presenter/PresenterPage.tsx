// client/src/presenter/PresenterPage.tsx
// What the audience sees on the LED wall: the red hall with everyone's names in a globe inside a gilt frame, the prize card,
// and the winner. Driven entirely by the server's state; the operator works from /admin.
import { useEffect, useMemo, useRef, useState } from "react";
import "./presenter.css";
import { realtime } from "../shared/ws";
import { getJSON, resolvePrizeImage, REVEAL_MS, safeStr, winnerName, type RealtimeState, type SheetPayload } from "../shared/api";
import { REST_MS, useSpinController } from "./SpinController";
import { NameGlobe } from "./NameGlobe";
import { GoldDust, PrizePreviewFullscreen } from "./PrizeReveal";
import { WinnerReveal } from "./WinnerReveal";
import { FullscreenButton, useFullscreen } from "./Fullscreen";
import { PrizeSummary } from "./PrizeSummary";
import { playSlowdown, playSpin, playWin, stopSuspense } from "./sfx";
import { setRevealVolume } from "../shared/revealSfx";

const BG_IMAGE = "/images/presenter-bg-gala.jpg";
const FRAME_IMAGE = "/images/globe-frame.webp";

export default function PresenterPage() {
  const [connected, setConnected] = useState(true); // assume yes, so the notice doesn't flash while loading
  const [state, setState] = useState<RealtimeState | null>(null);
  const [names, setNames] = useState<string[]>([]);
  // between STOP and the winner: the globe is slowing down
  const [slowing, setSlowing] = useState(false);
  const spin = useSpinController();
  const fullscreen = useFullscreen();

  useEffect(() => {
    realtime.connect();
    // spin and sound follow state.spinning (below), so a missed message or a reconnect can never leave the
    // globe spinning or the loop playing
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = realtime.on((msg) => {
      if (msg.type === "CONNECTED") setConnected(true);
      if (msg.type === "DISCONNECTED") setConnected(false);
      if (msg.type === "STATE" || msg.type === "STARTED" || msg.type === "STOPPING") setState(msg.payload);
      if (msg.type === "STARTED" || msg.type === "STOPPING") {
        clearTimeout(timer);
        const hold = msg.type === "STOPPING" && !!msg.payload?.winner;
        setSlowing(hold);
        if (hold) timer = setTimeout(() => setSlowing(false), REVEAL_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  // People keep registering while this page is open, so look again now and then. Never during a draw: redrawing
  // the globe would make it stutter.
  const busy = !!state?.spinning || slowing;
  useEffect(() => {
    if (busy) return;
    let live = true;
    const load = () =>
      getJSON<SheetPayload>("/api/sheets/participants")
        .then((data) => {
          if (!live || !data.ok) return;
          const cols = data.columns || [];
          const key = cols.find((c) => /name|ชื่อ/i.test(c)) || cols[0] || "name";
          const next = (data.rows || []).map((r) => safeStr(r[key])).filter(Boolean).slice(0, 500);
          setNames((prev) => (prev.length === next.length && prev.every((n, i) => n === next[i]) ? prev : next));
        })
        .catch((e) => console.warn(e));
    void load();
    const every = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [busy]);

  const prize = state?.prize ?? null;
  const prizeId = safeStr(prize?.prize_id ?? prize?.id);
  const prizeName = safeStr(prize?.prize_name ?? prize?.name);
  const prizeImg = resolvePrizeImage(prize);
  const qty = Math.max(1, parseInt(safeStr(prize?.qty), 10) || 1);
  const winners = useMemo(() => state?.prizeWinners?.[prizeId] ?? [], [state, prizeId]);
  const spinning = !!state?.spinning;
  // removed or reset while the globe slows: nothing left to wait for
  const holding = slowing && !spinning && !!state?.lastWinner;
  const previewOpen = !!state?.ui?.showPrizePreview && !spinning;
  // a break between draws: the globe turning slowly, no prize (it stays a secret until its card opens), no winner
  const intermission = !!state?.ui?.intermission && !spinning && !holding && !previewOpen;
  // The last winner stays up until the next card opens. After that the globe is next, not the old winner again,
  // and never a winner of another prize.
  const last = state?.lastWinner ?? null;
  const lastId = last ? safeStr(last.participant_id || last.name) : "";
  const [seen, setSeen] = useState("");
  useEffect(() => {
    if (previewOpen || intermission) setSeen(lastId);
    else if (spinning) setSeen("");
  }, [previewOpen, intermission, spinning, lastId]);
  const ofThisPrize = !!last && winners.some((w) => safeStr(w.participant_id || w.name) === lastId);
  const winner = spinning || holding || previewOpen || intermission || seen === lastId || !ofThisPrize ? null : last;
  const index = typeof state?.ui?.selectedPrizeIndex === "number" ? state.ui.selectedPrizeIndex : undefined;
  // every winner of this prize on one screen, for the group photo
  const summary = !!prizeId && state?.ui?.summaryPrizeId === prizeId && winners.length > 0 && !spinning && !holding;
  const full = winners.length >= qty;

  // sound on or off and its volume come from /admin
  const soundOn = state?.ui?.soundOn !== false;
  const volume = typeof state?.ui?.volume === "number" ? state.ui.volume : 1;
  useEffect(() => setRevealVolume(soundOn ? volume : 0), [soundOn, volume]);

  const wasSpinning = useRef(false);
  useEffect(() => {
    if (spinning && !wasSpinning.current) {
      spin.start();
      playSpin();
    }
    if (!spinning && wasSpinning.current) {
      const won = state?.lastWinner;
      spin.stop(won ? winnerName(won) : undefined);
      if (won) playSlowdown(REST_MS, REVEAL_MS);
      else stopSuspense();
    }
    wasSpinning.current = spinning;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the winner arrives together with spinning = false
  }, [spinning, spin]);

  const winnerKey = winner ? `${prizeId}/${winners.length}/${safeStr(winner.participant_id || winner.name)}` : "";
  useEffect(() => {
    if (winnerKey) playWin();
  }, [winnerKey]);

  // the draw was called off while the globe slowed (winner removed, results reset), or the page is closing
  const tense = spinning || holding;
  useEffect(() => {
    if (!tense) stopSuspense();
  }, [tense]);
  useEffect(() => stopSuspense, []);

  return (
    <div className={`pr-root ${spinning || holding ? "is-spinning" : ""} ${fullscreen.idle ? "is-idle" : ""}`}>
      <div className="pr-scene">
        <img className="pr-dim" src={BG_IMAGE} alt="" />
        <div className="pr-shade" />
      </div>
      <div className="pr-stage">
        <div className="pr-aura" />
        <div className="pr-glass" />
        <div className="pr-globe">
          <NameGlobe spin={spin} names={names} />
        </div>
        <img className="pr-frame" src={FRAME_IMAGE} alt="" />
        <div className="pr-frame-light" />
      </div>
      <GoldDust />

      {prizeName && !winner && !intermission && (
        <div className="pr-caption">
          {index !== undefined && <p>รางวัลที่ {index}</p>}
          <h2>
            <span className="pr-gold">{prizeName}</span>
          </h2>
          <p className="pr-caption-state">
            {spinning
              ? qty > 1
                ? `กำลังค้นหาผู้โชคดีคนที่ ${winners.length + 1} จาก ${qty}`
                : "กำลังค้นหาผู้โชคดี"
              : holding
              ? qty > 1
                ? `ผู้โชคดีคนที่ ${winners.length} จาก ${qty} คือ…`
                : "ผู้โชคดีคือ…"
              : full
              ? "ได้ผู้โชคดีครบแล้ว"
              : `จำนวน ${qty} รางวัล`}
          </p>
        </div>
      )}

      {winner && (
        <WinnerReveal
          key={winnerKey}
          winner={winner}
          winners={winners}
          qty={qty}
          prizeName={prizeName}
          prizeImg={prizeImg}
          prizeIndex={index}
        />
      )}

      {summary && <PrizeSummary winners={winners} prizeName={prizeName} prizeImg={prizeImg} prizeIndex={index} />}

      <PrizePreviewFullscreen
        open={previewOpen}
        prizeId={prizeId}
        prizeQty={qty}
        prizeName={prizeName}
        prizeImg={prizeImg}
        prizeIndex={index}
      />

      <FullscreenButton {...fullscreen} />

      {!connected && <div className="pr-offline">กำลังเชื่อมต่อใหม่…</div>}
    </div>
  );
}
