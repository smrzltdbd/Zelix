import type { EqState, Track } from '../types';
import { EQ_FREQS_10 } from '../types';
import { mediaSessionSync } from './mediaSession';
import { toWebSrc } from './zxNative';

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
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array | null = null;
  private urls = new Map<string, string>();
  private eq: EqState | null = null;
  private volumeValue = 0.85;
  private lastTrack: Track | null = null;

  onPlay: Handler = () => {};
  onPause: Handler = () => {};
  onEnded: Handler = () => {};
  onTime: Handler = () => {};
  onLoaded: Handler = () => {};
  onDeviceDisconnect: Handler = () => {};
  /** Real playback failures (unplayable URI, decode error, missing file).
      The message is user-facing — failures are never silent anymore. */
  onPlaybackError: (message: string) => void = () => {};
  private deckTitles = new Map<HTMLAudioElement, string>();
  private deckTracks = new Map<HTMLAudioElement, Track>();
  private fallbackTried = new Set<HTMLAudioElement>();
  /* The user's intent to be playing. Explicit pauses (UI, lock screen,
     becoming-noisy) clear it; SYSTEM pauses (focus transient, route
     change) do not — which is how we tell "resume when able" apart from
     "stay paused" without ever fighting the user. */
  private desiredPlaying = false;
  /* True while the screen is locked / the app is backgrounded. In this
     mode the engine stops feeding React position callbacks entirely:
     the renderer goes quiet, which is what keeps the audio thread fed
     on constrained devices during the lock transition. */
  private backgroundMode = false;

  constructor() {
    // Defensive construction: creating the engine must never be able to
    // crash app boot (old WebViews, exotic media stacks). Playback calls
    // re-check deck availability.
    try {
      for (let i = 0; i < 2; i++) {
        const a = document.createElement('audio');
        a.preload = 'auto';
        try { a.crossOrigin = 'anonymous'; } catch { /* noop */ }
        a.addEventListener('play', () => {
          if (a !== this.current) return;
          mediaSessionSync.setPlayback(true);
          mediaSessionSync.setPosition(this.duration, this.time, true);
          this.onPlay();
        });
        a.addEventListener('pause', () => {
          if (a !== this.current) return;
          mediaSessionSync.setPlayback(false);
          mediaSessionSync.setPosition(this.duration, this.time, true);
          this.onPause();
        });
        a.addEventListener('timeupdate', () => {
          if (a !== this.current) return;
          // Lock-screen position sync on its own (tier-aware, wider in
          // background) throttle — bridge calls never ride the UI rate.
          mediaSessionSync.setPosition(this.duration, this.time);
          // Screen locked / app backgrounded: do NOT poke React at all.
          // UI position is flushed once when we return to foreground.
          if (!this.backgroundMode) this.onTime();
        });
        a.addEventListener('loadedmetadata', () => {
          if (a !== this.current) return;
          mediaSessionSync.setPosition(this.duration, 0, true);
          this.onLoaded();
        });
        a.addEventListener('ended', () => { if (a === this.current) this.onEnded(); });
        a.addEventListener('canplay', () => {
          // Recovery: if the SYSTEM paused us (audio-focus transient,
          // route change) but the user never asked to pause, resume as
          // soon as the deck can play again. Explicit pauses clear
          // desiredPlaying first, so this can never override the user,
          // the lock screen, or a becoming-noisy pause.
          if (a === this.current && this.desiredPlaying && a.paused && !a.ended) {
            this.playDeck(a, true);
          }
        });
        a.addEventListener('error', () => {
          // Ignore errors from an empty/stale deck (src cleared, pre-buffer swap).
          if (a !== this.current || !a.src) return;
          // One fallback retry: if the converted file-server URL failed
          // for a native track, try its original content:// source once
          // before reporting anything to the user.
          const track = this.deckTracks.get(a);
          if (track?.sourceUri && !this.fallbackTried.has(a) && a.src !== track.sourceUri) {
            this.fallbackTried.add(a);
            try {
              a.src = track.sourceUri;
              a.load();
              if (this.desiredPlaying) this.playDeck(a, true);
              return;
            } catch { /* fall through to the real error below */ }
          }
          const code = a.error?.code ?? 0;
          const title = this.deckTitles.get(a);
          const reason =
            code === 4 ? 'format not supported or file unavailable'
            : code === 3 ? 'file could not be decoded'
            : code === 2 ? 'file could not be read'
            : 'playback failed';
          this.desiredPlaying = false;
          mediaSessionSync.setPlayback(false);
          this.onPlaybackError(title ? `Couldn't play “${title}” — ${reason}` : `Couldn't play this track — ${reason}`);
        });
        this.decks.push(a);
      }
    } catch { /* decks stay empty; UI still renders */ }
    // NOTE (playback bug fix): there is deliberately NO devicechange /
    // enumerateDevices pause heuristic here anymore. In Android
    // WebViews those counts are unstable and an audio-route change
    // right after play() starts looked exactly like a headphone
    // disconnect — pausing playback ~1s in on many devices.
    // Headphone unplug is handled by the native AUDIO_BECOMING_NOISY
    // broadcast (ZelixDevicePlugin) → handleBecomingNoisy().
    try {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          // Screen locking / app switching away: enter background mode
          // the moment the transition starts (UI callbacks stop; audio
          // and the media session carry on untouched).
          this.setBackgroundMode(true);
          return;
        }
        this.setBackgroundMode(false);
        // Wake locks are dropped when the page hides; re-acquire on return.
        if (this.playing) void this.requestWakeLock();
        // Returning to the foreground after a system interruption:
        // resume the context and, if the user never paused, playback.
        if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
        this.recoverIfDesired();
      });
    } catch { /* noop */ }
  }

  /** Background mode: while locked/backgrounded the engine feeds the
      media session (wide throttle) but never React — the exact moment
      of screen lock is when constrained renderers used to steal cycles
      from the audio graph and produce the audible hitch. Leaving
      background mode flushes one fresh UI position immediately. */
  setBackgroundMode(on: boolean) {
    if (this.backgroundMode === on) return;
    this.backgroundMode = on;
    mediaSessionSync.setBackgroundMode(on);
    if (!on) {
      try { this.onTime(); } catch { /* no UI attached yet */ }
    }
  }

  get inBackgroundMode() { return this.backgroundMode; }

  /** If the user intends to be playing but the deck sits paused (system
      interruption), restart it and re-assert the media session. */
  recoverIfDesired() {
    const deck = this.current;
    if (!deck || !this.desiredPlaying) return;
    if (deck.paused && !deck.ended && deck.src) this.playDeck(deck, true);
    this.resyncMediaSession();
  }

  /** Headphones unplugged / Bluetooth dropped (native broadcast). */
  handleBecomingNoisy() {
    if (!this.playing && !this.desiredPlaying) return;
    this.pause();
    this.onDeviceDisconnect();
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
    // Native tracks: playable source is a file path / file:// URI that
    // MUST go through Capacitor.convertFileSrc (→ https://localhost/
    // _capacitor_file_/…) before a WebView <audio> can stream it.
    // toWebSrc passes blob:/content:/https: sources through untouched.
    if (!track.blob) return track.uri ? toWebSrc(track.uri) : '';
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
      this.bassShelf = null; this.master = null; this.eqIn = null; this.analyser = null;
    }
  }

  private buildGraph() {
    const Ctx = typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
    if (!Ctx) return; // no Web Audio in this browser/WebView — element playback only
    const ctx = new Ctx();
    this.ctx = ctx;

    // If the system suspends the graph mid-playback (screen lock and
    // OEM power managers do this), the decks keep "playing" into a
    // silent graph — heard as a break/hitch. Try to resume immediately;
    // a rejected resume is retried on the next foreground return.
    try {
      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'suspended' && this.desiredPlaying) {
          void ctx.resume().catch(() => { /* retried on visibility return */ });
        }
      });
    } catch { /* older WebViews */ }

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

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.82;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

    // eqIn → filters → bass → widener input → {dry,wet} → master → analyser → comp → out
    // The analyser is a passive tap for the beat visualizer; it never
    // alters the audio. Without a graph (unsupported Web Audio) the
    // visualizer falls back to its calm idle animation.
    let node: AudioNode = this.eqIn;
    for (const f of this.filters) { node.connect(f); node = f; }
    node.connect(this.bassShelf);
    this.bassShelf.connect(input);
    this.dry.connect(this.master);
    this.wet.connect(this.master);
    this.master.connect(this.analyser);
    this.analyser.connect(comp);
    comp.connect(ctx.destination);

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
    this.applyEffectiveVolume();
  }

  private applyEffectiveVolume() {
    const v = Math.max(0, Math.min(1, this.volumeValue));
    // MediaElementSource routes through master; keep element volume at 1.
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
    else this.decks.forEach((d) => { d.volume = v; });
  }

  /** Play with race handling: calling play() immediately after load()
      commonly rejects with AbortError ("interrupted by load()") on
      Android WebViews. That specific rejection is retried once when the
      deck can play; every other failure is reported, never swallowed.
      In `silent` (recovery) mode rejections are not surfaced — recovery
      must never spam errors while the system settles. */
  private playDeck(deck: HTMLAudioElement, silent = false) {
    const attempt = () => {
      try {
        const p = deck.play();
        if (p && typeof p.catch === 'function') {
          p.then(() => {
            // If the lazy EQ graph exists but is suspended, nudge it —
            // a running graph in a suspended context means silence.
            if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
          }).catch((err: unknown) => {
            const name = (err as { name?: string })?.name;
            if (name === 'AbortError') {
              const retry = () => { deck.removeEventListener('canplay', retry); attempt(); };
              deck.addEventListener('canplay', retry);
              window.setTimeout(() => deck.removeEventListener('canplay', retry), 4000);
            } else if (silent) {
              /* recovery attempt — stay quiet */
            } else if (name === 'NotAllowedError') {
              this.onPlaybackError('Playback was blocked — tap play to start audio');
            } else if (name) {
              this.onPlaybackError(`Couldn't start playback (${name})`);
            }
          });
        }
      } catch {
        if (!silent) this.onPlaybackError("Couldn't start playback on this device");
      }
    };
    attempt();
  }

  load(track: Track, autoplay: boolean) {
    // Called from user-gesture play paths only — safe to lazily build the
    // AudioContext/EQ graph here (see ensureGraph). If Web Audio fails,
    // the deck still plays unprocessed.
    this.ensureGraph();
    const deck = this.current;
    if (!deck) return;
    this.lastTrack = track;
    this.deckTitles.set(deck, track.title);
    this.deckTracks.set(deck, track);
    this.fallbackTried.delete(deck);
    this.desiredPlaying = autoplay;
    const src = this.urlFor(track);
    if (!src) {
      this.onPlaybackError(`Couldn't play “${track.title}” — the file is no longer available. Rescan your library.`);
      mediaSessionSync.setPlayback(false);
      return;
    }
    try {
      if (deck.src !== src) {
        deck.src = src;
        deck.load();
      }
      if (autoplay) this.playDeck(deck);
    } catch {
      this.onPlaybackError(`Couldn't play “${track.title}” — the file could not be opened`);
    }
    this.updateMediaSession(track);
  }

  /** Pre-buffer the next track in the standby deck (gapless). */
  preloadNext(track: Track | null) {
    if (!track) return;
    const deck = this.standby;
    if (!deck) return;
    this.deckTitles.set(deck, track.title);
    this.deckTracks.set(deck, track);
    this.fallbackTried.delete(deck);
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
    this.desiredPlaying = autoplay;
    try { old.pause(); old.currentTime = 0; } catch { /* noop */ }
    if (autoplay) this.playDeck(this.current);
  }

  play() {
    if (!this.current) return;
    this.desiredPlaying = true;
    this.ensureGraph();
    this.playDeck(this.current);
  }
  pause() {
    // Explicit pause (UI / lock screen / noisy): clears intent FIRST so
    // the canplay recovery can never undo a deliberate pause.
    this.desiredPlaying = false;
    try { this.current?.pause(); } catch { /* noop */ }
  }
  toggle() { if (!this.current) return; if (this.current.paused) this.play(); else this.pause(); }

  seek(seconds: number) {
    try {
      if (this.current) this.current.currentTime = Math.max(0, seconds);
      mediaSessionSync.setPosition(this.duration, this.time, true);
    } catch { /* noop */ }
  }

  /** Fill `out` (or an internal buffer) with frequency data for the beat
      visualizer. Returns false when no analyser exists / context is not
      running — callers then render the calm idle animation. The returned
      array is shared: copy it if you need to keep a frame. */
  getFrequencyData(out?: Uint8Array): Uint8Array | null {
    if (!this.analyser || !this.freqData || !this.ctx || this.ctx.state !== 'running') return null;
    try {
      const target = out && out.length === this.analyser.frequencyBinCount ? out : this.freqData;
      this.analyser.getByteFrequencyData(target as Uint8Array<ArrayBuffer>);
      return target;
    } catch {
      return null;
    }
  }

  get playing() { return !!this.current && !this.current.paused && !this.current.ended; }
  get time() { return this.current?.currentTime || 0; }
  get duration() { const d = this.current?.duration ?? 0; return isFinite(d) ? d : 0; }

  /** Metadata/artwork sync — native foreground service on Android,
      Web MediaSession in browsers. Safe to call on every track change. */
  updateMediaSession(track: Track, artworkSrc?: string) {
    this.lastTrack = track;
    this.lastArtwork = artworkSrc;
    mediaSessionSync.setMetadata(track, artworkSrc);
  }

  bindMediaSession(handlers: { play: Handler; pause: Handler; next: Handler; prev: Handler; seek: (t: number) => void }) {
    mediaSessionSync.bind(handlers, () => this.time);
  }

  /** Re-assert the full media-session state (metadata + artwork slot,
      playback state, position). Called when the app returns to the
      foreground or regains audio focus, so lock-screen/notification
      controls are never stale after backgrounding or interruptions.
      Artwork itself is refreshed by App via updateMediaSession. */
  resyncMediaSession() {
    if (this.lastTrack) mediaSessionSync.setMetadata(this.lastTrack, this.lastArtwork);
    mediaSessionSync.setPlayback(this.playing);
    mediaSessionSync.setPosition(this.duration, this.time, true);
  }

  private lastArtwork: string | undefined;
}
