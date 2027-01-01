import type { MetadataRoute } from 'next';
import { getSiteOrigin } from '@/lib/site';

/**
 * Private areas. The dashboard routes live in a route group, so their URLs start directly with the
 * section name (for example /members). Everything else is public, so one Allow for "/" is enough: the
 * longer Disallow lines win over it (for example "/admissions", the owner's list of online applications,
 * is blocked while the public "/admission" form stays open).
 */
const PRIVATE_PATHS = [
  '/dashboard',
  '/login',
  '/thank-you',
  '/api/',
  '/admin',
  '/admissions',
  '/attendance',
  '/expenses',
  '/fees',
  '/karate',
  '/machines',
  '/members',
  '/notifications',
  '/reports',
  '/settings',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: PRIVATE_PATHS }],
    sitemap: `${getSiteOrigin()}/sitemap.xml`,
  };
}
