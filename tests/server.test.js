import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

import { createApp } from '../src/server.js';

async function createSampleImage(outPath, width = 300, height = 200) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      buf[idx] = (x * 255) / width;
      buf[idx + 1] = (y * 255) / height;
      buf[idx + 2] = 120;
    }
  }
  await sharp(buf, { raw: { width, height, channels: 3 } }).png().toFile(outPath);
}

test('API end-to-end: scan, thumbnails, path security, and trash update', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dup-photo-api-'));
  const trashedPaths = [];

  const app = createApp({
    trashFn: async (paths) => {
      const deleted = [];
      for (const p of paths) {
        const st = await fsp.stat(p);
        trashedPaths.push(p);
        await fsp.unlink(p);
        deleted.push({ path: p, size: st.size });
      }
      return { deleted, failed: [] };
    },
    pickFolderFn: async () => tmpDir,
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const img1 = path.join(tmpDir, 'img1.png');
    const img2 = path.join(tmpDir, 'img1_copy.png');
    await createSampleImage(img1, 400, 300);
    await fsp.copyFile(img1, img2);

    // 1. Start scan
    const startRes = await fetch(`${baseUrl}/api/scan/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folders: [tmpDir], mode: 'both', threshold: 6 }),
    });
    assert.equal(startRes.status, 200);
    const { scanId } = await startRes.json();
    assert.ok(scanId);

    // 2. Poll until done
    let statusData;
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${baseUrl}/api/scan/status/${scanId}`);
      statusData = await r.json();
      if (statusData.status === 'done') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(statusData.status, 'done');
    assert.equal(statusData.result.groups.length, 1);
    assert.equal(statusData.result.groups[0].count, 2);

    // 3. Thumbnail & Full image endpoints work for scanned files
    const thumbRes = await fetch(
      `${baseUrl}/api/image/thumb?scanId=${encodeURIComponent(scanId)}&path=${encodeURIComponent(img1)}`
    );
    assert.equal(thumbRes.status, 200);
    assert.equal(thumbRes.headers.get('content-type'), 'image/webp');

    const fullRes = await fetch(
      `${baseUrl}/api/image/full?scanId=${encodeURIComponent(scanId)}&path=${encodeURIComponent(img1)}`
    );
    assert.equal(fullRes.status, 200);

    // 4. Unscanned path must be rejected (403 Forbidden)
    const outsidePath = path.join(tmpDir, 'not-in-scan.png');
    const forbiddenRes = await fetch(
      `${baseUrl}/api/image/thumb?scanId=${encodeURIComponent(scanId)}&path=${encodeURIComponent(outsidePath)}`
    );
    assert.equal(forbiddenRes.status, 403);

    // 5. Trash img2 and verify group collapses since only 1 file remains
    const trashRes = await fetch(`${baseUrl}/api/files/trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scanId, paths: [img2] }),
    });
    assert.equal(trashRes.status, 200);
    const trashData = await trashRes.json();
    assert.equal(trashData.deleted.length, 1);
    assert.equal(trashedPaths.length, 1);
    assert.equal(trashData.updatedResult.groups.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
