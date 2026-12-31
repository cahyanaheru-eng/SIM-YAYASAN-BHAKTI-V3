# PANDUAN INSTALASI & BUILD EXE WINDOWS
## SPJ BOS MADRASAH DINIYAH MIFTAHUL ULUM 2026

### 1. Kebutuhan Sistem
- Sistem Operasi: Windows 10 atau Windows 11 (64-bit).
- Python 3.10 atau lebih baru (hanya diperlukan saat melakukan build EXE pertama kali).
- Tidak memerlukan koneksi internet saat aplikasi dijalankan oleh bendahara.

### 2. Membuat File Aplikasi Windows EXE (`SPJ_MIFTAHUL_ULUM.exe`)
1. Ekstrak folder `SPJ_MIFTAHUL_ULUM` ke komputer Windows Anda.
2. Klik dua kali file `build.bat`.
3. Skrip akan membuat virtual environment, menginstal `PySide6`, `reportlab`, `openpyxl`, `Pillow`, dan `pyinstaller`, lalu mengkompilasi menjadi file tunggal:
   `dist\SPJ_MIFTAHUL_ULUM.exe`

### 3. Membuat Installer Windows (Opsional)
1. Instal **Inno Setup** (gratis) di Windows.
2. Buka file `installer.iss` menggunakan Inno Setup Compiler lalu klik **Compile**.
3. File installer `Setup_SPJ_Miftahul_Ulum_2026.exe` akan dihasilkan di folder `dist_installer\`. Pengguna akhir cukup menjalankan installer ini tanpa pernah membuka terminal atau kode Python.
