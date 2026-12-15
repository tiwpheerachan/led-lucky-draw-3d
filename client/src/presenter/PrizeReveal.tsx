// client/src/presenter/PrizeReveal.tsx
// The prize preview on the LED screen: a black-and-gold foil pack tears open by itself, a premium collectible
// card rises out, turns over and shows the prize, a cut-out product standing out of a holographic window.
// Every beat has its own sound (see shared/revealSfx.ts).

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CardPack, type Pack, type PackCard, type PackCue } from "@/components/ui/card-pack";
import {
  armRevealAudio,
  onRevealAudioState,
  sfxFlip,
  sfxOpen,
  sfxPackArrive,
  sfxReveal,
  sfxRise,
  sfxTear,
} from "../shared/revealSfx";
import { isDeadPicture } from "../shared/api";
// Bundled, so the screen doesn't depend on the venue's internet: Trirong (an elegant Thai serif) for names,
// Kanit (clean, modern) for the small print.
import "@fontsource/trirong/600.css";
import "@fontsource/trirong/700.css";
import "@fontsource/trirong/800.css";
import "@fontsource/kanit/300.css";
import "@fontsource/kanit/400.css";
import "@fontsource/kanit/500.css";

const SERIF = "'Trirong', 'Noto Serif Thai', serif";
const SANS = "'Kanit', 'Prompt', system-ui, sans-serif";

/** Polished gold, with the bright bands a real metallic border throws back. */
const GOLD =
  "linear-gradient(135deg, #6e4a12 0%, #e3bd62 12%, #fff1b8 24%, #c4952f 38%, #8a611c 50%, #efcd74 63%, #fff4c4 74%, #b98a2c 87%, #6e4a12 100%)";
/** Gold for lettering: light from above, a darker band through the middle. */
const GOLD_TEXT = "linear-gradient(180deg, #fff7da 0%, #f4d78f 40%, #c8952e 64%, #f7df9c 100%)";
const GOLD_CONFETTI = ["#fff3c4", "#f3d27a", "#e0b453", "#b8862c", "#ffffff", "#d8dbe6", "#f8e7b0"];
const GOLD_RAYS =
  "repeating-conic-gradient(from 0deg, rgba(255,222,150,.42) 0 5deg, rgba(255,222,150,0) 5deg 15deg)";

const goldText: CSSProperties = {
  backgroundImage: GOLD_TEXT,
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  color: "transparent",
};

/** How long the opened card stays up before the screen goes back to the globe. */
const HOLD_MS = 5000;
const FADE_MS = 700;

/* =========================
   The full-screen preview
========================= */
export function PrizePreviewFullscreen({
  open,
  prizeId,
  prizeQty,
  prizeName,
  prizeImg,
  prizeIndex,
  onDone,
}: {
  open: boolean;
  /** The card has been up for HOLD_MS: time for the globe. */
  onDone: () => void;
  prizeId?: string;
  prizeQty?: number;
  prizeName: string;
  prizeImg: string;
  prizeIndex?: number;
}) {
  const [soundLocked, setSoundLocked] = useState(true);
  useEffect(() => {
    armRevealAudio();
    return onRevealAudioState((s) => setSoundLocked(s !== "running"));
  }, []);

  // each opening plays from the start; closing fades out to the globe behind
  const [show, setShow] = useState({ up: open, run: 0 });
  useEffect(() => {
    if (open) {
      setShow((s) => ({ up: true, run: s.run + 1 }));
      return;
    }
    const t = setTimeout(() => setShow((s) => ({ ...s, up: false })), FADE_MS);
    return () => clearTimeout(t);
  }, [open]);

  const cardKey = `${show.run}/${prizeId || prizeName}-${prizeIndex ?? ""}`;
  const [landed, setLanded] = useState(""); // the card that has turned over
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!open || landed !== cardKey) return; // another prize was picked: its own card starts the wait again
    const t = setTimeout(() => done.current(), HOLD_MS);
    return () => clearTimeout(t);
  }, [open, landed, cardKey]);

  // for the operator: browsers keep sound off until the page is clicked once, so say so whatever is on screen
  const hint = soundLocked && (
    <div
      style={{
        position: "absolute", left: "2vh", top: "2vh", zIndex: 10000,
        padding: ".35em 1em", borderRadius: 999,
        background: "rgba(0,0,0,.7)", border: "1px solid rgba(255,255,255,.3)",
        color: "#fff", fontFamily: SANS, fontSize: "clamp(14px, 2.2vh, 40px)",
      }}
    >
      🔇 ยังไม่มีเสียง คลิกหน้าจอนี้ 1 ครั้งเพื่อเปิดเสียง
    </div>
  );
  if (!open && !show.up) return hint || null;

  return (
    <>
    {hint}
    <div
      style={{
        position: "absolute", inset: 0, zIndex: 9999, overflow: "hidden",
        background:
          "radial-gradient(70% 60% at 50% 42%, rgba(110,14,16,.72) 0%, rgba(48,4,8,.93) 58%, rgba(22,2,4,.97) 100%)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
        animation: "prFade .9s cubic-bezier(.22,1,.36,1) backwards",
        opacity: open ? 1 : 0,
        transition: `opacity ${FADE_MS}ms ease`,
      }}
    >
      <style>{`
        @keyframes prFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes prBeam { 0%,100% { opacity: .75; } 50% { opacity: 1; } }
      `}</style>

      {/* a spotlight falling from above */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute", left: "50%", top: "-20%", width: "90vh", height: "120vh", translate: "-50% 0",
          background: "radial-gradient(50% 60% at 50% 0%, rgba(255,232,180,.20), rgba(255,232,180,.06) 45%, transparent 75%)",
          filter: "blur(10px)", pointerEvents: "none",
          animation: "prBeam 6s ease-in-out infinite",
        }}
      />
      <GoldDust />

      <PrizePackReveal
        key={cardKey}
        onLanded={() => setLanded(cardKey)}
        prizeName={prizeName}
        prizeImg={prizeImg}
        prizeIndex={prizeIndex}
        prizeQty={prizeQty}
      />
    </div>
    </>
  );
}

/* =========================
   Gold dust drifting up through the light, with a few soft bokeh discs
========================= */
export function GoldDust() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0;
    let H = 0;
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth;
      H = cv.clientHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    addEventListener("resize", size);

    const COLORS = ["255,231,168", "245,210,122", "255,246,220", "232,185,90"];
    const motes = Array.from({ length: 90 }, () => ({
      x: Math.random() * W, y: Math.random() * H,
      r: 0.5 + Math.random() * 1.8,
      vy: 6 + Math.random() * 22,
      ph: Math.random() * Math.PI * 2,
      tw: 0.6 + Math.random() * 1.8,
      c: COLORS[(Math.random() * COLORS.length) | 0],
    }));
    const bokeh = Array.from({ length: 12 }, () => ({
      x: Math.random() * W, y: Math.random() * H,
      r: 18 + Math.random() * 60,
      vx: (Math.random() - 0.5) * 6, vy: -2 - Math.random() * 5,
      a: 0.03 + Math.random() * 0.06,
      c: COLORS[(Math.random() * COLORS.length) | 0],
    }));

    let raf = 0;
    let then = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = "lighter";
      for (const b of bokeh) {
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.y < -b.r) { b.y = H + b.r; b.x = Math.random() * W; }
        const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        g.addColorStop(0, `rgba(${b.c},${b.a})`);
        g.addColorStop(0.7, `rgba(${b.c},${b.a * 0.5})`);
        g.addColorStop(1, `rgba(${b.c},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      const t = now / 1000;
      for (const m of motes) {
        m.y -= m.vy * dt;
        m.x += Math.sin(t * 0.6 + m.ph) * 8 * dt;
        if (m.y < -4) { m.y = H + 4; m.x = Math.random() * W; }
        const a = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * m.tw + m.ph));
        ctx.fillStyle = `rgba(${m.c},${(a * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", size);
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}

/* =========================
   The pack and the card
========================= */
function PrizePackReveal({
  prizeName,
  prizeImg,
  prizeIndex,
  prizeQty,
  onLanded,
}: {
  onLanded: () => void;
  prizeName: string;
  prizeImg: string;
  prizeIndex?: number;
  prizeQty?: number;
}) {
  const [revealed, setRevealed] = useState(false);
  const label = typeof prizeIndex === "number" ? `รางวัลที่ ${prizeIndex}` : "รางวัลพิเศษ";

  // The pack's arrival swell; on a timer so React's double-run of effects in development plays it once.
  useEffect(() => {
    const t = setTimeout(sfxPackArrive, 60);
    return () => clearTimeout(t);
  }, []);

  const packs = useMemo<Pack[]>(
    () => [
      {
        name: label,
        color:
          "radial-gradient(120% 70% at 28% 18%, #3b3448 0%, #1a1622 42%, #0a090e 100%)",
        cards: [
          {
            src: prizeImg,
            alt: prizeName,
            name: prizeName || "—",
            no: label,
            tag: `${Math.max(1, prizeQty || 1)}`,
            tone: GOLD,
            fit: "contain",
            rare: true,
            // just enough rainbow to catch the light as it moves; the product stays true to colour
            foil: 0.1,
          },
        ],
      },
    ],
    [label, prizeImg, prizeName, prizeQty],
  );

  const onCue = (c: PackCue) => {
    if (c.cue === "tear") sfxTear(c.ms);
    else if (c.cue === "open") sfxOpen();
    else if (c.cue === "rise") sfxRise();
    else if (c.cue === "flip") sfxFlip(c.ms);
    else if (c.cue === "land") sfxReveal();
  };

  return (
    <div
      style={{
        position: "absolute", inset: 0, zIndex: 1,
        fontFamily: SERIF,
        // sizes for an LED wall (set here, not as Tailwind classes: Tailwind only scans src/components)
        ["--pack-y" as any]: "46%",
        ["--pack" as any]: "min(24rem, 34vh)",
        ["--card" as any]: "min(32rem, 47vh)",
        ["--pack-title" as any]: "clamp(1.4rem, 3.8vh, 2.7rem)",
        ["--pack-small" as any]: "clamp(10px, 1.35vh, 15px)",
      }}
    >
      <style>{`
        @keyframes prGlare { from { translate: -220% 0; } to { translate: 480% 0; } }
        @keyframes prSpin { to { rotate: 360deg; } }
        @keyframes prHalo { 0%,100% { opacity: .8; scale: 1; } 50% { opacity: 1; scale: 1.05; } }
        @keyframes prTwinkle { 0%,100% { opacity: .3; scale: .7; } 50% { opacity: 1; scale: 1; } }
        .prGlare { animation: prGlare 1.5s cubic-bezier(.45,0,.2,1) .35s both; }
        .card-pack[data-phase="dealt"] .prGlare { animation: prGlare 1.5s cubic-bezier(.45,0,.2,1) .1s both, prGlare 1.9s cubic-bezier(.45,0,.2,1) 6s infinite; }
        .prHolo { animation: prSpin 22s linear infinite; }
        .prBurst { animation: prSpin 90s linear infinite; }
        @media (prefers-reduced-motion: reduce) { .prGlare, .prHolo, .prBurst, .prHaloAnim, .prTwinkle { animation: none !important; } }
      `}</style>

      {/* a warm halo that blooms behind the card once it has turned, and the glow it throws on the floor */}
      <div
        aria-hidden="true"
        className={revealed ? "prHaloAnim" : undefined}
        style={{
          position: "absolute", left: "50%", top: "var(--pack-y)",
          width: "min(70rem, 100vh)", aspectRatio: "1", translate: "-50% -50%",
          borderRadius: "50%", pointerEvents: "none",
          background: "radial-gradient(closest-side, rgba(255,226,160,.30), rgba(255,200,120,.12) 45%, transparent 75%)",
          opacity: revealed ? 1 : 0,
          transition: "opacity 1.6s cubic-bezier(.22,1,.36,1)",
          animation: revealed ? "prHalo 6s ease-in-out infinite" : undefined,
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute", left: "50%", top: "calc(var(--pack-y) + 36vh)",
          width: "46vh", height: "5vh", translate: "-50% -50%",
          background: "radial-gradient(closest-side, rgba(255,214,140,.28), transparent)",
          filter: "blur(6px)", pointerEvents: "none",
          opacity: revealed ? 1 : 0, transition: "opacity 1.6s ease",
        }}
      />

      <CardPack
        packs={packs}
        autoOpen
        autoOpenDelay={1600}
        tearMs={1500}
        pace={1.3}
        startScale={0.6}
        float
        showAgain={false}
        packTag="LUCKY DRAW"
        packHint="PREMIUM COLLECTION"
        packInk="#f0d58f"
        emblemStops={["#fff7d6", "#f0cf78", "#a8792a", "#f7e2a2", "#c99a3c", "#fff4cc"]}
        confettiColors={GOLD_CONFETTI}
        raysBackground={GOLD_RAYS}
        renderFace={(c) => <PrizeFace card={c} />}
        renderBack={() => <CardBack />}
        onCue={onCue}
        onRevealed={() => {
          setRevealed(true);
          onLanded();
        }}
      />

    </div>
  );
}

/* =========================
   The card face: gold border, dark body, the prize standing out of a holographic window
========================= */
function PrizeFace({ card }: { card: PackCard }) {
  const [noImg, setNoImg] = useState(!card.src);
  const year = new Date().getFullYear();

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", padding: "1.7%", background: GOLD, borderRadius: "inherit" }}>
      {/* the bevel on the gold */}
      <div aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: "inherit", boxShadow: "inset 0 0 0 1px rgba(255,248,220,.7), inset 0 0 0 2px rgba(90,60,10,.35)", pointerEvents: "none" }} />

      <div
        style={{
          position: "relative", height: "100%",
          borderRadius: "5.5%/4%",
          background: "radial-gradient(120% 80% at 50% 0%, #232742 0%, #12142a 45%, #07080f 100%)",
          boxShadow: "inset 0 0 0 1px rgba(255,236,180,.55), inset 0 0 0 3px rgba(0,0,0,.55), inset 0 0 30px rgba(0,0,0,.7)",
          display: "flex", flexDirection: "column",
          padding: "5.5% 6% 4.8%", gap: "2.4%",
        }}
      >
        {/* fine engraved lines across the body */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, borderRadius: "inherit", opacity: 0.5, pointerEvents: "none", background: "repeating-linear-gradient(135deg, rgba(255,230,170,.035) 0 1px, transparent 1px 7px)" }} />

        {/* header */}
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span style={{ ...goldText, fontFamily: SANS, fontWeight: 500, fontSize: "clamp(13px, 2vh, 22px)", letterSpacing: ".02em", lineHeight: 1.4 }}>
            {card.no}
          </span>
          <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
            {[0, 1, 2].map((i) => (
              <Gem key={i} />
            ))}
          </span>
        </div>
        <Rule />

        {/* the art window; the product is drawn on top of it and breaks out over its top edge */}
        <div style={{ position: "relative", flex: 1, minHeight: 0, marginTop: "2%" }}>
          <div style={{ position: "absolute", inset: 0, padding: 1.5, borderRadius: "5%/4%", background: GOLD }}>
            <div
              style={{
                position: "relative", width: "100%", height: "100%", overflow: "hidden",
                borderRadius: "inherit",
                background: "radial-gradient(85% 75% at 50% 42%, #3a3160 0%, #1a1836 55%, #0b0b18 100%)",
              }}
            >
              {/* holographic foil, slowly turning */}
              <div aria-hidden="true" className="prHolo" style={{ position: "absolute", inset: "-60%", opacity: 0.2, mixBlendMode: "color-dodge", filter: "blur(18px)", background: "conic-gradient(from 0deg, #ff9ad5, #ffe48a, #8dffcf, #8ad8ff, #c39bff, #ff9ad5)" }} />
              {/* sunburst */}
              <div aria-hidden="true" className="prBurst" style={{ position: "absolute", inset: "-40%", background: "repeating-conic-gradient(from 0deg, rgba(255,226,150,.14) 0 3deg, transparent 3deg 10deg)", WebkitMaskImage: "radial-gradient(closest-side, #000 20%, transparent 85%)", maskImage: "radial-gradient(closest-side, #000 20%, transparent 85%)" }} />
              {/* glitter */}
              <div aria-hidden="true" style={{ position: "absolute", inset: 0, opacity: 0.35, backgroundImage: "radial-gradient(circle, rgba(255,255,255,.9) 0.8px, transparent 1.2px), radial-gradient(circle, rgba(255,230,170,.8) 0.6px, transparent 1px)", backgroundSize: "23px 23px, 37px 37px", backgroundPosition: "0 0, 11px 17px", WebkitMaskImage: "radial-gradient(70% 70% at 50% 45%, #000, transparent)", maskImage: "radial-gradient(70% 70% at 50% 45%, #000, transparent)" }} />
              {/* the light the product stands in, and its shadow on the floor */}
              <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "radial-gradient(45% 38% at 50% 40%, rgba(255,240,205,.32), transparent 70%)" }} />
              <div aria-hidden="true" style={{ position: "absolute", left: "18%", right: "18%", bottom: "7%", height: "9%", background: "radial-gradient(closest-side, rgba(0,0,0,.6), transparent)" }} />
            </div>
          </div>

          {noImg ? (
            // no picture, or a dead link: the emblem, never a picture of some other product
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <svg viewBox="0 0 100 100" style={{ width: "52%", filter: "drop-shadow(0 0 22px rgba(255,214,140,.5))" }} aria-hidden="true">
                <path d="M50 4 C56 34 66 44 96 50 C66 56 56 66 50 96 C44 66 34 56 4 50 C34 44 44 34 50 4 Z" fill="url(#prGem)" />
              </svg>
            </div>
          ) : (
            <img
              src={card.src}
              alt={card.alt}
              draggable={false}
              onLoad={(e) => isDeadPicture(e.currentTarget) && setNoImg(true)}
              onError={() => setNoImg(true)}
              style={{
                // inside the window, standing on its floor shadow
                position: "absolute", left: "7%", top: "7%",
                width: "86%", height: "84%", objectFit: "contain", objectPosition: "50% 100%",
                filter: "drop-shadow(0 20px 22px rgba(0,0,0,.55)) drop-shadow(0 0 26px rgba(255,220,150,.16))",
                zIndex: 2,
              }}
            />
          )}
        </div>

        {/* name plate */}
        <div
          style={{
            position: "relative", marginTop: "2%",
            padding: ".45em .8em .5em",
            borderRadius: 12,
            background: "linear-gradient(180deg, rgba(255,255,255,.07), rgba(0,0,0,.28))",
            border: "1px solid rgba(233,196,106,.6)",
            boxShadow: "inset 0 1px 0 rgba(255,245,215,.15), 0 6px 16px -8px rgba(0,0,0,.8)",
            textAlign: "center",
          }}
        >
          <div
            style={{
              ...goldText,
              fontFamily: SERIF, fontWeight: 700,
              fontSize: "clamp(18px, 3.2vh, 36px)", lineHeight: 1.35,
              display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
              filter: "drop-shadow(0 2px 0 rgba(0,0,0,.45))",
            }}
          >
            {card.name}
          </div>
        </div>

        {/* footer */}
        <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontFamily: SANS, color: "rgba(241,220,162,.72)", fontSize: "clamp(10px, 1.45vh, 15px)", letterSpacing: ".06em" }}>
          <span style={{ fontWeight: 300 }}>LUCKY DRAW · {year}</span>
          <span style={{ fontWeight: 500, color: "#f3dea5", padding: ".1em .7em", borderRadius: 999, border: "1px solid rgba(233,196,106,.45)", letterSpacing: ".02em" }}>
            จำนวน {card.tag} รางวัล
          </span>
        </div>

        {/* a band of light sweeps across as the card lands, then again every few seconds */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, overflow: "hidden", borderRadius: "inherit", pointerEvents: "none", zIndex: 3 }}>
          <div className="prGlare" style={{ position: "absolute", top: "-20%", bottom: "-20%", left: 0, width: "34%", rotate: "18deg", background: "linear-gradient(90deg, transparent, rgba(255,250,235,.22) 40%, rgba(255,255,255,.38) 50%, rgba(255,250,235,.22) 60%, transparent)", mixBlendMode: "screen" }} />
        </div>
      </div>
    </div>
  );
}

function Rule() {
  return <div aria-hidden="true" style={{ position: "relative", height: 1, background: "linear-gradient(90deg, transparent, rgba(233,196,106,.85) 20%, rgba(255,240,200,1) 50%, rgba(233,196,106,.85) 80%, transparent)" }} />;
}

function Gem() {
  return (
    <svg viewBox="0 0 20 20" width="1.05em" height="1.05em" aria-hidden="true" style={{ fontSize: "clamp(12px, 1.8vh, 20px)", filter: "drop-shadow(0 0 4px rgba(255,214,140,.5))" }}>
      <defs>
        <linearGradient id="prGem" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff7d6" />
          <stop offset=".45" stopColor="#e9c46a" />
          <stop offset="1" stopColor="#9a6c20" />
        </linearGradient>
      </defs>
      <path d="M10 1 L19 10 L10 19 L1 10 Z" fill="url(#prGem)" />
      <path d="M10 1 L13 10 L10 19 L7 10 Z" fill="rgba(255,255,255,.35)" />
    </svg>
  );
}

/* =========================
   The card back: gold border, navy body, a woven gold pattern and the emblem
========================= */
function CardBack() {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", padding: "1.7%", background: GOLD }}>
      <div style={{ position: "relative", height: "100%", borderRadius: "5.5%/4%", overflow: "hidden", background: "radial-gradient(90% 70% at 50% 45%, #1f2550 0%, #0e1130 55%, #070818 100%)", boxShadow: "inset 0 0 0 1px rgba(255,236,180,.55)" }}>
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "repeating-linear-gradient(45deg, rgba(233,196,106,.14) 0 1px, transparent 1px 16px), repeating-linear-gradient(-45deg, rgba(233,196,106,.14) 0 1px, transparent 1px 16px)" }} />
        <div aria-hidden="true" style={{ position: "absolute", inset: "6%", borderRadius: "5%/3.6%", border: "1px solid rgba(233,196,106,.6)" }} />
        <div aria-hidden="true" style={{ position: "absolute", inset: "7.5%", borderRadius: "4.5%/3.2%", border: "1px solid rgba(233,196,106,.25)" }} />
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "4%" }}>
          <div style={{ width: "48%", aspectRatio: "1", borderRadius: "50%", padding: 2, background: GOLD, boxShadow: "0 0 40px rgba(255,214,140,.25)" }}>
            <div style={{ width: "100%", height: "100%", borderRadius: "50%", display: "grid", placeItems: "center", background: "radial-gradient(circle at 50% 35%, #2a3170, #0c0f2c 70%)" }}>
              <svg viewBox="0 0 100 100" style={{ width: "62%" }} aria-hidden="true">
                <defs>
                  <linearGradient id="prBackStar" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff7d6" />
                    <stop offset=".5" stopColor="#e3bd62" />
                    <stop offset="1" stopColor="#8a611c" />
                  </linearGradient>
                </defs>
                <path d="M50 4 C56 34 66 44 96 50 C66 56 56 66 50 96 C44 66 34 56 4 50 C34 44 44 34 50 4 Z" fill="url(#prBackStar)" />
              </svg>
            </div>
          </div>
          <div style={{ ...goldText, fontFamily: SANS, fontWeight: 500, letterSpacing: ".35em", fontSize: "clamp(11px, 1.7vh, 18px)", paddingLeft: ".35em" }}>LUCKY DRAW</div>
        </div>
      </div>
    </div>
  );
}
