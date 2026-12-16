import { CapacitorHttp } from '@capacitor/core';
import { ZelixDevice, ZelixUpdater, isNative } from './zxNative';

/* ------------------------------------------------------------------ */
/* Remote app update checker — smrzltdbd/Zelix                         */
/*                                                                     */
/* Why checks used to fail with "Update check failed (HTTP 403)":      */
/*  1. Wrong repository: the feed pointed at a placeholder repo, not   */
/*     smrzltdbd/Zelix.                                                */
/*  2. GitHub's API rejects requests without a User-Agent header       */
/*     (verified: `curl -A "" …/releases/latest` → 403). A WebView     */
/*     fetch usually sends one, but native/proxied requests may not,   */
/*     and GitHub answers 403 either way rather than explaining.       */
/*  3. The unauthenticated GitHub API is rate-limited to 60 req/hour   */
/*     per IP; exceeding it also returns 403.                          */
/*                                                                     */
/* Fix — feeds are tried in order until one answers:                   */
/*  A. Release-asset manifest (NO API quota, NO auth):                 */
/*     https://github.com/smrzltdbd/Zelix/releases/latest/download/    */
/*       release.json   (published by the release workflow)            */
/*  B. GitHub Releases API via CapacitorHttp on Android (native HTTP,  */
/*     explicit `User-Agent: Zelix-Updater/<version>` + Accept +       */
/*     X-GitHub-Api-Version headers, bypasses WebView fetch/CORS):     */
/*     https://api.github.com/repos/smrzltdbd/Zelix/releases/latest    */
/*  C. Same API via fetch (web/PWA).                                   */
/*  A VITE_ZELIX_UPDATE_URL env var replaces the whole chain.          */
/*                                                                     */
/* Errors are classified for the UI: offline / no-release-yet /        */
/* rate-limited / blocked / bad-feed — never a raw "HTTP 403" again.   */
/* ------------------------------------------------------------------ */

export const GITHUB_OWNER = 'smrzltdbd';
export const GITHUB_REPO = 'Zelix';

const ASSET_MANIFEST_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/release.json`;
const GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const USER_AGENT = 'Zelix-Updater';

const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ZELIX_UPDATE_URL;

/** Ordered feed URLs for diagnostics/UI. Native prefers the quota-free
    asset manifest (CapacitorHttp has no CORS); the web prefers the API
    (api.github.com serves CORS headers, release downloads do not). */
export const UPDATE_FEED_URLS: string[] = envUrl && envUrl.startsWith('https://')
  ? [envUrl]
  : isNative()
    ? [ASSET_MANIFEST_URL, GITHUB_API_URL]
    : [GITHUB_API_URL, ASSET_MANIFEST_URL];
export const UPDATE_FEED_URL = UPDATE_FEED_URLS[0];

export type UpdateCheckErrorKind = 'offline' | 'no-release' | 'rate-limited' | 'blocked' | 'bad-feed' | 'unknown';

export class UpdateCheckError extends Error {
  kind: UpdateCheckErrorKind;
  constructor(kind: UpdateCheckErrorKind, message: string) {
    super(message);
    this.name = 'UpdateCheckError';
    this.kind = kind;
  }
}

export interface UpdateInfo {
  versionName: string;
  versionCode: number;
  apkUrl: string;
  apkSize: number;
  notes: string;
  publishedAt: string;
  /** Which feed answered (diagnostics). */
  source?: string;
}

export interface CurrentVersion {
  versionName: string;
  versionCode: number;
}

/** Installed version from the native plugin; web fallback is the build version. */
export async function getCurrentVersion(): Promise<CurrentVersion> {
  if (isNative()) {
    try {
      const v = await ZelixDevice.getAppVersion();
      return { versionName: v.versionName || '1.0.0', versionCode: v.versionCode || 1 };
    } catch { /* fall through */ }
  }
  return { versionName: '1.0.0', versionCode: 1 };
}

/** Numeric compare of dotted versions: returns 1 if a > b, -1 if a < b, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

function isUpdateAvailable(remote: UpdateInfo, current: CurrentVersion): boolean {
  if (remote.versionCode > 0 && current.versionCode > 0) {
    return remote.versionCode > current.versionCode;
  }
  return compareVersions(remote.versionName, current.versionName) > 0;
}

/* ---------------- HTTP layer (native-aware) ---------------- */

interface HttpResult {
  status: number;
  data: unknown;
  headers: Record<string, string>;
}

function isOfflineError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = (e instanceof Error ? e.message : String(e || '')).toLowerCase();
  return msg.includes('network') || msg.includes('failed to fetch') || msg.includes('offline')
    || msg.includes('unable to resolve host') || msg.includes('timeout') || msg.includes('enotfound')
    || msg.includes('econn') || msg.includes('socket');
}

async function httpGetJson(url: string): Promise<HttpResult> {
  const isApi = url.includes('api.github.com');
  if (isNative()) {
    // Native HTTP stack: we control the User-Agent (GitHub 403s without
    // one) and sidestep WebView CORS/fetch quirks entirely.
    const res = await CapacitorHttp.get({
      url,
      headers: {
        Accept: isApi ? 'application/vnd.github+json' : 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': USER_AGENT,
      },
      connectTimeout: 15_000,
      readTimeout: 20_000,
    });
    const normalized: Record<string, string> = {};
    Object.entries(res.headers || {}).forEach(([k, v]) => { normalized[k.toLowerCase()] = String(v); });
    return { status: res.status, data: res.data, headers: normalized };
  }
  // Web/PWA: browsers forbid scripts setting User-Agent and always send
  // the browser's own — which GitHub accepts. Keep headers CORS-simple
  // (a custom X-* header would force a preflight the download host
  // does not answer; api.github.com handles its own preflight fine).
  const headers: Record<string, string> = {
    Accept: isApi ? 'application/vnd.github+json' : 'application/json',
  };
  if (isApi) headers['X-GitHub-Api-Version'] = '2022-11-28';
  const res = await fetch(url, { headers, cache: 'no-store', credentials: 'omit' });
  const normalized: Record<string, string> = {};
  res.headers.forEach((v, k) => { normalized[k.toLowerCase()] = v; });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* non-JSON body (e.g. 404 text) */ }
  return { status: res.status, data, headers: normalized };
}

/* ---------------- Feed parsing ---------------- */

function parseFeed(data: unknown, source: string): UpdateInfo | null {
  if (!data || typeof data !== 'object') return null;
  const json = data as Record<string, unknown>;
  let info: UpdateInfo;
  if (typeof json.tag_name === 'string' || Array.isArray(json.assets)) {
    // GitHub Releases API shape.
    const assets = (Array.isArray(json.assets) ? json.assets : []) as Array<Record<string, unknown>>;
    const apk = assets.find((a) => typeof a.name === 'string' && (a.name as string).toLowerCase().endsWith('.apk'));
    if (!apk) return null; // a release without an APK is not an app update
    info = {
      versionName: String(json.tag_name || '').replace(/^v/i, ''),
      versionCode: 0, // the API has no versionCode — semver decides
      apkUrl: String(apk.browser_download_url || ''),
      apkSize: typeof apk.size === 'number' ? apk.size : 0,
      notes: typeof json.body === 'string' ? json.body.slice(0, 600) : '',
      publishedAt: typeof json.published_at === 'string' ? json.published_at : '',
      source,
    };
  } else {
    // Static release.json manifest shape.
    info = {
      versionName: String(json.versionName || '').replace(/^v/i, ''),
      versionCode: typeof json.versionCode === 'number' ? json.versionCode : 0,
      apkUrl: String(json.apkUrl || ''),
      apkSize: typeof json.apkSize === 'number' ? json.apkSize : 0,
      notes: typeof json.notes === 'string' ? String(json.notes).slice(0, 600) : '',
      publishedAt: typeof json.publishedAt === 'string' ? String(json.publishedAt) : '',
      source,
    };
  }
  if (!info.versionName || !info.apkUrl.startsWith('https://')) return null;
  return info;
}

/**
 * Fetch the newest release across all feeds.
 * Returns the UpdateInfo, or null when the installed build is current.
 * Throws UpdateCheckError with a user-ready message otherwise.
 */
export async function checkForUpdate(current: CurrentVersion): Promise<UpdateInfo | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new UpdateCheckError('offline', 'You appear to be offline. Connect to the internet and try checking again.');
  }
  let sawNotFound = false;
  let sawNetworkError = false;
  let rateLimitedReset = '';
  let lastProblem = '';

  for (const url of UPDATE_FEED_URLS) {
    let result: HttpResult;
    try {
      result = await httpGetJson(url);
    } catch (e) {
      // A failed request (offline, DNS, CORS-blocked feed, timeout) must
      // not abort the chain — another feed may still answer. Only when
      // EVERY feed fails this way do we call it "offline" below.
      if (isOfflineError(e)) sawNetworkError = true;
      lastProblem = e instanceof Error ? e.message : 'request failed';
      continue;
    }

    if (result.status >= 200 && result.status < 300) {
      const info = parseFeed(result.data, url);
      if (!info) {
        throw new UpdateCheckError('bad-feed', 'The update feed answered but contained no downloadable Zelix release.');
      }
      return isUpdateAvailable(info, current) ? info : null;
    }

    if (result.status === 404) {
      // Either no release is published yet, or this feed asset (release.json)
      // is not attached to the latest release — try the next feed before
      // concluding anything.
      sawNotFound = true;
      continue;
    }

    if (result.status === 403 || result.status === 429) {
      const remaining = result.headers['x-ratelimit-remaining'];
      const reset = result.headers['x-ratelimit-reset'];
      if (remaining === '0' || result.status === 429) {
        if (reset) {
          const when = new Date(Number(reset) * 1000);
          if (!Number.isNaN(when.getTime())) rateLimitedReset = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        }
        continue; // another feed may not be rate-limited
      }
      lastProblem = 'GitHub blocked the request (HTTP 403)';
      continue;
    }

    lastProblem = `Update server answered HTTP ${result.status}`;
  }

  if (rateLimitedReset || lastProblem.includes('403')) {
    throw new UpdateCheckError(
      'rate-limited',
      rateLimitedReset
        ? `GitHub is rate-limiting update checks from this network. Try again after ${rateLimitedReset}.`
        : 'GitHub temporarily blocked the update check (rate limit). Please try again in a little while.',
    );
  }
  if (sawNotFound) {
    throw new UpdateCheckError('no-release', 'No published Zelix release was found yet. Updates will appear here as soon as a new version is released.');
  }
  if (sawNetworkError) {
    throw new UpdateCheckError('offline', 'Could not reach the update server. Check your internet connection and try again.');
  }
  throw new UpdateCheckError('unknown', lastProblem ? `Update check failed — ${lastProblem}.` : 'Update check failed. Please try again.');
}

/* ---------------- Download & install (native bridge) ---------------- */

export interface DownloadProgress {
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
}

/** Download the APK natively with progress callbacks.
    Returns the cache path to hand to installDownloadedApk. */
export async function downloadUpdate(
  info: UpdateInfo,
  onProgress: (p: DownloadProgress) => void,
): Promise<string> {
  if (!isNative()) {
    // Web/PWA: hand the APK to the browser downloader instead.
    const a = document.createElement('a');
    a.href = info.apkUrl;
    a.download = `Zelix-${info.versionName}.apk`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onProgress({ percent: 100, bytesDownloaded: info.apkSize, totalBytes: info.apkSize });
    return '';
  }
  const handle = await ZelixUpdater.addListener('downloadProgress', onProgress);
  try {
    const fileName = `zelix-${info.versionName.replace(/[^A-Za-z0-9._-]/g, '_')}.apk`;
    const result = await ZelixUpdater.downloadApk({ url: info.apkUrl, fileName });
    return result.path;
  } finally {
    try { await handle.remove(); } catch { /* listener already gone */ }
  }
}

export type InstallOutcome = 'installer-opened' | 'needs-install-permission' | 'web-download';

/** Launch the system installer for a downloaded APK (FileProvider URI). */
export async function installDownloadedApk(path: string): Promise<InstallOutcome> {
  if (!isNative()) return 'web-download';
  const result = await ZelixUpdater.installApk({ path });
  return result.status === 'needs-install-permission' ? 'needs-install-permission' : 'installer-opened';
}

/** Open Android's "install unknown apps" settings for Zelix (API 26+). */
export async function openInstallPermissionSettings(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const r = await ZelixUpdater.openInstallSettings();
    return !!r.opened;
  } catch {
    return false;
  }
}

export async function canInstallPackages(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const r = await ZelixUpdater.getInstallStatus();
    return !!r.canInstall;
  } catch {
    return false;
  }
}
