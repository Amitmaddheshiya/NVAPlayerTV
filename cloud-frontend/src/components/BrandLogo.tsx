import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { brandingAPI } from '../services/api';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

// Module-level cache so every layout/page shares one branding fetch per session.
let cachedLogoUrl: string | null | undefined;
let cachedLogoText: string | null | undefined;
let cachedPublicLogoUrl: string | null | undefined;
let cachedPublicLogoText: string | null | undefined;
let inflight: Promise<{ logoUrl: string | null; logoText: string | null }> | null = null;
let inflightPublic: Promise<{ logoUrl: string | null; logoText: string | null }> | null = null;

const fetchBranding = (publicOnly = false): Promise<{ logoUrl: string | null; logoText: string | null }> => {
  if (publicOnly) {
    if (cachedPublicLogoUrl !== undefined) {
      return Promise.resolve({ logoUrl: cachedPublicLogoUrl, logoText: cachedPublicLogoText ?? null });
    }
    if (!inflightPublic) {
      inflightPublic = brandingAPI.getPublicBranding()
        .then((res) => {
          cachedPublicLogoUrl = res.data?.logoUrl || null;
          cachedPublicLogoText = res.data?.logoText || null;
          return { logoUrl: cachedPublicLogoUrl, logoText: cachedPublicLogoText };
        })
        .catch(() => {
          cachedPublicLogoUrl = null;
          cachedPublicLogoText = null;
          return { logoUrl: null, logoText: null };
        })
        .finally(() => { inflightPublic = null; });
    }
    return inflightPublic;
  }
  if (cachedLogoUrl !== undefined) {
    return Promise.resolve({ logoUrl: cachedLogoUrl, logoText: cachedLogoText ?? null });
  }
  if (!inflight) {
    inflight = brandingAPI.getBranding()
      .then((res) => {
        cachedLogoUrl = res.data?.logoUrl || null;
        cachedLogoText = res.data?.logoText || null;
        return { logoUrl: cachedLogoUrl, logoText: cachedLogoText };
      })
      .catch(() => {
        cachedLogoUrl = null;
        cachedLogoText = null;
        return { logoUrl: null, logoText: null };
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
};

/** Call after uploading/removing a logo so the next render refetches. */
export const invalidateBrandingCache = () => {
  cachedLogoUrl = undefined;
  cachedLogoText = undefined;
  cachedPublicLogoUrl = undefined;
  cachedPublicLogoText = undefined;
};

interface BrandLogoProps {
  /** Text shown when no logo is configured (e.g. "Admin CMS"). */
  fallback: string;
  className?: string;
  /** Use the unauthenticated global-logo endpoint (login page etc.). */
  publicOnly?: boolean;
  /** Fixed brand text only — no logo image, no branding fetch (e.g. login page). */
  textOnly?: boolean;
}

/**
 * Brand lockup: 3D sunset orb (uploaded logo image or gradient + initial)
 * on the left, brand text live-writing left→right out of the orb.
 * Hover the lockup to replay the text animation.
 */
export const BrandLogo = ({ fallback, className = '', publicOnly = false, textOnly = false }: BrandLogoProps) => {
  const [logoUrl, setLogoUrl] = useState<string | null>(textOnly || publicOnly ? null : (cachedLogoUrl ?? null));
  const [logoText, setLogoText] = useState<string | null>(textOnly || publicOnly ? null : (cachedLogoText ?? null));
  const [runId, setRunId] = useState(0);
  const [arrowX, setArrowX] = useState(0);
  const lettersRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (textOnly) return;
    let alive = true;
    fetchBranding(publicOnly).then((brand) => {
      if (!alive) return;
      setLogoUrl(brand.logoUrl);
      setLogoText(brand.logoText);
    });
    return () => { alive = false; };
  }, [publicOnly, textOnly]);

  // Global logoText (admin-configured) wins over the per-layout fallback.
  const text = logoText?.trim() ? logoText.trim() : fallback;
  const letters = [...text];
  // Nextview-style two-tone: first word(s) light, last word blue
  const lastSpace = text.lastIndexOf(' ');
  const letterColor = (i: number) => (lastSpace === -1 || i <= lastSpace ? '#fc0330' : '#3b82f6');

  // Arrow leads the text while it writes — glides forward continuously
  // letter-by-letter and settles smoothly at the last letter.
  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      setArrowX((lettersRef.current?.offsetWidth ?? 0) + 18);
      return;
    }
    setArrowX(0);
    let totalWidth = 0;
    const startDelay = 300;
    const duration = letters.length * 70 + 320;
    let raf = 0;
    const start = performance.now() + startDelay;
    const tick = (now: number) => {
      if (!totalWidth) totalWidth = (lettersRef.current?.offsetWidth ?? 0) + 18;
      const t = Math.min(Math.max((now - start) / duration, 0), 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setArrowX(totalWidth * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    const timeout = setTimeout(() => { raf = requestAnimationFrame(tick); }, startDelay);
    return () => { clearTimeout(timeout); cancelAnimationFrame(raf); };
  }, [runId, text, letters.length]);

  return (
    <span
      className={`brand-lockup ${className}`}
      onMouseEnter={() => setRunId((r) => r + 1)}
      onTouchStart={() => setRunId((r) => r + 1)}
      title={text}
    >
      <span className="brand-orb">
        {logoUrl ? (
          <img
            src={`${API_URL}/branding/${logoUrl}`}
            alt={fallback}
            className="brand-orb-img"
            onError={() => setLogoUrl(null)}
          />
        ) : (
          <>
            {/* Indian flag orb — saffron/white/green rows + Ashoka Chakra,
                same design as the TV boot splash */}
            <span className="brand-orb-flag" aria-hidden="true">
              <span className="brand-orb-row brand-orb-row-saffron" />
              <span className="brand-orb-row brand-orb-row-white" />
              <span className="brand-orb-row brand-orb-row-green" />
            </span>
            <svg className="brand-orb-chakra" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="10.5" stroke="#000080" strokeWidth="1.4" />
              <circle cx="12" cy="12" r="2.6" fill="#000080" />
              {Array.from({ length: 24 }, (_, i) => {
                const a = (i * Math.PI * 2) / 24;
                return (
                  <line
                    key={i}
                    x1={12 + Math.cos(a) * 3.4}
                    y1={12 + Math.sin(a) * 3.4}
                    x2={12 + Math.cos(a) * 9.4}
                    y2={12 + Math.sin(a) * 9.4}
                    stroke="#000080"
                    strokeWidth="1.1"
                  />
                );
              })}
            </svg>
          </>
        )}
        <span className="brand-orb-ring" key={`ring-${runId}`} />
      </span>
      <span className="brand-text" key={runId}>
        <span
          className="brand-arrow-move"
          style={{ transform: `translateX(${arrowX}px)` } as CSSProperties}
        >
        <svg
          className="brand-arrow"
          viewBox="0 -1.5 48 27"
          fill="none"
          style={{ '--brand-delay': '150ms' } as CSSProperties}
        >
          {/* dotted ">" arrow — small at both open ends, biggest at vertex */}
          {/* upper arm */}
          <circle cx="27" cy="8.5" r="3.8" fill="#fc0330" />
          <circle cx="20" cy="6" r="2.7" fill="#fc0330" />
          <circle cx="13" cy="3.5" r="1.9" fill="#fc0330" />
          <circle cx="6" cy="1" r="1.5" fill="#fc0330" />
          {/* lower arm */}
          <circle cx="27" cy="15.5" r="3.8" fill="#fc0330" />
          <circle cx="20" cy="18" r="2.7" fill="#fc0330" />
          <circle cx="13" cy="20.5" r="1.9" fill="#fc0330" />
          <circle cx="6" cy="23" r="1.5" fill="#fc0330" />
          {/* vertex — biggest dot */}
          <circle cx="33" cy="12" r="5.4" fill="#fc0330" />
        </svg>
        </span>
        <span className="brand-letters" ref={lettersRef}>
        {letters.map((ch, i) => (
          <span
            key={i}
            className="brand-letter"
            style={{
              '--brand-delay': `${400 + i * 110}ms`,
              color: letterColor(i),
            } as CSSProperties}
          >
            {ch === ' ' ? ' ' : ch}
          </span>
        ))}
        </span>
      </span>
    </span>
  );
};
