import type { MetadataRoute } from 'next';
import { getSiteOrigin } from '@/lib/site';

/** Set once when the site is built, so lastModified changes with every deploy and never with every request. */
const BUILD_TIME = new Date();

/** Only public pages belong here. Login, thank-you and the whole dashboard stay out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getSiteOrigin();
  return [
    { url: `${origin}/`, lastModified: BUILD_TIME, changeFrequency: 'weekly', priority: 1 },
    { url: `${origin}/admission`, lastModified: BUILD_TIME, changeFrequency: 'monthly', priority: 0.8 },
  ];
}
