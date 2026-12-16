import { Capacitor, registerPlugin } from '@capacitor/core';

/* Typed bridges to the app-local native plugins (android/.../ZelixDevicePlugin.java
   and android/.../updater/ZelixUpdaterPlugin.java). On the web these simply
   go unused — every caller feature-checks isNative() first. */

export interface NativeTrackDto {
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  folder?: string;
  fileName?: string;
  format?: string;
  /** MediaStore duration format: milliseconds. */
  durationMs?: number;
  size?: number;
  /** MediaStore DATE_ADDED (seconds) or ms timestamp. */
  dateAdded?: number;
  lastModified?: number;
  /** content:// URI of the audio file. */
  uri?: string;
  /** Absolute file path (MediaStore DATA) — the playable source after convertFileSrc. */
  path?: string;
  /** content:// URI of the album artwork (MediaStore albumart). */
  artworkUri?: string;
}

interface ZelixDevicePlugin {
  checkAudioPermission(): Promise<{ state: string; permission: string; sdk: number }>;
  requestAudioPermission(): Promise<{ state: string; permission: string; sdk: number }>;
  scanDeviceAudio(): Promise<{ tracks: NativeTrackDto[]; count: number }>;
  getAppVersion(): Promise<{ versionName: string; versionCode: number; packageName: string }>;
}

interface ZelixUpdaterPlugin {
  getInstallStatus(): Promise<{ canInstall: boolean; needsPermission: boolean; sdk: number }>;
  openInstallSettings(): Promise<{ opened: boolean; reason?: string }>;
  downloadApk(options: { url: string; fileName?: string }): Promise<{ path: string; fileName: string; size: number }>;
  installApk(options: { path: string }): Promise<{ status: string }>;
  addListener(
    eventName: 'downloadProgress',
    listener: (data: { percent: number; bytesDownloaded: number; totalBytes: number }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

export const ZelixDevice = registerPlugin<ZelixDevicePlugin>('ZelixDevice');
export const ZelixUpdater = registerPlugin<ZelixUpdaterPlugin>('ZelixUpdater');

export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function nativePlatform(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

/** Convert a native file path to a WebView-loadable URL (content:// URIs pass through). */
export function toWebSrc(uri: string): string {
  if (!uri) return uri;
  if (uri.startsWith('content://') || uri.startsWith('http') || uri.startsWith('data:') || uri.startsWith('blob:')) return uri;
  try {
    return Capacitor.convertFileSrc(uri);
  } catch {
    return uri;
  }
}
