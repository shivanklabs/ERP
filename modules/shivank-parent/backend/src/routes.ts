import { Router } from 'express';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import {
  handleAcknowledgeNotification,
  handleCreateGuardianLink,
  handleCreateParentInquiry,
  handleGetChildAcademics,
  handleGetChildAttendance,
  handleGetChildFees,
  handleGetChildLibrary,
  handleGetChildOverview,
  handleGetChildResults,
  handleGetContext,
  handleListCandidates,
  handleListChildren,
  handleListGuardianLinks,
  handleListNotifications,
  handleListParentInquiries,
  handleListScopedInquiries,
  handleProvisionParent,
  handlePublishParentNotification,
  handleRespondInquiry,
  handleUpdateLinkScopes,
  handleUpdateOwnProfile,
  handleVerifyGuardianLink,
} from './controllers/parentController.js';
import {
  enforceReadOnlyParentAccess,
  requireAuthorizedChild,
  requireGuardianManager,
  requireParentAccess,
  requireParentCsrf,
} from './middleware/parentAuth.js';

export const parentRouter = Router();

parentRouter.use(requireAuthenticated, requireParentCsrf);

// Guardian link administration routes (IT Cell Admin, Principal, Dean, HOD, Class Mentor within scope)
parentRouter.get('/guardian-links', requireGuardianManager, handleListGuardianLinks);
parentRouter.get('/guardian-links/candidates', requireGuardianManager, handleListCandidates);
parentRouter.post('/guardian-links/provision-parent', requireGuardianManager, handleProvisionParent);
parentRouter.post('/guardian-links', requireGuardianManager, handleCreateGuardianLink);
parentRouter.patch('/guardian-links/:linkId/verification', requireGuardianManager, handleVerifyGuardianLink);
parentRouter.patch('/guardian-links/:linkId/scopes', requireGuardianManager, handleUpdateLinkScopes);
parentRouter.get('/guardian-links/inquiries', requireGuardianManager, handleListScopedInquiries);
parentRouter.patch('/guardian-links/inquiries/:inquiryId/respond', requireGuardianManager, handleRespondInquiry);
parentRouter.post('/guardian-links/notifications', requireGuardianManager, handlePublishParentNotification);

// Parent-facing portal routes (strictly read-only for all child academic, attendance, exam, and fee records)
parentRouter.use(requireParentAccess);
parentRouter.all('/children', enforceReadOnlyParentAccess);
parentRouter.all('/children/*rest', enforceReadOnlyParentAccess);

parentRouter.get('/context', handleGetContext);
parentRouter.patch('/profile', handleUpdateOwnProfile);
parentRouter.get('/children', handleListChildren);
parentRouter.get('/children/:studentId/overview', requireAuthorizedChild('academics'), handleGetChildOverview);
parentRouter.get('/children/:studentId/attendance', requireAuthorizedChild('attendance'), handleGetChildAttendance);
parentRouter.get('/children/:studentId/academics', requireAuthorizedChild('academics'), handleGetChildAcademics);
parentRouter.get('/children/:studentId/results', requireAuthorizedChild('results'), handleGetChildResults);
parentRouter.get('/children/:studentId/fees', requireAuthorizedChild('fees'), handleGetChildFees);
parentRouter.get('/children/:studentId/library', requireAuthorizedChild('library'), handleGetChildLibrary);

parentRouter.get('/notifications', handleListNotifications);
parentRouter.post('/notifications/:notificationId/acknowledge', handleAcknowledgeNotification);
parentRouter.get('/inquiries', handleListParentInquiries);
parentRouter.post('/inquiries', async (req, res, next) => {
  const allowInquiries = await getModulePolicyValue('parent', 'allowGuardianInquiries', true);
  if (!allowInquiries) {
    res.status(403).json({ error: 'Guardian inquiries are temporarily disabled by IT Cell Admin policy.' });
    return;
  }
  next();
}, handleCreateParentInquiry);
