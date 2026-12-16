import type { EqState } from '../types';
import { EQ_FREQS_10, EQ_FREQS_5, EQ_PRESETS } from '../types';
import { GlassSlider } from './Glass';

function fmtFreq(f: number) { return f >= 1000 ? `${f / 1000}k` : `${f}`; }

/* 5-band / 10-band view over one 10-band engine.
   5-band sliders drive band pairs, so presets stay identical under the hood.
   This panel is the single equalizer implementation: it is embedded in the
   Settings drawer and reused by the Now Playing quick-access sheet. */
function bandIndex(mode: '5' | '10', i: number): number[] {
  if (mode === '10') return [i];
  return [i * 2, i * 2 + 1];
}

export default function EqualizerPanel({ eq, onChange }: {
  eq: EqState; onChange: (eq: EqState) => void;
}) {
  const freqs = eq.mode === '10' ? EQ_FREQS_10 : EQ_FREQS_5;
  const setBand = (i: number, v: number) => {
    const gains = [...eq.gains];
    bandIndex(eq.mode, i).forEach((b) => { gains[b] = v; });
    onChange({ ...eq, gains, preset: 'Custom' });
  };
  const bandValue = (i: number) => {
    const idx = bandIndex(eq.mode, i);
    return Math.round(idx.reduce((a, b) => a + (eq.gains[b] ?? 0), 0) / idx.length);
  };

  return (
    <div className="eq-panel">
      <header className="sheet-head">
        <div>
          <h3>Equalizer</h3>
          <p>{eq.enabled ? `${eq.preset} · ${eq.mode}-Band · Web Audio Biquad` : 'Bypassed — flat output'}</p>
        </div>
        <button className={`power-toggle ${eq.enabled ? 'on' : ''}`} onClick={() => onChange({ ...eq, enabled: !eq.enabled })} aria-label="Toggle equalizer">
          <span />
        </button>
      </header>

      <div className="preset-row" role="tablist" aria-label="Presets">
        {[...Object.keys(EQ_PRESETS), 'Custom'].map((name) => (
          <button
            key={name}
            className={`chip ${eq.preset === name ? 'active' : ''}`}
            onClick={() => name !== 'Custom' && onChange({ ...eq, gains: [...EQ_PRESETS[name]], preset: name, enabled: true })}
          >{name}</button>
        ))}
      </div>

      <div className="mode-row">
        <div className="segmented">
          {(['5', '10'] as const).map((m) => (
            <button key={m} className={eq.mode === m ? 'active' : ''} onClick={() => onChange({ ...eq, mode: m })}>{m}-Band</button>
          ))}
        </div>
        <span className="mode-hint">{eq.mode === '5' ? '60Hz · 230Hz · 910Hz · 3.6kHz · 14kHz' : '31Hz – 16kHz · 10 × BiquadFilterNode'}</span>
      </div>

      <div className={`eq-bands ${!eq.enabled ? 'disabled' : ''}`} style={{ '--bands': freqs.length } as React.CSSProperties}>
        {freqs.map((f, i) => (
          <div key={f} className="eq-band">
            <span className="eq-gain">{bandValue(i) > 0 ? '+' : ''}{bandValue(i)}</span>
            <GlassSlider vertical min={-12} max={12} step={1} value={bandValue(i)} label={`${fmtFreq(f)}Hz`} onChange={(v) => setBand(i, v)} />
          </div>
        ))}
      </div>

      <div className="knob-row">
        <div className="knob-card glass-card">
          <Knob value={eq.bassBoost} onChange={(v) => onChange({ ...eq, bassBoost: v, enabled: true })} label="Bass Boost" />
        </div>
        <div className="knob-card glass-card">
          <Knob value={eq.virtualizer} onChange={(v) => onChange({ ...eq, virtualizer: v, enabled: true })} label="Virtualizer" sub="Surround" />
        </div>
        <div className="knob-card glass-card knob-info">
          <strong>{eq.enabled ? 'ON' : 'OFF'}</strong>
          <span>Master bypass</span>
          <button className="mini-btn" onClick={() => onChange({ ...eq, gains: [...EQ_PRESETS.Flat], bassBoost: 0, virtualizer: 0, preset: 'Flat' })}>Reset</button>
        </div>
      </div>
    </div>
  );
}

/** Circular knob implemented as an invisible range over a conic-gradient dial. */
function Knob({ value, onChange, label, sub }: { value: number; onChange: (v: number) => void; label: string; sub?: string }) {
  const angle = -135 + (value / 100) * 270;
  return (
    <div className="knob">
      <div className="knob-dial" style={{ transform: `rotate(${angle}deg)` }}><span className="knob-pointer" /></div>
      <input type="range" min={0} max={100} value={value} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
      <strong>{label}</strong>
      <span>{sub ? `${sub} · ` : ''}{value}%</span>
    </div>
  );
}
