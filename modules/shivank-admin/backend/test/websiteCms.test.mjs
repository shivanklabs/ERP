import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultWebsiteContent } from '../../shared/websiteContent.ts';
import { isSafeWebsiteHref, websiteImageMatchesMime } from '../src/websitePolicy.ts';

test('defaultWebsiteContent includes all required sections with unique layout IDs and orders', () => {
  const expectedSections = [
    'identity',
    'header',
    'hero',
    'about',
    'notices',
    'admissions',
    'academics',
    'campus',
    'portals',
    'testimonials',
    'footer',
    'inquiry',
    'layout',
    'copy',
  ];
  for (const key of expectedSections) {
    assert.ok(key in defaultWebsiteContent, `Missing defaultWebsiteContent section: ${key}`);
  }
  assert.equal(defaultWebsiteContent.layout.length, 8);
  assert.equal(new Set(defaultWebsiteContent.layout.map((entry) => entry.id)).size, 8);
  assert.equal(new Set(defaultWebsiteContent.layout.map((entry) => entry.order)).size, 8);
});

test('isSafeWebsiteHref allows safe destinations and blocks XSS or insecure URLs', () => {
  assert.equal(isSafeWebsiteHref('#academics'), true);
  assert.equal(isSafeWebsiteHref('tel:+91-92500-08494'), true);
  assert.equal(isSafeWebsiteHref('/erp'), true);
  assert.equal(isSafeWebsiteHref('/exam'), true);
  assert.equal(isSafeWebsiteHref('/finance'), true);
  assert.equal(isSafeWebsiteHref('https://www.dpgdegreecollege.com'), true);

  assert.equal(isSafeWebsiteHref('javascript:alert(1)'), false);
  assert.equal(isSafeWebsiteHref('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeWebsiteHref('http://insecure.example.com'), false);
  assert.equal(isSafeWebsiteHref('/unknown-route'), false);
});

test('websiteImageMatchesMime verifies JPEG, PNG, and WebP magic bytes and rejects spoofed files', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'ascii');
  const svgSpoof = Buffer.from('<svg onload="alert(1)"></svg>', 'utf8');

  assert.equal(websiteImageMatchesMime(png, 'image/png'), true);
  assert.equal(websiteImageMatchesMime(jpg, 'image/jpeg'), true);
  assert.equal(websiteImageMatchesMime(webp, 'image/webp'), true);

  assert.equal(websiteImageMatchesMime(svgSpoof, 'image/png'), false);
  assert.equal(websiteImageMatchesMime(svgSpoof, 'image/jpeg'), false);
  assert.equal(websiteImageMatchesMime(png, 'image/jpeg'), false);
  assert.equal(websiteImageMatchesMime(png, 'image/svg+xml'), false);
});
