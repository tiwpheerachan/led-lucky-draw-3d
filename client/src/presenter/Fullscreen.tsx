// client/src/presenter/Fullscreen.tsx
// Full screen for the LED wall: a button top right, the F key, or a double click. The button and the mouse
// pointer show only while the mouse moves, so neither stays on the wall during the show.
import { useCallback, useEffect, useState } from "react";

const IDLE_MS = 2500;

type Doc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type El = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

const fullscreenElement = () => document.fullscreenElement ?? (document as Doc).webkitFullscreenElement ?? null;

function toggleFullscreen() {
  const doc = document as Doc;
  if (fullscreenElement()) {
    void (doc.exitFullscreen ?? doc.webkitExitFullscreen)?.call(doc)?.catch?.(() => {});
  } else {
    const el = document.documentElement as El;
    void (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el)?.catch?.((e: unknown) => console.warn(e));
  }
}

/** isFull: the page is full screen; idle: the mouse has been still, hide the pointer and the button */
export function useFullscreen() {
  const [isFull, setIsFull] = useState(() => !!fullscreenElement());
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    const onChange = () => setIsFull(!!fullscreenElement());
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), IDLE_MS);
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), IDLE_MS);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "f" || e.key === "F" || e.key === "ด") toggleFullscreen(); // ด: F on a Thai keyboard
    };
    window.addEventListener("mousemove", wake);
    window.addEventListener("mousedown", wake);
    window.addEventListener("dblclick", toggleFullscreen);
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousemove", wake);
      window.removeEventListener("mousedown", wake);
      window.removeEventListener("dblclick", toggleFullscreen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return { isFull, idle, toggle: useCallback(toggleFullscreen, []) };
}

export function FullscreenButton({ isFull, idle, toggle }: ReturnType<typeof useFullscreen>) {
  const label = isFull ? "ออกจากเต็มจอ (F)" : "เต็มจอ (F)";
  return (
    <button
      type="button"
      className={`pr-fs ${idle ? "is-hidden" : ""}`}
      onClick={toggle}
      onDoubleClick={(e) => e.stopPropagation()}
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {isFull ? (
          <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
        ) : (
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        )}
      </svg>
    </button>
  );
}
