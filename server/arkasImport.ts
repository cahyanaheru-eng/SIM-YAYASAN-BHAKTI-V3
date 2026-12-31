import fs from 'fs';
import path from 'path';
import type express from 'express';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import multer from 'multer';
import {
  STORAGE_DIR,
  generateNextNumber,
  getDb,
  getTahunFromReq,
  logAudit,
  rebuildBukuKas,
  repairDatabaseCorrelation,
} from './db.ts';
import {
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import { terbilangRupiahLpj } from './lpjTemplate.ts';
import { isMadinUlaOrWustha } from './reportStage.ts';
import { getTahapLifecycleStatus, isTargetLockedInTahap1 } from './tahapLifecycle.ts';
import {
  REFERENSI_KEGIATAN_SNP_2026,
  REFERENSI_KOMPONEN_2026,
  REFERENSI_REKENING_ARKAS_2026,
  ensureArkasDefaultsForJenjang,
} from './arkas2026.ts';

export type ArkasDocType = 'RKAS' | 'BKU' | 'PAJAK';
export type ArkasImportSyncMode = 'UPSERT_SAFE' | 'INSERT_ONLY' | 'RECONCILE_ONLY';
export type ArkasRowAction = 'BARU' | 'PERBARUI' | 'DUPLIKAT' | 'DILEWATI';

export interface ArkasColumnMapping {
  // Common / RKAS
  kode_kegiatan_snp?: number | null;
  nama_kegiatan?: number | null;
  kode_rekening?: number | null;
  nama_rekening?: number | null;
  uraian?: number | null;
  volume?: number | null;
  satuan?: number | null;
  harga_satuan?: number | null;
  total_anggaran?: number | null;
  triwulan_1?: number | null;
  triwulan_2?: number | null;
  triwulan_3?: number | null;
  triwulan_4?: number | null;
  tahap_1?: number | null;
  tahap_2?: number | null;
  // BKU & Pajak
  tanggal?: number | null;
  nomor_bukti?: number | null;
  penerimaan?: number | null;
  pengeluaran?: number | null;
  saldo?: number | null;
  jenis_pajak?: number | null;
  ntpn?: number | null;
}

export interface ArkasParsedRow {
  rowKey: string;
  rowIndex: number;
  selected: boolean;
  action: ArkasRowAction;
  matchedId: number | null;
  status: 'VALID' | 'WARNING' | 'ERROR';
  messages: string[];
  // RKAS fields
  kode_kegiatan_snp?: string;
  nama_kegiatan?: string;
  kode_rekening?: string;
  nama_rekening?: string;
  uraian?: string;
  volume?: number;
  satuan?: string;
  harga_satuan?: number;
  total_anggaran?: number;
  kategori_id?: number | null;
  kode_kategori?: string;
  nama_kategori?: string;
  is_honor?: boolean;
  triwulan_1?: number;
  triwulan_2?: number;
  triwulan_3?: number;
  triwulan_4?: number;
  // BKU / Pajak fields
  tanggal?: string;
  nomor_bukti?: string;
  sub_jenis?: 'PENGELUARAN' | 'PENERIMAAN' | 'TARIK_TUNAI' | 'SETOR_TUNAI' | 'PENCAIRAN_INFO' | 'PAJAK_INFO' | 'PAJAK_SETOR';
  penerimaan?: number;
  pengeluaran?: number;
  saldo?: number;
  metode_pembayaran?: 'TUNAI' | 'TRANSFER';
  jenis_pajak?: string;
  ntpn?: string;
}

export interface ArkasImportPreviewResult {
  ok: boolean;
  sourceFormat: 'EXCEL' | 'PDF';
  fileName: string;
  fileSize: number;
  detectedDocType: ArkasDocType;
  selectedDocType: ArkasDocType;
  sheetOrPageCount: number;
  activeSheetName?: string;
  availableSheets?: string[];
  headerRowIndex?: number;
  headers: Array<{ index: number; label: string }>;
  columnMapping: ArkasColumnMapping;
  metadata: {
    namaSekolah?: string;
    npsn?: string;
    tahunAnggaran?: number;
    periodeLabel?: string;
    sumberDana?: string;
    nomorPengesahan?: string;
    isScannedPdf?: boolean;
  };
  summary: {
    totalRows: number;
    baruCount: number;
    perbaruiCount: number;
    duplikatCount: number;
    dilewatiCount: number;
    warningCount: number;
    errorCount: number;
    totalNominal: number;
    paguSaatIni: number;
    selisihPagu: number;
    honorTotal: number;
    honorPct: number;
    isHonorValid: boolean;
    existingRkasCount: number;
    existingTrxCount: number;
    onlyTahap2: boolean;
    totalPenerimaan?: number;
    totalPengeluaran?: number;
  };
  warnings: string[];
  rows: ArkasParsedRow[];
  categories: Array<{ id: number; kode_kategori: string; nama_kategori: string }>;
}

export interface ArkasImportCommitResult {
  ok: boolean;
  docType: ArkasDocType;
  syncMode: ArkasImportSyncMode;
  backupFile: string;
  backupLogId: number | null;
  inserted: number;
  updated: number;
  skipped: number;
  mutasiInserted: number;
  pajakUpdated: number;
  paguUpdated: boolean;
  warnings: string[];
  message: string;
}

const MADIN_NO_ARKAS_ERROR = 'Madin Ula dan Wustha tidak menggunakan ARKAS. Gunakan menu RKB Lampiran NPHD.';

const INDO_MONTHS: Record<string, string> = {
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', agt: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12',
};

const SNP_TO_KAT_MAP: Record<string, string> = {
  '02.01': '5.1.1',
  '01.01': '5.1.1',
  '05.02': '5.1.2',
  '03.02': '5.1.2',
  '03.03': '5.1.3',
  '02.03': '5.1.3',
  '08.04': '5.1.4',
  '04.04': '5.1.4',
  '06.05': '5.1.5',
  '05.05': '5.1.5',
  '04.06': '5.1.6',
  '06.06': '5.1.6',
  '06.07': '5.1.7',
  '07.07': '5.1.7',
  '05.08': '5.1.8',
  '08.08': '5.1.8',
  '05.09': '5.1.9',
  '07.12': '5.1.10',
  '07.05': '5.1.10',
};

function sanitizeText(val: unknown): string {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function excelCellText(val: any): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    const d = new Date(val.getTime() + 12 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) return excelCellText(val.result);
    if ('richText' in val && Array.isArray(val.richText)) {
      return sanitizeText(val.richText.map((x: any) => String(x?.text ?? '')).join(''));
    }
    if ('text' in val) return sanitizeText(val.text);
    if ('hyperlink' in val) return sanitizeText(val.hyperlink);
  }
  return sanitizeText(val);
}

export function parseIndoNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let s = sanitizeText(raw)
    .replace(/^rp\.?\s*/i, '')
    .replace(/\s+/g, '')
    .replace(/(?:,|\.)-+$/g, '')
    .replace(/^-+$/g, '0');
  if (!s || s === '-' || s === '—') return 0;

  // Handle parentheses negative like (1.200.000)
  let neg = false;
  if (/^\(.+\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  } else if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1);
  }

  // Indonesian format: 1.234.567,89 or 1.234.567
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    const num = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(num) ? (neg ? -num : num) : 0;
  }
  // US format: 1,234,567.89 or 1,234,567
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) {
    const num = Number(s.replace(/,/g, ''));
    return Number.isFinite(num) ? (neg ? -num : num) : 0;
  }
  // Comma decimal without thousands: 125,5
  if (/^\d+,\d{1,2}$/.test(s)) {
    const num = Number(s.replace(',', '.'));
    return Number.isFinite(num) ? (neg ? -num : num) : 0;
  }
  const clean = s.replace(/[^0-9.]/g, '');
  const parts = clean.split('.');
  let normalized = clean;
  if (parts.length > 2) {
    normalized = parts.join('');
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? (neg ? -num : num) : 0;
}

export function parseIndoDate(raw: unknown, fallbackTahun = 2026): { iso: string; valid: boolean } {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const d = new Date(raw.getTime() + 12 * 3600 * 1000);
    return { iso: d.toISOString().slice(0, 10), valid: true };
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const utcDays = Math.floor(raw - 25569);
    const dt = new Date(utcDays * 86400 * 1000 + 12 * 3600 * 1000);
    return { iso: dt.toISOString().slice(0, 10), valid: true };
  }
  const s = sanitizeText(raw);
  if (!s) return { iso: '', valid: false };

  // YYYY-MM-DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const yyyy = m[1];
    const mm = m[2].padStart(2, '0');
    const dd = m[3].padStart(2, '0');
    return isValidIsoDate(`${yyyy}-${mm}-${dd}`);
  }
  // DD-MM-YYYY or DD/MM/YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return isValidIsoDate(`${yyyy}-${mm}-${dd}`);
  }
  // "15 Desember 2026" or "15 Des 26"
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{2,4})$/);
  if (m) {
    const mm = INDO_MONTHS[m[2].toLowerCase()];
    if (mm) {
      const dd = m[1].padStart(2, '0');
      const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
      return isValidIsoDate(`${yyyy}-${mm}-${dd}`);
    }
  }
  // "15 Des" without year
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)$/);
  if (m) {
    const mm = INDO_MONTHS[m[2].toLowerCase()];
    if (mm) {
      return isValidIsoDate(`${fallbackTahun}-${mm}-${m[1].padStart(2, '0')}`);
    }
  }
  return { iso: '', valid: false };
}

function isValidIsoDate(iso: string): { iso: string; valid: boolean } {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { iso: '', valid: false };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return { iso: '', valid: false };
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return { iso: '', valid: false };
  }
  return { iso, valid: true };
}

function normKey(s: string): string {
  return sanitizeText(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSkipSummaryRow(text: string): boolean {
  const low = sanitizeText(text).toLowerCase();
  if (!low) return true;
  if (/^(total|jumlah|sub\s*total|subtotal|saldo\s+awal|saldo\s+akhir|jumlah\s+penerimaan|jumlah\s+pengeluaran|sisa\s+saldo|grand\s+total|pindahan|jumlah\s+dipindahkan)\b/.test(low)) {
    return true;
  }
  if (/^(mengetahui|kepala\s|ketua\s|bendahara\s|nip\.|halaman\s+\d|dicetak\s|page\s+\d|kertas\s+kerja|bku\s+bulan|no\.?\s*kode|kode\s+kegiatan|kode\s+rekening)/.test(low)) {
    return true;
  }
  if (/^(a|b|c|d|e|i|ii|iii|iv|v)\.\s*(penerimaan|pengeluaran|standar|pengembangan|belanja|sumber)/.test(low)) {
    return true;
  }
  return false;
}

function isLikelyHonor(kodeSnp: string, kodeRekening: string, text: string, kodeKategori?: string): boolean {
  const t = sanitizeText(text).toLowerCase();
  if (kodeKategori === '5.1.10') return true;
  if (kodeRekening.startsWith('5.1.02.02.01.0013')) return true;
  if (kodeSnp.startsWith('07.12')) return true;
  if (/\b(honor|honorarium|jasa\s+tenaga\s+pendidikan|jasa\s+tutor|insentif\s+tutor|gaji\s+guru|gaji\s+tutor)\b/.test(t)) {
    return true;
  }
  return false;
}

function resolveCategoryForRow(
  categories: Array<{ id: number; kode_kategori: string; nama_kategori: string }>,
  kodeSnp: string,
  kodeRekening: string,
  text: string
): { id: number | null; kode_kategori: string; nama_kategori: string } {
  const byKode = new Map(categories.map((c) => [c.kode_kategori, c]));
  const snpPrefix = kodeSnp.slice(0, 5);
  const mappedKode = SNP_TO_KAT_MAP[snpPrefix];
  if (mappedKode && byKode.has(mappedKode)) {
    const c = byKode.get(mappedKode)!;
    return { id: c.id, kode_kategori: c.kode_kategori, nama_kategori: c.nama_kategori };
  }

  const low = `${text} ${kodeRekening}`.toLowerCase();
  const pick = (k: string) => {
    const found = byKode.get(k);
    return found ? { id: found.id, kode_kategori: found.kode_kategori, nama_kategori: found.nama_kategori } : null;
  };
  if (isLikelyHonor(kodeSnp, kodeRekening, text)) return pick('5.1.10') || fallbackCat(categories);
  if (/\b(listrik|pln|air|pdam|internet|wifi|indihome|telepon|daya|jasa\s+kawat|5\.1\.02\.02\.01\.0061)\b/.test(low)) return pick('5.1.7') || fallbackCat(categories);
  if (/\b(perpustakaan|buku|modul|kitab|bacaan|pustaka|5\.1\.02\.01\.01\.0053|5\.2\.05\.01)\b/.test(low)) return pick('5.1.2') || fallbackCat(categories);
  if (/\b(ppdb|pendaftaran|warga\s+belajar\s+baru|siswa\s+baru|spmb|seleksi\s+masuk)\b/.test(low)) return pick('5.1.1') || fallbackCat(categories);
  if (/\b(anbk|asesmen|ujian|evaluasi|soal|try\s*out|rapor|uji\s+kesetaraan|proktor|5\.1\.02\.01\.01\.0026)\b/.test(low)) return pick('5.1.4') || fallbackCat(categories);
  if (/\b(pemeliharaan|perawatan|perbaikan|rehab|cat|pengecatan|sanitasi|meja|kursi|bangunan|5\.1\.02\.03)\b/.test(low)) return pick('5.1.8') || fallbackCat(categories);
  if (/\b(komputer|laptop|proyektor|printer|scanner|multimedia|tik|5\.2\.02\.10)\b/.test(low)) return pick('5.1.9') || fallbackCat(categories);
  if (/\b(workshop|pelatihan|diklat|seminar|bimtek|kkg|mgmp|profesi|kompetensi|peningkatan\s+mutu)\b/.test(low)) return pick('5.1.6') || fallbackCat(categories);
  if (/\b(atk|kertas|tinta|spidol|administrasi|dapodik|arkas|materai|pelaporan|spj|konsumsi|rapat|kantor)\b/.test(low)) return pick('5.1.5') || fallbackCat(categories);
  if (/\b(tutorial|pembelajaran|praktik|vokasi|ekstrakurikuler|keterampilan|bahan\s+ajar|kewirausahaan)\b/.test(low)) return pick('5.1.3') || fallbackCat(categories);
  return pick('5.1.5') || fallbackCat(categories);
}

function fallbackCat(categories: Array<{ id: number; kode_kategori: string; nama_kategori: string }>) {
  const first = categories[0];
  return first
    ? { id: first.id, kode_kategori: first.kode_kategori, nama_kategori: first.nama_kategori }
    : { id: null, kode_kategori: '', nama_kategori: '' };
}

function normalizeJenisPajak(text: string): string {
  const low = sanitizeText(text).toLowerCase();
  if (/ppn/.test(low)) return 'PPN';
  if (/pph\s*(ps\.?|pasal)?\s*21/.test(low)) return 'PPH_21';
  if (/pph\s*(ps\.?|pasal)?\s*22/.test(low)) return 'PPH_22';
  if (/pph\s*(ps\.?|pasal)?\s*23/.test(low)) return 'PPH_23';
  if (/pph\s*(ps\.?|pasal)?\s*4|final/.test(low)) return 'PPH_FINAL';
  return 'PPN';
}

function detectDocumentTypeFromText(sampleText: string): ArkasDocType {
  const low = sampleText.toLowerCase();
  const taxScore =
    (/buku\s+pembantu\s+pajak/.test(low) ? 5 : 0) +
    (/ntpn|kode\s+billing/.test(low) ? 3 : 0) +
    (/pungut/.test(low) && /setor/.test(low) ? 3 : 0);
  const bkuScore =
    (/buku\s+kas\s+umum|\bbku\b/.test(low) ? 5 : 0) +
    (/penerimaan/.test(low) && /pengeluaran/.test(low) && /saldo/.test(low) ? 4 : 0) +
    (/no\.?\s*bukti|\bbpu\b|\bbnu\b|\bbkm\b|\bbkk\b/.test(low) ? 2 : 0) +
    (/penatausahaan/.test(low) ? 2 : 0);
  const rkasScore =
    (/kertas\s+kerja|\brkas\b/.test(low) ? 5 : 0) +
    (/rincian\s+anggaran|rencana\s+kegiatan/.test(low) ? 4 : 0) +
    (/kode\s+rekening/.test(low) && (/volume/.test(low) || /harga\s+satuan|tarif/.test(low)) ? 4 : 0) +
    (/triwulan|tahap\s*1|tahap\s*2/.test(low) ? 2 : 0);

  if (taxScore >= bkuScore && taxScore >= rkasScore && taxScore >= 3) return 'PAJAK';
  if (bkuScore > rkasScore && bkuScore >= 3) return 'BKU';
  return 'RKAS';
}

function extractMetadataFromLines(lines: string[], defaultTahun: number) {
  const joined = lines.slice(0, 40).join('\n');
  const meta: ArkasImportPreviewResult['metadata'] = {};
  const npsnMatch = joined.match(/\bnpsn\s*[:\-]?\s*([A-Z0-9]{8})\b/i);
  if (npsnMatch) meta.npsn = npsnMatch[1].toUpperCase();
  const namaMatch = joined.match(/nama\s+(?:sekolah|lembaga|satuan\s+pendidikan|pkbm)\s*[:\-]?\s*([^\n]{3,80})/i);
  if (namaMatch) meta.namaSekolah = sanitizeText(namaMatch[1]).replace(/\s+(npsn|kecamatan|kabupaten).*$/i, '').trim();
  const tahunMatch = joined.match(/(?:tahun\s+anggaran|ta\.?|periode)\s*[:\-]?\s*(202\d)\b/i) || joined.match(/\b(202[4-9])\b/);
  meta.tahunAnggaran = tahunMatch ? Number(tahunMatch[1]) : defaultTahun;
  const bulanMatch = joined.match(/bulan\s*[:\-]?\s*([A-Za-z]+\s+202\d)/i);
  if (bulanMatch) meta.periodeLabel = sanitizeText(bulanMatch[1]);
  else if (/tahap\s*(ii|2)\b/i.test(joined)) meta.periodeLabel = `Tahap II ${meta.tahunAnggaran}`;
  else if (/tahap\s*(i|1)\b/i.test(joined)) meta.periodeLabel = `Tahap I ${meta.tahunAnggaran}`;
  const sumberMatch = joined.match(/sumber\s+dana\s*[:\-]?\s*([^\n]{3,60})/i);
  if (sumberMatch) meta.sumberDana = sanitizeText(sumberMatch[1]);
  const skMatch = joined.match(/nomor\s+(?:pengesahan|sk)\s*[:\-]?\s*([A-Z0-9/.\-]{4,50})/i);
  if (skMatch) meta.nomorPengesahan = sanitizeText(skMatch[1]);
  return meta;
}

const HEADER_ALIASES: Record<keyof ArkasColumnMapping, string[]> = {
  kode_kegiatan_snp: ['kodekegiatan', 'kodekeg', 'kodesnp', 'snp', 'kegiatanid', 'kdgiat'],
  nama_kegiatan: ['namakegiatan', 'kegiatan', 'programkegiatan', 'subkegiatan', 'komponen'],
  kode_rekening: ['koderekening', 'koderek', 'kdrek', 'rekening', 'akun', 'kodeakun'],
  nama_rekening: ['namarekening', 'namarek', 'uraianrekening', 'jenisbelanja'],
  uraian: ['uraian', 'uraianbelanja', 'uraiankegiatan', 'rincian', 'namabarang', 'deskripsibelanja', 'keterangan'],
  volume: ['volume', 'vol', 'qty', 'jumlahunit', 'kuantitas'],
  satuan: ['satuan', 'sat', 'unit'],
  harga_satuan: ['hargasatuan', 'harga', 'tarif', 'satuanharga', 'biayasatuan'],
  total_anggaran: ['jumlah', 'total', 'totalanggaran', 'pagu', 'anggaran', 'jumlahanggaran', 'nilaitotal', 'nominal'],
  triwulan_1: ['triwulan1', 'tw1', 'twi', 'triwulani'],
  triwulan_2: ['triwulan2', 'tw2', 'twii', 'triwulanii'],
  triwulan_3: ['triwulan3', 'tw3', 'twiii', 'triwulaniii'],
  triwulan_4: ['triwulan4', 'tw4', 'twiv', 'triwulaniv'],
  tahap_1: ['tahap1', 'tahapi', 'thp1', 'semester1'],
  tahap_2: ['tahap2', 'tahapii', 'thp2', 'semester2'],
  tanggal: ['tanggal', 'tgl', 'date'],
  nomor_bukti: ['nobukti', 'nomorbukti', 'nobpu', 'nobku', 'kodetransaksi', 'bukti', 'no'],
  penerimaan: ['penerimaan', 'debet', 'debit', 'masuk', 'pemasukan', 'pungut', 'terima'],
  pengeluaran: ['pengeluaran', 'kredit', 'keluar', 'belanja', 'setor'],
  saldo: ['saldo', 'saldokas', 'sisasaldo'],
  jenis_pajak: ['jenispajak', 'pajak', 'jenis'],
  ntpn: ['ntpn', 'nobuktisetor', 'kodebilling', 'billing', 'buktisetor'],
};

function detectColumnMapping(headers: string[], docType: ArkasDocType): ArkasColumnMapping {
  const mapping: ArkasColumnMapping = {};
  const usedCols = new Set<number>();

  const scoreMatch = (headerRaw: string, field: keyof ArkasColumnMapping): number => {
    const h = normKey(headerRaw);
    if (!h) return 0;
    const aliases = HEADER_ALIASES[field];
    if (aliases.includes(h)) return 100;
    for (const a of aliases) {
      if (h.length >= 3 && a.length >= 3 && h.includes(a)) return 70;
    }
    return 0;
  };

  const fieldsOrder: Array<keyof ArkasColumnMapping> =
    docType === 'RKAS'
      ? [
          'kode_kegiatan_snp',
          'kode_rekening',
          'uraian',
          'nama_kegiatan',
          'nama_rekening',
          'volume',
          'satuan',
          'harga_satuan',
          'total_anggaran',
          'triwulan_1',
          'triwulan_2',
          'triwulan_3',
          'triwulan_4',
          'tahap_1',
          'tahap_2',
        ]
      : docType === 'PAJAK'
        ? ['tanggal', 'nomor_bukti', 'jenis_pajak', 'uraian', 'penerimaan', 'pengeluaran', 'ntpn', 'saldo']
        : ['tanggal', 'nomor_bukti', 'kode_kegiatan_snp', 'kode_rekening', 'uraian', 'penerimaan', 'pengeluaran', 'saldo'];

  for (const field of fieldsOrder) {
    let bestCol: number | null = null;
    let bestScore = 0;
    for (let i = 0; i < headers.length; i++) {
      if (usedCols.has(i)) continue;
      // Don't map generic "no" column to nomor_bukti if there's an explicit "no bukti" column
      if (field === 'nomor_bukti' && normKey(headers[i]) === 'no') {
        const hasBetter = headers.some((hh, idx) => !usedCols.has(idx) && idx !== i && /bukti|bpu|bnu/.test(normKey(hh)));
        if (hasBetter) continue;
      }
      const sc = scoreMatch(headers[i], field);
      if (sc > bestScore) {
        bestScore = sc;
        bestCol = i;
      }
    }
    if (bestCol !== null && bestScore >= 60) {
      mapping[field] = bestCol;
      usedCols.add(bestCol);
    }
  }
  return mapping;
}

function getPreferredSheet(wb: ExcelJS.Workbook, requestedSheet?: string): ExcelJS.Worksheet {
  if (requestedSheet) {
    const exact = wb.worksheets.find((ws) => ws.name === requestedSheet);
    if (exact) return exact;
  }
  const scored = wb.worksheets.map((ws) => {
    const nameLow = ws.name.toLowerCase();
    let score = ws.rowCount;
    if (/petunjuk|referensi|panduan|info|kode/.test(nameLow)) score -= 10000;
    if (/kertas|rkas|bku|pajak|data|impor|anggaran/.test(nameLow)) score += 500;
    return { ws, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.ws || wb.worksheets[0];
}

function extractExcelGrid(ws: ExcelJS.Worksheet): { rows: any[][]; maxCols: number } {
  const rows: any[][] = [];
  let maxCols = 0;
  const maxR = Math.min(ws.rowCount || 0, 2500);
  for (let r = 1; r <= maxR; r++) {
    const row = ws.getRow(r);
    const vals: any[] = [];
    const colCount = Math.min(Math.max(row.cellCount || 0, 12), 40);
    for (let c = 1; c <= colCount; c++) {
      vals.push(row.getCell(c).value);
    }
    if (vals.some((v) => excelCellText(v) !== '')) {
      maxCols = Math.max(maxCols, colCount);
    }
    rows.push(vals);
  }
  return { rows, maxCols };
}

function findBestHeaderRow(grid: any[][], maxScan = 25): { headerRowIdx: number; headers: string[] } {
  const allKeywords = [
    'kode', 'kegiatan', 'rekening', 'uraian', 'volume', 'satuan', 'harga', 'jumlah', 'total',
    'tanggal', 'tgl', 'bukti', 'penerimaan', 'pengeluaran', 'debet', 'kredit', 'saldo', 'pajak', 'ntpn',
  ];
  let bestIdx = 0;
  let bestScore = -1;
  const limit = Math.min(grid.length, maxScan);
  for (let i = 0; i < limit; i++) {
    const texts = grid[i].map((v) => excelCellText(v));
    const uniqueNonEmpty = [...new Set(texts.filter(Boolean))];
    // Merged title/instruction banners repeat the same string across columns — skip them!
    if (uniqueNonEmpty.length < 3) continue;
    let sc = 0;
    for (const t of uniqueNonEmpty) {
      const low = t.toLowerCase();
      // Real column headers are short labels, not long instruction sentences
      if (t.length > 48) {
        sc -= 10;
        continue;
      }
      for (const kw of allKeywords) {
        if (low.includes(kw)) {
          sc += 10;
          break;
        }
      }
      if (/^\d[\d.,]+$/.test(t)) sc -= 15; // data row penalty
    }
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }
  const headers = (grid[bestIdx] || []).map((v, idx) => excelCellText(v) || `Kolom ${idx + 1}`);
  return { headerRowIdx: bestIdx, headers };
}

async function parsePdfToVisualLines(buffer: Buffer): Promise<{
  pageCount: number;
  linesByPage: Array<Array<{ y: number; text: string; cells: Array<{ x: number; text: string }> }>>;
  flatLines: string[];
}> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const pageCount = doc.numPages || 0;
  const linesByPage: Array<Array<{ y: number; text: string; cells: Array<{ x: number; text: string }> }>> = [];
  const flatLines: string[] = [];

  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rawItems: Array<{ x: number; y: number; str: string }> = [];
    for (const item of tc.items || []) {
      const str = sanitizeText(item?.str);
      if (!str) continue;
      const tr = item.transform || [1, 0, 0, 1, 0, 0];
      rawItems.push({ x: Number(tr[4] || 0), y: Number(tr[5] || 0), str });
    }
    // Group by Y descending (PDF Y grows upward)
    rawItems.sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));
    const grouped: Array<{ y: number; cells: Array<{ x: number; text: string }> }> = [];
    for (const it of rawItems) {
      let bucket = grouped.find((g) => Math.abs(g.y - it.y) <= 3.5);
      if (!bucket) {
        bucket = { y: it.y, cells: [] };
        grouped.push(bucket);
      }
      bucket.cells.push({ x: it.x, text: it.str });
    }
    // Sort cells inside each row left-to-right and merge tightly adjacent tokens
    const pageLines = grouped.map((g) => {
      g.cells.sort((a, b) => a.x - b.x);
      const merged: Array<{ x: number; text: string; endX: number }> = [];
      for (const c of g.cells) {
        const last = merged[merged.length - 1];
        if (last && c.x - last.endX < 5) {
          last.text = `${last.text} ${c.text}`.trim();
          last.endX = c.x + Math.max(8, c.text.length * 4.2);
        } else {
          merged.push({ x: c.x, text: c.text, endX: c.x + Math.max(8, c.text.length * 4.2) });
        }
      }
      const lineText = merged.map((m) => m.text).join(' ').replace(/\s+/g, ' ').trim();
      flatLines.push(lineText);
      return { y: g.y, text: lineText, cells: merged.map((m) => ({ x: m.x, text: m.text })) };
    });
    linesByPage.push(pageLines);
  }
  await doc.destroy?.();
  return { pageCount, linesByPage, flatLines };
}

function extractRkasRowsFromPdfLines(
  lines: string[],
  defaultTahun: number,
  defaultSumberDana: string
): Array<{
  kode_kegiatan_snp: string;
  nama_kegiatan: string;
  kode_rekening: string;
  nama_rekening: string;
  uraian: string;
  volume: number;
  satuan: string;
  harga_satuan: number;
  total_anggaran: number;
  triwulan_1: number;
  triwulan_2: number;
  triwulan_3: number;
  triwulan_4: number;
}> {
  const out: Array<any> = [];
  let currentSnp = '06.05.01';
  let currentKegiatan = 'Pelaksanaan Kegiatan Satuan Pendidikan';
  let currentRekening = '5.1.02.01.01.0024';
  let currentNamaRek = 'Belanja Barang dan Jasa Operasional';

  const reSnp = /\b(\d{2}\.\d{2}(?:\.\d{2})?)\b/;
  const reRek = /\b(5\.[12](?:\.\d{2}){4,5})\b/;
  const reMoney = /(?:Rp\.?\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)/g;

  for (const rawLine of lines) {
    const line = sanitizeText(rawLine);
    if (!line || isSkipSummaryRow(line)) continue;

    // Detect SNP Activity Header line
    const snpMatch = line.match(reSnp);
    if (snpMatch && !reRek.test(line)) {
      const candidateCode = snpMatch[1];
      const afterCode = sanitizeText(line.slice((snpMatch.index || 0) + candidateCode.length).replace(/^[\s\-:]+/, ''));
      // Exclude date-like patterns
      if (!/^\d{2}\.\d{2}\.20/.test(candidateCode) && afterCode.length >= 4 && !/^\d+$/.test(afterCode)) {
        const monies = [...line.matchAll(reMoney)];
        currentSnp = candidateCode.length === 5 ? `${candidateCode}.01` : candidateCode;
        // Strip trailing amounts from activity title
        const cleanedTitle = monies.length > 0 ? sanitizeText(afterCode.slice(0, afterCode.indexOf(monies[0][0]))) : afterCode;
        if (cleanedTitle.length >= 3) currentKegiatan = cleanedTitle;
        continue;
      }
    }

    // Detect Rekening line
    const rekMatch = line.match(reRek);
    let workingLine = line;
    if (rekMatch) {
      currentRekening = rekMatch[1];
      const matchedRef = REFERENSI_REKENING_ARKAS_2026.find((r) => r.kode === currentRekening);
      if (matchedRef) currentNamaRek = matchedRef.nama;
      workingLine = sanitizeText(line.replace(rekMatch[0], ' '));
      // If line only has code + rekening name + subtotal without qty/unit, update nama_rekening and skip
      const hasQtyUnit = /\b(\d+(?:[.,]\d+)?)\s+(bulan|bln|paket|pkt|unit|buah|bh|rim|kotak|box|set|orang|org|ob|oj|ok|lembar|lbr|eks|ruang|tahun|thn|peserta|siswa|kali|ls|kegiatan|keg|hari)\b/i.test(workingLine);
      if (!hasQtyUnit) {
        const nm = workingLine.replace(/(?:Rp\.?\s*)?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?/g, '').replace(/\b\d{2}\.\d{2}(?:\.\d{2})?\b/g, '').trim();
        if (nm.length >= 4) currentNamaRek = nm;
        continue;
      }
    }

    // Detail line with monetary amounts
    const moneyMatches = [...workingLine.matchAll(reMoney)];
    if (moneyMatches.length === 0) continue;
    const nums = moneyMatches.map((m) => parseIndoNumber(m[1])).filter((n) => n >= 1000);
    if (nums.length === 0) continue;

    // Detect volume + satuan
    let volume = 1;
    let satuan = 'Paket';
    const qtyMatch = workingLine.match(/\b(\d+(?:[.,]\d+)?)\s+(bulan|bln|paket|pkt|unit|buah|bh|rim|kotak|box|set|orang|org|ob|oj|ok|lembar|lbr|eks|ruang|tahun|thn|peserta|siswa|kali|ls|kegiatan|keg|hari)\b/i);
    if (qtyMatch) {
      volume = Math.max(0.01, parseIndoNumber(qtyMatch[1]));
      satuan = qtyMatch[2].charAt(0).toUpperCase() + qtyMatch[2].slice(1).toLowerCase();
    }

    let hargaSatuan = nums[0];
    let totalAnggaran = nums.length >= 2 ? nums[1] : nums[0];
    // Handle case where table has [harga, total, tw1, tw2, tw3, tw4] or [total, harga]
    if (nums.length >= 2) {
      const expected = Math.round(volume * nums[0]);
      if (Math.abs(expected - nums[1]) <= Math.max(100, nums[1] * 0.02)) {
        hargaSatuan = nums[0];
        totalAnggaran = nums[1];
      } else {
        // Pick largest as total
        const maxNum = Math.max(...nums);
        totalAnggaran = maxNum;
        hargaSatuan = volume > 0 ? Math.round(totalAnggaran / volume) : totalAnggaran;
      }
    } else {
      totalAnggaran = nums[0];
      hargaSatuan = volume > 0 ? Math.round(totalAnggaran / volume) : totalAnggaran;
    }

    // Extract description before qty or first money token
    let descEnd = workingLine.length;
    if (qtyMatch && qtyMatch.index !== undefined && qtyMatch.index > 3) {
      descEnd = Math.min(descEnd, qtyMatch.index);
    }
    const firstMoneyIdx = workingLine.indexOf(moneyMatches[0][0]);
    if (firstMoneyIdx > 3) descEnd = Math.min(descEnd, firstMoneyIdx);
    const uraian = sanitizeText(
      workingLine
        .slice(0, descEnd)
        .replace(/^\d{1,3}[.)]?\s+/, '')
        .replace(reSnp, '')
        .replace(/^[\s\-:]+/, '')
    );
    if (uraian.length < 4 || isSkipSummaryRow(uraian)) continue;

    // Detect if trailing numbers match quarterly/stage split
    let tw1 = 0, tw2 = 0, tw3 = 0, tw4 = 0;
    if (nums.length >= 6) {
      const maybeTw = nums.slice(-4);
      const sumTw = maybeTw.reduce((a, b) => a + b, 0);
      if (Math.abs(sumTw - totalAnggaran) <= 500) {
        [tw1, tw2, tw3, tw4] = maybeTw;
      }
    }
    if (tw1 + tw2 + tw3 + tw4 === 0) {
      tw1 = Math.round(totalAnggaran / 4);
      tw2 = Math.round(totalAnggaran / 4);
      tw3 = Math.round(totalAnggaran / 4);
      tw4 = Math.max(0, totalAnggaran - tw1 - tw2 - tw3);
    }

    out.push({
      kode_kegiatan_snp: currentSnp,
      nama_kegiatan: currentKegiatan,
      kode_rekening: currentRekening,
      nama_rekening: currentNamaRek,
      uraian,
      volume,
      satuan,
      harga_satuan: hargaSatuan,
      total_anggaran: totalAnggaran,
      triwulan_1: tw1,
      triwulan_2: tw2,
      triwulan_3: tw3,
      triwulan_4: tw4,
      _tahun: defaultTahun,
      _sumberDana: defaultSumberDana,
    });
  }
  return out;
}

function extractBkuRowsFromPdfLines(lines: string[], defaultTahun: number) {
  const out: Array<{
    tanggal: string;
    nomor_bukti: string;
    kode_kegiatan_snp: string;
    kode_rekening: string;
    uraian: string;
    penerimaan: number;
    pengeluaran: number;
    saldo: number;
  }> = [];

  const reDate = /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})\b/;
  const reDateIndo = /\b(\d{1,2}\s+(?:jan|feb|mar|apr|mei|jun|jul|agu|agt|sep|sept|okt|nov|des)[a-z]*\s+\d{4})\b/i;
  const reMoney = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)/g;
  const reBukti = /\b((?:BPU|BNU|BKM|BKK|KWT|TRX|SPJ|MTS|NTPN)[A-Z0-9/.\-]*\d)\b/i;

  for (const rawLine of lines) {
    const line = sanitizeText(rawLine);
    if (!line || isSkipSummaryRow(line)) continue;

    const dm = line.match(reDate) || line.match(reDateIndo);
    if (!dm) continue;
    const parsedDate = parseIndoDate(dm[1], defaultTahun);
    if (!parsedDate.valid) continue;

    const monies = [...line.matchAll(reMoney)];
    if (monies.length === 0) continue;

    const bm = line.match(reBukti);
    const nomorBukti = bm ? bm[1].toUpperCase() : '';
    const snpM = line.match(/\b(\d{2}\.\d{2}(?:\.\d{2})?)\b/);
    const rekM = line.match(/\b(5\.[12](?:\.\d{2}){4,5})\b/);

    const firstMoneyIdx = line.indexOf(monies[0][0]);
    let desc = line.slice((dm.index || 0) + dm[0].length, firstMoneyIdx > 0 ? firstMoneyIdx : line.length);
    if (nomorBukti) desc = desc.replace(bm![0], '');
    if (snpM) desc = desc.replace(snpM[0], '');
    if (rekM) desc = desc.replace(rekM[0], '');
    desc = sanitizeText(desc);
    if (desc.length < 3 || isSkipSummaryRow(desc)) continue;

    const nums = monies.map((m) => parseIndoNumber(m[1]));
    let penerimaan = 0;
    let pengeluaran = 0;
    let saldo = 0;
    const low = desc.toLowerCase();
    const isIncoming = /\b(terima|penerimaan|pencairan|salur|bunga\s+bank|jasa\s+giro|saldo\s+bank|pungut\s+ppn|pungut\s+pph)\b/.test(low) && !/\b(setor\s+ppn|setor\s+pph|pembayaran|belanja|beli|bayar)\b/.test(low);

    if (nums.length >= 3) {
      penerimaan = nums[nums.length - 3];
      pengeluaran = nums[nums.length - 2];
      saldo = nums[nums.length - 1];
    } else if (nums.length === 2) {
      saldo = nums[1];
      if (isIncoming) penerimaan = nums[0];
      else pengeluaran = nums[0];
    } else {
      if (isIncoming) penerimaan = nums[0];
      else pengeluaran = nums[0];
    }

    if (penerimaan === 0 && pengeluaran === 0) continue;

    out.push({
      tanggal: parsedDate.iso,
      nomor_bukti: nomorBukti,
      kode_kegiatan_snp: snpM ? snpM[1] : '',
      kode_rekening: rekM ? rekM[1] : '',
      uraian: desc,
      penerimaan,
      pengeluaran,
      saldo,
    });
  }
  return out;
}

function extractPajakRowsFromPdfLines(lines: string[], defaultTahun: number) {
  const out: Array<{
    tanggal: string;
    nomor_bukti: string;
    uraian: string;
    jenis_pajak: string;
    penerimaan: number;
    pengeluaran: number;
    ntpn: string;
  }> = [];
  const reDate = /\b(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})\b/;
  const reMoney = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)/g;
  const reNtpn = /\b([A-Z0-9]{12,18})\b/;

  for (const rawLine of lines) {
    const line = sanitizeText(rawLine);
    if (!line || isSkipSummaryRow(line)) continue;
    const dm = line.match(reDate);
    if (!dm) continue;
    const parsedDate = parseIndoDate(dm[1], defaultTahun);
    if (!parsedDate.valid) continue;
    if (!/(ppn|pph|pajak|ntpn|setor|pungut)/i.test(line)) continue;

    const monies = [...line.matchAll(reMoney)];
    if (monies.length === 0) continue;
    const nums = monies.map((m) => parseIndoNumber(m[1])).filter((n) => n > 0);
    if (nums.length === 0) continue;

    const ntpnMatch = line.match(/\bNTPN\s*[:\-]?\s*([A-Z0-9\-]{8,22})\b/i) || line.match(reNtpn);
    const isSetor = /\bsetor\b/i.test(line);
    const amount = nums[0];

    out.push({
      tanggal: parsedDate.iso,
      nomor_bukti: '',
      uraian: sanitizeText(line.slice((dm.index || 0) + dm[0].length, line.indexOf(monies[0][0]))),
      jenis_pajak: normalizeJenisPajak(line),
      penerimaan: isSetor ? 0 : amount,
      pengeluaran: isSetor ? amount : 0,
      ntpn: ntpnMatch ? ntpnMatch[1] : '',
    });
  }
  return out;
}

function classifyBkuSubJenis(uraian: string, penerimaan: number, pengeluaran: number): ArkasParsedRow['sub_jenis'] {
  const low = uraian.toLowerCase();
  if (/\b(tarik\s+tunai|penarikan\s+tunai|ambil\s+tunai|pergeseran\s+uang\s+ke\s+kas)\b/.test(low)) return 'TARIK_TUNAI';
  if (/\b(setor\s+tunai|penyetoran\s+tunai|setor\s+ke\s+bank|pergeseran\s+uang\s+ke\s+bank)\b/.test(low)) return 'SETOR_TUNAI';
  if (/\b(terima|pungut|potong)\s+(ppn|pph|pajak)\b/.test(low)) return 'PAJAK_INFO';
  if (/\bsetor\s+(ppn|pph|pajak)\b/.test(low)) return 'PAJAK_SETOR';
  if (penerimaan > 0 && /\b(bop|bos|bosp|pencairan|penyaluran|salur|dana\s+tahap)\b/.test(low)) return 'PENCAIRAN_INFO';
  return penerimaan > 0 && pengeluaran === 0 ? 'PENERIMAAN' : 'PENGELUARAN';
}

function buildPreviewWithDbMatching(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  raw: {
    sourceFormat: 'EXCEL' | 'PDF';
    fileName: string;
    fileSize: number;
    selectedDocType: ArkasDocType;
    detectedDocType: ArkasDocType;
    sheetOrPageCount: number;
    activeSheetName?: string;
    availableSheets?: string[];
    headerRowIndex?: number;
    headers: Array<{ index: number; label: string }>;
    columnMapping: ArkasColumnMapping;
    metadata: ArkasImportPreviewResult['metadata'];
    warnings: string[];
    rkasItems: Array<any>;
    bkuItems: Array<any>;
    pajakItems: Array<any>;
  }
): ArkasImportPreviewResult {
  const categories = db
    .prepare('SELECT id, kode_kategori, nama_kategori FROM kategori_belanja WHERE aktif = 1 ORDER BY kode_kategori ASC')
    .all() as Array<{ id: number; kode_kategori: string; nama_kategori: string }>;

  const paguSaatIni = (
    db.prepare('SELECT COALESCE(SUM(pagu), 0) as t FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
  ).t;

  const existingKk = db
    .prepare('SELECT id, kode_kegiatan_snp, kode_rekening, uraian_belanja, total_anggaran, alokasi_id FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as Array<{ id: number; kode_kegiatan_snp: string; kode_rekening: string; uraian_belanja: string; total_anggaran: number; alokasi_id: number | null }>;

  const existingTrx = db
    .prepare("SELECT id, nomor_transaksi, tanggal, uraian, total_dibayar, jenis_transaksi FROM transaksi WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN'")
    .all(jenjangId, tahun) as Array<{ id: number; nomor_transaksi: string; tanggal: string; uraian: string; total_dibayar: number; jenis_transaksi: string }>;

  const existingMutasi = db
    .prepare("SELECT id, nomor_mutasi, tanggal, jenis_mutasi, jumlah FROM mutasi_kas WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN'")
    .all(jenjangId, tahun) as Array<{ id: number; nomor_mutasi: string; tanggal: string; jenis_mutasi: string; jumlah: number }>;

  const existingPajak = db
    .prepare(
      `SELECT p.id, p.transaksi_id, p.jenis_pajak, p.jumlah_pajak, p.status_pembayaran, p.nomor_bukti_setor, t.tanggal, t.nomor_transaksi, t.uraian
       FROM pajak p
       JOIN transaksi t ON t.id = p.transaksi_id
       WHERE p.jenjang_id = ? AND t.tahun = ?`
    )
    .all(jenjangId, tahun) as Array<any>;

  const stageStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  const onlyTahap2 = Boolean(stageStatus?.onlyTahap2);

  const rows: ArkasParsedRow[] = [];
  let totalNominal = 0;
  let honorTotal = 0;
  let totalPenerimaan = 0;
  let totalPengeluaran = 0;

  if (raw.selectedDocType === 'RKAS') {
    raw.rkasItems.forEach((it, idx) => {
      const messages: string[] = [];
      const kodeSnp = sanitizeText(it.kode_kegiatan_snp || '06.05.01');
      const kodeRek = sanitizeText(it.kode_rekening || '5.1.02.01.01.0024');
      const uraian = sanitizeText(it.uraian || it.nama_kegiatan || '');
      const namaKegiatan = sanitizeText(
        it.nama_kegiatan || REFERENSI_KEGIATAN_SNP_2026.find((x) => x.kode === kodeSnp)?.nama || uraian
      );
      const namaRekening = sanitizeText(
        it.nama_rekening || REFERENSI_REKENING_ARKAS_2026.find((x) => x.kode === kodeRek)?.nama || 'Belanja Operasional BOSP'
      );
      const volume = Math.max(0.01, Number(it.volume || 1));
      let hargaSatuan = Math.max(0, Number(it.harga_satuan || 0));
      let totalAnggaran = Math.round(Math.max(0, Number(it.total_anggaran || 0)));
      if (totalAnggaran === 0 && hargaSatuan > 0) totalAnggaran = Math.round(volume * hargaSatuan);
      if (hargaSatuan === 0 && totalAnggaran > 0) hargaSatuan = Math.round(totalAnggaran / volume);

      const cat = resolveCategoryForRow(categories, kodeSnp, kodeRek, `${namaKegiatan} ${uraian}`);
      const isHonor = isLikelyHonor(kodeSnp, kodeRek, `${namaKegiatan} ${uraian}`, cat.kode_kategori);

      const matched = existingKk.find(
        (ek) =>
          (ek.kode_kegiatan_snp === kodeSnp && ek.kode_rekening === kodeRek && normKey(ek.uraian_belanja).slice(0, 18) === normKey(uraian).slice(0, 18)) ||
          (normKey(ek.uraian_belanja) === normKey(uraian) && normKey(uraian).length >= 8)
      );

      let action: ArkasRowAction = 'BARU';
      let status: 'VALID' | 'WARNING' | 'ERROR' = 'VALID';
      let selected = true;

      if (!uraian || totalAnggaran <= 0) {
        status = 'ERROR';
        selected = false;
        action = 'DILEWATI';
        messages.push('Uraian atau nominal anggaran kosong / nol.');
      } else if (matched) {
        if (Math.abs(Number(matched.total_anggaran || 0) - totalAnggaran) < 1) {
          action = 'DUPLIKAT';
          selected = false;
          status = 'WARNING';
          messages.push(`Sudah ada di Kertas Kerja (ID #${matched.id}) dengan nominal identik.`);
        } else {
          action = 'PERBARUI';
          status = 'WARNING';
          messages.push(`Cocok dengan KK #${matched.id} (Rp ${Number(matched.total_anggaran).toLocaleString('id-ID')} → Rp ${totalAnggaran.toLocaleString('id-ID')}). Relasi transaksi tetap aman.`);
        }
      }

      if (Math.abs(Math.round(volume * hargaSatuan) - totalAnggaran) > Math.max(500, totalAnggaran * 0.05) && totalAnggaran > 0) {
        if (status === 'VALID') status = 'WARNING';
        messages.push(`Volume × Harga Satuan berbeda dari Total — nominal Total dipertahankan.`);
      }

      let tw1 = Number(it.triwulan_1 || 0);
      let tw2 = Number(it.triwulan_2 || 0);
      let tw3 = Number(it.triwulan_3 || 0);
      let tw4 = Number(it.triwulan_4 || 0);
      if (tw1 + tw2 + tw3 + tw4 <= 0 && totalAnggaran > 0) {
        const th1 = Number(it.tahap_1 || 0);
        const th2 = Number(it.tahap_2 || 0);
        if (th1 + th2 > 0) {
          tw1 = Math.round(th1 / 2);
          tw2 = Math.max(0, th1 - tw1);
          tw3 = Math.round(th2 / 2);
          tw4 = Math.max(0, th2 - tw3);
        } else {
          tw1 = Math.round(totalAnggaran / 4);
          tw2 = Math.round(totalAnggaran / 4);
          tw3 = Math.round(totalAnggaran / 4);
          tw4 = Math.max(0, totalAnggaran - tw1 - tw2 - tw3);
        }
      }

      if (status !== 'ERROR') {
        totalNominal += totalAnggaran;
        if (isHonor) honorTotal += totalAnggaran;
      }

      rows.push({
        rowKey: `RKAS-${idx + 1}`,
        rowIndex: idx + 1,
        selected,
        action,
        matchedId: matched?.id ?? null,
        status,
        messages,
        kode_kegiatan_snp: kodeSnp,
        nama_kegiatan: namaKegiatan,
        kode_rekening: kodeRek,
        nama_rekening: namaRekening,
        uraian,
        volume,
        satuan: sanitizeText(it.satuan || 'Paket'),
        harga_satuan: hargaSatuan,
        total_anggaran: totalAnggaran,
        kategori_id: cat.id,
        kode_kategori: cat.kode_kategori,
        nama_kategori: cat.nama_kategori,
        is_honor: isHonor,
        triwulan_1: tw1,
        triwulan_2: tw2,
        triwulan_3: tw3,
        triwulan_4: tw4,
      });
    });
  } else if (raw.selectedDocType === 'BKU') {
    raw.bkuItems.forEach((it, idx) => {
      const messages: string[] = [];
      const tanggal = sanitizeText(it.tanggal || '');
      const uraian = sanitizeText(it.uraian || '');
      const nomorBukti = sanitizeText(it.nomor_bukti || '');
      const penerimaan = Math.max(0, Math.round(Number(it.penerimaan || 0)));
      const pengeluaran = Math.max(0, Math.round(Number(it.pengeluaran || 0)));
      const saldo = Math.round(Number(it.saldo || 0));
      const subJenis = classifyBkuSubJenis(uraian, penerimaan, pengeluaran);
      const amount = pengeluaran > 0 ? pengeluaran : penerimaan;
      const cat = resolveCategoryForRow(categories, String(it.kode_kegiatan_snp || ''), String(it.kode_rekening || ''), uraian);

      let action: ArkasRowAction = 'BARU';
      let matchedId: number | null = null;
      let status: 'VALID' | 'WARNING' | 'ERROR' = 'VALID';
      let selected = true;

      if (!tanggal || !isValidIsoDate(tanggal).valid || amount <= 0 || !uraian) {
        status = 'ERROR';
        selected = false;
        action = 'DILEWATI';
        messages.push('Tanggal, uraian, atau nominal BKU tidak valid.');
      } else if (subJenis === 'PENCAIRAN_INFO') {
        status = 'WARNING';
        selected = false;
        action = 'DILEWATI';
        messages.push('Baris pencairan dana BOSP/BOP — dikelola di menu Pencairan Dana agar tidak tercatat ganda.');
      } else if (subJenis === 'PAJAK_INFO') {
        status = 'WARNING';
        selected = false;
        action = 'DILEWATI';
        messages.push('Baris pungut pajak — gunakan tab Impor Buku Pembantu Pajak agar terhubung ke transaksi induk.');
      } else if (onlyTahap2 && isTargetLockedInTahap1(db, jenjangId, tahun, tanggal)) {
        status = 'WARNING';
        selected = false;
        action = 'DILEWATI';
        messages.push('Tahap I sudah dikunci/diarsipkan — tanggal sebelum Juli dilewati otomatis.');
      } else if (subJenis === 'TARIK_TUNAI' || subJenis === 'SETOR_TUNAI') {
        const dupM = existingMutasi.find(
          (m) => m.tanggal === tanggal && m.jenis_mutasi === subJenis && Math.abs(Number(m.jumlah) - amount) < 1
        );
        if (dupM) {
          action = 'DUPLIKAT';
          matchedId = dupM.id;
          selected = false;
          status = 'WARNING';
          messages.push(`Mutasi kas identik sudah tercatat (${dupM.nomor_mutasi}).`);
        } else {
          messages.push(`Akan dicatat ke Mutasi Kas (${subJenis === 'TARIK_TUNAI' ? 'Tarik Tunai' : 'Setor Tunai'}).`);
        }
      } else {
        const dupT = existingTrx.find(
          (t) =>
            (nomorBukti && t.nomor_transaksi.toUpperCase() === nomorBukti.toUpperCase()) ||
            (t.tanggal === tanggal &&
              Math.abs(Number(t.total_dibayar) - amount) < 1 &&
              normKey(t.uraian).slice(0, 12) === normKey(uraian).slice(0, 12))
        );
        if (dupT) {
          action = 'DUPLIKAT';
          matchedId = dupT.id;
          selected = false;
          status = 'WARNING';
          messages.push(`Transaksi serupa sudah tercatat (${dupT.nomor_transaksi}).`);
        }
      }

      if (status !== 'ERROR' && action !== 'DILEWATI') {
        totalPenerimaan += penerimaan;
        totalPengeluaran += pengeluaran;
        totalNominal += amount;
      }

      rows.push({
        rowKey: `BKU-${idx + 1}`,
        rowIndex: idx + 1,
        selected,
        action,
        matchedId,
        status,
        messages,
        tanggal,
        nomor_bukti: nomorBukti,
        sub_jenis: subJenis,
        kode_kegiatan_snp: sanitizeText(it.kode_kegiatan_snp || ''),
        kode_rekening: sanitizeText(it.kode_rekening || ''),
        uraian,
        penerimaan,
        pengeluaran,
        saldo,
        metode_pembayaran: /transfer|bank|virtual|va|giro|non\s*tunai|siplah/i.test(uraian) ? 'TRANSFER' : 'TUNAI',
        kategori_id: cat.id,
        kode_kategori: cat.kode_kategori,
        nama_kategori: cat.nama_kategori,
      });
    });
  } else {
    // PAJAK
    raw.pajakItems.forEach((it, idx) => {
      const messages: string[] = [];
      const tanggal = sanitizeText(it.tanggal || '');
      const jenisPajak = normalizeJenisPajak(String(it.jenis_pajak || it.uraian || ''));
      const amount = Math.max(0, Math.round(Number(it.pengeluaran || it.penerimaan || 0)));
      const ntpn = sanitizeText(it.ntpn || '');
      const uraian = sanitizeText(it.uraian || `${jenisPajak} ${ntpn}`);
      const isSetor = Number(it.pengeluaran || 0) > 0 || Boolean(ntpn);

      const matched = existingPajak.find(
        (p) =>
          (p.jenis_pajak === jenisPajak && Math.abs(Number(p.jumlah_pajak) - amount) <= 500) ||
          (ntpn && String(p.nomor_bukti_setor || '').toUpperCase() === ntpn.toUpperCase())
      );

      let action: ArkasRowAction = 'DILEWATI';
      let matchedId: number | null = null;
      let status: 'VALID' | 'WARNING' | 'ERROR' = 'WARNING';
      let selected = false;

      if (!tanggal || amount <= 0) {
        status = 'ERROR';
        messages.push('Tanggal atau nominal pajak tidak valid.');
      } else if (matched) {
        matchedId = matched.id;
        if (matched.status_pembayaran === 'SUDAH_SETOR' && (!ntpn || matched.nomor_bukti_setor === ntpn)) {
          action = 'DUPLIKAT';
          messages.push(`Pajak pada ${matched.nomor_transaksi} sudah berstatus SUDAH_SETOR (${matched.nomor_bukti_setor || '-'}).`);
        } else {
          action = 'PERBARUI';
          status = 'VALID';
          selected = true;
          messages.push(`Cocok dengan pajak ${matched.nomor_transaksi} (${matched.jenis_pajak}) — akan diperbarui status setor/NTPN.`);
        }
      } else {
        messages.push('Belum ditemukan transaksi induk pajak dengan jenis & nominal yang cocok.');
      }

      if (status !== 'ERROR') totalNominal += amount;

      rows.push({
        rowKey: `PAJAK-${idx + 1}`,
        rowIndex: idx + 1,
        selected,
        action,
        matchedId,
        status,
        messages,
        tanggal,
        nomor_bukti: sanitizeText(it.nomor_bukti || ''),
        uraian,
        sub_jenis: isSetor ? 'PAJAK_SETOR' : 'PAJAK_INFO',
        penerimaan: Math.round(Number(it.penerimaan || 0)),
        pengeluaran: Math.round(Number(it.pengeluaran || 0)),
        jenis_pajak: jenisPajak,
        ntpn,
      });
    });
  }

  const basePagu = paguSaatIni > 0 ? paguSaatIni : totalNominal;
  const honorPct = basePagu > 0 ? Math.round((honorTotal / basePagu) * 1000) / 10 : 0;

  return {
    ok: true,
    sourceFormat: raw.sourceFormat,
    fileName: raw.fileName,
    fileSize: raw.fileSize,
    detectedDocType: raw.detectedDocType,
    selectedDocType: raw.selectedDocType,
    sheetOrPageCount: raw.sheetOrPageCount,
    activeSheetName: raw.activeSheetName,
    availableSheets: raw.availableSheets,
    headerRowIndex: raw.headerRowIndex,
    headers: raw.headers,
    columnMapping: raw.columnMapping,
    metadata: raw.metadata,
    summary: {
      totalRows: rows.length,
      baruCount: rows.filter((r) => r.action === 'BARU').length,
      perbaruiCount: rows.filter((r) => r.action === 'PERBARUI').length,
      duplikatCount: rows.filter((r) => r.action === 'DUPLIKAT').length,
      dilewatiCount: rows.filter((r) => r.action === 'DILEWATI').length,
      warningCount: rows.filter((r) => r.status === 'WARNING').length,
      errorCount: rows.filter((r) => r.status === 'ERROR').length,
      totalNominal,
      paguSaatIni,
      selisihPagu: totalNominal - paguSaatIni,
      honorTotal,
      honorPct,
      isHonorValid: honorPct <= 40.001,
      existingRkasCount: existingKk.length,
      existingTrxCount: existingTrx.length,
      onlyTahap2,
      totalPenerimaan,
      totalPengeluaran,
    },
    warnings: raw.warnings,
    rows,
    categories,
  };
}

export async function previewArkasImport(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  file: { originalname: string; buffer: Buffer; size: number },
  options?: {
    docType?: 'AUTO' | ArkasDocType;
    sheetName?: string;
    columnMapping?: ArkasColumnMapping;
  }
): Promise<ArkasImportPreviewResult> {
  const safeName = path.basename(file.originalname || 'arkas_import');
  const ext = path.extname(safeName).toLowerCase();
  const warnings: string[] = [];

  if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer as any);
    if (wb.worksheets.length === 0) {
      throw new Error('File Excel tidak memiliki sheet yang dapat dibaca.');
    }
    const availableSheets = wb.worksheets.map((w) => w.name);
    const ws = getPreferredSheet(wb, options?.sheetName);
    const { rows: grid } = extractExcelGrid(ws);
    if (grid.length === 0) {
      throw new Error('Sheet Excel yang dipilih kosong.');
    }
    const metaLines = grid.slice(0, 15).map((r) => r.map(excelCellText).filter(Boolean).join(' '));
    const { headerRowIdx, headers } = findBestHeaderRow(grid);
    const sampleText = `${ws.name}\n${metaLines.join('\n')}\n${headers.join(' ')}`;
    const detectedDocType = detectDocumentTypeFromText(sampleText);
    const selectedDocType: ArkasDocType =
      options?.docType && options.docType !== 'AUTO' ? options.docType : detectedDocType;
    const autoMap = detectColumnMapping(headers, selectedDocType);
    const columnMapping: ArkasColumnMapping = { ...autoMap, ...(options?.columnMapping || {}) };
    const metadata = extractMetadataFromLines(metaLines, tahun);

    const rkasItems: any[] = [];
    const bkuItems: any[] = [];
    const pajakItems: any[] = [];

    const valAt = (row: any[], colIdx?: number | null) =>
      colIdx !== undefined && colIdx !== null && colIdx >= 0 ? row[colIdx] : undefined;

    let lastSnp = '06.05.01';
    let lastKegiatan = '';
    let lastRek = '5.1.02.01.01.0024';
    let lastNamaRek = '';

    for (let r = headerRowIdx + 1; r < grid.length; r++) {
      const row = grid[r];
      const joined = row.map(excelCellText).filter(Boolean).join(' ').trim();
      if (!joined) continue;

      if (selectedDocType === 'RKAS') {
        const rawSnp = excelCellText(valAt(row, columnMapping.kode_kegiatan_snp));
        const rawKegiatan = excelCellText(valAt(row, columnMapping.nama_kegiatan));
        const rawRek = excelCellText(valAt(row, columnMapping.kode_rekening));
        const rawNamaRek = excelCellText(valAt(row, columnMapping.nama_rekening));
        const rawUraian = excelCellText(valAt(row, columnMapping.uraian));
        if (isSkipSummaryRow(rawUraian || rawKegiatan || joined)) continue;

        if (rawSnp && /\d{2}\.\d{2}/.test(rawSnp)) lastSnp = rawSnp;
        if (rawKegiatan) lastKegiatan = rawKegiatan;
        if (rawRek && /^5\./.test(rawRek)) lastRek = rawRek;
        if (rawNamaRek) lastNamaRek = rawNamaRek;

        const volume = parseIndoNumber(valAt(row, columnMapping.volume)) || 1;
        const satuan = excelCellText(valAt(row, columnMapping.satuan)) || 'Paket';
        const hargaSatuan = parseIndoNumber(valAt(row, columnMapping.harga_satuan));
        const totalAnggaran = parseIndoNumber(valAt(row, columnMapping.total_anggaran));
        if (totalAnggaran <= 0 && hargaSatuan <= 0) continue;

        rkasItems.push({
          kode_kegiatan_snp: lastSnp,
          nama_kegiatan: rawKegiatan || lastKegiatan || rawUraian,
          kode_rekening: lastRek,
          nama_rekening: rawNamaRek || lastNamaRek,
          uraian: rawUraian || rawKegiatan || lastKegiatan,
          volume,
          satuan,
          harga_satuan: hargaSatuan,
          total_anggaran: totalAnggaran,
          triwulan_1: parseIndoNumber(valAt(row, columnMapping.triwulan_1)),
          triwulan_2: parseIndoNumber(valAt(row, columnMapping.triwulan_2)),
          triwulan_3: parseIndoNumber(valAt(row, columnMapping.triwulan_3)),
          triwulan_4: parseIndoNumber(valAt(row, columnMapping.triwulan_4)),
          tahap_1: parseIndoNumber(valAt(row, columnMapping.tahap_1)),
          tahap_2: parseIndoNumber(valAt(row, columnMapping.tahap_2)),
        });
      } else if (selectedDocType === 'BKU') {
        const rawTgl = valAt(row, columnMapping.tanggal);
        const dt = parseIndoDate(rawTgl, tahun);
        const rawUraian = excelCellText(valAt(row, columnMapping.uraian));
        if (!rawUraian || isSkipSummaryRow(rawUraian)) continue;
        if (!dt.valid) continue;
        bkuItems.push({
          tanggal: dt.iso,
          nomor_bukti: excelCellText(valAt(row, columnMapping.nomor_bukti)),
          kode_kegiatan_snp: excelCellText(valAt(row, columnMapping.kode_kegiatan_snp)),
          kode_rekening: excelCellText(valAt(row, columnMapping.kode_rekening)),
          uraian: rawUraian,
          penerimaan: parseIndoNumber(valAt(row, columnMapping.penerimaan)),
          pengeluaran: parseIndoNumber(valAt(row, columnMapping.pengeluaran)),
          saldo: parseIndoNumber(valAt(row, columnMapping.saldo)),
        });
      } else {
        const rawTgl = valAt(row, columnMapping.tanggal);
        const dt = parseIndoDate(rawTgl, tahun);
        const rawUraian = excelCellText(valAt(row, columnMapping.uraian));
        if (!dt.valid || isSkipSummaryRow(rawUraian || joined)) continue;
        pajakItems.push({
          tanggal: dt.iso,
          nomor_bukti: excelCellText(valAt(row, columnMapping.nomor_bukti)),
          uraian: rawUraian,
          jenis_pajak: excelCellText(valAt(row, columnMapping.jenis_pajak)) || normalizeJenisPajak(rawUraian),
          penerimaan: parseIndoNumber(valAt(row, columnMapping.penerimaan)),
          pengeluaran: parseIndoNumber(valAt(row, columnMapping.pengeluaran)),
          ntpn: excelCellText(valAt(row, columnMapping.ntpn)),
        });
      }
    }

    if (rkasItems.length + bkuItems.length + pajakItems.length === 0) {
      warnings.push('Belum ada baris data terdeteksi. Coba ubah "Pemetaan Kolom Manual" atau pilih sheet lain di bawah.');
    }

    return buildPreviewWithDbMatching(db, jenjangId, tahun, {
      sourceFormat: 'EXCEL',
      fileName: safeName,
      fileSize: file.size,
      selectedDocType,
      detectedDocType,
      sheetOrPageCount: wb.worksheets.length,
      activeSheetName: ws.name,
      availableSheets,
      headerRowIndex: headerRowIdx + 1,
      headers: headers.map((label, index) => ({ index, label })),
      columnMapping,
      metadata,
      warnings,
      rkasItems,
      bkuItems,
      pajakItems,
    });
  }

  if (ext === '.pdf') {
    const { pageCount, flatLines } = await parsePdfToVisualLines(file.buffer);
    const allText = flatLines.join('\n');
    const isScanned = allText.replace(/\s+/g, '').length < 40;
    const detectedDocType = detectDocumentTypeFromText(allText);
    const selectedDocType: ArkasDocType =
      options?.docType && options.docType !== 'AUTO' ? options.docType : detectedDocType;
    const metadata = extractMetadataFromLines(flatLines, tahun);
    metadata.isScannedPdf = isScanned;

    if (isScanned) {
      warnings.push(
        'PDF ini tampak berupa hasil scan/gambar tanpa lapisan teks. Gunakan PDF asli hasil "Simpan sebagai PDF" dari aplikasi ARKAS 4 atau unggah dalam format Excel (.xlsx).'
      );
    }

    const rkasItems =
      selectedDocType === 'RKAS'
        ? extractRkasRowsFromPdfLines(flatLines, tahun, metadata.sumberDana || `BOP Kesetaraan Reguler ${tahun}`)
        : [];
    const bkuItems = selectedDocType === 'BKU' ? extractBkuRowsFromPdfLines(flatLines, tahun) : [];
    const pajakItems = selectedDocType === 'PAJAK' ? extractPajakRowsFromPdfLines(flatLines, tahun) : [];

    if (!isScanned && rkasItems.length + bkuItems.length + pajakItems.length === 0) {
      warnings.push(
        'Struktur tabel PDF tidak cocok otomatis dengan pola standar ARKAS 4. Coba ganti "Jenis Dokumen" di atas atau gunakan konversi PDF → Excel (.xlsx) untuk pemetaan kolom manual.'
      );
    }

    return buildPreviewWithDbMatching(db, jenjangId, tahun, {
      sourceFormat: 'PDF',
      fileName: safeName,
      fileSize: file.size,
      selectedDocType,
      detectedDocType,
      sheetOrPageCount: pageCount,
      headers: [],
      columnMapping: {},
      metadata,
      warnings,
      rkasItems,
      bkuItems,
      pajakItems,
    });
  }

  throw new Error('Format file tidak didukung. Unggah file Excel (.xlsx) atau PDF (.pdf) hasil unduhan ARKAS 4.');
}

async function createAutoPreImportBackup(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  userId: number | null,
  docType: ArkasDocType
): Promise<{ fileName: string; backupLogId: number | null }> {
  const backupDir = path.resolve(STORAGE_DIR, 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const safeKode = String(jRow?.kode || 'UNIT').replace(/[^a-zA-Z0-9_-]/g, '');
  const stamp = new Date().toISOString().replace(/[:.T\-]/g, '').slice(0, 14);
  const fileName = `pre_import_arkas_${docType}_${safeKode}_${tahun}_${stamp}.db`;
  const destPath = path.resolve(backupDir, fileName);
  if (!destPath.startsWith(backupDir + path.sep)) {
    throw new Error('Lokasi file backup tidak valid.');
  }
  await db.backup(destPath);
  const size = fs.existsSync(destPath) ? fs.statSync(destPath).size : 0;
  const info = db
    .prepare(
      `INSERT INTO backup_log (jenjang_id, created_by, nama_file, lokasi_file, ukuran_bytes, jenis_backup, keterangan, status)
       VALUES (?, ?, ?, ?, ?, 'OTOMATIS', ?, 'BERHASIL')`
    )
    .run(
      jenjangId,
      userId,
      fileName,
      destPath,
      size,
      `Backup otomatis sebelum Impor ARKAS ${docType} TA ${tahun} (${safeKode})`
    );
  return { fileName, backupLogId: Number(info.lastInsertRowid) };
}

export async function commitArkasImport(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  actorId: number | null,
  payload: {
    docType: ArkasDocType;
    syncMode: ArkasImportSyncMode;
    fileName?: string;
    updatePaguIfDifferent?: boolean;
    markStep7Done?: boolean;
    rows: ArkasParsedRow[];
  }
): Promise<ArkasImportCommitResult> {
  const docType: ArkasDocType = ['RKAS', 'BKU', 'PAJAK'].includes(payload.docType) ? payload.docType : 'RKAS';
  const syncMode: ArkasImportSyncMode = ['UPSERT_SAFE', 'INSERT_ONLY', 'RECONCILE_ONLY'].includes(payload.syncMode)
    ? payload.syncMode
    : 'UPSERT_SAFE';

  const selectedRows = (payload.rows || []).filter((r) => r && r.selected && r.status !== 'ERROR');
  if (syncMode === 'RECONCILE_ONLY') {
    logAudit(
      db,
      actorId,
      `IMPORT_ARKAS_${docType}_RECONCILE`,
      'arkas_kertas_kerja',
      jenjangId,
      `Rekonsiliasi baca-saja file ${sanitizeText(payload.fileName || '-')} (${selectedRows.length} baris dipilih) TA ${tahun} — tanpa mengubah data lama.`,
      jenjangId
    );
    return {
      ok: true,
      docType,
      syncMode,
      backupFile: '',
      backupLogId: null,
      inserted: 0,
      updated: 0,
      skipped: selectedRows.length,
      mutasiInserted: 0,
      pajakUpdated: 0,
      paguUpdated: false,
      warnings: [],
      message: `Rekonsiliasi selesai (${selectedRows.length} baris dibandingkan). Tidak ada data lama yang diubah.`,
    };
  }

  if (selectedRows.length === 0) {
    throw new Error('Tidak ada baris valid yang dipilih untuk disinkronkan.');
  }

  // Always create automatic SQLite backup BEFORE mutating anything!
  const { fileName: backupFile, backupLogId } = await createAutoPreImportBackup(db, jenjangId, tahun, actorId, docType);

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let mutasiInserted = 0;
  let pajakUpdated = 0;
  let paguUpdated = false;
  const warnings: string[] = [];

  const jRow = db.prepare('SELECT kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string; nama: string } | undefined;
  const profilRow = db.prepare('SELECT nama_madrasah, nama_bendahara FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as
    | { nama_madrasah?: string; nama_bendahara?: string }
    | undefined;
  const safeKode = String(jRow?.kode || 'PKBM').replace(/[^a-zA-Z0-9_-]/g, '');
  const stageStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  const onlyTahap2 = Boolean(stageStatus?.onlyTahap2);

  ensureArkasDefaultsForJenjang(db, jenjangId, tahun);

  db.transaction(() => {
    if (docType === 'RKAS') {
      const defaultKat = db.prepare('SELECT id FROM kategori_belanja WHERE aktif = 1 ORDER BY kode_kategori ASC LIMIT 1').get() as
        | { id: number }
        | undefined;
      for (const r of selectedRows) {
        const kategoriId = Number(r.kategori_id || defaultKat?.id || 1);
        const total = Math.round(Math.max(0, Number(r.total_anggaran || 0)));
        const volume = Math.max(0.01, Number(r.volume || 1));
        const hargaSatuan = Math.max(0, Number(r.harga_satuan || (volume > 0 ? Math.round(total / volume) : total)));
        const kodeSnp = sanitizeText(r.kode_kegiatan_snp || '06.05.01');
        const namaKegiatan = sanitizeText(r.nama_kegiatan || r.uraian || 'Kegiatan BOSP');
        const kodeRek = sanitizeText(r.kode_rekening || '5.1.02.01.01.0024');
        const namaRek = sanitizeText(r.nama_rekening || 'Belanja Operasional BOSP');
        const uraian = sanitizeText(r.uraian || namaKegiatan);
        const isHonor = r.is_honor ? 1 : 0;
        const tw1 = Math.max(0, Number(r.triwulan_1 || 0));
        const tw2 = Math.max(0, Number(r.triwulan_2 || 0));
        const tw3 = Math.max(0, Number(r.triwulan_3 || 0));
        const tw4 = Math.max(0, Number(r.triwulan_4 || 0));

        if (r.matchedId && r.action === 'PERBARUI') {
          if (syncMode === 'INSERT_ONLY') {
            skipped++;
            continue;
          }
          const existing = db
            .prepare('SELECT id, alokasi_id FROM arkas_kertas_kerja WHERE id = ? AND jenjang_id = ?')
            .get(r.matchedId, jenjangId) as { id: number; alokasi_id: number | null } | undefined;
          if (existing) {
            db.prepare(
              `UPDATE arkas_kertas_kerja SET
                kategori_id = ?, kode_kegiatan_snp = ?, nama_kegiatan = ?,
                kode_rekening = ?, nama_rekening = ?, uraian_belanja = ?,
                volume = ?, satuan = ?, harga_satuan = ?, total_anggaran = ?,
                is_honor = ?, triwulan_1 = ?, triwulan_2 = ?, triwulan_3 = ?, triwulan_4 = ?,
                catatan = ?
               WHERE id = ? AND jenjang_id = ?`
            ).run(
              kategoriId,
              kodeSnp,
              namaKegiatan,
              kodeRek,
              namaRek,
              uraian,
              volume,
              sanitizeText(r.satuan || 'Paket'),
              hargaSatuan,
              total,
              isHonor,
              tw1,
              tw2,
              tw3,
              tw4,
              `Diperbarui dari impor ARKAS (${sanitizeText(payload.fileName || 'file')})`,
              existing.id,
              jenjangId
            );
            if (existing.alokasi_id) {
              db.prepare(
                'UPDATE alokasi_anggaran SET kategori_id = ?, nama_kegiatan = ?, uraian = ?, jumlah_anggaran = ? WHERE id = ? AND jenjang_id = ?'
              ).run(kategoriId, namaKegiatan, uraian, total, existing.alokasi_id, jenjangId);
            }
            updated++;
            continue;
          }
        }

        if (r.action === 'DUPLIKAT' && syncMode !== 'UPSERT_SAFE') {
          skipped++;
          continue;
        }

        // Insert new alokasi + kertas_kerja
        let kodeAng = `${safeKode}-ARK-${kodeSnp.replace(/[^a-zA-Z0-9.]/g, '')}`;
        let seq = 1;
        while (
          db
            .prepare('SELECT id FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kode_anggaran = ?')
            .get(jenjangId, tahun, kodeAng)
        ) {
          kodeAng = `${safeKode}-ARK-${kodeSnp.replace(/[^a-zA-Z0-9.]/g, '')}-${String(seq++).padStart(2, '0')}`;
        }
        const insAlok = db
          .prepare(
            `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(jenjangId, tahun, kategoriId, kodeAng, namaKegiatan, uraian, total);
        const alokasiId = Number(insAlok.lastInsertRowid);

        db.prepare(
          `INSERT INTO arkas_kertas_kerja (
            jenjang_id, tahun, kategori_id, alokasi_id, sumber_dana,
            kode_kegiatan_snp, nama_kegiatan, kode_rekening, nama_rekening, uraian_belanja,
            volume, satuan, harga_satuan, total_anggaran, is_honor,
            triwulan_1, triwulan_2, triwulan_3, triwulan_4, catatan
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          jenjangId,
          tahun,
          kategoriId,
          alokasiId,
          safeKode === 'PKBM' ? `BOP Kesetaraan Reguler ${tahun}` : `BOS/BOSP Reguler ${tahun}`,
          kodeSnp,
          namaKegiatan,
          kodeRek,
          namaRek,
          uraian,
          volume,
          sanitizeText(r.satuan || 'Paket'),
          hargaSatuan,
          total,
          isHonor,
          tw1,
          tw2,
          tw3,
          tw4,
          `Diimpor dari ARKAS (${sanitizeText(payload.fileName || 'file')})`
        );
        inserted++;
      }

      if (payload.updatePaguIfDifferent) {
        const sumKk = (
          db.prepare('SELECT COALESCE(SUM(total_anggaran), 0) as t FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
        ).t;
        const firstPagu = db.prepare('SELECT id, pagu FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC LIMIT 1').get(jenjangId, tahun) as
          | { id: number; pagu: number }
          | undefined;
        if (firstPagu && sumKk > 0 && Math.abs(Number(firstPagu.pagu) - sumKk) >= 1) {
          db.prepare('UPDATE pagu_anggaran SET pagu = ?, keterangan = ? WHERE id = ?').run(
            sumKk,
            `Disinkronkan dari impor ARKAS (${sanitizeText(payload.fileName || 'file')})`,
            firstPagu.id
          );
          paguUpdated = true;
        }
      }

      if (payload.markStep7Done !== false) {
        db.prepare(
          "UPDATE arkas_tahapan SET status = 'SELESAI', catatan = ?, updated_at = datetime('now', 'localtime') WHERE jenjang_id = ? AND tahun = ? AND nomor_langkah = 7"
        ).run(`Tersinkron otomatis melalui Impor ARKAS (${inserted} baru, ${updated} diperbarui).`, jenjangId, tahun);
      }
    } else if (docType === 'BKU') {
      const defaultKat = db.prepare('SELECT id FROM kategori_belanja WHERE aktif = 1 ORDER BY kode_kategori ASC LIMIT 1').get() as
        | { id: number }
        | undefined;
      for (const r of selectedRows) {
        const tanggal = sanitizeText(r.tanggal || '');
        if (!isValidIsoDate(tanggal).valid) {
          skipped++;
          continue;
        }
        if (onlyTahap2 && isTargetLockedInTahap1(db, jenjangId, tahun, tanggal)) {
          skipped++;
          warnings.push(`Baris tanggal ${tanggal} dilewati karena Tahap I sudah dikunci.`);
          continue;
        }
        const subJenis = r.sub_jenis || 'PENGELUARAN';
        const amount = Math.round(Math.max(0, Number(subJenis === 'PENERIMAAN' ? r.penerimaan : r.pengeluaran || r.penerimaan)));
        if (amount <= 0) {
          skipped++;
          continue;
        }
        const uraian = sanitizeText(r.uraian || 'Transaksi ARKAS');

        if (subJenis === 'TARIK_TUNAI' || subJenis === 'SETOR_TUNAI') {
          const dupM = db
            .prepare("SELECT id FROM mutasi_kas WHERE jenjang_id = ? AND tahun = ? AND tanggal = ? AND jenis_mutasi = ? AND ABS(jumlah - ?) < 1 AND status != 'DIBATALKAN'")
            .get(jenjangId, tahun, tanggal, subJenis, amount);
          if (dupM) {
            skipped++;
            continue;
          }
          const nomorMutasi = generateNextNumber(db, 'MUTASI', jenjangId, tahun);
          db.prepare(
            `INSERT INTO mutasi_kas (jenjang_id, tahun, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', ?)`
          ).run(jenjangId, tahun, nomorMutasi, tanggal, subJenis, amount, uraian, profilRow?.nama_bendahara || 'Bendahara', actorId);
          mutasiInserted++;
          continue;
        }

        if (subJenis === 'PENCAIRAN_INFO' || subJenis === 'PAJAK_INFO') {
          skipped++;
          continue;
        }

        // Regular transaksi
        const reqNomor = sanitizeText(r.nomor_bukti || '').replace(/[^a-zA-Z0-9/.\-_]/g, '');
        const existingByNo = reqNomor
          ? db.prepare('SELECT id FROM transaksi WHERE nomor_transaksi = ?').get(reqNomor)
          : undefined;
        const nomorTrx =
          reqNomor && !existingByNo
            ? reqNomor
            : generateNextNumber(db, 'TRANSAKSI', jenjangId, tahun);

        const kategoriId = Number(r.kategori_id || defaultKat?.id || 1);
        const jenisTrx = subJenis === 'PENERIMAAN' ? 'PENERIMAAN' : 'PENGELUARAN';
        // Match alokasi by kategori_id
        const matchedAlok = db
          .prepare('SELECT id, nama_kegiatan FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kategori_id = ? ORDER BY id ASC LIMIT 1')
          .get(jenjangId, tahun, kategoriId) as { id: number; nama_kegiatan: string } | undefined;

        const metode = r.metode_pembayaran === 'TRANSFER' ? 'TRANSFER' : 'TUNAI';
        const insTrx = db
          .prepare(
            `INSERT INTO transaksi (
              jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id,
              nama_kegiatan, uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
              status, status_bukti, status_persetujuan, melebihi_alokasi, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'TERCATAT', 'BELUM_LENGKAP', 'DISETUJUI', 0, ?)`
          )
          .run(
            jenjangId,
            tahun,
            nomorTrx,
            tanggal,
            jenisTrx,
            kategoriId,
            matchedAlok?.id ?? null,
            matchedAlok?.nama_kegiatan || uraian,
            uraian,
            'Penerima / Rekanan ARKAS',
            metode,
            amount,
            amount,
            actorId
          );
        const trxId = Number(insTrx.lastInsertRowid);

        db.prepare(
          `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
           VALUES (?, ?, ?, 1, 'Paket', ?, 0, 0, ?)`
        ).run(jenjangId, trxId, uraian, amount, amount);

        const nomorKwt = generateNextNumber(db, 'KWITANSI', jenjangId, tahun);
        db.prepare(
          `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'F4')`
        ).run(
          jenjangId,
          trxId,
          nomorKwt,
          tanggal,
          profilRow?.nama_madrasah || jRow?.nama || 'Lembaga',
          amount,
          terbilangRupiahLpj(amount),
          uraian,
          'Penerima / Rekanan ARKAS'
        );
        inserted++;
      }
      rebuildBukuKas(db, jenjangId, tahun);
    } else {
      // PAJAK
      for (const r of selectedRows) {
        if (!r.matchedId || r.action !== 'PERBARUI') {
          skipped++;
          continue;
        }
        const ntpn = sanitizeText(r.ntpn || '');
        const tglSetor = isValidIsoDate(sanitizeText(r.tanggal || '')).valid
          ? sanitizeText(r.tanggal || '')
          : new Date().toISOString().slice(0, 10);
        db.prepare(
          `UPDATE pajak SET status_pembayaran = 'SUDAH_SETOR', nomor_bukti_setor = ?, tanggal_setor = ?
           WHERE id = ? AND jenjang_id = ?`
        ).run(ntpn, tglSetor, r.matchedId, jenjangId);
        pajakUpdated++;
      }
    }

    // Re-sync ledger, alokasi, and honor% across the unit
    repairDatabaseCorrelation(db, jenjangId, tahun);
  })();

  logAudit(
    db,
    actorId,
    `IMPORT_ARKAS_${docType}`,
    docType === 'RKAS' ? 'arkas_kertas_kerja' : docType === 'BKU' ? 'transaksi' : 'pajak',
    jenjangId,
    `Impor ARKAS ${docType} (${syncMode}) dari ${sanitizeText(payload.fileName || '-')}: ${inserted} baru, ${updated} diperbarui, ${mutasiInserted} mutasi, ${pajakUpdated} pajak, ${skipped} dilewati. Backup: ${backupFile}`,
    jenjangId
  );

  return {
    ok: true,
    docType,
    syncMode,
    backupFile,
    backupLogId,
    inserted,
    updated,
    skipped,
    mutasiInserted,
    pajakUpdated,
    paguUpdated,
    warnings,
    message:
      docType === 'RKAS'
        ? `Sinkronisasi RKAS selesai: ${inserted} baris baru, ${updated} diperbarui, ${skipped} dilewati. Backup otomatis tersimpan (${backupFile}).`
        : docType === 'BKU'
          ? `Sinkronisasi BKU selesai: ${inserted} transaksi baru, ${mutasiInserted} mutasi kas, ${skipped} dilewati. Buku Kas telah dihitung ulang.`
          : `Sinkronisasi Pajak selesai: ${pajakUpdated} bukti setor/NTPN diperbarui, ${skipped} dilewati.`,
  };
}

export async function buildArkasImportTemplate(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  docType: ArkasDocType
): Promise<{ buffer: Buffer; filename: string }> {
  const jRow = db.prepare('SELECT kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string; nama: string } | undefined;
  const safeKode = String(jRow?.kode || 'PKBM').replace(/[^a-zA-Z0-9_-]/g, '');
  const wb = new ExcelJS.Workbook();
  wb.creator = jRow?.nama || 'Sistem SPJ';
  wb.created = new Date();

  const headerStyle: Partial<ExcelJS.Style> = {
    font: { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF064E3B' } },
    alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
  };

  if (docType === 'RKAS') {
    const ws = wb.addWorksheet('Kertas Kerja RKAS', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells('A1:N1');
    ws.getCell('A1').value = `TEMPLATE IMPOR KERTAS KERJA RKAS ARKAS ${tahun} — ${jRow?.nama || safeKode}`;
    ws.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF064E3B' } };
    ws.mergeCells('A2:N2');
    ws.getCell('A2').value = 'Salin data dari PDF/Excel ARKAS 4 terbaru. Baris kosong atau total/subtotal akan diabaikan otomatis saat pratinjau.';
    ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF475569' } };

    const headers = [
      'Kode Kegiatan', 'Nama Kegiatan', 'Kode Rekening', 'Nama Rekening', 'Uraian Belanja',
      'Volume', 'Satuan', 'Harga Satuan', 'Total Anggaran', 'Triwulan 1', 'Triwulan 2', 'Triwulan 3', 'Triwulan 4', 'Catatan',
    ];
    const hRow = ws.getRow(3);
    headers.forEach((h, i) => {
      const c = hRow.getCell(i + 1);
      c.value = h;
      c.style = headerStyle;
    });
    hRow.height = 28;

    ws.addRow([
      '05.02.01',
      'Pengembangan Perpustakaan & Modul Kesetaraan',
      '5.1.02.01.01.0053',
      'Belanja Bahan Cetak Modul / Buku Pelajaran Kesetaraan',
      'Modul Tambahan Literasi & Numerasi Paket C',
      20,
      'Paket',
      50000,
      1000000,
      0,
      0,
      1000000,
      0,
      'Contoh — hapus/ganti sebelum unggah',
    ]);
    ws.columns.forEach((col, i) => {
      col.width = i === 1 || i === 3 || i === 4 ? 34 : i === 5 || i === 6 ? 11 : 17;
    });

    const refWs = wb.addWorksheet('Referensi SNP & Rekening');
    refWs.addRow(['Kode SNP', 'Nama Kegiatan SNP 2026', 'Komponen']);
    refWs.getRow(1).eachCell((c) => { c.style = headerStyle; });
    for (const s of REFERENSI_KEGIATAN_SNP_2026) {
      const kom = REFERENSI_KOMPONEN_2026.find((k) => k.kodeKat === s.kodeKat);
      refWs.addRow([s.kode, s.nama, kom ? `${kom.kodeKat} — ${kom.nama}` : s.kodeKat]);
    }
    refWs.addRow([]);
    refWs.addRow(['Kode Rekening ARKAS 2026', 'Nama Rekening', 'Honor?']);
    refWs.getRow(refWs.rowCount).eachCell((c) => { c.style = headerStyle; });
    for (const r of REFERENSI_REKENING_ARKAS_2026) {
      refWs.addRow([r.kode, r.nama, r.isHonor ? 'YA (Maks 40%)' : 'TIDAK']);
    }
    refWs.columns.forEach((c, i) => { c.width = i === 1 ? 46 : 24; });
  } else if (docType === 'BKU') {
    const ws = wb.addWorksheet('BKU Penatausahaan', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells('A1:H1');
    ws.getCell('A1').value = `TEMPLATE IMPOR BKU PENATAUSAHAAN ARKAS ${tahun} — ${jRow?.nama || safeKode}`;
    ws.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF064E3B' } };
    ws.mergeCells('A2:H2');
    ws.getCell('A2').value = 'Format tanggal: YYYY-MM-DD atau DD-MM-YYYY. Duplikat berdasarkan nomor bukti atau tanggal+nominal otomatis dilewati.';
    ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF475569' } };
    const headers = ['Tanggal', 'No Bukti', 'Kode Kegiatan', 'Kode Rekening', 'Uraian', 'Penerimaan', 'Pengeluaran', 'Saldo'];
    const hRow = ws.getRow(3);
    headers.forEach((h, i) => {
      const c = hRow.getCell(i + 1);
      c.value = h;
      c.style = headerStyle;
    });
    ws.addRow([`${tahun}-12-10`, 'BPU10', '06.05.01', '5.1.02.01.01.0024', 'Contoh: Pembelian Kertas F4 & Tinta Printer Pelaporan', 0, 450000, 0]);
    ws.columns.forEach((c, i) => { c.width = i === 4 ? 42 : 17; });
  } else {
    const ws = wb.addWorksheet('Buku Pembantu Pajak', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells('A1:G1');
    ws.getCell('A1').value = `TEMPLATE IMPOR BUKU PEMBANTU PAJAK ARKAS ${tahun} — ${jRow?.nama || safeKode}`;
    ws.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FF064E3B' } };
    ws.mergeCells('A2:G2');
    ws.getCell('A2').value = 'Digunakan untuk mencocokkan dan memperbarui status SUDAH_SETOR beserta kode NTPN pada transaksi yang sudah ada.';
    ws.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF475569' } };
    const headers = ['Tanggal', 'No Bukti', 'Jenis Pajak', 'Uraian', 'Pungut/Terima', 'Setor', 'NTPN'];
    const hRow = ws.getRow(3);
    headers.forEach((h, i) => {
      const c = hRow.getCell(i + 1);
      c.value = h;
      c.style = headerStyle;
    });
    ws.addRow([`${tahun}-12-12`, 'BPU10', 'PPN', 'Setor PPN Belanja ATK Pelaporan', 0, 49500, 'NTPN-CONTOH-2612']);
    ws.columns.forEach((c, i) => { c.width = i === 3 ? 36 : 18; });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrBuf),
    filename: `Template_Impor_ARKAS_${docType}_${safeKode}_${tahun}.xlsx`,
  };
}

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.xlsx' || ext === '.pdf') {
      cb(null, true);
    } else {
      cb(new Error('Format file harus Excel (.xlsx) atau PDF (.pdf).'));
    }
  },
});

export function registerArkasImportRoutes(app: express.Express) {
  const ARKAS_WRITE_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'] as const;

  app.get('/api/arkas/import/template', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);
    const rawType = String(req.query.type || 'RKAS').toUpperCase();
    const docType: ArkasDocType = rawType === 'BKU' || rawType === 'PAJAK' ? rawType : 'RKAS';
    try {
      const { buffer, filename } = await buildArkasImportTemplate(db, jenjangId, tahun, docType);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat template Excel ARKAS.' });
    }
  });

  app.get('/api/arkas/import/history', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT a.id, a.aktivitas, a.tabel_terkait, a.waktu, a.keterangan, p.nama as operator
         FROM audit_log a
         LEFT JOIN pengguna p ON p.id = a.pengguna_id
         WHERE a.jenjang_id = ? AND a.aktivitas LIKE 'IMPORT_ARKAS_%'
         ORDER BY a.id DESC
         LIMIT 20`
      )
      .all(jenjangId);
    res.json({ history: rows });
  });

  app.post('/api/arkas/import/preview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);

    memoryUpload.single('file')(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ error: err?.message || 'Gagal menerima file unggahan.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Pilih file Excel (.xlsx) atau PDF (.pdf) hasil unduhan ARKAS 4.' });
      }
      try {
        const rawDocType = String(req.body?.docType || 'AUTO').toUpperCase();
        const docType: 'AUTO' | ArkasDocType =
          rawDocType === 'RKAS' || rawDocType === 'BKU' || rawDocType === 'PAJAK' ? rawDocType : 'AUTO';
        const sheetName = req.body?.sheetName ? String(req.body.sheetName) : undefined;
        let columnMapping: ArkasColumnMapping | undefined;
        if (req.body?.columnMapping) {
          try {
            const parsed = JSON.parse(String(req.body.columnMapping));
            if (parsed && typeof parsed === 'object') columnMapping = parsed;
          } catch {
            // ignore malformed mapping JSON
          }
        }
        const preview = await previewArkasImport(
          db,
          jenjangId,
          tahun,
          { originalname: req.file.originalname, buffer: req.file.buffer, size: req.file.size },
          { docType, sheetName, columnMapping }
        );
        res.json(preview);
      } catch (e: any) {
        res.status(400).json({ error: e?.message || 'Gagal membaca file ARKAS. Pastikan file tidak rusak atau terenkripsi.' });
      }
    });
  });

  app.post('/api/arkas/import/commit', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);
    const body = req.body || {};
    if (!Array.isArray(body.rows)) {
      return res.status(400).json({ error: 'Daftar baris hasil pratinjau tidak ditemukan.' });
    }
    try {
      const result = await commitArkasImport(db, jenjangId, tahun, actor.id, {
        docType: body.docType,
        syncMode: body.syncMode,
        fileName: body.fileName,
        updatePaguIfDifferent: Boolean(body.updatePaguIfDifferent),
        markStep7Done: body.markStep7Done !== false,
        rows: body.rows,
      });
      res.json(result);
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Gagal menyinkronkan data impor ARKAS.' });
    }
  });
}
