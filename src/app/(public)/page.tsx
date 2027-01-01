import { cache } from 'react';
import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { Button } from '@/components/ui/Button';
import { About } from '@/components/landing/About';
import { Hero } from '@/components/landing/Hero';
import type { KarateBatchInfo } from '@/components/landing/KaratePrograms';
import type { PublicPackage } from '@/components/landing/Pricing';
import type { TimingBatch } from '@/components/landing/Timings';
import type { PublicTrainer } from '@/components/landing/Trainers';
import { BATCH_AUDIENCES, FEATURES, GYM_OPEN_24H, GYM_SESSIONS, GYM_WORKING_DAYS, MEMBER_TYPES, WEEKDAYS } from '@/constants/config';
import { SOCIAL_INSTAGRAM_URL } from '@/constants/brand';
import { IMAGES } from '@/constants/images';
import { t } from '@/constants/translations';
import { getSiteOrigin } from '@/lib/site';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { BatchAudience, Gym, MemberType, Weekday } from '@/types/member';

/* ------------------------------ Lazy sections ------------------------------ */

/*
 * Everything below the hero and the About section is split into its own client chunk, so the first screen
 * loads less JavaScript. The HTML of each section is still rendered on the server, so search engines read it.
 */
const Services = dynamic(() => import('@/components/landing/Services').then((m) => m.Services));
const Machines = dynamic(() => import('@/components/landing/Machines').then((m) => m.Machines));
const KaratePrograms = dynamic(() => import('@/components/landing/KaratePrograms').then((m) => m.KaratePrograms));
const Timings = dynamic(() => import('@/components/landing/Timings').then((m) => m.Timings));
const Pricing = dynamic(() => import('@/components/landing/Pricing').then((m) => m.Pricing));
const Trainers = dynamic(() => import('@/components/landing/Trainers').then((m) => m.Trainers));
const Gallery = dynamic(() => import('@/components/landing/Gallery').then((m) => m.Gallery));
const Contact = dynamic(() => import('@/components/landing/Contact').then((m) => m.Contact));

/* ------------------------------ Types ------------------------------ */

/** Columns of the public view v_public_gyms. */
type PublicGym = Pick<
  Gym,
  'id' | 'slug' | 'name' | 'tagline' | 'logo_url' | 'accent_color' | 'phone' | 'whatsapp' | 'address' | 'city' | 'facebook_url' | 'map_url' | 'timezone'
>;

interface PackageRow {
  id: string;
  name: string;
  type: string;
  duration_months: number;
  price: number;
  admission_fee: number | null;
  features: string[] | null;
  sort_order: number | null;
}

interface BatchRow {
  id: string;
  name: string;
  type: string;
  audience: string;
  days: string[] | null;
  start_time: string;
  end_time: string;
  coach_name: string | null;
}

interface TrainerRow {
  id: string;
  full_name: string;
  photo_url: string | null;
}

interface LandingData {
  gym: PublicGym | null;
  packages: PublicPackage[];
  timingBatches: TimingBatch[];
  karateBatches: KarateBatchInfo[];
  karateCoachName: string | null;
  trainers: PublicTrainer[];
}

/* ------------------------------ Constants ------------------------------ */

const GYM_SLUG = process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';
const DEFAULT_GYM_NAME = 'Fitness SCNZ';
const DEFAULT_CITY = 'Karachi';
const DEFAULT_ADDRESS = 'V4GP+JXC, Block 5, Shah Faisal Colony, Shah Faisal Town, Karachi';

const GYM_COLUMNS =
  'id, slug, name, tagline, logo_url, accent_color, phone, whatsapp, address, city, facebook_url, map_url, timezone';

const KEYWORDS: readonly string[] = [
  'gym in Shah Faisal Town Karachi',
  'Fitness SCNZ',
  '24 hour gym Karachi',
  'fitness center Karachi',
  'gym Shah Faisal Colony',
  'gym with modern machines Karachi',
];

/** schema.org day names for the short day keys used in config. */
const SCHEMA_DAYS: Readonly<Record<(typeof GYM_WORKING_DAYS)[number], string>> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/* ------------------------------ Data ------------------------------ */

function isMemberType(value: string): value is MemberType {
  return (MEMBER_TYPES as readonly string[]).includes(value);
}

function toAudience(value: string): BatchAudience {
  return (BATCH_AUDIENCES as readonly string[]).includes(value) ? (value as BatchAudience) : 'mixed';
}

function toWeekdays(values: readonly string[] | null): Weekday[] {
  return (values ?? []).filter((day): day is Weekday => (WEEKDAYS as readonly string[]).includes(day));
}

/**
 * Reads everything the landing page shows from the public views of the gym. Any failure (missing
 * environment, no network, empty database) returns empty lists, and each section shows its own demo content.
 */
const loadLandingData = cache(async (): Promise<LandingData> => {
  const empty: LandingData = {
    gym: null,
    packages: [],
    timingBatches: [],
    karateBatches: [],
    karateCoachName: null,
    trainers: [],
  };

  try {
    const supabase = await createClient();
    const [gymResult, packageResult, batchResult, trainerResult] = await Promise.all([
      supabase.from('v_public_gyms').select(GYM_COLUMNS).eq('slug', GYM_SLUG).maybeSingle(),
      supabase
        .from('v_public_packages')
        .select('id, name, type, duration_months, price, admission_fee, features, sort_order')
        .eq('gym_slug', GYM_SLUG)
        .order('sort_order', { ascending: true }),
      supabase
        .from('v_public_batches')
        .select('id, name, type, audience, days, start_time, end_time, coach_name')
        .eq('gym_slug', GYM_SLUG)
        .order('start_time', { ascending: true }),
      supabase.from('v_public_trainers').select('id, full_name, photo_url').eq('gym_slug', GYM_SLUG),
    ]);

    const gym = (gymResult.data as PublicGym | null) ?? null;
    const packageRows = (packageResult.data ?? []) as PackageRow[];
    const batchRows = (batchResult.data ?? []) as BatchRow[];
    const trainerRows = (trainerResult.data ?? []) as TrainerRow[];

    const packages: PublicPackage[] = packageRows.flatMap((row) =>
      isMemberType(row.type)
        ? [
            {
              id: row.id,
              type: row.type,
              duration_months: row.duration_months,
              price: row.price,
              ...(typeof row.admission_fee === 'number' ? { admission_fee: row.admission_fee } : {}),
              features: Array.isArray(row.features) ? row.features : [],
              sort_order: row.sort_order ?? 0,
            },
          ]
        : [],
    );

    const timingBatches: TimingBatch[] = batchRows.flatMap((row) =>
      isMemberType(row.type)
        ? [
            {
              id: row.id,
              name: row.name,
              type: row.type,
              audience: toAudience(row.audience),
              days: toWeekdays(row.days),
              start_time: row.start_time,
              end_time: row.end_time,
            },
          ]
        : [],
    );

    const karateRows = batchRows.filter((row) => row.type === 'karate');
    const karateBatches: KarateBatchInfo[] = karateRows.map((row) => ({
      id: row.id,
      name: row.name,
      days: toWeekdays(row.days),
      start_time: row.start_time,
      end_time: row.end_time,
    }));

    const karateCoachNames = new Set(
      karateRows.map((row) => row.coach_name?.trim()).filter((name): name is string => Boolean(name)),
    );

    const trainers: PublicTrainer[] = trainerRows.map((row) => ({
      id: row.id,
      name: row.full_name,
      kind: karateCoachNames.has(row.full_name.trim()) ? 'karate' : 'gym',
      photo_url: row.photo_url,
    }));

    return {
      gym,
      packages,
      timingBatches,
      karateBatches,
      karateCoachName: [...karateCoachNames][0] ?? null,
      trainers,
    };
  } catch {
    return empty;
  }
});

/* ------------------------------ SEO ------------------------------ */

export async function generateMetadata(): Promise<Metadata> {
  const { gym } = await loadLandingData();
  const name = gym?.name?.trim() || DEFAULT_GYM_NAME;
  const city = gym?.city?.trim() || DEFAULT_CITY;
  // About 55 characters of title and 150 of description: what Google shows without cutting.
  const title = `${name} | 24 Hour Gym in Shah Faisal Town, ${city}`;
  const description = `Open 24 hours. Modern machines and equipment in Shah Faisal Town, ${city}. Join ${name} online.`;
  const share = IMAGES.seo.share;

  return {
    title: { absolute: title },
    description,
    keywords: [...KEYWORDS],
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      siteName: name,
      title,
      description,
      url: '/',
      locale: 'en_PK',
      images: [{ url: share.src, width: share.width, height: share.height, alt: share.alt }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: share.src, alt: share.alt }] },
  };
}

/** Opening hours for Google, built from the two gym sessions in config so the times are typed in one place only. */
function buildOpeningHours(): Record<string, unknown>[] {
  const days = GYM_WORKING_DAYS.map((day) => SCHEMA_DAYS[day]);
  if (GYM_OPEN_24H) {
    return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens: '00:00', closes: '23:59' }];
  }
  return GYM_SESSIONS.map((session) => ({
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: days,
    opens: session.start,
    closes: session.end,
  }));
}

/** JSON-LD for Google: a local gym (HealthClub is a LocalBusiness and a SportsActivityLocation) with address, phone, image and opening hours. */
function buildJsonLd(gym: PublicGym | null): string {
  const origin = getSiteOrigin();
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'HealthClub',
    '@id': `${origin}/#gym`,
    name: gym?.name?.trim() || DEFAULT_GYM_NAME,
    description:
      'Open 24 hours. Modern machines and equipment in Shah Faisal Town, Karachi.',
    url: origin,
    image: `${origin}${IMAGES.seo.share.src}`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: gym?.address?.trim() || DEFAULT_ADDRESS,
      addressLocality: gym?.city?.trim() || DEFAULT_CITY,
      addressRegion: 'Sindh',
      addressCountry: 'PK',
    },
    openingHoursSpecification: buildOpeningHours(),
  };
  if (gym?.phone?.trim()) data.telephone = gym.phone.trim();
  const sameAs = [SOCIAL_INSTAGRAM_URL, gym?.facebook_url?.trim()].filter((item): item is string => Boolean(item));
  if (sameAs.length > 0) data.sameAs = sameAs;
  if (gym?.map_url?.trim()) data.hasMap = gym.map_url.trim();

  // "<" is escaped so a stray "</script>" in a gym name can never end the tag.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/* ------------------------------ Admission strip ------------------------------ */

function AdmissionStrip({ className }: { className?: string }) {
  return (
    <section
      id="apply"
      aria-labelledby="apply-title"
      className={cn('bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}
    >
      <div className="mx-auto flex max-w-content flex-col gap-8 rounded-4xl bg-accent p-8 text-accent-ink sm:p-12 lg:flex-row lg:items-center lg:justify-between lg:p-16">
        <div className="flex max-w-2xl flex-col gap-4">
          <h2
            id="apply-title"
            className="text-[clamp(2rem,4.5vw,3.75rem)] font-semibold leading-[1.02] tracking-display text-balance"
          >
            {t('site.admissionStrip.title')}
          </h2>
          <p className="text-lg text-accent-ink/80">{t('site.admissionStrip.text')}</p>
        </div>

        <Button href="/admission" variant="secondary" size="lg" className="self-start lg:self-auto">
          {t('site.admissionStrip.button')}
        </Button>
      </div>
    </section>
  );
}

/* ------------------------------ Page ------------------------------ */

/** The public landing page. Branding, plans, timings and coaches are read from the gym's public views. */
export default async function LandingPage() {
  const data = await loadLandingData();
  const { gym } = data;

  const karateCoach = data.karateCoachName
    ? { name: data.karateCoachName, belt: null, photo_url: null }
    : null;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: buildJsonLd(gym) }} />

      <Navbar variant="public" gym={gym} />

      {/* Every section anchor keeps clear of the floating navbar. */}
      <main id="main" className="bg-white [&_section[id]]:scroll-mt-24">
        <Hero gym={gym} />
        <About gym={gym} />
        <Services gym={gym} />
        {FEATURES.photoSections ? <Machines /> : null}
        {FEATURES.karate ? (
          <KaratePrograms
            coach={karateCoach}
            batches={data.karateBatches.length > 0 ? data.karateBatches : null}
          />
        ) : null}
        {GYM_OPEN_24H ? null : <Timings batches={data.timingBatches.length > 0 ? data.timingBatches : null} />}
        <Pricing packages={data.packages.length > 0 ? data.packages : null} />
        {data.trainers.length > 0 ? <Trainers trainers={data.trainers} /> : null}
        {FEATURES.photoSections ? <Gallery /> : null}
        <AdmissionStrip />
        <Contact gym={gym} />
      </main>

      <Footer gym={gym} />
    </>
  );
}
