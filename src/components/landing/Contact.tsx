'use client';

import { GYM_PHONE_DISPLAY, GYM_WHATSAPP_NUMBER, SOCIAL_INSTAGRAM_HANDLE, SOCIAL_INSTAGRAM_URL } from '@/constants/brand';
import { useState, type FormEvent, type ReactNode, type SVGProps } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, Clock, MapPin, MessageCircle, Navigation, Phone, Send, User } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { GYM_CLOSED_DAYS, GYM_OPEN_24H, GYM_SESSIONS } from '@/constants/config';
import { t } from '@/constants/translations';
import { buildTelLink, buildWhatsAppLink, cn, formatTime12h, normalizePkPhone } from '@/lib/utils';
import type { Gym } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

/** Gym fields the contact section reads. A full Gym row fits this shape. */
export type ContactGym = Partial<
  Pick<Gym, 'slug' | 'name' | 'phone' | 'whatsapp' | 'address' | 'city' | 'facebook_url' | 'map_url'>
>;

export interface ContactProps {
  /** The gym shown on the page. Fitness SCNZ defaults apply to anything that is missing. */
  gym?: ContactGym | null;
  className?: string;
}

type SubmitStatus = 'idle' | 'sending' | 'sent' | 'error';
type FieldName = 'name' | 'phone' | 'message';
type FieldErrors = Partial<Record<FieldName, string>>;

/* ------------------------------ Constants ------------------------------ */

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const DEFAULT_GYM_NAME = 'Fitness SCNZ';
const DEFAULT_ADDRESS = 'V4GP+JXC, Block 5, Shah Faisal Colony, Shah Faisal Town, Karachi';
const DEFAULT_SLUG = process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';

const inquirySchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().refine((value) => normalizePkPhone(value) !== null),
  message: z.string().trim().min(5).max(500),
});

/** Labels that have no dictionary key. */
const COPY = {
  intro: 'Call, message or walk in. We reply fast and we are open 24 hours, every day.',
  workingDays: 'Mon - Sat',
  closedDay: 'Sunday',
  closed: 'Closed',
  nextDay: 'ends after midnight',
  formTitle: 'Send us a message',
  formHint: 'Questions about plans or joining? We will call you back.',
  name: 'Your name',
  phone: 'Phone number',
  message: 'Your message',
  send: 'Send message',
  sending: 'Sending...',
  sentTitle: 'Message sent',
  sentText: 'Thank you. Our team will call you back soon.',
  another: 'Send another message',
  failed: 'We could not send your message. Please try again, or contact us on WhatsApp.',
  viaWhatsApp: 'Send on WhatsApp instead',
  mapHint: 'Open in Google Maps',
  waGreeting: 'Hello {gym}, I have a question.',
} as const;

const FIELD_MESSAGES: Readonly<Record<FieldName, string>> = {
  name: 'Enter your name',
  phone: 'Enter a valid Pakistani phone number',
  message: 'Write at least 5 characters',
};

/* ------------------------------ Icons ------------------------------ */

/** lucide-react has no brand icons, so the Facebook mark is drawn here. */
function FacebookIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.6V21h3.1Z" />
    </svg>
  );
}

/** lucide-react has no brand icons, so the Instagram mark is drawn here. */
function InstagramIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

/* ------------------------------ Info tile ------------------------------ */

interface InfoTileProps {
  icon: ReactNode;
  label: string;
  children: ReactNode;
  className?: string;
}

function InfoTile({ icon, label, children, className }: InfoTileProps) {
  return (
    <div className={cn('bento flex flex-col gap-4 p-5 sm:p-6', className)}>
      <span
        aria-hidden="true"
        className="flex size-11 items-center justify-center rounded-full bg-near-black text-accent"
      >
        {icon}
      </span>
      <div className="flex flex-col gap-1.5">
        <h3 className="text-sm font-medium text-muted-gray">{label}</h3>
        <div className="text-base font-medium leading-snug text-white">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------ Map block ------------------------------ */

/** A drawn street map with a pin. It links to the real map, so no third-party script loads on the page. */
function MapBlock({ title, href, hint, cta }: { title: string; href: string; hint: string; cta: string }) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="relative min-h-[16rem] overflow-hidden rounded-card bg-tile">
      <svg
        role="img"
        aria-label={title}
        viewBox="0 0 400 260"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
      >
        <rect width="400" height="260" fill="rgb(var(--tile))" />
        <g stroke="rgb(var(--border) / 0.55)" strokeWidth="1" fill="none">
          <path d="M0 40H400M0 100H400M0 160H400M0 220H400" />
          <path d="M60 0V260M140 0V260M220 0V260M300 0V260M370 0V260" />
        </g>
        <g stroke="rgb(var(--border) / 0.9)" strokeWidth="9" strokeLinecap="round" fill="none">
          <path d="M-10 190L130 150L250 120L410 60" />
          <path d="M220 -10V270" />
        </g>
        <g fill="rgb(var(--surface))" opacity="0.9">
          <rect x="70" y="50" width="52" height="38" rx="6" />
          <rect x="236" y="168" width="64" height="44" rx="6" />
          <rect x="316" y="136" width="44" height="30" rx="6" />
          <rect x="24" y="196" width="48" height="36" rx="6" />
        </g>
      </svg>

      <div className="pointer-events-none absolute left-1/2 top-[40%] size-12 -translate-x-1/2 -translate-y-1/2">
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-accent/30"
          initial={false}
          animate={reduceMotion ? undefined : { scale: [1, 2.4], opacity: [0.6, 0] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut' }}
        />
        <span className="relative flex size-12 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_0_36px_-6px_rgb(var(--accent)/0.8)]">
          <MapPin aria-hidden="true" strokeWidth={2.25} className="size-6" />
        </span>
      </div>

      <div className="absolute inset-x-3 bottom-3 flex flex-col gap-3 rounded-card border border-white/15 bg-near-black/80 p-4 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
        <span className="text-sm text-muted-gray">{hint}</span>
        <Button
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          variant="white"
          size="sm"
          icon={<Navigation aria-hidden="true" className="size-4" />}
        >
          {cta}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------ Message form ------------------------------ */

interface MessageFormProps {
  gymSlug: string;
  whatsappHref: string | null;
}

function MessageForm({ gymSlug, whatsappHref }: MessageFormProps) {
  const reduceMotion = useReducedMotion();
  const copy = COPY;

  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [trap, setTrap] = useState<string>('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<SubmitStatus>('idle');

  const clearError = (field: FieldName): void => {
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (status === 'sending') return;

    const parsed = inquirySchema.safeParse({ name, phone, message });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'name' || field === 'phone' || field === 'message') next[field] = FIELD_MESSAGES[field];
      }
      setErrors(next);
      return;
    }

    setErrors({});
    setStatus('sending');
    try {
      const response = await fetch('/api/admissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'inquiry',
          gym_slug: gymSlug,
          name: parsed.data.name,
          phone: parsed.data.phone,
          message: parsed.data.message,
          website: trap,
        }),
      });
      setStatus(response.ok ? 'sent' : 'error');
    } catch {
      setStatus('error');
    }
  };

  const reset = (): void => {
    setName('');
    setPhone('');
    setMessage('');
    setTrap('');
    setErrors({});
    setStatus('idle');
  };

  return (
    <div className="flex flex-col gap-6 rounded-card bg-tile p-5 sm:p-8">
      <AnimatePresence mode="wait" initial={false}>
        {status === 'sent' ? (
          <motion.div
            key="sent"
            role="status"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
            animate={{ opacity: 1, y: 0, transition: { duration: reduceMotion ? 0 : 0.5, ease: EASE } }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            className="flex min-h-[22rem] flex-col items-center justify-center gap-5 text-center"
          >
            <motion.span
              initial={{ scale: reduceMotion ? 1 : 0.4 }}
              animate={{ scale: 1, transition: { type: 'spring', stiffness: 260, damping: 16 } }}
              className="flex size-16 items-center justify-center rounded-full bg-accent text-accent-ink"
            >
              <Check aria-hidden="true" strokeWidth={3} className="size-8" />
            </motion.span>
            <div className="flex flex-col gap-2">
              <h3 className="text-2xl font-semibold tracking-display text-white">{copy.sentTitle}</h3>
              <p className="max-w-sm text-muted-gray">{copy.sentText}</p>
            </div>
            <Button variant="secondary" size="md" arrow={false} onClick={reset}>
              {copy.another}
            </Button>
          </motion.div>
        ) : (
          <motion.form
            key="form"
            noValidate
            onSubmit={handleSubmit}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: reduceMotion ? 0 : 0.3 } }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            className="flex flex-col gap-5"
            aria-label={copy.formTitle}
          >
            <div className="flex flex-col gap-2">
              <h3 className="text-2xl font-semibold tracking-display text-white">{copy.formTitle}</h3>
              <p className="text-sm text-muted-gray">{copy.formHint}</p>
            </div>

            <Input
              name="name"
              label={copy.name}
              autoComplete="name"
              required
              leftIcon={<User aria-hidden="true" className="size-5" />}
              value={name}
              error={errors.name}
              onChange={(event) => {
                setName(event.target.value);
                clearError('name');
              }}
            />
            <Input
              name="phone"
              label={copy.phone}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              leftIcon={<Phone aria-hidden="true" className="size-5" />}
              value={phone}
              error={errors.phone}
              onChange={(event) => {
                setPhone(event.target.value);
                clearError('phone');
              }}
            />
            <Textarea
              name="message"
              label={copy.message}
              rows={4}
              maxLength={500}
              required
              leftIcon={<MessageCircle aria-hidden="true" className="size-5" />}
              value={message}
              error={errors.message}
              onChange={(event) => {
                setMessage(event.target.value);
                clearError('message');
              }}
            />

            {/* Honeypot: people never see or fill this, robots do. */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label>
                Website
                <input suppressHydrationWarning
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={trap}
                  onChange={(event) => setTrap(event.target.value)}
                />
              </label>
            </div>

            {status === 'error' ? (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-input border border-danger/40 bg-danger/10 p-4 text-sm text-white"
              >
                <p>{copy.failed}</p>
                {whatsappHref ? (
                  <Button
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="secondary"
                    size="sm"
                    icon={<MessageCircle aria-hidden="true" className="size-4" />}
                    className="self-start"
                  >
                    {copy.viaWhatsApp}
                  </Button>
                ) : null}
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={status === 'sending'}
              fullWidth
              icon={<Send aria-hidden="true" className="size-4" />}
            >
              {status === 'sending' ? copy.sending : copy.send}
            </Button>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------ Opening hours ------------------------------ */

/** Both sessions and the closed day, all read from GYM_SESSIONS so the times are typed in one place only. */
function OpeningHours() {
  return (
    <div className="flex flex-col gap-3">
      {GYM_OPEN_24H ? null : <p className="text-sm font-normal text-muted-gray">{COPY.workingDays}</p>}
      <ul className="flex flex-col gap-2">
        {GYM_OPEN_24H ? (
          <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-sm font-normal text-muted-gray">Every day</span>
            <span className="font-mono">Open 24 hours</span>
          </li>
        ) : null}
        {(GYM_OPEN_24H ? [] : GYM_SESSIONS).map((session) => (
          <li key={session.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-sm font-normal text-muted-gray">{session.label}</span>
            <span className="font-mono">
              {formatTime12h(session.start)} - {formatTime12h(session.end)}
              {session.crossesMidnight ? (
                <span className="ms-2 font-sans text-xs font-normal text-muted-gray">({COPY.nextDay})</span>
              ) : null}
            </span>
          </li>
        ))}
        {GYM_CLOSED_DAYS.map((day) => (
          <li
            key={day}
            className="flex items-baseline justify-between gap-4 border-t border-white/10 pt-2 text-sm font-normal text-muted-gray"
          >
            <span>{COPY.closedDay}</span>
            <span>{COPY.closed}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------ Contact ------------------------------ */

/** Phone and WhatsApp buttons, address, opening hours, map block with directions, Facebook link and a message form. */
export function Contact({ gym, className }: ContactProps) {
  const reduceMotion = useReducedMotion();

  const gymName = gym?.name?.trim() || DEFAULT_GYM_NAME;
  const address = gym?.address?.trim() || DEFAULT_ADDRESS;
  const slug = gym?.slug?.trim() || DEFAULT_SLUG;
  // The database row is the first choice; the website keeps the gym's number as a fallback.
  const phoneText = gym?.phone?.trim() || GYM_PHONE_DISPLAY;
  const callNumber = gym?.phone || gym?.whatsapp || GYM_PHONE_DISPLAY;
  const chatNumber = gym?.whatsapp || gym?.phone || GYM_WHATSAPP_NUMBER;

  const telHref = buildTelLink(callNumber);
  const whatsappHref = buildWhatsAppLink(chatNumber, COPY.waGreeting.replace('{gym}', gymName));
  const directionsHref =
    gym?.map_url?.trim() || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${gymName} ${address}`)}`;
  const facebookHref = gym?.facebook_url?.trim() || null;

  const reveal = {
    initial: { opacity: 0, y: reduceMotion ? 0 : 28 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.15 },
    transition: { duration: reduceMotion ? 0 : 0.7, ease: EASE },
  } as const;

  return (
    <section
      id="contact"
      aria-labelledby="contact-title"
      className={cn('scroll-mt-24 bg-white px-2 pb-2 sm:px-3 sm:pb-3', className)}
    >
      <div className="surface-dark rounded-4xl bg-soft-black p-3 text-white sm:p-4 lg:p-6">
        <div className="mx-auto max-w-content">
          <header className="flex flex-col gap-6 px-2 pb-8 pt-4 sm:px-4 sm:pb-10 sm:pt-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-col items-start gap-5">
              <span className="pill-label text-white">{t('site.contact.label')}</span>
              <h2
                id="contact-title"
                className="max-w-3xl text-[clamp(2rem,4vw,3.5rem)] font-semibold leading-[1.05] tracking-display text-balance text-white"
              >
                {t('site.contact.title')}
              </h2>
              <p className="max-w-xl text-muted-gray">{COPY.intro}</p>
            </div>

            {telHref || whatsappHref ? (
              <div className="flex flex-col gap-3 sm:flex-row">
                {telHref ? (
                  <Button
                    href={telHref}
                    variant="primary"
                    size="lg"
                    aria-label={`${t('site.contact.callNow')}${phoneText ? ` ${phoneText}` : ''}`}
                  >
                    {t('site.contact.callNow')}
                  </Button>
                ) : null}
                {whatsappHref ? (
                  <Button
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="secondary"
                    size="lg"
                    icon={<MessageCircle aria-hidden="true" className="size-5" />}
                  >
                    {t('site.contact.chatNow')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </header>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <motion.div {...reveal} className="flex flex-col gap-3">
              {/* Tiles without data are not rendered, so the grid never shows an empty box. */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {phoneText ? (
                  <InfoTile icon={<Phone className="size-5" />} label={t('site.contact.phone')}>
                    {telHref ? (
                      <a href={telHref} className="font-mono underline-offset-4 hover:text-accent hover:underline">
                        {phoneText}
                      </a>
                    ) : (
                      <span className="font-mono">{phoneText}</span>
                    )}
                  </InfoTile>
                ) : null}

                {whatsappHref ? (
                  <InfoTile icon={<MessageCircle className="size-5" />} label={t('site.contact.whatsapp')}>
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline-offset-4 hover:text-accent hover:underline"
                    >
                      {t('site.contact.chatNow')}
                    </a>
                  </InfoTile>
                ) : null}

                <InfoTile icon={<InstagramIcon className="size-5" />} label="Instagram">
                  <a
                    href={SOCIAL_INSTAGRAM_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline-offset-4 hover:text-accent hover:underline"
                  >
                    @{SOCIAL_INSTAGRAM_HANDLE}
                  </a>
                </InfoTile>

                {facebookHref ? (
                  <InfoTile icon={<FacebookIcon className="size-5" />} label={t('site.contact.facebook')}>
                    <a
                      href={facebookHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline-offset-4 hover:text-accent hover:underline"
                    >
                      {gymName}
                    </a>
                  </InfoTile>
                ) : null}

                <InfoTile icon={<Clock className="size-5" />} label={t('site.contact.hours')} className="sm:col-span-2">
                  <OpeningHours />
                </InfoTile>

                <InfoTile icon={<MapPin className="size-5" />} label={t('site.contact.address')} className="sm:col-span-2">
                  <address className="not-italic">{address}</address>
                </InfoTile>
              </div>

              <MapBlock title={t('site.contact.mapTitle')} href={directionsHref} hint={COPY.mapHint} cta={t('site.contact.directions')} />
            </motion.div>

            <motion.div {...reveal} transition={{ ...reveal.transition, delay: reduceMotion ? 0 : 0.1 }}>
              <MessageForm gymSlug={slug} whatsappHref={whatsappHref} />
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default Contact;
