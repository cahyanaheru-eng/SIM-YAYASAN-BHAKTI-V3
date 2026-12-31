-- ============================================================================
-- SCHEMA DATABASE SQLITE: spj_miftahul_ulum_2026.db
-- Sistem Pengelolaan & Pertanggungjawaban Dana BOS Madrasah Diniyah
-- ============================================================================

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- 0. JENJANG MADRASAH (Multi-Jenjang: Ula / Wustho / MI / MTs / dll.)
CREATE TABLE IF NOT EXISTS jenjang (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode TEXT NOT NULL UNIQUE,
    nama_jenjang TEXT NOT NULL,
    singkatan TEXT NOT NULL,
    urutan INTEGER NOT NULL DEFAULT 1,
    aktif INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 1. PROFIL MADRASAH
CREATE TABLE IF NOT EXISTS profil_madrasah (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    nama_madrasah TEXT NOT NULL DEFAULT 'Madrasah Diniyah Miftahul Ulum',
    nomor_identitas TEXT DEFAULT '',
    alamat TEXT DEFAULT '',
    desa TEXT DEFAULT '',
    kecamatan TEXT DEFAULT '',
    kabupaten TEXT DEFAULT '',
    provinsi TEXT DEFAULT '',
    nama_kepala TEXT DEFAULT '',
    nama_bendahara TEXT DEFAULT '',
    nama_sekretaris TEXT DEFAULT '',
    nama_komite TEXT DEFAULT '',
    nama_bank TEXT DEFAULT '',
    nomor_rekening TEXT DEFAULT '',
    logo_path TEXT DEFAULT '',
    stempel_path TEXT DEFAULT '',
    telepon TEXT DEFAULT '',
    tahun_berdiri TEXT DEFAULT '',
    nomor_surat_pengantar TEXT DEFAULT '',
    nomor_surat_laporan TEXT DEFAULT '',
    tanggal_laporan TEXT DEFAULT '',
    periode_laporan TEXT DEFAULT 'Tahap I (Januari s.d. Juni 2026)',
    dinas_tujuan TEXT DEFAULT 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
    alamat_dinas TEXT DEFAULT '',
    nama_yayasan TEXT DEFAULT 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”',
    akta_notaris TEXT DEFAULT 'No. 4/2016',
    sk_kemenkumham TEXT DEFAULT 'AHU-0023927.AH.01.04.Tahun 2015',
    alamat_yayasan TEXT DEFAULT 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274',
    telepon_yayasan TEXT DEFAULT '081334337330',
    nama_ketua_yayasan TEXT DEFAULT 'HAMIM HIDAYATULLOH, S.Pn.',
    tempat_penetapan_sk TEXT DEFAULT 'Bandung – Tulungagung',
    nama_operator TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 2. PENGGUNA (RBAC Multi-Lembaga: SUPER_ADMIN_YAYASAN, ADMIN, BENDAHARA, KEPALA_MADRASAH, SEKRETARIS)
CREATE TABLE IF NOT EXISTS pengguna (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS')),
    jenjang_id INTEGER REFERENCES jenjang(id) ON DELETE SET NULL,
    allowed_jenjang_ids TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status IN ('AKTIF', 'NONAKTIF')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 3. TAHUN ANGGARAN / TAHUN AJARAN
CREATE TABLE IF NOT EXISTS tahun_anggaran (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tahun INTEGER NOT NULL UNIQUE,
    tahun_ajaran TEXT NOT NULL DEFAULT '',
    keterangan TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status IN ('AKTIF', 'TUTUP')),
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 4. SUMBER DANA
CREATE TABLE IF NOT EXISTS sumber_dana (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode TEXT NOT NULL UNIQUE,
    nama_sumber TEXT NOT NULL,
    keterangan TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status IN ('AKTIF', 'NONAKTIF'))
);

-- 5. PAGU ANGGARAN (tabel anggaran)
CREATE TABLE IF NOT EXISTS pagu_anggaran (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL,
    sumber_dana TEXT NOT NULL,
    sumber_dana_id INTEGER REFERENCES sumber_dana(id) ON UPDATE CASCADE ON DELETE SET NULL,
    pagu REAL NOT NULL CHECK(pagu >= 0),
    tanggal_penetapan TEXT NOT NULL,
    nomor_sk TEXT DEFAULT '',
    keterangan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 6. PENCAIRAN DANA
CREATE TABLE IF NOT EXISTS pencairan_dana (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    tahap TEXT NOT NULL,
    nomor_sp2d TEXT NOT NULL UNIQUE,
    tanggal_pencairan TEXT NOT NULL,
    jumlah REAL NOT NULL CHECK(jumlah > 0),
    bank_tujuan TEXT DEFAULT '',
    rekening_tujuan TEXT DEFAULT '',
    keterangan TEXT DEFAULT '',
    bukti_path TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'DITERIMA' CHECK(status IN ('MENUNGGU', 'DITERIMA', 'DIBATALKAN')),
    created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 7. KATEGORI BELANJA (Komponen Juknis BOS Madrasah 2026)
CREATE TABLE IF NOT EXISTS kategori_belanja (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode_kategori TEXT NOT NULL UNIQUE,
    nama_kategori TEXT NOT NULL,
    komponen_juknis TEXT DEFAULT '',
    deskripsi TEXT DEFAULT '',
    aktif INTEGER NOT NULL DEFAULT 1
);

-- 8. ALOKASI ANGGARAN
CREATE TABLE IF NOT EXISTS alokasi_anggaran (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    kategori_id INTEGER NOT NULL REFERENCES kategori_belanja(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    kode_anggaran TEXT NOT NULL UNIQUE,
    nama_kegiatan TEXT NOT NULL,
    uraian TEXT DEFAULT '',
    jumlah_anggaran REAL NOT NULL CHECK(jumlah_anggaran >= 0),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 9. TRANSAKSI (PENERIMAAN & PENGELUARAN)
CREATE TABLE IF NOT EXISTS transaksi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    nomor_transaksi TEXT NOT NULL UNIQUE,
    tanggal TEXT NOT NULL,
    jenis_transaksi TEXT NOT NULL CHECK(jenis_transaksi IN ('PENERIMAAN', 'PENGELUARAN')),
    kategori_id INTEGER REFERENCES kategori_belanja(id) ON UPDATE CASCADE ON DELETE SET NULL,
    alokasi_id INTEGER REFERENCES alokasi_anggaran(id) ON UPDATE CASCADE ON DELETE SET NULL,
    nama_kegiatan TEXT DEFAULT '',
    uraian TEXT NOT NULL,
    nama_penerima TEXT NOT NULL,
    alamat_penerima TEXT DEFAULT '',
    metode_pembayaran TEXT NOT NULL DEFAULT 'TUNAI' CHECK(metode_pembayaran IN ('TUNAI', 'TRANSFER')),
    jumlah REAL NOT NULL CHECK(jumlah >= 0),
    pajak REAL NOT NULL DEFAULT 0 CHECK(pajak >= 0),
    total_dibayar REAL NOT NULL DEFAULT 0 CHECK(total_dibayar >= 0),
    status TEXT NOT NULL DEFAULT 'TERCATAT' CHECK(status IN ('DRAFT', 'TERCATAT', 'DIBATALKAN')),
    status_bukti TEXT NOT NULL DEFAULT 'BELUM_LENGKAP' CHECK(status_bukti IN ('BELUM_LENGKAP', 'LENGKAP')),
    status_persetujuan TEXT NOT NULL DEFAULT 'MENUNGGU' CHECK(status_persetujuan IN ('MENUNGGU', 'DISETUJUI', 'DITOLAK')),
    melebihi_alokasi INTEGER NOT NULL DEFAULT 0,
    folder_arsip TEXT DEFAULT '',
    created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 10. DETAIL TRANSAKSI (Multi-item barang/jasa per transaksi)
CREATE TABLE IF NOT EXISTS detail_transaksi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    nama_barang TEXT NOT NULL,
    volume REAL NOT NULL CHECK(volume > 0),
    satuan TEXT NOT NULL DEFAULT 'Unit',
    harga_satuan REAL NOT NULL CHECK(harga_satuan >= 0),
    diskon REAL NOT NULL DEFAULT 0 CHECK(diskon >= 0),
    pajak REAL NOT NULL DEFAULT 0 CHECK(pajak >= 0),
    subtotal REAL NOT NULL CHECK(subtotal >= 0)
);

-- 11. KWITANSI
CREATE TABLE IF NOT EXISTS kwitansi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL UNIQUE REFERENCES transaksi(id) ON DELETE CASCADE,
    nomor_kwitansi TEXT NOT NULL UNIQUE,
    tanggal TEXT NOT NULL,
    diterima_dari TEXT NOT NULL,
    jumlah_angka REAL NOT NULL CHECK(jumlah_angka >= 0),
    jumlah_terbilang TEXT NOT NULL,
    untuk_pembayaran TEXT NOT NULL,
    nama_penerima TEXT NOT NULL,
    ukuran_kertas TEXT NOT NULL DEFAULT 'A4' CHECK(ukuran_kertas IN ('A4', 'F4')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 12. NOTA PEMBELIAN
CREATE TABLE IF NOT EXISTS nota (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    nomor_nota TEXT NOT NULL UNIQUE,
    tanggal TEXT NOT NULL,
    nama_toko TEXT NOT NULL,
    alamat_toko TEXT DEFAULT '',
    nama_pembeli TEXT NOT NULL,
    subtotal REAL NOT NULL DEFAULT 0,
    diskon REAL NOT NULL DEFAULT 0,
    pajak REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    ukuran_kertas TEXT NOT NULL DEFAULT 'A4' CHECK(ukuran_kertas IN ('A4', 'F4', 'THERMAL_58', 'THERMAL_80')),
    status_salinan TEXT NOT NULL DEFAULT 'SALINAN_INTERNAL_APLIKASI',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 13. BUKU KAS (Ledger tersinkron dari transaksi & pencairan - tanpa duplikasi)
CREATE TABLE IF NOT EXISTS buku_kas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE CASCADE,
    pencairan_id INTEGER REFERENCES pencairan_dana(id) ON DELETE CASCADE,
    tanggal TEXT NOT NULL,
    nomor_bukti TEXT NOT NULL,
    jenis_buku TEXT NOT NULL DEFAULT 'BKU' CHECK(jenis_buku IN ('BKU', 'KAS', 'BANK', 'PAJAK')),
    uraian TEXT NOT NULL,
    penerimaan REAL NOT NULL DEFAULT 0,
    pengeluaran REAL NOT NULL DEFAULT 0,
    saldo REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 14. PAJAK
CREATE TABLE IF NOT EXISTS pajak (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    jenis_pajak TEXT NOT NULL,
    dasar_pengenaan REAL NOT NULL CHECK(dasar_pengenaan >= 0),
    tarif REAL NOT NULL CHECK(tarif >= 0),
    jumlah_pajak REAL NOT NULL CHECK(jumlah_pajak >= 0),
    nomor_bukti_setor TEXT DEFAULT '',
    tanggal_setor TEXT DEFAULT '',
    status_pembayaran TEXT NOT NULL DEFAULT 'BELUM_SETOR' CHECK(status_pembayaran IN ('BELUM_SETOR', 'SUDAH_SETOR')),
    file_bukti TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 15. KONFIGURASI TARIF PAJAK (Agar tarif pajak tidak permanen dan dapat diubah)
CREATE TABLE IF NOT EXISTS konfigurasi_pajak (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode_pajak TEXT NOT NULL UNIQUE,
    nama_pajak TEXT NOT NULL,
    tarif_persen REAL NOT NULL CHECK(tarif_persen >= 0),
    keterangan TEXT DEFAULT '',
    aktif INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

-- 16. DOKUMEN PENDUKUNG
CREATE TABLE IF NOT EXISTS dokumen_pendukung (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    jenis_dokumen TEXT NOT NULL,
    nama_file TEXT NOT NULL,
    lokasi_file TEXT NOT NULL,
    tanggal_upload TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    keterangan TEXT DEFAULT '',
    status_verifikasi TEXT NOT NULL DEFAULT 'MENUNGGU' CHECK(status_verifikasi IN ('MENUNGGU', 'TERVERIFIKASI', 'DITOLAK'))
);

-- 17. PERSETUJUAN TRANSAKSI
CREATE TABLE IF NOT EXISTS persetujuan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    transaksi_id INTEGER NOT NULL REFERENCES transaksi(id) ON DELETE CASCADE,
    peninjau_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    status_persetujuan TEXT NOT NULL CHECK(status_persetujuan IN ('DISETUJUI', 'DITOLAK', 'REVISI')),
    catatan TEXT DEFAULT '',
    tanggal_persetujuan TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 18. AUDIT LOG
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pengguna_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    jenjang_id INTEGER REFERENCES jenjang(id) ON DELETE SET NULL,
    aktivitas TEXT NOT NULL,
    tabel_terkait TEXT NOT NULL,
    data_id INTEGER,
    waktu TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    keterangan TEXT DEFAULT ''
);

-- 19. PENGATURAN NOMOR DOKUMEN
CREATE TABLE IF NOT EXISTS pengaturan_nomor (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenis_dokumen TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    format_nomor TEXT NOT NULL,
    nomor_terakhir INTEGER NOT NULL DEFAULT 0,
    tahun INTEGER NOT NULL DEFAULT 2026,
    reset_tahunan INTEGER NOT NULL DEFAULT 1
);

-- 20. BACKUP LOG
CREATE TABLE IF NOT EXISTS backup_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER REFERENCES jenjang(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    nama_file TEXT NOT NULL,
    lokasi_file TEXT NOT NULL,
    ukuran_bytes INTEGER NOT NULL DEFAULT 0,
    jenis_backup TEXT NOT NULL DEFAULT 'MANUAL' CHECK(jenis_backup IN ('MANUAL', 'OTOMATIS')),
    tanggal_backup TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    keterangan TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'BERHASIL'
);

-- 21. DATA USTADZ / GURU & TENAGA KEPENDIDIKAN
CREATE TABLE IF NOT EXISTS ustadz (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    orang_id INTEGER,
    nama TEXT NOT NULL,
    nik TEXT DEFAULT '',
    nuptk TEXT DEFAULT '',
    jabatan TEXT NOT NULL DEFAULT 'Ustadz / Guru Diniyah',
    status_npwp TEXT NOT NULL DEFAULT 'NON_NPWP' CHECK(status_npwp IN ('NPWP', 'NON_NPWP')),
    npwp TEXT DEFAULT '',
    honor_bulanan REAL NOT NULL DEFAULT 0 CHECK(honor_bulanan >= 0),
    no_rekening TEXT DEFAULT '',
    nama_bank TEXT DEFAULT '',
    aktif INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 22. DATA SANTRI PER TINGKAT / KELAS
CREATE TABLE IF NOT EXISTS santri_kelas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    tingkat TEXT NOT NULL,
    nama_kelas TEXT NOT NULL,
    wali_kelas TEXT DEFAULT '',
    jumlah_putra INTEGER NOT NULL DEFAULT 0 CHECK(jumlah_putra >= 0),
    jumlah_putri INTEGER NOT NULL DEFAULT 0 CHECK(jumlah_putri >= 0),
    keterangan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 23. MASTER REKANAN / TOKO / PEMASOK
CREATE TABLE IF NOT EXISTS rekanan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    nama_toko TEXT NOT NULL,
    alamat TEXT DEFAULT '',
    telepon TEXT DEFAULT '',
    npwp TEXT DEFAULT '',
    nama_pemilik TEXT DEFAULT '',
    nama_bank TEXT DEFAULT '',
    no_rekening TEXT DEFAULT '',
    kategori_usaha TEXT DEFAULT '',
    aktif INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 24. MUTASI KAS & BANK (TARIK TUNAI / SETOR TUNAI)
CREATE TABLE IF NOT EXISTS mutasi_kas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    nomor_mutasi TEXT NOT NULL UNIQUE,
    tanggal TEXT NOT NULL,
    jenis_mutasi TEXT NOT NULL CHECK(jenis_mutasi IN ('TARIK_TUNAI', 'SETOR_TUNAI')),
    jumlah REAL NOT NULL CHECK(jumlah > 0),
    uraian TEXT NOT NULL,
    penanggung_jawab TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'TERCATAT' CHECK(status IN ('TERCATAT', 'DIBATALKAN')),
    created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 25. BERITA ACARA PEMERIKSAAN KAS BULANAN
CREATE TABLE IF NOT EXISTS berita_acara_kas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    nomor_ba TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    periode_bulan TEXT NOT NULL,
    saldo_bku REAL NOT NULL DEFAULT 0,
    saldo_kas_buku REAL NOT NULL DEFAULT 0,
    saldo_bank_buku REAL NOT NULL DEFAULT 0,
    kas_fisik_kertas REAL NOT NULL DEFAULT 0,
    kas_fisik_logam REAL NOT NULL DEFAULT 0,
    rincian_pecahan_json TEXT DEFAULT '{}',
    saldo_bank_rekening REAL NOT NULL DEFAULT 0,
    selisih REAL NOT NULL DEFAULT 0,
    catatan TEXT DEFAULT '',
    created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 26. INVENTARIS & ASET BARANG (KIB)
CREATE TABLE IF NOT EXISTS inventaris (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    kode_barang TEXT NOT NULL UNIQUE,
    nama_barang TEXT NOT NULL,
    kategori TEXT NOT NULL DEFAULT 'Buku / Kitab',
    sumber_dana TEXT NOT NULL DEFAULT 'BOS / BPPDGS 2026',
    tanggal_perolehan TEXT NOT NULL,
    jumlah REAL NOT NULL DEFAULT 1 CHECK(jumlah > 0),
    satuan TEXT NOT NULL DEFAULT 'Unit',
    harga_satuan REAL NOT NULL DEFAULT 0 CHECK(harga_satuan >= 0),
    total_nilai REAL NOT NULL DEFAULT 0 CHECK(total_nilai >= 0),
    kondisi TEXT NOT NULL DEFAULT 'BAIK' CHECK(kondisi IN ('BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT')),
    lokasi TEXT DEFAULT 'Ruang Madrasah',
    transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE SET NULL,
    keterangan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 27. LAMPIRAN KEGIATAN (DAFTAR HADIR, SURAT TUGAS / SPPD, BERITA ACARA)
CREATE TABLE IF NOT EXISTS lampiran_kegiatan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    jenis TEXT NOT NULL CHECK(jenis IN ('DAFTAR_HADIR', 'SURAT_TUGAS', 'BERITA_ACARA')),
    nomor_dokumen TEXT DEFAULT '',
    judul TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    waktu TEXT DEFAULT '',
    tempat TEXT DEFAULT '',
    agenda_uraian TEXT DEFAULT '',
    peserta_json TEXT DEFAULT '[]',
    transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 28. DRAFT NASKAH WORD / SPJ DAPAT DIEDIT DI APLIKASI
CREATE TABLE IF NOT EXISTS spj_draft_sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    section_key TEXT NOT NULL,
    judul TEXT NOT NULL,
    blocks_json TEXT NOT NULL,
    is_custom INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(jenjang_id, section_key)
);

-- 29. SK PENGANGKATAN GURU / USTADZ OLEH KEPALA MADRASAH
CREATE TABLE IF NOT EXISTS sk_ustadz (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    ustadz_id INTEGER NOT NULL UNIQUE REFERENCES ustadz(id) ON DELETE CASCADE,
    nomor_sk TEXT NOT NULL,
    tanggal_sk TEXT NOT NULL DEFAULT '2026-01-02',
    tmt_mulai TEXT NOT NULL DEFAULT '2026-01-02',
    berlaku_sampai TEXT NOT NULL DEFAULT '31 Desember 2026',
    tempat_lahir TEXT DEFAULT '',
    tanggal_lahir TEXT DEFAULT '',
    pendidikan_terakhir TEXT DEFAULT 'Pondok Pesantren / S1',
    tugas_mengajar TEXT DEFAULT '',
    judul TEXT NOT NULL DEFAULT 'SURAT KETERANGAN PENGANGKATAN GURU / USTADZ',
    blocks_json TEXT NOT NULL,
    is_custom INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 30. ARKAS 2026: TAHAPAN PENYUSUNAN (12 LANGKAH RESMI ARKAS / PERMENDIKDASMEN NO. 8 TAHUN 2026)
CREATE TABLE IF NOT EXISTS arkas_tahapan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    nomor_langkah INTEGER NOT NULL CHECK(nomor_langkah BETWEEN 1 AND 12),
    nama_langkah TEXT NOT NULL,
    deskripsi TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'BELUM' CHECK(status IN ('BELUM', 'PROSES', 'SELESAI')),
    catatan TEXT DEFAULT '',
    data_json TEXT DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(jenjang_id, tahun, nomor_langkah)
);

-- 31. ARKAS 2026: RAPOR PENDIDIKAN, PBD & RKT 2026
CREATE TABLE IF NOT EXISTS arkas_rapor_rkt (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    kode_indikator TEXT NOT NULL,
    dimensi_rapor TEXT NOT NULL,
    akar_masalah TEXT DEFAULT '',
    rekomendasi_pbd TEXT DEFAULT '',
    program_rkt TEXT NOT NULL,
    kegiatan_rkt TEXT NOT NULL,
    prioritas TEXT NOT NULL DEFAULT 'SEDANG' CHECK(prioritas IN ('TINGGI', 'SEDANG', 'RENDAH')),
    status_sinkron TEXT NOT NULL DEFAULT 'TERKOREKSI',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 32. ARKAS 2026: KERTAS KERJA RKAS 2026 (TERSINKRON KE ALOKASI ANGGARAN)
CREATE TABLE IF NOT EXISTS arkas_kertas_kerja (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    rkt_id INTEGER REFERENCES arkas_rapor_rkt(id) ON DELETE SET NULL,
    kategori_id INTEGER NOT NULL REFERENCES kategori_belanja(id) ON DELETE RESTRICT,
    alokasi_id INTEGER REFERENCES alokasi_anggaran(id) ON DELETE SET NULL,
    sumber_dana TEXT NOT NULL DEFAULT 'BOP Kesetaraan Reguler 2026',
    kode_kegiatan_snp TEXT NOT NULL,
    nama_kegiatan TEXT NOT NULL,
    kode_rekening TEXT NOT NULL,
    nama_rekening TEXT NOT NULL,
    uraian_belanja TEXT NOT NULL,
    volume REAL NOT NULL DEFAULT 1 CHECK(volume > 0),
    satuan TEXT NOT NULL DEFAULT 'Unit',
    harga_satuan REAL NOT NULL DEFAULT 0 CHECK(harga_satuan >= 0),
    total_anggaran REAL NOT NULL DEFAULT 0 CHECK(total_anggaran >= 0),
    is_honor INTEGER NOT NULL DEFAULT 0,
    triwulan_1 REAL NOT NULL DEFAULT 0,
    triwulan_2 REAL NOT NULL DEFAULT 0,
    triwulan_3 REAL NOT NULL DEFAULT 0,
    triwulan_4 REAL NOT NULL DEFAULT 0,
    catatan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 33. ARKAS 2026: STATUS REVIU & PENGESAHAN RKAS DINAS PENDIDIKAN KABUPATEN
CREATE TABLE IF NOT EXISTS arkas_pengesahan (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    status_reviu TEXT NOT NULL DEFAULT 'DRAFT',
    status_pengesahan TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status_pengesahan IN ('DRAFT', 'MENUNGGU_REVIU', 'REVISI', 'DISAHKAN')),
    nomor_pengesahan TEXT DEFAULT '',
    tanggal_pengajuan TEXT DEFAULT '',
    tanggal_pengesahan TEXT DEFAULT '',
    peninjau_dinas TEXT DEFAULT 'Tim BOS/BOSP Dinas Pendidikan Kabupaten',
    catatan_reviu TEXT DEFAULT '',
    persen_honor REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(jenjang_id, tahun)
);

-- 34. DATA SISWA / SANTRI INDIVIDU (DAPODIK / EMIS)
CREATE TABLE IF NOT EXISTS siswa (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    orang_id INTEGER,
    tahun INTEGER NOT NULL DEFAULT 2026,
    kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
    nis TEXT DEFAULT '',
    nisn TEXT DEFAULT '',
    nik TEXT DEFAULT '',
    no_kk TEXT DEFAULT '',
    nama TEXT NOT NULL,
    jenis_kelamin TEXT NOT NULL DEFAULT 'L' CHECK(jenis_kelamin IN ('L', 'P')),
    tempat_lahir TEXT DEFAULT '',
    tanggal_lahir TEXT DEFAULT '',
    agama TEXT DEFAULT 'Islam',
    anak_ke INTEGER DEFAULT 1,
    jumlah_saudara INTEGER DEFAULT 1,
    alamat TEXT DEFAULT '',
    rt_rw TEXT DEFAULT '',
    dusun TEXT DEFAULT '',
    desa TEXT DEFAULT '',
    kecamatan TEXT DEFAULT '',
    kabupaten TEXT DEFAULT '',
    kode_pos TEXT DEFAULT '',
    no_hp TEXT DEFAULT '',
    nama_ayah TEXT DEFAULT '',
    nik_ayah TEXT DEFAULT '',
    pekerjaan_ayah TEXT DEFAULT '',
    nama_ibu TEXT DEFAULT '',
    nik_ibu TEXT DEFAULT '',
    pekerjaan_ibu TEXT DEFAULT '',
    nama_wali TEXT DEFAULT '',
    no_hp_wali TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status IN ('AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF')),
    foto_path TEXT DEFAULT '',
    scan_ktp_path TEXT DEFAULT '',
    scan_kk_path TEXT DEFAULT '',
    scan_akta_path TEXT DEFAULT '',
    scan_ijazah_sd_path TEXT DEFAULT '',
    scan_ijazah_smp_path TEXT DEFAULT '',
    scan_ijazah_sma_path TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 35. MATA PELAJARAN PER KURIKULUM
CREATE TABLE IF NOT EXISTS mata_pelajaran (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
    tahun INTEGER NOT NULL DEFAULT 2026,
    kurikulum TEXT NOT NULL,
    kode_mapel TEXT NOT NULL,
    nama_mapel TEXT NOT NULL,
    kelompok TEXT NOT NULL DEFAULT 'Wajib',
    kkm INTEGER NOT NULL DEFAULT 75,
    jam_per_minggu INTEGER NOT NULL DEFAULT 2,
    guru_pengampu TEXT DEFAULT '',
    aktif INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 36. DATA INDUK ORANG TERPUSAT YAYASAN (Single Source of Truth Santri/Siswa/Guru/Pegawai)
CREATE TABLE IF NOT EXISTS orang_induk (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kode_yayasan TEXT NOT NULL UNIQUE,
    nik TEXT DEFAULT '',
    nisn TEXT DEFAULT '',
    nuptk TEXT DEFAULT '',
    nama_lengkap TEXT NOT NULL,
    jenis_kelamin TEXT NOT NULL DEFAULT 'L' CHECK(jenis_kelamin IN ('L', 'P')),
    tempat_lahir TEXT DEFAULT '',
    tanggal_lahir TEXT DEFAULT '',
    no_hp TEXT DEFAULT '',
    email TEXT DEFAULT '',
    alamat TEXT DEFAULT '',
    foto_path TEXT DEFAULT '',
    status_aktif INTEGER NOT NULL DEFAULT 1,
    catatan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 37. PENEMPATAN / PERAN ORANG DI UNIT LEMBAGA YAYASAN (Multi-Unit Tanpa Duplikasi)
CREATE TABLE IF NOT EXISTS orang_peran_unit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orang_id INTEGER NOT NULL REFERENCES orang_induk(id) ON DELETE CASCADE,
    jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
    peran_kategori TEXT NOT NULL CHECK(peran_kategori IN ('SANTRI', 'SISWA', 'USTADZ_GURU', 'PEGAWAI', 'PENGURUS')),
    jabatan_atau_kelas TEXT DEFAULT '',
    nomor_induk_unit TEXT DEFAULT '',
    ustadz_id INTEGER REFERENCES ustadz(id) ON DELETE SET NULL,
    siswa_id INTEGER REFERENCES siswa(id) ON DELETE SET NULL,
    tahun_mulai INTEGER NOT NULL DEFAULT 2026,
    status_keanggotaan TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status_keanggotaan IN ('AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    UNIQUE(orang_id, jenjang_id, peran_kategori)
);

-- ============================================================================
-- INDEKS PENCARIAN UNTUK PERFORMA TINGGI
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_transaksi_tanggal ON transaksi(tanggal);
CREATE INDEX IF NOT EXISTS idx_transaksi_jenis ON transaksi(jenis_transaksi);
CREATE INDEX IF NOT EXISTS idx_transaksi_kategori ON transaksi(kategori_id);
CREATE INDEX IF NOT EXISTS idx_transaksi_status ON transaksi(status, status_persetujuan);
CREATE INDEX IF NOT EXISTS idx_detail_transaksi_tid ON detail_transaksi(transaksi_id);
CREATE INDEX IF NOT EXISTS idx_kwitansi_tid ON kwitansi(transaksi_id);
CREATE INDEX IF NOT EXISTS idx_nota_tid ON nota(transaksi_id);
CREATE INDEX IF NOT EXISTS idx_buku_kas_tanggal ON buku_kas(tanggal, jenis_buku);
CREATE INDEX IF NOT EXISTS idx_pajak_tid ON pajak(transaksi_id);
CREATE INDEX IF NOT EXISTS idx_dokumen_tid ON dokumen_pendukung(transaksi_id);
-- Catatan: indeks jenjang_id untuk 6 tabel anak (detail_transaksi, kwitansi, nota, pajak, dokumen_pendukung, persetujuan) dibuat otomatis oleh ensureChildTableJenjangIsolation() setelah ALTER TABLE.
CREATE INDEX IF NOT EXISTS idx_audit_waktu ON audit_log(waktu);
CREATE INDEX IF NOT EXISTS idx_mutasi_tanggal ON mutasi_kas(tanggal);
CREATE INDEX IF NOT EXISTS idx_inventaris_kode ON inventaris(kode_barang);
CREATE INDEX IF NOT EXISTS idx_arkas_kertas_kerja_jenjang ON arkas_kertas_kerja(jenjang_id, tahun);
CREATE INDEX IF NOT EXISTS idx_arkas_rapor_jenjang ON arkas_rapor_rkt(jenjang_id, tahun);
CREATE INDEX IF NOT EXISTS idx_siswa_jenjang_tahun ON siswa(jenjang_id, tahun, kelas_id);
CREATE INDEX IF NOT EXISTS idx_mapel_jenjang_tahun ON mata_pelajaran(jenjang_id, tahun, kurikulum);
CREATE INDEX IF NOT EXISTS idx_orang_nik ON orang_induk(nik);
CREATE INDEX IF NOT EXISTS idx_orang_nisn ON orang_induk(nisn);
CREATE INDEX IF NOT EXISTS idx_orang_peran_jenjang ON orang_peran_unit(jenjang_id, peran_kategori, status_keanggotaan);

