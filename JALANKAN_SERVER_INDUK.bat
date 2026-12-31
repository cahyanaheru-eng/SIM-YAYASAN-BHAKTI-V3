@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"
title SERVER INDUK AKTIF - SPJ BOS Miftahul Ulum (Port 3000)

set "PORT=3000"

where node >nul 2>&1
if errorlevel 1 (
    if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
)
where node >nul 2>&1
if errorlevel 1 (
    echo [PERHATIAN] Node.js belum terpasang. Jalankan INSTALL_SERVER_INDUK.bat terlebih dahulu.
    pause
    exit /b 1
)

:: Deteksi database otomatis (mempertahankan data lama)
if exist "%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
) else if exist "%ROOT_DIR%\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\storage"
) else if exist "%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage"
) else (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
)

:: Pastikan dependensi runtime siap
if not exist "%ROOT_DIR%\node_modules\express" (
    echo [PROSES] Memasang paket runtime server...
    call npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
) else if not exist "%ROOT_DIR%\node_modules\qrcode" (
    echo [PROSES] Memperbarui paket QR Server...
    call npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
)

if not exist "%ROOT_DIR%\node_modules\express" (
    echo [GAGAL] Paket server belum lengkap. Jalankan INSTALL_SERVER_INDUK.bat dengan internet aktif.
    pause
    exit /b 1
)

:: Hentikan proses lama pada port 3000 agar tidak bentrok
for /f "tokens=5" %%a in ('netstat -aon 2^>nul ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

cls
echo ============================================================================
echo   SERVER INDUK AKTIF - SPJ BOS MADRASAH DINIYAH ^& PKBM MIFTAHUL ULUM
echo ============================================================================
echo   Database : %SPJ_STORAGE_DIR%
echo   Akses di Komputer Induk ini : http://localhost:%PORT%
echo.
echo   ALAMAT AKSES UNTUK KLIEN KOMPUTER / LAPTOP / HP (1 JARINGAN Wi-Fi/LAN):
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Sort-Object { if($_.IPAddress -like '192.168.*'){0}else{1} } | ForEach-Object { Write-Host ('   --> http://' + $_.IPAddress + ':%PORT%  (' + $_.InterfaceAlias + ')') -ForegroundColor Green }"
echo.
echo   TIPS: Buka menu "Pengaturan" di aplikasi untuk memindai QR CODE lewat HP!
echo   JANGAN TUTUP jendela ini selama komputer/HP klien sedang mengakses aplikasi.
echo ============================================================================
echo.

:: Buka browser di komputer induk otomatis setelah 3 detik
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:%PORT%"

set "NODE_ENV=production"
set "NODE_NO_WARNINGS=1"
if exist "%ROOT_DIR%\dist-server\server.mjs" (
    node "%ROOT_DIR%\dist-server\server.mjs"
) else (
    npx tsx server.ts
)
pause
