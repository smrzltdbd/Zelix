import { memo } from 'react';
import type { Track } from '../types';

/* Static monochrome tile used wherever a small artwork thumbnail used to
   be (song rows, queue, next-up preview, mini-player, playlists).
   Zelix no longer renders album cover images anywhere: the full player
   shows the live BeatVisualizer, and these compact slots show this
   lightweight identity tile instead — no <img>, no decoding, no object
   URLs, no per-row animation cost on low-end devices. */
function ArtTile({ track, size, className }: { track: Track; size: number; className?: string }) {
  const letter = (typeof track?.title === 'string' && track.title.trim().charAt(0).toUpperCase()) || 'Z';
  return (
    <div
      className={`art-tile ${className || ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="art-tile-letter">{letter}</span>
      <span className="art-tile-bars"><i /><i /><i /></span>
    </div>
  );
}

export default memo(ArtTile);
