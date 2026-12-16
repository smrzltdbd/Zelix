import { MediaSession } from '@capgo/capacitor-media-session';
import type { Track } from '../types';
import { isNative } from './zxNative';
import { getPerfSettings } from './performance';

/* ------------------------------------------------------------------ */
/* Unified media-session sync.                                         */
/*                                                                     */
/* Native (Capacitor Android): @capgo/capacitor-media-session drives   */
/* the plugin's foreground MediaSessionService — lock-screen and       */
/* notification controls (prev / play-pause / next / seek) plus a      */
/* media notification that keeps playback alive with the screen off.   */
/*                                                                     */
/* Web / PWA: the standard navigator.mediaSession API.                 */
/*                                                                     */
/* AudioEngine calls this adapter on every track change, play, pause,  */
/* seek and (throttled) position tick, so both surfaces stay exactly   */
/* in step with real playback state. Every call is feature-checked     */
/* and fault-isolated: media controls can never crash playback.        */
/* ------------------------------------------------------------------ */

export interface MediaHandlers {
  play: () => void;
  pause: () => void;
  next: () => void;
  prev: () => void;
  /** Absolute seek target in seconds. */
  seek: (seconds: number) => void;
}

const native = isNative();
let handlersBound = false;
let lastPositionSync = 0;
let backgroundMode = false;

function callNative(fn: () => Promise<unknown>) {
  try {
    void fn().catch(() => { /* plugin unavailable — playback unaffected */ });
  } catch { /* noop */ }
}

export const mediaSessionSync = {
  get isNative() { return native; },

  bind(handlers: MediaHandlers, getPosition: () => number = () => 0) {
    if (handlersBound) return;
    handlersBound = true;
    const seekBy = (delta: number) => handlers.seek(Math.max(0, getPosition() + delta));

    if (native) {
      callNative(() => MediaSession.setActionHandler({ action: 'play' }, () => handlers.play()));
      callNative(() => MediaSession.setActionHandler({ action: 'pause' }, () => handlers.pause()));
      callNative(() => MediaSession.setActionHandler({ action: 'nexttrack' }, () => handlers.next()));
      callNative(() => MediaSession.setActionHandler({ action: 'previoustrack' }, () => handlers.prev()));
      callNative(() => MediaSession.setActionHandler({ action: 'seekto' }, (d) => {
        if (d && typeof d.seekTime === 'number') handlers.seek(d.seekTime);
      }));
      callNative(() => MediaSession.setActionHandler({ action: 'seekbackward' }, () => seekBy(-10)));
      callNative(() => MediaSession.setActionHandler({ action: 'seekforward' }, () => seekBy(10)));
      callNative(() => MediaSession.setActionHandler({ action: 'stop' }, () => handlers.pause()));
      return;
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', handlers.play);
        navigator.mediaSession.setActionHandler('pause', handlers.pause);
        navigator.mediaSession.setActionHandler('nexttrack', handlers.next);
        navigator.mediaSession.setActionHandler('previoustrack', handlers.prev);
        navigator.mediaSession.setActionHandler('seekto', (d) => {
          if (d.seekTime != null) handlers.seek(d.seekTime);
        });
        navigator.mediaSession.setActionHandler('seekbackward', (d) => seekBy(d.seekOffset || -10));
        navigator.mediaSession.setActionHandler('seekforward', (d) => seekBy(d.seekOffset || 10));
      } catch { /* older WebView — controls are best-effort */ }
    }
  },

  setMetadata(track: Track, artworkSrc?: string) {
    if (native) {
      callNative(() => MediaSession.setMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: artworkSrc ? [{ src: artworkSrc, sizes: '256x256', type: 'image/jpeg' }] : [],
      }));
      return;
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album,
          artwork: artworkSrc ? [{ src: artworkSrc, sizes: '256x256', type: 'image/jpeg' }] : [],
        });
      } catch { /* noop */ }
    }
  },

  setPlayback(playing: boolean) {
    if (native) {
      callNative(() => MediaSession.setPlaybackState({ playbackState: playing ? 'playing' : 'paused' }));
      return;
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'; } catch { /* noop */ }
    }
  },

  /** Engine tells us when the app is backgrounded/screen-locked so
      position bridge calls widen their interval (the session itself
      stays fully alive; only the chatter rate changes). */
  setBackgroundMode(on: boolean) {
    backgroundMode = on;
  },

  /** Position sync for seek bars on lock screen / notification.
      Interval comes from the detected device tier, widened ×4 while
      backgrounded; call force=true right after a seek/play/pause. */
  setPosition(durationSec: number, positionSec: number, force = false) {
    const now = Date.now();
    const interval = getPerfSettings().mediaPositionSyncMs * (backgroundMode ? 4 : 1);
    if (!force && now - lastPositionSync < interval) return;
    lastPositionSync = now;
    const duration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const position = Math.max(0, Math.min(positionSec || 0, duration || positionSec || 0));
    if (native) {
      if (duration > 0) callNative(() => MediaSession.setPositionState({ duration, position, playbackRate: 1 }));
      return;
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && duration > 0) {
      try {
        navigator.mediaSession.setPositionState({ duration, position, playbackRate: 1 });
      } catch { /* invalid state on some browsers — ignore */ }
    }
  },
};
