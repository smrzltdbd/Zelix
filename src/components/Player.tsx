import type { RepeatMode, Track } from '../types';
import { fmtTime } from '../types';
import TrackArt from './TrackArt';
import { GlassSlider, Icon } from './Glass';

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
}

export function MiniPlayer(p: PlayerProps & { onExpand: () => void }) {
  if (!p.track) return null;
  const progress = p.duration ? (p.position / p.duration) * 100 : 0;
  return (
    <div className="mini-player glass-heavy" onClick={p.onExpand} role="button" aria-label="Open now playing">
      <div className="mini-progress" style={{ transform: `scaleX(${progress / 100})` }} />
      <TrackArt track={p.track} size={44} className="mini-art" />
      <div className="mini-meta">
        <strong>{p.track.title}</strong>
        <span>{p.track.artist} · {fmtTime(p.position)} / {fmtTime(p.duration || p.track.duration)}</span>
      </div>
      <button className="icon-btn" aria-label="Previous" onClick={(e) => { e.stopPropagation(); p.onPrev(); }}><Icon.Prev /></button>
      <button className="icon-btn primary" aria-label={p.playing ? 'Pause' : 'Play'} onClick={(e) => { e.stopPropagation(); p.onToggle(); }}>
        {p.playing ? <Icon.Pause /> : <Icon.Play />}
      </button>
      <button className="icon-btn" aria-label="Next" onClick={(e) => { e.stopPropagation(); p.onNext(); }}><Icon.Next /></button>
    </div>
  );
}

export function NowPlaying(p: PlayerProps & { open: boolean; onClose: () => void }) {
  if (!p.track) return null;
  const remaining = (p.duration || p.track.duration) - p.position;
  return (
    <section className={`now-playing glass-heavy ${p.open ? 'open' : ''}`} aria-label="Now playing" aria-hidden={!p.open}>
      <div className="np-glow" />
      <header className="np-head">
        <button className="icon-btn" onClick={p.onClose} aria-label="Close player"><Icon.ChevronDown /></button>
        <div><span>NOW PLAYING</span><strong>{p.track.album}</strong></div>
        <button className="icon-btn" onClick={p.onOpenEq} aria-label="Open equalizer"><Icon.Eq /></button>
      </header>

      <div className={`np-art-wrap ${p.playing ? 'playing' : ''}`}>
        <TrackArt track={p.track} size={320} className="np-art" />
        <div className="np-bars" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => <span key={i} style={{ animationDelay: `${i * 0.13}s` }} />)}
        </div>
      </div>

      <div className="np-meta">
        <h2>{p.track.title}</h2>
        <p>{p.track.artist} · {p.track.format} · {p.track.folder}</p>
      </div>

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
      <p className="np-repeat-label">{p.repeat === 'off' ? 'Repeat Off' : p.repeat === 'all' ? 'Repeat All' : 'Repeat One'} · {p.shuffle ? 'Shuffle On' : 'Shuffle Off'} · Gapless</p>

      <div className="np-volume glass-card">
        <button className="icon-btn" onClick={p.onMute} aria-label={p.muted ? 'Unmute' : 'Mute'}>{p.muted || p.volume === 0 ? <Icon.Mute /> : <Icon.Volume />}</button>
        <GlassSlider min={0} max={1} step={0.01} value={p.muted ? 0 : p.volume} onChange={p.onVolume} label="Volume" format={(v) => `${Math.round(v * 100)}%`} />
      </div>

      <button className="np-eq-link" onClick={p.onOpenEq}><Icon.Eq /> Open Equalizer — 5 / 10-Band, Bass Boost &amp; Virtualizer</button>
    </section>
  );
}
