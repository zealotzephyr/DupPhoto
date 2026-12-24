import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';

function runPowerShellWithStdin(script, stdinText) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );

    const stdoutChunks = [];
    const stderrChunks = [];

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (code !== 0 && !stdout) {
        reject(new Error(stderr || `PowerShell exited with code ${code}`));
        return;
      }
      resolve({ code, stdout, stderr });
    });

    if (stdinText !== undefined && stdinText !== null) {
      child.stdin.write(stdinText, 'utf8');
    }
    child.stdin.end();
  });
}

/**
 * Move one or more files to the Windows Recycle Bin safely using
 * Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile.
 */
export async function moveToRecycleBin(filePaths) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return { deleted: [], failed: [] };
  }

  const validPaths = [];
  const failed = [];

  for (const rawPath of filePaths) {
    if (!rawPath || typeof rawPath !== 'string') continue;
    const resolved = path.resolve(rawPath);
    try {
      const stat = await fsp.stat(resolved);
      if (!stat.isFile()) {
        failed.push({ path: resolved, error: 'ไม่ใช่ไฟล์ปกติ' });
        continue;
      }
      validPaths.push({ path: resolved, size: stat.size });
    } catch (err) {
      failed.push({ path: resolved, error: err.message || 'ไม่พบไฟล์' });
    }
  }

  if (validPaths.length === 0) {
    return { deleted: [], failed };
  }

  if (process.platform === 'darwin') {
    const deleted = [];
    for (const item of validPaths) {
      try {
        await new Promise((resolve, reject) => {
          const child = spawn(
            'osascript',
            ['-e', 'on run argv\n tell application "Finder" to delete POSIX file (item 1 of argv)\nend run', item.path],
            { stdio: ['ignore', 'pipe', 'pipe'] }
          );
          let stderr = '';
          child.stderr.on('data', (c) => { stderr += c.toString(); });
          child.on('error', reject);
          child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr || `osascript exit ${code}`))));
        });
        deleted.push({ path: item.path, size: item.size });
      } catch (err) {
        failed.push({ path: item.path, error: err.message || 'ย้ายไปถังขยะไม่สำเร็จ' });
      }
    }
    return { deleted, failed };
  }

  if (process.platform !== 'win32') {
    throw new Error('ระบบปฏิบัติการนี้ต้องใช้งานผ่านแอป Electron เพื่อย้ายไฟล์ลงถังขยะ');
  }

  const psScript = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName Microsoft.VisualBasic
$raw = [Console]::In.ReadToEnd()
$items = ConvertFrom-Json -InputObject $raw
if ($items -is [string]) { $items = @($items) }
$results = @()
foreach ($p in $items) {
  try {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
      $p,
      [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
      [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
    )
    $results += [PSCustomObject]@{ path = $p; ok = $true; error = $null }
  } catch {
    $results += [PSCustomObject]@{ path = $p; ok = $false; error = $_.Exception.Message }
  }
}
ConvertTo-Json -InputObject $results -Compress
`;

  const { stdout } = await runPowerShellWithStdin(
    psScript,
    JSON.stringify(validPaths.map((x) => x.path))
  );

  let parsed = [];
  try {
    const json = JSON.parse(stdout);
    parsed = Array.isArray(json) ? json : [json];
  } catch (err) {
    throw new Error(`ไม่สามารถอ่านผลลัพธ์จาก Recycle Bin ได้: ${err.message}`);
  }

  const sizeLookup = new Map(validPaths.map((x) => [x.path.toLowerCase(), x.size]));
  const deleted = [];

  for (const item of parsed) {
    if (item.ok) {
      deleted.push({
        path: item.path,
        size: sizeLookup.get(String(item.path).toLowerCase()) || 0,
      });
    } else {
      failed.push({
        path: item.path,
        error: item.error || 'ย้ายไปถังขยะไม่สำเร็จ',
      });
    }
  }

  return { deleted, failed };
}
