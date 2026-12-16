import { useEffect, useState } from 'react';
import type { Track } from '../types';
import { artUrl, generatedArt } from '../lib/metadata';

/** Shows embedded ID3 art (async-downscaled + cached) when present,
    otherwise the deterministic monochrome generated cover. */
export default function TrackArt({ track, size, className }: { track: Track; size: number; className?: string }) {
  const [src, setSrc] = useState(() => generatedArt(track));
  useEffect(() => {
    let alive = true;
    setSrc(generatedArt(track));
    if (track.art) {
      artUrl(track).then((u) => { if (alive) setSrc(u); }).catch(() => {});
    }
    return () => { alive = false; };
  }, [track]);
  return <img src={src} alt="" width={size} height={size} className={className} loading="lazy" draggable={false} />;
}
