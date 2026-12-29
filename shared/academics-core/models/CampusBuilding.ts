import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Canonical CampusBuilding model storing fixed GPS coordinates and room prefixes for institutional geofencing.
 * Inputs: Managed by IT_CELL_ADMIN / PRINCIPAL / DEAN via /api/attendance/buildings.
 * Outputs: CampusBuilding Mongoose model using the existing `campusbuildings` collection.
 * Side Effects: Enforces unique active building code index in MongoDB.
 */
const campusBuildingSchema = new Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    defaultRadiusMeters: { type: Number, required: true, default: 50, min: 10, max: 500 },
    roomPrefixes: { type: [String], default: [] },
    status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false, collection: 'campusbuildings' },
);

campusBuildingSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type CampusBuildingDoc = InferSchemaType<typeof campusBuildingSchema>;
export const CampusBuilding = (mongoose.models.CampusBuilding as mongoose.Model<CampusBuildingDoc>) || model('CampusBuilding', campusBuildingSchema);
