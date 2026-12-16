import { isNative } from './zxNative';

export interface CurrentVersion {
  versionName: string;
  versionCode: number;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  latestVersion?: string;
  versionName?: string;
  versionCode?: number;
  url?: string;
  notes?: string;
  apkSize: number;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  latestVersion?: string;
}

export interface DownloadProgress {
  percent: number;
}

export async function getCurrentVersion(): Promise<CurrentVersion> {
  return { versionName: '1.0.0', versionCode: 1 };
}

export async function checkForUpdate(_current?: CurrentVersion): Promise<UpdateInfo> {
  return { hasUpdate: false, apkSize: 0 };
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (!isNative) {
    return { hasUpdate: false };
  }
  return { hasUpdate: false };
}

export async function canInstallPackages(): Promise<boolean> {
  return false;
}

export async function openInstallPermissionSettings(): Promise<void> {
  return;
}

export async function downloadUpdate(_update: UpdateInfo, onProgress?: (p: DownloadProgress) => void): Promise<string> {
  if (onProgress) onProgress({ percent: 0 });
  return '';
}

export async function installDownloadedApk(_path: string): Promise<string> {
  return 'installed';
}

export const ZelixUpdater = {
  check: checkForUpdates,
  checkForUpdate,
  getCurrentVersion,
  canInstallPackages,
  openInstallPermissionSettings,
  downloadUpdate,
  installDownloadedApk,
};
