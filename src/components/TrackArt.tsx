import { memo, useMemo } from 'react';
import type { Track } from '../types';

function hashTrack(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildMonochromeArt(track: Track): string {
  const seedKey = `${track.id ?? ''}|${track.title ?? ''}|${track.artist ?? ''}`;
  const h = hashTrack(seedKey);
  const bars = [
    22 + (h % 36),
    30 + ((h >>> 5) % 42),
    18 + ((h >>> 10) % 48),
    26 + ((h >>> 15) % 38),
    20 + ((h >>> 20) % 34),
  ];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="20" fill="#121212"/><rect x="1" y="1" width="118" height="118" rx="19" fill="none" stroke="#ffffff" stroke-opacity="0.14"/><g fill="#ffffff" fill-opacity="0.88"><rect x="26" y="${60 - bars[0] / 2}" width="8" height="${bars[0]}" rx="4"/><rect x="41" y="${60 - bars[1] / 2}" width="8" height="${bars[1]}" rx="4"/><rect x="56" y="${60 - bars[2] / 2}" width="8" height="${bars[2]}" rx="4"/><rect x="71" y="${60 - bars[3] / 2}" width="8" height="${bars[3]}" rx="4"/><rect x="86" y="${60 - bars[4] / 2}" width="8" height="${bars[4]}" rx="4"/></g></svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Renders a lightweight monochrome waveform/visualizer artwork image for a track
    without creating object URLs or relying on external cover fields. Memoized so
    playback position ticks do not re-render list items unnecessarily. */
function TrackArt({
  track,
  size,
  className,
}: {
  track: Track;
  size: number;
  className?: string;
}) {
  const src = useMemo(() => buildMonochromeArt(track), [track]);

  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={className}
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  );
}

export default memo(TrackArt);