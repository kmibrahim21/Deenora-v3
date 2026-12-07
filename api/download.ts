import { Request, Response } from 'express';
import crypto from 'crypto';

// In-memory token store for transient file downloads (auto-expires in 3 minutes)
interface DownloadItem {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  createdAt: number;
}

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_CACHE_ENTRIES = 50;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/zip',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'application/octet-stream'
]);

const downloadCache = new Map<string, DownloadItem>();

function sanitizeFilename(raw: unknown): string {
  const cleaned = String(raw || 'document.pdf')
    .replace(/[\r\n\0]/g, '')
    .replace(/[/\\]/g, '_')
    .replace(/["<>|:*?]/g, '')
    .trim()
    .slice(0, 180);
  return cleaned || 'document.pdf';
}

function sanitizeMimeType(raw: unknown): string {
  const normalized = String(raw || 'application/pdf').split(';')[0].trim().toLowerCase();
  return ALLOWED_MIME_TYPES.has(normalized) ? normalized : 'application/octet-stream';
}

// Clean up expired items periodically
setInterval(() => {
  const now = Date.now();
  for (const [token, item] of downloadCache.entries()) {
    if (now - item.createdAt > 3 * 60 * 1000) {
      downloadCache.delete(token);
    }
  }
}, 60 * 1000);

export default async function handler(req: Request, res: Response) {
  // POST: Register a download item and receive a short-lived download token
  if (req.method === 'POST') {
    try {
      const { base64, filename = 'document.pdf', mimeType = 'application/pdf' } = req.body || {};
      if (!base64 || typeof base64 !== 'string') {
        return res.status(400).json({ error: 'Base64 data is required' });
      }

      const cleanBase64 = base64.includes(',') ? base64.split(',')[1] : base64;
      const estimatedBytes = Math.ceil((cleanBase64.length * 3) / 4);
      if (estimatedBytes > MAX_DOWNLOAD_BYTES) {
        return res.status(413).json({ error: 'File exceeds maximum allowed size (25MB)' });
      }

      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.length > MAX_DOWNLOAD_BYTES) {
        return res.status(413).json({ error: 'File exceeds maximum allowed size (25MB)' });
      }

      // Evict oldest entry if cache is at capacity
      if (downloadCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = downloadCache.keys().next().value;
        if (oldestKey) downloadCache.delete(oldestKey);
      }

      const token = `dl_${crypto.randomBytes(24).toString('hex')}`;
      const safeName = sanitizeFilename(filename);
      const safeMime = sanitizeMimeType(mimeType);

      downloadCache.set(token, {
        buffer,
        filename: safeName,
        mimeType: safeMime,
        createdAt: Date.now()
      });

      return res.status(200).json({
        token,
        downloadUrl: `/api/download?token=${token}&filename=${encodeURIComponent(safeName)}`
      });
    } catch (err: any) {
      console.error('[DownloadHandler] POST Error:', err);
      return res.status(500).json({ error: 'Failed to stage download' });
    }
  }

  // GET: Serve the staged file with attachment header (triggers native Android DownloadManager)
  if (req.method === 'GET') {
    try {
      const token = String(req.query.token || '').trim();
      if (!token || !/^dl_[0-9a-f]{48}$/.test(token) || !downloadCache.has(token)) {
        return res.status(404).send('Download link expired or not found. Please try generating again.');
      }

      const item = downloadCache.get(token)!;
      // Retain token for 5 minutes so mobile browsers and download managers can finish multi-part/reconnect requests
      setTimeout(() => {
        downloadCache.delete(token);
      }, 5 * 60 * 1000);

      const safeFilename = encodeURIComponent(item.filename).replace(/['()]/g, escape);
      res.setHeader('Content-Type', item.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${item.filename}"; filename*=UTF-8''${safeFilename}`);
      res.setHeader('Content-Length', item.buffer.length.toString());
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.status(200).send(item.buffer);
    } catch (err: any) {
      console.error('[DownloadHandler] GET Error:', err);
      return res.status(500).send('Error delivering file');
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
