// client/src/presenter/sfx.ts
// The draw's sounds, from client/public/sfx/. (The prize card has its own: see shared/revealSfx.ts.)
const SFX = {
  preview: "/sfx/preview.mp3",
  start: "/sfx/start.mp3",
  loop: "/sfx/spin-loop.mp3",
  win: "/sfx/win.mp3",
};

let unlocked = false;
/** Browsers keep sound off until the page has been clicked once. */
export async function unlockAudioOnce() {
  if (unlocked) return;
  try {
    const a = new Audio(SFX.preview);
    a.volume = 0.0001;
    await a.play();
    a.pause();
    unlocked = true;
  } catch {}
}

const oneShots = new Map<string, HTMLAudioElement>();
let loop: HTMLAudioElement | null = null;

export async function playOneShot(key: "start" | "win", volume: number) {
  await unlockAudioOnce();
  let a = oneShots.get(key);
  if (!a) {
    a = new Audio(SFX[key]);
    a.preload = "auto";
    oneShots.set(key, a);
  }
  try {
    a.currentTime = 0;
    a.volume = volume;
    await a.play();
  } catch {}
}

// a fade-out in progress is dropped if the loop starts again meanwhile
let fadeId = 0;
export async function playLoop(volume: number) {
  const id = ++fadeId;
  await unlockAudioOnce();
  if (id !== fadeId) return; // stopped while unlocking
  if (!loop) {
    loop = new Audio(SFX.loop);
    loop.preload = "auto";
    loop.loop = true;
  }
  try {
    loop.volume = volume;
    loop.currentTime = 0;
    await loop.play();
  } catch {}
}

export function stopLoop(fadeMs: number) {
  const id = ++fadeId;
  const a = loop;
  if (!a) return;
  const from = a.volume;
  const t0 = performance.now();
  const tick = () => {
    if (id !== fadeId) return;
    const k = Math.min(1, (performance.now() - t0) / fadeMs);
    a.volume = from * (1 - k);
    if (k < 1) requestAnimationFrame(tick);
    else a.pause();
  };
  requestAnimationFrame(tick);
}
