import type { Track } from '../types';

/* ------------------------------------------------------------------ */
/* Device audio scanning — permission-first, layered by platform:      */
/*                                                                     */
/* 1. Native Android bridge (APK wrapper): if the host app injects a   */
/*    `ZelixNative` / `ZelixAndroid` / `AndroidBridge` object, Zelix   */
/*    asks it to request READ_MEDIA_AUDIO (Android 13+) or             */
/*    READ_EXTERNAL_STORAGE (older) and to crawl MediaStore across     */
/*    ALL volumes (internal, SD card, Music, Downloads…). The bridge   */
/*    returns track DTOs with content URIs + DATE_ADDED.               */
/*                                                                     */
/* 2. File System Access (Chromium PWA / WebViews that support it):    */
/*    `showDirectoryPicker` — the user grants one storage root and     */
/*    Zelix recursively crawls every subfolder automatically.          */
/*                                                                     */
/* 3. HTML5 fallback (every other browser):                            */
/*    <input type="file" webkitdirectory multiple accept="audio/*"> —  */
/*    again one folder grant, never file-by-file picking.              */
/*                                                                     */
/* Browsers deliberately have no silent full-disk scan; the one-tap    */
/* permission grant IS the platform's full-device audio permission.    */
/* ------------------------------------------------------------------ */

export type PermissionOutcome = 'granted' | 'denied' | 'unavailable';

interface NativeTrackDto {
  id?: string; title?: string; artist?: string; album?: string; folder?: string;
  fileName?: string; format?: string; duration?: number; size?: number;
  dateAdded?: number; lastModified?: number; uri?: string; path?: string;
}

interface NativeBridge {
  requestAudioPermission?: () => unknown;
  scanDeviceAudio?: () => unknown;
  scanAudio?: () => unknown;
}

export function getNativeBridge(): NativeBridge | null {
  try {
    const w = window as unknown as Record<string, unknown>;
    const bridge = (w.ZelixNative || w.ZelixAndroid || w.AndroidBridge) as NativeBridge | undefined;
    if (bridge && (typeof bridge.requestAudioPermission === 'function'
      || typeof bridge.scanDeviceAudio === 'function' || typeof bridge.scanAudio === 'function')) {
      return bridge;
    }
  } catch { /* window access blocked */ }
  return null;
}

function toPermissionOutcome(value: unknown): PermissionOutcome {
  if (value === true || value === 'granted' || value === 'GRANTED' || value === 1) return 'granted';
  if (value === false || value === 'denied' || value === 'DENIED' || value === 0) return 'denied';
  return 'unavailable';
}

/** Ask the native host for audio permission (READ_MEDIA_AUDIO on
    Android 13+, READ_EXTERNAL_STORAGE below). Never throws. */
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

function dtoToTrack(dto: NativeTrackDto, index: number): Track | null {
  const uri = typeof dto.uri === 'string' && dto.uri ? dto.uri
    : typeof dto.path === 'string' && dto.path ? dto.path : '';
  const title = typeof dto.title === 'string' && dto.title ? dto.title : '';
  if (!uri && !title) return null;
  const fileName = typeof dto.fileName === 'string' && dto.fileName ? dto.fileName : (uri.split('/').pop() || title);
  return {
    id: typeof dto.id === 'string' && dto.id ? `native-${dto.id}` : `native-${fileName}-${dto.size || 0}-${index}`,
    title: title || fileName.replace(/\.[^.]+$/, ''),
    artist: typeof dto.artist === 'string' && dto.artist ? dto.artist : 'Unknown Artist',
    album: typeof dto.album === 'string' && dto.album ? dto.album : 'Device Library',
    folder: typeof dto.folder === 'string' && dto.folder ? dto.folder : 'Device Storage',
    fileName,
    format: typeof dto.format === 'string' && dto.format ? dto.format.toUpperCase()
      : (fileName.split('.').pop() || 'audio').toUpperCase(),
    duration: typeof dto.duration === 'number' && dto.duration > 0
      ? (dto.duration > 10000 ? dto.duration / 1000 : dto.duration) // tolerate ms durations
      : 0,
    size: typeof dto.size === 'number' && dto.size > 0 ? dto.size : 0,
    source: 'local',
    addedAt: normalizeTimestamp(dto.dateAdded ?? dto.lastModified),
    uri: uri || undefined,
    art: null,
  };
}

/** Run the bridge's full-device MediaStore crawl. Returns null when the
    bridge has no scan method (caller falls back to web scanning). */
export async function scanViaNativeBridge(bridge: NativeBridge): Promise<Track[] | null> {
  const scan = bridge.scanDeviceAudio || bridge.scanAudio;
  if (typeof scan !== 'function') return null;
  const raw = await scan.call(bridge);
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((dto, i) => dtoToTrack(dto as NativeTrackDto, i))
    .filter((t): t is Track => t !== null);
}

export function hasFileSystemAccessPicker(): boolean {
  try {
    return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  } catch {
    return false;
  }
}
