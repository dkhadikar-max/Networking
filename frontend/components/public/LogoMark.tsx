// The BYN mark, drawn from the same geometry as /assets/logo.png but without
// that file's wide transparent margin, so it stays sharp at small sizes.
export default function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="125 124 641 641" aria-hidden="true" focusable="false" className="pub-mark">
      <rect x="125" y="124" width="641" height="641" rx="146" fill="#0F766E" />
      <path d="M349 348V540M349 348L541 444L349 540" fill="none" stroke="#fff" strokeWidth="16" />
      <circle cx="349" cy="348" r="48" fill="#fff" /><circle cx="349" cy="348" r="24" fill="#14B8A6" />
      <circle cx="349" cy="540" r="48" fill="#fff" /><circle cx="349" cy="540" r="24" fill="#F4A261" />
      <circle cx="541" cy="444" r="64" fill="#fff" /><circle cx="541" cy="444" r="32" fill="#14B8A6" />
    </svg>
  );
}
