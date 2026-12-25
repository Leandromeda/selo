import './styles/main.css';
import { SeloApp } from './app';
import { isAndroidNative } from './services/native';

const root = document.getElementById('app');
if (root) {
  const app = new SeloApp(root);
  void app.init();
}

// Register offline-first Service Worker for web PWA (Android APK bundles assets directly)
if ('serviceWorker' in navigator && import.meta.env.PROD && !isAndroidNative()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration failed silently in unsupported contexts
    });
  });
}
