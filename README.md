# DupPhoto Cleaner (Windows & macOS)

แอปสแกนหารูปภาพซ้ำ 100% และภาพที่คล้ายกัน พร้อมเปรียบเทียบก่อนลบและย้ายลงถังขยะ (Recycle Bin / Trash) อย่างปลอดภัย

*Desktop app that finds exact and visually similar duplicate photos, lets you compare them, and moves the ones you pick to the Recycle Bin / Trash.*

## ดาวน์โหลด

**[โหลดเวอร์ชันล่าสุด](https://github.com/zealotzephyr/DupPhoto/releases/latest)** → เลือก `DupPhoto-Cleaner-Setup-1.0.0.exe` แล้วติดตั้งตามขั้นตอน

ไฟล์นี้สำหรับ Windows แบบ 64 บิต ส่วน macOS ยังไม่มีตัวติดตั้งให้โหลด ต้อง build เองตามขั้นตอนด้านล่าง

ตัวติดตั้งไม่ได้เซ็นใบรับรอง Windows จึงอาจขึ้นเตือน "Windows protected your PC" ถ้าไม่มั่นใจ อ่านซอร์สและ build เองได้

## วิธีใช้

1. เปิด DupPhoto Cleaner แล้วเพิ่มโฟลเดอร์รูปที่ต้องการตรวจ
2. สแกน แล้วเปรียบเทียบรูปในแต่ละกลุ่ม
3. เลือกรูปที่ไม่ต้องการ แล้วย้ายลงถังขยะ

ภาพที่ "คล้ายกัน" อาจไม่ใช่ภาพเดียวกัน ควรเปรียบเทียบก่อนลบทุกครั้ง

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
