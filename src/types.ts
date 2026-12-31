export type UserRole = 'SUPER_ADMIN_YAYASAN' | 'ADMIN' | 'BENDAHARA' | 'KEPALA_MADRASAH' | 'SEKRETARIS';

export interface AuthUser {
  id: number;
  nama: string;
  username: string;
  role: UserRole;
  status: string;
  jenjang_id: number | null;
  allowed_jenjang_ids?: number[];
  jenjang_kode?: string | null;
  jenjang_nama?: string | null;
  must_change_password?: boolean;
  token?: string;
}

export interface JenjangInfo {
  id: number;
  kode: string;
  nama: string;
  nama_singkat: string;
  keterangan: string;
  aktif: number;
}

export interface GabunganJenjangItem {
  jenjang: JenjangInfo;
  nama_madrasah: string;
  onlyTahap2?: boolean;
  totalPagu: number;
  totalDanaDiterima: number;
  totalRealisasi: number;
  sisaSaldo: number;
  saldoKas: number;
  saldoBank: number;
  persentasePenyerapan: number;
  jumlahTransaksi: number;
  jumlahUstadz: number;
  jumlahSantri: number;
  spjLengkap: boolean;
}

export interface GabunganDashboardData {
  jenjangs: GabunganJenjangItem[];
  totalGabungan: {
    totalPagu: number;
    totalDanaDiterima: number;
    totalRealisasi: number;
    sisaSaldo: number;
    saldoKas: number;
    saldoBank: number;
    jumlahTransaksi: number;
    jumlahUstadz: number;
    jumlahSantri: number;
    jumlahPenempatanUstadz?: number;
    jumlahPenempatanSantri?: number;
  };
}

export interface YayasanLembagaMetric {
  jenjang: JenjangInfo;
  jenjang_id: number;
  kode: string;
  lembaga: string;
  nama_lengkap: string;
  kepala: string;
  bendahara: string;
  nomor_identitas: string;
  anggaran: number;
  danaDiterima: number;
  realisasi: number;
  sisaDana: number;
  sisaKasBank: number;
  saldoKas: number;
  saldoBank: number;
  persentase: number;
  jumlahTransaksi: number;
  spjSelesaiTrx: number;
  spjBelumTrx: number;
  menungguPersetujuan: number;
  spjUnitSelesai: boolean;
  progresSpjPersen: number;
  totalPajak: number;
  pajakDisetor: number;
}

export interface YayasanDashboardData {
  tahun: number;
  filters: {
    jenjangId: number | null;
    jenisLaporan: string;
    periode: string;
    nilai: string;
  };
  kpi: {
    totalAnggaran: number;
    totalDanaDiterima: number;
    totalRealisasi: number;
    totalSisaAnggaran: number;
    totalSisaKasBank: number;
    persentasePenyerapan: number;
    jumlahTransaksi: number;
    spjSelesaiCount: number;
    spjBelumSelesaiCount: number;
    spjLembagaSelesaiCount: number;
    spjLembagaBelumCount: number;
    orangIndukCount?: number;
    peranUnitCount?: number;
    orangMultiUnitCount?: number;
  };
  lembagaList: YayasanLembagaMetric[];
  filteredLembaga: YayasanLembagaMetric[];
  totals: {
    lembaga: string;
    anggaran: number;
    danaDiterima: number;
    realisasi: number;
    sisaDana: number;
    sisaKasBank: number;
    persentase: number;
    jumlahTransaksi: number;
    spjSelesaiTrx: number;
    spjBelumTrx: number;
    totalPajak: number;
    pajakDisetor: number;
  };
}

export interface TahunAjaranRow {
  id: number;
  tahun: number;
  tahun_ajaran: string;
  keterangan: string;
  status: 'AKTIF' | 'TUTUP' | string;
  is_default: number;
}

export interface ProfilMadrasah {
  id?: number;
  jenjang_id?: number;
  nama_madrasah: string;
  nomor_identitas: string;
  alamat: string;
  desa: string;
  kecamatan: string;
  kabupaten: string;
  provinsi: string;
  nama_kepala: string;
  nama_bendahara: string;
  nama_sekretaris: string;
  nama_komite: string;
  nama_operator?: string;
  nama_bank: string;
  nomor_rekening: string;
  logo_path: string;
  stempel_path: string;
  telepon?: string;
  tahun_berdiri?: string;
  nomor_surat_pengantar?: string;
  nomor_surat_laporan?: string;
  tanggal_laporan?: string;
  periode_laporan?: string;
  dinas_tujuan?: string;
  alamat_dinas?: string;
  nama_yayasan?: string;
  akta_notaris?: string;
  sk_kemenkumham?: string;
  alamat_yayasan?: string;
  telepon_yayasan?: string;
  nama_ketua_yayasan?: string;
  tempat_penetapan_sk?: string;
  kop_surat_path?: string;
  kop_yayasan_path?: string;
  kurikulum_aktif?: string;
}

export interface KategoriBelanja {
  id: number;
  kode_kategori: string;
  nama_kategori: string;
  komponen_juknis: string;
  deskripsi: string;
  aktif: number;
  madin_rkb_no?: number | null;
  madin_rkb_kelompok?: string;
  madin_rkb_uraian?: string;
  madin_kode_anggaran?: string | null;
}

export interface RkbNphdItem {
  no: number;
  kode_kategori: string;
  uraian: string;
  jumlah: number;
  keterangan: string;
  kode_anggaran?: string;
  alokasi_id?: number | null;
  kategori_id?: number | null;
  realisasi?: number;
  sisa_pagu?: number;
}

export interface RkbNphdRecord {
  id?: number;
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  tahun: number;
  tahap: 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2';
  supported: boolean;
  nama_madrasah_display: string;
  alamat_display: string;
  nomor_dinas: string;
  nomor_lembaga: string;
  tanggal_naskah: string;
  sumber_dana: string;
  sumber_dana_options: string[];
  items: RkbNphdItem[];
  ustadz_bulan: number;
  ustadz_nominal: number;
  ustadz_jumlah: number;
  ustadz_manual_text: string;
  ustadz_formula_display: string;
  pihak_kedua_jabatan: string;
  pihak_kedua_lembaga: string;
  pihak_kedua_nama: string;
  pihak_kesatu_jabatan: string;
  pihak_kesatu_instansi: string;
  pihak_kesatu_nama: string;
  pihak_kesatu_pangkat: string;
  pihak_kesatu_nip: string;
  sisa_tahap_sebelumnya: number;
  total_rkb: number;
  total_santri: number;
  total_ustadz: number;
  updated_at?: string;
}

export interface AlokasiAnggaran {
  id: number;
  tahun: number;
  kategori_id: number;
  kode_kategori?: string;
  nama_kategori?: string;
  kode_anggaran: string;
  nama_kegiatan: string;
  uraian: string;
  jumlah_anggaran: number;
  realisasi: number;
  sisa_pagu?: number;
  sumber_rencana?: 'ARKAS' | 'RKB_NPHD' | 'MANUAL';
  arkas_id?: number | null;
  kode_kegiatan_snp?: string | null;
  kode_rekening?: string | null;
}

export interface TransaksiItem {
  id?: number;
  nama_barang: string;
  volume: number;
  satuan: string;
  harga_satuan: number;
  diskon: number;
  pajak: number;
  subtotal?: number;
}

export interface HonorPenerimaEntry {
  ustadz_id?: number | null;
  nama: string;
  jabatan: string;
  bulan_jumlah?: number;
  nominal: number;
  pajak?: number;
  diterima?: number;
  keterangan?: string;
}

export interface TransaksiRow {
  id: number;
  nomor_transaksi: string;
  tanggal: string;
  jenis_transaksi: 'PENERIMAAN' | 'PENGELUARAN';
  kategori_id: number | null;
  alokasi_id: number | null;
  nama_kategori?: string;
  kode_kategori?: string;
  nama_kegiatan: string;
  uraian: string;
  nama_penerima: string;
  alamat_penerima: string;
  metode_pembayaran: 'TUNAI' | 'TRANSFER';
  jumlah: number;
  pajak: number;
  total_dibayar: number;
  honor_penerima_json?: string;
  status: 'DRAFT' | 'TERCATAT' | 'DIBATALKAN';
  status_bukti: 'BELUM_LENGKAP' | 'LENGKAP';
  status_persetujuan: 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK';
  melebihi_alokasi: number;
  folder_arsip: string;
  jumlah_item?: number;
  jumlah_dokumen?: number;
  kwitansi_id?: number | null;
  nomor_kwitansi?: string | null;
  nota_id?: number | null;
  nomor_nota?: string | null;
  pajak_count?: number;
  pajak_belum_setor?: number;
  catatan_terakhir?: string | null;
}

export interface KonfigurasiPajak {
  id: number;
  kode_pajak: string;
  nama_pajak: string;
  tarif_persen: number;
  keterangan: string;
  aktif: number;
}

export interface UstadzRow {
  id: number;
  orang_id?: number | null;
  nomor_induk_guru?: string;
  tahun?: number;
  nama: string;
  nik: string;
  nuptk: string;
  jabatan: string;
  status_npwp: 'NPWP' | 'NON_NPWP';
  npwp: string;
  honor_bulanan: number;
  no_rekening: string;
  nama_bank: string;
  aktif: number;
  nip?: string;
  jenis_kelamin?: 'L' | 'P' | string;
  tempat_lahir?: string;
  tanggal_lahir?: string;
  nama_ibu_kandung?: string;
  alamat?: string;
  rt_rw?: string;
  desa?: string;
  kecamatan?: string;
  kabupaten?: string;
  email?: string;
  email_madrasah?: string;
  password_awal?: string;
  no_hp?: string;
  status_kepegawaian?: string;
  jenis_ptk?: string;
  npk?: string;
  status_penugasan?: string;
  status_sertifikasi?: string;
  pendidikan_terakhir?: string;
  jurusan?: string;
  tahun_lulus?: string;
  tmt_pengangkatan?: string;
  tugas_tambahan?: string;
  mapel_diampu?: string;
  foto_path?: string;
  scan_ktp_path?: string;
  scan_kk_path?: string;
  scan_akta_path?: string;
  scan_ijazah_sd_path?: string;
  scan_ijazah_smp_path?: string;
  scan_ijazah_sma_path?: string;
  scan_ijazah_s1_path?: string;
  scan_ijazah_s2_path?: string;
  scan_npwp_path?: string;
  scan_rekening_path?: string;
}

export interface SkUstadzRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  ustadz_id: number;
  nomor_sk: string;
  tanggal_sk: string;
  tmt_mulai: string;
  berlaku_sampai: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  pendidikan_terakhir: string;
  tugas_mengajar: string;
  gaji_pokok: number;
  tunjangan: number;
  nomor_surat_usulan: string;
  tembusan: string[];
  judul: string;
  blocks: SpjBlock[];
  is_custom: boolean;
  updated_at?: string;
  nama_ustadz: string;
  nik: string;
  nuptk: string;
  jabatan: string;
  honor_bulanan: number;
  aktif: number;
}

export type SkLembagaJenis = 'BENDAHARA' | 'OPERATOR_DAPODIK_EMIS';

export interface SkLembagaRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  jenis_sk: SkLembagaJenis;
  nama_petugas: string;
  nip_nik: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  pendidikan_terakhir: string;
  jabatan_tugas: string;
  nomor_sk: string;
  tanggal_sk: string;
  tmt_mulai: string;
  berlaku_sampai: string;
  honor_bulanan: number;
  judul: string;
  blocks: SpjBlock[];
  tembusan: string[];
  is_custom: boolean;
  updated_at?: string;
}

export interface SantriKelasRow {
  id: number;
  tahun: number;
  tingkat: string;
  nama_kelas: string;
  alias?: string;
  kurikulum?: string;
  wali_kelas: string;
  jumlah_putra: number;
  jumlah_putri: number;
  keterangan: string;
  aktif?: number;
  siswa_aktif_count?: number;
  siswa_putra_count?: number;
  siswa_putri_count?: number;
}

export interface SiswaRow {
  id: number;
  jenjang_id?: number;
  tahun: number;
  kelas_id: number | null;
  nama_kelas?: string;
  tingkat_kelas?: string;
  kurikulum_kelas?: string;
  nis: string;
  nisn: string;
  nik: string;
  no_kk: string;
  nama: string;
  jenis_kelamin: 'L' | 'P' | string;
  tempat_lahir: string;
  tanggal_lahir: string;
  agama: string;
  anak_ke: number;
  jumlah_saudara: number;
  alamat: string;
  rt_rw: string;
  dusun: string;
  desa: string;
  kecamatan: string;
  kabupaten: string;
  kode_pos: string;
  no_hp: string;
  nama_ayah: string;
  nik_ayah: string;
  pekerjaan_ayah: string;
  nama_ibu: string;
  nik_ibu: string;
  pekerjaan_ibu: string;
  nama_wali: string;
  no_hp_wali: string;
  kebutuhan_khusus?: string;
  disabilitas?: string;
  nomor_kip_pip?: string;
  status: 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF' | string;
  foto_path?: string;
  scan_ktp_path?: string;
  scan_kk_path?: string;
  scan_akta_path?: string;
  scan_ijazah_sd_path?: string;
  scan_ijazah_smp_path?: string;
  scan_ijazah_sma_path?: string;
}

export type JenisMapel = 'WAJIB' | 'PILIHAN' | 'MULOK' | 'KOKURIKULER';

export interface MataPelajaranRow {
  id: number;
  jenjang_id?: number;
  tahun: number;
  kurikulum: string;
  kode_mapel: string;
  nama_mapel: string;
  jenis_mapel?: JenisMapel;
  kelompok: string;
  kkm: number;
  jam_per_minggu: number;
  guru_id?: number | null;
  guru_pengampu: string;
  keterangan?: string;
  aktif: number;
}

export interface MapelPresetItem {
  kode_mapel: string;
  nama_mapel: string;
  jenis_mapel?: JenisMapel;
  kelompok: string;
  kkm: number;
  jam_per_minggu: number;
}

export interface UnitCurriculumOption {
  kode: string;
  nama: string;
  deskripsi: string;
  default_for_unit?: boolean;
  items: MapelPresetItem[];
}

export type ProfilTabKey = 'identitas' | 'kop_surat' | 'kelas' | 'mapel' | 'siswa' | 'ustadz';

export interface RekananRow {
  id: number;
  nama_toko: string;
  alamat: string;
  telepon: string;
  npwp: string;
  nama_pemilik: string;
  nama_bank: string;
  no_rekening: string;
  kategori_usaha: string;
  aktif: number;
}

export interface MutasiKasRow {
  id: number;
  nomor_mutasi: string;
  tanggal: string;
  jenis_mutasi: 'TARIK_TUNAI' | 'SETOR_TUNAI';
  jumlah: number;
  uraian: string;
  penanggung_jawab: string;
  status: string;
}

export interface BeritaAcaraKasRow {
  id: number;
  nomor_ba: string;
  tanggal: string;
  periode_bulan: string;
  saldo_bku: number;
  saldo_kas_buku: number;
  saldo_bank_buku: number;
  kas_fisik_kertas: number;
  kas_fisik_logam: number;
  rincian_pecahan_json: string;
  saldo_bank_rekening: number;
  selisih: number;
  catatan: string;
}

export interface InventarisRow {
  id: number;
  kode_barang: string;
  nama_barang: string;
  kategori: string;
  sumber_dana: string;
  tanggal_perolehan: string;
  jumlah: number;
  satuan: string;
  harga_satuan: number;
  total_nilai: number;
  kondisi: 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT';
  lokasi: string;
  transaksi_id: number | null;
  keterangan: string;
}

export interface LampiranPeserta {
  nama: string;
  jabatan: string;
  keterangan?: string;
}

export type LampiranKegiatanJenis = 'PAKET_RAPAT' | 'UNDANGAN' | 'NOTULEN' | 'DAFTAR_HADIR' | 'SURAT_TUGAS' | 'BERITA_ACARA';

export interface PaketRapatKop {
  yayasan: string;
  akta_notaris: string;
  menkumham: string;
  lembaga: string;
  alamat: string;
}

export interface PaketRapatUndangan {
  nomor: string;
  lampiran: string;
  hal: string;
  kepada_label: string;
  kepada_yth: string;
  kepada_instansi: string;
  kepada_di: string;
  kepada_tempat: string;
  salam: string;
  pembuka: string;
  hari: string;
  tanggal_teks: string;
  jam: string;
  tempat: string;
  keperluan: string;
  penutup: string;
  ttd_tempat_tanggal: string;
  ttd_jabatan_1: string;
  ttd_jabatan_2: string;
  ttd_nama: string;
}

export interface PaketRapatDaftarHadirRow {
  nama: string;
  jabatan: string;
  tanda_tangan?: string;
}

export interface PaketRapatDaftarHadir {
  judul: string;
  rows: PaketRapatDaftarHadirRow[];
  ttd_tempat_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
}

export interface PaketRapatNotulenRow {
  nama: string;
  usulan: string;
  tindak_lanjut: string;
}

export interface PaketRapatNotulen {
  judul: string;
  subjudul_tanggal: string;
  rows: PaketRapatNotulenRow[];
  ttd_tempat_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
}

export interface PaketRapatDetail {
  kop: PaketRapatKop;
  undangan: PaketRapatUndangan;
  daftar_hadir: PaketRapatDaftarHadir;
  notulen: PaketRapatNotulen;
}

export interface SuratTugasKop {
  baris_1: string;
  baris_2: string;
  nama_unit: string;
  alamat: string;
  kontak: string;
}

export interface SuratTugasPesertaRow {
  nama: string;
  nip_nik: string;
  pangkat_gol: string;
  jabatan: string;
}

export interface SuratTugasDetail {
  doc_kind: 'SURAT_TUGAS';
  kop: SuratTugasKop;
  judul: string;
  nomor: string;
  dasar_1: string;
  dasar_2: string;
  kepada_rows: SuratTugasPesertaRow[];
  untuk: string;
  hari_tanggal: string;
  waktu: string;
  tempat: string;
  penutup: string;
  ttd_tempat: string;
  ttd_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
  ttd_nip: string;
}

export interface BastItemRow {
  nama_barang: string;
  spesifikasi: string;
  vol: string;
  satuan: string;
  harga_satuan: string;
  jumlah_harga: string;
  kondisi: string;
}

export interface BastDetail {
  doc_kind: 'BERITA_ACARA';
  kop: SuratTugasKop;
  judul: string;
  subjudul: string;
  nomor: string;
  kalimat_pembuka: string;
  pihak1_nama: string;
  pihak1_jabatan: string;
  pihak1_perusahaan: string;
  pihak1_alamat: string;
  pihak1_telepon: string;
  pihak2_nama: string;
  pihak2_nip: string;
  pihak2_jabatan: string;
  pihak2_instansi: string;
  pihak2_alamat: string;
  spk_nomor: string;
  spk_tanggal: string;
  nota_nomor: string;
  nota_tanggal: string;
  sumber_dana_label: string;
  tahun_anggaran: string;
  items: BastItemRow[];
  total_jumlah: string;
  terbilang: string;
  penutup: string;
  ttd_tempat_tanggal: string;
  ttd_pihak1_label_toko: string;
  ttd_pihak1_nama: string;
  ttd_pihak1_jabatan: string;
  ttd_pihak2_label_jabatan: string;
  ttd_pihak2_nama: string;
  ttd_pihak2_nip: string;
}

export interface LampiranKegiatanRow {
  id: number;
  jenis: LampiranKegiatanJenis;
  nomor_dokumen: string;
  judul: string;
  tanggal: string;
  waktu: string;
  tempat: string;
  agenda_uraian: string;
  peserta_json: string;
  detail_json?: string;
  transaksi_id: number | null;
  nomor_transaksi?: string | null;
  uraian_transaksi?: string | null;
  tanggal_transaksi?: string | null;
}

export type SpjBlockType = 'heading' | 'subheading' | 'paragraph' | 'bullet' | 'kv' | 'table';

export interface SpjBlock {
  id: string;
  type: SpjBlockType;
  text: string;
  label?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  indent?: boolean;
  fontSize?: number;
  pageBreakBefore?: boolean;
  headers?: string[];
  rows?: string[][];
}

export interface SpjDraftSection {
  section_key: string;
  judul: string;
  blocks: SpjBlock[];
  is_custom: boolean;
  updated_at?: string;
  show_kop?: boolean;
  show_signature?: boolean;
  has_cover_frame?: boolean;
}

export interface ArkasTahapan {
  id: number;
  jenjang_id: number;
  tahun: number;
  nomor_langkah: number;
  nama_langkah: string;
  deskripsi: string;
  status: 'BELUM' | 'PROSES' | 'SELESAI';
  catatan: string;
  data_json: string;
  updated_at?: string;
}

export interface ArkasRaporRkt {
  id: number;
  jenjang_id: number;
  tahun: number;
  kode_indikator: string;
  dimensi_rapor: string;
  akar_masalah: string;
  rekomendasi_pbd: string;
  program_rkt: string;
  kegiatan_rkt: string;
  prioritas: 'TINGGI' | 'SEDANG' | 'RENDAH';
  status_sinkron: string;
}

export interface ArkasKertasKerja {
  id: number;
  jenjang_id: number;
  tahun: number;
  rkt_id: number | null;
  kategori_id: number;
  alokasi_id: number | null;
  sumber_dana: string;
  kode_kegiatan_snp: string;
  nama_kegiatan: string;
  kode_rekening: string;
  nama_rekening: string;
  uraian_belanja: string;
  volume: number;
  satuan: string;
  harga_satuan: number;
  total_anggaran: number;
  is_honor: number;
  triwulan_1: number;
  triwulan_2: number;
  triwulan_3: number;
  triwulan_4: number;
  catatan: string;
  kode_kategori?: string;
  nama_kategori?: string;
  kode_indikator?: string;
  program_rkt?: string;
  kode_anggaran?: string;
  anggaran_tahap?: number;
  realisasi_trx?: number;
  sisa_pagu?: number;
  sisa_pagu_tahap?: number;
}

export interface ArkasPengesahan {
  id: number;
  jenjang_id: number;
  tahun: number;
  status_reviu: string;
  status_pengesahan: 'DRAFT' | 'MENUNGGU_REVIU' | 'REVISI' | 'DISAHKAN';
  nomor_pengesahan: string;
  tanggal_pengajuan: string;
  tanggal_pengesahan: string;
  peninjau_dinas: string;
  catatan_reviu: string;
  persen_honor: number;
}

export interface DatabaseCorrelationCheck {
  kode: string;
  judul: string;
  status: 'PASS' | 'WARN' | 'ERROR';
  detail: string;
}

export interface DatabaseCorrelationAuditResult {
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  sehat: boolean;
  error_count: number;
  warn_count: number;
  checks: DatabaseCorrelationCheck[];
  metrics: {
    pagu: number;
    alokasi: number;
    arkas: number;
    honorArkas: number;
    honorPersen: number;
    pencairan: number;
    saldoBku: number;
    saldoKas: number;
    saldoBank: number;
    transaksi: number;
    ustadzAktif: number;
    skCount: number;
  };
}

export interface ArkasOverview {
  tahun: number;
  tahap?: 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2';
  periodeLabel?: string;
  legalBasis: {
    nomor: string;
    tentang: string;
    ditetapkan: string;
    diundangkan: string;
    mulai_berlaku: string;
    menggantikan: string;
    batas_maks_honor_persen: number;
    catatan_penting: string;
  };
  jenjang: JenjangInfo;
  profil: ProfilMadrasah;
  summary: {
    paguTotal: number;
    totalRkas: number;
    totalRkasTahap?: number;
    totalRealisasi: number;
    selisihPaguRkas: number;
    honorTotal: number;
    honorPct: number;
    maxHonorPct: number;
    isBalanced: boolean;
    isHonorValid: boolean;
    step2IsolationOk: boolean;
    completedSteps: number;
    totalSteps: number;
    realisasiPersen: number;
  };
  tahapan: ArkasTahapan[];
  raporRkt: ArkasRaporRkt[];
  kertasKerja: ArkasKertasKerja[];
  pengesahan: ArkasPengesahan;
  auditKorelasi: DatabaseCorrelationAuditResult;
  referensi: {
    komponen: Array<{ kodeKat: string; nama: string; pasal: string }>;
    kegiatanSnp: Array<{ kode: string; nama: string; kodeKat: string }>;
    rekeningBelanja: Array<{ kode: string; nama: string; isHonor: boolean }>;
  };
}

export type OrangPeranKategori = 'SANTRI' | 'SISWA' | 'USTADZ_GURU' | 'PEGAWAI' | 'PENGURUS';

export interface OrangPeranUnitRow {
  id: number;
  orang_id: number;
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  peran_kategori: OrangPeranKategori;
  jabatan_atau_kelas: string;
  nomor_induk_unit: string;
  tahun_mulai: number;
  status_keanggotaan: 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF' | string;
}

export interface OrangIndukRow {
  id: number;
  kode_yayasan: string;
  nik: string;
  nisn: string;
  nuptk: string;
  nama_lengkap: string;
  jenis_kelamin: 'L' | 'P' | string;
  tempat_lahir: string;
  tanggal_lahir: string;
  no_hp: string;
  email: string;
  alamat: string;
  status_aktif: number;
  catatan: string;
  peran_units: OrangPeranUnitRow[];
}

export interface OrangIndukListResponse {
  rows: OrangIndukRow[];
  summary: {
    totalOrang: number;
    multiUnit: number;
    santriSiswa: number;
    ustadzGuruPegawai: number;
  };
}

export type YayasanDokumenKategori =
  | 'AKTA_PENDIRIAN'
  | 'SK_KEMENKUMHAM'
  | 'AKTA_PERUBAHAN'
  | 'SK_KEPENGURUSAN'
  | 'NPWP'
  | 'NIB'
  | 'REKENING_BANK'
  | 'SERTIFIKAT_TANAH'
  | 'IZIN_OPERASIONAL'
  | 'AKREDITASI'
  | 'STRUKTUR_ORGANISASI'
  | 'LAINNYA';

export interface YayasanProfil {
  id?: number;
  nama_lengkap: string;
  singkatan: string;
  no_akta_pendirian: string;
  tanggal_akta_pendirian: string;
  nama_notaris: string;
  no_sk_kemenkumham: string;
  npwp_yayasan: string;
  nib: string;
  alamat_lengkap: string;
  desa_kelurahan: string;
  kecamatan: string;
  kabupaten_kota: string;
  provinsi: string;
  kode_pos: string;
  no_telepon_wa: string;
  email_resmi: string;
  website_medsos: string;
  tempat_penetapan_sk: string;
  nama_ketua_yayasan: string;
  kop_yayasan_path: string;
  logo_yayasan_path: string;
  stempel_yayasan_path: string;
  sejarah_pendirian: string;
  latar_belakang: string;
  visi: string;
  misi: string;
  tujuan: string;
  struktur_organisasi: string;
  bagan_struktur_path: string;
  program_kerja_tahunan: string;
  program_unggulan: string;
  kerja_sama_instansi: string;
  prestasi_yayasan: string;
  updated_at?: string;
}

export interface YayasanPengurus {
  id: number;
  yayasan_id: number;
  jabatan: string;
  urutan: number;
  nama: string;
  nik: string;
  alamat: string;
  no_hp: string;
  orang_id: number | null;
  kode_yayasan?: string | null;
  aktif: number;
}

export interface YayasanDokumen {
  id: number;
  yayasan_id: number;
  jenjang_id: number | null;
  jenjang_kode?: string | null;
  jenjang_nama?: string | null;
  kategori_dokumen: YayasanDokumenKategori;
  judul_dokumen: string;
  nomor_dokumen: string;
  tanggal_dokumen: string;
  tanggal_berlaku_sampai: string;
  nama_file: string;
  lokasi_file: string;
  ukuran_bytes: number;
  keterangan: string;
  created_at?: string;
}

export interface YayasanLembagaCorrelated {
  jenjang_id: number;
  kode: string;
  nama_singkat: string;
  nama_lengkap: string;
  nomor_identitas: string;
  nama_kepala: string;
  nama_bendahara: string;
  nama_operator: string;
  alamat: string;
  telepon: string;
  kurikulum_aktif: string;
  tahun_berdiri: string;
  nama_yayasan_tersinkron: string;
  sinkron_yayasan: boolean;
  jumlah_ustadz: number;
  jumlah_santri: number;
  has_izin_operasional: boolean;
  has_akreditasi: boolean;
}

export interface YayasanDetailResponse {
  tahun: number;
  profil: YayasanProfil;
  pengurus: YayasanPengurus[];
  dokumen: YayasanDokumen[];
  lembaga: YayasanLembagaCorrelated[];
  auditKorelasi: {
    totalOrangUnik: number;
    multiUnitCount: number;
    unikUstadzCount: number;
    penempatanUstadzCount: number;
    unikSantriCount: number;
    penempatanSantriCount: number;
    unsyncedUnits: number;
    coreDocsCompleted: number;
    coreDocsTotal: number;
    totalDokumen: number;
    totalPengurusAktif: number;
  };
}

export type SemesterKode = 'GANJIL' | 'GENAP';

export type StatusRiwayatRombel =
  | 'AKTIF'
  | 'NAIK_KELAS'
  | 'TINGGAL_KELAS'
  | 'LULUS'
  | 'PINDAH'
  | 'KELUAR'
  | 'NONAKTIF';

export type AksiAkademik =
  | 'LANJUT_SEMESTER'
  | 'NAIK_KELAS'
  | 'TINGGAL_KELAS'
  | 'LULUS'
  | 'PINDAH'
  | 'KELUAR';

export interface SemesterAkademikRow {
  id: number;
  tahun: number;
  tahun_ajaran?: string;
  semester: SemesterKode;
  nama_semester: string;
  tanggal_mulai: string;
  tanggal_selesai: string;
  tanggal_rapor: string;
  status: 'DRAFT' | 'AKTIF' | 'SELESAI';
  is_aktif: number;
  keterangan: string;
}

export interface RombelAkademikRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  tingkat: string;
  nama_kelas: string;
  alias?: string;
  kurikulum?: string;
  jurusan?: string;
  ruangan?: string;
  kapasitas: number;
  wali_kelas_id?: number | null;
  wali_kelas?: string;
  wali_kelas_display?: string;
  tingkat_urutan: number;
  tingkat_akhir: number;
  jumlah_putra: number;
  jumlah_putri: number;
  keterangan?: string;
  aktif: number;
  terdaftar_count?: number;
  aktif_count?: number;
  putra_count?: number;
  putri_count?: number;
  naik_count?: number;
  tinggal_count?: number;
  lulus_count?: number;
  okupansi_persen?: number;
  ketua_kamar_siswa_id?: number | null;
  ketua_kamar_nama?: string;
  ketua_kamar_display?: string;
  mutakharrijin_count?: number;
}

export interface SiswaRiwayatRombelRow {
  id: number;
  jenjang_id: number;
  siswa_id: number;
  orang_id?: number | null;
  tahun: number;
  tahun_ajaran?: string;
  semester: SemesterKode;
  kelas_id?: number | null;
  tingkat?: string;
  nama_kelas?: string;
  tingkat_urutan?: number;
  tingkat_akhir?: number;
  tingkat_snapshot: string;
  nama_kelas_snapshot: string;
  jurusan_snapshot: string;
  wali_kelas_snapshot: string;
  nomor_absen: number;
  jenis_pendaftaran: 'BARU' | 'NAIK_KELAS' | 'TINGGAL_KELAS' | 'PINDAHAN' | 'LANJUT_SEMESTER' | 'KEMBALI';
  status_akhir: StatusRiwayatRombel;
  tanggal_masuk: string;
  tanggal_keputusan: string;
  no_sk_keputusan: string;
  no_ijazah: string;
  no_skl: string;
  tujuan_pindah: string;
  catatan: string;
  nis?: string;
  nisn?: string;
  nik?: string;
  nama?: string;
  jenis_kelamin?: 'L' | 'P';
  no_hp?: string;
  nama_ayah?: string;
  nama_ibu?: string;
  siswa_status?: string;
  kategori_santri?: string;
  jenjang_kode?: string;
  jenjang_nama?: string;
  lanjut_internal?: Array<{
    kode: string;
    nama_singkat: string;
    status_keanggotaan: string;
    jabatan_atau_kelas: string;
  }>;
}

export interface SiswaLogMutasiRow {
  id: number;
  jenjang_id: number;
  jenjang_nama?: string;
  siswa_id: number;
  orang_id?: number | null;
  siswa_nama?: string;
  nis?: string;
  nisn?: string;
  aksi: string;
  dari_tahun?: number | null;
  dari_semester?: string;
  dari_kelas_nama?: string;
  ke_tahun?: number | null;
  ke_semester?: string;
  ke_kelas_nama?: string;
  tanggal_efektif?: string;
  nomor_dokumen?: string;
  keterangan?: string;
  actor_nama?: string;
  created_at: string;
}

export interface IuranJenisRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  kode: string;
  nama: string;
  kategori: 'BULANAN' | 'SEMESTER' | 'TAHUNAN' | 'INSIDENTIL';
  nominal_default: number;
  tingkat_target: string;
  jatuh_tempo_hari: number;
  wajib: number;
  keterangan: string;
  aktif: number;
  tagihan_count?: number;
  total_terbayar?: number;
}

export interface IuranKeringananRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  siswa_id: number;
  orang_id?: number | null;
  jenis_id?: number | null;
  siswa_nama?: string;
  nis?: string;
  nisn?: string;
  nama_kelas?: string;
  nama_jenis?: string;
  nama_program: string;
  tipe_potongan: 'PERSEN' | 'NOMINAL';
  nilai_potongan: number;
  keterangan: string;
  aktif: number;
}

export interface IuranTagihanRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  siswa_id: number;
  siswa_nama?: string;
  nis?: string;
  nisn?: string;
  jenis_kelamin?: 'L' | 'P';
  no_hp?: string;
  no_hp_wali?: string;
  kelas_id?: number | null;
  nama_kelas_snapshot: string;
  jenis_id: number;
  jenis_kode?: string;
  jenis_kategori?: string;
  nama_jenis_snapshot: string;
  nomor_tagihan: string;
  periode_key: string;
  periode_label: string;
  bulan: number;
  tahun_bulan: number;
  jatuh_tempo: string;
  nominal_awal: number;
  potongan: number;
  keterangan_potongan: string;
  nominal_akhir: number;
  terbayar: number;
  sisa: number;
  status: 'BELUM_BAYAR' | 'SEBAGIAN' | 'LUNAS' | 'BEBAS' | 'BATAL';
  catatan: string;
}

export interface IuranPembayaranRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  siswa_id: number;
  siswa_nama?: string;
  nis?: string;
  nisn?: string;
  nama_kelas?: string;
  nomor_kwitansi: string;
  tanggal_bayar: string;
  metode_pembayaran: 'TUNAI' | 'TRANSFER' | 'QRIS';
  referensi_bank: string;
  nama_pembayar: string;
  total_bayar: number;
  keterangan: string;
  status: 'SAH' | 'BATAL';
  alasan_batal?: string;
  kasir_nama?: string;
  item_count?: number;
  ringkasan_item?: string;
  created_at: string;
}

export interface IuranKasRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  tanggal: string;
  nomor_bukti: string;
  jenis: 'MASUK' | 'KELUAR';
  metode: 'TUNAI' | 'TRANSFER' | 'QRIS';
  kategori: string;
  uraian: string;
  jumlah: number;
  saldo_berjalan?: number;
  pembayaran_id?: number | null;
  status: 'SAH' | 'BATAL';
  actor_nama?: string;
}

export interface NilaiBobotRow {
  bobot_tugas: number;
  bobot_uh: number;
  bobot_pts: number;
  bobot_pas: number;
  skala_a: number;
  skala_b: number;
  skala_c: number;
}

export interface NilaiSiswaInputRow {
  siswa_id: number;
  nis: string;
  nisn: string;
  nama: string;
  jenis_kelamin: string;
  nilai_id?: number | null;
  nilai_tugas: number | null;
  nilai_uh: number | null;
  nilai_pts: number | null;
  nilai_pas: number | null;
  nilai_keterampilan: number | null;
  nilai_akhir: number | null;
  predikat: string;
  kkm: number;
  tuntas: number;
  deskripsi: string;
}

export type PresensiStatus = 'H' | 'S' | 'I' | 'A';

export interface PresensiHarianRow {
  siswa_id: number;
  nis: string;
  nisn: string;
  nama: string;
  jenis_kelamin: string;
  presensi_id?: number | null;
  status: PresensiStatus;
  keterangan: string;
  tersimpan: number;
}

export interface PresensiRekapRow {
  siswa_id: number;
  nis: string;
  nisn: string;
  nama: string;
  jenis_kelamin: string;
  hadir: number;
  sakit: number;
  izin: number;
  alpa: number;
  total_hari: number;
  persen_hadir: number;
}

export interface RaporEkskulItem {
  nama: string;
  predikat: string;
  keterangan: string;
}

export interface RaporCatatanData {
  sikap_spiritual: string;
  sikap_sosial: string;
  ekskul: RaporEkskulItem[];
  prestasi_text: string;
  sakit_override: number | null;
  izin_override: number | null;
  alpa_override: number | null;
  catatan_wali: string;
  keputusan: string;
  tanggal_rapor: string;
}

export type MenuKey =
  | 'yayasan_dashboard'
  | 'yayasan_profil'
  | 'orang_induk'
  | 'input_cepat'
  | 'yayasan_upload_excel'
  | 'dashboard'
  | 'akademik_ringkasan'
  | 'akademik_rombel'
  | 'akademik_semester'
  | 'akademik_kenaikan'
  | 'akademik_alumni'
  | 'kurikulum_mapel'
  | 'model_jadwal'
  | 'kartu_pelajar'
  | 'daftar_nilai_harian'
  | 'iuran_dashboard'
  | 'iuran_tarif'
  | 'iuran_tagihan'
  | 'iuran_bayar'
  | 'iuran_tunggakan'
  | 'iuran_kas'
  | 'nilai_dashboard'
  | 'nilai_input'
  | 'nilai_presensi'
  | 'nilai_leger'
  | 'nilai_rapor'
  | 'profil'
  | 'ustadz'
  | 'sk_ustadz'
  | 'santri'
  | 'rekanan'
  | 'anggaran'
  | 'rkb_nphd'
  | 'arkas_2026'
  | 'pencairan'
  | 'kategori'
  | 'alokasi'
  | 'penerimaan'
  | 'pengeluaran'
  | 'mutasi_kas'
  | 'kwitansi'
  | 'nota'
  | 'bku'
  | 'buku_kas'
  | 'buku_bank'
  | 'buku_pajak'
  | 'rekap_belanja'
  | 'berita_acara_kas'
  | 'inventaris'
  | 'perpajakan'
  | 'dokumen'
  | 'lampiran_kegiatan'
  | 'persetujuan'
  | 'laporan_spj'
  | 'editor_spj'
  | 'cetak_spj'
  | 'backup'
  | 'pengaturan'
  | 'tutorial_divisi'
  | 'divisi_dokumen_profil'
  | 'surat_masuk'
  | 'surat_keluar'
  | 'surat_sk'
  | 'surat_keterangan'
  | 'surat_template'
  | 'surat_agenda'
  | 'surat_arsip'
  | 'bos_dashboard_progres'
  | 'bos_identitas'
  | 'bos_tahun_anggaran'
  | 'bos_daftar_trx'
  | 'bos_realisasi'
  | 'bos_sisa_anggaran'
  | 'bos_rekap_kas'
  | 'bos_daftar_honor'
  | 'bos_daftar_belanja'
  | 'bos_rekap_pajak'
  | 'bos_verifikasi_lpj'
  | 'bos_format_ttd'
  | 'bos_arsip_tahun'
  | 'bos_riwayat_cetak'
  | 'bos_kunci_tahun';

export type DivisiDokumenBagian = 'all' | 'struktur' | 'visimisi' | 'denah';

export type StrukturSlotKey =
  | 'direktur'
  | 'komite'
  | 'kepala'
  | 'bendahara'
  | 'waka_kurikulum'
  | 'waka_kesiswaan'
  | 'waka_sarpras'
  | 'waka_humas'
  | 'operator'
  | 'custom';

export type StrukturSourceType = 'manual' | 'guru' | 'pengurus_yayasan';

export interface StrukturOrganisasiNode {
  id: string;
  jabatan: string;
  nama: string;
  nip?: string;
  level: 1 | 2 | 3 | 4;
  slot_key?: StrukturSlotKey;
  source_type?: StrukturSourceType;
  guru_id?: number | null;
  pengurus_id?: number | null;
}

export interface StrukturGuruOption {
  id: number;
  nama: string;
  jabatan: string;
  nip: string;
  nuptk: string;
}

export interface StrukturPengurusOption {
  id: number;
  jabatan: string;
  nama: string;
  nik: string;
  aktif: number;
}

export interface StrukturOrganisasiData {
  judul_bagan: string;
  periode_jabatan: string;
  jabatan_penandatangan: string;
  nama_penandatangan: string;
  nip_penandatangan: string;
  nodes: StrukturOrganisasiNode[];
}

export interface DenahZonaItem {
  id: string;
  kode: string;
  nama: string;
  fungsi: string;
  col: number;
  row: number;
  colSpan?: number;
  tone: 'primary' | 'emerald' | 'amber' | 'slate';
}

export interface DenahLokasiData {
  judul_denah: string;
  alamat_ringkas: string;
  koordinat: string;
  akses_jalan: string;
  arah_utara: string;
  batas_utara: string;
  batas_timur: string;
  batas_selatan: string;
  batas_barat: string;
  catatan_rute: string;
  zonas: DenahZonaItem[];
}

export interface DivisiProfilDocsRecord {
  id?: number;
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  jenjang_nama_singkat: string;
  nama_madrasah: string;
  nomor_identitas: string;
  visi: string;
  misi: string[];
  tujuan: string[];
  struktur: StrukturOrganisasiData;
  nomor_sk_struktur: string;
  tanggal_penetapan: string;
  kota_penetapan: string;
  ttd_kepala_path: string;
  logo_kemenag_path: string;
  denah: DenahLokasiData;
  denah_image_path: string;
  stempel_path: string;
  logo_path: string;
  kop_surat_path: string;
  nama_komite_profil?: string;
  guru_options?: StrukturGuruOption[];
  pengurus_yayasan_options?: StrukturPengurusOption[];
  dewan_guru?: StrukturGuruOption[];
  updated_at?: string;
  is_default?: boolean;
}

export interface TahapLifecycleStatus {
  tahun: number;
  jenjangId: number;
  tahap2Disbursed: boolean;
  totalTahap2Pencairan: number;
  pencairanTahap2Rows: Array<{
    id: number;
    tahap: string;
    nomor_sp2d: string;
    tanggal_pencairan: string;
    jumlah: number;
    bank_tujuan: string;
  }>;
  tahap1: {
    status: 'TERBUKA' | 'DITUTUP_DIARSIPKAN';
    closed_at: string;
    closed_by: number | null;
    closed_by_nama: string;
    arsip_pdf_path: string;
    hasArsipPdf: boolean;
    total_penerimaan: number;
    total_pengeluaran: number;
    saldo_akhir_bku: number;
    saldo_akhir_kas: number;
    saldo_akhir_bank: number;
    jumlah_transaksi: number;
    catatan: string;
    reopened_at: string;
    meta: Record<string, any>;
  };
  liveTahap1: {
    total_penerimaan: number;
    total_pengeluaran: number;
    saldo_akhir_bku: number;
    saldo_akhir_kas: number;
    saldo_akhir_bank: number;
    jumlah_transaksi: number;
    completeness: any;
  };
  onlyTahap2: boolean;
  activeStage: 'TAHAP_1' | 'TAHAP_2';
  allowedDateMin: string;
  allowedDateMax: string;
}

export type ExternalSystem = 'EMIS' | 'DAPODIK' | 'PD_PONTREN' | 'OTHER';
export type MappingMode = 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_ONE' | 'MANY_TO_MANY' | 'UNMAPPED';
export type KurikulumSyncStatus = 'SYNCED' | 'MISMATCH' | 'UNMAPPED';
export type GradingScheme =
  | 'ANGKA_0_100'
  | 'PREDIKAT_HURUF'
  | 'KOMPETENSI'
  | 'LULUS_TIDAK_LULUS'
  | 'DESKRIPTIF_KITAB';

export interface KurikulumTeacherOption {
  id: number;
  jenjang_id: number;
  orang_id?: number | null;
  nama: string;
  jabatan: string;
  mapel_diampu: string;
  unit_kode: string;
  unit_nama: string;
}

export interface RealSubjectRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  internal_code: string;
  internal_name: string;
  category: string;
  real_jp_per_week: number;
  teacher_id?: number | null;
  teacher_name?: string;
  teacher_unit_name?: string;
  teacher_jenjang_id?: number;
  teacher_name_snapshot?: string;
  rombel_id?: number | null;
  rombel_name?: string;
  rombel_tingkat?: string;
  grading_scheme: GradingScheme;
  kkm: number;
  notes?: string;
  legacy_mapel_id?: number | null;
  aktif: number;
}

export interface ReportingSubjectRow {
  id: number;
  jenjang_id: number;
  external_system: ExternalSystem;
  ref_code: string;
  ref_name: string;
  curriculum_version: string;
  kelompok_resmi: string;
  tingkat_target: string;
  standard_jp_per_week: number;
  valid_from: string;
  valid_to: string;
  replacement_id?: number | null;
  replacement_ref_code?: string;
  replacement_ref_name?: string;
  notes?: string;
  aktif: number;
}

export interface SubjectMappingItemRow {
  id?: number;
  mapping_id?: number;
  real_subject_id: number;
  reporting_subject_id: number | null;
  jp_weight_percent: number;
  allocated_jp: number;
  internal_code?: string;
  internal_name?: string;
  category?: string;
  real_jp_per_week?: number;
  external_system?: ExternalSystem;
  ref_code?: string;
  ref_name?: string;
  standard_jp_per_week?: number;
  curriculum_version?: string;
  valid_to?: string;
  rep_aktif?: number;
}

export interface SubjectMappingRow {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  rombel_id?: number | null;
  rombel_name?: string;
  rombel_tingkat?: string;
  mapping_name: string;
  mapping_mode: MappingMode;
  sync_status: KurikulumSyncStatus;
  notes?: string;
  total_real_jp: number;
  total_allocated_jp: number;
  total_standard_jp: number;
  jp_diff: number;
  warnings: string[];
  items: SubjectMappingItemRow[];
}

export interface KurikulumSummary {
  total_real_subjects: number;
  total_reporting_subjects: number;
  total_mappings: number;
  total_real_jp: number;
  total_standard_jp: number;
  jp_diff: number;
  mapped_real_jp: number;
  unmapped_real_jp: number;
  synced_count: number;
  mismatch_count: number;
  unmapped_count: number;
  unmapped_mapping_count: number;
  unreferenced_real_ids?: number[];
  unmapped_real_ids: number[];
  unmapped_reporting_ids: number[];
  readiness_percent: number;
  overall_status: KurikulumSyncStatus;
}

export interface KurikulumOverviewResponse {
  jenjang: { id: number; kode: string; nama: string; nama_singkat: string };
  tahun: number;
  semester: SemesterKode;
  default_external_system: ExternalSystem;
  rombels: Array<{ id: number; tingkat: string; nama_kelas: string; jurusan?: string; wali_kelas?: string; aktif: number }>;
  real_subjects: RealSubjectRow[];
  reporting_subjects: ReportingSubjectRow[];
  mappings: SubjectMappingRow[];
  summary: KurikulumSummary;
}

export interface KurikulumRolloverReport {
  sourceTahun: number;
  targetTahun: number;
  semester: SemesterKode;
  can_rollover: boolean;
  error_count: number;
  warning_count: number;
  issues: Array<{
    severity: 'ERROR' | 'WARNING' | 'INFO';
    code: string;
    message: string;
    entity_type: string;
    entity_id?: number;
    suggestion?: string;
  }>;
}

export interface KartuPelajarConfig {
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  jenjang_nama_singkat: string;
  instansi_atas: string;
  nama_sekolah: string;
  alamat_baris: string;
  label_kepala: string;
  nama_kepala: string;
  nomor_induk_mode: 'AUTO_NISN_NIS' | 'NISN' | 'NIS';
  warna_utama: string;
  warna_aksen: string;
  warna_rim: string;
  mode_logo_belakang: 'AUTO' | 'KEMENAG' | 'LOGO_SEKOLAH';
  logo_kartu_path: string;
  stempel_kartu_path: string;
  ttd_kartu_path: string;
  tampilkan_stempel: boolean;
  tampilkan_ttd: boolean;
  profil_logo_path: string;
  profil_stempel_path: string;
  divisi_ttd_path: string;
  effective_logo_path: string;
  effective_stempel_path: string;
  effective_ttd_path: string;
  defaults: {
    instansi_atas: string;
    nama_sekolah: string;
    alamat_baris: string;
    label_kepala: string;
    nama_kepala: string;
  };
}

export type PreFlightStatus = 'PASS' | 'WARN' | 'FAIL';
export type PreFlightScope = 'SPJ' | 'AKADEMIK';

export interface PreFlightCheckItem {
  id: string;
  scope: PreFlightScope;
  title: string;
  status: PreFlightStatus;
  summary: string;
  actionMenu: string;
  actionLabel: string;
  inlineFixType?: 'PROFIL' | 'SISWA_IDENTITAS';
  details?: string[];
}

export interface PreFlightMissingProfilField {
  key: 'nama_kepala' | 'nama_bendahara' | 'nama_bank' | 'nomor_rekening' | 'nomor_identitas' | 'alamat';
  label: string;
  currentValue: string;
  placeholder: string;
}

export interface PreFlightSiswaMissingItem {
  id: number;
  nama: string;
  nama_kelas: string;
  nis: string;
  nisn: string;
  nik: string;
}

export interface AdminChecklistStep {
  id: string;
  title: string;
  subtitle: string;
  done: boolean;
  progressText: string;
  actionMenu: MenuKey;
  actionLabel: string;
}

export interface PreFlightReport {
  jenjangId: number;
  jenjangKode: string;
  jenjangNama: string;
  tahun: number;
  semester: SemesterKode;
  tahap: 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2';
  tahapLabel: string;
  onlyTahap2: boolean;
  isMadinNoArkas: boolean;
  summary: {
    spjReady: boolean;
    spjPassCount: number;
    spjTotalCount: number;
    akademikReady: boolean;
    akademikPassCount: number;
    akademikTotalCount: number;
    totalPass: number;
    totalChecks: number;
  };
  checks: PreFlightCheckItem[];
  missingProfilFields: PreFlightMissingProfilField[];
  siswaMissingIdentity: PreFlightSiswaMissingItem[];
  workspace: {
    bendahara: {
      rencana: {
        paguTotal: number;
        alokasiCount: number;
        alokasiTotal: number;
        danaDiterima: number;
        ready: boolean;
      };
      belanja: {
        transaksiCount: number;
        totalRealisasi: number;
        honorCount: number;
        ready: boolean;
      };
      kelengkapan: {
        totalPendingCount: number;
        belumBukti: number;
        belumKwitansi: number;
        belumNota: number;
        pajakBelumSetorCount: number;
        pajakBelumSetorNominal: number;
        belumDisetujui: number;
        ready: boolean;
      };
      tutupBuku: {
        baKasCount: number;
        tahap1Closed: boolean;
        spjReady: boolean;
        ready: boolean;
      };
    };
    admin: {
      completionPercent: number;
      completedCount: number;
      totalSteps: number;
      steps: AdminChecklistStep[];
    };
  };
}

export interface PengeluaranPrefillDraft {
  token: number;
  sumber: 'ALOKASI' | 'ARKAS' | 'RKB_NPHD';
  alokasi_id: number | null;
  kategori_id: number | null;
  kode_anggaran: string;
  nama_kegiatan: string;
  uraian: string;
  nama_barang?: string;
  pagu_anggaran: number;
  realisasi_sebelumnya: number;
  sisa_pagu: number;
  suggested_harga?: number;
}

export interface SkMassalStatus {
  jenjang_id: number;
  tahun: number;
  total_ustadz: number;
  total_aktif: number;
  sudah_punya_sk: number;
  belum_punya_sk: number;
  draft_otomatis_count: number;
  custom_count: number;
  missing_list: Array<{ id: number; nama: string; jabatan: string; honor_bulanan: number }>;
  all_teachers: Array<{
    id: number;
    nama: string;
    jabatan: string;
    honor_bulanan: number;
    aktif: number;
    has_sk: boolean;
    sk_id: number | null;
    nomor_sk: string;
    is_custom: boolean;
  }>;
}

export interface TahunAjaranWizardUnitPreview {
  jenjang_id: number;
  kode: string;
  nama: string;
  nama_singkat: string;
  is_madin: boolean;
  source: {
    rombel: number;
    mapel: number;
    iuran_jenis: number;
    pagu_count: number;
    pagu_total: number;
    alokasi_count: number;
    alokasi_total: number;
    rk_count: number;
    ustadz_total: number;
    ustadz_aktif: number;
    siswa_aktif: number;
  };
  target: {
    rombel: number;
    mapel: number;
    iuran_jenis: number;
    pagu_count: number;
    pagu_total: number;
    alokasi_count: number;
    alokasi_total: number;
    rk_count: number;
    ustadz_total: number;
    ustadz_without_sk: number;
    siswa_aktif: number;
  };
}

export interface TahunAjaranWizardPreview {
  from_tahun: number;
  to_tahun: number;
  target_exists: boolean;
  target_tahun_ajaran: string;
  target_semesters: Array<{ id: number; semester: string; nama_semester: string; status: string; is_aktif: number }>;
  units: TahunAjaranWizardUnitPreview[];
}

export interface TahunAjaranWizardUnitResult {
  jenjang_id: number;
  kode: string;
  nama_singkat: string;
  copied_rombel: number;
  copied_mapel: number;
  copied_iuran_jenis: number;
  copied_pagu: number;
  copied_alokasi: number;
  copied_rk_draft: number;
  copied_ustadz: number;
  copied_siswa: number;
  issued_sk_created: number;
  issued_sk_updated: number;
  issued_sk_lembaga: number;
}

export interface KasTerpaduDailyMovement {
  id: string;
  sumber: 'BOS' | 'IURAN';
  kanal: 'TUNAI' | 'BANK' | 'TRANSFER' | 'QRIS';
  tanggal: string;
  nomor_bukti: string;
  arah: 'MASUK' | 'KELUAR';
  uraian: string;
  nominal: number;
}

export interface KasTerpaduSummary {
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  tahun: number;
  tanggal: string;
  bos_stage_start: string;
  tahap_1_closed_zeroed: boolean;
  bos: {
    saldo_tunai: number;
    saldo_bank: number;
    saldo_bku: number;
    total_termasuk_bank: number;
    selisih_bku_vs_komponen: number;
    harian_tunai_masuk: number;
    harian_tunai_keluar: number;
    harian_bank_masuk: number;
    harian_bank_keluar: number;
    harian_trx_count: number;
    tanggal_aktivitas_terakhir: string | null;
  };
  iuran: {
    saldo_tunai: number;
    saldo_transfer: number;
    saldo_qris: number;
    saldo_bank: number;
    total_saldo: number;
    harian_tunai_masuk: number;
    harian_tunai_keluar: number;
    harian_non_tunai_masuk: number;
    harian_non_tunai_keluar: number;
    harian_trx_count: number;
    tanggal_aktivitas_terakhir: string | null;
  };
  terpadu: {
    brankas_tunai_gabungan: number;
    saldo_bank_gabungan: number;
    total_kas_gabungan: number;
    harian_tunai_neto: number;
    harian_bank_neto: number;
    harian_total_neto: number;
  };
  mutasi_hari_ini: KasTerpaduDailyMovement[];
}

export type SuratArah = 'MASUK' | 'KELUAR' | 'SK' | 'KETERANGAN';
export type SuratStatusTtd = 'DRAFT' | 'MENUNGGU_TTD' | 'DISETUJUI' | 'ARSIP';
export type SuratSifat = 'BIASA' | 'PENTING' | 'SEGERA' | 'RAHASIA';

export interface SuratPengaturanRow {
  id?: number;
  jenjang_id: number;
  kode_unit: string;
  format_nomor: string;
  mode_penomoran: 'PER_JENJANG_TAHUN' | 'PER_JENIS';
  aktif_qr: number;
  gunakan_stempel: number;
  kota_surat: string;
  jabatan_penandatangan: string;
  nama_penandatangan: string;
  nip_penandatangan: string;
  catatan_kaki: string;
  updated_at?: string;
}

export interface SuratKlasifikasiRow {
  id: number;
  jenjang_id: number;
  kode: string;
  nama: string;
  kelompok: string;
  urutan: number;
  aktif: number;
}

export interface SuratTemplateRow {
  id: number;
  jenjang_id: number;
  kode_template: string;
  nama: string;
  jenis_target: 'KELUAR' | 'KETERANGAN' | 'SK';
  kode_klasifikasi: string;
  perihal_default: string;
  isi_template: string;
  is_system: number;
  aktif: number;
  updated_at?: string;
}

export interface SuratTransaksiRow {
  id: number;
  jenjang_id: number;
  arah: SuratArah;
  tahun_masehi: number;
  bulan_masehi: number;
  nomor_urut: number;
  nomor_surat: string;
  kode_klasifikasi: string;
  tanggal_surat: string;
  tanggal_diterima: string;
  asal_tujuan: string;
  perihal: string;
  ringkasan_isi: string;
  sifat: SuratSifat;
  penandatangan_jabatan: string;
  penandatangan_nama: string;
  penandatangan_nip: string;
  status_ttd: SuratStatusTtd;
  ref_entity_type: string;
  ref_entity_id: number | null;
  ref_entity_nama: string;
  lampiran_teks: string;
  file_path: string;
  file_nama: string;
  file_ukuran: number;
  kode_verifikasi: string | null;
  meta_json: string;
  created_by: number | null;
  created_by_nama: string;
  created_at: string;
  updated_at: string;
  disposisi_count?: number;
  disposisi_open_count?: number;
}

export interface SuratDisposisiRow {
  id: number;
  surat_id: number;
  jenjang_id: number;
  dari_nama: string;
  kepada_jabatan: string;
  kepada_nama: string;
  instruksi: string;
  batas_waktu: string;
  status: 'BELUM' | 'PROSES' | 'SELESAI';
  catatan_tindak_lanjut: string;
  tanggal_disposisi: string;
  tanggal_selesai: string;
  actor_id: number | null;
  actor_nama: string;
  created_at: string;
  nomor_surat?: string;
  perihal?: string;
  asal_tujuan?: string;
  tanggal_surat?: string;
}

export interface SuratLookupPerson {
  id: number;
  nama: string;
  jenis_kelamin: string;
  nik: string;
  nis: string;
  nisn: string;
  nuptk: string;
  ttl: string;
  kelas_id?: number | null;
  kelas_atau_jabatan: string;
  nama_ortu: string;
  alamat: string;
  status?: string;
}

export interface SuratSkPanitiaRow {
  ustadz_id?: number | null;
  nama: string;
  jabatan_dinas: string;
  jabatan_panitia: string;
}

export interface SuratSkSiswaRow {
  siswa_id?: number | null;
  nama: string;
  nis: string;
  nisn: string;
  nik: string;
  jenis_kelamin: string;
  ttl: string;
  kelas: string;
  keterangan?: string;
}

export interface SuratSkLampiranMeta {
  lampiran_panitia?: SuratSkPanitiaRow[];
  melibatkan_siswa?: boolean;
  lampiran_siswa?: SuratSkSiswaRow[];
}

export interface SuratMetaResponse {
  pengaturan: SuratPengaturanRow;
  klasifikasi: SuratKlasifikasiRow[];
  templates: SuratTemplateRow[];
  previewNomor: {
    nomorUrut: number;
    nomorSurat: string;
    tahunMasehi: number;
    bulanMasehi: number;
    kodeUnit: string;
  };
  tahunMasehi: number;
  profil: {
    nama_madrasah: string;
    nama_yayasan: string;
    alamat: string;
    kop_surat_path: string;
    logo_path: string;
    stempel_path: string;
    nama_kepala: string;
    nama_bendahara?: string;
  };
}

// ==================== JADWAL MENGAJAR ROMBEL ====================
export type HariKode =
  | 'SENIN'
  | 'SELASA'
  | 'RABU'
  | 'KAMIS'
  | 'JUMAT'
  | 'SABTU'
  | 'MINGGU';

export type JenisGuru = 'GURU_MAPEL' | 'GURU_KELAS' | 'GURU_BK' | 'PEMBINA' | 'USTADZ';
export type PenempatanGuru = 'SATMINKAL' | 'NON_SATMINKAL';
export type TipeGuru = 'UTAMA' | 'TAMBAHAN';

export interface JadwalHeaderInfo {
  rombel_id: number;
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  jenjang_nama_singkat?: string;
  tahun: number;
  tahun_ajaran: string;
  semester: SemesterKode;
  npsn?: string;
  npsn_kode?: string;
  nama_lembaga: string;
  tingkat: string;
  nama_kelas: string;
  rombel_label: string;
  wali_kelas: string;
  ruangan: string;
  kurikulum: string;
  jurusan: string;
  jumlah_siswa: number;
  kapasitas: number;
  total_jtm: number;
  total_pengampu: number;
  total_jtm_rombel?: number;
}

export type SlotTipe = 'PELAJARAN' | 'UPACARA' | 'ISTIRAHAT' | 'LITERASI' | 'SHALAT' | 'KEGIATAN';
export type ApplyMode = 'FILL_EMPTY' | 'OVERWRITE';

export interface JedaConfig {
  after_jam: number;
  durasi_menit: number;
  label: string;
}

export interface JamSlotTime {
  jam_ke: number;
  mulai: string;
  selesai: string;
  jeda_setelah?: {
    mulai: string;
    selesai: string;
    durasi_menit: number;
    label: string;
  } | null;
}

export interface ModelJadwalRecord {
  id: number;
  jenjang_id: number;
  tahun: number;
  semester: SemesterKode;
  nama_model: string;
  kurikulum: string;
  deskripsi: string;
  jam_mulai_pertama: string;
  durasi_jp_menit: number;
  max_jam_default: number;
  max_jp_guru_minggu: number;
  hari_libur: HariKode[];
  max_jam_per_hari: Record<HariKode, number>;
  max_jam_tertinggi: number;
  jeda: JedaConfig[];
  generated_jam_times: JamSlotTime[];
  is_default: boolean;
  aktif: boolean;
  slot_count: number;
  assigned_rombel_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface ModelJadwalSlotRow {
  id?: number;
  model_id?: number;
  hari: HariKode;
  jam_ke: number;
  slot_tipe: SlotTipe;
  label_kegiatan?: string;
  mapel_id: number | null;
  guru_id: number | null;
  mapel_kode?: string;
  mapel_nama?: string;
  mapel_jenis?: JenisMapel;
  guru_nama?: string;
  guru_orang_id?: number | null;
}

export interface PengampuRombelRow {
  id: number;
  jenjang_id: number;
  rombel_id: number;
  tahun: number;
  semester: SemesterKode;
  mapel_id: number | null;
  mapel_nama: string;
  mapel_kode?: string;
  mapel_jenis?: JenisMapel;
  mapel_kelompok?: string;
  guru_id: number;
  guru_nama: string;
  guru_orang_id?: number | null;
  jenis_guru: JenisGuru;
  penempatan: PenempatanGuru;
  tipe: TipeGuru;
  jtm_rombel: number;
}

export interface JadwalSlotRow {
  id?: number;
  jenjang_id?: number;
  rombel_id?: number;
  tahun?: number;
  semester?: SemesterKode;
  hari: HariKode;
  jam_ke: number;
  slot_tipe: SlotTipe;
  label_kegiatan?: string;
  pengampu_id: number | null;
  mapel_id: number | null;
  guru_id: number | null;
  jam_mulai: string;
  jam_selesai: string;
  catatan?: string;
  mapel_kode?: string;
  mapel_nama?: string;
  mapel_jenis?: JenisMapel;
  mapel_kelompok?: string;
  mapel_target_jp?: number;
  guru_nama?: string;
  guru_orang_id?: number | null;
}

export interface OtherRombelSlotSummary {
  id?: number;
  rombel_id: number;
  rombel_label: string;
  jenjang_id: number;
  jenjang_nama_singkat: string;
  hari: HariKode;
  jam_ke: number;
  slot_tipe?: SlotTipe;
  guru_id: number | null;
  guru_orang_id: number | null;
  guru_nama: string;
  mapel_nama: string;
}

export interface JadwalConflictInfo {
  type: 'CROSS_ROMBEL' | 'CROSS_UNIT' | 'INTRA_BATCH_DUPLICATE';
  hari: HariKode;
  jam_ke: number;
  guru_id: number | null;
  guru_nama: string;
  mapel_nama?: string;
  conflict_rombel_id?: number;
  conflict_rombel_label?: string;
  conflict_jenjang?: string;
  conflict_mapel_nama?: string;
  message: string;
}

export interface RegulasiMapelItem {
  mapel_id: number;
  kode_mapel: string;
  nama_mapel: string;
  jenis_mapel: JenisMapel;
  kelompok: string;
  target_jp: number;
  terjadwal_jp: number;
  kurang_jp: number;
  lebih_jp?: number;
  memenuhi: boolean;
  luar_target?: boolean;
}

export interface TeacherLoadWarning {
  guru_id: number;
  guru_nama: string;
  total_jp: number;
  max_jp: number;
  over_limit: boolean;
}

export interface RegulasiSummary {
  target_jp: number;
  terjadwal_jp: number;
  terpenuhi_jp?: number;
  kurang_jp: number;
  lebih_jp?: number;
  percent: number;
  status: 'LENGKAP' | 'BELUM_LENGKAP';
  perMapel: RegulasiMapelItem[];
  teacherLoads: TeacherLoadWarning[];
}

export interface JadwalMengajarResponse {
  header: JadwalHeaderInfo;
  modelJadwal: ModelJadwalRecord;
  availableModels: ModelJadwalRecord[];
  regulasi: RegulasiSummary;
  pengampu: PengampuRombelRow[];
  slots: JadwalSlotRow[];
  mapelOptions: MataPelajaranRow[];
  guruOptions: Array<{
    id: number;
    nama: string;
    orang_id: number | null;
    jabatan?: string;
    status_pegawai?: string;
  }>;
  otherRombelSlots: OtherRombelSlotSummary[];
}

export interface TemplateApplyPreviewResponse {
  mode: ApplyMode;
  model_nama: string;
  rombelPreviews: Array<{
    rombel_id: number;
    rombel_label: string;
    will_apply_count: number;
    skipped_existing_count: number;
    skipped_limit_count: number;
    conflicts: JadwalConflictInfo[];
  }>;
  totalConflicts: number;
  teacherOverloads: TeacherLoadWarning[];
}

