@echo off
echo ============================================================================
echo BUILD APLIKASI DESKTOP WINDOWS: SPJ BOS MIFTAHUL ULUM 2026
echo ============================================================================

python -m venv venv
call venv\Scripts\activate.bat

pip install --upgrade pip
pip install -r requirements.txt

pyinstaller --noconfirm --onefile --windowed ^
  --name "SPJ_MIFTAHUL_ULUM" ^
  --hidden-import bcrypt ^
  --hidden-import docx ^
  --add-data "database\schema.sql;database" ^
  --add-data "assets;assets" ^
  main.py

echo.
echo Build selesai! File EXE tersedia di: dist\SPJ_MIFTAHUL_ULUM.exe
echo Data database akan otomatis tersimpan permanen di folder storage\ sebelah EXE atau %%LOCALAPPDATA%%\SPJ_MIFTAHUL_ULUM.
pause
