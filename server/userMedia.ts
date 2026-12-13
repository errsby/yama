/**
 * Content-addressed local user media storage (avatars & custom crate covers).
 * Zero external object-storage dependency: stores deduplicated image files on local disk
 * under `data/user-media/` with magic-byte verification, size limits, and per-user quotas.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from './db';

export type UserMediaKind = 'avatar' | 'cover';

export const USER_MEDIA_DIR = path.resolve(process.cwd(), 'data/user-media');
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_COVER_BYTES = 5 * 1024 * 1024; // 5 MB
export const USER_MEDIA_QUOTA_BYTES = 25 * 1024 * 1024; // 25 MB per user

export interface DetectedImageType {
  ext: 'png' | 'jpg' | 'webp' | 'gif' | 'avif';
  mime: string;
}

export interface UserMediaRecord {
  id: string;
  userId: string;
  kind: UserMediaKind;
  filename: string;
  url: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

/**
 * Sniff image format strictly from binary header bytes (rejects HTML/SVG/scripts).
 */
export function detectImageMagic(buf: Uint8Array): DetectedImageType | null {
  if (buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }

  // AVIF: ....ftypavif or ....ftypavis
  if (
    buf[4] === 0x66 &&
    buf[5] === 0x74 &&
    buf[6] === 0x79 &&
    buf[7] === 0x70 &&
    buf[8] === 0x61 &&
    buf[9] === 0x76 &&
    buf[10] === 0x69
  ) {
    return { ext: 'avif', mime: 'image/avif' };
  }

  return null;
}

function cleanupUnreferencedFile(db: Database, filename: string, mediaDir: string) {
  const row = db
    .query('SELECT COUNT(*) AS cnt FROM user_media WHERE filename = ?')
    .get(filename) as { cnt: number };
  if (Number(row?.cnt || 0) === 0) {
    const filePath = path.join(mediaDir, filename);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {}
    }
  }
}

export function getUserMediaUsageBytes(userId: string, db: Database = defaultDb): number {
  const row = db
    .query('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM user_media WHERE user_id = ?')
    .get(userId) as { total: number };
  return Number(row?.total || 0);
}

export function listUserMedia(userId: string, db: Database = defaultDb): UserMediaRecord[] {
  const rows = db
    .query(
      'SELECT id, user_id, kind, filename, sha256, mime_type, size_bytes, created_at FROM user_media WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(userId) as any[];
  return rows.map(r => ({
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    filename: r.filename,
    url: `/api/media/user/${r.filename}`,
    sha256: r.sha256,
    mimeType: r.mime_type,
    sizeBytes: Number(r.size_bytes),
    createdAt: r.created_at,
  }));
}

export async function saveUserMediaUpload(params: {
  userId: string;
  file: File;
  kind?: UserMediaKind;
  db?: Database;
  mediaDir?: string;
}): Promise<UserMediaRecord> {
  const db = params.db ?? defaultDb;
  const mediaDir = params.mediaDir ?? USER_MEDIA_DIR;
  const kind: UserMediaKind = params.kind === 'cover' ? 'cover' : 'avatar';
  const maxBytes = kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_COVER_BYTES;

  if (params.file.size <= 0) {
    throw new Error('Empty image upload');
  }
  if (params.file.size > maxBytes) {
    throw new Error(`Image exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit for ${kind}`);
  }

  const bytes = new Uint8Array(await params.file.arrayBuffer());
  const detected = detectImageMagic(bytes);
  if (!detected) {
    throw new Error('Unsupported or invalid image file (use PNG, JPEG, WebP, GIF, or AVIF)');
  }

  const existingAvatarRows =
    kind === 'avatar'
      ? (db
          .query("SELECT id, filename, size_bytes FROM user_media WHERE user_id = ? AND kind = 'avatar'")
          .all(params.userId) as { id: string; filename: string; size_bytes: number }[])
      : [];

  const replacedBytes = existingAvatarRows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
  const currentUsage = getUserMediaUsageBytes(params.userId, db);
  if (currentUsage - replacedBytes + bytes.byteLength > USER_MEDIA_QUOTA_BYTES) {
    throw new Error('User media quota exceeded (25MB max per account)');
  }

  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const filename = `${sha256}.${detected.ext}`;
  fs.mkdirSync(mediaDir, { recursive: true });
  const dest = path.join(mediaDir, filename);
  if (!fs.existsSync(dest)) {
    fs.writeFileSync(dest, bytes);
  }

  const id = `um_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const url = `/api/media/user/${filename}`;

  db.transaction(() => {
    if (kind === 'avatar' && existingAvatarRows.length > 0) {
      db.prepare("DELETE FROM user_media WHERE user_id = ? AND kind = 'avatar'").run(params.userId);
    }

    db.prepare(`
      INSERT INTO user_media (id, user_id, kind, filename, sha256, mime_type, size_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.userId, kind, filename, sha256, detected.mime, bytes.byteLength);

    if (kind === 'avatar') {
      db.prepare("UPDATE users SET avatar_url = ?, updated_at = datetime('now') WHERE id = ?").run(
        url,
        params.userId
      );
    }
  })();

  for (const prev of existingAvatarRows) {
    if (prev.filename !== filename) {
      cleanupUnreferencedFile(db, prev.filename, mediaDir);
    }
  }

  return {
    id,
    userId: params.userId,
    kind,
    filename,
    url,
    sha256,
    mimeType: detected.mime,
    sizeBytes: bytes.byteLength,
    createdAt: new Date().toISOString(),
  };
}

export function deleteUserMedia(params: {
  userId: string;
  mediaId: string;
  db?: Database;
  mediaDir?: string;
}): boolean {
  const db = params.db ?? defaultDb;
  const mediaDir = params.mediaDir ?? USER_MEDIA_DIR;
  const row = db
    .query('SELECT id, kind, filename FROM user_media WHERE id = ? AND user_id = ?')
    .get(params.mediaId, params.userId) as { id: string; kind: UserMediaKind; filename: string } | undefined;
  if (!row) return false;

  db.prepare('DELETE FROM user_media WHERE id = ? AND user_id = ?').run(params.mediaId, params.userId);
  if (row.kind === 'avatar') {
    const url = `/api/media/user/${row.filename}`;
    db.prepare("UPDATE users SET avatar_url = '', updated_at = datetime('now') WHERE id = ? AND avatar_url = ?").run(
      params.userId,
      url
    );
  }
  cleanupUnreferencedFile(db, row.filename, mediaDir);
  return true;
}

export function serveUserMedia(filename: string, mediaDir: string = USER_MEDIA_DIR): Response | null {
  if (!/^[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/.test(filename)) return null;
  const fullPath = path.join(mediaDir, filename);
  if (!fs.existsSync(fullPath)) return null;
  return new Response(Bun.file(fullPath), {
    headers: {
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
