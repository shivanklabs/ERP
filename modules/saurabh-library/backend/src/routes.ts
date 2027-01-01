import { Router, type NextFunction, type Request, type Response } from 'express';
import { actorFrom, csrfMatches, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import * as controllers from './controllers.js';
import { LibraryError } from './libraryService.js';

export const libraryRouter = Router();

/**
 * Purpose: Enforce temporary password replacement before allowing access to library endpoints.
 * Inputs: _req Express request, res Express response, next Express next callback.
 * Outputs: Calls next() or returns 403 JSON error.
 * Side Effects: None.
 */
function requirePasswordChanged(_req: Request, res: Response, next: NextFunction) {
  const actor = actorFrom(res);
  if (actor.mustChangePassword) {
    res.status(403).json({ error: 'Change your temporary password before using the Library Portal.' });
    return;
  }
  next();
}

/**
 * Purpose: Verify the session CSRF token on all state-changing library requests.
 * Inputs: req Express request, res Express response, next Express next callback.
 * Outputs: Calls next() or returns 403 JSON error.
 * Side Effects: None.
 */
function requireCsrfOnMutation(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    next();
    return;
  }
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}

libraryRouter.use(requireAuthenticated);
libraryRouter.use(requirePasswordChanged);
libraryRouter.use(requireCsrfOnMutation);

// Shared context & librarian directory / appointment (Dean + Admin)
libraryRouter.get('/context', controllers.getContextController);
libraryRouter.get('/departments/:departmentId/faculty', controllers.listDepartmentFacultyController);
libraryRouter.put('/departments/:departmentId/librarian', controllers.assignLibrarianController);
libraryRouter.delete('/departments/:departmentId/librarian', controllers.removeLibrarianController);

// Cross-department catalog, online targeted resources & borrower self-service
libraryRouter.get('/catalog', controllers.browseCatalogController);
libraryRouter.get('/resources', controllers.browseResourcesController);
libraryRouter.post('/resources/:id/bookmark', controllers.toggleResourceBookmarkController);
libraryRouter.post('/resources/:id/open', controllers.trackResourceOpenController);
libraryRouter.get('/mappings/courses', controllers.listAccessibleMappingsController);
libraryRouter.get('/clearance', controllers.getMyClearanceController);
libraryRouter.get('/my/alerts', controllers.listMyAlertsController);
libraryRouter.patch('/my/alerts/:id/read', controllers.markMyAlertReadController);
libraryRouter.get('/my/issues', controllers.listMyIssuesController);
libraryRouter.get('/my/requests', controllers.listMyRequestsController);
libraryRouter.post('/requests', controllers.createBorrowRequestController);
libraryRouter.post('/requests/:id/cancel', controllers.cancelBorrowRequestController);

// Department Faculty Librarian console (strictly departmentId-scoped)
libraryRouter.get('/manage/overview', controllers.getDepartmentOverviewController);
libraryRouter.get('/manage/policy', controllers.getDepartmentPolicyController);
libraryRouter.put('/manage/policy', controllers.updateDepartmentPolicyController);
libraryRouter.get('/manage/clearance', controllers.checkBorrowerClearanceController);
libraryRouter.get('/manage/books', controllers.listDepartmentBooksController);
libraryRouter.post('/manage/books', controllers.createDepartmentBookController);
libraryRouter.post('/manage/books/bulk', controllers.bulkImportBooksController);
libraryRouter.patch('/manage/books/:id', controllers.updateDepartmentBookController);
libraryRouter.delete('/manage/books/:id', controllers.deleteDepartmentBookController);
libraryRouter.post('/manage/books/:id/restore', controllers.restoreDepartmentBookController);
libraryRouter.get('/manage/mappings', controllers.listDepartmentMappingsController);
libraryRouter.post('/manage/mappings', controllers.createCourseMappingController);
libraryRouter.post('/manage/mappings/bulk', controllers.bulkImportMappingsController);
libraryRouter.delete('/manage/mappings/:id', controllers.deleteCourseMappingController);
libraryRouter.post('/manage/mappings/:id/restore', controllers.restoreCourseMappingController);
libraryRouter.get('/manage/resources', controllers.listDepartmentResourcesController);
libraryRouter.post('/manage/resources', controllers.createDepartmentResourceController);
libraryRouter.patch('/manage/resources/:id', controllers.updateDepartmentResourceController);
libraryRouter.delete('/manage/resources/:id', controllers.deleteDepartmentResourceController);
libraryRouter.post('/manage/resources/:id/restore', controllers.restoreDepartmentResourceController);
libraryRouter.get('/manage/borrowers/lookup', controllers.lookupBorrowersController);
libraryRouter.get('/manage/issues', controllers.listDepartmentIssuesController);
libraryRouter.get('/manage/defaulters/export', controllers.exportDefaultersCsvController);
libraryRouter.post('/manage/issues', controllers.issueBookController);
libraryRouter.post('/manage/issues/:id/return', controllers.returnIssueController);
libraryRouter.post('/manage/issues/:id/renew', controllers.renewIssueController);
libraryRouter.post('/manage/issues/:id/lost', controllers.markLostController);
libraryRouter.post('/manage/issues/:id/remind', controllers.sendIssueReminderController);
libraryRouter.patch('/manage/issues/:id/fine', controllers.settleFineController);
libraryRouter.get('/manage/alerts', controllers.listDepartmentAlertsController);
libraryRouter.post('/manage/alerts/:id/retry', controllers.retryDepartmentAlertController);
libraryRouter.get('/manage/requests', controllers.listDepartmentRequestsController);
libraryRouter.post('/manage/requests/:id/fulfill', controllers.fulfillRequestController);
libraryRouter.post('/manage/requests/:id/reject', controllers.rejectRequestController);

// Cross-module read-only contracts (Finance + verified Parent guardian hooks)
libraryRouter.get('/contracts/finance/:studentId', controllers.getFinanceFineContractController);
libraryRouter.get('/contracts/parent/child/:studentId', controllers.getParentChildLibraryContractController);

// Router-level domain error serializer (delegates Zod/Mongoose/unknown errors to app error handler)
libraryRouter.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof LibraryError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
});
