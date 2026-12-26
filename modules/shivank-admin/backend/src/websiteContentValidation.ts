import { z } from 'zod';
import { isSafeWebsiteHref } from './websitePolicy.js';

export { isSafeWebsiteHref };

const text = z.string().trim().min(1).max(2400);
const shortText = z.string().trim().min(1).max(240);
const imageRef = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine(
    (value) =>
      /^\/images\/campus\/[a-zA-Z0-9._-]+$/.test(value) ||
      /^\/api\/public\/website-media\/[a-f0-9]{24}$/i.test(value),
    'Choose an uploaded image or an existing campus image.',
  );

const allowedPortalPaths = new Set(['/erp', '/admin', '/student', '/parent', '/library', '/exam', '/finance']);

const href = z.string().trim().min(1).max(500).refine(isSafeWebsiteHref, 'Use a safe HTTPS, telephone, portal, or page-anchor link.');
const identified = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ id: z.string().trim().min(1).max(80), ...shape }).strict();

const uniqueItems = <T extends { id: string }>(schema: z.ZodType<T>, max = 300) =>
  z
    .array(schema)
    .max(max)
    .superRefine((items, ctx) => {
      const ids = new Set<string>();
      items.forEach((item, index) => {
        if (ids.has(item.id)) {
          ctx.addIssue({ code: 'custom', path: [index, 'id'], message: 'IDs must be unique.' });
        }
        ids.add(item.id);
      });
    });

const admissionStep = identified({
  step: shortText,
  title: shortText,
  timeline: shortText,
  description: text,
  checklist: z.array(shortText).max(12),
}).strict();
const link = z.object({ label: shortText, href, external: z.boolean().optional() }).strict();
const notice = identified({ title: shortText, category: shortText, session: shortText, summary: text }).strict();
const event = identified({ title: shortText, tag: shortText, dateLabel: shortText, summary: text, image: imageRef.optional() }).strict();
const program = identified({
  level: shortText,
  title: shortText,
  badge: shortText,
  affiliation: shortText,
  description: text,
  highlights: z.array(shortText).max(12),
}).strict();
const facility = identified({
  title: shortText,
  category: z.enum(['campus', 'academic', 'labs', 'life']),
  categoryLabel: shortText,
  image: imageRef,
  caption: text,
  highlights: z.array(shortText).max(12),
}).strict();
const portalEntry = identified({
  title: shortText,
  roleLabel: shortText,
  href: z.string().refine((value) => allowedPortalPaths.has(value), 'Portal destination must be an approved ERP route.'),
  description: text,
}).strict();
const testimonial = identified({
  name: shortText,
  program: shortText,
  quote: text,
  initials: z.string().trim().min(1).max(4),
}).strict();

export const websiteContentSchema = z
  .object({
    identity: z
      .object({
        shortName: shortText,
        fullName: shortText,
        universeName: shortText,
        accreditationLine: text,
        recognitionLine: text,
        sisterInstitution: shortText,
        welcomeEyebrow: shortText,
        welcomeHeading: shortText,
        welcomeCopy: text,
        address: text,
        generalPhone: shortText,
        admissionPhone: shortText,
        adminIgnouPhone: shortText,
        officialDomain: z.string().url().refine((v) => v.startsWith('https://'), 'Use HTTPS.'),
        mapUrl: href,
        logoSrc: imageRef,
      })
      .strict(),
    header: z
      .object({
        utilityLinks: z.array(link).max(30),
        navigation: z.array(link).max(30),
        announcementTicker: z.array(shortText).max(30),
        badges: z
          .array(identified({ eyebrow: shortText, value: shortText, target: z.string().max(100).optional() }).strict())
          .max(12),
        portalShortcuts: z
          .array(z.object({ label: shortText, href: z.string().refine((v) => allowedPortalPaths.has(v)) }).strict())
          .max(10),
      })
      .strict(),
    hero: z
      .object({
        eyebrow: shortText,
        title: shortText,
        lead: text,
        admissionCta: shortText,
        erpCta: shortText,
        exploreCta: shortText,
        slides: z.array(identified({ label: shortText, title: shortText, subtitle: shortText, image: imageRef }).strict()).min(1).max(20),
        metrics: z.array(z.object({ label: shortText, value: shortText, note: text }).strict()).max(12),
      })
      .strict(),
    about: z
      .object({
        eyebrow: shortText,
        title: shortText,
        copy: text,
        details: text,
        image: imageRef,
        pillars: uniqueItems(z.object({ id: z.string().min(1).max(80), kicker: shortText, title: shortText, copy: text }).strict(), 20),
      })
      .strict(),
    notices: z
      .object({
        eyebrow: shortText,
        title: shortText,
        noticesTitle: shortText,
        eventsTitle: shortText,
        notices: uniqueItems(notice, 500),
        events: uniqueItems(event, 300),
        quickResources: z
          .array(identified({ title: shortText, subtitle: shortText, href, icon: z.enum(['download', 'academics']) }).strict())
          .max(20),
      })
      .strict(),
    admissions: z
      .object({
        eyebrow: shortText,
        title: shortText,
        ctaLabel: shortText,
        steps: uniqueItems(admissionStep, 20),
      })
      .strict(),
    academics: z
      .object({
        eyebrow: shortText,
        title: shortText,
        admissionCta: shortText,
        tracks: uniqueItems(program, 100),
      })
      .strict(),
    campus: z
      .object({
        eyebrow: shortText,
        title: shortText,
        filters: z.array(identified({ label: shortText }).strict()).max(20),
        facilities: uniqueItems(facility, 200),
      })
      .strict(),
    portals: z
      .object({
        eyebrow: shortText,
        title: shortText,
        signInCta: shortText,
        entries: uniqueItems(portalEntry, 20),
      })
      .strict(),
    testimonials: z
      .object({
        eyebrow: shortText,
        title: shortText,
        entries: uniqueItems(testimonial, 200),
      })
      .strict(),
    footer: z
      .object({
        contactTitle: shortText,
        quickLinksTitle: shortText,
        usefulLinksTitle: shortText,
        admissionLabel: shortText,
        adminLabel: shortText,
        generalLabel: shortText,
        quickLinks: z.array(link).max(100),
        usefulLinks: z.array(link).max(100),
        copyright: text,
      })
      .strict(),
    inquiry: z
      .object({
        title: shortText,
        nameLabel: shortText,
        namePlaceholder: shortText,
        phoneLabel: shortText,
        phonePlaceholder: shortText,
        programLabel: shortText,
        programOptions: z.array(shortText).min(1).max(30),
        submitLabel: shortText,
        cancelLabel: shortText,
        successTitle: shortText,
        successPrefix: text,
        successSuffix: z.string().max(120),
        doneLabel: shortText,
      })
      .strict(),
    layout: z
      .array(
        z
          .object({
            id: z.enum(['hero', 'about', 'notices', 'admissions', 'academics', 'campus', 'portals', 'testimonials']),
            visible: z.boolean(),
            order: z.number().int().min(1).max(100),
          })
          .strict(),
      )
      .length(8)
      .superRefine((items, ctx) => {
        if (new Set(items.map((item) => item.id)).size !== 8 || new Set(items.map((item) => item.order)).size !== 8) {
          ctx.addIssue({ code: 'custom', message: 'Every website section must have a unique ID and display order.' });
        }
      }),
    copy: z.record(z.string().trim().min(1).max(80), z.string().max(500)),
  })
  .strict();

export const websiteSectionSchemas = {
  identity: websiteContentSchema.shape.identity,
  header: websiteContentSchema.shape.header,
  hero: websiteContentSchema.shape.hero,
  about: websiteContentSchema.shape.about,
  notices: websiteContentSchema.shape.notices,
  admissions: websiteContentSchema.shape.admissions,
  academics: websiteContentSchema.shape.academics,
  campus: websiteContentSchema.shape.campus,
  portals: websiteContentSchema.shape.portals,
  testimonials: websiteContentSchema.shape.testimonials,
  footer: websiteContentSchema.shape.footer,
  inquiry: websiteContentSchema.shape.inquiry,
  layout: websiteContentSchema.shape.layout,
  copy: websiteContentSchema.shape.copy,
};
