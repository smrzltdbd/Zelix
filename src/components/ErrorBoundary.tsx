import React from 'react';

const LOGO_URL = `${import.meta.env.BASE_URL}brand/zelix-logo.png`;

/* Root error boundary — a render/runtime crash anywhere below shows a
   recoverable Zelix screen instead of a blank (black) page. */
interface State { error: Error | null }

export default class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // Keep a breadcrumb for WebView consoles; never let logging crash the fallback.
    try { console.error('[Zelix] render error:', error); } catch { /* noop */ }
  }

  private resetPrefs = () => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('zelix:'))
        .forEach((k) => localStorage.removeItem(k));
    } catch { /* storage unavailable */ }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fatal-shell">
        <div className="fatal-card glass-heavy">
          <img className="fatal-logo" src={LOGO_URL} alt="Zelix" width={84} height={84} />
          <h1>Something hit a wrong note</h1>
          <p>
            Zelix stopped before it could finish loading, but your music files are safe on
            this device. Reloading fixes almost everything.
          </p>
          <details>
            <summary>Technical details</summary>
            <code>{this.state.error.message || String(this.state.error)}</code>
          </details>
          <div className="fatal-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>Reload Zelix</button>
            <button
              className="btn"
              onClick={() => { this.resetPrefs(); window.location.reload(); }}
            >
              Reset settings &amp; reload
            </button>
          </div>
          <span>Reset only clears preferences (EQ, filters, playlists) — never your audio files.</span>
        </div>
      </div>
    );
  }
}
