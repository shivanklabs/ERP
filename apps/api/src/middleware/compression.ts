import type { Request, Response, NextFunction } from 'express';
import { createBrotliCompress, createGzip, constants as zlibConstants } from 'node:zlib';

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_CONTENT_TYPE = /^(?:application\/json|text\/|application\/javascript|application\/xml|image\/svg\+xml)/i;

/**
 * Purpose: Zero-dependency Express compression middleware using Node's native `node:zlib` (Brotli preferred, Gzip fallback).
 * Skips static asset streams (/assets/, /images/ — compressed at Render/Cloudflare edge), small payloads (<1KB),
 * binary/media/GridFS streams, 204/304, HEAD, already-encoded, and `no-transform` responses.
 * Safely forwards backpressure `drain` events and write callbacks so multi-chunk streams >64KB can never deadlock.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Streams compressed response body with exact Content-Encoding and Vary: Accept-Encoding headers.
 * Side Effects: Wraps res.write/res.end only for non-static compressible responses >= 1024 bytes.
 */
export function createCompressionMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (
      req.method === 'HEAD' ||
      req.headers.upgrade ||
      req.path.startsWith('/assets/') ||
      req.path.startsWith('/images/')
    ) {
      next();
      return;
    }

    const acceptEncoding = String(req.headers['accept-encoding'] ?? '').toLowerCase();
    const useBrotli = acceptEncoding.includes('br');
    const useGzip = !useBrotli && acceptEncoding.includes('gzip');
    if (!useBrotli && !useGzip) {
      next();
      return;
    }

    res.append('Vary', 'Accept-Encoding');

    const origEnd = res.end.bind(res);
    const origWrite = res.write.bind(res);
    let decided = false;
    let compressor: ReturnType<typeof createBrotliCompress> | ReturnType<typeof createGzip> | null = null;
    const chunks: Buffer[] = [];
    let bufferedBytes = 0;

    function shouldCompress(): boolean {
      if (res.statusCode === 204 || res.statusCode === 304) return false;
      if (res.headersSent) return false;
      if (res.getHeader('Content-Encoding')) return false;
      const cacheControl = String(res.getHeader('Cache-Control') ?? '').toLowerCase();
      if (cacheControl.includes('no-transform')) return false;
      const contentType = String(res.getHeader('Content-Type') ?? '');
      return COMPRESSIBLE_CONTENT_TYPE.test(contentType);
    }

    function flushUncompressed(finalChunk?: Buffer): void {
      if (chunks.length > 0) {
        for (const c of chunks) origWrite(c);
        chunks.length = 0;
      }
      if (finalChunk) origEnd(finalChunk);
      else origEnd();
    }

    function initCompressor(): void {
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', useBrotli ? 'br' : 'gzip');
      const stream = useBrotli
        ? createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
        : createGzip({ level: 5 });
      stream.on('data', (chunk: Buffer) => {
        if (!res.writableEnded) origWrite(chunk);
      });
      // Critical: forward backpressure drain from zlib compressor to Express response so pipe() never deadlocks.
      stream.on('drain', () => {
        res.emit('drain');
      });
      stream.on('end', () => {
        if (!res.writableEnded) origEnd();
      });
      stream.on('error', () => {
        if (!res.writableEnded) origEnd();
      });
      compressor = stream;
    }

    res.write = ((chunk: unknown, encodingOrCb?: unknown, maybeCb?: unknown): boolean => {
      const cb = typeof encodingOrCb === 'function' ? (encodingOrCb as () => void) : typeof maybeCb === 'function' ? (maybeCb as () => void) : undefined;
      const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : 'utf8';

      if (compressor) {
        const ok = compressor.write(chunk as Buffer, enc, cb);
        return ok;
      }
      if (decided) {
        return origWrite(chunk as Buffer, enc, cb);
      }

      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc);
      chunks.push(buf);
      bufferedBytes += buf.length;
      if (bufferedBytes >= MIN_COMPRESS_BYTES) {
        decided = true;
        if (shouldCompress()) {
          initCompressor();
          let ok = true;
          for (const c of chunks) {
            ok = compressor!.write(c);
          }
          chunks.length = 0;
          if (cb) cb();
          return ok;
        }
        let ok = true;
        for (const c of chunks) ok = origWrite(c);
        chunks.length = 0;
        if (cb) cb();
        return ok;
      }
      if (cb) cb();
      return true;
    }) as typeof res.write;

    res.end = ((chunk?: unknown, encodingOrCb?: unknown, maybeCb?: unknown): Response => {
      const cb = typeof encodingOrCb === 'function' ? (encodingOrCb as () => void) : typeof maybeCb === 'function' ? (maybeCb as () => void) : undefined;
      const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : 'utf8';

      if (compressor) {
        if (chunk !== undefined && typeof chunk !== 'function') {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc);
          compressor.end(buf, cb);
        } else {
          compressor.end(cb);
        }
        return res;
      }
      if (decided) {
        if (chunk !== undefined && typeof chunk !== 'function') {
          return origEnd(chunk as Buffer, enc, cb);
        }
        return origEnd(cb);
      }
      decided = true;
      const finalBuf =
        chunk !== undefined && typeof chunk !== 'function'
          ? (Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc))
          : undefined;
      const total = bufferedBytes + (finalBuf?.length ?? 0);
      if (total >= MIN_COMPRESS_BYTES && shouldCompress()) {
        initCompressor();
        for (const c of chunks) compressor!.write(c);
        chunks.length = 0;
        if (finalBuf) compressor!.end(finalBuf, cb);
        else compressor!.end(cb);
        return res;
      }
      flushUncompressed(finalBuf);
      if (cb) cb();
      return res;
    }) as typeof res.end;

    next();
  };
}
