// The camp's seeded picks: a small steady hash (FNV-1a) of a text, so every viewer picks the same.
export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
