import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultWebsiteContent } from '../../../modules/shivank-admin/shared/websiteContent.js';
import { websiteContentSchema, websiteSectionSchemas } from '../../../modules/shivank-admin/backend/src/websiteContentValidation.js';

test('defaultWebsiteContent passes strict websiteContentSchema and every section schema', () => {
  const parsed = websiteContentSchema.safeParse(defaultWebsiteContent);
  assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues));

  for (const [key, schema] of Object.entries(websiteSectionSchemas)) {
    const value = defaultWebsiteContent[key as keyof typeof defaultWebsiteContent];
    const sectionParsed = schema.safeParse(value);
    assert.equal(sectionParsed.success, true, `Section ${key} failed Zod validation`);
  }
});
