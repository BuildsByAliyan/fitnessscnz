import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { IMAGES } from '@/constants/images';

/*
 * Share image for links on WhatsApp, Facebook and Google. The design is the static file from phase 11
 * (public/images/seo/og-share-1200x630.jpg), so there is one design only: replace that file and this route
 * follows. The values below must stay plain literals because Next.js reads them without running the file.
 */
export const alt = 'Fitness SCNZ - Open 24 hours, Shah Faisal Town, Karachi';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/jpeg';

export default async function OpengraphImage(): Promise<Response> {
  const file = await readFile(path.join(process.cwd(), 'public', IMAGES.seo.share.src));
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  });
}
