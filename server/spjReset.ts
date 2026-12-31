import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { logAudit, rebuildBukuKas } from './db.ts';
import type { ActorContext } from './auth.ts';

export type SpjResetTahap = 'TAHAP_1' | 'TAHAP_2' | 'TAHUNAN';
export type SpjResetScope = 'ACTIVE' | 'ALL';

export interface SpjResetOptions {
  tahun: number;
  tahap: SpjResetTahap;
  jenjangIds: number[];
  includePagu: boolean;
  includeInventaris: boolean;
  resetCounters: boolean;
}

export interface SpjResetCounts {
  transaksi: number;
  detail_transaksi: number;
  kwitansi: number;
  nota: number;
  dokumen_pendukung: number;
  pajak: number;
  persetujuan: number;
  pencairan_dana: number;
  mutasi_kas: number;
  berita_acara_kas: number;
  lampiran_kegiatan: number;
  spj_tahap_status: number;
  spj_draft_sections: number;
  pagu_anggaran: number;
  alokasi_anggaran: number;
  inventaris: number;
  buku_kas_rebuilt: number;
  pengaturan_nomor_reset: number;
}

export interface SpjResetUnitInfo {
  id: number;
  kode: string;
  nama_singkat: string;
}

export interface SpjResetPreview {
  tahun: number;
  tahap: SpjResetTahap;
  units: SpjResetUnitInfo[];
  counts: SpjResetCounts;
  filesTotal: number;
  filesExistingOnDisk: number;
  survivingTransactionsDetachedFromAlokasi: number;
  survivingArkasDetachedFromAlokasi: number;
  dateRange: { start: string; end: string } | null;
}

export interface SpjResetResult {
  ok: true;
  backupFile: string;
  backupId: number;
  affectedUnits: SpjResetUnitInfo[];
  deletedCounts: SpjResetCounts;
  deletedFilesCount: number;
  skippedFilesCount: number;
  removedEmptyDirsCount: number;
}

const PROTECTED_EXTENSIONS = ['.db', '.db-wal', '.db-shm', '.sqlite', '.sqlite3'];
const SAFE_SUBDIRS_FOR_EMPTY_RM = new Set(['bukti_transaksi', 'nota', 'kwitansi', 'dokumentasi']);
const RESETTABLE_COUNTER_TYPES = ['TRANSAKSI', 'KWITANSI', 'NOTA', 'PENCAIRAN', 'SPJ', 'MUTASI'];

export function getDateRangeForTahap(tahun: number, tahap: SpjResetTahap): { start: string; end: string } | null {
  if (tahap === 'TAHAP_1') return { start: `${tahun}-01-01`, end: `${tahun}-06-30` };
  if (tahap === 'TAHAP_2') return { start: `${tahun}-07-01`, end: `${tahun}-12-31` };
  return null;
}

export function normalizeResetTahap(raw: unknown): SpjResetTahap | null {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'TAHAP_1' || val === 'TAHAP_2' || val === 'TAHUNAN') return val;
  return null;
}

export function resolveSafeStorageFile(storageDir: string, rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  // Reject absolute paths outright (storage columns hold relative paths inside STORAGE_DIR)
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) return null;

  const normalized = trimmed.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  if (normalized.split('/').includes('..')) return null;

  const root = path.resolve(storageDir);
  const resolved = path.resolve(root, normalized);
  if (!resolved.startsWith(root + path.sep)) return null;

  const rel = path.relative(root, resolved).replace(/\\/g, '/').toLowerCase();
  if (rel === 'backups' || rel.startsWith('backups/')) return null;
  if (PROTECTED_EXTENSIONS.some((ext) => rel.endsWith(ext))) return null;

  return resolved;
}

function resolveSafeEmptyFolder(storageDir: string, rawFolder: unknown): string | null {
  if (typeof rawFolder !== 'string') return null;
  const trimmed = rawFolder.trim();
  if (!trimmed || trimmed.includes('\0')) return null;
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) return null;

  const normalized = trimmed.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  // Must be at least 2 segments deep inside an allowed upload root (never delete the root itself)
  if (parts.length < 2 || parts.includes('..') || !SAFE_SUBDIRS_FOR_EMPTY_RM.has(parts[0])) {
    return null;
  }

  const root = path.resolve(storageDir);
  const resolved = path.resolve(root, parts.join('/'));
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

function queryIds(db: Database.Database, sql: string, params: unknown[]): number[] {
  return (db.prepare(sql).all(...params) as Array<{ id: number }>).map((r) => Number(r.id));
}

function chunked<T>(arr: T[], size = 400): T[][] {
  if (arr.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function collectPlan(db: Database.Database, storageDir: string, opts: SpjResetOptions) {
  const { tahun, tahap, jenjangIds, includePagu, includeInventaris, resetCounters } = opts;
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) {
    throw new Error('Tahun anggaran tidak valid.');
  }
  const uniqueJenjangIds = Array.from(new Set(jenjangIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)));
  if (uniqueJenjangIds.length === 0) {
    throw new Error('Tidak ada unit lembaga yang dipilih.');
  }

  const dateRange = getDateRangeForTahap(tahun, tahap);
  const jPh = placeholders(uniqueJenjangIds.length);
  const units = db
    .prepare(`SELECT id, kode, nama_singkat FROM jenjang WHERE id IN (${jPh}) ORDER BY id`)
    .all(...uniqueJenjangIds) as SpjResetUnitInfo[];
  if (units.length === 0) {
    throw new Error('Unit lembaga yang dipilih tidak ditemukan.');
  }

  const validUnitIds = units.map((u) => u.id);
  const uPh = placeholders(validUnitIds.length);

  const trxSql = dateRange
    ? `SELECT id, folder_arsip FROM transaksi WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal BETWEEN ? AND ?`
    : `SELECT id, folder_arsip FROM transaksi WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
  const trxParams = dateRange ? [...validUnitIds, tahun, dateRange.start, dateRange.end] : [...validUnitIds, tahun];
  const trxRows = db.prepare(trxSql).all(...trxParams) as Array<{ id: number; folder_arsip: string | null }>;
  const trxIds = trxRows.map((r) => Number(r.id));

  const folderPaths = new Set<string>();
  for (const row of trxRows) {
    const safeDir = resolveSafeEmptyFolder(storageDir, row.folder_arsip);
    if (safeDir) folderPaths.add(safeDir);
  }

  let detailCount = 0;
  let kwitansiCount = 0;
  let notaCount = 0;
  let dokumenCount = 0;
  let pajakCount = 0;
  let persetujuanCount = 0;
  const rawFilePaths = new Set<string>();

  for (const chunk of chunked(trxIds)) {
    const cPh = placeholders(chunk.length);
    detailCount += Number(
      (db.prepare(`SELECT COUNT(*) AS c FROM detail_transaksi WHERE transaksi_id IN (${cPh})`).get(...chunk) as { c: number }).c
    );
    kwitansiCount += Number(
      (db.prepare(`SELECT COUNT(*) AS c FROM kwitansi WHERE transaksi_id IN (${cPh})`).get(...chunk) as { c: number }).c
    );
    notaCount += Number(
      (db.prepare(`SELECT COUNT(*) AS c FROM nota WHERE transaksi_id IN (${cPh})`).get(...chunk) as { c: number }).c
    );
    const dokRows = db
      .prepare(`SELECT lokasi_file FROM dokumen_pendukung WHERE transaksi_id IN (${cPh})`)
      .all(...chunk) as Array<{ lokasi_file: string | null }>;
    dokumenCount += dokRows.length;
    for (const r of dokRows) {
      if (r.lokasi_file) rawFilePaths.add(r.lokasi_file);
    }
    const pajakRows = db
      .prepare(`SELECT file_bukti FROM pajak WHERE transaksi_id IN (${cPh})`)
      .all(...chunk) as Array<{ file_bukti: string | null }>;
    pajakCount += pajakRows.length;
    for (const r of pajakRows) {
      if (r.file_bukti) rawFilePaths.add(r.file_bukti);
    }
    persetujuanCount += Number(
      (db.prepare(`SELECT COUNT(*) AS c FROM persetujuan WHERE transaksi_id IN (${cPh})`).get(...chunk) as { c: number }).c
    );
  }

  const pencairanSql = dateRange
    ? `SELECT id, bukti_path FROM pencairan_dana WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal_pencairan BETWEEN ? AND ?`
    : `SELECT id, bukti_path FROM pencairan_dana WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
  const pencairanRows = db.prepare(pencairanSql).all(...trxParams) as Array<{ id: number; bukti_path: string | null }>;
  const pencairanIds = pencairanRows.map((r) => Number(r.id));
  for (const r of pencairanRows) {
    if (r.bukti_path) rawFilePaths.add(r.bukti_path);
  }

  const mutasiSql = dateRange
    ? `SELECT id FROM mutasi_kas WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal BETWEEN ? AND ?`
    : `SELECT id FROM mutasi_kas WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
  const mutasiIds = queryIds(db, mutasiSql, trxParams);

  const baSql = dateRange
    ? `SELECT id FROM berita_acara_kas WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal BETWEEN ? AND ?`
    : `SELECT id FROM berita_acara_kas WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
  const baIds = queryIds(db, baSql, trxParams);

  const lampiranSql = dateRange
    ? `SELECT id FROM lampiran_kegiatan WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal BETWEEN ? AND ?`
    : `SELECT id FROM lampiran_kegiatan WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
  const lampiranIds = queryIds(db, lampiranSql, trxParams);

  const tahapStatusSql =
    tahap === 'TAHUNAN'
      ? `SELECT id, arsip_pdf_path FROM spj_tahap_status WHERE jenjang_id IN (${uPh}) AND tahun = ?`
      : `SELECT id, arsip_pdf_path FROM spj_tahap_status WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tahap = ?`;
  const tahapStatusParams = tahap === 'TAHUNAN' ? [...validUnitIds, tahun] : [...validUnitIds, tahun, tahap];
  const tahapStatusRows = db
    .prepare(tahapStatusSql)
    .all(...tahapStatusParams) as Array<{ id: number; arsip_pdf_path: string | null }>;
  const tahapStatusIds = tahapStatusRows.map((r) => Number(r.id));
  for (const r of tahapStatusRows) {
    if (r.arsip_pdf_path) rawFilePaths.add(r.arsip_pdf_path);
  }

  const draftCount =
    tahap === 'TAHUNAN'
      ? Number(
          (
            db
              .prepare(`SELECT COUNT(*) AS c FROM spj_draft_sections WHERE jenjang_id IN (${uPh}) AND tahun = ?`)
              .get(...validUnitIds, tahun) as { c: number }
          ).c
        )
      : 0;

  let paguIds: number[] = [];
  let alokasiIds: number[] = [];
  let survivingTransactionsDetachedFromAlokasi = 0;
  let survivingArkasDetachedFromAlokasi = 0;

  if (includePagu) {
    paguIds = queryIds(db, `SELECT id FROM pagu_anggaran WHERE jenjang_id IN (${uPh}) AND tahun = ?`, [...validUnitIds, tahun]);
    alokasiIds = queryIds(db, `SELECT id FROM alokasi_anggaran WHERE jenjang_id IN (${uPh}) AND tahun = ?`, [
      ...validUnitIds,
      tahun,
    ]);

    const trxIdSet = new Set(trxIds);
    for (const chunk of chunked(alokasiIds)) {
      const cPh = placeholders(chunk.length);
      const linkedTrx = db
        .prepare(`SELECT id FROM transaksi WHERE alokasi_id IN (${cPh})`)
        .all(...chunk) as Array<{ id: number }>;
      for (const row of linkedTrx) {
        if (!trxIdSet.has(Number(row.id))) survivingTransactionsDetachedFromAlokasi += 1;
      }
      survivingArkasDetachedFromAlokasi += Number(
        (db.prepare(`SELECT COUNT(*) AS c FROM arkas_kertas_kerja WHERE alokasi_id IN (${cPh})`).get(...chunk) as { c: number })
          .c
      );
    }
  }

  let inventarisIds: number[] = [];
  if (includeInventaris) {
    const invSet = new Set<number>();
    const invByDateSql = dateRange
      ? `SELECT id FROM inventaris WHERE jenjang_id IN (${uPh}) AND tahun = ? AND tanggal_perolehan BETWEEN ? AND ?`
      : `SELECT id FROM inventaris WHERE jenjang_id IN (${uPh}) AND tahun = ?`;
    for (const id of queryIds(db, invByDateSql, trxParams)) invSet.add(id);
    for (const chunk of chunked(trxIds)) {
      const cPh = placeholders(chunk.length);
      for (const id of queryIds(db, `SELECT id FROM inventaris WHERE transaksi_id IN (${cPh})`, chunk)) {
        invSet.add(id);
      }
    }
    inventarisIds = Array.from(invSet);
  }

  const bukuKasCount = Number(
    (db.prepare(`SELECT COUNT(*) AS c FROM buku_kas WHERE jenjang_id IN (${uPh}) AND tahun = ?`).get(...validUnitIds, tahun) as {
      c: number;
    }).c
  );

  const counterTypesPh = placeholders(RESETTABLE_COUNTER_TYPES.length);
  const counterIds = resetCounters
    ? queryIds(
        db,
        `SELECT id FROM pengaturan_nomor WHERE tahun = ? AND jenis_dokumen IN (${counterTypesPh})`,
        [tahun, ...RESETTABLE_COUNTER_TYPES]
      )
    : [];

  const safeFileMap = new Map<string, string>(); // resolvedPath -> rawPath
  for (const raw of rawFilePaths) {
    const resolved = resolveSafeStorageFile(storageDir, raw);
    if (resolved) safeFileMap.set(resolved, raw);
  }

  let filesExistingOnDisk = 0;
  for (const resolved of safeFileMap.keys()) {
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        filesExistingOnDisk += 1;
      }
    } catch {
      // ignore stat errors during preview
    }
  }

  return {
    tahun,
    tahap,
    units,
    validUnitIds,
    dateRange,
    trxIds,
    pencairanIds,
    mutasiIds,
    baIds,
    lampiranIds,
    tahapStatusIds,
    paguIds,
    alokasiIds,
    inventarisIds,
    counterIds,
    safeFileMap,
    folderPaths: Array.from(folderPaths),
    survivingTransactionsDetachedFromAlokasi,
    survivingArkasDetachedFromAlokasi,
    counts: {
      transaksi: trxIds.length,
      detail_transaksi: detailCount,
      kwitansi: kwitansiCount,
      nota: notaCount,
      dokumen_pendukung: dokumenCount,
      pajak: pajakCount,
      persetujuan: persetujuanCount,
      pencairan_dana: pencairanIds.length,
      mutasi_kas: mutasiIds.length,
      berita_acara_kas: baIds.length,
      lampiran_kegiatan: lampiranIds.length,
      spj_tahap_status: tahapStatusIds.length,
      spj_draft_sections: draftCount,
      pagu_anggaran: paguIds.length,
      alokasi_anggaran: alokasiIds.length,
      inventaris: inventarisIds.length,
      buku_kas_rebuilt: bukuKasCount,
      pengaturan_nomor_reset: counterIds.length,
    } satisfies SpjResetCounts,
    filesExistingOnDisk,
  };
}

export function resolveResetJenjangIds(
  db: Database.Database,
  scope: SpjResetScope,
  activeJenjangId: number | null
): number[] {
  if (scope === 'ALL') {
    return (db.prepare('SELECT id FROM jenjang ORDER BY id').all() as Array<{ id: number }>).map((r) => Number(r.id));
  }
  if (!activeJenjangId || !Number.isInteger(activeJenjangId) || activeJenjangId <= 0) {
    throw new Error('Unit lembaga aktif tidak valid.');
  }
  const exists = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(activeJenjangId) as { id: number } | undefined;
  if (!exists) {
    throw new Error('Unit lembaga aktif tidak ditemukan.');
  }
  return [Number(exists.id)];
}

export function computeSpjResetPreview(
  db: Database.Database,
  storageDir: string,
  opts: SpjResetOptions
): SpjResetPreview {
  const plan = collectPlan(db, storageDir, opts);
  return {
    tahun: plan.tahun,
    tahap: plan.tahap,
    units: plan.units,
    counts: plan.counts,
    filesTotal: plan.safeFileMap.size,
    filesExistingOnDisk: plan.filesExistingOnDisk,
    survivingTransactionsDetachedFromAlokasi: plan.survivingTransactionsDetachedFromAlokasi,
    survivingArkasDetachedFromAlokasi: plan.survivingArkasDetachedFromAlokasi,
    dateRange: plan.dateRange,
  };
}

function collectStillReferencedFiles(db: Database.Database, storageDir: string): Set<string> {
  const refs = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const resolved = resolveSafeStorageFile(storageDir, raw);
    if (resolved) refs.add(resolved);
  };
  for (const r of db.prepare("SELECT lokasi_file FROM dokumen_pendukung WHERE lokasi_file IS NOT NULL AND lokasi_file != ''").all() as Array<{
    lokasi_file: string;
  }>) {
    add(r.lokasi_file);
  }
  for (const r of db.prepare("SELECT file_bukti FROM pajak WHERE file_bukti IS NOT NULL AND file_bukti != ''").all() as Array<{
    file_bukti: string;
  }>) {
    add(r.file_bukti);
  }
  for (const r of db.prepare("SELECT bukti_path FROM pencairan_dana WHERE bukti_path IS NOT NULL AND bukti_path != ''").all() as Array<{
    bukti_path: string;
  }>) {
    add(r.bukti_path);
  }
  for (const r of db
    .prepare("SELECT arsip_pdf_path FROM spj_tahap_status WHERE arsip_pdf_path IS NOT NULL AND arsip_pdf_path != ''")
    .all() as Array<{ arsip_pdf_path: string }>) {
    add(r.arsip_pdf_path);
  }
  return refs;
}

export async function executeSpjReset(
  db: Database.Database,
  actor: ActorContext,
  storageDir: string,
  opts: SpjResetOptions
): Promise<SpjResetResult> {
  if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
    throw new Error('Hanya Super Admin Yayasan yang dapat menghapus data pelaporan SPJ.');
  }

  // Verify plan before taking backup
  const initialPlan = collectPlan(db, storageDir, opts);

  // 1. Create automatic SQLite snapshot backup inside STORAGE_DIR/backups
  const backupDir = path.resolve(storageDir, 'backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const unitTag = initialPlan.units.length === 1 ? initialPlan.units[0].kode : `ALL_${initialPlan.units.length}UNIT`;
  const backupFile = `BACKUP_SEBELUM_RESET_SPJ_${unitTag}_${opts.tahun}_${opts.tahap}_${stamp}.db`;
  const backupPath = path.resolve(backupDir, backupFile);
  await db.backup(backupPath);
  const backupStats = fs.statSync(backupPath);

  const unitLabels = initialPlan.units.map((u) => u.kode).join(', ');
  const bkInfo = db
    .prepare(
      `INSERT INTO backup_log (jenjang_id, created_by, nama_file, lokasi_file, ukuran_bytes, jenis_backup, keterangan, status)
       VALUES (?, ?, ?, ?, ?, 'OTOMATIS', ?, 'BERHASIL')`
    )
    .run(
      initialPlan.units.length === 1 ? initialPlan.units[0].id : null,
      actor.id,
      backupFile,
      backupPath,
      backupStats.size,
      `Backup otomatis sebelum hapus data SPJ (${opts.tahap} TA ${opts.tahun}, unit: ${unitLabels})`
    );
  const backupId = Number(bkInfo.lastInsertRowid);

  // 2. Execute all database deletes atomically
  const runTx = db.transaction(() => {
    const plan = collectPlan(db, storageDir, opts);

    // Detach surviving references before deleting transaksi rows (foreign_keys = ON)
    for (const chunk of chunked(plan.trxIds)) {
      const cPh = placeholders(chunk.length);
      if (!opts.includeInventaris) {
        db.prepare(`UPDATE inventaris SET transaksi_id = NULL WHERE transaksi_id IN (${cPh})`).run(...chunk);
      }
      db.prepare(`UPDATE lampiran_kegiatan SET transaksi_id = NULL WHERE transaksi_id IN (${cPh})`).run(...chunk);

      // Delete child tables
      db.prepare(`DELETE FROM detail_transaksi WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM kwitansi WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM nota WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM dokumen_pendukung WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM pajak WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM persetujuan WHERE transaksi_id IN (${cPh})`).run(...chunk);
      db.prepare(`DELETE FROM transaksi WHERE id IN (${cPh})`).run(...chunk);
    }

    for (const chunk of chunked(plan.pencairanIds)) {
      db.prepare(`DELETE FROM pencairan_dana WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
    }
    for (const chunk of chunked(plan.mutasiIds)) {
      db.prepare(`DELETE FROM mutasi_kas WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
    }
    for (const chunk of chunked(plan.baIds)) {
      db.prepare(`DELETE FROM berita_acara_kas WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
    }
    for (const chunk of chunked(plan.lampiranIds)) {
      db.prepare(`DELETE FROM lampiran_kegiatan WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
    }
    for (const chunk of chunked(plan.tahapStatusIds)) {
      db.prepare(`DELETE FROM spj_tahap_status WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
    }

    if (opts.tahap === 'TAHUNAN') {
      const uPh = placeholders(plan.validUnitIds.length);
      db.prepare(`DELETE FROM spj_draft_sections WHERE jenjang_id IN (${uPh}) AND tahun = ?`).run(...plan.validUnitIds, opts.tahun);
    }

    if (opts.includeInventaris) {
      for (const chunk of chunked(plan.inventarisIds)) {
        db.prepare(`DELETE FROM inventaris WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
      }
    }

    if (opts.includePagu) {
      for (const chunk of chunked(plan.alokasiIds)) {
        const cPh = placeholders(chunk.length);
        db.prepare(`UPDATE transaksi SET alokasi_id = NULL WHERE alokasi_id IN (${cPh})`).run(...chunk);
        db.prepare(`UPDATE arkas_kertas_kerja SET alokasi_id = NULL WHERE alokasi_id IN (${cPh})`).run(...chunk);
        db.prepare(`DELETE FROM alokasi_anggaran WHERE id IN (${cPh})`).run(...chunk);
      }
      for (const chunk of chunked(plan.paguIds)) {
        db.prepare(`DELETE FROM pagu_anggaran WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
      }
    }

    if (opts.resetCounters && plan.counterIds.length > 0) {
      for (const chunk of chunked(plan.counterIds)) {
        db.prepare(`UPDATE pengaturan_nomor SET nomor_terakhir = 0 WHERE id IN (${placeholders(chunk.length)})`).run(...chunk);
      }
    }

    // Rebuild BKU / Buku Pembantu Kas Tunai / Buku Pembantu Bank for each affected unit
    for (const u of plan.units) {
      rebuildBukuKas(db, u.id, opts.tahun);
    }

    return plan;
  });

  const committedPlan = runTx();

  // 3. Permanently remove physical uploaded files AFTER commit (never touch still-referenced files or backups)
  const stillReferenced = collectStillReferencedFiles(db, storageDir);
  const root = path.resolve(storageDir);
  let deletedFilesCount = 0;
  let skippedFilesCount = 0;

  for (const resolvedPath of committedPlan.safeFileMap.keys()) {
    if (stillReferenced.has(resolvedPath)) {
      skippedFilesCount += 1;
      continue;
    }
    const rel = path.relative(root, resolvedPath).replace(/\\/g, '/').toLowerCase();
    if (
      !resolvedPath.startsWith(root + path.sep) ||
      rel.startsWith('backups/') ||
      PROTECTED_EXTENSIONS.some((ext) => rel.endsWith(ext))
    ) {
      skippedFilesCount += 1;
      continue;
    }
    try {
      if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        fs.unlinkSync(resolvedPath);
        deletedFilesCount += 1;
      }
    } catch {
      skippedFilesCount += 1;
    }
  }

  let removedEmptyDirsCount = 0;
  for (const dirPath of committedPlan.folderPaths) {
    if (!dirPath.startsWith(root + path.sep)) continue;
    try {
      if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
        const entries = fs.readdirSync(dirPath);
        if (entries.length === 0) {
          fs.rmdirSync(dirPath);
          removedEmptyDirsCount += 1;
        }
      }
    } catch {
      // ignore rmdir errors on non-empty/missing folders
    }
  }

  // 4. Audit log summary
  const summaryParts = [
    `Reset data SPJ ${opts.tahap} TA ${opts.tahun}`,
    `unit=${unitLabels}`,
    `transaksi=${committedPlan.counts.transaksi}`,
    `pencairan=${committedPlan.counts.pencairan_dana}`,
    `mutasi=${committedPlan.counts.mutasi_kas}`,
    `ba_kas=${committedPlan.counts.berita_acara_kas}`,
    `lampiran=${committedPlan.counts.lampiran_kegiatan}`,
    `pagu=${committedPlan.counts.pagu_anggaran}`,
    `alokasi=${committedPlan.counts.alokasi_anggaran}`,
    `inventaris=${committedPlan.counts.inventaris}`,
    `file_terhapus=${deletedFilesCount}`,
    `backup=${backupFile}`,
  ];
  logAudit(
    db,
    actor.id,
    'RESET_DATA_SPJ',
    'transaksi',
    null,
    summaryParts.join(' | '),
    committedPlan.units.length === 1 ? committedPlan.units[0].id : null
  );

  return {
    ok: true,
    backupFile,
    backupId,
    affectedUnits: committedPlan.units,
    deletedCounts: committedPlan.counts,
    deletedFilesCount,
    skippedFilesCount,
    removedEmptyDirsCount,
  };
}
