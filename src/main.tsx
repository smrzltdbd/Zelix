import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { initThemeFromStorage } from './lib/theme';
import './index.css';

/* Apply the saved theme before first paint (no monochrome flash). */
initThemeFromStorage();

/* Safe boot: if #root is missing or React itself fails to mount, paint a
   readable fallback into the page instead of a blank screen. */
function showFatal(message: string) {
  try {
    document.body.innerHTML =
      '<div class="boot-splash"><img class="boot-logo-img" src="./brand/zelix-logo.png" alt="Zelix" width="104" height="104" /><strong>ZELIX</strong>' +
      '<span>' + message + '<br/><br/></span>' +
      '<button onclick="window.location.reload()" style="padding:12px 22px;border-radius:999px;border:0;background:#fff;color:#050505;font-weight:700;cursor:pointer">Reload Zelix</button></div>';
  } catch { /* DOM unavailable — nothing more we can do */ }
}

const container = document.getElementById('root');
if (!container) {
  showFatal('The app shell failed to load.');
} else {
  try {
    createRoot(container).render(
      <React.StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </React.StrictMode>,
    );
  } catch {
    showFatal('Zelix could not start on this device / WebView.');
  }
}

/* Offline shell — relative to the built base ('./') so it also works from
   sub-paths and Android WebView wrappers. Failure is non-fatal. */
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    try {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
    } catch { /* service workers unsupported (e.g. some WebViews) */ }
  });
}
