'use client';

import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';

/**
 * A small card at the top of the dashboard that helps the owner install Gymora on the phone.
 *  - Android / Chrome: an "Install app" button opens the browser's own install dialog.
 *  - iPhone / iPad: shows the two taps needed (Share, then Add to Home Screen).
 * Hidden once the app is installed, or after it is closed (remembered in this browser).
 */

const DISMISS_KEY = 'gymora:install-dismissed';

export function InstallBanner() {
  const [canPrompt, setCanPrompt] = useState<boolean>(false);
  const [isIos, setIsIos] = useState<boolean>(false);
  const [hidden, setHidden] = useState<boolean>(true);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      // Blocked storage: the banner simply shows again next time.
    }
    setIsIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    setHidden(standalone || dismissed);

    const sync = (): void => setCanPrompt(Boolean(window.__gymoraInstall));
    sync();
    window.addEventListener('gymora-install-ready', sync);
    return () => window.removeEventListener('gymora-install-ready', sync);
  }, []);

  if (hidden || (!canPrompt && !isIos)) return null;

  const close = (): void => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore: storage is blocked.
    }
  };

  const install = async (): Promise<void> => {
    const event = window.__gymoraInstall;
    if (!event) return;
    await event.prompt();
    const choice = await event.userChoice;
    window.__gymoraInstall = null;
    setCanPrompt(false);
    if (choice.outcome === 'accepted') setHidden(true);
  };

  return (
    <section
      aria-label="Install the app"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-accent/40 bg-accent/10 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink">
          <Download className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">Install Gymora on this phone</p>
          <p className="text-[13px] text-muted">
            {isIos ? (
              <>
                Tap <Share className="mx-0.5 inline size-3.5 align-text-bottom" aria-hidden="true" /> Share, then{' '}
                <strong className="font-semibold">Add to Home Screen</strong>.
              </>
            ) : (
              'It opens like a normal app, full screen, from your home screen.'
            )}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {!isIos && canPrompt ? (
          <Button type="button" variant="primary" size="sm" arrow={false} magnetic={false} onClick={() => void install()}>
            Install app
          </Button>
        ) : null}
        <Button type="button" iconOnly variant="ghost" size="sm" magnetic={false} aria-label="Close" icon={<X className="size-4" aria-hidden="true" />} onClick={close} />
      </div>
    </section>
  );
}

export default InstallBanner;
