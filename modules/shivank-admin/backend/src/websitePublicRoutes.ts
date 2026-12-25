import { Router, type RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AdmissionInquiry } from '../../database/models/AdmissionInquiry.js';
import { WebsiteContentModel } from '../../database/models/WebsiteContent.js';
import { getWebsiteMediaBucket } from './websiteMedia.js';

const inquirySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().regex(/^\+?[0-9(). -]{7,24}$/),
    programme: z.string().trim().min(1).max(160),
    company: z.string().max(0).optional().default(''),
  })
  .strict();

const WEBSITE_CONTENT_CACHE_TTL_MS = 60_000;
let cachedWebsiteContent: { payload: unknown; expiresAt: number } | null = null;
let refreshingWebsiteContent: Promise<unknown | null> | null = null;

/**
 * Purpose: Clear the in-memory public website content cache immediately after an admin CMS update.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Resets cachedWebsiteContent to null so the next public read fetches fresh MongoDB state.
 */
export function invalidateWebsiteContentCache(): void {
  cachedWebsiteContent = null;
}

/**
 * Purpose: Refresh the cached public website content from MongoDB with single-flight deduplication to prevent cache stampedes.
 * Inputs: None.
 * Outputs: Latest website content object or null if uninitialized.
 * Side Effects: Queries WebsiteContentModel and updates cachedWebsiteContent.
 */
function refreshWebsiteContent(): Promise<unknown | null> {
  if (!refreshingWebsiteContent) {
    refreshingWebsiteContent = WebsiteContentModel.findOne({ key: 'public-site' })
      .lean()
      .then((record) => {
        if (!record) return null;
        cachedWebsiteContent = {
          payload: record.content,
          expiresAt: Date.now() + WEBSITE_CONTENT_CACHE_TTL_MS,
        };
        return record.content;
      })
      .finally(() => {
        refreshingWebsiteContent = null;
      });
  }
  return refreshingWebsiteContent;
}

/**
 * Purpose: Construct the public website CMS router with caller-supplied rate limiting middleware from apps/api.
 * Inputs: Express RequestHandler middleware enforcing rate limits on admission inquiry submissions.
 * Outputs: Configured Express Router handling /website-content, /admission-inquiries, and /website-media/:id.
 * Side Effects: Registers GET/POST handlers querying WebsiteContent, AdmissionInquiry, and GridFS websiteMedia with stale-while-revalidate caching.
 */
export function createWebsitePublicRouter(inquiryLimiter: RequestHandler): Router {
  const router = Router();

  router.get('/website-content', async (_req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      if (cachedWebsiteContent) {
        if (cachedWebsiteContent.expiresAt <= Date.now()) {
          void refreshWebsiteContent().catch(() => undefined);
        }
        res.json({ data: cachedWebsiteContent.payload });
        return;
      }
      const content = await refreshWebsiteContent();
      if (!content) {
        res.status(503).json({ error: 'Website content is not initialized.' });
        return;
      }
      res.json({ data: content });
    } catch (error) {
      next(error);
    }
  });

  router.post('/admission-inquiries', inquiryLimiter, async (req, res, next) => {
    try {
      const input = inquirySchema.parse(req.body ?? {});
      if (input.company) {
        res.status(201).json({ data: { submitted: true } });
        return;
      }
      const site = await WebsiteContentModel.findOne({ key: 'public-site' })
        .select('content.inquiry.programOptions')
        .lean();
      const options = (site?.content as { inquiry?: { programOptions?: unknown } } | undefined)?.inquiry?.programOptions;
      if (!Array.isArray(options) || !options.includes(input.programme)) {
        res.status(400).json({ error: 'Choose one of the available programmes.' });
        return;
      }
      await AdmissionInquiry.create({ name: input.name, phone: input.phone, programme: input.programme });
      res.status(201).json({ data: { submitted: true } });
    } catch (error) {
      next(error);
    }
  });

  router.get('/website-media/:id', async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }
      const bucket = getWebsiteMediaBucket();
      const id = new mongoose.Types.ObjectId(req.params.id);
      const [file] = await bucket.find({ _id: id, 'metadata.deletedAt': null }).limit(1).toArray();
      if (!file) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }
      const mimeType = file.metadata?.mimeType;
      if (typeof mimeType !== 'string' || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Length', file.length);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      const stream = bucket.openDownloadStream(id);
      stream.on('error', next);
      stream.pipe(res);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
