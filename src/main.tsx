import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CHUNK_RELOAD_GUARD_KEY, clearCachesAndReloadApp } from './utils/security';
import { scheduleClientSentryInit } from './lib/sentry';
import App from './App.tsx';
import './index.css';

// Recover seamlessly if a user tab still holds an older HTML/SW bundle after a new deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  if (sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)) return;
  sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
  clearCachesAndReloadApp();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

scheduleClientSentryInit();
