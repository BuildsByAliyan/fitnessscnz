import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { GYM_HOURS_TEXT, GYM_PRICING } from '@/constants/config';
import { IMAGES } from '@/constants/images';
import { formatPKR } from '@/lib/utils';

const TITLE = 'Join Fitness SCNZ';
const DESCRIPTION = `Apply online for Fitness SCNZ in Shah Faisal Town, Karachi. Open 24 hours. ${formatPKR(GYM_PRICING.firstPayment)} to join (admission + first month), then ${formatPKR(GYM_PRICING.monthlyFee)} per month.`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: ['gym admission Karachi', 'join gym Shah Faisal Town', '24 hour gym Karachi', 'Fitness SCNZ'],
  alternates: { canonical: '/admission' },
  openGraph: {
    type: 'website',
    url: '/admission',
    title: TITLE,
    description: DESCRIPTION,
    siteName: 'Fitness SCNZ',
    images: [{ url: IMAGES.seo.share.src, width: 1200, height: 630, alt: IMAGES.seo.share.alt }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [IMAGES.seo.share.src],
  },
};

/** Gives the client-side admission page its own metadata (a client page cannot export it). */
export default function AdmissionLayout({ children }: { children: ReactNode }) {
  return children;
}
