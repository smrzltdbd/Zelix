import type { Track } from '../types';

/* Fast local metadata extraction (no cover art — visualizer-only app):
   - ID3v2 / FLAC / MP4 / Ogg text tags + lyrics, parsed by hand (no deps)
   - APIC / PICTURE / covr picture data is never read, sliced or stored,
     which keeps scans fast and IndexedDB lean on low-end phones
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

interface Id3 { title?: string; artist?: string; album?: string; lyrics?: string }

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
      // APIC frames are deliberately skipped: Zelix never extracts or
      // renders cover art (the player always shows the visualizer), so
      // slicing/storing picture bytes would only cost scan time and RAM.
      pos += 10 + frameSize;
    }
  } catch { /* fall back to filename */ }
  return out;
}

/* FLAC: VORBIS_COMMENT(4) carries title/artist/album/lyrics.
   PICTURE(6) blocks are skipped untouched — cover art is never used. */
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
      // type 6 (PICTURE): skipped by design — no cover art in Zelix.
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
      // METADATA_BLOCK_PICTURE is ignored: cover art is never rendered.
    }
  } catch { /* partial tags are fine */ }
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

    // 'covr' artwork atoms are intentionally not read — visualizer-only.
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
      if (out.title && out.lyrics) break;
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
      lyrics: id3.lyrics || undefined,
      lyricsSource: id3.lyrics ? 'embedded' : undefined,
    };
  } finally {
    // Keep the URL out of memory churn; the blob is re-URL'd at play time.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
