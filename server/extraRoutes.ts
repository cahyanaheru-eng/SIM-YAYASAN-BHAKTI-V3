import type express from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import path from 'path';
import bcrypt from 'bcryptjs';
import {
  KURIKULUM_MAPEL_CATALOG,
  STORAGE_DIR,
  createNigAllocator,
  getDb,
  getTahunFromReq,
  generateNextNumber,
  logAudit,
  rebuildBukuKas,
  recordUstadzRiwayat,
  syncKelasStudentCounts,
  syncCentralPeopleRegistry,
  upsertCentralPersonForUnit,
} from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import { getSemesterFromReq, syncSingleSiswaRiwayat } from './akademik.ts';
import {
  findCurriculumPresetByName,
  getUnitCurriculums,
  JENIS_MAPEL_LABELS,
  normalizeCurriculumAlias,
  normalizeJenisMapel,
  STRICT_CURRICULUM_UNITS,
  summarizeMapelList,
} from './kurikulumCatalog.ts';
import { cleanIdentityCode, isNonEmptyIdentity } from './inputCepatLogic.ts';
import {
  createCrossUnitGuruAssignments,
  ensureLinkedStudentEnrollments,
  resolveRequestedLinkedTargetIds,
  syncGuruBiodataAcrossUnits,
  syncSiswaBiodataAcrossUnits,
} from './yayasanSync.ts';
import {
  EDITABLE_SECTION_META,
  generateBeritaAcaraKasPdf,
  generateHonorUstadzPdf,
  generateInventarisPdf,
  generateLampiranKegiatanPdf,
  generateSingleDraftPdf,
  generateSingleDraftWordDocx,
  getAllSpjDrafts,
  resetSpjDraftSection,
  saveSpjDraftSection,
} from './lpjDrafts.ts';
import { getTahapInfo, isMadinUlaOrWustha, normalizeReportTahap, shouldZeroPriorStage } from './reportStage.ts';
import {
  buildDefaultPaketRapatDetail,
  generatePaketRapatDocx,
  generatePaketRapatPdf,
  parsePaketRapatDetail,
  sanitizePaketRapatDetail,
} from './paketRapat.ts';
import {
  buildDefaultBastDetail,
  buildDefaultSuratTugasDetail,
  generateBastDocx,
  generateBastPdf,
  generateSuratTugasDocx,
  generateSuratTugasPdf,
  parseBastDetail,
  parseSuratTugasDetail,
  sanitizeBastDetail,
  sanitizeSuratTugasDetail,
} from './sppdBast.ts';
import {
  generateRkbNphdExcel,
  getOrInitRkbNphd,
  pullRkbFromAlokasi,
  saveRkbNphd,
  syncRkbToAlokasiAndPagu,
} from './rkbNphd.ts';
import { assertStageMutationAllowed } from './tahapLifecycle.ts';
import {
  ensureAllSkLembaga,
  ensureAllSkUstadz,
  ensureSkForUstadz,
  generateAllSkPdf,
  generateAllSkWordDocx,
  generateSingleSkLembagaPdf,
  generateSingleSkLembagaWordDocx,
  generateSingleSkPdf,
  generateSingleSkWordDocx,
  getAllSkLembaga,
  getAllSkUstadz,
  getSkLembagaByJenis,
  getSkUstadzById,
  getSkUstadzMassalStatus,
  issueSkMassal,
  updateSkLembaga,
  updateSkUstadz,
  type SkLembagaJenis,
} from './skUstadz.ts';
import {
  generateDivisiProfilPdf,
  generateDivisiProfilWordDocx,
  getDivisiProfilDocs,
  resetDivisiProfilDocs,
  saveDivisiProfilDocs,
  type DivisiDokumenBagian,
} from './divisiProfilDocs.ts';
import { buildPengeluaranExcelTemplate, importPengeluaranFromWorkbook } from './transaksiExcel.ts';
import { createHonorKolektif } from './honorPayroll.ts';
import {
  getPreFlightAndWorkspaceSummary,
  quickFixProfilFields,
  quickFixSiswaIdentitas,
} from './preflight.ts';
import {
  computeSpjResetPreview,
  executeSpjReset,
  normalizeResetTahap,
  resolveResetJenjangIds,
  type SpjResetScope,
} from './spjReset.ts';

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.xlsx') {
      cb(null, true);
    } else {
      cb(new Error('Hanya file Excel (.xlsx) yang diizinkan untuk impor data.'));
    }
  },
});

export function cellText(cellValue: any): string {
  if (cellValue === null || cellValue === undefined) return '';
  if (cellValue instanceof Date) {
    if (Number.isNaN(cellValue.getTime())) return '';
    return cellValue.toISOString().slice(0, 10);
  }
  if (typeof cellValue === 'object') {
    if ('result' in cellValue && cellValue.result !== undefined) return cellText(cellValue.result);
    if ('richText' in cellValue && Array.isArray(cellValue.richText)) {
      return cellValue.richText.map((r: any) => String(r.text || '')).join('').trim();
    }
    if ('text' in cellValue) return String(cellValue.text || '').trim();
    if ('hyperlink' in cellValue) return String(cellValue.hyperlink || '').trim();
  }
  return String(cellValue).trim();
}

export function cellNum(cellValue: any): number {
  const s = cellText(cellValue).replace(/[^\d.-]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function sanitizeFilenamePart(raw: string, fallback = 'DIVISI'): string {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || fallback;
}

export function getDefaultKurikulumForKode(kode: string): string {
  const k = String(kode || '').toUpperCase();
  if (k === 'PKBM') return 'Kurikulum Pendidikan Kesetaraan (Paket A / B / C)';
  if (k === 'ULA' || k === 'WST') return 'Kurikulum Madrasah Diniyah (KMA / MDT)';
  if (k === 'PONPES') return 'Kurikulum Pondok Pesantren / Salafiyah';
  return 'Kurikulum Merdeka';
}

export function inferTingkatFromNamaKelas(namaKelas: string, kode: string): string {
  const clean = namaKelas.trim();
  const upper = clean.toUpperCase();
  const k = String(kode || '').toUpperCase();
  if (k === 'PKBM') {
    if (upper.includes('PAKET A')) return 'Paket A';
    if (upper.includes('PAKET B')) return 'Paket B';
    if (upper.includes('PAKET C')) return 'Paket C';
  }
  if (/^(XII|12)\b/.test(upper)) return k === 'MA' ? 'Kelas 12' : 'Kelas XII';
  if (/^(XI|11)\b/.test(upper)) return k === 'MA' ? 'Kelas 11' : 'Kelas XI';
  if (/^(X|10)\b/.test(upper)) return k === 'MA' ? 'Kelas 10' : 'Kelas X';
  if (/^(IX|9)\b/.test(upper)) return k === 'MTS' ? 'Kelas 9' : 'Kelas IX';
  if (/^(VIII|8)\b/.test(upper)) return k === 'MTS' ? 'Kelas 8' : 'Kelas VIII';
  if (/^(VII|7)\b/.test(upper)) return k === 'MTS' ? 'Kelas 7' : 'Kelas VII';
  const numMatch = upper.match(/^([1-6])\b/);
  if (numMatch) return `Kelas ${numMatch[1]}`;
  if (k === 'PONPES') return 'Takhasus';
  return clean.split(/[\s-]+/)[0] || 'Umum';
}

function getDivisiSampleDefaults(kode: string): {
  sampleKelas: string;
  sampleGuru: string;
  sampleJabatan: string;
  sampleMapel: string;
  sampleStatusPeg: string;
} {
  const k = String(kode || '').toUpperCase();
  if (k === 'PKBM') {
    return {
      sampleKelas: 'Paket B Kelas VIII',
      sampleGuru: 'Budi Santoso, S.Pd',
      sampleJabatan: 'Tutor Paket B/C',
      sampleMapel: 'Bahasa Indonesia',
      sampleStatusPeg: 'Tutor Honorer Yayasan',
    };
  }
  if (k === 'MTS') {
    return {
      sampleKelas: 'VII-A',
      sampleGuru: 'Drs. Muhammad Sholeh, M.Pd.I',
      sampleJabatan: 'Guru Mapel MTs',
      sampleMapel: 'Matematika & IPA',
      sampleStatusPeg: 'GTY / Honor Yayasan',
    };
  }
  if (k === 'MA') {
    return {
      sampleKelas: 'X-A',
      sampleGuru: 'Hj. Nurul Hidayah, S.Pd',
      sampleJabatan: 'Guru Mapel MA',
      sampleMapel: 'Bahasa Inggris',
      sampleStatusPeg: 'GTY / Honor Yayasan',
    };
  }
  if (k === 'SMK') {
    return {
      sampleKelas: 'X TKJ 1',
      sampleGuru: 'Rizky Pratama, S.Kom',
      sampleJabatan: 'Guru Produktif Kejuruan',
      sampleMapel: 'Teknik Komputer & Jaringan',
      sampleStatusPeg: 'GTY / Honor Yayasan',
    };
  }
  if (k === 'PONPES') {
    return {
      sampleKelas: 'Asrama / Majelis Putra',
      sampleGuru: 'Ust. Abdul Karim, Lc',
      sampleJabatan: 'Pengasuh / Ustadz Kitab Kuning',
      sampleMapel: 'Nahwu Shorof & Tafsir',
      sampleStatusPeg: 'Pengabdian / Ustadz Mukim',
    };
  }
  if (k === 'WST') {
    return {
      sampleKelas: '1-A (Wustha)',
      sampleGuru: 'Ust. Zainul Arifin, S.Pd.I',
      sampleJabatan: 'Ustadz Diniyah Wustha',
      sampleMapel: 'Fiqih & Hadits',
      sampleStatusPeg: 'GTY / Honor Yayasan',
    };
  }
  return {
    sampleKelas: '1-A (Ula)',
    sampleGuru: 'Ust. Ahmad Hidayat, S.Pd.I',
    sampleJabatan: 'Ustadz / Guru Diniyah Ula',
    sampleMapel: 'Fiqih & Akhlak',
    sampleStatusPeg: 'GTY / Honor Yayasan',
  };
}

export function normalizeTanggalString(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  const ymdSlash = s.match(/^(\d{4})[\/](\d{1,2})[\/](\d{1,2})$/);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
  }
  return s;
}

export function splitCombinedTtl(raw: string): { tempat: string; tanggal: string } {
  const s = String(raw || '').trim();
  if (!s) return { tempat: '', tanggal: '' };
  const idx = s.indexOf(',');
  if (idx > 0) {
    return {
      tempat: s.slice(0, idx).trim(),
      tanggal: normalizeTanggalString(s.slice(idx + 1).trim()),
    };
  }
  return { tempat: s, tanggal: '' };
}

function buildHeaderIndexMap(sh: ExcelJS.Worksheet, rowIndex = 1): Map<string, number> {
  const map = new Map<string, number>();
  const hdrRow = sh.getRow(rowIndex);
  hdrRow.eachCell({ includeEmpty: false }, (cell, colNum) => {
    const key = cellText(cell.value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (key && !map.has(key)) {
      map.set(key, colNum);
    }
  });
  return map;
}

export function findHeaderCol(hdrMap: Map<string, number>, aliases: string[], fallbackCol?: number): number | undefined {
  for (const alias of aliases) {
    const norm = alias.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (hdrMap.has(norm)) return hdrMap.get(norm);
  }
  for (const alias of aliases) {
    const norm = alias.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!norm.includes(' ')) continue;
    for (const [hdrKey, colNum] of hdrMap.entries()) {
      if (hdrKey === norm || hdrKey.startsWith(norm + ' ')) {
        return colNum;
      }
    }
  }
  return fallbackCol;
}

const EMIS_4_KODES = new Set(['MTS', 'MA', 'ULA', 'WST']);

export function parseAktifUstadzCell(raw: string): number {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 1;
  if (s === '0' || s === 'tidak' || s === 'nonaktif' || s === 'non-aktif' || s === 'tidak aktif' || s === 'keluar') {
    return 0;
  }
  return 1;
}

export function detectUstadzSheetHeader(sh: ExcelJS.Worksheet): {
  headerRowNum: number;
  hdrMap: Map<string, number>;
  hasHeaders: boolean;
} {
  const maxScan = Math.min(15, Math.max(1, sh.rowCount));
  for (let r = 1; r <= maxScan; r++) {
    const candidate = buildHeaderIndexMap(sh, r);
    if (candidate.size === 0) continue;
    const colNama = findHeaderCol(candidate, [
      'Nama Lengkap & Gelar',
      'Nama Lengkap',
      'Nama Guru',
      'Nama Ustadz',
      'Nama GTK',
      'Nama PTK',
      'Nama',
    ]);
    if (colNama) {
      return { headerRowNum: r, hdrMap: candidate, hasHeaders: true };
    }
  }
  const fallbackMap = buildHeaderIndexMap(sh, 1);
  return { headerRowNum: 1, hdrMap: fallbackMap, hasHeaders: fallbackMap.size > 0 };
}

export async function buildUstadzExcelWorkbook(
  db: ReturnType<typeof getDb>,
  jenjangId: number,
  tahun: number,
  mode: 'template' | 'export'
): Promise<{ buffer: Buffer; filename: string }> {
  const jRow = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  const kode = jRow?.kode || `J${jenjangId}`;
  const kodeUpper = String(kode).toUpperCase();
  const isEmis4 = EMIS_4_KODES.has(kodeUpper);
  const jKodeSafe = sanitizeFilenamePart(kode);
  const defaults = getDivisiSampleDefaults(kode);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SPJ Yayasan Bhakti';

  if (isEmis4) {
    const sh = wb.addWorksheet(mode === 'template' ? 'Template Guru EMIS 4.0' : 'Data Guru EMIS 4.0');
    sh.addRow([
      'Nama Lengkap',
      'NIK',
      'NUPTK',
      'Status Kepegawaian',
      'NIP',
      'Jenis Kelamin',
      'Tempat Lahir',
      'Tanggal Lahir',
      'Nomor Handphone',
      'Email',
      'Email Akun Madrasah Digital',
      'Password Awal',
      'Tugas',
      'Mata Pelajaran',
      'Penempatan',
    ]);
    const hdr = sh.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    hdr.height = 26;

    if (mode === 'export') {
      const rows = db
        .prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ? ORDER BY aktif DESC, nama ASC')
        .all(jenjangId, tahun) as any[];
      rows.forEach((r) => {
        sh.addRow([
          r.nama || '',
          cleanExcelCodeCell(r.nik || ''),
          cleanExcelCodeCell(r.nuptk || ''),
          r.status_kepegawaian || 'Non PNS',
          cleanExcelCodeCell(r.nip || ''),
          r.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki',
          r.tempat_lahir || '',
          r.tanggal_lahir || '',
          cleanExcelCodeCell(r.no_hp || ''),
          r.email || '',
          r.email_madrasah || '',
          r.password_awal || '',
          r.jabatan || 'Guru Mapel',
          r.mapel_diampu || '',
          r.status_penugasan || 'Satminkal',
        ]);
      });
    } else {
      sh.addRow([
        defaults.sampleGuru,
        '3513010101880001',
        '1234567890123456',
        'Non PNS',
        '',
        'Laki-laki',
        'Probolinggo',
        '1988-01-01',
        '6285234555666',
        'guru@gmail.com',
        'guru@madrasah.kemenag.go.id',
        'GmGn2022#',
        'Guru Mapel',
        defaults.sampleMapel,
        'Satminkal',
      ]);

      const guide = wb.addWorksheet('Panduan EMIS 4.0 & GTK');
      guide.addRow([`PANDUAN IMPOR EXCEL DATA GURU / USTADZ / TENDIK FORMAT EMIS 4.0 (${kodeUpper})`]);
      guide.getRow(1).font = { bold: true, size: 13 };
      guide.addRow(['Divisi Tujuan', `${jRow?.nama || kode} (${kodeUpper})`]);
      guide.addRow(['Tahun Ajaran', `${tahun}/${tahun + 1}`]);
      guide.addRow([]);
      guide.addRow(['Aturan Kolom', 'Keterangan']);
      guide.getRow(5).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      guide.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      guide.addRow([
        'Kompatibilitas EMIS 4.0 GTK (15 Kolom)',
        'Urutan kolom A–O sesuai persis dengan file Excel unduhan EMIS 4.0 (Nama Lengkap, NIK, NUPTK, Status Kepegawaian, NIP, Jenis Kelamin, Tempat Lahir, Tanggal Lahir, Nomor Handphone, Email, Email Akun Madrasah Digital, Password Awal, Tugas, Mata Pelajaran, Penempatan).',
      ]);
      guide.addRow([
        'Multi-Sheet',
        'Jika file Excel memiliki sheet lain (mis. Guru, Tendik, Non-Satminkal), seluruh sheet data otomatis diimpor sekaligus.',
      ]);
      guide.addRow([
        'NIK / NUPTK / Nomor Handphone',
        'Jika berawalan tanda petik (\') seperti hasil ekspor EMIS 4.0 (\'3504..., \'6285...), sistem otomatis membersihkannya saat impor.',
      ]);
      guide.addRow(['Jenis Kelamin', 'Mendukung "Perempuan" / "Laki-laki" (EMIS 4.0) maupun "P" / "L".']);
      guide.addRow(['Data Honor & Rekening', 'Data honor bulanan, NPWP, dan nomor rekening yang sudah diisi di aplikasi tetap aman (tidak tertimpa kosong) saat mengimpor ulang file EMIS 4.0.']);
      guide.addRow(['Catatan SK Yayasan', 'Guru/Ustadz/Tendik baru yang diimpor otomatis dibuatkan draf SK Pengangkatan Yayasan pada tahun ajaran terpilih.']);
      guide.columns = [{ width: 38 }, { width: 84 }];
    }

    sh.columns = [
      { width: 30 },
      { width: 20, style: { numFmt: '@' } },
      { width: 20, style: { numFmt: '@' } },
      { width: 20 },
      { width: 18, style: { numFmt: '@' } },
      { width: 15 },
      { width: 18 },
      { width: 15, style: { numFmt: '@' } },
      { width: 18, style: { numFmt: '@' } },
      { width: 26 },
      { width: 34 },
      { width: 16 },
      { width: 22 },
      { width: 24 },
      { width: 16 },
    ];

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const filename =
      mode === 'template'
        ? `Template_Guru_EMIS4_${jKodeSafe}_${tahun}.xlsx`
        : `Data_Guru_EMIS4_${jKodeSafe}_${tahun}.xlsx`;
    return { buffer, filename };
  }

  const sh = wb.addWorksheet(mode === 'template' ? 'Template Guru Ustadz' : 'Data Guru Ustadz');

  sh.addRow([
    'No',
    'Nama Lengkap & Gelar',
    'Jenis Kelamin (L/P)',
    'Tempat Lahir',
    'Tanggal Lahir (YYYY-MM-DD)',
    'NIK',
    'NUPTK',
    'NIP',
    'Nama Ibu Kandung',
    'Jabatan / Tugas Mengajar',
    'Mapel Diampu',
    'Status Kepegawaian',
    'Jenis PTK',
    'Pendidikan Terakhir',
    'Jurusan',
    'Tahun Lulus',
    'TMT Pengangkatan',
    'Status NPWP',
    'NPWP',
    'Honor Bulanan (Rp)',
    'No. Rekening',
    'Nama Bank',
    'No. HP',
    'Email',
    'Alamat Lengkap',
    'Aktif (1=Ya, 0=Tidak)',
  ]);
  const hdr = sh.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
  hdr.height = 26;

  if (mode === 'export') {
    const rows = db
      .prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ? ORDER BY aktif DESC, nama ASC')
      .all(jenjangId, tahun) as any[];
    rows.forEach((r, idx) => {
      sh.addRow([
        idx + 1,
        r.nama || '',
        r.jenis_kelamin || 'L',
        r.tempat_lahir || '',
        r.tanggal_lahir || '',
        r.nik || '',
        r.nuptk || '',
        r.nip || '',
        r.nama_ibu_kandung || '',
        r.jabatan || '',
        r.mapel_diampu || '',
        r.status_kepegawaian || 'GTY / Honor Yayasan',
        r.jenis_ptk || 'Guru Mapel / Ustadz',
        r.pendidikan_terakhir || 'S-1',
        r.jurusan || '',
        r.tahun_lulus || '',
        r.tmt_pengangkatan || '',
        r.status_npwp || 'NON_NPWP',
        r.npwp || '',
        Number(r.honor_bulanan || 0),
        r.no_rekening || '',
        r.nama_bank || '',
        r.no_hp || '',
        r.email || '',
        r.alamat || '',
        Number(r.aktif ?? 1),
      ]);
    });
  } else {
    sh.addRow([
      1,
      defaults.sampleGuru,
      'L',
      'Probolinggo',
      '1988-01-01',
      '3513010101880001',
      '1234567890123456',
      '',
      'Hj. Siti Aminah',
      defaults.sampleJabatan,
      defaults.sampleMapel,
      defaults.sampleStatusPeg,
      'Guru Mapel / Ustadz',
      'S-1',
      'Pendidikan Agama Islam',
      '2012',
      `${tahun - 2}-07-01`,
      'NON_NPWP',
      '',
      500000,
      '0147000123',
      'Bank Jatim',
      '085234555666',
      'guru@yayasanbhakti.sch.id',
      'Dusun Krajan RT 02 RW 01 Banyuanyar',
      1,
    ]);

    const guide = wb.addWorksheet('Panduan Pengisian');
    guide.addRow(['PANDUAN IMPOR EXCEL DATA GURU / USTADZ PER DIVISI']);
    guide.getRow(1).font = { bold: true, size: 13 };
    guide.addRow(['Divisi Tujuan', `${jRow?.nama || kode} (${kode})`]);
    guide.addRow(['Tahun Ajaran', `${tahun}/${tahun + 1}`]);
    guide.addRow([]);
    guide.addRow(['Aturan Kolom', 'Keterangan']);
    guide.getRow(5).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    guide.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    guide.addRow(['Kolom B (Nama Lengkap & Gelar)', 'WAJIB DIISI. Digunakan sebagai kunci pencocokan pembaruan data jika nama sudah terdaftar di divisi & tahun yang sama.']);
    guide.addRow(['Kolom C (Jenis Kelamin)', 'Isi L (Laki-laki) atau P (Perempuan).']);
    guide.addRow(['Kolom D (Tempat Lahir)', 'Kota/Kabupaten tempat lahir guru/ustadz (contoh: Probolinggo).']);
    guide.addRow(['Kolom E (Tanggal Lahir)', 'Gunakan format YYYY-MM-DD (contoh: 1988-01-01) atau DD/MM/YYYY.']);
    guide.addRow(['Kolom F, G & H (NIK / NUPTK / NIP)', 'Isikan sebagai teks (jangan disingkat notasi ilmiah).']);
    guide.addRow(['Kolom R (Status NPWP)', 'Isi NPWP atau NON_NPWP (default NON_NPWP).']);
    guide.addRow(['Kolom T (Honor Bulanan)', 'Isikan angka nominal saja tanpa Rp/titik (contoh: 500000).']);
    guide.addRow(['Kolom Z (Aktif)', 'Isi 1 untuk Aktif atau 0 untuk Nonaktif.']);
    guide.addRow(['Multi-Sheet', 'Jika file Excel memiliki sheet tambahan selain panduan, seluruh sheet data ikut diimpor otomatis.']);
    guide.addRow(['Catatan SK Yayasan', 'Guru/Ustadz baru yang diimpor akan otomatis dibuatkan draf SK Pengangkatan Yayasan pada tahun ajaran terpilih.']);
    guide.columns = [{ width: 38 }, { width: 78 }];
  }

  sh.columns = [
    { width: 6 },
    { width: 32 },
    { width: 16 },
    { width: 18 },
    { width: 22 },
    { width: 20, style: { numFmt: '@' } },
    { width: 20, style: { numFmt: '@' } },
    { width: 18, style: { numFmt: '@' } },
    { width: 22 },
    { width: 28 },
    { width: 24 },
    { width: 22 },
    { width: 20 },
    { width: 18 },
    { width: 20 },
    { width: 12 },
    { width: 16 },
    { width: 15 },
    { width: 22, style: { numFmt: '@' } },
    { width: 18 },
    { width: 18, style: { numFmt: '@' } },
    { width: 18 },
    { width: 16, style: { numFmt: '@' } },
    { width: 26 },
    { width: 32 },
    { width: 16 },
  ];

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const filename =
    mode === 'template'
      ? `Template_Guru_Ustadz_${jKodeSafe}_${tahun}.xlsx`
      : `Data_Guru_Ustadz_${jKodeSafe}_${tahun}.xlsx`;
  return { buffer, filename };
}

export function importUstadzFromWorkbook(
  db: ReturnType<typeof getDb>,
  actorId: number,
  jenjangId: number,
  tahun: number,
  wb: ExcelJS.Workbook
): {
  imported: number;
  updated: number;
  skipped: number;
  sheetsProcessed: Array<{ name: string; imported: number; updated: number; skipped: number }>;
  errors: string[];
} {
  if (!wb.worksheets || wb.worksheets.length === 0) {
    throw new Error('Sheet Excel kosong atau tidak ditemukan.');
  }
  const totalSheetRows = wb.worksheets.reduce((sum, s) => sum + (s?.rowCount || 0), 0);
  if (totalSheetRows > 15000) {
    throw new Error('Maksimal 15.000 baris total di seluruh sheet dalam satu file unggahan.');
  }

  const getStr = (row: ExcelJS.Row, col?: number) => (col ? cellText(row.getCell(col).value) : '');
  const nigAllocator = createNigAllocator(db, jenjangId, tahun);

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const sheetsProcessed: Array<{ name: string; imported: number; updated: number; skipped: number }> = [];
  const errors: string[] = [];

  const existingByNama = new Map<string, number>();
  const existingByNik = new Map<string, number>();
  const existingByNuptk = new Map<string, number>();
  const existingByNpk = new Map<string, number>();
  const prevRowById = new Map<number, any>();
  const curRows = db
    .prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as any[];
  for (const r of curRows) {
    prevRowById.set(r.id, r);
    if (r.nama) existingByNama.set(String(r.nama).trim().toLowerCase(), r.id);
    const rNik = cleanExcelCodeCell(r.nik || '');
    const rNuptk = cleanExcelCodeCell(r.nuptk || '');
    const rNpk = cleanExcelCodeCell(r.npk || '');
    if (rNik) existingByNik.set(rNik, r.id);
    if (rNuptk) existingByNuptk.set(rNuptk, r.id);
    if (rNpk) existingByNpk.set(rNpk, r.id);
  }

  const ins = db.prepare(
    `INSERT INTO ustadz (
      jenjang_id, tahun, nama, nik, nuptk, npk, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
      nip, jenis_kelamin, tempat_lahir, tanggal_lahir, nama_ibu_kandung, status_kepegawaian, jenis_ptk,
      status_penugasan, status_sertifikasi, pendidikan_terakhir,
      jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, no_hp, email, email_madrasah, password_awal, alamat, mapel_diampu,
      nomor_induk_guru
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const upd = db.prepare(
    `UPDATE ustadz SET
      nama = ?, nik = ?, nuptk = ?, npk = ?, jabatan = ?, status_npwp = ?, npwp = ?, honor_bulanan = ?, no_rekening = ?, nama_bank = ?, aktif = ?,
      nip = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?, nama_ibu_kandung = ?, status_kepegawaian = ?, jenis_ptk = ?,
      status_penugasan = ?, status_sertifikasi = ?, pendidikan_terakhir = ?, jurusan = ?, tahun_lulus = ?, tmt_pengangkatan = ?,
      tugas_tambahan = ?, no_hp = ?, email = ?, email_madrasah = ?, password_awal = ?, alamat = ?, mapel_diampu = ?
     WHERE id = ?`
  );

  const candidateSheets = wb.worksheets.filter(
    (s) => s && s.rowCount > 0 && (wb.worksheets.length === 1 || !isNonStudentGuideSheet(s.name))
  );
  if (candidateSheets.length === 0) {
    throw new Error('Tidak ditemukan sheet data guru/ustadz yang valid di dalam file Excel.');
  }

  let validSheetsFound = 0;
  const newIds: number[] = [];

  db.transaction(() => {
    for (const sh of candidateSheets) {
      const { headerRowNum, hdrMap, hasHeaders } = detectUstadzSheetHeader(sh);
      const colNama = findHeaderCol(
        hdrMap,
        ['Nama Lengkap & Gelar', 'Nama Lengkap', 'Nama Guru', 'Nama Ustadz', 'Nama GTK', 'Nama PTK', 'Nama'],
        hasHeaders ? undefined : 2
      );
      if (!colNama) {
        continue;
      }
      validSheetsFound++;

      const colJk = findHeaderCol(hdrMap, ['Jenis Kelamin (L/P)', 'Jenis Kelamin', 'L/P', 'JK'], hasHeaders ? undefined : 3);
      const colTempatLahir = findHeaderCol(hdrMap, ['Tempat Lahir', 'Kota Lahir'], hasHeaders ? undefined : 4);
      const colTglLahir = findHeaderCol(hdrMap, ['Tanggal Lahir (YYYY-MM-DD)', 'Tanggal Lahir', 'Tgl Lahir'], hasHeaders ? undefined : 5);
      const colTtlCombined = findHeaderCol(hdrMap, ['Tempat, Tanggal Lahir', 'Tempat Tanggal Lahir', 'TTL']);
      const colNik = findHeaderCol(hdrMap, ['NIK', 'No. KTP', 'No KTP'], hasHeaders ? undefined : 6);
      const colNuptk = findHeaderCol(hdrMap, ['NUPTK'], hasHeaders ? undefined : 7);
      const colNpk = findHeaderCol(hdrMap, ['NPK / PegID', 'NPK PegID', 'NPK', 'PegID', 'Peg ID', 'ID Pegawai']);
      const colNip = findHeaderCol(hdrMap, ['NIP'], hasHeaders ? undefined : 8);
      const colIbu = findHeaderCol(hdrMap, ['Nama Ibu Kandung', 'Nama Ibu'], hasHeaders ? undefined : 9);
      const colJabatan = findHeaderCol(
        hdrMap,
        ['Tugas', 'Tugas Utama', 'Jabatan / Tugas Mengajar', 'Jabatan'],
        hasHeaders ? undefined : 10
      );
      const colTugasTambahan = findHeaderCol(hdrMap, ['Tugas Tambahan']);
      const colMapel = findHeaderCol(hdrMap, ['Mata Pelajaran', 'Mapel Diampu', 'Mapel'], hasHeaders ? undefined : 11);
      const colStatusPeg = findHeaderCol(hdrMap, ['Status Kepegawaian', 'Kepegawaian'], hasHeaders ? undefined : 12);
      const colJenisPtk = findHeaderCol(hdrMap, ['Jenis PTK', 'Kategori PTK', 'PTK'], hasHeaders ? undefined : 13);
      const colStatusPenugasan = findHeaderCol(hdrMap, ['Penempatan', 'Status Penugasan', 'Satminkal', 'Penugasan']);
      const colStatusSertifikasi = findHeaderCol(hdrMap, ['Status Sertifikasi', 'Sertifikasi']);
      const colPend = findHeaderCol(hdrMap, ['Pendidikan Terakhir', 'Pendidikan', 'Ijazah Terakhir'], hasHeaders ? undefined : 14);
      const colJurusan = findHeaderCol(hdrMap, ['Jurusan', 'Program Studi', 'Prodi'], hasHeaders ? undefined : 15);
      const colTahunLulus = findHeaderCol(hdrMap, ['Tahun Lulus'], hasHeaders ? undefined : 16);
      const colTmt = findHeaderCol(hdrMap, ['TMT Pengangkatan', 'TMT Awal', 'TMT'], hasHeaders ? undefined : 17);
      const colStatusNpwp = findHeaderCol(hdrMap, ['Status NPWP'], hasHeaders ? undefined : 18);
      const colNpwp = findHeaderCol(hdrMap, ['NPWP'], hasHeaders ? undefined : 19);
      const colHonor = findHeaderCol(hdrMap, ['Honor Bulanan (Rp)', 'Honor Bulanan', 'Honor'], hasHeaders ? undefined : 20);
      const colRek = findHeaderCol(hdrMap, ['No. Rekening', 'No Rekening', 'Rekening'], hasHeaders ? undefined : 21);
      const colBank = findHeaderCol(hdrMap, ['Nama Bank', 'Bank'], hasHeaders ? undefined : 22);
      const colHp = findHeaderCol(
        hdrMap,
        ['Nomor Handphone', 'No Handphone', 'No. Handphone', 'Handphone', 'No Telepon', 'No. Telepon', 'Nomor Telepon', 'No. HP', 'No HP', 'HP', 'Telepon'],
        hasHeaders ? undefined : 23
      );
      const colEmail = findHeaderCol(hdrMap, ['Email', 'E-mail'], hasHeaders ? undefined : 24);
      const colEmailMadrasah = findHeaderCol(hdrMap, ['Email Akun Madrasah Digital', 'Akun Madrasah Digital', 'Email Madrasah']);
      const colPasswordAwal = findHeaderCol(hdrMap, ['Password Awal', 'Password Madrasah Digital']);
      const colAlamat = findHeaderCol(hdrMap, ['Alamat Lengkap', 'Alamat'], hasHeaders ? undefined : 25);
      const colAktif = findHeaderCol(
        hdrMap,
        ['Aktif (1=Ya, 0=Tidak)', 'Status Keaktifan', 'Status', 'Aktif', 'Status Aktif'],
        hasHeaders ? undefined : 26
      );

      let sheetImp = 0;
      let sheetUpd = 0;
      let sheetSkip = 0;

      sh.eachRow((row, rowNum) => {
        if (rowNum <= headerRowNum) return;
        const nama = getStr(row, colNama);
        if (!nama || nama === '-') {
          const hasAny = [colNik, colNuptk, colNpk, colJabatan].some((c) => cleanDashEmpty(getStr(row, c)) !== '');
          if (hasAny) {
            skipped++;
            sheetSkip++;
            errors.push(`[${sh.name} Baris ${rowNum}]: Nama Lengkap wajib diisi.`);
          }
          return;
        }

        const nik = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNik)));
        const nuptk = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNuptk)));
        const npk = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNpk)));
        const nip = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNip)));
        const jabatan = cleanDashEmpty(getStr(row, colJabatan));
        const tugasTambahan = cleanDashEmpty(getStr(row, colTugasTambahan));
        const rawStatusNpwp = getStr(row, colStatusNpwp).toUpperCase();
        const statusNpwp: 'NPWP' | 'NON_NPWP' = rawStatusNpwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
        const npwp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNpwp)));
        const honor = Math.max(0, colHonor ? cellNum(row.getCell(colHonor).value) : 0);
        const noRek = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colRek)));
        const bank = cleanDashEmpty(getStr(row, colBank));
        const aktif = colAktif ? parseAktifUstadzCell(getStr(row, colAktif)) : 1;

        const jk = colJk ? parseJenisKelaminCell(getStr(row, colJk)) : 'L';

        let tempatLahir = cleanDashEmpty(getStr(row, colTempatLahir));
        let tglLahir = normalizeTanggalString(cleanDashEmpty(getStr(row, colTglLahir)));
        if (colTtlCombined && (!tempatLahir || !tglLahir)) {
          const split = splitCombinedTtl(getStr(row, colTtlCombined));
          if (!tempatLahir) tempatLahir = split.tempat;
          if (!tglLahir) tglLahir = split.tanggal;
        }

        const ibuKandung = cleanDashEmpty(getStr(row, colIbu));
        const statusPeg = cleanDashEmpty(getStr(row, colStatusPeg));
        const jenisPtk = cleanDashEmpty(getStr(row, colJenisPtk));
        const statusPenugasan = cleanDashEmpty(getStr(row, colStatusPenugasan));
        const statusSertifikasi = cleanDashEmpty(getStr(row, colStatusSertifikasi));
        const pendTerakhir = cleanDashEmpty(getStr(row, colPend));
        const jurusan = cleanDashEmpty(getStr(row, colJurusan));
        const tahunLulus = cleanDashEmpty(getStr(row, colTahunLulus));
        const tmt = normalizeTanggalString(cleanDashEmpty(getStr(row, colTmt)));
        const noHp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colHp)));
        const email = cleanDashEmpty(getStr(row, colEmail));
        const emailMadrasah = cleanDashEmpty(getStr(row, colEmailMadrasah));
        const passwordAwal = cleanDashEmpty(getStr(row, colPasswordAwal));
        const alamat = cleanDashEmpty(getStr(row, colAlamat));
        const mapel = cleanDashEmpty(getStr(row, colMapel));

        let existingId: number | undefined =
          (nik ? existingByNik.get(nik) : undefined) ||
          (nuptk ? existingByNuptk.get(nuptk) : undefined) ||
          (npk ? existingByNpk.get(npk) : undefined);
        if (!existingId) {
          const candByName = existingByNama.get(nama.toLowerCase());
          if (candByName) {
            const prevRec = prevRowById.get(candByName) || {};
            const prevNik = cleanExcelCodeCell(prevRec.nik || '');
            const nikConflict = Boolean(nik && prevNik && nik !== prevNik);
            if (!nikConflict) {
              existingId = candByName;
            }
          }
        }

        if (existingId) {
          const prev = prevRowById.get(existingId) || {};
          const mergedNik = colNik ? (nik || String(prev.nik || '')) : String(prev.nik || '');
          const mergedNuptk = colNuptk ? (nuptk || String(prev.nuptk || '')) : String(prev.nuptk || '');
          const mergedNpk = colNpk ? (npk || String(prev.npk || '')) : String(prev.npk || '');
          const mergedJabatan = colJabatan ? (jabatan || String(prev.jabatan || 'Ustadz / Guru Diniyah')) : String(prev.jabatan || 'Ustadz / Guru Diniyah');
          const mergedStatusNpwp = colStatusNpwp ? statusNpwp : (prev.status_npwp === 'NPWP' ? 'NPWP' : 'NON_NPWP');
          const mergedNpwp = colNpwp ? (npwp || String(prev.npwp || '')) : String(prev.npwp || '');
          const mergedHonor = colHonor ? honor : Number(prev.honor_bulanan || 0);
          const mergedRek = colRek ? (noRek || String(prev.no_rekening || '')) : String(prev.no_rekening || '');
          const mergedBank = colBank ? (bank || String(prev.nama_bank || '')) : String(prev.nama_bank || '');
          const mergedAktif = colAktif ? aktif : Number(prev.aktif ?? 1);
          const mergedNip = colNip ? (nip || String(prev.nip || '')) : String(prev.nip || '');
          const mergedJk = colJk ? jk : (prev.jenis_kelamin === 'P' ? 'P' : 'L');
          const mergedTempat = colTempatLahir || colTtlCombined ? (tempatLahir || String(prev.tempat_lahir || '')) : String(prev.tempat_lahir || '');
          const mergedTgl = colTglLahir || colTtlCombined ? (tglLahir || String(prev.tanggal_lahir || '')) : String(prev.tanggal_lahir || '');
          const mergedIbu = colIbu ? (ibuKandung || String(prev.nama_ibu_kandung || '')) : String(prev.nama_ibu_kandung || '');
          const mergedStatusPeg = colStatusPeg ? (statusPeg || String(prev.status_kepegawaian || 'Non PNS')) : String(prev.status_kepegawaian || 'Non PNS');
          const mergedJenisPtk = colJenisPtk ? (jenisPtk || String(prev.jenis_ptk || mergedJabatan || 'Guru Mapel')) : String(prev.jenis_ptk || mergedJabatan || 'Guru Mapel');
          const mergedPenugasan = colStatusPenugasan ? (statusPenugasan || String(prev.status_penugasan || 'Satminkal')) : String(prev.status_penugasan || 'Satminkal');
          const mergedSertifikasi = colStatusSertifikasi ? (statusSertifikasi || String(prev.status_sertifikasi || 'Belum Sertifikasi')) : String(prev.status_sertifikasi || 'Belum Sertifikasi');
          const mergedPend = colPend ? (pendTerakhir || String(prev.pendidikan_terakhir || 'S-1')) : String(prev.pendidikan_terakhir || 'S-1');
          const mergedJurusan = colJurusan ? (jurusan || String(prev.jurusan || '')) : String(prev.jurusan || '');
          const mergedTahunLulus = colTahunLulus ? (tahunLulus || String(prev.tahun_lulus || '')) : String(prev.tahun_lulus || '');
          const mergedTmt = colTmt ? (tmt || String(prev.tmt_pengangkatan || '')) : String(prev.tmt_pengangkatan || '');
          const mergedTugasTambahan = colTugasTambahan ? (tugasTambahan || String(prev.tugas_tambahan || '')) : String(prev.tugas_tambahan || '');
          const mergedNoHp = colHp ? (noHp || String(prev.no_hp || '')) : String(prev.no_hp || '');
          const mergedEmail = colEmail ? (email || String(prev.email || '')) : String(prev.email || '');
          const mergedEmailMadrasah = colEmailMadrasah ? (emailMadrasah || String(prev.email_madrasah || '')) : String(prev.email_madrasah || '');
          const mergedPasswordAwal = colPasswordAwal ? (passwordAwal || String(prev.password_awal || '')) : String(prev.password_awal || '');
          const mergedAlamat = colAlamat ? (alamat || String(prev.alamat || '')) : String(prev.alamat || '');
          const mergedMapel = colMapel ? (mapel || String(prev.mapel_diampu || '')) : String(prev.mapel_diampu || '');

          upd.run(
            nama,
            mergedNik,
            mergedNuptk,
            mergedNpk,
            mergedJabatan,
            mergedStatusNpwp,
            mergedNpwp,
            mergedHonor,
            mergedRek,
            mergedBank,
            mergedAktif,
            mergedNip,
            mergedJk,
            mergedTempat,
            mergedTgl,
            mergedIbu,
            mergedStatusPeg,
            mergedJenisPtk,
            mergedPenugasan,
            mergedSertifikasi,
            mergedPend,
            mergedJurusan,
            mergedTahunLulus,
            mergedTmt,
            mergedTugasTambahan,
            mergedNoHp,
            mergedEmail,
            mergedEmailMadrasah,
            mergedPasswordAwal,
            mergedAlamat,
            mergedMapel,
            existingId
          );
          prevRowById.set(existingId, {
            ...prev,
            nama,
            nik: mergedNik,
            nuptk: mergedNuptk,
            npk: mergedNpk,
            honor_bulanan: mergedHonor,
            status_npwp: mergedStatusNpwp,
            npwp: mergedNpwp,
            no_rekening: mergedRek,
            nama_bank: mergedBank,
            email_madrasah: mergedEmailMadrasah,
            password_awal: mergedPasswordAwal,
          });
          existingByNama.set(nama.toLowerCase(), existingId);
          if (mergedNik) existingByNik.set(mergedNik, existingId);
          if (mergedNuptk) existingByNuptk.set(mergedNuptk, existingId);
          if (mergedNpk) existingByNpk.set(mergedNpk, existingId);
          updated++;
          sheetUpd++;
        } else {
          const finalJabatan = jabatan || (String(sh.name || '').toLowerCase().includes('tendik') ? 'Tenaga Kependidikan / TU' : 'Guru Mapel');
          const finalJenisPtk = jenisPtk || (String(sh.name || '').toLowerCase().includes('tendik') ? 'Tenaga Kependidikan' : finalJabatan);
          const newNig = nigAllocator.next();
          const info = ins.run(
            jenjangId,
            tahun,
            nama,
            nik,
            nuptk,
            npk,
            finalJabatan,
            statusNpwp,
            npwp,
            honor,
            noRek,
            bank,
            aktif,
            nip,
            jk,
            tempatLahir,
            tglLahir,
            ibuKandung,
            statusPeg || 'Non PNS',
            finalJenisPtk,
            statusPenugasan || 'Satminkal',
            statusSertifikasi || 'Belum Sertifikasi',
            pendTerakhir || 'S-1',
            jurusan,
            tahunLulus,
            tmt,
            tugasTambahan,
            noHp,
            email,
            emailMadrasah,
            passwordAwal,
            alamat,
            mapel || finalJabatan,
            newNig
          );
          const nid = Number(info.lastInsertRowid);
          prevRowById.set(nid, { id: nid, nama, nik, nuptk, npk, nomor_induk_guru: newNig });
          existingByNama.set(nama.toLowerCase(), nid);
          if (nik) existingByNik.set(nik, nid);
          if (nuptk) existingByNuptk.set(nuptk, nid);
          if (npk) existingByNpk.set(npk, nid);
          newIds.push(nid);
          imported++;
          sheetImp++;
        }
      });

      if (sheetImp > 0 || sheetUpd > 0 || sheetSkip > 0) {
        sheetsProcessed.push({ name: sh.name, imported: sheetImp, updated: sheetUpd, skipped: sheetSkip });
      }
    }
  })();

  if (validSheetsFound === 0) {
    throw new Error('Kolom "Nama Lengkap" atau "Nama Lengkap & Gelar" tidak ditemukan pada baris header file Excel.');
  }

  for (const nid of newIds) {
    ensureSkForUstadz(db, nid, tahun);
  }
  syncCentralPeopleRegistry(db);
  for (const nid of newIds) {
    recordUstadzRiwayat(db, nid, 'Penugasan awal (Impor Excel)');
  }

  const sheetSummary = sheetsProcessed.length > 0 ? ` (${sheetsProcessed.length} sheet)` : '';
  logAudit(
    db,
    actorId,
    'IMPOR_EXCEL_USTADZ',
    'ustadz',
    null,
    `Impor Excel Guru/Ustadz${sheetSummary} (jenjang ${jenjangId}, TA ${tahun}): ${imported} baru, ${updated} diperbarui, ${skipped} dilewati`,
    jenjangId
  );
  return { imported, updated, skipped, sheetsProcessed, errors };
}

export function getDivisiIdentitasInfo(
  db: ReturnType<typeof getDb>,
  jenjangId: number
): {
  jenjangId: number;
  kode: string;
  nama: string;
  namaSingkat: string;
  identitasLabel: 'NSM' | 'NPSN';
  rawIdentitas: string;
  cleanIdentitas: string;
  hasIdentitas: boolean;
  prefixBase: string;
  useTwoDigitYear: boolean;
  tahunDigits: 2 | 4;
} {
  const jRow = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  const kode = String(jRow?.kode || `J${jenjangId}`).toUpperCase();
  const identitasLabel: 'NSM' | 'NPSN' = kode === 'PKBM' || kode === 'SMK' ? 'NPSN' : 'NSM';
  const useTwoDigitYear = TWO_DIGIT_YEAR_NIS_CODES.has(kode);
  const prof = db
    .prepare('SELECT nomor_identitas FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nomor_identitas?: string } | undefined;
  const rawIdentitas = String(prof?.nomor_identitas || '').trim();
  const cleanIdentitas = rawIdentitas.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return {
    jenjangId,
    kode,
    nama: jRow?.nama || kode,
    namaSingkat: jRow?.nama_singkat || kode,
    identitasLabel,
    rawIdentitas,
    cleanIdentitas,
    hasIdentitas: cleanIdentitas.length > 0,
    prefixBase: cleanIdentitas || kode,
    useTwoDigitYear,
    tahunDigits: useTwoDigitYear ? 2 : 4,
  };
}

export const TWO_DIGIT_YEAR_NIS_CODES = new Set(['MTS', 'MA', 'PKBM', 'SMK']);

export function formatNisYearSegment(jenjangKode: string, tahunMasuk: number): string {
  const yrStr = String(tahunMasuk).padStart(4, '0');
  return TWO_DIGIT_YEAR_NIS_CODES.has(String(jenjangKode || '').toUpperCase())
    ? yrStr.slice(-2)
    : yrStr;
}

export function normalizeTahunMasuk(raw: unknown, fallbackTahun: number): number {
  const cleaned = String(raw ?? '').replace(/\D/g, '');
  if (cleaned.length >= 4) {
    const y = Number(cleaned.slice(0, 4));
    if (Number.isInteger(y) && y >= 1990 && y <= 2099) return y;
  }
  if (cleaned.length === 2) {
    const yy = Number(cleaned);
    const expanded = yy >= 90 ? 1900 + yy : 2000 + yy;
    if (expanded >= 1990 && expanded <= 2099) return expanded;
  }
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1990 && n <= 2099) return n;
  return fallbackTahun;
}

function escapeRegExpStr(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createNisAllocator(
  db: ReturnType<typeof getDb>,
  jenjangId: number,
  defaultTahunMasuk: number,
  options?: { ignoreExistingFormatted?: boolean; excludeSiswaIds?: Set<number> }
) {
  const info = getDivisiIdentitasInfo(db, jenjangId);
  const existingNisSet = new Set<string>();
  const maxSeqByYearPrefix = new Map<string, number>();

  const rows = db
    .prepare("SELECT id, nis FROM siswa WHERE jenjang_id = ? AND COALESCE(nis, '') != ''")
    .all(jenjangId) as Array<{ id: number; nis: string }>;

  // Strictly match 2-digit year + 4-digit seq for MTS/MA/PKBM/SMK so legacy 4-digit year NIS
  // (e.g. NSM+2026+0001 = 8 trailing digits) is never misparsed as YY=20 seq=260001.
  const pattern = info.useTwoDigitYear
    ? new RegExp(`^${escapeRegExpStr(info.prefixBase)}(\\d{2})(\\d{4})$`, 'i')
    : new RegExp(`^${escapeRegExpStr(info.prefixBase)}(\\d{4})(\\d{4,})$`, 'i');

  for (const r of rows) {
    if (options?.excludeSiswaIds?.has(r.id)) continue;
    const nisVal = String(r.nis || '').trim();
    if (!nisVal) continue;
    existingNisSet.add(nisVal.toUpperCase());
    if (!options?.ignoreExistingFormatted) {
      const m = nisVal.match(pattern);
      if (m) {
        const yearSeg = m[1];
        const seqNum = Number(m[2]);
        if (Number.isFinite(seqNum) && seqNum > 0) {
          const prefixKey = `${info.prefixBase}${yearSeg}`;
          const prev = maxSeqByYearPrefix.get(prefixKey) || 0;
          if (seqNum > prev) maxSeqByYearPrefix.set(prefixKey, seqNum);
        }
      }
    }
  }

  const peek = (tahunMasuk?: unknown): string => {
    const yr = normalizeTahunMasuk(tahunMasuk, defaultTahunMasuk);
    const yearSeg = formatNisYearSegment(info.kode, yr);
    const yearPrefix = `${info.prefixBase}${yearSeg}`;
    let seq = (maxSeqByYearPrefix.get(yearPrefix) || 0) + 1;
    while (existingNisSet.has(`${yearPrefix}${String(seq).padStart(4, '0')}`.toUpperCase())) {
      seq++;
    }
    return `${yearPrefix}${String(seq).padStart(4, '0')}`;
  };

  const next = (tahunMasuk?: unknown): string => {
    const yr = normalizeTahunMasuk(tahunMasuk, defaultTahunMasuk);
    const yearSeg = formatNisYearSegment(info.kode, yr);
    const yearPrefix = `${info.prefixBase}${yearSeg}`;
    let seq = (maxSeqByYearPrefix.get(yearPrefix) || 0) + 1;
    let candidate = `${yearPrefix}${String(seq).padStart(4, '0')}`;
    while (existingNisSet.has(candidate.toUpperCase())) {
      seq++;
      candidate = `${yearPrefix}${String(seq).padStart(4, '0')}`;
    }
    maxSeqByYearPrefix.set(yearPrefix, seq);
    existingNisSet.add(candidate.toUpperCase());
    return candidate;
  };

  return { info, peek, next };
}

export function cleanExcelCodeCell(val: string): string {
  return String(val || '').replace(/^['’‘`]+/, '').trim();
}

function computeEmisUmurLabel(tanggalLahir: string): string {
  const norm = normalizeTanggalString(tanggalLahir);
  const m = norm.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const birthYear = Number(m[1]);
  const birthMonth = Number(m[2]);
  const birthDay = Number(m[3]);
  if (!Number.isFinite(birthYear) || !Number.isFinite(birthMonth) || !Number.isFinite(birthDay)) return '';
  const now = new Date();
  let years = now.getFullYear() - birthYear;
  let months = now.getMonth() + 1 - birthMonth;
  if (now.getDate() < birthDay) months--;
  if (months < 0) {
    years--;
    months += 12;
  }
  if (years < 0 || years > 100) return '';
  return `${years} th, ${months} bln`;
}

function formatEmisStatusLabel(status: string): string {
  const u = String(status || 'AKTIF').trim().toUpperCase();
  if (u === 'LULUS') return 'Lulus';
  if (u === 'PINDAH') return 'Pindah';
  if (u === 'NONAKTIF') return 'Nonaktif';
  return 'Aktif';
}

export function parseStatusSiswaCell(raw: string): 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF' {
  const u = String(raw || '').trim().toUpperCase();
  if (!u || u === 'AKTIF') return 'AKTIF';
  if (u === 'LULUS' || u === 'ALUMNI' || u === 'TAMAT') return 'LULUS';
  if (u === 'PINDAH' || u === 'MUTASI') return 'PINDAH';
  if (u === 'NONAKTIF' || u === 'TIDAK AKTIF' || u === 'NON AKTIF' || u === 'KELUAR' || u === 'DO') return 'NONAKTIF';
  return 'AKTIF';
}

export function parseJenisKelaminCell(raw: string): 'L' | 'P' {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'P' || u === 'PR' || u === 'F' || u.includes('PEREMPUAN') || u.includes('WANITA') || u.includes('PUTRI')) {
    return 'P';
  }
  return 'L';
}

function getEmisDefaultTingkatForSample(kode: string, namaKelas: string): string {
  const k = String(kode || '').toUpperCase();
  if (k === 'MTS') return 'Kelas 7';
  if (k === 'MA') return 'Kelas 10';
  if (k === 'ULA' || k === 'WST') return 'Kelas 1';
  return inferTingkatFromNamaKelas(namaKelas, kode);
}

export function formatEmisTingkatRombel(tingkat: string, namaKelas: string, kode: string): string {
  const k = String(namaKelas || '').trim();
  let t = String(tingkat || '').trim();
  if (!k) return t;
  if (!t) t = inferTingkatFromNamaKelas(k, kode);
  if (k.toLowerCase().startsWith(`${t.toLowerCase()} - `)) return k;
  return `${t} - ${k}`;
}

export function parseTingkatRombelCell(raw: string, kode: string): { tingkat: string; namaKelas: string } {
  const s = String(raw || '').trim();
  if (!s) return { tingkat: '', namaKelas: '' };
  const sepIdx = s.indexOf(' - ');
  if (sepIdx > 0) {
    const left = s.slice(0, sepIdx).trim();
    const right = s.slice(sepIdx + 3).trim();
    if (left && right) {
      return { tingkat: left, namaKelas: right };
    }
  }
  const m = s.match(/^(Kelas\s+(?:\d+|XII|XI|X|IX|VIII|VII)|Tingkat\s+[A-Za-z0-9]+)\s*-\s*(.+)$/i);
  if (m) {
    return { tingkat: m[1].trim(), namaKelas: m[2].trim() };
  }
  return { tingkat: inferTingkatFromNamaKelas(s, kode), namaKelas: s };
}

function buildEmisAlamatExport(r: any): string {
  const base = String(r.alamat || '').trim();
  const extras: string[] = [];
  const lower = base.toLowerCase();
  if (r.rt_rw && !lower.includes('rt')) extras.push(`RT/RW ${String(r.rt_rw).trim()}`);
  if (r.dusun && !lower.includes(String(r.dusun).trim().toLowerCase())) extras.push(`Dsn. ${String(r.dusun).trim()}`);
  if (r.desa && !lower.includes(String(r.desa).trim().toLowerCase())) extras.push(`Ds. ${String(r.desa).trim()}`);
  if (r.kecamatan && !lower.includes(String(r.kecamatan).trim().toLowerCase())) extras.push(`Kec. ${String(r.kecamatan).trim()}`);
  if (r.kabupaten && !lower.includes(String(r.kabupaten).trim().toLowerCase())) extras.push(String(r.kabupaten).trim());
  if (!base) return extras.join(', ');
  return extras.length > 0 ? `${base}, ${extras.join(', ')}` : base;
}

export async function buildSiswaExcelWorkbook(
  db: ReturnType<typeof getDb>,
  jenjangId: number,
  tahun: number,
  mode: 'template' | 'export'
): Promise<{ buffer: Buffer; filename: string }> {
  const jRow = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  const kode = jRow?.kode || `J${jenjangId}`;
  const kodeUpper = String(kode).toUpperCase();
  const isEmis4 = EMIS_4_KODES.has(kodeUpper);
  const jKodeSafe = sanitizeFilenamePart(kode);
  const defaults = getDivisiSampleDefaults(kode);
  const nisAlloc = createNisAllocator(db, jenjangId, tahun);
  const idInfo = nisAlloc.info;
  const sampleNis = nisAlloc.peek(tahun);
  const nisPattern = new RegExp(`^${escapeRegExpStr(idInfo.prefixBase)}(\\d{4})\\d{4,}$`, 'i');

  const kelasList = db
    .prepare(
      'SELECT id, tingkat, nama_kelas, wali_kelas, kurikulum FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? ORDER BY tingkat ASC, nama_kelas ASC'
    )
    .all(jenjangId, tahun) as Array<{
    id: number;
    tingkat: string;
    nama_kelas: string;
    wali_kelas: string;
    kurikulum: string;
  }>;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SPJ Yayasan Bhakti';

  if (isEmis4) {
    const sh = wb.addWorksheet(mode === 'template' ? 'Template EMIS 4.0' : 'Data Siswa EMIS 4.0');
    sh.addRow([
      'No',
      'Nama Lengkap',
      'NISN',
      'NIK',
      'Tempat Lahir',
      'Tanggal Lahir',
      'Tingkat - Rombel',
      'Umur',
      'Status',
      'Jenis Kelamin',
      'Alamat',
      'No Telepon',
      'Kebutuhan Khusus',
      'Disabilitas',
      'Nomor KIP/PIP',
      'Nama Ayah Kandung',
      'Nama Ibu Kandung',
      'Nama Wali',
    ]);
    const hdr = sh.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
    hdr.height = 26;

    if (mode === 'export') {
      const rows = db
        .prepare(
          `SELECT s.*, k.nama_kelas, k.tingkat
           FROM siswa s LEFT JOIN santri_kelas k ON k.id = s.kelas_id
           WHERE s.jenjang_id = ? AND s.tahun = ?
           ORDER BY k.tingkat ASC, k.nama_kelas ASC, s.nama ASC`
        )
        .all(jenjangId, tahun) as any[];
      rows.forEach((r, idx) => {
        sh.addRow([
          idx + 1,
          r.nama || '',
          cleanExcelCodeCell(r.nisn || ''),
          cleanExcelCodeCell(r.nik || ''),
          r.tempat_lahir || '',
          r.tanggal_lahir || '',
          formatEmisTingkatRombel(r.tingkat || '', r.nama_kelas || '', kodeUpper),
          computeEmisUmurLabel(r.tanggal_lahir || ''),
          formatEmisStatusLabel(r.status || 'AKTIF'),
          r.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki',
          buildEmisAlamatExport(r),
          cleanExcelCodeCell(r.no_hp || ''),
          r.kebutuhan_khusus || 'Tidak Ada',
          r.disabilitas || 'Tidak Ada',
          cleanExcelCodeCell(r.nomor_kip_pip || ''),
          r.nama_ayah || '',
          r.nama_ibu || '',
          r.nama_wali || '',
        ]);
      });
    } else {
      const firstKelas = kelasList[0];
      const sampleRombel = firstKelas
        ? formatEmisTingkatRombel(firstKelas.tingkat, firstKelas.nama_kelas, kodeUpper)
        : formatEmisTingkatRombel(getEmisDefaultTingkatForSample(kodeUpper, defaults.sampleKelas), defaults.sampleKelas, kodeUpper);
      const tgl1 = kodeUpper === 'MA' ? '2010-07-19' : '2013-07-19';
      const tgl2 = kodeUpper === 'MA' ? '2011-02-09' : '2014-02-09';
      sh.addRow([
        1,
        'AQILA SIDQIA AZZAHRA',
        '3134801421',
        '3504185907130001',
        'TULUNGAGUNG',
        tgl1,
        sampleRombel,
        computeEmisUmurLabel(tgl1),
        'Aktif',
        'Perempuan',
        'RT/RW 002/004 Dsn. Krajan Ds. Banyuanyar',
        '6283856080330',
        'Tidak Ada',
        'Tidak Ada',
        '35040221341863',
        'AHMAD NURKOLIL',
        'SITI FATIMAH',
        'AHMAD NURKOLIL',
      ]);
      sh.addRow([
        2,
        'MUHAMMAD FAHMI MUZAKY',
        '3149830264',
        '3503080902140001',
        'TRENGGALEK',
        tgl2,
        sampleRombel,
        computeEmisUmurLabel(tgl2),
        'Aktif',
        'Laki-laki',
        'Dsn. Gares RT.031 RW.005',
        '6282132187078',
        'Tidak Ada',
        'Tidak Ada',
        '',
        'MAHMUDI',
        'TUTIK HIDAYATI',
        'MAHMUDI',
      ]);

      const guide = wb.addWorksheet('Panduan EMIS 4.0 & Rombel');
      guide.addRow([`PANDUAN IMPOR EXCEL DATA SISWA FORMAT EMIS 4.0 (${kodeUpper})`]);
      guide.getRow(1).font = { bold: true, size: 13 };
      guide.addRow(['Divisi Tujuan', `${jRow?.nama || kode} (${kodeUpper})`]);
      guide.addRow([
        `${idInfo.identitasLabel} Divisi`,
        idInfo.hasIdentitas
          ? idInfo.cleanIdentitas
          : `BELUM DIISI (Sementara memakai kode ${idInfo.kode}; silakan isi ${idInfo.identitasLabel} divisi di Profil / Upload Excel Yayasan)`,
      ]);
      guide.addRow([
        'Kompatibilitas EMIS 4.0',
        '18 Kolom pada sheet pertama sama persis dengan hasil download Excel EMIS 4.0 Kemenag. Anda dapat langsung meng-upload file unduhan asli dari EMIS 4.0 tanpa mengubah header kolom.',
      ]);
      guide.addRow([
        'Multi-Sheet Kelas',
        'Jika workbook memiliki banyak sheet untuk kelas/rombel lain (mis. VII-A, VII-B, VIII-A, atau X-A), seluruh sheet kelas akan otomatis diimpor sekaligus.',
      ]);
      guide.addRow([
        'NIS Internal Otomatis',
        `Karena file EMIS 4.0 tidak memuat kolom NIS internal, sistem otomatis mengisi/menjaga NIS berformat ${idInfo.identitasLabel}+${idInfo.useTwoDigitYear ? '2DigitTahunMasuk' : 'TahunMasuk'}+0001 (contoh: ${sampleNis}). Termasuk siswa pindahan mengikuti tahun masuknya meski tingkat kelas berbeda.`,
      ]);
      guide.addRow(['Kolom D (NIK)', 'Jika NIK diawali tanda petik (\') seperti format EMIS 4.0 (\'3504...), sistem otomatis membersihkannya saat impor.']);
      guide.addRow(['Kolom G (Tingkat - Rombel)', `Gunakan format "Tingkat - Rombel" (contoh: ${sampleRombel}). Rombel baru otomatis dibuat jika belum ada (atau diambil dari nama tab sheet kelas bila kosong).`]);
      guide.addRow(['Kolom H (Umur)', 'Boleh dikosongkan/dibiarkan sesuai EMIS 4.0 (dihitung otomatis dari Tanggal Lahir).']);
      guide.addRow(['Kolom J (Jenis Kelamin)', 'Mendukung "Perempuan" / "Laki-laki" (EMIS 4.0) maupun "P" / "L".']);
      guide.addRow(['Kolom I (Status)', 'Isi Aktif, Lulus, Pindah, atau Nonaktif (default Aktif).']);
      guide.addRow([]);
      guide.addRow(['DAFTAR ROMBEL / KELAS TERDAFTAR DI DIVISI INI', 'Format Tingkat - Rombel', 'Wali Kelas', 'Kurikulum']);
      const tblHdr = guide.getRow(12);
      tblHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      tblHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      if (kelasList.length === 0) {
        guide.addRow([
          defaults.sampleKelas,
          sampleRombel,
          '(Belum ada kelas terdaftar — akan dibuat otomatis saat impor)',
          getDefaultKurikulumForKode(kode),
        ]);
      } else {
        for (const k of kelasList) {
          guide.addRow([
            k.nama_kelas,
            formatEmisTingkatRombel(k.tingkat, k.nama_kelas, kodeUpper),
            k.wali_kelas || '-',
            k.kurikulum || getDefaultKurikulumForKode(kode),
          ]);
        }
      }
      guide.columns = [{ width: 34 }, { width: 38 }, { width: 32 }, { width: 40 }];
    }

    sh.columns = [
      { width: 6 },
      { width: 28 },
      { width: 15, style: { numFmt: '@' } },
      { width: 20, style: { numFmt: '@' } },
      { width: 18 },
      { width: 14, style: { numFmt: '@' } },
      { width: 24 },
      { width: 14 },
      { width: 10 },
      { width: 14 },
      { width: 34 },
      { width: 17, style: { numFmt: '@' } },
      { width: 17 },
      { width: 14 },
      { width: 18, style: { numFmt: '@' } },
      { width: 24 },
      { width: 24 },
      { width: 24 },
    ];

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const filename =
      mode === 'template'
        ? `Template_Siswa_EMIS4_${jKodeSafe}_${tahun}.xlsx`
        : `Data_Siswa_EMIS4_${jKodeSafe}_${tahun}.xlsx`;
    return { buffer, filename };
  }

  const sh = wb.addWorksheet(mode === 'template' ? 'Template Siswa' : 'Data Siswa Dapodik EMIS');

  sh.addRow([
    'No',
    'NIS (Kosongkan = Otomatis)',
    'Tahun Masuk',
    'NISN',
    'NIK',
    'No. KK',
    'Nama Lengkap Siswa',
    'L/P',
    'Tempat Lahir',
    'Tanggal Lahir (YYYY-MM-DD)',
    'Nama Kelas / Rombel',
    'Nama Ayah',
    'Nama Ibu',
    'No. HP',
    'Alamat Lengkap',
    'Desa',
    'Kecamatan',
    'Kabupaten',
    'Status',
  ]);
  const hdr = sh.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
  hdr.height = 26;

  if (mode === 'export') {
    const rows = db
      .prepare(
        `SELECT s.*, k.nama_kelas, k.tingkat
         FROM siswa s LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE s.jenjang_id = ? AND s.tahun = ?
         ORDER BY k.tingkat ASC, k.nama_kelas ASC, s.nama ASC`
      )
      .all(jenjangId, tahun) as any[];
    rows.forEach((r, idx) => {
      const nisStr = String(r.nis || '');
      const mTahun = nisStr.match(nisPattern);
      const tahunMasukVal = mTahun ? mTahun[1] : String(r.tahun || tahun);
      sh.addRow([
        idx + 1,
        nisStr,
        tahunMasukVal,
        cleanExcelCodeCell(r.nisn || ''),
        cleanExcelCodeCell(r.nik || ''),
        cleanExcelCodeCell(r.no_kk || ''),
        r.nama || '',
        r.jenis_kelamin || 'L',
        r.tempat_lahir || '',
        r.tanggal_lahir || '',
        r.nama_kelas || '',
        r.nama_ayah || '',
        r.nama_ibu || '',
        cleanExcelCodeCell(r.no_hp || ''),
        r.alamat || '',
        r.desa || '',
        r.kecamatan || '',
        r.kabupaten || '',
        r.status || 'AKTIF',
      ]);
    });
  } else {
    const sampleKelas = kelasList[0]?.nama_kelas || defaults.sampleKelas;
    sh.addRow([
      1,
      sampleNis,
      String(tahun),
      '0151234567',
      '3513141005150001',
      '3513141205150001',
      'Ahmad Fauzi Ramadhan',
      'L',
      'Probolinggo',
      '2014-05-10',
      sampleKelas,
      'H. Sulaiman',
      'Siti Aminah',
      '085234111222',
      'Dusun Krajan RT 01/01',
      'Banyuanyar',
      'Banyuanyar',
      'Probolinggo',
      'AKTIF',
    ]);

    const guide = wb.addWorksheet('Panduan & Daftar Kelas');
    guide.addRow(['PANDUAN IMPOR EXCEL DATA SISWA / SANTRI PER DIVISI']);
    guide.getRow(1).font = { bold: true, size: 13 };
    guide.addRow(['Divisi Tujuan', `${jRow?.nama || kode} (${kode})`]);
    guide.addRow([
      `${idInfo.identitasLabel} Divisi`,
      idInfo.hasIdentitas
        ? idInfo.cleanIdentitas
        : `BELUM DIISI (Sementara memakai kode ${idInfo.kode}; silakan isi ${idInfo.identitasLabel} divisi di Profil / Upload Excel Yayasan)`,
    ]);
    guide.addRow([
      'Format NIS Resmi',
      `${idInfo.identitasLabel} + Tahun Masuk (${idInfo.tahunDigits} digit${idInfo.useTwoDigitYear ? ', mis. 2026 -> 26, termasuk siswa pindahan' : ''}) + Nomor Urut 4 digit (mulai 0001). Contoh: ${sampleNis}`,
    ]);
    guide.addRow(['Tahun Ajaran', `${tahun}/${tahun + 1}`]);
    guide.addRow([
      'Kolom B (NIS) & Kolom C (Tahun Masuk)',
      'Kosongkan kolom NIS (atau isi AUTO) agar sistem membuatkan NIS otomatis berurutan dari 0001 sesuai NSM/NPSN + Tahun Masuk.',
    ]);
    guide.addRow(['Kolom G (Nama Lengkap Siswa)', 'WAJIB DIISI.']);
    guide.addRow(['Kolom D (NISN) & Nama', 'Digunakan untuk mencocokkan pembaruan jika siswa sudah ada di divisi & tahun ajaran ini.']);
    guide.addRow(['Kolom H (L/P)', 'Isi L (Laki-laki) atau P (Perempuan).']);
    guide.addRow(['Kolom I (Tempat Lahir)', 'Kota/Kabupaten tempat lahir siswa (contoh: Probolinggo).']);
    guide.addRow(['Kolom J (Tanggal Lahir)', 'Gunakan format YYYY-MM-DD (contoh: 2014-05-10) atau DD/MM/YYYY.']);
    guide.addRow(['Kolom K (Nama Kelas / Rombel)', 'Cocokkan dengan nama rombel di bawah, atau biarkan sistem membuat kelas baru otomatis saat upload.']);
    guide.addRow(['Kolom S (Status)', 'Isi AKTIF, LULUS, PINDAH, atau NONAKTIF (default AKTIF).']);
    guide.addRow([]);
    guide.addRow(['DAFTAR ROMBEL / KELAS TERDAFTAR DI DIVISI INI', 'Tingkat', 'Wali Kelas', 'Kurikulum']);
    const tblHdr = guide.getRow(15);
    tblHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    tblHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    if (kelasList.length === 0) {
      guide.addRow([sampleKelas, inferTingkatFromNamaKelas(sampleKelas, kode), '(Belum ada kelas terdaftar — akan dibuat otomatis saat impor)', getDefaultKurikulumForKode(kode)]);
    } else {
      for (const k of kelasList) {
        guide.addRow([k.nama_kelas, k.tingkat, k.wali_kelas || '-', k.kurikulum || getDefaultKurikulumForKode(kode)]);
      }
    }
    guide.columns = [{ width: 40 }, { width: 28 }, { width: 32 }, { width: 42 }];
  }

  sh.columns = [
    { width: 6 },
    { width: 25, style: { numFmt: '@' } },
    { width: 13, style: { numFmt: '@' } },
    { width: 15, style: { numFmt: '@' } },
    { width: 20, style: { numFmt: '@' } },
    { width: 20, style: { numFmt: '@' } },
    { width: 28 },
    { width: 6 },
    { width: 18 },
    { width: 22 },
    { width: 24 },
    { width: 22 },
    { width: 22 },
    { width: 16, style: { numFmt: '@' } },
    { width: 28 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 12 },
  ];

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const filename =
    mode === 'template'
      ? `Template_Siswa_${jKodeSafe}_${tahun}.xlsx`
      : `Data_Siswa_${jKodeSafe}_${tahun}.xlsx`;
  return { buffer, filename };
}

export function isNonStudentGuideSheet(sheetName: string): boolean {
  const s = String(sheetName || '').trim().toLowerCase();
  if (!s) return false;
  return /^(panduan|petunjuk|guide|tata\s*cara|daftar\s*kelas|daftar\s*rombel|referensi|info|readme|rekap|ringkasan|summary)\b/.test(s);
}

export function isGenericSheetTitle(sheetName: string): boolean {
  const s = String(sheetName || '').trim().toLowerCase();
  if (!s) return true;
  return /^(sheet\s*\d+|template.*|data\s*siswa.*|daftar\s*siswa.*|emis(\s*4(\.0)?)?|data|siswa|santri)$/.test(s);
}

export function cleanDashEmpty(val: string): string {
  const s = String(val || '').trim();
  return s === '-' || s === '—' ? '' : s;
}

export function detectSiswaSheetHeader(sh: ExcelJS.Worksheet): {
  headerRowNum: number;
  hdrMap: Map<string, number>;
  hasHeaders: boolean;
} {
  const maxScan = Math.min(15, Math.max(1, sh.rowCount));
  for (let r = 1; r <= maxScan; r++) {
    const candidate = buildHeaderIndexMap(sh, r);
    if (candidate.size === 0) continue;
    const colNama = findHeaderCol(candidate, ['Nama Lengkap Siswa', 'Nama Lengkap', 'Nama Siswa', 'Nama']);
    if (colNama) {
      return { headerRowNum: r, hdrMap: candidate, hasHeaders: true };
    }
  }
  const fallbackMap = buildHeaderIndexMap(sh, 1);
  return { headerRowNum: 1, hdrMap: fallbackMap, hasHeaders: fallbackMap.size > 0 };
}

export function importSiswaFromWorkbook(
  db: ReturnType<typeof getDb>,
  actorId: number,
  jenjangId: number,
  tahun: number,
  wb: ExcelJS.Workbook,
  autoCreateClass = true,
  defaultTahunMasuk?: number,
  overwriteNis = false
): {
  imported: number;
  updated: number;
  skipped: number;
  createdClasses: string[];
  sheetsProcessed: Array<{ name: string; imported: number; updated: number; skipped: number }>;
  errors: string[];
} {
  if (!wb.worksheets || wb.worksheets.length === 0) {
    throw new Error('Sheet Excel kosong.');
  }
  const totalSheetRows = wb.worksheets.reduce((sum, s) => sum + (s?.rowCount || 0), 0);
  if (totalSheetRows > 15000) {
    throw new Error('Maksimal 15.000 baris total di seluruh sheet dalam satu file unggahan.');
  }

  const getStr = (row: ExcelJS.Row, col?: number) => (col ? cellText(row.getCell(col).value) : '');

  const fallbackTahunMasuk = normalizeTahunMasuk(defaultTahunMasuk, tahun);
  const nisAllocator = createNisAllocator(db, jenjangId, fallbackTahunMasuk);
  const jenjangKode = nisAllocator.info.kode;
  const defaultKurikulum = getDefaultKurikulumForKode(jenjangKode);

  const kelasRows = db
    .prepare('SELECT id, LOWER(nama_kelas) as nk FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as Array<{ id: number; nk: string }>;
  const kelasMap = new Map(kelasRows.map((k) => [k.nk.trim(), k.id]));

  const existingMap = new Map<string, number>();
  const prevRowById = new Map<number, any>();
  const curSiswa = db
    .prepare('SELECT * FROM siswa WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as any[];
  for (const s of curSiswa) {
    prevRowById.set(s.id, s);
    const nisVal = cleanExcelCodeCell(s.nis || '');
    const nisnVal = cleanExcelCodeCell(s.nisn || '');
    const nikVal = cleanExcelCodeCell(s.nik || '');
    if (nisVal) existingMap.set(`nis:${nisVal}`, s.id);
    if (nisnVal) existingMap.set(`nisn:${nisnVal}`, s.id);
    if (nikVal) existingMap.set(`nik:${nikVal}`, s.id);
    if (s.nama) existingMap.set(`nama:${String(s.nama).trim().toLowerCase()}`, s.id);
  }

  const insKelas = db.prepare(
    `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, kurikulum, wali_kelas, jumlah_putra, jumlah_putri, keterangan, aktif)
     VALUES (?, ?, ?, ?, ?, '', 0, 0, 'Dibuat otomatis saat impor Excel Yayasan', 1)`
  );
  const ins = db.prepare(
    `INSERT INTO siswa (
      jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
      nama_ayah, nama_ibu, nama_wali, no_hp, alamat, desa, kecamatan, kabupaten,
      kebutuhan_khusus, disabilitas, nomor_kip_pip, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const upd = db.prepare(
    `UPDATE siswa SET
      kelas_id = ?, nis = ?, nisn = ?, nik = ?, no_kk = ?, nama = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?,
      nama_ayah = ?, nama_ibu = ?, nama_wali = ?, no_hp = ?, alamat = ?, desa = ?, kecamatan = ?, kabupaten = ?,
      kebutuhan_khusus = ?, disabilitas = ?, nomor_kip_pip = ?, status = ?,
      updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  const createdClassesSet = new Set<string>();
  const sheetsProcessed: Array<{ name: string; imported: number; updated: number; skipped: number }> = [];
  const errors: string[] = [];
  const touchedKelas = new Set<number>();
  const touchedSiswaIds = new Set<number>();

  const candidateSheets = wb.worksheets.filter(
    (s) => s && s.rowCount > 0 && (wb.worksheets.length === 1 || !isNonStudentGuideSheet(s.name))
  );
  if (candidateSheets.length === 0) {
    throw new Error('Tidak ditemukan sheet data siswa yang valid di dalam file Excel.');
  }

  let validSheetsFound = 0;

  db.transaction(() => {
    for (const sh of candidateSheets) {
      const { headerRowNum, hdrMap, hasHeaders } = detectSiswaSheetHeader(sh);
      const colNama = findHeaderCol(
        hdrMap,
        ['Nama Lengkap Siswa', 'Nama Lengkap', 'Nama Siswa', 'Nama'],
        hasHeaders ? undefined : 7
      );
      if (!colNama) {
        continue;
      }
      validSheetsFound++;

      const colNis = findHeaderCol(
        hdrMap,
        ['NIS (Kosongkan = Otomatis)', 'NIS Kosongkan Otomatis', 'NIS', 'Nomor Induk Siswa'],
        hasHeaders ? undefined : 2
      );
      const colTahunMasuk = findHeaderCol(hdrMap, ['Tahun Masuk', 'Angkatan', 'Tahun Ajaran Masuk']);
      const colNisn = findHeaderCol(hdrMap, ['NISN'], hasHeaders ? undefined : 4);
      const colNik = findHeaderCol(hdrMap, ['NIK', 'NIK Siswa'], hasHeaders ? undefined : 5);
      const colKk = findHeaderCol(hdrMap, ['No. KK', 'No KK', 'KK', 'Nomor KK'], hasHeaders ? undefined : 6);
      const colJk = findHeaderCol(hdrMap, ['L/P', 'Jenis Kelamin (L/P)', 'Jenis Kelamin', 'JK'], hasHeaders ? undefined : 8);
      const colTempatLahir = findHeaderCol(hdrMap, ['Tempat Lahir', 'Kota Lahir'], hasHeaders ? undefined : 9);
      const colTglLahir = findHeaderCol(hdrMap, ['Tanggal Lahir (YYYY-MM-DD)', 'Tanggal Lahir', 'Tgl Lahir'], hasHeaders ? undefined : 10);
      const colTtlCombined = findHeaderCol(hdrMap, ['Tempat, Tanggal Lahir', 'Tempat Tanggal Lahir', 'TTL']);
      const colKelas = findHeaderCol(
        hdrMap,
        ['Tingkat - Rombel', 'Tingkat Rombel', 'Nama Kelas / Rombel', 'Nama Kelas', 'Kelas / Rombel', 'Kelas', 'Rombel'],
        hasHeaders ? undefined : 11
      );
      const colAyah = findHeaderCol(hdrMap, ['Nama Ayah Kandung', 'Nama Ayah', 'Ayah'], hasHeaders ? undefined : 12);
      const colIbu = findHeaderCol(hdrMap, ['Nama Ibu Kandung', 'Nama Ibu', 'Ibu'], hasHeaders ? undefined : 13);
      const colWali = findHeaderCol(hdrMap, ['Nama Wali', 'Wali']);
      const colHp = findHeaderCol(
        hdrMap,
        ['No Telepon', 'No. Telepon', 'Nomor Telepon', 'No. HP', 'No HP', 'HP', 'Telepon'],
        hasHeaders ? undefined : 14
      );
      const colAlamat = findHeaderCol(hdrMap, ['Alamat Lengkap', 'Alamat'], hasHeaders ? undefined : 15);
      const colDesa = findHeaderCol(hdrMap, ['Desa', 'Kelurahan'], hasHeaders ? undefined : 16);
      const colKec = findHeaderCol(hdrMap, ['Kecamatan'], hasHeaders ? undefined : 17);
      const colKab = findHeaderCol(hdrMap, ['Kabupaten', 'Kota'], hasHeaders ? undefined : 18);
      const colKebutuhanKhusus = findHeaderCol(hdrMap, ['Kebutuhan Khusus']);
      const colDisabilitas = findHeaderCol(hdrMap, ['Disabilitas']);
      const colKipPip = findHeaderCol(hdrMap, ['Nomor KIP/PIP', 'Nomor KIP PIP', 'No KIP/PIP', 'No KIP', 'KIP/PIP', 'KIP', 'PIP']);
      const colStatus = findHeaderCol(hdrMap, ['Status', 'Status Keaktifan'], hasHeaders ? undefined : 19);

      const sheetFallbackKelas = !isGenericSheetTitle(sh.name) ? sh.name.trim() : '';
      let sheetImp = 0;
      let sheetUpd = 0;
      let sheetSkip = 0;

      sh.eachRow((row, rowNum) => {
        if (rowNum <= headerRowNum) return;
        const rawNis = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNis)));
        const isAutoNisFlag = !rawNis || rawNis.toUpperCase() === 'AUTO';
        const rowTahunMasuk = normalizeTahunMasuk(getStr(row, colTahunMasuk), fallbackTahunMasuk);
        const nisn = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNisn)));
        const nik = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNik)));
        const noKk = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colKk)));
        const nama = getStr(row, colNama);
        if (!nama || nama === '-') {
          if (rawNis || nisn || nik) {
            skipped++;
            sheetSkip++;
            errors.push(`[${sh.name} Baris ${rowNum}]: Nama Lengkap Siswa wajib diisi.`);
          }
          return;
        }
        const jk = colJk ? parseJenisKelaminCell(getStr(row, colJk)) : 'L';
        const rawKelasCell = getStr(row, colKelas);
        const rawKelas = rawKelasCell || sheetFallbackKelas;
        const parsedKelas = parseTingkatRombelCell(rawKelas, jenjangKode);
        let kelasId: number | null = parsedKelas.namaKelas
          ? kelasMap.get(parsedKelas.namaKelas.toLowerCase()) ??
            (rawKelas ? kelasMap.get(rawKelas.toLowerCase()) ?? null : null)
          : null;
        if (parsedKelas.namaKelas && !kelasId && autoCreateClass) {
          const tingkat = parsedKelas.tingkat || inferTingkatFromNamaKelas(parsedKelas.namaKelas, jenjangKode);
          const kInfo = insKelas.run(jenjangId, tahun, tingkat, parsedKelas.namaKelas, defaultKurikulum);
          kelasId = Number(kInfo.lastInsertRowid);
          kelasMap.set(parsedKelas.namaKelas.toLowerCase(), kelasId);
          createdClassesSet.add(formatEmisTingkatRombel(tingkat, parsedKelas.namaKelas, jenjangKode));
        }

        let tempatLahir = getStr(row, colTempatLahir);
        let tglLahir = normalizeTanggalString(getStr(row, colTglLahir));
        if (colTtlCombined && (!tempatLahir || !tglLahir)) {
          const split = splitCombinedTtl(getStr(row, colTtlCombined));
          if (!tempatLahir) tempatLahir = split.tempat;
          if (!tglLahir) tglLahir = split.tanggal;
        }

        const ayah = cleanDashEmpty(getStr(row, colAyah));
        const ibu = cleanDashEmpty(getStr(row, colIbu));
        const wali = cleanDashEmpty(getStr(row, colWali));
        const noHp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colHp)));
        const alamat = getStr(row, colAlamat);
        const desa = getStr(row, colDesa);
        const kecamatan = getStr(row, colKec);
        const kabupaten = getStr(row, colKab);
        const kebutuhanKhusus = getStr(row, colKebutuhanKhusus) || 'Tidak Ada';
        const disabilitas = getStr(row, colDisabilitas) || 'Tidak Ada';
        const nomorKipPip = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colKipPip)));
        const status = parseStatusSiswaCell(getStr(row, colStatus));

        let matchId: number | undefined =
          (!isAutoNisFlag ? existingMap.get(`nis:${rawNis}`) : undefined) ||
          (nisn ? existingMap.get(`nisn:${nisn}`) : undefined) ||
          (nik ? existingMap.get(`nik:${nik}`) : undefined);
        if (!matchId) {
          const candidateByName = existingMap.get(`nama:${nama.toLowerCase()}`);
          if (candidateByName) {
            const prevRec = prevRowById.get(candidateByName) || {};
            const prevNisn = cleanExcelCodeCell(prevRec.nisn || '');
            const prevNik = cleanExcelCodeCell(prevRec.nik || '');
            const nisnConflict = Boolean(nisn && prevNisn && nisn !== prevNisn);
            const nikConflict = Boolean(nik && prevNik && nik !== prevNik);
            if (!nisnConflict && !nikConflict) {
              matchId = candidateByName;
            }
          }
        }

        if (matchId) {
          const prev = prevRowById.get(matchId) || {};
          const prevNis = String(prev.nis || '').trim();
          let finalNis: string;
          if (overwriteNis) {
            finalNis = nisAllocator.next(rowTahunMasuk);
          } else if (!isAutoNisFlag) {
            finalNis = rawNis;
          } else if (prevNis) {
            finalNis = prevNis;
          } else {
            finalNis = nisAllocator.next(rowTahunMasuk);
          }
          const hasEffectiveKelas = Boolean(colKelas || sheetFallbackKelas);
          const mergedKelasId = hasEffectiveKelas ? (kelasId ?? prev.kelas_id ?? null) : (prev.kelas_id ?? null);
          const mergedNoKk = colKk ? noKk : String(prev.no_kk || '');
          const mergedWali = colWali ? wali : String(prev.nama_wali || '');
          const mergedDesa = colDesa ? desa : String(prev.desa || '');
          const mergedKec = colKec ? kecamatan : String(prev.kecamatan || '');
          const mergedKab = colKab ? kabupaten : String(prev.kabupaten || '');
          const mergedKeb = colKebutuhanKhusus ? kebutuhanKhusus : String(prev.kebutuhan_khusus || 'Tidak Ada');
          const mergedDis = colDisabilitas ? disabilitas : String(prev.disabilitas || 'Tidak Ada');
          const mergedKip = colKipPip ? nomorKipPip : String(prev.nomor_kip_pip || '');
          const mergedNisn = colNisn ? (nisn || String(prev.nisn || '')) : String(prev.nisn || '');
          const mergedNik = colNik ? (nik || String(prev.nik || '')) : String(prev.nik || '');

          upd.run(
            mergedKelasId,
            finalNis,
            mergedNisn,
            mergedNik,
            mergedNoKk,
            nama,
            colJk ? jk : String(prev.jenis_kelamin || 'L'),
            colTempatLahir || colTtlCombined ? tempatLahir : String(prev.tempat_lahir || ''),
            colTglLahir || colTtlCombined ? tglLahir : String(prev.tanggal_lahir || ''),
            colAyah ? ayah : String(prev.nama_ayah || ''),
            colIbu ? ibu : String(prev.nama_ibu || ''),
            mergedWali,
            colHp ? noHp : String(prev.no_hp || ''),
            colAlamat ? alamat : String(prev.alamat || ''),
            mergedDesa,
            mergedKec,
            mergedKab,
            mergedKeb,
            mergedDis,
            mergedKip,
            colStatus ? status : String(prev.status || 'AKTIF'),
            matchId
          );
          prevRowById.set(matchId, { ...prev, nis: finalNis, nisn: mergedNisn, nik: mergedNik });
          existingMap.set(`nama:${nama.toLowerCase()}`, matchId);
          if (finalNis) existingMap.set(`nis:${finalNis}`, matchId);
          if (mergedNisn) existingMap.set(`nisn:${mergedNisn}`, matchId);
          if (mergedNik) existingMap.set(`nik:${mergedNik}`, matchId);
          if (prev.kelas_id && prev.kelas_id !== mergedKelasId) touchedKelas.add(Number(prev.kelas_id));
          if (mergedKelasId) touchedKelas.add(mergedKelasId);
          touchedSiswaIds.add(matchId);
          updated++;
          sheetUpd++;
        } else {
          const finalNis = overwriteNis || isAutoNisFlag ? nisAllocator.next(rowTahunMasuk) : rawNis;
          const info = ins.run(
            jenjangId,
            tahun,
            kelasId,
            finalNis,
            nisn,
            nik,
            noKk,
            nama,
            jk,
            tempatLahir,
            tglLahir,
            ayah,
            ibu,
            wali,
            noHp,
            alamat,
            desa,
            kecamatan,
            kabupaten,
            kebutuhanKhusus,
            disabilitas,
            nomorKipPip,
            status
          );
          const nid = Number(info.lastInsertRowid);
          prevRowById.set(nid, { id: nid, nis: finalNis, nisn, nik, kelas_id: kelasId });
          existingMap.set(`nama:${nama.toLowerCase()}`, nid);
          if (finalNis) existingMap.set(`nis:${finalNis}`, nid);
          if (nisn) existingMap.set(`nisn:${nisn}`, nid);
          if (nik) existingMap.set(`nik:${nik}`, nid);
          if (kelasId) touchedKelas.add(kelasId);
          touchedSiswaIds.add(nid);
          imported++;
          sheetImp++;
        }
      });

      if (sheetImp > 0 || sheetUpd > 0 || sheetSkip > 0) {
        sheetsProcessed.push({ name: sh.name, imported: sheetImp, updated: sheetUpd, skipped: sheetSkip });
      }
    }
  })();

  if (validSheetsFound === 0) {
    throw new Error('Kolom "Nama Lengkap" atau "Nama Lengkap Siswa" tidak ditemukan pada baris header file Excel.');
  }

  for (const kid of touchedKelas) syncKelasStudentCounts(db, kid);
  syncCentralPeopleRegistry(db);
  for (const sid of touchedSiswaIds) syncSingleSiswaRiwayat(db, sid);

  const createdClasses = Array.from(createdClassesSet);
  const sheetSummary = sheetsProcessed.length > 0 ? ` (${sheetsProcessed.length} sheet)` : '';
  logAudit(
    db,
    actorId,
    'IMPOR_EXCEL_SISWA',
    'siswa',
    null,
    `Impor Excel Siswa${sheetSummary} (jenjang ${jenjangId}, TA ${tahun}): ${imported} baru, ${updated} diperbarui, ${skipped} dilewati`,
    jenjangId
  );
  return { imported, updated, skipped, createdClasses, sheetsProcessed, errors };
}

export function registerExtraRoutes(app: express.Express) {
  const WRITE_MASTER_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'] as const;
  const WRITE_FINANCE_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'] as const;

  // ==================== 1. DATA USTADZ / GURU + IMPORT/EXPORT EXCEL ====================
  app.get('/api/ustadz', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    res.json(db.prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ? ORDER BY aktif DESC, nama ASC').all(jenjangId, tahun));
  });

  app.post('/api/ustadz', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.nama || !String(b.nama).trim()) {
      return res.status(400).json({ error: 'Nama ustadz / guru wajib diisi.' });
    }
    const statusNpwp = b.status_npwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
    const honor = Math.max(0, Number(b.honor_bulanan || 0));
    const jk = b.jenis_kelamin === 'P' ? 'P' : 'L';
    const cleanNik = cleanExcelCodeCell(b.nik || '');
    const cleanNuptk = cleanExcelCodeCell(b.nuptk || '');
    const unitGuruRows = db
      .prepare('SELECT id, nomor_induk_guru, nama, nik, nuptk FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, tahun) as any[];
    const dupGuru = unitGuruRows.find(
      (u) =>
        (isNonEmptyIdentity(cleanNik, 10) && cleanIdentityCode(u.nik) === cleanIdentityCode(cleanNik)) ||
        (isNonEmptyIdentity(cleanNuptk, 12) && cleanIdentityCode(u.nuptk) === cleanIdentityCode(cleanNuptk))
    );
    if (dupGuru) {
      return res.status(409).json({
        error: `Guru atas nama "${dupGuru.nama}" (${dupGuru.nomor_induk_guru || 'terdaftar'}) dengan NIK/NUPTK tersebut sudah tercatat di lembaga dan tahun ajaran ini.`,
        duplicate: dupGuru,
      });
    }
    const rawNig = String(b.nomor_induk_guru || '').trim();
    const finalNig = !rawNig || rawNig.toUpperCase() === 'AUTO' ? createNigAllocator(db, jenjangId, tahun).next() : rawNig;
    const info = db
      .prepare(
        `INSERT INTO ustadz (
          jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir,
          nama_ibu_kandung, alamat, rt_rw, desa, kecamatan, kabupaten, email, email_madrasah, password_awal, no_hp,
          status_kepegawaian, jenis_ptk, status_penugasan, status_sertifikasi,
          pendidikan_terakhir, jurusan, tahun_lulus,
          tmt_pengangkatan, tugas_tambahan, mapel_diampu, jabatan, status_npwp, npwp,
          honor_bulanan, no_rekening, nama_bank, aktif,
          foto_path, scan_ktp_path, scan_kk_path, scan_akta_path,
          scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path,
          scan_ijazah_s1_path, scan_ijazah_s2_path, scan_npwp_path, scan_rekening_path,
          nomor_induk_guru
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?
        )`
      )
      .run(
        jenjangId,
        tahun,
        String(b.nama).trim(),
        cleanExcelCodeCell(b.nik || ''),
        cleanExcelCodeCell(b.nuptk || ''),
        cleanExcelCodeCell(b.npk || ''),
        cleanExcelCodeCell(b.nip || ''),
        jk,
        String(b.tempat_lahir || '').trim(),
        String(b.tanggal_lahir || '').trim(),
        String(b.nama_ibu_kandung || '').trim(),
        String(b.alamat || '').trim(),
        String(b.rt_rw || '').trim(),
        String(b.desa || '').trim(),
        String(b.kecamatan || '').trim(),
        String(b.kabupaten || '').trim(),
        String(b.email || '').trim(),
        String(b.email_madrasah || '').trim(),
        String(b.password_awal || '').trim(),
        cleanExcelCodeCell(b.no_hp || ''),
        String(b.status_kepegawaian || 'Non PNS').trim(),
        String(b.jenis_ptk || 'Guru Mapel').trim(),
        String(b.status_penugasan || 'Satminkal').trim(),
        String(b.status_sertifikasi || 'Belum Sertifikasi').trim(),
        String(b.pendidikan_terakhir || 'S-1').trim(),
        String(b.jurusan || '').trim(),
        String(b.tahun_lulus || '').trim(),
        String(b.tmt_pengangkatan || '').trim(),
        String(b.tugas_tambahan || '').trim(),
        String(b.mapel_diampu || b.jabatan || '').trim(),
        String(b.jabatan || 'Ustadz / Guru Diniyah').trim(),
        statusNpwp,
        cleanExcelCodeCell(b.npwp || ''),
        honor,
        cleanExcelCodeCell(b.no_rekening || ''),
        String(b.nama_bank || '').trim(),
        b.aktif === 0 || b.aktif === false ? 0 : 1,
        String(b.foto_path || '').trim(),
        String(b.scan_ktp_path || '').trim(),
        String(b.scan_kk_path || '').trim(),
        String(b.scan_akta_path || '').trim(),
        String(b.scan_ijazah_sd_path || '').trim(),
        String(b.scan_ijazah_smp_path || '').trim(),
        String(b.scan_ijazah_sma_path || '').trim(),
        String(b.scan_ijazah_s1_path || '').trim(),
        String(b.scan_ijazah_s2_path || '').trim(),
        String(b.scan_npwp_path || '').trim(),
        String(b.scan_rekening_path || '').trim(),
        finalNig
      );
    const newUstadzId = Number(info.lastInsertRowid);
    const jabLow = String(b.jabatan || '').toLowerCase();
    const peranKat: 'PEGAWAI' | 'USTADZ_GURU' =
      /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(jabLow) &&
      !/guru|ustadz|tutor/.test(jabLow)
        ? 'PEGAWAI'
        : 'USTADZ_GURU';
    const orangId = upsertCentralPersonForUnit(db, {
      existingOrangId: b.orang_id ? Number(b.orang_id) : null,
      jenjangId,
      peranKategori: peranKat,
      nama: String(b.nama).trim(),
      nik: cleanExcelCodeCell(b.nik || ''),
      nuptk: cleanExcelCodeCell(b.nuptk || b.npk || ''),
      jenisKelamin: jk,
      tempatLahir: String(b.tempat_lahir || '').trim(),
      tanggalLahir: String(b.tanggal_lahir || '').trim(),
      noHp: cleanExcelCodeCell(b.no_hp || ''),
      email: String(b.email || '').trim(),
      alamat: String(b.alamat || '').trim(),
      fotoPath: String(b.foto_path || '').trim(),
      jabatanAtauKelas: String(b.jabatan || 'Ustadz / Guru Diniyah').trim(),
      nomorIndukUnit: finalNig || cleanExcelCodeCell(b.nuptk || b.npk || b.nip || b.nik || ''),
      ustadzId: newUstadzId,
      tahunMulai: tahun,
      statusKeanggotaan: b.aktif === 0 || b.aktif === false ? 'NONAKTIF' : 'AKTIF',
    });
    db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(orangId, newUstadzId);
    recordUstadzRiwayat(db, newUstadzId, 'Penugasan awal');
    const skId = ensureSkForUstadz(db, newUstadzId, tahun);
    const extraJenjangIds = Array.isArray(b.extra_jenjang_ids)
      ? b.extra_jenjang_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== jenjangId)
      : [];
    const allowedUnitIds: number[] | null =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? null
        : (Array.isArray(actor.allowed_jenjang_ids) ? actor.allowed_jenjang_ids : [actor.jenjang_id]).filter(
            (n): n is number => typeof n === 'number' && n > 0
          );
    const linkedAssignments =
      extraJenjangIds.length > 0
        ? createCrossUnitGuruAssignments(db, {
            sourceUstadzId: newUstadzId,
            sourceJenjangId: jenjangId,
            orangId,
            tahun,
            extraJenjangIds,
            allowedJenjangIds: allowedUnitIds,
          })
        : [];
    logAudit(db, actor.id, 'TAMBAH_USTADZ', 'ustadz', newUstadzId, `Menambah data ustadz (jenjang ${jenjangId}, TA ${tahun}): ${b.nama} + SK otomatis ID ${skId}`, jenjangId);
    res.json({ id: newUstadzId, skId, orang_id: orangId, nomor_induk_guru: finalNig, linkedAssignments });
  });

  app.put('/api/ustadz/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ error: 'ID ustadz tidak valid.' });
    }
    const prev = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data ustadz tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const b = req.body || {};
    if (!b.nama || !String(b.nama).trim()) {
      return res.status(400).json({ error: 'Nama ustadz / guru wajib diisi.' });
    }
    const statusNpwp = b.status_npwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
    const honor = Math.max(0, Number(b.honor_bulanan ?? prev.honor_bulanan ?? 0));
    const newJabatan = String(b.jabatan || prev.jabatan || 'Ustadz / Guru Diniyah').trim();
    const jk = (b.jenis_kelamin ?? prev.jenis_kelamin) === 'P' ? 'P' : 'L';
    db.prepare(
      `UPDATE ustadz SET
        nama = ?, nik = ?, nuptk = ?, npk = ?, nip = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?,
        nama_ibu_kandung = ?, alamat = ?, rt_rw = ?, desa = ?, kecamatan = ?, kabupaten = ?, email = ?, email_madrasah = ?, password_awal = ?, no_hp = ?,
        status_kepegawaian = ?, jenis_ptk = ?, status_penugasan = ?, status_sertifikasi = ?,
        pendidikan_terakhir = ?, jurusan = ?, tahun_lulus = ?,
        tmt_pengangkatan = ?, tugas_tambahan = ?, mapel_diampu = ?, jabatan = ?, status_npwp = ?, npwp = ?,
        honor_bulanan = ?, no_rekening = ?, nama_bank = ?, aktif = ?,
        foto_path = ?, scan_ktp_path = ?, scan_kk_path = ?, scan_akta_path = ?,
        scan_ijazah_sd_path = ?, scan_ijazah_smp_path = ?, scan_ijazah_sma_path = ?,
        scan_ijazah_s1_path = ?, scan_ijazah_s2_path = ?, scan_npwp_path = ?, scan_rekening_path = ?
       WHERE id = ?`
    ).run(
      String(b.nama).trim(),
      cleanExcelCodeCell(b.nik ?? prev.nik ?? ''),
      cleanExcelCodeCell(b.nuptk ?? prev.nuptk ?? ''),
      cleanExcelCodeCell(b.npk ?? prev.npk ?? ''),
      cleanExcelCodeCell(b.nip ?? prev.nip ?? ''),
      jk,
      String(b.tempat_lahir ?? prev.tempat_lahir ?? '').trim(),
      String(b.tanggal_lahir ?? prev.tanggal_lahir ?? '').trim(),
      String(b.nama_ibu_kandung ?? prev.nama_ibu_kandung ?? '').trim(),
      String(b.alamat ?? prev.alamat ?? '').trim(),
      String(b.rt_rw ?? prev.rt_rw ?? '').trim(),
      String(b.desa ?? prev.desa ?? '').trim(),
      String(b.kecamatan ?? prev.kecamatan ?? '').trim(),
      String(b.kabupaten ?? prev.kabupaten ?? '').trim(),
      String(b.email ?? prev.email ?? '').trim(),
      String(b.email_madrasah ?? prev.email_madrasah ?? '').trim(),
      String(b.password_awal ?? prev.password_awal ?? '').trim(),
      cleanExcelCodeCell(b.no_hp ?? prev.no_hp ?? ''),
      String(b.status_kepegawaian ?? prev.status_kepegawaian ?? 'Non PNS').trim(),
      String(b.jenis_ptk ?? prev.jenis_ptk ?? 'Guru Mapel').trim(),
      String(b.status_penugasan ?? prev.status_penugasan ?? 'Satminkal').trim(),
      String(b.status_sertifikasi ?? prev.status_sertifikasi ?? 'Belum Sertifikasi').trim(),
      String(b.pendidikan_terakhir ?? prev.pendidikan_terakhir ?? 'S-1').trim(),
      String(b.jurusan ?? prev.jurusan ?? '').trim(),
      String(b.tahun_lulus ?? prev.tahun_lulus ?? '').trim(),
      String(b.tmt_pengangkatan ?? prev.tmt_pengangkatan ?? '').trim(),
      String(b.tugas_tambahan ?? prev.tugas_tambahan ?? '').trim(),
      String(b.mapel_diampu ?? prev.mapel_diampu ?? newJabatan).trim(),
      newJabatan,
      statusNpwp,
      cleanExcelCodeCell(b.npwp ?? prev.npwp ?? ''),
      honor,
      cleanExcelCodeCell(b.no_rekening ?? prev.no_rekening ?? ''),
      String(b.nama_bank ?? prev.nama_bank ?? '').trim(),
      b.aktif === 0 || b.aktif === false ? 0 : 1,
      String(b.foto_path ?? prev.foto_path ?? '').trim(),
      String(b.scan_ktp_path ?? prev.scan_ktp_path ?? '').trim(),
      String(b.scan_kk_path ?? prev.scan_kk_path ?? '').trim(),
      String(b.scan_akta_path ?? prev.scan_akta_path ?? '').trim(),
      String(b.scan_ijazah_sd_path ?? prev.scan_ijazah_sd_path ?? '').trim(),
      String(b.scan_ijazah_smp_path ?? prev.scan_ijazah_smp_path ?? '').trim(),
      String(b.scan_ijazah_sma_path ?? prev.scan_ijazah_sma_path ?? '').trim(),
      String(b.scan_ijazah_s1_path ?? prev.scan_ijazah_s1_path ?? '').trim(),
      String(b.scan_ijazah_s2_path ?? prev.scan_ijazah_s2_path ?? '').trim(),
      String(b.scan_npwp_path ?? prev.scan_npwp_path ?? '').trim(),
      String(b.scan_rekening_path ?? prev.scan_rekening_path ?? '').trim(),
      id
    );
    if (prev && newJabatan) {
      db.prepare("UPDATE sk_ustadz SET tugas_mengajar = ?, gaji_pokok = CASE WHEN gaji_pokok = 0 THEN ? ELSE gaji_pokok END WHERE ustadz_id = ? AND is_custom = 0 AND (tugas_mengajar = ? OR tugas_mengajar = '')").run(
        newJabatan,
        honor,
        id,
        prev.jabatan || ''
      );
    }
    const updJabLow = newJabatan.toLowerCase();
    const updPeranKat: 'PEGAWAI' | 'USTADZ_GURU' =
      /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(updJabLow) &&
      !/guru|ustadz|tutor/.test(updJabLow)
        ? 'PEGAWAI'
        : 'USTADZ_GURU';
    const syncedOrangId = upsertCentralPersonForUnit(db, {
      existingOrangId: prev.orang_id ?? null,
      jenjangId: prev.jenjang_id,
      peranKategori: updPeranKat,
      nama: String(b.nama).trim(),
      nik: cleanExcelCodeCell(b.nik ?? prev.nik ?? ''),
      nuptk: cleanExcelCodeCell(b.nuptk ?? prev.nuptk ?? b.npk ?? prev.npk ?? ''),
      jenisKelamin: jk,
      tempatLahir: String(b.tempat_lahir ?? prev.tempat_lahir ?? '').trim(),
      tanggalLahir: String(b.tanggal_lahir ?? prev.tanggal_lahir ?? '').trim(),
      noHp: cleanExcelCodeCell(b.no_hp ?? prev.no_hp ?? ''),
      email: String(b.email ?? prev.email ?? '').trim(),
      alamat: String(b.alamat ?? prev.alamat ?? '').trim(),
      fotoPath: String(b.foto_path ?? prev.foto_path ?? '').trim(),
      jabatanAtauKelas: newJabatan,
      nomorIndukUnit: cleanExcelCodeCell(b.nuptk ?? prev.nuptk ?? b.npk ?? prev.npk ?? b.nip ?? prev.nip ?? ''),
      ustadzId: id,
      tahunMulai: Number(prev.tahun || 2026),
      statusKeanggotaan: b.aktif === 0 || b.aktif === false ? 'NONAKTIF' : 'AKTIF',
    });
    if (prev.orang_id !== syncedOrangId) {
      db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(syncedOrangId, id);
    }
    const newAktifVal = b.aktif === 0 || b.aktif === false ? 0 : 1;
    if (
      prev.jabatan !== newJabatan ||
      Number(prev.honor_bulanan || 0) !== honor ||
      Number(prev.aktif ?? 1) !== newAktifVal
    ) {
      recordUstadzRiwayat(db, id, 'Pembaruan jabatan, honor, atau status aktif');
    }
    const syncedLinkedGuru = syncGuruBiodataAcrossUnits(db, id);
    logAudit(db, actor.id, 'UBAH_USTADZ', 'ustadz', id, `Memperbarui data ustadz ID ${id}`, prev.jenjang_id);
    res.json({ ok: true, syncedLinkedCount: syncedLinkedGuru });
  });

  app.delete('/api/ustadz/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM ustadz WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Data ustadz tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM ustadz WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_USTADZ', 'ustadz', id, `Menghapus data ustadz ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/ustadz/honor-pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const periode = String(
        req.query.periode || (tahap === 'TAHUNAN' ? `Bulan Berjalan ${tahun}` : stage.label)
      );
      const buf = await generateHonorUstadzPdf(db, periode, jenjangId, tahun);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Daftar_Honor_Ustadz_${tahun}${stage.fileSuffix}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/ustadz/excel-export', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { buffer, filename } = await buildUstadzExcelWorkbook(db, jenjangId, tahun, 'export');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/ustadz/excel-template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { buffer, filename } = await buildUstadzExcelWorkbook(db, jenjangId, tahun, 'template');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/ustadz/excel-import', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    excelUpload.single('file')(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      }
      try {
        const db = getDb();
        const tahun = getTahunFromReq(req);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);
        const result = importUstadzFromWorkbook(db, actor.id, jenjangId, tahun, wb);
        res.json(result);
      } catch (e: any) {
        res.status(400).json({ error: `Gagal memproses file Excel: ${e.message}` });
      }
    });
  });

  // ==================== 2. DATA SANTRI / KELAS + SISWA INDIVIDUAL + MATA PELAJARAN ====================
  app.get('/api/santri', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const rows = db
      .prepare(
        `SELECT k.*,
                (SELECT COUNT(*) FROM siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF') as siswa_aktif_count,
                (SELECT COUNT(*) FROM siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF' AND s.jenis_kelamin = 'L') as siswa_putra_count,
                (SELECT COUNT(*) FROM siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF' AND s.jenis_kelamin = 'P') as siswa_putri_count
         FROM santri_kelas k
         WHERE k.jenjang_id = ? AND k.tahun = ?
         ORDER BY k.aktif DESC, k.tingkat ASC, k.nama_kelas ASC`
      )
      .all(jenjangId, tahun);
    res.json(rows);
  });

  app.post('/api/santri', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.tingkat || !b.nama_kelas) {
      return res.status(400).json({ error: 'Tingkat dan nama kelas wajib diisi.' });
    }
    const putra = Math.max(0, Math.floor(Number(b.jumlah_putra || 0)));
    const putri = Math.max(0, Math.floor(Number(b.jumlah_putri || 0)));
    const info = db
      .prepare(
        `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, alias, kurikulum, wali_kelas, ketua_kamar_siswa_id, ketua_kamar_nama, jumlah_putra, jumlah_putri, keterangan, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        jenjangId,
        Number(b.tahun || tahun),
        String(b.tingkat).trim(),
        String(b.nama_kelas).trim(),
        String(b.alias || '').trim(),
        String(b.kurikulum || 'Kurikulum Merdeka').trim(),
        String(b.wali_kelas || '').trim(),
        b.ketua_kamar_siswa_id ? Number(b.ketua_kamar_siswa_id) : null,
        String(b.ketua_kamar_nama || '').trim(),
        putra,
        putri,
        String(b.keterangan || '').trim(),
        b.aktif === 0 || b.aktif === false ? 0 : 1
      );
    logAudit(db, actor.id, 'TAMBAH_SANTRI_KELAS', 'santri_kelas', Number(info.lastInsertRowid), `Kelas ${b.tingkat} - ${b.nama_kelas} (TA ${tahun})`, jenjangId);
    res.json({ id: info.lastInsertRowid });
  });

  app.put('/api/santri/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.tingkat || !b.nama_kelas) {
      return res.status(400).json({ error: 'Tingkat dan nama kelas wajib diisi.' });
    }
    const prev = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const putra = Math.max(0, Math.floor(Number(b.jumlah_putra ?? prev.jumlah_putra ?? 0)));
    const putri = Math.max(0, Math.floor(Number(b.jumlah_putri ?? prev.jumlah_putri ?? 0)));
    db.prepare(
      `UPDATE santri_kelas SET
        tahun = ?, tingkat = ?, nama_kelas = ?, alias = ?, kurikulum = ?, wali_kelas = ?,
        ketua_kamar_siswa_id = ?, ketua_kamar_nama = ?,
        jumlah_putra = ?, jumlah_putri = ?, keterangan = ?, aktif = ?
       WHERE id = ?`
    ).run(
      Number(b.tahun || tahun),
      String(b.tingkat).trim(),
      String(b.nama_kelas).trim(),
      String(b.alias ?? prev.alias ?? '').trim(),
      String(b.kurikulum ?? prev.kurikulum ?? 'Kurikulum Merdeka').trim(),
      String(b.wali_kelas || '').trim(),
      b.ketua_kamar_siswa_id !== undefined ? (b.ketua_kamar_siswa_id ? Number(b.ketua_kamar_siswa_id) : null) : prev.ketua_kamar_siswa_id ?? null,
      String(b.ketua_kamar_nama ?? prev.ketua_kamar_nama ?? '').trim(),
      putra,
      putri,
      String(b.keterangan || '').trim(),
      b.aktif === 0 || b.aktif === false ? 0 : 1,
      id
    );
    logAudit(db, actor.id, 'UBAH_SANTRI_KELAS', 'santri_kelas', id, `Memperbarui kelas ${b.nama_kelas}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/santri/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM santri_kelas WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM santri_kelas WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_SANTRI_KELAS', 'santri_kelas', id, `Menghapus kelas santri ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/santri/excel-export', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const rows = db
        .prepare('SELECT * FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? ORDER BY tingkat ASC, nama_kelas ASC')
        .all(jenjangId, tahun) as any[];

      const wb = new ExcelJS.Workbook();
      const sh = wb.addWorksheet('Data Siswa Santri');
      sh.addRow(['No', 'Tingkat', 'Nama Kelas / Rombel', 'Wali Kelas / Tutor', 'Jumlah Putra', 'Jumlah Putri', 'Total Siswa/Santri', 'Keterangan']);
      const hdr = sh.getRow(1);
      hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
      hdr.height = 24;

      rows.forEach((r, idx) => {
        const pa = Number(r.jumlah_putra || 0);
        const pi = Number(r.jumlah_putri || 0);
        sh.addRow([idx + 1, r.tingkat || '', r.nama_kelas || '', r.wali_kelas || '', pa, pi, pa + pi, r.keterangan || '']);
      });
      sh.columns = [
        { width: 6 },
        { width: 18 },
        { width: 24 },
        { width: 28 },
        { width: 15 },
        { width: 15 },
        { width: 18 },
        { width: 32 },
      ];

      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      const jKode = (jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Data_Siswa_Santri_${jKode}_${tahun}.xlsx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/santri/excel-template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const isPkbm = jRow?.kode === 'PKBM';
      const isPonpes = jRow?.kode === 'PONPES';

      const wb = new ExcelJS.Workbook();
      const sh = wb.addWorksheet('Template Siswa Santri');
      sh.addRow(['No', 'Tingkat', 'Nama Kelas / Rombel', 'Wali Kelas / Tutor', 'Jumlah Putra', 'Jumlah Putri', 'Total Siswa/Santri', 'Keterangan']);
      const hdr = sh.getRow(1);
      hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
      hdr.height = 24;

      sh.addRow([
        1,
        isPkbm ? 'Paket B' : isPonpes ? 'Takhasus' : 'Kelas 1',
        isPkbm ? 'Paket B Kelas VIII' : isPonpes ? 'Asrama / Majelis Putra' : '1-A (Ula)',
        isPkbm ? 'Dewi Masitoh, S.Pd' : 'Ust. Ahmad Fauzi',
        18,
        16,
        34,
        isPkbm ? 'Warga Belajar Paket B Aktif Dapodik' : isPonpes ? 'Santri mukim aktif Tahun Ajaran baru' : 'Santri aktif Tahun Ajaran baru',
      ]);
      sh.columns = [
        { width: 6 },
        { width: 18 },
        { width: 24 },
        { width: 28 },
        { width: 15 },
        { width: 15 },
        { width: 18 },
        { width: 32 },
      ];

      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Template_Import_Siswa_Santri_${tahun}.xlsx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/santri/excel-import', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    excelUpload.single('file')(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      }
      try {
        const db = getDb();
        const tahun = getTahunFromReq(req);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);
        const sh = wb.worksheets[0];
        if (!sh) {
          return res.status(400).json({ error: 'Sheet Excel kosong atau tidak ditemukan.' });
        }

        let imported = 0;
        let updated = 0;
        let skipped = 0;
        const errors: string[] = [];

        const existingMap = new Map<string, number>();
        const curRows = db
          .prepare('SELECT id, tingkat, nama_kelas FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
          .all(jenjangId, tahun) as Array<{ id: number; tingkat: string; nama_kelas: string }>;
        for (const r of curRows) {
          existingMap.set(`${r.tingkat.trim().toLowerCase()}||${r.nama_kelas.trim().toLowerCase()}`, r.id);
        }

        const ins = db.prepare(
          `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, wali_kelas, jumlah_putra, jumlah_putri, keterangan)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const upd = db.prepare(
          `UPDATE santri_kelas SET wali_kelas = ?, jumlah_putra = ?, jumlah_putri = ?, keterangan = ? WHERE id = ?`
        );

        db.transaction(() => {
          sh.eachRow((row, rowNum) => {
            if (rowNum === 1) return;
            const tingkat = cellText(row.getCell(2).value);
            const namaKelas = cellText(row.getCell(3).value);
            if (!tingkat || !namaKelas) {
              const hasAny = [4, 5, 6].some((c) => cellText(row.getCell(c).value) !== '');
              if (hasAny) {
                skipped++;
                errors.push(`Baris ${rowNum}: Tingkat dan Nama Kelas wajib diisi.`);
              }
              return;
            }
            const waliKelas = cellText(row.getCell(4).value);
            const putra = Math.max(0, Math.floor(cellNum(row.getCell(5).value)));
            const putri = Math.max(0, Math.floor(cellNum(row.getCell(6).value)));
            const keterangan = cellText(row.getCell(8).value);

            const key = `${tingkat.toLowerCase()}||${namaKelas.toLowerCase()}`;
            const existingId = existingMap.get(key);
            if (existingId) {
              upd.run(waliKelas, putra, putri, keterangan, existingId);
              updated++;
            } else {
              const info = ins.run(jenjangId, tahun, tingkat, namaKelas, waliKelas, putra, putri, keterangan);
              existingMap.set(key, Number(info.lastInsertRowid));
              imported++;
            }
          });
        })();

        logAudit(
          db,
          actor.id,
          'IMPOR_EXCEL_SANTRI',
          'santri_kelas',
          null,
          `Impor Excel Siswa/Santri (jenjang ${jenjangId}, TA ${tahun}): ${imported} baru, ${updated} diperbarui`,
          jenjangId
        );
        res.json({ imported, updated, skipped, errors });
      } catch (e: any) {
        res.status(400).json({ error: `Gagal memproses file Excel: ${e.message}` });
      }
    });
  });

  // ==================== 2B. DATA SISWA INDIVIDUAL (DAPODIK / EMIS) ====================
  app.get('/api/siswa', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const kelasId = req.query.kelasId ? Number(req.query.kelasId) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : '';

    let sql = `
      SELECT s.*, k.nama_kelas, k.tingkat as tingkat_kelas, k.kurikulum as kurikulum_kelas
      FROM siswa s
      LEFT JOIN santri_kelas k ON k.id = s.kelas_id
      WHERE s.jenjang_id = ? AND s.tahun = ?
    `;
    const params: any[] = [jenjangId, tahun];
    if (kelasId && Number.isFinite(kelasId)) {
      sql += ' AND s.kelas_id = ?';
      params.push(kelasId);
    }
    if (status && status !== 'SEMUA') {
      sql += ' AND s.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY k.tingkat ASC, k.nama_kelas ASC, s.nama ASC';

    let rows = db.prepare(sql).all(...params) as any[];
    if (q) {
      rows = rows.filter((r) =>
        [r.nama, r.nis, r.nisn, r.nik, r.nama_kelas, r.nama_ayah, r.nama_ibu].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
    }
    res.json(rows);
  });

  app.get('/api/siswa/next-nis', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahunMasuk = normalizeTahunMasuk(req.query.tahunMasuk, tahun);
    const alloc = createNisAllocator(db, jenjangId, tahunMasuk);
    res.json({
      nextNis: alloc.peek(tahunMasuk),
      identitas: alloc.info.cleanIdentitas,
      identitasLabel: alloc.info.identitasLabel,
      hasIdentitas: alloc.info.hasIdentitas,
      prefixBase: alloc.info.prefixBase,
      tahunMasuk,
      tahunDigits: alloc.info.tahunDigits,
      yearSegment: formatNisYearSegment(alloc.info.kode, tahunMasuk),
      kode: alloc.info.kode,
    });
  });

  app.post('/api/siswa', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.nama || !String(b.nama).trim()) {
      return res.status(400).json({ error: 'Nama lengkap siswa / santri wajib diisi.' });
    }
    const kelasId = b.kelas_id ? Number(b.kelas_id) : null;
    if (kelasId) {
      const kRow = db.prepare('SELECT jenjang_id FROM santri_kelas WHERE id = ?').get(kelasId) as { jenjang_id: number } | undefined;
      if (!kRow || kRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Kelas yang dipilih tidak sesuai dengan lembaga aktif.' });
      }
    }
    const jk = b.jenis_kelamin === 'P' ? 'P' : 'L';
    const status = ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(b.status) ? b.status : 'AKTIF';
    const studentTahun = Number(b.tahun || tahun);
    const tahunMasuk = normalizeTahunMasuk(b.tahun_masuk, studentTahun);
    const cleanNik = cleanExcelCodeCell(b.nik || '');
    const cleanNisn = cleanExcelCodeCell(b.nisn || '');
    const unitSiswaRows = db
      .prepare('SELECT id, nis, nama, nik, nisn FROM siswa WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, studentTahun) as any[];
    const dupSiswa = unitSiswaRows.find(
      (s) =>
        (isNonEmptyIdentity(cleanNik, 10) && cleanIdentityCode(s.nik) === cleanIdentityCode(cleanNik)) ||
        (isNonEmptyIdentity(cleanNisn, 8) && cleanIdentityCode(s.nisn) === cleanIdentityCode(cleanNisn))
    );
    if (dupSiswa) {
      return res.status(409).json({
        error: `Siswa/santri atas nama "${dupSiswa.nama}" (NIS ${dupSiswa.nis || '-'}) dengan NIK/NISN tersebut sudah tercatat di lembaga dan tahun ajaran ini.`,
        duplicate: dupSiswa,
      });
    }
    const rawNis = String(b.nis || '').trim();
    const finalNis =
      !rawNis || rawNis.toUpperCase() === 'AUTO'
        ? createNisAllocator(db, jenjangId, tahunMasuk).next(tahunMasuk)
        : rawNis;

    const info = db
      .prepare(
        `INSERT INTO siswa (
          jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
          agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
          nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali,
          kebutuhan_khusus, disabilitas, nomor_kip_pip, status,
          foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?
        )`
      )
      .run(
        jenjangId,
        studentTahun,
        kelasId,
        finalNis,
        cleanExcelCodeCell(b.nisn || ''),
        cleanExcelCodeCell(b.nik || ''),
        cleanExcelCodeCell(b.no_kk || ''),
        String(b.nama).trim(),
        jk,
        String(b.tempat_lahir || '').trim(),
        String(b.tanggal_lahir || '').trim(),
        String(b.agama || 'Islam').trim(),
        Number(b.anak_ke || 1),
        Number(b.jumlah_saudara || 1),
        String(b.alamat || '').trim(),
        String(b.rt_rw || '').trim(),
        String(b.dusun || '').trim(),
        String(b.desa || '').trim(),
        String(b.kecamatan || '').trim(),
        String(b.kabupaten || '').trim(),
        String(b.kode_pos || '').trim(),
        cleanExcelCodeCell(b.no_hp || ''),
        String(b.nama_ayah || '').trim(),
        cleanExcelCodeCell(b.nik_ayah || ''),
        String(b.pekerjaan_ayah || '').trim(),
        String(b.nama_ibu || '').trim(),
        cleanExcelCodeCell(b.nik_ibu || ''),
        String(b.pekerjaan_ibu || '').trim(),
        String(b.nama_wali || '').trim(),
        cleanExcelCodeCell(b.no_hp_wali || ''),
        String(b.kebutuhan_khusus || 'Tidak Ada').trim(),
        String(b.disabilitas || 'Tidak Ada').trim(),
        cleanExcelCodeCell(b.nomor_kip_pip || ''),
        status,
        String(b.foto_path || '').trim(),
        String(b.scan_ktp_path || '').trim(),
        String(b.scan_kk_path || '').trim(),
        String(b.scan_akta_path || '').trim(),
        String(b.scan_ijazah_sd_path || '').trim(),
        String(b.scan_ijazah_smp_path || '').trim(),
        String(b.scan_ijazah_sma_path || '').trim()
      );

    if (kelasId) syncKelasStudentCounts(db, kelasId);
    const newId = Number(info.lastInsertRowid);
    const jRowS = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const kelasNama = kelasId
      ? ((db.prepare('SELECT nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as { nama_kelas: string } | undefined)?.nama_kelas || '')
      : '';
    const peranSiswa: 'SANTRI' | 'SISWA' = ['ULA', 'WST', 'PONPES'].includes(String(jRowS?.kode || '').toUpperCase()) ? 'SANTRI' : 'SISWA';
    const siswaOrangId = upsertCentralPersonForUnit(db, {
      jenjangId,
      peranKategori: peranSiswa,
      nama: String(b.nama).trim(),
      nik: String(b.nik || '').trim(),
      nisn: String(b.nisn || '').trim(),
      jenisKelamin: jk,
      tempatLahir: String(b.tempat_lahir || '').trim(),
      tanggalLahir: String(b.tanggal_lahir || '').trim(),
      noHp: String(b.no_hp || '').trim(),
      alamat: [b.alamat, b.desa, b.kecamatan, b.kabupaten].filter(Boolean).join(', '),
      fotoPath: String(b.foto_path || '').trim(),
      jabatanAtauKelas: kelasNama || 'Peserta Didik / Santri',
      nomorIndukUnit: finalNis || String(b.nisn || '').trim(),
      siswaId: newId,
      tahunMulai: studentTahun,
      statusKeanggotaan: status as any,
    });
    db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(siswaOrangId, newId);
    const semester = getSemesterFromReq(req, db, studentTahun);
    syncSingleSiswaRiwayat(db, newId, semester);
    const autoLinkTargetIds = resolveRequestedLinkedTargetIds(db, jenjangId, b.auto_link_jenjang_ids);
    const targetKelasMap = b.target_kelas_map && typeof b.target_kelas_map === 'object' ? b.target_kelas_map : undefined;
    const linkedEnrollments =
      autoLinkTargetIds.length > 0
        ? ensureLinkedStudentEnrollments(db, {
            sourceSiswaId: newId,
            sourceJenjangId: jenjangId,
            orangId: siswaOrangId,
            tahun: studentTahun,
            semester,
            tahunMasuk,
            targetJenjangIds: autoLinkTargetIds,
            targetKelasMap,
            actorId: actor.id,
            actorName: actor.nama || actor.username || '',
          })
        : [];
    logAudit(
      db,
      actor.id,
      'TAMBAH_SISWA',
      'siswa',
      newId,
      `Menambah siswa ${b.nama} (NIS ${finalNis}, jenjang ${jenjangId}, TA ${tahun})${
        linkedEnrollments.length > 0 ? ` · Auto-terdaftar: ${linkedEnrollments.map((l) => `${l.kode}:${l.nis}`).join(', ')}` : ''
      }`,
      jenjangId
    );
    res.json({ id: newId, orang_id: siswaOrangId, nis: finalNis, linkedEnrollments });
  });

  app.put('/api/siswa/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM siswa WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const b = req.body || {};
    if (!b.nama || !String(b.nama).trim()) {
      return res.status(400).json({ error: 'Nama lengkap siswa wajib diisi.' });
    }
    const nextKelasId = b.kelas_id !== undefined ? (b.kelas_id ? Number(b.kelas_id) : null) : prev.kelas_id;
    if (nextKelasId) {
      const kRow = db.prepare('SELECT jenjang_id FROM santri_kelas WHERE id = ?').get(nextKelasId) as { jenjang_id: number } | undefined;
      if (!kRow || kRow.jenjang_id !== prev.jenjang_id) {
        return res.status(403).json({ error: 'Kelas yang dipilih tidak sesuai dengan lembaga siswa ini.' });
      }
    }
    const jk = (b.jenis_kelamin ?? prev.jenis_kelamin) === 'P' ? 'P' : 'L';
    const status = ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(b.status) ? b.status : prev.status || 'AKTIF';

    db.prepare(
      `UPDATE siswa SET
        kelas_id = ?, nis = ?, nisn = ?, nik = ?, no_kk = ?, nama = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?,
        agama = ?, anak_ke = ?, jumlah_saudara = ?, alamat = ?, rt_rw = ?, dusun = ?, desa = ?, kecamatan = ?, kabupaten = ?, kode_pos = ?, no_hp = ?,
        nama_ayah = ?, nik_ayah = ?, pekerjaan_ayah = ?, nama_ibu = ?, nik_ibu = ?, pekerjaan_ibu = ?, nama_wali = ?, no_hp_wali = ?,
        kebutuhan_khusus = ?, disabilitas = ?, nomor_kip_pip = ?, status = ?,
        foto_path = ?, scan_ktp_path = ?, scan_kk_path = ?, scan_akta_path = ?, scan_ijazah_sd_path = ?, scan_ijazah_smp_path = ?, scan_ijazah_sma_path = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nextKelasId,
      String(b.nis ?? prev.nis ?? '').trim(),
      cleanExcelCodeCell(b.nisn ?? prev.nisn ?? ''),
      cleanExcelCodeCell(b.nik ?? prev.nik ?? ''),
      cleanExcelCodeCell(b.no_kk ?? prev.no_kk ?? ''),
      String(b.nama).trim(),
      jk,
      String(b.tempat_lahir ?? prev.tempat_lahir ?? '').trim(),
      String(b.tanggal_lahir ?? prev.tanggal_lahir ?? '').trim(),
      String(b.agama ?? prev.agama ?? 'Islam').trim(),
      Number(b.anak_ke ?? prev.anak_ke ?? 1),
      Number(b.jumlah_saudara ?? prev.jumlah_saudara ?? 1),
      String(b.alamat ?? prev.alamat ?? '').trim(),
      String(b.rt_rw ?? prev.rt_rw ?? '').trim(),
      String(b.dusun ?? prev.dusun ?? '').trim(),
      String(b.desa ?? prev.desa ?? '').trim(),
      String(b.kecamatan ?? prev.kecamatan ?? '').trim(),
      String(b.kabupaten ?? prev.kabupaten ?? '').trim(),
      String(b.kode_pos ?? prev.kode_pos ?? '').trim(),
      cleanExcelCodeCell(b.no_hp ?? prev.no_hp ?? ''),
      String(b.nama_ayah ?? prev.nama_ayah ?? '').trim(),
      cleanExcelCodeCell(b.nik_ayah ?? prev.nik_ayah ?? ''),
      String(b.pekerjaan_ayah ?? prev.pekerjaan_ayah ?? '').trim(),
      String(b.nama_ibu ?? prev.nama_ibu ?? '').trim(),
      cleanExcelCodeCell(b.nik_ibu ?? prev.nik_ibu ?? ''),
      String(b.pekerjaan_ibu ?? prev.pekerjaan_ibu ?? '').trim(),
      String(b.nama_wali ?? prev.nama_wali ?? '').trim(),
      cleanExcelCodeCell(b.no_hp_wali ?? prev.no_hp_wali ?? ''),
      String(b.kebutuhan_khusus ?? prev.kebutuhan_khusus ?? 'Tidak Ada').trim(),
      String(b.disabilitas ?? prev.disabilitas ?? 'Tidak Ada').trim(),
      cleanExcelCodeCell(b.nomor_kip_pip ?? prev.nomor_kip_pip ?? ''),
      status,
      String(b.foto_path ?? prev.foto_path ?? '').trim(),
      String(b.scan_ktp_path ?? prev.scan_ktp_path ?? '').trim(),
      String(b.scan_kk_path ?? prev.scan_kk_path ?? '').trim(),
      String(b.scan_akta_path ?? prev.scan_akta_path ?? '').trim(),
      String(b.scan_ijazah_sd_path ?? prev.scan_ijazah_sd_path ?? '').trim(),
      String(b.scan_ijazah_smp_path ?? prev.scan_ijazah_smp_path ?? '').trim(),
      String(b.scan_ijazah_sma_path ?? prev.scan_ijazah_sma_path ?? '').trim(),
      id
    );
    if (prev.kelas_id && prev.kelas_id !== nextKelasId) syncKelasStudentCounts(db, prev.kelas_id);
    if (nextKelasId) syncKelasStudentCounts(db, nextKelasId);
    const jRowSu = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(prev.jenjang_id) as { kode: string } | undefined;
    const kelasNamaU = nextKelasId
      ? ((db.prepare('SELECT nama_kelas FROM santri_kelas WHERE id = ?').get(nextKelasId) as { nama_kelas: string } | undefined)?.nama_kelas || '')
      : '';
    const peranSiswaU: 'SANTRI' | 'SISWA' = ['ULA', 'WST', 'PONPES'].includes(String(jRowSu?.kode || '').toUpperCase()) ? 'SANTRI' : 'SISWA';
    const updOrangId = upsertCentralPersonForUnit(db, {
      existingOrangId: prev.orang_id ?? null,
      jenjangId: prev.jenjang_id,
      peranKategori: peranSiswaU,
      nama: String(b.nama).trim(),
      nik: String(b.nik ?? prev.nik ?? '').trim(),
      nisn: String(b.nisn ?? prev.nisn ?? '').trim(),
      jenisKelamin: jk,
      tempatLahir: String(b.tempat_lahir ?? prev.tempat_lahir ?? '').trim(),
      tanggalLahir: String(b.tanggal_lahir ?? prev.tanggal_lahir ?? '').trim(),
      noHp: String(b.no_hp ?? prev.no_hp ?? '').trim(),
      alamat: [b.alamat ?? prev.alamat, b.desa ?? prev.desa, b.kecamatan ?? prev.kecamatan, b.kabupaten ?? prev.kabupaten]
        .filter(Boolean)
        .join(', '),
      fotoPath: String(b.foto_path ?? prev.foto_path ?? '').trim(),
      jabatanAtauKelas: kelasNamaU || 'Peserta Didik / Santri',
      nomorIndukUnit: String(b.nis ?? prev.nis ?? b.nisn ?? prev.nisn ?? '').trim(),
      siswaId: id,
      tahunMulai: Number(prev.tahun || 2026),
      statusKeanggotaan: status as any,
    });
    if (prev.orang_id !== updOrangId) {
      db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(updOrangId, id);
    }
    syncSingleSiswaRiwayat(db, id, getSemesterFromReq(req, db, Number(prev.tahun || 2026)));
    const syncedLinkedSiswa = syncSiswaBiodataAcrossUnits(db, id, {
      syncStatus: Boolean(b.sync_status_linked),
    });
    logAudit(db, actor.id, 'UBAH_SISWA', 'siswa', id, `Memperbarui siswa ${b.nama}`, prev.jenjang_id);
    res.json({ ok: true, syncedLinkedCount: syncedLinkedSiswa });
  });

  app.delete('/api/siswa/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT jenjang_id, kelas_id, nama FROM siswa WHERE id = ?').get(id) as
      | { jenjang_id: number; kelas_id: number | null; nama: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM siswa WHERE id = ?').run(id);
    if (prev.kelas_id) syncKelasStudentCounts(db, prev.kelas_id);
    logAudit(db, actor.id, 'HAPUS_SISWA', 'siswa', id, `Menghapus siswa ${prev.nama || id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/siswa/excel-export', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { buffer, filename } = await buildSiswaExcelWorkbook(db, jenjangId, tahun, 'export');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/siswa/excel-template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { buffer, filename } = await buildSiswaExcelWorkbook(db, jenjangId, tahun, 'template');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/siswa/excel-import', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    excelUpload.single('file')(req, res, async (err: any) => {
      if (err) return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      if (!req.file?.buffer) return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      try {
        const db = getDb();
        const tahun = getTahunFromReq(req);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);
        const autoCreateClass = String(req.query.autoCreateClass ?? '1') !== '0';
        const defaultTahunMasuk = normalizeTahunMasuk(req.query.tahunMasuk, tahun);
        const overwriteNis = String(req.query.overwriteNis || '0') === '1';
        const result = importSiswaFromWorkbook(db, actor.id, jenjangId, tahun, wb, autoCreateClass, defaultTahunMasuk, overwriteNis);
        res.json(result);
      } catch (e: any) {
        res.status(400).json({ error: `Gagal memproses file Excel siswa: ${e.message}` });
      }
    });
  });

  // ==================== 2C. MATA PELAJARAN & KURIKULUM ====================
  function ensureMataPelajaranExtraColumns(db: ReturnType<typeof getDb>) {
    const cols = new Set(
      (db.prepare('PRAGMA table_info(mata_pelajaran)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const additions: Array<[string, string]> = [
      ['jenis_mapel', "TEXT NOT NULL DEFAULT 'WAJIB'"],
      ['semester', "TEXT NOT NULL DEFAULT 'SEMUA'"],
      ['guru_id', 'INTEGER REFERENCES ustadz(id) ON DELETE SET NULL'],
      ['keterangan', "TEXT DEFAULT ''"],
    ];
    for (const [col, def] of additions) {
      if (!cols.has(col)) {
        db.exec(`ALTER TABLE mata_pelajaran ADD COLUMN ${col} ${def};`);
      }
    }
    // Backfill jenis_mapel cleanly from kelompok for existing rows that only had default
    const rowsToClassify = db
      .prepare("SELECT id, kelompok, jenis_mapel FROM mata_pelajaran WHERE jenis_mapel IS NULL OR jenis_mapel = '' OR jenis_mapel = 'WAJIB'")
      .all() as Array<{ id: number; kelompok: string; jenis_mapel: string }>;
    const upd = db.prepare('UPDATE mata_pelajaran SET jenis_mapel = ? WHERE id = ?');
    for (const r of rowsToClassify) {
      const classified = normalizeJenisMapel('', r.kelompok || '');
      if (classified !== r.jenis_mapel) {
        upd.run(classified, r.id);
      }
    }
  }

  function migrateRealSubjectsIntoMataPelajaran(db: ReturnType<typeof getDb>) {
    const hasRealTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'real_subjects'").get()
    );
    if (!hasRealTable) return;
    const realRows = db
      .prepare('SELECT id, jenjang_id, tahun, internal_code, internal_name, category, real_jp_per_week, teacher_id, teacher_name_snapshot, kkm, notes, legacy_mapel_id, aktif FROM real_subjects')
      .all() as Array<{
        id: number;
        jenjang_id: number;
        tahun: number;
        internal_code: string;
        internal_name: string;
        category: string;
        real_jp_per_week: number;
        teacher_id: number | null;
        teacher_name_snapshot: string;
        kkm: number;
        notes: string;
        legacy_mapel_id: number | null;
        aktif: number;
      }>;
    if (realRows.length === 0) return;

    const existingMap = new Set<string>(
      (
        db
          .prepare('SELECT jenjang_id, tahun, LOWER(TRIM(nama_mapel)) as nm FROM mata_pelajaran')
          .all() as Array<{ jenjang_id: number; tahun: number; nm: string }>
      ).map((r) => `${r.jenjang_id}:${r.tahun}:${r.nm}`)
    );

    const ins = db.prepare(
      `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, jenis_mapel, kelompok, kkm, jam_per_minggu, guru_id, guru_pengampu, keterangan, aktif)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const jenjangMap = new Map<number, string>(
      (db.prepare('SELECT id, kode FROM jenjang').all() as Array<{ id: number; kode: string }>).map((j) => [
        j.id,
        j.kode,
      ])
    );

    db.transaction(() => {
      for (const rs of realRows) {
        if (rs.legacy_mapel_id) continue;
        const key = `${rs.jenjang_id}:${rs.tahun}:${String(rs.internal_name || '').trim().toLowerCase()}`;
        if (existingMap.has(key)) continue;
        const jKode = jenjangMap.get(rs.jenjang_id) || 'MTS';
        const defaultKur = getUnitCurriculums(jKode)[0]?.nama || 'Kurikulum Merdeka';
        const existingKurRow = db
          .prepare('SELECT kurikulum FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? LIMIT 1')
          .get(rs.jenjang_id, rs.tahun) as { kurikulum: string } | undefined;
        const kurikulum = existingKurRow?.kurikulum || defaultKur;
        const jenis = normalizeJenisMapel('', rs.category || '');
        ins.run(
          rs.jenjang_id,
          rs.tahun,
          kurikulum,
          String(rs.internal_code || 'MPL').trim().toUpperCase(),
          String(rs.internal_name || '').trim(),
          jenis,
          String(rs.category || JENIS_MAPEL_LABELS[jenis]).trim(),
          Math.max(0, Math.min(100, Number(rs.kkm || 75))),
          Math.max(1, Math.round(Number(rs.real_jp_per_week || 2))),
          rs.teacher_id ?? null,
          String(rs.teacher_name_snapshot || '').trim(),
          String(rs.notes || '').trim(),
          rs.aktif === 0 ? 0 : 1
        );
        existingMap.add(key);
      }
    })();
  }

  // Run schema upgrade and safe one-time migration on route registration
  {
    const dbInit = getDb();
    ensureMataPelajaranExtraColumns(dbInit);
    migrateRealSubjectsIntoMataPelajaran(dbInit);
  }

  app.get('/api/mapel/presets', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    let jenjangKode = String(req.query.jenjangKode || '').trim().toUpperCase();
    if (!jenjangKode) {
      const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
      if (!jenjangId) return;
      const j = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      jenjangKode = j?.kode || 'MTS';
    }
    const unitCurriculums = getUnitCurriculums(jenjangKode);
    const defaultKurikulum = unitCurriculums.find((c) => c.default_for_unit)?.nama || unitCurriculums[0]?.nama || 'Kurikulum Merdeka';
    const isStrictUnit = STRICT_CURRICULUM_UNITS.has(jenjangKode);
    const combinedCatalog: Record<string, any[]> = isStrictUnit ? {} : { ...KURIKULUM_MAPEL_CATALOG };
    for (const u of unitCurriculums) {
      combinedCatalog[u.nama] = u.items;
    }
    res.json({
      jenjangKode,
      defaultKurikulum,
      unitCurriculums,
      curriculums: isStrictUnit
        ? unitCurriculums.map((u) => u.nama)
        : Array.from(new Set([...unitCurriculums.map((u) => u.nama), ...Object.keys(KURIKULUM_MAPEL_CATALOG)])),
      catalog: combinedCatalog,
    });
  });

  app.get('/api/mapel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    ensureMataPelajaranExtraColumns(db);
    const tahun = getTahunFromReq(req);
    const kurikulum = req.query.kurikulum ? String(req.query.kurikulum).trim() : '';
    const jenisFilter = req.query.jenis_mapel ? String(req.query.jenis_mapel).trim().toUpperCase() : '';

    const params: any[] = [jenjangId, tahun];
    let where = 'WHERE m.jenjang_id = ? AND m.tahun = ?';
    if (kurikulum && kurikulum !== 'ALL') {
      where += ' AND m.kurikulum = ?';
      params.push(kurikulum);
    }
    if (jenisFilter && jenisFilter !== 'ALL') {
      where += ' AND m.jenis_mapel = ?';
      params.push(jenisFilter);
    }

    const rows = db
      .prepare(
        `SELECT m.*,
                COALESCE(NULLIF(u.nama, ''), m.guru_pengampu, '') as guru_pengampu_display,
                u.id as linked_guru_id
         FROM mata_pelajaran m
         LEFT JOIN ustadz u ON u.id = m.guru_id
         ${where}
         ORDER BY CASE m.jenis_mapel
           WHEN 'WAJIB' THEN 1
           WHEN 'PILIHAN' THEN 2
           WHEN 'MULOK' THEN 3
           WHEN 'KOKURIKULER' THEN 4
           ELSE 5
         END, m.kelompok ASC, m.id ASC`
      )
      .all(...params) as any[];

    res.json(
      rows.map((r) => ({
        ...r,
        jenis_mapel: normalizeJenisMapel(r.jenis_mapel, r.kelompok || ''),
        guru_pengampu: r.guru_pengampu_display || r.guru_pengampu || '',
      }))
    );
  });

  app.post('/api/mapel/apply-preset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    ensureMataPelajaranExtraColumns(db);
    const tahun = getTahunFromReq(req);
    const kurikulum = String(req.body?.kurikulum || '').trim();
    const selectedCodesRaw = Array.isArray(req.body?.selected_codes) ? req.body.selected_codes : null;
    const selectedCodeSet = selectedCodesRaw
      ? new Set(selectedCodesRaw.map((c: unknown) => String(c || '').trim().toUpperCase()))
      : null;

    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const jKode = (jRow?.kode || 'MTS').toUpperCase();
    const canonicalKurikulum = STRICT_CURRICULUM_UNITS.has(jKode) ? normalizeCurriculumAlias(kurikulum) : kurikulum;
    const unitPreset = findCurriculumPresetByName(jKode, canonicalKurikulum);
    const legacyItems = STRICT_CURRICULUM_UNITS.has(jKode) ? undefined : KURIKULUM_MAPEL_CATALOG[kurikulum];
    const items = unitPreset
      ? unitPreset.items
      : legacyItems
        ? legacyItems.map((it) => ({
            ...it,
            jenis_mapel: normalizeJenisMapel('', it.kelompok),
          }))
        : null;

    if (!items) {
      return res.status(400).json({ error: 'Pilihan kurikulum tidak ditemukan.' });
    }

    const filteredItems = selectedCodeSet
      ? items.filter((it) => selectedCodeSet.has(String(it.kode_mapel).toUpperCase()))
      : items;

    const existing = new Set(
      (
        db
          .prepare('SELECT LOWER(TRIM(nama_mapel)) as nm FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND kurikulum = ?')
          .all(jenjangId, tahun, kurikulum) as Array<{ nm: string }>
      ).map((r) => r.nm)
    );
    const ins = db.prepare(
      `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, jenis_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu, aktif)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 1)`
    );
    let added = 0;
    db.transaction(() => {
      for (const it of filteredItems) {
        if (!existing.has(it.nama_mapel.trim().toLowerCase())) {
          const jenis = normalizeJenisMapel(it.jenis_mapel, it.kelompok);
          ins.run(jenjangId, tahun, kurikulum, it.kode_mapel, it.nama_mapel, jenis, it.kelompok, it.kkm, it.jam_per_minggu);
          added++;
        }
      }
    })();
    logAudit(db, actor.id, 'TERAPKAN_MAPEL_KURIKULUM', 'mata_pelajaran', null, `Terapkan ${added} mapel ${kurikulum} (Jenjang ${jenjangId}, TA ${tahun})`, jenjangId);
    res.json({ added });
  });

  app.post('/api/mapel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    ensureMataPelajaranExtraColumns(db);
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.kurikulum || !b.nama_mapel) {
      return res.status(400).json({ error: 'Kurikulum dan nama mata pelajaran wajib diisi.' });
    }
    const kode = String(b.kode_mapel || 'MPL').trim().toUpperCase();
    const jenis = normalizeJenisMapel(b.jenis_mapel, b.kelompok || '');
    const guruId = b.guru_id ? Number(b.guru_id) : null;
    let guruNama = String(b.guru_pengampu || '').trim();
    if (guruId && Number.isInteger(guruId)) {
      const gRow = db.prepare('SELECT nama FROM ustadz WHERE id = ?').get(guruId) as { nama: string } | undefined;
      if (gRow?.nama) guruNama = gRow.nama;
    }
    const info = db
      .prepare(
        `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, jenis_mapel, kelompok, kkm, jam_per_minggu, guru_id, guru_pengampu, keterangan, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        jenjangId,
        tahun,
        String(b.kurikulum).trim(),
        kode,
        String(b.nama_mapel).trim(),
        jenis,
        String(b.kelompok || JENIS_MAPEL_LABELS[jenis]).trim(),
        Math.max(0, Math.min(100, Number(b.kkm || 75))),
        Math.max(1, Number(b.jam_per_minggu || 2)),
        guruId && Number.isInteger(guruId) ? guruId : null,
        guruNama,
        String(b.keterangan || '').trim()
      );
    logAudit(db, actor.id, 'TAMBAH_MAPEL', 'mata_pelajaran', Number(info.lastInsertRowid), `Menambah mapel ${b.nama_mapel}`, jenjangId);
    res.json({ id: info.lastInsertRowid });
  });

  app.put('/api/mapel/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    ensureMataPelajaranExtraColumns(db);
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM mata_pelajaran WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const b = req.body || {};
    if (!b.kurikulum || !b.nama_mapel) {
      return res.status(400).json({ error: 'Kurikulum dan nama mata pelajaran wajib diisi.' });
    }
    const jenis = normalizeJenisMapel(b.jenis_mapel, b.kelompok || '');
    const guruId = b.guru_id ? Number(b.guru_id) : null;
    let guruNama = String(b.guru_pengampu || '').trim();
    if (guruId && Number.isInteger(guruId)) {
      const gRow = db.prepare('SELECT nama FROM ustadz WHERE id = ?').get(guruId) as { nama: string } | undefined;
      if (gRow?.nama) guruNama = gRow.nama;
    }
    db.prepare(
      `UPDATE mata_pelajaran
       SET kurikulum = ?, kode_mapel = ?, nama_mapel = ?, jenis_mapel = ?, kelompok = ?, kkm = ?, jam_per_minggu = ?, guru_id = ?, guru_pengampu = ?, keterangan = ?, aktif = ?
       WHERE id = ?`
    ).run(
      String(b.kurikulum).trim(),
      String(b.kode_mapel || 'MPL').trim().toUpperCase(),
      String(b.nama_mapel).trim(),
      jenis,
      String(b.kelompok || JENIS_MAPEL_LABELS[jenis]).trim(),
      Math.max(0, Math.min(100, Number(b.kkm || 75))),
      Math.max(1, Number(b.jam_per_minggu || 2)),
      guruId && Number.isInteger(guruId) ? guruId : null,
      guruNama,
      String(b.keterangan || '').trim(),
      b.aktif === 0 || b.aktif === false ? 0 : 1,
      id
    );
    logAudit(db, actor.id, 'UBAH_MAPEL', 'mata_pelajaran', id, `Memperbarui mapel ${b.nama_mapel}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/mapel/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM mata_pelajaran WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Mata pelajaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM mata_pelajaran WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_MAPEL', 'mata_pelajaran', id, `Menghapus mapel ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/mapel/export/excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    ensureMataPelajaranExtraColumns(db);
    const tahun = getTahunFromReq(req);
    const kurikulum = req.query.kurikulum ? String(req.query.kurikulum).trim() : '';
    const jRow = db.prepare('SELECT nama, kode FROM jenjang WHERE id = ?').get(jenjangId) as { nama: string; kode: string } | undefined;

    const rows = (
      kurikulum && kurikulum !== 'ALL'
        ? db
            .prepare('SELECT * FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND kurikulum = ? ORDER BY jenis_mapel ASC, kelompok ASC, id ASC')
            .all(jenjangId, tahun, kurikulum)
        : db
            .prepare('SELECT * FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? ORDER BY kurikulum ASC, jenis_mapel ASC, kelompok ASC, id ASC')
            .all(jenjangId, tahun)
    ) as any[];

    const summary = summarizeMapelList(rows);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Kurikulum & Mapel');
    ws.addRow([`Daftar Kurikulum & Mata Pelajaran — ${jRow?.nama || 'Sekolah'}`]);
    ws.addRow([`Tahun Ajaran: ${tahun} | Kurikulum: ${kurikulum || 'Semua'} | Total: ${summary.total_mapel} Mapel (${summary.total_jp} JP/minggu)`]);
    ws.addRow([]);
    const header = ws.addRow(['No', 'Kurikulum', 'Kode', 'Nama Mata Pelajaran', 'Jenis', 'Kelompok', 'JP/Minggu', 'KKM', 'Guru Pengampu', 'Status']);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    });
    rows.forEach((r, idx) => {
      const jenis = normalizeJenisMapel(r.jenis_mapel, r.kelompok || '');
      ws.addRow([
        idx + 1,
        r.kurikulum,
        r.kode_mapel,
        r.nama_mapel,
        JENIS_MAPEL_LABELS[jenis],
        r.kelompok,
        Number(r.jam_per_minggu || 0),
        Number(r.kkm || 75),
        r.guru_pengampu || '-',
        r.aktif === 0 ? 'Nonaktif' : 'Aktif',
      ]);
    });
    ws.columns.forEach((col, i) => {
      col.width = i === 3 ? 34 : i === 1 ? 30 : i === 8 ? 26 : 14;
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Kurikulum_Mapel_${jRow?.kode || 'UNIT'}_${tahun}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // ==================== 3. MASTER REKANAN / TOKO ====================
  app.get('/api/rekanan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    res.json(db.prepare('SELECT * FROM rekanan WHERE jenjang_id = ? ORDER BY aktif DESC, nama_toko ASC').all(jenjangId));
  });

  app.post('/api/rekanan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    if (!b.nama_toko || !String(b.nama_toko).trim()) {
      return res.status(400).json({ error: 'Nama toko / rekanan wajib diisi.' });
    }
    const info = db
      .prepare(
        `INSERT INTO rekanan (jenjang_id, nama_toko, alamat, telepon, npwp, nama_pemilik, nama_bank, no_rekening, kategori_usaha, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        jenjangId,
        String(b.nama_toko).trim(),
        String(b.alamat || '').trim(),
        String(b.telepon || '').trim(),
        String(b.npwp || '').trim(),
        String(b.nama_pemilik || '').trim(),
        String(b.nama_bank || '').trim(),
        String(b.no_rekening || '').trim(),
        String(b.kategori_usaha || '').trim()
      );
    logAudit(db, actor.id, 'TAMBAH_REKANAN', 'rekanan', Number(info.lastInsertRowid), `Menambah rekanan ${b.nama_toko}`, jenjangId);
    res.json({ id: info.lastInsertRowid });
  });

  app.put('/api/rekanan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM rekanan WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Data rekanan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const b = req.body || {};
    if (!b.nama_toko || !String(b.nama_toko).trim()) {
      return res.status(400).json({ error: 'Nama toko / rekanan wajib diisi.' });
    }
    db.prepare(
      `UPDATE rekanan SET nama_toko = ?, alamat = ?, telepon = ?, npwp = ?, nama_pemilik = ?, nama_bank = ?, no_rekening = ?, kategori_usaha = ?, aktif = ? WHERE id = ?`
    ).run(
      String(b.nama_toko).trim(),
      String(b.alamat || '').trim(),
      String(b.telepon || '').trim(),
      String(b.npwp || '').trim(),
      String(b.nama_pemilik || '').trim(),
      String(b.nama_bank || '').trim(),
      String(b.no_rekening || '').trim(),
      String(b.kategori_usaha || '').trim(),
      b.aktif === 0 || b.aktif === false ? 0 : 1,
      id
    );
    logAudit(db, actor.id, 'UBAH_REKANAN', 'rekanan', id, `Memperbarui rekanan ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/rekanan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id FROM rekanan WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!prev) return res.status(404).json({ error: 'Data rekanan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM rekanan WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_REKANAN', 'rekanan', id, `Menghapus rekanan ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 4. MUTASI KAS & BANK ====================
  app.get('/api/mutasi-kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND tanggal >= ? AND tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db.prepare(`SELECT * FROM mutasi_kas WHERE jenjang_id = ? AND tahun = ? ${stageWhere} ORDER BY tanggal DESC, id DESC`).all(...params);
    const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
    const getLiveSaldo = (jenisBuku: 'KAS' | 'BANK' | 'BKU') => {
      if (stage.tahap === 'TAHAP_1' || (tahap1Closed && (stage.tahap === 'TAHAP_2' || stage.tahap === 'TAHUNAN'))) {
        const range = stage.tahap === 'TAHAP_1' ? stage : getTahapInfo('TAHAP_2', tahun);
        const netRow = db
          .prepare(
            `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as saldo
             FROM buku_kas
             WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?`
          )
          .get(jenisBuku, jenjangId, tahun, range.startIso, range.endIso) as { saldo: number } | undefined;
        return Number(netRow?.saldo ?? 0);
      }
      if (stage.tahap === 'TAHAP_2') {
        const netRow = db
          .prepare(
            `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as saldo
             FROM buku_kas
             WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? AND tanggal <= ?`
          )
          .get(jenisBuku, jenjangId, tahun, stage.endIso) as { saldo: number } | undefined;
        return Number(netRow?.saldo ?? 0);
      }
      const lastRow = db
        .prepare('SELECT saldo FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1')
        .get(jenisBuku, jenjangId, tahun) as { saldo: number } | undefined;
      return Number(lastRow?.saldo ?? 0);
    };
    res.json({
      rows,
      saldoKas: getLiveSaldo('KAS'),
      saldoBank: getLiveSaldo('BANK'),
      saldoBku: getLiveSaldo('BKU'),
    });
  });

  app.post('/api/mutasi-kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const jenis = b.jenis_mutasi === 'SETOR_TUNAI' ? 'SETOR_TUNAI' : 'TARIK_TUNAI';
    const jumlah = Number(b.jumlah || 0);
    if (!b.tanggal || !b.uraian || !Number.isFinite(jumlah) || jumlah <= 0) {
      return res.status(400).json({ error: 'Tanggal, uraian, dan nominal mutasi > 0 wajib diisi.' });
    }
    if (!assertStageMutationAllowed(db, jenjangId, tahun, b.tanggal, res, 'pencatatan mutasi kas/bank')) {
      return;
    }
    const nomor = (b.nomor_mutasi || '').trim() || generateNextNumber(db, 'MUTASI', jenjangId, tahun);
    try {
      const info = db
        .prepare(
          `INSERT INTO mutasi_kas (jenjang_id, tahun, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', ?)`
        )
        .run(jenjangId, tahun, nomor, b.tanggal, jenis, jumlah, String(b.uraian).trim(), String(b.penanggung_jawab || '').trim(), actor.id);
      rebuildBukuKas(db, jenjangId, tahun);
      logAudit(db, actor.id, 'TAMBAH_MUTASI_KAS', 'mutasi_kas', Number(info.lastInsertRowid), `${jenis} ${nomor} Rp${jumlah}`, jenjangId);
      res.json({ id: info.lastInsertRowid, nomor_mutasi: nomor });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor mutasi sudah digunakan.' : e.message });
    }
  });

  app.delete('/api/mutasi-kas/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun, tanggal FROM mutasi_kas WHERE id = ?').get(id) as
      | { jenjang_id: number; tahun: number; tanggal: string }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Data mutasi kas tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const targetTahun = existing.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, existing.jenjang_id, targetTahun, existing.tanggal, res, 'penghapusan mutasi kas/bank')) {
      return;
    }
    db.prepare('DELETE FROM mutasi_kas WHERE id = ?').run(id);
    rebuildBukuKas(db, existing.jenjang_id, targetTahun);
    logAudit(db, actor.id, 'HAPUS_MUTASI_KAS', 'mutasi_kas', id, `Menghapus mutasi kas ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 5. BERITA ACARA PEMERIKSAAN KAS ====================
  app.get('/api/berita-acara-kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND tanggal >= ? AND tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db.prepare(`SELECT * FROM berita_acara_kas WHERE jenjang_id = ? AND tahun = ? ${stageWhere} ORDER BY tanggal DESC, id DESC`).all(...params);
    const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
    const getLiveSaldo = (jenisBuku: 'KAS' | 'BANK' | 'BKU') => {
      if (stage.tahap === 'TAHAP_1' || (tahap1Closed && (stage.tahap === 'TAHAP_2' || stage.tahap === 'TAHUNAN'))) {
        const range = stage.tahap === 'TAHAP_1' ? stage : getTahapInfo('TAHAP_2', tahun);
        const netRow = db
          .prepare(
            `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as saldo
             FROM buku_kas
             WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?`
          )
          .get(jenisBuku, jenjangId, tahun, range.startIso, range.endIso) as { saldo: number } | undefined;
        return Number(netRow?.saldo ?? 0);
      }
      if (stage.tahap === 'TAHAP_2') {
        const netRow = db
          .prepare(
            `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as saldo
             FROM buku_kas
             WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? AND tanggal <= ?`
          )
          .get(jenisBuku, jenjangId, tahun, stage.endIso) as { saldo: number } | undefined;
        return Number(netRow?.saldo ?? 0);
      }
      const lastRow = db
        .prepare('SELECT saldo FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1')
        .get(jenisBuku, jenjangId, tahun) as { saldo: number } | undefined;
      return Number(lastRow?.saldo ?? 0);
    };
    res.json({
      rows,
      liveBalances: {
        saldoBku: getLiveSaldo('BKU'),
        saldoKas: getLiveSaldo('KAS'),
        saldoBank: getLiveSaldo('BANK'),
      },
    });
  });

  app.post('/api/berita-acara-kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.nomor_ba || !b.tanggal || !b.periode_bulan) {
      return res.status(400).json({ error: 'Nomor BA, tanggal, dan periode bulan wajib diisi.' });
    }
    if (!assertStageMutationAllowed(db, jenjangId, tahun, b.tanggal, res, 'pembuatan Berita Acara Pemeriksaan Kas')) {
      return;
    }
    const saldoBku = Number(b.saldo_bku || 0);
    const saldoKasBuku = Number(b.saldo_kas_buku || 0);
    const saldoBankBuku = Number(b.saldo_bank_buku || 0);
    const fisikKertas = Number(b.kas_fisik_kertas || 0);
    const fisikLogam = Number(b.kas_fisik_logam || 0);
    const saldoBankRek = Number(b.saldo_bank_rekening || 0);
    const selisih = fisikKertas + fisikLogam + saldoBankRek - saldoBku;

    const info = db
      .prepare(
        `INSERT INTO berita_acara_kas (
          jenjang_id, tahun, nomor_ba, tanggal, periode_bulan, saldo_bku, saldo_kas_buku, saldo_bank_buku,
          kas_fisik_kertas, kas_fisik_logam, rincian_pecahan_json, saldo_bank_rekening, selisih, catatan, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        jenjangId,
        tahun,
        String(b.nomor_ba).trim(),
        b.tanggal,
        String(b.periode_bulan).trim(),
        saldoBku,
        saldoKasBuku,
        saldoBankBuku,
        fisikKertas,
        fisikLogam,
        JSON.stringify(b.rincian_pecahan || {}),
        saldoBankRek,
        selisih,
        String(b.catatan || '').trim(),
        actor.id
      );
    logAudit(db, actor.id, 'TAMBAH_BA_KAS', 'berita_acara_kas', Number(info.lastInsertRowid), `BA Pemeriksaan Kas ${b.nomor_ba}`, jenjangId);
    res.json({ id: info.lastInsertRowid });
  });

  app.delete('/api/berita-acara-kas/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, tahun, tanggal FROM berita_acara_kas WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; tahun: number; tanggal: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Berita acara kas tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, prev.jenjang_id, prev.tahun || getTahunFromReq(req), prev.tanggal, res, 'penghapusan Berita Acara Kas')) {
      return;
    }
    db.prepare('DELETE FROM berita_acara_kas WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_BA_KAS', 'berita_acara_kas', id, `Menghapus BA Kas ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/berita-acara-kas/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const ba = db.prepare('SELECT id, jenjang_id FROM berita_acara_kas WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
      if (!ba) return res.status(404).json({ error: 'Berita acara kas tidak ditemukan.' });
      if (!assertRecordJenjang(actor, ba.jenjang_id, res)) return;
      const buf = await generateBeritaAcaraKasPdf(db, id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="BA_Kas_${id}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  // ==================== 6. INVENTARIS & ASET ====================
  app.get('/api/inventaris', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND tanggal_perolehan >= ? AND tanggal_perolehan <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    res.json(db.prepare(`SELECT * FROM inventaris WHERE jenjang_id = ? AND tahun = ? ${stageWhere} ORDER BY tanggal_perolehan DESC, id DESC`).all(...params));
  });

  app.post('/api/inventaris', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.nama_barang || !b.tanggal_perolehan) {
      return res.status(400).json({ error: 'Nama barang dan tanggal perolehan wajib diisi.' });
    }
    if (!assertStageMutationAllowed(db, jenjangId, tahun, b.tanggal_perolehan, res, 'pencatatan inventaris/aset')) {
      return;
    }
    const trxId = b.transaksi_id ? Number(b.transaksi_id) : null;
    if (trxId) {
      const trxRow = db.prepare('SELECT jenjang_id FROM transaksi WHERE id = ?').get(trxId) as { jenjang_id: number } | undefined;
      if (!trxRow || trxRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Transaksi referensi bukan milik lembaga aktif.' });
      }
    }
    const kode = (b.kode_barang || '').trim() || `INV-${tahun}-${Date.now().toString().slice(-5)}`;
    const jumlah = Math.max(0.01, Number(b.jumlah || 1));
    const harga = Math.max(0, Number(b.harga_satuan || 0));
    const total = jumlah * harga;
    const kondisi = ['BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT'].includes(b.kondisi) ? b.kondisi : 'BAIK';
    try {
      const info = db
        .prepare(
          `INSERT INTO inventaris (jenjang_id, tahun, kode_barang, nama_barang, kategori, sumber_dana, tanggal_perolehan, jumlah, satuan, harga_satuan, total_nilai, kondisi, lokasi, transaksi_id, keterangan)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          jenjangId,
          tahun,
          kode,
          String(b.nama_barang).trim(),
          String(b.kategori || 'Buku / Kitab').trim(),
          String(b.sumber_dana || `BOS / BPPDGS ${tahun}`).trim(),
          b.tanggal_perolehan,
          jumlah,
          String(b.satuan || 'Unit').trim(),
          harga,
          total,
          kondisi,
          String(b.lokasi || 'Ruang Madrasah').trim(),
          trxId,
          String(b.keterangan || '').trim()
        );
      logAudit(db, actor.id, 'TAMBAH_INVENTARIS', 'inventaris', Number(info.lastInsertRowid), `Menambah inventaris ${b.nama_barang}`, jenjangId);
      res.json({ id: info.lastInsertRowid, kode_barang: kode });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode barang sudah terdaftar.' : e.message });
    }
  });

  app.put('/api/inventaris/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, tahun, tanggal_perolehan FROM inventaris WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; tahun: number; tanggal_perolehan: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Data inventaris tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const tahun = prev.tahun || getTahunFromReq(req);
    const b = req.body || {};
    if (!assertStageMutationAllowed(db, prev.jenjang_id, tahun, prev.tanggal_perolehan, res, 'perubahan inventaris/aset')) {
      return;
    }
    if (b.tanggal_perolehan && !assertStageMutationAllowed(db, prev.jenjang_id, tahun, b.tanggal_perolehan, res, 'pemindahan tanggal perolehan aset')) {
      return;
    }
    const jumlah = Math.max(0.01, Number(b.jumlah || 1));
    const harga = Math.max(0, Number(b.harga_satuan || 0));
    const total = jumlah * harga;
    const kondisi = ['BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT'].includes(b.kondisi) ? b.kondisi : 'BAIK';
    try {
      db.prepare(
        `UPDATE inventaris SET kode_barang = ?, nama_barang = ?, kategori = ?, sumber_dana = ?, tanggal_perolehan = ?, jumlah = ?, satuan = ?, harga_satuan = ?, total_nilai = ?, kondisi = ?, lokasi = ?, keterangan = ? WHERE id = ?`
      ).run(
        String(b.kode_barang || '').trim(),
        String(b.nama_barang || '').trim(),
        String(b.kategori || 'Buku / Kitab').trim(),
        String(b.sumber_dana || `BOS / BPPDGS ${tahun}`).trim(),
        b.tanggal_perolehan,
        jumlah,
        String(b.satuan || 'Unit').trim(),
        harga,
        total,
        kondisi,
        String(b.lokasi || 'Ruang Madrasah').trim(),
        String(b.keterangan || '').trim(),
        id
      );
      logAudit(db, actor.id, 'UBAH_INVENTARIS', 'inventaris', id, `Memperbarui inventaris ID ${id}`, prev.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      if (String(e?.message || '').includes('UNIQUE')) {
        return res.status(400).json({ error: 'Kode barang sudah terdaftar.' });
      }
      return res.status(400).json({ error: e?.message || 'Gagal memperbarui data inventaris.' });
    }
  });

  app.delete('/api/inventaris/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, tahun, tanggal_perolehan FROM inventaris WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; tahun: number; tanggal_perolehan: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Data inventaris tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, prev.jenjang_id, prev.tahun || getTahunFromReq(req), prev.tanggal_perolehan, res, 'penghapusan inventaris/aset')) {
      return;
    }
    db.prepare('DELETE FROM inventaris WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_INVENTARIS', 'inventaris', id, `Menghapus inventaris ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/inventaris/sync-from-transaksi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const rows = db
      .prepare(
        `SELECT d.*, t.id as trx_id, t.tanggal, t.nomor_transaksi, k.kode_kategori, k.nama_kategori
         FROM detail_transaksi d
         JOIN transaksi t ON t.id = d.transaksi_id
         LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
         WHERE t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
           AND k.kode_kategori IN ('5.1.2', '5.1.3', '5.1.8', '5.1.9')`
      )
      .all(jenjangId, tahun) as any[];

    let added = 0;
    const ins = db.prepare(
      `INSERT INTO inventaris (jenjang_id, tahun, kode_barang, nama_barang, kategori, sumber_dana, tanggal_perolehan, jumlah, satuan, harga_satuan, total_nilai, kondisi, lokasi, transaksi_id, keterangan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'BAIK', 'Ruang Madrasah', ?, ?)`
    );

    db.transaction(() => {
      rows.forEach((r, idx) => {
        const exists = db
          .prepare('SELECT id FROM inventaris WHERE transaksi_id = ? AND nama_barang = ?')
          .get(r.trx_id, r.nama_barang);
        if (!exists) {
          const kode = `INV-${jenjangId}-${tahun}-${r.trx_id}-${idx + 1}`;
          const vol = Number(r.volume || 1);
          const harga = Number(r.harga_satuan || 0);
          const disk = Number(r.diskon || 0);
          const total = Math.max(0, vol * harga - disk);
          ins.run(
            jenjangId,
            tahun,
            kode,
            r.nama_barang,
            r.nama_kategori || 'Perlengkapan',
            `BOS / BPPDGS ${tahun}`,
            r.tanggal,
            Number(r.volume || 1),
            r.satuan || 'Unit',
            Number(r.harga_satuan || 0),
            total,
            r.trx_id,
            `Dari ${r.nomor_transaksi}`
          );
          added++;
        }
      });
    })();

    logAudit(db, actor.id, 'SINKRON_INVENTARIS', 'inventaris', null, `Menarik ${added} barang inventaris dari transaksi (jenjang ${jenjangId}, TA ${tahun})`, jenjangId);
    res.json({ added });
  });

  app.get('/api/inventaris/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const buf = await generateInventarisPdf(db, jenjangId, tahun, tahap);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Inventaris_Madrasah_${tahun}${stage.fileSuffix}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== 7. LAMPIRAN KEGIATAN ====================
  const ALLOWED_LAMPIRAN_JENIS = ['PAKET_RAPAT', 'UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR', 'SURAT_TUGAS', 'BERITA_ACARA'];

  app.get('/api/lampiran-kegiatan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND lk.tanggal >= ? AND lk.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    res.json(
      db
        .prepare(
          `SELECT lk.*, t.nomor_transaksi, t.uraian as uraian_transaksi, t.tanggal as tanggal_transaksi
           FROM lampiran_kegiatan lk
           LEFT JOIN transaksi t ON t.id = lk.transaksi_id
           WHERE lk.jenjang_id = ? AND lk.tahun = ? ${stageWhere}
           ORDER BY lk.tanggal DESC, lk.id DESC`
        )
        .all(...params)
    );
  });

  const ROMAWI_BULAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const generateNextLampiranNomor = (
    db: ReturnType<typeof getDb>,
    jenjangId: number,
    tahun: number,
    jenis: string,
    tanggal?: string | null
  ): { nomor: string; seq: number } => {
    const jRow = (db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode?: string } | undefined) || {};
    const kode = String(jRow.kode || 'UNIT').toUpperCase();
    const m = String(tanggal || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    const bulanIdx = m ? Math.min(11, Math.max(0, Number(m[2]) - 1)) : new Date().getMonth();
    const blnRomawi = ROMAWI_BULAN[bulanIdx] || 'I';
    const dana = kode === 'PKBM' || kode === 'SMK' ? 'BOSP' : kode === 'ULA' || kode === 'WST' ? 'BPPDGS' : 'BOS';

    const groupJenis =
      jenis === 'SURAT_TUGAS'
        ? ['SURAT_TUGAS']
        : jenis === 'BERITA_ACARA'
          ? ['BERITA_ACARA']
          : ['PAKET_RAPAT', 'UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR'];
    const placeholders = groupJenis.map(() => '?').join(',');
    const existingRows = db
      .prepare(`SELECT nomor_dokumen FROM lampiran_kegiatan WHERE jenjang_id = ? AND tahun = ? AND jenis IN (${placeholders})`)
      .all(jenjangId, tahun, ...groupJenis) as Array<{ nomor_dokumen: string }>;

    let maxSeq = 0;
    for (const r of existingRows) {
      const s = String(r.nomor_dokumen || '').trim();
      if (jenis === 'SURAT_TUGAS') {
        const match = s.match(/^800\s*\/\s*(\d+)/) || s.match(/^(\d+)\s*\//);
        if (match) maxSeq = Math.max(maxSeq, Number(match[1]) || 0);
      } else {
        const match = s.match(/^(\d+)\s*\//);
        if (match) maxSeq = Math.max(maxSeq, Number(match[1]) || 0);
      }
    }
    const nextSeq = maxSeq + 1;
    const seqStr = String(nextSeq).padStart(3, '0');
    const nomor =
      jenis === 'SURAT_TUGAS'
        ? `800/${seqStr}/${kode}/${blnRomawi}/${tahun}`
        : jenis === 'BERITA_ACARA'
          ? `${seqStr}/${blnRomawi}/BAST-${dana}/${tahun}`
          : `${seqStr}/YPB.${kode}/U/${blnRomawi}/${tahun}`;
    return { nomor, seq: nextSeq };
  };

  app.get('/api/lampiran-kegiatan/next-number', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenis = String(req.query.jenis || 'PAKET_RAPAT').toUpperCase();
    const tanggal = String(req.query.tanggal || `${tahun}-01-01`);
    res.json(generateNextLampiranNomor(db, jenjangId, tahun, jenis, tanggal));
  });

  app.post('/api/lampiran-kegiatan/quick-from-transaksi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const trxId = Number(b.transaksi_id);
    const jenis = String(b.jenis || '').toUpperCase();
    if (!Number.isInteger(trxId) || trxId <= 0) {
      return res.status(400).json({ error: 'ID transaksi tidak valid.' });
    }
    if (jenis !== 'BERITA_ACARA' && jenis !== 'SURAT_TUGAS') {
      return res.status(400).json({ error: 'Jenis dokumen cepat harus BERITA_ACARA atau SURAT_TUGAS.' });
    }
    const trx = db
      .prepare('SELECT id, jenjang_id, tahun, tanggal, nomor_transaksi, nama_kegiatan, uraian, nama_penerima FROM transaksi WHERE id = ?')
      .get(trxId) as any;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (trx.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Transaksi referensi bukan milik lembaga aktif.' });
    }
    const trxTahun = trx.tahun || tahun;
    const existing = db
      .prepare('SELECT id, nomor_dokumen, tanggal FROM lampiran_kegiatan WHERE transaksi_id = ? AND jenis = ? ORDER BY id DESC LIMIT 1')
      .get(trxId, jenis) as { id: number; nomor_dokumen: string; tanggal: string } | undefined;
    if (existing) {
      return res.json({ ok: true, id: existing.id, created: false, nomor_dokumen: existing.nomor_dokumen, tanggal: existing.tanggal || trx.tanggal });
    }
    if (!assertStageMutationAllowed(db, jenjangId, trxTahun, trx.tanggal, res, jenis === 'BERITA_ACARA' ? 'pembuatan BAST' : 'pembuatan Surat Tugas')) {
      return;
    }

    const { nomor } = generateNextLampiranNomor(db, jenjangId, trxTahun, jenis, trx.tanggal);
    const profil = (db.prepare('SELECT nama_madrasah, alamat FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
    const judulBase =
      jenis === 'BERITA_ACARA'
        ? `Serah Terima: ${String(trx.nama_kegiatan || trx.uraian || trx.nomor_transaksi).trim()}`
        : `Tugas Terkait: ${String(trx.nama_kegiatan || trx.uraian || trx.nomor_transaksi).trim()}`;
    const draftRow = {
      jenjang_id: jenjangId,
      tahun: trxTahun,
      jenis,
      nomor_dokumen: nomor,
      judul: judulBase,
      tanggal: trx.tanggal,
      waktu: jenis === 'SURAT_TUGAS' ? '08.00 WIB s.d. selesai' : '',
      tempat: String(profil?.nama_madrasah || '').trim(),
      agenda_uraian: String(trx.uraian || trx.nama_kegiatan || '').trim(),
      peserta_json: '[]',
      transaksi_id: trxId,
    };
    const detail =
      jenis === 'BERITA_ACARA'
        ? buildDefaultBastDetail(db, draftRow)
        : buildDefaultSuratTugasDetail(db, draftRow);

    const info = db
      .prepare(
        `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, detail_json, transaksi_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        jenjangId,
        trxTahun,
        jenis,
        nomor,
        judulBase,
        trx.tanggal,
        draftRow.waktu,
        draftRow.tempat,
        draftRow.agenda_uraian,
        '[]',
        JSON.stringify(detail),
        trxId
      );
    const createdId = Number(info.lastInsertRowid);
    logAudit(
      db,
      actor.id,
      jenis === 'BERITA_ACARA' ? 'QUICK_BUAT_BAST' : 'QUICK_BUAT_SURAT_TUGAS',
      'lampiran_kegiatan',
      createdId,
      `Membuat ${jenis} (${nomor}) dari transaksi ${trx.nomor_transaksi}`,
      jenjangId
    );
    res.json({ ok: true, id: createdId, created: true, nomor_dokumen: nomor, tanggal: trx.tanggal });
  });

  app.post('/api/lampiran-kegiatan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!ALLOWED_LAMPIRAN_JENIS.includes(b.jenis) || !b.judul) {
      return res.status(400).json({ error: 'Jenis dokumen dan judul kegiatan wajib diisi.' });
    }
    const trxId = b.transaksi_id ? Number(b.transaksi_id) : null;
    let effectiveTanggal = String(b.tanggal || '').trim();
    if (trxId) {
      const trxRow = db.prepare('SELECT jenjang_id, tanggal FROM transaksi WHERE id = ?').get(trxId) as
        | { jenjang_id: number; tanggal: string }
        | undefined;
      if (!trxRow || trxRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Transaksi referensi bukan milik lembaga aktif.' });
      }
      // Selaraskan tanggal lampiran kegiatan dengan tanggal BKU/transaksi (Aturan *1)
      effectiveTanggal = trxRow.tanggal || effectiveTanggal;
    }
    if (!effectiveTanggal) {
      return res.status(400).json({ error: 'Tanggal kegiatan wajib diisi.' });
    }
    if (!assertStageMutationAllowed(db, jenjangId, tahun, effectiveTanggal, res, 'pencatatan lampiran kegiatan')) {
      return;
    }
    const autoNomor = String(b.nomor_dokumen || '').trim() || generateNextLampiranNomor(db, jenjangId, tahun, b.jenis, effectiveTanggal).nomor;
    const pesertaJson = JSON.stringify(Array.isArray(b.peserta) ? b.peserta : []);
    const draftRow = {
      jenjang_id: jenjangId,
      tahun,
      jenis: b.jenis,
      nomor_dokumen: autoNomor,
      judul: String(b.judul).trim(),
      tanggal: effectiveTanggal,
      waktu: String(b.waktu || '').trim(),
      tempat: String(b.tempat || '').trim(),
      agenda_uraian: String(b.agenda_uraian || '').trim(),
      peserta_json: pesertaJson,
      transaksi_id: trxId,
    };
    let detailJson = '';
    if (b.jenis === 'PAKET_RAPAT') {
      const def = buildDefaultPaketRapatDetail(db, draftRow);
      detailJson = JSON.stringify(b.detail ? sanitizePaketRapatDetail(b.detail, def) : def);
    } else if (b.jenis === 'SURAT_TUGAS') {
      const def = buildDefaultSuratTugasDetail(db, draftRow);
      detailJson = JSON.stringify(b.detail ? sanitizeSuratTugasDetail(b.detail, def) : def);
    } else if (b.jenis === 'BERITA_ACARA') {
      const def = buildDefaultBastDetail(db, draftRow);
      detailJson = JSON.stringify(b.detail ? sanitizeBastDetail(b.detail, def) : def);
    }
    const info = db
      .prepare(
        `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, detail_json, transaksi_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        jenjangId,
        tahun,
        b.jenis,
        draftRow.nomor_dokumen,
        draftRow.judul,
        effectiveTanggal,
        draftRow.waktu,
        draftRow.tempat,
        draftRow.agenda_uraian,
        pesertaJson,
        detailJson,
        trxId
      );
    logAudit(db, actor.id, 'TAMBAH_LAMPIRAN_KEGIATAN', 'lampiran_kegiatan', Number(info.lastInsertRowid), `${b.jenis}: ${b.judul}`, jenjangId);
    res.json({ id: Number(info.lastInsertRowid), tanggal: effectiveTanggal });
  });

  app.post('/api/lampiran-kegiatan/auto-paket-konsumsi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const trxId = Number(b.transaksi_id);
    if (!Number.isInteger(trxId) || trxId <= 0) {
      return res.status(400).json({ error: 'Pilih transaksi konsumsi/rapat terlebih dahulu.' });
    }
    const trx = db
      .prepare('SELECT id, jenjang_id, tahun, tanggal, nomor_transaksi, nama_kegiatan, uraian FROM transaksi WHERE id = ?')
      .get(trxId) as any;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (trx.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Transaksi referensi bukan milik lembaga aktif.' });
    }
    const trxTahun = trx.tahun || tahun;
    if (!assertStageMutationAllowed(db, jenjangId, trxTahun, trx.tanggal, res, 'pembuatan paket rapat/konsumsi')) {
      return;
    }

    const existingPaket = db
      .prepare("SELECT id FROM lampiran_kegiatan WHERE transaksi_id = ? AND jenis = 'PAKET_RAPAT' LIMIT 1")
      .get(trxId) as { id: number } | undefined;
    if (existingPaket) {
      return res.json({ ok: true, id: existingPaket.id, createdCount: 0, tanggal: trx.tanggal });
    }

    const profil = db.prepare('SELECT nama_madrasah, nama_kepala, nama_bendahara, nama_sekretaris FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
    const ustadzAktif = db
      .prepare('SELECT nama, jabatan FROM ustadz WHERE jenjang_id = ? AND tahun = ? AND aktif = 1 ORDER BY id ASC')
      .all(jenjangId, trxTahun) as Array<{ nama: string; jabatan: string }>;
    const defaultPeserta =
      Array.isArray(b.peserta) && b.peserta.length > 0
        ? b.peserta
        : ustadzAktif.length > 0
          ? ustadzAktif.map((u) => ({ nama: u.nama, jabatan: u.jabatan || 'Guru', keterangan: 'Hadir' }))
          : [
              { nama: profil?.nama_kepala || 'Kepala Lembaga', jabatan: 'Kamad', keterangan: 'Hadir' },
              { nama: profil?.nama_sekretaris || 'Sekretaris', jabatan: 'Sekretaris', keterangan: 'Hadir' },
              { nama: profil?.nama_bendahara || 'Bendahara', jabatan: 'Bendahara', keterangan: 'Hadir' },
            ];

    const judulBase = String(b.judul || trx.nama_kegiatan || trx.uraian || `Rapat Kegiatan ${trx.nomor_transaksi}`).trim();
    const tempat = String(b.tempat || `Ruang Rapat ${profil?.nama_madrasah || 'Madrasah'}`).trim();
    const waktu = String(b.waktu || '19.00 WIB (Ba’da Isyak)').trim();
    const pesertaJson = JSON.stringify(defaultPeserta);
    const agendaDefault = `Pembukaan dan pembahasan ${trx.uraian || judulBase}.\nPelaksanaan kegiatan dan pertanggungjawaban konsumsi sesuai BKU (${trx.nomor_transaksi}).`;
    const autoNomorRapat = generateNextLampiranNomor(db, jenjangId, trxTahun, 'PAKET_RAPAT', trx.tanggal).nomor;
    const draftRow = {
      jenjang_id: jenjangId,
      tahun: trxTahun,
      jenis: 'PAKET_RAPAT',
      nomor_dokumen: autoNomorRapat,
      judul: judulBase,
      tanggal: trx.tanggal,
      waktu,
      tempat,
      agenda_uraian: agendaDefault,
      peserta_json: pesertaJson,
    };
    const detail = buildDefaultPaketRapatDetail(db, draftRow);

    const info = db
      .prepare(
        `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, detail_json, transaksi_id)
         VALUES (?, ?, 'PAKET_RAPAT', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        jenjangId,
        trxTahun,
        detail.undangan.nomor,
        judulBase,
        trx.tanggal,
        waktu,
        tempat,
        agendaDefault,
        pesertaJson,
        JSON.stringify(detail),
        trxId
      );
    const createdId = Number(info.lastInsertRowid);

    logAudit(
      db,
      actor.id,
      'AUTO_PAKET_KONSUMSI',
      'lampiran_kegiatan',
      createdId,
      `Membuat 1 dokumen Paket Rapat Lengkap (Undangan + Daftar Hadir + Notulen) untuk ${trx.nomor_transaksi}`,
      jenjangId
    );
    res.json({ ok: true, id: createdId, createdCount: 1, tanggal: trx.tanggal });
  });

  app.put('/api/lampiran-kegiatan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, tahun, tanggal, detail_json FROM lampiran_kegiatan WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; tahun: number; tanggal: string; detail_json?: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    const b = req.body || {};
    if (!ALLOWED_LAMPIRAN_JENIS.includes(b.jenis) || !b.judul) {
      return res.status(400).json({ error: 'Jenis dokumen dan judul kegiatan wajib diisi.' });
    }
    const targetTahun = prev.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, prev.jenjang_id, targetTahun, prev.tanggal, res, 'perubahan lampiran kegiatan')) {
      return;
    }
    const trxId = b.transaksi_id ? Number(b.transaksi_id) : null;
    let effectiveTanggal = String(b.tanggal || prev.tanggal || '').trim();
    if (trxId) {
      const trxRow = db.prepare('SELECT jenjang_id, tanggal FROM transaksi WHERE id = ?').get(trxId) as
        | { jenjang_id: number; tanggal: string }
        | undefined;
      if (!trxRow || trxRow.jenjang_id !== prev.jenjang_id) {
        return res.status(403).json({ error: 'Transaksi referensi bukan milik lembaga ini.' });
      }
      effectiveTanggal = trxRow.tanggal || effectiveTanggal;
    }
    if (!effectiveTanggal) {
      return res.status(400).json({ error: 'Tanggal kegiatan wajib diisi.' });
    }
    if (!assertStageMutationAllowed(db, prev.jenjang_id, targetTahun, effectiveTanggal, res, 'pemindahan tanggal lampiran kegiatan')) {
      return;
    }
    const detailJson = b.detail !== undefined
      ? JSON.stringify(sanitizePaketRapatDetail(b.detail, buildDefaultPaketRapatDetail(db, {
          ...prev,
          jenis: b.jenis,
          nomor_dokumen: String(b.nomor_dokumen || '').trim(),
          judul: String(b.judul).trim(),
          tanggal: effectiveTanggal,
          waktu: String(b.waktu || '').trim(),
          tempat: String(b.tempat || '').trim(),
          agenda_uraian: String(b.agenda_uraian || '').trim(),
          peserta_json: JSON.stringify(Array.isArray(b.peserta) ? b.peserta : []),
        })))
      : (prev.detail_json || '');
    db.prepare(
      `UPDATE lampiran_kegiatan SET jenis = ?, nomor_dokumen = ?, judul = ?, tanggal = ?, waktu = ?, tempat = ?, agenda_uraian = ?, peserta_json = ?, detail_json = ?, transaksi_id = ? WHERE id = ?`
    ).run(
      b.jenis,
      String(b.nomor_dokumen || '').trim(),
      String(b.judul).trim(),
      effectiveTanggal,
      String(b.waktu || '').trim(),
      String(b.tempat || '').trim(),
      String(b.agenda_uraian || '').trim(),
      JSON.stringify(Array.isArray(b.peserta) ? b.peserta : []),
      detailJson,
      trxId,
      id
    );
    logAudit(db, actor.id, 'UBAH_LAMPIRAN_KEGIATAN', 'lampiran_kegiatan', id, `Memperbarui ${b.judul}`, prev.jenjang_id);
    res.json({ ok: true, tanggal: effectiveTanggal });
  });

  app.get('/api/lampiran-kegiatan/:id/detail', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const row = db
      .prepare(
        `SELECT lk.*, t.nomor_transaksi, t.uraian as uraian_transaksi, t.tanggal as tanggal_transaksi
         FROM lampiran_kegiatan lk
         LEFT JOIN transaksi t ON t.id = lk.transaksi_id
         WHERE lk.id = ?`
      )
      .get(id) as any;
    if (!row) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
    const detail =
      row.jenis === 'SURAT_TUGAS'
        ? parseSuratTugasDetail(db, row)
        : row.jenis === 'BERITA_ACARA'
          ? parseBastDetail(db, row)
          : parsePaketRapatDetail(db, row);
    const profil = (db.prepare(
      'SELECT nama_madrasah, nama_yayasan, kop_surat_path, logo_path, alamat, desa, kecamatan, kabupaten, telepon, nomor_identitas FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1'
    ).get(row.jenjang_id) as any) || {};
    res.json({ row, detail, profil });
  });

  app.put('/api/lampiran-kegiatan/:id/detail', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM lampiran_kegiatan WHERE id = ?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
    const targetTahun = row.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, row.jenjang_id, targetTahun, row.tanggal, res, 'perubahan naskah lampiran kegiatan')) {
      return;
    }

    const incoming = req.body?.detail ?? req.body;
    if (row.jenis === 'SURAT_TUGAS') {
      const clean = sanitizeSuratTugasDetail(incoming, buildDefaultSuratTugasDetail(db, row));
      const syncedPeserta = clean.kepada_rows
        .filter((r) => r.nama.trim() !== '')
        .map((r) => ({ nama: r.nama.trim(), jabatan: r.jabatan.trim() || 'Guru', nip_nik: r.nip_nik.trim(), pangkat_gol: r.pangkat_gol.trim(), keterangan: 'Ditugaskan' }));
      db.prepare(
        `UPDATE lampiran_kegiatan SET nomor_dokumen = ?, waktu = ?, tempat = ?, agenda_uraian = ?, peserta_json = ?, detail_json = ? WHERE id = ?`
      ).run(clean.nomor || row.nomor_dokumen, clean.waktu || row.waktu, clean.tempat || row.tempat, clean.untuk || row.agenda_uraian, JSON.stringify(syncedPeserta), JSON.stringify(clean), id);
      logAudit(db, actor.id, 'EDIT_DETAIL_SURAT_TUGAS', 'lampiran_kegiatan', id, `Menyimpan Surat Tugas: ${clean.nomor}`, row.jenjang_id);
      return res.json({ ok: true, detail: clean, jenis: row.jenis });
    }

    if (row.jenis === 'BERITA_ACARA') {
      const clean = sanitizeBastDetail(incoming, buildDefaultBastDetail(db, row));
      db.prepare(
        `UPDATE lampiran_kegiatan SET nomor_dokumen = ?, detail_json = ? WHERE id = ?`
      ).run(clean.nomor || row.nomor_dokumen, JSON.stringify(clean), id);
      logAudit(db, actor.id, 'EDIT_DETAIL_BAST', 'lampiran_kegiatan', id, `Menyimpan BAST: ${clean.nomor}`, row.jenjang_id);
      return res.json({ ok: true, detail: clean, jenis: row.jenis });
    }

    const fallback = buildDefaultPaketRapatDetail(db, row);
    const clean = sanitizePaketRapatDetail(incoming, fallback);
    const syncedPeserta = clean.daftar_hadir.rows
      .filter((r) => r.nama.trim() !== '')
      .map((r) => ({ nama: r.nama.trim(), jabatan: r.jabatan.trim() || 'Guru', keterangan: 'Hadir' }));
    const syncedAgenda = clean.notulen.rows
      .filter((r) => r.usulan.trim() !== '')
      .map((r) => r.usulan.trim())
      .join('\n');
    const syncedJenis = ['UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR'].includes(row.jenis) ? 'PAKET_RAPAT' : row.jenis;

    db.prepare(
      `UPDATE lampiran_kegiatan
       SET jenis = ?, nomor_dokumen = ?, judul = ?, waktu = ?, tempat = ?, agenda_uraian = ?, peserta_json = ?, detail_json = ?
       WHERE id = ?`
    ).run(
      syncedJenis,
      clean.undangan.nomor || row.nomor_dokumen,
      clean.undangan.keperluan || row.judul,
      clean.undangan.jam || row.waktu,
      clean.undangan.tempat || row.tempat,
      syncedAgenda || row.agenda_uraian,
      JSON.stringify(syncedPeserta),
      JSON.stringify(clean),
      id
    );
    logAudit(db, actor.id, 'EDIT_DETAIL_PAKET_RAPAT', 'lampiran_kegiatan', id, `Menyimpan perubahan dokumen rapat: ${clean.undangan.keperluan}`, row.jenjang_id);
    res.json({ ok: true, detail: clean, jenis: syncedJenis });
  });

  app.post('/api/lampiran-kegiatan/:id/detail/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM lampiran_kegiatan WHERE id = ?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
    const targetTahun = row.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, row.jenjang_id, targetTahun, row.tanggal, res, 'reset format lampiran kegiatan')) {
      return;
    }
    const fresh =
      row.jenis === 'SURAT_TUGAS'
        ? buildDefaultSuratTugasDetail(db, { ...row, detail_json: '' })
        : row.jenis === 'BERITA_ACARA'
          ? buildDefaultBastDetail(db, { ...row, detail_json: '' })
          : buildDefaultPaketRapatDetail(db, { ...row, detail_json: '' });
    db.prepare('UPDATE lampiran_kegiatan SET detail_json = ? WHERE id = ?').run(JSON.stringify(fresh), id);
    res.json({ ok: true, detail: fresh });
  });

  app.delete('/api/lampiran-kegiatan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, tahun, tanggal FROM lampiran_kegiatan WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; tahun: number; tanggal: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, prev.jenjang_id, prev.tahun || getTahunFromReq(req), prev.tanggal, res, 'penghapusan lampiran kegiatan')) {
      return;
    }
    db.prepare('DELETE FROM lampiran_kegiatan WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_LAMPIRAN_KEGIATAN', 'lampiran_kegiatan', id, `Menghapus lampiran kegiatan ID ${id}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/lampiran-kegiatan/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const row = db.prepare('SELECT id, jenjang_id, jenis, judul FROM lampiran_kegiatan WHERE id = ?').get(id) as
        | { id: number; jenjang_id: number; jenis: string; judul: string }
        | undefined;
      if (!row) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
      if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
      const forcePaket = String(req.query.mode || '').toLowerCase() === 'paket';
      let buf: Buffer;
      let prefix = 'Paket_Rapat';
      if (row.jenis === 'SURAT_TUGAS') {
        buf = await generateSuratTugasPdf(db, id);
        prefix = 'Surat_Tugas';
      } else if (row.jenis === 'BERITA_ACARA') {
        buf = await generateBastPdf(db, id);
        prefix = 'BAST';
      } else if (forcePaket || row.jenis === 'PAKET_RAPAT' || ['UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR'].includes(row.jenis)) {
        buf = await generatePaketRapatPdf(db, id);
      } else {
        buf = await generateLampiranKegiatanPdf(db, id);
        prefix = 'Lampiran';
      }
      const safeName = String(row.judul || `Lampiran_${id}`).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${prefix}_${safeName || id}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  app.get('/api/lampiran-kegiatan/:id/docx', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const row = db.prepare('SELECT id, jenjang_id, jenis FROM lampiran_kegiatan WHERE id = ?').get(id) as
        | { id: number; jenjang_id: number; jenis: string }
        | undefined;
      if (!row) return res.status(404).json({ error: 'Lampiran kegiatan tidak ditemukan.' });
      if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
      const out =
        row.jenis === 'SURAT_TUGAS'
          ? await generateSuratTugasDocx(db, id)
          : row.jenis === 'BERITA_ACARA'
            ? await generateBastDocx(db, id)
            : await generatePaketRapatDocx(db, id);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.send(out.buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal membuat file Word.' });
    }
  });

  // ==================== 8. EDITOR NASKAH WORD / SPJ DALAM APLIKASI ====================
  app.get('/api/spj/drafts', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = normalizeReportTahap(req.query.tahap);
    res.json(getAllSpjDrafts(db, jenjangId, tahun, tahap));
  });

  app.put('/api/spj/drafts/:sectionKey', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = normalizeReportTahap(req.body?.tahap ?? req.query.tahap);
    if (!assertStageMutationAllowed(db, jenjangId, tahun, { tahap }, res, 'perubahan naskah LPJ')) {
      return;
    }
    const sectionKey = String(req.params.sectionKey || '');
    const meta = EDITABLE_SECTION_META.find((m) => m.key === sectionKey);
    if (!meta) {
      return res.status(404).json({ error: 'Bagian dokumen SPJ tidak dikenal.' });
    }
    const { judul, blocks } = req.body || {};
    if (!Array.isArray(blocks)) {
      return res.status(400).json({ error: 'Struktur blok dokumen tidak valid.' });
    }
    saveSpjDraftSection(db, sectionKey, String(judul || meta.judul), blocks, jenjangId, tahun, tahap);
    logAudit(db, actor.id, 'EDIT_NASKAH_SPJ', 'spj_draft_sections', null, `Menyimpan hasil edit naskah Word/SPJ bagian ${sectionKey} (${tahap}, jenjang ${jenjangId}, TA ${tahun})`, jenjangId);
    res.json({ ok: true });
  });

  app.post('/api/spj/drafts/:sectionKey/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = normalizeReportTahap(req.body?.tahap ?? req.query.tahap);
    if (!assertStageMutationAllowed(db, jenjangId, tahun, { tahap }, res, 'reset naskah LPJ')) {
      return;
    }
    const sectionKey = String(req.params.sectionKey || '');
    resetSpjDraftSection(db, sectionKey, jenjangId, tahun, tahap);
    logAudit(db, actor.id, 'RESET_NASKAH_SPJ', 'spj_draft_sections', null, `Reset naskah ${sectionKey} (${tahap}) ke template database (jenjang ${jenjangId}, TA ${tahun})`, jenjangId);
    const all = getAllSpjDrafts(db, jenjangId, tahun, tahap);
    const section = all.find((s) => s.section_key === sectionKey);
    res.json(section || { ok: true });
  });

  app.get('/api/spj/drafts/:sectionKey/word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const sectionKey = String(req.params.sectionKey || 'COVER_LPJ');
      const buf = await generateSingleDraftWordDocx(db, sectionKey, jenjangId, tahun, tahap);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="SPJ_${sectionKey}_J${jenjangId}_${tahun}${stage.fileSuffix}_F4.docx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/spj/drafts/:sectionKey/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const sectionKey = String(req.params.sectionKey || 'COVER_LPJ');
      const buf = await generateSingleDraftPdf(db, sectionKey, jenjangId, tahun, tahap);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Preview_${sectionKey}_J${jenjangId}_${tahun}${stage.fileSuffix}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== 9. SK PENGANGKATAN GURU / USTADZ (YAYASAN) ====================
  app.get('/api/sk-ustadz', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      res.json(getAllSkUstadz(db, jenjangId, tahun));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/sk-ustadz/massal-status', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      res.json(getSkUstadzMassalStatus(db, jenjangId, tahun));
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal memeriksa status SK guru/ustadz.' });
    }
  });

  app.post('/api/sk-ustadz/issue-massal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const b = req.body || {};
      const result = issueSkMassal(db, jenjangId, tahun, {
        mode: b.mode,
        ustadz_ids: Array.isArray(b.ustadz_ids) ? b.ustadz_ids : undefined,
        tanggal_sk: b.tanggal_sk,
        tmt_mulai: b.tmt_mulai,
        berlaku_sampai: b.berlaku_sampai,
        nomor_surat_usulan: b.nomor_surat_usulan,
        nomor_sk_prefix: b.nomor_sk_prefix,
        judul: b.judul,
        sync_honor_gaji: Boolean(b.sync_honor_gaji),
      });
      const rows = getAllSkUstadz(db, jenjangId, tahun);
      const status = getSkUstadzMassalStatus(db, jenjangId, tahun);
      logAudit(
        db,
        actor.id,
        'TERBITKAN_SK_MASSAL',
        'sk_ustadz',
        null,
        `SK Massal (jenjang ${jenjangId}, TA ${tahun}): dibuat ${result.created}, diperbarui ${result.updated}, dilewati custom ${result.skipped_custom}`,
        jenjangId
      );
      res.json({ ok: true, ...result, status, rows });
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menerbitkan SK massal.' });
    }
  });

  app.post('/api/sk-ustadz/generate-all', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { created } = ensureAllSkUstadz(db, jenjangId, tahun);
      const rows = getAllSkUstadz(db, jenjangId, tahun);
      logAudit(db, actor.id, 'GENERATE_SK_USTADZ', 'sk_ustadz', null, `Generate otomatis SK Yayasan Guru/Ustadz (jenjang ${jenjangId}, TA ${tahun}), baru: ${created}`, jenjangId);
      res.json({ created, rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/sk-ustadz/all/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const buf = await generateAllSkPdf(db, jenjangId, tahun);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="SK_Yayasan_Semua_Guru_Ustadz_J${jenjangId}_${tahun}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  app.get('/api/sk-ustadz/all/word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const buf = await generateAllSkWordDocx(db, jenjangId, tahun);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="SK_Yayasan_Semua_Guru_Ustadz_J${jenjangId}_${tahun}.docx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  app.put('/api/sk-ustadz/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ error: 'ID SK Ustadz tidak valid.' });
    }
    const db = getDb();
    const existing = getSkUstadzById(db, id);
    if (!existing) {
      return res.status(404).json({ error: 'Data SK Pengangkatan Ustadz tidak ditemukan.' });
    }
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const b = req.body || {};
    if (b.nomor_sk !== undefined && !String(b.nomor_sk).trim()) {
      return res.status(400).json({ error: 'Nomor SK tidak boleh kosong.' });
    }
    if (b.blocks !== undefined && !Array.isArray(b.blocks)) {
      return res.status(400).json({ error: 'Struktur blok naskah SK tidak valid.' });
    }
    try {
      const updated = updateSkUstadz(db, id, {
        nomor_sk: b.nomor_sk,
        tanggal_sk: b.tanggal_sk,
        tmt_mulai: b.tmt_mulai,
        berlaku_sampai: b.berlaku_sampai,
        tempat_lahir: b.tempat_lahir,
        tanggal_lahir: b.tanggal_lahir,
        pendidikan_terakhir: b.pendidikan_terakhir,
        tugas_mengajar: b.tugas_mengajar,
        gaji_pokok: b.gaji_pokok,
        tunjangan: b.tunjangan,
        nomor_surat_usulan: b.nomor_surat_usulan,
        tembusan: b.tembusan,
        judul: b.judul,
        blocks: b.blocks,
        regenerateBlocks: Boolean(b.regenerateBlocks),
      });
      logAudit(db, actor.id, 'UBAH_SK_USTADZ', 'sk_ustadz', id, `Memperbarui SK Pengangkatan ${updated.nama_ustadz} (${updated.nomor_sk})`, existing.jenjang_id);
      res.json(updated);
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor SK sudah digunakan.' : e.message });
    }
  });

  app.post('/api/sk-ustadz/:id/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ error: 'ID SK Ustadz tidak valid.' });
    }
    const db = getDb();
    const existing = getSkUstadzById(db, id);
    if (!existing) {
      return res.status(404).json({ error: 'Data SK Pengangkatan Ustadz tidak ditemukan.' });
    }
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    try {
      const updated = updateSkUstadz(db, id, { regenerateBlocks: true });
      logAudit(db, actor.id, 'RESET_SK_USTADZ', 'sk_ustadz', id, `Reset format SK Yayasan ${updated.nama_ustadz} ke template default`, existing.jenjang_id);
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/sk-ustadz/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'ID SK tidak valid.' });
      const db = getDb();
      const sk = getSkUstadzById(db, id);
      if (!sk) return res.status(404).json({ error: 'SK Pengangkatan Ustadz tidak ditemukan.' });
      if (!assertRecordJenjang(actor, sk.jenjang_id, res)) return;
      const buf = await generateSingleSkPdf(db, id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="SK_Yayasan_Ustadz_${id}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  app.get('/api/sk-ustadz/:id/word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'ID SK tidak valid.' });
      const db = getDb();
      const sk = getSkUstadzById(db, id);
      if (!sk) return res.status(404).json({ error: 'SK Pengangkatan Ustadz tidak ditemukan.' });
      if (!assertRecordJenjang(actor, sk.jenjang_id, res)) return;
      const buf = await generateSingleSkWordDocx(db, id);
      const safeNama = sk.nama_ustadz.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || `Ustadz_${id}`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="SK_Pengangkatan_${safeNama}_${sk.tahun}.docx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== 10. SK LEMBAGA (SK BENDAHARA & SK OPERATOR DAPODIK / EMIS) ====================
  const parseJenisLembaga = (raw: string): SkLembagaJenis | null => {
    const u = String(raw || '').toUpperCase();
    if (u === 'BENDAHARA' || u === 'OPERATOR_DAPODIK_EMIS') return u;
    return null;
  };

  app.get('/api/sk-lembaga', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      res.json(getAllSkLembaga(db, jenjangId, tahun));
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/sk-lembaga/sync', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { created } = ensureAllSkLembaga(db, jenjangId, tahun);
      const rows = getAllSkLembaga(db, jenjangId, tahun);
      logAudit(db, actor.id, 'SYNC_SK_LEMBAGA', 'sk_lembaga', null, `Sinkronisasi SK Bendahara & Operator (jenjang ${jenjangId}, TA ${tahun}), baru: ${created}`, jenjangId);
      res.json({ created, rows });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/sk-lembaga/:jenis', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const jenis = parseJenisLembaga(req.params.jenis);
    if (!jenis) return res.status(404).json({ error: 'Jenis SK Lembaga tidak dikenal.' });
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (b.nomor_sk !== undefined && !String(b.nomor_sk).trim()) {
      return res.status(400).json({ error: 'Nomor SK tidak boleh kosong.' });
    }
    if (b.blocks !== undefined && !Array.isArray(b.blocks)) {
      return res.status(400).json({ error: 'Struktur blok naskah SK tidak valid.' });
    }
    try {
      const updated = updateSkLembaga(db, jenjangId, tahun, jenis, {
        nama_petugas: b.nama_petugas,
        nip_nik: b.nip_nik,
        tempat_lahir: b.tempat_lahir,
        tanggal_lahir: b.tanggal_lahir,
        pendidikan_terakhir: b.pendidikan_terakhir,
        jabatan_tugas: b.jabatan_tugas,
        nomor_sk: b.nomor_sk,
        tanggal_sk: b.tanggal_sk,
        tmt_mulai: b.tmt_mulai,
        berlaku_sampai: b.berlaku_sampai,
        honor_bulanan: b.honor_bulanan,
        judul: b.judul,
        tembusan: b.tembusan,
        blocks: b.blocks,
        regenerateBlocks: Boolean(b.regenerateBlocks),
      });
      logAudit(db, actor.id, 'UBAH_SK_LEMBAGA', 'sk_lembaga', updated.id, `Memperbarui SK ${jenis} TA ${tahun} (${updated.nomor_sk})`, jenjangId);
      res.json(updated);
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/sk-lembaga/:jenis/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const jenis = parseJenisLembaga(req.params.jenis);
    if (!jenis) return res.status(404).json({ error: 'Jenis SK Lembaga tidak dikenal.' });
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const updated = updateSkLembaga(db, jenjangId, tahun, jenis, { regenerateBlocks: true });
      logAudit(db, actor.id, 'RESET_SK_LEMBAGA', 'sk_lembaga', updated.id, `Reset format SK ${jenis} TA ${tahun} ke template Kepala Lembaga`, jenjangId);
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/sk-lembaga/:jenis/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const jenis = parseJenisLembaga(req.params.jenis);
      if (!jenis) return res.status(404).json({ error: 'Jenis SK Lembaga tidak dikenal.' });
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const buf = await generateSingleSkLembagaPdf(db, jenjangId, tahun, jenis);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="SK_${jenis}_J${jenjangId}_${tahun}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  app.get('/api/sk-lembaga/:jenis/word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const jenis = parseJenisLembaga(req.params.jenis);
      if (!jenis) return res.status(404).json({ error: 'Jenis SK Lembaga tidak dikenal.' });
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const sk = getSkLembagaByJenis(db, jenjangId, tahun, jenis);
      if (!sk) return res.status(404).json({ error: 'SK Lembaga tidak ditemukan.' });
      const buf = await generateSingleSkLembagaWordDocx(db, jenjangId, tahun, jenis);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="SK_${jenis}_J${jenjangId}_${tahun}.docx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== YAYASAN: UPLOAD EXCEL & TEMPLATE PER DIVISI SEKOLAH ====================
  app.get('/api/yayasan/excel-overview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const jenjangs = db
        .prepare('SELECT id, kode, nama, nama_singkat, keterangan, aktif FROM jenjang WHERE aktif = 1 ORDER BY id ASC')
        .all() as Array<{
        id: number;
        kode: string;
        nama: string;
        nama_singkat: string;
        keterangan: string;
        aktif: number;
      }>;

      const siswaCounts = db
        .prepare(
          `SELECT jenjang_id,
                  COUNT(*) as total_siswa,
                  SUM(CASE WHEN status = 'AKTIF' THEN 1 ELSE 0 END) as siswa_aktif
           FROM siswa WHERE tahun = ? GROUP BY jenjang_id`
        )
        .all(tahun) as Array<{ jenjang_id: number; total_siswa: number; siswa_aktif: number | null }>;
      const siswaMap = new Map(siswaCounts.map((r) => [r.jenjang_id, r]));

      const kelasRows = db
        .prepare(
          `SELECT id, jenjang_id, tingkat, nama_kelas
           FROM santri_kelas WHERE tahun = ? AND aktif = 1
           ORDER BY tingkat ASC, nama_kelas ASC`
        )
        .all(tahun) as Array<{ id: number; jenjang_id: number; tingkat: string; nama_kelas: string }>;
      const kelasByJenjang = new Map<number, Array<{ id: number; tingkat: string; nama_kelas: string }>>();
      for (const k of kelasRows) {
        const list = kelasByJenjang.get(k.jenjang_id) || [];
        list.push({ id: k.id, tingkat: k.tingkat, nama_kelas: k.nama_kelas });
        kelasByJenjang.set(k.jenjang_id, list);
      }

      const ustadzCounts = db
        .prepare(
          `SELECT jenjang_id,
                  COUNT(*) as total_ustadz,
                  SUM(CASE WHEN aktif = 1 THEN 1 ELSE 0 END) as ustadz_aktif
           FROM ustadz WHERE tahun = ? GROUP BY jenjang_id`
        )
        .all(tahun) as Array<{ jenjang_id: number; total_ustadz: number; ustadz_aktif: number | null }>;
      const ustadzMap = new Map(ustadzCounts.map((r) => [r.jenjang_id, r]));

      const divisions = jenjangs.map((j) => {
        const sStat = siswaMap.get(j.id);
        const uStat = ustadzMap.get(j.id);
        const kList = kelasByJenjang.get(j.id) || [];
        const nisAlloc = createNisAllocator(db, j.id, tahun);
        return {
          ...j,
          siswa_aktif_count: Number(sStat?.siswa_aktif || 0),
          siswa_total_count: Number(sStat?.total_siswa || 0),
          kelas_count: kList.length,
          ustadz_aktif_count: Number(uStat?.ustadz_aktif || 0),
          ustadz_total_count: Number(uStat?.total_ustadz || 0),
          kelas_list: kList,
          nomor_identitas: nisAlloc.info.cleanIdentitas,
          identitas_label: nisAlloc.info.identitasLabel,
          has_identitas: nisAlloc.info.hasIdentitas,
          tahun_digits: nisAlloc.info.tahunDigits,
          next_nis_preview: nisAlloc.peek(tahun),
        };
      });

      const recentLogs = db
        .prepare(
          `SELECT a.id, a.jenjang_id, j.nama_singkat as divisi_nama, j.kode as divisi_kode,
                  a.aktivitas, a.keterangan, a.waktu, p.nama as operator_nama
           FROM audit_log a
           LEFT JOIN jenjang j ON j.id = a.jenjang_id
           LEFT JOIN pengguna p ON p.id = a.pengguna_id
           WHERE a.aktivitas IN ('IMPOR_EXCEL_SISWA', 'IMPOR_EXCEL_USTADZ', 'IMPOR_EXCEL_SANTRI', 'REGENERATE_NIS_SISWA')
           ORDER BY a.id DESC LIMIT 15`
        )
        .all();

      res.json({ tahun, divisions, recentLogs });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.patch('/api/yayasan/divisi-identitas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    const jenjangId = Number(req.body?.jenjangId);
    const nomorIdentitas = String(req.body?.nomor_identitas ?? '').trim();
    const cleaned = nomorIdentitas.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (!Number.isInteger(jenjangId) || jenjangId <= 0) {
      return res.status(400).json({ error: 'Divisi sekolah tidak valid.' });
    }
    if (!cleaned || cleaned.length < 4 || cleaned.length > 24) {
      return res.status(400).json({ error: 'Nomor NSM / NPSN harus terdiri dari 4–24 karakter alfanumerik.' });
    }

    try {
      const db = getDb();
      const jRow = db.prepare('SELECT id, kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as
        | { id: number; kode: string; nama: string }
        | undefined;
      if (!jRow) return res.status(404).json({ error: 'Divisi sekolah tidak ditemukan.' });

      const existing = db.prepare('SELECT id FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as
        | { id: number }
        | undefined;
      if (existing) {
        db.prepare('UPDATE profil_madrasah SET nomor_identitas = ? WHERE jenjang_id = ?').run(cleaned, jenjangId);
      } else {
        db.prepare(
          `INSERT INTO profil_madrasah (jenjang_id, nama_madrasah, nama_yayasan, nomor_identitas, alamat)
           VALUES (?, ?, 'Yayasan Bhakti', ?, '')`
        ).run(jenjangId, jRow.nama, cleaned);
      }

      const tahun = getTahunFromReq(req);
      const alloc = createNisAllocator(db, jenjangId, tahun);
      logAudit(
        db,
        actor.id,
        'UBAH_IDENTITAS_DIVISI',
        'profil_madrasah',
        jenjangId,
        `Memperbarui ${alloc.info.identitasLabel} divisi ${jRow.kode} menjadi ${cleaned}`,
        jenjangId
      );
      res.json({
        ok: true,
        jenjangId,
        identitas_label: alloc.info.identitasLabel,
        nomor_identitas: alloc.info.cleanIdentitas,
        has_identitas: alloc.info.hasIdentitas,
        tahun_digits: alloc.info.tahunDigits,
        next_nis_preview: alloc.peek(tahun),
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/yayasan/siswa/regenerate-nis', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    const jenjangId = Number(req.body?.jenjangId);
    if (!Number.isInteger(jenjangId) || jenjangId <= 0) {
      return res.status(400).json({ error: 'Divisi sekolah wajib dipilih.' });
    }

    try {
      const db = getDb();
      const tahun = Number(req.body?.tahun) || getTahunFromReq(req);
      const tahunMasuk = normalizeTahunMasuk(req.body?.tahunMasuk, tahun);
      const onlyEmpty = Boolean(req.body?.onlyEmpty);

      const idInfo = getDivisiIdentitasInfo(db, jenjangId);
      if (!idInfo.hasIdentitas) {
        return res.status(400).json({
          error: `Nomor ${idInfo.identitasLabel} untuk divisi ${idInfo.nama} masih kosong. Silakan isi ${idInfo.identitasLabel} terlebih dahulu sebelum memformat ulang NIS.`,
        });
      }

      const targetRows = db
        .prepare(
          `SELECT id, nis
           FROM siswa
           WHERE jenjang_id = ? AND tahun = ?
           ${onlyEmpty ? "AND COALESCE(TRIM(nis), '') = ''" : ''}
           ORDER BY kelas_id ASC, nama ASC, id ASC`
        )
        .all(jenjangId, tahun) as Array<{ id: number; nis: string }>;

      if (targetRows.length === 0) {
        return res.json({
          ok: true,
          updatedCount: 0,
          identitasLabel: idInfo.identitasLabel,
          identitas: idInfo.cleanIdentitas,
          tahunMasuk,
          sampleFirstNis: null,
          sampleLastNis: null,
        });
      }

      const excludeIds = onlyEmpty ? undefined : new Set(targetRows.map((r) => r.id));
      const alloc = createNisAllocator(db, jenjangId, tahunMasuk, {
        ignoreExistingFormatted: !onlyEmpty,
        excludeSiswaIds: excludeIds,
      });

      const updNis = db.prepare(
        `UPDATE siswa SET nis = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      );
      let firstNis = '';
      let lastNis = '';

      db.transaction(() => {
        for (const r of targetRows) {
          const newNis = alloc.next(tahunMasuk);
          if (!firstNis) firstNis = newNis;
          lastNis = newNis;
          updNis.run(newNis, r.id);
        }
      })();

      syncCentralPeopleRegistry(db);
      logAudit(
        db,
        actor.id,
        'REGENERATE_NIS_SISWA',
        'siswa',
        null,
        `Format ulang NIS ${targetRows.length} siswa divisi ${idInfo.kode} (${idInfo.identitasLabel} ${idInfo.cleanIdentitas} + ${formatNisYearSegment(idInfo.kode, tahunMasuk)} + 0001..): ${firstNis} s/d ${lastNis}`,
        jenjangId
      );

      res.json({
        ok: true,
        updatedCount: targetRows.length,
        identitasLabel: idInfo.identitasLabel,
        identitas: idInfo.cleanIdentitas,
        tahunMasuk,
        tahunDigits: idInfo.tahunDigits,
        yearSegment: formatNisYearSegment(idInfo.kode, tahunMasuk),
        sampleFirstNis: firstNis,
        sampleLastNis: lastNis,
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/yayasan/excel-template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    const jenis = String(req.query.jenis || '').toLowerCase();
    if (jenis !== 'siswa' && jenis !== 'ustadz') {
      return res.status(400).json({ error: 'Jenis template harus berupa "siswa" atau "ustadz".' });
    }
    const rawJenjangId = Number(req.query.jenjangId);
    if (!Number.isInteger(rawJenjangId) || rawJenjangId <= 0) {
      return res.status(400).json({ error: 'Divisi sekolah (jenjangId) wajib dipilih.' });
    }

    try {
      const db = getDb();
      const jRow = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(rawJenjangId) as { id: number } | undefined;
      if (!jRow) return res.status(404).json({ error: 'Divisi sekolah tidak ditemukan.' });
      const tahun = getTahunFromReq(req);

      const { buffer, filename } =
        jenis === 'siswa'
          ? await buildSiswaExcelWorkbook(db, rawJenjangId, tahun, 'template')
          : await buildUstadzExcelWorkbook(db, rawJenjangId, tahun, 'template');

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/yayasan/excel-export', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    const jenis = String(req.query.jenis || '').toLowerCase();
    if (jenis !== 'siswa' && jenis !== 'ustadz') {
      return res.status(400).json({ error: 'Jenis ekspor harus berupa "siswa" atau "ustadz".' });
    }
    const rawJenjangId = Number(req.query.jenjangId);
    if (!Number.isInteger(rawJenjangId) || rawJenjangId <= 0) {
      return res.status(400).json({ error: 'Divisi sekolah (jenjangId) wajib dipilih.' });
    }

    try {
      const db = getDb();
      const jRow = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(rawJenjangId) as { id: number } | undefined;
      if (!jRow) return res.status(404).json({ error: 'Divisi sekolah tidak ditemukan.' });
      const tahun = getTahunFromReq(req);

      const { buffer, filename } =
        jenis === 'siswa'
          ? await buildSiswaExcelWorkbook(db, rawJenjangId, tahun, 'export')
          : await buildUstadzExcelWorkbook(db, rawJenjangId, tahun, 'export');

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/yayasan/excel-import', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    const jenis = String(req.query.jenis || '').toLowerCase();
    if (jenis !== 'siswa' && jenis !== 'ustadz') {
      return res.status(400).json({ error: 'Jenis upload harus berupa "siswa" atau "ustadz".' });
    }
    const rawJenjangId = Number(req.query.jenjangId ?? req.headers['x-jenjang-id']);
    if (!Number.isInteger(rawJenjangId) || rawJenjangId <= 0) {
      return res.status(400).json({ error: 'Divisi sekolah tujuan (jenjangId) wajib dipilih.' });
    }

    const db = getDb();
    const divisi = db
      .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
      .get(rawJenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
    if (!divisi) {
      return res.status(404).json({ error: 'Divisi sekolah tujuan tidak ditemukan.' });
    }

    excelUpload.single('file')(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      }
      try {
        const tahun = getTahunFromReq(req);
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);

        if (jenis === 'siswa') {
          const autoCreateClass = String(req.query.autoCreateClass ?? '1') !== '0';
          const defaultTahunMasuk = normalizeTahunMasuk(req.query.tahunMasuk, tahun);
          const overwriteNis = String(req.query.overwriteNis || '0') === '1';
          const result = importSiswaFromWorkbook(db, actor.id, divisi.id, tahun, wb, autoCreateClass, defaultTahunMasuk, overwriteNis);
          return res.json({ ok: true, jenis: 'siswa', divisi, tahun, ...result });
        } else {
          const result = importUstadzFromWorkbook(db, actor.id, divisi.id, tahun, wb);
          return res.json({ ok: true, jenis: 'ustadz', divisi, tahun, createdClasses: [], ...result });
        }
      } catch (e: any) {
        return res.status(400).json({ error: `Gagal memproses file Excel: ${e.message}` });
      }
    });
  });

  // ==================== STRUKTUR ORGANISASI, VISI MISI & DENAH LOKASI DIVISI ====================
  const DIVISI_PROFIL_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS', 'KEPALA_MADRASAH'] as const;

  function parseBagianParam(raw: unknown): DivisiDokumenBagian {
    const val = String(raw || 'all').toLowerCase().trim();
    if (val === 'struktur' || val === 'visimisi' || val === 'denah') return val;
    return 'all';
  }

  app.get('/api/divisi-dokumen-profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const record = getDivisiProfilDocs(db, jenjangId, tahun);
      res.json(record);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal memuat profil organisasi & denah divisi.' });
    }
  });

  app.put('/api/divisi-dokumen-profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...DIVISI_PROFIL_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const saved = saveDivisiProfilDocs(db, jenjangId, req.body || {}, tahun);
      logAudit(
        db,
        actor.id,
        'UPDATE_DIVISI_DOKUMEN_PROFIL',
        'divisi_dokumen_profil',
        saved.id ?? null,
        `Memperbarui Struktur Organisasi, Visi/Misi & Denah Lokasi untuk ${saved.nama_madrasah}`,
        jenjangId
      );
      res.json({ ok: true, data: saved });
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menyimpan perubahan dokumen profil divisi.' });
    }
  });

  app.post('/api/divisi-dokumen-profil/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...DIVISI_PROFIL_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const data = resetDivisiProfilDocs(db, jenjangId, tahun);
      logAudit(
        db,
        actor.id,
        'RESET_DIVISI_DOKUMEN_PROFIL',
        'divisi_dokumen_profil',
        data.id ?? null,
        `Mengembalikan Struktur Organisasi, Visi/Misi & Denah Lokasi ke bawaan ${data.nama_madrasah}`,
        jenjangId
      );
      res.json({ ok: true, data });
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal mereset dokumen profil divisi.' });
    }
  });

  app.get('/api/divisi-dokumen-profil/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const bagian = parseBagianParam(req.query.bagian);
      const rec = getDivisiProfilDocs(db, jenjangId, tahun);
      const pdfBuf = await generateDivisiProfilPdf(db, jenjangId, bagian, tahun);
      const kodeSafe = sanitizeFilenamePart(rec.jenjang_kode, 'DIVISI');
      const labelBagian =
        bagian === 'struktur'
          ? 'Struktur_Organisasi'
          : bagian === 'visimisi'
            ? 'Visi_Misi'
            : bagian === 'denah'
              ? 'Denah_Lokasi'
              : 'Profil_Lengkap_Organisasi_VisiMisi_Denah';
      const filename = `${labelBagian}_${kodeSafe}_${tahun}.pdf`;
      const isDownload = String(req.query.download || '') === '1';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal membuat PDF profil divisi.' });
    }
  });

  app.get('/api/divisi-dokumen-profil/word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const bagian = parseBagianParam(req.query.bagian);
      const rec = getDivisiProfilDocs(db, jenjangId, tahun);
      const docxBuf = await generateDivisiProfilWordDocx(db, jenjangId, bagian, tahun);
      const kodeSafe = sanitizeFilenamePart(rec.jenjang_kode, 'DIVISI');
      const labelBagian =
        bagian === 'struktur'
          ? 'Struktur_Organisasi'
          : bagian === 'visimisi'
            ? 'Visi_Misi'
            : bagian === 'denah'
              ? 'Denah_Lokasi'
              : 'Profil_Lengkap_Organisasi_VisiMisi_Denah';
      const filename = `${labelBagian}_${kodeSafe}_${tahun}.docx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(docxBuf);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal membuat file Word profil divisi.' });
    }
  });

  // ==================== RKB LAMPIRAN NPHD (KHUSUS MADIN ULA & WUSTHA) ====================
  app.get('/api/rkb-nphd', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    try {
      const data = getOrInitRkbNphd(db, jenjangId, tahun, tahap);
      res.json(data);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal memuat RKB Lampiran NPHD.' });
    }
  });

  app.get('/api/rkb-nphd/pull-alokasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    if (!isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: 'RKB Lampiran NPHD hanya tersedia untuk Madin Ula dan Madin Wustha.' });
    }
    try {
      const data = pullRkbFromAlokasi(db, jenjangId, tahun, tahap);
      res.json(data);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal mengambil data alokasi anggaran.' });
    }
  });

  app.put('/api/rkb-nphd', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES, 'KEPALA_MADRASAH'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const tahap = b.tahap ? normalizeReportTahap(String(b.tahap)) : req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    if (!isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: 'RKB Lampiran NPHD hanya berlaku khusus untuk Madin Ula dan Madin Wustha.' });
    }
    try {
      const saved = saveRkbNphd(db, jenjangId, tahun, tahap, b);
      logAudit(
        db,
        actor.id,
        'SIMPAN_RKB_NPHD',
        'rkb_nphd',
        saved.id ?? null,
        `Menyimpan RKB NPHD ${saved.jenjang_kode} TA ${tahun} (${tahap}) Total Rp${saved.total_rkb}`,
        jenjangId
      );
      res.json({ ok: true, data: saved });
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menyimpan RKB Lampiran NPHD.' });
    }
  });

  app.post('/api/rkb-nphd/sync-alokasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_FINANCE_ROLES, 'KEPALA_MADRASAH'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const tahap = b.tahap ? normalizeReportTahap(String(b.tahap)) : req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    if (!isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: 'Sinkronisasi RKB NPHD hanya berlaku untuk Madin Ula dan Madin Wustha.' });
    }
    try {
      if (b && (b.items || b.sumber_dana)) {
        saveRkbNphd(db, jenjangId, tahun, tahap, b);
      }
      const result = syncRkbToAlokasiAndPagu(db, jenjangId, tahun, tahap);
      logAudit(
        db,
        actor.id,
        'SINKRON_RKB_ALOKASI',
        'alokasi_anggaran',
        null,
        `Sinkronisasi 8 Pos RKB NPHD ke Alokasi Anggaran & Sumber Dana (${result.rkb.jenjang_kode} TA ${tahun})`,
        jenjangId
      );
      res.json({ ok: true, ...result });
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menyinkronkan RKB ke Alokasi Anggaran.' });
    }
  });

  app.get('/api/rkb-nphd/excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    if (!isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: 'Download Excel RKB Lampiran NPHD hanya tersedia untuk Madin Ula dan Madin Wustha.' });
    }
    try {
      const data = getOrInitRkbNphd(db, jenjangId, tahun, tahap);
      const buf = await generateRkbNphdExcel(db, jenjangId, tahun, tahap);
      const kodeSafe = sanitizeFilenamePart(data.jenjang_kode, 'MADIN');
      const suffix = tahap === 'TAHUNAN' ? '' : `_${tahap}`;
      const filename = `RKB_Lampiran_NPHD_${kodeSafe}_${tahun}${suffix}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal membuat Excel RKB Lampiran NPHD.' });
    }
  });

  app.get('/api/transaksi/pengeluaran/excel-template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const { buffer, filename } = await buildPengeluaranExcelTemplate(db, jenjangId, tahun);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal membuat template Excel transaksi pengeluaran.' });
    }
  });

  app.post('/api/transaksi/pengeluaran/excel-import', async (req, res) => {
    const drainAndReject = () => {
      if (!req.is('application/json') && req.readable) {
        req.resume();
      }
    };

    const actor = requireAuth(req, res);
    if (!actor) {
      drainAndReject();
      return;
    }
    if (!requireRole(actor, [...WRITE_FINANCE_ROLES], res)) {
      drainAndReject();
      return;
    }
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) {
      drainAndReject();
      return;
    }

    const handleExcelBuffer = async (fileBuffer: Buffer) => {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(fileBuffer as any);

      const modeParam = String(req.query.mode ?? req.body?.mode ?? 'preview').toLowerCase();
      const mode = modeParam === 'commit' ? 'commit' : 'preview';
      const buatKwitansi = String(req.query.buatKwitansi ?? req.body?.buatKwitansi ?? '1') !== '0' && req.body?.buatKwitansi !== false;
      const buatNota = String(req.query.buatNota ?? req.body?.buatNota ?? '1') !== '0' && req.body?.buatNota !== false;
      const allowOverrun = String(req.query.allowOverrun ?? req.body?.allowOverrun ?? '0') === '1' || req.body?.allowOverrun === true;

      const result = importPengeluaranFromWorkbook(db, actor.id, jenjangId, tahun, wb, {
        mode,
        buatKwitansi,
        buatNota,
        allowOverrun,
      });

      if (mode === 'commit' && !result.ok) {
        return res.status(400).json({
          error: result.errors[0] || 'Terdapat kesalahan pada data Excel sehingga impor dibatalkan.',
          ...result,
        });
      }
      return res.json(result);
    };

    // Prefer JSON base64 payload when provided (avoids browser/proxy multipart stream aborts)
    if (req.is('application/json') || (req.body && typeof req.body.fileBase64 === 'string')) {
      try {
        const rawB64 = String(req.body?.fileBase64 || '').trim();
        const fileName = String(req.body?.fileName || 'import.xlsx').trim();
        if (!rawB64) {
          return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
        }
        if (fileName && !/\.xlsx$/i.test(fileName)) {
          return res.status(400).json({ error: 'Hanya file Excel (.xlsx) yang diizinkan untuk impor data.' });
        }
        const cleaned = rawB64.replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(cleaned, 'base64');
        if (buf.length === 0) {
          return res.status(400).json({ error: 'File Excel kosong atau rusak.' });
        }
        if (buf.length > 5 * 1024 * 1024) {
          return res.status(400).json({ error: 'Ukuran file Excel maksimal 5 MB.' });
        }
        return await handleExcelBuffer(buf);
      } catch (e: any) {
        return res.status(400).json({ error: e.message || 'Gagal membaca atau mengimpor file Excel.' });
      }
    }

    excelUpload.single('file')(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      }
      try {
        return await handleExcelBuffer(req.file.buffer);
      } catch (e: any) {
        return res.status(400).json({ error: e.message || 'Gagal membaca atau mengimpor file Excel.' });
      }
    });
  });

  app.post('/api/transaksi/honor-kolektif', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, [...WRITE_FINANCE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (b.tanggal && !assertStageMutationAllowed(db, jenjangId, tahun, String(b.tanggal), res, 'pembayaran honor kolektif')) {
      return;
    }
    const result = createHonorKolektif(db, actor.id, jenjangId, tahun, {
      bulan: Number(b.bulan),
      tanggal: String(b.tanggal || ''),
      metode_pembayaran: b.metode_pembayaran === 'TRANSFER' ? 'TRANSFER' : 'TUNAI',
      kategori_id: b.kategori_id ? Number(b.kategori_id) : null,
      alokasi_id: b.alokasi_id ? Number(b.alokasi_id) : null,
      nama_kegiatan: b.nama_kegiatan,
      uraian: b.uraian,
      jenis_pajak: b.jenis_pajak,
      tarif_pajak: b.tarif_pajak !== undefined ? Number(b.tarif_pajak) : undefined,
      buat_kwitansi_otomatis: b.buat_kwitansi_otomatis !== false,
      buat_nota_otomatis: b.buat_nota_otomatis !== false,
      konfirmasi_melebihi_alokasi: Boolean(b.konfirmasi_melebihi_alokasi),
      mode: b.mode === 'INDIVIDU' ? 'INDIVIDU' : 'KOLEKTIF',
      entries: Array.isArray(b.entries) ? b.entries : [],
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  });

  app.get('/api/preflight', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const tahap = req.query.tahap ? String(req.query.tahap) : undefined;
    const report = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, semester, tahap);
    return res.json(report);
  });

  app.patch('/api/preflight/quick-fix-profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const result = quickFixProfilFields(db, actor.id, jenjangId, req.body || {});
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.json(result);
  });

  app.patch('/api/preflight/quick-fix-siswa', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, [...WRITE_MASTER_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const result = quickFixSiswaIdentitas(db, actor.id, jenjangId, entries);
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  });

  app.post('/api/spj/reset-preview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const scopeRaw = String(b.scope || 'ACTIVE').trim().toUpperCase();
    if (scopeRaw !== 'ACTIVE' && scopeRaw !== 'ALL') {
      return res.status(400).json({ error: 'Cakupan lembaga tidak valid.' });
    }
    const scope = scopeRaw as SpjResetScope;
    const tahap = normalizeResetTahap(b.tahap);
    if (!tahap) {
      return res.status(400).json({ error: 'Periode tahap SPJ tidak valid.' });
    }
    const tahun = Number(b.tahun || getTahunFromReq(req));
    if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) {
      return res.status(400).json({ error: 'Tahun anggaran tidak valid.' });
    }
    const requestedJenjangId =
      scope === 'ACTIVE' ? (b.jenjang_id ? Number(b.jenjang_id) : resolveAuthorizedJenjangId(req, res, actor)) : null;
    if (scope === 'ACTIVE' && !requestedJenjangId) return;

    try {
      const jenjangIds = resolveResetJenjangIds(db, scope, requestedJenjangId || null);
      const includePagu = b.includePagu !== false;
      const includeInventaris = Boolean(b.includeInventaris);
      const resetCounters = Boolean(b.resetCounters);
      const preview = computeSpjResetPreview(db, STORAGE_DIR, {
        tahun,
        tahap,
        jenjangIds,
        includePagu,
        includeInventaris,
        resetCounters,
      });
      return res.json(preview);
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Gagal menghitung pratinjau hapus data SPJ.' });
    }
  });

  app.post('/api/spj/reset-data', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const b = req.body || {};

    const confirmText = String(b.confirmText || '').trim().toUpperCase();
    if (confirmText !== 'HAPUS') {
      return res.status(400).json({ error: 'Konfirmasi tidak sesuai. Ketik kata HAPUS untuk melanjutkan.' });
    }

    const password = typeof b.password === 'string' ? b.password : '';
    if (!password) {
      return res.status(400).json({ error: 'Kata sandi Super Admin Yayasan wajib diisi.' });
    }

    const userRow = db
      .prepare('SELECT id, password_hash, role, status FROM pengguna WHERE id = ?')
      .get(actor.id) as { id: number; password_hash: string; role: string; status: string } | undefined;
    if (!userRow || userRow.role !== 'SUPER_ADMIN_YAYASAN' || userRow.status !== 'AKTIF') {
      return res.status(403).json({ error: 'Akun tidak memiliki wewenang untuk menghapus data SPJ.' });
    }
    if (!bcrypt.compareSync(password, userRow.password_hash)) {
      return res.status(403).json({ error: 'Kata sandi Super Admin Yayasan salah. Tidak ada data yang dihapus.' });
    }

    const scopeRaw = String(b.scope || 'ACTIVE').trim().toUpperCase();
    if (scopeRaw !== 'ACTIVE' && scopeRaw !== 'ALL') {
      return res.status(400).json({ error: 'Cakupan lembaga tidak valid.' });
    }
    const scope = scopeRaw as SpjResetScope;
    const tahap = normalizeResetTahap(b.tahap);
    if (!tahap) {
      return res.status(400).json({ error: 'Periode tahap SPJ tidak valid.' });
    }
    const tahun = Number(b.tahun || getTahunFromReq(req));
    if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) {
      return res.status(400).json({ error: 'Tahun anggaran tidak valid.' });
    }
    const requestedJenjangId =
      scope === 'ACTIVE' ? (b.jenjang_id ? Number(b.jenjang_id) : resolveAuthorizedJenjangId(req, res, actor)) : null;
    if (scope === 'ACTIVE' && !requestedJenjangId) return;

    try {
      const jenjangIds = resolveResetJenjangIds(db, scope, requestedJenjangId || null);
      const includePagu = b.includePagu !== false;
      const includeInventaris = Boolean(b.includeInventaris);
      const resetCounters = Boolean(b.resetCounters);
      const result = await executeSpjReset(db, actor, STORAGE_DIR, {
        tahun,
        tahap,
        jenjangIds,
        includePagu,
        includeInventaris,
        resetCounters,
      });
      return res.json(result);
    } catch (e: any) {
      return res.status(500).json({ error: e?.message || 'Gagal menghapus data pelaporan SPJ.' });
    }
  });
}
