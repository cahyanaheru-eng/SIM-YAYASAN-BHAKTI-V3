# Panduan Audit & Operasional — SIM YPS BHAKTI SURUHAN LOR V2

Dokumen ini merangkum penyempurnaan keamanan, penataan menu BOS/LPJ BOS, temuan database, serta panduan operasional di Windows 11 (LAN maupun online HTTPS).

## 1. Penyempurnaan Keamanan
- **Tanpa password default di tampilan login**: Seluruh contoh password bawaan telah dihapus dari layar login.
- **Wajib ganti kata sandi pertama kali**: Akun baru atau akun yang direset passwordnya oleh Super Admin akan ditandai `must_change_password = 1`. Saat login, pengguna diarahkan mengganti kata sandi (minimal 8 karakter, berbeda dari username dan password lama) sebelum bisa mengakses data aplikasi.
- **Penggantian kata sandi mandiri**: Tersedia tombol **Ubah Kata Sandi Saya** di menu **Pengaturan**. Mengganti kata sandi otomatis memutus sesi token lama.
- **SESSION_SECRET permanen**: Simpan `SESSION_SECRET` acak minimal 32 karakter di file `.env` (otomatis dibuat saat pertama kali menjalankan `start_windows.bat` di Windows 11). Jangan unggah `.env` ke repository atau publik.
- **Perlindungan folder database & backup**: Akses HTTP ke `/storage/backups/*`, file database (`.db`, `.db-wal`, `.db-shm`, `.sqlite`), arsip `.zip`, file skrip/config (`.env`, `.sh`, `.bat`, `.ps1`, `.js`, `.html`, `.svg`), dan traversal `..` diblokir untuk **semua peran** (termasuk Super Admin).
- **Keamanan upload, backup & restore**: Upload hanya mengizinkan folder yang terdaftar. Backup dibatasi ke dalam `storage/backups/`. Restore otomatis membuat cadangan `pre_restore_<waktu>.db` sebelum menimpa database serta menolak symlink dan file berbahaya di dalam arsip ZIP.
- **Hak akses tahun anggaran & isolasi unit**: Hanya `SUPER_ADMIN_YAYASAN` yang dapat menambah/mengubah/mengunci tahun anggaran. Tahun anggaran berstatus `TUTUP` menolak seluruh penambahan/perubahan/penghapusan pagu, pencairan, alokasi, dan transaksi (`HTTP 409`).
- **Audit log & riwayat cetak**: Gagal login, ubah/reset password, akses storage terlarang, kunci/buka tahun, upload file, restore ditolak, dan seluruh aktivitas cetak/unduh LPJ BOS tercatat di `audit_log` dan `print_log`.

## 2. Pengelompokan Menu BOS / LPJ BOS (A–H)
Seluruh pengelolaan BOS/LPJ kini terpusat di satu menu utama **`PELAPORAN ANGGARAN BOS / LPJ BOS`** dengan lencana status otomatis (`Lengkap` / `Perlu Cek` / `Belum`) yang terhubung ke pemeriksaan pre-flight:
- **A. Persiapan dan Perencanaan Anggaran** — Identitas BOS, Pengaturan Tahun Anggaran, Sumber Dana & Penerimaan, Pagu, Komponen Belanja, ARKAS, Rincian & Rencana Penggunaan Dana.
- **B. Pelaksanaan dan Realisasi Anggaran** — Input Penerimaan, Input Pengeluaran, Daftar Transaksi, Realisasi, Rekap Penggunaan, Monitoring Sisa Anggaran.
- **C. Pembukuan dan Buku Kas** — BKU, Buku Pembantu Kas, Buku Pembantu Bank, Buku Pembantu Pajak, Rekapitulasi Penerimaan & Pengeluaran, Saldo & Penutupan Kas.
- **D. Bukti Transaksi dan Dokumen Pendukung** — Cetak Kwitansi, Nota Pembelian, Bukti Pembayaran, Daftar Penerima Honorarium, Daftar Pembelian Barang & Jasa, Lampiran Bukti, Arsip Dokumen.
- **E. Perpajakan** — Pencatatan, Perhitungan, Rekapitulasi, Bukti Setor, dan Arsip Pajak.
- **F. Verifikasi dan Rekonsiliasi** — Kelengkapan Transaksi, Bukti Pengeluaran, Rekonsiliasi Kas, Realisasi, Validasi Dokumen LPJ, dan Daftar Belum Lengkap.
- **G. Pencetakan Laporan LPJ BOS** — Laporan Realisasi, BKU, Pembantu Kas/Bank/Pajak, Rekapitulasi, Penerimaan/Pengeluaran, Honor, Pembelian, Kwitansi/Nota, Lampiran, Berita Acara, dan Paket Lengkap LPJ PDF.
- **H. Pengaturan dan Arsip LPJ** — Format Laporan, Penandatangan, Arsip per Tahun Anggaran, Riwayat Pencetakan, Backup Data LPJ, dan Penguncian Tahun Anggaran.

## 3. Data Induk Orang, Guru/Ustadz, dan Siswa/Santri
- **Identitas terpusat (`orang_induk` + `orang_peran_unit`)**: Dilengkapi indeks unik parsial untuk mencegah duplikasi NIK yang sama (panjang minimal 10 digit).
- **Guru/Ustadz**: Input satuan, impor Excel + pratinjau + deteksi duplikasi, upload dokumen, riwayat perubahan, serta **Cetak Biodata** (iframe cetak aman).
- **Siswa/Santri**: Form terpadu (identitas, orang tua/wali, pendidikan, lembaga/kelas, tahun masuk & status), NIS otomatis, naik kelas massal, mutasi, alumni, impor Excel, dan kartu pelajar.

## 4. Temuan Database Penting (`siswa = 0`)
- Database aktif saat ini memiliki `0` baris pada tabel `siswa`.
- Berdasarkan pengecekan arsip cadangan (tanpa mengubah data aktif):
  - `SPJ_MIFTAHUL_ULUM/storage/backups/pre_kosongkan_siswa_2026-12-11T13-14-01-444Z.db` menyimpan `627` siswa (`42` ustadz, `373` orang induk, `33` rombel).
  - `SPJ_MIFTAHUL_ULUM/storage/backups/pre_kosongkan_guru_siswa_2026-12-11T15-24-00-842Z.db` memiliki `0` siswa.
- Artinya data siswa sebelumnya sengaja dikosongkan. **Tidak dilakukan pemulihan otomatis** demi menjaga konsistensi histori. Bila diperlukan kembali, pulihkan secara selektif dari cadangan di atas setelah verifikasi admin yayasan.
- Cadangan keamanan sebelum penyempurnaan ini tersimpan di `SPJ_MIFTAHUL_ULUM/storage/backups/pre_audit_v2_20261231.db` (integritas `ok`).

## 5. Menjalankan di Windows 11 (LAN & Online HTTPS)
### Mode Lokal / LAN Sekolah
1. Pastikan **Node.js LTS** sudah terpasang.
2. Klik dua kali `start_windows.bat` di folder aplikasi.
   - Saat dijalankan pertama kali, file `.env` dengan `SESSION_SECRET` acak permanen akan dibuat otomatis.
3. Buka `http://localhost:3000` di komputer server, atau `http://<IP-KOMPUTER-SERVER>:3000` dari komputer lain di jaringan LAN yang sama (izinkan port `3000` di Windows Firewall hanya untuk profil jaringan *Private*).

### Mode Akses Online (Disarankan)
- Jangan membuka port `3000` langsung ke internet publik tanpa enkripsi.
- Gunakan **Cloudflare Tunnel**, **Caddy**, atau **Nginx** sebagai reverse proxy HTTPS di depan `http://127.0.0.1:3000`.
- Atur `ALLOWED_ORIGINS` di `.env` sesuai domain resmi yayasan (mis. `https://sim.yayasananda.org`).
- Lakukan backup rutin mingguan melalui menu **Backup Data LPJ** dan salin file cadangan ke penyimpanan terpisah (offline/cloud terenkripsi).
