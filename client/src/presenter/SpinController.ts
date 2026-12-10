import { useRef } from "react";

/**
 * The globe's spin, kept entirely in refs: the 3D scene reads it every frame inside useFrame, so spinning never
 * re-renders React (it used to set state 60 times a second, re-rendering the whole presenter page).
 *
 * start() / stop() only change the speed the globe eases toward; the easing itself happens in step(), called
 * from the render loop with the frame's time step, so it is smooth at any frame rate.
 */
export type SpinCtl = {
  /** Current angle, in radians. */
  angle: { current: number };
  start: () => void;
  stop: () => void;
  /** Advance by dt seconds; returns the angle. */
  step: (dt: number) => number;
};

// speeds in radians per second
const IDLE_SPEED = 0.7; // a gentle turn while waiting
const SPIN_SPEED = 13; // the draw
const COAST_SPEED = 0.25; // what it slows to after STOP, before settling back to idle

export function useSpinController(): SpinCtl {
  const ref = useRef<SpinCtl | null>(null);
  if (!ref.current) {
    const angle = { current: 0 };
    let vel = IDLE_SPEED;
    let target = IDLE_SPEED;
    // after STOP: brake hard toward a crawl, then drift back up to the idle turn
    let coastUntil = 0;
    let spinning = false;

    ref.current = {
      angle,
      start() {
        spinning = true;
        coastUntil = 0;
        target = SPIN_SPEED;
      },
      stop() {
        if (!spinning) return;
        spinning = false;
        target = COAST_SPEED;
        coastUntil = performance.now() + 2200;
      },
      step(dt) {
        if (!spinning && coastUntil && performance.now() > coastUntil) {
          coastUntil = 0;
          target = IDLE_SPEED;
        }
        // spin up quickly, slow down gently
        const rate = target > vel ? 3.2 : 1.4;
        vel += (target - vel) * (1 - Math.exp(-dt * rate));
        angle.current += vel * dt;
        return angle.current;
      },
    };
  }
  return ref.current;
}

export function SpinController() {
  return null;
}
