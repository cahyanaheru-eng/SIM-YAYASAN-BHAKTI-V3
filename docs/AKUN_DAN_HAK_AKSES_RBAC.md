# Akun Pengguna & Matriks Hak Akses (RBAC) — SIM YAYASAN BHAKTI

Sistem autentikasi menggunakan **HMAC-SHA256 Signed Bearer Token** (`Authorization: Bearer <token>`, masa berlaku 24 jam) yang disimpan di session aplikasi klien (tanpa header `x-user-id` yang tidak aman), dengan hashing kata sandi `bcryptjs`.

---

## 1. Daftar Akun Aktif (23 Akun Terdaftar Across Yayasan + 7 Unit Lembaga)

### A. Super Admin Yayasan (Akses 7 Unit Lembaga Aktif)
| Username | Nama | Role | `jenjang_id` | Kata Sandi Default |
|---|---|---|---|---|
| `yayasan` | Super Admin Yayasan | `SUPER_ADMIN_YAYASAN` | `NULL` (Semua 7 Unit) | `yayasan2026` |

### B. MDT Ula (`jenjang_id = 1`, `kode = ULA`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin` | Administrator Sistem | `ADMIN` | `admin2026` |
| `bendahara` | Bendahara Madrasah | `BENDAHARA` | `bendahara2026` |
| `kepala` | Kepala Madrasah | `KEPALA_MADRASAH` | `kepala2026` |
| `sekretaris` | Sekretaris Madrasah | `SEKRETARIS` | `sekretaris2026` |

### C. MDT Wustha (`jenjang_id = 2`, `kode = WST`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_wst` | Admin MDT Wustha | `ADMIN` | `lembaga2026` |
| `bendahara_wst` | Bendahara MDT Wustha | `BENDAHARA` | `lembaga2026` |
| `kepala_wst` | Kepala MDT Wustha | `KEPALA_MADRASAH` | `lembaga2026` |

### D. PKBM (`jenjang_id = 3`, `kode = PKBM`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_pkbm` | Admin PKBM Miftahul Ulum | `ADMIN` | `lembaga2026` |
| `bendahara_pkbm` | Bendahara PKBM Miftahul Ulum | `BENDAHARA` | `lembaga2026` |
| `kepala_pkbm` | Ketua PKBM Miftahul Ulum | `KEPALA_MADRASAH` | `lembaga2026` |

### E. MTs Miftahul Huda (`jenjang_id = 4`, `kode = MTS`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_mts` | Admin MTs Miftahul Huda | `ADMIN` | `lembaga2026` |
| `bendahara_mts` | Bendahara MTs Miftahul Huda | `BENDAHARA` | `lembaga2026` |
| `kepala_mts` | Kepala MTs Miftahul Huda | `KEPALA_MADRASAH` | `lembaga2026` |

### F. MA Unggulan (`jenjang_id = 5`, `kode = MA`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_ma` | Admin MA Unggulan | `ADMIN` | `lembaga2026` |
| `bendahara_ma` | Bendahara MA Unggulan | `BENDAHARA` | `lembaga2026` |
| `kepala_ma` | Kepala MA Unggulan | `KEPALA_MADRASAH` | `lembaga2026` |

### G. SMK Bhakti (`jenjang_id = 6`, `kode = SMK`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_smk` | Admin SMK Bhakti | `ADMIN` | `lembaga2026` |
| `bendahara_smk` | Bendahara SMK Bhakti | `BENDAHARA` | `lembaga2026` |
| `kepala_smk` | Kepala SMK Bhakti | `KEPALA_MADRASAH` | `lembaga2026` |

### H. Pondok Pesantren (`jenjang_id = 7`, `kode = PONPES`)
| Username | Nama | Role | Kata Sandi Default |
|---|---|---|---|
| `admin_ponpes` | Admin Pondok Pesantren | `ADMIN` | `lembaga2026` |
| `bendahara_ponpes` | Bendahara Pondok Pesantren | `BENDAHARA` | `lembaga2026` |
| `kepala_ponpes` | Pimpinan Pondok Pesantren | `KEPALA_MADRASAH` | `lembaga2026` |

> **Catatan Keamanan:** Segera ubah kata sandi default melalui menu **Pengaturan > Manajemen Pengguna** sebelum pemakaian produksi.

---

## 2. Matriks Hak Akses per Peran (RBAC Backend & Frontend)

| Fitur / Modul | `SUPER_ADMIN_YAYASAN` | `ADMIN` | `BENDAHARA` | `KEPALA_MADRASAH` | `SEKRETARIS` |
|---|:---:|:---:|:---:|:---:|:---:|
| **Dashboard Yayasan (Rekap 7 Unit)** | Ya (Penuh + Export PDF/Excel) | Ditolak (`403`) | Ditolak (`403`) | Ditolak (`403`) | Ditolak (`403`) |
| **Data Induk Orang Terpusat** | Penuh (Semua Unit + Hapus) | Lihat & Kelola Unit Sendiri + Sync | Lihat Unit Sendiri | Lihat Unit Sendiri | Lihat & Kelola Unit Sendiri |
| **Ganti / Pilih Unit Lembaga Aktif** | Ya (7 Unit) | Terkunci ke unitnya | Terkunci ke unitnya | Terkunci ke unitnya | Terkunci ke unitnya |
| **Kelola Akun Pengguna** | Semua unit & role | Hanya user unitnya (non-Yayasan) | Ditolak (`403`) | Ditolak (`403`) | Ditolak (`403`) |
| **Profil Lembaga & Dapodik/EMIS** | Ya | Ya (unitnya) | Baca / Terbatas | Baca / Terbatas | Ya (data master/SK) |
| **Pagu, Pencairan, Alokasi, ARKAS** | Ya | Ya (unitnya) | Ya (unitnya) | Baca / Pantau | Ditolak tulis (`403`) |
| **Transaksi, Mutasi Kas, Kwitansi, Nota** | Ya | Ya (unitnya) | Ya (unitnya) | Baca & Cetak | Ditolak tulis (`403`) |
| **Upload & Verifikasi Bukti Dokumen** | Ya | Ya (unitnya) | Upload & Edit | Lihat & Verifikasi | Terbatas |
| **Pajak & Konfigurasi Tarif Pajak** | Ya | Ya | Ya (setor pajak) | Baca saja | Ditolak (`403`) |
| **Persetujuan Transaksi / SPJ** | Ya | Ya | Baca status | Ya (Setujui / Tolak / Revisi) | Baca saja |
| **Cetak & Unduh Laporan SPJ (PDF/Word/Excel)** | Semua unit | Unit sendiri | Unit sendiri | Unit sendiri | Unit sendiri |
| **Backup & Restore Database** | Backup + Restore | Backup unit sendiri | Ditolak (`403`) | Ditolak (`403`) | Ditolak (`403`) |

---

## 3. Penegakan Isolasi Data di Backend

1. **Resolusi Identitas Unit (`resolveAuthorizedJenjangId`)**: Parameter `?jenjangId=`, header `x-jenjang-id`, atau body `jenjang_id` di luar `actor.allowed_jenjang_ids` ditolak **HTTP `403 Forbidden`**.
2. **Validasi Kepemilikan Record (`assertRecordJenjang`)**: Semua operasi berbasis ID memeriksa `jenjang_id` langsung pada baris tabel terkait (termasuk 6 tabel anak: `detail_transaksi`, `kwitansi`, `nota`, `pajak`, `dokumen_pendukung`, `persetujuan`).
3. **Proteksi File Storage (`/storage/*`)**: Memerlukan Bearer token (`401`) dan verifikasi kepemilikan path unit (`403`).
