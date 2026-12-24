import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import sharp from 'sharp';

export const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.avif',
]);

const DEFAULT_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '$recycle.bin',
  'system volume information',
  'windows',
  '$windows.~bt',
  'appdata',
]);

export function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function hammingDistance64(hiA, loA, hiB, loB) {
  return popcount32((hiA ^ hiB) >>> 0) + popcount32((loA ^ loB) >>> 0);
}

function normalizeDisplayDimensions(meta) {
  if (!meta || !meta.width || !meta.height) {
    return { width: 0, height: 0 };
  }
  const rotated = meta.orientation && meta.orientation >= 5 && meta.orientation <= 8;
  return rotated
    ? { width: meta.height, height: meta.width }
    : { width: meta.width, height: meta.height };
}

/**
 * Compute 64-bit difference hash (dHash) plus display dimensions and mean RGB.
 * Resizes image to 9x8 RGB after applying EXIF rotation.
 */
export async function computeImageSignature(filePath) {
  const image = sharp(filePath, { failOn: 'none', limitInputPixels: false });
  const meta = await image.metadata();
  const { width, height } = normalizeDisplayDimensions(meta);

  const rawRgb = await sharp(filePath, { failOn: 'none', limitInputPixels: false })
    .rotate()
    .resize(9, 8, { fit: 'fill' })
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer();

  if (rawRgb.length < 9 * 8 * 3) {
    throw new Error(`Unexpected raw buffer size for ${filePath}: ${rawRgb.length}`);
  }

  const luma = new Float32Array(72);
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;

  for (let i = 0; i < 72; i++) {
    const offset = i * 3;
    const r = rawRgb[offset];
    const g = rawRgb[offset + 1];
    const b = rawRgb[offset + 2];
    rSum += r;
    gSum += g;
    bSum += b;
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  let hi = 0;
  let lo = 0;
  for (let y = 0; y < 8; y++) {
    const rowStart = y * 9;
    for (let x = 0; x < 8; x++) {
      const bitIndex = y * 8 + x;
      if (luma[rowStart + x] > luma[rowStart + x + 1]) {
        if (bitIndex < 32) {
          hi = (hi | (1 << bitIndex)) >>> 0;
        } else {
          lo = (lo | (1 << (bitIndex - 32))) >>> 0;
        }
      }
    }
  }

  return {
    width,
    height,
    hi,
    lo,
    rMean: Math.round(rSum / 72),
    gMean: Math.round(gSum / 72),
    bMean: Math.round(bSum / 72),
  };
}

export function computeSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Normalize and deduplicate root folders so nested roots aren't scanned twice.
 */
export function normalizeRoots(folders) {
  const resolved = [];
  for (const folder of folders) {
    if (!folder || typeof folder !== 'string') continue;
    const trimmed = folder.trim();
    if (!trimmed) continue;
    resolved.push(path.resolve(trimmed));
  }
  const unique = [...new Set(resolved)];
  // Remove child folders if parent folder is already included
  unique.sort((a, b) => a.length - b.length);
  const roots = [];
  for (const candidate of unique) {
    const candidateLower = candidate.toLowerCase();
    const isNested = roots.some((parent) => {
      const parentLower = parent.toLowerCase();
      if (candidateLower === parentLower) return true;
      const prefix = parentLower.endsWith(path.sep) ? parentLower : parentLower + path.sep;
      return candidateLower.startsWith(prefix);
    });
    if (!isNested) {
      roots.push(candidate);
    }
  }
  return roots;
}

export async function collectImageFiles(roots, options = {}) {
  const { includeHidden = false, signal, onProgress } = options;
  const files = [];
  const seenRealPaths = new Set();

  async function walk(dirPath, isExplicitRoot = false) {
    if (signal?.aborted) return;

    let entries;
    try {
      entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (signal?.aborted) return;

      const name = entry.name;
      const lowerName = name.toLowerCase();

      if (!includeHidden && name.startsWith('.')) {
        continue;
      }

      const fullPath = path.join(dirPath, name);

      if (entry.isDirectory()) {
        if (!isExplicitRoot && DEFAULT_SKIP_DIRS.has(lowerName)) {
          continue;
        }
        if (DEFAULT_SKIP_DIRS.has(lowerName) && lowerName !== 'appdata') {
          continue;
        }
        await walk(fullPath, false);
      } else if (entry.isFile()) {
        const ext = path.extname(lowerName);
        if (!IMAGE_EXTENSIONS.has(ext)) continue;

        const key = fullPath.toLowerCase();
        if (seenRealPaths.has(key)) continue;
        seenRealPaths.add(key);

        try {
          const stat = await fsp.stat(fullPath);
          if (stat.size <= 0) continue;
          files.push({
            path: fullPath,
            name,
            dir: dirPath,
            ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            birthtimeMs: stat.birthtimeMs || stat.mtimeMs,
          });
          if (onProgress && files.length % 50 === 0) {
            onProgress(files.length, fullPath);
          }
        } catch {
          // Ignore unreadable/vanished file
        }
      }
    }
  }

  for (const root of roots) {
    if (signal?.aborted) break;
    try {
      const stat = await fsp.stat(root);
      if (stat.isDirectory()) {
        await walk(root, true);
      }
    } catch {
      // Skip invalid root
    }
  }

  return files;
}

async function runPool(items, concurrency, worker, signal) {
  let index = 0;
  async function next() {
    while (index < items.length) {
      if (signal?.aborted) return;
      const currentIdx = index++;
      await worker(items[currentIdx], currentIdx);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => next());
  await Promise.all(runners);
}

class UnionFind {
  constructor(n) {
    this.parent = Int32Array.from({ length: n }, (_, i) => i);
    this.rank = new Uint8Array(n);
  }
  find(x) {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a, b) {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;
    if (this.rank[ra] < this.rank[rb]) {
      [ra, rb] = [rb, ra];
    }
    this.parent[rb] = ra;
    if (this.rank[ra] === this.rank[rb]) {
      this.rank[ra]++;
    }
    return true;
  }
}

function qualityComparator(a, b) {
  const pixelsA = (a.width || 0) * (a.height || 0);
  const pixelsB = (b.width || 0) * (b.height || 0);
  if (pixelsB !== pixelsA) return pixelsB - pixelsA;
  if (b.size !== a.size) return b.size - a.size;
  const timeA = a.birthtimeMs || a.mtimeMs;
  const timeB = b.birthtimeMs || b.mtimeMs;
  if (timeA !== timeB) return timeA - timeB;
  return a.path.length - b.path.length;
}

/**
 * Scan folders for exact and visually similar duplicate images.
 */
export async function scanDuplicateImages(options) {
  const {
    folders = [],
    mode = 'both', // 'both' | 'exact'
    threshold = 6, // Hamming distance out of 64 bits
    includeHidden = false,
    signal,
    onProgress = () => {},
  } = options;

  const roots = normalizeRoots(folders);
  if (roots.length === 0) {
    throw new Error('กรุณาเลือกโฟลเดอร์อย่างน้อย 1 โฟลเดอร์');
  }

  // Validate at least one root exists
  let validRoots = 0;
  for (const r of roots) {
    try {
      const st = await fsp.stat(r);
      if (st.isDirectory()) validRoots++;
    } catch {
      // ignore
    }
  }
  if (validRoots === 0) {
    throw new Error('ไม่พบโฟลเดอร์ที่ระบุในเครื่อง');
  }

  const startedAt = Date.now();
  onProgress({
    phase: 'discovering',
    scannedFiles: 0,
    totalFiles: 0,
    currentFile: '',
    message: 'กำลังค้นหาไฟล์รูปภาพในโฟลเดอร์...',
  });

  const files = await collectImageFiles(roots, {
    includeHidden,
    signal,
    onProgress: (count, currentFile) => {
      onProgress({
        phase: 'discovering',
        scannedFiles: count,
        totalFiles: count,
        currentFile,
        message: `พบไฟล์รูปภาพแล้ว ${count.toLocaleString()} ไฟล์...`,
      });
    },
  });

  if (signal?.aborted) {
    return { cancelled: true, totalFiles: files.length, groups: [], summary: null };
  }

  // 1. Group by exact byte size first to find exact-hash candidates
  const bySize = new Map();
  for (const file of files) {
    let list = bySize.get(file.size);
    if (!list) {
      list = [];
      bySize.set(file.size, list);
    }
    list.push(file);
  }

  const shaCandidates = [];
  for (const list of bySize.values()) {
    if (list.length > 1) {
      shaCandidates.push(...list);
    }
  }

  const concurrency = Math.min(8, Math.max(4, os.cpus().length));
  let processedCount = 0;
  const totalWork = mode === 'both' ? files.length + shaCandidates.length : shaCandidates.length;

  onProgress({
    phase: 'hashing',
    scannedFiles: 0,
    totalFiles: Math.max(1, totalWork),
    currentFile: '',
    message: 'กำลังตรวจสอบไฟล์ซ้ำแบบ 100% (SHA-256)...',
  });

  // Compute SHA-256 for size-colliding files
  await runPool(
    shaCandidates,
    concurrency,
    async (file) => {
      try {
        file.sha256 = await computeSha256(file.path);
      } catch {
        file.sha256 = null;
      }
      processedCount++;
      if (processedCount % 20 === 0 || processedCount === totalWork) {
        onProgress({
          phase: 'hashing',
          scannedFiles: processedCount,
          totalFiles: Math.max(1, totalWork),
          currentFile: file.path,
          message: `กำลังคำนวณแฮชไฟล์ (${processedCount}/${Math.max(1, totalWork)})...`,
        });
      }
    },
    signal
  );

  if (signal?.aborted) {
    return { cancelled: true, totalFiles: files.length, groups: [], summary: null };
  }

  // Group exact duplicates by sha256
  const exactMap = new Map();
  for (const file of shaCandidates) {
    if (!file.sha256) continue;
    let bucket = exactMap.get(file.sha256);
    if (!bucket) {
      bucket = [];
      exactMap.set(file.sha256, bucket);
    }
    bucket.push(file);
  }

  let errorsCount = 0;

  if (mode === 'both') {
    onProgress({
      phase: 'hashing',
      scannedFiles: processedCount,
      totalFiles: Math.max(1, totalWork),
      currentFile: '',
      message: 'กำลังวิเคราะห์ลักษณะภาพ (Perceptual Hash) เพื่อหาภาพคล้ายกัน...',
    });

    // Compute dHash for all files (reuse signature for identical sha256 files!)
    const shaSigCache = new Map();
    await runPool(
      files,
      concurrency,
      async (file) => {
        if (file.sha256 && shaSigCache.has(file.sha256)) {
          file.sig = shaSigCache.get(file.sha256);
        } else {
          try {
            const sig = await computeImageSignature(file.path);
            file.sig = sig;
            if (file.sha256) shaSigCache.set(file.sha256, sig);
          } catch {
            file.sig = null;
            errorsCount++;
          }
        }
        processedCount++;
        if (processedCount % 20 === 0 || processedCount === totalWork) {
          onProgress({
            phase: 'hashing',
            scannedFiles: processedCount,
            totalFiles: Math.max(1, totalWork),
            currentFile: file.path,
            message: `กำลังวิเคราะห์ภาพ (${processedCount}/${totalWork})...`,
          });
        }
      },
      signal
    );
  } else {
    // In exact-only mode, read dimensions only for duplicate candidates for clean UI display
    const exactFiles = [];
    for (const bucket of exactMap.values()) {
      if (bucket.length > 1) exactFiles.push(...bucket);
    }
    await runPool(
      exactFiles,
      concurrency,
      async (file) => {
        try {
          const meta = await sharp(file.path, { failOn: 'none', limitInputPixels: false }).metadata();
          const dims = normalizeDisplayDimensions(meta);
          file.sig = { width: dims.width, height: dims.height, hi: 0, lo: 0, rMean: 0, gMean: 0, bMean: 0 };
        } catch {
          file.sig = { width: 0, height: 0, hi: 0, lo: 0, rMean: 0, gMean: 0, bMean: 0 };
        }
      },
      signal
    );
  }

  if (signal?.aborted) {
    return { cancelled: true, totalFiles: files.length, groups: [], summary: null };
  }

  onProgress({
    phase: 'grouping',
    scannedFiles: totalWork,
    totalFiles: Math.max(1, totalWork),
    currentFile: '',
    message: 'กำลังจัดกลุ่มภาพซ้ำและภาพที่คล้ายกัน...',
  });

  // Build clusters
  const groups = [];

  if (mode === 'exact') {
    let groupSeq = 1;
    for (const [sha, bucket] of exactMap.entries()) {
      if (bucket.length < 2) continue;
      const items = bucket.map((f) => ({
        path: f.path,
        name: f.name,
        dir: f.dir,
        ext: f.ext,
        size: f.size,
        mtimeMs: f.mtimeMs,
        birthtimeMs: f.birthtimeMs,
        width: f.sig?.width || 0,
        height: f.sig?.height || 0,
        sha256: sha,
        similarity: 100,
        exactMatch: true,
      }));
      items.sort(qualityComparator);
      const totalBytes = items.reduce((s, x) => s + x.size, 0);
      const reclaimableBytes = totalBytes - items[0].size;
      groups.push({
        id: `grp-${groupSeq++}`,
        matchType: 'exact',
        minSimilarity: 100,
        count: items.length,
        totalBytes,
        reclaimableBytes,
        files: items,
      });
    }
  } else {
    // Cluster using representative nodes per unique sha256 (or individual file if no sha256)
    const nodes = [];
    const seenSha = new Map();

    for (const file of files) {
      if (file.sha256 && exactMap.get(file.sha256)?.length > 1) {
        let node = seenSha.get(file.sha256);
        if (!node) {
          node = { members: [file], sig: file.sig };
          seenSha.set(file.sha256, node);
          nodes.push(node);
        } else {
          node.members.push(file);
        }
      } else {
        nodes.push({ members: [file], sig: file.sig });
      }
    }

    const n = nodes.length;
    const uf = new UnionFind(n);

    // Prepare typed arrays for fast pairwise comparison of nodes with valid signatures
    const validIndices = [];
    for (let i = 0; i < n; i++) {
      if (nodes[i].sig && nodes[i].sig.width > 0 && nodes[i].sig.height > 0) {
        validIndices.push(i);
      }
    }

    const m = validIndices.length;
    const his = new Uint32Array(m);
    const los = new Uint32Array(m);
    const ratios = new Float32Array(m);
    const rMeans = new Uint8Array(m);
    const gMeans = new Uint8Array(m);
    const bMeans = new Uint8Array(m);

    for (let k = 0; k < m; k++) {
      const sig = nodes[validIndices[k]].sig;
      his[k] = sig.hi;
      los[k] = sig.lo;
      ratios[k] = sig.width / sig.height;
      rMeans[k] = sig.rMean;
      gMeans[k] = sig.gMean;
      bMeans[k] = sig.bMean;
    }

    const safeThreshold = Math.max(0, Math.min(20, Number(threshold) || 0));

    for (let i = 0; i < m; i++) {
      if (signal?.aborted) break;
      const hiA = his[i];
      const loA = los[i];
      const ratioA = ratios[i];
      const rA = rMeans[i];
      const gA = gMeans[i];
      const bA = bMeans[i];
      const nodeA = validIndices[i];

      for (let j = i + 1; j < m; j++) {
        // Aspect ratio check (within 25%)
        const ratioB = ratios[j];
        const maxR = ratioA > ratioB ? ratioA : ratioB;
        if (Math.abs(ratioA - ratioB) > maxR * 0.25) continue;

        // Quick color mean check (prevents blank/solid opposite colors matching)
        const colorDiff =
          Math.abs(rA - rMeans[j]) + Math.abs(gA - gMeans[j]) + Math.abs(bA - bMeans[j]);
        if (colorDiff > 90) continue;

        const dist = hammingDistance64(hiA, loA, his[j], los[j]);
        if (dist <= safeThreshold) {
          uf.union(nodeA, validIndices[j]);
        }
      }
    }

    // Collect connected components
    const clusters = new Map();
    for (let i = 0; i < n; i++) {
      const root = uf.find(i);
      let list = clusters.get(root);
      if (!list) {
        list = [];
        clusters.set(root, list);
      }
      list.push(...nodes[i].members);
    }

    let groupSeq = 1;
    for (const members of clusters.values()) {
      if (members.length < 2) continue;

      // Sort by quality first so members[0] is the primary reference image
      const enriched = members.map((f) => ({
        path: f.path,
        name: f.name,
        dir: f.dir,
        ext: f.ext,
        size: f.size,
        mtimeMs: f.mtimeMs,
        birthtimeMs: f.birthtimeMs,
        width: f.sig?.width || 0,
        height: f.sig?.height || 0,
        sha256: f.sha256 || null,
        _sig: f.sig || null,
      }));
      enriched.sort(qualityComparator);

      const primary = enriched[0];
      const uniqueShas = new Set(enriched.map((x) => x.sha256).filter(Boolean));
      const allExact = primary.sha256 && uniqueShas.size === 1 && enriched.every((x) => x.sha256 === primary.sha256);

      let minSimilarity = 100;
      const filesOut = enriched.map((item, idx) => {
        let similarity = 100;
        let exactMatch = false;
        if (idx === 0) {
          exactMatch = true;
          similarity = 100;
        } else if (primary.sha256 && item.sha256 && primary.sha256 === item.sha256) {
          exactMatch = true;
          similarity = 100;
        } else if (primary._sig && item._sig) {
          const dist = hammingDistance64(primary._sig.hi, primary._sig.lo, item._sig.hi, item._sig.lo);
          similarity = Math.max(0, Math.round(((64 - dist) / 64) * 100));
        }
        if (similarity < minSimilarity) minSimilarity = similarity;

        return {
          path: item.path,
          name: item.name,
          dir: item.dir,
          ext: item.ext,
          size: item.size,
          mtimeMs: item.mtimeMs,
          birthtimeMs: item.birthtimeMs,
          width: item.width,
          height: item.height,
          sha256: item.sha256,
          similarity,
          exactMatch,
        };
      });

      const hasSomeExact = !allExact && filesOut.some((f, idx) => idx > 0 && f.exactMatch);
      const matchType = allExact ? 'exact' : hasSomeExact ? 'mixed' : 'similar';
      const totalBytes = filesOut.reduce((s, x) => s + x.size, 0);
      const reclaimableBytes = totalBytes - filesOut[0].size;

      groups.push({
        id: `grp-${groupSeq++}`,
        matchType,
        minSimilarity,
        count: filesOut.length,
        totalBytes,
        reclaimableBytes,
        files: filesOut,
      });
    }
  }

  // Sort groups by reclaimableBytes descending by default
  groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);

  const duplicateFilesCount = groups.reduce((s, g) => s + (g.count - 1), 0);
  const totalReclaimableBytes = groups.reduce((s, g) => s + g.reclaimableBytes, 0);

  const result = {
    cancelled: false,
    roots,
    mode,
    threshold,
    durationMs: Date.now() - startedAt,
    totalFiles: files.length,
    errorsCount,
    groups,
    summary: {
      totalFiles: files.length,
      groupCount: groups.length,
      duplicateFilesCount,
      reclaimableBytes: totalReclaimableBytes,
      exactGroupCount: groups.filter((g) => g.matchType === 'exact').length,
      similarGroupCount: groups.filter((g) => g.matchType !== 'exact').length,
    },
  };

  onProgress({
    phase: 'done',
    scannedFiles: totalWork,
    totalFiles: Math.max(1, totalWork),
    currentFile: '',
    message: `สแกนเสร็จสิ้น พบ ${groups.length} กลุ่มภาพซ้ำ`,
  });

  return result;
}
