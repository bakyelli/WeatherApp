import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CHUNK_RELOAD_KEY, shouldReloadForChunkError, stripRefreshParam } from './lib/pwaPolicy';
import './index.css';

// Clean up any one-shot `_refresh` cache-buster query param after a force refresh.
const cleanUrl = stripRefreshParam(window.location.href);
if (cleanUrl !== null) {
  try {
    window.history.replaceState(window.history.state, '', cleanUrl);
  } catch {
    /* ignore */
  }
}

// A tab still running the previous build can request lazy chunks that the new deploy deleted
// (Vite dispatches `vite:preloadError` for failed dynamic imports). Reload once onto the new build.
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (!shouldReloadForChunkError(window.sessionStorage.getItem(CHUNK_RELOAD_KEY), Date.now())) return;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// iOS/iPadOS WebKit ignores `user-scalable=no`: block the page-level pinch zoom (it breaks the
// fixed full-bleed layout). Leaflet's own pinch-zoom uses touch/pointer events and is unaffected.
for (const type of ['gesturestart', 'gesturechange'] as const) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
