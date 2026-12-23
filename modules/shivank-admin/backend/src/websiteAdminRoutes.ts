import express, { Router, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdmissionInquiry } from '../../database/models/AdmissionInquiry.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { WebsiteContentModel } from '../../database/models/WebsiteContent.js';
import type { WebsiteSectionKey } from '../../shared/websiteContent.js';
import { websiteContentSchema, websiteSectionSchemas } from './websiteContentValidation.js';
import { getWebsiteMediaBucket, MAX_WEBSITE_IMAGE_BYTES, WEBSITE_IMAGE_TYPES, websiteImageMatchesMime } from './websiteMedia.js';

export const websiteAdminRouter = Router();
websiteAdminRouter.use(requireAnyRole('IT_CELL_ADMIN'));

const sectionNames = Object.keys(websiteSectionSchemas) as WebsiteSectionKey[];
const contentRequestSchema = z.object({ value: z.unknown() }).strict();
const inquiryStatusSchema = z
  .object({
    status: z.enum(['new', 'contacted', 'resolved']),
    counsellorName: z.string().trim().max(120).optional(),
    counsellorResponse: z.string().trim().max(800).optional(),
    followUpDate: z.string().trim().max(20).optional(),
  })
  .strict();
const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const inquiryFilterSchema = z
  .object({ status: z.enum(['new', 'contacted', 'resolved', 'all']).default('all') })
  .merge(paginationSchema);

/**
 * Purpose: Record an audit log entry for IT Cell website CMS content, inquiry, and media actions.
 * Inputs: Authenticated Actor, action code, summary string, optional targetId, and metadata object.
 * Outputs: Resolves when AuditLog document is persisted.
 * Side Effects: Inserts a document into AuditLog collection.
 */
async function writeWebsiteAudit(
  actor: ReturnType<typeof actorFrom>,
  action: string,
  summary: string,
  targetId?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await AuditLog.create({
    action,
    actorId: new mongoose.Types.ObjectId(actor.id),
    actorLabel: actor.loginId,
    targetId,
    targetLabel: targetId,
    summary,
    metadata,
  });
}

/**
 * Purpose: Retrieve the full published website content document and revision metadata for IT Cell editing.
 * Inputs: Authenticated IT_CELL_ADMIN GET request to /api/admin/website/content.
 * Outputs: JSON envelope with content, revision, and updatedAt, or 503 if unseeded.
 * Side Effects: Queries WebsiteContent collection.
 */
websiteAdminRouter.get('/content', async (_req, res, next) => {
  try {
    const record = await WebsiteContentModel.findOne({ key: 'public-site' }).lean();
    if (!record) {
      res.status(503).json({ error: 'Website content is not initialized. Run the website content seed command.' });
      return;
    }
    res.json({ data: { content: record.content, revision: record.revision, updatedAt: record.updatedAt } });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Validate and publish an updated website content section with revision increment and audit logging.
 * Inputs: Section key parameter and JSON body { value } matching websiteSectionSchemas[section].
 * Outputs: JSON envelope with section, revision, and updatedAt.
 * Side Effects: Updates WebsiteContent document and creates an AuditLog entry.
 */
websiteAdminRouter.put('/content/:section', async (req, res, next) => {
  try {
    const section = req.params.section as WebsiteSectionKey;
    if (!sectionNames.includes(section)) {
      res.status(404).json({ error: 'Website content section not found.' });
      return;
    }
    const { value } = contentRequestSchema.parse(req.body ?? {});
    const sectionValue = websiteSectionSchemas[section].parse(value);
    const record = await WebsiteContentModel.findOne({ key: 'public-site' });
    if (!record) {
      res.status(503).json({ error: 'Website content is not initialized. Run the website content seed command.' });
      return;
    }
    const nextContent = { ...(record.content as Record<string, unknown>), [section]: sectionValue };
    const validated = websiteContentSchema.parse(nextContent);
    record.content = validated;
    record.revision += 1;
    record.updatedBy = new mongoose.Types.ObjectId(actorFrom(res).id);
    await record.save();
    await writeWebsiteAudit(actorFrom(res), 'WEBSITE_CONTENT_UPDATED', 'Updated public website content.', section, {
      section,
      revision: record.revision,
    });
    res.json({ data: { section, revision: record.revision, updatedAt: record.updatedAt } });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: List paginated public admission inquiries filtered by workflow status for IT Cell administrators.
 * Inputs: Query parameters status (all|new|contacted|resolved), page, and limit.
 * Outputs: JSON envelope with items array, total count, page, and pages.
 * Side Effects: Queries AdmissionInquiry collection.
 */
websiteAdminRouter.get('/inquiries', async (req, res, next) => {
  try {
    const query = inquiryFilterSchema.parse(req.query);
    const filter: Record<string, unknown> = { deletedAt: null };
    if (query.status !== 'all') filter.status = query.status;
    const [items, total] = await Promise.all([
      AdmissionInquiry.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      AdmissionInquiry.countDocuments(filter),
    ]);
    res.json({
      data: {
        items: items.map((item) => ({
          id: String(item._id),
          referenceCode: item.referenceCode ?? '',
          name: item.name,
          phone: item.phone,
          email: item.email ?? '',
          programme: item.programme,
          fatherOrGuardianName: item.fatherOrGuardianName ?? '',
          dateOfBirth: item.dateOfBirth ?? '',
          gender: item.gender ?? '',
          category: item.category ?? '',
          lastQualification: item.lastQualification ?? '',
          boardOrUniversity: item.boardOrUniversity ?? '',
          percentageOrCgpa: item.percentageOrCgpa ?? '',
          passingYear: item.passingYear ?? '',
          cityState: item.cityState ?? '',
          preferredMode: item.preferredMode ?? 'Phone Call',
          applicantQuery: item.applicantQuery ?? '',
          counsellorName: item.counsellorName ?? '',
          counsellorResponse: item.counsellorResponse ?? '',
          followUpDate: item.followUpDate ?? '',
          respondedAt: item.respondedAt ? item.respondedAt.toISOString() : null,
          status: item.status,
          createdAt: item.createdAt.toISOString(),
        })),
        total,
        page: query.page,
        pages: Math.max(1, Math.ceil(total / query.limit)),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Update the counseling workflow status of an active admission inquiry.
 * Inputs: Inquiry ObjectId parameter and JSON body { status: 'new' | 'contacted' | 'resolved' }.
 * Outputs: JSON envelope with updated id, status, and statusUpdatedAt.
 * Side Effects: Updates AdmissionInquiry document and records an AuditLog entry.
 */
websiteAdminRouter.patch('/inquiries/:id/status', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid inquiry ID.' });
      return;
    }
    const input = inquiryStatusSchema.parse(req.body ?? {});
    const actor = actorFrom(res);
    const record = await AdmissionInquiry.findOne({ _id: req.params.id, deletedAt: null });
    if (!record) {
      res.status(404).json({ error: 'Inquiry not found.' });
      return;
    }
    record.status = input.status;
    if (input.counsellorName !== undefined) record.counsellorName = input.counsellorName;
    if (input.counsellorResponse !== undefined) {
      record.counsellorResponse = input.counsellorResponse;
      if (input.counsellorResponse) record.respondedAt = new Date();
    }
    if (input.followUpDate !== undefined) record.followUpDate = input.followUpDate;
    record.statusUpdatedBy = new mongoose.Types.ObjectId(actor.id);
    record.statusUpdatedAt = new Date();
    await record.save();
    await writeWebsiteAudit(actor, 'WEBSITE_INQUIRY_STATUS_UPDATED', 'Updated an admission inquiry status and counselling response.', String(record._id), {
      status: input.status,
    });
    res.json({
      data: {
        id: String(record._id),
        status: record.status,
        counsellorName: record.counsellorName,
        counsellorResponse: record.counsellorResponse,
        followUpDate: record.followUpDate,
        respondedAt: record.respondedAt,
        statusUpdatedAt: record.statusUpdatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Soft-delete (archive) an admission inquiry without removing database auditability.
 * Inputs: Inquiry ObjectId parameter.
 * Outputs: JSON envelope { archived: true } or 400/404.
 * Side Effects: Sets deletedAt and deletedBy on AdmissionInquiry and logs AuditLog.
 */
websiteAdminRouter.delete('/inquiries/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid inquiry ID.' });
      return;
    }
    const actor = actorFrom(res);
    const record = await AdmissionInquiry.findOne({ _id: req.params.id, deletedAt: null });
    if (!record) {
      res.status(404).json({ error: 'Inquiry not found.' });
      return;
    }
    record.deletedAt = new Date();
    record.deletedBy = new mongoose.Types.ObjectId(actor.id);
    await record.save();
    await writeWebsiteAudit(actor, 'WEBSITE_INQUIRY_ARCHIVED', 'Archived an admission inquiry.', String(record._id));
    res.json({ data: { archived: true } });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: List active website media files stored in the GridFS websiteMedia bucket.
 * Inputs: Authenticated IT_CELL_ADMIN GET request.
 * Outputs: JSON envelope containing items with public URLs, MIME types, sizes, and upload timestamps.
 * Side Effects: Queries websiteMedia.files in MongoDB GridFS.
 */
websiteAdminRouter.get('/media', async (_req, res, next) => {
  try {
    const files = await getWebsiteMediaBucket().find({ 'metadata.deletedAt': null }).sort({ uploadDate: -1 }).toArray();
    res.json({
      data: {
        items: files.map((file) => ({
          id: String(file._id),
          url: `/api/public/website-media/${String(file._id)}`,
          mimeType: typeof file.metadata?.mimeType === 'string' ? file.metadata.mimeType : '',
          size: file.length,
          originalName: typeof file.metadata?.originalName === 'string' ? file.metadata.originalName : '',
          uploadedAt: file.uploadDate.toISOString(),
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Validate and upload a JPEG, PNG, or WebP image (max 5 MB) to GridFS for website content use.
 * Inputs: Binary image body with matching Content-Type header and optional X-File-Name header.
 * Outputs: HTTP 201 JSON envelope with uploaded id, public url, mimeType, and byte size.
 * Side Effects: Writes image file chunks into GridFS websiteMedia and records an AuditLog entry.
 */
websiteAdminRouter.post(
  '/media',
  express.raw({ type: [...WEBSITE_IMAGE_TYPES], limit: MAX_WEBSITE_IMAGE_BYTES }),
  async (req: Request, res: Response, next) => {
    try {
      const mimeType = req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (
        !WEBSITE_IMAGE_TYPES.includes(mimeType as (typeof WEBSITE_IMAGE_TYPES)[number]) ||
        !Buffer.isBuffer(req.body) ||
        req.body.length === 0 ||
        req.body.length > MAX_WEBSITE_IMAGE_BYTES ||
        !websiteImageMatchesMime(req.body, mimeType)
      ) {
        res.status(400).json({ error: 'Upload a valid JPEG, PNG, or WebP image up to 5 MB.' });
        return;
      }
      const originalName = (req.header('X-File-Name') ?? 'website-image').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
      const actor = actorFrom(res);
      const bucket = getWebsiteMediaBucket();
      const upload = bucket.openUploadStream(originalName, {
        contentType: mimeType,
        metadata: { mimeType, originalName, uploadedBy: actor.id, deletedAt: null },
      });
      await new Promise<void>((resolve, reject) => {
        upload.once('error', reject);
        upload.once('finish', () => resolve());
        upload.end(req.body as Buffer);
      });
      const id = String(upload.id);
      await writeWebsiteAudit(actor, 'WEBSITE_MEDIA_UPLOADED', 'Uploaded a website image.', id, {
        mimeType,
        size: req.body.length,
      });
      res.status(201).json({ data: { id, url: `/api/public/website-media/${id}`, mimeType, size: req.body.length } });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * Purpose: Soft-delete (archive) an unused uploaded GridFS website image after verifying it is not referenced.
 * Inputs: GridFS file ObjectId parameter.
 * Outputs: JSON envelope { archived: true } or 400/404/409/503.
 * Side Effects: Updates metadata.deletedAt on websiteMedia.files and logs an AuditLog entry.
 */
websiteAdminRouter.delete('/media/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid image ID.' });
      return;
    }
    const db = mongoose.connection.db;
    if (!db) {
      res.status(503).json({ error: 'Database unavailable.' });
      return;
    }
    const id = new mongoose.Types.ObjectId(req.params.id);
    const record = await WebsiteContentModel.findOne({ key: 'public-site' }).select('content').lean();
    if (record && JSON.stringify(record.content).includes(`/api/public/website-media/${String(id)}`)) {
      res.status(409).json({ error: 'This image is used by website content. Replace it before archiving.' });
      return;
    }
    const result = await db.collection('websiteMedia.files').updateOne(
      { _id: id, 'metadata.deletedAt': null },
      { $set: { 'metadata.deletedAt': new Date(), 'metadata.deletedBy': actorFrom(res).id } },
    );
    if (result.modifiedCount !== 1) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    await writeWebsiteAudit(actorFrom(res), 'WEBSITE_MEDIA_ARCHIVED', 'Archived an unused website image.', String(id));
    res.json({ data: { archived: true } });
  } catch (error) {
    next(error);
  }
});
