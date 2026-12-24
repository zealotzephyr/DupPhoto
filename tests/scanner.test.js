import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

import {
  hammingDistance64,
  normalizeRoots,
  popcount32,
  scanDuplicateImages,
} from '../src/scanner.js';

async function createPatternImage(outPath, { width = 400, height = 300, variant = 'A', format = 'png', quality = 90 } = {}) {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      if (variant === 'A') {
        // Diagonal bright-to-dark gradient + checkerboard block
        const block = ((Math.floor(x / 50) + Math.floor(y / 50)) % 2) * 80;
        buf[idx] = Math.min(255, Math.round((x / width) * 180) + block);
        buf[idx + 1] = Math.min(255, Math.round((y / height) * 180));
        buf[idx + 2] = 60;
      } else if (variant === 'B') {
        // Distinct opposing gradient + vertical stripes
        const stripe = x % 40 < 20 ? 190 : 20;
        buf[idx] = 240 - Math.round((x / width) * 200);
        buf[idx + 1] = stripe;
        buf[idx + 2] = Math.round((y / height) * 220);
      } else if (variant === 'SOLID_RED') {
        buf[idx] = 230;
        buf[idx + 1] = 20;
        buf[idx + 2] = 20;
      } else if (variant === 'SOLID_BLUE') {
        buf[idx] = 20;
        buf[idx + 1] = 20;
        buf[idx + 2] = 230;
      }
    }
  }

  let pipeline = sharp(buf, { raw: { width, height, channels: 3 } });
  if (format === 'jpeg') {
    pipeline = pipeline.jpeg({ quality });
  } else {
    pipeline = pipeline.png();
  }
  await pipeline.toFile(outPath);
}

test('popcount32 and hammingDistance64 compute bit differences accurately', () => {
  assert.equal(popcount32(0), 0);
  assert.equal(popcount32(0xffffffff), 32);
  assert.equal(popcount32(0b10101100), 4);
  assert.equal(hammingDistance64(0b1111, 0b0001, 0b1010, 0b0011), 2 + 1);
});

test('normalizeRoots deduplicates identical and nested paths', () => {
  const base = path.resolve(os.tmpdir(), 'dup-root-test');
  const sub = path.join(base, 'sub', 'deep');
  const other = path.resolve(os.tmpdir(), 'dup-root-other');
  const result = normalizeRoots([sub, base, base, other]);
  assert.deepEqual(result, [base, other].sort((a, b) => a.length - b.length));
});

test('scanDuplicateImages detects exact copies and visually similar resized copies while ignoring distinct images', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dup-photo-scan-'));
  try {
    const subDir = path.join(tmpDir, 'อัลบั้ม');
    await fsp.mkdir(subDir, { recursive: true });

    const origA = path.join(tmpDir, 'photoA_original.png');
    const copyA = path.join(subDir, 'รูปซ้ำเป๊ะ (1).png');
    const resizedA = path.join(subDir, 'photoA_line_resized.jpg');
    const distinctB = path.join(tmpDir, 'photoB_different.png');
    const solidRed = path.join(tmpDir, 'solid_red.png');
    const solidBlue = path.join(tmpDir, 'solid_blue.png');

    await createPatternImage(origA, { width: 800, height: 600, variant: 'A', format: 'png' });
    await fsp.copyFile(origA, copyA);
    // Create resized + JPEG re-encoded version of A
    await sharp(origA).resize(400, 300).jpeg({ quality: 75 }).toFile(resizedA);

    await createPatternImage(distinctB, { width: 800, height: 600, variant: 'B', format: 'png' });
    await createPatternImage(solidRed, { width: 200, height: 200, variant: 'SOLID_RED', format: 'png' });
    await createPatternImage(solidBlue, { width: 200, height: 200, variant: 'SOLID_BLUE', format: 'png' });

    // 1. Both mode: should group origA, copyA, resizedA together as 1 mixed group
    const resBoth = await scanDuplicateImages({
      folders: [tmpDir],
      mode: 'both',
      threshold: 6,
    });

    assert.equal(resBoth.cancelled, false);
    assert.equal(resBoth.summary.totalFiles, 6);
    assert.equal(resBoth.groups.length, 1);

    const grp = resBoth.groups[0];
    assert.equal(grp.matchType, 'mixed');
    assert.equal(grp.count, 3);
    // Highest resolution / largest file should be first (one of the 800x600 PNGs)
    assert.equal(grp.files[0].width, 800);
    assert.equal(grp.files[0].height, 600);
    const pathsInGroup = new Set(grp.files.map((f) => f.path));
    assert.ok(pathsInGroup.has(origA));
    assert.ok(pathsInGroup.has(copyA));
    assert.ok(pathsInGroup.has(resizedA));
    assert.ok(!pathsInGroup.has(distinctB));
    assert.ok(!pathsInGroup.has(solidRed));
    assert.ok(!pathsInGroup.has(solidBlue));

    // 2. Exact mode: should only group origA and copyA
    const resExact = await scanDuplicateImages({
      folders: [tmpDir],
      mode: 'exact',
    });
    assert.equal(resExact.groups.length, 1);
    assert.equal(resExact.groups[0].matchType, 'exact');
    assert.equal(resExact.groups[0].count, 2);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
