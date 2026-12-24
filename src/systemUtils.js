import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function getQuickFolders() {
  const home = os.homedir();
  const candidates = [
    { label: 'Pictures (รูปภาพ)', path: path.join(home, 'Pictures') },
    { label: 'Downloads (ดาวน์โหลด)', path: path.join(home, 'Downloads') },
    { label: 'Desktop (หน้าจอ)', path: path.join(home, 'Desktop') },
    { label: 'Documents (เอกสาร)', path: path.join(home, 'Documents') },
    { label: 'OneDrive Pictures', path: path.join(home, 'OneDrive', 'Pictures') },
  ];

  const available = [];
  const seen = new Set();
  for (const item of candidates) {
    try {
      if (fs.existsSync(item.path) && fs.statSync(item.path).isDirectory()) {
        const key = item.path.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          available.push(item);
        }
      }
    } catch {
      // ignore
    }
  }
  return available;
}

export function pickFolderDialog() {
  if (process.platform === 'darwin') {
    return new Promise((resolve, reject) => {
      const child = spawn(
        'osascript',
        ['-e', 'POSIX path of (choose folder with prompt "เลือกโฟลเดอร์ที่ต้องการสแกนหารูปภาพซ้ำ")'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
      child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          if (stderr.includes('-128')) return resolve(null); // User canceled
          return reject(new Error(stderr || `osascript exit ${code}`));
        }
        resolve(stdout.trim() || null);
      });
    });
  }

  return new Promise((resolve, reject) => {
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.ShowInTaskbar = $false
$owner.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "เลือกโฟลเดอร์ที่ต้องการสแกนหารูปภาพซ้ำ"
$dialog.UseDescriptionForTitle = $true
$dialog.ShowNewFolderButton = $false
$result = $dialog.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dialog.SelectedPath
}
`;
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on('data', (c) => stdoutChunks.push(c));
    child.stderr.on('data', (c) => stderrChunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (code !== 0 && stderr) {
        reject(new Error(stderr));
        return;
      }
      resolve(stdout || null);
    });
  });
}

export function revealInExplorer(filePath) {
  const resolved = path.resolve(filePath);
  if (process.platform === 'darwin') {
    const child = spawn('open', ['-R', resolved], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  const child = spawn('explorer.exe', [`/select,${resolved}`], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}
