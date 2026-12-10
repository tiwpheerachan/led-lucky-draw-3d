"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export type PackCard = {
  src: string;
  alt: string;
  name: string;
  no: string;
  rare?: boolean;
  tone?: string;
  /** The line at the bottom of the face. Defaults to "Rare, foil" / "Common". */
  tag?: string;
  /** How the picture fills its box: "cover" (default) crops, "contain" shows all of it (product shots). */
  fit?: "cover" | "contain";
  /** Shown instead of `src` if it fails to load. */
  fallbackSrc?: string;
  /** How strong the rainbow foil is, 0 to 1. Defaults to 0.85 on the rare card, 0.25 on the rest. */
  foil?: number;
};
export type Pack = { name: string; color: string; cards: PackCard[] };

/**
 * The beats of an opening, for syncing sound or anything else to it. `ms` is how long the beat lasts.
 * tear → open (strip flies, light pours out) → rise (cards leave the pack) → deal → flip (each card) → land (rare card)
 */
export type PackCue =
  | { cue: "tear"; ms: number }
  | { cue: "open" }
  | { cue: "rise"; ms: number }
  | { cue: "deal"; ms: number }
  | { cue: "flip"; index: number; ms: number }
  | { cue: "land"; index: number };

type Props = {
  /** The packs, opened one after another. Put the rare card last in each. */
  packs: Pack[];
  className?: string;
  /** Open the sealed pack by itself, without a click (for a screen nobody touches, e.g. an LED wall). */
  autoOpen?: boolean;
  /** How long the sealed pack floats before it opens by itself, in ms. */
  autoOpenDelay?: number;
  /** How long the tear takes when the pack is opened by a click or by itself, in ms. */
  tearMs?: number;
  /** Show the "open another pack" button once the cards are dealt. */
  showAgain?: boolean;
  againLabel?: string;
  /** The small line at the bottom of the sealed pack. */
  packHint?: string;
  /** The small label at the top right of the sealed pack. Defaults to "N cards". */
  packTag?: string;
  /** Called once the last card has turned over. */
  onRevealed?: () => void;
  /** Draws the face of a card in place of the built-in one (name, picture, tag). */
  renderFace?: (card: PackCard, index: number) => ReactNode;
  /** Stretches the opening, the deal and the turn: 1.3 is a little slower and softer. */
  pace?: number;
  /** The confetti's colours. */
  confettiColors?: string[];
  /** The CSS background of the light that spins behind the pack as it opens. */
  raysBackground?: string;
  /** Let the dealt cards drift gently up and down. */
  float?: boolean;
  /** Draws the back of the cards in place of the built-in one. */
  renderBack?: (pack: Pack) => ReactNode;
  /** The colour of the writing and the emblem's stops on the pack, e.g. gold on a black pack. */
  packInk?: string;
  emblemStops?: string[];
  /** Called on each beat of the opening (see PackCue). */
  onCue?: (cue: PackCue) => void;
  /**
   * How big the cards are inside the pack, as a share of their dealt size. Keep them smaller than the pack, or
   * their backs show round its edges as it opens: with --card much bigger than --pack, lower this.
   */
  startScale?: number;
};

const SCENE = "cubic-bezier(0.76, 0, 0.24, 1)";
const OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
const CONFETTI = ["#ff4fa3", "#ffd23f", "#3dd68c", "#3c8bff", "#a066ff", "#ff7a3d", "#ffffff"];

/** The strip above the tear is cut into this many slices, so its torn part can curl like foil. */
const SLICES = 40;
/** The strip's height and where the body starts, as shares of the pack: the strip overlaps the body a little. */
const STRIP = 0.15;
const BODY = 0.13;

// The tear line, in the strip's height (0 top, 1 bottom): a slow wander plus small sharp teeth. The strip's bottom
// and the body's top share it, so the two halves fit together exactly. A fixed seed, so server and client agree.
const noise = (i: number) => {
  const v = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};
const RAG = Array.from({ length: 81 }, (_, i) => {
  const t = i / 80;
  const y = 0.925 + Math.sin(t * 9.3 + 1.2) * 0.025 + (noise(i) - 0.5) * 0.06;
  return { x: t * 100, y: Math.min(0.985, Math.max(0.875, y)) };
});
const pct = (n: number) => `${n.toFixed(3)}%`;
/** The strip: crimped teeth along the top, the tear along the bottom. */
const STRIP_CLIP = (() => {
  const pts: string[] = [];
  for (let i = 0; i <= 28; i++) pts.push(`${pct((i / 28) * 100)} ${i % 2 ? "20%" : "0%"}`);
  for (let i = RAG.length - 1; i >= 0; i--) pts.push(`${pct(RAG[i].x)} ${pct(RAG[i].y * 100)}`);
  return `polygon(${pts.join(",")})`;
})();
/** The body: the tear along the top, crimped teeth along the bottom. */
const BODY_CLIP = (() => {
  const pts = RAG.map((p) => `${pct(p.x)} ${pct(((p.y * STRIP - BODY) / (1 - BODY)) * 100)}`);
  for (let i = 28; i >= 0; i--) pts.push(`${pct((i / 28) * 100)} ${i % 2 ? "96.3%" : "100%"}`);
  return `polygon(${pts.join(",")})`;
})();
/** The torn edge, for the white fibres left along the body. */
const RAG_LINE = RAG.map((p) => `${p.x.toFixed(2)},${(p.y * 100).toFixed(2)}`).join(" ");
/** The inside of the foil: brushed silver, a little crinkled. */
const SILVER =
  "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.5) 18%, rgba(255,255,255,0) 31%, rgba(0,0,0,0.06) 47%, rgba(255,255,255,0.35) 63%, rgba(255,255,255,0) 78%, rgba(0,0,0,0.05) 92%), linear-gradient(180deg, #f1f2f4, #cfd3d9 40%, #eceef1 58%, #b4bac2)";

/**
 * A foil pack of cards to open. Tear it along the top, dragging the strip off with your finger, or just click it,
 * and light leaks through the slit; the strip flies, confetti bursts, the cards rise out and the pack drops
 * away. The cards deal into a hand face down, turn over one by one, and the rare one comes last, in holo foil,
 * with its own burst. Every card tilts and shimmers under the pointer.
 */
export function CardPack({
  packs,
  className = "",
  autoOpen = false,
  autoOpenDelay = 900,
  tearMs = 640,
  showAgain = true,
  againLabel = "Open Another Pack",
  packHint = "Tear along the top to open",
  packTag,
  onRevealed,
  renderFace,
  pace = 1,
  confettiColors = CONFETTI,
  raysBackground,
  float = false,
  renderBack,
  packInk,
  emblemStops = ["#ffffff", "#c9d2ff", "#ffd6f0", "#9fb0d9", "#ffffff"],
  onCue,
  startScale = 0.82,
}: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const packEl = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const slit = useRef<HTMLDivElement>(null);
  const mouth = useRef<HTMLSpanElement>(null);
  const fibres = useRef<HTMLDivElement>(null);
  const slices = useRef<(HTMLDivElement | null)[]>([]);
  // Each slice's two shade layers, looked up once rather than on every frame of the tear.
  const shadeCache = useRef<HTMLElement[][]>([]);
  // The strip's size, measured when a tear starts, and how far the hand has pulled the flap up.
  const geo = useRef({ w: 0, h: 0 });
  const pull = useRef(0);
  const rays = useRef<HTMLDivElement>(null);
  const confetti = useRef<HTMLCanvasElement>(null);
  const cardEls = useRef<(HTMLDivElement | null)[]>([]);
  const [which, setWhich] = useState(0);
  const [phase, setPhase] = useState<"sealed" | "opening" | "dealt">("sealed");
  const [said, setSaid] = useState("");
  // Whether the last deal was a fanned hand, which hangs lower, so the button sits a little further down.
  const [fan, setFan] = useState(false);
  const tear = useRef(0);
  const busy = useRef(false);
  const pack = packs[which % packs.length];
  const colours = useRef(confettiColors);
  colours.current = confettiColors;
  const cueRef = useRef(onCue);
  cueRef.current = onCue;
  const cue = (c: PackCue) => {
    try {
      cueRef.current?.(c);
    } catch {
      /* a listener's mistake mustn't stop the show */
    }
  };
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;

  // Confetti: little pieces of paper with gravity, drag and spin, drawn only while any are in the air.
  const pieces = useRef<{ x: number; y: number; vx: number; vy: number; r: number; vr: number; w: number; h: number; c: string; life: number }[]>([]);
  // Starts the confetti loop; it stops by itself once the last piece has landed.
  const fling = useRef(() => {});
  const burst = (x: number, y: number, count: number, spread = 1) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (let i = 0; i < count; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6 * spread;
      const s = 380 + Math.random() * 620;
      pieces.current.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: Math.random() * 6, vr: (Math.random() - 0.5) * 14, w: 5 + Math.random() * 7, h: 3 + Math.random() * 5, c: colours.current[i % colours.current.length], life: 1 });
    }
    fling.current();
  };
  useEffect(() => {
    const cv = confetti.current!;
    const ctx = cv.getContext("2d")!;
    let raf = 0;
    let then = performance.now();
    let running = false;
    fling.current = () => {
      if (running) return;
      running = true;
      then = performance.now();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(cv.clientWidth * dpr);
      cv.height = Math.round(cv.clientHeight * dpr);
      raf = requestAnimationFrame(frame);
    };
    const frame = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!pieces.current.length) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        running = false;
        return;
      }
      raf = requestAnimationFrame(frame);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      pieces.current = pieces.current.filter((p) => p.life > 0 && p.y < cv.clientHeight + 40);
      for (const p of pieces.current) {
        p.vy += 900 * dt;
        p.vx *= Math.exp(-dt * 1.6);
        p.vy *= Math.exp(-dt * 1.2);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.r += p.vr * dt;
        p.life -= dt * 0.3;
        ctx.setTransform(dpr * Math.cos(p.r), dpr * Math.sin(p.r), -dpr * Math.sin(p.r) * Math.cos(p.r * 2), dpr * Math.cos(p.r) * Math.cos(p.r * 2), p.x * dpr, p.y * dpr);
        ctx.globalAlpha = Math.min(1, p.life * 2);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
    };
    return () => {
      cancelAnimationFrame(raf);
      running = false;
      fling.current = () => {};
    };
  }, []);

  // The sealed pack floats, and leans toward the pointer.
  useEffect(() => {
    const el = stage.current!;
    const look = { x: 0, y: 0, sx: 0, sy: 0 };
    let raf = 0;
    let then = performance.now();
    // The lean eases toward the pointer and stops asking for frames once it has caught up.
    let running = false;
    const wake = () => {
      if (running) return;
      running = true;
      then = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const onMove = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      look.x = ((e.clientX - b.left) / b.width) * 2 - 1;
      look.y = ((e.clientY - b.top) / b.height) * 2 - 1;
      wake();
    };
    const frame = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      const k = 1 - Math.exp(-dt * 5);
      look.sx += (look.x - look.sx) * k;
      look.sy += (look.y - look.sy) * k;
      if (Math.abs(look.x - look.sx) + Math.abs(look.y - look.sy) < 0.002) {
        look.sx = look.x;
        look.sy = look.y;
        running = false;
      } else raf = requestAnimationFrame(frame);
      const p = packEl.current;
      if (p) {
        p.style.setProperty("--ry", `${(look.sx * 14).toFixed(2)}deg`);
        p.style.setProperty("--rx", `${(-look.sy * 10).toFixed(2)}deg`);
        p.style.setProperty("--mx", `${(50 + look.sx * 40).toFixed(1)}%`);
        p.style.setProperty("--my", `${(50 + look.sy * 40).toFixed(1)}%`);
      }
    };
    el.addEventListener("pointermove", onMove);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", onMove);
    };
  }, []);

  const measure = () => {
    if (strip.current) geo.current = { w: strip.current.offsetWidth, h: strip.current.offsetHeight };
  };

  // How far the strip is torn, 0 to 1, and how far the hand has lifted it, in pixels. The tear runs left to
  // right; behind it the free flap curls back over itself round a fold that travels with the tear (each slice
  // sits on a cylinder at the tear, then lies flat beyond it, silver side up), rising toward the hand.
  const setTear = (p: number, up = 0) => {
    tear.current = p;
    pull.current = up;
    if (!geo.current.w) measure();
    const { w, h } = geo.current;
    if (!w) return;
    const sw = w / SLICES;
    const front = p * (w + sw);
    const r = w * 0.055;
    const lift = up * 0.8 + p * h * 0.3;
    const lean = Math.min(0.6, p * 0.18 + up / (h * 14));
    for (let i = 0; i < SLICES; i++) {
      const sl = slices.current[i];
      if (!sl) continue;
      const mid = (i + 0.5) * sw;
      const s = front - mid;
      const shades = (shadeCache.current[i] ??= Array.from(sl.querySelectorAll<HTMLElement>("[data-shade]")));
      if (s <= 0) {
        if (sl.style.transform) {
          sl.style.transform = "";
          shades.forEach((x) => (x.style.opacity = "0"));
        }
        continue;
      }
      const th = Math.min(Math.PI, s / r);
      const k = th / Math.PI;
      let x: number;
      let y: number;
      let z: number;
      if (s < Math.PI * r) {
        x = front - r * Math.sin(th);
        y = -lift * k;
        z = r * (1 - Math.cos(th));
      } else {
        const d = s - Math.PI * r;
        x = front + d * Math.cos(lean);
        y = -lift - d * Math.sin(lean);
        z = 2 * r;
      }
      sl.style.transform = `translate3d(${(x - mid).toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateZ(${(-lean * k).toFixed(4)}rad) rotateY(${th.toFixed(4)}rad)`;
      // The foil darkens as it turns away from the light; the silver is darkest edge on.
      shades[0].style.opacity = (0.5 * Math.sin(th / 2) ** 2).toFixed(3);
      shades[1].style.opacity = (0.45 * Math.cos(th / 2) ** 2).toFixed(3);
    }
    const open = Math.min(1, front / w);
    const hide = `inset(0 ${((1 - open) * 100).toFixed(2)}% 0 0)`;
    if (mouth.current) mouth.current.style.clipPath = hide;
    if (fibres.current) fibres.current.style.clipPath = hide;
    if (slit.current) {
      slit.current.style.opacity = String(Math.min(1, p * 1.6));
      slit.current.style.transform = `scaleX(${open.toFixed(3)})`;
    }
    if (rays.current) rays.current.style.opacity = String(p * 0.35);
  };

  // Whether the cards fit side by side in a row with room to spare; if not (phones, tablets upright) they're
  // dealt into a fanned hand.
  const fits = (n: number) => {
    const w = stage.current!.clientWidth;
    const card = cardEls.current[0]!.offsetWidth;
    return n * card + (n - 1) * Math.min(28, w * 0.02) <= w * 0.92;
  };
  // Where each card ends up: a row when it fits, otherwise a hand fanned as wide as the screen allows.
  const spot = (i: number, n: number, row: boolean) => {
    const w = stage.current!.clientWidth;
    const mid = (n - 1) / 2;
    const card = cardEls.current[i]!.offsetWidth;
    if (row) return { x: (i - mid) * (card + Math.min(28, w * 0.02)), y: 10, r: (i - mid) * 1.2 };
    const step = Math.min(card * 0.6, Math.max(card * 0.28, (w * 0.88 - card) / Math.max(1, n - 1)));
    return { x: (i - mid) * step, y: Math.abs(i - mid) ** 2 * 8 + 10, r: (i - mid) * 6 };
  };

  const open = async () => {
    if (busy.current || phase !== "sealed") return;
    // Unmounted (e.g. the screen moved on before an automatic open fired): nothing to animate.
    if (!stage.current || !packEl.current) return;
    busy.current = true;
    setPhase("opening");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const d = (ms: number) => (reduced ? 1 : ms * pace);
    const st = stage.current!;
    const pk = packEl.current!;
    const pb = pk.getBoundingClientRect();
    const sb = st.getBoundingClientRect();
    // Finish the tear, the hand lifting as it goes, then the torn strip flies off.
    measure();
    const from = tear.current;
    const lifted = pull.current;
    const goal = Math.max(lifted, geo.current.h * 1.4);
    cue({ cue: "tear", ms: d(tearMs * (1 - from) + 1) });
    await new Promise<void>((done) => {
      const t0 = performance.now();
      const run = (now: number) => {
        const t = Math.min(1, (now - t0) / d(tearMs * (1 - from) + 1));
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        setTear(from + (1 - from) * e, lifted + (goal - lifted) * e);
        if (t < 1) requestAnimationFrame(run);
        else done();
      };
      requestAnimationFrame(run);
    });
    cue({ cue: "open" });
    strip.current?.animate([{ transform: "translate(0, 0) rotate(0deg)", opacity: 1 }, { transform: "translate(90px, -240px) rotate(32deg)", opacity: 0, offset: 1 }], { duration: d(760), easing: OUT, fill: "forwards" });
    burst(pb.left - sb.left + pb.width / 2, pb.top - sb.top + pb.height * 0.1, 120);
    rays.current?.animate([{ opacity: 0.35, scale: 0.6 }, { opacity: 0.9, scale: 1.15, offset: 0.3 }, { opacity: 0, scale: 1.4 }], { duration: d(1800), easing: "ease-out", fill: "forwards" });
    // The cards rise out of the pack, one after another.
    const n = pack.cards.length;
    cue({ cue: "rise", ms: d(650) });
    const rise = cardEls.current.slice(0, n).map((c, i) =>
      c!.animate([{ transform: `translate(-50%, -50%) scale(${startScale})` }, { transform: `translate(-50%, calc(-50% - ${pb.height * 0.6}px)) scale(${startScale * 1.05}) rotate(${(i - (n - 1) / 2) * 3}deg)` }], {
        duration: d(650),
        delay: d(i * 90),
        easing: OUT,
        fill: "forwards",
      }).finished,
    );
    await new Promise((r) => setTimeout(r, d(420)));
    // The empty pack drops away.
    pk.animate([{ translate: "-50% -50%", rotate: "0deg" }, { translate: `-50% calc(-50% + ${sb.height}px)`, rotate: "9deg" }], { duration: d(900), easing: SCENE, fill: "forwards" });
    await Promise.all(rise);
    if (!stage.current) return;
    // Dealt into a hand, face down, all together like a fan opening: they leave and arrive as one, so no card
    // ever crosses another on its way. The turn starts as they settle, not after, so there's no dead beat.
    const row = fits(n);
    setFan(!row);
    cue({ cue: "deal", ms: d(800) });
    const dealt = Promise.all(
      cardEls.current.slice(0, n).map((c, i) => {
        const s = spot(i, n, row);
        const now = getComputedStyle(c!).transform;
        return c!.animate([{ transform: now }, { transform: `translate(calc(-50% + ${s.x}px), calc(-50% + ${s.y}px)) rotate(${s.r}deg)` }], { duration: d(800), easing: SCENE, fill: "forwards" }).finished;
      }),
    );
    await new Promise((r) => setTimeout(r, d(620)));
    // Then turned over in a wave, left to right, at one steady pace. The rare card is last in the wave and
    // doesn't wait: it lifts a little as it turns and bursts as it lands.
    await Promise.all(
      cardEls.current.slice(0, n).map((c, i) => {
        const inner = c!.firstElementChild as HTMLElement;
        const rare = pack.cards[i].rare;
        const delay = d(i * 120);
        setTimeout(() => stage.current && cue({ cue: "flip", index: i, ms: d(720) }), delay);
        if (rare)
          setTimeout(() => {
            if (!stage.current) return;
            cue({ cue: "land", index: i });
            const cb = c!.getBoundingClientRect();
            burst(cb.left - sb.left + cb.width / 2, cb.top - sb.top + cb.height * 0.4, 90, 2.2);
          }, delay + d(460));
        return inner.animate([{ transform: "rotateY(180deg)" }, { transform: rare ? "rotateY(0deg) scale(1.08)" : "rotateY(0deg)", offset: 0.75 }, { transform: "rotateY(0deg)" }], { duration: d(720), delay, easing: SCENE, fill: "forwards" }).finished;
      }),
    );
    await dealt;
    setSaid(`You got ${pack.cards.map((c) => c.name).join(", ")}.`);
    setPhase("dealt");
    busy.current = false;
    revealed.current?.();
  };

  // Opens by itself when asked to: once for each pack, after it has floated for a beat.
  useEffect(() => {
    if (!autoOpen || phase !== "sealed") return;
    const t = setTimeout(() => open(), autoOpenDelay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `open` is rebuilt each render; the pack is what matters
  }, [autoOpen, autoOpenDelay, phase, which]);

  // Once dealt, the hand answers the pointer as one: every card lifts by how near the pointer is to it, falling
  // off smoothly to either side, so sliding across sends a soft wave through the hand, and the card under the
  // pointer tilts toward it. All of it eases on one clock and stops asking for frames once settled.
  useEffect(() => {
    if (phase !== "dealt") return;
    const st = stage.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cards = cardEls.current.slice(0, pack.cards.length).map((el) => ({
      el: el!,
      face: el!.firstElementChild!.firstElementChild as HTMLElement,
      lift: 0,
      tx: 0,
      ty: 0,
      goal: { lift: 0, tx: 0, ty: 0 },
    }));
    // The cards don't move once dealt, so their boxes are measured on the first move and again after a resize.
    let boxes: DOMRect[] | null = null;
    let raf = 0;
    let then = performance.now();
    let running = false;
    const frame = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      const k = reduced ? 1 : 1 - Math.exp(-dt * 11);
      let moving = false;
      for (const c of cards) {
        c.lift += (c.goal.lift - c.lift) * k;
        c.tx += (c.goal.tx - c.tx) * k;
        c.ty += (c.goal.ty - c.ty) * k;
        if (Math.abs(c.goal.lift - c.lift) + Math.abs(c.goal.tx - c.tx) + Math.abs(c.goal.ty - c.ty) > 0.02) moving = true;
        else Object.assign(c, c.goal);
        c.face.style.transform = `translate3d(0, ${(-c.lift).toFixed(2)}px, 0) rotateX(${c.tx.toFixed(2)}deg) rotateY(${c.ty.toFixed(2)}deg)`;
      }
      if (moving) raf = requestAnimationFrame(frame);
      else running = false;
    };
    const wake = () => {
      if (running) return;
      running = true;
      then = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const onMove = (e: PointerEvent) => {
      if (!boxes) boxes = cards.map((c) => c.el.getBoundingClientRect());
      const bx = boxes;
      const w = bx[0].width;
      const top = Math.min(...bx.map((b) => b.top));
      const bottom = Math.max(...bx.map((b) => b.bottom));
      const near = e.clientY > top - 60 && e.clientY < bottom + 60 && e.clientX > bx[0].left - w * 0.6 && e.clientX < bx[bx.length - 1].right + w * 0.6;
      // The card under the pointer: the topmost one, where a fanned hand overlaps.
      let hit = -1;
      bx.forEach((b, i) => {
        if (e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom) hit = i;
      });
      cards.forEach((c, i) => {
        const b = bx[i];
        const d = (e.clientX - (b.left + b.width / 2)) / (w * 0.85);
        c.goal.lift = near && !reduced ? 16 * Math.exp(-d * d) : near && i === hit ? 10 : 0;
        c.goal.tx = i === hit && !reduced ? ((e.clientY - b.top) / b.height - 0.5) * -12 : 0;
        c.goal.ty = i === hit && !reduced ? ((e.clientX - b.left) / b.width - 0.5) * 14 : 0;
      });
      wake();
    };
    const onLeave = () => {
      cards.forEach((c) => (c.goal = { lift: 0, tx: 0, ty: 0 }));
      wake();
    };
    const onResize = () => (boxes = null);
    st.addEventListener("pointermove", onMove);
    st.addEventListener("pointerleave", onLeave);
    addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      st.removeEventListener("pointermove", onMove);
      st.removeEventListener("pointerleave", onLeave);
      removeEventListener("resize", onResize);
    };
  }, [phase, pack.cards.length]);

  const again = async () => {
    if (busy.current) return;
    busy.current = true;
    // The button leaves with the click; the cards stay shown while they fall away.
    setPhase("opening");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const h = stage.current!.clientHeight;
    await Promise.all(
      cardEls.current.slice(0, pack.cards.length).map((c, i) => {
        const now = getComputedStyle(c!).transform;
        return c!.animate([{ transform: now, opacity: 1 }, { transform: `translate(-50%, ${h}px) rotate(${(i - 2) * 9}deg)`, opacity: 1 }], { duration: reduced ? 1 : 700, delay: reduced ? 0 : i * 50, easing: SCENE, fill: "forwards" }).finished;
      }),
    );
    // Reset everything for the next pack, which rises in from below.
    // The old cards aren't reset: the next pack's cards are new elements, so the old ones stay off below until
    // they're gone, rather than snapping back to the middle where the rising pack would show them.
    packEl.current?.getAnimations().forEach((a) => a.cancel());
    strip.current?.getAnimations().forEach((a) => a.cancel());
    rays.current?.getAnimations().forEach((a) => a.cancel());
    setTear(0, 0);
    setSaid("");
    setWhich((w) => w + 1);
    setPhase("sealed");
    packEl.current?.animate([{ translate: `-50% calc(-50% + ${h * 0.7}px)`, opacity: 0 }, { translate: "-50% -50%", opacity: 1 }], { duration: reduced ? 1 : 900, easing: OUT });
    busy.current = false;
  };

  // Tearing by hand: press on the strip and drag right along the perforation.
  const drag = useRef<{ x: number; y: number; w: number; moved: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (phase !== "sealed" || busy.current) return;
    const b = packEl.current!.getBoundingClientRect();
    if (e.clientY > b.top + b.height * 0.24) return;
    packEl.current!.setPointerCapture(e.pointerId);
    measure();
    drag.current = { x: e.clientX, y: e.clientY, w: b.width, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = Math.max(0, Math.min(1, (e.clientX - drag.current.x) / (drag.current.w * 0.8)));
    if (p > 0.02) drag.current.moved = true;
    // Lifting the hand lifts the flap; it can't be pushed down into the pack.
    setTear(p, Math.max(0, Math.min(geo.current.h * 4, drag.current.y - e.clientY)) * Math.min(1, p * 6));
    if (p >= 1) {
      drag.current = null;
      open();
    }
  };
  const onUp = () => {
    const dr = drag.current;
    drag.current = null;
    if (!dr) return;
    if (tear.current > 0.55) open();
    else if (dr.moved) {
      // Not far enough: the strip settles back.
      const from = tear.current;
      const up = pull.current;
      const t0 = performance.now();
      const run = (now: number) => {
        const t = Math.min(1, (now - t0) / 380);
        setTear(from * (1 - t) ** 2, up * (1 - t) ** 2);
        if (t < 1) requestAnimationFrame(run);
      };
      requestAnimationFrame(run);
    }
  };

  const foil = (color: string) => ({
    background: `radial-gradient(70% 50% at var(--mx,50%) var(--my,40%), rgba(255,255,255,0.45), rgba(255,255,255,0) 60%), repeating-linear-gradient(118deg, rgba(255,255,255,0) 0 9px, rgba(255,255,255,0.07) 10px 11px, rgba(0,0,0,0.05) 12px 14px), linear-gradient(90deg, rgba(0,0,0,0.28), rgba(0,0,0,0) 14%, rgba(0,0,0,0) 86%, rgba(0,0,0,0.3)), ${color}`,
  });

  return (
    <div ref={stage} data-phase={phase} data-float={float ? "" : undefined} className={`card-pack relative size-full touch-pan-y select-none [perspective:90rem] ${className}`}>
      {/* The light behind it all when the pack opens. */}
      <div ref={rays} aria-hidden="true" style={raysBackground ? { background: raysBackground } : undefined} className="pointer-events-none absolute top-[var(--pack-y,40%)] left-1/2 size-[min(120vmin,70rem)] -translate-1/2 rounded-full opacity-0 [background:repeating-conic-gradient(from_0deg,rgba(255,79,163,0.5)_0_8deg,rgba(255,210,63,0.5)_8deg_16deg,rgba(61,214,140,0.5)_16deg_24deg,rgba(60,139,255,0.5)_24deg_32deg,rgba(160,102,255,0.5)_32deg_40deg)] [mask-image:radial-gradient(closest-side,#000,transparent)] animate-[pack-spin_14s_linear_infinite]" />

      {/* The cards, hidden while the pack is sealed so none can show round it; they rise out once it opens. */}
      {pack.cards.map((c, i) => (
        <div
          key={`${which}-${i}`}
          ref={(node) => {
            cardEls.current[i] = node;
          }}
          className={`cp-card group absolute top-[var(--pack-y,40%)] left-1/2 z-10 w-[var(--card,min(11.5rem,40vw))] [perspective:60rem] ${phase === "sealed" ? "invisible" : ""}`}
          style={{ transform: `translate(-50%, -50%) scale(${startScale})` }}
          onPointerMove={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            e.currentTarget.style.setProperty("--cx", `${(((e.clientX - b.left) / b.width) * 100).toFixed(1)}%`);
            e.currentTarget.style.setProperty("--cy", `${(((e.clientY - b.top) / b.height) * 100).toFixed(1)}%`);
          }}
        >
          <div className="relative aspect-[5/7] [transform:rotateY(180deg)] [transform-style:preserve-3d]">
            <div
              className={`absolute inset-0 overflow-hidden rounded-[7%/5%] shadow-[0_20px_40px_-18px_rgba(0,0,0,0.45)] [backface-visibility:hidden]`}
              style={{ background: c.tone ?? "#f4f1ec" }}
            >
              {renderFace ? (
                renderFace(c, i)
              ) : (
              <div className="flex size-full flex-col p-[6%] text-[#151515]">
                <div className="flex items-baseline justify-between gap-2 text-[length:var(--card-title,clamp(11px,1vw,13px))] leading-tight font-semibold">
                  <span>{c.name}</span>
                  <span className="shrink-0 text-[length:var(--card-no,1em)] tabular-nums opacity-70">{c.no}</span>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element -- card face */}
                <img
                  src={c.src}
                  alt={c.alt}
                  draggable={false}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (c.fallbackSrc && !img.dataset.fellBack) {
                      img.dataset.fellBack = "1";
                      img.src = c.fallbackSrc;
                    } else img.style.visibility = "hidden";
                  }}
                  className={`mt-[5%] block min-h-0 w-full flex-1 rounded-[4%/3%] ${c.fit === "contain" ? "object-contain" : "object-cover"}`} />
                <div className="mt-[5%] text-[length:var(--card-tag,clamp(10px,0.9vw,12px))] font-medium opacity-70">{c.tag ?? (c.rare ? "Rare, foil" : "Common")}</div>
              </div>
              )}
              {/* The foil: faint on every card, full rainbow on the rare one, sliding with the pointer. */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 mix-blend-color-dodge transition-opacity duration-500 group-hover:opacity-100"
                style={{
                  opacity: c.foil ?? (c.rare ? 0.85 : 0.25),
                  backgroundImage: "linear-gradient(115deg, transparent 15%, #ff4fd0 28%, #ffcf4a 38%, #3dffa0 48%, #3dc8ff 58%, #a070ff 70%, transparent 85%)",
                  backgroundSize: "260% 260%",
                  backgroundPosition: "calc(100% - var(--cx, 30%)) calc(100% - var(--cy, 30%))",
                }}
              />
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 mix-blend-soft-light [background:radial-gradient(60%_45%_at_var(--cx,30%)_var(--cy,25%),rgba(255,255,255,0.8),transparent_70%)]" />
            </div>
            {/* The back: a white-bordered card with the pack's colour inside, scattered with small stars. */}
            {renderBack ? (
              <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-[7%/5%] shadow-[0_20px_40px_-18px_rgba(0,0,0,0.45)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
                {renderBack(pack)}
              </div>
            ) : (
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-[7%/5%] bg-[#f7f5f1] p-[6%] shadow-[0_20px_40px_-18px_rgba(0,0,0,0.45)] [backface-visibility:hidden] [transform:rotateY(180deg)]">
              <div className="relative size-full overflow-hidden rounded-[5%/3.5%]" style={{ background: pack.color }}>
                <div className="absolute inset-0 opacity-30 [background-image:radial-gradient(circle_at_center,#fff_1.4px,transparent_1.6px)] [background-size:14px_14px]" />
                <svg viewBox="0 0 100 100" className="absolute top-1/2 left-1/2 w-[38%] -translate-1/2 opacity-90">
                  <path d="M50 4 C56 34 66 44 96 50 C66 56 56 66 50 96 C44 66 34 56 4 50 C34 44 44 34 50 4 Z" fill="none" stroke="#fff" strokeWidth="3" />
                </svg>
              </div>
            </div>
            )}
          </div>
        </div>
      ))}

      {/* The pack. */}
      <button
        ref={packEl}
        type="button"
        aria-label={`Open the ${pack.name} pack`}
        disabled={phase !== "sealed"}
        onClick={() => !drag.current?.moved && tear.current < 0.02 && open()}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className="absolute top-[var(--pack-y,40%)] left-1/2 z-20 m-0 aspect-[0.68] w-[var(--pack,min(15rem,52vw))] -translate-1/2 cursor-pointer touch-none border-0 bg-transparent p-0 [transform-style:preserve-3d] focus-visible:outline-none disabled:cursor-default [&:focus-visible_.pack-body]:outline-2 [&:focus-visible_.pack-body]:outline-offset-4 [&:focus-visible_.pack-body]:outline-white"
        style={{ transform: "rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg))" }}
      >
        <span className="pack-float absolute inset-0 block [transform-style:preserve-3d]">
          {/* The body, below the perforation. */}
          <span className="pack-body absolute inset-x-0 top-[13%] bottom-0 block drop-shadow-[0_30px_30px_rgba(0,0,0,0.3)]" style={{ clipPath: BODY_CLIP, ...foil(pack.color) }}>
            {/* The mouth of the pack, dark inside, opening behind the tear. */}
            <span ref={mouth} className="absolute inset-x-0 top-0 block h-[4.5%] [background:linear-gradient(to_bottom,rgba(40,6,28,0.55),rgba(40,6,28,0.18)_55%,transparent)]" style={{ clipPath: "inset(0 100% 0 0)" }} />
            <span className="absolute inset-x-[10%] top-[9%] flex items-baseline justify-between gap-2 text-left text-white" style={packInk ? { color: packInk } : undefined}>
              <span className="min-w-0 text-[length:var(--pack-title,clamp(1.5rem,3.2vw,2.4rem))] leading-none font-bold tracking-[-0.04em] whitespace-nowrap">{pack.name}</span>
              <span className="shrink-0 text-[length:var(--pack-small,11px)] font-medium opacity-75">{packTag ?? `${pack.cards.length} cards`}</span>
            </span>
            {/* The emblem: a four-pointed star in polished metal. */}
            <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute top-[34%] left-1/2 w-[46%] -translate-x-1/2 drop-shadow-[0_8px_10px_rgba(0,0,0,0.25)]">
              <defs>
                <linearGradient id={`metal-${which}`} x1="0" y1="0" x2="1" y2="1">
                  {emblemStops.map((c, k) => (
                    <stop key={k} offset={emblemStops.length > 1 ? k / (emblemStops.length - 1) : 0} stopColor={c} />
                  ))}
                </linearGradient>
              </defs>
              <path d="M50 4 C56 34 66 44 96 50 C66 56 56 66 50 96 C44 66 34 56 4 50 C34 44 44 34 50 4 Z" fill={`url(#metal-${which})`} />
            </svg>
            <span className="absolute inset-x-[10%] bottom-[9%] text-left text-[length:var(--pack-small,11px)] font-medium text-white/75" style={packInk ? { color: packInk, opacity: 0.75 } : undefined}>{packHint}</span>
          </span>
          {/* Light leaking out of the opening as it tears. */}
          <div ref={slit} aria-hidden="true" className="absolute inset-x-[2%] top-[13.6%] h-[1.2%] origin-left scale-x-0 rounded-full bg-white opacity-0 shadow-[0_0_18px_6px_rgba(255,255,255,0.7)]" />
          {/* White fibres left along the torn edge of the body. */}
          <div ref={fibres} aria-hidden="true" className="absolute inset-x-0 top-0 h-[15%]" style={{ clipPath: "inset(0 100% 0 0)" }}>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
              <polyline points={RAG_LINE} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="bevel" />
              <polyline points={RAG_LINE} fill="none" stroke="#fff" strokeWidth="1.2" vectorEffect="non-scaling-stroke" strokeLinejoin="bevel" />
            </svg>
          </div>
          {/* The strip above the tear, in slices: foil on the front, silver behind. */}
          <div ref={strip} aria-hidden="true" className="absolute inset-x-0 top-0 h-[15%] origin-[30%_100%] [transform-style:preserve-3d]">
            {Array.from({ length: SLICES }, (_, i) => (
              <div
                key={i}
                ref={(node) => {
                  slices.current[i] = node;
                }}
                className="absolute inset-y-0 [transform-style:preserve-3d]"
                style={{ left: `${(i / SLICES) * 100}%`, width: `${100 / SLICES}%` }}
              >
                {/* A hair wider than the slice, so the slices never show a seam as they curl. */}
                <div className="absolute inset-0 [backface-visibility:hidden]" style={{ clipPath: "inset(0 -0.5px)" }}>
                  <div className="absolute inset-y-0" style={{ left: `${-i * 100}%`, width: `${SLICES * 100}%`, clipPath: STRIP_CLIP, ...foil(pack.color) }}>
                    <span className="absolute inset-x-[4%] top-[83%] border-b border-dashed border-white/55" />
                    <span data-shade className="absolute inset-0 bg-black opacity-0" />
                  </div>
                </div>
                <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)_scaleX(-1)]" style={{ clipPath: "inset(0 -0.5px)" }}>
                  <div className="absolute inset-y-0" style={{ left: `${-i * 100}%`, width: `${SLICES * 100}%`, clipPath: STRIP_CLIP, background: SILVER }}>
                    <span data-shade className="absolute inset-0 bg-black opacity-0" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </span>
      </button>

      <canvas ref={confetti} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 size-full" />

      {/* Just under the dealt cards; a little further below a fanned hand, which hangs lower. */}
      {showAgain && (
        <div className={`absolute inset-x-0 ${fan ? "top-[calc(var(--pack-y,40%)+var(--card,min(11.5rem,40vw))*0.7+5.5rem)]" : "top-[calc(var(--pack-y,40%)+var(--card,min(11.5rem,40vw))*0.7+3.5rem)]"} z-30 flex justify-center transition-[opacity,translate] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${phase === "dealt" ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-10 opacity-0"}`}>
          <button
            type="button"
            onClick={again}
            tabIndex={phase === "dealt" ? 0 : -1}
            className="cursor-pointer rounded-full border-0 bg-[var(--again,#151515)] px-6 py-3 text-[15px] font-medium text-white transition-[scale,background-color] duration-500 ease-[cubic-bezier(0.625,0.05,0,1)] hover:scale-[1.04] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--again,#151515)] active:scale-95"
          >
            {againLabel}
          </button>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      <style>{`
        /* No global reset in this app, so the pack brings the little it needs. */
        .card-pack, .card-pack *, .card-pack *::before, .card-pack *::after { box-sizing: border-box; }
        .card-pack button { font: inherit; color: inherit; }
        @keyframes pack-spin { to { rotate: 360deg; } }
        @keyframes pack-float { 0%, 100% { translate: 0 -6px; } 50% { translate: 0 6px; } }
        .pack-float { animation: pack-float 3.6s ease-in-out infinite; }
        /* Once dealt, the cards breathe: \`translate\` sits on top of the dealt transform without disturbing it. */
        @keyframes cp-drift { 0%, 100% { translate: 0 0; } 50% { translate: 0 -10px; } }
        .card-pack[data-float][data-phase="dealt"] .cp-card { animation: cp-drift 4.8s cubic-bezier(0.45, 0, 0.55, 1) infinite; }
        .cp-card { will-change: transform; }
        @media (prefers-reduced-motion: reduce) { .pack-float, .cp-card, [class*="pack-spin"] { animation: none !important; } }
      `}</style>
    </div>
  );
}

export default CardPack;
