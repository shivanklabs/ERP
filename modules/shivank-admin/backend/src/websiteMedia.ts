import mongoose from 'mongoose';
export { websiteImageMatchesMime } from './websitePolicy.js';

export const WEBSITE_MEDIA_BUCKET = 'websiteMedia';
export const MAX_WEBSITE_IMAGE_BYTES = 5 * 1024 * 1024;
export const WEBSITE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Purpose: Open or return the GridFSBucket used for storing uploaded public website images.
 * Inputs: None (reads active mongoose.connection.db).
 * Outputs: Configured MongoDB GridFSBucket instance for websiteMedia.
 * Side Effects: Throws if MongoDB connection is not initialized.
 */
export function getWebsiteMediaBucket() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected.');
  return new mongoose.mongo.GridFSBucket(db, { bucketName: WEBSITE_MEDIA_BUCKET });
}
