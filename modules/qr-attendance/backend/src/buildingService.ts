import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { CampusBuilding } from '../../database/models/CampusBuilding.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import { DEFAULT_RADIUS_METERS } from '../../shared/qrCrypto.js';
import type { CampusBuildingDto } from '../../shared/types.js';
import {
  assertObjectId,
  BUILDING_ADMIN_ROLES,
  hasRole,
  QrAttendanceError,
  writeSystemAudit,
} from './qrShared.js';

/**
 * Purpose: List campus buildings with GPS coordinates for geofence fallback selection and Admin management.
 * Inputs: Optional includeInactive flag.
 * Outputs: Array of CampusBuildingDto.
 * Side Effects: Reads CampusBuilding collection.
 */
export async function listCampusBuildings(includeInactive = false): Promise<CampusBuildingDto[]> {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!includeInactive) filter.status = 'active';
  const rows = await CampusBuilding.find(filter).sort({ code: 1 }).lean();
  return rows.map((b) => ({
    id: String(b._id),
    code: b.code,
    name: b.name,
    departmentId: b.departmentId ? String(b.departmentId) : null,
    lat: b.lat,
    lng: b.lng,
    defaultRadiusMeters: b.defaultRadiusMeters,
    roomPrefixes: [...(b.roomPrefixes ?? [])],
    status: b.status,
  }));
}

export async function createCampusBuilding(
  actor: Actor,
  input: {
    code: string;
    name: string;
    departmentId?: string | null;
    lat: number;
    lng: number;
    defaultRadiusMeters?: number;
    roomPrefixes?: string[];
  },
): Promise<CampusBuildingDto> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can manage campus buildings.');
  }
  const departmentId = input.departmentId && mongoose.isValidObjectId(input.departmentId) ? input.departmentId : null;
  try {
    const created = await CampusBuilding.create({
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      departmentId,
      lat: input.lat,
      lng: input.lng,
      defaultRadiusMeters: input.defaultRadiusMeters ?? DEFAULT_RADIUS_METERS,
      roomPrefixes: (input.roomPrefixes ?? []).map((p) => p.trim().toUpperCase()).filter(Boolean),
    });
    await writeSystemAudit(actor, 'QR_BUILDING_CREATED', `Added campus building ${created.code} (${created.name}).`, String(created._id), created.code);
    return {
      id: String(created._id),
      code: created.code,
      name: created.name,
      departmentId: created.departmentId ? String(created.departmentId) : null,
      lat: created.lat,
      lng: created.lng,
      defaultRadiusMeters: created.defaultRadiusMeters,
      roomPrefixes: [...created.roomPrefixes],
      status: created.status,
    };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      throw new QrAttendanceError(409, 'A building with this code already exists.');
    }
    throw error;
  }
}

export async function updateCampusBuilding(
  actor: Actor,
  id: string,
  patch: {
    name?: string;
    departmentId?: string | null;
    lat?: number;
    lng?: number;
    defaultRadiusMeters?: number;
    roomPrefixes?: string[];
    status?: 'active' | 'inactive';
  },
): Promise<CampusBuildingDto> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can manage campus buildings.');
  }
  assertObjectId(id, 'building ID');
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name.trim();
  if (patch.departmentId !== undefined) {
    update.departmentId = patch.departmentId && mongoose.isValidObjectId(patch.departmentId) ? patch.departmentId : null;
  }
  if (patch.lat !== undefined) update.lat = patch.lat;
  if (patch.lng !== undefined) update.lng = patch.lng;
  if (patch.defaultRadiusMeters !== undefined) update.defaultRadiusMeters = patch.defaultRadiusMeters;
  if (patch.roomPrefixes !== undefined) {
    update.roomPrefixes = patch.roomPrefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);
  }
  if (patch.status !== undefined) update.status = patch.status;

  const updated = await CampusBuilding.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: update },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) throw new QrAttendanceError(404, 'Campus building not found.');
  await writeSystemAudit(actor, 'QR_BUILDING_UPDATED', `Updated campus building ${updated.code}.`, String(updated._id), updated.code);
  return {
    id: String(updated._id),
    code: updated.code,
    name: updated.name,
    departmentId: updated.departmentId ? String(updated.departmentId) : null,
    lat: updated.lat,
    lng: updated.lng,
    defaultRadiusMeters: updated.defaultRadiusMeters,
    roomPrefixes: [...(updated.roomPrefixes ?? [])],
    status: updated.status,
  };
}

export async function deleteCampusBuilding(actor: Actor, id: string): Promise<void> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can delete campus buildings.');
  }
  assertObjectId(id, 'building ID');
  const activeSession = await QrAttendanceSession.exists({
    'locationRef.buildingId': id,
    status: { $in: ['LIVE', 'LOCKED'] },
  });
  if (activeSession) {
    throw new QrAttendanceError(400, 'Cannot archive this building while a live QR attendance session is active.');
  }
  const deleted = await CampusBuilding.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { deletedAt: new Date(), status: 'inactive' } },
    { new: true },
  ).lean();
  if (!deleted) throw new QrAttendanceError(404, 'Campus building not found.');
  await writeSystemAudit(actor, 'QR_BUILDING_DELETED', `Archived campus building ${deleted.code}.`, String(deleted._id), deleted.code);
}

/**
 * Purpose: Restore a previously archived campus building (10s Undo support).
 * Inputs: Authenticated Actor and building ObjectId string.
 * Outputs: Promise<CampusBuildingDto>.
 * Side Effects: Clears deletedAt and restores active status on CampusBuilding.
 */
export async function restoreCampusBuilding(actor: Actor, id: string): Promise<CampusBuildingDto> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can restore campus buildings.');
  }
  assertObjectId(id, 'building ID');
  const restored = await CampusBuilding.findOneAndUpdate(
    { _id: id, deletedAt: { $ne: null } },
    { $set: { deletedAt: null, status: 'active' } },
    { new: true },
  ).lean();
  if (!restored) throw new QrAttendanceError(404, 'Archived campus building not found.');
  await writeSystemAudit(actor, 'QR_BUILDING_RESTORED', `Restored campus building ${restored.code}.`, String(restored._id), restored.code);
  return {
    id: String(restored._id),
    code: restored.code,
    name: restored.name,
    departmentId: restored.departmentId ? String(restored.departmentId) : null,
    lat: restored.lat,
    lng: restored.lng,
    defaultRadiusMeters: restored.defaultRadiusMeters,
    roomPrefixes: [...(restored.roomPrefixes ?? [])],
    status: restored.status,
  };
}
