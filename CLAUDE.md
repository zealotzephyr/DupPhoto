# DupPhoto Cleaner

Desktop app (Electron + Express + sharp) for Windows and macOS that finds duplicate and similar photos
and moves the ones the user picks to the Recycle Bin / Trash. Reply in Thai.

- `electron/main.cjs`: desktop window. `src/`: server, scanner, recycle bin. `public/`: user interface.
- Install: `npm install`. Run: `npm start`. Test: `npm test`.
- Installers: `npm run dist:win` on Windows, `npm run dist:mac` on a Mac. Output goes to `dist/`.
- Keep it working on both Windows and macOS.

## Git

When a task is finished and `npm test` passes, commit with a clear message and push to `origin`.
Do not push unfinished or broken work. Never commit secrets, `node_modules` or `dist`, and never force-push.
Pushing a `v*` tag starts the installer build on GitHub Actions, so do that only when the user asks.
