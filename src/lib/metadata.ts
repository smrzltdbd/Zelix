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

interface Id3 { title?: string; artist?: string; album?: string; art?: Blob; lyrics?: string }

function decodeTextWithEncoding(enc: number, body: Uint8Array): string {
  const headed = new Uint8Array(body.length + 1);
  headed[0] = enc;
  headed.set(body, 1);
  return decodeId3Text(headed);
}

function skipDescriptor(frame: Uint8Array, start: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = start; i + 1 < frame.length; i += 2) {
      if (frame[i] === 0 && frame[i + 1] === 0) return i + 2;
    }
    return frame.length;
  }
  let p = start;
  while (p < frame.length && frame[p] !== 0) p++;
  return Math.min(p + 1, frame.length);
}

async function parseId3(file: Blob): Promise<Id3> {
  const out: Id3 = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (!(head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33)) return out; // "ID3"
    const version = head[3];
    const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
    const buf = new Uint8Array(await file.slice(0, 10 + Math.min(size, 2_500_000)).arrayBuffer());
    let pos = 10;
    while (pos + 10 <= buf.length) {
      const id = String.fromCharCode(...buf.subarray(pos, pos + 4));
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      // ID3v2.4 frame sizes are syncsafe; v2.2 has no frames we care about here.
      const frameSize = version >= 4
        ? ((buf[pos + 4] & 0x7f) << 21) | ((buf[pos + 5] & 0x7f) << 14) | ((buf[pos + 6] & 0x7f) << 7) | (buf[pos + 7] & 0x7f)
        : (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
      if (frameSize <= 0 || pos + 10 + frameSize > buf.length + 10) break;
      const frame = buf.subarray(pos + 10, pos + 10 + frameSize);
      if (id === 'TIT2') out.title = decodeId3Text(frame);
      else if (id === 'TPE1') out.artist = decodeId3Text(frame);
      else if (id === 'TALB') out.album = decodeId3Text(frame);
      else if (id === 'USLT' && !out.lyrics && frame.length > 4) {
        // encoding(1) | language(3) | descriptor(z) | lyrics text
        const enc = frame[0];
        const textStart = skipDescriptor(frame, 4, enc);
        const text = decodeTextWithEncoding(enc, frame.subarray(textStart)).trim();
        if (text) out.lyrics = text;
      } else if (id === 'SYLT' && !out.lyrics && frame.length > 6) {
        // Synchronised lyrics: text segments each followed by a 4-byte
        // timestamp. We keep the text lines (timing is re-derivable from
        // most LRC-style exports; plain display is better than none).
        try {
          const enc = frame[0];
          let p = skipDescriptor(frame, 6, enc);
          const lines: string[] = [];
          while (p < frame.length) {
            const end = skipDescriptor(frame, p, enc);
            const seg = decodeTextWithEncoding(enc, frame.subarray(p, Math.max(p, end - (enc === 1 || enc === 2 ? 2 : 1)))).trim();
            if (seg) lines.push(seg);
            p = end + 4; // skip timestamp
            if (lines.length > 400) break;
          }
          if (lines.length) out.lyrics = lines.join('\n');
        } catch { /* unsynced fallback only */ }
      }
      else if (id === 'APIC' && frame.length > 4 && !out.art) {
        // encoding(1) | mime(asciiz) | picture-type(1) | description(z) | image
        // The description terminator is 1 byte for Latin-1/UTF-8 (enc 0/3)
        // and a 2-byte aligned 00 00 for UTF-16 (enc 1/2) — the old parser
        // assumed 1 byte everywhere and corrupted art offsets on UTF-16 tags.
        const enc = frame[0];
        let p = 1;
        while (p < frame.length && frame[p] !== 0) p++;
        const mime = new TextDecoder().decode(frame.subarray(1, p)).trim() || 'image/jpeg';
        p += 1; // mime null terminator
        p += 1; // picture type
        if (enc === 1 || enc === 2) {
          const descStart = p;
          p = frame.length;
          for (let i = descStart; i + 1 < frame.length; i += 2) {
            if (frame[i] === 0 && frame[i + 1] === 0) { p = i + 2; break; }
          }
        } else {
          while (p < frame.length && frame[p] !== 0) p++;
          p += 1;
        }
        // .slice() copies: the art must not retain the whole 2.5MB tag buffer.
        if (p < frame.length) out.art = new Blob([frame.slice(p)], { type: mime });
      }
      pos += 10 + frameSize;
    }
  } catch { /* fall back to filename */ }
  return out;
}

/* FLAC: STREAMINFO(0) … VORBIS_COMMENT(4) carries title/artist/album and
   PICTURE(6) carries embedded cover art (METADATA_BLOCK_PICTURE). */
async function parseFlac(file: Blob): Promise<Id3> {
  const out: Id3 = {};
  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (!(head[0] === 0x66 && head[1] === 0x4c && head[2] === 0x61 && head[3] === 0x43)) return out; // "fLaC"
    let offset = 4;
    for (let block = 0; block < 24; block++) {
      const hdr = new Uint8Array(await file.slice(offset, offset + 4).arrayBuffer());
      if (hdr.length < 4) break;
      const isLast = (hdr[0] & 0x80) !== 0;
      const type = hdr[0] & 0x7f;
      const len = (hdr[1] << 16) | (hdr[2] << 8) | hdr[3];
      if (len <= 0 || len > 16_000_000) break;
      const data = new Uint8Array(await file.slice(offset + 4, offset + 4 + len).arrayBuffer());
      if (type === 4) parseVorbisComment(data, out);
      if (type === 6 && !out.art) {
        const pic = parseFlacPicture(data);
        if (pic) out.art = pic;
      }
      offset += 4 + len;
      if (isLast) break;
    }
  } catch { /* fall back to filename */ }
  return out;
}

function readU32BE(b: Uint8Array, o: number) { return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }
function readU32LE(b: Uint8Array, o: number) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

function parseVorbisComment(data: Uint8Array, out: Id3) {
  try {
    let p = 0;
    const vendorLen = readU32LE(data, p); p += 4 + vendorLen;
    const count = readU32LE(data, p); p += 4;
    for (let i = 0; i < count && p + 4 <= data.length; i++) {
      const len = readU32LE(data, p); p += 4;
      const entry = new TextDecoder('utf-8').decode(data.subarray(p, p + len)); p += len;
      const eq = entry.indexOf('=');
      if (eq < 0) continue;
      const key = entry.slice(0, eq).toUpperCase();
      const val = entry.slice(eq + 1).trim();
      if (!val) continue;
      if (key === 'TITLE') out.title = val;
      else if (key === 'ARTIST') out.artist = val;
      else if (key === 'ALBUM') out.album = val;
      else if ((key === 'LYRICS' || key === 'UNSYNCEDLYRICS' || key === 'UNSYNCED LYRICS') && !out.lyrics) out.lyrics = val;
      else if (key === 'METADATA_BLOCK_PICTURE' && !out.art) {
        // Base64-encoded FLAC PICTURE block (standard in Ogg/Opus tags).
        try {
          const binary = atob(val.replace(/\s+/g, ''));
          const bytes = new Uint8Array(binary.length);
          for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
          const pic = parseFlacPicture(bytes);
          if (pic) out.art = pic;
        } catch { /* malformed picture block */ }
      }
    }
  } catch { /* partial tags are fine */ }
}

function parseFlacPicture(data: Uint8Array): Blob | null {
  try {
    let p = 4; // skip picture type
    const mimeLen = readU32BE(data, p); p += 4;
    const mime = new TextDecoder().decode(data.subarray(p, p + mimeLen)) || 'image/jpeg'; p += mimeLen;
    const descLen = readU32BE(data, p); p += 4 + descLen;
    p += 16; // width, height, depth, colours
    const dataLen = readU32BE(data, p); p += 4;
    if (dataLen <= 0 || p + dataLen > data.length) return null;
    return new Blob([data.slice(p, p + dataLen)], { type: mime });
  } catch { return null; }
}

function findFourCc(b: Uint8Array, fourCc: string, from = 0): number {
  const a = fourCc.charCodeAt(0), c = fourCc.charCodeAt(1), d = fourCc.charCodeAt(2), e = fourCc.charCodeAt(3);
  for (let i = from; i + 3 < b.length; i++) {
    if (b[i] === a && b[i + 1] === c && b[i + 2] === d && b[i + 3] === e) return i;
  }
  return -1;
}

/* MP4/M4A: walk top-level boxes to moov, then read ilst atoms.
   covr→art (data atom: type 13=JPEG / 14=PNG), ©nam/©ART/©alb/©lyr→text. */
async function parseMp4(file: Blob): Promise<Id3> {
  const out: Id3 = {};
  try {
    let offset = 0;
    let moov: Uint8Array | null = null;
    for (let i = 0; i < 64 && offset + 8 <= file.size; i++) {
      const hdr = new Uint8Array(await file.slice(offset, offset + 16).arrayBuffer());
      if (hdr.length < 8) break;
      let boxSize = readU32BE(hdr, 0);
      const type = String.fromCharCode(hdr[4], hdr[5], hdr[6], hdr[7]);
      let headerSize = 8;
      if (boxSize === 1) { // 64-bit largesize
        boxSize = Number((BigInt(readU32BE(hdr, 8)) << 32n) | BigInt(readU32BE(hdr, 12)));
        headerSize = 16;
      } else if (boxSize === 0) {
        boxSize = file.size - offset;
      }
      if (boxSize < headerSize) break;
      if (type === 'moov') {
        const cap = Math.min(boxSize, 24_000_000);
        moov = new Uint8Array(await file.slice(offset, offset + cap).arrayBuffer());
        break;
      }
      offset += boxSize;
    }
    if (!moov) return out;

    const readDataAtomText = (atomStart: number): string => {
      // atomStart points at the size field of the metadata atom; its first
      // child is usually a 'data' atom (size,type,flags,reserved,value…).
      const dataIdx = findFourCc(moov!, 'data', atomStart);
      if (dataIdx < 0 || dataIdx + 12 > moov!.length) return '';
      const dataSize = readU32BE(moov!, dataIdx - 4);
      const valueStart = dataIdx + 12;
      const valueEnd = Math.min(moov!.length, dataIdx - 4 + dataSize);
      return new TextDecoder('utf-8').decode(moov!.subarray(valueStart, valueEnd)).trim();
    };

    const textAtoms: [string, 'title' | 'artist' | 'album' | 'lyrics'][] = [
      ['©nam', 'title'], ['©ART', 'artist'], ['aART', 'artist'], ['©alb', 'album'], ['©lyr', 'lyrics'],
    ];
    for (const [atom, field] of textAtoms) {
      if (out[field]) continue;
      const idx = findFourCc(moov, atom);
      if (idx >= 4) {
        const val = readDataAtomText(idx - 4);
        if (val) out[field] = val;
      }
    }

    const covrIdx = findFourCc(moov, 'covr');
    if (covrIdx >= 4 && !out.art) {
      const dataIdx = findFourCc(moov, 'data', covrIdx);
      if (dataIdx >= 4) {
        const dataSize = readU32BE(moov, dataIdx - 4);
        const flags = readU32BE(moov, dataIdx + 4);
        const imgStart = dataIdx + 12;
        const imgEnd = Math.min(moov.length, dataIdx - 4 + dataSize);
        if (imgEnd > imgStart) {
          const typeFlag = flags & 0xff;
          out.art = new Blob([moov.slice(imgStart, imgEnd)], { type: typeFlag === 14 ? 'image/png' : 'image/jpeg' });
        }
      }
    }
  } catch { /* fall back to filename */ }
  return out;
}

/* Ogg Vorbis / Opus: reassemble header packets from pages (first 1MB is
   plenty — comment headers live at the start), then parse Vorbis comments
   (which also carry METADATA_BLOCK_PICTURE and LYRICS). */
async function parseOgg(file: Blob): Promise<Id3> {
  const out: Id3 = {};
  try {
    const buf = new Uint8Array(await file.slice(0, 1_000_000).arrayBuffer());
    let offset = 0;
    let packet = new Uint8Array(0);
    const packets: Uint8Array[] = [];
    while (offset + 27 <= buf.length && packets.length < 6) {
      if (!(buf[offset] === 0x4f && buf[offset + 1] === 0x67 && buf[offset + 2] === 0x67 && buf[offset + 3] === 0x53)) break; // "OggS"
      const segCount = buf[offset + 26];
      const segTableStart = offset + 27;
      let payloadLen = 0;
      for (let s = 0; s < segCount; s++) payloadLen += buf[segTableStart + s] || 0;
      const payloadStart = segTableStart + segCount;
      let consumed = 0;
      for (let s = 0; s < segCount; s++) {
        const segLen = buf[segTableStart + s] || 0;
        const seg = buf.subarray(payloadStart + consumed, payloadStart + consumed + segLen);
        const merged = new Uint8Array(packet.length + seg.length);
        merged.set(packet); merged.set(seg, packet.length);
        packet = merged;
        consumed += segLen;
        if (segLen < 255) { packets.push(packet); packet = new Uint8Array(0); }
      }
      offset = payloadStart + payloadLen;
    }
    for (const pkt of packets) {
      const isVorbis = pkt.length > 7 && pkt[0] === 0x03 && String.fromCharCode(...pkt.subarray(1, 7)) === 'vorbis';
      const isOpus = pkt.length > 8 && String.fromCharCode(...pkt.subarray(0, 8)) === 'OpusTags';
      if (isVorbis) parseVorbisComment(pkt.subarray(7), out);
      else if (isOpus) parseVorbisComment(pkt.subarray(8), out);
      if (out.title || out.art || out.lyrics) {
        // Identification + comment packets are both parsed by now in
        // practice; keep scanning a little for late comment packets.
        if (out.title && (out.art || out.lyrics)) break;
      }
    }
  } catch { /* fall back to filename */ }
  return out;
}

/** Tag dispatcher: ID3v2 (MP3), FLAC, MP4/M4A, Ogg/Opus — else filename. */
async function parseTags(file: Blob): Promise<Id3> {
  try {
    const magic = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (magic[0] === 0x66 && magic[1] === 0x4c) return parseFlac(file); // "fL…"
    if (magic[0] === 0x4f && magic[1] === 0x67 && magic[2] === 0x67 && magic[3] === 0x53) return parseOgg(file); // "OggS"
    if (magic.length >= 8 && String.fromCharCode(magic[4], magic[5], magic[6], magic[7]) === 'ftyp') return parseMp4(file);
    return parseId3(file);
  } catch {
    return {};
  }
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

/* Thumbnail cache: values are 112px data URLs (never object URLs), so
   nothing needs revoking when rows unmount. Capped — oldest entries are
   evicted so a huge library cannot grow this map without bound. */
const thumbCache = new Map<string, string>();
const THUMB_CACHE_MAX = 96;
function cacheThumb(id: string, url: string) {
  thumbCache.set(id, url);
  if (thumbCache.size > THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value;
    if (oldest) thumbCache.delete(oldest);
  }
}

export async function artUrl(track: Track): Promise<string> {
  if (thumbCache.has(track.id)) return thumbCache.get(track.id)!;
  let url: string;
  if (track.art) {
    // Embedded art wins. On any decode failure we fall back to generated
    // art — crucially NOT to a leaked object URL (the old fallback created
    // one per failure and cached it forever).
    url = await downscaleArt(track.art).catch(() => generatedArt(track));
  } else if (track.artworkUri) {
    url = track.artworkUri; // native MediaStore album art
  } else {
    url = generatedArt(track);
  }
  cacheThumb(track.id, url);
  return url;
}

/** Decode an image Blob to a drawable source. Any temporary object URL
    created for the <img> fallback is revoked as soon as decoding settles. */
async function decodeArtSource(art: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(art);
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(art);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Artwork decode failed')); };
    img.src = url;
  });
}

/* Downscale embedded art to 112px so scrolling never decodes full-size images. */
async function downscaleArt(art: Blob): Promise<string> {
  const bmp = await decodeArtSource(art);
  try {
    const w = (bmp as ImageBitmap).width || (bmp as HTMLImageElement).naturalWidth || 0;
    const h = (bmp as ImageBitmap).height || (bmp as HTMLImageElement).naturalHeight || 0;
    if (!w || !h) throw new Error('Empty artwork bitmap');
    const size = 112;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    const scale = Math.max(size / w, size / h);
    ctx.drawImage(bmp, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    try { (bmp as ImageBitmap).close?.(); } catch { /* HTMLImageElement has no close */ }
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
  if (artMemo.size > 96) {
    const oldest = artMemo.keys().next().value;
    if (oldest) artMemo.delete(oldest);
  }
  return url;
}

export async function scanFile(file: File, folderHint?: string): Promise<Track> {
  const url = URL.createObjectURL(file);
  try {
    const [id3, duration] = await Promise.all([parseTags(file), probeDuration(url)]);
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
      lyrics: id3.lyrics || undefined,
      lyricsSource: id3.lyrics ? 'embedded' : undefined,
    };
  } finally {
    // Keep the URL out of memory churn; the blob is re-URL'd at play time.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
