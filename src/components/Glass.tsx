import React from 'react';

export function GlassCard({ children, className = '', style, onClick }: {
  children: React.ReactNode; className?: string; style?: React.CSSProperties; onClick?: () => void;
}) {
  return (
    <div className={`glass-card ${className}`} style={style} onClick={onClick} role={onClick ? 'button' : undefined}>
      {children}
    </div>
  );
}

/** Monochrome glass range slider — transform/opacity only, 60fps friendly. */
export function GlassSlider({ value, min = 0, max = 100, step = 1, onChange, label, format, vertical = false }: {
  value: number; min?: number; max?: number; step?: number;
  onChange: (v: number) => void; label?: string; format?: (v: number) => string; vertical?: boolean;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  if (vertical) {
    return (
      <div className="v-slider">
        <div className="v-slider-track">
          <div className="v-slider-fill" style={{ transform: `scaleY(${pct / 100})` }} />
          <input
            type="range" className="v-slider-input" min={min} max={max} step={step} value={value}
            aria-label={label || 'slider'}
            onChange={(e) => onChange(Number(e.target.value))}
          />
        </div>
        {label && <span className="v-slider-label">{label}</span>}
        {format && <span className="v-slider-value">{format(value)}</span>}
      </div>
    );
  }
  return (
    <div className="glass-slider">
      {label && <span className="glass-slider-label">{label}</span>}
      <div className="glass-slider-track">
        <div className="glass-slider-fill" style={{ transform: `scaleX(${pct / 100})` }} />
        <input
          type="range" min={min} max={max} step={step} value={value} aria-label={label || 'slider'}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
      {format && <span className="glass-slider-value">{format(value)}</span>}
    </div>
  );
}

export const Icon = {
  Play: () => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5.5v13l11-6.5-11-6.5z" /></svg>),
  Pause: () => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>),
  Next: () => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 6l8.5 6L6 18V6z" /><rect x="16" y="6" width="2.5" height="12" rx="1" /></svg>),
  Prev: () => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M18 6L9.5 12 18 18V6z" /><rect x="5.5" y="6" width="2.5" height="12" rx="1" /></svg>),
  Shuffle: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M3 7h4l10 10h4m0 0-3-3m3 3-3 3M3 17h4l2.5-2.5M13.5 9.5 17 6h4m0 0-3-3m3 3-3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>),
  Repeat: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M17 2.5 21 6l-4 3.5V6H8a4 4 0 0 0-4 4v1M7 21.5 3 18l4-3.5V18h9a4 4 0 0 0 4-4v-1" strokeLinecap="round" strokeLinejoin="round" /></svg>),
  RepeatOne: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M17 2.5 21 6l-4 3.5V6H8a4 4 0 0 0-4 4v1M7 21.5 3 18l4-3.5V18h9a4 4 0 0 0 4-4v-1" strokeLinecap="round" strokeLinejoin="round" /><text x="12" y="15.5" textAnchor="middle" fontSize="8" fill="currentColor" stroke="none" fontWeight="700">1</text></svg>),
  Eq: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M5 5v14M5 10h.01M12 3v18M12 15h.01M19 5v14M19 8h.01" strokeLinecap="round" /><circle cx="5" cy="14" r="2" fill="#121212" /><circle cx="12" cy="9" r="2" fill="#121212" /><circle cx="19" cy="17" r="2" fill="#121212" /></svg>),
  Search: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" strokeLinecap="round" /></svg>),
  Plus: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>),
  Folder: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" strokeLinejoin="round" /></svg>),
  List: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M8 6h13M8 12h13M8 18h13M4 6h.01M4 12h.01M4 18h.01" strokeLinecap="round" /></svg>),
  Music: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M9 18V6l10-2v11" strokeLinejoin="round" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="15" r="2.5" /></svg>),
  Volume: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M4 10v4h3l5 4V6l-5 4H4z" fill="currentColor" stroke="none" /><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" strokeLinecap="round" /></svg>),
  Mute: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M4 10v4h3l5 4V6l-5 4H4z" fill="currentColor" stroke="none" /><path d="m16 9 5 6m0-6-5 6" strokeLinecap="round" /></svg>),
  ChevronDown: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>),
  Refresh: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M20 12a8 8 0 1 1-2.34-5.66M20 3v4h-4" strokeLinecap="round" strokeLinejoin="round" /></svg>),
  Filter: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 6h16M7 12h10m-7 6h4" strokeLinecap="round" /></svg>),
  Clock: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" strokeLinecap="round" /></svg>),
  Sort: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M7 4v13m0 0-3.5-3.5M7 17l3.5-3.5M17 20V7m0 0 3.5 3.5M17 7l-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" /><path d="M13.5 3.5h4M15 20.5h4" strokeLinecap="round" opacity="0.55" /></svg>),
  Shield: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M12 3l7 3v5c0 5-3.1 8.4-7 10-3.9-1.6-7-5-7-10V6l7-3z" strokeLinejoin="round" /><path d="M9.5 12l2 2 3.5-4" strokeLinecap="round" strokeLinejoin="round" /></svg>),
  Settings: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><circle cx="12" cy="12" r="3.2" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" strokeLinejoin="round" /></svg>),
  Close: () => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" /></svg>),
  Telegram: () => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M21.9 4.6c.2-1-.6-1.7-1.5-1.3L2.7 9.7c-1 .4-1 1.9.1 2.2l4.4 1.4 1.7 5.3c.3.9 1.4 1.1 2.1.5l2.4-2.3 4.5 3.3c.8.6 2 .2 2.2-.8l1.8-14.7zM8.4 12.6l9.5-6c.2-.1.4.2.2.3l-8 7.4-.3 3.2-1.4-4.9z" /></svg>),
};
