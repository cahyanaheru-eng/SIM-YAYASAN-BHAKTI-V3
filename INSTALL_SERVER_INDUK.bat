@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"
title Installer Server Induk - SPJ BOS Miftahul Ulum

echo ============================================================================
echo   INSTALER KOMPUTER INDUK / SERVER - SPJ BOS MIFTAHUL ULUM 2026
echo   Memasang Server Lokal agar bisa diakses banyak Laptop ^& HP lewat Browser
echo ============================================================================
echo.

:: 1. Pastikan Node.js tersedia (termasuk cek path default setelah instalasi baru)
where node >nul 2>&1
if errorlevel 1 (
    if exist "%ProgramFiles%\nodejs\node.exe" (
        set "PATH=%ProgramFiles%\nodejs;%PATH%"
    )
)
where node >nul 2>&1
if errorlevel 1 (
    echo [PERHATIAN] Node.js belum terpasang di komputer induk ini.
    where winget >nul 2>&1
    if not errorlevel 1 (
        echo [PROSES] Menginstal Node.js LTS otomatis via winget...
        winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
        if exist "%ProgramFiles%\nodejs\node.exe" (
            set "PATH=%ProgramFiles%\nodejs;%PATH%"
        )
    )
)

where node >nul 2>&1
if errorlevel 1 (
    echo [INFO] Silakan unduh dan instal Node.js LTS dari https://nodejs.org
    echo        Setelah selesai instalasi Node.js, klik 2x INSTALL_SERVER_INDUK.bat lagi.
    start "" "https://nodejs.org/en/download"
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js terdeteksi: %NODE_VER%

:: 2. Deteksi lokasi database lama agar data tetap aman
if exist "%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
) else if exist "%ROOT_DIR%\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\storage"
) else if exist "%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage\spj_miftahul_ulum_2026.db" (
    set "SPJ_STORAGE_DIR=%LOCALAPPDATA%\SPJ_MIFTAHUL_ULUM\storage"
) else (
    set "SPJ_STORAGE_DIR=%ROOT_DIR%\SPJ_MIFTAHUL_ULUM\storage"
)
echo [OK] Lokasi database server: "%SPJ_STORAGE_DIR%"

:: 3. Pasang pustaka runtime Node.js (tanpa devDependencies/vite agar anti gagal)
echo.
echo [LANGKAH 1/4] Memasang paket runtime server...
call npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
if not exist "%ROOT_DIR%\node_modules\express" (
    echo.
    echo [PERINGATAN] Mencoba ulang instalasi paket server...
    call npm install --omit=dev --force --no-audit --no-fund
)
if not exist "%ROOT_DIR%\node_modules\express" (
    echo [GAGAL] Instalasi paket server gagal. Pastikan koneksi internet aktif saat instalasi awal.
    pause
    exit /b 1
)
echo [OK] Paket runtime server terpasang.

:: 4. Buka Port 3000 di Windows Defender Firewall agar klien HP & laptop lain bisa terhubung
echo.
echo [LANGKAH 2/4] Membuka Firewall Port 3000 untuk akses Klien LAN ^& HP...
netsh advfirewall firewall show rule name="SPJ_Server_3000" >nul 2>&1
if errorlevel 1 (
    net session >nul 2>&1
    if not errorlevel 1 (
        netsh advfirewall firewall add rule name="SPJ_Server_3000" dir=in action=allow protocol=TCP localport=3000 profile=private,domain,public >nul 2>&1
        echo [OK] Aturan Firewall Port 3000 berhasil ditambahkan.
    ) else (
        powershell -NoProfile -Command "try { Start-Process -FilePath 'netsh' -ArgumentList 'advfirewall','firewall','add','rule','name=SPJ_Server_3000','dir=in','action=allow','protocol=TCP','localport=3000','profile=private,domain,public' -Verb RunAs -Wait } catch { exit 1 }" >nul 2>&1
        if errorlevel 1 (
            echo [INFO] Aturan Firewall dilewati. Jika klien HP belum bisa terhubung, izinkan Port 3000 TCP di Windows Firewall.
        ) else (
            echo [OK] Aturan Firewall Port 3000 berhasil ditambahkan.
        )
    )
) else (
    echo [OK] Aturan Firewall Port 3000 sudah aktif.
)

:: 5. Buat Shortcut Desktop aman terhadap spasi/tanda kurung pada nama folder
echo.
echo [LANGKAH 3/4] Membuat Shortcut di Desktop Windows...
set "SPJ_ROOT_DIR=%ROOT_DIR%"
set "VBS_TMP=%TEMP%\spj_create_server_shortcuts.vbs"
> "%VBS_TMP%" echo Set WshShell = CreateObject("WScript.Shell")
>> "%VBS_TMP%" echo strDesktop = WshShell.SpecialFolders("Desktop")
>> "%VBS_TMP%" echo strDir = WshShell.Environment("PROCESS")("SPJ_ROOT_DIR")
>> "%VBS_TMP%" echo Set s1 = WshShell.CreateShortcut(strDesktop ^& "\SPJ - Jalankan Server Induk.lnk")
>> "%VBS_TMP%" echo s1.TargetPath = strDir ^& "\JALANKAN_SERVER_INDUK.bat"
>> "%VBS_TMP%" echo s1.WorkingDirectory = strDir
>> "%VBS_TMP%" echo s1.Description = "Jalankan Komputer Induk Server SPJ BOS & ARKAS Miftahul Ulum"
>> "%VBS_TMP%" echo If CreateObject("Scripting.FileSystemObject").FileExists(strDir ^& "\SPJ_MIFTAHUL_ULUM\assets\icons\app.ico") Then s1.IconLocation = strDir ^& "\SPJ_MIFTAHUL_ULUM\assets\icons\app.ico"
>> "%VBS_TMP%" echo s1.Save
>> "%VBS_TMP%" echo Set s2 = WshShell.CreateShortcut(strDesktop ^& "\SPJ - Buka Aplikasi (Browser).lnk")
>> "%VBS_TMP%" echo s2.TargetPath = "http://localhost:3000"
>> "%VBS_TMP%" echo s2.Save
cscript //nologo "%VBS_TMP%"
del /q "%VBS_TMP%" >nul 2>&1
echo [OK] Shortcut Desktop berhasil dibuat.

:: 6. Opsi Auto-Start saat Komputer Induk dinyalakan
echo.
echo [LANGKAH 4/4] Pengaturan Auto-Start:
set "ASK_AUTO="
set /p ASK_AUTO="Apakah Server Induk ingin otomatis berjalan saat Windows menyala? (Y/N) [Y]: "
if "%ASK_AUTO%"=="" set "ASK_AUTO=Y"
if /i "%ASK_AUTO%"=="Y" (
    call "%ROOT_DIR%\PASANG_AUTOSTART_WINDOWS.bat" /silent
)

echo.
echo ============================================================================
echo   INSTALASI SERVER INDUK SELESAI!
echo   Server akan langsung dijalankan sekarang...
echo ============================================================================
call "%ROOT_DIR%\JALANKAN_SERVER_INDUK.bat"
