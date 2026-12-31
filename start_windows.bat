@echo off
setlocal EnableDelayedExpansion

cd /d "%~dp0"
title SIM YPS BHAKTI SURUHAN LOR V2

echo ========================================================
echo   SIM YPS BHAKTI SURUHAN LOR V2 - Launcher Windows 11
echo ========================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang. Pasang Node.js LTS terlebih dahulu.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [SETUP] Membuat file .env baru dengan SESSION_SECRET acak permanen...
  for /f "usebackq tokens=*" %%S in (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) do set "GEN_SECRET=%%S"
  > ".env" (
    echo NODE_ENV=production
    echo PORT=3000
    echo SESSION_SECRET=!GEN_SECRET!
    echo # Opsional: batasi domain yang diizinkan (pisahkan koma)
    echo # ALLOWED_ORIGINS=http://localhost:3000,https://sim.yayasananda.org
  )
  echo [OK] File .env berhasil dibuat. Simpan baik-baik dan jangan diunggah ke publik.
)

if not exist "node_modules" (
  echo [SETUP] Memasang dependensi aplikasi...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Gagal memasang dependensi.
    pause
    exit /b 1
  )
)

echo [BUILD] Membangun aplikasi produksi (frontend + server)...
call npm run build
if errorlevel 1 (
  echo [ERROR] Proses build gagal. Periksa log di atas.
  pause
  exit /b 1
)

echo.
echo [INFO] Aplikasi berjalan di: http://localhost:3000
echo [INFO] Untuk akses LAN kantor/sekolah, buka alamat IP komputer ini port 3000.
echo [INFO] Untuk akses internet (online), gunakan reverse proxy HTTPS (Cloudflare Tunnel/Nginx/Caddy).
echo.

set "NODE_ENV=production"
if exist "dist-server\server.mjs" (
  node dist-server\server.mjs
) else (
  npx tsx server.ts
)

pause
