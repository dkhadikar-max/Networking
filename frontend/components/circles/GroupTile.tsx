// A circle has no picture, so its initials on one of a few brand tints stand in for one.
const TINTS = [['#CCFBF1', '#0E5E55'], ['#FFF4E7', '#92400E'], ['#E0F2FE', '#075985'], ['#EDE9FE', '#5B21B6']];

export default function GroupTile({ name, size = 44 }: { name: string; size?: number }) {
  const [bg, fg] = TINTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TINTS.length];
  const letters = name.trim().split(/\s+/).map(w => [...w][0]).join('').slice(0, 2).toUpperCase();
  return (
    <span className="circle-tile" aria-hidden="true" style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.36), borderRadius: Math.round(size * 0.3) }}>
      {letters}
    </span>
  );
}
