import { Capacitor, registerPlugin } from '@capacitor/core';

/* Typed bridge to the app-local native plugin
   (android/.../ZelixDevicePlugin.java: permissions, MediaStore scan,
   audio focus, app version). On the web it simply goes unused — every
   caller feature-checks isNative() first. */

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
  /** Headphones unplugged / Bluetooth audio dropped (native broadcast).
      Zelix deliberately never requests audio focus itself — Chromium's
      HTML5 audio stack owns it, and a second focus owner in the same
      process makes Android pause the WebView's <audio> element. */
  addListener(
    eventName: 'audioBecomingNoisy',
    listener: () => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

export const ZelixDevice = registerPlugin<ZelixDevicePlugin>('ZelixDevice');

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
