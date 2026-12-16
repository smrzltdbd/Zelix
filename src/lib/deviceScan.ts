import type { Track } from '../types';
import { ZelixDevice, isNative, toWebSrc, type NativeTrackDto } from './zxNative';

/* ------------------------------------------------------------------ */
/* Device audio scanning — permission-first, layered by platform:      */
/*                                                                     */
/* 1. Capacitor Android (this app): the app-local ZelixDevice plugin   */
/*    requests READ_MEDIA_AUDIO (API 33+) / READ_EXTERNAL_STORAGE      */
/*    (API <= 32, manifest maxSdkVersion="32") via Capacitor's real    */
/*    runtime permission system, then queries MediaStore across ALL    */
/*    external volumes (internal + SD card). No manual picking.        */
/*                                                                     */
/* 2. Injected WebView bridges (legacy wrappers): window.ZelixNative / */
/*    ZelixAndroid / AndroidBridge with the same method contract.      */
/*                                                                     */
/* 3. File System Access (Chromium PWA): showDirectoryPicker — one     */
/*    storage-root grant, recursive crawl.                             */
/*                                                                     */
/* 4. HTML5 fallback: <input type="file" webkitdirectory multiple> —   */
/*    one folder grant. Demo tracks remain the zero-permission path.   */
/* ------------------------------------------------------------------ */

export type PermissionOutcome = 'granted' | 'denied' | 'unavailable';

export type { NativeTrackDto };

interface WindowBridge {
  requestAudioPermission?: () => unknown;
  scanDeviceAudio?: () => unknown;
  scanAudio?: () => unknown;
}

export interface NativeBridge {
  requestAudioPermission?: () => Promise<unknown>;
  scanDeviceAudio?: () => Promise<unknown>;
}

/** Returns a native scan bridge for this runtime, or null on the web. */
export function getNativeBridge(): NativeBridge | null {
  if (isNative()) {
    return {
      requestAudioPermission: async () => {
        const r = await ZelixDevice.requestAudioPermission();
        return r?.state ?? 'unavailable';
      },
      scanDeviceAudio: async () => {
        const r = await ZelixDevice.scanDeviceAudio();
        return Array.isArray(r?.tracks) ? r.tracks : [];
      },
    };
  }
  try {
    const w = window as unknown as Record<string, unknown>;
    const bridge = (w.ZelixNative || w.ZelixAndroid || w.AndroidBridge) as WindowBridge | undefined;
    if (bridge && (typeof bridge.requestAudioPermission === 'function'
      || typeof bridge.scanDeviceAudio === 'function' || typeof bridge.scanAudio === 'function')) {
      return {
        requestAudioPermission: bridge.requestAudioPermission
          ? async () => bridge.requestAudioPermission!()
          : undefined,
        scanDeviceAudio: async () => {
          const scan = bridge.scanDeviceAudio || bridge.scanAudio;
          return scan ? scan.call(bridge) : undefined;
        },
      };
    }
  } catch { /* window access blocked */ }
  return null;
}

function toPermissionOutcome(value: unknown): PermissionOutcome {
  if (value === true || value === 'granted' || value === 'GRANTED' || value === 1) return 'granted';
  if (value === false || value === 'denied' || value === 'DENIED' || value === 0) return 'denied';
  return 'unavailable';
}

/** Ask the native host for audio permission. Never throws. */
export async function requestNativeAudioPermission(bridge: NativeBridge): Promise<PermissionOutcome> {
  if (typeof bridge.requestAudioPermission !== 'function') return 'unavailable';
  try {
    return toPermissionOutcome(await bridge.requestAudioPermission());
  } catch {
    return 'denied';
  }
}

function normalizeTimestamp(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  if (!n) return Date.now();
  // MediaStore DATE_ADDED is seconds; JS timestamps are milliseconds.
  return n < 100_000_000_000 ? Math.round(n * 1000) : Math.round(n);
}

function dtoDurationSec(dto: NativeTrackDto): number {
  // Native MediaStore durations are milliseconds — converted explicitly
  // (the previous ">10000 means ms" heuristic mangled short songs).
  if (typeof dto.durationMs === 'number' && dto.durationMs > 0) return dto.durationMs / 1000;
  return 0;
}

function dtoToTrack(dto: NativeTrackDto & { path?: string }, index: number): Track | null {
  const contentUri = typeof dto.uri === 'string' && dto.uri ? dto.uri : '';
  const filePath = typeof dto.path === 'string' && dto.path ? dto.path : '';
  // Playback source: a WebView <audio> element cannot stream a raw
  // content:// URI (no grant, MEDIA_ERR_SRC_NOT_SUPPORTED). The real file
  // path goes through Capacitor.convertFileSrc → served by the app's
  // local HTTPS file server. content:// is only a last-resort fallback.
  const uri = filePath ? toWebSrc(filePath) : contentUri;
  const title = typeof dto.title === 'string' && dto.title ? dto.title : '';
  if (!uri && !title) return null;
  const fileName = typeof dto.fileName === 'string' && dto.fileName ? dto.fileName : (uri.split('/').pop() || title);
  return {
    id: dto.id ? `native-${dto.id}` : `native-${fileName}-${dto.size || 0}-${index}`,
    title: title || fileName.replace(/\.[^.]+$/, ''),
    artist: typeof dto.artist === 'string' && dto.artist ? dto.artist : 'Unknown Artist',
    album: typeof dto.album === 'string' && dto.album ? dto.album : 'Device Library',
    folder: typeof dto.folder === 'string' && dto.folder ? dto.folder : 'Device Storage',
    fileName,
    format: typeof dto.format === 'string' && dto.format ? dto.format.toUpperCase()
      : (fileName.split('.').pop() || 'audio').toUpperCase(),
    duration: dtoDurationSec(dto),
    size: typeof dto.size === 'number' && dto.size > 0 ? dto.size : 0,
    source: 'local',
    addedAt: normalizeTimestamp(dto.dateAdded ?? dto.lastModified),
    uri: uri || undefined,
    sourceUri: filePath && contentUri ? contentUri : undefined,
    // dto.artworkUri is deliberately not mapped: cover art is never used.
  };
}

/** Run the bridge's full-device MediaStore crawl. Returns null when the
    bridge has no scan method (caller falls back to web scanning). */
export async function scanViaNativeBridge(bridge: NativeBridge): Promise<Track[] | null> {
  if (typeof bridge.scanDeviceAudio !== 'function') return null;
  const raw = await bridge.scanDeviceAudio();
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (raw && typeof raw === 'object' && Array.isArray((raw as { tracks?: unknown }).tracks)) {
    list = (raw as { tracks: unknown[] }).tracks;
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((dto, i) => dtoToTrack(dto as NativeTrackDto & { path?: string }, i))
    .filter((t): t is Track => t !== null);
}

export function hasFileSystemAccessPicker(): boolean {
  try {
    return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  } catch {
    return false;
  }
}
