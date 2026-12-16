import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import {startBrowserAuth} from './auth/browser-auth';
import './style.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing app mount');
const auth = import.meta.env.PROD ? startBrowserAuth(window, import.meta.env, window.fetch.bind(window)) : null;
createRoot(root).render(<StrictMode><App auth={auth}/></StrictMode>);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('静的キャッシュを有効にできませんでした。', error);
    });
  }, { once: true });
}
