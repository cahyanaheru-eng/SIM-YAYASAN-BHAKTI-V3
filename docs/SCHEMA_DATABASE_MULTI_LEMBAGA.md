# Skema Database Multi-Unit — SIM YAYASAN BHAKTI (SQLite Terpusat)

Aplikasi menggunakan **satu database SQLite terpusat** di:
- `SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db` (`PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`).

---

## 1. Tabel Master Unit Lembaga (`jenjang`)

Tabel `jenjang` menyimpan identitas 7 unit lembaga aktif di bawah naungan Yayasan. Pemisahan data antarunit (*tenant isolation*) menggunakan kolom `jenjang_id` (`REFERENCES jenjang(id)`).

| `id` | `kode` | `nama` | `nama_singkat` | `aktif` | Keterangan |
|---:|---|---|---|---:|---|
| 1 | `ULA` | Madrasah Diniyah Ula Miftahul Ulum | MDT Ula | 1 | Jenjang Pertama (Madrasah Diniyah Takmiliyah Ula) |
| 2 | `WST` | Madrasah Diniyah Wustha Miftahul Ulum | MDT Wustha | 1 | Jenjang Kedua (Madrasah Diniyah Takmiliyah Wustha) |
| 3 | `PKBM` | PKBM Miftahul Ulum | PKBM | 1 | Unit Pendidikan Kesetaraan (Paket A / B / C) |
| 4 | `MTS` | MTs Miftahul Huda | MTs Miftahul Huda | 1 | Madrasah Tsanawiyah Miftahul Huda |
| 5 | `MA` | MA Unggulan | MA Unggulan | 1 | Madrasah Aliyah Unggulan |
| 6 | `SMK` | SMK Bhakti | SMK Bhakti | 1 | Sekolah Menengah Kejuruan Bhakti |
| 7 | `PONPES` | Pondok Pesantren | Pondok Pesantren | 1 | Unit Pondok Pesantren Yayasan Bhakti |

---

## 2. Identitas Orang Terpusat Yayasan (`orang_induk` & `orang_peran_unit`)

Untuk mencegah duplikasi profil santri, siswa, ustadz/guru, pegawai, dan pengurus yang aktif di lebih dari satu unit (misalnya santri Pondok Pesantren yang sekaligus bersekolah di MTs Miftahul Huda atau mengajar di MDT Ula):
- **`orang_induk`** menyimpan profil unik satu orang dengan `kode_yayasan` (`YYS-00001`, ...), `nik`, `nisn`, `nuptk`, biodata, kontak, dan status aktif.
- **`orang_peran_unit`** memetakan keanggotaan/peran satu orang ke unit lembaga (`jenjang_id`), kategori peran (`SANTRI`, `SISWA`, `USTADZ_GURU`, `PEGAWAI`, `PENGURUS`), jabatan/kelas, nomor induk unit, dan tautan `ustadz_id` / `siswa_id` (`UNIQUE(orang_id, jenjang_id, peran_kategori)`).
- **`ustadz.orang_id`** dan **`siswa.orang_id`** menautkan modul kepegawaian dan peserta didik di tiap unit ke identitas terpusat secara otomatis saat create/update/import Excel maupun sinkronisasi massal (`POST /api/yayasan/orang/sync`).

---

## 3. Daftar Lengkap 39 Tabel & Isolasi Data Langsung (`jenjang_id`)

### A. Tabel Terpartisi Langsung Berdasarkan `jenjang_id` (Unit)
1. `profil_madrasah`
2. `pagu_anggaran`
3. `pencairan_dana`
4. `alokasi_anggaran`
5. `transaksi`
6. `buku_kas`
7. `ustadz` (+ `orang_id`)
8. `santri_kelas`
9. `siswa` (+ `orang_id`)
10. `mata_pelajaran`
11. `rekanan`
12. `mutasi_kas`
13. `berita_acara_kas`
14. `inventaris`
15. `lampiran_kegiatan`
16. `spj_draft_sections`
17. `sk_ustadz`
18. `sk_lembaga`
19. `arkas_tahapan`
20. `arkas_rapor_rkt`
21. `arkas_kertas_kerja`
22. `arkas_pengesahan`
23. `backup_log`
24. `audit_log`

### B. Tabel Anak Transaksi dengan Kolom `jenjang_id` Langsung + Indeks + Foreign Key ke `transaksi`
Mulai rilis SIM YAYASAN BHAKTI, keenam tabel anak ini juga menyimpan **`jenjang_id` secara langsung** (otomatis disinkronkan dari `transaksi.jenjang_id` saat `INSERT` dan migrasi backfill):
25. `detail_transaksi` (`transaksi_id`, `jenjang_id`)
26. `kwitansi` (`transaksi_id`, `jenjang_id`)
27. `nota` (`transaksi_id`, `jenjang_id`)
28. `pajak` (`transaksi_id`, `jenjang_id`)
29. `dokumen_pendukung` (`transaksi_id`, `jenjang_id`)
30. `persetujuan` (`transaksi_id`, `jenjang_id`)

### C. Tabel Identitas Orang Terpusat Yayasan
31. `orang_induk`
32. `orang_peran_unit`

### D. Tabel Pengguna & Referensi Bersama
33. `pengguna`
34. `tahun_anggaran`
35. `sumber_dana`
36. `kategori_belanja`
37. `konfigurasi_pajak`
38. `pengaturan_nomor`
39. `jenjang`

---

## 4. Isolasi File Lampiran (`/storage/*`) & Kebijakan Data Contoh

- Seluruh file lampiran dilayani via rute terautentikasi `/storage/*` dengan verifikasi `canActorAccessStoragePath()`.
- Seeding data contoh transaksi/siswa/pagu dinonaktifkan secara default pada produksi (`SPJ_SEED_SAMPLE_DATA=false` di `.env.example`), sehingga unit baru seperti Pondok Pesantren maupun unit operasional bersih tidak tercampur data simulasi.
