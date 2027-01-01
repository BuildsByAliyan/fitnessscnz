import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The thank-you page is only for people who just applied, so search engines must skip it. */
export const metadata: Metadata = {
  title: 'Thank you',
  robots: { index: false, follow: false },
};

export default function ThankYouLayout({ children }: { children: ReactNode }) {
  return children;
}
