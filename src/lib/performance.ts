import { isNative } from './zxNative';

/* ------------------------------------------------------------------ */
/* Automatic device capability detection + per-device optimization.    */
/*                                                                     */
/* Signals (all feature-checked, safe fallbacks — nothing here may     */
/* throw on an old WebView):                                           */
/*   navigator.hardwareConcurrency   CPU cores                         */
/*   navigator.deviceMemory          approx. RAM in GB (Chromium only) */
/*   devicePixelRatio + screen size  rendering cost                    */
/*   prefers-reduced-motion          accessibility / low-power signal  */
/*   navigator.connection.saveData   data-saver / constrained signal   */
/*   Capacitor native vs web                                           */
/*                                                                     */
/* The result classifies the device as constrained / balanced / high   */
/* and maps to concrete budgets for NON-AUDIO work only: visualizer    */
/* frame rate/bars/DPR, glass blur strength, scan batching, and UI     */
/* state-update throttles. Audio decoding, gapless pre-buffering and   */
/* media-session sync are never degraded by tier.                      */
/* ------------------------------------------------------------------ */

export type DeviceTier = 'constrained' | 'balanced' | 'high';

export interface DeviceProfile {
  tier: DeviceTier;
  cores: number;
  deviceMemoryGB: number | null;
  dpr: number;
  screenMegapixels: number;
  isNative: boolean;
  reducedMotion: boolean;
  saveData: boolean;
  reasons: string[];
}

export interface PerfSettings {
  /** Visualizer target frame rate (frame-skipped from rAF). */
  visualizerFps: number;
  visualizerBars: number;
  visualizerDprCap: number;
  visualizerHalo: boolean;
  /** Files processed before a library batch flush. */
  scanBatchSize: number;
  /** Files processed between main-thread yields during scanning. */
  scanYieldEvery: number;
  /** Min ms between App position state writes. */
  positionTickMs: number;
  /** Min ms between lock-screen position-state bridge calls. */
  mediaPositionSyncMs: number;
}

const SETTINGS: Record<DeviceTier, PerfSettings> = {
  constrained: {
    visualizerFps: 30, visualizerBars: 18, visualizerDprCap: 1, visualizerHalo: false,
    scanBatchSize: 8, scanYieldEvery: 3, positionTickMs: 800, mediaPositionSyncMs: 2000,
  },
  balanced: {
    visualizerFps: 45, visualizerBars: 24, visualizerDprCap: 1.25, visualizerHalo: true,
    scanBatchSize: 15, scanYieldEvery: 5, positionTickMs: 500, mediaPositionSyncMs: 1200,
  },
  high: {
    visualizerFps: 60, visualizerBars: 30, visualizerDprCap: 1.5, visualizerHalo: true,
    scanBatchSize: 20, scanYieldEvery: 6, positionTickMs: 400, mediaPositionSyncMs: 900,
  },
};

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

export function detectDeviceProfile(): DeviceProfile {
  const reasons: string[] = [];
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const cores = safe(() => Math.max(1, nav?.hardwareConcurrency || 2), 2);
  const deviceMemoryGB = safe(() => {
    const m = (nav as unknown as { deviceMemory?: number } | undefined)?.deviceMemory;
    return typeof m === 'number' && m > 0 ? m : null;
  }, null);
  const dpr = safe(() => Math.min(window.devicePixelRatio || 1, 3), 1);
  const screenMegapixels = safe(() => {
    const w = window.screen?.width || 360;
    const h = window.screen?.height || 640;
    return (w * h * dpr * dpr) / 1_000_000;
  }, 0.5);
  const reducedMotion = safe(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    false,
  );
  const saveData = safe(
    () => (nav as unknown as { connection?: { saveData?: boolean } } | undefined)?.connection?.saveData === true,
    false,
  );
  const native = safe(() => isNative(), false);

  let score = 0;
  if (cores >= 8) { score += 2; reasons.push(`${cores} cores`); }
  else if (cores >= 4) { score += 1; reasons.push(`${cores} cores`); }
  else { score -= 2; reasons.push(`only ${cores} cores`); }

  if (deviceMemoryGB != null) {
    if (deviceMemoryGB >= 6) { score += 2; reasons.push(`~${deviceMemoryGB}GB RAM`); }
    else if (deviceMemoryGB >= 4) { score += 1; reasons.push(`~${deviceMemoryGB}GB RAM`); }
    else if (deviceMemoryGB <= 2) { score -= 2; reasons.push(`~${deviceMemoryGB}GB RAM`); }
    else reasons.push(`~${deviceMemoryGB}GB RAM`);
  } else {
    reasons.push('RAM unknown');
  }

  if (screenMegapixels > 6 && cores < 8) { score -= 1; reasons.push('high-res display'); }
  if (reducedMotion) reasons.push('reduced-motion');
  if (saveData) reasons.push('data-saver');

  let tier: DeviceTier = score >= 3 ? 'high' : score >= 0 ? 'balanced' : 'constrained';
  // Hard caps: a device can talk itself up on one signal, not all of them.
  if (cores <= 2 || (deviceMemoryGB != null && deviceMemoryGB <= 2)) tier = 'constrained';
  if (reducedMotion || saveData) tier = tier === 'high' ? 'balanced' : 'constrained';

  return { tier, cores, deviceMemoryGB, dpr, screenMegapixels, isNative: native, reducedMotion, saveData, reasons };
}

let cachedProfile: DeviceProfile | null = null;
let cachedSettings: PerfSettings | null = null;

export function getDeviceProfile(): DeviceProfile {
  if (!cachedProfile) {
    cachedProfile = detectDeviceProfile();
    cachedSettings = SETTINGS[cachedProfile.tier];
    try {
      document.documentElement.dataset.perfTier = cachedProfile.tier;
    } catch { /* DOM not ready */ }
  }
  return cachedProfile;
}

export function getPerfSettings(): PerfSettings {
  if (!cachedSettings) getDeviceProfile();
  return cachedSettings!;
}

export function tierLabel(tier: DeviceTier): string {
  return tier === 'high' ? 'High performance' : tier === 'balanced' ? 'Balanced' : 'Constrained (battery saver)';
}
