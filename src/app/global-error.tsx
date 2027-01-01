'use client';

import type { CSSProperties } from 'react';
import { BACKGROUND_COLOR, BRAND_LIME, LOGO_ALT } from '@/constants/brand';

interface GlobalErrorProps {
  error: Error & { digest?: string };
}

/*
 * Last-resort boundary. It replaces the root layout, so it brings its own <html> and <body> (a Next.js requirement).
 * The layout, the global stylesheet, Tailwind and the web fonts may be exactly what failed, so this page uses none of
 * them: every style is inline, the font is the system font, and the logo is drawn with CSS (no image file that could
 * be missing). Colours come from src/constants/brand.ts. The real error text is never shown; only the short
 * reference code that Next.js gives, which matches the server log. Nothing is logged from here.
 */

const TEXT_COLOR = '#F4F6F2';
const MUTED_COLOR = 'rgba(244, 246, 242, 0.68)';

const pageStyle: CSSProperties = {
  margin: 0,
  minHeight: '100svh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '64px 24px',
  boxSizing: 'border-box',
  backgroundColor: BACKGROUND_COLOR,
  color: TEXT_COLOR,
  fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  WebkitFontSmoothing: 'antialiased',
};

const contentStyle: CSSProperties = {
  width: '100%',
  maxWidth: 512,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 32,
  textAlign: 'center',
};

const markStyle: CSSProperties = {
  width: 56,
  height: 56,
  borderRadius: 12,
  backgroundColor: BRAND_LIME,
  color: BACKGROUND_COLOR,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 32,
  fontWeight: 900,
  letterSpacing: '-0.04em',
  lineHeight: 1,
  userSelect: 'none',
};

const labelStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
  letterSpacing: '0.2em',
  textTransform: 'uppercase',
  color: BRAND_LIME,
};

const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: 'clamp(2rem, 5vw, 3.25rem)',
  fontWeight: 700,
  lineHeight: 1.1,
  letterSpacing: '-0.02em',
};

const textStyle: CSSProperties = {
  margin: 0,
  fontSize: 17,
  lineHeight: 1.55,
  color: MUTED_COLOR,
};

const referenceStyle: CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  color: MUTED_COLOR,
};

const buttonRowStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: 12,
};

const buttonBase: CSSProperties = {
  minHeight: 48,
  minWidth: 140,
  padding: '0 24px',
  borderRadius: 9999,
  fontSize: 16,
  fontWeight: 600,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const primaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: `2px solid ${BRAND_LIME}`,
  backgroundColor: BRAND_LIME,
  color: BACKGROUND_COLOR,
};

const secondaryButtonStyle: CSSProperties = {
  ...buttonBase,
  border: '2px solid rgba(244, 246, 242, 0.32)',
  backgroundColor: 'transparent',
  color: TEXT_COLOR,
};

/** Keyboard focus ring. An inline style cannot target :focus-visible, so this one small rule is added. */
const FOCUS_CSS = `.gymora-ge-button:focus-visible{outline:3px solid ${BRAND_LIME};outline-offset:3px}`;

export default function GlobalError({ error }: GlobalErrorProps) {
  return (
    <html lang="en" dir="ltr" style={{ colorScheme: 'dark', backgroundColor: BACKGROUND_COLOR }}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>Something went wrong</title>
        <style>{FOCUS_CSS}</style>
      </head>
      <body style={pageStyle}>
        <main style={contentStyle}>
          <div role="img" aria-label={LOGO_ALT} style={markStyle}>
            TG
          </div>

          <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={labelStyle}>Something went wrong</p>
            <h1 style={headingStyle}>The app could not load</h1>
            <p style={textStyle}>
              Your data is safe. Reload the page to try again. If the problem stays, tell the gym team.
            </p>
            {error.digest ? <p style={referenceStyle}>Reference: {error.digest}</p> : null}
          </div>

          <div style={buttonRowStyle}>
            <button suppressHydrationWarning type="button" className="gymora-ge-button" style={primaryButtonStyle} onClick={() => window.location.reload()}>
              Reload
            </button>
            <button suppressHydrationWarning type="button" className="gymora-ge-button" style={secondaryButtonStyle} onClick={() => window.location.assign('/')}>
              Back to home
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
