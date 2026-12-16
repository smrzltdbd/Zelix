import { memo, useEffect, useState } from 'react';
import type { Track } from '../types';
import { artUrl, generatedArt } from '../lib/metadata';

/** Cover-art precedence: embedded ID3/FLAC art (async-downscaled to a
    cached 112px data URL) → native MediaStore artworkUri → deterministic
    generated cover. No object URLs are created, so unmounting rows can
    never leak them. Memoized so position ticks don't re-render rows. */
function TrackArt({ track, size, className }: { track: Track; size: number; className?: string }) {
  const [src, setSrc] = useState(() => (track.art ? generatedArt(track) : track.artworkUri || generatedArt(track)));
  useEffect(() => {
    let alive = true;
    if (track.art) {
      // Show the generated placeholder instantly, swap in the real cover.
      setSrc(generatedArt(track));
      artUrl(track).then((u) => { if (alive) setSrc(u); }).catch(() => {});
    } else if (track.artworkUri) {
      setSrc(track.artworkUri);
    } else {
      setSrc(generatedArt(track));
    }
    return () => { alive = false; };
  }, [track]);
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={className}
      loading="lazy"
      draggable={false}
      onError={() => setSrc(generatedArt(track))}
    />
  );
}

export default memo(TrackArt);
