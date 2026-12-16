import { memo } from 'react';
import type { EqState } from '../types';
import EqualizerPanel from './EqualizerPanel';

/* Quick-access equalizer sheet (opened from Now Playing / player chrome).
   The full equalizer also lives centrally in Settings — both render the
   same EqualizerPanel, so there is exactly one EQ implementation.
   Memoized so playback ticks never re-render it while open or closed. */
function EqualizerSheet({ eq, onChange, open, onClose }: {
  eq: EqState; onChange: (eq: EqState) => void; open: boolean; onClose: () => void;
}) {
  return (
    <div className={`sheet-backdrop ${open ? 'open' : ''}`} onClick={onClose} aria-hidden={!open}>
      <section className={`equalizer-sheet glass-heavy ${open ? 'open' : ''}`} onClick={(e) => e.stopPropagation()} aria-label="Equalizer">
        <div className="sheet-grab" />
        <EqualizerPanel eq={eq} onChange={onChange} />
      </section>
    </div>
  );
}

export default memo(EqualizerSheet);
