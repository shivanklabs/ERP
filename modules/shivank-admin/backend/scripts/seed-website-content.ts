import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import mongoose from 'mongoose';
import { defaultWebsiteContent } from '../../shared/websiteContent.js';
import { WebsiteContentModel } from '../../database/models/WebsiteContent.js';

for (const candidate of ['../../.env', 'apps/api/.env', '.env']) {
  if (!process.env.MONGODB_URI && existsSync(candidate)) {
    loadEnvFile(candidate);
  }
}

/**
 * Purpose: Idempotently insert the initial public college website content document into MongoDB if absent.
 * Inputs: MONGODB_URI environment variable.
 * Outputs: Writes status line to stdout without overwriting existing published content.
 * Side Effects: Connects to MongoDB, upserts WebsiteContent key 'public-site' on insert only, and disconnects.
 */
async function seedWebsiteContent(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI is required.');
  }

  await mongoose.connect(mongoUri);
  try {
    const result = await WebsiteContentModel.updateOne(
      { key: 'public-site' },
      { $setOnInsert: { key: 'public-site', content: defaultWebsiteContent, revision: 1, updatedBy: null } },
      { upsert: true },
    );
    process.stdout.write(
      result.upsertedCount ? 'Seeded initial public website content.\n' : 'Website content already exists; left it unchanged.\n',
    );
  } finally {
    await mongoose.disconnect();
  }
}

void seedWebsiteContent().catch((error) => {
  console.error('Failed to seed website content:', error instanceof Error ? error.message : error);
  process.exit(1);
});
