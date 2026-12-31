import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import {
  STORAGE_DIR,
  generateNextNumber,
  logAudit,
  previewNextNumber,
  rebuildBukuKas,
} from './db.ts';
import { normalizeDateInput } from './inputCepatLogic.ts';
import { terbilangRupiahLpj } from './lpjTemplate.ts';
import { isMadinUlaOrWustha } from './reportStage.ts';
import { getMadinRkbKategoriRows } from './rkbNphd.ts';
import { getTahapLifecycleStatus, isTargetLockedInTahap1 } from './tahapLifecycle.ts';
import { formatBkuDateDdMmYyyy, formatBkuUraian } from './bkuUraianFormat.ts';

export interface PengeluaranExcelPreviewRow {
  rowNumbers: number[];
  nomor_transaksi: string;
  auto_number: boolean;
  tanggal: string;
  kode_kategori: string;
  kategori_id: number | null;
  nama_kategori: string;
  kode_alokasi: string;
  alokasi_id: number | null;
  nama_kegiatan: string;
  uraian: string;
  nama_penerima: string;
  alamat_penerima: string;
  metode_pembayaran: 'TUNAI' | 'TRANSFER';
  jenis_pajak: string;
  tarif_pajak: number;
  subtotal: number;
  pajak: number;
  total_dibayar: number;
  melebihi_alokasi: boolean;
  items: Array<{
    nama_barang: string;
    volume: number;
    satuan: string;
    harga_satuan: number;
    diskon: number;
    pajak: number;
  }>;
  status: 'VALID' | 'WARNING' | 'ERROR';
  messages: string[];
}

export interface PengeluaranExcelImportResult {
  ok: boolean;
  mode: 'preview' | 'commit';
  totalRows: number;
  totalTransactions: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  imported: number;
  totalNominal: number;
  onlyTahap2: boolean;
  rows: PengeluaranExcelPreviewRow[];
  errors: string[];
}

function sanitizeNomorFolder(nomor: string): string {
  return String(nomor || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function cellText(cellValue: any): string {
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

function cellNum(cellValue: any): number {
  if (typeof cellValue === 'number') return Number.isFinite(cellValue) ? cellValue : 0;
  const raw = cellText(cellValue)
    .replace(/^rp\.?\s*/i, '')
    .replace(/(?:,|\.)?-+$/g, '')
    .replace(/\s+/g, '');
  if (!raw) return 0;
  // Handle Indonesian thousand separators like 1.500.000 or 1.500.000,00
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) {
    const clean = raw.replace(/\./g, '').replace(',', '.');
    const n = Number(clean);
    return Number.isFinite(n) ? n : 0;
  }
  const clean = raw.replace(/[^0-9.-]/g, '');
  const n = Number(clean);
  return Number.isFinite(n) ? n : 0;
}

function parseExcelDate(rawVal: any): { normalized: string; valid: boolean; error?: string } {
  if (rawVal instanceof Date) {
    if (Number.isNaN(rawVal.getTime())) return { normalized: '', valid: false, error: 'Tanggal Excel tidak valid.' };
    // Shift UTC hours slightly to avoid timezone off-by-one on midnight dates
    const d = new Date(rawVal.getTime() + 12 * 3600 * 1000);
    return { normalized: d.toISOString().slice(0, 10), valid: true };
  }
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 20000 && rawVal < 80000) {
    const utcDays = Math.floor(rawVal - 25569);
    const dt = new Date(utcDays * 86400 * 1000 + 12 * 3600 * 1000);
    return { normalized: dt.toISOString().slice(0, 10), valid: true };
  }
  const str = cellText(rawVal);
  if (!str) return { normalized: '', valid: false, error: 'Tanggal wajib diisi.' };
  const ddMmYyyyDash = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (ddMmYyyyDash) {
    const [, dd, mm, yyyy] = ddMmYyyyDash;
    return normalizeDateInput(`${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`);
  }
  return normalizeDateInput(str);
}

function getActiveKategoriList(db: Database.Database, jenjangId: number) {
  if (isMadinUlaOrWustha(db, jenjangId)) {
    const { rkbRows, extraRows } = getMadinRkbKategoriRows(db);
    return [...rkbRows, ...extraRows] as any[];
  }
  return db
    .prepare('SELECT * FROM kategori_belanja WHERE aktif = 1 ORDER BY kode_kategori ASC')
    .all() as any[];
}

function getActiveAlokasiList(db: Database.Database, jenjangId: number, tahun: number) {
  return db
    .prepare(
      `SELECT a.*, k.kode_kategori, k.nama_kategori,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) as terpakai
       FROM alokasi_anggaran a
       LEFT JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?
       ORDER BY a.kode_anggaran ASC, a.id ASC`
    )
    .all(jenjangId, tahun) as any[];
}

export async function buildPengeluaranExcelTemplate(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026
): Promise<{ buffer: Buffer; filename: string }> {
  const jenjang = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  const profil = db
    .prepare('SELECT nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nama_madrasah: string } | undefined;

  const isMadin = isMadinUlaOrWustha(db, jenjangId);
  const stageStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  const onlyTahap2 = Boolean(stageStatus?.onlyTahap2);

  const kats = getActiveKategoriList(db, jenjangId);
  const aloks = getActiveAlokasiList(db, jenjangId, tahun);
  const taxes = db
    .prepare('SELECT kode_pajak, nama_pajak, tarif_persen FROM konfigurasi_pajak WHERE aktif = 1 ORDER BY id ASC')
    .all() as Array<{ kode_pajak: string; nama_pajak: string; tarif_persen: number }>;

  const wb = new ExcelJS.Workbook();
  wb.creator = profil?.nama_madrasah || 'Sistem SPJ';
  wb.created = new Date();

  const ws = wb.addWorksheet('Transaksi Pengeluaran', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const headers = [
    'No',
    'No. Transaksi',
    'Tanggal (YYYY-MM-DD)',
    'Kode Kategori',
    'Kode Alokasi / Kegiatan',
    'Nama Kegiatan',
    'Uraian Transaksi',
    'Nama Toko / Penerima',
    'Alamat Toko / Penerima',
    'Metode Pembayaran',
    'Nama Barang / Jasa',
    'Volume',
    'Satuan',
    'Harga Satuan (Rp)',
    'Diskon (Rp)',
    'Jenis Pajak',
    'Tarif Pajak (%)',
  ];

  // Banner Row 1 & 2
  ws.mergeCells('A1:Q1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `TEMPLATE IMPORT TRANSAKSI PENGELUARAN — ${(profil?.nama_madrasah || jenjang?.nama || 'LEMBAGA').toUpperCase()} (TA ${tahun})`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 26;

  ws.mergeCells('A2:Q2');
  const noteCell = ws.getCell('A2');
  noteCell.value = onlyTahap2
    ? `MODE TAHAP II AKTIF: Tanggal ${tahun}-07-01 s.d. ${tahun}-12-31. Format Uraian Transaksi/BKU: "Pembayaran [Nama Barang/Jasa] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy" (multi-item: nama barang dipisahkan koma).`
    : `Petunjuk: "No. Transaksi" sama di beberapa baris digabung menjadi 1 transaksi multi-item. Format Uraian Transaksi/BKU: "Pembayaran [Nama Barang/Jasa] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy" (multi-item: nama barang dipisahkan koma).`;
  noteCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF1E293B' } };
  noteCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
  noteCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  ws.getRow(2).height = 22;

  ws.getRow(3).height = 8;

  const headerRow = ws.getRow(4);
  headerRow.values = headers;
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  const sampleDate1 = onlyTahap2 ? `${tahun}-07-15` : `${tahun}-03-10`;
  const sampleDate2 = onlyTahap2 ? `${tahun}-07-20` : `${tahun}-03-15`;
  const aloksAvailable = aloks.filter((a) => Number(a.jumlah_anggaran || 0) - Number(a.terpakai || 0) > 0);
  const firstAlok = aloksAvailable[0] || null;
  const secondAlok = aloksAvailable[1] || aloksAvailable[0] || null;
  const firstKatCode = isMadin
    ? kats[4]?.madin_kode_anggaran || kats[0]?.madin_kode_anggaran || kats[0]?.kode_kategori || 'RKB-05'
    : firstAlok?.kode_kategori || kats[0]?.kode_kategori || '5.1.5';
  const secondKatCode = isMadin
    ? kats[2]?.madin_kode_anggaran || kats[0]?.madin_kode_anggaran || kats[0]?.kode_kategori || 'RKB-03'
    : secondAlok?.kode_kategori || kats[1]?.kode_kategori || '5.1.3';

  const sampleDate1Display = formatBkuDateDdMmYyyy(sampleDate1);
  const sampleDate2Display = formatBkuDateDdMmYyyy(sampleDate2);
  const sampleRows: any[][] = [
    [
      1,
      'AUTO',
      sampleDate1,
      firstKatCode,
      firstAlok?.kode_anggaran || '',
      firstAlok?.nama_kegiatan || 'Pengelolaan Administrasi & ATK',
      `Pembayaran Kertas HVS F4 70gr Toko Alat Tulis Maju Pada Tanggal : ${sampleDate1Display}`,
      'Toko Alat Tulis Maju',
      'Kec. Bandung, Kab. Tulungagung',
      'TUNAI',
      'Kertas HVS F4 70gr',
      5,
      'Rim',
      55000,
      0,
      'NON_PAJAK',
      0,
    ],
    [
      2,
      'AUTO',
      sampleDate2,
      secondKatCode,
      secondAlok?.kode_anggaran || '',
      secondAlok?.nama_kegiatan || 'Kegiatan Pembelajaran',
      `Pembayaran Modul / Buku Pelajaran Percetakan Amanah Pada Tanggal : ${sampleDate2Display}`,
      'Percetakan Amanah',
      'Tulungagung',
      'TRANSFER',
      'Modul / Buku Pelajaran',
      20,
      'Eks',
      25000,
      0,
      'NON_PAJAK',
      0,
    ],
  ];

  sampleRows.forEach((vals, i) => {
    const r = ws.getRow(5 + i);
    r.values = vals;
    r.height = 20;
    r.eachCell((cell, colNumber) => {
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' }, italic: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNumber === 14 || colNumber === 15) {
        cell.numFmt = '#,##0';
      }
    });
  });

  // Data validation on Metode Pembayaran (J) & Jenis Pajak (P) for rows 5..205
  for (let rowIdx = 5; rowIdx <= 205; rowIdx++) {
    ws.getCell(`J${rowIdx}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"TUNAI,TRANSFER"'],
      showErrorMessage: true,
      errorTitle: 'Metode Tidak Valid',
      error: 'Pilih TUNAI atau TRANSFER.',
    };
    ws.getCell(`P${rowIdx}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"NON_PAJAK,PPN,PPH_21,PPH_22,PPH_23"'],
      showErrorMessage: true,
      errorTitle: 'Jenis Pajak Tidak Valid',
      error: 'Pilih NON_PAJAK, PPN, PPH_21, PPH_22, atau PPH_23.',
    };
  }

  ws.columns = [
    { width: 6 },  // No
    { width: 18 }, // No. Transaksi
    { width: 19 }, // Tanggal
    { width: 15 }, // Kode Kategori
    { width: 22 }, // Kode Alokasi
    { width: 32 }, // Nama Kegiatan
    { width: 42 }, // Uraian
    { width: 26 }, // Nama Penerima
    { width: 26 }, // Alamat Penerima
    { width: 18 }, // Metode
    { width: 28 }, // Nama Barang
    { width: 10 }, // Volume
    { width: 12 }, // Satuan
    { width: 18 }, // Harga Satuan
    { width: 14 }, // Diskon
    { width: 16 }, // Jenis Pajak
    { width: 15 }, // Tarif Pajak
  ];

  // Sheet 2: Referensi & Petunjuk
  const ref = wb.addWorksheet('Referensi & Petunjuk');
  ref.addRow([`REFERENSI PENGISIAN IMPOR TRANSAKSI PENGELUARAN — ${profil?.nama_madrasah || jenjang?.nama || ''} (TA ${tahun})`]).font = {
    bold: true,
    size: 12,
    color: { argb: 'FF14532D' },
  };
  ref.addRow([
    'Aturan Umum',
    '1. Kolom wajib: Tanggal, Uraian Transaksi, Nama Toko/Penerima, Volume (>0), Harga Satuan (>0).',
  ]);
  ref.addRow([
    'No. Transaksi',
    `Kosongkan atau isi "AUTO" untuk penomoran otomatis (contoh berikutnya: ${previewNextNumber(db, 'TRANSAKSI', jenjangId, tahun)}). Jika Anda mengisi kode grup/nomor transaksi yang SAMA pada beberapa baris berurutan di tanggal yang sama, baris tersebut digabung menjadi 1 transaksi multi-item.`,
  ]);
  ref.addRow([
    'Format Uraian Transaksi / BKU',
    'Wajib berformat: "Pembayaran [Nama Barang/Jasa] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy". Untuk transaksi multi-item, sistem otomatis menyusun kolom Uraian Transaksi dengan menggabungkan seluruh Nama Barang/Jasa dipisahkan tanda koma (,).',
  ]);
  ref.addRow([
    'Format Tanggal',
    `Gunakan format YYYY-MM-DD (contoh: ${sampleDate1}) atau DD/MM/YYYY. ${onlyTahap2 ? `Saat ini Tahap I sudah ditutup, sehingga hanya tanggal Tahap II (${tahun}-07-01 s.d. ${tahun}-12-31) yang diizinkan.` : `Sesuaikan tanggal dengan Tahun Anggaran ${tahun}.`}`,
  ]);
  ref.addRow([]);

  const katHeader = ref.addRow([
    isMadin ? 'Kode Pos NPHD / Kode Kategori' : 'Kode Kategori',
    'Nama Kategori Belanja',
    isMadin ? 'Rincian Program/Kegiatan (Format NPHD)' : 'Komponen Juknis',
  ]);
  katHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  katHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  });
  for (const k of kats) {
    ref.addRow([
      isMadin && k.madin_kode_anggaran ? `${k.madin_kode_anggaran} (atau ${k.kode_kategori})` : k.kode_kategori,
      k.nama_kategori,
      k.madin_rkb_uraian || k.komponen_juknis || '',
    ]);
  }

  ref.addRow([]);
  const alokHeader = ref.addRow(['Kode Alokasi', 'Nama Kegiatan', 'Kategori', 'Anggaran (Rp)', 'Sisa Anggaran (Rp)']);
  alokHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  alokHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
  });
  if (aloks.length === 0) {
    ref.addRow(['(Belum ada alokasi anggaran untuk tahun ini)', '', '', 0, 0]);
  } else {
    for (const a of aloks) {
      const sisa = Number(a.jumlah_anggaran || 0) - Number(a.terpakai || 0);
      const r = ref.addRow([a.kode_anggaran, a.nama_kegiatan, a.kode_kategori || '', Number(a.jumlah_anggaran || 0), sisa]);
      r.getCell(4).numFmt = '#,##0';
      r.getCell(5).numFmt = '#,##0';
    }
  }

  ref.addRow([]);
  const taxHeader = ref.addRow(['Kode Pajak', 'Nama Pajak', 'Tarif Default (%)']);
  taxHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  taxHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  });
  for (const t of taxes) {
    ref.addRow([t.kode_pajak, t.nama_pajak, Number(t.tarif_persen || 0)]);
  }

  ref.columns = [{ width: 28 }, { width: 44 }, { width: 52 }, { width: 18 }, { width: 20 }];

  const kodeSafe = String(jenjang?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    buffer: buf,
    filename: `Template_Transaksi_Pengeluaran_${kodeSafe}_${tahun}.xlsx`,
  };
}

function findHeaderRowAndCols(ws: ExcelJS.Worksheet): { headerRowIdx: number; colMap: Record<string, number> } | null {
  const maxScan = Math.min(12, ws.rowCount || 12);
  for (let rIdx = 1; rIdx <= maxScan; rIdx++) {
    const row = ws.getRow(rIdx);
    const map: Record<string, number> = {};
    for (let c = 1; c <= Math.max(20, row.cellCount); c++) {
      const raw = cellText(row.getCell(c).value).toLowerCase().replace(/\s+/g, ' ').trim();
      if (!raw) continue;
      if (raw === 'no' || raw === 'no.') map.no = c;
      else if (raw.includes('no. transaksi') || raw.includes('no transaksi') || raw.includes('nomor transaksi')) map.nomor = c;
      else if (raw.includes('tanggal')) map.tanggal = c;
      else if (raw.includes('kode kategori') || raw === 'kategori') map.kategori = c;
      else if (raw.includes('kode alokasi') || raw === 'alokasi' || raw.includes('kode anggaran')) map.alokasi = c;
      else if (raw.includes('nama kegiatan') || raw === 'kegiatan') map.namaKegiatan = c;
      else if (raw.includes('uraian')) map.uraian = c;
      else if (raw.includes('nama toko') || raw.includes('penerima') || raw.includes('toko')) {
        if (raw.includes('alamat')) map.alamatPenerima = c;
        else if (!map.namaPenerima) map.namaPenerima = c;
      } else if (raw.includes('alamat')) map.alamatPenerima = c;
      else if (raw.includes('metode')) map.metode = c;
      else if (raw.includes('nama barang') || raw.includes('rincian barang')) map.namaBarang = c;
      else if (raw === 'volume' || raw === 'qty' || raw === 'jumlah') {
        if (!raw.includes('harga')) map.volume = c;
      } else if (raw === 'satuan') map.satuan = c;
      else if (raw.includes('harga')) map.harga = c;
      else if (raw.includes('diskon')) map.diskon = c;
      else if (raw.includes('jenis pajak') || raw === 'pajak') map.jenisPajak = c;
      else if (raw.includes('tarif pajak') || raw.includes('tarif')) map.tarifPajak = c;
    }
    if (map.tanggal && (map.uraian || map.namaBarang) && (map.harga || map.namaPenerima)) {
      return { headerRowIdx: rIdx, colMap: map };
    }
  }
  return null;
}

export function importPengeluaranFromWorkbook(
  db: Database.Database,
  actorId: number,
  jenjangId: number,
  tahun: number,
  wb: ExcelJS.Workbook,
  options: {
    mode?: 'preview' | 'commit';
    buatKwitansi?: boolean;
    buatNota?: boolean;
    allowOverrun?: boolean;
  } = {}
): PengeluaranExcelImportResult {
  const mode = options.mode === 'commit' ? 'commit' : 'preview';
  const buatKwitansi = options.buatKwitansi !== false;
  const buatNota = options.buatNota !== false;
  const allowOverrun = Boolean(options.allowOverrun);

  const stageStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  const onlyTahap2 = Boolean(stageStatus?.onlyTahap2);

  // Locate target worksheet
  let targetWs: ExcelJS.Worksheet | undefined =
    wb.getWorksheet('Transaksi Pengeluaran') || wb.worksheets.find((s) => /pengeluaran|transaksi/i.test(s.name));
  let detected = targetWs ? findHeaderRowAndCols(targetWs) : null;
  if (!detected) {
    for (const s of wb.worksheets) {
      if (/referensi|petunjuk/i.test(s.name)) continue;
      const attempt = findHeaderRowAndCols(s);
      if (attempt) {
        targetWs = s;
        detected = attempt;
        break;
      }
    }
  }

  if (!targetWs || !detected) {
    throw new Error(
      'Header kolom template tidak dikenali. Gunakan file hasil "Download Template Excel (.xlsx)" dari menu Transaksi Pengeluaran.'
    );
  }

  const { headerRowIdx, colMap } = detected;
  const kats = getActiveKategoriList(db, jenjangId);
  const allKats = db.prepare('SELECT * FROM kategori_belanja ORDER BY kode_kategori ASC').all() as any[];
  const aloks = getActiveAlokasiList(db, jenjangId, tahun);
  const taxes = db
    .prepare('SELECT kode_pajak, tarif_persen FROM konfigurasi_pajak WHERE aktif = 1')
    .all() as Array<{ kode_pajak: string; tarif_persen: number }>;
  const existingTrxNumbers = new Set(
    (
      db.prepare('SELECT UPPER(nomor_transaksi) as n FROM transaksi').all() as Array<{
        n: string;
      }>
    ).map((r) => r.n)
  );
  const validKategoriIds = new Set(allKats.map((k) => Number(k.id)));
  const actorExists = Boolean(db.prepare('SELECT 1 FROM pengguna WHERE id = ? LIMIT 1').get(actorId));
  const safeActorId = actorExists ? actorId : null;

  const katByKey = new Map<string, any>();
  for (const k of [...kats, ...allKats]) {
    const code = String(k.kode_kategori || '').trim().toUpperCase();
    if (code && !katByKey.has(code)) katByKey.set(code, k);
    const name = String(k.nama_kategori || '').trim().toUpperCase();
    if (name && !katByKey.has(name)) katByKey.set(name, k);
    if (k.madin_kode_anggaran) katByKey.set(String(k.madin_kode_anggaran).trim().toUpperCase(), k);
    if (k.madin_rkb_no) {
      katByKey.set(String(k.madin_rkb_no).trim(), k);
      katByKey.set(`POS ${k.madin_rkb_no}`, k);
    }
  }

  const alokByKey = new Map<string, any>();
  const alokRemaining = new Map<number, number>();
  for (const a of aloks) {
    alokByKey.set(String(a.kode_anggaran || '').trim().toUpperCase(), a);
    alokByKey.set(String(a.nama_kegiatan || '').trim().toUpperCase(), a);
    alokRemaining.set(Number(a.id), Number(a.jumlah_anggaran || 0) - Number(a.terpakai || 0));
  }

  const taxRateMap = new Map<string, number>();
  for (const t of taxes) {
    taxRateMap.set(String(t.kode_pajak || '').toUpperCase(), Number(t.tarif_persen || 0));
  }

  interface RawParsedRow {
    rowNumber: number;
    nomorRaw: string;
    tanggalRaw: any;
    kategoriRaw: string;
    alokasiRaw: string;
    namaKegiatanRaw: string;
    uraianRaw: string;
    namaPenerimaRaw: string;
    alamatPenerimaRaw: string;
    metodeRaw: string;
    namaBarangRaw: string;
    volumeRaw: any;
    satuanRaw: string;
    hargaRaw: any;
    diskonRaw: any;
    jenisPajakRaw: string;
    tarifPajakRaw: any;
  }

  const rawRows: RawParsedRow[] = [];
  for (let rIdx = headerRowIdx + 1; rIdx <= targetWs.rowCount; rIdx++) {
    const row = targetWs.getRow(rIdx);
    const get = (col?: number) => (col ? row.getCell(col).value : undefined);
    const getStr = (col?: number) => cellText(get(col));

    const tanggalRaw = get(colMap.tanggal);
    const uraianRaw = getStr(colMap.uraian);
    const namaBarangRaw = getStr(colMap.namaBarang);
    const namaPenerimaRaw = getStr(colMap.namaPenerima);
    const hargaRaw = get(colMap.harga);

    // Skip blank rows
    if (!cellText(tanggalRaw) && !uraianRaw && !namaBarangRaw && !namaPenerimaRaw && cellNum(hargaRaw) === 0) {
      continue;
    }

    rawRows.push({
      rowNumber: rIdx,
      nomorRaw: getStr(colMap.nomor),
      tanggalRaw,
      kategoriRaw: getStr(colMap.kategori),
      alokasiRaw: getStr(colMap.alokasi),
      namaKegiatanRaw: getStr(colMap.namaKegiatan),
      uraianRaw,
      namaPenerimaRaw,
      alamatPenerimaRaw: getStr(colMap.alamatPenerima),
      metodeRaw: getStr(colMap.metode),
      namaBarangRaw,
      volumeRaw: get(colMap.volume),
      satuanRaw: getStr(colMap.satuan),
      hargaRaw,
      diskonRaw: get(colMap.diskon),
      jenisPajakRaw: getStr(colMap.jenisPajak),
      tarifPajakRaw: get(colMap.tarifPajak),
    });
  }

  if (rawRows.length === 0) {
    throw new Error('Tidak ada baris data transaksi yang diisi di dalam file Excel.');
  }

  // Group rows if they share the same explicit No. Transaksi (non-blank and not 'AUTO')
  const grouped: Array<{ key: string; explicitNomor: string; rows: RawParsedRow[] }> = [];
  const groupIdxMap = new Map<string, number>();

  for (const rr of rawRows) {
    const normNo = rr.nomorRaw.trim();
    const isAuto = !normNo || /^auto$/i.test(normNo);
    if (!isAuto) {
      const k = normNo.toUpperCase();
      if (groupIdxMap.has(k)) {
        grouped[groupIdxMap.get(k)!].rows.push(rr);
        continue;
      }
      groupIdxMap.set(k, grouped.length);
      grouped.push({ key: k, explicitNomor: normNo, rows: [rr] });
    } else {
      grouped.push({ key: `__ROW_${rr.rowNumber}`, explicitNomor: '', rows: [rr] });
    }
  }

  const parsedTransactions: PengeluaranExcelPreviewRow[] = [];
  const errors: string[] = [];

  for (const grp of grouped) {
    const first = grp.rows[0];
    const rowLabel = grp.rows.length > 1 ? `Baris ${grp.rows.map((r) => r.rowNumber).join(', ')}` : `Baris ${first.rowNumber}`;
    const messages: string[] = [];
    let hasError = false;
    let hasWarning = false;

    const dateCheck = parseExcelDate(first.tanggalRaw);
    const tanggal = dateCheck.normalized;
    if (!dateCheck.valid || !tanggal) {
      hasError = true;
      messages.push(dateCheck.error || 'Format tanggal tidak valid.');
    } else {
      if (Number(tanggal.slice(0, 4)) !== tahun) {
        hasError = true;
        messages.push(`Tanggal ${tanggal} tidak sesuai dengan Tahun Anggaran aktif (${tahun}).`);
      } else if (isTargetLockedInTahap1(db, jenjangId, tahun, tanggal)) {
        hasError = true;
        messages.push(`Tanggal ${tanggal} termasuk Tahap I yang sudah ditutup/diarsipkan.`);
      }
    }

    const autoNumber = !grp.explicitNomor;
    const nomorDisplay = autoNumber ? '(Otomatis)' : grp.explicitNomor;
    if (!autoNumber && existingTrxNumbers.has(grp.explicitNomor.toUpperCase())) {
      hasError = true;
      messages.push(`Nomor transaksi "${grp.explicitNomor}" sudah terdaftar di database.`);
    }

    // Resolve Alokasi & Kategori
    let alokMatch: any = null;
    if (first.alokasiRaw) {
      const aKey = first.alokasiRaw.trim().toUpperCase();
      alokMatch = alokByKey.get(aKey) || aloks.find((a) => String(a.kode_anggaran || '').toUpperCase().startsWith(aKey));
      if (!alokMatch) {
        hasError = true;
        messages.push(`Kode/Nama Alokasi "${first.alokasiRaw}" tidak ditemukan pada TA ${tahun}.`);
      }
    }

    let katMatch: any = null;
    if (first.kategoriRaw) {
      const kKey = first.kategoriRaw.trim().toUpperCase().replace(/\s*\(.*\)$/, '');
      katMatch = katByKey.get(kKey);
      if (!katMatch) {
        hasError = true;
        messages.push(`Kode/Nama Kategori "${first.kategoriRaw}" tidak ditemukan.`);
      }
    } else if (alokMatch?.kategori_id) {
      katMatch = allKats.find((k) => Number(k.id) === Number(alokMatch.kategori_id)) || null;
    } else if (kats[0]) {
      katMatch = kats[0];
      hasWarning = true;
      messages.push(`Kategori kosong — diarahkan default ke ${katMatch.kode_kategori}.`);
    }

    const rawFallbackUraian = (first.uraianRaw || first.namaBarangRaw || '').trim();
    if (!rawFallbackUraian) {
      hasError = true;
      messages.push('Uraian transaksi wajib diisi.');
    }
    const namaPenerima = first.namaPenerimaRaw.trim();
    if (!namaPenerima) {
      hasError = true;
      messages.push('Nama toko / penerima wajib diisi.');
    }

    const metodeClean = first.metodeRaw.trim().toUpperCase();
    let metodePembayaran: 'TUNAI' | 'TRANSFER' = 'TUNAI';
    if (!metodeClean || metodeClean === 'TUNAI' || metodeClean === 'CASH' || metodeClean === 'KAS') {
      metodePembayaran = 'TUNAI';
    } else if (metodeClean === 'TRANSFER' || metodeClean === 'BANK' || metodeClean === 'TRF') {
      metodePembayaran = 'TRANSFER';
    } else {
      hasError = true;
      messages.push(`Metode pembayaran "${first.metodeRaw}" harus TUNAI atau TRANSFER.`);
    }

    const items: PengeluaranExcelPreviewRow['items'] = [];
    let subtotalSum = 0;

    for (const r of grp.rows) {
      const itemNama = (r.namaBarangRaw || r.uraianRaw || rawFallbackUraian).trim();
      const volRaw = cellText(r.volumeRaw) === '' ? 1 : cellNum(r.volumeRaw);
      const volume = Number.isFinite(volRaw) ? volRaw : 0;
      const satuan = r.satuanRaw.trim() || 'Paket';
      const hargaSatuan = cellNum(r.hargaRaw);
      const diskon = cellNum(r.diskonRaw);

      if (volume <= 0) {
        hasError = true;
        messages.push(`Baris ${r.rowNumber}: Volume harus lebih dari 0.`);
      }
      if (hargaSatuan < 0 || diskon < 0) {
        hasError = true;
        messages.push(`Baris ${r.rowNumber}: Harga satuan dan diskon tidak boleh negatif.`);
      }
      const lineSub = Math.max(0, volume * hargaSatuan - diskon);
      subtotalSum += lineSub;
      items.push({
        nama_barang: itemNama || rawFallbackUraian,
        volume: volume > 0 ? volume : 1,
        satuan,
        harga_satuan: Math.max(0, hargaSatuan),
        diskon: Math.max(0, diskon),
        pajak: 0,
      });
    }

    // Format Kolom Uraian Transaksi sama persis dengan format BKU:
    // Pembayaran [Nama Barang/Jasa (digabung koma jika multi-item)] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy
    const hasExplicitItemNames = grp.rows.some((r) => Boolean(r.namaBarangRaw.trim()));
    const uraian = rawFallbackUraian
      ? formatBkuUraian({
          itemNames: hasExplicitItemNames ? items.map((it) => it.nama_barang) : undefined,
          fallbackUraian: rawFallbackUraian,
          namaRekanan: namaPenerima,
          tanggal,
        })
      : '';

    const jenisPajakRaw = first.jenisPajakRaw.trim().toUpperCase().replace(/\s+/g, '_');
    const jenisPajak =
      !jenisPajakRaw || jenisPajakRaw === 'NON_PAJAK' || jenisPajakRaw === 'TIDAK_ADA' || jenisPajakRaw === '0'
        ? 'NON_PAJAK'
        : jenisPajakRaw;

    let tarifPajak = 0;
    if (jenisPajak !== 'NON_PAJAK') {
      const rawTarifText = cellText(first.tarifPajakRaw);
      tarifPajak = rawTarifText !== '' ? cellNum(first.tarifPajakRaw) : taxRateMap.get(jenisPajak) ?? 0;
      if (tarifPajak < 0) {
        hasError = true;
        messages.push('Tarif pajak tidak boleh negatif.');
      }
    }

    const pajakNominal = jenisPajak !== 'NON_PAJAK' ? Math.round((subtotalSum * tarifPajak) / 100) : 0;
    const totalDibayar = subtotalSum + pajakNominal;

    if (totalDibayar <= 0) {
      hasError = true;
      messages.push('Total pembayaran harus lebih dari Rp0 (periksa Volume & Harga Satuan).');
    }

    let melebihiAlokasi = false;
    if (alokMatch && totalDibayar > 0) {
      const alokId = Number(alokMatch.id);
      const rem = alokRemaining.get(alokId) ?? 0;
      if (totalDibayar > rem) {
        melebihiAlokasi = true;
        if (!allowOverrun) {
          hasError = true;
          messages.push(
            `Total Rp${totalDibayar.toLocaleString('id-ID')} melebihi sisa alokasi ${alokMatch.kode_anggaran} (Sisa: Rp${rem.toLocaleString('id-ID')}). Centang opsi izinkan melebihi alokasi jika ingin mengajukan dengan persetujuan khusus.`
          );
        } else {
          hasWarning = true;
          messages.push(`Melebihi sisa alokasi ${alokMatch.kode_anggaran} (akan ditandai perlu persetujuan khusus).`);
        }
      }
      alokRemaining.set(alokId, rem - totalDibayar);
    }

    if (hasError) {
      errors.push(`${rowLabel}: ${messages.join(' ')}`);
    }

    const namaKegiatan = (
      first.namaKegiatanRaw ||
      alokMatch?.nama_kegiatan ||
      katMatch?.nama_kategori ||
      uraian
    ).trim();

    parsedTransactions.push({
      rowNumbers: grp.rows.map((r) => r.rowNumber),
      nomor_transaksi: nomorDisplay,
      auto_number: autoNumber,
      tanggal,
      kode_kategori: katMatch?.madin_kode_anggaran || katMatch?.kode_kategori || '',
      kategori_id: katMatch && validKategoriIds.has(Number(katMatch.id)) ? Number(katMatch.id) : null,
      nama_kategori: katMatch?.nama_kategori || '',
      kode_alokasi: alokMatch?.kode_anggaran || '',
      alokasi_id: alokMatch ? Number(alokMatch.id) : null,
      nama_kegiatan: namaKegiatan,
      uraian,
      nama_penerima: namaPenerima,
      alamat_penerima: first.alamatPenerimaRaw.trim(),
      metode_pembayaran: metodePembayaran,
      jenis_pajak: jenisPajak,
      tarif_pajak: tarifPajak,
      subtotal: subtotalSum,
      pajak: pajakNominal,
      total_dibayar: totalDibayar,
      melebihi_alokasi: melebihiAlokasi,
      items,
      status: hasError ? 'ERROR' : hasWarning ? 'WARNING' : 'VALID',
      messages,
    });
  }

  const validCount = parsedTransactions.filter((t) => t.status === 'VALID').length;
  const warningCount = parsedTransactions.filter((t) => t.status === 'WARNING').length;
  const errorCount = parsedTransactions.filter((t) => t.status === 'ERROR').length;
  const totalNominal = parsedTransactions.reduce((s, t) => s + (t.status !== 'ERROR' ? t.total_dibayar : 0), 0);

  if (mode === 'preview') {
    return {
      ok: errorCount === 0,
      mode: 'preview',
      totalRows: rawRows.length,
      totalTransactions: parsedTransactions.length,
      validCount,
      warningCount,
      errorCount,
      imported: 0,
      totalNominal,
      onlyTahap2,
      rows: parsedTransactions,
      errors,
    };
  }

  if (errorCount > 0) {
    return {
      ok: false,
      mode: 'commit',
      totalRows: rawRows.length,
      totalTransactions: parsedTransactions.length,
      validCount,
      warningCount,
      errorCount,
      imported: 0,
      totalNominal: 0,
      onlyTahap2,
      rows: parsedTransactions,
      errors,
    };
  }

  const profil = db
    .prepare('SELECT nama_madrasah, nama_bendahara FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nama_madrasah?: string; nama_bendahara?: string } | undefined;

  const commitBatch = db.transaction(() => {
    const insTrx = db.prepare(
      `INSERT INTO transaksi (
        jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
        uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
        status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
      ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', 'BELUM_LENGKAP', 'MENUNGGU', ?, ?, ?)`
    );
    const insItem = db.prepare(
      `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insPajak = db.prepare(
      `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
       VALUES (?, ?, ?, ?, ?, ?, 'BELUM_SETOR')`
    );
    const insKwitansi = db.prepare(
      `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'F4')`
    );
    const insNota = db.prepare(
      `INSERT INTO nota (jenjang_id, transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
    );

    let importedCount = 0;
    for (const tx of parsedTransactions) {
      const trxNomor = tx.auto_number
        ? generateNextNumber(db, 'TRANSAKSI', jenjangId, tahun)
        : tx.nomor_transaksi;
      tx.nomor_transaksi = trxNomor;

      const archiveRel = path.join('bukti_transaksi', `jenjang_${jenjangId}`, sanitizeNomorFolder(trxNomor));
      const archiveAbs = path.join(STORAGE_DIR, archiveRel);
      if (!fs.existsSync(archiveAbs)) fs.mkdirSync(archiveAbs, { recursive: true });

      const info = insTrx.run(
        jenjangId,
        tahun,
        trxNomor,
        tx.tanggal,
        tx.kategori_id,
        tx.alokasi_id,
        tx.nama_kegiatan,
        tx.uraian,
        tx.nama_penerima,
        tx.alamat_penerima,
        tx.metode_pembayaran,
        tx.subtotal,
        tx.pajak,
        tx.total_dibayar,
        tx.melebihi_alokasi ? 1 : 0,
        archiveRel,
        safeActorId
      );
      const trxId = Number(info.lastInsertRowid);

      for (const it of tx.items) {
        const sub = Math.max(0, it.volume * it.harga_satuan - it.diskon);
        insItem.run(jenjangId, trxId, it.nama_barang, it.volume, it.satuan, it.harga_satuan, it.diskon, it.pajak, sub);
      }

      if (tx.jenis_pajak !== 'NON_PAJAK' && tx.pajak > 0) {
        insPajak.run(jenjangId, trxId, tx.jenis_pajak, tx.subtotal, tx.tarif_pajak, tx.pajak);
      }

      if (buatKwitansi) {
        const kwtNo = generateNextNumber(db, 'KWITANSI', jenjangId, tahun);
        insKwitansi.run(
          jenjangId,
          trxId,
          kwtNo,
          tx.tanggal,
          `Bendahara ${profil?.nama_madrasah || 'Madrasah Miftahul Ulum'}`,
          tx.total_dibayar,
          terbilangRupiahLpj(tx.total_dibayar),
          tx.uraian,
          tx.nama_penerima
        );
      }

      if (buatNota) {
        const notaNo = generateNextNumber(db, 'NOTA', jenjangId, tahun);
        insNota.run(
          jenjangId,
          trxId,
          notaNo,
          tx.tanggal,
          tx.nama_penerima,
          tx.alamat_penerima,
          profil?.nama_bendahara || profil?.nama_madrasah || 'Bendahara Madrasah',
          tx.subtotal,
          tx.pajak,
          tx.total_dibayar
        );
      }

      importedCount++;
    }

    logAudit(
      db,
      safeActorId,
      'IMPORT_EXCEL_PENGELUARAN',
      'transaksi',
      null,
      `Impor massal Excel ${importedCount} transaksi pengeluaran TA ${tahun} (Total Rp${totalNominal})`,
      jenjangId
    );
    return importedCount;
  });

  const imported = commitBatch();
  rebuildBukuKas(db, jenjangId, tahun);
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore if another reader holds a lock
  }

  return {
    ok: true,
    mode: 'commit',
    totalRows: rawRows.length,
    totalTransactions: parsedTransactions.length,
    validCount,
    warningCount,
    errorCount: 0,
    imported,
    totalNominal,
    onlyTahap2,
    rows: parsedTransactions,
    errors: [],
  };
}
