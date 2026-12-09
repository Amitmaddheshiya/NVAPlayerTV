/**
 * "Made in India" badge — simplified Ashoka Chakra emblem + text.
 * Used on the login page (bottom-center) and CMS sidebar footers.
 */
export const MadeInIndia = ({ dark = false, className = '' }: { dark?: boolean; className?: string }) => {
  const spokes = Array.from({ length: 24 }, (_, i) => (i * Math.PI * 2) / 24);
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" stroke="#d4af37" strokeWidth="1.4" />
        <circle cx="12" cy="12" r="2.6" fill="#d4af37" />
        {spokes.map((a, i) => (
          <line
            key={i}
            x1={12 + Math.cos(a) * 3.4}
            y1={12 + Math.sin(a) * 3.4}
            x2={12 + Math.cos(a) * 9.4}
            y2={12 + Math.sin(a) * 9.4}
            stroke="#d4af37"
            strokeWidth="1.1"
          />
        ))}
      </svg>
      <span className={`text-[10px] font-semibold tracking-wide ${dark ? 'text-amber-200/80' : 'text-amber-700'}`}>
        Made in India
      </span>
    </div>
  );
};
