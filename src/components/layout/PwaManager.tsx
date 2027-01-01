'use client';

import { useEffect } from 'react';

/**
 * Keeps the install-as-app feature working on every page.
 *  - Live site (production): registers the service worker and remembers the browser's "install" offer,
 *    so the install button can use it later, even on another page.
 *  - Developer machine (localhost): removes any old service worker and its caches, so `npm run dev`
 *    never shows old code from a previous run.
 */

export interface BeforeInstallPromptEventLike extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __gymoraInstall?: BeforeInstallPromptEventLike | null;
  }
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function PwaManager() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    if (LOCAL_HOSTS.includes(window.location.hostname) || process.env.NODE_ENV !== 'production') {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
        .then(() => caches.keys())
        .then((names) => Promise.all(names.filter((name) => name.startsWith('gymora-')).map((name) => caches.delete(name))))
        .catch(() => undefined);
      return;
    }

    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);

    const onPrompt = (event: Event): void => {
      if (!('prompt' in event)) return;
      event.preventDefault();
      window.__gymoraInstall = event as BeforeInstallPromptEventLike;
      window.dispatchEvent(new Event('gymora-install-ready'));
    };
    const onInstalled = (): void => {
      window.__gymoraInstall = null;
      window.dispatchEvent(new Event('gymora-install-ready'));
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  return null;
}

export default PwaManager;
