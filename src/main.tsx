import './polyfills';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {AuthProvider} from './contexts/AuthContext.tsx';
import {resolveAppAssetUrl} from './services/platformConfig.ts';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    try {
      const updateSW = registerSW({
        immediate: true,
        onOfflineReady() {
          if (navigator.onLine) {
            fetch(resolveAppAssetUrl('/pdfjs/pdf.worker.min.mjs'), {cache: 'force-cache'}).catch(() => {});
          }
        },
        onNeedRefresh() {
          window.dispatchEvent(new CustomEvent('bhasha-sw-update', { detail: { updateSW } }));
        },
        onRegisterError() {
          // Non-fatal in sandboxed cross-origin preview iframes
        },
      });
    } catch {
      // Ignore Service Worker restriction inside preview iframes
    }
  } else {
    // Dev/AI Studio preview: remove any stale SW & Workbox caches that could serve mismatched HTML/chunks
    try {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister().catch(() => false))))
        .catch(() => {});
      if (typeof caches !== 'undefined') {
        caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((k) => /workbox|bhashabook|vite-pwa|precache/i.test(k))
                .map((k) => caches.delete(k).catch(() => false))
            )
          )
          .catch(() => {});
      }
    } catch {
      // Ignore storage/serviceWorker security restrictions
    }
  }
}

if (typeof window !== 'undefined') {
  const scheduleIdle =
    typeof window.requestIdleCallback === 'function'
      ? (fn: () => void) => window.requestIdleCallback(fn, { timeout: 600 })
      : (fn: () => void) => window.setTimeout(fn, 120);
  scheduleIdle(() => {
    import('./services/pdfConfig')
      .then(({ ensurePdfWorkerConfigured }) => ensurePdfWorkerConfigured(false))
      .catch(() => {});
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const name =
      reason && typeof reason === 'object' && 'name' in reason
        ? String((reason as { name?: unknown }).name || '')
        : '';
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : '';
    if (
      name === 'AbortError' ||
      name === 'RenderingCancelledException' ||
      /aborted without reason|Rendering cancelled|signal is aborted/i.test(message)
    ) {
      event.preventDefault();
    }
  });
}

const rootEl = document.getElementById('root') || document.body.appendChild(document.createElement('div'));
if (!rootEl.id) {
  rootEl.id = 'root';
}

createRoot(rootEl).render(
  <ErrorBoundary scope="Bhasha Library">
    <AuthProvider>
      <App />
    </AuthProvider>
  </ErrorBoundary>
);
