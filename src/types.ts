export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  folder: string;
  fileName: string;
  format: string;
  duration: number; // seconds
  size: number;
  source: 'demo' | 'local';
  /** dateAdded timestamp (ms). For local files this is the file's
      lastModified (MediaStore DATE_ADDED on native Android), so
      "Date Added: Newest First" reflects the real device library. */
  addedAt: number;
  blob?: Blob;
  /** Playable source for native tracks: a file path already converted
      via Capacitor.convertFileSrc (local HTTPS file server). */
  uri?: string;
  /** Original MediaStore content:// URI, kept as a one-time fallback
      source if the converted file-server URL fails to load. */
  sourceUri?: string;
  /* No album-cover fields exist on purpose: Zelix never extracts, stores
     or renders cover art — the BeatVisualizer is the only artwork. Old
     persisted rows may still carry art blobs; normalizeTrack drops them. */
  /** Lyrics text (plain or LRC with [mm:ss.xx] timestamps). */
  lyrics?: string;
  /** Where the lyrics came from — manual edits are never overwritten by rescans. */
  lyricsSource?: 'embedded' | 'sidecar' | 'manual';
}

export type SortMode = 'az' | 'za' | 'dateAdded';

export const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: 'az', label: 'Name: A – Z' },
  { id: 'za', label: 'Name: Z – A' },
  { id: 'dateAdded', label: 'Date Added: Newest First' },
];

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
export type View = 'songs' | 'playlists' | 'folders';

export interface DurationFilter {
  preset: 'all' | 'hide30' | 'hide60' | 'custom';
  min: number; // seconds
  max: number; // seconds (Infinity stored as 36000)
}

export interface EqState {
  enabled: boolean;
  mode: '5' | '10';
  gains: number[]; // 10 bands, -12..+12 dB
  preset: string;
  bassBoost: number; // 0..100
  virtualizer: number; // 0..100
}

export const EQ_FREQS_10 = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_FREQS_5 = [60, 230, 910, 3600, 14000];

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
  Vocal: [-2, -1, 0, 2, 4, 5, 5, 3, 1, 0],
  Rock: [5, 4, 2, 0, -1, 1, 3, 5, 6, 6],
  Pop: [-1, 1, 3, 4, 5, 4, 2, 0, -1, -1],
  Classical: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4],
  Electronic: [6, 5, 2, 0, -2, 1, 2, 4, 6, 7],
};

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

export function fmtSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
