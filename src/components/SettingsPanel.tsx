import { memo, useEffect, useState } from 'react';
import type { DurationFilter, EqState, SortMode } from '../types';
import { SORT_OPTIONS, fmtTime } from '../types';
import { GlassSlider, Icon } from './Glass';
import EqualizerPanel from './EqualizerPanel';
import { THEMES, type ThemeId } from '../lib/theme';
import { getDeviceProfile, tierLabel } from '../lib/performance';

const SUPPORT_TELEGRAM_URL = 'https://t.me/smrzltdbd';
const SUPPORT_TELEGRAM_HANDLE = '@smrzltdbd';

const LOGO_URL = `${import.meta.env.BASE_URL}brand/zelix-logo.png`;

export interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  /* library scan */
  scanning: boolean;
  demoLoading: boolean;
  scanLabel: string;
  scanPct: number;
  scanFound: number;
  seedProgress: string;
  trackCount: number;
  folderCount: number;
  playlistCount: number;
  totalDuration: number;
  onScan: () => void;
  onAddFiles: () => void;
  onLoadDemo: () => void;
  /* sorting */
  sortMode: SortMode;
  onSortChange: (m: SortMode) => void;
  /* duration filter */
  filter: DurationFilter;
  onPreset: (p: DurationFilter['preset']) => void;
  onFilterChange: (f: DurationFilter) => void;
  visibleCount: number;
  /* equalizer */
  eq: EqState;
  onEqChange: (eq: EqState) => void;
  /* appearance */
  theme: ThemeId;
  onThemePreview: (id: ThemeId) => void;
  onThemeSave: (id: ThemeId) => void;
  visualizerEnabled: boolean;
  onVisualizerChange: (enabled: boolean) => void;
}

/* Dedicated Settings panel — every configuration surface lives here:
   full device scan / rescan, sort order, duration filter and the
   5-band equalizer + presets. The library view itself stays clean for
   browsing and playback. Slides up as a sheet on phones, in from the
   side on tablets; deep iOS liquid glass, GPU-friendly transforms. */
function SettingsPanel(p: SettingsPanelProps) {
  const profile = getDeviceProfile();
  /* Theme picking is a draft: swatches preview live across the whole app
     (CSS variables), Save persists, closing without Save reverts. */
  const [themeDraft, setThemeDraft] = useState<ThemeId>(p.theme);
  const [themeSavedTick, setThemeSavedTick] = useState(false);
  // Reset the draft only when the panel (re)opens — NOT when the saved
  // theme prop changes, or a successful Save would erase its own
  // "Saved ✓" feedback in the same render.
  useEffect(() => {
    if (p.open) { setThemeDraft(p.theme); setThemeSavedTick(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.open]);

  const pickTheme = (id: ThemeId) => {
    setThemeDraft(id);
    setThemeSavedTick(false);
    p.onThemePreview(id);
  };
  const saveTheme = () => {
    p.onThemeSave(themeDraft);
    setThemeSavedTick(true);
  };

  return (
    <div className={`settings-backdrop ${p.open ? 'open' : ''}`} onClick={p.onClose} aria-hidden={!p.open}>
      <aside className={`settings-panel surface-solid ${p.open ? 'open' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Settings">
        <header className="settings-head">
          <img className="settings-logo" src={LOGO_URL} alt="" width={38} height={38} />
          <div>
            <h2>Settings</h2>
            <p>Library, sorting, filters &amp; sound — all on-device</p>
          </div>
          <button className="icon-btn settings-close" onClick={p.onClose} aria-label="Close settings"><Icon.Close /></button>
        </header>

        <div className="settings-scroll">
          {/* ---------- Library scan ---------- */}
          <section className="settings-section" aria-label="Library scan">
            <div className="settings-section-head"><Icon.Folder /><h3>Library Scan</h3></div>
            <div className="hero-stats settings-stats">
              <span className="stat glass-card"><strong>{p.trackCount}</strong> songs</span>
              <span className="stat glass-card"><strong>{p.folderCount}</strong> folders</span>
              <span className="stat glass-card"><strong>{p.playlistCount}</strong> playlists</span>
              <span className="stat glass-card"><strong>{fmtTime(p.totalDuration)}</strong> total</span>
            </div>
            <p className="settings-copy">One tap requests audio permission and crawls internal storage, SD card, Music, Downloads and all subfolders. MP3 · FLAC · WAV · AAC · OGG · M4A · OPUS. Nothing leaves this device.</p>
            <div className="scan-actions">
              <button className="btn primary" onClick={p.onScan} disabled={p.scanning}><Icon.Folder /> Full Device Scan</button>
              <button className="btn" onClick={p.onScan} disabled={p.scanning}><Icon.Refresh /> Rescan</button>
              <button className="btn" onClick={p.onAddFiles} disabled={p.scanning}><Icon.Plus /> Add Files</button>
              <button className="btn" onClick={p.onLoadDemo} disabled={p.demoLoading}><Icon.Music /> {p.demoLoading ? 'Loading…' : 'Load Demo Tracks'}</button>
            </div>
            {(p.scanning || p.demoLoading) && (
              <>
                <div className="progress-track" role="progressbar" aria-valuenow={p.scanPct} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{ transform: `scaleX(${p.scanning ? Math.max(p.scanPct, 2) / 100 : 0.35})` }} /></div>
                {p.scanning ? <p className="scan-status" role="status">Scanning device audio… <strong>{p.scanFound} tracks found</strong></p> : null}
                <p className="scan-note">{p.scanLabel || p.seedProgress || 'Preparing…'}</p>
              </>
            )}
          </section>

          {/* ---------- Sort order ---------- */}
          <section className="settings-section" aria-label="Sort order">
            <div className="settings-section-head"><Icon.Sort /><h3>Sort Order</h3></div>
            <div className="sort-options" role="tablist" aria-label="Sort order">
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  role="tab"
                  aria-selected={p.sortMode === opt.id}
                  className={`chip ${p.sortMode === opt.id ? 'active' : ''}`}
                  onClick={() => p.onSortChange(opt.id)}
                >
                  {p.sortMode === opt.id && <span className="dot" />}{opt.label}
                </button>
              ))}
            </div>
            <p className="settings-copy">Applied instantly to the library — no re-scan needed. Date Added uses each file&rsquo;s last-modified / MediaStore date.</p>
          </section>

          {/* ---------- Duration filter ---------- */}
          <section className="settings-section" aria-label="Duration filter">
            <div className="settings-section-head"><Icon.Filter /><h3>Song Duration Filter</h3></div>
            <p className="settings-copy">Hide voice notes, ringtones and short clips — or cap unusually long recordings.</p>
            <div className="chip-row">
              {([['all', 'Show All'], ['hide30', 'Hide < 30s'], ['hide60', 'Hide < 1 min'], ['custom', 'Custom Range']] as const).map(([id, label]) => (
                <button key={id} className={`chip ${p.filter.preset === id ? 'active' : ''}`} onClick={() => p.onPreset(id)}>
                  {p.filter.preset === id && <span className="dot" />}{label}
                </button>
              ))}
            </div>
            {p.filter.preset === 'custom' && (
              <div className="filter-sliders">
                <GlassSlider min={0} max={300} step={5} value={p.filter.min} label="Minimum" format={(v) => fmtTime(v)} onChange={(v) => p.onFilterChange({ ...p.filter, min: Math.min(v, p.filter.max) })} />
                <GlassSlider min={60} max={3600} step={30} value={p.filter.max} label="Maximum" format={(v) => (v >= 3600 ? '∞' : fmtTime(v))} onChange={(v) => p.onFilterChange({ ...p.filter, max: Math.max(v, p.filter.min) })} />
              </div>
            )}
            <p className="filter-result">Showing <strong>{p.visibleCount}</strong> of {p.trackCount} songs</p>
          </section>

          {/* ---------- Equalizer ---------- */}
          <section className="settings-section" aria-label="Equalizer">
            <EqualizerPanel eq={p.eq} onChange={p.onEqChange} />
          </section>

          {/* ---------- Appearance: theme colour + visualizer ---------- */}
          <section className="settings-section" aria-label="Appearance">
            <div className="settings-section-head"><Icon.Eq /><h3>Appearance</h3></div>
            <p className="settings-copy">Theme Colour — previews instantly across the app. Tap <strong style={{ color: 'var(--white)' }}>Save</strong> to keep it; closing without saving reverts.</p>
            <div className="theme-swatches" role="radiogroup" aria-label="Theme colour">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={themeDraft === t.id}
                  className={`theme-swatch ${themeDraft === t.id ? 'selected' : ''}`}
                  onClick={() => pickTheme(t.id)}
                >
                  <span className="swatch-dot" style={{ background: t.swatch }} />
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
            <div className="theme-save-row">
              <button className="btn primary theme-save-btn" onClick={saveTheme} disabled={themeDraft === p.theme && !themeSavedTick}>
                {themeSavedTick ? 'Saved ✓' : 'Save Theme'}
              </button>
              {themeDraft !== p.theme
                ? <span className="theme-preview-note">Previewing {THEMES.find((t) => t.id === themeDraft)?.name} — unsaved</span>
                : <span className="theme-preview-note">{themeSavedTick ? 'Theme saved on this device' : 'Saved theme applies across the whole app'}</span>}
            </div>

            <div className="setting-toggle-row">
              <div className="setting-toggle-text">
                <strong>Music Visualizer</strong>
                <span>Beat-synced animation in the player and lock-screen artwork</span>
              </div>
              <button
                className={`power-toggle ${p.visualizerEnabled ? 'on' : ''}`}
                onClick={() => p.onVisualizerChange(!p.visualizerEnabled)}
                aria-label="Toggle music visualizer"
                aria-pressed={p.visualizerEnabled}
              ><span /></button>
            </div>
            {!p.visualizerEnabled && <p className="settings-copy">Visualizer off — the player and lock screen show a clean static placeholder, and no animation frames are drawn (best for battery).</p>}
          </section>

          {/* ---------- Support & contact (SMRZ Ltd.) ---------- */}
          <section className="settings-section" aria-label="Support and contact">
            <div className="settings-section-head"><Icon.Telegram /><h3>Support &amp; Contact</h3></div>
            <p className="settings-copy">Questions, feedback or a bug to report? Reach <strong style={{ color: 'var(--white)' }}>SMRZ Ltd.</strong> directly:</p>
            <div className="support-actions">
              <a
                className="btn primary support-btn"
                href={SUPPORT_TELEGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Contact SMRZ Ltd. on Telegram at ${SUPPORT_TELEGRAM_HANDLE}`}
              >
                <Icon.Telegram /> Telegram · {SUPPORT_TELEGRAM_HANDLE}
              </a>
            </div>
            <p className="settings-copy">Telegram opens in the Telegram app or your browser — the fastest way to reach the SMRZ Ltd. team.</p>
          </section>

          {/* ---------- About ---------- */}
          <section className="settings-section about-section" aria-label="About Zelix">
            <div className="about-brand">
              <img className="settings-logo" src={LOGO_URL} alt="Zelix logo" width={44} height={44} />
              <div>
                <strong>Zelix</strong>
                <span>Offline Music Player</span>
              </div>
            </div>
            <p className="settings-copy">
              Made by <strong style={{ color: 'var(--white)' }}>SMRZ Ltd.</strong> — crafted for
              private, offline listening: no accounts, no tracking, your music never leaves your device.
            </p>
            <p className="settings-copy device-profile">
              Performance: <strong style={{ color: 'var(--white)' }}>{tierLabel(profile.tier)}</strong> (auto-detected
              — {profile.cores} cores{profile.deviceMemoryGB ? ` · ~${profile.deviceMemoryGB}GB RAM` : ''}
              {profile.isNative ? ' · Android app' : ''}). Visualizer, blur and scanning
              budgets tune themselves to this device; audio is never throttled.
            </p>
            <p className="about-copyright">© {new Date().getFullYear()} SMRZ Ltd. All rights reserved.</p>
          </section>

          <footer className="settings-footer">
            <img className="settings-logo small" src={LOGO_URL} alt="" width={22} height={22} />
            <span>Zelix by SMRZ Ltd. · Zero login · Fully offline · Screen-off playback via Media Session</span>
          </footer>
        </div>
      </aside>
    </div>
  );
}

/* Memoized: hidden behind a backdrop during playback, it should not
   re-render on position ticks. Props are stable callbacks from App. */
export default memo(SettingsPanel);
