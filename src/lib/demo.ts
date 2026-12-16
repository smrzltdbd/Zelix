import type { Track } from '../types';

/* Demo library — synthesized entirely on-device with OfflineAudioContext.
   No downloads, no accounts: Zelix is playable the second it opens.
   Rendered lo-fi at 16 kHz mono to stay tiny on low-end storage. */

interface DemoSpec {
  title: string; artist: string; album: string; folder: string;
  seconds: number; bpm: number; root: number; mode: number[]; mood: number;
}

const SPECS: DemoSpec[] = [
  { title: 'Midnight Static', artist: 'Zelix Demo Ensemble', album: 'Offline Sessions', folder: 'Zelix Demo', seconds: 44, bpm: 76, root: 220.0, mode: [0, 3, 5, 7, 10], mood: 0 },
  { title: 'Obsidian Drive', artist: 'Zelix Demo Ensemble', album: 'Offline Sessions', folder: 'Zelix Demo', seconds: 40, bpm: 96, root: 196.0, mode: [0, 2, 4, 7, 9], mood: 1 },
  { title: 'Silver Rain', artist: 'Mono Garden', album: 'Glasshouse', folder: 'Zelix Demo', seconds: 48, bpm: 68, root: 261.63, mode: [0, 3, 5, 7, 10], mood: 2 },
  { title: 'Charcoal Skyline', artist: 'Mono Garden', album: 'Glasshouse', folder: 'Zelix Demo', seconds: 36, bpm: 104, root: 174.61, mode: [0, 2, 3, 7, 8], mood: 3 },
  { title: 'Paper Moon Signal', artist: 'North Arcade', album: 'No Signal', folder: 'Zelix Demo', seconds: 42, bpm: 88, root: 233.08, mode: [0, 2, 4, 7, 11], mood: 4 },
  { title: 'Low Battery Serenade', artist: 'North Arcade', album: 'No Signal', folder: 'Zelix Demo', seconds: 33, bpm: 72, root: 207.65, mode: [0, 3, 5, 8, 10], mood: 5 },
  // Short clips exist on purpose — they prove the duration filter works.
  { title: 'Voice Note — 09:41', artist: 'WhatsApp Audio', album: 'Voice Notes', folder: 'WhatsApp Audio', seconds: 18, bpm: 90, root: 300, mode: [0, 2, 4], mood: 6 },
  { title: 'Ringtone — Monochrome', artist: 'System Sounds', album: 'Ringtones', folder: 'Ringtones', seconds: 9, bpm: 120, root: 440, mode: [0, 4, 7], mood: 7 },
  { title: 'Notification Ping', artist: 'System Sounds', album: 'Notifications', folder: 'Notifications', seconds: 5, bpm: 132, root: 520, mode: [0, 7], mood: 8 },
];

function noteFreq(root: number, semitones: number) {
  return root * Math.pow(2, semitones / 12);
}

function pluck(ctx: OfflineAudioContext, dest: AudioNode, freq: number, t: number, dur: number, gain: number, type: OscillatorType) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(dest);
  osc.start(t); osc.stop(t + dur + 0.05);
}

function bufferToWav(buffer: AudioBuffer): Blob {
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const bytes = 44 + ch.length * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, bytes - 8, true); wstr(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, ch.length * 2, true);
  for (let i = 0; i < ch.length; i++) {
    const s = Math.max(-1, Math.min(1, ch[i]));
    v.setInt16(44 + i * 2, s * 0x7fff, true);
  }
  return new Blob([ab], { type: 'audio/wav' });
}

/* Web Audio compatibility: standard, prefixed (old WebViews) or absent. */
export function getOfflineAudioContext(): typeof OfflineAudioContext | null {
  if (typeof window === 'undefined') return null;
  return window.OfflineAudioContext
    || (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
    || null;
}

async function render(spec: DemoSpec): Promise<Blob> {
  const OfflineCtx = getOfflineAudioContext();
  if (!OfflineCtx) throw new Error('OfflineAudioContext is not supported in this browser / WebView');
  const sr = 16000;
  const ctx = new OfflineCtx(1, Math.ceil(sr * spec.seconds), sr);
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);

  const beat = 60 / spec.bpm;
  const steps = Math.floor(spec.seconds / (beat / 2));
  let rngState = spec.mood * 7919 + 13;
  const rand = () => { rngState = (rngState * 16807) % 2147483647; return rngState / 2147483647; };
  const chords = [0, -4, 3, -2]; // i – VI – III – VII-ish movement in semitone offsets

  for (let s = 0; s < steps; s++) {
    const t = s * (beat / 2);
    const bar = Math.floor(s / 8);
    const chordRoot = chords[bar % chords.length];
    if (s % 8 === 0) {
      // pad root + fifth
      pluck(ctx, master, noteFreq(spec.root, chordRoot - 12), t, beat * 4, 0.10, 'sine');
      pluck(ctx, master, noteFreq(spec.root, chordRoot - 5), t, beat * 4, 0.06, 'sine');
    }
    if (s % 4 === 0) pluck(ctx, master, noteFreq(spec.root, chordRoot - 24), t, beat, 0.16, 'triangle'); // bass
    if (rand() > 0.34) {
      const deg = spec.mode[Math.floor(rand() * spec.mode.length)];
      pluck(ctx, master, noteFreq(spec.root, chordRoot + deg + 12), t, beat * (rand() > 0.7 ? 1.6 : 0.7), 0.11, spec.mood % 2 ? 'triangle' : 'sine');
    }
    if (spec.seconds > 12 && s % 2 === 0) {
      // soft tick "hat"
      const nb = ctx.createBuffer(1, 320, sr);
      const d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (rand() * 2 - 1) * (1 - i / d.length);
      const src = ctx.createBufferSource(); src.buffer = nb;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6000;
      const g = ctx.createGain(); g.gain.value = 0.05;
      src.connect(hp).connect(g).connect(master); src.start(t);
    }
  }
  const buffer = await ctx.startRendering();
  return bufferToWav(buffer);
}

const DEMO_LYRICS: Record<string, string> = {
  'Midnight Static': `[00:00.00]Midnight static on the dial
[00:06.00]Silver rain on a darkened street
[00:12.00]Every frequency remembers you
[00:18.00]Every signal pulls me through
[00:24.00]Hold the silence, hold it close
[00:30.00]You're the station I need most`,
  'Silver Rain': `Silver rain on the windowpane
Counting every quiet name
If the morning lets us stay
We'll let the static wash away`,
};

export async function buildDemoLibrary(onProgress?: (done: number, total: number) => void): Promise<Track[]> {
  const tracks: Track[] = [];
  for (let i = 0; i < SPECS.length; i++) {
    const spec = SPECS[i];
    const blob = await render(spec);
    tracks.push({
      id: `demo-${i}-${spec.title.replace(/\W+/g, '-').toLowerCase()}`,
      title: spec.title, artist: spec.artist, album: spec.album, folder: spec.folder,
      fileName: `${spec.title}.wav`, format: 'WAV', duration: spec.seconds,
      size: blob.size, source: 'demo', addedAt: Date.now() + i, blob, art: null,
      lyrics: DEMO_LYRICS[spec.title],
      lyricsSource: DEMO_LYRICS[spec.title] ? 'embedded' : undefined,
    });
    onProgress?.(i + 1, SPECS.length);
    // Yield so the first paint / 60fps UI never waits on synthesis.
    await new Promise((r) => setTimeout(r, 0));
  }
  return tracks;
}
