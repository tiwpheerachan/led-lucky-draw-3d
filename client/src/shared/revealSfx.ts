// client/src/shared/revealSfx.ts
// Sounds for the prize-pack reveal, synthesised with Web Audio so each one lands exactly on its beat of the
// animation (no files to load, nothing to fall out of sync). Everything runs through one gentle compressor and
// a shared reverb, which is what makes them sound like one piece rather than separate effects.
//
// Browsers keep audio locked until someone clicks or presses a key on the page: armRevealAudio() listens for
// that first touch, and onRevealAudioState() lets the page show a small hint while it is still locked.

let ctx: AudioContext | null = null;
let master: GainNode;
let reverbIn: GainNode;
let noiseBuf: AudioBuffer | null = null;
const FULL = 0.9; // master gain at 100%
let level = 1; // 0..1, set from /admin (setRevealVolume)
const listeners = new Set<(state: AudioContextState) => void>();

function ensure(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext || (window as any).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC() as AudioContext;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 12;
  comp.ratio.value = 3;
  master = ctx.createGain();
  master.gain.value = FULL * level;
  master.connect(comp).connect(ctx.destination);

  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, 2.8, 2.6);
  reverbIn = ctx.createGain();
  reverbIn.gain.value = 0.5;
  reverbIn.connect(verb).connect(master);

  ctx.onstatechange = () => listeners.forEach((l) => l(ctx!.state));
  return ctx;
}

/** A context that is allowed to play right now, or null while the page is still locked. */
export function liveAudio(): AudioContext | null {
  const c = ensure();
  if (!c) return null;
  if (c.state !== "running") {
    c.resume().catch(() => {});
    return null;
  }
  return c;
}

/** Call once on the page: the first click or key press anywhere unlocks sound for the rest of the session. */
export function armRevealAudio() {
  ensure();
  const unlock = () => {
    ensure()
      ?.resume()
      .catch(() => {});
  };
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });
  // Some kiosk setups (Chrome --autoplay-policy=no-user-gesture-required) allow it straight away.
  unlock();
}

/** Volume of everything this page plays, 0 = silent. Fades over ~0.1 s, so a sound cut mid-way doesn't click. */
export function setRevealVolume(v: number) {
  level = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1));
  if (!ctx) return; // ensure() picks the level up
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(FULL * level, ctx.currentTime, 0.03);
}

export function onRevealAudioState(cb: (state: AudioContextState) => void) {
  listeners.add(cb);
  cb(ensure()?.state ?? "suspended");
  return () => {
    listeners.delete(cb);
  };
}

/* ---------- building blocks (the draw's sounds use them too: presenter/sfx.ts) ---------- */

function impulse(c: AudioContext, seconds: number, decay: number) {
  const len = Math.floor(c.sampleRate * seconds);
  const b = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return b;
}

export function noise(c: AudioContext) {
  if (noiseBuf) return noiseBuf;
  const len = c.sampleRate * 2;
  noiseBuf = c.createBuffer(1, len, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

/** Sends a node to the speakers, and a share of it to the reverb. */
export function out(c: AudioContext, node: AudioNode, send = 0.25) {
  node.connect(master);
  if (send > 0) {
    const g = c.createGain();
    g.gain.value = send;
    node.connect(g).connect(reverbIn);
  }
}

/** Filtered noise that sweeps from one pitch to another: air moving, paper sliding. */
export function whoosh(c: AudioContext, at: number, dur: number, f0: number, f1: number, vol: number, send = 0.3, q = 1.1) {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = q;
  bp.frequency.setValueAtTime(f0, at);
  bp.frequency.exponentialRampToValueAtTime(f1, at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(bp).connect(g);
  out(c, g, send);
  src.start(at, Math.random());
  src.stop(at + dur + 0.05);
}

/** A struck bell: a few inharmonic partials, the high ones dying first. */
export function bell(c: AudioContext, at: number, freq: number, vol: number, len = 2.4, send = 0.55) {
  const partials: [number, number, number][] = [
    [1, 1, len],
    [2.76, 0.32, len * 0.5],
    [5.4, 0.12, len * 0.25],
    [0.5, 0.18, len * 0.8],
  ];
  for (const [ratio, gain, decay] of partials) {
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.value = freq * ratio;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol * gain, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    o.connect(g);
    out(c, g, send);
    o.start(at);
    o.stop(at + decay + 0.05);
  }
}

/** A low, soft thud you feel more than hear. */
export function thump(c: AudioContext, at: number, from: number, to: number, vol: number, dur: number) {
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur * 0.6);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  out(c, g, 0.08);
  o.start(at);
  o.stop(at + dur + 0.05);
}

/* ---------- the cues ---------- */

/** The pack arrives: a warm, slow swell of a chord with a little air on top. */
export function sfxPackArrive() {
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(600, t);
  lp.frequency.exponentialRampToValueAtTime(2400, t + 1.6);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.07, t + 1.1);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
  lp.connect(g);
  out(c, g, 0.7);
  // D major add9, spread wide and gently detuned
  for (const f of [146.83, 220, 293.66, 369.99, 440, 659.25]) {
    for (const det of [-6, 6]) {
      const o = c.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + 3.5);
    }
  }
  whoosh(c, t + 0.2, 1.6, 2500, 7000, 0.025, 0.6, 0.6);
}

/** The foil tearing along the top: a crackling rip that rises in pitch as it goes. */
export function sfxTear(ms: number) {
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  const dur = Math.max(0.2, ms / 1000);
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 1200;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 0.8;
  bp.frequency.setValueAtTime(2200, t);
  bp.frequency.exponentialRampToValueAtTime(5200, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  // the crackle: the level jumps every few milliseconds, the way foil gives way fibre by fibre
  for (let x = t; x < t + dur; x += 0.006 + Math.random() * 0.018) {
    const k = (x - t) / dur;
    const env = Math.sin(Math.PI * Math.min(1, k * 1.1)) ** 0.5;
    g.gain.setValueAtTime((0.12 + Math.random() * 0.88) * 0.42 * env, x);
  }
  g.gain.setValueAtTime(0.2, t + dur);
  g.gain.linearRampToValueAtTime(0, t + dur + 0.04);
  src.connect(hp).connect(bp).connect(g);
  out(c, g, 0.12);
  src.start(t);
  src.stop(t + dur + 0.08);
}

/** The strip flies off and the light pours out. */
export function sfxOpen() {
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  whoosh(c, t, 0.55, 500, 4200, 0.35, 0.35);
  thump(c, t, 150, 48, 0.55, 0.5);
  // a bright shimmer as the light leaks out
  for (let i = 0; i < 10; i++) bell(c, t + 0.05 + i * 0.045 + Math.random() * 0.02, 2400 + Math.random() * 3200, 0.022, 0.9, 0.7);
}

/** The card slides up out of the pack. */
export function sfxRise() {
  const c = liveAudio();
  if (!c) return;
  whoosh(c, c.currentTime + 0.01, 0.75, 300, 1800, 0.16, 0.35, 1.4);
}

/** The card turns over: a soft swish, then the snap of card stock settling. */
export function sfxFlip(ms: number) {
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  const dur = Math.max(0.3, ms / 1000);
  whoosh(c, t, dur * 0.7, 700, 2800, 0.18, 0.25, 1.6);
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 2500;
  const g = c.createGain();
  const at = t + dur * 0.62;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.45, at + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  src.connect(hp).connect(g);
  out(c, g, 0.2);
  src.start(at, Math.random());
  src.stop(at + 0.08);
}

/** The prize is shown: a deep bloom under a rising bell chord, and a sprinkle of sparkle. */
export function sfxReveal() {
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  thump(c, t, 90, 36, 0.7, 1.4);
  // C major across two octaves, rolled upward like a harp
  [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((f, i) => bell(c, t + i * 0.075, f, 0.11 - i * 0.008, 3.2));
  // the sparkle
  for (let i = 0; i < 16; i++) bell(c, t + 0.3 + Math.random() * 1.5, 3000 + Math.random() * 4500, 0.018, 0.6, 0.8);
  // a warm swell underneath
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.value = 130.81;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.09, t + 0.5);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);
  o.connect(lp).connect(g);
  out(c, g, 0.6);
  o.start(t);
  o.stop(t + 3.7);
}
