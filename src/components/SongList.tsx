import { memo, useEffect, useRef, useState } from 'react';
import type { Track } from '../types';
import { fmtSize, fmtTime } from '../types';
import TrackArt from './TrackArt';
import { Icon } from './Glass';

const ROW = 68;
const OVERSCAN = 8;

/** Virtualized list — only ~visible rows are in the DOM, so a 10,000-song
    library still scrolls at a locked 60fps on budget GPUs. Scrolling uses
    a plain (non-blurred) surface; blur is reserved for floating overlays. */
function SongList({ tracks, currentId, playing, onPlay, onAdd }: {
  tracks: Track[];
  currentId: string | null;
  playing: boolean;
  onPlay: (t: Track) => void;
  onAdd: (t: Track) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(480);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setHeight(el.clientHeight || 480);
    // ResizeObserver is absent in very old WebViews — fall back to a
    // one-shot measurement instead of throwing during mount.
    if (typeof ResizeObserver === 'undefined') {
      const onResize = () => setHeight(el.clientHeight || 480);
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const ro = new ResizeObserver(() => setHeight(el.clientHeight || 480));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { ref.current?.scrollTo({ top: 0 }); }, [tracks.length]);

  const start = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const visible = Math.ceil(height / ROW) + OVERSCAN * 2;
  const slice = tracks.slice(start, start + visible);

  if (!tracks.length) {
    return (
      <div className="empty-state glass-card">
        <Icon.Music />
        <h3>No songs match</h3>
        <p>Try “Show All” in the duration filter, clear your search, or scan a music folder.</p>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="song-list"
      onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
      role="list"
      aria-label="Songs"
    >
      <div style={{ height: tracks.length * ROW, position: 'relative' }}>
        <div style={{ transform: `translateY(${start * ROW}px)`, willChange: 'transform' }}>
          {slice.map((t) => {
            const active = t.id === currentId;
            return (
              <div key={t.id} className={`song-row ${active ? 'active' : ''}`} role="listitem" onClick={() => onPlay(t)}>
                <TrackArt track={t} size={44} />
                <div className="song-meta">
                  <strong>{t.title}</strong>
                  <span>{t.artist} · {t.album}</span>
                </div>
                {active && playing ? (
                  <span className="eq-bars" aria-hidden>{[0, 1, 2].map((i) => <i key={i} style={{ animationDelay: `${i * 0.14}s` }} />)}</span>
                ) : null}
                <span className="tag">{t.format}</span>
                <span className="tag dim">{fmtSize(t.size)}</span>
                <span className="duration-tag"><Icon.Clock />{fmtTime(t.duration)}</span>
                <button
                  className="icon-btn small"
                  aria-label={`Add ${t.title} to playlist`}
                  onClick={(e) => { e.stopPropagation(); onAdd(t); }}
                ><Icon.Plus /></button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* Memoized: playback position ticks in App must not re-render the list —
   only track set / current track / play state changes should. */
export default memo(SongList);
