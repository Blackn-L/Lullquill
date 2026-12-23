/**
 * React twin of `logoSvg()` from src/lib/icons.ts, used by React islands such
 * as the About dialog so trusted brand art is rendered as JSX nodes instead of
 * injected HTML. Geometry and gradient ids mirror `assets/icon.svg`.
 */
export interface BrandMarkProps {
  size?: number;
  idPrefix?: string;
  className?: string;
}

export function BrandMark({ size = 22, idPrefix = 'lq-logo', className }: BrandMarkProps) {
  const bg = `${idPrefix}-bg`;
  const feather = `${idPrefix}-feather`;
  const moon = `${idPrefix}-moon`;
  const moonMask = `${idPrefix}-moon-mask`;
  const featherMask = `${idPrefix}-feather-mask`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <defs>
        <linearGradient id={bg} x1="72" y1="40" x2="448" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2b3d55" />
          <stop offset="0.52" stopColor="#182333" />
          <stop offset="1" stopColor="#0d1420" />
        </linearGradient>
        <linearGradient id={feather} x1="170" y1="360" x2="390" y2="130" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#dbeafe" />
          <stop offset="0.5" stopColor="#ffffff" />
          <stop offset="1" stopColor="#f0f7ff" />
        </linearGradient>
        <linearGradient id={moon} x1="108" y1="112" x2="198" y2="208" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#a5d6ff" />
          <stop offset="1" stopColor="#58a6ff" />
        </linearGradient>
        <mask id={moonMask} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
          <rect width="512" height="512" fill="#000000" />
          <circle cx="146" cy="152" r="60" fill="#ffffff" />
          <circle cx="171" cy="131" r="55" fill="#000000" />
        </mask>
        <mask id={featherMask} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
          <rect width="512" height="512" fill="#000000" />
          <path
            d="M 122 402 C 148 338 178 262 242 204 C 292 158 350 128 414 114 C 406 176 382 238 338 292 C 292 346 220 380 122 402 Z"
            fill="#ffffff"
          />
          <path
            d="M 132 394 C 208 326 292 230 392 130"
            fill="none"
            stroke="#000000"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path d="M 314 244 L 398 204 L 382 264 Z" fill="#000000" />
          <path d="M 262 306 L 350 286 L 314 336 Z" fill="#000000" />
        </mask>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill={`url(#${bg})`} />
      <rect
        x="18"
        y="18"
        width="476"
        height="476"
        rx="110"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.10"
        strokeWidth="4"
      />
      <rect x="72" y="76" width="150" height="150" fill={`url(#${moon})`} mask={`url(#${moonMask})`} />
      <circle cx="242" cy="104" r="6" fill="#a5d6ff" opacity="0.9" />
      <circle cx="94" cy="248" r="4.5" fill="#79c0ff" opacity="0.75" />
      <circle cx="438" cy="356" r="5" fill="#79c0ff" opacity="0.6" />
      <rect x="72" y="76" width="368" height="368" fill={`url(#${feather})`} mask={`url(#${featherMask})`} />
    </svg>
  );
}
