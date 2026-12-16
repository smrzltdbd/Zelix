import { useEffect, useState } from 'react';
import { fmtSize } from '../types';
import { Icon } from './Glass';
import {
  canInstallPackages,
  checkForUpdate,
  downloadUpdate,
  getCurrentVersion,
  installDownloadedApk,
  openInstallPermissionSettings,
  type CurrentVersion,
  type UpdateInfo,
} from '../lib/updater';
import { isNative } from '../lib/zxNative';

type Phase =
  | 'idle' | 'checking' | 'uptodate' | 'available' | 'downloading'
  | 'downloaded' | 'needs-permission' | 'error';

/* Settings → App Updates. Checks the remote release feed, shows the new
   version with notes, downloads the APK natively with live progress,
   handles the unknown-apps permission detour, and launches the system
   installer through FileProvider. On the web it degrades to a browser
   download. Playback and the library are never touched by an update. */
export default function AppUpdater() {
  const [current, setCurrent] = useState<CurrentVersion | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [percent, setPercent] = useState(0);
  const [downloadedPath, setDownloadedPath] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      let cur: CurrentVersion = { versionName: '1.0.0', versionCode: 1 };
      try {
        cur = await getCurrentVersion();
      } catch { /* fallback above */ }
      if (!alive) return;
      setCurrent(cur);

      // Silent background check (throttled to once per 6h) so a newer
      // release notifies the user as soon as they open Settings — no
      // error UI for a background check: offline/rate-limited users just
      // see the normal section until they tap "Check for Updates".
      try {
        const KEY = 'zelix:lastUpdateCheck';
        const last = Number(localStorage.getItem(KEY) || 0);
        if (Date.now() - last < 6 * 60 * 60 * 1000) return;
        localStorage.setItem(KEY, String(Date.now()));
      } catch { /* storage unavailable — check anyway this once */ }
      try {
        const found = await checkForUpdate(cur);
        if (alive && found) {
          setUpdate(found);
          setPhase('available');
        }
      } catch { /* silent by design */ }
    })();
    return () => { alive = false; };
  }, []);

  const check = async () => {
    setPhase('checking');
    setMessage('');
    try {
      const cur = current || (await getCurrentVersion());
      setCurrent(cur);
      const found = await checkForUpdate(cur);
      if (found) {
        setUpdate(found);
        setPhase('available');
      } else {
        setUpdate(null);
        setPhase('uptodate');
      }
    } catch (e) {
      setPhase('error');
      setMessage(e instanceof Error ? e.message : 'Update check failed — check your connection.');
    }
  };

  const download = async () => {
    if (!update) return;
    setPhase('downloading');
    setPercent(0);
    setMessage('');
    try {
      const path = await downloadUpdate(update, (p) => {
        setPercent(p.percent >= 0 ? p.percent : 0);
      });
      setDownloadedPath(path);
      setPhase(isNative() ? 'downloaded' : 'uptodate');
      if (!isNative()) setMessage('APK download started in your browser.');
    } catch (e) {
      setPhase('error');
      setMessage(e instanceof Error ? e.message : 'Download failed.');
    }
  };

  const install = async () => {
    try {
      if (!(await canInstallPackages()) && isNative()) {
        setPhase('needs-permission');
        return;
      }
      const outcome = await installDownloadedApk(downloadedPath);
      if (outcome === 'needs-install-permission') setPhase('needs-permission');
      else setMessage('Installer opened — confirm to finish updating.');
    } catch (e) {
      setPhase('error');
      setMessage(e instanceof Error ? e.message : 'Could not start the installer.');
    }
  };

  return (
    <section className="settings-section" aria-label="App updates">
      <div className="settings-section-head"><Icon.Refresh /><h3>App Updates</h3></div>
      <p className="settings-copy">
        Installed version: <strong style={{ color: 'var(--white)' }}>{current ? `Zelix ${current.versionName} (${current.versionCode})` : '…'}</strong>
        {isNative() ? ' · Android app' : ' · Web version — updates download in the browser'}
      </p>

      {phase === 'uptodate' && <p className="scan-status" role="status">You&rsquo;re on the latest version.</p>}
      {phase === 'error' && <p className="scan-status" role="alert">{message || 'Something went wrong.'}</p>}
      {phase !== 'error' && message && <p className="settings-copy" role="status">{message}</p>}

      {phase === 'available' && update && (
        <div className="update-card glass-card">
          <strong>Zelix {update.versionName} is available</strong>
          {update.apkSize > 0 && <span>APK · {fmtSize(update.apkSize)}</span>}
          {update.notes && <p>{update.notes}</p>}
        </div>
      )}

      {phase === 'downloading' && (
        <>
          <div className="progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="progress-fill" style={{ transform: `scaleX(${Math.max(percent, 2) / 100})` }} />
          </div>
          <p className="scan-status" role="status">Downloading update… <strong>{percent}%</strong></p>
        </>
      )}

      {phase === 'needs-permission' && (
        <div className="update-card glass-card">
          <strong>Allow installs from Zelix</strong>
          <p>Android needs one permission before the installer can open. Grant “Install unknown apps” for Zelix, then come back and tap Install again.</p>
        </div>
      )}

      <div className="scan-actions">
        {(phase === 'idle' || phase === 'uptodate' || phase === 'error') && (
          <button className="btn primary" onClick={() => void check()}><Icon.Refresh /> Check for Updates</button>
        )}
        {phase === 'checking' && <button className="btn" disabled>Checking…</button>}
        {phase === 'available' && (
          <button className="btn primary" onClick={() => void download()}>Download &amp; Install Zelix {update?.versionName}</button>
        )}
        {phase === 'downloaded' && (
          <button className="btn primary" onClick={() => void install()}>Install Update</button>
        )}
        {phase === 'needs-permission' && (
          <>
            <button className="btn primary" onClick={() => { void openInstallPermissionSettings(); }}>Grant Install Permission</button>
            <button className="btn" onClick={() => void install()}>I&rsquo;ve Allowed It — Install</button>
          </>
        )}
      </div>
    </section>
  );
}
