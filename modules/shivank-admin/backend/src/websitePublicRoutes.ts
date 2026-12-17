import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AdmissionInquiry } from '../../database/models/AdmissionInquiry.js';
import { WebsiteContentModel } from '../../database/models/WebsiteContent.js';
import { getWebsiteMediaBucket } from './websiteMedia.js';

export const websitePublicRouter = Router();

const inquiryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many inquiry submissions. Try again later.' },
});

const inquirySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().regex(/^\+?[0-9(). -]{7,24}$/),
    programme: z.string().trim().min(1).max(160),
    company: z.string().max(0).optional().default(''),
  })
  .strict();

/**
 * Purpose: Serve the published public college website content singleton from MongoDB.
 * Inputs: Express GET request to /api/public/website-content.
 * Outputs: JSON envelope containing published WebsiteContent, or 503 if not seeded yet.
 * Side Effects: Queries WebsiteContent collection and sets public cache header.
 */
websitePublicRouter.get('/website-content', async (_req, res, next) => {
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

/**
 * Purpose: Accept public admission inquiry submissions with rate limiting, honeypot check, and programme validation.
 * Inputs: JSON body with name, phone, programme, and optional empty honeypot company field.
 * Outputs: HTTP 201 { data: { submitted: true } } on acceptance or 400 on invalid input/programme.
 * Side Effects: Inserts a new AdmissionInquiry document in MongoDB.
 */
websitePublicRouter.post('/admission-inquiries', inquiryLimiter, async (req, res, next) => {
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

/**
 * Purpose: Stream an active uploaded website image from GridFS by ObjectId.
 * Inputs: Express GET request with :id GridFS file ObjectId parameter.
 * Outputs: Binary JPEG, PNG, or WebP image stream with immutable cache headers, or 404.
 * Side Effects: Reads file metadata and binary chunks from GridFS bucket websiteMedia.
 */
websitePublicRouter.get('/website-media/:id', async (req, res, next) => {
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
