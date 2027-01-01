import mongoose from 'mongoose';
import { Readable } from 'node:stream';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { CommBroadcast, type BroadcastCategory } from '../../database/models/CommBroadcast.js';
import { resolveNoticeAudience } from './audienceScopeService.js';
import { extractEntitiesFromText } from './noticeFormalizer.js';
import { deriveActorScope } from './policy.js';
import { hydrateActorContext } from './service.js';

export const NOTICE_ATTACHMENTS_BUCKET = 'noticeAttachments';
export const MAX_NOTICE_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3MB strict cap
export const ALLOWED_NOTICE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export type NoticeAttachmentMime = (typeof ALLOWED_NOTICE_MIMES)[number];

/**
 * Purpose: Validate file binary magic bytes strictly against claimed MIME type (prevents spoofed uploads).
 */
export function noticeFileMatchesMime(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === 'image/png') return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (mimeType === 'image/webp') return buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mimeType === 'application/pdf') return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  return false;
}

/**
 * Purpose: Extract readable text clues from an uploaded digital PDF stream (zero native binaries)
 * without failing on binary/compressed streams.
 */
export function extractTextFromPdfBuffer(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const snippets: string[] = [];
  for (const m of raw.matchAll(/\(([^()]{3,160})\)/g)) {
    const clean = m[1].replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length >= 3) snippets.push(clean);
    if (snippets.join(' ').length > 2000) break;
  }
  return snippets.join(' ').slice(0, 2000);
}

/**
 * Purpose: Pluggable Vision/OCR adapter interface for image attachments (graceful manual fallback when no key is set).
 */
export type ImageOcrAdapter = (buffer: Buffer, mimeType: string, filename: string) => Promise<string>;
let activeOcrAdapter: ImageOcrAdapter | null = null;

export function registerImageOcrAdapter(adapter: ImageOcrAdapter | null): void {
  activeOcrAdapter = adapter;
}

/**
 * Purpose: Detect whether an uploaded attachment risks exposing multiple students' sensitive personal
 * attendance or fee data to a shared class/department audience.
 */
export function detectSensitiveAttachmentPrivacyRisk(
  category: string,
  extractedText: string,
): { privacyWarning: boolean; warningMessage: string } {
  const entities = extractEntitiesFromText(extractedText);
  const sensitiveCategory = category === 'LOW_ATTENDANCE' || category === 'FINE_ALERT';
  const multipleRolls = entities.rollNumbers.length >= 2 || entities.rollRanges.length > 0;
  if (sensitiveCategory || multipleRolls) {
    return {
      privacyWarning: true,
      warningMessage:
        'This file may contain multiple students\' personal attendance/fee data. Send individual text alerts instead, or confirm sharing the full attachment.',
    };
  }
  return { privacyWarning: false, warningMessage: '' };
}

function getBucket() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected.');
  return new mongoose.mongo.GridFSBucket(db, { bucketName: NOTICE_ATTACHMENTS_BUCKET });
}

const uploadBodySchema = z.object({
  filename: z.string().trim().min(1).max(180),
  mimeType: z.enum(ALLOWED_NOTICE_MIMES),
  dataBase64: z.string().min(4),
  caption: z.string().trim().max(1000).optional().default(''),
  category: z.string().trim().max(40).optional().default('GENERAL_NOTICE'),
}).strict();

/**
 * Purpose: Handle authenticated GridFS upload of Photo/PDF notice circular (max 3MB), extract text clues,
 * run privacy guard, and return pre-filled scope-isolated audience suggestions.
 */
export async function handleUploadNoticeAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const actor = actorFrom(res);
    const input = uploadBodySchema.parse(req.body ?? {});
    const cleanB64 = input.dataBase64.replace(/^data:[^;]+;base64,/i, '');
    const buffer = Buffer.from(cleanB64, 'base64');

    if (buffer.length === 0 || buffer.length > MAX_NOTICE_ATTACHMENT_BYTES) {
      res.status(413).json({ error: 'Attachment must be non-empty and at most 3 MB.' });
      return;
    }
    if (!noticeFileMatchesMime(buffer, input.mimeType)) {
      res.status(400).json({ error: 'Uploaded file signature does not match the declared MIME type.' });
      return;
    }

    const kind: 'IMAGE' | 'PDF' = input.mimeType === 'application/pdf' ? 'PDF' : 'IMAGE';
    let extractedText = `${input.filename.replace(/[_.-]+/g, ' ')} ${input.caption}`.trim();
    if (kind === 'PDF') {
      const pdfText = extractTextFromPdfBuffer(buffer);
      if (pdfText) extractedText = `${extractedText} ${pdfText}`.trim();
    } else if (activeOcrAdapter) {
      const ocrText = await activeOcrAdapter(buffer, input.mimeType, input.filename).catch(() => '');
      if (ocrText) extractedText = `${extractedText} ${ocrText}`.trim();
    }

    const bucket = getBucket();
    const uploadStream = bucket.openUploadStream(input.filename, {
      metadata: {
        mimeType: input.mimeType,
        uploadedBy: actor.id,
        kind,
        sizeBytes: buffer.length,
      },
    });
    await new Promise<void>((resolve, reject) => {
      Readable.from(buffer).pipe(uploadStream).on('finish', () => resolve()).on('error', reject);
    });

    const privacy = detectSensitiveAttachmentPrivacyRisk(input.category as BroadcastCategory, extractedText);
    const suggestedAudience = extractedText
      ? await resolveNoticeAudience(actor, {
          title: input.filename,
          body: extractedText,
          category: input.category,
        })
      : null;

    res.status(201).json({
      data: {
        attachment: {
          fileId: String(uploadStream.id),
          filename: input.filename,
          mimeType: input.mimeType,
          sizeBytes: buffer.length,
          kind,
        },
        extractedTextPreview: extractedText.slice(0, 400),
        privacyWarning: privacy.privacyWarning,
        privacyWarningMessage: privacy.warningMessage,
        suggestedAudience,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Pure authorization check ensuring private notice attachments can only be downloaded by
 * the sender, Admin/Principal, owning HOD/Dean, or an authorized recipient of the approved broadcast.
 * Inputs: actor identity & role scope flags, broadcast metadata.
 * Outputs: boolean true if authorized, false otherwise (caller returns 403).
 * Side Effects: None.
 */
export function canUserDownloadAttachment(input: {
  userId: string;
  isAdminOrPrincipal: boolean;
  hodDepartmentIds: string[];
  deanDepartmentIds: string[];
  studentDepartmentIds: string[];
  createdById: string;
  departmentId: string;
  status: string;
  resolvedUserIds: string[];
}): boolean {
  if (input.createdById === input.userId || input.isAdminOrPrincipal) return true;
  if (input.hodDepartmentIds.includes(input.departmentId) || input.deanDepartmentIds.includes(input.departmentId)) {
    return true;
  }
  if (input.status !== 'APPROVED') return false;
  if (input.resolvedUserIds.length > 0) {
    return input.resolvedUserIds.includes(input.userId);
  }
  return input.studentDepartmentIds.includes(input.departmentId);
}

/**
 * Purpose: Stream a stored notice attachment strictly to authenticated, authorized recipients (or sender/HOD/Admin).
 * Never exposes private notice attachments publicly.
 */
export async function handleDownloadNoticeAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawFileId = req.params.fileId;
    const fileId = Array.isArray(rawFileId) ? rawFileId[0] : rawFileId;
    if (!fileId || !mongoose.isValidObjectId(fileId)) {
      res.status(400).json({ error: 'Invalid attachment ID.' });
      return;
    }

    const actor = actorFrom(res);
    const ctx = await hydrateActorContext(actor);
    const scope = deriveActorScope(ctx);
    const broadcast = await CommBroadcast.findOne({
      'attachments.fileId': fileId,
      deletedAt: null,
    })
      .select('createdById departmentId status targetScope attachments')
      .lean();

    if (!broadcast) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const allowed = canUserDownloadAttachment({
      userId: ctx.id,
      isAdminOrPrincipal: scope.isAdmin || scope.isPrincipal,
      hodDepartmentIds: scope.hodDepartmentIds,
      deanDepartmentIds: scope.deanDepartmentIds,
      studentDepartmentIds: scope.studentDepartmentIds,
      createdById: String(broadcast.createdById),
      departmentId: String(broadcast.departmentId),
      status: broadcast.status,
      resolvedUserIds: (broadcast.targetScope?.resolvedUserIds ?? []).map((uid) => String(uid)),
    });

    if (!allowed) {
      res.status(403).json({ error: 'You are not authorized to view this notice attachment.' });
      return;
    }

    const attMeta = broadcast.attachments.find((a) => a.fileId === fileId);
    const bucket = getBucket();
    res.setHeader('Content-Type', attMeta?.mimeType ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${(attMeta?.filename ?? 'notice').replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');

    const stream = bucket.openDownloadStream(new mongoose.Types.ObjectId(fileId));
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ error: 'Attachment binary missing.' });
    });
    stream.pipe(res);
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Safely delete a GridFS notice attachment binary if it is not referenced by any active notice.
 * Inputs: fileId string (valid ObjectId).
 * Outputs: boolean true if deleted from GridFS.
 * Side Effects: Removes file chunks from noticeAttachments GridFS bucket.
 */
export async function deleteGridFsAttachmentIfUnused(fileId: string): Promise<boolean> {
  if (!mongoose.isValidObjectId(fileId)) return false;
  const stillUsed = await CommBroadcast.exists({
    'attachments.fileId': fileId,
    deletedAt: null,
    status: { $in: ['APPROVED', 'PENDING_HOD'] },
  });
  if (stillUsed) return false;
  const bucket = getBucket();
  try {
    await bucket.delete(new mongoose.Types.ObjectId(fileId));
    return true;
  } catch {
    return false;
  }
}

/**
 * Purpose: Delete an uploaded temp or draft/recalled notice attachment owned by the caller (or IT_CELL_ADMIN).
 * Inputs: Express Request with :fileId param.
 * Outputs: 200 JSON { data: { deleted: true } } or 403/409.
 * Side Effects: Removes reference from draft/recalled CommBroadcast and deletes orphaned GridFS binary.
 */
export async function handleDeleteNoticeAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawFileId = req.params.fileId;
    const fileId = Array.isArray(rawFileId) ? rawFileId[0] : rawFileId;
    if (!fileId || !mongoose.isValidObjectId(fileId)) {
      res.status(400).json({ error: 'Invalid attachment ID.' });
      return;
    }
    const actor = actorFrom(res);
    const ctx = await hydrateActorContext(actor);
    const scope = deriveActorScope(ctx);
    if (scope.isStudent && !scope.isAdmin && !scope.isHod && !scope.isFaculty && !scope.isExamAdmin) {
      res.status(403).json({ error: 'Students cannot delete notice attachments.' });
      return;
    }
    const activeBroadcast = await CommBroadcast.findOne({
      'attachments.fileId': fileId,
      deletedAt: null,
      status: { $in: ['APPROVED', 'PENDING_HOD'] },
    }).select('_id').lean();
    if (activeBroadcast) {
      res.status(409).json({ error: 'Recall this notice before removing its attachment.' });
      return;
    }
    const draftBroadcast = await CommBroadcast.findOne({
      'attachments.fileId': fileId,
      deletedAt: null,
    });
    if (draftBroadcast && String(draftBroadcast.createdById) !== ctx.id && !scope.isAdmin) {
      res.status(403).json({ error: 'Only the uploader or IT Cell Admin can remove this attachment.' });
      return;
    }
    if (!draftBroadcast && !scope.isAdmin) {
      const db = mongoose.connection.db;
      const meta = db ? await db.collection(`${NOTICE_ATTACHMENTS_BUCKET}.files`).findOne({ _id: new mongoose.Types.ObjectId(fileId) }) : null;
      if (meta && String((meta.metadata as { uploadedBy?: string } | undefined)?.uploadedBy ?? '') !== ctx.id) {
        res.status(403).json({ error: 'Only the uploader or IT Cell Admin can remove this attachment.' });
        return;
      }
    }
    if (draftBroadcast) {
      await CommBroadcast.updateOne(
        { _id: draftBroadcast._id },
        { $pull: { attachments: { fileId } } },
      );
    }
    const deleted = await deleteGridFsAttachmentIfUnused(fileId);
    res.json({ data: { deleted, fileId } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Replace an attachment on a DRAFT or RECALLED notice owned by the caller (or IT_CELL_ADMIN) and purge the old unused binary.
 * Inputs: Express Request with :id broadcast param and { oldFileId?, attachment }.
 * Outputs: 200 JSON { data: { replaced: true, attachments } }.
 * Side Effects: Updates CommBroadcast.attachments and deletes orphaned GridFS file.
 */
export async function handleReplaceBroadcastAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawId = req.params.id;
    const broadcastId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!broadcastId || !mongoose.isValidObjectId(broadcastId)) {
      res.status(400).json({ error: 'Invalid notice ID.' });
      return;
    }
    const actor = actorFrom(res);
    const ctx = await hydrateActorContext(actor);
    const scope = deriveActorScope(ctx);
    const broadcast = await CommBroadcast.findOne({ _id: broadcastId, deletedAt: null });
    if (!broadcast) { res.status(404).json({ error: 'Notice not found.' }); return; }
    if (String(broadcast.createdById) !== ctx.id && !scope.isAdmin) {
      res.status(403).json({ error: 'Only the sender or IT Cell Admin can replace notice attachments.' });
      return;
    }
    if (!['DRAFT', 'RECALLED'].includes(broadcast.status)) {
      res.status(409).json({ error: 'Recall this notice to draft before replacing its attachment.' });
      return;
    }
    const body = z.object({
      oldFileId: z.string().trim().min(1).max(120).optional(),
      attachment: z.object({
        fileId: z.string().trim().min(1).max(120),
        filename: z.string().trim().min(1).max(180),
        mimeType: z.enum(ALLOWED_NOTICE_MIMES),
        sizeBytes: z.coerce.number().int().min(1).max(MAX_NOTICE_ATTACHMENT_BYTES),
        kind: z.enum(['IMAGE', 'PDF']),
      }).strict(),
    }).strict().parse(req.body ?? {});

    let ownedOldFileId: string | null = null;
    if (body.oldFileId) {
      const existsOnBroadcast = broadcast.attachments.some((a) => a.fileId === body.oldFileId);
      if (!existsOnBroadcast) {
        res.status(403).json({ error: 'Cannot replace an attachment that does not belong to this notice.' });
        return;
      }
      ownedOldFileId = body.oldFileId;
      broadcast.attachments = broadcast.attachments.filter((a) => a.fileId !== ownedOldFileId) as typeof broadcast.attachments;
    }
    broadcast.attachments.push(body.attachment);
    await broadcast.save();
    if (ownedOldFileId) await deleteGridFsAttachmentIfUnused(ownedOldFileId);
    res.json({ data: { replaced: true, attachments: broadcast.attachments } });
  } catch (error) {
    next(error);
  }
}
