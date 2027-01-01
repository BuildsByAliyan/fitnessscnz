import { PwaManager } from '@/components/layout/PwaManager';
import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { Toaster } from 'sonner';
import { THEME_COLOR } from '@/constants/brand';
import { getSiteUrl } from '@/lib/site';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

type Theme = 'dark' | 'light';

// The theme toggle writes this cookie, so the server renders the correct theme class with no flash.
const THEME_COOKIE = 'gymora_theme';

const description =
  'Gymora is a smart gym management system with QR attendance, fees tracking, member cards and a live profit dashboard.';

export const metadata: Metadata = {
  metadataBase: getSiteUrl(),
  applicationName: 'Gymora',
  title: {
    default: 'Gymora - Smart Gym Management System',
    template: '%s | Gymora',
  },
  description,
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/favicon-16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'Gymora',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: { telephone: false },
  openGraph: {
    type: 'website',
    siteName: 'Gymora',
    title: 'Gymora - Smart Gym Management System',
    description,
    locale: 'en_PK',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: THEME_COLOR,
  colorScheme: 'dark light',
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const theme: Theme = cookieStore.get(THEME_COOKIE)?.value === 'light' ? 'light' : 'dark';

  const htmlClass = [theme, inter.variable, jetbrainsMono.variable].join(' ');

  return (
    <html lang="en" dir="ltr" className={htmlClass} suppressHydrationWarning>
      <body className="min-h-dvh bg-bg font-sans text-text antialiased">
        <PwaManager />
        {children}
        <Toaster position="top-center" theme={theme} closeButton duration={4000} />
      </body>
    </html>
  );
}
