import { useRef } from "react";
import { REVEAL_MS } from "../shared/api";

/**
 * The globe's spin, kept entirely in refs: the 3D scene reads it every frame inside useFrame, so spinning never
 * re-renders React.
 *
 * stop(name) slows the globe so that it comes to rest with the winner's name facing the audience.
 */
export type SpinCtl = {
  start: () => void;
  stop: (winner?: string) => void;
  /** Advance by dt seconds; returns the angle, in radians. */
  step: (dt: number) => number;
  /** How brightly the winner's name is lit, 0 to 1. */
  glow: { current: number };
  /** Set by the globe: puts a name on its middle row and returns the angle at which it faces the audience. */
  place: { current: ((name: string) => number | null) | null };
};

// speeds in radians per second
const IDLE_SPEED = 0.7; // a gentle turn while waiting
const SPIN_SPEED = 13; // the draw
/** From STOP to the globe at rest; the name then holds for a beat. */
export const REST_MS = REVEAL_MS - 900;
const SLOWING = REST_MS / 1000;
const TURN = Math.PI * 2;

export function useSpinController(): SpinCtl {
  const ref = useRef<SpinCtl | null>(null);
  if (!ref.current) {
    let angle = 0;
    let vel = IDLE_SPEED;
    let target = IDLE_SPEED;
    let spinning = false;
    // the slow-down in progress: from this angle, over this distance, easing with this power
    let slow: { t: number; from: number; distance: number; power: number; lit: boolean } | null = null;

    const ctl: SpinCtl = {
      glow: { current: 0 },
      place: { current: null },
      start() {
        spinning = true;
        slow = null;
        ctl.glow.current = 0;
        target = SPIN_SPEED;
      },
      stop(winner) {
        if (!spinning) return;
        spinning = false;
        // most of the speed goes early, and the last turn takes its time: long enough to read the names
        let distance = (vel * SLOWING) / 3.6;
        const goal = winner ? ctl.place.current?.(winner) ?? null : null;
        if (goal !== null) {
          // the resting point nearest to where it would have stopped anyway, but always some way ahead
          const ahead = (((goal - angle) % TURN) + TURN) % TURN;
          distance = ahead + TURN * Math.max(1, Math.round((distance - ahead) / TURN));
        }
        // chosen so that the slow-down begins at exactly the current speed
        const power = Math.min(6, Math.max(2, (vel * SLOWING) / distance));
        slow = { t: 0, from: angle, distance, power, lit: goal !== null };
      },
      step(dt) {
        if (slow) {
          slow.t += dt;
          const left = Math.max(0, 1 - slow.t / SLOWING);
          angle = slow.from + slow.distance * (1 - left ** slow.power);
          if (slow.lit) ctl.glow.current = Math.min(1, Math.max(0, (0.3 - left) / 0.25));
          if (slow.t > REVEAL_MS / 1000 + 1) {
            // behind the winner's screen by now: back to the gentle turn
            slow = null;
            vel = 0;
            target = IDLE_SPEED;
          }
          return angle;
        }
        ctl.glow.current = Math.max(0, ctl.glow.current - dt);
        vel += (target - vel) * (1 - Math.exp(-dt * 3.2));
        angle += vel * dt;
        return angle;
      },
    };
    ref.current = ctl;
  }
  return ref.current;
}
