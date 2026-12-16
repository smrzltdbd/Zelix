import { memo, useEffect, useRef, useState } from 'react';
import type { RepeatMode, Track } from '../types';
import { fmtTime } from '../types';
import ArtTile from './ArtTile';
import BeatVisualizer from './BeatVisualizer';
import { GlassSlider, Icon } from './Glass';

export interface NextPreview {
  track: Track | null;
  /** e.g. "Next", "Repeats (Repeat One)", "End of queue" */
  label: string;
}

interface PlayerProps {
  track: Track | null;
  playing: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  onToggle: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (t: number) => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onVolume: (v: number) => void;
  onMute: () => void;
  onOpenEq: () => void;
  /* queue + lyrics + visualizer */
  nextPreview?: NextPreview;
  onOpenQueue?: () => void;
  /** When false, the art frame shows a static placeholder (no canvas/rAF). */
  visualizerEnabled?: boolean;
  /** Active theme accent — tints the visualizer card. */
  themeAccent?: string;
  lyricsOpen?: boolean;
  onToggleLyrics?: () => void;
  onSaveLyrics?: (trackId: string, text: string) => void;
  getFrequencyData?: () => Uint8Array | null;
}

/* Zelix is visualizer-only: album cover images are never rendered.
   The full player always shows the beat-synced BeatVisualizer in the
   artwork frame; compact slots (rows, queue, mini-player) use ArtTile. */

/* ------------------------------------------------------------------ */
/* Gestures: horizontal swipe = track change; downward drag on the    */
/* sheet (header/art/title zones or when the sheet is at scroll top)  */
/* = drag-to-close with resistance, velocity/threshold dismissal and  */
/* spring snap-back. All feedback writes transform directly to DOM    */
/* nodes — zero React renders during a drag.                          */
/* ------------------------------------------------------------------ */
function usePlayerGestures(onNext: () => void, onPrev: () => void, onClose?: () => void) {
  const startRef = useRef<{ x: number; y: number; t: number; mode: '' | 'h' | 'v'; zone: boolean } | null>(null);
  const lastRef = useRef<{ y: number; t: number; v: number }>({ y: 0, t: 0, v: 0 });
  const artRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const swipedRef = useRef(false);
  const nextRef = useRef(onNext); nextRef.current = onNext;
  const prevRef = useRef(onPrev); prevRef.current = onPrev;
  const closeRef = useRef(onClose); closeRef.current = onClose;

  const resist = (dy: number) => (dy <= 0 ? dy * 0.3 : (dy * 0.92) / (1 + dy / 720));

  const resetArt = () => {
    const el = artRef.current;
    if (el) {
      el.style.transition = 'transform 0.24s cubic-bezier(0.22,1,0.36,1)';
      el.style.transform = '';
    }
  };

  const handlers = {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement;
      // Buttons, sliders and nested scrollables (lyrics/queue lists) own
      // their touches — never hijack them into sheet gestures.
      if (target.closest('button, input, textarea, a, [data-no-sheet-drag]')) return;
      const t = e.touches[0];
      startRef.current = {
        x: t.clientX, y: t.clientY, t: Date.now(), mode: '',
        zone: !!target.closest('[data-drag-close]'),
      };
      lastRef.current = { y: t.clientY, t: Date.now(), v: 0 };
      swipedRef.current = false;
      if (artRef.current) artRef.current.style.transition = 'none';
      if (sheetRef.current) sheetRef.current.style.transition = 'none';
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = startRef.current;
      if (!s || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;

      const now = Date.now();
      const dt = Math.max(1, now - lastRef.current.t);
      lastRef.current = { y: t.clientY, t: now, v: (t.clientY - lastRef.current.y) / dt };

      if (!s.mode && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        if (Math.abs(dx) >= Math.abs(dy) * 1.25) s.mode = 'h';
        else if (dy > 0) {
          const sheet = sheetRef.current;
          const atTop = !sheet || sheet.scrollTop <= 0;
          // Vertical close-drag only from explicit top/art/title zones,
          // or when the sheet itself is scrolled to the very top.
          if (s.zone || atTop) s.mode = 'v';
          else return;
        } else return;
      }
      if (s.mode === 'h' && artRef.current && Math.abs(dx) > 8) {
        artRef.current.style.transform = `translate3d(${dx * 0.28}px, 0, 0)`;
      } else if (s.mode === 'v' && sheetRef.current && closeRef.current) {
        sheetRef.current.style.transform = `translate3d(0, ${resist(dy)}px, 0)`;
      }
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = startRef.current;
      startRef.current = null;
      if (!s) { resetArt(); return; }
      const t = e.changedTouches[0];
      const sheet = sheetRef.current;
      if (!t) { resetArt(); return; }
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;

      if (s.mode === 'h') {
        resetArt();
        const fast = Date.now() - s.t < 700;
        if (fast && Math.abs(dx) >= 56 && Math.abs(dx) >= Math.abs(dy) * 1.6) {
          swipedRef.current = true;
          window.setTimeout(() => { swipedRef.current = false; }, 120);
          if (dx < 0) nextRef.current(); else prevRef.current();
        }
        return;
      }

      if (s.mode === 'v' && sheet && closeRef.current) {
        const offset = resist(dy);
        const velocity = lastRef.current.v;
        const dismiss = offset > 120 || (velocity > 0.45 && dy > 42);
        if (dismiss) {
          sheet.style.transition = 'transform 0.26s cubic-bezier(0.32,0.72,0.24,1)';
          sheet.style.transform = 'translate3d(0, 104%, 0)';
          const close = closeRef.current;
          window.setTimeout(() => {
            close();
            // Hand control back to the class-based closed transform.
            window.setTimeout(() => {
              if (sheetRef.current) {
                sheetRef.current.style.transition = '';
                sheetRef.current.style.transform = '';
              }
            }, 60);
          }, 210);
        } else {
          // Spring snap-back.
          sheet.style.transition = 'transform 0.38s cubic-bezier(0.22,1.28,0.36,1)';
          sheet.style.transform = '';
        }
        return;
      }
      resetArt();
    },
    onTouchCancel: () => {
      startRef.current = null;
      resetArt();
      const sheet = sheetRef.current;
      if (sheet) {
        sheet.style.transition = 'transform 0.3s cubic-bezier(0.22,1,0.36,1)';
        sheet.style.transform = '';
      }
    },
  };

  const consumeSwipe = () => {
    if (!swipedRef.current) return false;
    swipedRef.current = false;
    return true;
  };

  return { artRef, sheetRef, handlers, consumeSwipe };
}

/* ---------------- Mini player ---------------- */

function MiniPlayerInner(p: PlayerProps & { onExpand: () => void }) {
  const g = usePlayerGestures(p.onNext, p.onPrev);
  if (!p.track) return null;
  const progress = p.duration ? (p.position / p.duration) * 100 : 0;
  return (
    <div
      className="mini-player glass-heavy"
      role="button"
      aria-label="Open now playing — swipe left for next track, right for previous"
      onClick={() => { if (!g.consumeSwipe()) p.onExpand(); }}
      {...g.handlers}
    >
      <div className="mini-progress" style={{ transform: `scaleX(${progress / 100})` }} />
      <div className="mini-swipe-surface" ref={(el) => { g.artRef.current = el; }}>
        <ArtTile track={p.track} size={44} className="mini-art" />
        <div className="mini-meta">
          <strong>{p.track.title}</strong>
          <span>{p.track.artist} · {fmtTime(p.position)} / {fmtTime(p.duration || p.track.duration)}</span>
        </div>
      </div>
      <button className="icon-btn" aria-label="Previous" onClick={(e) => { e.stopPropagation(); p.onPrev(); }}><Icon.Prev /></button>
      <button className="icon-btn primary" aria-label={p.playing ? 'Pause' : 'Play'} onClick={(e) => { e.stopPropagation(); p.onToggle(); }}>
        {p.playing ? <Icon.Pause /> : <Icon.Play />}
      </button>
      <button className="icon-btn" aria-label="Next" onClick={(e) => { e.stopPropagation(); p.onNext(); }}><Icon.Next /></button>
    </div>
  );
}

/* ---------------- Lyrics helpers ---------------- */

interface LrcLine { time: number; text: string }
function parseLyrics(raw: string): { timed: LrcLine[] | null; plain: string[] } {
  const lines = raw.split(/\r?\n/);
  const timed: LrcLine[] = [];
  let sawTag = false;
  for (const line of lines) {
    const tags = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    if (tags.length) {
      sawTag = true;
      const last = tags[tags.length - 1];
      const time = Number(last[1]) * 60 + Number(last[2]) + (Number(last[3] || 0) / 1000);
      if (text) timed.push({ time, text });
    }
  }
  if (sawTag && timed.length) return { timed: timed.sort((a, b) => a.time - b.time), plain: [] };
  return { timed: null, plain: lines };
}

/* ---------------- Now playing ---------------- */

function NowPlayingInner(p: PlayerProps & { open: boolean; onClose: () => void }) {
  const g = usePlayerGestures(p.onNext, p.onPrev, p.onClose);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const trackId = p.track?.id;

  useEffect(() => { setEditing(false); }, [trackId, p.lyricsOpen]);

  const parsed = p.track?.lyrics ? parseLyrics(p.track.lyrics) : null;
  const activeLine = (() => {
    if (!parsed?.timed) return -1;
    let idx = -1;
    for (let i = 0; i < parsed.timed.length; i++) if (p.position >= parsed.timed[i].time) idx = i;
    return idx;
  })();

  useEffect(() => {
    if (!p.lyricsOpen || activeLine < 0) return;
    const container = lyricsScrollRef.current;
    const el = container?.querySelector<HTMLElement>(`[data-line="${activeLine}"]`);
    if (container && el) {
      container.scrollTo({ top: el.offsetTop - container.clientHeight / 2 + 20, behavior: 'smooth' });
    }
  }, [activeLine, p.lyricsOpen]);

  if (!p.track) return null;
  const remaining = (p.duration || p.track.duration) - p.position;
  const next = p.nextPreview;

  return (
    <section
      className={`now-playing np-surface ${p.open ? 'open' : ''}`}
      aria-label="Now playing — swipe left or right for tracks, drag down to close"
      aria-hidden={!p.open}
      ref={(el) => { g.sheetRef.current = el; }}
      {...g.handlers}
    >
      <div className="np-glow" />
      <span className="np-drag-pill" aria-hidden data-drag-close />

      <header className="np-head" data-drag-close>
        <button className="icon-btn" onClick={p.onClose} aria-label="Close player"><Icon.ChevronDown /></button>
        <div><span>NOW PLAYING</span><strong>{p.track.album}</strong></div>
        <button className="icon-btn" onClick={p.onOpenEq} aria-label="Open equalizer"><Icon.Eq /></button>
      </header>

      {p.lyricsOpen ? (
        <div className="lyrics-panel glass-card" data-no-sheet-drag>
          <div className="lyrics-head">
            <strong>Lyrics</strong>
            <span>{p.track.lyrics ? (p.track.lyricsSource === 'manual' ? 'Saved by you' : p.track.lyricsSource === 'sidecar' ? 'From sidecar file' : 'Embedded') : ''}</span>
            {p.track.lyrics && !editing && (
              <button className="mini-btn" onClick={() => { setDraft(p.track?.lyrics || ''); setEditing(true); }}>Edit</button>
            )}
            <button className="mini-btn" onClick={p.onToggleLyrics}>Close</button>
          </div>
          {editing ? (
            <div className="lyrics-edit">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={'Paste or type lyrics here…\n\nTimed LRC lines like [00:12.50] work too.'}
                aria-label="Edit lyrics"
                rows={12}
              />
              <div className="scan-actions">
                <button className="btn primary" onClick={() => { if (p.track && p.onSaveLyrics) p.onSaveLyrics(p.track.id, draft.trim()); setEditing(false); }}>Save Lyrics</button>
                <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </div>
          ) : p.track.lyrics ? (
            <div className="lyrics-scroll" data-scrollable ref={lyricsScrollRef}>
              {parsed?.timed
                ? parsed.timed.map((line, i) => (
                  <p key={i} data-line={i} className={`lyric-line ${i === activeLine ? 'active' : ''}`}>{line.text}</p>
                ))
                : (parsed?.plain || []).map((line, i) => <p key={i} className="lyric-line">{line || ' '}</p>)}
            </div>
          ) : (
            <div className="lyrics-empty">
              <Icon.Music />
              <h3>No lyrics for this song yet</h3>
              <p>Lyrics embedded in the file appear here automatically. You can also paste or type them — they&rsquo;re saved per song on this device.</p>
              <button className="btn primary" onClick={() => { setDraft(''); setEditing(true); }}><Icon.Plus /> Add Lyrics</button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div
            className={`np-art-wrap ${p.playing ? 'playing' : ''}`}
            data-drag-close
            ref={(el) => { g.artRef.current = el; }}
            key={p.track.id}
          >
            {/* Always the beat visualizer — cover art is never rendered,
                even when a file carries embedded artwork. When the user
                turns the visualizer off in Settings, a clean static
                placeholder replaces it (canvas never mounts: zero cost). */}
            {p.visualizerEnabled === false ? (
              <div className="np-art np-placeholder" aria-hidden="true">
                <span className="np-placeholder-z">Z</span>
                <span className="np-placeholder-bars"><i /><i /><i /><i /><i /></span>
                <small>VISUALIZER OFF</small>
              </div>
            ) : (
              <BeatVisualizer getFrequencyData={p.getFrequencyData || (() => null)} playing={p.playing} accent={p.themeAccent} active={p.open} className="np-art np-visualizer" />
            )}
            <div className="np-bars" aria-hidden>
              {[0, 1, 2, 3, 4].map((i) => <span key={i} style={{ animationDelay: `${i * 0.13}s` }} />)}
            </div>
          </div>

          <div className="np-meta" data-drag-close>
            <h2>{p.track.title}</h2>
            <p>{p.track.artist} · {p.track.format} · {p.track.folder}</p>
          </div>
        </>
      )}

      {/* Up Next — next track preview with one-tap Queue access */}
      <button className="next-preview glass-card" onClick={p.onOpenQueue} aria-label="Open queue">
        {next?.track ? (
          <>
            <ArtTile track={next.track} size={40} className="next-art" />
            <span className="next-meta">
              <small>UP NEXT{next.label && next.label !== "What's Coming Next" ? ` · ${next.label.toUpperCase()}` : ''}</small>
              <strong>{next.track.title}</strong>
              <em>{next.track.artist}</em>
            </span>
          </>
        ) : (
          <>
            <span className="next-art next-end"><Icon.List /></span>
            <span className="next-meta">
              <small>UP NEXT</small>
              <strong>{next?.label || 'End of queue'}</strong>
              <em>{p.repeat === 'one' ? 'This track repeats' : p.repeat === 'all' ? 'Queue starts over' : 'Nothing else queued'}</em>
            </span>
          </>
        )}
        <span className="queue-open-label"><Icon.List /> Queue</span>
      </button>

      <div className="np-seek">
        <GlassSlider min={0} max={Math.max(1, p.duration || p.track.duration)} step={0.1} value={Math.min(p.position, p.duration || p.track.duration)} onChange={p.onSeek} aria-label="Seek" />
        <div className="np-times"><span>{fmtTime(p.position)}</span><span>−{fmtTime(remaining)}</span></div>
      </div>

      <div className="np-controls">
        <button className={`icon-btn toggle ${p.shuffle ? 'active' : ''}`} onClick={p.onShuffle} aria-label="Shuffle"><Icon.Shuffle />{p.shuffle && <i />}</button>
        <button className="icon-btn big" onClick={p.onPrev} aria-label="Previous"><Icon.Prev /></button>
        <button className="icon-btn hero" onClick={p.onToggle} aria-label={p.playing ? 'Pause' : 'Play'}>{p.playing ? <Icon.Pause /> : <Icon.Play />}</button>
        <button className="icon-btn big" onClick={p.onNext} aria-label="Next"><Icon.Next /></button>
        <button className={`icon-btn toggle ${p.repeat !== 'off' ? 'active' : ''}`} onClick={p.onRepeat} aria-label={`Repeat ${p.repeat}`}>
          {p.repeat === 'one' ? <Icon.RepeatOne /> : <Icon.Repeat />}{p.repeat !== 'off' && <i />}
        </button>
      </div>
      <p className="np-repeat-label">{p.repeat === 'off' ? 'Repeat Off' : p.repeat === 'all' ? 'Repeat All' : 'Repeat One'} · {p.shuffle ? 'Shuffle On' : 'Shuffle Off'} · Gapless · Swipe ◂ ▸ tracks · Drag ↓ close</p>

      <div className="np-actions-row">
        <button className={`np-action-pill ${p.lyricsOpen ? 'active' : ''}`} onClick={p.onToggleLyrics} aria-pressed={!!p.lyricsOpen}>
          <Icon.Music /> Lyrics
        </button>
        <button className="np-action-pill" onClick={p.onOpenQueue}>
          <Icon.List /> Queue
        </button>
        <button className="np-action-pill" onClick={p.onOpenEq}>
          <Icon.Eq /> Equalizer
        </button>
      </div>

      <div className="np-volume glass-card">
        <button className="icon-btn" onClick={p.onMute} aria-label={p.muted ? 'Unmute' : 'Mute'}>{p.muted || p.volume === 0 ? <Icon.Mute /> : <Icon.Volume />}</button>
        <GlassSlider min={0} max={1} step={0.01} value={p.muted ? 0 : p.volume} onChange={p.onVolume} label="Volume" format={(v) => `${Math.round(v * 100)}%`} />
      </div>
    </section>
  );
}

export const MiniPlayer = memo(MiniPlayerInner);
export const NowPlaying = memo(NowPlayingInner);
