import express from 'express';
import http from 'node:http';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

import { IMAGE_EXTENSIONS, scanDuplicateImages } from './scanner.js';
import { moveToRecycleBin } from './recycleBin.js';
import { getQuickFolders, pickFolderDialog, revealInExplorer } from './systemUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const BROWSER_NATIVE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

export function createApp(deps = {}) {
  const trashFn = deps.trashFn || moveToRecycleBin;
  const pickFolderFn = deps.pickFolderFn || pickFolderDialog;
  const quickFoldersFn = deps.quickFoldersFn || getQuickFolders;
  const revealFn = deps.revealFn || revealInExplorer;

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.static(PUBLIC_DIR));

  const scans = new Map();
  const thumbCache = new Map();
  const MAX_THUMB_CACHE = 400;

  function cacheThumb(key, buffer) {
    if (thumbCache.size >= MAX_THUMB_CACHE) {
      const oldestKey = thumbCache.keys().next().value;
      thumbCache.delete(oldestKey);
    }
    thumbCache.set(key, buffer);
  }

  function pruneOldScans() {
    if (scans.size <= 5) return;
    const keys = [...scans.keys()];
    for (let i = 0; i < keys.length - 5; i++) {
      const job = scans.get(keys[i]);
      if (job && job.status !== 'running') {
        scans.delete(keys[i]);
      }
    }
  }

  function isPathAllowed(scanId, rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return null;
    const resolved = path.resolve(rawPath);
    if (scanId && scans.has(scanId)) {
      const scan = scans.get(scanId);
      if (scan.allowedPaths.has(resolved.toLowerCase())) {
        return resolved;
      }
      return null;
    }
    // Fallback: verify path exists in any completed/running scan
    for (const scan of scans.values()) {
      if (scan.allowedPaths.has(resolved.toLowerCase())) {
        return resolved;
      }
    }
    return null;
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/quick-folders', (_req, res) => {
    res.json({ folders: quickFoldersFn() });
  });

  app.post('/api/pick-folder', async (_req, res) => {
    try {
      const picked = await pickFolderFn();
      const folders = Array.isArray(picked) ? picked.filter(Boolean) : picked ? [picked] : [];
      res.json({ folder: folders[0] || null, folders });
    } catch (err) {
      res.status(500).json({ error: err.message || 'ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้' });
    }
  });

  app.post('/api/scan/start', async (req, res) => {
    const { folders, mode = 'both', threshold = 6, includeHidden = false } = req.body || {};

    if (!Array.isArray(folders) || folders.length === 0) {
      return res.status(400).json({ error: 'กรุณาเลือกโฟลเดอร์อย่างน้อย 1 โฟลเดอร์' });
    }

    const scanId = crypto.randomUUID();
    const controller = new AbortController();

    const job = {
      scanId,
      status: 'running',
      controller,
      progress: {
        phase: 'discovering',
        scannedFiles: 0,
        totalFiles: 0,
        currentFile: '',
        message: 'กำลังเตรียมการสแกน...',
      },
      result: null,
      error: null,
      allowedPaths: new Set(),
      createdAt: Date.now(),
    };

    scans.set(scanId, job);
    pruneOldScans();

    res.json({ scanId });

    // Execute scan asynchronously
    scanDuplicateImages({
      folders,
      mode: mode === 'exact' ? 'exact' : 'both',
      threshold: Number(threshold),
      includeHidden: Boolean(includeHidden),
      signal: controller.signal,
      onProgress: (prog) => {
        job.progress = prog;
      },
    })
      .then((result) => {
        if (result.cancelled) {
          job.status = 'cancelled';
          job.progress = {
            ...job.progress,
            phase: 'cancelled',
            message: 'ยกเลิกการสแกนแล้ว',
          };
          return;
        }
        for (const group of result.groups) {
          for (const file of group.files) {
            job.allowedPaths.add(file.path.toLowerCase());
          }
        }
        job.result = result;
        job.status = 'done';
      })
      .catch((err) => {
        job.status = 'error';
        job.error = err.message || 'เกิดข้อผิดพลาดระหว่างการสแกน';
      });
  });

  app.get('/api/scan/status/:scanId', (req, res) => {
    const job = scans.get(req.params.scanId);
    if (!job) {
      return res.status(404).json({ error: 'ไม่พบงานสแกนนี้' });
    }
    res.json({
      scanId: job.scanId,
      status: job.status,
      progress: job.progress,
      error: job.error,
      result: job.status === 'done' ? job.result : null,
    });
  });

  app.post('/api/scan/cancel/:scanId', (req, res) => {
    const job = scans.get(req.params.scanId);
    if (!job) {
      return res.status(404).json({ error: 'ไม่พบงานสแกนนี้' });
    }
    if (job.status === 'running') {
      job.controller.abort();
    }
    res.json({ ok: true });
  });

  app.get('/api/image/thumb', async (req, res) => {
    const { scanId, path: rawPath, size = '320' } = req.query;
    const resolved = isPathAllowed(String(scanId || ''), String(rawPath || ''));
    if (!resolved) {
      return res.status(403).send('Forbidden');
    }

    const thumbSize = Math.max(80, Math.min(800, Number(size) || 320));
    const cacheKey = `${resolved.toLowerCase()}::${thumbSize}`;

    if (thumbCache.has(cacheKey)) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(thumbCache.get(cacheKey));
    }

    try {
      const buffer = await sharp(resolved, { failOn: 'none', limitInputPixels: false })
        .rotate()
        .resize(thumbSize, thumbSize, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();

      cacheThumb(cacheKey, buffer);
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(buffer);
    } catch {
      return res.status(404).send('Cannot render thumbnail');
    }
  });

  app.get('/api/image/full', async (req, res) => {
    const { scanId, path: rawPath } = req.query;
    const resolved = isPathAllowed(String(scanId || ''), String(rawPath || ''));
    if (!resolved) {
      return res.status(403).send('Forbidden');
    }

    try {
      await fsp.access(resolved, fs.constants.R_OK);
      const ext = path.extname(resolved).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) {
        return res.status(400).send('Invalid image');
      }
      if (BROWSER_NATIVE_EXTS.has(ext)) {
        return res.sendFile(resolved);
      }
      // Convert HEIC/TIFF/BMP to JPEG for browser display
      const jpegBuffer = await sharp(resolved, { failOn: 'none', limitInputPixels: false })
        .rotate()
        .jpeg({ quality: 92 })
        .toBuffer();
      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(jpegBuffer);
    } catch {
      return res.status(404).send('Image not found');
    }
  });

  app.post('/api/files/trash', async (req, res) => {
    const { scanId, paths } = req.body || {};
    if (!scanId || !scans.has(scanId)) {
      return res.status(404).json({ error: 'ไม่พบข้อมูลการสแกน กรุณาสแกนใหม่อีกครั้ง' });
    }
    if (!Array.isArray(paths) || paths.length === 0) {
      return res.status(400).json({ error: 'กรุณาเลือกไฟล์ที่ต้องการลบอย่างน้อย 1 ไฟล์' });
    }

    const job = scans.get(scanId);
    const allowedToDelete = [];
    const rejected = [];

    for (const p of paths) {
      const resolved = isPathAllowed(scanId, p);
      if (resolved) {
        allowedToDelete.push(resolved);
      } else {
        rejected.push({ path: p, error: 'ไฟล์ไม่อยู่ในรายการที่สแกน' });
      }
    }

    try {
      const { deleted, failed } = await trashFn(allowedToDelete);
      const deletedSet = new Set(deleted.map((d) => d.path.toLowerCase()));
      const freedBytes = deleted.reduce((sum, d) => sum + (d.size || 0), 0);

      for (const d of deleted) {
        const key = d.path.toLowerCase();
        job.allowedPaths.delete(key);
        for (const ck of thumbCache.keys()) {
          if (ck.startsWith(`${key}::`)) {
            thumbCache.delete(ck);
          }
        }
      }

      if (job.result && Array.isArray(job.result.groups)) {
        const nextGroups = [];
        for (const group of job.result.groups) {
          const remainingFiles = group.files.filter((f) => !deletedSet.has(f.path.toLowerCase()));
          if (remainingFiles.length >= 2) {
            const totalBytes = remainingFiles.reduce((s, f) => s + f.size, 0);
            const reclaimableBytes = totalBytes - remainingFiles[0].size;
            nextGroups.push({
              ...group,
              count: remainingFiles.length,
              totalBytes,
              reclaimableBytes,
              files: remainingFiles,
            });
          }
        }

        job.result.groups = nextGroups;
        job.result.summary = {
          ...job.result.summary,
          groupCount: nextGroups.length,
          duplicateFilesCount: nextGroups.reduce((s, g) => s + (g.count - 1), 0),
          reclaimableBytes: nextGroups.reduce((s, g) => s + g.reclaimableBytes, 0),
          exactGroupCount: nextGroups.filter((g) => g.matchType === 'exact').length,
          similarGroupCount: nextGroups.filter((g) => g.matchType !== 'exact').length,
        };
      }

      res.json({
        deleted,
        failed: [...rejected, ...failed],
        freedBytes,
        updatedResult: job.result,
      });
    } catch (err) {
      res.status(500).json({ error: err.message || 'ไม่สามารถย้ายไฟล์ไปถังขยะได้' });
    }
  });

  app.post('/api/files/reveal', (req, res) => {
    const { scanId, path: rawPath } = req.body || {};
    const resolved = isPathAllowed(scanId, rawPath);
    if (!resolved) {
      return res.status(403).json({ error: 'ไม่อนุญาตให้เข้าถึงไฟล์นี้' });
    }
    try {
      revealFn(resolved);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return app;
}

export function startServer(port = Number(process.env.PORT) || 3456, { openBrowser = false } = {}) {
  const app = createApp();

  function listenOnPort(candidatePort, retriesLeft) {
    return new Promise((resolve, reject) => {
      const server = http.createServer(app);

      const onError = (err) => {
        server.removeListener('listening', onListening);
        if (err && err.code === 'EADDRINUSE' && retriesLeft > 0 && candidatePort !== 0) {
          resolve(listenOnPort(candidatePort + 1, retriesLeft - 1));
        } else if (err && err.code === 'EADDRINUSE' && candidatePort !== 0) {
          resolve(listenOnPort(0, 0));
        } else {
          reject(err);
        }
      };

      const onListening = () => {
        server.removeListener('error', onError);
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : candidatePort;
        const url = `http://127.0.0.1:${actualPort}`;
        console.log(`DupPhoto Cleaner running at ${url}`);
        if (openBrowser) {
          try {
            const child = spawn('cmd.exe', ['/c', 'start', '', url], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            child.unref();
          } catch {
            // ignore browser launch failure
          }
        }
        resolve({ app, server, port: actualPort });
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidatePort, '127.0.0.1');
    });
  }

  return listenOnPort(port, 10);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const openBrowser = process.argv.includes('--open');
  startServer(Number(process.env.PORT) || 3456, { openBrowser });
}
