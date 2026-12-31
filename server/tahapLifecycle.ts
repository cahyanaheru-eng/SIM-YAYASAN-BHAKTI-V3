import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import type express from 'express';
import { STORAGE_DIR, logAudit, rebuildBukuKas } from './db.ts';
import type { ActorContext } from './auth.ts';
import {
  buildBkuSheetData,
  checkSpjCompleteness,
  generateSpjLengkapPdf,
} from './reports.ts';
import {
  getTahapInfo,
  isTahap1Closed,
  isTahap2PencairanRow,
} from './reportStage.ts';

export { isTahap1Closed, isTahap2PencairanRow };

export type TahapCloseStatus = 'TERBUKA' | 'DITUTUP_DIARSIPKAN';

export interface Tahap1Snapshot {
  total_penerimaan: number;
  total_pengeluaran: number;
  saldo_akhir_bku: number;
  saldo_akhir_kas: number;
  saldo_akhir_bank: number;
  jumlah_transaksi: number;
  completeness: ReturnType<typeof checkSpjCompleteness>;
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
    status: TahapCloseStatus;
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
  liveTahap1: Tahap1Snapshot;
  onlyTahap2: boolean;
  activeStage: 'TAHAP_1' | 'TAHAP_2';
  allowedDateMin: string;
  allowedDateMax: string;
}


export function isDateInTahap1(dateIso: string | null | undefined, tahun: number): boolean {
  const d = String(dateIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return d >= `${tahun}-01-01` && d <= `${tahun}-06-30`;
}

export function getTahap2DisbursementSummary(
  db: Database.Database,
  jenjangId: number,
  tahun: number
) {
  const rows = db
    .prepare(
      `SELECT id, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, status
       FROM pencairan_dana
       WHERE jenjang_id = ? AND tahun = ?
       ORDER BY tanggal_pencairan ASC, id ASC`
    )
    .all(jenjangId, tahun) as any[];

  const matched = rows.filter((r) => isTahap2PencairanRow(r, tahun));
  const total = matched.reduce((s, r) => s + Number(r.jumlah || 0), 0);
  return {
    tahap2Disbursed: matched.length > 0,
    totalTahap2Pencairan: total,
    pencairanTahap2Rows: matched.map((r) => ({
      id: Number(r.id),
      tahap: String(r.tahap || ''),
      nomor_sp2d: String(r.nomor_sp2d || ''),
      tanggal_pencairan: String(r.tanggal_pencairan || ''),
      jumlah: Number(r.jumlah || 0),
      bank_tujuan: String(r.bank_tujuan || ''),
    })),
  };
}

export function computeTahap1Snapshot(
  db: Database.Database,
  jenjangId: number,
  tahun: number
): Tahap1Snapshot {
  const stage1 = getTahapInfo('TAHAP_1', tahun);
  const bkuSheet = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, 'TAHAP_1');

  const kasNet = db
    .prepare(
      `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as net
       FROM buku_kas
       WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?`
    )
    .get(jenjangId, tahun, stage1.startIso, stage1.endIso) as { net: number } | undefined;

  const bankNet = db
    .prepare(
      `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as net
       FROM buku_kas
       WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?`
    )
    .get(jenjangId, tahun, stage1.startIso, stage1.endIso) as { net: number } | undefined;

  const trxCountRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM transaksi
       WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN' AND tanggal >= ? AND tanggal <= ?`
    )
    .get(jenjangId, tahun, stage1.startIso, stage1.endIso) as { c: number } | undefined;

  const completeness = checkSpjCompleteness(db, jenjangId, tahun, 'TAHAP_1');

  return {
    total_penerimaan: Number(bkuSheet.jumlahPenerimaan || 0),
    total_pengeluaran: Number(bkuSheet.jumlahPengeluaran || 0),
    saldo_akhir_bku: Number(bkuSheet.saldoAkhir || 0),
    saldo_akhir_kas: Number(kasNet?.net || 0),
    saldo_akhir_bank: Number(bankNet?.net || 0),
    jumlah_transaksi: Number(trxCountRow?.c || 0),
    completeness,
  };
}

function safeParseJsonObject(raw: any): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function resolveSafeArsipAbsPath(relPath: string | null | undefined): string | null {
  const cleaned = String(relPath || '').trim().replace(/^\/+/, '');
  if (!cleaned) return null;
  const storageRoot = path.resolve(STORAGE_DIR);
  const abs = path.resolve(storageRoot, cleaned);
  if (!abs.startsWith(storageRoot + path.sep)) return null;
  return abs;
}


export function getTahapLifecycleStatus(
  db: Database.Database,
  jenjangId: number,
  tahun: number
): TahapLifecycleStatus {
  const disbursement = getTahap2DisbursementSummary(db, jenjangId, tahun);
  const liveTahap1 = computeTahap1Snapshot(db, jenjangId, tahun);

  const row = db
    .prepare("SELECT * FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHAP_1' LIMIT 1")
    .get(jenjangId, tahun) as any;

  const status: TahapCloseStatus =
    row?.status === 'DITUTUP_DIARSIPKAN' ? 'DITUTUP_DIARSIPKAN' : 'TERBUKA';
  const relPdf = String(row?.arsip_pdf_path || '');
  const absPdf = resolveSafeArsipAbsPath(relPdf);
  const hasArsipPdf = Boolean(absPdf && fs.existsSync(absPdf));
  const onlyTahap2 = status === 'DITUTUP_DIARSIPKAN';

  return {
    tahun,
    jenjangId,
    tahap2Disbursed: disbursement.tahap2Disbursed,
    totalTahap2Pencairan: disbursement.totalTahap2Pencairan,
    pencairanTahap2Rows: disbursement.pencairanTahap2Rows,
    tahap1: {
      status,
      closed_at: String(row?.closed_at || ''),
      closed_by: row?.closed_by ? Number(row.closed_by) : null,
      closed_by_nama: String(row?.closed_by_nama || ''),
      arsip_pdf_path: relPdf,
      hasArsipPdf,
      total_penerimaan: row ? Number(row.total_penerimaan || 0) : liveTahap1.total_penerimaan,
      total_pengeluaran: row ? Number(row.total_pengeluaran || 0) : liveTahap1.total_pengeluaran,
      saldo_akhir_bku: row ? Number(row.saldo_akhir_bku || 0) : liveTahap1.saldo_akhir_bku,
      saldo_akhir_kas: row ? Number(row.saldo_akhir_kas || 0) : liveTahap1.saldo_akhir_kas,
      saldo_akhir_bank: row ? Number(row.saldo_akhir_bank || 0) : liveTahap1.saldo_akhir_bank,
      jumlah_transaksi: row ? Number(row.jumlah_transaksi || 0) : liveTahap1.jumlah_transaksi,
      catatan: String(row?.catatan || ''),
      reopened_at: String(row?.reopened_at || ''),
      meta: safeParseJsonObject(row?.arsip_meta_json),
    },
    liveTahap1,
    onlyTahap2,
    activeStage: onlyTahap2 ? 'TAHAP_2' : 'TAHAP_1',
    allowedDateMin: onlyTahap2 ? `${tahun}-07-01` : `${tahun}-01-01`,
    allowedDateMax: `${tahun}-12-31`,
  };
}

export function isTargetLockedInTahap1(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  target: string | { date?: string | null; tahap?: string | null }
): boolean {
  if (!isTahap1Closed(db, jenjangId, tahun)) return false;

  const dateVal = typeof target === 'string' ? target : target?.date || '';
  const tahapVal = typeof target === 'string' ? target : target?.tahap || '';

  const normalizedStage = String(tahapVal || '').trim().toUpperCase();
  if (
    normalizedStage === 'TAHAP_1' ||
    /^(?:TAHAP|THP)\s*(?:1|I)$/i.test(normalizedStage) ||
    normalizedStage === '1'
  ) {
    return true;
  }

  const d = String(dateVal || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return d < `${tahun}-07-01`;
  }

  return false;
}

export function assertStageMutationAllowed(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  target: string | { date?: string | null; tahap?: string | null },
  res: express.Response,
  actionLabel = 'perubahan data'
): boolean {
  if (!isTargetLockedInTahap1(db, jenjangId, tahun, target)) {
    return true;
  }
  res.status(409).json({
    error: `Tidak dapat melakukan ${actionLabel} pada periode Tahap I (Januari–Juni ${tahun}) karena Laporan SPJ Tahap I telah ditutup dan diarsipkan. Periode transaksi & pembukuan kini dibuka khusus untuk pengisian LPJ Tahap II (01 Juli – 31 Desember ${tahun}).`,
    lockedTahap1: true,
    onlyTahap2: true,
    allowedDateMin: `${tahun}-07-01`,
    allowedDateMax: `${tahun}-12-31`,
  });
  return false;
}

export async function closeAndArchiveTahap1(
  db: Database.Database,
  params: {
    jenjangId: number;
    tahun: number;
    actor: Pick<ActorContext, 'id' | 'nama'>;
    catatan?: string;
  }
): Promise<TahapLifecycleStatus> {
  const { jenjangId, tahun, actor, catatan } = params;
  const disbursement = getTahap2DisbursementSummary(db, jenjangId, tahun);
  if (!disbursement.tahap2Disbursed) {
    throw new Error(
      `Pencairan Dana Tahap 2 belum tercatat diterima pada Tahun Anggaran ${tahun}. Catat pencairan Tahap 2 terlebih dahulu sebelum menutup & mengarsipkan SPJ Tahap 1.`
    );
  }

  rebuildBukuKas(db, jenjangId, tahun);
  const snapshot = computeTahap1Snapshot(db, jenjangId, tahun);

  const jRow = db.prepare('SELECT kode, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as
    | { kode: string; nama_singkat: string }
    | undefined;
  const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');

  const { buffer, completeness } = await generateSpjLengkapPdf(db, {
    jenjangId,
    tahun,
    includeSptjm: true,
    tahap: 'TAHAP_1',
  });

  const relDir = path.join('arsip_spj', `jenjang_${jenjangId}`);
  const fileName = `ARSIP_SPJ_TAHAP_1_${jKode}_${tahun}.pdf`;
  const relPath = path.join(relDir, fileName).replace(/\\/g, '/');
  const storageRoot = path.resolve(STORAGE_DIR);
  const absDir = path.resolve(storageRoot, relDir);
  const absFile = path.resolve(storageRoot, relPath);

  if (!absFile.startsWith(storageRoot + path.sep)) {
    throw new Error('Lokasi file arsip SPJ tidak valid.');
  }
  if (!fs.existsSync(absDir)) {
    fs.mkdirSync(absDir, { recursive: true });
  }
  fs.writeFileSync(absFile, buffer);

  const metaJson = JSON.stringify({
    jenjangKode: jKode,
    jenjangNama: jRow?.nama_singkat || '',
    totalTahap2Pencairan: disbursement.totalTahap2Pencairan,
    pencairanTahap2Count: disbursement.pencairanTahap2Rows.length,
    spjLengkap: Boolean(completeness?.lengkap),
    jumlahKekurangan: Array.isArray(completeness?.issues) ? completeness.issues.length : 0,
    fileSizeBytes: buffer.length,
  });

  const nowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(
    `INSERT INTO spj_tahap_status (
      jenjang_id, tahun, tahap, status, closed_at, closed_by, closed_by_nama,
      arsip_pdf_path, arsip_meta_json, total_penerimaan, total_pengeluaran,
      saldo_akhir_bku, saldo_akhir_kas, saldo_akhir_bank, jumlah_transaksi, catatan, updated_at
    ) VALUES (?, ?, 'TAHAP_1', 'DITUTUP_DIARSIPKAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(jenjang_id, tahun, tahap) DO UPDATE SET
      status = 'DITUTUP_DIARSIPKAN',
      closed_at = excluded.closed_at,
      closed_by = excluded.closed_by,
      closed_by_nama = excluded.closed_by_nama,
      arsip_pdf_path = excluded.arsip_pdf_path,
      arsip_meta_json = excluded.arsip_meta_json,
      total_penerimaan = excluded.total_penerimaan,
      total_pengeluaran = excluded.total_pengeluaran,
      saldo_akhir_bku = excluded.saldo_akhir_bku,
      saldo_akhir_kas = excluded.saldo_akhir_kas,
      saldo_akhir_bank = excluded.saldo_akhir_bank,
      jumlah_transaksi = excluded.jumlah_transaksi,
      catatan = excluded.catatan,
      updated_at = datetime('now', 'localtime')`
  ).run(
    jenjangId,
    tahun,
    nowSql,
    actor.id,
    actor.nama || '',
    relPath,
    metaJson,
    snapshot.total_penerimaan,
    snapshot.total_pengeluaran,
    snapshot.saldo_akhir_bku,
    snapshot.saldo_akhir_kas,
    snapshot.saldo_akhir_bank,
    snapshot.jumlah_transaksi,
    String(catatan || 'SPJ Tahap I ditutup & diarsipkan setelah pencairan Tahap II.').trim()
  );

  db.prepare(
    `INSERT INTO spj_tahap_status (jenjang_id, tahun, tahap, status, updated_at)
     VALUES (?, ?, 'TAHAP_2', 'TERBUKA', datetime('now', 'localtime'))
     ON CONFLICT(jenjang_id, tahun, tahap) DO NOTHING`
  ).run(jenjangId, tahun);

  const rec = db
    .prepare("SELECT id FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHAP_1'")
    .get(jenjangId, tahun) as { id: number } | undefined;

  logAudit(
    db,
    actor.id,
    'TUTUP_ARSIP_TAHAP_1',
    'spj_tahap_status',
    rec?.id || null,
    `Menutup & mengarsipkan SPJ Tahap 1 TA ${tahun} (${relPath}); Saldo Akhir BKU Rp${snapshot.saldo_akhir_bku}`,
    jenjangId
  );

  return getTahapLifecycleStatus(db, jenjangId, tahun);
}

export function reopenTahap1(
  db: Database.Database,
  params: {
    jenjangId: number;
    tahun: number;
    actor: Pick<ActorContext, 'id' | 'nama'>;
    catatan?: string;
  }
): TahapLifecycleStatus {
  const { jenjangId, tahun, actor, catatan } = params;
  const existing = db
    .prepare("SELECT id FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHAP_1'")
    .get(jenjangId, tahun) as { id: number } | undefined;

  const nowSql = new Date().toISOString().replace('T', ' ').slice(0, 19);
  if (existing) {
    db.prepare(
      `UPDATE spj_tahap_status
       SET status = 'TERBUKA',
           reopened_at = ?,
           reopened_by = ?,
           catatan = CASE WHEN ? != '' THEN ? ELSE catatan END,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(nowSql, actor.id, String(catatan || '').trim(), String(catatan || '').trim(), existing.id);
  } else {
    db.prepare(
      `INSERT INTO spj_tahap_status (jenjang_id, tahun, tahap, status, reopened_at, reopened_by, catatan)
       VALUES (?, ?, 'TAHAP_1', 'TERBUKA', ?, ?, ?)`
    ).run(jenjangId, tahun, nowSql, actor.id, String(catatan || '').trim());
  }

  logAudit(
    db,
    actor.id,
    'BUKA_KEMBALI_TAHAP_1',
    'spj_tahap_status',
    existing?.id || null,
    `Membuka kembali SPJ Tahap 1 TA ${tahun}${catatan ? ` (${catatan})` : ''}`,
    jenjangId
  );

  return getTahapLifecycleStatus(db, jenjangId, tahun);
}
