# DupPhoto Cleaner (Windows & macOS)

แอปสแกนหารูปภาพซ้ำ 100% และภาพที่คล้ายกัน พร้อมเปรียบเทียบก่อนลบและย้ายลงถังขยะ (Recycle Bin / Trash) อย่างปลอดภัย

## Build ไฟล์ติดตั้ง (Installer)

### Windows (`Setup.exe`)
รันบนเครื่อง Windows:
```bash
npm install
npm run dist:win
```
ไฟล์ติดตั้งจะอยู่ที่ `dist/DupPhoto Cleaner Setup 1.0.0.exe`

### macOS (`.dmg` สำหรับ Apple Silicon และ Intel)
1. **รันบนเครื่อง Mac โดยตรง:**
   ```bash
   npm install
   npm run dist:mac
   ```
   ไฟล์ `.dmg` (`arm64` และ `x64`) จะถูกสร้างในโฟลเดอร์ `dist/`
2. **หรือใช้ GitHub Actions อัตโนมัติ:**
   อัปโหลดโฟลเดอร์โปรเจกต์นี้ขึ้น GitHub แล้วไปที่แท็บ **Actions → Build Windows & macOS Installers → Run workflow** ระบบจะ build ทั้ง `.exe` และ `.dmg` ให้ดาวน์โหลดได้เลยโดยไม่ต้องมีเครื่อง Mac
