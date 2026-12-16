import type { EqState, Track } from '../types';
import { EQ_FREQS_10 } from '../types';

/* Seamless background audio engine
   - Dual-deck gapless: the next track is loaded into the standby deck
     (preload="auto") so `ended` swaps decks with zero dead air.
   - One Web Audio chain: deck → 10× BiquadFilter → bass shelf →
     stereo widener (virtualizer) → master volume → compressor → out.
   - Media Session API drives lock-screen / notification controls.
   - Headphone-disconnect: devicechange with fewer outputs → pause. */

type Handler = () => void;

export class AudioEngine {
  private decks: HTMLAudioElement[] = [];
  private active = 0;
  private sources: MediaElementAudioSourceNode[] = [];
  private deckGains: GainNode[] = [];
  private ctx: AudioContext | null = null;
  private filters: BiquadFilterNode[] = [];
  private bassShelf: BiquadFilterNode | null = null;
  private dry: GainNode | null = null;
  private wet: GainNode | null = null;
  private master: GainNode | null = null;
  private eqIn: GainNode | null = null;
  private urls = new Map<string, string>();
  private eq: EqState | null = null;
  private volumeValue = 0.85;
  private outputCount = -1;

  onPlay: Handler = () => {};
  onPause: Handler = () => {};
  onEnded: Handler = () => {};
  onTime: Handler = () => {};
  onLoaded: Handler = () => {};
  onDeviceDisconnect: Handler = () => {};

  constructor() {
    // Defensive construction: creating the engine must never be able to
    // crash app boot (old WebViews, exotic media stacks). Playback calls
    // re-check deck availability.
    try {
      for (let i = 0; i < 2; i++) {
        const a = document.createElement('audio');
        a.preload = 'auto';
        try { a.crossOrigin = 'anonymous'; } catch { /* noop */ }
        a.addEventListener('play', () => { if (a === this.current) this.onPlay(); });
        a.addEventListener('pause', () => { if (a === this.current) this.onPause(); });
        a.addEventListener('timeupdate', () => { if (a === this.current) this.onTime(); });
        a.addEventListener('loadedmetadata', () => { if (a === this.current) this.onLoaded(); });
        a.addEventListener('ended', () => { if (a === this.current) this.onEnded(); });
        this.decks.push(a);
      }
    } catch { /* decks stay empty; UI still renders */ }
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', async () => {
          try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const outs = devices.filter((d) => d.kind === 'audiooutput').length;
            if (this.outputCount >= 0 && outs < this.outputCount && this.current && !this.current.paused) {
              this.pause();
              this.onDeviceDisconnect();
            }
            this.outputCount = outs;
          } catch { /* permission-gated — ignore */ }
        });
      }
    } catch { /* mediaDevices unsupported */ }
    try {
      document.addEventListener('visibilitychange', () => {
        // Wake locks are dropped when the page hides; re-acquire on return
        // if music is still playing in the foreground session.
        if (document.visibilityState === 'visible' && this.playing) void this.requestWakeLock();
      });
    } catch { /* noop */ }
  }

  /* ---- Screen wake lock (foreground playback) ----
     Held while playing & visible so the Now Playing screen never dims
     mid-interaction. Screen-off playback itself is carried by the audio
     decks + Media Session controls — the lock is released on hide, so it
     never fights the user's screen-off listening. */
  private wakeLock: WakeLockSentinel | null = null;

  async requestWakeLock(): Promise<void> {
    // Feature-check first: old Android WebViews / restricted iframes have
    // no Wake Lock API at all — touching it must never throw.
    if (!('wakeLock' in navigator)) return;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<WakeLockSentinel> } };
      if (!nav.wakeLock?.request || document.visibilityState !== 'visible') return;
      if (this.wakeLock) return;
      this.wakeLock = await nav.wakeLock.request('screen');
      this.wakeLock.addEventListener?.('release', () => { this.wakeLock = null; });
    } catch { /* unsupported or not allowed — playback continues regardless */ }
  }

  releaseWakeLock(): void {
    try { void this.wakeLock?.release(); } catch { /* noop */ }
    this.wakeLock = null;
  }

  get current(): HTMLAudioElement { return this.decks[this.active]; }
  private get standby(): HTMLAudioElement { return this.decks[1 - this.active]; }

  private urlFor(track: Track): string {
    // Native-bridge tracks carry a content URI instead of a Blob.
    if (!track.blob) return track.uri || '';
    let u = this.urls.get(track.id);
    if (!u) {
      u = URL.createObjectURL(track.blob);
      this.urls.set(track.id, u);
      // Keep at most a handful of object URLs alive (memory efficiency),
      // never revoking a URL a deck is currently using.
      if (this.urls.size > 8) {
        for (const [id, old] of this.urls) {
          const inUse = this.decks.some((d) => d.src === old);
          if (id !== track.id && !inUse) { URL.revokeObjectURL(old); this.urls.delete(id); break; }
        }
      }
    }
    return u;
  }

  /* LAZY Web Audio initialization — this is the ONLY place AudioContext /
     BiquadFilterNode are created, and it is called exclusively from
     gesture-driven playback paths (load / play / toggle, i.e. a user tap
     or a Media Session action). It is NEVER called on page load, during
     render, or from a mount effect: browsers and mobile WebViews block or
     throw on AudioContexts created before a user gesture.
     Any failure leaves plain <audio> element playback working (no EQ). */
  private ensureGraph() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    try { this.buildGraph(); } catch {
      // Web Audio unsupported / blocked: drop any half-built graph so the
      // decks keep playing directly through the media elements.
      try { void (this.ctx as AudioContext | null)?.close(); } catch { /* noop */ }
      this.ctx = null;
      this.filters = [];
      this.bassShelf = null; this.master = null; this.eqIn = null;
    }
  }

  private buildGraph() {
    const Ctx = typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
    if (!Ctx) return; // no Web Audio in this browser/WebView — element playback only
    const ctx = new Ctx();
    this.ctx = ctx;

    this.eqIn = ctx.createGain();
    this.filters = EQ_FREQS_10.map((freq, i) => {
      const f = ctx.createBiquadFilter();
      f.frequency.value = freq;
      f.Q.value = 0.9;
      f.type = i === 0 ? 'lowshelf' : i === EQ_FREQS_10.length - 1 ? 'highshelf' : 'peaking';
      f.gain.value = 0;
      return f;
    });
    this.bassShelf = ctx.createBiquadFilter();
    this.bassShelf.type = 'lowshelf';
    this.bassShelf.frequency.value = 120;
    this.bassShelf.gain.value = 0;

    // Stereo widener ("virtualizer"): dry path + 11ms Haas cross-feed.
    const input = ctx.createGain();
    this.dry = ctx.createGain(); this.dry.gain.value = 1;
    this.wet = ctx.createGain(); this.wet.gain.value = 0;
    const delayL = ctx.createDelay(0.05); delayL.delayTime.value = 0.011;
    const delayR = ctx.createDelay(0.05); delayR.delayTime.value = 0.013;
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    input.connect(this.dry);
    input.connect(splitter);
    splitter.connect(delayL, 0); splitter.connect(delayR, 1);
    delayL.connect(merger, 0, 1); delayR.connect(merger, 0, 0);
    merger.connect(this.wet);

    this.master = ctx.createGain();
    this.master.gain.value = this.volumeValue;
    this.decks.forEach((d) => { d.volume = 1; });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 4;

    // eqIn → filters → bass → widener input → {dry,wet} → master → comp → out
    let node: AudioNode = this.eqIn;
    for (const f of this.filters) { node.connect(f); node = f; }
    node.connect(this.bassShelf);
    this.bassShelf.connect(input);
    this.dry.connect(this.master);
    this.wet.connect(this.master);
    this.master.connect(comp).connect(ctx.destination);

    this.decks.forEach((deck, i) => {
      try {
        const src = ctx.createMediaElementSource(deck);
        const g = ctx.createGain();
        src.connect(g).connect(this.eqIn!);
        this.sources.push(src); this.deckGains.push(g);
      } catch { /* deck already captured */ void i; }
    });
    if (this.eq) this.applyEq(this.eq);
  }

  applyEq(eq: EqState) {
    // Store the desired EQ even before the lazy graph exists — it is
    // applied when the graph is built on the first user play gesture.
    // Never create an AudioContext here (this runs on mount).
    if (!eq || typeof eq !== 'object') return;
    this.eq = { ...eq, gains: Array.isArray(eq.gains) ? eq.gains : [] };
    if (!this.ctx || !this.filters.length) return;
    const t = this.ctx.currentTime;
    this.filters.forEach((f, i) => {
      f.gain.setTargetAtTime(eq.enabled ? (this.eq!.gains[i] ?? 0) : 0, t, 0.03);
    });
    if (this.bassShelf) this.bassShelf.gain.setTargetAtTime(eq.enabled ? (eq.bassBoost / 100) * 12 : 0, t, 0.03);
    if (this.wet && this.dry) {
      const w = eq.enabled ? eq.virtualizer / 100 : 0;
      this.wet.gain.setTargetAtTime(w * 0.55, t, 0.03);
      this.dry.gain.setTargetAtTime(1 - w * 0.18, t, 0.03);
    }
  }

  setVolume(v: number) {
    this.volumeValue = v;
    // MediaElementSource routes through master; keep element volume at 1.
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    else this.decks.forEach((d) => { d.volume = v; });
  }

  load(track: Track, autoplay: boolean) {
    // Called from user-gesture play paths only — safe to lazily build the
    // AudioContext/EQ graph here (see ensureGraph). If Web Audio fails,
    // the deck still plays unprocessed.
    this.ensureGraph();
    const deck = this.current;
    if (!deck) return;
    try {
      deck.src = this.urlFor(track);
      deck.load();
      if (autoplay) void deck.play().catch(() => {});
    } catch { /* unreadable blob — UI stays alive */ }
    this.updateMediaSession(track);
  }

  /** Pre-buffer the next track in the standby deck (gapless). */
  preloadNext(track: Track | null) {
    if (!track) return;
    const deck = this.standby;
    if (!deck) return;
    try {
      const url = this.urlFor(track);
      if (url && deck.src !== url) { deck.src = url; deck.preload = 'auto'; deck.load(); }
    } catch { /* noop */ }
  }

  /** Instant deck swap used at track end — no load latency, no gap. */
  swapToPreloaded(autoplay: boolean) {
    const old = this.current;
    if (!old || !this.standby) return;
    this.active = 1 - this.active;
    try { old.pause(); old.currentTime = 0; } catch { /* noop */ }
    if (autoplay) void this.current.play().catch(() => {});
  }

  play() { if (!this.current) return; this.ensureGraph(); void this.current.play().catch(() => {}); }
  pause() { try { this.current?.pause(); } catch { /* noop */ } }
  toggle() { if (!this.current) return; if (this.current.paused) this.play(); else this.pause(); }

  seek(seconds: number) {
    try { if (this.current) this.current.currentTime = Math.max(0, seconds); } catch { /* noop */ }
  }

  get playing() { return !!this.current && !this.current.paused && !this.current.ended; }
  get time() { return this.current?.currentTime || 0; }
  get duration() { const d = this.current?.duration ?? 0; return isFinite(d) ? d : 0; }

  updateMediaSession(track: Track, artUrl?: string) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist, album: track.album,
        artwork: artUrl ? [{ src: artUrl, sizes: '112x112', type: 'image/png' }] : [],
      });
    } catch { /* noop */ }
  }

  bindMediaSession(handlers: { play: Handler; pause: Handler; next: Handler; prev: Handler; seek: (t: number) => void }) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', handlers.play);
      navigator.mediaSession.setActionHandler('pause', handlers.pause);
      navigator.mediaSession.setActionHandler('nexttrack', handlers.next);
      navigator.mediaSession.setActionHandler('previoustrack', handlers.prev);
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) handlers.seek(d.seekTime); });
    } catch { /* noop */ }
  }
}
