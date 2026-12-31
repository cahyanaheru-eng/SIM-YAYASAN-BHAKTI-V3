@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"
title SPJ BOS Madrasah Diniyah & PKBM Miftahul Ulum (Versi Terbaru)

echo ============================================================================
echo   SPJ BOS MADRASAH DINIYAH ^& PKBM MIFTAHUL ULUM - VERSI LENGKAP TERBARU
echo   Fitur: Login Tahun Ajaran, 3 Jenjang, ARKAS 2026, SK Yayasan/Lembaga,
echo          Upload Kop Surat, Kelas, Mapel, Dapodik/EMIS ^& SPJ 1-Klik
echo ============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
)
where node >nul 2>&1
if errorlevel 1 (
    echo [PERHATIAN] Node.js belum terpasang di Windows ini.
    echo Silakan instal Node.js LTS terlebih dahulu dari: https://nodejs.org
    start "" "https://nodejs.org/en/download"
    pause
    exit /b 1
)

:: Deteksi otomatis database lama agar data tidak hilang
if exist "%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
) else if exist "%ROOT_DIR%\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\storage"
) else if exist "%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage"
) else (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
)
echo [INFO] Lokasi Database Aktif: "%SPJ_STORAGE_DIR%"

:: Instal pustaka runtime bila belum ada
if not exist "%ROOT_DIR%\node_modules\express" (
    echo [PROSES] Menginstal komponen aplikasi pertama kali...
    call npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
) else if not exist "%ROOT_DIR%\node_modules\qrcode" (
    echo [PROSES] Memperbarui komponen aplikasi...
    call npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
)

if not exist "%ROOT_DIR%\node_modules\express" (
    echo [GAGAL] Instalasi pustaka gagal. Pastikan koneksi internet aktif lalu coba lagi.
    pause
    exit /b 1
)

:: Hentikan server lama di port 3000 agar tidak bentrok
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":3000 " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

:: Jalankan server aplikasi versi terbaru
echo [PROSES] Menjalankan server aplikasi versi terbaru pada port 3000...
set "NODE_ENV=production"
set "NODE_NO_WARNINGS=1"
set "PORT=3000"
if exist "%ROOT_DIR%\dist-server\server.mjs" (
    start "Server SPJ Miftahul Ulum Terbaru" /min cmd /c "cd /d "%ROOT_DIR%" && set NODE_ENV=production && set NODE_NO_WARNINGS=1 && set PORT=3000 && set SPJ_STORAGE_DIR=%SPJ_STORAGE_DIR% && node dist-server\server.mjs"
) else (
    start "Server SPJ Miftahul Ulum Terbaru" /min cmd /c "cd /d "%ROOT_DIR%" && set NODE_ENV=production && set NODE_NO_WARNINGS=1 && set PORT=3000 && set SPJ_STORAGE_DIR=%SPJ_STORAGE_DIR% && npx tsx server.ts"
)

powershell -NoProfile -Command "for($i=0;$i -lt 30;$i++){ try{ $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 1; if($r.StatusCode -eq 200){ break } }catch{}; Start-Sleep -Milliseconds 500 }" >nul 2>&1

if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://127.0.0.1:3000
) else if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=http://127.0.0.1:3000
) else if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://127.0.0.1:3000
) else (
    start "" "http://127.0.0.1:3000"
)

echo.
echo [SELESAI] Aplikasi versi terbaru telah dibuka!
echo Biarkan jendela "Server SPJ Miftahul Ulum Terbaru" di taskbar tetap terbuka selama memakai aplikasi.
timeout /t 4 >nul
exit /b 0
