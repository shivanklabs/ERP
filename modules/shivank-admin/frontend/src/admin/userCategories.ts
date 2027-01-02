import type { UserRecord } from './adminTypes';

export type UserCategoryKey =
  | 'leadership'
  | 'academic_heads'
  | 'officers_staff'
  | 'faculty'
  | 'students'
  | 'parents'
  | 'other';

export type UserCategoryDef = {
  key: UserCategoryKey;
  label: string;
  hint: string;
  roles: readonly string[];
};

export type UserCategoryGroup = UserCategoryDef & {
  items: UserRecord[];
};

export const USER_CATEGORY_DEFS: readonly UserCategoryDef[] = [
  {
    key: 'leadership',
    label: 'Leadership & Administration',
    hint: 'IT Cell admins and principal',
    roles: ['IT_CELL_ADMIN', 'PRINCIPAL'],
  },
  {
    key: 'academic_heads',
    label: 'Deans & HODs',
    hint: 'Department academic heads',
    roles: ['DEAN', 'HOD'],
  },
  {
    key: 'officers_staff',
    label: 'Officers & Staff',
    hint: 'Exam cell, finance, library, and office staff',
    roles: ['EXAM_ADMIN', 'STAFF'],
  },
  {
    key: 'faculty',
    label: 'Faculty & Mentors',
    hint: 'Teaching faculty and class mentors',
    roles: ['CLASS_MENTOR', 'FACULTY'],
  },
  {
    key: 'students',
    label: 'Students',
    hint: 'Enrolled student accounts',
    roles: ['STUDENT'],
  },
  {
    key: 'parents',
    label: 'Parents & Guardians',
    hint: 'Linked guardian accounts',
    roles: ['PARENT'],
  },
  {
    key: 'other',
    label: 'Other Accounts',
    hint: 'Accounts with custom or unassigned roles',
    roles: [],
  },
];

/**
 * Purpose: Determine the single primary display category for a user account by highest-priority role.
 * Inputs: UserRecord containing role assignments.
 * Outputs: Matching UserCategoryKey (defaults to 'other' if no known role is present).
 * Side Effects: None.
 */
export function classifyUserCategory(item: UserRecord): UserCategoryKey {
  const roleSet = new Set(item.assignments.map((entry) => entry.role));
  for (const def of USER_CATEGORY_DEFS) {
    if (def.roles.some((role) => roleSet.has(role))) {
      return def.key;
    }
  }
  return 'other';
}

/**
 * Purpose: Group a flat list of user records into ordered, non-empty role categories without duplicates.
 * Inputs: Array of UserRecord items.
 * Outputs: Ordered array of UserCategoryGroup entries containing matching users.
 * Side Effects: None.
 */
export function groupUsersByCategory(users: readonly UserRecord[]): UserCategoryGroup[] {
  const buckets = new Map<UserCategoryKey, UserRecord[]>();
  for (const item of users) {
    const key = classifyUserCategory(item);
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }
  return USER_CATEGORY_DEFS
    .map((def) => ({ ...def, items: buckets.get(def.key) ?? [] }))
    .filter((group) => group.items.length > 0);
}
