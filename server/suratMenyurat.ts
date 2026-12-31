import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type express from 'express';
import multer from 'multer';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import ExcelJS from 'exceljs';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { getDb, logAudit, STORAGE_DIR } from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import {
  drawUploadedKopPdf,
  makeUploadedKopWordNode,
  resolveKopImageFile,
} from './kopHelper.ts';
import type { UserRole } from '../src/types.ts';

// F4 / Folio paper size: 215 mm x 330 mm
export const F4_PDF_WIDTH_PT = 609.45; // 215 / 25.4 * 72
export const F4_PDF_HEIGHT_PT = 935.43; // 330 / 25.4 * 72
export const F4_DOCX_WIDTH_TWIPS = 12189; // 215 / 25.4 * 1440
export const F4_DOCX_HEIGHT_TWIPS = 18709; // 330 / 25.4 * 1440

const WRITE_SURAT_ROLES: UserRole[] = [
  'SUPER_ADMIN_YAYASAN',
  'ADMIN',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
];

const ROMAN_MONTHS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII',
];

const INDO_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export type SuratArah = 'MASUK' | 'KELUAR' | 'SK' | 'KETERANGAN';
export type SuratStatusTtd = 'DRAFT' | 'MENUNGGU_TTD' | 'DISETUJUI' | 'ARSIP';
export type SuratSifat = 'BIASA' | 'PENTING' | 'SEGERA' | 'RAHASIA';

const ALLOWED_ARAH = new Set<string>(['MASUK', 'KELUAR', 'SK', 'KETERANGAN']);
const ALLOWED_STATUS_TTD = new Set<string>(['DRAFT', 'MENUNGGU_TTD', 'DISETUJUI', 'ARSIP']);
const ALLOWED_SIFAT = new Set<string>(['BIASA', 'PENTING', 'SEGERA', 'RAHASIA']);
const ALLOWED_DISPOSISI_STATUS = new Set<string>(['BELUM', 'PROSES', 'SELESAI']);
const ALLOWED_UPLOAD_EXTS = new Set<string>(['.pdf', '.png', '.jpg', '.jpeg']);

function safeText(v: unknown, maxLen = 500): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function safeBody(v: unknown, maxLen = 30000): string {
  return String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toRomanMonth(month1to12: number): string {
  const m = Math.max(1, Math.min(12, Math.trunc(month1to12)));
  return ROMAN_MONTHS[m - 1] || 'I';
}

export function formatTanggalSuratIndo(iso?: string | null): string {
  if (!iso) {
    const now = new Date();
    return `${now.getDate()} ${INDO_MONTHS[now.getMonth()]} ${now.getFullYear()}`;
  }
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  const year = m[1];
  const monthIdx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
  const day = parseInt(m[3], 10);
  return `${day} ${INDO_MONTHS[monthIdx]} ${year}`;
}

export function parseYearMonth(iso?: string | null): { tahun: number; bulan: number } {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const tahun = Number(m[1]);
    const bulan = Math.max(1, Math.min(12, Number(m[2])));
    if (tahun >= 2000 && tahun <= 2100) return { tahun, bulan };
  }
  const now = new Date();
  return { tahun: now.getFullYear(), bulan: now.getMonth() + 1 };
}

export function getDefaultUnitSuratCode(jenjangKode?: string | null): string {
  const k = String(jenjangKode || '').trim().toUpperCase();
  const map: Record<string, string> = {
    MTS: 'YPB.MTS.MH',
    MA: 'YPB.MA.U',
    SMK: 'YPB.SMK.B',
    PKBM: 'YPB.PKBM.MU',
    ULA: 'YPB.MDT.ULA',
    WST: 'YPB.MDT.WST',
    PONPES: 'YPB.PP.MU',
  };
  return map[k] || `YPB.${k || 'UNIT'}`;
}

export function formatNomorSurat(params: {
  nomorUrut: number;
  kodeUnit: string;
  kodeKlasifikasi: string;
  bulan: number;
  tahun: number;
  formatTemplate?: string;
}): string {
  const no3 = String(Math.max(1, Math.trunc(params.nomorUrut))).padStart(3, '0');
  const kodeUnit = String(params.kodeUnit || 'YPB.UNIT').trim().replace(/\s+/g, '');
  const kodeJenis = String(params.kodeKlasifikasi || 'LN').trim().replace(/\s+/g, '');
  const romawi = toRomanMonth(params.bulan);
  const tahun = String(Math.trunc(params.tahun));
  const tpl = String(params.formatTemplate || '{NO}/{KODE_UNIT}/{KODE_JENIS}/{ROMAWI}/{TAHUN}').trim();

  return tpl
    .replace(/\{NO(?::\d+)?\}/gi, no3)
    .replace(/\{KODE_UNIT\}/gi, kodeUnit)
    .replace(/\{KODE_JENIS\}/gi, kodeJenis)
    .replace(/\{ROMAWI\}/gi, romawi)
    .replace(/\{BULAN\}/gi, String(Math.max(1, Math.min(12, params.bulan))).padStart(2, '0'))
    .replace(/\{TAHUN\}/gi, tahun);
}

function generateVerificationCode(): string {
  return `SV${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

function formatRombelLabelLocal(tingkat?: string | null, namaKelas?: string | null, kode?: string | null): string {
  const t = String(tingkat || '').trim();
  const n = String(namaKelas || '').trim();
  const k = String(kode || '').toUpperCase();
  if (k === 'PONPES') {
    if (!t) return n;
    if (!n) return t;
    if (n.toLowerCase().startsWith(t.toLowerCase())) return n;
    return `${t} ${n}`.trim();
  }
  return [t, n].filter(Boolean).join(' ');
}

function getBaseUrlFromReq(req: express.Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function ensureSuratSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS surat_pengaturan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL UNIQUE,
      kode_unit TEXT NOT NULL,
      format_nomor TEXT NOT NULL DEFAULT '{NO}/{KODE_UNIT}/{KODE_JENIS}/{ROMAWI}/{TAHUN}',
      mode_penomoran TEXT NOT NULL DEFAULT 'PER_JENJANG_TAHUN' CHECK(mode_penomoran IN ('PER_JENJANG_TAHUN', 'PER_JENIS')),
      aktif_qr INTEGER NOT NULL DEFAULT 1,
      gunakan_stempel INTEGER NOT NULL DEFAULT 1,
      kota_surat TEXT DEFAULT 'Suruhan Lor',
      jabatan_penandatangan TEXT DEFAULT 'Kepala Madrasah',
      nama_penandatangan TEXT DEFAULT '',
      nip_penandatangan TEXT DEFAULT '',
      catatan_kaki TEXT DEFAULT 'Dokumen ini diterbitkan secara resmi dan dapat diverifikasi melalui QR Code.',
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (jenjang_id) REFERENCES jenjang(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS surat_klasifikasi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL,
      kode TEXT NOT NULL,
      nama TEXT NOT NULL,
      kelompok TEXT NOT NULL DEFAULT 'KELUAR',
      urutan INTEGER NOT NULL DEFAULT 10,
      aktif INTEGER NOT NULL DEFAULT 1,
      UNIQUE(jenjang_id, kode),
      FOREIGN KEY (jenjang_id) REFERENCES jenjang(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS surat_template (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL,
      kode_template TEXT NOT NULL,
      nama TEXT NOT NULL,
      jenis_target TEXT NOT NULL CHECK(jenis_target IN ('KELUAR', 'KETERANGAN', 'SK')),
      kode_klasifikasi TEXT NOT NULL DEFAULT 'SK',
      perihal_default TEXT DEFAULT '',
      isi_template TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      aktif INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, kode_template),
      FOREIGN KEY (jenjang_id) REFERENCES jenjang(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS surat_transaksi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL,
      arah TEXT NOT NULL CHECK(arah IN ('MASUK', 'KELUAR', 'SK', 'KETERANGAN')),
      tahun_masehi INTEGER NOT NULL,
      bulan_masehi INTEGER NOT NULL,
      nomor_urut INTEGER DEFAULT 0,
      nomor_surat TEXT NOT NULL,
      kode_klasifikasi TEXT NOT NULL DEFAULT 'LN',
      tanggal_surat TEXT NOT NULL,
      tanggal_diterima TEXT DEFAULT '',
      asal_tujuan TEXT NOT NULL DEFAULT '',
      perihal TEXT NOT NULL,
      ringkasan_isi TEXT DEFAULT '',
      sifat TEXT NOT NULL DEFAULT 'BIASA' CHECK(sifat IN ('BIASA', 'PENTING', 'SEGERA', 'RAHASIA')),
      penandatangan_jabatan TEXT DEFAULT '',
      penandatangan_nama TEXT DEFAULT '',
      penandatangan_nip TEXT DEFAULT '',
      status_ttd TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status_ttd IN ('DRAFT', 'MENUNGGU_TTD', 'DISETUJUI', 'ARSIP')),
      ref_entity_type TEXT DEFAULT '',
      ref_entity_id INTEGER,
      ref_entity_nama TEXT DEFAULT '',
      lampiran_teks TEXT DEFAULT '-',
      file_path TEXT DEFAULT '',
      file_nama TEXT DEFAULT '',
      file_ukuran INTEGER DEFAULT 0,
      kode_verifikasi TEXT UNIQUE,
      meta_json TEXT DEFAULT '{}',
      created_by INTEGER,
      created_by_nama TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (jenjang_id) REFERENCES jenjang(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS surat_disposisi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      surat_id INTEGER NOT NULL,
      jenjang_id INTEGER NOT NULL,
      dari_nama TEXT DEFAULT '',
      kepada_jabatan TEXT NOT NULL DEFAULT '',
      kepada_nama TEXT DEFAULT '',
      instruksi TEXT NOT NULL,
      batas_waktu TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'BELUM' CHECK(status IN ('BELUM', 'PROSES', 'SELESAI')),
      catatan_tindak_lanjut TEXT DEFAULT '',
      tanggal_disposisi TEXT NOT NULL,
      tanggal_selesai TEXT DEFAULT '',
      actor_id INTEGER,
      actor_nama TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (surat_id) REFERENCES surat_transaksi(id) ON DELETE CASCADE,
      FOREIGN KEY (jenjang_id) REFERENCES jenjang(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_surat_trx_jenjang_tahun ON surat_transaksi(jenjang_id, tahun_masehi, arah);
    CREATE INDEX IF NOT EXISTS idx_surat_trx_verif ON surat_transaksi(kode_verifikasi);
    CREATE INDEX IF NOT EXISTS idx_surat_disp_surat ON surat_disposisi(surat_id);
  `);
}

const DEFAULT_KLASIFIKASI: Array<{ kode: string; nama: string; kelompok: string; urutan: number }> = [
  { kode: 'SK', nama: 'Surat Keterangan', kelompok: 'KETERANGAN', urutan: 1 },
  { kode: 'SP', nama: 'Surat Permohonan', kelompok: 'KELUAR', urutan: 2 },
  { kode: 'SKep', nama: 'Surat Keputusan', kelompok: 'SK', urutan: 3 },
  { kode: 'ST', nama: 'Surat Tugas', kelompok: 'KELUAR', urutan: 4 },
  { kode: 'UND', nama: 'Surat Undangan', kelompok: 'KELUAR', urutan: 5 },
  { kode: 'SPg', nama: 'Surat Pengantar', kelompok: 'KELUAR', urutan: 6 },
  { kode: 'SE', nama: 'Surat Edaran', kelompok: 'KELUAR', urutan: 7 },
  { kode: 'SPb', nama: 'Surat Pemberitahuan', kelompok: 'KELUAR', urutan: 8 },
  { kode: 'SPn', nama: 'Surat Peringatan / Teguran', kelompok: 'KELUAR', urutan: 9 },
  { kode: 'BA', nama: 'Berita Acara', kelompok: 'KELUAR', urutan: 10 },
  { kode: 'LN', nama: 'Lain-lain', kelompok: 'KELUAR', urutan: 99 },
];

const DEFAULT_TEMPLATES: Array<{
  kode_template: string;
  nama: string;
  jenis_target: 'KELUAR' | 'KETERANGAN' | 'SK';
  kode_klasifikasi: string;
  perihal_default: string;
  isi_template: string;
}> = [
  {
    kode_template: 'KET_AKTIF_SISWA',
    nama: 'Keterangan Aktif Siswa / Santri',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Aktif Belajar',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan dengan sesungguhnya bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
Jenis Kelamin      : {{JENIS_KELAMIN}}
Tempat, Tgl Lahir  : {{TTL}}
NIS / NISN         : {{NIS}} / {{NISN}}
NIK                : {{NIK}}
Kelas / Kamar      : {{KELAS_ATAU_JABATAN}}
Nama Orang Tua/Wali: {{NAMA_ORTU}}
Alamat             : {{ALAMAT}}

Adalah benar-benar peserta didik/santri yang tercatat AKTIF belajar pada {{NAMA_LEMBAGA}} pada Tahun Ajaran {{TAHUN_AJARAN}}.

Demikian surat keterangan ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.`,
  },
  {
    kode_template: 'KET_KELAKUAN_BAIK',
    nama: 'Keterangan Berkelakuan Baik',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Berkelakuan Baik',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
NIS / NISN         : {{NIS}} / {{NISN}}
Tempat, Tgl Lahir  : {{TTL}}
Kelas / Kamar      : {{KELAS_ATAU_JABATAN}}
Alamat             : {{ALAMAT}}

Sepanjang pengamatan dan catatan tata tertib kami, yang bersangkutan adalah siswa/santri yang berkelakuan baik, mematuhi peraturan lembaga, serta tidak pernah terlibat tindakan yang melanggar norma agama maupun hukum.

Demikian surat keterangan ini dibuat dengan sebenarnya agar dapat dipergunakan sebagaimana mestinya.`,
  },
  {
    kode_template: 'KET_PINDAH',
    nama: 'Keterangan Pindah / Mutasi Siswa',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Pindah / Mutasi',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
NIS / NISN         : {{NIS}} / {{NISN}}
NIK                : {{NIK}}
Tempat, Tgl Lahir  : {{TTL}}
Kelas Terakhir     : {{KELAS_ATAU_JABATAN}}
Nama Orang Tua/Wali: {{NAMA_ORTU}}
Alamat             : {{ALAMAT}}

Telah mengajukan permohonan pindah/mutasi belajar dari {{NAMA_LEMBAGA}} sesuai permintaan orang tua/wali yang bersangkutan untuk melanjutkan pendidikan di lembaga tujuan.

Demikian surat keterangan pindah ini diterbitkan untuk dipergunakan sebagaimana mestinya.`,
  },
  {
    kode_template: 'KET_LULUS',
    nama: 'Keterangan Lulus (SKL Sementara)',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Lulus',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
NIS / NISN         : {{NIS}} / {{NISN}}
Tempat, Tgl Lahir  : {{TTL}}
Kelas Terakhir     : {{KELAS_ATAU_JABATAN}}
Nama Orang Tua/Wali: {{NAMA_ORTU}}

Berdasarkan hasil rapat dewan guru/ustadz dan evaluasi akhir Tahun Ajaran {{TAHUN_AJARAN}}, yang bersangkutan dinyatakan:

L U L U S

Surat keterangan ini berlaku sementara sampai dengan diterbitkannya ijazah resmi.`,
  },
  {
    kode_template: 'KET_MUTAKHARRIJIN',
    nama: 'Keterangan Pengabdian / Santri Mutakharrijīn',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Santri Mutakharrijīn (Pengabdian)',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan dengan sesungguhnya bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
NIS / NIK          : {{NIS}} / {{NIK}}
Tempat, Tgl Lahir  : {{TTL}}
Kamar / Domisili   : {{KELAS_ATAU_JABATAN}}
Alamat             : {{ALAMAT}}

Yang bersangkutan adalah benar alumni yang saat ini berstatus AKTIF mengabdi di Pondok Pesantren sebagai Santri Mutakharrijīn serta mengikuti jenjang pendidikan diniyah tingkat atas (Kelas Alfiyah MDT Wustha).

Demikian surat keterangan ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.`,
  },
  {
    kode_template: 'KET_MENGAJAR_GTK',
    nama: 'Keterangan Aktif Mengajar (Guru / Ustadz)',
    jenis_target: 'KETERANGAN',
    kode_klasifikasi: 'SK',
    perihal_default: 'Surat Keterangan Aktif Mengajar',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, menerangkan dengan sesungguhnya bahwa:

Nama Lengkap       : {{NAMA_SUBJEK}}
NIK / NUPTK        : {{NIK}} / {{NUPTK}}
Tempat, Tgl Lahir  : {{TTL}}
Jabatan / Tugas    : {{KELAS_ATAU_JABATAN}}
Alamat             : {{ALAMAT}}

Adalah benar-benar pendidik/tenaga kependidikan yang masih AKTIF melaksanakan tugas mengajar dan pembinaan pada {{NAMA_LEMBAGA}} pada Tahun Ajaran {{TAHUN_AJARAN}}.

Demikian surat keterangan ini diterbitkan untuk dipergunakan sebagaimana mestinya.`,
  },
  {
    kode_template: 'KELUAR_PERMOHONAN',
    nama: 'Surat Permohonan Resmi',
    jenis_target: 'KELUAR',
    kode_klasifikasi: 'SP',
    perihal_default: 'Permohonan Bantuan / Kerjasama / Izin Kegiatan',
    isi_template: `Assalamu'alaikum Wr. Wb.

Dengan hormat, dalam rangka menunjang kelancaran program kerja dan peningkatan mutu pendidikan di {{NAMA_LEMBAGA}}, bersama ini kami mengajukan permohonan kepada Bapak/Ibu pimpinan agar berkenan memberikan dukungan/persetujuan atas kegiatan sebagaimana dimaksud.

Demikian surat permohonan ini kami sampaikan. Atas perhatian, bantuan, dan kerjasamanya kami ucapkan terima kasih.

Wassalamu'alaikum Wr. Wb.`,
  },
  {
    kode_template: 'KELUAR_UNDANGAN',
    nama: 'Surat Undangan Wali Murid / Rapat',
    jenis_target: 'KELUAR',
    kode_klasifikasi: 'UND',
    perihal_default: 'Undangan Rapat Koordinasi / Wali Murid',
    isi_template: `Assalamu'alaikum Wr. Wb.

Mengharap dengan hormat atas kehadiran Bapak/Ibu dalam acara yang Insya Allah akan dilaksanakan pada:

Hari / Tanggal : [Isi Hari, Tanggal]
Waktu          : [Isi Jam] WIB s.d. selesai
Tempat         : {{NAMA_LEMBAGA}}
Acara          : [Isi Agenda Rapat / Pertemuan]

Mengingat pentingnya acara tersebut, dimohon kehadiran Bapak/Ibu tepat pada waktunya. Atas perhatiannya kami sampaikan terima kasih.

Wassalamu'alaikum Wr. Wb.`,
  },
  {
    kode_template: 'KELUAR_TUGAS',
    nama: 'Surat Tugas',
    jenis_target: 'KELUAR',
    kode_klasifikasi: 'ST',
    perihal_default: 'Surat Tugas Mengikuti Kegiatan',
    isi_template: `Yang bertanda tangan di bawah ini, {{JABATAN_PENANDATANGAN}} {{NAMA_LEMBAGA}}, memberikan tugas kepada:

Nama Lengkap : [Isi Nama Lengkap]
NIP / NUPTK  : [Isi NIP / NUPTK / NIK]
Jabatan      : [Isi Jabatan]

Untuk melaksanakan tugas mengikuti kegiatan [Isi Nama Kegiatan] yang diselenggarakan pada tanggal [Isi Tanggal] bertempat di [Isi Tempat].

Setelah melaksanakan tugas agar segera menyampaikan laporan hasil kegiatan kepada pimpinan lembaga. Demikian surat tugas ini dibuat untuk dilaksanakan dengan penuh tanggung jawab.`,
  },
  {
    kode_template: 'SK_PANITIA',
    nama: 'SK Pembentukan Panitia Kegiatan',
    jenis_target: 'SK',
    kode_klasifikasi: 'SKep',
    perihal_default: 'Surat Keputusan Pembentukan Panitia Kegiatan',
    isi_template: `Menimbang :
1. Bahwa untuk kelancaran dan ketertiban pelaksanaan kegiatan di lingkungan {{NAMA_LEMBAGA}}, perlu dibentuk susunan panitia pelaksana;
2. Bahwa nama-nama yang tercantum dalam lampiran keputusan ini dipandang cakap dan mampu melaksanakan tugas tersebut.

Mengingat :
1. Anggaran Dasar dan Anggaran Rumah Tangga Yayasan Pendidikan dan Sosial Bhakti;
2. Program Kerja Tahunan {{NAMA_LEMBAGA}}.

MEMUTUSKAN:
Menetapkan :
Pertama : Membentuk dan mengesahkan Panitia Pelaksana Kegiatan sebagaimana tercantum dalam lampiran Surat Keputusan ini.
Kedua   : Segala biaya yang timbul akibat pelaksanaan keputusan ini dibebankan pada anggaran yang sesuai.
Ketiga  : Keputusan ini berlaku sejak tanggal ditetapkan dan apabila terdapat kekeliruan akan diperbaiki sebagaimana mestinya.`,
  },
  {
    kode_template: 'SK_PEMBAGIAN_TUGAS',
    nama: 'SK Pembagian Tugas Mengajar & Tambahan',
    jenis_target: 'SK',
    kode_klasifikasi: 'SKep',
    perihal_default: 'Surat Keputusan Pembagian Tugas Mengajar',
    isi_template: `Menimbang :
Bahwa guna kelancaran proses kegiatan belajar mengajar pada {{NAMA_LEMBAGA}}, perlu menetapkan pembagian tugas guru/ustadz dan tugas tambahan.

Mengingat :
1. Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional;
2. Peraturan Yayasan dan Kalender Pendidikan {{NAMA_LEMBAGA}}.

MEMUTUSKAN:
Menetapkan :
Pertama : Pembagian tugas mengajar dan tugas tambahan pendidik serta tenaga kependidikan Tahun Ajaran {{TAHUN_AJARAN}} sebagaimana tercantum dalam lampiran.
Kedua   : Masing-masing pihak melaporkan pelaksanaan tugas secara berkala kepada pimpinan lembaga.
Ketiga  : Keputusan ini berlaku sejak tanggal ditetapkan.`,
  },
];

export function seedSuratDefaultsForJenjang(db: Database.Database, jenjangId: number): void {
  const jenjang = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  if (!jenjang) return;

  const profil = db
    .prepare('SELECT nama_kepala, desa, kabupaten, nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nama_kepala?: string; desa?: string; kabupaten?: string; nama_madrasah?: string } | undefined;

  const k = String(jenjang.kode || '').toUpperCase();
  const jabatanDefault =
    k === 'PKBM'
      ? 'Ketua PKBM'
      : k === 'SMK'
      ? 'Kepala Sekolah'
      : k === 'PONPES'
      ? 'Pengasuh Pondok Pesantren'
      : k === 'ULA' || k === 'WST'
      ? 'Kepala Madrasah Diniyah'
      : 'Kepala Madrasah';

  db.prepare(
    `INSERT OR IGNORE INTO surat_pengaturan (
       jenjang_id, kode_unit, format_nomor, mode_penomoran, aktif_qr, gunakan_stempel,
       kota_surat, jabatan_penandatangan, nama_penandatangan
     ) VALUES (?, ?, '{NO}/{KODE_UNIT}/{KODE_JENIS}/{ROMAWI}/{TAHUN}', 'PER_JENJANG_TAHUN', 1, 1, ?, ?, ?)`
  ).run(
    jenjangId,
    getDefaultUnitSuratCode(jenjang.kode),
    profil?.desa || profil?.kabupaten || 'Suruhan Lor',
    jabatanDefault,
    profil?.nama_kepala || ''
  );

  const insKlas = db.prepare(
    `INSERT OR IGNORE INTO surat_klasifikasi (jenjang_id, kode, nama, kelompok, urutan, aktif)
     VALUES (?, ?, ?, ?, ?, 1)`
  );
  for (const item of DEFAULT_KLASIFIKASI) {
    insKlas.run(jenjangId, item.kode, item.nama, item.kelompok, item.urutan);
  }

  const insTpl = db.prepare(
    `INSERT OR IGNORE INTO surat_template (
       jenjang_id, kode_template, nama, jenis_target, kode_klasifikasi, perihal_default, isi_template, is_system, aktif
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`
  );
  for (const t of DEFAULT_TEMPLATES) {
    insTpl.run(jenjangId, t.kode_template, t.nama, t.jenis_target, t.kode_klasifikasi, t.perihal_default, t.isi_template);
  }
}

export function getSuratPengaturan(db: Database.Database, jenjangId: number): any {
  ensureSuratSchema(db);
  seedSuratDefaultsForJenjang(db, jenjangId);
  return db.prepare('SELECT * FROM surat_pengaturan WHERE jenjang_id = ?').get(jenjangId);
}

/**
 * Computes next sequence number (resetting to 1 every calendar year) and formatted letter number.
 */
export function peekNextNomorSurat(
  db: Database.Database,
  params: {
    jenjangId: number;
    kodeKlasifikasi: string;
    tanggalSurat?: string;
    arah?: Exclude<SuratArah, 'MASUK'>;
  }
): {
  nomorUrut: number;
  nomorSurat: string;
  tahunMasehi: number;
  bulanMasehi: number;
  kodeUnit: string;
} {
  const settings = getSuratPengaturan(db, params.jenjangId);
  const { tahun, bulan } = parseYearMonth(params.tanggalSurat);
  const mode = String(settings?.mode_penomoran || 'PER_JENJANG_TAHUN');
  const kodeJenis = safeText(params.kodeKlasifikasi || 'SK', 20) || 'SK';

  let maxUrut = 0;
  if (mode === 'PER_JENIS') {
    const row = db
      .prepare(
        `SELECT COALESCE(MAX(nomor_urut), 0) AS m
         FROM surat_transaksi
         WHERE jenjang_id = ? AND tahun_masehi = ? AND arah != 'MASUK' AND UPPER(kode_klasifikasi) = UPPER(?)`
      )
      .get(params.jenjangId, tahun, kodeJenis) as { m: number };
    maxUrut = Number(row?.m || 0);
  } else {
    const row = db
      .prepare(
        `SELECT COALESCE(MAX(nomor_urut), 0) AS m
         FROM surat_transaksi
         WHERE jenjang_id = ? AND tahun_masehi = ? AND arah != 'MASUK'`
      )
      .get(params.jenjangId, tahun) as { m: number };
    maxUrut = Number(row?.m || 0);
  }

  let candidateUrut = maxUrut + 1;
  let candidateNomor = formatNomorSurat({
    nomorUrut: candidateUrut,
    kodeUnit: settings.kode_unit,
    kodeKlasifikasi: kodeJenis,
    bulan,
    tahun,
    formatTemplate: settings.format_nomor,
  });

  // Safety loop against manual overrides that may already occupy the formatted string
  for (let i = 0; i < 50; i++) {
    const exists = db
      .prepare('SELECT id FROM surat_transaksi WHERE jenjang_id = ? AND nomor_surat = ? LIMIT 1')
      .get(params.jenjangId, candidateNomor);
    if (!exists) break;
    candidateUrut += 1;
    candidateNomor = formatNomorSurat({
      nomorUrut: candidateUrut,
      kodeUnit: settings.kode_unit,
      kodeKlasifikasi: kodeJenis,
      bulan,
      tahun,
      formatTemplate: settings.format_nomor,
    });
  }

  return {
    nomorUrut: candidateUrut,
    nomorSurat: candidateNomor,
    tahunMasehi: tahun,
    bulanMasehi: bulan,
    kodeUnit: settings.kode_unit,
  };
}

export function renderSuratTemplatePlaceholders(
  templateText: string,
  vars: Record<string, string | undefined | null>
): string {
  let out = String(templateText || '');
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`\\{\\{${k}\\}\\}`, 'gi');
    out = out.replace(re, String(v ?? '—'));
  }
  return out;
}

function getProfilForSurat(db: Database.Database, jenjangId: number): any {
  const jenjang = db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any;
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
  const yayasan = db.prepare('SELECT * FROM yayasan_profil LIMIT 1').get() as any;
  return {
    jenjang,
    profil: profil || {},
    yayasan: yayasan || {},
    namaLembaga: profil?.nama_madrasah || jenjang?.nama || 'Lembaga Pendidikan',
    namaYayasan: profil?.nama_yayasan || yayasan?.nama_lengkap || 'YAYASAN PENDIDIKAN DAN SOSIAL BHAKTI',
    alamat: [
      profil?.alamat,
      profil?.desa ? `Desa ${profil.desa}` : '',
      profil?.kecamatan ? `Kec. ${profil.kecamatan}` : '',
      profil?.kabupaten,
    ]
      .filter(Boolean)
      .join(', '),
  };
}

async function generateQrPngBuffer(urlOrText: string): Promise<Buffer | null> {
  try {
    return await QRCode.toBuffer(urlOrText, {
      type: 'png',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 220,
      color: { dark: '#111827', light: '#FFFFFF' },
    });
  } catch {
    return null;
  }
}

function drawFallbackKopPdf(
  doc: any,
  info: ReturnType<typeof getProfilForSurat>,
  left: number,
  right: number,
  yStart: number
): number {
  const width = right - left;
  let logoDrawn = false;
  const logoAbs = resolveKopImageFile(info.profil?.logo_path);
  if (logoAbs) {
    try {
      doc.image(logoAbs, left + 6, yStart + 2, { fit: [54, 54] });
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }
  const textX = logoDrawn ? left + 66 : left;
  const textW = logoDrawn ? width - 72 : width;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text(info.namaYayasan.toUpperCase(), textX, yStart, {
    width: textW,
    align: 'center',
  });
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#1E293B').text(info.namaLembaga.toUpperCase(), textX, doc.y + 1, {
    width: textW,
    align: 'center',
  });
  const subParts: string[] = [];
  if (info.profil?.nomor_identitas) subParts.push(info.profil.nomor_identitas);
  if (info.profil?.telepon) subParts.push(`Telp. ${info.profil.telepon}`);
  if (subParts.length > 0) {
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(subParts.join('  |  '), textX, doc.y + 1, {
      width: textW,
      align: 'center',
    });
  }
  if (info.alamat) {
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(info.alamat, textX, doc.y + 1, {
      width: textW,
      align: 'center',
    });
  }
  const endY = Math.max(doc.y + 6, yStart + 62);
  doc.moveTo(left, endY).lineTo(right, endY).lineWidth(2).strokeColor('#0F172A').stroke();
  doc.moveTo(left, endY + 3).lineTo(right, endY + 3).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return endY + 14;
}

export async function buildF4SuratPdfBuffer(
  db: Database.Database,
  surat: any,
  opts?: { verifyUrl?: string }
): Promise<Buffer> {
  const settings = getSuratPengaturan(db, surat.jenjang_id);
  const info = getProfilForSurat(db, surat.jenjang_id);
  const qrBuffer =
    Number(settings?.aktif_qr ?? 1) === 1 && surat.kode_verifikasi
      ? await generateQrPngBuffer(opts?.verifyUrl || `VERIF:${surat.kode_verifikasi}|${surat.nomor_surat}`)
      : null;

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT],
      margins: { top: 38, bottom: 48, left: 56, right: 56 },
      info: {
        Title: `${surat.nomor_surat} - ${surat.perihal}`,
        Author: info.namaLembaga,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 56;
    const right = F4_PDF_WIDTH_PT - 56;
    const width = right - left;
    let y = 34;

    const uploadedKopY = drawUploadedKopPdf(doc, info.profil?.kop_surat_path, left, right, y, 92);
    if (uploadedKopY !== null) {
      y = uploadedKopY;
      doc.moveTo(left, y - 4).lineTo(right, y - 4).lineWidth(1.5).strokeColor('#0F172A').stroke();
      doc.moveTo(left, y - 1.5).lineTo(right, y - 1.5).lineWidth(0.5).strokeColor('#0F172A').stroke();
      y += 10;
    } else {
      y = drawFallbackKopPdf(doc, info, left, right, y);
    }

    const arah = String(surat.arah || 'KELUAR').toUpperCase();
    const tglStr = formatTanggalSuratIndo(surat.tanggal_surat);
    const kota = settings?.kota_surat || info.profil?.desa || 'Suruhan Lor';

    if (arah === 'KETERANGAN' || arah === 'SK') {
      // Centered title + nomor
      const judul =
        arah === 'SK'
          ? 'SURAT KEPUTUSAN'
          : String(surat.perihal || 'SURAT KETERANGAN').toUpperCase();
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text(judul, left, y, {
        width,
        align: 'center',
        underline: true,
      });
      y = doc.y + 3;
      doc.font('Helvetica').fontSize(10).fillColor('#1E293B').text(`Nomor : ${surat.nomor_surat}`, left, y, {
        width,
        align: 'center',
      });
      y = doc.y + 8;
      if (arah === 'SK' && surat.perihal) {
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0F172A').text('TENTANG', left, y, {
          width,
          align: 'center',
        });
        doc.font('Helvetica-Bold').fontSize(11).text(String(surat.perihal).toUpperCase(), left, doc.y + 2, {
          width,
          align: 'center',
        });
        y = doc.y + 12;
      } else {
        y += 8;
      }
    } else {
      // Standard official Indonesian outgoing letter header
      doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(`${kota}, ${tglStr}`, left, y, {
        width,
        align: 'right',
      });
      const metaStartY = y;
      const metaItems: Array<[string, string]> = [
        ['Nomor', `: ${surat.nomor_surat}`],
        ['Lampiran', `: ${surat.lampiran_teks || '-'}`],
        ['Perihal', `: ${surat.perihal}`],
      ];
      let my = metaStartY;
      for (const [lbl, val] of metaItems) {
        doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(lbl, left, my, { width: 70 });
        doc
          .font(lbl === 'Perihal' ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(10)
          .text(val, left + 70, my, { width: width - 220 });
        my = Math.max(my + 15, doc.y + 2);
      }
      y = my + 12;
      if (surat.asal_tujuan) {
        doc.font('Helvetica').fontSize(10).text('Kepada Yth.', left, y);
        doc.font('Helvetica-Bold').fontSize(10).text(String(surat.asal_tujuan), left, doc.y + 2);
        doc.font('Helvetica').fontSize(10).text('Di Tempat', left, doc.y + 2);
        y = doc.y + 14;
      }
    }

    // Body text (preserve line breaks, align cleanly)
    const bodyText = String(surat.ringkasan_isi || '').trim();
    const paragraphs = bodyText.split('\n');
    doc.font('Helvetica').fontSize(10.5).fillColor('#111827');
    for (const line of paragraphs) {
      if (y > F4_PDF_HEIGHT_PT - 210) {
        doc.addPage({ size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT], margins: { top: 44, bottom: 48, left: 56, right: 56 } });
        y = 48;
      }
      if (!line.trim()) {
        y += 8;
        continue;
      }
      const isKv = /^[^:\n]{2,26}\s*:\s*/.test(line);
      doc.text(line, left, y, {
        width,
        align: isKv ? 'left' : 'justify',
        lineGap: 3,
      });
      y = doc.y + 2;
    }

    // Signature + QR Code block
    if (y > F4_PDF_HEIGHT_PT - 180) {
      doc.addPage({ size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT], margins: { top: 44, bottom: 48, left: 56, right: 56 } });
      y = 56;
    } else {
      y += 26;
    }

    const sigX = left + width * 0.56;
    const sigW = width * 0.44;
    const sigJabatan = surat.penandatangan_jabatan || settings?.jabatan_penandatangan || 'Kepala Madrasah';
    const sigNama = surat.penandatangan_nama || settings?.nama_penandatangan || info.profil?.nama_kepala || '..............................';
    const sigNip = surat.penandatangan_nip || settings?.nip_penandatangan || '';

    // QR Code on left side aligned with signature
    if (qrBuffer) {
      doc.roundedRect(left, y + 4, 86, 98, 4).lineWidth(0.5).strokeColor('#CBD5E1').stroke();
      doc.image(qrBuffer, left + 7, y + 10, { width: 72, height: 72 });
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor('#334155').text('VERIFIKASI QR', left + 2, y + 84, {
        width: 82,
        align: 'center',
      });
      doc.font('Helvetica').fontSize(6.2).fillColor('#64748B').text(surat.kode_verifikasi, left + 2, y + 92, {
        width: 82,
        align: 'center',
      });
    }

    // Optional stamp behind signature
    if (Number(settings?.gunakan_stempel ?? 1) === 1) {
      const stempelAbs = resolveKopImageFile(info.profil?.stempel_path);
      if (stempelAbs) {
        try {
          doc.save();
          doc.opacity(0.62);
          doc.image(stempelAbs, sigX - 18, y + 26, { fit: [78, 78] });
          doc.restore();
        } catch {
          // ignore stamp errors
        }
      }
    }

    doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(`${kota}, ${tglStr}`, sigX, y, {
      width: sigW,
      align: 'center',
    });
    doc.font('Helvetica').fontSize(10).text(sigJabatan, sigX, doc.y + 2, {
      width: sigW,
      align: 'center',
    });
    doc.font('Helvetica-Bold').fontSize(10.5).text(sigNama, sigX, doc.y + 52, {
      width: sigW,
      align: 'center',
      underline: true,
    });
    if (sigNip) {
      doc.font('Helvetica').fontSize(9).fillColor('#334155').text(`NIP/NUPTK. ${sigNip}`, sigX, doc.y + 2, {
        width: sigW,
        align: 'center',
      });
    }

    // Footer verification note
    const footY = F4_PDF_HEIGHT_PT - 34;
    doc.moveTo(left, footY - 4).lineTo(right, footY - 4).lineWidth(0.5).strokeColor('#CBD5E1').stroke();
    const footText = `${settings?.catatan_kaki || 'Dokumen resmi terverifikasi QR Code.'}  •  F4 (215 × 330 mm)`;
    doc.font('Helvetica').fontSize(7.2).fillColor('#64748B').text(footText, left, footY, {
      width,
      align: 'center',
    });

    // Optional Lampiran I (Susunan Panitia) & Lampiran II (Daftar Siswa/Santri)
    const lampiranMeta = parseSuratSkLampiranMeta(surat.meta_json);
    const drawLampiranHeaderPdf = (label: string, judulLampiran: string): number => {
      doc.addPage({ size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT], margins: { top: 38, bottom: 48, left: 42, right: 42 } });
      const lLeft = 42;
      const lRight = F4_PDF_WIDTH_PT - 42;
      const lWidth = lRight - lLeft;
      const hx = lLeft + lWidth * 0.46;
      const hw = lWidth * 0.54;
      let hy = 34;
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text(label, hx, hy, { width: hw });
      hy = doc.y + 1;
      doc.font('Helvetica').fontSize(8.5).fillColor('#1E293B').text(`KEPUTUSAN ${info.namaLembaga.toUpperCase()}`, hx, hy, { width: hw });
      hy = doc.y + 1;
      doc.font('Helvetica').fontSize(8.5).text(`Nomor  : ${surat.nomor_surat}`, hx, hy, { width: hw });
      hy = doc.y + 1;
      doc.font('Helvetica').fontSize(8.5).text(`Tanggal: ${tglStr}`, hx, hy, { width: hw });
      hy = doc.y + 1;
      doc.font('Helvetica').fontSize(8.5).text(`Tentang: ${surat.perihal}`, hx, hy, { width: hw });
      hy = Math.max(doc.y + 10, 108);
      doc.moveTo(lLeft, hy).lineTo(lRight, hy).lineWidth(0.75).strokeColor('#94A3B8').stroke();
      hy += 12;
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(judulLampiran, lLeft, hy, {
        width: lWidth,
        align: 'center',
        underline: true,
      });
      return doc.y + 12;
    };

    const drawPdfTable = (
      startY: number,
      columns: Array<{ label: string; width: number; align?: 'left' | 'center' | 'right' }>,
      dataRows: string[][],
      fontSize = 8.5,
      rowMinHeight = 20
    ): number => {
      const lLeft = 42;
      const totalW = columns.reduce((s, c) => s + c.width, 0);
      const drawHeaderRow = (ry: number): number => {
        let cx = lLeft;
        const hh = 24;
        doc.rect(lLeft, ry, totalW, hh).fillAndStroke('#E2E8F0', '#475569');
        for (const col of columns) {
          doc.rect(cx, ry, col.width, hh).strokeColor('#475569').lineWidth(0.6).stroke();
          doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#0F172A').text(col.label, cx + 4, ry + 7, {
            width: col.width - 8,
            align: col.align || 'left',
            lineBreak: false,
          });
          cx += col.width;
        }
        return ry + hh;
      };

      let ry = drawHeaderRow(startY);
      for (const cells of dataRows) {
        let maxH = rowMinHeight;
        doc.font('Helvetica').fontSize(fontSize);
        cells.forEach((txt, i) => {
          const h = doc.heightOfString(String(txt || '-'), { width: columns[i].width - 8 }) + 8;
          if (h > maxH) maxH = h;
        });
        if (ry + maxH > F4_PDF_HEIGHT_PT - 135) {
          doc.addPage({ size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT], margins: { top: 38, bottom: 48, left: 42, right: 42 } });
          ry = drawHeaderRow(40);
        }
        let cx = lLeft;
        cells.forEach((txt, i) => {
          const col = columns[i];
          doc.rect(cx, ry, col.width, maxH).strokeColor('#64748B').lineWidth(0.5).stroke();
          doc.font('Helvetica').fontSize(fontSize).fillColor('#111827').text(String(txt || '-'), cx + 4, ry + 5, {
            width: col.width - 8,
            align: col.align || 'left',
          });
          cx += col.width;
        });
        ry += maxH;
      }
      return ry;
    };

    const drawLampiranSignaturePdf = (afterY: number) => {
      const lLeft = 42;
      const lRight = F4_PDF_WIDTH_PT - 42;
      const lWidth = lRight - lLeft;
      let sy = afterY + 22;
      if (sy > F4_PDF_HEIGHT_PT - 150) {
        doc.addPage({ size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT], margins: { top: 38, bottom: 48, left: 42, right: 42 } });
        sy = 48;
      }
      const lSigX = lLeft + lWidth * 0.56;
      const lSigW = lWidth * 0.44;
      if (qrBuffer) {
        doc.roundedRect(lLeft, sy + 2, 74, 84, 3).lineWidth(0.5).strokeColor('#CBD5E1').stroke();
        doc.image(qrBuffer, lLeft + 6, sy + 7, { width: 62, height: 62 });
        doc.font('Helvetica').fontSize(5.8).fillColor('#64748B').text(surat.kode_verifikasi, lLeft + 2, sy + 72, {
          width: 70,
          align: 'center',
        });
      }
      doc.font('Helvetica').fontSize(9.5).fillColor('#0F172A').text(`${kota}, ${tglStr}`, lSigX, sy, { width: lSigW, align: 'center' });
      doc.font('Helvetica').fontSize(9.5).text(sigJabatan, lSigX, doc.y + 2, { width: lSigW, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(10).text(sigNama, lSigX, doc.y + 44, { width: lSigW, align: 'center', underline: true });
      if (sigNip) {
        doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(`NIP/NUPTK. ${sigNip}`, lSigX, doc.y + 2, { width: lSigW, align: 'center' });
      }
      const lFootY = F4_PDF_HEIGHT_PT - 32;
      doc.moveTo(lLeft, lFootY - 4).lineTo(lRight, lFootY - 4).lineWidth(0.5).strokeColor('#CBD5E1').stroke();
      doc.font('Helvetica').fontSize(7).fillColor('#64748B').text(footText, lLeft, lFootY, { width: lWidth, align: 'center' });
    };

    if (arah === 'SK' && lampiranMeta.lampiran_panitia.length > 0) {
      const startY = drawLampiranHeaderPdf('LAMPIRAN I', 'SUSUNAN PANITIA KEGIATAN');
      const endY = drawPdfTable(
        startY,
        [
          { label: 'No', width: 32, align: 'center' },
          { label: 'Nama Lengkap', width: 175, align: 'left' },
          { label: 'Jabatan Dinas', width: 145, align: 'left' },
          { label: 'Jabatan dalam Panitia', width: 173, align: 'left' },
        ],
        lampiranMeta.lampiran_panitia.map((p, idx) => [
          String(idx + 1),
          p.nama || '-',
          p.jabatan_dinas || '-',
          p.jabatan_panitia || '-',
        ]),
        9,
        22
      );
      drawLampiranSignaturePdf(endY);
    }

    if (arah === 'SK' && lampiranMeta.melibatkan_siswa && lampiranMeta.lampiran_siswa.length > 0) {
      const label = lampiranMeta.lampiran_panitia.length > 0 ? 'LAMPIRAN II' : 'LAMPIRAN I';
      const startY = drawLampiranHeaderPdf(label, 'DAFTAR PESERTA SISWA / SANTRI');
      const endY = drawPdfTable(
        startY,
        [
          { label: 'No', width: 24, align: 'center' },
          { label: 'Nama Lengkap', width: 112, align: 'left' },
          { label: 'NIS / NISN', width: 78, align: 'left' },
          { label: 'NIK', width: 88, align: 'left' },
          { label: 'Tempat, Tgl Lahir', width: 96, align: 'left' },
          { label: 'L/P', width: 24, align: 'center' },
          { label: 'Kelas', width: 53, align: 'left' },
          { label: 'Ket.', width: 50, align: 'left' },
        ],
        lampiranMeta.lampiran_siswa.map((s, idx) => [
          String(idx + 1),
          s.nama || '-',
          [s.nis, s.nisn].filter(Boolean).join(' / ') || '-',
          s.nik || '-',
          s.ttl || '-',
          String(s.jenis_kelamin || '').toUpperCase().startsWith('P') ? 'P' : 'L',
          s.kelas || '-',
          s.keterangan || 'Peserta',
        ]),
        7.5,
        19
      );
      drawLampiranSignaturePdf(endY);
    }

    doc.end();
  });
}

export async function buildF4SuratDocxBuffer(
  db: Database.Database,
  surat: any,
  opts?: { verifyUrl?: string }
): Promise<Buffer> {
  const settings = getSuratPengaturan(db, surat.jenjang_id);
  const info = getProfilForSurat(db, surat.jenjang_id);
  const qrBuffer =
    Number(settings?.aktif_qr ?? 1) === 1 && surat.kode_verifikasi
      ? await generateQrPngBuffer(opts?.verifyUrl || `VERIF:${surat.kode_verifikasi}|${surat.nomor_surat}`)
      : null;

  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const children: Array<Paragraph | Table> = [];
  const uploadedKop = makeUploadedKopWordNode(info.profil?.kop_surat_path, 620, 128);
  if (uploadedKop) {
    children.push(...uploadedKop);
    children.push(
      new Paragraph({
        border: { bottom: { style: BorderStyle.DOUBLE, size: 12, color: '0F172A' } },
        spacing: { before: 0, after: 200 },
        children: [],
      })
    );
  } else {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [new TextRun({ text: info.namaYayasan.toUpperCase(), bold: true, size: 22, font: 'Times New Roman' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [new TextRun({ text: info.namaLembaga.toUpperCase(), bold: true, size: 28, font: 'Times New Roman' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: { bottom: { style: BorderStyle.DOUBLE, size: 12, color: '0F172A' } },
        spacing: { after: 200 },
        children: [new TextRun({ text: info.alamat || '-', size: 18, color: '475569', font: 'Times New Roman' })],
      })
    );
  }

  const arah = String(surat.arah || 'KELUAR').toUpperCase();
  const kota = settings?.kota_surat || info.profil?.desa || 'Suruhan Lor';
  const tglStr = formatTanggalSuratIndo(surat.tanggal_surat);

  if (arah === 'KETERANGAN' || arah === 'SK') {
    const judul = arah === 'SK' ? 'SURAT KEPUTUSAN' : String(surat.perihal || 'SURAT KETERANGAN').toUpperCase();
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 80, after: 40 },
        children: [new TextRun({ text: judul, bold: true, underline: {}, size: 26, font: 'Times New Roman', color: '0F172A' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: arah === 'SK' ? 80 : 220 },
        children: [new TextRun({ text: `Nomor : ${surat.nomor_surat}`, size: 22, font: 'Times New Roman' })],
      })
    );
    if (arah === 'SK' && surat.perihal) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 40 },
          children: [new TextRun({ text: 'TENTANG', bold: true, size: 22, font: 'Times New Roman' })],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 220 },
          children: [new TextRun({ text: String(surat.perihal).toUpperCase(), bold: true, size: 22, font: 'Times New Roman' })],
        })
      );
    }
  } else {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { after: 100 },
        children: [new TextRun({ text: `${kota}, ${tglStr}`, size: 22, font: 'Times New Roman' })],
      }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          ['Nomor', `: ${surat.nomor_surat}`, false],
          ['Lampiran', `: ${surat.lampiran_teks || '-'}`, false],
          ['Perihal', `: ${surat.perihal}`, true],
        ].map(
          ([k, v, isBold]) =>
            new TableRow({
              children: [
                new TableCell({
                  borders: noBorder,
                  width: { size: 18, type: WidthType.PERCENTAGE },
                  children: [new Paragraph({ children: [new TextRun({ text: String(k), size: 22, font: 'Times New Roman' })] })],
                }),
                new TableCell({
                  borders: noBorder,
                  width: { size: 82, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: String(v), bold: Boolean(isBold), size: 22, font: 'Times New Roman' })],
                    }),
                  ],
                }),
              ],
            })
        ),
      })
    );
    if (surat.asal_tujuan) {
      children.push(
        new Paragraph({
          spacing: { before: 180, after: 40 },
          children: [new TextRun({ text: 'Kepada Yth.', size: 22, font: 'Times New Roman' })],
        }),
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: String(surat.asal_tujuan), bold: true, size: 22, font: 'Times New Roman' })],
        }),
        new Paragraph({
          spacing: { after: 180 },
          children: [new TextRun({ text: 'Di Tempat', size: 22, font: 'Times New Roman' })],
        })
      );
    }
  }

  for (const line of String(surat.ringkasan_isi || '').split('\n')) {
    const isKv = /^[^:\n]{2,26}\s*:\s*/.test(line);
    children.push(
      new Paragraph({
        alignment: isKv ? AlignmentType.LEFT : AlignmentType.BOTH,
        spacing: { after: line.trim() ? 90 : 140, line: 300 },
        children: [new TextRun({ text: line || ' ', size: 22, font: 'Times New Roman' })],
      })
    );
  }

  const sigJabatan = surat.penandatangan_jabatan || settings?.jabatan_penandatangan || 'Kepala Madrasah';
  const sigNama = surat.penandatangan_nama || settings?.nama_penandatangan || info.profil?.nama_kepala || '..............................';
  const sigNip = surat.penandatangan_nip || settings?.nip_penandatangan || '';

  const qrCellChildren: Paragraph[] = qrBuffer
    ? [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: 'png',
              data: qrBuffer,
              transformation: { width: 88, height: 88 },
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new TextRun({
              text: `Verifikasi: ${surat.kode_verifikasi}`,
              size: 14,
              color: '475569',
              font: 'Calibri',
            }),
          ],
        }),
      ]
    : [new Paragraph({ children: [] })];

  const sigCellChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `${kota}, ${tglStr}`, size: 22, font: 'Times New Roman' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 840 },
      children: [new TextRun({ text: sigJabatan, size: 22, font: 'Times New Roman' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: sigNama, bold: true, underline: {}, size: 22, font: 'Times New Roman' })],
    }),
  ];
  if (sigNip) {
    sigCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: `NIP/NUPTK. ${sigNip}`, size: 18, color: '334155', font: 'Times New Roman' })],
      })
    );
  }

  children.push(
    new Paragraph({ spacing: { before: 280 }, children: [] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: noBorder,
              width: { size: 42, type: WidthType.PERCENTAGE },
              children: qrCellChildren,
            }),
            new TableCell({
              borders: noBorder,
              width: { size: 58, type: WidthType.PERCENTAGE },
              children: sigCellChildren,
            }),
          ],
        }),
      ],
    })
  );

  // Optional Lampiran I (Susunan Panitia) & Lampiran II (Daftar Siswa/Santri) in Word (.DOCX F4)
  const lampiranMetaDocx = parseSuratSkLampiranMeta(surat.meta_json);
  const thinBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: '475569' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: '475569' },
    left: { style: BorderStyle.SINGLE, size: 4, color: '475569' },
    right: { style: BorderStyle.SINGLE, size: 4, color: '475569' },
  };
  const makeLampiranHeaderWord = (label: string, judulLampiran: string) => [
    new Paragraph({ pageBreakBefore: true, spacing: { after: 30 }, indent: { left: 4400 }, children: [new TextRun({ text: label, bold: true, size: 18, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 20 }, indent: { left: 4400 }, children: [new TextRun({ text: `KEPUTUSAN ${info.namaLembaga.toUpperCase()}`, size: 17, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 20 }, indent: { left: 4400 }, children: [new TextRun({ text: `Nomor   : ${surat.nomor_surat}`, size: 17, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 20 }, indent: { left: 4400 }, children: [new TextRun({ text: `Tanggal : ${tglStr}`, size: 17, font: 'Times New Roman' })] }),
    new Paragraph({ spacing: { after: 140 }, indent: { left: 4400 }, children: [new TextRun({ text: `Tentang : ${surat.perihal}`, size: 17, font: 'Times New Roman' })] }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 100, after: 180 },
      border: { top: { style: BorderStyle.SINGLE, size: 6, color: '94A3B8' } },
      children: [new TextRun({ text: judulLampiran, bold: true, underline: {}, size: 22, font: 'Times New Roman' })],
    }),
  ];

  const makeLampiranSigWord = () =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: noBorder, width: { size: 42, type: WidthType.PERCENTAGE }, children: qrCellChildren }),
            new TableCell({ borders: noBorder, width: { size: 58, type: WidthType.PERCENTAGE }, children: sigCellChildren }),
          ],
        }),
      ],
    });

  if (arah === 'SK' && lampiranMetaDocx.lampiran_panitia.length > 0) {
    children.push(...makeLampiranHeaderWord('LAMPIRAN I', 'SUSUNAN PANITIA KEGIATAN'));
    const headerCells = [
      { txt: 'No', pct: 8, align: AlignmentType.CENTER },
      { txt: 'Nama Lengkap', pct: 34, align: AlignmentType.LEFT },
      { txt: 'Jabatan Dinas', pct: 26, align: AlignmentType.LEFT },
      { txt: 'Jabatan dalam Panitia', pct: 32, align: AlignmentType.LEFT },
    ];
    const tableRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: headerCells.map(
          (c) =>
            new TableCell({
              borders: thinBorder,
              shading: { fill: 'E2E8F0' },
              width: { size: c.pct, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: c.align,
                  children: [new TextRun({ text: c.txt, bold: true, size: 19, font: 'Times New Roman' })],
                }),
              ],
            })
        ),
      }),
      ...lampiranMetaDocx.lampiran_panitia.map(
        (p, idx) =>
          new TableRow({
            children: [String(idx + 1), p.nama || '-', p.jabatan_dinas || '-', p.jabatan_panitia || '-'].map(
              (val, ci) =>
                new TableCell({
                  borders: thinBorder,
                  width: { size: headerCells[ci].pct, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      alignment: ci === 0 ? AlignmentType.CENTER : AlignmentType.LEFT,
                      children: [new TextRun({ text: val, size: 19, font: 'Times New Roman' })],
                    }),
                  ],
                })
            ),
          })
      ),
    ];
    children.push(
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }),
      new Paragraph({ spacing: { before: 240 }, children: [] }),
      makeLampiranSigWord()
    );
  }

  if (arah === 'SK' && lampiranMetaDocx.melibatkan_siswa && lampiranMetaDocx.lampiran_siswa.length > 0) {
    const label = lampiranMetaDocx.lampiran_panitia.length > 0 ? 'LAMPIRAN II' : 'LAMPIRAN I';
    children.push(...makeLampiranHeaderWord(label, 'DAFTAR PESERTA SISWA / SANTRI'));
    const sCols = [
      { txt: 'No', pct: 5, align: AlignmentType.CENTER },
      { txt: 'Nama Lengkap', pct: 21, align: AlignmentType.LEFT },
      { txt: 'NIS / NISN', pct: 15, align: AlignmentType.LEFT },
      { txt: 'NIK', pct: 17, align: AlignmentType.LEFT },
      { txt: 'Tempat, Tgl Lahir', pct: 18, align: AlignmentType.LEFT },
      { txt: 'L/P', pct: 5, align: AlignmentType.CENTER },
      { txt: 'Kelas', pct: 10, align: AlignmentType.LEFT },
      { txt: 'Ket.', pct: 9, align: AlignmentType.LEFT },
    ];
    const sRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: sCols.map(
          (c) =>
            new TableCell({
              borders: thinBorder,
              shading: { fill: 'E2E8F0' },
              width: { size: c.pct, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  alignment: c.align,
                  children: [new TextRun({ text: c.txt, bold: true, size: 16, font: 'Times New Roman' })],
                }),
              ],
            })
        ),
      }),
      ...lampiranMetaDocx.lampiran_siswa.map(
        (s, idx) =>
          new TableRow({
            children: [
              String(idx + 1),
              s.nama || '-',
              [s.nis, s.nisn].filter(Boolean).join(' / ') || '-',
              s.nik || '-',
              s.ttl || '-',
              String(s.jenis_kelamin || '').toUpperCase().startsWith('P') ? 'P' : 'L',
              s.kelas || '-',
              s.keterangan || 'Peserta',
            ].map(
              (val, ci) =>
                new TableCell({
                  borders: thinBorder,
                  width: { size: sCols[ci].pct, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      alignment: ci === 0 || ci === 5 ? AlignmentType.CENTER : AlignmentType.LEFT,
                      children: [new TextRun({ text: val, size: 15, font: 'Times New Roman' })],
                    }),
                  ],
                })
            ),
          })
      ),
    ];
    children.push(
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: sRows }),
      new Paragraph({ spacing: { before: 240 }, children: [] }),
      makeLampiranSigWord()
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: F4_DOCX_WIDTH_TWIPS,
              height: F4_DOCX_HEIGHT_TWIPS,
            },
            margin: { top: 720, right: 800, bottom: 720, left: 800 },
          },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

export function parseSuratSkLampiranMeta(rawMeta: unknown): {
  lampiran_panitia: Array<{ ustadz_id?: number | null; nama: string; jabatan_dinas: string; jabatan_panitia: string }>;
  melibatkan_siswa: boolean;
  lampiran_siswa: Array<{
    siswa_id?: number | null;
    nama: string;
    nis: string;
    nisn: string;
    nik: string;
    jenis_kelamin: string;
    ttl: string;
    kelas: string;
    keterangan?: string;
  }>;
} {
  let obj: any = {};
  if (typeof rawMeta === 'string' && rawMeta.trim()) {
    try {
      obj = JSON.parse(rawMeta);
    } catch {
      obj = {};
    }
  } else if (rawMeta && typeof rawMeta === 'object') {
    obj = rawMeta;
  }
  const panitia = Array.isArray(obj.lampiran_panitia)
    ? obj.lampiran_panitia
        .map((p: any) => ({
          ustadz_id: p?.ustadz_id ? Number(p.ustadz_id) : null,
          nama: safeText(p?.nama, 150),
          jabatan_dinas: safeText(p?.jabatan_dinas, 150),
          jabatan_panitia: safeText(p?.jabatan_panitia, 150),
        }))
        .filter((p: any) => p.nama || p.jabatan_panitia)
    : [];
  const siswa = Array.isArray(obj.lampiran_siswa)
    ? obj.lampiran_siswa
        .map((s: any) => ({
          siswa_id: s?.siswa_id ? Number(s.siswa_id) : null,
          nama: safeText(s?.nama, 150),
          nis: safeText(s?.nis, 40),
          nisn: safeText(s?.nisn, 40),
          nik: safeText(s?.nik, 40),
          jenis_kelamin: safeText(s?.jenis_kelamin, 20),
          ttl: safeText(s?.ttl, 120),
          kelas: safeText(s?.kelas, 80),
          keterangan: safeText(s?.keterangan, 100),
        }))
        .filter((s: any) => s.nama)
    : [];
  return {
    lampiran_panitia: panitia,
    melibatkan_siswa: Boolean(obj.melibatkan_siswa),
    lampiran_siswa: siswa,
  };
}

async function buildDisposisiPdfBuffer(
  db: Database.Database,
  surat: any,
  disposisiList: any[]
): Promise<Buffer> {
  const info = getProfilForSurat(db, surat.jenjang_id);
  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT],
      margins: { top: 36, bottom: 42, left: 48, right: 48 },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 48;
    const right = F4_PDF_WIDTH_PT - 48;
    const width = right - left;
    let y = 32;

    const kopY = drawUploadedKopPdf(doc, info.profil?.kop_surat_path, left, right, y, 80);
    y = kopY !== null ? kopY + 6 : drawFallbackKopPdf(doc, info, left, right, y);

    doc.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text('LEMBAR DISPOSISI SURAT MASUK', left, y, {
      width,
      align: 'center',
    });
    y = doc.y + 12;

    // Metadata box
    const boxRows: Array<[string, string]> = [
      ['Surat Dari', surat.asal_tujuan || '-'],
      ['Nomor Surat', surat.nomor_surat || '-'],
      ['Tanggal Surat', formatTanggalSuratIndo(surat.tanggal_surat)],
      ['Tanggal Diterima', surat.tanggal_diterima ? formatTanggalSuratIndo(surat.tanggal_diterima) : '-'],
      ['Perihal', surat.perihal || '-'],
      ['Sifat Surat', surat.sifat || 'BIASA'],
      ['Ringkasan', surat.ringkasan_isi || '-'],
    ];
    for (const [k, v] of boxRows) {
      doc.rect(left, y, 130, 22).fillAndStroke('#F1F5F9', '#94A3B8');
      doc.rect(left + 130, y, width - 130, 22).strokeColor('#94A3B8').stroke();
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#1E293B').text(k, left + 8, y + 6, { width: 114 });
      doc.font('Helvetica').fontSize(9.5).fillColor('#0F172A').text(String(v).slice(0, 120), left + 138, y + 6, {
        width: width - 146,
        lineBreak: false,
      });
      y += 22;
    }

    y += 16;
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0F172A').text('RIWAYAT DISPOSISI & TINDAK LANJUT', left, y);
    y = doc.y + 8;

    if (disposisiList.length === 0) {
      doc.font('Helvetica-Oblique').fontSize(10).fillColor('#64748B').text('Belum ada disposisi tercatat.', left, y);
    } else {
      for (const d of disposisiList) {
        const cardH = 66;
        doc.roundedRect(left, y, width, cardH, 3).lineWidth(0.7).strokeColor('#94A3B8').stroke();
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(
          `Kepada: ${d.kepada_jabatan}${d.kepada_nama ? ` (${d.kepada_nama})` : ''}   •   Status: ${d.status}`,
          left + 10,
          y + 8,
          { width: width - 20 }
        );
        doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B').text(`Instruksi: ${d.instruksi}`, left + 10, y + 24, {
          width: width - 20,
        });
        doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(
          `Tanggal: ${formatTanggalSuratIndo(d.tanggal_disposisi)}${d.batas_waktu ? ` | Batas: ${formatTanggalSuratIndo(d.batas_waktu)}` : ''}${d.catatan_tindak_lanjut ? ` | Tindak lanjut: ${d.catatan_tindak_lanjut}` : ''}`,
          left + 10,
          y + 44,
          { width: width - 20 }
        );
        y += cardH + 8;
      }
    }

    doc.end();
  });
}

// Configure multer upload strictly under STORAGE_DIR/surat/<jenjangId>/<tahun>
const suratUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      return cb(new Error('Format file harus PDF, PNG, JPG, atau JPEG (maks. 10 MB).'));
    }
    cb(null, true);
  },
});

export function registerSuratRoutes(app: express.Express): void {
  // Public QR Verification endpoint (no auth required, safe HTML escaping, no private NIK/data leaked)
  app.get('/api/surat/verify/:kode', (req, res) => {
    const db = getDb();
    ensureSuratSchema(db);
    const kode = safeText(req.params.kode, 40).toUpperCase();
    const row = db
      .prepare(
        `SELECT s.id, s.jenjang_id, s.arah, s.nomor_surat, s.kode_klasifikasi, s.tanggal_surat,
                s.perihal, s.status_ttd, s.penandatangan_jabatan, s.penandatangan_nama,
                s.kode_verifikasi, j.nama as jenjang_nama, j.kode as jenjang_kode,
                p.nama_madrasah
         FROM surat_transaksi s
         JOIN jenjang j ON j.id = s.jenjang_id
         LEFT JOIN profil_madrasah p ON p.jenjang_id = s.jenjang_id
         WHERE UPPER(s.kode_verifikasi) = ? LIMIT 1`
      )
      .get(kode) as any;

    if (String(req.query.format || '').toLowerCase() === 'json') {
      if (!row) return res.status(404).json({ valid: false, error: 'Kode verifikasi tidak ditemukan.' });
      return res.json({
        valid: true,
        lembaga: row.nama_madrasah || row.jenjang_nama,
        jenjang_kode: row.jenjang_kode,
        nomor_surat: row.nomor_surat,
        jenis: row.arah,
        tanggal_surat: row.tanggal_surat,
        perihal: row.perihal,
        penandatangan: row.penandatangan_nama,
        jabatan: row.penandatangan_jabatan,
        status: row.status_ttd,
        kode_verifikasi: row.kode_verifikasi,
      });
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!row) {
      return res.status(404).send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verifikasi Surat</title><style>body{font-family:system-ui,sans-serif;background:#f1f5f9;margin:0;padding:24px;display:flex;justify-content:center}.card{background:#fff;border:1px solid #fecaca;border-radius:10px;max-width:480px;width:100%;padding:24px;box-shadow:0 4px 12px rgba(0,0,0,.06)}.badge{display:inline-block;padding:4px 10px;border-radius:6px;background:#fee2e2;color:#991b1b;font-weight:700;font-size:12px}</style></head><body><div class="card"><span class="badge">TIDAK DITEMUKAN</span><h2 style="margin:12px 0 8px;color:#0f172a">Dokumen Tidak Terdaftar</h2><p style="font-size:14px;color:#475569">Kode verifikasi <strong>${escapeHtml(kode)}</strong> tidak ditemukan dalam arsip persuratan resmi Yayasan.</p></div></body></html>`);
    }

    const lembaga = row.nama_madrasah || row.jenjang_nama;
    return res.send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verifikasi ${escapeHtml(row.nomor_surat)}</title><style>body{font-family:system-ui,sans-serif;background:#f1f5f9;margin:0;padding:24px;display:flex;justify-content:center}.card{background:#fff;border:1px solid #bbf7d0;border-radius:10px;max-width:520px;width:100%;padding:24px;box-shadow:0 4px 16px rgba(15,23,42,.08)}.badge{display:inline-block;padding:4px 10px;border-radius:6px;background:#dcfce7;color:#166534;font-weight:700;font-size:12px;letter-spacing:.4px}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:13.5px}td{padding:7px 4px;border-bottom:1px solid #e2e8f0;vertical-align:top}td:first-child{color:#64748b;width:36%}</style></head><body><div class="card"><span class="badge">✓ DOKUMEN SAH &amp; TERVERIFIKASI</span><h2 style="margin:12px 0 4px;color:#0f172a">${escapeHtml(lembaga)}</h2><p style="margin:0;color:#475569;font-size:13px">Kode Verifikasi: <strong>${escapeHtml(row.kode_verifikasi)}</strong></p><table><tr><td>Nomor Surat</td><td><strong>${escapeHtml(row.nomor_surat)}</strong></td></tr><tr><td>Jenis Dokumen</td><td>${escapeHtml(row.arah)} (${escapeHtml(row.kode_klasifikasi)})</td></tr><tr><td>Tanggal Surat</td><td>${escapeHtml(formatTanggalSuratIndo(row.tanggal_surat))}</td></tr><tr><td>Perihal</td><td>${escapeHtml(row.perihal)}</td></tr><tr><td>Penandatangan</td><td>${escapeHtml(row.penandatangan_nama || '-')} (${escapeHtml(row.penandatangan_jabatan || '-')})</td></tr><tr><td>Status</td><td>${escapeHtml(row.status_ttd)}</td></tr></table></div></body></html>`);
  });

  // 1. Settings, klasifikasi, templates & Kop preview info
  app.get('/api/surat/meta', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const pengaturan = getSuratPengaturan(db, jenjangId);
    const klasifikasi = db
      .prepare('SELECT * FROM surat_klasifikasi WHERE jenjang_id = ? ORDER BY urutan ASC, kode ASC')
      .all(jenjangId);
    const templates = db
      .prepare('SELECT * FROM surat_template WHERE jenjang_id = ? AND aktif = 1 ORDER BY jenis_target ASC, is_system DESC, nama ASC')
      .all(jenjangId);
    const info = getProfilForSurat(db, jenjangId);
    const tahunNow = new Date().getFullYear();
    const previewNomor = peekNextNomorSurat(db, {
      jenjangId,
      kodeKlasifikasi: safeText(req.query.kode_klasifikasi || 'SK', 20) || 'SK',
      tanggalSurat: safeText(req.query.tanggal || '', 20) || undefined,
    });
    res.json({
      pengaturan,
      klasifikasi,
      templates,
      previewNomor,
      tahunMasehi: tahunNow,
      profil: {
        nama_madrasah: info.namaLembaga,
        nama_yayasan: info.namaYayasan,
        alamat: info.alamat,
        kop_surat_path: info.profil?.kop_surat_path || '',
        logo_path: info.profil?.logo_path || '',
        stempel_path: info.profil?.stempel_path || '',
        nama_kepala: info.profil?.nama_kepala || '',
        nama_bendahara: info.profil?.nama_bendahara || '',
      },
    });
  });

  app.put('/api/surat/pengaturan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    getSuratPengaturan(db, jenjangId);

    const kodeUnit = safeText(req.body?.kode_unit, 40).replace(/\s+/g, '');
    const formatNomor = safeText(req.body?.format_nomor, 120) || '{NO}/{KODE_UNIT}/{KODE_JENIS}/{ROMAWI}/{TAHUN}';
    const modePenomoran = req.body?.mode_penomoran === 'PER_JENIS' ? 'PER_JENIS' : 'PER_JENJANG_TAHUN';
    const aktifQr = req.body?.aktif_qr ? 1 : 0;
    const gunakanStempel = req.body?.gunakan_stempel ? 1 : 0;
    const kotaSurat = safeText(req.body?.kota_surat, 80);
    const jabTtd = safeText(req.body?.jabatan_penandatangan, 100);
    const namaTtd = safeText(req.body?.nama_penandatangan, 120);
    const nipTtd = safeText(req.body?.nip_penandatangan, 60);
    const catatanKaki = safeText(req.body?.catatan_kaki, 250);

    if (!kodeUnit) return res.status(400).json({ error: 'Kode unit surat wajib diisi (mis. YPB.MTS.MH).' });

    db.prepare(
      `UPDATE surat_pengaturan SET
         kode_unit = ?, format_nomor = ?, mode_penomoran = ?, aktif_qr = ?, gunakan_stempel = ?,
         kota_surat = ?, jabatan_penandatangan = ?, nama_penandatangan = ?, nip_penandatangan = ?,
         catatan_kaki = ?, updated_at = datetime('now', 'localtime')
       WHERE jenjang_id = ?`
    ).run(kodeUnit, formatNomor, modePenomoran, aktifQr, gunakanStempel, kotaSurat, jabTtd, namaTtd, nipTtd, catatanKaki, jenjangId);

    logAudit(db, actor.id, 'UBAH_PENGATURAN_SURAT', 'surat_pengaturan', jenjangId, `Kode unit surat diubah ke ${kodeUnit} (${modePenomoran})`, jenjangId);
    res.json({ ok: true, pengaturan: getSuratPengaturan(db, jenjangId) });
  });

  // Klasifikasi CRUD
  app.post('/api/surat/klasifikasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    ensureSuratSchema(db);

    const kode = safeText(req.body?.kode, 20).replace(/\s+/g, '');
    const nama = safeText(req.body?.nama, 120);
    const kelompok = ['KELUAR', 'KETERANGAN', 'SK'].includes(String(req.body?.kelompok || '').toUpperCase())
      ? String(req.body.kelompok).toUpperCase()
      : 'KELUAR';
    if (!kode || !nama) return res.status(400).json({ error: 'Kode dan nama klasifikasi wajib diisi.' });

    db.prepare(
      `INSERT INTO surat_klasifikasi (jenjang_id, kode, nama, kelompok, urutan, aktif)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(jenjang_id, kode) DO UPDATE SET nama = excluded.nama, kelompok = excluded.kelompok, aktif = 1`
    ).run(jenjangId, kode, nama, kelompok, Number(req.body?.urutan || 50));

    res.json({
      ok: true,
      items: db.prepare('SELECT * FROM surat_klasifikasi WHERE jenjang_id = ? ORDER BY urutan ASC, kode ASC').all(jenjangId),
    });
  });

  // Template CRUD
  app.post('/api/surat/template', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    ensureSuratSchema(db);

    const nama = safeText(req.body?.nama, 120);
    const jenisTarget = ['KELUAR', 'KETERANGAN', 'SK'].includes(String(req.body?.jenis_target || '').toUpperCase())
      ? String(req.body.jenis_target).toUpperCase()
      : 'KELUAR';
    const kodeKlasifikasi = safeText(req.body?.kode_klasifikasi || 'SK', 20);
    const perihalDefault = safeText(req.body?.perihal_default, 200);
    const isiTemplate = safeBody(req.body?.isi_template, 20000);
    const editId = Number(req.body?.id || 0);

    if (!nama || !isiTemplate) return res.status(400).json({ error: 'Nama template dan isi template wajib diisi.' });

    if (editId > 0) {
      const existing = db.prepare('SELECT id, jenjang_id FROM surat_template WHERE id = ?').get(editId) as
        | { id: number; jenjang_id: number }
        | undefined;
      if (!existing) return res.status(404).json({ error: 'Template tidak ditemukan.' });
      if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
      db.prepare(
        `UPDATE surat_template SET nama = ?, jenis_target = ?, kode_klasifikasi = ?, perihal_default = ?, isi_template = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nama, jenisTarget, kodeKlasifikasi, perihalDefault, isiTemplate, editId);
    } else {
      const kodeTemplate = `TPL_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO surat_template (jenjang_id, kode_template, nama, jenis_target, kode_klasifikasi, perihal_default, isi_template, is_system, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)`
      ).run(jenjangId, kodeTemplate, nama, jenisTarget, kodeKlasifikasi, perihalDefault, isiTemplate);
    }
    res.json({
      ok: true,
      items: db.prepare('SELECT * FROM surat_template WHERE jenjang_id = ? AND aktif = 1 ORDER BY jenis_target ASC, is_system DESC, nama ASC').all(jenjangId),
    });
  });

  app.get('/api/surat/preview-nomor', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const result = peekNextNomorSurat(db, {
      jenjangId,
      kodeKlasifikasi: safeText(req.query.kode_klasifikasi || 'SK', 20) || 'SK',
      tanggalSurat: safeText(req.query.tanggal || '', 20) || undefined,
    });
    res.json(result);
  });

  // Lookup Siswa / Santri / Guru / Ustadz for 1-click Surat Keterangan generator
  app.get('/api/surat/lookup-orang', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const tipe = String(req.query.tipe || 'SISWA').toUpperCase() === 'USTADZ' ? 'USTADZ' : 'SISWA';
    const q = safeText(req.query.q || '', 80).toLowerCase();
    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;

    if (tipe === 'USTADZ') {
      const rows = db
        .prepare(
          `SELECT id, nama, nik, nuptk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir, jabatan, mapel_diampu,
                  alamat, desa, kecamatan, kabupaten, nomor_induk_guru, aktif
           FROM ustadz
           WHERE jenjang_id = ?
             AND (? = '' OR LOWER(nama) LIKE ? OR LOWER(nik) LIKE ? OR LOWER(nuptk) LIKE ?)
           ORDER BY aktif DESC, nama ASC LIMIT 100`
        )
        .all(jenjangId, q, `%${q}%`, `%${q}%`, `%${q}%`) as any[];
      return res.json({
        tipe: 'USTADZ',
        items: rows.map((u) => ({
          id: u.id,
          nama: u.nama,
          jenis_kelamin: u.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki',
          nik: u.nik || '',
          nis: u.nomor_induk_guru || '',
          nisn: u.nuptk || '',
          nuptk: u.nuptk || u.nip || '',
          ttl: [u.tempat_lahir, u.tanggal_lahir ? formatTanggalSuratIndo(u.tanggal_lahir) : ''].filter(Boolean).join(', '),
          kelas_atau_jabatan: u.jabatan || u.mapel_diampu || 'Guru / Ustadz',
          nama_ortu: '',
          alamat: [u.alamat, u.desa, u.kecamatan, u.kabupaten].filter(Boolean).join(', '),
        })),
      });
    }

    const kelasIdFilter = Number(req.query.kelas_id || 0);
    const limit = Math.max(10, Math.min(500, Number(req.query.limit || 200)));
    const rows = db
      .prepare(
        `SELECT s.id, s.nama, s.nik, s.nis, s.nisn, s.jenis_kelamin, s.tempat_lahir, s.tanggal_lahir,
                s.nama_ayah, s.nama_ibu, s.nama_wali, s.alamat, s.desa, s.kecamatan, s.kabupaten,
                s.status, s.kelas_id, k.tingkat, k.nama_kelas
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE s.jenjang_id = ?
           AND (? = 0 OR s.kelas_id = ?)
           AND (? = '' OR LOWER(s.nama) LIKE ? OR LOWER(s.nis) LIKE ? OR LOWER(s.nisn) LIKE ? OR LOWER(s.nik) LIKE ?)
         ORDER BY CASE WHEN s.status = 'AKTIF' THEN 0 ELSE 1 END, k.tingkat ASC, k.nama_kelas ASC, s.nama ASC LIMIT ?`
      )
      .all(jenjangId, kelasIdFilter, kelasIdFilter, q, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, limit) as any[];
    res.json({
      tipe: 'SISWA',
      items: rows.map((s) => ({
        id: s.id,
        nama: s.nama,
        jenis_kelamin: s.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki',
        nik: s.nik || '',
        nis: s.nis || '',
        nisn: s.nisn || '',
        nuptk: '',
        ttl: [s.tempat_lahir, s.tanggal_lahir ? formatTanggalSuratIndo(s.tanggal_lahir) : ''].filter(Boolean).join(', '),
        kelas_id: s.kelas_id ?? null,
        kelas_atau_jabatan: formatRombelLabelLocal(s.tingkat, s.nama_kelas, jRow?.kode) || 'Belum ditempatkan',
        nama_ortu: s.nama_ayah || s.nama_wali || s.nama_ibu || '',
        alamat: [s.alamat, s.desa, s.kecamatan, s.kabupaten].filter(Boolean).join(', '),
        status: s.status,
      })),
    });
  });

  app.get('/api/surat/lookup-kelas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const rows = db
      .prepare(
        `SELECT k.id, k.tingkat, k.nama_kelas, k.tahun,
                (SELECT COUNT(*) FROM siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF') as siswa_aktif
         FROM santri_kelas k
         WHERE k.jenjang_id = ? AND k.aktif = 1
         ORDER BY k.tahun DESC, k.tingkat ASC, k.nama_kelas ASC`
      )
      .all(jenjangId) as any[];
    res.json({
      items: rows.map((k) => ({
        id: k.id,
        label: formatRombelLabelLocal(k.tingkat, k.nama_kelas, jRow?.kode),
        tahun: k.tahun,
        siswa_aktif: Number(k.siswa_aktif || 0),
      })),
    });
  });

  // Lookup existing Lampiran Kegiatan (Undangan / Surat Tugas) so TU can register them into Buku Surat Keluar
  app.get('/api/surat/lampiran-options', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const rows = db
      .prepare(
        `SELECT id, jenis, nomor_dokumen, judul, tanggal, tempat, agenda_uraian
         FROM lampiran_kegiatan
         WHERE jenjang_id = ?
         ORDER BY tanggal DESC, id DESC LIMIT 40`
      )
      .all(jenjangId);
    res.json({ items: rows });
  });

  // List letters (filterable by arah, tahun_masehi, bulan, kode_klasifikasi, status_ttd, q)
  app.get('/api/surat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    ensureSuratSchema(db);

    const arah = safeText(req.query.arah || '', 20).toUpperCase();
    const tahun = Number(req.query.tahun || 0);
    const bulan = Number(req.query.bulan || 0);
    const kodeKlasifikasi = safeText(req.query.kode_klasifikasi || '', 20);
    const statusTtd = safeText(req.query.status_ttd || '', 20).toUpperCase();
    const q = safeText(req.query.q || '', 100).toLowerCase();

    const where: string[] = ['s.jenjang_id = ?'];
    const params: any[] = [jenjangId];

    if (arah && ALLOWED_ARAH.has(arah)) {
      where.push('s.arah = ?');
      params.push(arah);
    }
    if (tahun >= 2000 && tahun <= 2100) {
      where.push('s.tahun_masehi = ?');
      params.push(tahun);
    }
    if (bulan >= 1 && bulan <= 12) {
      where.push('s.bulan_masehi = ?');
      params.push(bulan);
    }
    if (kodeKlasifikasi) {
      where.push('UPPER(s.kode_klasifikasi) = UPPER(?)');
      params.push(kodeKlasifikasi);
    }
    if (statusTtd && ALLOWED_STATUS_TTD.has(statusTtd)) {
      where.push('s.status_ttd = ?');
      params.push(statusTtd);
    }
    if (q) {
      where.push('(LOWER(s.nomor_surat) LIKE ? OR LOWER(s.perihal) LIKE ? OR LOWER(s.asal_tujuan) LIKE ? OR LOWER(s.ref_entity_nama) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }

    const rows = db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM surat_disposisi d WHERE d.surat_id = s.id) as disposisi_count,
                (SELECT COUNT(*) FROM surat_disposisi d WHERE d.surat_id = s.id AND d.status != 'SELESAI') as disposisi_open_count
         FROM surat_transaksi s
         WHERE ${where.join(' AND ')}
         ORDER BY s.tanggal_surat DESC, s.id DESC`
      )
      .all(...params);

    // Summary counts for active unit & optional calendar year
    const sumYear = tahun >= 2000 ? tahun : new Date().getFullYear();
    const counts = db
      .prepare(
        `SELECT arah, COUNT(*) as c FROM surat_transaksi WHERE jenjang_id = ? AND tahun_masehi = ? GROUP BY arah`
      )
      .all(jenjangId, sumYear) as Array<{ arah: string; c: number }>;
    const summary: Record<string, number> = { MASUK: 0, KELUAR: 0, SK: 0, KETERANGAN: 0 };
    for (const c of counts) summary[c.arah] = Number(c.c || 0);

    const openDisposisiRow = db
      .prepare(`SELECT COUNT(*) as c FROM surat_disposisi WHERE jenjang_id = ? AND status != 'SELESAI'`)
      .get(jenjangId) as { c: number };

    // Years present in archive for filter dropdown
    const years = (
      db
        .prepare('SELECT DISTINCT tahun_masehi FROM surat_transaksi WHERE jenjang_id = ? ORDER BY tahun_masehi DESC')
        .all(jenjangId) as Array<{ tahun_masehi: number }>
    ).map((r) => r.tahun_masehi);
    if (!years.includes(new Date().getFullYear())) years.unshift(new Date().getFullYear());

    res.json({
      rows,
      summary: {
        ...summary,
        total: summary.MASUK + summary.KELUAR + summary.SK + summary.KETERANGAN,
        disposisi_open: Number(openDisposisiRow?.c || 0),
        tahun_masehi: sumYear,
      },
      years,
    });
  });

  // Create new letter (auto-number for KELUAR/SK/KETERANGAN resetting each calendar year!)
  app.post('/api/surat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const settings = getSuratPengaturan(db, jenjangId);

    const arahRaw = safeText(req.body?.arah || 'KELUAR', 20).toUpperCase();
    if (!ALLOWED_ARAH.has(arahRaw)) return res.status(400).json({ error: 'Jenis surat tidak valid.' });
    const arah = arahRaw as SuratArah;

    const perihal = safeText(req.body?.perihal, 250);
    if (!perihal) return res.status(400).json({ error: 'Perihal surat wajib diisi.' });

    const tanggalSurat = safeText(req.body?.tanggal_surat, 20) || new Date().toISOString().slice(0, 10);
    const { tahun, bulan } = parseYearMonth(tanggalSurat);
    const kodeKlasifikasi =
      safeText(req.body?.kode_klasifikasi, 20) ||
      (arah === 'SK' ? 'SKep' : arah === 'KETERANGAN' ? 'SK' : 'SP');
    const sifat = ALLOWED_SIFAT.has(String(req.body?.sifat || '').toUpperCase())
      ? String(req.body.sifat).toUpperCase()
      : 'BIASA';
    const statusTtd = ALLOWED_STATUS_TTD.has(String(req.body?.status_ttd || '').toUpperCase())
      ? String(req.body.status_ttd).toUpperCase()
      : arah === 'MASUK'
      ? 'ARSIP'
      : 'DISETUJUI';

    try {
      const created = db.transaction(() => {
        let nomorUrut = 0;
        let nomorSurat = safeText(req.body?.nomor_surat, 120);
        if (arah === 'MASUK') {
          if (!nomorSurat) throw new Error('Nomor surat masuk dari pengirim wajib diisi.');
        } else {
          const auto = peekNextNomorSurat(db, {
            jenjangId,
            kodeKlasifikasi,
            tanggalSurat,
            arah,
          });
          nomorUrut = auto.nomorUrut;
          if (!nomorSurat || Boolean(req.body?.auto_nomor !== false && !req.body?.manual_nomor)) {
            nomorSurat = auto.nomorSurat;
          }
        }

        const kodeVerifikasi = arah === 'MASUK' ? null : generateVerificationCode();
        const info = db
          .prepare(
            `INSERT INTO surat_transaksi (
               jenjang_id, arah, tahun_masehi, bulan_masehi, nomor_urut, nomor_surat, kode_klasifikasi,
               tanggal_surat, tanggal_diterima, asal_tujuan, perihal, ringkasan_isi, sifat,
               penandatangan_jabatan, penandatangan_nama, penandatangan_nip, status_ttd,
               ref_entity_type, ref_entity_id, ref_entity_nama, lampiran_teks,
               kode_verifikasi, meta_json, created_by, created_by_nama
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            jenjangId,
            arah,
            tahun,
            bulan,
            nomorUrut,
            nomorSurat,
            kodeKlasifikasi,
            tanggalSurat,
            safeText(req.body?.tanggal_diterima, 20),
            safeText(req.body?.asal_tujuan, 200),
            perihal,
            safeBody(req.body?.ringkasan_isi, 30000),
            sifat,
            safeText(req.body?.penandatangan_jabatan, 100) || settings.jabatan_penandatangan || '',
            safeText(req.body?.penandatangan_nama, 120) || settings.nama_penandatangan || '',
            safeText(req.body?.penandatangan_nip, 60) || settings.nip_penandatangan || '',
            statusTtd,
            safeText(req.body?.ref_entity_type, 30),
            req.body?.ref_entity_id ? Number(req.body.ref_entity_id) : null,
            safeText(req.body?.ref_entity_nama, 150),
            safeText(req.body?.lampiran_teks, 80) || '-',
            kodeVerifikasi,
            typeof req.body?.meta_json === 'string' ? req.body.meta_json : JSON.stringify(req.body?.meta || {}),
            actor.id,
            actor.nama || actor.username || ''
          );
        const id = Number(info.lastInsertRowid);
        return db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
      })();

      logAudit(db, actor.id, `TAMBAH_SURAT_${arah}`, 'surat_transaksi', created.id, `${created.nomor_surat} — ${created.perihal}`, jenjangId);
      res.status(201).json({ ok: true, row: created });
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Gagal menyimpan surat.' });
    }
  });

  app.put('/api/surat/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;

    const perihal = safeText(req.body?.perihal ?? existing.perihal, 250);
    if (!perihal) return res.status(400).json({ error: 'Perihal surat wajib diisi.' });
    const tanggalSurat = safeText(req.body?.tanggal_surat ?? existing.tanggal_surat, 20);
    const { tahun, bulan } = parseYearMonth(tanggalSurat);
    const sifat = ALLOWED_SIFAT.has(String(req.body?.sifat ?? existing.sifat).toUpperCase())
      ? String(req.body?.sifat ?? existing.sifat).toUpperCase()
      : existing.sifat;
    const statusTtd = ALLOWED_STATUS_TTD.has(String(req.body?.status_ttd ?? existing.status_ttd).toUpperCase())
      ? String(req.body?.status_ttd ?? existing.status_ttd).toUpperCase()
      : existing.status_ttd;

    const nextMetaJson =
      req.body?.meta_json !== undefined
        ? typeof req.body.meta_json === 'string'
          ? req.body.meta_json
          : JSON.stringify(req.body.meta_json || {})
        : req.body?.meta !== undefined
        ? JSON.stringify(req.body.meta || {})
        : existing.meta_json || '{}';

    db.prepare(
      `UPDATE surat_transaksi SET
         nomor_surat = ?, kode_klasifikasi = ?, tanggal_surat = ?, tahun_masehi = ?, bulan_masehi = ?,
         tanggal_diterima = ?, asal_tujuan = ?, perihal = ?, ringkasan_isi = ?, sifat = ?,
         penandatangan_jabatan = ?, penandatangan_nama = ?, penandatangan_nip = ?,
         status_ttd = ?, lampiran_teks = ?, meta_json = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      safeText(req.body?.nomor_surat ?? existing.nomor_surat, 120),
      safeText(req.body?.kode_klasifikasi ?? existing.kode_klasifikasi, 20),
      tanggalSurat,
      tahun,
      bulan,
      safeText(req.body?.tanggal_diterima ?? existing.tanggal_diterima, 20),
      safeText(req.body?.asal_tujuan ?? existing.asal_tujuan, 200),
      perihal,
      safeBody(req.body?.ringkasan_isi ?? existing.ringkasan_isi, 30000),
      sifat,
      safeText(req.body?.penandatangan_jabatan ?? existing.penandatangan_jabatan, 100),
      safeText(req.body?.penandatangan_nama ?? existing.penandatangan_nama, 120),
      safeText(req.body?.penandatangan_nip ?? existing.penandatangan_nip, 60),
      statusTtd,
      safeText(req.body?.lampiran_teks ?? existing.lampiran_teks, 80) || '-',
      nextMetaJson,
      id
    );
    const updated = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id);
    logAudit(db, actor.id, 'UBAH_SURAT', 'surat_transaksi', id, `Perbarui surat ${existing.nomor_surat}`, existing.jenjang_id);
    res.json({ ok: true, row: updated });
  });

  app.delete('/api/surat/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;

    db.prepare('DELETE FROM surat_transaksi WHERE id = ?').run(id);
    if (existing.file_path) {
      const storageRoot = path.resolve(STORAGE_DIR);
      const abs = path.resolve(storageRoot, String(existing.file_path).replace(/^\/+/, ''));
      if (abs.startsWith(storageRoot + path.sep) && fs.existsSync(abs)) {
        try {
          fs.unlinkSync(abs);
        } catch {
          // ignore
        }
      }
    }
    logAudit(db, actor.id, 'HAPUS_SURAT', 'surat_transaksi', id, `Hapus surat ${existing.nomor_surat}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  // Upload scan PDF / image attachment for incoming/archived letter
  app.post('/api/surat/:id/upload-file', (req, res, next) => {
    suratUpload.single('file')(req, res, (err: any) => {
      if (err) return res.status(400).json({ error: err?.message || 'Upload gagal.' });
      next();
    });
  }, (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!req.file) return res.status(400).json({ error: 'File scan tidak ditemukan.' });

    const ext = path.extname(req.file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      return res.status(400).json({ error: 'Format file tidak didukung (PDF/PNG/JPG/JPEG).' });
    }
    const relDir = path.join('surat', String(existing.jenjang_id), String(existing.tahun_masehi));
    const absDir = path.resolve(STORAGE_DIR, relDir);
    fs.mkdirSync(absDir, { recursive: true });
    const safeName = `${crypto.randomUUID()}${ext}`;
    const absFile = path.join(absDir, safeName);
    fs.writeFileSync(absFile, req.file.buffer);
    const relPath = path.join(relDir, safeName).replace(/\\/g, '/');

    db.prepare(
      `UPDATE surat_transaksi SET file_path = ?, file_nama = ?, file_ukuran = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(relPath, safeText(req.file.originalname, 180), req.file.size, id);
    res.json({ ok: true, file_path: relPath, file_nama: req.file.originalname, file_ukuran: req.file.size });
  });

  app.get('/api/surat/:id/file', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!existing || !existing.file_path) return res.status(404).json({ error: 'Lampiran file belum tersedia.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const storageRoot = path.resolve(STORAGE_DIR);
    const abs = path.resolve(storageRoot, String(existing.file_path).replace(/^\/+/, ''));
    if (!abs.startsWith(storageRoot + path.sep) || !fs.existsSync(abs)) {
      return res.status(404).json({ error: 'File arsip tidak ditemukan di server.' });
    }
    res.download(abs, existing.file_nama || path.basename(abs));
  });

  // PDF (F4) & Word (.docx F4) exports with embedded QR Code
  app.get('/api/surat/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const surat = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!surat) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, surat.jenjang_id, res)) return;
    try {
      const verifyUrl = surat.kode_verifikasi ? `${getBaseUrlFromReq(req)}/api/surat/verify/${surat.kode_verifikasi}` : undefined;
      const buf = await buildF4SuratPdfBuffer(db, surat, { verifyUrl });
      const fileSlug = String(surat.nomor_surat || `surat-${id}`).replace(/[^a-zA-Z0-9._-]+/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${fileSlug}_F4.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat PDF surat.' });
    }
  });

  app.get('/api/surat/:id/docx', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const surat = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!surat) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, surat.jenjang_id, res)) return;
    try {
      const verifyUrl = surat.kode_verifikasi ? `${getBaseUrlFromReq(req)}/api/surat/verify/${surat.kode_verifikasi}` : undefined;
      const buf = await buildF4SuratDocxBuffer(db, surat, { verifyUrl });
      const fileSlug = String(surat.nomor_surat || `surat-${id}`).replace(/[^a-zA-Z0-9._-]+/g, '_');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${fileSlug}_F4.docx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat file Word surat.' });
    }
  });

  // Disposisi CRUD & PDF
  app.get('/api/surat/:id/disposisi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const surat = db.prepare('SELECT id, jenjang_id FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!surat) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, surat.jenjang_id, res)) return;
    const items = db.prepare('SELECT * FROM surat_disposisi WHERE surat_id = ? ORDER BY id DESC').all(id);
    res.json({ items });
  });

  app.post('/api/surat/:id/disposisi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const surat = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!surat) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, surat.jenjang_id, res)) return;

    const instruksi = safeText(req.body?.instruksi, 1000);
    const kepadaJabatan = safeText(req.body?.kepada_jabatan, 120);
    if (!instruksi || !kepadaJabatan) {
      return res.status(400).json({ error: 'Tujuan disposisi dan instruksi wajib diisi.' });
    }
    const status = ALLOWED_DISPOSISI_STATUS.has(String(req.body?.status || '').toUpperCase())
      ? String(req.body.status).toUpperCase()
      : 'BELUM';

    db.prepare(
      `INSERT INTO surat_disposisi (
         surat_id, jenjang_id, dari_nama, kepada_jabatan, kepada_nama, instruksi,
         batas_waktu, status, catatan_tindak_lanjut, tanggal_disposisi, actor_id, actor_nama
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      surat.jenjang_id,
      safeText(req.body?.dari_nama, 120) || actor.nama || 'Pimpinan Lembaga',
      kepadaJabatan,
      safeText(req.body?.kepada_nama, 120),
      instruksi,
      safeText(req.body?.batas_waktu, 20),
      status,
      safeText(req.body?.catatan_tindak_lanjut, 500),
      safeText(req.body?.tanggal_disposisi, 20) || new Date().toISOString().slice(0, 10),
      actor.id,
      actor.nama || actor.username || ''
    );
    const items = db.prepare('SELECT * FROM surat_disposisi WHERE surat_id = ? ORDER BY id DESC').all(id);
    res.status(201).json({ ok: true, items });
  });

  app.patch('/api/surat/disposisi/:dispId', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_SURAT_ROLES, res)) return;
    const db = getDb();
    ensureSuratSchema(db);
    const dispId = Number(req.params.dispId);
    const d = db.prepare('SELECT * FROM surat_disposisi WHERE id = ?').get(dispId) as any;
    if (!d) return res.status(404).json({ error: 'Disposisi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, d.jenjang_id, res)) return;
    const status = ALLOWED_DISPOSISI_STATUS.has(String(req.body?.status || '').toUpperCase())
      ? String(req.body.status).toUpperCase()
      : d.status;
    db.prepare(
      `UPDATE surat_disposisi SET
         status = ?,
         catatan_tindak_lanjut = ?,
         tanggal_selesai = CASE WHEN ? = 'SELESAI' THEN date('now', 'localtime') ELSE tanggal_selesai END
       WHERE id = ?`
    ).run(status, safeText(req.body?.catatan_tindak_lanjut ?? d.catatan_tindak_lanjut, 500), status, dispId);
    res.json({ ok: true, row: db.prepare('SELECT * FROM surat_disposisi WHERE id = ?').get(dispId) });
  });

  app.get('/api/surat/:id/disposisi/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    ensureSuratSchema(db);
    const id = Number(req.params.id);
    const surat = db.prepare('SELECT * FROM surat_transaksi WHERE id = ?').get(id) as any;
    if (!surat) return res.status(404).json({ error: 'Surat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, surat.jenjang_id, res)) return;
    const disposisiList = db.prepare('SELECT * FROM surat_disposisi WHERE surat_id = ? ORDER BY id ASC').all(id);
    const buf = await buildDisposisiPdfBuffer(db, surat, disposisiList);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Disposisi_${id}_F4.pdf"`);
    res.send(buf);
  });

  // Archive & all dispositions list
  app.get('/api/surat/disposisi-semua', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    ensureSuratSchema(db);
    const rows = db
      .prepare(
        `SELECT d.*, s.nomor_surat, s.perihal, s.asal_tujuan, s.tanggal_surat
         FROM surat_disposisi d
         JOIN surat_transaksi s ON s.id = d.surat_id
         WHERE d.jenjang_id = ?
         ORDER BY CASE WHEN d.status != 'SELESAI' THEN 0 ELSE 1 END, d.id DESC`
      )
      .all(jenjangId);
    res.json({ rows });
  });

  // Unified Buku Agenda & Rekap Excel Export
  app.get('/api/surat/export-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    ensureSuratSchema(db);
    const info = getProfilForSurat(db, jenjangId);
    const tahun = Number(req.query.tahun || 0);
    const where = tahun >= 2000 ? 'WHERE jenjang_id = ? AND tahun_masehi = ?' : 'WHERE jenjang_id = ?';
    const params = tahun >= 2000 ? [jenjangId, tahun] : [jenjangId];
    const rows = db
      .prepare(`SELECT * FROM surat_transaksi ${where} ORDER BY tanggal_surat ASC, id ASC`)
      .all(...params) as any[];

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Buku Agenda Persuratan');
    ws.addRow([`BUKU INDUK AGENDA PERSURATAN — ${info.namaLembaga.toUpperCase()}`]);
    ws.addRow([`Filter Tahun Masehi: ${tahun >= 2000 ? tahun : 'Semua Tahun'} • Dicetak: ${formatTanggalSuratIndo()}`]);
    ws.addRow([]);
    ws.addRow([
      'No',
      'Jenis',
      'Nomor Surat',
      'Klasifikasi',
      'Tanggal Surat',
      'Asal / Tujuan',
      'Perihal',
      'Sifat',
      'Status TTD',
      'Penandatangan',
      'Kode Verifikasi QR',
    ]);
    ws.getRow(1).font = { bold: true, size: 13 };
    ws.getRow(4).font = { bold: true };
    rows.forEach((r, idx) => {
      ws.addRow([
        idx + 1,
        r.arah,
        r.nomor_surat,
        r.kode_klasifikasi,
        r.tanggal_surat,
        r.asal_tujuan || '-',
        r.perihal,
        r.sifat,
        r.status_ttd,
        r.penandatangan_nama || '-',
        r.kode_verifikasi || '-',
      ]);
    });
    ws.columns.forEach((col, i) => {
      col.width = [5, 13, 28, 12, 14, 24, 34, 11, 14, 22, 18][i] || 15;
    });

    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Buku_Agenda_Surat_${info.jenjang?.kode || jenjangId}_${tahun >= 2000 ? tahun : 'ALL'}.xlsx"`
    );
    res.send(Buffer.from(buf));
  });
}
