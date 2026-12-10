// client/src/presenter/sfx.ts
// The draw's sounds, synthesised like the prize card's (shared/revealSfx.ts), so they follow the globe exactly and
// there are no files to load:
//   playSpin()      START   thriller music: a ticking clock and racing low strings, then war drums, growling brass and
//                           a tone that never stops climbing; the key steps up every few seconds
//   playSlowdown()  STOP    the music drops away to clicks that slow down with the globe, a heartbeat and shivering
//                           strings, then a drum roll rises into a breath of silence
//   playWin()       winner  a big hit and a fanfare
import { bell, liveAudio, noise, out, thump, whoosh } from "../shared/revealSfx";

/* ---------- instruments ---------- */

/** A short burst of bright noise: shaker, snare, clap or crash depending on length and pitch. */
function burst(c: AudioContext, at: number, dur: number, highpass: number, vol: number, send = 0.1) {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  src.loop = true;
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = highpass;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(hp).connect(g);
  out(c, g, send);
  src.start(at, Math.random());
  src.stop(at + dur + 0.02);
}

/** A buzzy synth note through a low-pass filter: the bass line, the strings and the brass. */
function synth(
  c: AudioContext,
  at: number,
  freq: number,
  { dur, vol, bright, attack = 0.008, send = 0.15 }: { dur: number; vol: number; bright: number; attack?: number; send?: number }
) {
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(bright, at);
  lp.frequency.exponentialRampToValueAtTime(Math.max(120, bright * 0.4), at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  lp.connect(g);
  out(c, g, send);
  for (const detune of [-7, 7]) {
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = freq;
    o.detune.value = detune;
    o.connect(lp);
    o.start(at);
    o.stop(at + dur + 0.03);
  }
}

/** The pointer of a prize wheel passing a peg. */
function click(c: AudioContext, at: number, vol: number) {
  thump(c, at, 1900, 900, vol, 0.05);
  burst(c, at, 0.025, 3000, vol * 0.6, 0.15);
}

/** A big war drum: the boom, the slap of the skin, and the hall around it. */
function taiko(c: AudioContext, at: number, vol: number, pitch = 1) {
  thump(c, at, 150 * pitch, 46 * pitch, vol, 0.55);
  thump(c, at, 320 * pitch, 110 * pitch, vol * 0.35, 0.12);
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900 * pitch;
  const g = c.createGain();
  g.gain.setValueAtTime(vol * 0.5, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
  src.connect(lp).connect(g);
  out(c, g, 0.6);
  src.start(at, Math.random());
  src.stop(at + 0.2);
}

/** The growl of low brass from a film trailer: it opens up, then closes again. */
function growl(c: AudioContext, at: number, freq: number, dur: number, vol: number) {
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 2;
  lp.frequency.setValueAtTime(140, at);
  lp.frequency.exponentialRampToValueAtTime(1500, at + 0.16);
  lp.frequency.exponentialRampToValueAtTime(160, at + dur);
  const drive = c.createWaveShaper();
  drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 3));
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  lp.connect(drive).connect(g);
  out(c, g, 0.45);
  for (const [ratio, detune] of [[1, -9], [1, 8], [2, -5], [2, 6], [3, 0]]) {
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = freq * ratio;
    o.detune.value = detune;
    const og = c.createGain();
    og.gain.value = 0.3 / ratio;
    o.connect(og).connect(lp);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

/** Violins shivering on clashing notes, sliding slowly upward. */
function shiver(c: AudioContext, at: number, freqs: number[], dur: number, vol: number, rise: number) {
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 500;
  const tremolo = c.createGain();
  tremolo.gain.value = 0.6;
  const lfo = c.createOscillator();
  lfo.frequency.setValueAtTime(11, at);
  lfo.frequency.linearRampToValueAtTime(16, at + dur);
  const depth = c.createGain();
  depth.gain.value = 0.4;
  lfo.connect(depth).connect(tremolo.gain);
  lfo.start(at);
  lfo.stop(at + dur + 0.05);
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol * 0.45, at + Math.min(0.5, dur * 0.2));
  g.gain.linearRampToValueAtTime(vol, at + dur * 0.96);
  g.gain.linearRampToValueAtTime(0, at + dur);
  hp.connect(tremolo).connect(g).connect(bedOf(c));
  for (const f of freqs) {
    for (const detune of [-8, 8]) {
      const o = c.createOscillator();
      o.type = "sawtooth";
      o.detune.value = detune;
      o.frequency.setValueAtTime(f, at);
      o.frequency.exponentialRampToValueAtTime(f * rise, at + dur);
      o.connect(hp);
      o.start(at);
      o.stop(at + dur + 0.05);
    }
  }
}

/** One voice of a tone that seems to climb for ever: each fades in low and out high while the next takes over. */
function climb(c: AudioContext, at: number, dur: number, vol: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + dur * 0.5);
  g.gain.linearRampToValueAtTime(0, at + dur);
  g.connect(bedOf(c));
  for (const detune of [-10, 10]) {
    const o = c.createOscillator();
    o.type = "triangle";
    o.detune.value = detune;
    o.frequency.setValueAtTime(110, at);
    o.frequency.exponentialRampToValueAtTime(1760, at + dur);
    o.connect(g);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

/** Lub-dub. */
function heartbeat(c: AudioContext, at: number, vol: number) {
  thump(c, at, 95, 42, vol, 0.28);
  thump(c, at + 0.2, 80, 38, vol * 0.7, 0.32);
}

/* ---------- the player ---------- */

// Notes are handed to the browser only a moment before they sound, so stopping is just not handing over any more.
const AHEAD = 0.15; // seconds
let timer: ReturnType<typeof setInterval> | undefined;
// Long notes can't be taken back that way: they go through this, which stopSuspense() fades out.
let bed: GainNode | null = null;
function bedOf(c: AudioContext) {
  if (!bed) {
    bed = c.createGain();
    out(c, bed, 0.35);
  }
  return bed;
}

export function stopSuspense() {
  clearInterval(timer);
  timer = undefined;
  if (bed) {
    bed.gain.setTargetAtTime(0, bed.context.currentTime, 0.04);
    bed = null;
  }
}

function every25ms(tick: (c: AudioContext) => void) {
  stopSuspense();
  const run = () => {
    const c = liveAudio(); // null until the page has been clicked: the sound joins in as soon as it has
    if (c) tick(c);
  };
  timer = setInterval(run, 25);
  run();
}

/* ---------- the cues ---------- */

// Low strings, sixteen to the bar, worrying at D with its uneasy neighbour E flat (semitones above D).
const STRINGS = [0, 0, 1, 0, 0, 3, 0, 1, 0, 0, 6, 0, 5, 3, 1, 0];
// war drums: strength of each hit, sixteen to the bar
const DRUMS = [1, 0, 0, 0.55, 0, 0, 0.8, 0, 0, 0.5, 0, 0, 0.9, 0, 0.6, 0.7];
const D2 = 73.42;
const semitones = (n: number) => 2 ** (n / 12);

export function playSpin() {
  let begun = false;
  let next = 0;
  let step = 0;
  every25ms((c) => {
    if (!begun) {
      begun = true;
      next = c.currentTime + 0.03;
      taiko(c, next, 0.9, 0.8);
      growl(c, next, D2 / 2, 2.6, 0.34);
    }
    // after a stall (a busy computer) carry on from now instead of playing everything missed at once
    if (next < c.currentTime) next = c.currentTime + 0.02;
    while (next < c.currentTime + AHEAD) {
      const s = step % 16;
      const bar = Math.floor(step / 16);
      const heat = Math.min(1, step / 128); // full intensity after 8 bars
      const key = semitones(Math.min(5, Math.floor(bar / 2))); // a step up every other bar
      const sixteenth = 60 / (132 + 24 * heat) / 4;

      // the clock: tick, tock
      if (s % 4 === 0) {
        thump(c, next, s % 8 ? 1700 : 2400, s % 8 ? 1300 : 1900, 0.2, 0.05);
        burst(c, next, 0.02, 4000, 0.22, 0.2);
      }

      const note = D2 * key * semitones(STRINGS[s]);
      const accent = s % 4 === 0 || s === 10 ? 1 : 0.62;
      const bright = 1600 + 3400 * heat;
      synth(c, next, note, { dur: 0.13, vol: 0.2 * accent, bright, attack: 0.004, send: 0.12 });
      synth(c, next, note * 2, { dur: 0.11, vol: 0.13 * accent, bright: bright * 1.6, attack: 0.004, send: 0.2 });
      if (bar >= 4) synth(c, next, note * 4, { dur: 0.1, vol: 0.075 * accent, bright: 8000, attack: 0.004, send: 0.3 });

      // the drums wait one bar, then every fourth bar tumbles into the next
      const fill = bar % 4 === 3 && s >= 8;
      const hit = bar === 0 ? (s === 12 || s === 14 ? 0.6 : 0) : fill ? 0.45 + (s - 8) * 0.07 : DRUMS[s];
      if (hit) taiko(c, next, hit * (0.5 + 0.25 * heat), s % 8 === 0 ? 0.85 : fill ? 1.7 - (s - 8) * 0.09 : 1.15);

      if (s === 0) {
        climb(c, next, sixteenth * 64, 0.05 + 0.05 * heat);
        if (bar && bar % 2 === 0) {
          growl(c, next, (D2 / 2) * key, sixteenth * 22, 0.3 + 0.08 * heat);
          burst(c, next, 1.4, 4000, 0.1, 0.5);
        }
        if (bar >= 2 && bar % 2 === 0) {
          shiver(c, next, [D2 * 8 * key, D2 * 8 * key * semitones(1)], sixteenth * 32, 0.035 + 0.04 * heat, semitones(1));
        }
      }
      next += sixteenth;
      step++;
    }
  });
}

/** @param restMs when the globe comes to rest, @param revealMs when the winner's name fills the screen */
export function playSlowdown(restMs: number, revealMs: number) {
  const rest = restMs / 1000;
  const hush = revealMs / 1000 - 0.22; // everything stops just before the name: the held breath
  const cues: { at: number; play: (c: AudioContext, at: number) => void }[] = [];

  cues.push({
    at: 0,
    play: (c, at) => {
      taiko(c, at, 0.9, 0.75);
      growl(c, at, D2 / 2, 2.2, 0.36);
      burst(c, at, 1.1, 3500, 0.11, 0.5);
      // two notes rubbing against each other, pulled tighter until the name appears
      shiver(c, at + 0.3, [D2 * 8, D2 * 8 * semitones(1), D2 * 12], hush - 0.3, 0.11, semitones(7));
    },
  });
  // the globe turns by 1 - (1 - t)^3.6 (see SpinController), so this is when each of its pegs goes by
  const PEGS = 40;
  for (let i = 1; i <= PEGS; i++) {
    cues.push({ at: rest * (1 - (1 - i / PEGS) ** (1 / 3.6)), play: (c, at) => click(c, at, 0.16 + 0.16 * (i / PEGS)) });
  }
  // the heart beats faster as the name comes round
  for (let at = 0.9, gap = 0.95; at < hush - 0.3; at += gap, gap = Math.max(0.46, gap * 0.86)) {
    const vol = 0.5 + 0.3 * (at / hush);
    cues.push({ at, play: (c, t) => heartbeat(c, t, vol) });
  }
  // war drums closing in, then the roll, from a whisper to full
  for (let at = hush - 1.9, gap = 0.36; at < hush - 0.05; at += gap, gap = Math.max(0.09, gap * 0.82)) {
    const k = 1 - (hush - at) / 1.9;
    cues.push({ at, play: (c, t) => taiko(c, t, 0.3 + 0.4 * k, 1 + 0.6 * k) });
  }
  const roll = hush - 2.6;
  for (let at = roll; at < hush; at += 0.042) {
    const k = (at - roll) / (hush - roll);
    cues.push({ at, play: (c, t) => burst(c, t, 0.06, 1300, 0.012 + 0.13 * k * k * (0.8 + Math.random() * 0.4), 0.2) });
  }
  cues.push({ at: roll, play: (c, at) => startRiser(c, at, hush - roll) });
  cues.sort((a, b) => a.at - b.at);

  const t0 = performance.now();
  let i = 0;
  every25ms((c) => {
    const elapsed = (performance.now() - t0) / 1000;
    for (; i < cues.length && cues[i].at < elapsed + AHEAD; i++) {
      const late = elapsed - cues[i].at;
      if (late < 0.1) cues[i].play(c, c.currentTime + Math.max(0.005, -late));
    }
    if (i === cues.length) {
      clearInterval(timer); // the long notes end by themselves
      timer = undefined;
    }
  });
}

/** A chord climbing two octaves, cut off at the top. */
function startRiser(c: AudioContext, at: number, dur: number) {
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(400, at);
  lp.frequency.exponentialRampToValueAtTime(5000, at + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.1, at + dur * 0.97);
  g.gain.linearRampToValueAtTime(0, at + dur);
  lp.connect(g);
  g.connect(bedOf(c));
  for (const f of [110, 164.81, 220.8]) {
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f, at);
    o.frequency.exponentialRampToValueAtTime(f * 4, at + dur);
    o.connect(lp);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

export function playWin() {
  stopSuspense();
  const c = liveAudio();
  if (!c) return;
  const t = c.currentTime + 0.01;
  taiko(c, t, 0.9, 0.7);
  thump(c, t, 140, 34, 0.5, 1.6);
  burst(c, t, 2.4, 3500, 0.2, 0.6);
  // ta, ta-ta, taaa: up to D major, the bright side of the minor key the spin was in
  const A = [220, 277.18, 329.63, 440];
  const D = [146.83, 293.66, 369.99, 440, 587.33];
  const brass = (at: number, chord: number[], dur: number, vol: number) =>
    chord.forEach((f) => synth(c, at, f, { dur, vol, bright: 3200, attack: 0.02, send: 0.35 }));
  brass(t, D, 0.3, 0.075);
  brass(t + 0.3, A, 0.16, 0.065);
  brass(t + 0.45, A, 0.16, 0.065);
  brass(t + 0.6, D, 2.6, 0.085);
  taiko(c, t + 0.6, 0.8, 0.8);
  burst(c, t + 0.6, 2, 5000, 0.14, 0.6);
  [587.33, 739.99, 880, 1174.66, 1479.98, 1760].forEach((f, i) => bell(c, t + 0.65 + i * 0.08, f, 0.09 - i * 0.008, 2.6));
  for (let i = 0; i < 18; i++) bell(c, t + 0.9 + Math.random() * 2, 2800 + Math.random() * 4200, 0.016, 0.6, 0.8);
}
