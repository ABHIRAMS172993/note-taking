// src/utils/formatTime.ts
export function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  const parts = [m.toString().padStart(2, "0"), s.toString().padStart(2, "0")];
  if (h > 0) {
    parts.unshift(h.toString());
  }
  return parts.join(":");
}