// client/src/presenter/WinnerReveal.tsx
// The winner's moment: the name in gold across the whole screen, under falling gold leaf and quiet fireworks.
import { useEffect, useRef, useState } from "react";
import { isDeadPicture, unitOf, winnerName, type Winner } from "../shared/api";

/** Letters that take up width: Thai vowels and tone marks above or below a letter don't. */
const visibleLength = (s: string) => s.replace(/[ัิ-ฺ็-๎]/g, "").length;

export function WinnerReveal({
  winner,
  winners,
  qty,
  prizeName,
  prizeImg,
  prizeIndex,
}: {
  winner: Winner;
  /** Everyone who has won this prize so far, this winner last. */
  winners: Winner[];
  qty: number;
  prizeName: string;
  prizeImg: string;
  prizeIndex?: number;
}) {
  const [imgOk, setImgOk] = useState(false);
  const name = winnerName(winner);
  const unit = unitOf(winner);
  const earlier = winners.slice(0, -1);

  return (
    <div className="pr-win" role="status">
      <div className="pr-win-rays" aria-hidden />
      <GoldCelebration />
      <div className="pr-win-flash" aria-hidden />

      <div className="pr-win-body">
        {prizeImg && (
          <img
            key={prizeImg}
            className="pr-win-img"
            src={prizeImg}
            alt=""
            hidden={!imgOk}
            onLoad={(e) => setImgOk(!isDeadPicture(e.currentTarget))}
            onError={() => setImgOk(false)}
          />
        )}
        <p className="pr-win-congrats">ขอแสดงความยินดี</p>
        <h1
          className="pr-win-name pr-gold"
          // as large as fits on one line, but with room to breathe
          style={{ fontSize: `calc(min(${imgOk ? 11.5 : 13.5}vh, ${(104 / Math.max(8, visibleLength(name))).toFixed(2)}vw) * var(--text))` }}
        >
          {name}
        </h1>
        {unit && <p className="pr-win-unit">{unit}</p>}
        <Ornament />
        <p className="pr-win-prize">{prizeName}</p>
        <p className="pr-win-count">
          {[
            typeof prizeIndex === "number" && `รางวัลที่ ${prizeIndex}`,
            qty > 1 && `ผู้โชคดีคนที่ ${winners.length} จาก ${qty}`,
          ]
            .filter(Boolean)
            .join("  ·  ")}
        </p>
      </div>

      {earlier.length > 0 && (
        <div className="pr-win-roll">
          <p>ผู้โชคดีก่อนหน้า</p>
          <ol>
            {earlier.map((w, i) => (
              <li key={i}>
                <b>{i + 1}</b>
                {winnerName(w)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function Ornament() {
  return (
    <svg className="pr-ornament" viewBox="0 0 400 24" aria-hidden>
      <defs>
        <linearGradient id="prOrn" x1="0" x2="1">
          <stop offset="0" stopColor="#e9bd62" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff1c4" />
          <stop offset="1" stopColor="#e9bd62" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 11.4H176L182 12L176 12.6H0ZM400 11.4H224L218 12L224 12.6H400Z" fill="url(#prOrn)" />
      <path d="M200 1C202 9 204 10 211 12C204 14 202 15 200 23C198 15 196 14 189 12C196 10 198 9 200 1Z" fill="#f7dc98" />
    </svg>
  );
}

/* =========================
   Gold leaf and fireworks, all in the one family of golds
========================= */
const GOLDS = ["#fff3c4", "#f3d27a", "#e0b453", "#b8862c", "#fffaf0"];
const pick = () => GOLDS[(Math.random() * GOLDS.length) | 0];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function GoldCelebration() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    let W = 0;
    let H = 0;
    const size = () => {
      W = cv.width = cv.clientWidth;
      H = cv.height = cv.clientHeight;
    };
    size();
    addEventListener("resize", size);
    const u = () => H / 900; // sizes follow the height of the wall

    const leaf = (y: number) => ({
      x: rnd(0, W), y, w: rnd(5, 13), h: rnd(8, 20), vy: rnd(50, 130), sway: rnd(14, 46),
      ph: rnd(0, 7), turn: rnd(1.2, 4), rot: rnd(0, 7), c: pick(),
    });
    const leaves = Array.from({ length: 110 }, () => leaf(rnd(-H * 1.1, -20)));

    type Spark = { x: number; y: number; vx: number; vy: number; t: number; life: number; c: string };
    const sparks: Spark[] = [];
    const burst = (x: number, y: number, n: number, v: number) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = v * Math.sqrt(rnd(0.15, 1)) * u();
        sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0, life: rnd(1.1, 2.4), c: pick() });
      }
    };
    burst(W / 2, H * 0.45, 200, 1000); // the name bursts into being
    let next = 1.1;

    let raf = 0;
    let then = performance.now();
    let clock = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      clock += dt;
      ctx.clearRect(0, 0, W, H);

      if (clock > next) {
        // to the sides, away from the name
        burst(Math.random() < 0.5 ? rnd(0.06, 0.24) * W : rnd(0.76, 0.94) * W, rnd(0.12, 0.36) * H, 110, 430);
        next = clock + rnd(1.3, 2.6);
      }

      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.t += dt;
        if (s.t >= s.life) {
          sparks.splice(i, 1);
          continue;
        }
        const drag = Math.exp(-dt * 2.1);
        s.vx *= drag;
        s.vy = s.vy * drag + 70 * u() * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const k = 1 - s.t / s.life;
        ctx.globalAlpha = k * k * (0.7 + 0.3 * Math.sin(s.t * 30 + i));
        ctx.strokeStyle = s.c;
        ctx.lineWidth = 2.2 * u();
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - s.vx * 0.045, s.y - s.vy * 0.045);
        ctx.stroke();
      }

      ctx.globalCompositeOperation = "source-over";
      for (const l of leaves) {
        l.y += l.vy * u() * dt;
        if (l.y > H + 30) Object.assign(l, leaf(-30));
        const face = Math.cos(clock * l.turn + l.ph); // turning over as it falls
        ctx.globalAlpha = 0.45 + 0.55 * Math.abs(face);
        ctx.fillStyle = face > 0.75 ? "#fffdf2" : l.c; // catches the light
        ctx.save();
        ctx.translate(l.x + Math.sin(clock * 0.9 + l.ph) * l.sway, l.y);
        ctx.rotate(l.rot + clock * 0.5);
        ctx.scale(face * u(), u());
        ctx.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", size);
    };
  }, []);
  return <canvas ref={ref} className="pr-fill pr-leaf" aria-hidden />;
}
