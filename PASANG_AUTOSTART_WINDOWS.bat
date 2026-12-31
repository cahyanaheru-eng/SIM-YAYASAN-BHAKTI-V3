@echo off
setlocal DisableDelayedExpansion
set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "LNK_PATH=%STARTUP_DIR%\SPJ_Server_Induk_Miftahul_Ulum.lnk"

if /i "%~1"=="/hapus" (
    if exist "%LNK_PATH%" del /q "%LNK_PATH%"
    echo [OK] Auto-Start Server Induk telah dinonaktifkan.
    if /i not "%~2"=="/silent" pause
    exit /b 0
)

set "SPJ_ROOT_DIR=%ROOT_DIR%"
set "SPJ_LNK_PATH=%LNK_PATH%"
set "VBS_TMP=%TEMP%\spj_autostart.vbs"
> "%VBS_TMP%" echo Set WshShell = CreateObject("WScript.Shell")
>> "%VBS_TMP%" echo Set env = WshShell.Environment("PROCESS")
>> "%VBS_TMP%" echo strDir = env("SPJ_ROOT_DIR")
>> "%VBS_TMP%" echo Set link = WshShell.CreateShortcut(env("SPJ_LNK_PATH"))
>> "%VBS_TMP%" echo link.TargetPath = strDir ^& "\JALANKAN_SERVER_INDUK.bat"
>> "%VBS_TMP%" echo link.WorkingDirectory = strDir
>> "%VBS_TMP%" echo link.WindowStyle = 7
>> "%VBS_TMP%" echo link.Description = "Auto-Start Server Induk SPJ Miftahul Ulum"
>> "%VBS_TMP%" echo link.Save
cscript //nologo "%VBS_TMP%"
del /q "%VBS_TMP%" >nul 2>&1
echo [OK] Server Induk akan otomatis berjalan setiap Windows dinyalakan!
echo      (Untuk menonaktifkan, jalankan: PASANG_AUTOSTART_WINDOWS.bat /hapus)
if /i not "%~1"=="/silent" pause
