import fs from 'fs';
import path from 'path';
import env from '../config/env';
import Media from '../models/Media';
import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';

/**
 * Storage cleanup — removes garbage that accumulates silently:
 *
 * 1. TEMP files: incomplete uploads under <UPLOAD_DIR>/temp (multer single
 *    uploads, chunk files, abandoned chunked sessions). These never get a
 *    Media record, so they are pure waste.
 * 2. ORPHAN files: objects under users/ whose path has NO Media document —
 *    leftovers from failed deletes or crashed uploads. Invisible to users
 *    (no DB record = not in any library), safe to remove.
 *
 * Safety rules:
 * - Only files older than MIN_AGE_MS are touched, so in-flight uploads are
 *   never deleted mid-write.
 * - Orphan detection compares against EVERY Media.path (unique index), so a
 *   file referenced by any record — local or S3 — is never touched.
 * - Works for both local disk and S3 backends.
 */

const MIN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const S3_DELETE_BATCH = 1000;

export interface CleanupItem {
  kind: 'temp' | 'orphan-local' | 'orphan-s3';
  /** Absolute path (local) or S3 key (s3). */
  ref: string;
  size: number;
}

export interface CleanupScan {
  temp: { count: number; bytes: number; items: CleanupItem[] };
  orphans: { count: number; bytes: number; items: CleanupItem[] };
  scannedAt: string;
}

interface WalkedFile {
  abs: string;
  rel: string;
  size: number;
  mtime: Date;
}

async function walkFiles(dir: string, base: string, out: WalkedFile[]): Promise<void> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(abs, base, out);
    } else if (entry.isFile()) {
      const stat = await fs.promises.stat(abs).catch(() => null);
      if (stat) {
        out.push({
          abs,
          rel: path.relative(base, abs).split(path.sep).join('/'),
          size: stat.size,
          mtime: stat.mtime,
        });
      }
    }
  }
}

/** All Media.path values — the "keep" set for orphan detection. */
async function loadMediaPaths(): Promise<Set<string>> {
  const docs = await Media.find({}, { path: 1 }).lean();
  return new Set(docs.map((d: any) => String(d.path)));
}

function makeS3Client(): S3Client | null {
  if (!env.S3_BUCKET_NAME) return null;
  return new S3Client({
    region: env.AWS_REGION || 'ap-south-1',
    credentials: env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
      ? { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY }
      : undefined,
  });
}

/** Scan everything; deletes nothing. Used by the preview endpoint. */
export async function scanStorage(): Promise<CleanupScan> {
  const cutoff = Date.now() - MIN_AGE_MS;
  const uploadDir = path.resolve(process.cwd(), env.UPLOAD_DIR);
  const tempDir = path.join(uploadDir, 'temp');
  const usersDir = path.join(uploadDir, 'users');
  const mediaPaths = await loadMediaPaths();

  const scan: CleanupScan = {
    temp: { count: 0, bytes: 0, items: [] },
    orphans: { count: 0, bytes: 0, items: [] },
    scannedAt: new Date().toISOString(),
  };

  // ---- 1. Temp files (local disk only — S3 uploads delete their temp copy) ----
  const tempFiles: WalkedFile[] = [];
  await walkFiles(tempDir, tempDir, tempFiles);
  for (const f of tempFiles) {
    if (f.mtime.getTime() >= cutoff) continue;
    scan.temp.count += 1;
    scan.temp.bytes += f.size;
    scan.temp.items.push({ kind: 'temp', ref: f.abs, size: f.size });
  }

  // ---- 2a. Orphan files on local disk (users/ tree) ----
  const localFiles: WalkedFile[] = [];
  await walkFiles(usersDir, uploadDir, localFiles);
  for (const f of localFiles) {
    if (f.mtime.getTime() >= cutoff) continue;
    if (mediaPaths.has(f.rel)) continue; // has a DB record — keep
    scan.orphans.count += 1;
    scan.orphans.bytes += f.size;
    scan.orphans.items.push({ kind: 'orphan-local', ref: f.abs, size: f.size });
  }

  // ---- 2b. Orphan objects in S3 (only when S3 is the active backend) ----
  if (env.STORAGE_TYPE === 's3' && env.S3_BUCKET_NAME) {
    const s3 = makeS3Client();
    if (s3) {
      let token: string | undefined;
      do {
        const page = await s3.send(new ListObjectsV2Command({
          Bucket: env.S3_BUCKET_NAME,
          Prefix: 'users/',
          ContinuationToken: token,
        }));
        for (const obj of page.Contents || []) {
          const key = String(obj.Key || '');
          const size = Number(obj.Size || 0);
          const lastModified = obj.LastModified ? obj.LastModified.getTime() : 0;
          if (!key || lastModified >= cutoff) continue;
          if (mediaPaths.has(key)) continue;
          scan.orphans.count += 1;
          scan.orphans.bytes += size;
          scan.orphans.items.push({ kind: 'orphan-s3', ref: key, size });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    }
  }

  return scan;
}

export interface CleanupResult {
  deletedTemp: number;
  deletedTempBytes: number;
  deletedOrphans: number;
  deletedOrphanBytes: number;
  errors: number;
}

/** Delete everything found by scanStorage. Returns per-category counts. */
export async function runStorageCleanup(): Promise<CleanupResult> {
  const scan = await scanStorage();
  const result: CleanupResult = {
    deletedTemp: 0,
    deletedTempBytes: 0,
    deletedOrphans: 0,
    deletedOrphanBytes: 0,
    errors: 0,
  };

  // Local deletes (temp + orphan-local share the filesystem).
  for (const item of scan.temp.items) {
    try {
      await fs.promises.unlink(item.ref);
      result.deletedTemp += 1;
      result.deletedTempBytes += item.size;
    } catch {
      result.errors += 1;
    }
  }
  for (const item of scan.orphans.items) {
    if (item.kind !== 'orphan-local') continue;
    try {
      await fs.promises.unlink(item.ref);
      result.deletedOrphans += 1;
      result.deletedOrphanBytes += item.size;
    } catch {
      result.errors += 1;
    }
  }

  // S3 orphan deletes — batched DeleteObjects (max 1000 keys per call).
  const s3Items = scan.orphans.items.filter((i) => i.kind === 'orphan-s3');
  if (s3Items.length && env.S3_BUCKET_NAME) {
    const s3 = makeS3Client();
    if (s3) {
      for (let i = 0; i < s3Items.length; i += S3_DELETE_BATCH) {
        const batch = s3Items.slice(i, i + S3_DELETE_BATCH);
        try {
          await s3.send(new DeleteObjectsCommand({
            Bucket: env.S3_BUCKET_NAME,
            Delete: { Objects: batch.map((b) => ({ Key: b.ref })), Quiet: true },
          }));
          result.deletedOrphans += batch.length;
          result.deletedOrphanBytes += batch.reduce((sum, b) => sum + b.size, 0);
        } catch {
          result.errors += batch.length;
        }
      }
    } else {
      result.errors += s3Items.length;
    }
  }

  // Best-effort: remove now-empty directories under temp/ and users/.
  const uploadDir = path.resolve(process.cwd(), env.UPLOAD_DIR);
  await pruneEmptyDirs(path.join(uploadDir, 'temp')).catch(() => undefined);
  await pruneEmptyDirs(path.join(uploadDir, 'users')).catch(() => undefined);

  return result;
}

/** Recursively remove empty directories (bottom-up). Never removes `root` itself. */
async function pruneEmptyDirs(root: string): Promise<void> {
  const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const sub = path.join(root, entry.name);
      await pruneEmptyDirs(sub);
      await fs.promises.rmdir(sub).catch(() => undefined);
    }
  }
}
