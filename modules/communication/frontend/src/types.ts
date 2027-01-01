export type CommThreadType = 'ISSUE' | 'REQUEST' | 'COORDINATION' | 'NOTICE';
export type CommCategory =
  | 'DEPT_ISSUE'
  | 'ACADEMIC_WORK'
  | 'IT_SUPPORT'
  | 'PRINCIPAL_REQUEST'
  | 'INTER_DEPT_WORK'
  | 'EXAM_CELL'
  | 'FINANCE_CELL'
  | 'LIBRARY';
export type CommTargetCell =
  | 'NONE'
  | 'HOD'
  | 'DEAN'
  | 'PRINCIPAL'
  | 'IT_CELL'
  | 'EXAM_CELL'
  | 'FINANCE_CELL'
  | 'LIBRARY';
export type CommPriority = 'NORMAL' | 'HIGH' | 'URGENT';
export type CommStatus = 'OPEN' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'RESOLVED' | 'CLOSED';

export interface DepartmentSummary {
  id: string;
  code: string;
  name: string;
  hasHod?: boolean;
}

export interface CommActorMeta {
  id: string;
  loginId: string;
  displayName: string;
  primaryRole: string;
  isAdmin: boolean;
  isPrincipal: boolean;
  isDean: boolean;
  isInstitutionalDean: boolean;
  deanDepartmentIds: string[];
  isHod: boolean;
  hodDepartmentIds: string[];
  isFaculty: boolean;
  facultyDepartmentIds: string[];
  isStudent: boolean;
  studentDepartmentIds: string[];
  isExamAdmin: boolean;
  isFinanceStaff: boolean;
  isLibrarian: boolean;
  allowedTargets: CommTargetCell[];
  facultyCrossDeptRequestOnly: boolean;
  studentPrincipalRequestOnly: boolean;
}

export interface CommMetaResponse {
  actor: CommActorMeta;
  departments: DepartmentSummary[];
  ws: { connectedUsers: number; connectedSockets: number };
}

export interface CommThreadListItem {
  id: string;
  threadCode: string;
  type: CommThreadType;
  category: CommCategory;
  priority: CommPriority;
  status: CommStatus;
  subject: string;
  originDepartment: { code: string; name: string } | null;
  originDepartmentId: string | null;
  targetDepartment: { code: string; name: string } | null;
  targetDepartmentId: string | null;
  targetCell: CommTargetCell;
  createdById: string;
  createdByRole: string;
  createdByName: string;
  lastMessagePreview: string;
  lastMessageAt: string;
  messageCount: number;
  resolutionNote: string;
  participantCount: number;
}

export interface CommMessageItem {
  id: string;
  senderId: string;
  senderLoginId: string;
  senderName: string;
  senderRole: string;
  kind: 'TEXT' | 'STATUS_CHANGE' | 'SYSTEM';
  body: string;
  statusFrom: string | null;
  statusTo: string | null;
  isWithdrawn?: boolean;
  createdAt: string;
}

export interface CommThreadDetail {
  thread: {
    id: string;
    threadCode: string;
    type: CommThreadType;
    category: CommCategory;
    priority: CommPriority;
    status: CommStatus;
    subject: string;
    originDepartment: { code: string; name: string } | null;
    targetDepartment: { code: string; name: string } | null;
    targetCell: CommTargetCell;
    createdById: string;
    createdByRole: string;
    createdByName: string;
    resolutionNote: string;
    resolvedAt: string | null;
    participants: Array<{ userId: string; loginId: string; displayName: string; role: string }>;
    canUpdateStatus: boolean;
  };
  messages: CommMessageItem[];
}

export interface DirectoryContact {
  id: string;
  loginId: string;
  displayName: string;
  roles: string[];
  departmentCodes: string[];
  isFinanceStaff: boolean;
  isLibrarian: boolean;
}

export interface CommListResponse {
  items: CommThreadListItem[];
  total: number;
  page: number;
  limit: number;
  summary: { open: number; inReview: number; resolved: number; urgent: number };
}

export type CommWsIncoming =
  | { event: 'connected'; userId: string; timestamp: string }
  | { event: 'thread:created'; threadId: string; threadCode: string; subject: string; status: CommStatus; targetCell: CommTargetCell; timestamp: string }
  | { event: 'message:created'; threadId: string; message: CommMessageItem; timestamp: string }
  | { event: 'thread:status'; threadId: string; status: CommStatus; resolutionNote: string; updatedBy: string; timestamp: string }
  | { event: 'group:created'; groupId: string; groupCode: string; groupType?: CommGroupType; name: string; timestamp: string }
  | { event: 'group:message'; groupId: string; message: CommGroupMessageItem; timestamp: string }
  | { event: 'broadcast:pending'; broadcastId: string; broadcastCode: string; title: string; category: string; timestamp: string }
  | { event: 'broadcast:published'; broadcastId: string; broadcastCode: string; title: string; category: string; priority: string; timestamp: string }
  | { event: 'broadcast:recalled'; broadcastId: string; broadcastCode: string; reason?: string; timestamp: string }
  | { event: 'message:recalled'; threadId: string; messageId: string; timestamp: string }
  | { event: 'group:message_recalled'; groupId: string; messageId: string; timestamp: string }
  | {
      event: 'communicator:ping';
      pingId: string;
      fromUserId: string;
      fromName: string;
      fromRole: string;
      location: string;
      reason: string;
      urgency: 'NORMAL' | 'URGENT';
      timestamp: string;
    }
  | { event: 'pong'; timestamp: string };

export interface IncomingCommPing {
  pingId: string;
  fromName: string;
  fromRole: string;
  location: string;
  reason: string;
  urgency: 'NORMAL' | 'URGENT';
  timestamp: string;
}

export type CommGroupType = 'STUDENT_CHAT' | 'FACULTY_OFFICIAL';

export interface CommGroupJoinRequest {
  userId: string;
  loginId: string;
  displayName: string;
  role: string;
  note: string;
  requestedAt: string;
}

export interface CommGroupSummary {
  id: string;
  groupCode: string;
  groupType: CommGroupType;
  name: string;
  classLabel: string;
  description: string;
  departmentId: string;
  department: { code: string; name: string } | null;
  announcementOnly: boolean;
  memberCount: number;
  lastMessagePreview: string;
  lastMessageAt: string;
  messageCount: number;
  canPost: boolean;
  isGroupAdmin: boolean;
  isMember?: boolean;
  joinRequestStatus?: 'NONE' | 'PENDING';
  pendingJoinRequestCount?: number;
  joinRequests?: CommGroupJoinRequest[];
}

export interface CommGroupMessageItem {
  id: string;
  senderId: string;
  senderLoginId: string;
  senderName: string;
  senderRole: string;
  body: string;
  isAnnouncement: boolean;
  isWithdrawn?: boolean;
  createdAt: string;
}

export interface CommGroupMember {
  id: string;
  loginId: string;
  displayName: string;
  roles: string[];
  departmentCodes: string[];
  isGroupAdmin: boolean;
}

export interface CommGroupDetail {
  group: {
    id: string;
    groupCode: string;
    groupType: CommGroupType;
    name: string;
    classLabel: string;
    description: string;
    department: { code: string; name: string } | null;
    announcementOnly: boolean;
    memberCount: number;
    canPost: boolean;
    isGroupAdmin: boolean;
    members: CommGroupMember[];
  };
  messages: CommGroupMessageItem[];
}

export type BroadcastCategory =
  | 'DATESHEET'
  | 'EXAM_NOTICE'
  | 'LOW_ATTENDANCE'
  | 'FINE_ALERT'
  | 'GENERAL_NOTICE'
  | 'URGENT_CIRCULAR';

export interface CommBroadcastAttachment {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'IMAGE' | 'PDF';
}

export interface CommBroadcastItem {
  id: string;
  broadcastCode: string;
  refNumber?: string;
  formatMode?: 'FORMAL' | 'INFORMAL';
  title: string;
  body: string;
  category: BroadcastCategory;
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
  status: 'DRAFT' | 'PENDING_HOD' | 'APPROVED' | 'REJECTED' | 'RECALLED';
  departmentId: string;
  department: { code: string; name: string } | null;
  targetAudience: 'ALL_DEPT' | 'STUDENTS' | 'FACULTY' | 'GROUP';
  attachments?: CommBroadcastAttachment[];
  createdById?: string;
  createdByName: string;
  createdByRole: string;
  reviewedByName: string;
  reviewNote: string;
  publishedAt: string | null;
  undoWindowUntil?: string | null;
  recalledAt?: string | null;
  recallReason?: string;
  externalDispatchStatus: 'NOT_REQUIRED' | 'QUEUED_PROVIDER' | 'SENT';
  acknowledgedCount: number;
  acknowledgedByMe: boolean;
  canReview: boolean;
  canUndo?: boolean;
  canRecall?: boolean;
  createdAt: string;
}
