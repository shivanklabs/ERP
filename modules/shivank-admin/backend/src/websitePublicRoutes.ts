import { randomBytes } from 'node:crypto';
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
    email: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
    programme: z.string().trim().min(1).max(160),
    fatherOrGuardianName: z.string().trim().max(120).optional().default(''),
    dateOfBirth: z.string().trim().max(20).optional().default(''),
    gender: z.string().trim().max(20).optional().default(''),
    category: z.string().trim().max(30).optional().default(''),
    lastQualification: z.string().trim().max(120).optional().default(''),
    boardOrUniversity: z.string().trim().max(120).optional().default(''),
    percentageOrCgpa: z.string().trim().max(24).optional().default(''),
    passingYear: z.string().trim().max(10).optional().default(''),
    cityState: z.string().trim().max(120).optional().default(''),
    preferredMode: z.enum(['Phone Call', 'Online Counselling', 'Campus Visit']).optional().default('Phone Call'),
    applicantQuery: z.string().trim().max(600).optional().default(''),
    company: z.string().max(0).optional().default(''),
  })
  .strict();

const trackQuerySchema = z.object({
  referenceCode: z.string().trim().toUpperCase().min(4).max(32),
  phone: z.string().trim().regex(/^\+?[0-9(). -]{7,24}$/),
});

/**
 * Purpose: Construct the public website CMS router with caller-supplied rate limiting middleware from apps/api.
 * Inputs: Express RequestHandler middleware enforcing rate limits on admission inquiry submissions.
 * Outputs: Configured Express Router handling /website-content, /admission-inquiries, and /website-media/:id.
 * Side Effects: Registers GET/POST handlers querying WebsiteContent, AdmissionInquiry, and GridFS websiteMedia.
 */
export function createWebsitePublicRouter(inquiryLimiter: RequestHandler): Router {
  const router = Router();

  router.get('/website-content', async (_req, res, next) => {
    try {
      const record = await WebsiteContentModel.findOne({ key: 'public-site' }).lean();
      if (!record) {
        res.status(503).json({ error: 'Website content is not initialized.' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({ data: record.content });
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
      const referenceCode = `ADM-${randomBytes(3).toString('hex').toUpperCase()}`;
      await AdmissionInquiry.create({
        referenceCode,
        name: input.name,
        phone: input.phone,
        email: input.email,
        programme: input.programme,
        fatherOrGuardianName: input.fatherOrGuardianName,
        dateOfBirth: input.dateOfBirth,
        gender: input.gender,
        category: input.category,
        lastQualification: input.lastQualification,
        boardOrUniversity: input.boardOrUniversity,
        percentageOrCgpa: input.percentageOrCgpa,
        passingYear: input.passingYear,
        cityState: input.cityState,
        preferredMode: input.preferredMode,
        applicantQuery: input.applicantQuery,
      });
      res.status(201).json({ data: { submitted: true, referenceCode } });
    } catch (error) {
      next(error);
    }
  });

  router.get('/admission-inquiries/track', async (req, res, next) => {
    try {
      const { referenceCode, phone } = trackQuerySchema.parse(req.query);
      const record = await AdmissionInquiry.findOne({ referenceCode, phone, deletedAt: null }).lean();
      if (!record) {
        res.status(404).json({ error: 'No admission inquiry matched that Reference ID and contact number.' });
        return;
      }
      res.json({
        data: {
          referenceCode: record.referenceCode,
          name: record.name,
          programme: record.programme,
          preferredMode: record.preferredMode,
          status: record.status,
          counsellorName: record.counsellorName,
          counsellorResponse: record.counsellorResponse,
          followUpDate: record.followUpDate,
          respondedAt: record.respondedAt,
          createdAt: record.createdAt,
        },
      });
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
