import { useEffect, useRef, useState } from 'react';

export type DeviceHealthLevel = 'healthy' | 'pending' | 'failed' | 'offline' | 'unknown';

export interface DeviceHealthStatus {
  level: DeviceHealthLevel;
  label: string;
  messages: string[];
}

interface DeviceHealthChipProps {
  healthStatus?: DeviceHealthStatus | null;
  className?: string;
}

const LEVEL_STYLES: Record<DeviceHealthLevel, { dot: string }> = {
  healthy: { dot: 'bg-green-500' },
  pending: { dot: 'bg-amber-400' },
  failed: { dot: 'bg-red-500' },
  offline: { dot: 'bg-gray-400' },
  unknown: { dot: 'bg-slate-300' },
};

/**
 * Small colored health chip shown next to a device. Click (or focus+Enter)
 * opens a hint-style popup listing what is OK and what needs attention.
 */
export const DeviceHealthChip = ({ healthStatus, className = '' }: DeviceHealthChipProps) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  const level: DeviceHealthLevel = healthStatus?.level || 'unknown';
  const label = healthStatus?.label || 'No Data';
  const messages = healthStatus?.messages || ['Health status is not available yet.'];
  const style = LEVEL_STYLES[level];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={`${label}\n${messages.join('\n')}`}
        aria-label={`Device health: ${label}`}
        className={`inline-flex items-center justify-center w-3 h-3 rounded-full cursor-pointer hover:scale-125 focus:outline-none focus:ring-2 focus:ring-blue-400 ${style.dot}`}
      />
      {open && (
        <span className="absolute z-30 left-0 top-full mt-1 w-64 max-w-[80vw] rounded-md border border-gray-200 bg-white p-2 shadow-lg text-left">
          <span className="block text-[10px] font-semibold text-gray-700 mb-1">Device Health — {label}</span>
          {messages.map((message, index) => (
            <span key={index} className="block text-[10px] text-gray-600 leading-snug">
              {message}
            </span>
          ))}
        </span>
      )}
    </span>
  );
};
