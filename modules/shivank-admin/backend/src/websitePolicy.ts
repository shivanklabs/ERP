const allowedPortalPaths = new Set(['/erp', '/admin', '/student', '/parent', '/library', '/exam', '/finance']);

/**
 * Purpose: Validate that a website link href points only to safe in-page anchors, telephone numbers, approved portal routes, or HTTPS URLs.
 * Inputs: Candidate href string.
 * Outputs: Boolean true when href matches an allowed safe destination.
 * Side Effects: None.
 */
export function isSafeWebsiteHref(value: string): boolean {
  if (/^#[a-zA-Z0-9_-]+$/.test(value)) return true;
  if (/^tel:\+?[0-9(). -]{5,24}$/.test(value)) return true;
  if (allowedPortalPaths.has(value)) return true;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Purpose: Verify uploaded image magic bytes match the declared JPEG, PNG, or WebP MIME type.
 * Inputs: Raw image Buffer and normalized Content-Type string.
 * Outputs: Boolean true when file signature matches the declared image MIME type.
 * Side Effects: None.
 */
export function websiteImageMatchesMime(bytes: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}
