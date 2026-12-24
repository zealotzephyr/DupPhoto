const { app, BrowserWindow, dialog, shell } = require('electron');
const fsp = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow = null;
let httpServer = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createElectronTrashFn() {
  return async function electronMoveToTrash(filePaths) {
    if (!Array.isArray(filePaths) || filePaths.length === 0) {
      return { deleted: [], failed: [] };
    }
    const deleted = [];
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
        await shell.trashItem(resolved);
        deleted.push({ path: resolved, size: stat.size });
      } catch (err) {
        failed.push({ path: resolved, error: err.message || 'ย้ายไปถังขยะไม่สำเร็จ' });
      }
    }

    return { deleted, failed };
  };
}

async function startEmbeddedServer() {
  const serverModuleUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'server.js')).href;
  const { createApp } = await import(serverModuleUrl);

  const trashFn = await createElectronTrashFn();

  const pickFolderFn = async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'เลือกโฟลเดอร์ที่ต้องการสแกนหารูปภาพซ้ำ',
      properties: ['openDirectory', 'multiSelections'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return [];
    }
    return result.filePaths;
  };

  const revealFn = (filePath) => {
    shell.showItemInFolder(path.resolve(filePath));
  };

  const expressApp = createApp({
    trashFn,
    pickFolderFn,
    revealFn,
  });

  return new Promise((resolve, reject) => {
    const server = http.createServer(expressApp);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function createWindow(port) {
  const iconPath = path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 920,
    minHeight: 640,
    backgroundColor: '#0c0f16',
    title: 'DupPhoto Cleaner',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    const { server, port } = await startEmbeddedServer();
    httpServer = server;
    await createWindow(port);

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0 && httpServer) {
        const addr = httpServer.address();
        await createWindow(addr.port);
      }
    });
  } catch (err) {
    dialog.showErrorBox('DupPhoto Cleaner Startup Error', err?.stack || String(err));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (httpServer) {
    try {
      httpServer.close();
    } catch {
      // ignore
    }
  }
});
