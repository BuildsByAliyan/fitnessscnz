/*
 * The public address of the website. One place for the sitemap, robots.txt, canonical links, share images and
 * structured data, so they can never disagree.
 *
 * Order: NEXT_PUBLIC_SITE_URL (the website address, when it differs), then NEXT_PUBLIC_APP_URL, then the
 * production address Vercel provides, then localhost for local work. Empty values are skipped.
 */

const LOCAL_ORIGIN = 'http://localhost:3000';

function parseOrigin(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).origin;
  } catch {
    return null;
  }
}

/** Address without a trailing slash, for example "https://fitnessscnz.vercel.app". */
export function getSiteOrigin(): string {
  return (
    parseOrigin(process.env.NEXT_PUBLIC_SITE_URL) ??
    parseOrigin(process.env.NEXT_PUBLIC_APP_URL) ??
    parseOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL) ??
    LOCAL_ORIGIN
  );
}

/** The same address as a URL object, for Next.js `metadataBase`. */
export function getSiteUrl(): URL {
  return new URL(getSiteOrigin());
}
