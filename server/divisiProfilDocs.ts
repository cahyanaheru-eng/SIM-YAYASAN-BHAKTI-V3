import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { STORAGE_DIR } from './db.ts';
import { drawUploadedKopPdf, getImageDimensions, makeUploadedKopWordNode, resolveKopImageFile } from './kopHelper.ts';
import { buildLpjMasterData, F4_LPJ_PORTRAIT, type LpjMasterData } from './lpjTemplate.ts';
import {
  buildStrukturLayoutBuckets,
  computeDewanGuruGridMetrics,
  F4_LANDSCAPE_PT,
  filterDewanGuru,
  inferNodeLevelForSlot,
  normalizePersonName,
  resolveNodeSlot,
  VALID_SLOT_KEYS,
  VALID_SOURCE_TYPES,
  type StrukturLevel,
  type StrukturSlotKey,
  type StrukturSourceType,
} from './strukturOrganisasiLogic.ts';

export type { StrukturLevel, StrukturSlotKey, StrukturSourceType };

export interface StrukturOrganisasiNode {
  id: string;
  jabatan: string;
  nama: string;
  nip?: string;
  level: StrukturLevel;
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

export type DivisiDokumenBagian = 'all' | 'struktur' | 'visimisi' | 'denah';

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function fmtTanggalIndo(iso: string | null | undefined, tahunFallback = 2026): string {
  const clean = String(iso || '').trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return clean || `15 Juli ${tahunFallback}`;
  const d = parseInt(m[3], 10);
  const b = BULAN_ID[parseInt(m[2], 10) - 1] || m[2];
  return `${d} ${b} ${m[1]}`;
}

export function ensureDivisiDokumenProfilTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS divisi_dokumen_profil (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL UNIQUE REFERENCES jenjang(id) ON DELETE CASCADE,
      visi TEXT NOT NULL DEFAULT '',
      misi_json TEXT NOT NULL DEFAULT '[]',
      tujuan_json TEXT NOT NULL DEFAULT '[]',
      struktur_json TEXT NOT NULL DEFAULT '{}',
      nomor_sk_struktur TEXT NOT NULL DEFAULT '',
      tanggal_penetapan TEXT NOT NULL DEFAULT '',
      kota_penetapan TEXT NOT NULL DEFAULT '',
      ttd_kepala_path TEXT NOT NULL DEFAULT '',
      logo_kemenag_path TEXT NOT NULL DEFAULT '',
      denah_json TEXT NOT NULL DEFAULT '{}',
      denah_image_path TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);
  const cols = db.prepare('PRAGMA table_info(divisi_dokumen_profil)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'logo_kemenag_path')) {
    db.exec("ALTER TABLE divisi_dokumen_profil ADD COLUMN logo_kemenag_path TEXT NOT NULL DEFAULT ''");
  }
}

function queryGuruOptions(db: Database.Database, jenjangId: number): StrukturGuruOption[] {
  try {
    const rows = db
      .prepare(
        `SELECT id, nama, COALESCE(jabatan, '') AS jabatan, COALESCE(nip, '') AS nip, COALESCE(nuptk, '') AS nuptk
         FROM ustadz
         WHERE jenjang_id = ? AND aktif = 1
         ORDER BY nama COLLATE NOCASE ASC, id ASC`
      )
      .all(jenjangId) as StrukturGuruOption[];
    return rows.map((r) => ({
      id: Number(r.id),
      nama: String(r.nama || '').trim(),
      jabatan: String(r.jabatan || '').trim(),
      nip: String(r.nip || '').trim(),
      nuptk: String(r.nuptk || '').trim(),
    }));
  } catch {
    return [];
  }
}

function queryPengurusOptions(db: Database.Database): StrukturPengurusOption[] {
  try {
    const rows = db
      .prepare(
        `SELECT id, COALESCE(jabatan, '') AS jabatan, COALESCE(nama, '') AS nama, COALESCE(nik, '') AS nik, aktif
         FROM yayasan_pengurus
         WHERE aktif = 1
         ORDER BY urutan ASC, id ASC`
      )
      .all() as StrukturPengurusOption[];
    return rows.map((r) => ({
      id: Number(r.id),
      jabatan: String(r.jabatan || '').trim(),
      nama: String(r.nama || '').trim(),
      nik: String(r.nik || '').trim(),
      aktif: Number(r.aktif || 1),
    }));
  } catch {
    return [];
  }
}

function getSignatoryRoleTitle(kode: string, namaMadrasah: string): string {
  const k = String(kode || '').toUpperCase();
  if (k === 'PKBM') return `Ketua ${namaMadrasah || 'PKBM Miftahul Ulum'}`;
  if (k === 'SMK') return `Kepala ${namaMadrasah || 'SMK Bhakti'}`;
  if (k === 'PONPES') return `Pimpinan ${namaMadrasah || 'Pondok Pesantren'}`;
  if (k === 'ULA') return `Kepala ${namaMadrasah || 'Madrasah Diniyah Ula'}`;
  if (k === 'WST') return `Kepala ${namaMadrasah || 'Madrasah Diniyah Wustha'}`;
  if (k === 'MTS') return `Kepala ${namaMadrasah || 'MTs Miftahul Huda'}`;
  if (k === 'MA') return `Kepala ${namaMadrasah || 'MA Unggulan'}`;
  return `Kepala ${namaMadrasah || 'Unit Lembaga'}`;
}

export function buildDefaultDivisiProfilDocs(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026
): DivisiProfilDocsRecord {
  const data = buildLpjMasterData(db, jenjangId, tahun);
  const kode = String(data.jenjangKode || 'ULA').toUpperCase();
  const profil = data.profil || {};
  const namaMadrasah = data.namaMadrasah || data.jenjangNama || 'Unit Lembaga';
  const namaKepala = String(profil.nama_kepala || '').trim() || `Kepala ${data.jenjangNama || kode}`;
  const namaBendahara = String(profil.nama_bendahara || '').trim() || 'Bendahara Unit';
  const namaSekretaris =
    String(profil.nama_sekretaris || profil.nama_operator || '').trim() ||
    ((kode === 'PKBM' || kode === 'SMK') ? 'Operator Dapodik / TU' : 'Sekretaris / Operator EMIS');
  const namaKomite = String(profil.nama_komite || '').trim() || `Komite ${data.jenjangNama || kode}`;
  const namaKetuaYayasan = String(profil.nama_ketua_yayasan || '').trim() || 'HAMIM HIDAYATULLOH, S.Pn.';
  const namaYayasan = String(profil.nama_yayasan || '').trim() || 'YAYASAN PENDIDIKAN DAN SOSIAL BHAKTI SURUHAN LOR';

  const guruOptions = queryGuruOptions(db, jenjangId);
  const pengurusOptions = queryPengurusOptions(db);
  const ketuaYayasanRow = pengurusOptions.find((p) => /ketua/i.test(p.jabatan)) || pengurusOptions[0];
  const komiteYayasanRow =
    pengurusOptions.find((p) => /komite|pengawas|pembina/i.test(p.jabatan)) ||
    pengurusOptions[1] ||
    pengurusOptions[0];

  const resolvedDirekturNama = ketuaYayasanRow?.nama || namaKetuaYayasan;
  const resolvedKomiteNama =
    String(profil.nama_komite || '').trim() || komiteYayasanRow?.nama || namaKomite;

  const findGuruMatch = (nm: string) => {
    const clean = normalizePersonName(nm);
    if (!clean) return undefined;
    return guruOptions.find((g) => normalizePersonName(g.nama) === clean);
  };

  const u1 = guruOptions[0]?.nama || '';
  const u2 = guruOptions[1]?.nama || '';
  const u3 = guruOptions[2]?.nama || '';

  const alamatGabung = [
    profil.alamat || 'Jl. Raya Suruhan Lor No. 01',
    profil.desa ? `Desa ${profil.desa}` : '',
    profil.kecamatan ? `Kec. ${profil.kecamatan}` : '',
    profil.kabupaten ? `Kab. ${profil.kabupaten}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const kotaPenetapan = String(profil.tempat_penetapan_sk || profil.kabupaten || 'Bandung – Tulungagung').trim();
  const signatoryRole = getSignatoryRoleTitle(kode, namaMadrasah);

  let visi = '';
  let misi: string[] = [];
  let tujuan: string[] = [];
  let level4Nodes: StrukturOrganisasiNode[] = [];
  let zonas: DenahZonaItem[] = [];
  let aksesJalan = 'Jl. Raya Desa Suruhan Lor – Bandung';

  if (kode === 'ULA') {
    visi =
      'Terwujudnya generasi muslim tingkat dasar yang berakhlakul karimah, fasih membaca Al-Qur’an, tekun beribadah, serta menguasai dasar-dasar ilmu agama Islam Ahlussunnah wal Jama’ah.';
    misi = [
      'Menanamkan pembiasaan akhlakul karimah, adab kesopanan, dan sholat berjamaah sejak usia dini.',
      'Menyelenggarakan pembelajaran baca tulis Al-Qur’an (BTQ) serta dasar-dasar Fiqh, Aqidah, dan Akhlak secara terstruktur.',
      'Mengembangkan suasana belajar madrasah diniyah yang tertib, menyenangkan, dan bersinergi dengan wali santri.',
      'Menyiapkan santri lulusan tingkat Ula yang siap melanjutkan ke jenjang Madrasah Diniyah Wustha maupun pendidikan menengah.',
    ];
    tujuan = [
      'Santri mampu membaca Al-Qur’an dengan tajwid dasar yang benar serta hafal surat-surat pendek dan doa harian.',
      'Terbentuknya kedisiplinan ibadah harian santri minimal 90% kehadiran aktif pada setiap semester.',
      'Terlaksananya tata kelola administrasi pembelajaran, keuangan BOSDA/BPPDGS, dan kesiswaan madrasah yang tertib.',
    ];
    level4Nodes = [
      { id: 'u1', jabatan: 'Koord. Kurikulum & Kitab Dasar', nama: u1, level: 4 },
      { id: 'u2', jabatan: 'Koord. Pembinaan Ibadah & Santri', nama: u2, level: 4 },
      { id: 'u3', jabatan: 'Wali Kelas 1 – 6 Ula & Dewan Asatidz', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Masjid & Musholla Ula', fungsi: 'Praktik Sholat & BTQ', col: 1, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z2', kode: 'B', nama: 'Kantor Kepala & TU Ula', fungsi: 'Pimpinan, Bendahara & EMIS', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Maktabah & R. Asatidz', fungsi: 'Perpustakaan Kitab Dasar', col: 3, row: 1, colSpan: 1, tone: 'slate' },
      { id: 'z4', kode: 'D', nama: 'Ruang Kelas 1 – 3 Ula', fungsi: 'Rombel Tingkat Dasar', col: 1, row: 2, colSpan: 2, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Ruang Kelas 4 – 6 Ula', fungsi: 'Rombel Tingkat Lanjutan', col: 3, row: 2, colSpan: 1, tone: 'amber' },
      { id: 'z6', kode: 'F', nama: 'Halaman, Tempat Wudhu & Gerbang Utama', fungsi: 'Akses Jalan & Parkir Wali Santri', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  } else if (kode === 'WST') {
    visi =
      'Mencetak santri tafaqquh fid-din tingkat menengah yang berilmu amaliyah, beramal ilmiah, menguasai dasar kitab kuning, serta berhaluan Ahlussunnah wal Jama’ah.';
    misi = [
      'Menyelenggarakan pendalaman ilmu alat (Nahwu dan Sharf), Fiqh, Tauhid, dan Akhlak berbasis kitab kuning mu’tabarah.',
      'Membudayakan musyawarah kitab, hafalan nadhom, dan praktik dakwah santri secara rutin.',
      'Mengintegrasikan kedisiplinan pesantren dengan ketertiban administrasi kurikulum Madrasah Diniyah Wustha.',
    ];
    tujuan = [
      'Santri tingkat akhir mampu membaca serta memahami kitab kuning dasar sesuai standar kurikulum MDT Wustha.',
      'Meningkatnya partisipasi santri dalam forum musyawarah keagamaan dan kompetisi diniyah tingkat kecamatan/kabupaten.',
    ];
    level4Nodes = [
      { id: 'w1', jabatan: 'Koord. Kurikulum Kitab Kuning', nama: u1, level: 4 },
      { id: 'w2', jabatan: 'Koord. Musyawarah & Kesiswaan', nama: u2, level: 4 },
      { id: 'w3', jabatan: 'Wali Kelas I – III Wustha & Asatidz', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Masjid Induk & Majelis Ta’lim', fungsi: 'Pengajian & Muhadhoroh', col: 1, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z2', kode: 'B', nama: 'Kantor Kepala & Sekretariat Wustha', fungsi: 'Kepala, Bendahara & Administrasi', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Perpustakaan Turats & Kitab', fungsi: 'Referensi Nahwu, Sharf & Fiqh', col: 3, row: 1, colSpan: 1, tone: 'slate' },
      { id: 'z4', kode: 'D', nama: 'Ruang Kelas I – III Wustha', fungsi: 'Rombel Inti MDT Wustha', col: 1, row: 2, colSpan: 2, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Aula Musyawarah Santri', fungsi: 'Bahtsul Masail & Hafalan', col: 3, row: 2, colSpan: 1, tone: 'emerald' },
      { id: 'z6', kode: 'F', nama: 'Halaman Tengah, Parkir & Gerbang Kompleks', fungsi: 'Akses Utama Santri', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  } else if (kode === 'PKBM') {
    visi =
      'Menjadi Pusat Kegiatan Belajar Masyarakat yang inklusif, bermutu, dan unggul dalam layanan pendidikan kesetaraan Paket A, B, dan C serta kecakapan hidup berbasis kemandirian.';
    misi = [
      'Membuka akses seluas-luasnya layanan pendidikan kesetaraan Paket A, Paket B, dan Paket C bagi seluruh lapisan masyarakat.',
      'Menyelenggarakan pembelajaran tatap muka, tutorial, dan modul mandiri yang fleksibel, adaptif, serta bermutu.',
      'Membekali warga belajar dengan keterampilan vokasi, kewirausahaan, dan literasi digital.',
      'Mewujudkan tata kelola BOSP Kesetaraan dan pelaporan Dapodik–ARKAS yang transparan dan akuntabel.',
    ];
    tujuan = [
      'Menurunkan angka putus sekolah di lingkungan sekitar melalui kelulusan warga belajar Paket A, B, dan C yang kompeten.',
      'Setiap warga belajar aktif memiliki portofolio kecakapan hidup dan siap berwirausaha atau melanjutkan jenjang pendidikan.',
    ];
    level4Nodes = [
      { id: 'p1', jabatan: 'Koord. Program Paket A & Paket B', nama: u1, level: 4 },
      { id: 'p2', jabatan: 'Koord. Program Paket C & Ujian', nama: u2, level: 4 },
      { id: 'p3', jabatan: 'Koord. Vokasi, Life Skills & Tutor', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Kantor Ketua PKBM & Layanan Warga Belajar', fungsi: 'Informasi PPDB Kesetaraan', col: 1, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z2', kode: 'B', nama: 'Ruang TU, Bendahara & Operator Dapodik', fungsi: 'Administrasi & ARKAS BOSP', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Pojok Baca & Lab Komputer/ANBK', fungsi: 'Asesmen & Literasi Digital', col: 3, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z4', kode: 'D', nama: 'Ruang Tutorial Paket A & B', fungsi: 'Kelas Reguler & Modul', col: 1, row: 2, colSpan: 1, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Ruang Tutorial Paket C', fungsi: 'Kelas Sore / Akhir Pekan', col: 2, row: 2, colSpan: 1, tone: 'amber' },
      { id: 'z6', kode: 'F', nama: 'Bengkel Keterampilan / Vokasi', fungsi: 'Praktik Kewirausahaan', col: 3, row: 2, colSpan: 1, tone: 'emerald' },
      { id: 'z7', kode: 'G', nama: 'Halaman Parkir & Gerbang Akses Jalan Utama', fungsi: 'Akses Warga Belajar', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  } else if (kode === 'MTS') {
    visi =
      'Unggul dalam prestasi akademik dan non-akademik berlandaskan iman, takwa, akhlakul karimah, serta budaya madrasah yang ramah dan berwawasan lingkungan.';
    misi = [
      'Melaksanakan pembelajaran aktif, kreatif, dan berkarakter berdasarkan Kurikulum Merdeka dan nilai-nilai keislaman.',
      'Membina potensi akademik siswa melalui kompetisi sains, literasi, serta ekstrakurikuler kepramukaan, olahraga, dan seni Islami.',
      'Menguatkan pembinaan karakter religius melalui sholat Dhuha, Dhuhur berjamaah, dan tahfidz juz amma.',
      'Mengelola anggaran BOS dan layanan administrasi EMIS madrasah secara profesional dan transparan.',
    ];
    tujuan = [
      'Seluruh lulusan mencapai ketuntasan belajar dan mampu melanjutkan ke jenjang MA/SMA/SMK pilihan.',
      'Terwujudnya lingkungan madrasah yang bersih, tertib, dan berprestasi di tingkat kabupaten.',
    ];
    level4Nodes = [
      { id: 'm1', jabatan: 'Waka Kurikulum', nama: u1, level: 4 },
      { id: 'm2', jabatan: 'Waka Kesiswaan & Pembina OSIM', nama: u2, level: 4 },
      { id: 'm3', jabatan: 'Waka Sarpras, Humas & Wali Kelas VII–IX', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Gedung Kepala Madrasah & Ruang Guru', fungsi: 'Pimpinan & Pendidik MTs', col: 1, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z2', kode: 'B', nama: 'Ruang TU, Bendahara BOS & Operator EMIS', fungsi: 'Layanan Administrasi', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Musholla & Perpustakaan Madrasah', fungsi: 'Ibadah & Literasi Siswa', col: 3, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z4', kode: 'D', nama: 'Ruang Kelas VII, VIII & IX', fungsi: 'Gedung Belajar Utama', col: 1, row: 2, colSpan: 2, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Lab IPA, Komputer & UKS', fungsi: 'Praktik Sains & ANBK', col: 3, row: 2, colSpan: 1, tone: 'emerald' },
      { id: 'z6', kode: 'F', nama: 'Lapangan Upacara, Kantin & Gerbang Utama', fungsi: 'Olahraga & Akses Masuk', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  } else if (kode === 'MA') {
    visi =
      'Terwujudnya lulusan Madrasah Aliyah yang unggul dalam ilmu pengetahuan, matang secara spiritual, berakhlak mulia, siap melanjutkan ke perguruan tinggi, serta berdaya saing global.';
    misi = [
      'Menyelenggarakan pembelajaran berbasis riset, literasi digital, serta penguasaan bahasa Arab dan Inggris.',
      'Mempersiapkan peserta didik secara intensif menuju perguruan tinggi negeri/agama maupun dunia kerja profesional.',
      'Menanamkan kepemimpinan pelajar, kepedulian sosial, dan keteladanan akhlak Islami.',
    ];
    tujuan = [
      'Minimal 75% lulusan diterima pada perguruan tinggi atau memperoleh beasiswa pendidikan lanjutan.',
      'Terlaksananya program pembinaan olimpiade madrasah (KSM/OSN) dan karya tulis ilmiah siswa secara berkelanjutan.',
    ];
    level4Nodes = [
      { id: 'a1', jabatan: 'Waka Kurikulum & Riset Akademik', nama: u1, level: 4 },
      { id: 'a2', jabatan: 'Waka Kesiswaan, OSIM & BK', nama: u2, level: 4 },
      { id: 'a3', jabatan: 'Waka Sarpras, Humas & Wali Kelas X–XII', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Kantor Kepala MA & Ruang Guru', fungsi: 'Manajemen & Akademik', col: 1, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z2', kode: 'B', nama: 'Ruang TU, Bendahara & Operator EMIS', fungsi: 'Keuangan & Pendataan', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Perpustakaan Riset & Ruang BK', fungsi: 'Studi Lanjut & Konseling', col: 3, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z4', kode: 'D', nama: 'Ruang Kelas X, XI & XII', fungsi: 'Rombel Peminatan & Reguler', col: 1, row: 2, colSpan: 2, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Laboratorium Sains, Bahasa & CBT', fungsi: 'Praktikum & Ujian Digital', col: 3, row: 2, colSpan: 1, tone: 'emerald' },
      { id: 'z6', kode: 'F', nama: 'Halaman Utama, Lapangan & Gerbang MA', fungsi: 'Parkir & Akses Kompleks', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  } else if (kode === 'SMK') {
    visi =
      'Mencetak lulusan Sekolah Menengah Kejuruan yang kompeten, profesional, berkarakter industri, siap kerja, mampu berwirausaha mandiri, serta berakhlak mulia.';
    misi = [
      'Menyelenggarakan pembelajaran kejuruan berbasis kurikulum industri, praktik laboratorium/bengkel, dan teaching factory.',
      'Membangun kemitraan strategis dengan Dunia Usaha dan Dunia Industri (DUDI) untuk pelaksanaan Praktik Kerja Lapangan (PKL) dan penyaluran kerja.',
      'Menumbuhkan budaya kerja 5R (Ringkas, Rapi, Resik, Rawat, Rajin) serta etos wirausaha muda pada peserta didik.',
      'Menjaga tata kelola dana BOS/BOSP serta data Dapodik–ARKAS secara tertib dan transparan.',
    ];
    tujuan = [
      'Siswa lulus uji kompetensi keahlian (UKK) dengan tingkat keterserapan kerja dan wirausaha yang tinggi.',
      'Tersedianya sarana bengkel dan laboratorium praktik yang terstandar serta relevan dengan kebutuhan industri.',
    ];
    level4Nodes = [
      { id: 's1', jabatan: 'Waka Kurikulum & Teaching Factory', nama: u1, level: 4 },
      { id: 's2', jabatan: 'Waka Humas, PKL & Bursa Kerja (BKK)', nama: u2, level: 4 },
      { id: 's3', jabatan: 'Kaprog Keahlian & Wali Kelas X–XII', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Kantor Kepala SMK & Ruang Guru', fungsi: 'Manajemen & BKK Sekolah', col: 1, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z2', kode: 'B', nama: 'Ruang TU, Bendahara BOS & Dapodik', fungsi: 'Administrasi & ARKAS', col: 2, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z3', kode: 'C', nama: 'Lab Komputer, Jaringan & Server', fungsi: 'Praktik Kejuruan & ANBK', col: 3, row: 1, colSpan: 1, tone: 'emerald' },
      { id: 'z4', kode: 'D', nama: 'Ruang Kelas X, XI & XII', fungsi: 'Pembelajaran Teori', col: 1, row: 2, colSpan: 2, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Bengkel Praktik & Teaching Factory', fungsi: 'Unit Produksi Siswa', col: 3, row: 2, colSpan: 1, tone: 'emerald' },
      { id: 'z6', kode: 'F', nama: 'Lapangan Praktik, Parkir Siswa & Gerbang SMK', fungsi: 'Akses Kendaraan & Jalan Raya', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
    aksesJalan = 'Jl. Raya Pendidikan / Poros Desa Suruhan Lor';
  } else {
    // PONPES
    visi =
      'Membentuk santri mukim yang tafaqquh fid-din, berakhlak salafus shalih, mandiri, menguasai khazanah kitab kuning serta tahfidzul Qur’an, dan siap mengabdi bagi agama dan bangsa.';
    misi = [
      'Menyelenggarakan pengajian kitab kuning sistem bandongan, sorogan, dan musyawarah secara istiqomah.',
      'Membina hafalan Al-Qur’an, sholat berjamaah lima waktu, serta amaliyah dzikir dan akhlak pesantren.',
      'Menumbuhkan kemandirian santri melalui kegiatan koperasi pesantren, keterampilan, dan khidmah bermasyarakat.',
      'Mewujudkan tata kelola asrama yang aman, sehat, bersih, dan terintegrasi dengan pendidikan formal/diniyah yayasan.',
    ];
    tujuan = [
      'Terbentuknya santri yang mampu hidup mandiri, menjaga adab kepada kyai/ustadz, dan tekun mengamalkan ajaran Islam.',
      'Terselenggaranya manajemen pondok pesantren yang tertib administrasi, keuangan, dan kepengasuhan santri.',
    ];
    level4Nodes = [
      { id: 'pp1', jabatan: 'Koord. Pengajian Kitab & Tahfidz', nama: u1, level: 4 },
      { id: 'pp2', jabatan: 'Lurah Pondok & Keamanan Ketertiban', nama: u2, level: 4 },
      { id: 'pp3', jabatan: 'Pengasuh Asrama Putra / Putri', nama: u3, level: 4 },
    ];
    zonas = [
      { id: 'z1', kode: 'A', nama: 'Ndalem Pengasuh & Sekretariat Pondok', fungsi: 'Kepengasuhan & Tamu Wali', col: 1, row: 1, colSpan: 1, tone: 'primary' },
      { id: 'z2', kode: 'B', nama: 'Masjid Jami’ & Aula Pengajian', fungsi: 'Jamaah, Bandongan & Sorogan', col: 2, row: 1, colSpan: 2, tone: 'emerald' },
      { id: 'z3', kode: 'C', nama: 'Kompleks Asrama Putra', fungsi: 'Kamar Santri & R. Belajar', col: 1, row: 2, colSpan: 1, tone: 'amber' },
      { id: 'z4', kode: 'D', nama: 'Kompleks Asrama Putri & Tahfidz', fungsi: 'Asrama Terpisah & Musholla', col: 2, row: 2, colSpan: 1, tone: 'amber' },
      { id: 'z5', kode: 'E', nama: 'Dapur Umum, Koperasi & Poskestren', fungsi: 'Konsumsi & Kesehatan Santri', col: 3, row: 2, colSpan: 1, tone: 'slate' },
      { id: 'z6', kode: 'F', nama: 'Halaman Pondok, Area Wudhu & Gerbang Utama', fungsi: 'Akses Kompleks Pesantren', col: 1, row: 3, colSpan: 3, tone: 'slate' },
    ];
  }

  const kepalaGuru = findGuruMatch(namaKepala);
  const bendaharaGuru = findGuruMatch(namaBendahara);
  const operatorGuru = findGuruMatch(namaSekretaris);

  const defaultWakaNodes: StrukturOrganisasiNode[] = [
    {
      id: 'waka-kurikulum',
      jabatan: 'WAKA KURIKULUM',
      nama: guruOptions.find((g) => /kurikulum/i.test(g.jabatan))?.nama || '',
      level: 3,
      slot_key: 'waka_kurikulum',
      source_type: 'guru',
      guru_id: guruOptions.find((g) => /kurikulum/i.test(g.jabatan))?.id ?? null,
    },
    {
      id: 'waka-kesiswaan',
      jabatan: 'WAKA KESISWAAN',
      nama: guruOptions.find((g) => /kesiswaan/i.test(g.jabatan))?.nama || '',
      level: 3,
      slot_key: 'waka_kesiswaan',
      source_type: 'guru',
      guru_id: guruOptions.find((g) => /kesiswaan/i.test(g.jabatan))?.id ?? null,
    },
    {
      id: 'waka-sarpras',
      jabatan: 'WAKA SARPRAS',
      nama: guruOptions.find((g) => /sarpras|sarana/i.test(g.jabatan))?.nama || '',
      level: 3,
      slot_key: 'waka_sarpras',
      source_type: 'guru',
      guru_id: guruOptions.find((g) => /sarpras|sarana/i.test(g.jabatan))?.id ?? null,
    },
    {
      id: 'waka-humas',
      jabatan: 'WAKA HUMAS',
      nama: guruOptions.find((g) => /humas/i.test(g.jabatan))?.nama || '',
      level: 3,
      slot_key: 'waka_humas',
      source_type: 'guru',
      guru_id: guruOptions.find((g) => /humas/i.test(g.jabatan))?.id ?? null,
    },
  ];

  // Keep reference to unused defaults so TS doesn't complain about u1/u2/u3/level4Nodes
  void u1;
  void u2;
  void u3;
  void level4Nodes;

  const isSchool = kode === 'MTS' || kode === 'MA' || kode === 'SMK';
  const defaultNodes: StrukturOrganisasiNode[] = [
    {
      id: 'direktur',
      jabatan: 'DIREKTUR PENDIDIKAN FORMAL',
      nama: resolvedDirekturNama,
      level: 1,
      slot_key: 'direktur',
      source_type: ketuaYayasanRow ? 'pengurus_yayasan' : 'manual',
      pengurus_id: ketuaYayasanRow?.id ?? null,
    },
    {
      id: 'komite',
      jabatan: isSchool ? 'KOMITE SEKOLAH / MADRASAH' : 'KOMITE LEMBAGA',
      nama: resolvedKomiteNama,
      level: 2,
      slot_key: 'komite',
      source_type: komiteYayasanRow ? 'pengurus_yayasan' : 'manual',
      pengurus_id: komiteYayasanRow?.id ?? null,
    },
    {
      id: 'kepala-divisi',
      jabatan: isSchool ? (kode === 'SMK' ? 'KEPALA SEKOLAH' : 'KEPALA MADRASAH') : signatoryRole.toUpperCase(),
      nama: namaKepala,
      nip: kepalaGuru?.nip || kepalaGuru?.nuptk || '',
      level: 2,
      slot_key: 'kepala',
      source_type: kepalaGuru ? 'guru' : 'manual',
      guru_id: kepalaGuru?.id ?? null,
    },
    {
      id: 'bendahara',
      jabatan: 'BENDAHARA',
      nama: namaBendahara,
      nip: bendaharaGuru?.nip || bendaharaGuru?.nuptk || '',
      level: 2,
      slot_key: 'bendahara',
      source_type: bendaharaGuru ? 'guru' : 'manual',
      guru_id: bendaharaGuru?.id ?? null,
    },
    ...defaultWakaNodes,
    {
      id: 'operator',
      jabatan: isSchool ? 'OPERATOR SEKOLAH' : 'OPERATOR / SEKRETARIS',
      nama: namaSekretaris,
      nip: operatorGuru?.nip || operatorGuru?.nuptk || '',
      level: 4,
      slot_key: 'operator',
      source_type: operatorGuru ? 'guru' : 'manual',
      guru_id: operatorGuru?.id ?? null,
    },
  ];

  const struktur: StrukturOrganisasiData = {
    judul_bagan: 'STRUKTUR ORGANISASI',
    periode_jabatan: `Tahun Pelajaran ${tahun}/${tahun + 1}`,
    jabatan_penandatangan: signatoryRole,
    nama_penandatangan: namaKepala,
    nip_penandatangan: kepalaGuru?.nip || kepalaGuru?.nuptk || '',
    nodes: defaultNodes,
  };

  const dewanGuru = filterDewanGuru(guruOptions, struktur.nodes, struktur.nama_penandatangan);

  const denah: DenahLokasiData = {
    judul_denah: `DENAH LOKASI & TATA RUANG ${namaMadrasah.toUpperCase()}`,
    alamat_ringkas: alamatGabung || 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung',
    koordinat: '-8.1642° LS, 111.7924° BT',
    akses_jalan: aksesJalan,
    arah_utara: 'Atas (Utara)',
    batas_utara: 'Jalan Desa / Kompleks Masjid Yayasan',
    batas_timur: 'Pemukiman Warga & Lahan Pendidikan Yayasan',
    batas_selatan: 'Jalan Poros Suruhan Lor – Bandung',
    batas_barat: 'Kompleks Unit Pendidikan Yayasan Bhakti',
    catatan_rute: `Lokasi ${namaMadrasah} berada dalam satu kawasan terpadu Yayasan Bhakti Suruhan Lor, mudah diakses kendaraan roda dua maupun roda empat dari jalan poros kecamatan.`,
    zonas,
  };

  return {
    jenjang_id: jenjangId,
    jenjang_kode: kode,
    jenjang_nama: data.jenjangNama || namaMadrasah,
    jenjang_nama_singkat: String((db.prepare('SELECT nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any)?.nama_singkat || kode),
    nama_madrasah: namaMadrasah,
    nomor_identitas: String(profil.nomor_identitas || ''),
    visi,
    misi,
    tujuan,
    struktur,
    nomor_sk_struktur: `001/SK-ORG/${kode}/VII/${tahun}`,
    tanggal_penetapan: `${tahun}-07-15`,
    kota_penetapan: kotaPenetapan,
    ttd_kepala_path: '',
    logo_kemenag_path: '',
    denah,
    denah_image_path: '',
    stempel_path: String(profil.stempel_path || ''),
    logo_path: String(profil.logo_path || ''),
    kop_surat_path: String(profil.kop_surat_path || ''),
    nama_komite_profil: String(profil.nama_komite || ''),
    guru_options: guruOptions,
    pengurus_yayasan_options: pengurusOptions,
    dewan_guru: dewanGuru,
    is_default: true,
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function getDivisiProfilDocs(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026
): DivisiProfilDocsRecord {
  ensureDivisiDokumenProfilTable(db);
  const def = buildDefaultDivisiProfilDocs(db, jenjangId, tahun);
  const row = db
    .prepare('SELECT * FROM divisi_dokumen_profil WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as any;

  if (!row) {
    db.prepare(
      `INSERT INTO divisi_dokumen_profil (
        jenjang_id, visi, misi_json, tujuan_json, struktur_json,
        nomor_sk_struktur, tanggal_penetapan, kota_penetapan, ttd_kepala_path,
        logo_kemenag_path, denah_json, denah_image_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      jenjangId,
      def.visi,
      JSON.stringify(def.misi),
      JSON.stringify(def.tujuan),
      JSON.stringify(def.struktur),
      def.nomor_sk_struktur,
      def.tanggal_penetapan,
      def.kota_penetapan,
      '',
      '',
      JSON.stringify(def.denah),
      ''
    );
    return { ...def, is_default: false };
  }

  const parsedMisi = safeParseJson<string[]>(row.misi_json, def.misi);
  const parsedTujuan = safeParseJson<string[]>(row.tujuan_json, def.tujuan);
  const parsedStruktur = safeParseJson<Partial<StrukturOrganisasiData>>(row.struktur_json, def.struktur);
  const parsedDenah = safeParseJson<Partial<DenahLokasiData>>(row.denah_json, def.denah);

  const normalizeNode = (n: Partial<StrukturOrganisasiNode>, idx: number): StrukturOrganisasiNode => {
    const rawSlot = n.slot_key && VALID_SLOT_KEYS.includes(n.slot_key) ? n.slot_key : undefined;
    const slotKey = rawSlot || resolveNodeSlot(n);
    const sourceType: StrukturSourceType =
      n.source_type && VALID_SOURCE_TYPES.includes(n.source_type)
        ? n.source_type
        : n.guru_id
          ? 'guru'
          : n.pengurus_id
            ? 'pengurus_yayasan'
            : 'manual';
    const rawLevel = Number(n.level);
    const level: StrukturLevel = ([1, 2, 3, 4].includes(rawLevel)
      ? rawLevel
      : inferNodeLevelForSlot(slotKey, 4)) as StrukturLevel;
    return {
      id: String(n.id || `node-${idx + 1}`),
      jabatan: String(n.jabatan || ''),
      nama: String(n.nama || ''),
      nip: String(n.nip || ''),
      level,
      slot_key: slotKey,
      source_type: sourceType,
      guru_id: n.guru_id ? Number(n.guru_id) : null,
      pengurus_id: n.pengurus_id ? Number(n.pengurus_id) : null,
    };
  };

  const nodes = Array.isArray(parsedStruktur.nodes) && parsedStruktur.nodes.length > 0
    ? parsedStruktur.nodes.map(normalizeNode)
    : def.struktur.nodes;

  const zonas = Array.isArray(parsedDenah.zonas) && parsedDenah.zonas.length > 0
    ? parsedDenah.zonas.map((z, idx) => ({
        id: String(z.id || `zona-${idx + 1}`),
        kode: String(z.kode || String.fromCharCode(65 + idx)),
        nama: String(z.nama || ''),
        fungsi: String(z.fungsi || ''),
        col: Math.min(3, Math.max(1, Number(z.col) || 1)),
        row: Math.min(4, Math.max(1, Number(z.row) || 1)),
        colSpan: Math.min(3, Math.max(1, Number(z.colSpan) || 1)),
        tone: (['primary', 'emerald', 'amber', 'slate'].includes(String(z.tone)) ? z.tone : 'slate') as DenahZonaItem['tone'],
      }))
    : def.denah.zonas;

  const nextStruktur: StrukturOrganisasiData = {
    judul_bagan: String(parsedStruktur.judul_bagan || def.struktur.judul_bagan),
    periode_jabatan: String(parsedStruktur.periode_jabatan || def.struktur.periode_jabatan),
    jabatan_penandatangan: String(parsedStruktur.jabatan_penandatangan || def.struktur.jabatan_penandatangan),
    nama_penandatangan: String(parsedStruktur.nama_penandatangan || def.struktur.nama_penandatangan),
    nip_penandatangan: String(parsedStruktur.nip_penandatangan || def.struktur.nip_penandatangan || ''),
    nodes,
  };

  const guruOptions = def.guru_options || [];
  const dewanGuru = filterDewanGuru(guruOptions, nextStruktur.nodes, nextStruktur.nama_penandatangan);

  return {
    ...def,
    id: row.id,
    visi: String(row.visi || def.visi),
    misi: Array.isArray(parsedMisi) && parsedMisi.length > 0 ? parsedMisi.map(String) : def.misi,
    tujuan: Array.isArray(parsedTujuan) && parsedTujuan.length > 0 ? parsedTujuan.map(String) : def.tujuan,
    struktur: nextStruktur,
    nomor_sk_struktur: String(row.nomor_sk_struktur || def.nomor_sk_struktur),
    tanggal_penetapan: String(row.tanggal_penetapan || def.tanggal_penetapan),
    kota_penetapan: String(row.kota_penetapan || def.kota_penetapan),
    ttd_kepala_path: String(row.ttd_kepala_path || ''),
    logo_kemenag_path: String(row.logo_kemenag_path || ''),
    denah: {
      judul_denah: String(parsedDenah.judul_denah || def.denah.judul_denah),
      alamat_ringkas: String(parsedDenah.alamat_ringkas || def.denah.alamat_ringkas),
      koordinat: String(parsedDenah.koordinat || def.denah.koordinat),
      akses_jalan: String(parsedDenah.akses_jalan || def.denah.akses_jalan),
      arah_utara: String(parsedDenah.arah_utara || def.denah.arah_utara),
      batas_utara: String(parsedDenah.batas_utara || def.denah.batas_utara),
      batas_timur: String(parsedDenah.batas_timur || def.denah.batas_timur),
      batas_selatan: String(parsedDenah.batas_selatan || def.denah.batas_selatan),
      batas_barat: String(parsedDenah.batas_barat || def.denah.batas_barat),
      catatan_rute: String(parsedDenah.catatan_rute || def.denah.catatan_rute),
      zonas,
    },
    denah_image_path: String(row.denah_image_path || ''),
    dewan_guru: dewanGuru,
    updated_at: row.updated_at,
    is_default: false,
  };
}

export function saveDivisiProfilDocs(
  db: Database.Database,
  jenjangId: number,
  payload: Partial<{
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
  }>,
  tahun = 2026
): DivisiProfilDocsRecord {
  const cur = getDivisiProfilDocs(db, jenjangId, tahun);

  const nextVisi = payload.visi !== undefined ? String(payload.visi).trim() : cur.visi;
  const nextMisi = Array.isArray(payload.misi)
    ? payload.misi.map((s) => String(s || '').trim()).filter(Boolean)
    : cur.misi;
  const nextTujuan = Array.isArray(payload.tujuan)
    ? payload.tujuan.map((s) => String(s || '').trim()).filter(Boolean)
    : cur.tujuan;

  const nextStruktur: StrukturOrganisasiData = payload.struktur
    ? {
        judul_bagan: String(payload.struktur.judul_bagan || cur.struktur.judul_bagan).trim(),
        periode_jabatan: String(payload.struktur.periode_jabatan || cur.struktur.periode_jabatan).trim(),
        jabatan_penandatangan: String(payload.struktur.jabatan_penandatangan || cur.struktur.jabatan_penandatangan).trim(),
        nama_penandatangan: String(payload.struktur.nama_penandatangan || cur.struktur.nama_penandatangan).trim(),
        nip_penandatangan: String(payload.struktur.nip_penandatangan ?? cur.struktur.nip_penandatangan ?? '').trim(),
        nodes: Array.isArray(payload.struktur.nodes)
          ? payload.struktur.nodes
              .map((n, idx) => {
                const slotKey =
                  n.slot_key && VALID_SLOT_KEYS.includes(n.slot_key)
                    ? n.slot_key
                    : resolveNodeSlot(n);
                const sourceType: StrukturSourceType =
                  n.source_type && VALID_SOURCE_TYPES.includes(n.source_type)
                    ? n.source_type
                    : n.guru_id
                      ? 'guru'
                      : n.pengurus_id
                        ? 'pengurus_yayasan'
                        : 'manual';
                return {
                  id: String(n.id || `node-${idx + 1}`).trim(),
                  jabatan: String(n.jabatan || '').trim(),
                  nama: String(n.nama || '').trim(),
                  nip: String(n.nip || '').trim(),
                  level: ([1, 2, 3, 4].includes(Number(n.level)) ? Number(n.level) : inferNodeLevelForSlot(slotKey, 4)) as StrukturLevel,
                  slot_key: slotKey,
                  source_type: sourceType,
                  guru_id: n.guru_id ? Number(n.guru_id) : null,
                  pengurus_id: n.pengurus_id ? Number(n.pengurus_id) : null,
                };
              })
              .filter((n) => n.jabatan || n.nama)
          : cur.struktur.nodes,
      }
    : cur.struktur;

  const nextNomorSk = payload.nomor_sk_struktur !== undefined ? String(payload.nomor_sk_struktur).trim() : cur.nomor_sk_struktur;
  const nextTgl = payload.tanggal_penetapan !== undefined ? String(payload.tanggal_penetapan).trim() : cur.tanggal_penetapan;
  const nextKota = payload.kota_penetapan !== undefined ? String(payload.kota_penetapan).trim() : cur.kota_penetapan;
  const nextTtd = payload.ttd_kepala_path !== undefined ? String(payload.ttd_kepala_path).trim() : cur.ttd_kepala_path;
  const nextLogoKemenag = payload.logo_kemenag_path !== undefined ? String(payload.logo_kemenag_path).trim() : cur.logo_kemenag_path;
  const nextDenahImg = payload.denah_image_path !== undefined ? String(payload.denah_image_path).trim() : cur.denah_image_path;

  const nextDenah: DenahLokasiData = payload.denah
    ? {
        judul_denah: String(payload.denah.judul_denah || cur.denah.judul_denah).trim(),
        alamat_ringkas: String(payload.denah.alamat_ringkas || cur.denah.alamat_ringkas).trim(),
        koordinat: String(payload.denah.koordinat || cur.denah.koordinat).trim(),
        akses_jalan: String(payload.denah.akses_jalan || cur.denah.akses_jalan).trim(),
        arah_utara: String(payload.denah.arah_utara || cur.denah.arah_utara).trim(),
        batas_utara: String(payload.denah.batas_utara || cur.denah.batas_utara).trim(),
        batas_timur: String(payload.denah.batas_timur || cur.denah.batas_timur).trim(),
        batas_selatan: String(payload.denah.batas_selatan || cur.denah.batas_selatan).trim(),
        batas_barat: String(payload.denah.batas_barat || cur.denah.batas_barat).trim(),
        catatan_rute: String(payload.denah.catatan_rute || cur.denah.catatan_rute).trim(),
        zonas: Array.isArray(payload.denah.zonas)
          ? payload.denah.zonas
              .map((z, idx) => ({
                id: String(z.id || `zona-${idx + 1}`).trim(),
                kode: String(z.kode || String.fromCharCode(65 + idx)).trim().slice(0, 4),
                nama: String(z.nama || '').trim(),
                fungsi: String(z.fungsi || '').trim(),
                col: Math.min(3, Math.max(1, Number(z.col) || 1)),
                row: Math.min(4, Math.max(1, Number(z.row) || 1)),
                colSpan: Math.min(3, Math.max(1, Number(z.colSpan) || 1)),
                tone: (['primary', 'emerald', 'amber', 'slate'].includes(String(z.tone)) ? z.tone : 'slate') as DenahZonaItem['tone'],
              }))
              .filter((z) => z.nama)
          : cur.denah.zonas,
      }
    : cur.denah;

  db.prepare(
    `UPDATE divisi_dokumen_profil
     SET visi = ?, misi_json = ?, tujuan_json = ?, struktur_json = ?,
         nomor_sk_struktur = ?, tanggal_penetapan = ?, kota_penetapan = ?,
         ttd_kepala_path = ?, logo_kemenag_path = ?, denah_json = ?, denah_image_path = ?,
         updated_at = datetime('now', 'localtime')
     WHERE jenjang_id = ?`
  ).run(
    nextVisi,
    JSON.stringify(nextMisi),
    JSON.stringify(nextTujuan),
    JSON.stringify(nextStruktur),
    nextNomorSk,
    nextTgl,
    nextKota,
    nextTtd,
    nextLogoKemenag,
    JSON.stringify(nextDenah),
    nextDenahImg,
    jenjangId
  );

  // IMPORTANT: profil_madrasah.nama_komite is intentionally NEVER deleted or cleared.
  return getDivisiProfilDocs(db, jenjangId, tahun);
}

export function resetDivisiProfilDocs(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026
): DivisiProfilDocsRecord {
  ensureDivisiDokumenProfilTable(db);
  db.prepare('DELETE FROM divisi_dokumen_profil WHERE jenjang_id = ?').run(jenjangId);
  return getDivisiProfilDocs(db, jenjangId, tahun);
}

// ==================== PDF HELPERS ====================

function drawInstitutionalKopOnPdf(doc: any, master: LpjMasterData): number {
  const left = 46;
  const right = doc.page.width - 46;
  const width = right - left;
  let y = 32;

  const uploadedKop = drawUploadedKopPdf(doc, master.profil?.kop_surat_path, left, right, y, 88);
  if (uploadedKop !== null) {
    return uploadedKop + 6;
  }

  const logoAbs = resolveKopImageFile(master.profil?.logo_path);
  if (logoAbs) {
    try {
      doc.image(logoAbs, left + 4, y + 2, { fit: [56, 56] });
    } catch {
      // ignore invalid image
    }
  }

  const textX = logoAbs ? left + 68 : left;
  const textW = logoAbs ? width - 68 : width;

  doc.fillColor('#0F172A').font('Times-Bold').fontSize(10.5);
  doc.text(master.kopLine1, textX, y, { width: textW, align: 'center' });
  y = doc.y + 1;

  if (master.kopLine2) {
    doc.font('Times-Bold').fontSize(13.5).text(master.kopLine2, textX, y, { width: textW, align: 'center' });
    y = doc.y + 1;
  }
  if (master.profil?.nomor_identitas) {
    const idLbl = (master.isPkbm || master.isSmk) ? 'NPSN' : 'NSM';
    doc.font('Times-Bold').fontSize(9).text(
      `${idLbl}: ${master.profil.nomor_identitas}${master.profil?.telepon ? `  |  Telp. ${master.profil.telepon}` : ''}`,
      textX,
      y,
      { width: textW, align: 'center' }
    );
    y = doc.y + 1;
  }
  doc.font('Times-Italic').fontSize(8.5).fillColor('#334155').text(master.kopAlamat, textX, y, {
    width: textW,
    align: 'center',
  });
  const lineY = Math.max(doc.y + 5, 96);
  doc.moveTo(left, lineY).lineTo(right, lineY).lineWidth(2).strokeColor('#0F172A').stroke();
  doc.moveTo(left, lineY + 3).lineTo(right, lineY + 3).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return lineY + 14;
}

function drawKepalaSignatureBlockPdf(
  doc: any,
  record: DivisiProfilDocsRecord,
  yStart: number,
  labelAtas = 'Ditetapkan di'
): void {
  const left = 46;
  const right = doc.page.width - 46;
  const width = right - left;
  const sigX = left + width * 0.54;
  const sigW = width * 0.46;

  let y = Math.min(yStart, doc.page.height - 178);
  doc.fillColor('#0F172A').font('Times-Roman').fontSize(10);
  doc.text(`${labelAtas} : ${record.kota_penetapan || 'Bandung – Tulungagung'}`, sigX, y, { width: sigW });
  y += 14;
  doc.text(`Pada tanggal : ${fmtTanggalIndo(record.tanggal_penetapan)}`, sigX, y, { width: sigW });
  y += 16;

  doc.font('Times-Bold').fontSize(10).text(record.struktur.jabatan_penandatangan, sigX, y, { width: sigW });
  y = doc.y + 4;

  const ttdAreaY = y;
  const stempelAbs = resolveKopImageFile(record.stempel_path);
  const ttdAbs = resolveKopImageFile(record.ttd_kepala_path);

  if (stempelAbs) {
    try {
      doc.save();
      doc.opacity(0.78);
      doc.image(stempelAbs, sigX + 4, ttdAreaY + 2, { fit: [64, 64] });
      doc.restore();
    } catch {
      // ignore
    }
  }
  if (ttdAbs) {
    try {
      doc.image(ttdAbs, sigX + 42, ttdAreaY + 4, { fit: [110, 56] });
    } catch {
      // ignore
    }
  }

  const nameY = ttdAreaY + 62;
  doc.fillColor('#0F172A').font('Times-Bold').fontSize(10.5).text(
    record.struktur.nama_penandatangan || '( .............................. )',
    sigX,
    nameY,
    { width: sigW, underline: true }
  );
  if (record.struktur.nip_penandatangan) {
    doc.font('Times-Roman').fontSize(9).text(`NIP/NUPTK: ${record.struktur.nip_penandatangan}`, sigX, doc.y + 2, {
      width: sigW,
      lineBreak: false,
      ellipsis: true,
    });
  }
}

function drawGreenGoldCardPdf(
  doc: any,
  x: number,
  y: number,
  w: number,
  h: number,
  headerLabel: string,
  personName: string,
  nip?: string,
  opts?: { headerH?: number; radius?: number; titleSize?: number; nameSize?: number }
): void {
  const r = opts?.radius ?? 8;
  const headerH = opts?.headerH ?? 21;
  const titleSize = opts?.titleSize ?? 8;
  const nameSize = opts?.nameSize ?? 11;

  // White card with dark forest green header clipped inside rounded rect
  doc.save();
  doc.roundedRect(x, y, w, h, r).clip();
  doc.rect(x, y, w, h).fill('#FFFFFF');
  doc.rect(x, y, w, headerH).fill('#065227');
  doc.restore();

  // Metallic gold outline
  doc.save();
  doc.roundedRect(x, y, w, h, r).lineWidth(1.9).strokeColor('#C9A227').stroke();
  doc.restore();

  // Header text
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(titleSize);
  doc.text(String(headerLabel || '-').toUpperCase(), x + 6, y + (headerH - titleSize) / 2 - 1, {
    width: w - 12,
    align: 'center',
    height: headerH - 2,
    lineBreak: false,
    ellipsis: true,
  });

  // Body person name (auto-scale slightly if long)
  const cleanName = String(personName || '').trim() || '—';
  const bodyTop = y + headerH;
  const bodyH = h - headerH;
  let fittedSize = nameSize;
  doc.font('Times-Bold').fontSize(fittedSize);
  while (fittedSize > 7.5 && doc.widthOfString(cleanName) > w - 18 && cleanName.length > 22) {
    fittedSize -= 0.5;
    doc.fontSize(fittedSize);
  }
  const hasNip = Boolean(nip && String(nip).trim());
  const textHeight = doc.heightOfString(cleanName, { width: w - 14, align: 'center' });
  const textY = bodyTop + Math.max(4, (bodyH - textHeight - (hasNip ? 9 : 0)) / 2);

  doc.fillColor('#0F172A').font('Times-Bold').fontSize(fittedSize);
  doc.text(cleanName, x + 7, textY, {
    width: w - 14,
    align: 'center',
    height: bodyH - (hasNip ? 11 : 4),
    ellipsis: true,
  });

  if (hasNip) {
    doc.fillColor('#475569').font('Helvetica').fontSize(6.8);
    doc.text(`NIP/NUPTK: ${String(nip).trim()}`, x + 6, y + h - 11, {
      width: w - 12,
      align: 'center',
      height: 9,
      lineBreak: false,
      ellipsis: true,
    });
  }
}

function drawCircularLogoBadgePdf(
  doc: any,
  cx: number,
  cy: number,
  r: number,
  imgAbs: string | null,
  fallbackLine1: string,
  fallbackLine2: string
): void {
  doc.save();
  doc.circle(cx, cy, r).fill('#FFFFFF');
  doc.restore();

  let drewImage = false;
  if (imgAbs) {
    try {
      doc.save();
      doc.circle(cx, cy, r - 2.5).clip();
      const box = (r - 5) * 2;
      doc.image(imgAbs, cx - box / 2, cy - box / 2, { fit: [box, box], align: 'center', valign: 'center' });
      doc.restore();
      drewImage = true;
    } catch {
      drewImage = false;
    }
  }

  if (!drewImage) {
    doc.fillColor('#064E26').font('Times-Bold').fontSize(9.5);
    doc.text(fallbackLine1, cx - r + 4, cy - 11, { width: (r - 4) * 2, align: 'center', lineBreak: false });
    doc.text(fallbackLine2, cx - r + 4, cy + 1, { width: (r - 4) * 2, align: 'center', lineBreak: false });
  }

  doc.save();
  doc.circle(cx, cy, r).lineWidth(2.6).strokeColor('#C9A227').stroke();
  doc.restore();
}

function renderStrukturOrganisasiPdfPage(
  doc: any,
  master: LpjMasterData,
  record: DivisiProfilDocsRecord
): void {
  const pageW = doc.page.width;   // 935.52 pt (330 mm)
  const pageH = doc.page.height;  // 612.12 pt (215.9 mm)
  const centerX = pageW / 2;
  const marginX = 44;
  const contentW = pageW - marginX * 2;
  const lineGreen = '#0B5E2A';

  // 1. Soft pale sage background
  doc.save();
  doc.rect(0, 0, pageW, pageH).fill('#EEF4EF');
  doc.restore();

  // 2. Subtle geometric mosque/arch watermark silhouette (matching reference PDF)
  doc.save();
  doc.fillColor('#D8E7DC');
  // Central dome
  doc.circle(centerX, 275, 108).fill();
  doc.rect(centerX - 108, 275, 216, 250).fill();
  // Side domes left & right
  doc.circle(centerX - 190, 345, 76).fill();
  doc.rect(centerX - 266, 345, 152, 180).fill();
  doc.circle(centerX + 190, 345, 76).fill();
  doc.rect(centerX + 114, 345, 152, 180).fill();
  // Subtle geometric line grid tint
  doc.opacity(0.35);
  doc.moveTo(0, 565).lineTo(pageW, 565).lineWidth(1).strokeColor('#B8D1BE').stroke();
  doc.restore();

  // 3. Header gold ribbon behind banner + green rounded banner + circular logos
  doc.save();
  doc.rect(0, 52, pageW, 13).fill('#D4AF37');
  doc.restore();

  const bannerX = 148;
  const bannerY = 10;
  const bannerW = pageW - bannerX * 2;
  const bannerH = 65;
  doc.save();
  doc.roundedRect(bannerX, bannerY, bannerW, bannerH, 10).fill('#065227');
  doc.roundedRect(bannerX, bannerY, bannerW, bannerH, 10).lineWidth(2.6).strokeColor('#C9A227').stroke();
  doc.restore();

  // Title & Institution Subtitle
  const mainTitle = String(record.struktur.judul_bagan || 'STRUKTUR ORGANISASI').toUpperCase();
  const subTitle = String(record.nama_madrasah || record.jenjang_nama || 'LEMBAGA PENDIDIKAN').toUpperCase();

  let titleFs = 25;
  doc.font('Times-Bold').fontSize(titleFs);
  while (titleFs > 16 && doc.widthOfString(mainTitle) > bannerW - 36) {
    titleFs -= 1;
    doc.fontSize(titleFs);
  }
  doc.fillColor('#FFFFFF').font('Times-Bold').fontSize(titleFs).text(
    mainTitle,
    bannerX + 14,
    bannerY + 10,
    { width: bannerW - 28, align: 'center', lineBreak: false }
  );

  let subFs = 14;
  doc.font('Times-Bold').fontSize(subFs);
  while (subFs > 9.5 && doc.widthOfString(subTitle) > bannerW - 36) {
    subFs -= 0.5;
    doc.fontSize(subFs);
  }
  doc.fillColor('#F2CD4A').font('Times-Bold').fontSize(subFs).text(
    subTitle,
    bannerX + 14,
    bannerY + 42,
    { width: bannerW - 28, align: 'center', lineBreak: false }
  );

  // Left circular logo (Kemenag) & Right circular logo (Lembaga)
  const kemenagAbs = resolveKopImageFile(record.logo_kemenag_path);
  const lembagaAbs = resolveKopImageFile(record.logo_path || master.profil?.logo_path);
  drawCircularLogoBadgePdf(doc, 82, 43, 33, kemenagAbs, 'LOGO', 'KEMENAG');
  drawCircularLogoBadgePdf(doc, pageW - 82, 43, 33, lembagaAbs, record.jenjang_kode || 'LOGO', 'LEMBAGA');

  // 4. Organize nodes into slots
  const buckets = buildStrukturLayoutBuckets(record.struktur.nodes);
  const direkturNode = buckets.direktur;
  const komiteNode = buckets.komite;
  const kepalaNode = buckets.kepala || {
    id: 'kepala-default',
    jabatan: record.struktur.jabatan_penandatangan || 'KEPALA SEKOLAH',
    nama: record.struktur.nama_penandatangan || '-',
    nip: record.struktur.nip_penandatangan || '',
    level: 2 as const,
    slot_key: 'kepala' as const,
  };
  const bendaharaNode = buckets.bendahara;
  const wakaNodes = buckets.wakas;
  const operatorNode = buckets.operator;

  const dewanGuru = filterDewanGuru(
    record.guru_options || [],
    record.struktur.nodes,
    record.struktur.nama_penandatangan
  );

  // 5. Draw connector lines FIRST (so cards sit cleanly on top)
  const drawLine = (x1: number, y1: number, x2: number, y2: number, lw = 2.8) => {
    doc.save();
    doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(lw).strokeColor(lineGreen).stroke();
    doc.restore();
  };

  // Coordinates (carefully budgeted inside y = 88 .. 556)
  const row1W = 280;
  const row1H = 60;
  const row1X = centerX - row1W / 2;
  const row1Y = 92;

  const row2CenterW = 270;
  const row2SideW = 238;
  const row2H = 64;
  const row2Y = 176;
  const row2MidY = row2Y + row2H / 2;
  const kepalaX = centerX - row2CenterW / 2;
  const komiteX = marginX;
  const bendaharaX = pageW - marginX - row2SideW;

  const row3Y = 270;
  const row3H = 60;
  const bus3Y = 255;

  const row4Y = 362;
  const row4TotalH = 192;
  const bus4Y = 346;

  const dewanW = 562;
  const dewanX = marginX;
  const rightColX = dewanX + dewanW + 22;
  const rightColW = pageW - marginX - rightColX;
  const opH = 74;
  const sigY = row4Y + opH + 12;
  const sigH = row4TotalH - opH - 12;

  // Vertical trunk from banner -> Direktur -> Kepala
  if (direkturNode) {
    drawLine(centerX, bannerY + bannerH, centerX, row1Y);
    drawLine(centerX, row1Y + row1H, centerX, row2Y);
  } else {
    drawLine(centerX, bannerY + bannerH, centerX, row2Y);
  }

  // Horizontal links Komite <-> Kepala <-> Bendahara
  if (komiteNode) {
    drawLine(komiteX + row2SideW, row2MidY, kepalaX, row2MidY);
  }
  if (bendaharaNode) {
    drawLine(kepalaX + row2CenterW, row2MidY, bendaharaX, row2MidY);
  }

  // Vertical trunk from Kepala down to Waka bus (and continuing to Row 4 bus!)
  drawLine(centerX, row2Y + row2H, centerX, bus4Y);

  // Row 3 Waka horizontal bus & drops
  const wakaCount = Math.max(1, wakaNodes.length);
  const wakaGap = wakaCount > 1 ? 24 : 0;
  const wakaW = wakaCount <= 4
    ? Math.floor((contentW - wakaGap * (wakaCount - 1)) / Math.max(wakaCount, 1))
    : Math.floor((contentW - 14 * (wakaCount - 1)) / wakaCount);
  const actualWakaGap = wakaCount <= 4 ? wakaGap : 14;
  const totalWakaW = wakaCount * wakaW + (wakaCount - 1) * actualWakaGap;
  const wakaStartX = centerX - totalWakaW / 2;

  if (wakaNodes.length > 0) {
    if (wakaNodes.length > 1) {
      drawLine(wakaStartX + wakaW / 2, bus3Y, wakaStartX + totalWakaW - wakaW / 2, bus3Y);
    }
    wakaNodes.forEach((_, idx) => {
      const cx = wakaStartX + idx * (wakaW + actualWakaGap) + wakaW / 2;
      drawLine(cx, bus3Y, cx, row3Y);
    });
  }

  // Row 4 horizontal bus connecting Dewan Guru & Operator
  const dewanCx = dewanX + dewanW / 2;
  const opCx = rightColX + rightColW / 2;
  drawLine(dewanCx, bus4Y, opCx, bus4Y);
  drawLine(dewanCx, bus4Y, dewanCx, row4Y);
  drawLine(opCx, bus4Y, opCx, row4Y);

  // 6. Draw Cards
  if (direkturNode) {
    drawGreenGoldCardPdf(doc, row1X, row1Y, row1W, row1H, direkturNode.jabatan, direkturNode.nama, direkturNode.nip, {
      headerH: 20,
      titleSize: 8.2,
      nameSize: 11.5,
    });
  }

  if (komiteNode) {
    drawGreenGoldCardPdf(doc, komiteX, row2Y, row2SideW, row2H, komiteNode.jabatan, komiteNode.nama, komiteNode.nip, {
      headerH: 21,
      titleSize: 7.4,
      nameSize: 10.5,
    });
  }

  drawGreenGoldCardPdf(doc, kepalaX, row2Y, row2CenterW, row2H, kepalaNode.jabatan, kepalaNode.nama, kepalaNode.nip, {
    headerH: 21,
    titleSize: 8.6,
    nameSize: 12,
  });

  if (bendaharaNode) {
    drawGreenGoldCardPdf(doc, bendaharaX, row2Y, row2SideW, row2H, bendaharaNode.jabatan, bendaharaNode.nama, bendaharaNode.nip, {
      headerH: 21,
      titleSize: 8.2,
      nameSize: 11,
    });
  }

  wakaNodes.forEach((wn, idx) => {
    const bx = wakaStartX + idx * (wakaW + actualWakaGap);
    drawGreenGoldCardPdf(doc, bx, row3Y, wakaW, row3H, wn.jabatan, wn.nama, wn.nip, {
      headerH: 20,
      titleSize: 7.5,
      nameSize: 10.2,
    });
  });

  // 7. Wide DEWAN GURU card (2 or 3 columns with green bullets)
  const dewanHeaderH = 22;
  doc.save();
  doc.roundedRect(dewanX, row4Y, dewanW, row4TotalH, 8).clip();
  doc.rect(dewanX, row4Y, dewanW, row4TotalH).fill('#FFFFFF');
  doc.rect(dewanX, row4Y, dewanW, dewanHeaderH).fill('#065227');
  doc.restore();
  doc.save();
  doc.roundedRect(dewanX, row4Y, dewanW, row4TotalH, 8).lineWidth(1.9).strokeColor('#C9A227').stroke();
  doc.restore();

  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.8);
  doc.text(`DEWAN GURU${dewanGuru.length > 0 ? ` (${dewanGuru.length})` : ''}`, dewanX + 8, row4Y + 6.5, {
    width: dewanW - 16,
    align: 'center',
    lineBreak: false,
  });

  const dewanBodyY = row4Y + dewanHeaderH + 8;
  const dewanBodyH = row4TotalH - dewanHeaderH - 16;

  if (dewanGuru.length === 0) {
    doc.fillColor('#64748B').font('Times-Italic').fontSize(9.5).text(
      'Seluruh guru aktif telah tercantum pada jabatan struktural di atas.',
      dewanX + 20,
      dewanBodyY + dewanBodyH / 2 - 8,
      { width: dewanW - 40, align: 'center' }
    );
  } else {
    const metrics = computeDewanGuruGridMetrics(dewanGuru, dewanBodyH);
    const colW = (dewanW - 36) / metrics.columns;
    const bulletR = metrics.fontSize < 7.5 ? 2.0 : 2.6;

    // Vertical green divider lines between populated columns only
    for (let c = 1; c < metrics.columns; c++) {
      if ((metrics.columnItems[c] || []).length === 0) continue;
      const divX = dewanX + 18 + c * colW;
      doc.save();
      doc.moveTo(divX, dewanBodyY + 2).lineTo(divX, row4Y + row4TotalH - 12).lineWidth(1.4).strokeColor(lineGreen).stroke();
      doc.restore();
    }

    metrics.columnItems.forEach((items, colIdx) => {
      const cx = dewanX + 18 + colIdx * colW + (colIdx > 0 ? 10 : 4);
      const textW = colW - 22;
      items.forEach((g, rowIdx) => {
        const gy = dewanBodyY + rowIdx * metrics.lineHeight;
        doc.save();
        doc.circle(cx + 3, gy + metrics.fontSize * 0.52, bulletR).fill('#0B5E2A');
        doc.restore();
        doc.fillColor('#0F172A').font('Times-Bold').fontSize(metrics.fontSize).text(
          g.nama,
          cx + 11,
          gy,
          { width: textW, height: metrics.lineHeight, ellipsis: true, lineBreak: false }
        );
      });
    });
  }

  // 8. Operator Sekolah card (right top)
  drawGreenGoldCardPdf(
    doc,
    rightColX,
    row4Y,
    rightColW,
    opH,
    operatorNode?.jabatan || 'OPERATOR SEKOLAH',
    operatorNode?.nama || '—',
    operatorNode?.nip,
    { headerH: 21, titleSize: 8.2, nameSize: 11 }
  );

  // 9. Compact Penetapan Kepala Sekolah card (right bottom)
  doc.save();
  doc.roundedRect(rightColX, sigY, rightColW, sigH, 7).fillAndStroke('#FAFCF9', '#C9A227');
  doc.restore();

  const sx = rightColX + 12;
  const sw = rightColW - 24;
  let sy = sigY + 8;

  doc.fillColor('#334155').font('Times-Roman').fontSize(7.6);
  doc.text(`Ditetapkan di : ${record.kota_penetapan || 'Bandung – Tulungagung'}`, sx, sy, { width: sw, lineBreak: false, ellipsis: true });
  sy += 10;
  doc.text(`Pada tanggal  : ${fmtTanggalIndo(record.tanggal_penetapan)}`, sx, sy, { width: sw, lineBreak: false, ellipsis: true });
  sy += 11;
  doc.fillColor('#065227').font('Times-Bold').fontSize(7.8);
  doc.text(record.struktur.jabatan_penandatangan || 'Kepala Madrasah', sx, sy, { width: sw, lineBreak: false, ellipsis: true });
  sy += 10;

  const ttdAreaY = sy;
  const stempelAbs = resolveKopImageFile(record.stempel_path);
  const ttdAbs = resolveKopImageFile(record.ttd_kepala_path);
  if (stempelAbs) {
    try {
      doc.save();
      doc.opacity(0.76);
      doc.image(stempelAbs, sx + 2, ttdAreaY - 1, { fit: [42, 42] });
      doc.restore();
    } catch {
      // ignore
    }
  }
  if (ttdAbs) {
    try {
      doc.image(ttdAbs, sx + 30, ttdAreaY, { fit: [84, 38] });
    } catch {
      // ignore
    }
  }

  const nameY = sigY + sigH - (record.struktur.nip_penandatangan ? 24 : 16);
  doc.fillColor('#0F172A').font('Times-Bold').fontSize(8.8).text(
    record.struktur.nama_penandatangan || '( ........................ )',
    sx,
    nameY,
    { width: sw, underline: true, lineBreak: false, ellipsis: true }
  );
  if (record.struktur.nip_penandatangan) {
    doc.fillColor('#475569').font('Times-Roman').fontSize(7.2).text(
      `NIP/NUPTK: ${record.struktur.nip_penandatangan}`,
      sx,
      nameY + 11,
      { width: sw, lineBreak: false, ellipsis: true }
    );
  }

  // 10. Thick green + gold bottom footer band
  doc.save();
  doc.rect(0, pageH - 42, pageW, 8).fill('#C9A227');
  doc.rect(0, pageH - 34, pageW, 34).fill('#064E26');
  doc.restore();

  doc.fillColor('#F2CD4A').font('Helvetica-Bold').fontSize(8.5).text(
    `${record.struktur.periode_jabatan}   •   Nomor SK: ${record.nomor_sk_struktur || '-'}${record.nomor_identitas ? `   •   ${(master.isPkbm || master.isSmk) ? 'NPSN' : 'NSM'}: ${record.nomor_identitas}` : ''}`,
    marginX,
    pageH - 22,
    { width: contentW, align: 'center', lineBreak: false }
  );
}

function renderVisiMisiPdfPage(
  doc: any,
  master: LpjMasterData,
  record: DivisiProfilDocsRecord
): void {
  const left = 46;
  const right = doc.page.width - 46;
  const width = right - left;

  let y = drawInstitutionalKopOnPdf(doc, master);

  doc.fillColor('#0F172A').font('Times-Bold').fontSize(13);
  doc.text(`VISI, MISI, DAN TUJUAN LEMBAGA`, left, y, { width, align: 'center' });
  y = doc.y + 3;
  doc.font('Times-Bold').fontSize(11).fillColor('#3B449B');
  doc.text(record.nama_madrasah.toUpperCase(), left, y, { width, align: 'center' });
  y = doc.y + 18;

  // VISI Card Box
  doc.font('Times-Bold').fontSize(11).fillColor('#0F172A').text('A. VISI', left, y);
  y = doc.y + 6;

  doc.font('Times-BoldItalic').fontSize(11.5);
  const visiText = `“${record.visi}”`;
  const visiH = doc.heightOfString(visiText, { width: width - 28, align: 'center' }) + 22;
  doc.save();
  doc.roundedRect(left, y, width, visiH, 4).fillAndStroke('#EEF2FF', '#3B449B');
  doc.restore();
  doc.fillColor('#1E1B4B').font('Times-BoldItalic').fontSize(11.5).text(visiText, left + 14, y + 11, {
    width: width - 28,
    align: 'center',
  });
  y += visiH + 18;

  // MISI
  doc.font('Times-Bold').fontSize(11).fillColor('#0F172A').text('B. MISI', left, y);
  y = doc.y + 6;
  doc.font('Times-Roman').fontSize(10.5).fillColor('#0F172A');
  record.misi.forEach((item, idx) => {
    const num = `${idx + 1}.`;
    const rowH = doc.heightOfString(item, { width: width - 24, align: 'justify' });
    doc.text(num, left + 4, y, { width: 18 });
    doc.text(item, left + 22, y, { width: width - 24, align: 'justify' });
    y += Math.max(16, rowH + 6);
  });
  y += 12;

  // TUJUAN
  if (record.tujuan.length > 0) {
    doc.font('Times-Bold').fontSize(11).fillColor('#0F172A').text('C. TUJUAN PENDIDIKAN', left, y);
    y = doc.y + 6;
    doc.font('Times-Roman').fontSize(10.5).fillColor('#0F172A');
    record.tujuan.forEach((item, idx) => {
      const num = `${idx + 1}.`;
      const rowH = doc.heightOfString(item, { width: width - 24, align: 'justify' });
      doc.text(num, left + 4, y, { width: 18 });
      doc.text(item, left + 22, y, { width: width - 24, align: 'justify' });
      y += Math.max(16, rowH + 6);
    });
  }

  drawKepalaSignatureBlockPdf(doc, record, Math.max(y + 24, doc.page.height - 155), 'Mengetahui / Ditetapkan di');
}

function renderDenahLokasiPdfPage(
  doc: any,
  master: LpjMasterData,
  record: DivisiProfilDocsRecord
): void {
  const left = 46;
  const right = doc.page.width - 46;
  const width = right - left;

  let y = drawInstitutionalKopOnPdf(doc, master);

  doc.fillColor('#0F172A').font('Times-Bold').fontSize(13);
  doc.text(record.denah.judul_denah || `DENAH LOKASI ${record.nama_madrasah.toUpperCase()}`, left, y, {
    width,
    align: 'center',
  });
  y = doc.y + 3;
  doc.font('Times-Roman').fontSize(9.5).fillColor('#334155');
  doc.text(`${record.denah.alamat_ringkas}  |  Koordinat: ${record.denah.koordinat}`, left, y, {
    width,
    align: 'center',
  });
  y = doc.y + 14;

  // Uploaded image OR schematic vector campus grid
  const customDenahAbs = resolveKopImageFile(record.denah_image_path);
  if (customDenahAbs) {
    try {
      const buf = fs.readFileSync(customDenahAbs);
      const ext = path.extname(customDenahAbs).toLowerCase();
      const { width: pxW, height: pxH } = getImageDimensions(buf, ext);
      const boxW = width;
      const maxH = 310;
      const scale = Math.min(boxW / pxW, maxH / pxH);
      const drawW = pxW * scale;
      const drawH = pxH * scale;
      const drawX = left + (boxW - drawW) / 2;
      doc.roundedRect(left, y, width, drawH + 12, 4).strokeColor('#CBD5E1').lineWidth(1).stroke();
      doc.image(customDenahAbs, drawX, y + 6, { width: drawW, height: drawH });
      y += drawH + 22;
    } catch {
      // fall through to vector diagram below if image read failed
    }
  }

  if (!customDenahAbs) {
    const mapH = 300;
    doc.save();
    doc.roundedRect(left, y, width, mapH, 4).fillAndStroke('#F8FAFC', '#94A3B8');
    doc.restore();

    // Compass Rose (North Up) top right inside map
    const cx = right - 26;
    const cy = y + 24;
    doc.circle(cx, cy, 14).fillAndStroke('#FFFFFF', '#3B449B');
    doc.fillColor('#3B449B').font('Helvetica-Bold').fontSize(8).text('U', cx - 5, cy - 11, { width: 10, align: 'center' });
    doc.moveTo(cx, cy - 3).lineTo(cx, cy + 9).lineWidth(1.5).strokeColor('#3B449B').stroke();
    doc.moveTo(cx - 4, cy + 2).lineTo(cx, cy - 3).lineTo(cx + 4, cy + 2).lineWidth(1.5).strokeColor('#3B449B').stroke();

    // Top road label / North boundary
    doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8).text(
      `UTARA: ${record.denah.batas_utara}`,
      left + 12,
      y + 10,
      { width: width - 64 }
    );

    // Draw Zona Grid (3 columns x 3 rows)
    const gridX = left + 16;
    const gridY = y + 32;
    const gridW = width - 32;
    const maxRow = Math.max(3, ...record.denah.zonas.map((z) => z.row));
    const colGap = 10;
    const rowGap = 10;
    const colW = (gridW - colGap * 2) / 3;
    const rowH = Math.floor((mapH - 76 - rowGap * (maxRow - 1)) / maxRow);

    const toneMap = {
      primary: { fill: '#E0E7FF', stroke: '#3B449B', badge: '#3B449B' },
      emerald: { fill: '#D1FAE5', stroke: '#047857', badge: '#047857' },
      amber: { fill: '#FEF3C7', stroke: '#B45309', badge: '#B45309' },
      slate: { fill: '#E2E8F0', stroke: '#475569', badge: '#475569' },
    };

    record.denah.zonas.forEach((z) => {
      const span = Math.min(3 - z.col + 1, Math.max(1, z.colSpan || 1));
      const bx = gridX + (z.col - 1) * (colW + colGap);
      const by = gridY + (z.row - 1) * (rowH + rowGap);
      const bw = span * colW + (span - 1) * colGap;
      const bh = rowH;
      const t = toneMap[z.tone] || toneMap.slate;

      doc.save();
      doc.roundedRect(bx, by, bw, bh, 4).fillAndStroke(t.fill, t.stroke);
      doc.restore();

      doc.save();
      doc.roundedRect(bx + 6, by + 6, 18, 15, 2).fill(t.badge);
      doc.restore();
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(z.kode, bx + 6, by + 10, {
        width: 18,
        align: 'center',
      });

      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(z.nama, bx + 28, by + 7, {
        width: bw - 34,
        height: 22,
        ellipsis: true,
      });
      if (z.fungsi) {
        doc.fillColor('#334155').font('Helvetica').fontSize(7.5).text(z.fungsi, bx + 8, by + 29, {
          width: bw - 16,
          height: bh - 33,
          ellipsis: true,
        });
      }
    });

    // South access road strip
    const roadY = y + mapH - 30;
    doc.save();
    doc.rect(left + 1, roadY, width - 2, 29).fill('#334155');
    doc.restore();
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5).text(
      `AKSES JALAN UTAMA: ${record.denah.akses_jalan}`,
      left + 10,
      roadY + 10,
      { width: width - 20, align: 'center' }
    );

    y += mapH + 14;
  }

  // Batas Wilayah Box
  doc.fillColor('#0F172A').font('Times-Bold').fontSize(10).text('Keterangan Batas Wilayah & Akses Lokasi:', left, y);
  y = doc.y + 5;
  const colHalf = width / 2 - 6;
  doc.font('Times-Roman').fontSize(9.5).fillColor('#1E293B');
  doc.text(`• Sebelah Utara   : ${record.denah.batas_utara}`, left, y, { width: colHalf });
  doc.text(`• Sebelah Timur   : ${record.denah.batas_timur}`, left + colHalf + 12, y, { width: colHalf });
  y = Math.max(doc.y, y + 14) + 3;
  doc.text(`• Sebelah Selatan : ${record.denah.batas_selatan}`, left, y, { width: colHalf });
  doc.text(`• Sebelah Barat   : ${record.denah.batas_barat}`, left + colHalf + 12, y, { width: colHalf });
  y = Math.max(doc.y, y + 14) + 8;

  if (record.denah.catatan_rute) {
    doc.font('Times-Italic').fontSize(9).fillColor('#334155').text(`Catatan Akses: ${record.denah.catatan_rute}`, left, y, {
      width,
    });
    y = doc.y + 10;
  }

  drawKepalaSignatureBlockPdf(doc, record, Math.max(y + 12, doc.page.height - 155), 'Disahkan di');
}

export async function generateDivisiProfilPdf(
  db: Database.Database,
  jenjangId: number,
  bagian: DivisiDokumenBagian = 'all',
  tahun = 2026
): Promise<Buffer> {
  const master = buildLpjMasterData(db, jenjangId, tahun);
  const record = getDivisiProfilDocs(db, jenjangId, tahun);

  const isStrukturFirst = bagian === 'struktur' || bagian === 'all';
  return await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: isStrukturFirst ? F4_LANDSCAPE_PT : F4_LPJ_PORTRAIT,
      margins: isStrukturFirst
        ? { top: 0, bottom: 0, left: 0, right: 0 }
        : { top: 32, bottom: 32, left: 46, right: 46 },
      info: {
        Title: `Profil Resmi ${record.nama_madrasah}`,
        Author: record.struktur.nama_penandatangan,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (bagian === 'struktur') {
      renderStrukturOrganisasiPdfPage(doc, master, record);
    } else if (bagian === 'visimisi') {
      renderVisiMisiPdfPage(doc, master, record);
    } else if (bagian === 'denah') {
      renderDenahLokasiPdfPage(doc, master, record);
    } else {
      renderStrukturOrganisasiPdfPage(doc, master, record);
      doc.addPage({ size: F4_LPJ_PORTRAIT, margins: { top: 32, bottom: 32, left: 46, right: 46 } });
      renderVisiMisiPdfPage(doc, master, record);
      doc.addPage({ size: F4_LPJ_PORTRAIT, margins: { top: 32, bottom: 32, left: 46, right: 46 } });
      renderDenahLokasiPdfPage(doc, master, record);
    }

    doc.end();
  });
}

// ==================== WORD (.DOCX) GENERATOR ====================

function buildWordKopNodes(master: LpjMasterData): any[] {
  const font = 'Times New Roman';
  const uploaded = makeUploadedKopWordNode(master.profil?.kop_surat_path, 630, 125);
  if (uploaded) {
    return [...uploaded, new Paragraph({ spacing: { before: 80, after: 40 }, children: [] })];
  }

  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };
  const kopBottomBorder = {
    ...noBorder,
    bottom: { style: BorderStyle.THICK_THIN_SMALL_GAP, size: 18, color: '000000' },
  };

  let logoPara = new Paragraph({ children: [] });
  const logoAbs = resolveKopImageFile(master.profil?.logo_path);
  if (logoAbs) {
    try {
      const ext = path.extname(logoAbs).toLowerCase();
      logoPara = new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new ImageRun({
            type: ext === '.png' ? 'png' : 'jpg',
            data: fs.readFileSync(logoAbs),
            transformation: { width: 64, height: 64 },
          }),
        ],
      });
    } catch {
      // ignore
    }
  }

  const textParas: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 10, after: 20 },
      children: [new TextRun({ text: master.kopLine1, bold: true, size: 22, font, color: '000000' })],
    }),
  ];
  if (master.kopLine2) {
    textParas.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 20 },
        children: [new TextRun({ text: master.kopLine2, bold: true, size: 28, font, color: '000000' })],
      })
    );
  }
  if (master.profil?.nomor_identitas) {
    textParas.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 20 },
        children: [
          new TextRun({
            text: `${(master.isPkbm || master.isSmk) ? 'NPSN' : 'NSM'}: ${master.profil.nomor_identitas}${master.profil?.telepon ? `  |  Telp. ${master.profil.telepon}` : ''}`,
            bold: true,
            size: 18,
            font,
            color: '000000',
          }),
        ],
      })
    );
  }
  textParas.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 10, after: 40 },
      children: [new TextRun({ text: master.kopAlamat, italics: true, size: 17, font, color: '334155' })],
    })
  );

  return [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: kopBottomBorder, width: { size: 16, type: WidthType.PERCENTAGE }, children: [logoPara] }),
            new TableCell({ borders: kopBottomBorder, width: { size: 84, type: WidthType.PERCENTAGE }, children: textParas }),
          ],
        }),
      ],
    }),
    new Paragraph({ spacing: { before: 120, after: 60 }, children: [] }),
  ];
}

function buildWordSignatureTable(record: DivisiProfilDocsRecord, labelAtas = 'Ditetapkan di'): Table {
  const font = 'Times New Roman';
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const ttdImgRuns: ImageRun[] = [];
  const stempelAbs = resolveKopImageFile(record.stempel_path);
  const ttdAbs = resolveKopImageFile(record.ttd_kepala_path);

  if (stempelAbs) {
    try {
      ttdImgRuns.push(
        new ImageRun({
          type: path.extname(stempelAbs).toLowerCase() === '.png' ? 'png' : 'jpg',
          data: fs.readFileSync(stempelAbs),
          transformation: { width: 58, height: 58 },
        })
      );
    } catch {
      // ignore
    }
  }
  if (ttdAbs) {
    try {
      ttdImgRuns.push(
        new ImageRun({
          type: path.extname(ttdAbs).toLowerCase() === '.png' ? 'png' : 'jpg',
          data: fs.readFileSync(ttdAbs),
          transformation: { width: 108, height: 54 },
        })
      );
    } catch {
      // ignore
    }
  }

  const rightParas: Paragraph[] = [
    new Paragraph({
      spacing: { before: 40, after: 20 },
      children: [new TextRun({ text: `${labelAtas} : ${record.kota_penetapan || 'Bandung – Tulungagung'}`, size: 20, font })],
    }),
    new Paragraph({
      spacing: { before: 0, after: 60 },
      children: [new TextRun({ text: `Pada tanggal : ${fmtTanggalIndo(record.tanggal_penetapan)}`, size: 20, font })],
    }),
    new Paragraph({
      spacing: { before: 20, after: 40 },
      children: [new TextRun({ text: record.struktur.jabatan_penandatangan, bold: true, size: 20, font })],
    }),
    ttdImgRuns.length > 0
      ? new Paragraph({ spacing: { before: 40, after: 40 }, children: ttdImgRuns })
      : new Paragraph({ spacing: { before: 260, after: 260 }, children: [] }),
    new Paragraph({
      spacing: { before: 40, after: 20 },
      children: [
        new TextRun({
          text: record.struktur.nama_penandatangan || '( .............................. )',
          bold: true,
          underline: { type: UnderlineType.SINGLE },
          size: 21,
          font,
        }),
      ],
    }),
  ];

  if (record.struktur.nip_penandatangan) {
    rightParas.push(
      new Paragraph({
        spacing: { before: 0, after: 20 },
        children: [new TextRun({ text: `NIP/NUPTK: ${record.struktur.nip_penandatangan}`, size: 18, font })],
      })
    );
  }

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({ borders: noBorder, width: { size: 52, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
          new TableCell({ borders: noBorder, width: { size: 48, type: WidthType.PERCENTAGE }, children: rightParas }),
        ],
      }),
    ],
  });
}

function buildStrukturWordNodes(master: LpjMasterData, record: DivisiProfilDocsRecord): any[] {
  const font = 'Times New Roman';
  const goldBorder = {
    top: { style: BorderStyle.SINGLE, size: 12, color: 'C9A227' },
    bottom: { style: BorderStyle.SINGLE, size: 12, color: 'C9A227' },
    left: { style: BorderStyle.SINGLE, size: 12, color: 'C9A227' },
    right: { style: BorderStyle.SINGLE, size: 12, color: 'C9A227' },
  };
  const softBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: 'C9A227' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: 'C9A227' },
    left: { style: BorderStyle.SINGLE, size: 6, color: 'C9A227' },
    right: { style: BorderStyle.SINGLE, size: 6, color: 'C9A227' },
  };
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const makeLogoCell = (imgPath: string | undefined, fallback: string) => {
    const abs = resolveKopImageFile(imgPath);
    if (abs) {
      try {
        return new TableCell({
          borders: noBorder,
          width: { size: 12, type: WidthType.PERCENTAGE },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new ImageRun({
                  type: path.extname(abs).toLowerCase() === '.png' ? 'png' : 'jpg',
                  data: fs.readFileSync(abs),
                  transformation: { width: 58, height: 58 },
                }),
              ],
            }),
          ],
        });
      } catch {
        // fallback below
      }
    }
    return new TableCell({
      borders: softBorder,
      shading: { type: ShadingType.CLEAR, fill: 'FFFFFF' },
      width: { size: 12, type: WidthType.PERCENTAGE },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: fallback, bold: true, size: 16, font, color: '064E26' })],
        }),
      ],
    });
  };

  const bannerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          makeLogoCell(record.logo_kemenag_path, 'LOGO KEMENAG'),
          new TableCell({
            borders: goldBorder,
            shading: { type: ShadingType.CLEAR, fill: '065227' },
            width: { size: 76, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 60, after: 20 },
                children: [
                  new TextRun({
                    text: (record.struktur.judul_bagan || 'STRUKTUR ORGANISASI').toUpperCase(),
                    bold: true,
                    size: 32,
                    font,
                    color: 'FFFFFF',
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 60 },
                children: [
                  new TextRun({
                    text: (record.nama_madrasah || '').toUpperCase(),
                    bold: true,
                    size: 22,
                    font,
                    color: 'F2CD4A',
                  }),
                ],
              }),
            ],
          }),
          makeLogoCell(record.logo_path || master.profil?.logo_path, record.jenjang_kode || 'LOGO'),
        ],
      }),
    ],
  });

  const makeSlotCard = (title: string, nama: string, nip?: string, pct?: number) =>
    new TableCell({
      borders: softBorder,
      shading: { type: ShadingType.CLEAR, fill: 'FFFFFF' },
      ...(pct ? { width: { size: pct, type: WidthType.PERCENTAGE } } : {}),
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          shading: { type: ShadingType.CLEAR, fill: '065227' },
          spacing: { before: 40, after: 40 },
          children: [new TextRun({ text: title.toUpperCase(), bold: true, size: 15, font, color: 'FFFFFF' })],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: nip ? 20 : 60 },
          children: [new TextRun({ text: nama || '—', bold: true, size: 18, font, color: '0F172A' })],
        }),
        ...(nip
          ? [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 40 },
                children: [new TextRun({ text: `NIP/NUPTK: ${nip}`, size: 13, font, color: '475569' })],
              }),
            ]
          : []),
      ],
    });

  const buckets = buildStrukturLayoutBuckets(record.struktur.nodes);
  const dewanGuru = filterDewanGuru(
    record.guru_options || [],
    record.struktur.nodes,
    record.struktur.nama_penandatangan
  );
  const half = Math.ceil(dewanGuru.length / 2);
  const col1 = dewanGuru.slice(0, half);
  const col2 = dewanGuru.slice(half);

  const nodes: any[] = [
    bannerTable,
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 60, after: 80 },
      children: [
        new TextRun({
          text: `${record.struktur.periode_jabatan}  |  Nomor SK: ${record.nomor_sk_struktur || '-'}`,
          size: 16,
          font,
          color: '064E26',
          bold: true,
        }),
      ],
    }),
  ];

  // Row 1: Direktur
  if (buckets.direktur) {
    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({ borders: noBorder, width: { size: 30, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
              makeSlotCard(buckets.direktur.jabatan, buckets.direktur.nama, buckets.direktur.nip, 40),
              new TableCell({ borders: noBorder, width: { size: 30, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 60, after: 40 }, children: [] })
    );
  }

  // Row 2: Komite | Kepala | Bendahara
  nodes.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            buckets.komite
              ? makeSlotCard(buckets.komite.jabatan, buckets.komite.nama, buckets.komite.nip, 31)
              : new TableCell({ borders: noBorder, width: { size: 31, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            makeSlotCard(
              buckets.kepala?.jabatan || record.struktur.jabatan_penandatangan,
              buckets.kepala?.nama || record.struktur.nama_penandatangan,
              buckets.kepala?.nip || record.struktur.nip_penandatangan,
              32
            ),
            new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            buckets.bendahara
              ? makeSlotCard(buckets.bendahara.jabatan, buckets.bendahara.nama, buckets.bendahara.nip, 31)
              : new TableCell({ borders: noBorder, width: { size: 31, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
          ],
        }),
      ],
    }),
    new Paragraph({ spacing: { before: 60, after: 40 }, children: [] })
  );

  // Row 3: Waka row
  if (buckets.wakas.length > 0) {
    const wPct = Math.floor(100 / buckets.wakas.length);
    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: buckets.wakas.map((w) => makeSlotCard(w.jabatan, w.nama, w.nip, wPct)),
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 60, after: 40 }, children: [] })
    );
  }

  // Row 4: Dewan Guru (2 columns) + Operator Sekolah
  const makeGuruParas = (list: StrukturGuruOption[]) =>
    list.length > 0
      ? list.map(
          (g) =>
            new Paragraph({
              spacing: { before: 15, after: 15 },
              children: [
                new TextRun({ text: '● ', bold: true, size: 15, color: '0B5E2A', font }),
                new TextRun({ text: g.nama, bold: true, size: 16, font, color: '0F172A' }),
              ],
            })
        )
      : [new Paragraph({ children: [new TextRun({ text: '-', size: 16, font })] })];

  nodes.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: softBorder,
              width: { size: 66, type: WidthType.PERCENTAGE },
              columnSpan: 2,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  shading: { type: ShadingType.CLEAR, fill: '065227' },
                  spacing: { before: 40, after: 40 },
                  children: [
                    new TextRun({
                      text: `DEWAN GURU (${dewanGuru.length})`,
                      bold: true,
                      size: 16,
                      font,
                      color: 'FFFFFF',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({ borders: noBorder, width: { size: 2, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            makeSlotCard(
              buckets.operator?.jabatan || 'OPERATOR SEKOLAH',
              buckets.operator?.nama || '—',
              buckets.operator?.nip,
              32
            ),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({
              borders: softBorder,
              width: { size: 33, type: WidthType.PERCENTAGE },
              children: makeGuruParas(col1),
            }),
            new TableCell({
              borders: softBorder,
              width: { size: 33, type: WidthType.PERCENTAGE },
              children: makeGuruParas(col2),
            }),
            new TableCell({ borders: noBorder, width: { size: 2, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            new TableCell({
              borders: softBorder,
              width: { size: 32, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  spacing: { before: 20, after: 10 },
                  children: [new TextRun({ text: `Ditetapkan di : ${record.kota_penetapan || '-'}`, size: 15, font })],
                }),
                new Paragraph({
                  spacing: { before: 0, after: 20 },
                  children: [new TextRun({ text: `Pada tanggal : ${fmtTanggalIndo(record.tanggal_penetapan)}`, size: 15, font })],
                }),
                new Paragraph({
                  spacing: { before: 10, after: 60 },
                  children: [new TextRun({ text: record.struktur.jabatan_penandatangan, bold: true, size: 15, font, color: '065227' })],
                }),
                new Paragraph({
                  spacing: { before: 60, after: 10 },
                  children: [
                    new TextRun({
                      text: record.struktur.nama_penandatangan || '( ........................ )',
                      bold: true,
                      underline: { type: UnderlineType.SINGLE },
                      size: 16,
                      font,
                    }),
                  ],
                }),
                ...(record.struktur.nip_penandatangan
                  ? [
                      new Paragraph({
                        children: [new TextRun({ text: `NIP/NUPTK: ${record.struktur.nip_penandatangan}`, size: 14, font, color: '475569' })],
                      }),
                    ]
                  : []),
              ],
            }),
          ],
        }),
      ],
    })
  );

  return nodes;
}

function buildVisiMisiWordNodes(master: LpjMasterData, record: DivisiProfilDocsRecord): any[] {
  const font = 'Times New Roman';
  const nodes: any[] = [
    ...buildWordKopNodes(master),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 20 },
      children: [new TextRun({ text: 'VISI, MISI, DAN TUJUAN LEMBAGA', bold: true, size: 26, font })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 140 },
      children: [new TextRun({ text: record.nama_madrasah.toUpperCase(), bold: true, size: 22, font, color: '3B449B' })],
    }),
    new Paragraph({
      spacing: { before: 80, after: 40 },
      children: [new TextRun({ text: 'A. VISI', bold: true, size: 22, font })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 120 },
      children: [new TextRun({ text: `“${record.visi}”`, bold: true, italics: true, size: 22, font, color: '1E1B4B' })],
    }),
    new Paragraph({
      spacing: { before: 60, after: 40 },
      children: [new TextRun({ text: 'B. MISI', bold: true, size: 22, font })],
    }),
    ...record.misi.map(
      (m, idx) =>
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 20, after: 50 },
          children: [new TextRun({ text: `${idx + 1}. ${m}`, size: 20, font })],
        })
    ),
  ];

  if (record.tujuan.length > 0) {
    nodes.push(
      new Paragraph({
        spacing: { before: 100, after: 40 },
        children: [new TextRun({ text: 'C. TUJUAN PENDIDIKAN', bold: true, size: 22, font })],
      }),
      ...record.tujuan.map(
        (t, idx) =>
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: { before: 20, after: 50 },
            children: [new TextRun({ text: `${idx + 1}. ${t}`, size: 20, font })],
          })
      )
    );
  }

  nodes.push(
    new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }),
    buildWordSignatureTable(record, 'Mengetahui / Ditetapkan di')
  );
  return nodes;
}

function buildDenahWordNodes(master: LpjMasterData, record: DivisiProfilDocsRecord): any[] {
  const font = 'Times New Roman';
  const boxBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
    left: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
    right: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' },
  };
  const nodes: any[] = [
    ...buildWordKopNodes(master),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 20 },
      children: [new TextRun({ text: record.denah.judul_denah, bold: true, size: 26, font })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 120 },
      children: [new TextRun({ text: `${record.denah.alamat_ringkas}  |  Koordinat: ${record.denah.koordinat}`, size: 19, font, color: '334155' })],
    }),
  ];

  const denahImgAbs = resolveKopImageFile(record.denah_image_path);
  if (denahImgAbs) {
    try {
      const buf = fs.readFileSync(denahImgAbs);
      const ext = path.extname(denahImgAbs).toLowerCase();
      const { width: pxW, height: pxH } = getImageDimensions(buf, ext);
      const scale = Math.min(560 / pxW, 320 / pxH);
      nodes.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 120 },
          children: [
            new ImageRun({
              type: ext === '.png' ? 'png' : 'jpg',
              data: buf,
              transformation: {
                width: Math.max(160, Math.round(pxW * scale)),
                height: Math.max(100, Math.round(pxH * scale)),
              },
            }),
          ],
        })
      );
    } catch {
      // ignore
    }
  }

  nodes.push(
    new Paragraph({
      spacing: { before: 60, after: 40 },
      children: [new TextRun({ text: 'Tata Ruang & Zona Bangunan Kompleks:', bold: true, size: 21, font })],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: boxBorder,
              shading: { type: ShadingType.CLEAR, fill: '3B449B' },
              width: { size: 12, type: WidthType.PERCENTAGE },
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Kode', bold: true, size: 19, color: 'FFFFFF', font })] })],
            }),
            new TableCell({
              borders: boxBorder,
              shading: { type: ShadingType.CLEAR, fill: '3B449B' },
              width: { size: 44, type: WidthType.PERCENTAGE },
              children: [new Paragraph({ children: [new TextRun({ text: 'Nama Gedung / Ruangan', bold: true, size: 19, color: 'FFFFFF', font })] })],
            }),
            new TableCell({
              borders: boxBorder,
              shading: { type: ShadingType.CLEAR, fill: '3B449B' },
              width: { size: 44, type: WidthType.PERCENTAGE },
              children: [new Paragraph({ children: [new TextRun({ text: 'Fungsi & Peruntukan', bold: true, size: 19, color: 'FFFFFF', font })] })],
            }),
          ],
        }),
        ...record.denah.zonas.map(
          (z, idx) =>
            new TableRow({
              children: [
                new TableCell({
                  borders: boxBorder,
                  shading: { type: ShadingType.CLEAR, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFC' },
                  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: z.kode, bold: true, size: 19, font })] })],
                }),
                new TableCell({
                  borders: boxBorder,
                  shading: { type: ShadingType.CLEAR, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFC' },
                  children: [new Paragraph({ children: [new TextRun({ text: z.nama, bold: true, size: 19, font })] })],
                }),
                new TableCell({
                  borders: boxBorder,
                  shading: { type: ShadingType.CLEAR, fill: idx % 2 === 0 ? 'FFFFFF' : 'F8FAFC' },
                  children: [new Paragraph({ children: [new TextRun({ text: z.fungsi || '-', size: 19, font })] })],
                }),
              ],
            })
        ),
      ],
    }),
    new Paragraph({
      spacing: { before: 100, after: 30 },
      children: [new TextRun({ text: 'Batas Wilayah & Akses Lokasi:', bold: true, size: 21, font })],
    }),
    new Paragraph({ spacing: { before: 10, after: 20 }, children: [new TextRun({ text: `• Akses Jalan Utama : ${record.denah.akses_jalan}`, size: 19, font })] }),
    new Paragraph({ spacing: { before: 10, after: 20 }, children: [new TextRun({ text: `• Sebelah Utara     : ${record.denah.batas_utara}`, size: 19, font })] }),
    new Paragraph({ spacing: { before: 10, after: 20 }, children: [new TextRun({ text: `• Sebelah Timur     : ${record.denah.batas_timur}`, size: 19, font })] }),
    new Paragraph({ spacing: { before: 10, after: 20 }, children: [new TextRun({ text: `• Sebelah Selatan   : ${record.denah.batas_selatan}`, size: 19, font })] }),
    new Paragraph({ spacing: { before: 10, after: 30 }, children: [new TextRun({ text: `• Sebelah Barat     : ${record.denah.batas_barat}`, size: 19, font })] }),
    ...(record.denah.catatan_rute
      ? [new Paragraph({ spacing: { before: 20, after: 60 }, children: [new TextRun({ text: `Catatan: ${record.denah.catatan_rute}`, italics: true, size: 18, font })] })]
      : []),
    buildWordSignatureTable(record, 'Disahkan di')
  );

  return nodes;
}

export async function generateDivisiProfilWordDocx(
  db: Database.Database,
  jenjangId: number,
  bagian: DivisiDokumenBagian = 'all',
  tahun = 2026
): Promise<Buffer> {
  const master = buildLpjMasterData(db, jenjangId, tahun);
  const record = getDivisiProfilDocs(db, jenjangId, tahun);

  const portraitPageSize = {
    width: convertMillimetersToTwip(215.9),
    height: convertMillimetersToTwip(330),
  };
  const landscapePageSize = {
    width: convertMillimetersToTwip(215.9),
    height: convertMillimetersToTwip(330),
    orientation: PageOrientation.LANDSCAPE,
  };
  const pageMargin = {
    top: convertMillimetersToTwip(12),
    bottom: convertMillimetersToTwip(12),
    left: convertMillimetersToTwip(16),
    right: convertMillimetersToTwip(16),
  };
  const landscapeMargin = {
    top: convertMillimetersToTwip(9),
    bottom: convertMillimetersToTwip(9),
    left: convertMillimetersToTwip(12),
    right: convertMillimetersToTwip(12),
  };

  const sections: any[] = [];
  if (bagian === 'struktur' || bagian === 'all') {
    sections.push({
      properties: { page: { size: landscapePageSize, margin: landscapeMargin } },
      children: buildStrukturWordNodes(master, record),
    });
  }
  if (bagian === 'visimisi' || bagian === 'all') {
    sections.push({
      properties: { page: { size: portraitPageSize, margin: pageMargin } },
      children: buildVisiMisiWordNodes(master, record),
    });
  }
  if (bagian === 'denah' || bagian === 'all') {
    sections.push({
      properties: { page: { size: portraitPageSize, margin: pageMargin } },
      children: buildDenahWordNodes(master, record),
    });
  }

  const doc = new Document({
    creator: record.nama_madrasah,
    title: `Profil Lembaga ${record.nama_madrasah}`,
    sections,
  });

  return await Packer.toBuffer(doc);
}
