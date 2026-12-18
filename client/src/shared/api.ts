export const SERVER_HTTP = import.meta.env.VITE_SERVER_HTTP || "http://localhost:8787";
export const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:8787/ws";

export async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${SERVER_HTTP}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** From STOP until the winner's name appears on the LED wall: the globe slows down, then rests for a beat. */
export const REVEAL_MS = 5000;

export type SheetPayload = {
  ok: boolean;
  columns: string[];
  rows: Record<string, any>[];
  error?: string;
};

export type Prize = Record<string, any> & {
  prize_id?: string;
  prize_name?: string;
  prize_image_url?: string;

  id?: string;
  name?: string;
  image?: string;

  qty?: any;
  active?: any;
  priority?: any;
};

export type Winner = {
  participant_id: string;
  name: string;
  team?: string;
  department?: string;
  raw?: Record<string, any>;
};

export type RealtimeUI = {
  showPrizePreview?: boolean;
  selectedPrizeIndex?: number;
  previewHint?: string;
  /** sound on the LED wall, set from /admin; missing = on */
  soundOn?: boolean;
  /** its volume, 0..1; missing = 1 */
  volume?: number;
  /** a break between draws: only the globe turning slowly, no prize, no winner */
  intermission?: boolean;
  /** the prize whose card has been shown: START only works for it */
  shownPrizeId?: string;
  /** the prize whose winners are all on the wall for the group photo; "" = not showing */
  summaryPrizeId?: string;
};

export type RealtimeState = {
  mode: "exclude" | "repeat";
  prize: Prize | null;
  spinning: boolean;
  countdown: number;
  lastWinner: Winner | null;
  /** ผู้ชนะแยกตามรางวัล (prizeId → Winner[]) รองรับ qty > 1 */
  prizeWinners?: Record<string, Winner[]>;
  /** winners are not in the private sheet yet (it is slow or down); the server keeps trying */
  unsaved?: boolean;
  ui?: RealtimeUI;
};

export function safeStr(v: any) {
  return String(v ?? "").trim();
}

/**
 * ✅ Resolve image url (Presenter uses this)
 * - absolute http(s) => ok
 * - starts with "/" => ok
 * - else => "/xxx.jpg"
 */
export function resolvePrizeImage(p: Prize | null | undefined): string {
  if (!p) return "";
  const raw = safeStr(p.prize_image_url || p.image);
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/")) return raw;
  return `/${raw}`;
}

/** imgbb answers a deleted picture with a blue 180×180 "image not found" picture, which browsers show as if it were real. */
export const isDeadPicture = (img: HTMLImageElement) =>
  /\bibb\.co\//.test(img.src) && img.naturalWidth === 180 && img.naturalHeight === 180;

export const winnerName = (w: Winner) => safeStr(w.name) || safeStr(w.participant_id);

/** Team · department. Some sheets keep an email in the department column: never show that on a screen. */
export const unitOf = (w: Winner) =>
  [w.team, w.department].map(safeStr).filter((v) => v && !v.includes("@")).join(" · ");
