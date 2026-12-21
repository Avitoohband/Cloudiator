/** The gift's gold coin, drawn as the approved mockup draws it (Avi, 2026-12-09); the Welcome gift card and the gift card share it. */
export function GoldCoin({ size }: { size: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges">
    <circle cx="8" cy="8" r="6.5" fill="#f2b23b" stroke="#24161a" strokeWidth="1.2" />
    <circle cx="8" cy="8" r="4" fill="none" stroke="#c46a1e" strokeWidth="1" />
    <rect x="7" y="5" width="2" height="6" fill="#fff7d6" />
  </svg>;
}
