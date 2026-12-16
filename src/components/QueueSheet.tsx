import { memo } from 'react';
import type { Track } from '../types';
import { fmtTime } from '../types';
import TrackArt from './TrackArt';
import { Icon } from './Glass';

/* Interactive queue: current track pinned at top, upcoming tracks below.
   Tap any upcoming track to jump to it; ✕ removes it from the queue.
   The list is its own scroller (data-scrollable) so the player's
   drag-down-to-close from the top/header area is never blocked, and
   only visible rows render — long queues stay at 60fps. */
function QueueSheet({ open, queue, currentId, playing, repeatLabel, onClose, onPlayTrack, onRemove }: {
  open: boolean;
  queue: Track[];
  currentId: string | null;
  playing: boolean;
  repeatLabel: string;
  onClose: () => void;
  onPlayTrack: (track: Track) => void;
  onRemove: (trackId: string) => void;
}) {
  const currentIdx = queue.findIndex((t) => t.id === currentId);
  const now = currentIdx >= 0 ? queue[currentIdx] : null;
  const upcoming = currentIdx >= 0 ? queue.slice(currentIdx + 1) : queue;

  return (
    <div className={`sheet-backdrop ${open ? 'open' : ''}`} onClick={onClose} aria-hidden={!open}>
      <section className={`queue-sheet glass-heavy ${open ? 'open' : ''}`} onClick={(e) => e.stopPropagation()} aria-label="Queue">
        <div className="sheet-grab" data-drag-close />
        <header className="sheet-head">
          <div>
            <h2>Queue</h2>
            <p>{queue.length} track{queue.length === 1 ? '' : 's'} · {repeatLabel}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close queue"><Icon.Close /></button>
        </header>

        <div className="queue-scroll" data-scrollable>
          {now && (
            <>
              <p className="queue-section-label">NOW PLAYING</p>
              <div className="queue-row active">
                <TrackArt track={now} size={44} />
                <div className="song-meta">
                  <strong>{now.title}</strong>
                  <span>{now.artist}</span>
                </div>
                {playing
                  ? <span className="eq-bars" aria-hidden>{[0, 1, 2].map((i) => <i key={i} style={{ animationDelay: `${i * 0.14}s` }} />)}</span>
                  : <span className="duration-tag">{fmtTime(now.duration)}</span>}
              </div>
            </>
          )}

          <p className="queue-section-label">COMING NEXT{upcoming.length ? ` · ${upcoming.length}` : ''}</p>
          {upcoming.length ? upcoming.map((t, i) => (
            <div key={`${t.id}-${i}`} className="queue-row" onClick={() => onPlayTrack(t)} role="button" aria-label={`Play ${t.title} now`}>
              <span className="queue-index">{i + 1}</span>
              <TrackArt track={t} size={44} />
              <div className="song-meta">
                <strong>{t.title}</strong>
                <span>{t.artist} · {t.album}</span>
              </div>
              <span className="duration-tag">{fmtTime(t.duration)}</span>
              <button
                className="icon-btn small"
                aria-label={`Remove ${t.title} from queue`}
                onClick={(e) => { e.stopPropagation(); onRemove(t.id); }}
              ><Icon.Close /></button>
            </div>
          )) : (
            <div className="lyrics-empty queue-empty">
              <Icon.List />
              <h3>Nothing coming up</h3>
              <p>{repeatLabel === 'Repeat One' ? 'This track will repeat.' : repeatLabel === 'Repeat All' ? 'The queue will start over from the top.' : 'This is the end of the queue — play another song or turn on Repeat All.'}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default memo(QueueSheet);
