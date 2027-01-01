import { Router, type RequestHandler } from 'express';
import { csrfMatches, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import {
  handleAcknowledgeBroadcast,
  handleCreateBroadcast,
  handleCreateGroup,
  handleCreateSmartNotice,
  handleCreateThread,
  handleGetDirectory,
  handleGetGroupDetail,
  handleGetMeta,
  handleGetThreadDetail,
  handleListBroadcasts,
  handleListGroups,
  handleListThreads,
  handlePreviewNoticeFormat,
  handleRecallBroadcast,
  handleRecallGroupMessage,
  handleRecallThreadMessage,
  handleRequestJoinGroup,
  handleResolveNoticeAudience,
  handleReviewBroadcast,
  handleReviewGroupJoinRequest,
  handleSendCommunicatorPing,
  handleSendGroupMessage,
  handleSendMessage,
  handleUndoBroadcast,
  handleUpdateStatus,
} from './controller.js';
import {
  handleDeleteNoticeAttachment,
  handleDownloadNoticeAttachment,
  handleReplaceBroadcastAttachment,
  handleUploadNoticeAttachment,
} from './noticeAttachments.js';

/**
 * Purpose: Create the /api/comm Express router with authentication, CSRF protection, no-store headers, and injected rate limiting.
 * Inputs: Optional writeLimiter RequestHandler provided by the host API server.
 * Outputs: Configured Express Router.
 * Side Effects: None.
 */
export function createCommunicationRouter(writeLimiter?: RequestHandler): Router {
  const router = Router();
  const limitMiddleware: RequestHandler = writeLimiter ?? ((_req, _res, next) => next());

  // Prevent caching of sensitive department-isolated communications.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // All communication endpoints require an active authenticated ERP session.
  router.use(requireAuthenticated);

  // Enforce CSRF validation on all state-changing routes.
  router.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
      next();
      return;
    }
    const token = req.get('X-CSRF-Token');
    if (!csrfMatches(req.session.csrfToken, token)) {
      res.status(403).json({ error: 'Invalid or missing CSRF token.' });
      return;
    }
    next();
  });

  router.get('/meta', handleGetMeta);
  router.get('/directory', handleGetDirectory);
  router.get('/threads', handleListThreads);
  router.post('/threads', limitMiddleware, handleCreateThread);
  router.get('/threads/:id', handleGetThreadDetail);
  router.post('/threads/:id/messages', limitMiddleware, handleSendMessage);
  router.delete('/threads/:id/messages/:messageId', limitMiddleware, handleRecallThreadMessage);
  router.patch('/threads/:id/status', limitMiddleware, handleUpdateStatus);
  router.post('/communicator/ping', limitMiddleware, handleSendCommunicatorPing);

  // Official class/batch groups (WhatsApp replacement)
  router.get('/groups', handleListGroups);
  router.post('/groups', limitMiddleware, handleCreateGroup);
  router.get('/groups/:id', handleGetGroupDetail);
  router.post('/groups/:id/messages', limitMiddleware, handleSendGroupMessage);
  router.delete('/groups/:id/messages/:messageId', limitMiddleware, handleRecallGroupMessage);
  router.post('/groups/:id/join-request', limitMiddleware, handleRequestJoinGroup);
  router.patch('/groups/:id/join-requests/:userId', limitMiddleware, handleReviewGroupJoinRequest);

  // HOD-approved official notices/datesheets/high-priority alerts
  router.get('/broadcasts', handleListBroadcasts);
  router.post('/broadcasts', limitMiddleware, handleCreateBroadcast);
  router.patch('/broadcasts/:id/review', limitMiddleware, handleReviewBroadcast);
  router.post('/broadcasts/:id/ack', limitMiddleware, handleAcknowledgeBroadcast);
  router.post('/broadcasts/:id/undo', limitMiddleware, handleUndoBroadcast);
  router.post('/broadcasts/:id/recall', limitMiddleware, handleRecallBroadcast);
  router.post('/broadcasts/:id/attachments/replace', limitMiddleware, handleReplaceBroadcastAttachment);

  // Phase 1 Smart Notice Studio: scope-isolated auto-audience resolver, formalizer preview & send
  router.post('/notices/resolve-audience', limitMiddleware, handleResolveNoticeAudience);
  router.post('/notices/preview-format', limitMiddleware, handlePreviewNoticeFormat);
  router.post('/notices/smart', limitMiddleware, handleCreateSmartNotice);

  // Phase 2 Notice Photo/PDF Attachments (GridFS 3MB max, magic-byte check, recipient-only streaming)
  router.post('/notices/attachments', limitMiddleware, handleUploadNoticeAttachment);
  router.get('/notices/attachments/:fileId', handleDownloadNoticeAttachment);
  router.delete('/notices/attachments/:fileId', limitMiddleware, handleDeleteNoticeAttachment);

  return router;
}
