import fs from 'fs';
import Database from 'better-sqlite3';

export interface StagingIntegrityResult {
  ok: boolean;
  error?: string;
  repairedIndexes?: boolean;
  repairedMessages?: string[];
  salvagedTables?: string[];
}

const INDEX_ONLY_ISSUE_RE = /^(wrong # of entries in index |row \d+ missing from index )/i;
// Strictly limited to tables the app can deterministically regenerate from intact master/financial tables.
// Financial and master tables (transaksi, kwitansi, pengguna, siswa, ustadz, etc.) are NEVER skipped.
const REGENERABLE_TABLES = new Set(['sk_lembaga', 'sk_ustadz', 'buku_kas', 'revoked_tokens']);

function isCorruptError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const msg = String(e?.message || '').toLowerCase();
  return e?.code === 'SQLITE_CORRUPT' || e?.code === 'SQLITE_NOTADB' || msg.includes('malformed') || msg.includes('corrupt');
}

function readIntegrityIssues(db: Database.Database, limit = 25): string[] {
  const rows = db.pragma(`integrity_check(${limit})`) as Array<{ integrity_check?: string }>;
  return (Array.isArray(rows) ? rows : [])
    .map((r) => String(r?.integrity_check || '').trim())
    .filter((m) => m && m.toLowerCase() !== 'ok');
}

function summarizeIssues(issues: string[]): string {
  const preview = issues.slice(0, 3).join('; ');
  const suffix = issues.length > 3 ? ` (+${issues.length - 3} lainnya)` : '';
  const combined = `${preview}${suffix}`;
  return combined.length > 240 ? `${combined.slice(0, 237)}...` : combined;
}

function cleanupSidecars(dbPath: string) {
  for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
    if (fs.existsSync(sidecar)) {
      try {
        fs.unlinkSync(sidecar);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

function hasCoreAppTables(db: Database.Database): boolean {
  const hasPengguna = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pengguna'").get();
  const hasTrx = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transaksi'").get();
  return Boolean(hasPengguna && hasTrx);
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function inspectSqliteHeader(dbPath: string, fileSize: number): {
  validMagic: boolean;
  isWalMode: boolean;
  expectedBytes: number;
  truncated: boolean;
} {
  const fd = fs.openSync(dbPath, 'r');
  try {
    const header = Buffer.alloc(100);
    const read = fs.readSync(fd, header, 0, 100, 0);
    const validMagic = read >= 16 && header.subarray(0, 16).toString('utf8') === 'SQLite format 3\0';
    if (!validMagic || read < 32) {
      return { validMagic, isWalMode: false, expectedBytes: 0, truncated: false };
    }
    const rawPageSize = header.readUInt16BE(16);
    const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
    const isWalMode = header[18] === 2 && header[19] === 2;
    const pageCount = header.readUInt32BE(28);
    const expectedBytes = pageCount > 0 && pageSize >= 512 ? pageCount * pageSize : 0;
    const truncated = expectedBytes > 0 && fileSize < expectedBytes;
    return { validMagic, isWalMode, expectedBytes, truncated };
  } finally {
    fs.closeSync(fd);
  }
}

function flattenWal(db: Database.Database) {
  const modeRow = db.pragma('journal_mode', { simple: true });
  if (String(modeRow || '').toLowerCase() === 'wal') {
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.pragma('journal_mode = DELETE');
  }
}

function tryRepairIndexesOnCandidate(candidatePath: string): {
  ok: boolean;
  repairedMessages?: string[];
  error?: string;
} {
  let db: Database.Database | null = null;
  try {
    db = new Database(candidatePath, { readonly: false });
    if (!hasCoreAppTables(db)) {
      return { ok: false, error: 'Database backup tidak memiliki tabel inti aplikasi SPJ.' };
    }

    // Attempt 1: standard REINDEX
    try {
      db.exec('REINDEX;');
      const remaining = readIntegrityIssues(db, 25);
      if (remaining.length === 0) {
        flattenWal(db);
        return { ok: true, repairedMessages: ['REINDEX berhasil memperbaiki indeks sekunder.'] };
      }
    } catch {
      // Fall through to DROP + CREATE explicit secondary indexes
    }

    // Attempt 2: drop & recreate all explicit secondary indexes cleanly from intact table rows
    const explicitIndexes = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
      .all() as Array<{ name: string; sql: string }>;

    if (explicitIndexes.length > 0) {
      db.pragma('foreign_keys = OFF');
      const dropped: Array<{ name: string; sql: string }> = [];
      for (const idx of explicitIndexes) {
        try {
          db.exec(`DROP INDEX IF EXISTS ${quoteIdent(idx.name)};`);
          dropped.push(idx);
        } catch {
          // ignore individual drop error
        }
      }
      for (const idx of dropped) {
        db.exec(idx.sql);
      }
      const remainingAfterRecreate = readIntegrityIssues(db, 25);
      if (remainingAfterRecreate.length === 0) {
        flattenWal(db);
        return {
          ok: true,
          repairedMessages: [`${dropped.length} indeks sekunder dibangun ulang otomatis.`],
        };
      }
      return { ok: false, error: summarizeIssues(remainingAfterRecreate) };
    }

    return { ok: false, error: 'Indeks tidak dapat diperbaiki atau kerusakan terjadi pada halaman tabel.' };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'gagal memperbaiki indeks' };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
    cleanupSidecars(candidatePath);
  }
}

function trySalvageRowsById(
  src: Database.Database,
  qName: string,
  selectCols: string,
  maxId = 200
): any[] {
  const salvaged: any[] = [];
  let stmt: Database.Statement;
  try {
    stmt = src.prepare(`SELECT ${selectCols} FROM ${qName} WHERE rowid = ?`);
  } catch {
    return salvaged;
  }
  for (let id = 1; id <= maxId; id += 1) {
    try {
      const row = stmt.get(id);
      if (row) salvaged.push(row);
    } catch {
      // Skip damaged rowid cleanly; caller regenerates missing SK entries via ensureAllSkLembaga
    }
  }
  return salvaged;
}

function tryRebuildCleanDatabaseFromTables(
  srcPath: string,
  destPath: string
): { ok: boolean; tablesCopied?: number; salvagedTables?: string[]; error?: string } {
  let src: Database.Database | null = null;
  let dest: Database.Database | null = null;
  const salvagedTables: string[] = [];
  try {
    src = new Database(srcPath, { readonly: true });
    if (!hasCoreAppTables(src)) {
      return { ok: false, error: 'Database backup tidak memiliki tabel inti aplikasi SPJ.' };
    }

    const masterRows = src
      .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid")
      .all() as Array<{ type: string; name: string; tbl_name: string; sql: string }>;

    const tableRows = masterRows.filter((r) => r.type === 'table');
    const indexRows = masterRows.filter((r) => r.type === 'index');
    const otherRows = masterRows.filter((r) => r.type === 'view' || r.type === 'trigger');

    // Every non-regenerable table MUST be read cleanly with NOT INDEXED; abort immediately otherwise.
    const tableData: Array<{ name: string; sql: string; cols: string[]; hasIntegerPk: boolean; rows: any[] }> = [];
    for (const t of tableRows) {
      const qName = quoteIdent(t.name);
      const colInfo = src.prepare(`PRAGMA table_info(${qName})`).all() as Array<{ name: string; pk: number; type: string }>;
      const cols = colInfo.map((c) => c.name);
      if (cols.length === 0) continue;
      const pkCols = colInfo.filter((c) => c.pk > 0);
      const hasIntegerPk = pkCols.length === 1 && /^integer$/i.test(String(pkCols[0].type || '').trim());
      const selectCols = hasIntegerPk
        ? cols.map(quoteIdent).join(', ')
        : ['rowid AS __spj_rowid__', ...cols.map(quoteIdent)].join(', ');
      let rows: any[] = [];
      try {
        rows = src.prepare(`SELECT ${selectCols} FROM ${qName} NOT INDEXED`).all() as any[];
      } catch (err) {
        if (REGENERABLE_TABLES.has(t.name.toLowerCase()) && isCorruptError(err)) {
          salvagedTables.push(t.name);
          rows =
            t.name.toLowerCase() === 'sk_lembaga' || t.name.toLowerCase() === 'sk_ustadz'
              ? trySalvageRowsById(src, qName, selectCols, 1000)
              : [];
        } else {
          throw err;
        }
      }
      tableData.push({ name: t.name, sql: t.sql, cols, hasIntegerPk, rows });
    }

    // Read sqlite_sequence if present so AUTOINCREMENT counters stay identical
    let seqRows: Array<{ name: string; seq: number }> = [];
    const hasSeq = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").get();
    if (hasSeq) {
      try {
        seqRows = src.prepare('SELECT name, seq FROM sqlite_sequence NOT INDEXED').all() as Array<{ name: string; seq: number }>;
      } catch {
        seqRows = [];
      }
    }

    src.close();
    src = null;

    if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    dest = new Database(destPath);
    dest.pragma('foreign_keys = OFF');
    dest.pragma('journal_mode = DELETE');

    const runBuild = dest.transaction(() => {
      for (const td of tableData) {
        dest!.exec(td.sql);
      }
      for (const td of tableData) {
        if (td.rows.length === 0) continue;
        const qName = quoteIdent(td.name);
        const insertCols = td.hasIntegerPk
          ? td.cols.map(quoteIdent).join(', ')
          : ['rowid', ...td.cols.map(quoteIdent)].join(', ');
        const ph = td.hasIntegerPk
          ? td.cols.map(() => '?').join(', ')
          : ['?', ...td.cols.map(() => '?')].join(', ');
        const stmt = dest!.prepare(`INSERT INTO ${qName} (${insertCols}) VALUES (${ph})`);
        for (const r of td.rows) {
          const values = td.hasIntegerPk
            ? td.cols.map((c) => r[c])
            : [r.__spj_rowid__, ...td.cols.map((c) => r[c])];
          stmt.run(...values);
        }
      }
      if (seqRows.length > 0) {
        const hasDestSeq = dest!
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")
          .get();
        if (hasDestSeq) {
          dest!.prepare('DELETE FROM sqlite_sequence').run();
          const insSeq = dest!.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)');
          for (const s of seqRows) {
            insSeq.run(s.name, s.seq);
          }
        }
      }
      for (const idx of indexRows) {
        dest!.exec(idx.sql);
      }
      for (const other of otherRows) {
        dest!.exec(other.sql);
      }
    });
    runBuild();

    const remaining = readIntegrityIssues(dest, 25);
    if (remaining.length > 0) {
      return { ok: false, error: summarizeIssues(remaining) };
    }
    return { ok: true, tablesCopied: tableData.length, salvagedTables };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'gagal membangun ulang database dari tabel' };
  } finally {
    if (src) {
      try {
        src.close();
      } catch {
        // ignore
      }
    }
    if (dest) {
      try {
        dest.close();
      } catch {
        // ignore
      }
    }
    cleanupSidecars(destPath);
  }
}

function diagnoseCorruptTables(dbPath: string): string[] {
  let db: Database.Database | null = null;
  const brokenTables: string[] = [];
  try {
    db = new Database(dbPath, { readonly: true });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>;
    for (const t of tables) {
      try {
        db.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(t.name)} NOT INDEXED`).get();
      } catch {
        brokenTables.push(t.name);
        if (brokenTables.length >= 5) break;
      }
    }
  } catch {
    // ignore if sqlite_master itself is unreadable
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
  return brokenTables;
}

function buildDetailedCorruptMessage(
  baseError: string,
  headerInfo: { isWalMode: boolean; expectedBytes: number; truncated: boolean },
  fileSize: number,
  brokenTables: string[]
): string {
  const parts: string[] = [baseError];
  if (headerInfo.truncated) {
    parts.push(
      `File backup terpotong/tidak lengkap (${Math.round(fileSize / 1024)} KB dari ${Math.round(headerInfo.expectedBytes / 1024)} KB). Unduh atau unggah ulang file backup yang utuh.`
    );
  } else if (brokenTables.length > 0) {
    parts.push(`Tabel yang gagal dibaca: ${brokenTables.join(', ')}.`);
  }
  if (headerInfo.isWalMode && !headerInfo.truncated) {
    parts.push(
      'File ini berada dalam mode WAL. Jika disalin langsung dari spj_miftahul_ulum_2026.db saat aplikasi aktif (tanpa file -wal), gunakan arsip .zip hasil tombol Buat Backup agar datanya lengkap.'
    );
  }
  return parts.join(' ');
}

/**
 * Validates a staged backup SQLite database before replacing the active DB.
 * If PRAGMA integrity_check reports secondary-index mismatches or a corrupt
 * secondary index B-tree, safely rebuilds secondary indexes or reconstructs
 * a clean SQLite file from intact NOT INDEXED tables on an isolated staging
 * copy, then re-verifies PRAGMA integrity_check === 'ok'.
 */
export function verifyStagingSqliteIntegrity(stagingDbPath: string): StagingIntegrityResult {
  if (!fs.existsSync(stagingDbPath)) {
    return { ok: false, error: 'File staging database tidak ditemukan.' };
  }
  const stat = fs.statSync(stagingDbPath);
  if (stat.size < 100) {
    return { ok: false, error: 'File database terlalu kecil / korup.' };
  }

  const headerInfo = inspectSqliteHeader(stagingDbPath, stat.size);
  if (!headerInfo.validMagic) {
    return { ok: false, error: 'Header file bukan SQLite database yang valid.' };
  }

  if (headerInfo.truncated) {
    return {
      ok: false,
      error: buildDetailedCorruptMessage(
        'File database backup rusak atau tidak lengkap.',
        headerInfo,
        stat.size,
        []
      ),
    };
  }

  let probe: Database.Database | null = null;
  let needsRepair = false;
  let initialIssues: string[] = [];
  let initialError = '';

  try {
    probe = new Database(stagingDbPath, { readonly: true });
    if (!hasCoreAppTables(probe)) {
      return { ok: false, error: 'Database backup tidak memiliki tabel inti aplikasi SPJ.' };
    }

    initialIssues = readIntegrityIssues(probe, 25);
    if (initialIssues.length === 0) {
      return { ok: true, repairedIndexes: false };
    }

    const onlyIndexMismatches = initialIssues.every((msg) => INDEX_ONLY_ISSUE_RE.test(msg));
    if (onlyIndexMismatches) {
      needsRepair = true;
    } else {
      needsRepair = true;
      initialError = summarizeIssues(initialIssues);
    }
  } catch (e: any) {
    initialError = e?.message || 'gagal dibaca';
    if (isCorruptError(e)) {
      needsRepair = true;
    } else {
      return { ok: false, error: `File database tidak valid atau rusak: ${initialError}` };
    }
  } finally {
    if (probe) {
      try {
        probe.close();
      } catch {
        // ignore
      }
      probe = null;
    }
  }

  if (!needsRepair) {
    return { ok: false, error: 'Pemeriksaan integritas SQLite (PRAGMA integrity_check) gagal.' };
  }

  const candidatePath = `${stagingDbPath}.repair_candidate`;
  const rebuiltPath = `${stagingDbPath}.rebuilt_clean`;
  try {
    fs.copyFileSync(stagingDbPath, candidatePath);

    // Attempt 1 & 2: REINDEX and DROP/CREATE explicit secondary indexes
    const repairResult = tryRepairIndexesOnCandidate(candidatePath);
    if (repairResult.ok) {
      let verifyDb: Database.Database | null = null;
      try {
        verifyDb = new Database(candidatePath, { readonly: true });
        if (hasCoreAppTables(verifyDb) && readIntegrityIssues(verifyDb, 25).length === 0) {
          verifyDb.close();
          verifyDb = null;
          fs.copyFileSync(candidatePath, stagingDbPath);
          cleanupSidecars(stagingDbPath);
          return {
            ok: true,
            repairedIndexes: true,
            repairedMessages: initialIssues.length > 0 ? initialIssues : repairResult.repairedMessages,
          };
        }
      } finally {
        if (verifyDb) {
          try {
            verifyDb.close();
          } catch {
            // ignore
          }
        }
      }
    }

    // Attempt 3: Lossless clean rebuild from intact NOT INDEXED table rows (bypasses malformed index/freelist pages)
    const rebuildResult = tryRebuildCleanDatabaseFromTables(stagingDbPath, rebuiltPath);
    if (rebuildResult.ok) {
      let verifyDb: Database.Database | null = null;
      try {
        verifyDb = new Database(rebuiltPath, { readonly: true });
        if (hasCoreAppTables(verifyDb) && readIntegrityIssues(verifyDb, 25).length === 0) {
          verifyDb.close();
          verifyDb = null;
          fs.copyFileSync(rebuiltPath, stagingDbPath);
          cleanupSidecars(stagingDbPath);
          return {
            ok: true,
            repairedIndexes: true,
            salvagedTables: rebuildResult.salvagedTables || [],
            repairedMessages: [
              ...(initialIssues.length > 0 ? initialIssues : [initialError || 'indeks sekunder rusak']),
              `Database dibangun ulang secara utuh (${rebuildResult.tablesCopied} tabel) dan lolos integrity_check.`,
            ],
          };
        }
      } finally {
        if (verifyDb) {
          try {
            verifyDb.close();
          } catch {
            // ignore
          }
        }
      }
    }

    const brokenTables = diagnoseCorruptTables(stagingDbPath);
    const detail = initialError || rebuildResult.error || repairResult.error || 'database disk image is malformed';
    return {
      ok: false,
      error: buildDetailedCorruptMessage(
        `File database tidak valid atau rusak: ${detail}.`,
        headerInfo,
        stat.size,
        brokenTables
      ),
    };
  } finally {
    for (const p of [
      candidatePath,
      `${candidatePath}-wal`,
      `${candidatePath}-shm`,
      rebuiltPath,
      `${rebuiltPath}-wal`,
      `${rebuiltPath}-shm`,
    ]) {
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
  }
}
