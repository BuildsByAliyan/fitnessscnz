'use client';

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Camera,
  CameraOff,
  Flashlight,
  FlashlightOff,
  Keyboard,
  RefreshCw,
  SwitchCamera,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Html5Qrcode } from 'html5-qrcode';
import { Button } from '@/components/ui/Button';
import { QR_PREFIX } from '@/constants/config';
import { t } from '@/constants/translations';
import { parseScannedCode } from '@/lib/qr';
import { cn } from '@/lib/utils';
import type { AttendanceMethod } from '@/types/attendance';

/*
 * Gate scanner input. Two ways to read a member card:
 *   camera  html5-qrcode with start / stop, torch and camera switch
 *   usb     keyboard-wedge mode: an invisible input keeps the focus, so a USB QR scanner "types" the code and presses Enter
 * Both call onScan(code, method). The same code is ignored for a few seconds (the camera sees a card many times a
 * second), and the database has its own double-scan guard on top.
 */

/* ------------------------------ Sound ------------------------------ */

export type ScanSound = 'tick' | 'success' | 'warning' | 'error';

interface ToneNote {
  freq: number;
  start: number;
  length: number;
}

const TONE_NOTES: Record<ScanSound, readonly ToneNote[]> = {
  tick: [{ freq: 1320, start: 0, length: 0.07 }],
  success: [
    { freq: 784, start: 0, length: 0.11 },
    { freq: 1175, start: 0.12, length: 0.16 },
  ],
  warning: [
    { freq: 660, start: 0, length: 0.12 },
    { freq: 660, start: 0.17, length: 0.12 },
  ],
  error: [
    { freq: 220, start: 0, length: 0.16 },
    { freq: 165, start: 0.2, length: 0.24 },
  ],
};

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioContext) {
      const legacy = window as unknown as { webkitAudioContext?: typeof AudioContext };
      const Context = window.AudioContext ?? legacy.webkitAudioContext;
      if (!Context) return null;
      audioContext = new Context();
    }
    if (audioContext.state === 'suspended') void audioContext.resume();
    return audioContext;
  } catch {
    return null;
  }
}

/** Plays a short beep made with the Web Audio API (no sound files). Silent when the browser blocks audio. */
export function playScanTone(tone: ScanSound): void {
  const context = getAudioContext();
  if (!context) return;

  try {
    const now = context.currentTime;
    for (const note of TONE_NOTES[tone]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const begin = now + note.start;
      const end = begin + note.length;

      oscillator.type = tone === 'error' ? 'square' : 'sine';
      oscillator.frequency.setValueAtTime(note.freq, begin);
      gain.gain.setValueAtTime(0.0001, begin);
      gain.gain.exponentialRampToValueAtTime(tone === 'error' ? 0.12 : 0.2, begin + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(begin);
      oscillator.stop(end + 0.03);
    }
  } catch {
    // A beep is a nicety. A browser that refuses audio must never break scanning.
  }
}

const SOUND_STORAGE_KEY = 'gymora:scan-sound';

function readSoundPreference(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Remembers the sound toggle of the gate screen in this browser. Sound is on by default. */
export function useScanSound(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(true);

  useEffect(() => {
    setEnabled(readSoundPreference());
  }, []);

  const update = useCallback((next: boolean): void => {
    setEnabled(next);
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // Private mode or blocked storage: the choice just lasts until the page closes.
    }
  }, []);

  return [enabled, update];
}

/* ------------------------------ Camera errors ------------------------------ */

type CameraProblem = 'denied' | 'missing' | 'busy' | 'insecure' | 'unknown';

function classifyCameraError(error: unknown): CameraProblem {
  if (typeof window !== 'undefined' && !window.isSecureContext) return 'insecure';

  const text = (
    error instanceof Error ? `${error.name} ${error.message}` : typeof error === 'string' ? error : ''
  ).toLowerCase();

  if (text.includes('notallowed') || text.includes('permission') || text.includes('denied')) return 'denied';
  if (text.includes('notfound') || text.includes('no camera') || text.includes('devicenotfound')) return 'missing';
  if (text.includes('notreadable') || text.includes('in use') || text.includes('could not start')) return 'busy';
  return 'unknown';
}

async function stopQuietly(scanner: Html5Qrcode): Promise<void> {
  try {
    await scanner.stop();
  } catch {
    // Already stopped.
  }
  try {
    scanner.clear();
  } catch {
    // Nothing left to clear.
  }
}

/* ------------------------------ Copy that the dictionary does not have ------------------------------ */

interface ScannerCopy {
  modeLabel: string;
  camera: string;
  usb: string;
  startCamera: string;
  stopCamera: string;
  cameraOff: string;
  torchOn: string;
  torchOff: string;
  switchCamera: string;
  retry: string;
  useUsb: string;
  usbReady: string;
  usbPaused: string;
  usbInput: string;
  problems: Record<CameraProblem, string>;
}

const COPY: ScannerCopy = {
  modeLabel: 'Scan method',
  camera: 'Camera',
  usb: 'USB scanner',
  startCamera: 'Start camera',
  stopCamera: 'Stop camera',
  cameraOff: 'Camera is off',
  torchOn: 'Turn torch on',
  torchOff: 'Turn torch off',
  switchCamera: 'Switch camera',
  retry: 'Try again',
  useUsb: 'Use USB scanner',
  usbReady: 'Scanner ready. Scan a card.',
  usbPaused: 'Tap here to continue scanning',
  usbInput: 'USB scanner input',
  problems: {
    denied: 'Camera access is blocked. Tap the lock icon beside the web address, set Camera to Allow, then press Try again.',
    missing: 'No camera was found on this device. Use the USB scanner instead.',
    busy: 'Another app or browser tab is using the camera. Close it, then press Try again.',
    insecure: 'The camera only works on a secure (HTTPS) connection. Open the HTTPS address of this site, or use the USB scanner.',
    unknown: 'The camera could not be started. Check that it is connected and allowed, then press Try again, or use the USB scanner.',
  },
};

/* ------------------------------ Types ------------------------------ */

export type ScannerMode = 'camera' | 'usb';

type CameraState = 'idle' | 'starting' | 'running' | 'error';

export interface QRScannerProps {
  /** Called once for every accepted scan. `method` is "qr" for camera and QR text, "roll" for a typed roll number. */
  onScan: (code: string, method: AttendanceMethod) => void | Promise<void>;
  /** Mode shown first. Default "camera". */
  defaultMode?: ScannerMode;
  /** Ignore scans while true (for example while a result is being saved). */
  disabled?: boolean;
  /** The same code is ignored for this long after it was accepted. Default 4000 ms. */
  repeatGuardMs?: number;
  /** Sound on or off. Leave empty to let the scanner remember the choice itself. */
  soundEnabled?: boolean;
  onSoundEnabledChange?: (enabled: boolean) => void;
  /** Start the camera as soon as the camera mode is shown. Default true. */
  autoStartCamera?: boolean;
  className?: string;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** The scanner "types" a full QR text and then pauses. Without an Enter key the text is sent after this pause. */
const USB_IDLE_FLUSH_MS = 220;

const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

const ICON_BUTTON = `flex size-11 shrink-0 items-center justify-center rounded-full border border-border/50 bg-tile text-text transition-colors duration-300 ease-out-expo hover:border-accent disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

/** The scan area is square. It never grows taller than the free screen height, so a 1366x768 tablet still shows the toolbar. */
const SCAN_AREA_SIZE = 'w-full max-w-[max(18rem,min(32rem,calc(100dvh-15rem)))] 2xl:max-w-[max(18rem,min(40rem,calc(100dvh-15rem)))]';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

/* ------------------------------ Component ------------------------------ */

export function QRScanner({
  onScan,
  defaultMode = 'camera',
  disabled = false,
  repeatGuardMs = 4000,
  soundEnabled,
  onSoundEnabledChange,
  autoStartCamera = true,
  className,
}: QRScannerProps) {
  const copy = COPY;
  const reduceMotion = useReducedMotion();
  const elementId = `gymora-qr-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [mode, setMode] = useState<ScannerMode>(defaultMode);
  const [storedSound, setStoredSound] = useScanSound();
  const sound = soundEnabled ?? storedSound;

  /* Always call the newest props from long-lived listeners. */
  const onScanRef = useRef(onScan);
  const disabledRef = useRef(disabled);
  const soundRef = useRef(sound);
  const guardRef = useRef(repeatGuardMs);
  useEffect(() => {
    onScanRef.current = onScan;
    disabledRef.current = disabled;
    soundRef.current = sound;
    guardRef.current = repeatGuardMs;
  }, [onScan, disabled, sound, repeatGuardMs]);

  const lastAcceptedRef = useRef<{ code: string; at: number } | null>(null);

  /** Cleans the text, drops quick repeats and hands the code to the page. */
  const handleDecoded = useCallback((raw: string, source: ScannerMode): void => {
    const code = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (code === '' || disabledRef.current) return;

    const now = Date.now();
    const last = lastAcceptedRef.current;
    if (last && last.code === code && now - last.at < guardRef.current) return;
    lastAcceptedRef.current = { code, at: now };

    const method: AttendanceMethod =
      source === 'camera' || code.toUpperCase().startsWith(`${QR_PREFIX}:`) ? 'qr' : 'roll';

    if (soundRef.current) playScanTone('tick');
    void Promise.resolve(onScanRef.current(code, method)).catch(() => undefined);
  }, []);

  const toggleSound = (): void => {
    const next = !sound;
    if (next) playScanTone('tick'); // Also unlocks audio, because this runs inside a click.
    if (soundEnabled === undefined) setStoredSound(next);
    onSoundEnabledChange?.(next);
  };

  /* ------------------------------ Camera ------------------------------ */

  const [cameraOn, setCameraOn] = useState<boolean>(autoStartCamera);
  const [cameraState, setCameraState] = useState<CameraState>('idle');
  const [problem, setProblem] = useState<CameraProblem>('unknown');
  const [retryCount, setRetryCount] = useState<number>(0);
  const [requestedDevice, setRequestedDevice] = useState<string | null>(null);
  const [activeDevice, setActiveDevice] = useState<string | null>(null);
  const [cameraIds, setCameraIds] = useState<string[]>([]);
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  /** Each start waits for the previous start or stop to finish, so two cameras are never opened at once. */
  const lastRunRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (mode !== 'camera' || !cameraOn) {
      setCameraState('idle');
      return;
    }

    const run = { cancelled: false, started: false, scanner: null as Html5Qrcode | null };
    const previous = lastRunRef.current;

    setCameraState('starting');
    setTorchSupported(false);
    setTorchOn(false);

    const task = (async (): Promise<void> => {
      await previous;
      if (run.cancelled) return;

      try {
        const { Html5Qrcode: Scanner, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (run.cancelled) return;

        const scanner = new Scanner(elementId, {
          verbose: false,
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        });
        run.scanner = scanner;

        await scanner.start(
          requestedDevice ?? { facingMode: 'environment' },
          { fps: 10, aspectRatio: 1 },
          (text) => handleDecoded(text, 'camera'),
          undefined,
        );
        run.started = true;

        if (run.cancelled) {
          run.started = false;
          await stopQuietly(scanner);
          return;
        }

        scannerRef.current = scanner;
        setCameraState('running');

        try {
          setTorchSupported(scanner.getRunningTrackCameraCapabilities().torchFeature().isSupported());
        } catch {
          setTorchSupported(false);
        }

        try {
          setActiveDevice(scanner.getRunningTrackSettings().deviceId ?? null);
          const devices = await Scanner.getCameras();
          if (!run.cancelled) setCameraIds(devices.map((device) => device.id));
        } catch {
          // The camera list is only needed for the switch button.
        }
      } catch (error) {
        if (run.cancelled) return;
        if (run.scanner) await stopQuietly(run.scanner);
        setProblem(classifyCameraError(error));
        setCameraState('error');
      }
    })();

    lastRunRef.current = task.catch(() => undefined);

    return () => {
      run.cancelled = true;
      scannerRef.current = null;
      if (run.started && run.scanner) {
        const scanner = run.scanner;
        run.started = false;
        lastRunRef.current = lastRunRef.current.then(() => stopQuietly(scanner));
      }
    };
  }, [mode, cameraOn, requestedDevice, retryCount, elementId, handleDecoded]);

  const toggleTorch = async (): Promise<void> => {
    const scanner = scannerRef.current;
    if (!scanner) return;
    try {
      const next = !torchOn;
      await scanner.getRunningTrackCameraCapabilities().torchFeature().apply(next);
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  };

  const switchCamera = (): void => {
    if (cameraIds.length < 2) return;
    const currentIndex = Math.max(0, cameraIds.indexOf(requestedDevice ?? activeDevice ?? ''));
    setRequestedDevice(cameraIds[(currentIndex + 1) % cameraIds.length] ?? null);
  };

  /* ------------------------------ USB scanner (keyboard wedge) ------------------------------ */

  const inputRef = useRef<HTMLInputElement | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [inputFocused, setInputFocused] = useState<boolean>(false);

  const clearFlushTimer = useCallback((): void => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const flushInput = useCallback((): void => {
    clearFlushTimer();
    const input = inputRef.current;
    if (!input) return;
    const value = input.value;
    input.value = '';
    if (value.trim() !== '') handleDecoded(value, 'usb');
  }, [clearFlushTimer, handleDecoded]);

  useEffect(() => {
    if (mode !== 'usb') return;

    const input = inputRef.current;
    input?.focus();

    // A key pressed while nothing is focused moves the focus into the input, and the character lands there.
    const onWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
      if (isEditableTarget(event.target)) return;
      inputRef.current?.focus();
    };
    const onWindowFocus = (): void => {
      if (document.activeElement === document.body) inputRef.current?.focus();
    };

    window.addEventListener('keydown', onWindowKeyDown);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('focus', onWindowFocus);
      clearFlushTimer();
    };
  }, [mode, clearFlushTimer]);

  // Scanning is paused while a scan is being saved. When it is possible again the input takes the focus back,
  // so the next card from a USB scanner is never typed into nothing.
  useEffect(() => {
    if (mode === 'usb' && !disabled) inputRef.current?.focus();
  }, [mode, disabled]);

  const handleInputBlur = (): void => {
    setInputFocused(false);
    // Focus lost to nothing (a click on empty space): take it back. Focus that went to a button or field stays there.
    setTimeout(() => {
      if (document.activeElement === document.body) inputRef.current?.focus();
    }, 60);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    clearFlushTimer();
    const value = event.target.value.trim();
    // A complete card text needs no Enter key. A plain roll number always waits for Enter.
    if (value.toUpperCase().startsWith(`${QR_PREFIX}:`) && parseScannedCode(value).ok) {
      flushTimerRef.current = setTimeout(flushInput, USB_IDLE_FLUSH_MS);
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      flushInput();
    } else if (event.key === 'Escape') {
      clearFlushTimer();
      event.currentTarget.value = '';
    }
  };

  /* ------------------------------ Render ------------------------------ */

  const cameraBusy = cameraState === 'starting';
  const showCameraCover = cameraState !== 'running';

  return (
    <section
      aria-label={t('scan.title')}
      className={cn('rounded-4xl border border-border/40 bg-surface p-3 sm:p-4', className)}
    >
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={copy.modeLabel} className="flex rounded-full border border-border/50 bg-tile p-1">
          {(
            [
              { key: 'camera', label: copy.camera, icon: <Camera aria-hidden="true" className="size-4" /> },
              { key: 'usb', label: copy.usb, icon: <Keyboard aria-hidden="true" className="size-4" /> },
            ] as const
          ).map((option) => (
            <button suppressHydrationWarning
              key={option.key}
              type="button"
              aria-pressed={mode === option.key}
              onClick={() => setMode(option.key)}
              className={cn(
                'flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors duration-300 ease-out-expo',
                FOCUS_RING,
                mode === option.key ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
              )}
            >
              {option.icon}
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {mode === 'camera' && torchSupported && cameraState === 'running' ? (
            <button suppressHydrationWarning
              type="button"
              aria-pressed={torchOn}
              aria-label={torchOn ? copy.torchOff : copy.torchOn}
              onClick={() => void toggleTorch()}
              className={cn(ICON_BUTTON, torchOn && 'border-accent text-accent')}
            >
              {torchOn ? <Flashlight aria-hidden="true" className="size-5" /> : <FlashlightOff aria-hidden="true" className="size-5" />}
            </button>
          ) : null}

          {mode === 'camera' && cameraIds.length > 1 && cameraOn ? (
            <button suppressHydrationWarning
              type="button"
              aria-label={copy.switchCamera}
              disabled={cameraBusy}
              onClick={switchCamera}
              className={ICON_BUTTON}
            >
              <SwitchCamera aria-hidden="true" className="size-5" />
            </button>
          ) : null}

          {mode === 'camera' ? (
            <button suppressHydrationWarning
              type="button"
              aria-pressed={cameraOn}
              aria-label={cameraOn ? copy.stopCamera : copy.startCamera}
              onClick={() => setCameraOn((on) => !on)}
              className={cn(ICON_BUTTON, cameraOn && 'border-accent text-accent')}
            >
              {cameraOn ? <Camera aria-hidden="true" className="size-5" /> : <CameraOff aria-hidden="true" className="size-5" />}
            </button>
          ) : null}

          <button suppressHydrationWarning
            type="button"
            aria-pressed={sound}
            aria-label={sound ? t('scan.soundOn') : t('scan.soundOff')}
            title={sound ? t('scan.soundOn') : t('scan.soundOff')}
            onClick={toggleSound}
            className={cn(ICON_BUTTON, sound && 'text-accent')}
          >
            {sound ? <Volume2 aria-hidden="true" className="size-5" /> : <VolumeX aria-hidden="true" className="size-5" />}
          </button>
        </div>
      </div>

      {/* Camera mode */}
      {mode === 'camera' ? (
        <div className={cn('relative mx-auto aspect-square overflow-hidden rounded-3xl bg-near-black', SCAN_AREA_SIZE)}>
          <div
            id={elementId}
            className="absolute inset-0 [&_video]:!h-full [&_video]:!w-full [&_video]:!object-cover"
          />

          {cameraState === 'running' ? (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <span className="absolute start-6 top-6 size-10 rounded-ss-2xl border-s-4 border-t-4 border-accent" />
              <span className="absolute end-6 top-6 size-10 rounded-se-2xl border-e-4 border-t-4 border-accent" />
              <span className="absolute bottom-6 start-6 size-10 rounded-es-2xl border-b-4 border-s-4 border-accent" />
              <span className="absolute bottom-6 end-6 size-10 rounded-ee-2xl border-b-4 border-e-4 border-accent" />
              {reduceMotion ? null : (
                <motion.span
                  className="absolute inset-x-8 top-0 h-1/4 bg-gradient-to-b from-transparent via-accent/25 to-transparent"
                  animate={{ y: ['0%', '300%'] }}
                  transition={{ duration: 2.4, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse' }}
                />
              )}
            </div>
          ) : null}

          {showCameraCover ? (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-near-black p-6 text-center">
              {cameraState === 'starting' ? (
                <>
                  <div className="skeleton absolute inset-0 opacity-40" aria-hidden="true" />
                  <Camera aria-hidden="true" className="relative size-12 text-accent" />
                  <p role="status" className="relative text-sm text-muted">
                    {t('scan.cameraStarting')}
                  </p>
                </>
              ) : null}

              {cameraState === 'error' ? (
                <>
                  <CameraOff aria-hidden="true" className="size-12 text-danger" />
                  <p role="alert" className="max-w-xs text-sm text-text">
                    {copy.problems[problem]}
                  </p>
                  <Button
                    variant="secondary"
                    size="md"
                    magnetic={false}
                    icon={<RefreshCw aria-hidden="true" className="size-4" />}
                    onClick={() => setRetryCount((count) => count + 1)}
                  >
                    {copy.retry}
                  </Button>
                  <Button variant="ghost" size="md" magnetic={false} arrow={false} onClick={() => setMode('usb')}>
                    {copy.useUsb}
                  </Button>
                </>
              ) : null}

              {cameraState === 'idle' ? (
                <>
                  <CameraOff aria-hidden="true" className="size-12 text-muted" />
                  <p className="text-sm text-muted">{copy.cameraOff}</p>
                  <Button variant="primary" size="md" magnetic={false} arrow={false} onClick={() => setCameraOn(true)}>
                    {copy.startCamera}
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        /* USB mode */
        <div
          className={cn(
            'relative mx-auto flex aspect-square cursor-text flex-col items-center justify-center gap-5 overflow-hidden rounded-3xl bg-near-black p-6 text-center',
            SCAN_AREA_SIZE,
          )}
          onClick={() => inputRef.current?.focus()}
        >
          {/* Invisible input. The USB scanner types into it. */}
          <input suppressHydrationWarning
            ref={inputRef}
            type="text"
            inputMode="none"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            aria-label={copy.usbInput}
            onFocus={() => setInputFocused(true)}
            onBlur={handleInputBlur}
            onChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            className="sr-only"
          />

          <span className="relative flex size-28 items-center justify-center">
            {inputFocused && !reduceMotion ? (
              <motion.span
                aria-hidden="true"
                className="absolute inset-0 rounded-full border-2 border-accent"
                animate={{ scale: [1, 1.35], opacity: [0.7, 0] }}
                transition={{ duration: 1.6, ease: EASE_OUT_EXPO, repeat: Infinity }}
              />
            ) : null}
            <span
              className={cn(
                'relative flex size-24 items-center justify-center rounded-full border-2 transition-colors duration-300 ease-out-expo',
                inputFocused ? 'border-accent text-accent' : 'border-border text-muted',
              )}
            >
              <Keyboard aria-hidden="true" className="size-10" />
            </span>
          </span>

          <div className="space-y-1">
            <p className="text-2xl font-semibold tracking-display">{t('scan.ready')}</p>
            <p role="status" className="max-w-xs text-sm text-muted">
              {inputFocused ? copy.usbReady : copy.usbPaused}
            </p>
          </div>
          <p className="max-w-xs text-xs text-muted">{t('scan.hint')}</p>
        </div>
      )}
    </section>
  );
}
