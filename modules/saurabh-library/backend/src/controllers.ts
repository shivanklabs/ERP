import type { NextFunction, Request, Response } from 'express';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import * as advancedService from './advancedLibraryService.js';
import * as contracts from './contracts.js';
import * as service from './libraryService.js';
import * as resourceService from './onlineResourceService.js';
import {
  assignLibrarianSchema,
  borrowerLookupQuerySchema,
  bulkCsvImportSchema,
  catalogQuerySchema,
  clearanceLookupQuerySchema,
  createBookSchema,
  createBorrowRequestSchema,
  createCourseMappingSchema,
  createOnlineResourceSchema,
  deleteBookSchema,
  departmentOnlyQuerySchema,
  fulfillRequestSchema,
  issueBookSchema,
  manageBooksQuerySchema,
  manageIssuesQuerySchema,
  manageMappingsQuerySchema,
  manageRequestsQuerySchema,
  manageResourcesQuerySchema,
  markLostSchema,
  objectIdSchema,
  rejectRequestSchema,
  removeLibrarianSchema,
  renewIssueSchema,
  resourcesQuerySchema,
  returnIssueSchema,
  sendAlertSchema,
  settleFineSchema,
  toggleBookmarkSchema,
  updateBookSchema,
  updateLibraryPolicySchema,
  updateOnlineResourceSchema,
} from './validators.js';

/**
 * Purpose: Return the current user's library capabilities, policy constants, departments, and librarians.
 * Inputs: req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data } with library context.
 * Side Effects: None (read-only).
 */
export async function getContextController(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await service.getLibraryContext(actorFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: List active faculty members of a department eligible for Librarian appointment.
 * Inputs: req with param departmentId, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentFacultyController(req: Request, res: Response, next: NextFunction) {
  try {
    const departmentId = objectIdSchema.parse(req.params.departmentId);
    const items = await service.listDepartmentFacultyCandidates(actorFrom(res), departmentId);
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Appoint a department Faculty member as that department's Librarian.
 * Inputs: req with param departmentId and body { loginId }, res Express response, next Express next callback.
 * Outputs: JSON { data } with appointed librarian summary.
 * Side Effects: Updates DepartmentLibrarian and writes AuditLog.
 */
export async function assignLibrarianController(req: Request, res: Response, next: NextFunction) {
  try {
    const departmentId = objectIdSchema.parse(req.params.departmentId);
    const body = assignLibrarianSchema.parse(req.body);
    const data = await service.assignDepartmentLibrarian(actorFrom(res), departmentId, body.loginId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Remove/deactivate the current Faculty Librarian assignment for a department.
 * Inputs: req with param departmentId and optional body { reason }, res Express response, next Express next callback.
 * Outputs: JSON { data } confirmation.
 * Side Effects: Soft-deletes active DepartmentLibrarian assignment and writes AuditLog.
 */
export async function removeLibrarianController(req: Request, res: Response, next: NextFunction) {
  try {
    const departmentId = objectIdSchema.parse(req.params.departmentId);
    const body = removeLibrarianSchema.parse(req.body ?? {});
    const data = await service.removeDepartmentLibrarian(actorFrom(res), departmentId, body.reason);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Browse and search books across all active departments.
 * Inputs: req with catalog query filters, res Express response, next Express next callback.
 * Outputs: JSON { data } paginated catalog results.
 * Side Effects: None (read-only).
 */
export async function browseCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = catalogQuerySchema.parse(req.query);
    const data = await service.browseCatalog(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Fetch the authenticated user's own issued/returned books and live overdue fines.
 * Inputs: req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data } with summary and issue rows.
 * Side Effects: None (read-only).
 */
export async function listMyIssuesController(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await service.listMyIssues(actorFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Fetch the authenticated borrower's own cross-department borrow requests.
 * Inputs: req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function listMyRequestsController(_req: Request, res: Response, next: NextFunction) {
  try {
    const items = await service.listMyRequests(actorFrom(res));
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Create a cross-department borrow request for an available book.
 * Inputs: req with body { bookId, requestedDays, remarks }, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Inserts BookRequest and writes AuditLog.
 */
export async function createBorrowRequestController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = createBorrowRequestSchema.parse(req.body);
    const data = await service.createBorrowRequest(actorFrom(res), body);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Cancel a pending borrow request owned by the authenticated user.
 * Inputs: req with param id, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookRequest status and writes AuditLog.
 */
export async function cancelBorrowRequestController(req: Request, res: Response, next: NextFunction) {
  try {
    const requestId = objectIdSchema.parse(req.params.id);
    const data = await service.cancelBorrowRequest(actorFrom(res), requestId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Return librarian dashboard metrics and recent circulation activity for a department.
 * Inputs: req with query.departmentId, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: None (read-only).
 */
export async function getDepartmentOverviewController(req: Request, res: Response, next: NextFunction) {
  try {
    const departmentId = objectIdSchema.parse(req.query.departmentId);
    const data = await service.getDepartmentOverview(actorFrom(res), departmentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: List books managed by the department's Faculty Librarian.
 * Inputs: req with manageBooksQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data } paginated books.
 * Side Effects: None (read-only).
 */
export async function listDepartmentBooksController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = manageBooksQuerySchema.parse(req.query);
    const data = await service.listDepartmentBooks(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Add a new book to the department library controlled by the Faculty Librarian.
 * Inputs: req with createBookSchema body, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Inserts LibraryBook and writes AuditLog.
 */
export async function createDepartmentBookController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = createBookSchema.parse(req.body);
    const data = await service.createDepartmentBook(actorFrom(res), body);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Update an existing book in the librarian's department.
 * Inputs: req with param id and updateBookSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates LibraryBook and writes AuditLog.
 */
export async function updateDepartmentBookController(req: Request, res: Response, next: NextFunction) {
  try {
    const bookId = objectIdSchema.parse(req.params.id);
    const body = updateBookSchema.parse(req.body);
    const data = await service.updateDepartmentBook(actorFrom(res), bookId, body);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Soft-delete a book in the librarian's department when no active issues exist.
 * Inputs: req with param id and optional deleteBookSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Soft-deletes LibraryBook and writes AuditLog.
 */
export async function deleteDepartmentBookController(req: Request, res: Response, next: NextFunction) {
  try {
    const bookId = objectIdSchema.parse(req.params.id);
    const body = deleteBookSchema.parse(req.body ?? {});
    const data = await service.softDeleteDepartmentBook(actorFrom(res), bookId, body.reason);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Search eligible active borrowers across departments for the librarian issue desk.
 * Inputs: req with query.q, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function lookupBorrowersController(req: Request, res: Response, next: NextFunction) {
  try {
    const { q } = borrowerLookupQuerySchema.parse(req.query);
    const items = await service.lookupEligibleBorrowers(actorFrom(res), q);
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: List book issues and overdue fines for the librarian's department.
 * Inputs: req with manageIssuesQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentIssuesController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = manageIssuesQuerySchema.parse(req.query);
    const data = await service.listDepartmentIssues(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Issue a book directly to an eligible cross-department borrower.
 * Inputs: req with issueBookSchema body, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Atomically decrements book availability, creates BookIssue, writes AuditLog.
 */
export async function issueBookController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = issueBookSchema.parse(req.body);
    const data = await service.issueBookDirect(actorFrom(res), body);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Return an active issued book and finalize any ₹5/day overdue fine.
 * Inputs: req with param id and optional returnIssueSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookIssue, increments LibraryBook.availableCopies, writes AuditLog.
 */
export async function returnIssueController(req: Request, res: Response, next: NextFunction) {
  try {
    const issueId = objectIdSchema.parse(req.params.id);
    const body = returnIssueSchema.parse(req.body ?? {});
    const data = await service.returnIssuedBook(actorFrom(res), issueId, body.notes);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Renew an active non-overdue issue within policy limits.
 * Inputs: req with param id and renewIssueSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookIssue dueAt/renewCount and writes AuditLog.
 */
export async function renewIssueController(req: Request, res: Response, next: NextFunction) {
  try {
    const issueId = objectIdSchema.parse(req.params.id);
    const body = renewIssueSchema.parse(req.body ?? {});
    const data = await service.renewIssuedBook(actorFrom(res), issueId, body.extraDays);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Mark an active issued book as lost.
 * Inputs: req with param id and optional markLostSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookIssue, adjusts LibraryBook copies, writes AuditLog.
 */
export async function markLostController(req: Request, res: Response, next: NextFunction) {
  try {
    const issueId = objectIdSchema.parse(req.params.id);
    const body = markLostSchema.parse(req.body ?? {});
    const data = await service.markIssueLost(actorFrom(res), issueId, body.notes);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Record offline settlement or waiver for a pending overdue fine.
 * Inputs: req with param id and settleFineSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookIssue fineStatus/fineNote and writes AuditLog.
 */
export async function settleFineController(req: Request, res: Response, next: NextFunction) {
  try {
    const issueId = objectIdSchema.parse(req.params.id);
    const body = settleFineSchema.parse(req.body);
    const data = await service.updateIssueFineStatus(actorFrom(res), issueId, body);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: List borrow requests targeting the librarian's department.
 * Inputs: req with manageRequestsQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentRequestsController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = manageRequestsQuerySchema.parse(req.query);
    const data = await service.listDepartmentRequests(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Approve and issue a pending cross-department borrow request.
 * Inputs: req with param id and fulfillRequestSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Issues book atomically, fulfills BookRequest, writes AuditLog.
 */
export async function fulfillRequestController(req: Request, res: Response, next: NextFunction) {
  try {
    const requestId = objectIdSchema.parse(req.params.id);
    const body = fulfillRequestSchema.parse(req.body ?? {});
    const data = await service.fulfillBorrowRequest(actorFrom(res), requestId, body);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Reject a pending borrow request with remarks.
 * Inputs: req with param id and rejectRequestSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates BookRequest and writes AuditLog.
 */
export async function rejectRequestController(req: Request, res: Response, next: NextFunction) {
  try {
    const requestId = objectIdSchema.parse(req.params.id);
    const body = rejectRequestSchema.parse(req.body);
    const data = await service.rejectBorrowRequest(actorFrom(res), requestId, body.remarks);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Browse targeted online book/study resources visible to the authenticated user.
 * Inputs: req with resourcesQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data } with resolved targeting profile and matched resources.
 * Side Effects: None (read-only).
 */
export async function browseResourcesController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = resourcesQuerySchema.parse(req.query);
    const data = await resourceService.browseTargetedOnlineResources(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: List accessible Class-Course mappings for filters and student course context.
 * Inputs: _req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function listAccessibleMappingsController(_req: Request, res: Response, next: NextFunction) {
  try {
    const items = await resourceService.listAccessibleCourseMappings(actorFrom(res));
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: List Class-Course mappings managed by the department's Faculty Librarian.
 * Inputs: req with manageMappingsQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentMappingsController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = manageMappingsQuerySchema.parse(req.query);
    const items = await resourceService.listDepartmentCourseMappings(actorFrom(res), query);
    res.json({ data: { items } });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Create a Department + Class + Course mapping inside the librarian's department.
 * Inputs: req with createCourseMappingSchema body, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Inserts ClassCourseMapping and writes AuditLog.
 */
export async function createCourseMappingController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = createCourseMappingSchema.parse(req.body);
    const data = await resourceService.createCourseMapping(actorFrom(res), body);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Soft-delete a Class-Course mapping owned by the librarian's department.
 * Inputs: req with param id, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Soft-deletes ClassCourseMapping and writes AuditLog.
 */
export async function deleteCourseMappingController(req: Request, res: Response, next: NextFunction) {
  try {
    const mappingId = objectIdSchema.parse(req.params.id);
    const data = await resourceService.deleteCourseMapping(actorFrom(res), mappingId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: List online resources owned by the librarian's department.
 * Inputs: req with manageResourcesQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentResourcesController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = manageResourcesQuerySchema.parse(req.query);
    const data = await resourceService.listDepartmentResources(actorFrom(res), query);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Create a department/class/course-mapped online resource.
 * Inputs: req with createOnlineResourceSchema body, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Inserts OnlineResource and writes AuditLog.
 */
export async function createDepartmentResourceController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = createOnlineResourceSchema.parse(req.body);
    const data = await resourceService.createDepartmentResource(actorFrom(res), body);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Update an online resource owned by the librarian's department.
 * Inputs: req with param id and updateOnlineResourceSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates OnlineResource and writes AuditLog.
 */
export async function updateDepartmentResourceController(req: Request, res: Response, next: NextFunction) {
  try {
    const resourceId = objectIdSchema.parse(req.params.id);
    const body = updateOnlineResourceSchema.parse(req.body);
    const data = await resourceService.updateDepartmentResource(actorFrom(res), resourceId, body);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Soft-delete an online resource owned by the librarian's department.
 * Inputs: req with param id and optional deleteBookSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Soft-deletes OnlineResource and writes AuditLog.
 */
export async function deleteDepartmentResourceController(req: Request, res: Response, next: NextFunction) {
  try {
    const resourceId = objectIdSchema.parse(req.params.id);
    const body = deleteBookSchema.parse(req.body ?? {});
    const data = await resourceService.deleteDepartmentResource(actorFrom(res), resourceId, body.reason);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Return the signed-in borrower's Library No-Dues Clearance summary.
 * Inputs: _req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data } clearance report.
 * Side Effects: None (read-only).
 */
export async function getMyClearanceController(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await advancedService.getMyLibraryClearance(actorFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Let a department Faculty Librarian check No-Dues Clearance for any borrower by Login ID or Student ID.
 * Inputs: req with clearanceLookupQuerySchema query params, res Express response, next Express next callback.
 * Outputs: JSON { data } containing departmentClearance and collegeWideClearance.
 * Side Effects: None (read-only).
 */
export async function checkBorrowerClearanceController(req: Request, res: Response, next: NextFunction) {
  try {
    const query = clearanceLookupQuerySchema.parse(req.query);
    const data = await advancedService.checkBorrowerClearanceAsLibrarian(
      actorFrom(res),
      query.departmentId,
      query.identifier,
    );
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Fetch the configurable LibraryPolicy for the librarian's department.
 * Inputs: req with query.departmentId, res Express response, next Express next callback.
 * Outputs: JSON { data } policy object.
 * Side Effects: None (read-only).
 */
export async function getDepartmentPolicyController(req: Request, res: Response, next: NextFunction) {
  try {
    const { departmentId } = departmentOnlyQuerySchema.parse(req.query);
    const data = await advancedService.getManagedDepartmentPolicy(actorFrom(res), departmentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Update role-wise limits, default loan days, grace days, and holidays for a department library.
 * Inputs: req with updateLibraryPolicySchema body, res Express response, next Express next callback.
 * Outputs: JSON { data } updated policy.
 * Side Effects: Upserts LibraryPolicy and writes AuditLog.
 */
export async function updateDepartmentPolicyController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = updateLibraryPolicySchema.parse(req.body);
    const data = await advancedService.updateManagedDepartmentPolicy(actorFrom(res), body);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Bulk import physical books via CSV text into the librarian's department.
 * Inputs: req with bulkCsvImportSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data } import counts and row errors.
 * Side Effects: Inserts LibraryBook records and writes AuditLog.
 */
export async function bulkImportBooksController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = bulkCsvImportSchema.parse(req.body);
    const data = await advancedService.bulkImportBooksCsv(actorFrom(res), body.departmentId, body.csvText);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Bulk import Class-Course mappings via CSV text into the librarian's department.
 * Inputs: req with bulkCsvImportSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data } import counts and row errors.
 * Side Effects: Inserts ClassCourseMapping records and writes AuditLog.
 */
export async function bulkImportMappingsController(req: Request, res: Response, next: NextFunction) {
  try {
    const body = bulkCsvImportSchema.parse(req.body);
    const data = await advancedService.bulkImportMappingsCsv(actorFrom(res), body.departmentId, body.csvText);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Export department overdue issues and pending fines as a CSV payload.
 * Inputs: req with query.departmentId, res Express response, next Express next callback.
 * Outputs: JSON { data: { filename, csv } }.
 * Side Effects: None (read-only).
 */
export async function exportDefaultersCsvController(req: Request, res: Response, next: NextFunction) {
  try {
    const { departmentId } = departmentOnlyQuerySchema.parse(req.query);
    const data = await advancedService.exportDepartmentDefaultersCsv(actorFrom(res), departmentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Toggle bookmark status for an online resource for the authenticated user.
 * Inputs: req with param id and toggleBookmarkSchema body, res Express response, next Express next callback.
 * Outputs: JSON { data: { resourceId, bookmarked } }.
 * Side Effects: Inserts or deletes ResourceBookmark.
 */
export async function toggleResourceBookmarkController(req: Request, res: Response, next: NextFunction) {
  try {
    const resourceId = objectIdSchema.parse(req.params.id);
    const body = toggleBookmarkSchema.parse(req.body ?? {});
    const data = await advancedService.toggleResourceBookmark(actorFrom(res), resourceId, body.note);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Track when an eligible user opens an online resource link.
 * Inputs: req with param id, res Express response, next Express next callback.
 * Outputs: JSON { data: { resourceId, viewCount } }.
 * Side Effects: Increments OnlineResource.viewCount.
 */
export async function trackResourceOpenController(req: Request, res: Response, next: NextFunction) {
  try {
    const resourceId = objectIdSchema.parse(req.params.id);
    const data = await advancedService.trackResourceOpen(actorFrom(res), resourceId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Sync due-soon/overdue reminders and list the signed-in borrower's in-app alerts.
 * Inputs: _req Express request, res Express response, next Express next callback.
 * Outputs: JSON { data: { unreadCount, items, externalProvidersConfigured } }.
 * Side Effects: Inserts missing due_soon/overdue in-app alerts.
 */
export async function listMyAlertsController(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await advancedService.listMyAlertsAndSyncReminders(actorFrom(res));
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Mark an in-app library alert as read by its recipient.
 * Inputs: req with param id, res Express response, next Express next callback.
 * Outputs: JSON { data }.
 * Side Effects: Updates LibraryAlert.isRead.
 */
export async function markMyAlertReadController(req: Request, res: Response, next: NextFunction) {
  try {
    const alertId = objectIdSchema.parse(req.params.id);
    const data = await advancedService.markMyAlertRead(actorFrom(res), alertId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Dispatch a manual reminder alert (in-app live; SMS/WhatsApp logged honestly as provider_not_configured).
 * Inputs: req with param id and sendAlertSchema body, res Express response, next Express next callback.
 * Outputs: JSON 201 { data }.
 * Side Effects: Inserts LibraryAlert and writes AuditLog.
 */
export async function sendIssueReminderController(req: Request, res: Response, next: NextFunction) {
  try {
    const issueId = objectIdSchema.parse(req.params.id);
    const body = sendAlertSchema.parse(req.body ?? {});
    const data = await advancedService.sendIssueReminderAlert(actorFrom(res), issueId, body.channel, body.message);
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: List recent alert logs / outbox records for the librarian's department.
 * Inputs: req with query.departmentId, res Express response, next Express next callback.
 * Outputs: JSON { data: { items } }.
 * Side Effects: None (read-only).
 */
export async function listDepartmentAlertsController(req: Request, res: Response, next: NextFunction) {
  try {
    const { departmentId } = departmentOnlyQuerySchema.parse(req.query);
    const data = await advancedService.listDepartmentAlertLog(actorFrom(res), departmentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Retry dispatching a failed or unconfigured SMS/WhatsApp LibraryAlert via configured webhook.
 * Inputs: req with param id, res Express response, next Express next callback.
 * Outputs: JSON { data } updated alert status.
 * Side Effects: Dispatches webhook if configured and updates LibraryAlert.
 */
export async function retryDepartmentAlertController(req: Request, res: Response, next: NextFunction) {
  try {
    const alertId = objectIdSchema.parse(req.params.id);
    const data = await advancedService.retryDepartmentAlert(actorFrom(res), alertId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Expose pending library fines for a student via the Finance integration contract (yash-finance hook).
 * Inputs: req with param studentId, res Express response, next Express next callback.
 * Outputs: JSON { data } LibraryFinanceContractPayload.
 * Side Effects: None (read-only).
 */
export async function getFinanceFineContractController(req: Request, res: Response, next: NextFunction) {
  try {
    const studentId = String(req.params.studentId ?? '').trim();
    if (!studentId || studentId.length > 80) {
      res.status(400).json({ error: 'Invalid Student ID.' });
      return;
    }
    const data = await contracts.getFinanceContractForStudent(actorFrom(res), studentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}


/**
 * Purpose: Expose read-only child library circulation & clearance for verified parents (fail-closed until shivank-parent connects).
 * Inputs: req with param studentId, res Express response, next Express next callback.
 * Outputs: JSON { data } ParentChildLibraryPayload.
 * Side Effects: None (read-only).
 */
export async function getParentChildLibraryContractController(req: Request, res: Response, next: NextFunction) {
  try {
    const studentId = String(req.params.studentId ?? '').trim();
    if (!studentId || studentId.length > 80) {
      res.status(400).json({ error: 'Invalid Student ID.' });
      return;
    }
    const data = await contracts.getParentChildLibraryContract(actorFrom(res), studentId);
    res.json({ data });
  } catch (error) {
    next(error);
  }
}

export async function restoreDepartmentBookController(req: Request, res: Response, next: NextFunction) {
  try {
    const bookId = objectIdSchema.parse(req.params.id);
    const data = await service.restoreDepartmentBook(actorFrom(res), bookId);
    res.json({ data });
  } catch (error) { next(error); }
}

export async function restoreCourseMappingController(req: Request, res: Response, next: NextFunction) {
  try {
    const mappingId = objectIdSchema.parse(req.params.id);
    const data = await resourceService.restoreCourseMapping(actorFrom(res), mappingId);
    res.json({ data });
  } catch (error) { next(error); }
}

export async function restoreDepartmentResourceController(req: Request, res: Response, next: NextFunction) {
  try {
    const resourceId = objectIdSchema.parse(req.params.id);
    const data = await resourceService.restoreDepartmentResource(actorFrom(res), resourceId);
    res.json({ data });
  } catch (error) { next(error); }
}
