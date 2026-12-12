import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      // Pre-warm PDF.js worker into runtime cache for offline PDF reading
      if (navigator.onLine) {
        fetch('/pdfjs/pdf.worker.min.mjs', {cache: 'force-cache'}).catch(() => {});
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
