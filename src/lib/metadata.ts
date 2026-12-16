import type { Track } from '../types';

/* Fast local metadata extraction:
   - ID3v2 (MP3) text frames + embedded APIC art, parsed by hand (no deps)
   - duration via a single shared <audio> probe (preload="metadata")
   - everything else falls back to a clean filename parse            */

const AUDIO_EXT = /\.(mp3|flac|wav|aac|ogg|opus|m4a|aiff?|wma)$/i;
export const isAudioFile = (f: File) => AUDIO_EXT.test(f.name) || f.type.startsWith('audio/');

function decodeId3Text(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  const enc = bytes[0];
  const body = bytes.subarray(1);
  try {
    if (enc === 1) {
      // UTF-16 with BOM
      return new TextDecoder('utf-16').decode(body).replace(/\0/g, '').trim();
    }
    if (enc === 2) return new TextDecoder('utf-16be').decode(body).replace(/\0/g, '').trim();
    if (enc === 3) return new TextDecoder('utf-8').decode(body).replace(/\0/g, '').trim();
    return new TextDecoder('iso-8859-1').decode(body).replace(/\0/g, '').trim();
  } catch { return ''; }
}

interface Id3 { title?: string; artist?: string; album?: string; art?: Blob }

async function parseId3(file: Blob): Promise<Id3> {
  const out: Id3 = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (!(head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33)) return out; // "ID3"
    const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
    const buf = new Uint8Array(await file.slice(0, 10 + Math.min(size, 2_500_000)).arrayBuffer());
    let pos = 10;
    while (pos + 10 <= buf.length) {
      const id = String.fromCharCode(...buf.subarray(pos, pos + 4));
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const frameSize = (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
      if (frameSize <= 0 || pos + 10 + frameSize > buf.length + 10) break;
      const frame = buf.subarray(pos + 10, pos + 10 + frameSize);
      if (id === 'TIT2') out.title = decodeId3Text(frame);
      else if (id === 'TPE1') out.artist = decodeId3Text(frame);
      else if (id === 'TALB') out.album = decodeId3Text(frame);
      else if (id === 'APIC' && frame.length > 4) {
        let p = 1; // skip encoding byte
        while (p < frame.length && frame[p] !== 0) p++;
        const mime = new TextDecoder().decode(frame.subarray(1, p));
        p += 2; // null + picture type
        while (p < frame.length && frame[p] !== 0) p++;
        p += 1;
        if (p < frame.length) out.art = new Blob([frame.subarray(p)], { type: mime || 'image/jpeg' });
      }
      pos += 10 + frameSize;
    }
  } catch { /* fall back to filename */ }
  return out;
}

let probe: HTMLAudioElement | null = null;
function probeDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    if (!probe) { probe = document.createElement('audio'); probe.preload = 'metadata'; }
    const audio = probe;
    const done = (v: number) => { audio.removeEventListener('loadedmetadata', onOk); audio.removeEventListener('error', onErr); resolve(v); };
    const onOk = () => done(isFinite(audio.duration) ? audio.duration : 0);
    const onErr = () => done(0);
    audio.addEventListener('loadedmetadata', onOk);
    audio.addEventListener('error', onErr);
    audio.src = url;
  });
}

export function cleanName(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const dash = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim() };
  return { artist: 'Unknown Artist', title: base || 'Untitled' };
}

const thumbCache = new Map<string, string>();
export async function artUrl(track: Track): Promise<string> {
  if (thumbCache.has(track.id)) return thumbCache.get(track.id)!;
  let url: string;
  if (track.art) {
    url = await downscaleArt(track.art).catch(() => URL.createObjectURL(track.art!));
  } else {
    url = generatedArt(track);
  }
  thumbCache.set(track.id, url);
  return url;
}

/* Downscale embedded art to 112px so scrolling never decodes full-size images. */
async function downscaleArt(art: Blob): Promise<string> {
  if (typeof createImageBitmap !== 'function') throw new Error('createImageBitmap unsupported');
  const bmp = await createImageBitmap(art);
  try {
    if (!bmp.width || !bmp.height) throw new Error('Empty artwork bitmap');
    const size = 112;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    const scale = Math.max(size / bmp.width, size / bmp.height);
    ctx.drawImage(bmp, (size - bmp.width * scale) / 2, (size - bmp.height * scale) / 2, bmp.width * scale, bmp.height * scale);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    try { bmp.close(); } catch { /* noop */ }
  }
}

/* 1×1 obsidian SVG used if canvas is unavailable — generatedArt must
   NEVER throw: it runs inside render (TrackArt state initializer), and a
   throw there takes the whole library down via the ErrorBoundary. */
const FALLBACK_ART =
  'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112"><rect width="112" height="112" fill="#1a1a1a"/><text x="56" y="66" font-family="sans-serif" font-size="36" font-weight="700" fill="#fff" text-anchor="middle">Z</text></svg>',
  );

/* Monochrome procedural cover — deterministic per track, zero assets.
   NOTE (boot-crash fix): the hash math must use UNSIGNED shifts (>>>).
   The old code used signed >> so `%` could return a negative remainder,
   producing a negative ctx.arc() radius → IndexSizeError during render
   for any track whose title/artist hash hit a negative lane. */
const artMemo = new Map<string, string>();
export function generatedArt(track: Pick<Track, 'id' | 'title' | 'artist'>): string {
  const cacheKey = typeof track?.id === 'string' ? track.id : 'unknown';
  if (artMemo.has(cacheKey)) return artMemo.get(cacheKey)!;
  let url = FALLBACK_ART;
  try {
    const title = typeof track?.title === 'string' ? track.title : '';
    const artist = typeof track?.artist === 'string' ? track.artist : '';
    let hash = 0;
    const seed = title + artist;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    const size = 112;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, size, size);
      const base = 14 + (hash % 30);
      g.addColorStop(0, `rgb(${base + 26},${base + 26},${base + 26})`);
      g.addColorStop(1, `rgb(${base},${base},${base})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(255,255,255,0.20)';
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      for (let i = 0; i < 5; i++) {
        // Unsigned shift + positive modulo: radius is always in [8, 41].
        const r = 8 + (((hash >>> (i * 3)) >>> 0) % 34);
        const x = ((hash >>> (i * 2)) >>> 0) % size;
        const y = ((hash >>> (i * 4 + 1)) >>> 0) % size;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 34px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText((title || 'Z').trim().charAt(0).toUpperCase() || 'Z', size / 2, size / 2 + 1);
      url = canvas.toDataURL('image/png');
    }
  } catch {
    url = FALLBACK_ART; /* canvas blocked/tainted — cover art is decorative */
  }
  artMemo.set(cacheKey, url);
  return url;
}

export async function scanFile(file: File, folderHint?: string): Promise<Track> {
  const url = URL.createObjectURL(file);
  try {
    const [id3, duration] = await Promise.all([parseId3(file), probeDuration(url)]);
    const guess = cleanName(file.name);
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const parts = rel.split('/').filter(Boolean);
    const folder = folderHint || (parts.length > 1 ? parts.slice(0, -1).join(' / ') : 'Device Storage');
    return {
      id: `local-${file.name}-${file.size}-${file.lastModified}`.replace(/[^a-zA-Z0-9-_]/g, '_'),
      title: id3.title || guess.title,
      artist: id3.artist || guess.artist,
      album: id3.album || folder,
      folder,
      fileName: file.name,
      format: (file.name.split('.').pop() || 'audio').toUpperCase(),
      duration,
      size: file.size,
      source: 'local',
      // dateAdded: the file's own lastModified (what Android MediaStore
      // exposes as DATE_ADDED), not the moment Zelix happened to scan it.
      addedAt: file.lastModified > 0 ? file.lastModified : Date.now(),
      blob: file,
      art: id3.art || null,
    };
  } finally {
    // Keep the URL out of memory churn; the blob is re-URL'd at play time.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
