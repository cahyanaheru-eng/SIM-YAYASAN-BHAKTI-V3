import type Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import {
  cleanIdentityCode,
  createNigAllocatorFromExisting,
  isNonEmptyIdentity,
  matchCentralPersonCandidate,
  normalizeDateInput,
} from './inputCepatLogic.ts';
import { verifyStagingSqliteIntegrity } from './backupIntegrity.ts';
import { formatBkuUraian, isFormattedBkuUraian } from './bkuUraianFormat.ts';

export const APP_ROOT = process.cwd();
export const PYTHON_PROJECT_DIR = path.join(APP_ROOT, 'SPJ_MIFTAHUL_ULUM');

function resolveStorageDir(): string {
  const envDir = (process.env.SPJ_STORAGE_DIR || '').trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const canonicalStorage = path.join(PYTHON_PROJECT_DIR, 'storage');
  const canonicalDb = path.join(canonicalStorage, 'spj_miftahul_ulum_2026.db');
  const legacyRootStorage = path.join(APP_ROOT, 'storage');
  const legacyRootDb = path.join(legacyRootStorage, 'spj_miftahul_ulum_2026.db');
  if (!fs.existsSync(canonicalDb) && fs.existsSync(legacyRootDb)) {
    return legacyRootStorage;
  }
  return canonicalStorage;
}

export const STORAGE_DIR = resolveStorageDir();
export const DB_PATH = path.join(STORAGE_DIR, 'spj_miftahul_ulum_2026.db');
export const SCHEMA_PATH = path.join(PYTHON_PROJECT_DIR, 'database', 'schema.sql');

export const SUBDIRS = [
  'bukti_transaksi',
  'nota',
  'kwitansi',
  'dokumentasi',
  'backups',
  'exports',
  path.join('exports', 'pdf'),
  path.join('exports', 'excel'),
  path.join('exports', 'word'),
  'logo',
  'pajak',
  'yayasan_dokumen',
  'berkas_guru',
  'berkas_siswa',
  'arsip_spj',
];

export function ensureDirectories() {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }
  for (const sub of SUBDIRS) {
    const p = path.join(STORAGE_DIR, sub);
    if (!fs.existsSync(p)) {
      fs.mkdirSync(p, { recursive: true });
    }
  }
  const assetsLogo = path.join(PYTHON_PROJECT_DIR, 'assets', 'logo');
  const assetsIcons = path.join(PYTHON_PROJECT_DIR, 'assets', 'icons');
  if (!fs.existsSync(assetsLogo)) fs.mkdirSync(assetsLogo, { recursive: true });
  if (!fs.existsSync(assetsIcons)) fs.mkdirSync(assetsIcons, { recursive: true });
}

function normalizeSqlParams(args: any[]): any[] {
  return args.map((v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
}

function openSqliteDatabase(filePath: string): Database.Database {
  const req = createRequire(import.meta.url);
  if (process.env.SPJ_FORCE_NODE_SQLITE !== '1') {
    try {
      const BetterSqlite3 = req('better-sqlite3');
      return new BetterSqlite3(filePath);
    } catch {
      // Fallback to built-in node:sqlite when native addon is unavailable
    }
  }

  const nodeSqlite = req('node:sqlite');
  const raw = new nodeSqlite.DatabaseSync(filePath);
  let txDepth = 0;

  const wrapper: any = {
    exec(sql: string) {
      raw.exec(sql);
      return wrapper;
    },
    pragma(source: string) {
      const trimmed = String(source || '').trim();
      if (!trimmed) return undefined;
      if (trimmed.includes('=') || /^wal_checkpoint/i.test(trimmed)) {
        raw.exec(`PRAGMA ${trimmed}`);
        return undefined;
      }
      return raw.prepare(`PRAGMA ${trimmed}`).all();
    },
    prepare(sql: string) {
      const stmt = raw.prepare(sql);
      return {
        run(...args: any[]) {
          const r = stmt.run(...normalizeSqlParams(args));
          return {
            changes: Number(r?.changes ?? 0),
            lastInsertRowid: Number(r?.lastInsertRowid ?? 0),
          };
        },
        get(...args: any[]) {
          return stmt.get(...normalizeSqlParams(args));
        },
        all(...args: any[]) {
          return stmt.all(...normalizeSqlParams(args));
        },
      };
    },
    transaction<T extends (...args: any[]) => any>(fn: T): T {
      return ((...args: any[]) => {
        const depth = txDepth;
        const sp = `sp_tx_${depth}`;
        txDepth++;
        raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
        try {
          const out = fn(...args);
          raw.exec(depth === 0 ? 'COMMIT' : `RELEASE SAVEPOINT ${sp}`);
          txDepth--;
          return out;
        } catch (err) {
          try {
            raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${sp}`);
            if (depth > 0) raw.exec(`RELEASE SAVEPOINT ${sp}`);
          } catch {
            // ignore rollback error
          }
          txDepth--;
          throw err;
        }
      }) as T;
    },
    close() {
      raw.close();
      return wrapper;
    },
    async backup(destinationFile: string) {
      await nodeSqlite.backup(raw, destinationFile);
      return { totalPages: 0, remainingPages: 0 };
    },
  };
  return wrapper as Database.Database;
}

let dbInstance: Database.Database | null = null;
let shutdownHookRegistered = false;

function openWithWalRecovery(dbPath: string): Database.Database {
  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;
  if (fs.existsSync(dbPath) && fs.existsSync(walPath) && fs.statSync(walPath).size > 32) {
    let probe: Database.Database | null = null;
    try {
      const req = createRequire(import.meta.url);
      const BetterSqlite3 = req('better-sqlite3');
      probe = new BetterSqlite3(dbPath, { readonly: true }) as Database.Database;
      probe.prepare('SELECT count(*) FROM sqlite_master').get();
      probe.close();
      probe = null;
    } catch (err: any) {
      if (probe) {
        try {
          probe.close();
        } catch {
          // ignore
        }
      }
      const isCorrupt =
        err?.code === 'SQLITE_CORRUPT' ||
        String(err?.message || '').toLowerCase().includes('malformed');
      if (isCorrupt) {
        const qDir = path.join(STORAGE_DIR, 'backups', `quarantine_wal_${Date.now()}`);
        fs.mkdirSync(qDir, { recursive: true });
        if (fs.existsSync(walPath)) fs.renameSync(walPath, path.join(qDir, path.basename(walPath)));
        if (fs.existsSync(shmPath)) fs.renameSync(shmPath, path.join(qDir, path.basename(shmPath)));
        console.warn(`[db] Quarantined mismatched SQLite WAL sidecar to ${qDir}; reopening main database.`);
      }
    }
  }
  let db = openSqliteDatabase(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('wal_autocheckpoint = 100');
  db.pragma('busy_timeout = 15000');
  db.pragma('synchronous = NORMAL');
  let needsAutoRebuild = false;
  let detectedMsgs: string[] = [];
  try {
    const issues = db.pragma('integrity_check(20)') as Array<{ integrity_check?: string }>;
    const msgs = (Array.isArray(issues) ? issues : [])
      .map((r) => String(r?.integrity_check || '').trim())
      .filter((m) => m && m.toLowerCase() !== 'ok');
    if (msgs.length > 0) {
      detectedMsgs = msgs;
      const onlyIndexMismatches = msgs.every((m) =>
        /^(wrong # of entries in index |row \d+ missing from index )/i.test(m)
      );
      if (onlyIndexMismatches) {
        console.warn(`[db] Detected SQLite secondary index mismatch (${msgs.join('; ')}); running REINDEX.`);
        db.exec('REINDEX;');
        const recheck = db.pragma('integrity_check(10)') as Array<{ integrity_check?: string }>;
        const stillBad = (Array.isArray(recheck) ? recheck : []).filter(
          (r) => String(r?.integrity_check || '').trim().toLowerCase() !== 'ok'
        );
        if (stillBad.length > 0) {
          needsAutoRebuild = true;
          console.error('[db] SQLite integrity_check still reports issues after REINDEX:', stillBad);
        }
      } else {
        needsAutoRebuild = true;
        console.error('[db] SQLite integrity_check reported non-index issues:', msgs);
      }
    }
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.code === 'SQLITE_CORRUPT' || msg.includes('malformed') || msg.includes('corrupt')) {
      needsAutoRebuild = true;
      detectedMsgs = [err?.message || 'database disk image is malformed'];
    } else {
      console.warn('[db] Unable to run startup integrity_check:', err);
    }
  }

  if (needsAutoRebuild && fs.existsSync(dbPath)) {
    const backupDir = path.join(STORAGE_DIR, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = Date.now();
    const safetyBackup = path.join(backupDir, `pre_auto_repair_${stamp}.db`);
    const stagingPath = `${dbPath}.auto_repair_${stamp}`;
    try {
      try {
        db.close();
      } catch {
        // ignore close errors before file copy
      }
      fs.copyFileSync(dbPath, safetyBackup);
      fs.copyFileSync(dbPath, stagingPath);
      if (fs.existsSync(walPath)) fs.copyFileSync(walPath, `${stagingPath}-wal`);
      if (fs.existsSync(shmPath)) fs.copyFileSync(shmPath, `${stagingPath}-shm`);
      const repaired = verifyStagingSqliteIntegrity(stagingPath);
      if (repaired.ok) {
        for (const sidecar of [walPath, shmPath]) {
          if (fs.existsSync(sidecar)) {
            try {
              fs.unlinkSync(sidecar);
            } catch {
              // ignore
            }
          }
        }
        fs.copyFileSync(stagingPath, dbPath);
        console.warn(
          `[db] Auto-repaired SQLite database cleanly (${detectedMsgs.join('; ')}). Safety backup saved at ${safetyBackup}.`
        );
      } else {
        console.error(`[db] Auto-repair failed: ${repaired.error}`);
      }
    } catch (repairErr) {
      console.error('[db] Auto-repair exception:', repairErr);
    } finally {
      for (const p of [stagingPath, `${stagingPath}-wal`, `${stagingPath}-shm`]) {
        if (fs.existsSync(p)) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore
          }
        }
      }
    }
    db = openSqliteDatabase(dbPath);
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');
    db.pragma('wal_autocheckpoint = 100');
    db.pragma('busy_timeout = 15000');
    db.pragma('synchronous = NORMAL');
  }

  return db;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = openWithWalRecovery(DB_PATH);

  if (fs.existsSync(SCHEMA_PATH)) {
    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
    db.exec(schemaSql);
  }

  ensureProfilColumns(db);
  ensureExtendedTables(db);
  ensureJenjangSchema(db);
  ensureTahunAjaranSchema(db);
  ensureDapodikEmisColumns(db);
  seedInitialData(db);
  ensureMultiLembagaSchemaAndSeed(db);
  ensureChildTableJenjangIsolation(db);
  ensureCentralPeopleRegistrySchema(db);
  ensureYayasanSchemaAndSeed(db);
  ensureAllUnitBaselines(db);
  syncYayasanToUnitProfiles(db);
  if (process.env.SPJ_SEED_SAMPLE_DATA === 'true') {
    seedJenjang2SampleIfEmpty(db);
    seedJenjang3PkbmSampleIfEmpty(db);
    seedNewLembagaSamplesIfEmpty(db);
    seedDapodikEmisSampleIfEmpty(db);
  }
  syncUnformattedBkuUraian(db);
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore if another reader holds a lock
  }
  if (!shutdownHookRegistered) {
    shutdownHookRegistered = true;
    const flushWal = () => {
      try {
        dbInstance?.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore
      }
    };
    process.once('beforeExit', flushWal);
    process.once('SIGTERM', () => {
      flushWal();
      process.exit(0);
    });
    process.once('SIGINT', () => {
      flushWal();
      process.exit(0);
    });
  }
  dbInstance = db;
  return db;
}

export function getJenjangIdFromReq(req: { query?: any; headers?: any; body?: any }): number {
  const raw = req?.query?.jenjangId ?? req?.headers?.['x-jenjang-id'] ?? req?.body?.jenjang_id;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed > 0) {
    try {
      const exists = getDb().prepare('SELECT id FROM jenjang WHERE id = ?').get(parsed) as { id: number } | undefined;
      if (exists) return exists.id;
    } catch {
      return 1;
    }
  }
  return 1;
}

export function getDefaultTahun(db?: Database.Database): number {
  try {
    const d = db || getDb();
    const def = d.prepare('SELECT tahun FROM tahun_anggaran WHERE is_default = 1 ORDER BY tahun DESC LIMIT 1').get() as { tahun: number } | undefined;
    if (def?.tahun) return def.tahun;
    const act = d.prepare("SELECT tahun FROM tahun_anggaran WHERE status = 'AKTIF' ORDER BY tahun DESC LIMIT 1").get() as { tahun: number } | undefined;
    if (act?.tahun) return act.tahun;
  } catch {
    // ignore
  }
  return 2026;
}

export function getTahunFromReq(req: { query?: any; headers?: any; body?: any }): number {
  const raw = req?.query?.tahun ?? req?.headers?.['x-tahun-anggaran'] ?? req?.body?.tahun;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 2020 && parsed <= 2099) {
    return parsed;
  }
  return getDefaultTahun();
}

export function isTahunAnggaranLocked(db: Database.Database, tahun: number): boolean {
  try {
    const row = db
      .prepare('SELECT status FROM tahun_anggaran WHERE tahun = ? LIMIT 1')
      .get(Number(tahun)) as { status?: string } | undefined;
    const st = String(row?.status || '').toUpperCase();
    return st === 'TUTUP' || st === 'TERKUNCI';
  } catch {
    return false;
  }
}

export function assertTahunAnggaranUnlocked(
  db: Database.Database,
  tahun: number,
  res: { status: (code: number) => { json: (body: any) => any } },
  actionLabel = 'perubahan data keuangan'
): boolean {
  if (isTahunAnggaranLocked(db, tahun)) {
    res.status(409).json({
      error: `Tahun anggaran ${tahun} sudah dikunci/ditutup sehingga ${actionLabel} tidak dapat dilakukan. Hubungi Super Admin Yayasan bila perlu membuka kunci tahun anggaran.`,
      code: 'TAHUN_TERKUNCI',
    });
    return false;
  }
  return true;
}

export function logPrintEvent(
  db: Database.Database,
  entry: {
    jenjangId: number;
    tahun: number;
    tahap?: string;
    jenisLaporan: string;
    format?: string;
    namaFile?: string;
    actorId?: number | null;
    actorNama?: string;
  }
) {
  try {
    db.prepare(
      `INSERT INTO print_log (jenjang_id, tahun, tahap, jenis_laporan, format, nama_file, dicetak_oleh, dicetak_oleh_nama)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      Number(entry.jenjangId || 1),
      Number(entry.tahun || 2026),
      String(entry.tahap || 'TAHUNAN'),
      String(entry.jenisLaporan || 'LAPORAN_SPJ'),
      String(entry.format || 'PDF').toUpperCase(),
      String(entry.namaFile || ''),
      entry.actorId ?? null,
      String(entry.actorNama || '')
    );
  } catch {
    // non-fatal audit write
  }
}

function ensureExtendedTables(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ustadz (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    CREATE TABLE IF NOT EXISTS santri_kelas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tahun INTEGER NOT NULL DEFAULT 2026,
      tingkat TEXT NOT NULL,
      nama_kelas TEXT NOT NULL,
      wali_kelas TEXT DEFAULT '',
      jumlah_putra INTEGER NOT NULL DEFAULT 0 CHECK(jumlah_putra >= 0),
      jumlah_putri INTEGER NOT NULL DEFAULT 0 CHECK(jumlah_putri >= 0),
      keterangan TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS rekanan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    CREATE TABLE IF NOT EXISTS mutasi_kas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    CREATE TABLE IF NOT EXISTS berita_acara_kas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    CREATE TABLE IF NOT EXISTS inventaris (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
    CREATE TABLE IF NOT EXISTS lampiran_kegiatan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenis TEXT NOT NULL CHECK(jenis IN ('UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR', 'SURAT_TUGAS', 'BERITA_ACARA', 'PAKET_RAPAT')),
      nomor_dokumen TEXT DEFAULT '',
      judul TEXT NOT NULL,
      tanggal TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      tempat TEXT DEFAULT '',
      agenda_uraian TEXT DEFAULT '',
      peserta_json TEXT DEFAULT '[]',
      detail_json TEXT DEFAULT '',
      transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS spj_draft_sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section_key TEXT NOT NULL UNIQUE,
      judul TEXT NOT NULL,
      blocks_json TEXT NOT NULL,
      is_custom INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS sk_ustadz (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1,
      tahun INTEGER NOT NULL DEFAULT 2026,
      ustadz_id INTEGER NOT NULL UNIQUE REFERENCES ustadz(id) ON DELETE CASCADE,
      nomor_sk TEXT NOT NULL,
      tanggal_sk TEXT NOT NULL DEFAULT '2026-01-02',
      tmt_mulai TEXT NOT NULL DEFAULT '2026-01-02',
      berlaku_sampai TEXT NOT NULL DEFAULT '31 Desember 2026',
      tempat_lahir TEXT DEFAULT '',
      tanggal_lahir TEXT DEFAULT '',
      pendidikan_terakhir TEXT DEFAULT 'Pondok Pesantren / S1',
      tugas_mengajar TEXT DEFAULT '',
      gaji_pokok REAL NOT NULL DEFAULT 0,
      tunjangan REAL NOT NULL DEFAULT 0,
      nomor_surat_usulan TEXT DEFAULT '',
      tembusan_json TEXT DEFAULT '[]',
      judul TEXT NOT NULL DEFAULT 'SURAT KEPUTUSAN PENGANGKATAN GURU / USTADZ',
      blocks_json TEXT NOT NULL,
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS sk_lembaga (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
      tahun INTEGER NOT NULL DEFAULT 2026,
      jenis_sk TEXT NOT NULL CHECK(jenis_sk IN ('BENDAHARA', 'OPERATOR_DAPODIK_EMIS')),
      nama_petugas TEXT NOT NULL DEFAULT '',
      nip_nik TEXT DEFAULT '',
      tempat_lahir TEXT DEFAULT '',
      tanggal_lahir TEXT DEFAULT '',
      pendidikan_terakhir TEXT DEFAULT 'S-1',
      jabatan_tugas TEXT DEFAULT '',
      nomor_sk TEXT NOT NULL,
      tanggal_sk TEXT NOT NULL DEFAULT '2026-01-02',
      tmt_mulai TEXT NOT NULL DEFAULT '2026-01-02',
      berlaku_sampai TEXT NOT NULL DEFAULT '31 Desember 2026',
      honor_bulanan REAL NOT NULL DEFAULT 0,
      judul TEXT NOT NULL,
      blocks_json TEXT NOT NULL,
      tembusan_json TEXT DEFAULT '[]',
      is_custom INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, jenis_sk)
    );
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
    CREATE TABLE IF NOT EXISTS siswa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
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
      kebutuhan_khusus TEXT DEFAULT 'Tidak Ada',
      disabilitas TEXT DEFAULT 'Tidak Ada',
      nomor_kip_pip TEXT DEFAULT '',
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
    CREATE TABLE IF NOT EXISTS spj_tahap_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
      tahun INTEGER NOT NULL DEFAULT 2026,
      tahap TEXT NOT NULL CHECK(tahap IN ('TAHAP_1', 'TAHAP_2')),
      status TEXT NOT NULL DEFAULT 'TERBUKA' CHECK(status IN ('TERBUKA', 'DITUTUP_DIARSIPKAN')),
      closed_at TEXT DEFAULT '',
      closed_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      closed_by_nama TEXT DEFAULT '',
      arsip_pdf_path TEXT DEFAULT '',
      arsip_meta_json TEXT DEFAULT '{}',
      total_penerimaan REAL NOT NULL DEFAULT 0,
      total_pengeluaran REAL NOT NULL DEFAULT 0,
      saldo_akhir_bku REAL NOT NULL DEFAULT 0,
      saldo_akhir_kas REAL NOT NULL DEFAULT 0,
      saldo_akhir_bank REAL NOT NULL DEFAULT 0,
      jumlah_transaksi INTEGER NOT NULL DEFAULT 0,
      catatan TEXT DEFAULT '',
      reopened_at TEXT DEFAULT '',
      reopened_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, tahap)
    );
    CREATE TABLE IF NOT EXISTS kartu_pelajar_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL UNIQUE REFERENCES jenjang(id) ON DELETE CASCADE,
      instansi_atas TEXT NOT NULL DEFAULT '',
      nama_sekolah TEXT NOT NULL DEFAULT '',
      alamat_baris TEXT NOT NULL DEFAULT '',
      label_kepala TEXT NOT NULL DEFAULT '',
      nama_kepala TEXT NOT NULL DEFAULT '',
      nomor_induk_mode TEXT NOT NULL DEFAULT 'AUTO_NISN_NIS',
      warna_utama TEXT NOT NULL DEFAULT '#005414',
      warna_aksen TEXT NOT NULL DEFAULT '#22D829',
      warna_rim TEXT NOT NULL DEFAULT '#E5E7EB',
      mode_logo_belakang TEXT NOT NULL DEFAULT 'AUTO',
      logo_kartu_path TEXT NOT NULL DEFAULT '',
      stempel_kartu_path TEXT NOT NULL DEFAULT '',
      ttd_kartu_path TEXT NOT NULL DEFAULT '',
      tampilkan_stempel INTEGER NOT NULL DEFAULT 1,
      tampilkan_ttd INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE IF NOT EXISTS rkb_nphd (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      tahap TEXT NOT NULL DEFAULT 'TAHUNAN',
      nomor_dinas TEXT NOT NULL DEFAULT '900 / 7677 / 25.02 / 2026',
      nomor_lembaga TEXT NOT NULL DEFAULT '061/YPB.MU/SK/X/2026',
      tanggal_naskah TEXT NOT NULL DEFAULT '20 Oktober 2026',
      sumber_dana TEXT NOT NULL DEFAULT 'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana BKK Provinsi Jawa Timur',
      items_json TEXT NOT NULL DEFAULT '[]',
      ustadz_bulan INTEGER NOT NULL DEFAULT 6,
      ustadz_nominal REAL NOT NULL DEFAULT 300000,
      ustadz_jumlah INTEGER NOT NULL DEFAULT 4,
      ustadz_manual_text TEXT NOT NULL DEFAULT '',
      pihak_kedua_jabatan TEXT NOT NULL DEFAULT 'Kepala Madrasah',
      pihak_kedua_lembaga TEXT NOT NULL DEFAULT '',
      pihak_kedua_nama TEXT NOT NULL DEFAULT '',
      pihak_kesatu_jabatan TEXT NOT NULL DEFAULT 'Kepala Dinas Pendidikan',
      pihak_kesatu_instansi TEXT NOT NULL DEFAULT 'Kabupaten Tulungagung',
      pihak_kesatu_nama TEXT NOT NULL DEFAULT 'SUDARMAJI, S.Sos., M.Si',
      pihak_kesatu_pangkat TEXT NOT NULL DEFAULT 'Pembina Utama Muda, IV/c',
      pihak_kesatu_nip TEXT NOT NULL DEFAULT '197101101991011002',
      sisa_tahap_sebelumnya REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, tahap)
    );
    CREATE INDEX IF NOT EXISTS idx_arkas_kertas_kerja_jenjang ON arkas_kertas_kerja(jenjang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_arkas_rapor_jenjang ON arkas_rapor_rkt(jenjang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_siswa_jenjang_tahun ON siswa(jenjang_id, tahun, kelas_id);
    CREATE INDEX IF NOT EXISTS idx_mapel_jenjang_tahun ON mata_pelajaran(jenjang_id, tahun, kurikulum);
    CREATE INDEX IF NOT EXISTS idx_spj_tahap_status_lookup ON spj_tahap_status(jenjang_id, tahun, tahap);
    CREATE INDEX IF NOT EXISTS idx_rkb_nphd_lookup ON rkb_nphd(jenjang_id, tahun, tahap);
  `);
}

function ensureProfilColumns(db: Database.Database) {
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(profil_madrasah)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const migrations: Array<[string, string]> = [
    ['telepon', "TEXT DEFAULT ''"],
    ['tahun_berdiri', "TEXT DEFAULT ''"],
    ['nomor_surat_pengantar', "TEXT DEFAULT ''"],
    ['nomor_surat_laporan', "TEXT DEFAULT ''"],
    ['tanggal_laporan', "TEXT DEFAULT ''"],
    ['periode_laporan', "TEXT DEFAULT 'Tahap I (Januari s.d. Juni 2026)'"],
    ['dinas_tujuan', "TEXT DEFAULT 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas'"],
    ['alamat_dinas', "TEXT DEFAULT ''"],
    ['nama_yayasan', "TEXT DEFAULT 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”'"],
    ['akta_notaris', "TEXT DEFAULT 'No. 4/2016'"],
    ['sk_kemenkumham', "TEXT DEFAULT 'AHU-0023927.AH.01.04.Tahun 2015'"],
    ['alamat_yayasan', "TEXT DEFAULT 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274'"],
    ['telepon_yayasan', "TEXT DEFAULT '081334337330'"],
    ['nama_ketua_yayasan', "TEXT DEFAULT 'HAMIM HIDAYATULLOH, S.Pn.'"],
    ['tempat_penetapan_sk', "TEXT DEFAULT 'Bandung – Tulungagung'"],
    ['nama_operator', "TEXT DEFAULT ''"],
    ['kop_surat_path', "TEXT DEFAULT ''"],
    ['kop_yayasan_path', "TEXT DEFAULT ''"],
    ['kurikulum_aktif', "TEXT DEFAULT 'Kurikulum Merdeka'"],
  ];
  for (const [col, def] of migrations) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE profil_madrasah ADD COLUMN ${col} ${def}`);
    }
  }
  db.prepare(
    `UPDATE profil_madrasah SET
      nama_yayasan = COALESCE(NULLIF(nama_yayasan, ''), 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”'),
      akta_notaris = COALESCE(NULLIF(akta_notaris, ''), 'No. 4/2016'),
      sk_kemenkumham = COALESCE(NULLIF(sk_kemenkumham, ''), 'AHU-0023927.AH.01.04.Tahun 2015'),
      alamat_yayasan = COALESCE(NULLIF(alamat_yayasan, ''), 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274'),
      telepon_yayasan = COALESCE(NULLIF(telepon_yayasan, ''), '081334337330'),
      nama_ketua_yayasan = COALESCE(NULLIF(nama_ketua_yayasan, ''), 'HAMIM HIDAYATULLOH, S.Pn.'),
      tempat_penetapan_sk = COALESCE(NULLIF(tempat_penetapan_sk, ''), 'Bandung – Tulungagung')`
  ).run();
}

function ensureJenjangSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jenjang (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kode TEXT NOT NULL UNIQUE,
      nama TEXT NOT NULL,
      nama_singkat TEXT NOT NULL,
      keterangan TEXT DEFAULT '',
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);

  const jCols = new Set(
    (db.prepare('PRAGMA table_info(jenjang)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!jCols.has('nama') || !jCols.has('nama_singkat') || !jCols.has('keterangan')) {
    const hasLegacyNama = jCols.has('nama_jenjang');
    const hasLegacySingkatan = jCols.has('singkatan');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE jenjang_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kode TEXT NOT NULL UNIQUE,
          nama TEXT NOT NULL,
          nama_singkat TEXT NOT NULL,
          keterangan TEXT DEFAULT '',
          aktif INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
      `);
      if (hasLegacyNama && hasLegacySingkatan) {
        db.exec(`
          INSERT INTO jenjang_migrated (id, kode, nama, nama_singkat, keterangan, aktif, created_at)
          SELECT id, kode, nama_jenjang, singkatan, '', aktif, created_at FROM jenjang;
        `);
      }
      db.exec(`
        DROP TABLE jenjang;
        ALTER TABLE jenjang_migrated RENAME TO jenjang;
      `);
    })();
  }

  const jenjangCount = (db.prepare('SELECT COUNT(*) as c FROM jenjang').get() as { c: number }).c;
  if (jenjangCount === 0) {
    const ins = db.prepare('INSERT INTO jenjang (id, kode, nama, nama_singkat, keterangan, aktif) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run(1, 'ULA', 'Madrasah Diniyah Ula Miftahul Ulum', 'MDT Ula', 'Madrasah Diniyah Takmiliyah Ula (Tingkat Dasar)', 1);
    ins.run(2, 'WST', 'Madrasah Diniyah Wustha Miftahul Ulum', 'MDT Wustha', 'Madrasah Diniyah Takmiliyah Wustha (Tingkat Menengah)', 1);
  } else {
    db.prepare("UPDATE jenjang SET nama_singkat = 'MDT Ula', aktif = 1 WHERE kode = 'ULA'").run();
    db.prepare("UPDATE jenjang SET nama = 'Madrasah Diniyah Wustha Miftahul Ulum', nama_singkat = 'MDT Wustha', aktif = 1 WHERE kode = 'WST'").run();
  }

  // Unit #3: PKBM — diaktifkan (aktif = 1) sesuai struktur 7 unit SIM Yayasan Bhakti
  const hasPkbm = db.prepare("SELECT id FROM jenjang WHERE kode = 'PKBM'").get() as { id: number } | undefined;
  if (!hasPkbm) {
    const hasId3 = db.prepare('SELECT id FROM jenjang WHERE id = 3').get();
    if (!hasId3) {
      db.prepare(
        'INSERT INTO jenjang (id, kode, nama, nama_singkat, keterangan, aktif) VALUES (3, ?, ?, ?, ?, 1)'
      ).run('PKBM', 'PKBM Miftahul Ulum', 'PKBM', 'Pusat Kegiatan Belajar Masyarakat (Paket A, B, C)');
    } else {
      db.prepare(
        'INSERT INTO jenjang (kode, nama, nama_singkat, keterangan, aktif) VALUES (?, ?, ?, ?, 1)'
      ).run('PKBM', 'PKBM Miftahul Ulum', 'PKBM', 'Pusat Kegiatan Belajar Masyarakat (Paket A, B, C)');
    }
  } else {
    db.prepare(
      `UPDATE jenjang SET aktif = 1,
       keterangan = CASE WHEN keterangan LIKE 'Arsip Legacy%' OR COALESCE(keterangan, '') = '' THEN 'Pusat Kegiatan Belajar Masyarakat (Paket A, B, C)' ELSE keterangan END
       WHERE kode = 'PKBM'`
    ).run();
  }

  // Unit #4, #5, #6 (nama resmi terbaru) + Unit #7 (Pondok Pesantren)
  const targetActiveInstitutions: Array<{
    preferredId: number;
    kode: string;
    nama: string;
    singkat: string;
    ket: string;
    legacyNames: string[];
    legacySingkats: string[];
  }> = [
    {
      preferredId: 4,
      kode: 'MTS',
      nama: 'MTs Miftahul Huda',
      singkat: 'MTs Miftahul Huda',
      ket: 'Madrasah Tsanawiyah Miftahul Huda',
      legacyNames: ['MTs Miftahul Ulum'],
      legacySingkats: ['MTs', 'MTs Miftahul Ulum'],
    },
    {
      preferredId: 5,
      kode: 'MA',
      nama: 'MA Unggulan',
      singkat: 'MA Unggulan',
      ket: 'Madrasah Aliyah Unggulan',
      legacyNames: ['MA Miftahul Ulum'],
      legacySingkats: ['MA', 'MA Miftahul Ulum'],
    },
    {
      preferredId: 6,
      kode: 'SMK',
      nama: 'SMK Bhakti',
      singkat: 'SMK Bhakti',
      ket: 'Sekolah Menengah Kejuruan Bhakti',
      legacyNames: ['SMK Miftahul Ulum'],
      legacySingkats: ['SMK', 'SMK Miftahul Ulum'],
    },
    {
      preferredId: 7,
      kode: 'PONPES',
      nama: 'Pondok Pesantren',
      singkat: 'Pondok Pesantren',
      ket: 'Pondok Pesantren (Unit Pendidikan Kepesantrenan)',
      legacyNames: [],
      legacySingkats: [],
    },
  ];
  for (const inst of targetActiveInstitutions) {
    const exists = db
      .prepare('SELECT id, nama, nama_singkat, keterangan FROM jenjang WHERE kode = ?')
      .get(inst.kode) as { id: number; nama: string; nama_singkat: string; keterangan: string } | undefined;
    if (!exists) {
      const idTaken = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(inst.preferredId);
      if (!idTaken) {
        db.prepare(
          'INSERT INTO jenjang (id, kode, nama, nama_singkat, keterangan, aktif) VALUES (?, ?, ?, ?, ?, 1)'
        ).run(inst.preferredId, inst.kode, inst.nama, inst.singkat, inst.ket);
      } else {
        db.prepare(
          'INSERT INTO jenjang (kode, nama, nama_singkat, keterangan, aktif) VALUES (?, ?, ?, ?, 1)'
        ).run(inst.kode, inst.nama, inst.singkat, inst.ket);
      }
    } else {
      const nextNama = !exists.nama || inst.legacyNames.includes(exists.nama) ? inst.nama : exists.nama;
      const nextSingkat = !exists.nama_singkat || inst.legacySingkats.includes(exists.nama_singkat) ? inst.singkat : exists.nama_singkat;
      const nextKet = !exists.keterangan || exists.keterangan.includes('Miftahul Ulum') ? inst.ket : exists.keterangan;
      db.prepare('UPDATE jenjang SET nama = ?, nama_singkat = ?, keterangan = ?, aktif = 1 WHERE id = ?').run(
        nextNama,
        nextSingkat,
        nextKet,
        exists.id
      );
    }
  }

  const scopedTables = [
    'profil_madrasah',
    'pagu_anggaran',
    'pencairan_dana',
    'alokasi_anggaran',
    'transaksi',
    'buku_kas',
    'ustadz',
    'santri_kelas',
    'mutasi_kas',
    'berita_acara_kas',
    'inventaris',
    'lampiran_kegiatan',
    'sk_ustadz',
  ];

  for (const tbl of scopedTables) {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!cols.has('jenjang_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN jenjang_id INTEGER NOT NULL DEFAULT 1`);
    }
  }

  // Migrate spj_draft_sections to composite UNIQUE(jenjang_id, section_key)
  const draftCols = new Set(
    (db.prepare('PRAGMA table_info(spj_draft_sections)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!draftCols.has('jenjang_id')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE spj_draft_sections_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
          tahun INTEGER NOT NULL DEFAULT 2026,
          section_key TEXT NOT NULL,
          judul TEXT NOT NULL,
          blocks_json TEXT NOT NULL,
          is_custom INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
          UNIQUE(jenjang_id, tahun, section_key)
        );
        INSERT INTO spj_draft_sections_new (jenjang_id, tahun, section_key, judul, blocks_json, is_custom, updated_at)
        SELECT 1, 2026, section_key, judul, blocks_json, is_custom, updated_at FROM spj_draft_sections;
        DROP TABLE spj_draft_sections;
        ALTER TABLE spj_draft_sections_new RENAME TO spj_draft_sections;
      `);
    })();
  }
}

function ensureTahunAjaranSchema(db: Database.Database) {
  // 1. tahun_anggaran columns (tahun_ajaran, is_default)
  const taCols = new Set(
    (db.prepare('PRAGMA table_info(tahun_anggaran)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!taCols.has('tahun_ajaran')) {
    db.exec(`ALTER TABLE tahun_anggaran ADD COLUMN tahun_ajaran TEXT NOT NULL DEFAULT ''`);
  }
  if (!taCols.has('is_default')) {
    db.exec(`ALTER TABLE tahun_anggaran ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0`);
  }

  db.prepare(`UPDATE tahun_anggaran SET tahun_ajaran = (CAST(tahun AS TEXT) || '/' || CAST(tahun + 1 AS TEXT)) WHERE COALESCE(tahun_ajaran, '') = ''`).run();

  const seedYears: Array<{ tahun: number; tahun_ajaran: string; keterangan: string; status: 'AKTIF' | 'TUTUP'; is_default: number }> = [
    { tahun: 2025, tahun_ajaran: '2025/2026', keterangan: 'Tahun Ajaran 2025/2026 (Arsip & Persiapan)', status: 'TUTUP', is_default: 0 },
    { tahun: 2026, tahun_ajaran: '2026/2027', keterangan: 'Tahun Ajaran & Anggaran 2026/2027 (Juknis BOSP 2026)', status: 'AKTIF', is_default: 1 },
    { tahun: 2027, tahun_ajaran: '2027/2028', keterangan: 'Tahun Ajaran 2027/2028 (Perencanaan Baru)', status: 'AKTIF', is_default: 0 },
  ];
  const insYear = db.prepare(
    `INSERT OR IGNORE INTO tahun_anggaran (tahun, tahun_ajaran, keterangan, status, is_default) VALUES (?, ?, ?, ?, ?)`
  );
  for (const sy of seedYears) {
    insYear.run(sy.tahun, sy.tahun_ajaran, sy.keterangan, sy.status, sy.is_default);
  }
  const hasDefault = db.prepare('SELECT COUNT(*) as c FROM tahun_anggaran WHERE is_default = 1').get() as { c: number };
  if (hasDefault.c === 0) {
    db.prepare('UPDATE tahun_anggaran SET is_default = 1 WHERE tahun = 2026').run();
  }

  // 2. Add tahun column to all operational tables that lack it
  const yearScopedTables = [
    'transaksi',
    'buku_kas',
    'ustadz',
    'sk_ustadz',
    'mutasi_kas',
    'berita_acara_kas',
    'inventaris',
    'lampiran_kegiatan',
  ];
  for (const tbl of yearScopedTables) {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!cols.has('tahun')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN tahun INTEGER NOT NULL DEFAULT 2026`);
    }
  }

  // Extra SK Yayasan fields on sk_ustadz
  const skCols = new Set(
    (db.prepare('PRAGMA table_info(sk_ustadz)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const skMigrations: Array<[string, string]> = [
    ['gaji_pokok', 'REAL NOT NULL DEFAULT 0'],
    ['tunjangan', 'REAL NOT NULL DEFAULT 0'],
    ['nomor_surat_usulan', "TEXT DEFAULT ''"],
    ['tembusan_json', "TEXT DEFAULT '[]'"],
  ];
  for (const [col, def] of skMigrations) {
    if (!skCols.has(col)) {
      db.exec(`ALTER TABLE sk_ustadz ADD COLUMN ${col} ${def}`);
    }
  }

  // Backfill gaji_pokok on existing sk_ustadz rows from ustadz.honor_bulanan when still 0
  db.exec(`
    UPDATE sk_ustadz
    SET gaji_pokok = COALESCE((SELECT u.honor_bulanan FROM ustadz u WHERE u.id = sk_ustadz.ustadz_id), 0)
    WHERE gaji_pokok = 0 AND EXISTS (SELECT 1 FROM ustadz u WHERE u.id = sk_ustadz.ustadz_id AND u.honor_bulanan > 0);
  `);

  // 3. Migrate spj_draft_sections to composite UNIQUE(jenjang_id, tahun, section_key)
  const draftCols = new Set(
    (db.prepare('PRAGMA table_info(spj_draft_sections)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!draftCols.has('tahun')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE spj_draft_sections_yr (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
          tahun INTEGER NOT NULL DEFAULT 2026,
          section_key TEXT NOT NULL,
          judul TEXT NOT NULL,
          blocks_json TEXT NOT NULL,
          is_custom INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
          UNIQUE(jenjang_id, tahun, section_key)
        );
        INSERT INTO spj_draft_sections_yr (jenjang_id, tahun, section_key, judul, blocks_json, is_custom, updated_at)
        SELECT jenjang_id, 2026, section_key, judul, blocks_json, is_custom, updated_at FROM spj_draft_sections;
        DROP TABLE spj_draft_sections;
        ALTER TABLE spj_draft_sections_yr RENAME TO spj_draft_sections;
      `);
    })();
  }

  // 4. Migrate alokasi_anggaran from global UNIQUE(kode_anggaran) to composite UNIQUE(jenjang_id, tahun, kode_anggaran)
  const alokSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'alokasi_anggaran'")
    .get() as { sql?: string } | undefined;
  const alokSqlNorm = String(alokSchemaRow?.sql || '').replace(/\s+/g, ' ').toLowerCase();
  if (alokSqlNorm && !alokSqlNorm.includes('unique(jenjang_id, tahun, kode_anggaran)') && !alokSqlNorm.includes('unique (jenjang_id, tahun, kode_anggaran)')) {
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE alokasi_anggaran_scoped (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
            tahun INTEGER NOT NULL DEFAULT 2026,
            kategori_id INTEGER NOT NULL REFERENCES kategori_belanja(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            kode_anggaran TEXT NOT NULL,
            nama_kegiatan TEXT NOT NULL,
            uraian TEXT DEFAULT '',
            jumlah_anggaran REAL NOT NULL CHECK(jumlah_anggaran >= 0),
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            UNIQUE(jenjang_id, tahun, kode_anggaran)
          );
          INSERT INTO alokasi_anggaran_scoped (id, jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran, created_at)
          SELECT id, jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran, created_at FROM alokasi_anggaran;
          DROP TABLE alokasi_anggaran;
          ALTER TABLE alokasi_anggaran_scoped RENAME TO alokasi_anggaran;
          CREATE INDEX IF NOT EXISTS idx_alokasi_jenjang_tahun ON alokasi_anggaran(jenjang_id, tahun);
        `);
      })();
      db.prepare('PRAGMA foreign_key_check').all();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
}

export function reloadDb(): Database.Database {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
  return getDb();
}

function seedInitialData(db: Database.Database) {
  const profilCount = (db.prepare('SELECT COUNT(*) as c FROM profil_madrasah').get() as { c: number }).c;
  if (profilCount === 0) {
    // Only set institutional name; leave pejabat, alamat, rekening blank for user configuration
    db.prepare(`
      INSERT INTO profil_madrasah (nama_madrasah) VALUES ('Madrasah Diniyah Miftahul Ulum')
    `).run();
  }

  const tahunCount = (db.prepare('SELECT COUNT(*) as c FROM tahun_anggaran').get() as { c: number }).c;
  if (tahunCount === 0) {
    db.prepare(`
      INSERT INTO tahun_anggaran (tahun, tahun_ajaran, keterangan, status, is_default)
      VALUES (2026, '2026/2027', 'Tahun Ajaran & Anggaran 2026/2027', 'AKTIF', 1)
    `).run();
  }

  const sumberCount = (db.prepare('SELECT COUNT(*) as c FROM sumber_dana').get() as { c: number }).c;
  if (sumberCount === 0) {
    db.prepare(`
      INSERT INTO sumber_dana (kode, nama_sumber, keterangan, status)
      VALUES ('BOS-MD', 'BOS Madrasah Diniyah', 'Bantuan Operasional Sekolah Madrasah Diniyah Tahun 2026', 'AKTIF')
    `).run();
  }
  const hasBopKst = db.prepare("SELECT id FROM sumber_dana WHERE kode = 'BOP-KST'").get();
  if (!hasBopKst) {
    db.prepare(`
      INSERT INTO sumber_dana (kode, nama_sumber, keterangan, status)
      VALUES ('BOP-KST', 'BOP Kesetaraan Reguler', 'Dana BOSP / BOP Kesetaraan PKBM Tahun 2026 (Permendikdasmen No. 8 Tahun 2026)', 'AKTIF')
    `).run();
  }

  const userCount = (db.prepare('SELECT COUNT(*) as c FROM pengguna').get() as { c: number }).c;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO pengguna (nama, username, password_hash, role, status)
      VALUES (?, ?, ?, ?, 'AKTIF')
    `);
    insertUser.run('Administrator Sistem', 'admin', bcrypt.hashSync('admin2026', 10), 'ADMIN');
    insertUser.run('Bendahara Madrasah', 'bendahara', bcrypt.hashSync('bendahara2026', 10), 'BENDAHARA');
    insertUser.run('Kepala Madrasah', 'kepala', bcrypt.hashSync('kepala2026', 10), 'KEPALA_MADRASAH');
    insertUser.run('Sekretaris Madrasah', 'sekretaris', bcrypt.hashSync('sekretaris2026', 10), 'SEKRETARIS');
  }

  const katCount = (db.prepare('SELECT COUNT(*) as c FROM kategori_belanja').get() as { c: number }).c;
  if (katCount === 0) {
    const insertKat = db.prepare(`
      INSERT INTO kategori_belanja (kode_kategori, nama_kategori, komponen_juknis, deskripsi, aktif)
      VALUES (?, ?, ?, ?, 1)
    `);
    const juknis2026 = [
      ['5.1.1', 'Penerimaan Santri Baru', 'Komponen 1 Juknis BOS 2026', 'Administrasi pendaftaran, formulir, dan publikasi penerimaan santri baru'],
      ['5.1.2', 'Pengembangan Perpustakaan & Kitab', 'Komponen 2 Juknis BOS 2026', 'Pengadaan kitab kuning, buku pelajaran diniyah, dan bahan pustaka'],
      ['5.1.3', 'Kegiatan Pembelajaran & Ekstrakurikuler', 'Komponen 3 Juknis BOS 2026', 'Alat peraga, bahan ajar, dan kegiatan ekstrakurikuler keagamaan'],
      ['5.1.4', 'Kegiatan Asesmen & Evaluasi Pembelajaran', 'Komponen 4 Juknis BOS 2026', 'Ujian semester, ujian akhir diniyah, dan penggandaan soal evaluasi'],
      ['5.1.5', 'Administrasi & Pengelolaan Madrasah', 'Komponen 5 Juknis BOS 2026', 'Alat tulis kantor (ATK), penggandaan dokumen, dan administrasi operasional'],
      ['5.1.6', 'Pengembangan Profesi Ustadz/Guru', 'Komponen 6 Juknis BOS 2026', 'Pelatihan, workshop kurikulum diniyah, dan forum KKG/MGMP'],
      ['5.1.7', 'Langganan Daya & Jasa', 'Komponen 7 Juknis BOS 2026', 'Listrik, air bersih, internet, dan jasa layanan operasional madrasah'],
      ['5.1.8', 'Pemeliharaan Sarana & Prasarana', 'Komponen 8 Juknis BOS 2026', 'Perbaikan ringan ruang kelas, meja kursi, papan tulis, dan sanitasi'],
      ['5.1.9', 'Penyediaan Alat Multi Media Pembelajaran', 'Komponen 9 Juknis BOS 2026', 'Perangkat komputer, proyektor, dan media pembelajaran digital'],
      ['5.1.10', 'Pembayaran Honorarium Ustadz/Tenaga Non-ASN', 'Komponen 10 Juknis BOS 2026', 'Honorarium guru diniyah dan tenaga administrasi sesuai ketentuan Juknis BOS 2026'],
    ];
    for (const row of juknis2026) {
      insertKat.run(...row);
    }
  }

  const taxConfCount = (db.prepare('SELECT COUNT(*) as c FROM konfigurasi_pajak').get() as { c: number }).c;
  if (taxConfCount === 0) {
    const insertTax = db.prepare(`
      INSERT INTO konfigurasi_pajak (kode_pajak, nama_pajak, tarif_persen, keterangan, aktif)
      VALUES (?, ?, ?, ?, 1)
    `);
    insertTax.run('NON_PAJAK', 'Tidak Kena Pajak', 0, 'Transaksi di bawah batas kena pajak atau dikecualikan');
    insertTax.run('PPN', 'PPN (Pajak Pertambahan Nilai)', 11, 'Tarif dapat disesuaikan sesuai peraturan perpajakan berlaku');
    insertTax.run('PPH_21', 'PPh Pasal 21 (Honorarium)', 5, 'Potongan honorarium sesuai status NPWP/ketentuan');
    insertTax.run('PPH_22', 'PPh Pasal 22 (Belanja Barang)', 1.5, 'Belanja barang pemerintah/lembaga di atas batas ketentuan');
    insertTax.run('PPH_23', 'PPh Pasal 23 (Jasa)', 2, 'Pemotongan pajak atas jasa teknis/pemeliharaan');
  }

  const numCount = (db.prepare('SELECT COUNT(*) as c FROM pengaturan_nomor').get() as { c: number }).c;
  if (numCount === 0) {
    const insertNum = db.prepare(`
      INSERT INTO pengaturan_nomor (jenis_dokumen, prefix, format_nomor, nomor_terakhir, tahun, reset_tahunan)
      VALUES (?, ?, ?, 0, 2026, 1)
    `);
    insertNum.run('TRANSAKSI', 'TRX', '{PREFIX}/{TAHUN}/{URUT}');
    insertNum.run('KWITANSI', 'KWT', '{PREFIX}/{TAHUN}/{URUT}');
    insertNum.run('NOTA', 'NOT', '{PREFIX}/{TAHUN}/{URUT}');
    insertNum.run('PENCAIRAN', 'PCR', '{PREFIX}/{TAHUN}/{URUT}');
    insertNum.run('SPJ', 'SPJ', '{PREFIX}/MU/{TAHUN}/{URUT}');
    insertNum.run('MUTASI', 'MTS', '{PREFIX}/{TAHUN}/{URUT}');
  } else {
    const hasMutasi = db.prepare("SELECT COUNT(*) as c FROM pengaturan_nomor WHERE jenis_dokumen = 'MUTASI'").get() as { c: number };
    if (hasMutasi.c === 0) {
      db.prepare(
        `INSERT INTO pengaturan_nomor (jenis_dokumen, prefix, format_nomor, nomor_terakhir, tahun, reset_tahunan)
         VALUES ('MUTASI', 'MTS', '{PREFIX}/{TAHUN}/{URUT}', 0, 2026, 1)`
      ).run();
    }
  }
}

function computeNextUniqueNumber(
  db: Database.Database,
  jenisDokumen: string,
  jenjangId = 1,
  tahun = 2026
): { candidate: string; nextSeq: number; rowId: number | null } {
  const row = db.prepare('SELECT * FROM pengaturan_nomor WHERE jenis_dokumen = ?').get(jenisDokumen) as
    | { id: number; prefix: string; format_nomor: string; nomor_terakhir: number; tahun: number }
    | undefined;
  const jenjang = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const kode =
    jenjang?.kode ||
    (jenjangId === 7
      ? 'PONPES'
      : jenjangId === 6
        ? 'SMK'
        : jenjangId === 5
          ? 'MA'
          : jenjangId === 4
            ? 'MTS'
            : jenjangId === 3
              ? 'PKBM'
              : jenjangId === 2
                ? 'WST'
                : 'ULA');
  if (!row) {
    return { candidate: `${jenisDokumen}/${kode}/${tahun}/${Date.now()}`, nextSeq: 1, rowId: null };
  }
  const uniqueCheckMap: Record<string, { table: string; col: string }> = {
    TRANSAKSI: { table: 'transaksi', col: 'nomor_transaksi' },
    KWITANSI: { table: 'kwitansi', col: 'nomor_kwitansi' },
    NOTA: { table: 'nota', col: 'nomor_nota' },
    PENCAIRAN: { table: 'pencairan_dana', col: 'nomor_sp2d' },
    MUTASI: { table: 'mutasi_kas', col: 'nomor_mutasi' },
  };
  const target = uniqueCheckMap[jenisDokumen];
  const checkStmt = target ? db.prepare(`SELECT 1 FROM ${target.table} WHERE ${target.col} = ? LIMIT 1`) : null;

  const fmt = row.format_nomor.includes('{JENJANG}')
    ? row.format_nomor
    : row.format_nomor.replace('{PREFIX}', '{PREFIX}/{JENJANG}');
  const resolvedTahun = String(tahun || row.tahun || 2026);

  let nextSeq = Number(row.nomor_terakhir || 0) + 1;
  let candidate = '';
  for (let attempt = 0; attempt < 10000; attempt++) {
    const seqStr = String(nextSeq).padStart(4, '0');
    candidate = fmt
      .replace('{PREFIX}', row.prefix)
      .replace('{JENJANG}', kode)
      .replace('{TAHUN}', resolvedTahun)
      .replace('{URUT}', seqStr);
    if (!checkStmt || !checkStmt.get(candidate)) {
      break;
    }
    nextSeq++;
  }
  return { candidate, nextSeq, rowId: row.id };
}

export function previewNextNumber(db: Database.Database, jenisDokumen: string, jenjangId = 1, tahun = 2026): string {
  return computeNextUniqueNumber(db, jenisDokumen, jenjangId, tahun).candidate;
}

export function generateNextNumber(db: Database.Database, jenisDokumen: string, jenjangId = 1, tahun = 2026): string {
  const { candidate, nextSeq, rowId } = computeNextUniqueNumber(db, jenisDokumen, jenjangId, tahun);
  if (rowId !== null) {
    db.prepare('UPDATE pengaturan_nomor SET nomor_terakhir = ? WHERE id = ?').run(nextSeq, rowId);
  }
  return candidate;
}

export function logAudit(
  db: Database.Database,
  penggunaId: number | null,
  aktivitas: string,
  tabelTerkait: string,
  dataId: number | null,
  keterangan: string,
  jenjangId: number | null = null
) {
  db.prepare(`
    INSERT INTO audit_log (pengguna_id, jenjang_id, aktivitas, tabel_terkait, data_id, keterangan)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(penggunaId, jenjangId, aktivitas, tabelTerkait, dataId, keterangan);
}

/**
 * Rebuild buku_kas deterministically from source tables (pencairan_dana & transaksi)
 * Scoped per (jenjang_id, tahun) so every Tahun Ajaran maintains isolated BKU / KAS / BANK ledgers.
 */
export function rebuildBukuKas(db: Database.Database, targetJenjangId?: number, targetTahun?: number) {
  const rebuildForOne = (jenjangId: number, tahun: number) => {
    db.prepare('DELETE FROM buku_kas WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);

    const pencairans = db
      .prepare(
        `SELECT pencairan_dana.id, pencairan_dana.tanggal_pencairan as tanggal, pencairan_dana.nomor_sp2d as nomor_bukti,
                ('Pencairan Dana ' || CASE WHEN COALESCE(j.kode, '') = 'PKBM' THEN 'BOP Kesetaraan ' ELSE 'BOS ' END || pencairan_dana.tahap) as uraian,
                pencairan_dana.jumlah as nominal
         FROM pencairan_dana
         LEFT JOIN jenjang j ON j.id = pencairan_dana.jenjang_id
         WHERE pencairan_dana.status = 'DITERIMA' AND pencairan_dana.jenjang_id = ? AND pencairan_dana.tahun = ?
         ORDER BY pencairan_dana.tanggal_pencairan ASC, pencairan_dana.id ASC`
      )
      .all(jenjangId, tahun) as Array<{ id: number; tanggal: string; nomor_bukti: string; uraian: string; nominal: number }>;

    const transaksis = db
      .prepare(
        `SELECT id, tanggal, nomor_transaksi as nomor_bukti, jenis_transaksi,
                metode_pembayaran, uraian, nama_penerima, jumlah, pajak, total_dibayar
         FROM transaksi
         WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?
         ORDER BY tanggal ASC, id ASC`
      )
      .all(jenjangId, tahun) as Array<{
      id: number;
      tanggal: string;
      nomor_bukti: string;
      jenis_transaksi: 'PENERIMAAN' | 'PENGELUARAN';
      metode_pembayaran: 'TUNAI' | 'TRANSFER';
      uraian: string;
      nama_penerima: string;
      jumlah: number;
      pajak: number;
      total_dibayar: number;
    }>;

    const itemNamesByTrx = new Map<number, string[]>();
    if (transaksis.length > 0) {
      const detailRows = db
        .prepare(
          `SELECT dt.transaksi_id, dt.nama_barang
           FROM detail_transaksi dt
           JOIN transaksi t ON t.id = dt.transaksi_id
           WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
           ORDER BY dt.id ASC`
        )
        .all(jenjangId, tahun) as Array<{ transaksi_id: number; nama_barang: string }>;
      for (const dr of detailRows) {
        const list = itemNamesByTrx.get(dr.transaksi_id) || [];
        if (dr.nama_barang) list.push(dr.nama_barang);
        itemNamesByTrx.set(dr.transaksi_id, list);
      }
    }

    const mutasis = db
      .prepare(
        `SELECT id, tanggal, nomor_mutasi as nomor_bukti, jenis_mutasi, jumlah, uraian
         FROM mutasi_kas
         WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?
         ORDER BY tanggal ASC, id ASC`
      )
      .all(jenjangId, tahun) as Array<{
      id: number;
      tanggal: string;
      nomor_bukti: string;
      jenis_mutasi: 'TARIK_TUNAI' | 'SETOR_TUNAI';
      jumlah: number;
      uraian: string;
    }>;

    type EventRow = {
      tanggal: string;
      orderGroup: number;
      sourceId: number;
      transaksi_id: number | null;
      pencairan_id: number | null;
      nomor_bukti: string;
      uraian: string;
      penerimaan: number;
      pengeluaran: number;
      metode: 'TUNAI' | 'TRANSFER' | 'BANK_PENCAIRAN' | 'MUTASI_TARIK' | 'MUTASI_SETOR';
    };

    const events: EventRow[] = [];

    for (const p of pencairans) {
      events.push({
        tanggal: p.tanggal,
        orderGroup: 0,
        sourceId: p.id,
        transaksi_id: null,
        pencairan_id: p.id,
        nomor_bukti: p.nomor_bukti,
        uraian: p.uraian,
        penerimaan: p.nominal,
        pengeluaran: 0,
        metode: 'BANK_PENCAIRAN',
      });
    }

    for (const m of mutasis) {
      events.push({
        tanggal: m.tanggal,
        orderGroup: 1,
        sourceId: m.id,
        transaksi_id: null,
        pencairan_id: null,
        nomor_bukti: m.nomor_bukti,
        uraian: m.uraian,
        penerimaan: m.jumlah,
        pengeluaran: m.jumlah,
        metode: m.jenis_mutasi === 'TARIK_TUNAI' ? 'MUTASI_TARIK' : 'MUTASI_SETOR',
      });
    }

    for (const t of transaksis) {
      const amt = t.total_dibayar > 0 ? t.total_dibayar : t.jumlah + t.pajak;
      const bkuUraian =
        t.jenis_transaksi === 'PENGELUARAN'
          ? formatBkuUraian({
              itemNames: itemNamesByTrx.get(t.id),
              fallbackUraian: t.uraian,
              namaRekanan: t.nama_penerima,
              tanggal: t.tanggal,
            })
          : t.uraian;
      events.push({
        tanggal: t.tanggal,
        orderGroup: 2,
        sourceId: t.id,
        transaksi_id: t.id,
        pencairan_id: null,
        nomor_bukti: t.nomor_bukti,
        uraian: bkuUraian,
        penerimaan: t.jenis_transaksi === 'PENERIMAAN' ? amt : 0,
        pengeluaran: t.jenis_transaksi === 'PENGELUARAN' ? amt : 0,
        metode: t.metode_pembayaran,
      });
    }

    events.sort((a, b) => {
      if (a.tanggal !== b.tanggal) return a.tanggal.localeCompare(b.tanggal);
      if (a.orderGroup !== b.orderGroup) return a.orderGroup - b.orderGroup;
      return a.sourceId - b.sourceId;
    });

    const insertBuku = db.prepare(`
      INSERT INTO buku_kas (jenjang_id, tahun, transaksi_id, pencairan_id, tanggal, nomor_bukti, jenis_buku, uraian, penerimaan, pengeluaran, saldo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let saldoBku = 0;
    let saldoKas = 0;
    let saldoBank = 0;

    for (const ev of events) {
      if (ev.metode === 'MUTASI_TARIK') {
        saldoBku += ev.penerimaan;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BKU', `Terima Tunai dari Bank (${ev.uraian})`, ev.penerimaan, 0, saldoBku);
        saldoBku -= ev.pengeluaran;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BKU', `Tarik Tunai dari Bank (${ev.uraian})`, 0, ev.pengeluaran, saldoBku);

        saldoKas += ev.penerimaan;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'KAS', `Tarik Tunai dari Bank (${ev.uraian})`, ev.penerimaan, 0, saldoKas);
        saldoBank -= ev.pengeluaran;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BANK', `Tarik Tunai ke Kas Tunai (${ev.uraian})`, 0, ev.pengeluaran, saldoBank);
      } else if (ev.metode === 'MUTASI_SETOR') {
        saldoBku += ev.penerimaan;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BKU', `Setor ke Rekening Bank (${ev.uraian})`, ev.penerimaan, 0, saldoBku);
        saldoBku -= ev.pengeluaran;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BKU', `Setor Tunai dari Kas (${ev.uraian})`, 0, ev.pengeluaran, saldoBku);

        saldoKas -= ev.pengeluaran;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'KAS', `Setor Tunai ke Bank (${ev.uraian})`, 0, ev.pengeluaran, saldoKas);
        saldoBank += ev.penerimaan;
        insertBuku.run(jenjangId, tahun, null, null, ev.tanggal, ev.nomor_bukti, 'BANK', `Setor Tunai dari Kas (${ev.uraian})`, ev.penerimaan, 0, saldoBank);
      } else {
        saldoBku += ev.penerimaan - ev.pengeluaran;
        insertBuku.run(
          jenjangId,
          tahun,
          ev.transaksi_id,
          ev.pencairan_id,
          ev.tanggal,
          ev.nomor_bukti,
          'BKU',
          ev.uraian,
          ev.penerimaan,
          ev.pengeluaran,
          saldoBku
        );

        if (ev.metode === 'TUNAI') {
          saldoKas += ev.penerimaan - ev.pengeluaran;
          insertBuku.run(
            jenjangId,
            tahun,
            ev.transaksi_id,
            ev.pencairan_id,
            ev.tanggal,
            ev.nomor_bukti,
            'KAS',
            ev.uraian,
            ev.penerimaan,
            ev.pengeluaran,
            saldoKas
          );
        } else {
          saldoBank += ev.penerimaan - ev.pengeluaran;
          insertBuku.run(
            jenjangId,
            tahun,
            ev.transaksi_id,
            ev.pencairan_id,
            ev.tanggal,
            ev.nomor_bukti,
            'BANK',
            ev.uraian,
            ev.penerimaan,
            ev.pengeluaran,
            saldoBank
          );
        }
      }
    }
  };

  const rebuild = db.transaction(() => {
    const jIds =
      targetJenjangId !== undefined
        ? [targetJenjangId]
        : (db.prepare('SELECT id FROM jenjang ORDER BY id ASC').all() as Array<{ id: number }>).map((j) => j.id);

    const years =
      targetTahun !== undefined
        ? [targetTahun]
        : Array.from(
            new Set<number>([
              2026,
              ...(db.prepare('SELECT DISTINCT tahun FROM tahun_anggaran').all() as Array<{ tahun: number }>).map((r) => r.tahun),
              ...(db.prepare('SELECT DISTINCT tahun FROM pencairan_dana').all() as Array<{ tahun: number }>).map((r) => r.tahun),
              ...(db.prepare('SELECT DISTINCT tahun FROM transaksi').all() as Array<{ tahun: number }>).map((r) => r.tahun),
              ...(db.prepare('SELECT DISTINCT tahun FROM mutasi_kas').all() as Array<{ tahun: number }>).map((r) => r.tahun),
            ])
          );

    for (const jId of jIds) {
      for (const yr of years) {
        rebuildForOne(jId, yr);
      }
    }
  });

  rebuild();
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore if another reader holds a lock
  }
}

/**
 * Rebuilds only (jenjang_id, tahun) scopes whose existing BKU pengeluaran rows
 * do not yet match the mandatory format `Pembayaran ... Pada Tanggal : dd/mm/yyyy`.
 */
function syncUnformattedBkuUraian(db: Database.Database) {
  try {
    const staleRows = db
      .prepare(
        `SELECT DISTINCT bk.jenjang_id, bk.tahun, bk.uraian
         FROM buku_kas bk
         JOIN transaksi t ON t.id = bk.transaksi_id
         WHERE bk.jenis_buku = 'BKU'
           AND bk.pengeluaran > 0
           AND t.jenis_transaksi = 'PENGELUARAN'
           AND t.status != 'DIBATALKAN'`
      )
      .all() as Array<{ jenjang_id: number; tahun: number; uraian: string }>;

    const staleScopes = new Map<string, { jenjangId: number; tahun: number }>();
    for (const row of staleRows) {
      if (!isFormattedBkuUraian(row.uraian)) {
        const key = `${row.jenjang_id}:${row.tahun}`;
        if (!staleScopes.has(key)) {
          staleScopes.set(key, { jenjangId: row.jenjang_id, tahun: row.tahun });
        }
      }
    }
    for (const scope of staleScopes.values()) {
      rebuildBukuKas(db, scope.jenjangId, scope.tahun);
    }
  } catch {
    // Non-fatal on partial/empty test schemas
  }
}

function writeMinimalProofPdf(absPath: string, title: string, detail: string) {
  const dir = path.dirname(absPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const streamContent = `BT\n/F1 14 Tf\n56 760 Td\n(${esc(title)}) Tj\n0 -24 Td\n/F1 10 Tf\n(${esc(detail)}) Tj\nET\n`;
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  fs.writeFileSync(absPath, pdf, 'utf8');
}

function terbilangSimple(amount: number): string {
  const SATUAN = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const conv = (n: number): string => {
    n = Math.floor(Math.abs(n));
    if (n === 0) return '';
    if (n < 12) return SATUAN[n];
    if (n < 20) return `${conv(n - 10)} Belas`;
    if (n < 100) return `${conv(Math.floor(n / 10))} Puluh ${conv(n % 10)}`.trim();
    if (n < 200) return `Seratus ${conv(n - 100)}`.trim();
    if (n < 1000) return `${conv(Math.floor(n / 100))} Ratus ${conv(n % 100)}`.trim();
    if (n < 2000) return `Seribu ${conv(n - 1000)}`.trim();
    if (n < 1_000_000) return `${conv(Math.floor(n / 1000))} Ribu ${conv(n % 1000)}`.trim();
    if (n < 1_000_000_000) return `${conv(Math.floor(n / 1_000_000))} Juta ${conv(n % 1_000_000)}`.trim();
    return `${conv(Math.floor(n / 1_000_000_000))} Miliar ${conv(n % 1_000_000_000)}`.trim();
  };
  const rounded = Math.round(amount || 0);
  if (rounded === 0) return 'Nol Rupiah';
  return `${conv(rounded).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function seedJenjang2SampleIfEmpty(db: Database.Database) {
  // Differentiate Jenjang 1 default name cleanly if still generic
  db.prepare(
    "UPDATE profil_madrasah SET nama_madrasah = 'Madrasah Diniyah Ula Miftahul Ulum' WHERE jenjang_id = 1 AND nama_madrasah = 'Madrasah Diniyah Miftahul Ulum'"
  ).run();

  const p1 = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = 1 LIMIT 1').get() as any) || {};
  const p2Count = (db.prepare('SELECT COUNT(*) as c FROM profil_madrasah WHERE jenjang_id = 2').get() as { c: number }).c;
  if (p2Count === 0) {
    db.prepare(
      `INSERT INTO profil_madrasah (
        jenjang_id, nama_madrasah, nomor_identitas, alamat, desa, kecamatan, kabupaten, provinsi,
        nama_kepala, nama_bendahara, nama_sekretaris, nama_komite, nama_bank, nomor_rekening,
        logo_path, stempel_path, telepon, tahun_berdiri, nomor_surat_pengantar, nomor_surat_laporan,
        tanggal_laporan, periode_laporan, dinas_tujuan, alamat_dinas
      ) VALUES (2, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'Madrasah Diniyah Wustho Miftahul Ulum',
      '321235130048',
      p1.alamat || 'Jl. Pondok Pesantren No. 14 Dusun Sumber Sari',
      p1.desa || 'Banyuanyar',
      p1.kecamatan || 'Banyuanyar',
      p1.kabupaten || 'Probolinggo',
      p1.provinsi || 'Jawa Timur',
      'Ust. H. Ahmad Fauzi, S.Pd.I',
      'Siti Aminah, S.E',
      'M. Ridwan, S.Pd',
      'KH. Abdul Hamid',
      'Bank Jatim Syariah',
      '0147889900',
      p1.logo_path || '',
      p1.stempel_path || '',
      p1.telepon || '085234567892',
      '2008',
      '021/MDW-MU/BPPDGS/VI/2026',
      '022/MDW-MU/BPPDGS/VI/2026',
      '2026-06-28',
      'Tahap I & II (Januari s.d. Desember 2026)',
      p1.dinas_tujuan || 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
      p1.alamat_dinas || ''
    );
  }

  const pagu2Count = (db.prepare('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = 2').get() as { c: number }).c;
  if (pagu2Count > 0) return;

  db.transaction(() => {
    const adminUser = db.prepare("SELECT id FROM pengguna WHERE role = 'ADMIN' LIMIT 1").get() as { id: number } | undefined;
    const kepalaUser = db.prepare("SELECT id FROM pengguna WHERE role = 'KEPALA_MADRASAH' LIMIT 1").get() as { id: number } | undefined;
    const actorId = adminUser?.id ?? null;
    const peninjauId = kepalaUser?.id ?? actorId;

    // 1. Pagu & Pencairan Jenjang 2 (Total Rp28.000.000)
    db.prepare(
      `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
       VALUES (2, 2026, 'BOS Madrasah Diniyah', 28000000, '2026-01-12', 'SK-PAGU/WST/2026/001', 'Pagu BOS / BPPDGS Madrasah Diniyah Wustho TA 2026')`
    ).run();

    db.prepare(
      `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
       VALUES (2, 2026, 'Tahap I (Januari - Juni)', 'PCR/WST/2026/0001', '2026-02-05', 14000000, 'Bank Jatim Syariah', '0147889900', 'Pencairan Tahap I MDT Wustho', 'DITERIMA', ?)`
    ).run(actorId);
    db.prepare(
      `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
       VALUES (2, 2026, 'Tahap II (Juli - Desember)', 'PCR/WST/2026/0002', '2026-07-08', 14000000, 'Bank Jatim Syariah', '0147889900', 'Pencairan Tahap II MDT Wustho', 'DITERIMA', ?)`
    ).run(actorId);

    // 2. Ustadz & Santri Jenjang 2
    const insUstadz = db.prepare(
      `INSERT INTO ustadz (jenjang_id, nama, nik, nuptk, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif)
       VALUES (2, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    insUstadz.run('Ust. H. Ahmad Fauzi, S.Pd.I', '3513010102800001', '823476123011', 'Kepala MDT Wustho & Pengampu Fiqih', 'NPWP', '45.123.456.7-625.000', 600000, '0147881001', 'Bank Jatim Syariah');
    insUstadz.run('Ust. Muhammad Sholeh, M.Pd', '3513010506850002', '823476123012', 'Guru Tafsir & Hadits Wustho', 'NON_NPWP', '', 550000, '0147881002', 'Bank Jatim Syariah');
    insUstadz.run('Ust. Zainal Abidin, S.Ag', '3513011209870003', '823476123013', 'Guru Nahwu Shorof Wustho', 'NON_NPWP', '', 500000, '0147881003', 'Bank Jatim Syariah');
    insUstadz.run('Ustadzah Nurul Hidayah, S.Pd', '3513012203900004', '823476123014', 'Guru Akhlak & Tarikh Wustho', 'NON_NPWP', '', 500000, '0147881004', 'Bank Jatim Syariah');
    insUstadz.run('Siti Aminah, S.E', '3513011807920005', '823476123015', 'Bendahara & Tata Usaha Wustho', 'NON_NPWP', '', 450000, '0147889900', 'Bank Jatim Syariah');

    const insSantri = db.prepare(
      `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, wali_kelas, jumlah_putra, jumlah_putri, keterangan)
       VALUES (2, 2026, ?, ?, ?, ?, ?, ?)`
    );
    insSantri.run('Wustho I', 'Kelas I Wustho', 'Ust. Zainal Abidin, S.Ag', 16, 15, 'Rombel Tingkat VII Setara');
    insSantri.run('Wustho II', 'Kelas II Wustho', 'Ustadzah Nurul Hidayah, S.Pd', 14, 15, 'Rombel Tingkat VIII Setara');
    insSantri.run('Wustho III', 'Kelas III Wustho', 'Ust. Muhammad Sholeh, M.Pd', 13, 13, 'Rombel Tingkat IX Setara / Ujian Akhir');

    // 3. Alokasi Anggaran Jenjang 2 (Total Rp28.000.000)
    const katRows = db.prepare('SELECT id, kode_kategori FROM kategori_belanja').all() as Array<{ id: number; kode_kategori: string }>;
    const katMap = new Map(katRows.map((k) => [k.kode_kategori, k.id]));
    const insAlok = db.prepare(
      `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
       VALUES (2, 2026, ?, ?, ?, ?, ?)`
    );
    const alokIds: Record<string, number> = {};
    const alokSeed: Array<[string, string, string, string, number]> = [
      ['5.1.10', 'WST-5.1.10.01', 'Honorarium Ustadz & Pengelola Wustho', 'Honorarium rutin 5 pendidik dan tenaga kependidikan MDT Wustho TA 2026', 12000000],
      ['5.1.2', 'WST-5.1.2.01', 'Pengadaan Kitab Kuning Wustho', 'Pembelian kitab Fathul Qorib, Ta’lim Muta’allim, dan Alfiyah untuk santri Wustho', 5500000],
      ['5.1.4', 'WST-5.1.4.01', 'Asesmen & Ujian Akhir Wustho', 'Penggandaan naskah soal imtihan, LJK, dan administrasi ujian MDT Wustho', 2500000],
      ['5.1.5', 'WST-5.1.5.01', 'ATK & Pengelolaan Administrasi Wustho', 'Kertas F4/A4, tinta printer, buku induk santri, dan perlengkapan TU Wustho', 2500000],
      ['5.1.7', 'WST-5.1.7.01', 'Langganan Daya Listrik & Internet Wustho', 'Pembayaran listrik ruang belajar malam dan layanan internet administrasi Wustho', 2000000],
      ['5.1.8', 'WST-5.1.8.01', 'Pemeliharaan Sarpras Ruang Wustho', 'Perbaikan papan tulis, meja santri, dan pengecatan ringan 3 ruang kelas Wustho', 3500000],
    ];
    for (const [kodeKat, kodeAng, namaKeg, uraian, jml] of alokSeed) {
      const kId = katMap.get(kodeKat) || katRows[0]?.id || 1;
      const resAlok = insAlok.run(kId, kodeAng, namaKeg, uraian, jml);
      alokIds[kodeKat] = Number(resAlok.lastInsertRowid);
    }

    // 4. Mutasi Kas (Tarik Tunai Rp13.000.000 total)
    db.prepare(
      `INSERT INTO mutasi_kas (jenjang_id, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
       VALUES (2, 'MTS/WST/2026/0001', '2026-02-10', 'TARIK_TUNAI', 6000000, 'Penarikan tunai operasional Tahap I MDT Wustho', 'Siti Aminah, S.E', 'TERCATAT', ?)`
    ).run(actorId);
    db.prepare(
      `INSERT INTO mutasi_kas (jenjang_id, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
       VALUES (2, 'MTS/WST/2026/0002', '2026-07-12', 'TARIK_TUNAI', 7000000, 'Penarikan tunai operasional Tahap II MDT Wustho', 'Siti Aminah, S.E', 'TERCATAT', ?)`
    ).run(actorId);

    // 5. Transaksi + Detail + Kwitansi + Nota + Pajak + Dokumen + Persetujuan
    const insTrx = db.prepare(
      `INSERT INTO transaksi (
        jenjang_id, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
        uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
        status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
      ) VALUES (2, ?, ?, 'PENGELUARAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', 'LENGKAP', 'DISETUJUI', 0, ?, ?)`
    );
    const insDetail = db.prepare(
      `INSERT INTO detail_transaksi (transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const insKwt = db.prepare(
      `INSERT INTO kwitansi (transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
       VALUES (?, ?, ?, 'Bendahara Madrasah Diniyah Wustho Miftahul Ulum', ?, ?, ?, ?, 'F4')`
    );
    const insNota = db.prepare(
      `INSERT INTO nota (transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
       VALUES (?, ?, ?, ?, ?, 'Siti Aminah, S.E', ?, 0, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
    );
    const insDok = db.prepare(
      `INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
       VALUES (?, 'BUKTI_ASLI', ?, ?, ?, 'TERVERIFIKASI')`
    );
    const insApp = db.prepare(
      `INSERT INTO persetujuan (transaksi_id, peninjau_id, status_persetujuan, catatan)
       VALUES (?, ?, 'DISETUJUI', 'Diverifikasi dan disetujui Kepala MDT Wustho')`
    );
    const insPajak = db.prepare(
      `INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, nomor_bukti_setor, tanggal_setor, status_pembayaran)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'SUDAH_SETOR')`
    );

    const trxDefs: Array<{
      no: string;
      kwt: string;
      nota: string | null;
      tgl: string;
      kat: string;
      keg: string;
      uraian: string;
      penerima: string;
      alamat: string;
      metode: 'TUNAI' | 'TRANSFER';
      items: Array<{ nama: string; vol: number; sat: string; harga: number }>;
      pajak?: { jenis: string; tarif: number; jumlah: number; ntpn: string; tglSetor: string };
    }> = [
      {
        no: 'TRX/WST/2026/0001',
        kwt: 'KWT/WST/2026/0001',
        nota: 'NOT/WST/2026/0001',
        tgl: '2026-02-15',
        kat: '5.1.5',
        keg: 'ATK & Pengelolaan Administrasi Wustho',
        uraian: 'Belanja ATK, Kertas F4, Buku Induk Santri, dan Tinta Printer MDT Wustho',
        penerima: 'Toko Sumber Ilmu Probolinggo',
        alamat: 'Jl. Panglima Sudirman No. 45 Probolinggo',
        metode: 'TUNAI',
        items: [
          { nama: 'Kertas HVS F4 75gr', vol: 12, sat: 'Rim', harga: 55000 },
          { nama: 'Tinta Printer Epson Ori (Set)', vol: 4, sat: 'Set', harga: 260000 },
          { nama: 'Buku Induk & Map Raport Wustho', vol: 45, sat: 'Buah', harga: 10000 },
        ],
      },
      {
        no: 'TRX/WST/2026/0002',
        kwt: 'KWT/WST/2026/0002',
        nota: null,
        tgl: '2026-03-10',
        kat: '5.1.10',
        keg: 'Honorarium Ustadz & Pengelola Wustho',
        uraian: 'Pembayaran Honorarium Ustadz & Bendahara MDT Wustho (Januari - Februari 2026)',
        penerima: 'Ust. H. Ahmad Fauzi dkk (5 Orang)',
        alamat: 'Madrasah Diniyah Wustho Miftahul Ulum',
        metode: 'TUNAI',
        items: [{ nama: 'Honorarium 5 Ustadz & TU Wustho (2 Bulan)', vol: 2, sat: 'Bulan', harga: 2600000 }],
      },
      {
        no: 'TRX/WST/2026/0003',
        kwt: 'KWT/WST/2026/0003',
        nota: 'NOT/WST/2026/0002',
        tgl: '2026-04-08',
        kat: '5.1.2',
        keg: 'Pengadaan Kitab Kuning Wustho',
        uraian: 'Pengadaan Kitab Fathul Qorib, Ta’lim Muta’allim, dan Alfiyah Santri Wustho',
        penerima: 'CV Pustaka Pesantren Nusantara',
        alamat: 'Jl. KH. Wachid Hasyim No. 18 Pasuruan',
        metode: 'TRANSFER',
        items: [
          { nama: 'Kitab Fathul Qorib Syarah Taqrib', vol: 90, sat: 'Eks', harga: 25000 },
          { nama: 'Kitab Ta’lim Muta’allim Terjemah', vol: 90, sat: 'Eks', harga: 15000 },
          { nama: 'Kitab Alfiyah Ibnu Malik Saku', vol: 70, sat: 'Eks', harga: 20000 },
        ],
        pajak: { jenis: 'PPH_22', tarif: 1.5, jumlah: 75000, ntpn: 'NTPN-WST-26040801', tglSetor: '2026-04-10' },
      },
      {
        no: 'TRX/WST/2026/0004',
        kwt: 'KWT/WST/2026/0004',
        nota: 'NOT/WST/2026/0003',
        tgl: '2026-05-20',
        kat: '5.1.4',
        keg: 'Asesmen & Ujian Akhir Wustho',
        uraian: 'Penggandaan Soal Imtihan Semester & Ujian Akhir MDT Wustho (86 Santri)',
        penerima: 'Percetakan Al-Hikmah',
        alamat: 'Kec. Banyuanyar, Probolinggo',
        metode: 'TUNAI',
        items: [
          { nama: 'Cetak & Fotokopi Naskah Soal (10 Mapel)', vol: 86, sat: 'Paket', harga: 15000 },
          { nama: 'Cetak Ijazah & Lembar Penilaian Wustho', vol: 56, sat: 'Lembar', harga: 10000 },
        ],
      },
      {
        no: 'TRX/WST/2026/0005',
        kwt: 'KWT/WST/2026/0005',
        nota: 'NOT/WST/2026/0004',
        tgl: '2026-07-18',
        kat: '5.1.7',
        keg: 'Langganan Daya Listrik & Internet Wustho',
        uraian: 'Pembayaran Langganan Listrik & Internet Operasional MDT Wustho (Semester I & II)',
        penerima: 'Loket Resmi PLN & Telkom Indihome',
        alamat: 'Banyuanyar, Probolinggo',
        metode: 'TUNAI',
        items: [{ nama: 'Tagihan Listrik & Internet Operasional (4 Bulan)', vol: 4, sat: 'Bulan', harga: 350000 }],
      },
      {
        no: 'TRX/WST/2026/0006',
        kwt: 'KWT/WST/2026/0006',
        nota: 'NOT/WST/2026/0005',
        tgl: '2026-08-12',
        kat: '5.1.8',
        keg: 'Pemeliharaan Sarpras Ruang Wustho',
        uraian: 'Perbaikan Meja Belajar, Papan Tulis Whiteboard, & Pengecatan 3 Ruang Kelas Wustho',
        penerima: 'TB Bangunan Barokah Jaya',
        alamat: 'Jl. Raya Banyuanyar Km. 2 Probolinggo',
        metode: 'TRANSFER',
        items: [
          { nama: 'Papan Tulis Whiteboard 120x240 cm', vol: 3, sat: 'Unit', harga: 450000 },
          { nama: 'Cat Tembok, Kuas & Jasa Tukang Perbaikan Kelas', vol: 1, sat: 'Paket', harga: 1850000 },
        ],
        pajak: { jenis: 'PPH_23', tarif: 2, jumlah: 64000, ntpn: 'NTPN-WST-26081202', tglSetor: '2026-08-14' },
      },
      {
        no: 'TRX/WST/2026/0007',
        kwt: 'KWT/WST/2026/0007',
        nota: null,
        tgl: '2026-09-14',
        kat: '5.1.10',
        keg: 'Honorarium Ustadz & Pengelola Wustho',
        uraian: 'Pembayaran Honorarium Ustadz & Bendahara MDT Wustho (Juli - Agustus 2026)',
        penerima: 'Ust. H. Ahmad Fauzi dkk (5 Orang)',
        alamat: 'Madrasah Diniyah Wustho Miftahul Ulum',
        metode: 'TRANSFER',
        items: [{ nama: 'Honorarium 5 Ustadz & TU Wustho (2 Bulan)', vol: 2, sat: 'Bulan', harga: 2600000 }],
      },
    ];

    for (const t of trxDefs) {
      const subtotal = t.items.reduce((s, it) => s + it.vol * it.harga, 0);
      const pjk = t.pajak ? t.pajak.jumlah : 0;
      const total = subtotal + pjk;
      const folderRel = `bukti_transaksi/${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const katId = katMap.get(t.kat) || 1;
      const alokId = alokIds[t.kat] || null;

      const trxRes = insTrx.run(
        t.no,
        t.tgl,
        katId,
        alokId,
        t.keg,
        t.uraian,
        t.penerima,
        t.alamat,
        t.metode,
        subtotal,
        pjk,
        total,
        folderRel,
        actorId
      );
      const trxId = Number(trxRes.lastInsertRowid);

      for (const it of t.items) {
        insDetail.run(trxId, it.nama, it.vol, it.sat, it.harga, 0, it.vol * it.harga);
      }

      insKwt.run(trxId, t.kwt, t.tgl, total, terbilangSimple(total), t.uraian, t.penerima);

      if (t.nota) {
        insNota.run(trxId, t.nota, t.tgl, t.penerima, t.alamat, subtotal, pjk, total);
      }

      if (t.pajak) {
        insPajak.run(trxId, t.pajak.jenis, subtotal, t.pajak.tarif, t.pajak.jumlah, t.pajak.ntpn, t.pajak.tglSetor);
      }

      const pdfRel = `${folderRel}/bukti_${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      writeMinimalProofPdf(
        path.join(STORAGE_DIR, pdfRel),
        `BUKTI TRANSAKSI ${t.no}`,
        `${t.uraian} - ${t.penerima} (Rp ${total.toLocaleString('id-ID')})`
      );
      insDok.run(trxId, `bukti_${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`, pdfRel, `Scan bukti ${t.no}`);
      insApp.run(trxId, peninjauId);
    }

    // 6. Berita Acara Kas Jenjang 2 (Saldo BKU = 3.861.000, Kas = 2.400.000, Bank = 1.461.000)
    db.prepare(
      `INSERT INTO berita_acara_kas (
        jenjang_id, nomor_ba, tanggal, periode_bulan, saldo_bku, saldo_kas_buku, saldo_bank_buku,
        kas_fisik_kertas, kas_fisik_logam, rincian_pecahan_json, saldo_bank_rekening, selisih, catatan, created_by
      ) VALUES (2, 'BA-KAS/WST/2026/09', '2026-09-30', 'September 2026', 3861000, 2400000, 1461000, 2380000, 20000, ?, 1461000, 0, 'Pemeriksaan kas triwulan III MDT Wustho sesuai pembukuan BKU, Kas Tunai, dan Rekening Bank.', ?)`
    ).run(
      JSON.stringify({ '100000': 18, '50000': 10, '20000': 3, '10000': 2, '1000': 20 }),
      actorId
    );

    // 7. Inventaris Jenjang 2
    const insInv = db.prepare(
      `INSERT INTO inventaris (jenjang_id, kode_barang, nama_barang, kategori, sumber_dana, tanggal_perolehan, jumlah, satuan, harga_satuan, total_nilai, kondisi, lokasi, keterangan)
       VALUES (2, ?, ?, ?, 'BOS / BPPDGS 2026', ?, ?, ?, ?, ?, 'BAIK', ?, ?)`
    );
    insInv.run('INV-WST-2026-01', 'Kitab Fathul Qorib Syarah Taqrib', 'Buku / Kitab', '2026-04-08', 90, 'Eks', 25000, 2250000, 'Perpustakaan Wustho', 'Dari TRX/WST/2026/0003');
    insInv.run('INV-WST-2026-02', 'Kitab Alfiyah Ibnu Malik', 'Buku / Kitab', '2026-04-08', 70, 'Eks', 20000, 1400000, 'Perpustakaan Wustho', 'Dari TRX/WST/2026/0003');
    insInv.run('INV-WST-2026-03', 'Papan Tulis Whiteboard 120x240 cm', 'Sarana Kelas', '2026-08-12', 3, 'Unit', 450000, 1350000, 'Ruang Kelas I-III Wustho', 'Dari TRX/WST/2026/0006');

    // 8. Lampiran Kegiatan Jenjang 2
    const insLamp = db.prepare(
      `INSERT INTO lampiran_kegiatan (jenjang_id, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json)
       VALUES (2, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insLamp.run(
      'DAFTAR_HADIR',
      '005/DH/MDW-MU/II/2026',
      'Rapat Koordinasi RKAM & Penggunaan Dana BOS MDT Wustho TA 2026',
      '2026-02-02',
      '09.00 - 11.30 WIB',
      'Aula Madrasah Diniyah Wustho Miftahul Ulum',
      'Penyusunan rencana alokasi anggaran dan jadwal kegiatan pembelajaran MDT Wustho tahun 2026.',
      JSON.stringify([
        { nama: 'Ust. H. Ahmad Fauzi, S.Pd.I', jabatan: 'Kepala MDT Wustho', keterangan: 'Hadir' },
        { nama: 'Siti Aminah, S.E', jabatan: 'Bendahara MDT Wustho', keterangan: 'Hadir' },
        { nama: 'Ust. Muhammad Sholeh, M.Pd', jabatan: 'Guru Tafsir & Hadits', keterangan: 'Hadir' },
        { nama: 'Ust. Zainal Abidin, S.Ag', jabatan: 'Guru Nahwu Shorof', keterangan: 'Hadir' },
        { nama: 'KH. Abdul Hamid', jabatan: 'Ketua Komite Madrasah', keterangan: 'Hadir' },
      ])
    );
    insLamp.run(
      'BERITA_ACARA',
      '012/BA/MDW-MU/IV/2026',
      'Berita Acara Serah Terima Pengadaan Kitab Kuning Santri Wustho',
      '2026-04-09',
      '15.30 - 16.30 WIB',
      'Ruang Perpustakaan MDT Wustho',
      'Pemeriksaan kelengkapan dan serah terima 250 eksemplar kitab kuning pembelajaran jenjang Wustho.',
      JSON.stringify([
        { nama: 'Ust. H. Ahmad Fauzi, S.Pd.I', jabatan: 'Kepala Madrasah', keterangan: 'Mengetahui' },
        { nama: 'Siti Aminah, S.E', jabatan: 'Bendahara / Penerima', keterangan: 'Paraf' },
        { nama: 'M. Ridwan, S.Pd', jabatan: 'Sekretaris / Tim Pemeriksa', keterangan: 'Paraf' },
      ])
    );

    rebuildBukuKas(db, 2);
  })();
}

function seedJenjang3PkbmSampleIfEmpty(db: Database.Database) {
  const pkbmRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'PKBM'").get() as { id: number } | undefined;
  if (!pkbmRow) return;
  const pkbmId = pkbmRow.id;

  const p1 = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = 1 LIMIT 1').get() as any) || {};
  const p3Count = (db.prepare('SELECT COUNT(*) as c FROM profil_madrasah WHERE jenjang_id = ?').get(pkbmId) as { c: number }).c;
  if (p3Count === 0) {
    db.prepare(
      `INSERT INTO profil_madrasah (
        jenjang_id, nama_madrasah, nomor_identitas, alamat, desa, kecamatan, kabupaten, provinsi,
        nama_kepala, nama_bendahara, nama_sekretaris, nama_komite, nama_bank, nomor_rekening,
        logo_path, stempel_path, telepon, tahun_berdiri, nomor_surat_pengantar, nomor_surat_laporan,
        tanggal_laporan, periode_laporan, dinas_tujuan, alamat_dinas
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      pkbmId,
      'PKBM Miftahul Ulum',
      'P9980142',
      p1.alamat || 'Jl. Pondok Pesantren No. 14 Dusun Sumber Sari',
      p1.desa || 'Banyuanyar',
      p1.kecamatan || 'Banyuanyar',
      p1.kabupaten || 'Probolinggo',
      p1.provinsi || 'Jawa Timur',
      'Drs. H. Moh. Nasir, M.Pd',
      'Rina Kartika, S.Ak',
      'Ahmad Fauzan, S.Pd',
      'H. Sulaiman',
      'Bank Jatim',
      '0147995501',
      p1.logo_path || '',
      p1.stempel_path || '',
      p1.telepon || '085234567895',
      '2015',
      '041/PKBM-MU/BOSP/XII/2026',
      '042/PKBM-MU/BOSP/XII/2026',
      '2026-12-15',
      'Tahap I & II (Januari s.d. Desember 2026)',
      'Dinas Pendidikan Kabupaten Cq. Bidang PAUD dan PNF',
      p1.alamat_dinas || 'Jl. Raya Pendidikan No. 01 Kabupaten Probolinggo'
    );
  }

  const pagu3Count = (db.prepare('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = ?').get(pkbmId) as { c: number }).c;
  if (pagu3Count > 0) return;

  db.transaction(() => {
    const adminUser = db.prepare("SELECT id FROM pengguna WHERE role = 'ADMIN' LIMIT 1").get() as { id: number } | undefined;
    const kepalaUser = db.prepare("SELECT id FROM pengguna WHERE role = 'KEPALA_MADRASAH' LIMIT 1").get() as { id: number } | undefined;
    const actorId = adminUser?.id ?? null;
    const peninjauId = kepalaUser?.id ?? actorId;
    const sumberBop = db.prepare("SELECT id FROM sumber_dana WHERE kode = 'BOP-KST' LIMIT 1").get() as { id: number } | undefined;

    // 1. Pagu & Pencairan BOP Kesetaraan Reguler PKBM TA 2026 (Rp 48.000.000)
    db.prepare(
      `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, sumber_dana_id, pagu, tanggal_penetapan, nomor_sk, keterangan)
       VALUES (?, 2026, 'BOP Kesetaraan Reguler', ?, 48000000, '2026-02-09', 'SK-BOSP/PKBM/2026/001', 'Pagu BOP Kesetaraan Reguler TA 2026 sesuai Permendikdasmen No. 8 Tahun 2026')`
    ).run(pkbmId, sumberBop?.id ?? null);

    db.prepare(
      `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
       VALUES (?, 2026, 'Tahap I (Januari - Juni)', 'PCR/PKBM/2026/0001', '2026-02-10', 24000000, 'Bank Jatim', '0147995501', 'Penyaluran BOP Kesetaraan Tahap I PKBM Miftahul Ulum', 'DITERIMA', ?)`
    ).run(pkbmId, actorId);
    db.prepare(
      `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
       VALUES (?, 2026, 'Tahap II (Juli - Desember)', 'PCR/PKBM/2026/0002', '2026-07-15', 24000000, 'Bank Jatim', '0147995501', 'Penyaluran BOP Kesetaraan Tahap II PKBM Miftahul Ulum', 'DITERIMA', ?)`
    ).run(pkbmId, actorId);

    // 2. Tutor / Pendidik Kesetaraan & Warga Belajar PKBM
    const insTutor = db.prepare(
      `INSERT INTO ustadz (jenjang_id, nama, nik, nuptk, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    insTutor.run(pkbmId, 'Drs. H. Moh. Nasir, M.Pd', '3513020105780001', '912345600101', 'Kepala PKBM & Tutor PPKn Paket C', 'NPWP', '54.221.889.1-625.000', 600000, '0147991001', 'Bank Jatim');
    insTutor.run(pkbmId, 'Ahmad Fauzan, S.Pd', '3513021408860002', '912345600102', 'Operator ARKAS & Tutor Matematika Paket B/C', 'NON_NPWP', '', 550000, '0147991002', 'Bank Jatim');
    insTutor.run(pkbmId, 'Dewi Masitoh, S.Pd', '3513022511910003', '912345600103', 'Tutor Bahasa Indonesia & Literasi Paket A/B', 'NON_NPWP', '', 500000, '0147991003', 'Bank Jatim');
    insTutor.run(pkbmId, 'Rina Kartika, S.Ak', '3513021903930004', '912345600104', 'Bendahara BOSP & Tutor Keterampilan Ekonomi', 'NON_NPWP', '', 450000, '0147995501', 'Bank Jatim');

    const insWarga = db.prepare(
      `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, wali_kelas, jumlah_putra, jumlah_putri, keterangan)
       VALUES (?, 2026, ?, ?, ?, ?, ?, ?)`
    );
    insWarga.run(pkbmId, 'Paket A (Setara SD)', 'Rombel Paket A Mandiri', 'Dewi Masitoh, S.Pd', 12, 10, 'Warga Belajar Kesetaraan Dasar (22 Orang)');
    insWarga.run(pkbmId, 'Paket B (Setara SMP)', 'Rombel Paket B Terpadu', 'Ahmad Fauzan, S.Pd', 18, 16, 'Warga Belajar Kesetaraan Menengah Pertama (34 Orang)');
    insWarga.run(pkbmId, 'Paket C (Setara SMA)', 'Rombel Paket C Vokasi', 'Drs. H. Moh. Nasir, M.Pd', 21, 19, 'Warga Belajar Kesetaraan Atas IPS & Keterampilan (40 Orang)');

    // 3. Alokasi Anggaran (Total Rp 48.000.000, Honor 16.800.000 = 35% <= batas maksimal 40% Permendikdasmen 8/2026)
    const katRows = db.prepare('SELECT id, kode_kategori FROM kategori_belanja').all() as Array<{ id: number; kode_kategori: string }>;
    const katMap = new Map(katRows.map((k) => [k.kode_kategori, k.id]));
    const insAlok = db.prepare(
      `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
       VALUES (?, 2026, ?, ?, ?, ?, ?)`
    );
    const alokIds: Record<string, number> = {};
    const alokSeed: Array<[string, string, string, string, number]> = [
      ['5.1.10', 'PKBM-5.1.10.01', 'Pembayaran Honorarium Tutor & Pengelola PKBM', 'Honorarium 4 Tutor Non-ASN dan pengelola BOSP (35% dari total BOP Kesetaraan)', 16800000],
      ['5.1.2', 'PKBM-5.1.2.01', 'Pengadaan Modul Pembelajaran Kesetaraan Paket A/B/C', 'Modul belajar mandiri, buku pengayaan literasi numerasi, dan koleksi perpustakaan', 7200000],
      ['5.1.3', 'PKBM-5.1.3.01', 'Penyelenggaraan Keterampilan Vokasi & Pembelajaran', 'Pelaksanaan pembelajaran tatap muka, tutorial, dan praktik keterampilan kewirausahaan', 6000000],
      ['5.1.4', 'PKBM-5.1.4.01', 'Pelaksanaan Asesmen & Uji Kesetaraan Paket A/B/C', 'Asesmen Nasional Berbasis Komputer (ANBK), Modul Evaluasi, dan Ujian Pendidikan Kesetaraan', 4800000],
      ['5.1.5', 'PKBM-5.1.5.01', 'Administrasi Kegiatan, Dapodik & ARKAS 2026', 'ATK pembelajaran, penggandaan dokumen SPJ, pengelolaan Dapodik dan operator ARKAS', 5200000],
      ['5.1.7', 'PKBM-5.1.7.01', 'Langganan Daya Listrik, Air & Internet Pembelajaran', 'Pembiayaan daya listrik ruang tutorial, air bersih, dan internet untuk e-Rapor/ANBK', 3200000],
      ['5.1.8', 'PKBM-5.1.8.01', 'Pemeliharaan Sarana & Prasarana Ruang Tutorial PKBM', 'Perawatan ringan ruang belajar Paket A/B/C, papan tulis, meja belajar, dan sanitasi', 4800000],
    ];
    for (const [kodeKat, kodeAng, namaKeg, uraian, jml] of alokSeed) {
      const kId = katMap.get(kodeKat) || katRows[0]?.id || 1;
      const resAlok = insAlok.run(pkbmId, kId, kodeAng, namaKeg, uraian, jml);
      alokIds[kodeKat] = Number(resAlok.lastInsertRowid);
    }

    // 4. ARKAS 2026: 12-Step Penyusunan, Rapor Pendidikan & RKT, Kertas Kerja RKAS, Pengesahan Dinas Kabupaten
    const insTahap = db.prepare(
      `INSERT INTO arkas_tahapan (jenjang_id, tahun, nomor_langkah, nama_langkah, deskripsi, status, catatan, data_json)
       VALUES (?, 2026, ?, ?, ?, 'SELESAI', ?, ?)`
    );
    const stepsSeed: Array<[number, string, string, string, Record<string, any>]> = [
      [1, 'Persiapan data sekolah', 'Validasi NPSN P9980142, sinkronisasi Dapodik PKBM (96 warga belajar Paket A/B/C, 4 tutor aktif), dan penetapan tim BOSP 2026.', 'Data Dapodik & SK Tim BOSP PKBM telah diverifikasi.', { npsn: 'P9980142', wargaBelajar: 96, tutor: 4 }],
      [2, 'Evaluasi penggunaan BOS tahun 2025', 'Evaluasi historis serapan & capaian BOP tahun 2025 sebagai bahan refleksi mutu SAJA. Ketentuan & nominal tahun 2025 TIDAK dipakai otomatis untuk menyusun RKAS 2026.', 'Catatan evaluasi 2025 disimpan terpisah; RKAS 2026 disusun 100% mengacu Permendikdasmen No. 8 Tahun 2026.', { isHistoricalOnly: true, carryoverBlocked: true, serapan2025Pct: 98.4 }],
      [3, 'Mengidentifikasi kebutuhan sekolah tahun 2026', 'Identifikasi kebutuhan riil modul kesetaraan Paket A/B/C, pelatihan keterampilan vokasi, ANBK/UPK, dan pemeliharaan ruang tutorial 2026.', 'Daftar kebutuhan prioritas tahun 2026 telah dikumpulkan dari para tutor.', { totalKebutuhan: 7 }],
      [4, 'Menyusun Rapor Pendidikan dan menentukan prioritas', 'Analisis Rapor Pendidikan PKBM (Literasi, Numerasi, Kualitas Pembelajaran, Iklim Keamanan) & Perencanaan Berbasis Data (PBD).', '4 indikator prioritas PBD telah dipetakan ke program RKT 2026.', { skorLiterasi: 'Baik', skorNumerasi: 'Sedang' }],
      [5, 'Menyusun RKT 2026', 'Penyusunan Rencana Kerja Tahunan (RKT) PKBM Miftahul Ulum Tahun 2026 berdasarkan rekomendasi PBD.', 'RKT 2026 ditandatangani Kepala PKBM & Komite.', { dokumenRkt: 'RKT-PKBM-2026' }],
      [6, 'Menyusun RKAS 2026 dan rincian anggaran', 'Penjabaran RKT ke dalam RKAS 2026 dengan volume, satuan, dan harga satuan terukur (bukan gelondongan).', '7 rincian kegiatan RKAS tersusun seimbang Rp 48.000.000.', { totalRkas: 48000000 }],
      [7, 'Memasukkan anggaran ke Kertas Kerja ARKAS', 'Input kode kegiatan SNP ARKAS 2026 & kode rekening belanja 5.1.02 ke Kertas Kerja ARKAS dan disinkronkan ke Alokasi Anggaran.', 'Seluruh 7 pos Kertas Kerja ARKAS terhubung langsung ke tabel alokasi_anggaran.', { syncedRows: 7 }],
      [8, 'Memeriksa dan mereviu anggaran', 'Reviu keseimbangan pagu vs RKAS (selisih Rp 0), validasi honorarium Non-ASN 35% (<= batas maks 40%), dan verifikasi referensi Permendikdasmen 8/2026.', 'Lolos validasi Juknis BOSP Permendikdasmen No. 8 Tahun 2026.', { honorPct: 35, paguBalance: 0 }],
      [9, 'Mengajukan dan mendapatkan pengesahan RKAS', 'Pengajuan kertas kerja ARKAS 2026 ke Dinas Pendidikan Kabupaten Cq. Bidang PAUD & PNF dan menerima pengesahan resmi.', 'Disahkan oleh Tim BOSP Dinas Pendidikan Kabupaten.', { nomorPengesahan: 'DISDIK-KAB/RKAS-BOSP/2026/089' }],
      [10, 'Melaksanakan kegiatan dan belanja', 'Pelaksanaan belanja sesuai RKAS yang disahkan melalui pencairan Tahap I & II dengan dokumen kontrak/nota/kwitansi sah.', 'Belanja tahap I & II berjalan sesuai jadwal triwulanan.', { realisasiPersen: 87.53 }],
      [11, 'Mencatat transaksi dalam BKU dan administrasi pajak', 'Pencatatan seluruh penerimaan, mutasi kas/bank, dan pengeluaran ke BKU, Buku Kas Tunai, Buku Bank serta penyetoran PPh 22/23.', 'BKU, Kas, Bank & Pajak telah direkonsiliasi (selisih Rp 0).', { bkuBalance: 5984000 }],
      [12, 'Menyusun laporan realisasi dan pertanggungjawaban', 'Penyusunan Laporan Realisasi BOSP 2026, SPTJM, BA Pemeriksaan Kas, KIB Inventaris, dan Cetak SPJ Lengkap 1-Klik.', 'Laporan SPJ Lengkap siap cetak beserta seluruh lampiran pendukung.', { spjReady: true }],
    ];
    for (const [no, nama, desk, cat, payload] of stepsSeed) {
      insTahap.run(pkbmId, no, nama, desk, cat, JSON.stringify(payload));
    }

    const insRkt = db.prepare(
      `INSERT INTO arkas_rapor_rkt (jenjang_id, tahun, kode_indikator, dimensi_rapor, akar_masalah, rekomendasi_pbd, program_rkt, kegiatan_rkt, prioritas, status_sinkron)
       VALUES (?, 2026, ?, ?, ?, ?, ?, ?, ?, 'TERSINKRON')`
    );
    const rktA = Number(
      insRkt.run(
        pkbmId,
        'A.1 & A.2',
        'Kemampuan Literasi & Numerasi Warga Belajar',
        'Keterbatasan modul kesetaraan berbasis kontekstual untuk Paket A, B, dan C',
        'Pengadaan modul kesetaraan kurikulum merdeka & pengayaan literasi numerasi',
        'Peningkatan Kompetensi Literasi & Numerasi',
        'Pengadaan Modul Belajar Kesetaraan & Asesmen ANBK/UPK',
        'TINGGI'
      ).lastInsertRowid
    );
    const rktD = Number(
      insRkt.run(
        pkbmId,
        'D.1 & D.3',
        'Kualitas Pembelajaran & Kompetensi Pendidik/Tutor',
        'Kebutuhan dukungan operasional tutor kesetaraan dan praktik vokasi warga belajar',
        'Pemenuhan honorarium tutor Non-ASN (maks 40%) dan fasilitasi pembelajaran vokasi',
        'Penguatan Pembelajaran Tutorial & Keterampilan Vokasi',
        'Pembayaran Honorarium Tutor & Pelaksanaan Praktik Keterampilan Paket C',
        'TINGGI'
      ).lastInsertRowid
    );
    const rktE = Number(
      insRkt.run(
        pkbmId,
        'E.2 & E.5',
        'Pengelolaan Satuan Pendidikan & Keterbukaan Anggaran',
        'Peningkatan tertib administrasi ARKAS 2026, Dapodik, daya jasa internet, dan ruang belajar',
        'Optimalisasi administrasi ARKAS, langganan internet ANBK, dan pemeliharaan ruang tutorial',
        'Tata Kelola Administrasi BOSP & Sarpras Kesetaraan',
        'Administrasi ARKAS/Dapodik, Langganan Daya Jasa, dan Pemeliharaan Ruang Tutorial',
        'SEDANG'
      ).lastInsertRowid
    );

    const insKk = db.prepare(
      `INSERT INTO arkas_kertas_kerja (
        jenjang_id, tahun, rkt_id, kategori_id, alokasi_id, sumber_dana,
        kode_kegiatan_snp, nama_kegiatan, kode_rekening, nama_rekening, uraian_belanja,
        volume, satuan, harga_satuan, total_anggaran, is_honor, triwulan_1, triwulan_2, triwulan_3, triwulan_4, catatan
      ) VALUES (?, 2026, ?, ?, ?, 'BOP Kesetaraan Reguler 2026', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const kkRows: Array<[number, string, string, string, string, string, string, number, string, number, number, number, number, number, number]> = [
      [rktD, '5.1.10', '07.12.01', 'Pembayaran Honorarium Pendidik/Tutor Non-ASN', '5.1.02.02.01.0013', 'Belanja Jasa Tenaga Pendidikan (Honorarium Tutor)', 'Honorarium 4 Tutor & Pengelola PKBM (8 Bulan Efektif TA 2026)', 8, 'Bulan', 2100000, 1, 4200000, 4200000, 4200000, 4200000],
      [rktA, '5.1.2', '05.02.01', 'Pengembangan Perpustakaan & Modul Kesetaraan', '5.1.02.01.01.0053', 'Belanja Bahan Cetak & Modul Pembelajaran', 'Modul Pembelajaran Kurikulum Merdeka Paket A, B, C & Buku Pengayaan', 120, 'Paket', 60000, 0, 0, 7200000, 0, 0],
      [rktD, '5.1.3', '03.03.05', 'Pelaksanaan Pembelajaran Tutorial & Vokasi', '5.1.02.01.01.0024', 'Belanja Bahan Praktik Keterampilan Warga Belajar', 'Bahan Ajar Praktik Keterampilan Kewirausahaan & Komputer Paket C', 12, 'Paket', 500000, 0, 0, 0, 6000000, 0],
      [rktA, '5.1.4', '08.04.01', 'Pelaksanaan Asesmen Nasional & Uji Kesetaraan', '5.1.02.01.01.0026', 'Belanja Bahan Cetak Soal & Operasional ANBK/UPK', 'Penggandaan Soal Evaluasi, Ujian Pendidikan Kesetaraan & Proktor ANBK', 96, 'Peserta', 50000, 0, 0, 4800000, 0, 0],
      [rktE, '5.1.5', '06.05.01', 'Administrasi Kegiatan & Pengelolaan ARKAS/Dapodik', '5.1.02.01.01.0024', 'Belanja Alat Tulis Kantor & Administrasi Satuan Pendidikan', 'Kertas F4/A4, Tinta Printer, Buku Induk Warga Belajar, dan Pelaporan BOSP', 1, 'Tahun', 5200000, 0, 2600000, 0, 1300000, 1300000],
      [rktE, '5.1.7', '06.07.01', 'Langganan Daya Listrik & Layanan Internet', '5.1.02.02.01.0061', 'Belanja Kawat/Faksimili/Internet/TV Berlangganan & Listrik', 'Tagihan Listrik & Internet Operasional Pembelajaran dan ANBK (8 Bulan)', 8, 'Bulan', 400000, 0, 800000, 800000, 800000, 800000],
      [rktE, '5.1.8', '05.08.01', 'Pemeliharaan Sarana & Prasarana Ruang Tutorial', '5.1.02.03.02.0117', 'Belanja Pemeliharaan Bangunan & Sarpras Belajar', 'Perawatan Papan Tulis, Perbaikan Meja Belajar & Pengecatan Ruang Tutorial', 3, 'Ruang', 1600000, 0, 0, 0, 0, 4800000],
    ];
    for (const [rktId, kodeKat, snp, namaKeg, rek, namaRek, uraian, vol, sat, harga, isHonor, tw1, tw2, tw3, tw4] of kkRows) {
      const kId = katMap.get(kodeKat) || 1;
      const alokId = alokIds[kodeKat] || null;
      const totalAng = vol * harga;
      insKk.run(pkbmId, rktId, kId, alokId, snp, namaKeg, rek, namaRek, uraian, vol, sat, harga, totalAng, isHonor, tw1, tw2, tw3, tw4, 'Mengacu Permendikdasmen No. 8 Tahun 2026');
    }

    db.prepare(
      `INSERT INTO arkas_pengesahan (
        jenjang_id, tahun, status_reviu, status_pengesahan, nomor_pengesahan, tanggal_pengajuan,
        tanggal_pengesahan, peninjau_dinas, catatan_reviu, persen_honor
      ) VALUES (?, 2026, 'LOLOS_REVIU', 'DISAHKAN', 'DISDIK-KAB/RKAS-BOSP/2026/089', '2026-02-12', '2026-02-16', 'Tim BOSP Bidang PAUD & PNF Dinas Pendidikan Kabupaten', 'RKAS 2026 disahkan. Honorarium Tutor Non-ASN 35% memenuhi batas maksimal 40% sesuai Permendikdasmen Nomor 8 Tahun 2026.', 35)`
    ).run(pkbmId);

    // 5. Mutasi Kas PKBM (Tarik Tunai Rp 22.000.000)
    db.prepare(
      `INSERT INTO mutasi_kas (jenjang_id, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
       VALUES (?, 'MTS/PKBM/2026/0001', '2026-02-18', 'TARIK_TUNAI', 10000000, 'Penarikan tunai operasional BOP Kesetaraan Tahap I PKBM', 'Rina Kartika, S.Ak', 'TERCATAT', ?)`
    ).run(pkbmId, actorId);
    db.prepare(
      `INSERT INTO mutasi_kas (jenjang_id, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
       VALUES (?, 'MTS/PKBM/2026/0002', '2026-07-22', 'TARIK_TUNAI', 12000000, 'Penarikan tunai operasional BOP Kesetaraan Tahap II PKBM', 'Rina Kartika, S.Ak', 'TERCATAT', ?)`
    ).run(pkbmId, actorId);

    // 6. Transaksi + Detail + Kwitansi + Nota + Pajak + Bukti PDF + Persetujuan
    const insTrx = db.prepare(
      `INSERT INTO transaksi (
        jenjang_id, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
        uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
        status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
      ) VALUES (?, ?, ?, 'PENGELUARAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', 'LENGKAP', 'DISETUJUI', 0, ?, ?)`
    );
    const insDetail = db.prepare(
      `INSERT INTO detail_transaksi (transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const insKwt = db.prepare(
      `INSERT INTO kwitansi (transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
       VALUES (?, ?, ?, 'Bendahara BOP Kesetaraan PKBM Miftahul Ulum', ?, ?, ?, ?, 'F4')`
    );
    const insNota = db.prepare(
      `INSERT INTO nota (transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
       VALUES (?, ?, ?, ?, ?, 'Rina Kartika, S.Ak', ?, 0, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
    );
    const insDok = db.prepare(
      `INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
       VALUES (?, 'BUKTI_ASLI', ?, ?, ?, 'TERVERIFIKASI')`
    );
    const insApp = db.prepare(
      `INSERT INTO persetujuan (transaksi_id, peninjau_id, status_persetujuan, catatan)
       VALUES (?, ?, 'DISETUJUI', 'Diverifikasi dan disetujui Kepala PKBM Miftahul Ulum sesuai RKAS 2026')`
    );
    const insPajak = db.prepare(
      `INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, nomor_bukti_setor, tanggal_setor, status_pembayaran)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'SUDAH_SETOR')`
    );

    const trxDefs: Array<{
      no: string;
      kwt: string;
      nota: string | null;
      tgl: string;
      kat: string;
      keg: string;
      uraian: string;
      penerima: string;
      alamat: string;
      metode: 'TUNAI' | 'TRANSFER';
      items: Array<{ nama: string; vol: number; sat: string; harga: number }>;
      pajak?: { jenis: string; tarif: number; jumlah: number; ntpn: string; tglSetor: string };
    }> = [
      {
        no: 'TRX/PKBM/2026/0001',
        kwt: 'KWT/PKBM/2026/0001',
        nota: 'NOT/PKBM/2026/0001',
        tgl: '2026-02-24',
        kat: '5.1.5',
        keg: 'Administrasi Kegiatan, Dapodik & ARKAS 2026',
        uraian: 'Belanja ATK, Kertas F4/A4, Tinta Printer, & Buku Induk Warga Belajar PKBM',
        penerima: 'CV Mitra Cerdas Mandiri',
        alamat: 'Jl. Raya Dringu No. 27 Probolinggo',
        metode: 'TUNAI',
        items: [
          { nama: 'Kertas HVS F4 & A4 75gr', vol: 20, sat: 'Rim', harga: 55000 },
          { nama: 'Tinta Printer Epson Ori (Set)', vol: 6, sat: 'Set', harga: 250000 },
          { nama: 'Buku Induk Warga Belajar & Map Arsip ARKAS', vol: 50, sat: 'Buah', harga: 25000 },
        ],
      },
      {
        no: 'TRX/PKBM/2026/0002',
        kwt: 'KWT/PKBM/2026/0002',
        nota: null,
        tgl: '2026-03-25',
        kat: '5.1.10',
        keg: 'Pembayaran Honorarium Tutor & Pengelola PKBM',
        uraian: 'Pembayaran Honorarium 4 Tutor & Pengelola PKBM (Januari s.d. April 2026)',
        penerima: 'Drs. H. Moh. Nasir dkk (4 Orang)',
        alamat: 'PKBM Miftahul Ulum',
        metode: 'TUNAI',
        items: [{ nama: 'Honorarium 4 Tutor Non-ASN PKBM (4 Bulan)', vol: 4, sat: 'Bulan', harga: 2100000 }],
      },
      {
        no: 'TRX/PKBM/2026/0003',
        kwt: 'KWT/PKBM/2026/0003',
        nota: 'NOT/PKBM/2026/0002',
        tgl: '2026-04-12',
        kat: '5.1.2',
        keg: 'Pengadaan Modul Pembelajaran Kesetaraan Paket A/B/C',
        uraian: 'Pengadaan Modul Kurikulum Merdeka Kesetaraan Paket A, B, C & Buku Literasi',
        penerima: 'PT Penerbit Edukasi Nusantara',
        alamat: 'Jl. Ahmad Yani No. 112 Surabaya',
        metode: 'TRANSFER',
        items: [
          { nama: 'Modul Pendidikan Kesetaraan Paket A (Set)', vol: 25, sat: 'Paket', harga: 60000 },
          { nama: 'Modul Pendidikan Kesetaraan Paket B (Set)', vol: 35, sat: 'Paket', harga: 60000 },
          { nama: 'Modul Pendidikan Kesetaraan Paket C (Set)', vol: 40, sat: 'Paket', harga: 60000 },
        ],
        pajak: { jenis: 'PPH_22', tarif: 1.5, jumlah: 90000, ntpn: 'NTPN-PKBM-26041201', tglSetor: '2026-04-14' },
      },
      {
        no: 'TRX/PKBM/2026/0004',
        kwt: 'KWT/PKBM/2026/0004',
        nota: 'NOT/PKBM/2026/0003',
        tgl: '2026-05-18',
        kat: '5.1.4',
        keg: 'Pelaksanaan Asesmen & Uji Kesetaraan Paket A/B/C',
        uraian: 'Penggandaan Soal Evaluasi, Uji Pendidikan Kesetaraan (UPK), & Operasional ANBK',
        penerima: 'Percetakan Prima Aksara',
        alamat: 'Kec. Banyuanyar, Probolinggo',
        metode: 'TUNAI',
        items: [
          { nama: 'Naskah Soal Uji Kesetaraan Paket A/B/C', vol: 96, sat: 'Paket', harga: 25000 },
          { nama: 'Sertifikat Hasil Evaluasi & Administrasi ANBK', vol: 60, sat: 'Lembar', harga: 25000 },
        ],
      },
      {
        no: 'TRX/PKBM/2026/0005',
        kwt: 'KWT/PKBM/2026/0005',
        nota: 'NOT/PKBM/2026/0004',
        tgl: '2026-08-05',
        kat: '5.1.7',
        keg: 'Langganan Daya Listrik, Air & Internet Pembelajaran',
        uraian: 'Pembayaran Langganan Listrik & Internet Operasional PKBM & ANBK (6 Bulan)',
        penerima: 'Loket Resmi PLN & Telkom Indihome',
        alamat: 'Banyuanyar, Probolinggo',
        metode: 'TUNAI',
        items: [{ nama: 'Tagihan Listrik & Internet Belajar (6 Bulan)', vol: 6, sat: 'Bulan', harga: 400000 }],
      },
      {
        no: 'TRX/PKBM/2026/0006',
        kwt: 'KWT/PKBM/2026/0006',
        nota: 'NOT/PKBM/2026/0005',
        tgl: '2026-09-10',
        kat: '5.1.3',
        keg: 'Penyelenggaraan Keterampilan Vokasi & Pembelajaran',
        uraian: 'Bahan Praktik Keterampilan Kewirausahaan & Komputer Warga Belajar Paket B/C',
        penerima: 'CV Karya Mandiri Teknika',
        alamat: 'Jl. Soekarno Hatta No. 55 Probolinggo',
        metode: 'TRANSFER',
        items: [
          { nama: 'Bahan Praktik Sablon, Desain Grafis & Komputer', vol: 6, sat: 'Paket', harga: 500000 },
          { nama: 'Modul & Alat Praktik Tata Boga Kewirausahaan', vol: 3, sat: 'Paket', harga: 600000 },
        ],
        pajak: { jenis: 'PPH_23', tarif: 2, jumlah: 96000, ntpn: 'NTPN-PKBM-26091002', tglSetor: '2026-09-12' },
      },
      {
        no: 'TRX/PKBM/2026/0007',
        kwt: 'KWT/PKBM/2026/0007',
        nota: null,
        tgl: '2026-10-20',
        kat: '5.1.10',
        keg: 'Pembayaran Honorarium Tutor & Pengelola PKBM',
        uraian: 'Pembayaran Honorarium 4 Tutor & Pengelola PKBM (Mei s.d. Agustus 2026)',
        penerima: 'Drs. H. Moh. Nasir dkk (4 Orang)',
        alamat: 'PKBM Miftahul Ulum',
        metode: 'TRANSFER',
        items: [{ nama: 'Honorarium 4 Tutor Non-ASN PKBM (4 Bulan)', vol: 4, sat: 'Bulan', harga: 2100000 }],
      },
      {
        no: 'TRX/PKBM/2026/0008',
        kwt: 'KWT/PKBM/2026/0008',
        nota: 'NOT/PKBM/2026/0006',
        tgl: '2026-11-05',
        kat: '5.1.8',
        keg: 'Pemeliharaan Sarana & Prasarana Ruang Tutorial PKBM',
        uraian: 'Perawatan Papan Tulis, Meja Belajar, & Pengecatan 3 Ruang Tutorial PKBM',
        penerima: 'TB Bangunan Barokah Jaya',
        alamat: 'Jl. Raya Banyuanyar Km. 2 Probolinggo',
        metode: 'TRANSFER',
        items: [
          { nama: 'Perbaikan Meja Kursi & Papan Tulis Ruang Paket A/B/C', vol: 3, sat: 'Ruang', harga: 800000 },
          { nama: 'Cat Tembok, Kuas & Jasa Tukang Perawatan Ruang', vol: 1, sat: 'Paket', harga: 1600000 },
        ],
        pajak: { jenis: 'PPH_23', tarif: 2, jumlah: 80000, ntpn: 'NTPN-PKBM-26110503', tglSetor: '2026-11-07' },
      },
    ];

    for (const t of trxDefs) {
      const subtotal = t.items.reduce((s, it) => s + it.vol * it.harga, 0);
      const pjk = t.pajak ? t.pajak.jumlah : 0;
      const total = subtotal + pjk;
      const folderRel = `bukti_transaksi/${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const katId = katMap.get(t.kat) || 1;
      const alokId = alokIds[t.kat] || null;

      const trxRes = insTrx.run(
        pkbmId,
        t.no,
        t.tgl,
        katId,
        alokId,
        t.keg,
        t.uraian,
        t.penerima,
        t.alamat,
        t.metode,
        subtotal,
        pjk,
        total,
        folderRel,
        actorId
      );
      const trxId = Number(trxRes.lastInsertRowid);

      for (const it of t.items) {
        insDetail.run(trxId, it.nama, it.vol, it.sat, it.harga, 0, it.vol * it.harga);
      }

      insKwt.run(trxId, t.kwt, t.tgl, total, terbilangSimple(total), t.uraian, t.penerima);

      if (t.nota) {
        insNota.run(trxId, t.nota, t.tgl, t.penerima, t.alamat, subtotal, pjk, total);
      }

      if (t.pajak) {
        insPajak.run(trxId, t.pajak.jenis, subtotal, t.pajak.tarif, t.pajak.jumlah, t.pajak.ntpn, t.pajak.tglSetor);
      }

      const pdfRel = `${folderRel}/bukti_${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      writeMinimalProofPdf(
        path.join(STORAGE_DIR, pdfRel),
        `BUKTI TRANSAKSI ${t.no}`,
        `${t.uraian} - ${t.penerima} (Rp ${total.toLocaleString('id-ID')})`
      );
      insDok.run(trxId, `bukti_${t.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`, pdfRel, `Scan bukti ${t.no}`);
      insApp.run(trxId, peninjauId);
    }

    // 7. Berita Acara Kas PKBM (Saldo BKU = 5.984.000, Kas = 3.450.000, Bank = 2.534.000, Selisih = 0)
    db.prepare(
      `INSERT INTO berita_acara_kas (
        jenjang_id, nomor_ba, tanggal, periode_bulan, saldo_bku, saldo_kas_buku, saldo_bank_buku,
        kas_fisik_kertas, kas_fisik_logam, rincian_pecahan_json, saldo_bank_rekening, selisih, catatan, created_by
      ) VALUES (?, 'BA-KAS/PKBM/2026/11', '2026-11-30', 'November 2026', 5984000, 3450000, 2534000, 3400000, 50000, ?, 2534000, 0, 'Pemeriksaan kas & bank BOSP PKBM Miftahul Ulum periode November 2026 sesuai BKU, Kas Tunai, dan Rekening Bank Jatim.', ?)`
    ).run(
      pkbmId,
      JSON.stringify({ '100000': 25, '50000': 15, '20000': 5, '10000': 5, '1000': 50 }),
      actorId
    );

    // 8. Inventaris KIB PKBM
    const insInv = db.prepare(
      `INSERT INTO inventaris (jenjang_id, kode_barang, nama_barang, kategori, sumber_dana, tanggal_perolehan, jumlah, satuan, harga_satuan, total_nilai, kondisi, lokasi, keterangan)
       VALUES (?, ?, ?, ?, 'BOP Kesetaraan Reguler 2026', ?, ?, ?, ?, ?, 'BAIK', ?, ?)`
    );
    insInv.run(pkbmId, 'INV-PKBM-2026-01', 'Modul Pendidikan Kesetaraan Paket A/B/C', 'Modul / Bahan Ajar', '2026-04-12', 100, 'Paket', 60000, 6000000, 'Perpustakaan PKBM', 'Dari TRX/PKBM/2026/0003');
    insInv.run(pkbmId, 'INV-PKBM-2026-02', 'Perangkat Praktik Sablon & Desain Grafis', 'Alat Keterampilan', '2026-09-10', 6, 'Paket', 500000, 3000000, 'Lab Keterampilan Paket C', 'Dari TRX/PKBM/2026/0006');
    insInv.run(pkbmId, 'INV-PKBM-2026-03', 'Papan Tulis & Perbaikan Meja Tutorial', 'Sarana Kelas', '2026-11-05', 3, 'Ruang', 800000, 2400000, 'Ruang Tutorial Paket A/B/C', 'Dari TRX/PKBM/2026/0008');

    // 9. Lampiran Kegiatan PKBM
    const insLamp = db.prepare(
      `INSERT INTO lampiran_kegiatan (jenjang_id, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insLamp.run(
      pkbmId,
      'DAFTAR_HADIR',
      '008/DH/PKBM-MU/II/2026',
      'Rapat Penyusunan RKT & Kertas Kerja ARKAS 2026 (Permendikdasmen No. 8 Tahun 2026)',
      '2026-02-11',
      '09.00 - 12.00 WIB',
      'Aula PKBM Miftahul Ulum',
      'Penyusunan RKT, Kertas Kerja RKAS, dan validasi pagu BOP Kesetaraan TA 2026 mengacu Permendikdasmen No. 8 Tahun 2026.',
      JSON.stringify([
        { nama: 'Drs. H. Moh. Nasir, M.Pd', jabatan: 'Kepala PKBM Miftahul Ulum', keterangan: 'Hadir' },
        { nama: 'Rina Kartika, S.Ak', jabatan: 'Bendahara BOSP', keterangan: 'Hadir' },
        { nama: 'Ahmad Fauzan, S.Pd', jabatan: 'Operator ARKAS & Tutor', keterangan: 'Hadir' },
        { nama: 'Dewi Masitoh, S.Pd', jabatan: 'Tutor Paket A/B', keterangan: 'Hadir' },
        { nama: 'H. Sulaiman', jabatan: 'Ketua Komite / Tokoh Masyarakat', keterangan: 'Hadir' },
      ])
    );
    insLamp.run(
      pkbmId,
      'SURAT_TUGAS',
      '014/ST/PKBM-MU/II/2026',
      'Surat Tugas Operator ARKAS 2026 & Rekonsiliasi BOSP Dinas Pendidikan Kabupaten',
      '2026-02-12',
      '08.00 - 14.00 WIB',
      'Dinas Pendidikan Kabupaten (Bidang PAUD & PNF)',
      'Pengajuan dan verifikasi pengesahan Kertas Kerja RKAS 2026 PKBM Miftahul Ulum.',
      JSON.stringify([
        { nama: 'Ahmad Fauzan, S.Pd', jabatan: 'Operator ARKAS PKBM', keterangan: 'Pelaksana' },
        { nama: 'Rina Kartika, S.Ak', jabatan: 'Bendahara BOSP PKBM', keterangan: 'Pendamping' },
      ])
    );
    insLamp.run(
      pkbmId,
      'BERITA_ACARA',
      '025/BA/PKBM-MU/IV/2026',
      'Berita Acara Serah Terima Modul Pembelajaran Kesetaraan Paket A, B, dan C',
      '2026-04-13',
      '10.00 - 11.30 WIB',
      'Perpustakaan PKBM Miftahul Ulum',
      'Pemeriksaan kondisi dan jumlah 100 paket modul pembelajaran kesetaraan hasil pengadaan BOP Reguler 2026.',
      JSON.stringify([
        { nama: 'Drs. H. Moh. Nasir, M.Pd', jabatan: 'Kepala PKBM', keterangan: 'Mengetahui' },
        { nama: 'Rina Kartika, S.Ak', jabatan: 'Bendahara BOSP', keterangan: 'Penerima' },
        { nama: 'Ahmad Fauzan, S.Pd', jabatan: 'Tim Pemeriksa Barang', keterangan: 'Pemeriksa' },
      ])
    );

    rebuildBukuKas(db, pkbmId);
  })();
}

export interface AuditCorrelationCheck {
  kode: string;
  judul: string;
  status: 'VALID' | 'PERINGATAN' | 'ERROR';
  detail: string;
  nilai_sistem?: string;
}

export interface DatabaseCorrelationAuditResult {
  jenjang_id: number;
  tahun: number;
  jenjang_kode: string;
  jenjang_nama: string;
  total_checks: number;
  valid_count: number;
  warning_count: number;
  error_count: number;
  sehat: boolean;
  checks: AuditCorrelationCheck[];
}

export function auditDatabaseCorrelation(db: Database.Database, jenjangId: number, tahun = 2026): DatabaseCorrelationAuditResult {
  const jRow = db.prepare('SELECT id, kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as
    | { id: number; kode: string; nama: string }
    | undefined;
  const checks: AuditCorrelationCheck[] = [];

  // 1. Profil Lembaga
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
  checks.push({
    kode: 'PROFIL_LEMBAGA',
    judul: 'Profil Lembaga, Yayasan & Pejabat Penandatangan',
    status: profil && profil.nama_madrasah && profil.nama_kepala && profil.nama_bendahara ? 'VALID' : 'PERINGATAN',
    detail:
      profil && profil.nama_kepala && profil.nama_bendahara
        ? `Profil lengkap (${profil.nama_madrasah} · Kepala: ${profil.nama_kepala} · Bendahara: ${profil.nama_bendahara} · Ketua Yayasan: ${profil.nama_ketua_yayasan || '-'}).`
        : 'Profil lembaga atau nama Kepala/Bendahara belum terisi lengkap.',
  });

  // 2. Pagu vs Alokasi Anggaran
  const totalPagu = (
    db.prepare('SELECT COALESCE(SUM(pagu), 0) as t FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
  ).t;
  const totalAlokasi = (
    db.prepare('SELECT COALESCE(SUM(jumlah_anggaran), 0) as t FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
  ).t;
  const selisihPaguAlokasi = Math.abs(totalPagu - totalAlokasi);
  checks.push({
    kode: 'PAGU_VS_ALOKASI',
    judul: `Keseimbangan Pagu Anggaran vs Alokasi TA ${tahun}`,
    status: totalPagu === 0 ? 'PERINGATAN' : selisihPaguAlokasi < 1 ? 'VALID' : 'PERINGATAN',
    detail:
      totalPagu === 0
        ? `Belum ada Pagu Anggaran TA ${tahun} ditetapkan.`
        : selisihPaguAlokasi < 1
          ? `Pagu (Rp ${totalPagu.toLocaleString('id-ID')}) seimbang 100% dengan Alokasi (Rp ${totalAlokasi.toLocaleString('id-ID')}).`
          : `Terdapat selisih Rp ${selisihPaguAlokasi.toLocaleString('id-ID')} antara Pagu dan total Alokasi Anggaran.`,
    nilai_sistem: `Rp ${totalPagu.toLocaleString('id-ID')} / Rp ${totalAlokasi.toLocaleString('id-ID')}`,
  });

  const isMadinRkb = jRow?.kode === 'ULA' || jRow?.kode === 'WST';

  // 3. RKB Lampiran NPHD (khusus Madin Ula & Wustha, non-ARKAS) atau Kertas Kerja ARKAS (jenjang lain)
  if (isMadinRkb) {
    const rkbRows = db
      .prepare('SELECT tahap, sumber_dana, items_json FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, tahun) as Array<{ tahap: string; sumber_dana: string; items_json: string }>;
    const rowTotals = rkbRows.map((r) => {
      try {
        const parsed = JSON.parse(r.items_json || '[]');
        return Array.isArray(parsed) ? parsed.reduce((s, it) => s + Number(it?.jumlah || 0), 0) : 0;
      } catch {
        return 0;
      }
    });
    const rkbFilled = rowTotals.filter((v) => v > 0);
    const totalRkb = rowTotals.reduce((s, v) => s + v, 0);
    checks.push({
      kode: 'RKB_NPHD_MADIN',
      judul: `RKB Lampiran NPHD TA ${tahun} (Non-ARKAS)`,
      status: rkbFilled.length > 0 ? 'VALID' : 'PERINGATAN',
      detail:
        rkbFilled.length > 0
          ? `Madin Ula/Wustha tidak menggunakan ARKAS; ${rkbFilled.length} dokumen RKB Lampiran NPHD tercatat (total Rp ${totalRkb.toLocaleString('id-ID')}, sisa tahap sebelumnya Rp 0).`
          : `Madin Ula/Wustha tidak menggunakan ARKAS. RKB Lampiran NPHD TA ${tahun} belum diisi nominalnya.`,
    });
  } else {
    const kkRows = db
      .prepare('SELECT id, alokasi_id, total_anggaran, is_honor FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, tahun) as Array<{ id: number; alokasi_id: number | null; total_anggaran: number; is_honor: number }>;
    const kkTotal = kkRows.reduce((s, r) => s + Number(r.total_anggaran || 0), 0);
    const kkUnlinked = kkRows.filter((r) => !r.alokasi_id).length;
    if (kkRows.length > 0) {
      checks.push({
        kode: 'ARKAS_VS_ALOKASI',
        judul: `Korelasi Kertas Kerja ARKAS ${tahun} <-> Alokasi Anggaran`,
        status: kkUnlinked > 0 ? 'ERROR' : Math.abs(kkTotal - totalAlokasi) < 1 ? 'VALID' : 'PERINGATAN',
        detail:
          kkUnlinked > 0
            ? `${kkUnlinked} baris Kertas Kerja ARKAS belum tertaut ke alokasi_anggaran.`
            : Math.abs(kkTotal - totalAlokasi) < 1
              ? `Seluruh ${kkRows.length} pos Kertas Kerja ARKAS tersinkron penuh dengan Alokasi (Rp ${kkTotal.toLocaleString('id-ID')}).`
              : `Total Kertas Kerja ARKAS (Rp ${kkTotal.toLocaleString('id-ID')}) berbeda dengan Alokasi (Rp ${totalAlokasi.toLocaleString('id-ID')}).`,
      });

      const honorSum = kkRows.filter((r) => Number(r.is_honor) === 1).reduce((s, r) => s + Number(r.total_anggaran || 0), 0);
      const honorPct = totalPagu > 0 ? (honorSum / totalPagu) * 100 : 0;
      const maxPct = 40;
      checks.push({
        kode: 'BATAS_HONOR_2026',
        judul: 'Batas Honorarium Non-ASN (Permendikdasmen No. 8 Tahun 2026)',
        status: honorPct <= maxPct ? 'VALID' : 'ERROR',
        detail:
          honorPct <= maxPct
            ? `Porsi honorarium ${honorPct.toFixed(1)}% (Rp ${honorSum.toLocaleString('id-ID')}), memenuhi batas maksimal ${maxPct}%.`
            : `Porsi honorarium ${honorPct.toFixed(1)}% melebihi batas maksimal ${maxPct}% sesuai Permendikdasmen 8/2026.`,
      });
    } else {
      checks.push({
        kode: 'ARKAS_TERSEDIA',
        judul: `Kertas Kerja ARKAS ${tahun}`,
        status: jRow?.kode === 'PKBM' ? 'PERINGATAN' : 'VALID',
        detail:
          jRow?.kode === 'PKBM'
            ? `Kertas Kerja ARKAS ${tahun} PKBM belum diisi.`
            : 'Modul ARKAS siap digunakan bila jenjang ini memakainya.',
      });
    }
  }

  // 4. Pencairan Dana vs Penerimaan di BKU/BANK
  const totalPencairan = (
    db
      .prepare("SELECT COALESCE(SUM(jumlah), 0) as t FROM pencairan_dana WHERE jenjang_id = ? AND tahun = ? AND status = 'DITERIMA'")
      .get(jenjangId, tahun) as { t: number }
  ).t;
  const bkuPencairan = (
    db
      .prepare("SELECT COALESCE(SUM(penerimaan), 0) as t FROM buku_kas WHERE jenjang_id = ? AND tahun = ? AND jenis_buku = 'BKU' AND pencairan_id IS NOT NULL")
      .get(jenjangId, tahun) as { t: number }
  ).t;
  checks.push({
    kode: 'PENCAIRAN_VS_BKU',
    judul: 'Korelasi Pencairan Dana -> Penerimaan BKU',
    status: Math.abs(totalPencairan - bkuPencairan) < 1 ? 'VALID' : 'ERROR',
    detail:
      Math.abs(totalPencairan - bkuPencairan) < 1
        ? `Pencairan diterima (Rp ${totalPencairan.toLocaleString('id-ID')}) cocok 100% dengan penerimaan di BKU.`
        : `Ketidaksesuaian pencairan (Rp ${totalPencairan.toLocaleString('id-ID')}) vs BKU (Rp ${bkuPencairan.toLocaleString('id-ID')}). Klik Sinkronisasi Ulang.`,
  });

  // 5. Persamaan BKU == KAS + BANK
  const bkuLast = db
    .prepare("SELECT COALESCE(saldo, 0) as saldo FROM buku_kas WHERE jenjang_id = ? AND tahun = ? AND jenis_buku = 'BKU' ORDER BY tanggal DESC, id DESC LIMIT 1")
    .get(jenjangId, tahun) as { saldo: number } | undefined;
  const kasLast = db
    .prepare("SELECT COALESCE(saldo, 0) as saldo FROM buku_kas WHERE jenjang_id = ? AND tahun = ? AND jenis_buku = 'KAS' ORDER BY tanggal DESC, id DESC LIMIT 1")
    .get(jenjangId, tahun) as { saldo: number } | undefined;
  const bankLast = db
    .prepare("SELECT COALESCE(saldo, 0) as saldo FROM buku_kas WHERE jenjang_id = ? AND tahun = ? AND jenis_buku = 'BANK' ORDER BY tanggal DESC, id DESC LIMIT 1")
    .get(jenjangId, tahun) as { saldo: number } | undefined;
  const sBku = bkuLast?.saldo ?? 0;
  const sKas = kasLast?.saldo ?? 0;
  const sBank = bankLast?.saldo ?? 0;
  const diffKasBank = Math.abs(sBku - (sKas + sBank));
  checks.push({
    kode: 'BKU_VS_KAS_BANK',
    judul: 'Persamaan Akuntansi BKU = Kas Tunai + Bank',
    status: diffKasBank < 1 && sKas >= 0 && sBank >= 0 ? 'VALID' : 'ERROR',
    detail:
      diffKasBank < 1 && sKas >= 0 && sBank >= 0
        ? `Saldo BKU (Rp ${sBku.toLocaleString('id-ID')}) = Kas (Rp ${sKas.toLocaleString('id-ID')}) + Bank (Rp ${sBank.toLocaleString('id-ID')}).`
        : `Ketidakseimbangan buku kas: BKU Rp ${sBku.toLocaleString('id-ID')}, Kas Rp ${sKas.toLocaleString('id-ID')}, Bank Rp ${sBank.toLocaleString('id-ID')}.`,
  });

  // 6. Integritas Transaksi, Kwitansi, Detail, Dokumen & Persetujuan
  const trxStats = db
    .prepare(
      `SELECT
         COUNT(*) as total_trx,
         SUM(CASE WHEN kategori_id IS NULL OR NOT EXISTS (SELECT 1 FROM kategori_belanja kb WHERE kb.id = transaksi.kategori_id) THEN 1 ELSE 0 END) as missing_kat,
         SUM(CASE WHEN alokasi_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM alokasi_anggaran aa WHERE aa.id = transaksi.alokasi_id) THEN 1 ELSE 0 END) as bad_alok,
         SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM kwitansi k WHERE k.transaksi_id = transaksi.id) THEN 1 ELSE 0 END) as missing_kwt,
         SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM detail_transaksi dt WHERE dt.transaksi_id = transaksi.id) THEN 1 ELSE 0 END) as missing_detail,
         SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM dokumen_pendukung d WHERE d.transaksi_id = transaksi.id) THEN 1 ELSE 0 END) as missing_dok
       FROM transaksi WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN'`
    )
    .get(jenjangId, tahun) as any;

  const trxIssues =
    Number(trxStats?.missing_kat || 0) +
    Number(trxStats?.bad_alok || 0) +
    Number(trxStats?.missing_kwt || 0) +
    Number(trxStats?.missing_detail || 0);
  checks.push({
    kode: 'INTEGRITAS_TRANSAKSI',
    judul: 'Korelasi Transaksi -> Detail, Kwitansi, Kategori & Alokasi',
    status: trxIssues > 0 ? 'ERROR' : Number(trxStats?.missing_dok || 0) > 0 ? 'PERINGATAN' : 'VALID',
    detail:
      trxIssues > 0
        ? `Ditemukan relasi belum lengkap pada ${trxStats.total_trx} transaksi aktif (tanpa kwitansi: ${trxStats.missing_kwt}, tanpa detail: ${trxStats.missing_detail}, kategori/alokasi invalid: ${Number(trxStats.missing_kat) + Number(trxStats.bad_alok)}).`
        : `${trxStats.total_trx} transaksi aktif memiliki detail item, kwitansi, dan referensi kategori/alokasi valid.${Number(trxStats.missing_dok) > 0 ? ` (${trxStats.missing_dok} transaksi belum ada scan bukti PDF)` : ''}`,
  });

  // 7. Ustadz/Tutor <-> SK Pengangkatan 1:1 + SK Lembaga (Bendahara & Operator)
  const tutorCount = (db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { c: number }).c;
  const missingSk = (
    db
      .prepare('SELECT COUNT(*) as c FROM ustadz u WHERE u.jenjang_id = ? AND u.tahun = ? AND NOT EXISTS (SELECT 1 FROM sk_ustadz sk WHERE sk.ustadz_id = u.id)')
      .get(jenjangId, tahun) as { c: number }
  ).c;
  const skLembagaCount = (db.prepare('SELECT COUNT(*) as c FROM sk_lembaga WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { c: number }).c;
  checks.push({
    kode: 'TUTOR_VS_SK',
    judul: 'Korelasi Guru/Ustadz (SK Yayasan) & SK Lembaga (Bendahara/Operator)',
    status: missingSk === 0 && skLembagaCount >= 2 ? 'VALID' : 'PERINGATAN',
    detail:
      missingSk === 0
        ? `Seluruh ${tutorCount} pendidik/tutor memiliki SK Yayasan, dan ${skLembagaCount}/2 SK Lembaga (Bendahara & Operator) tersedia untuk TA ${tahun}/${tahun + 1}.`
        : `${missingSk} dari ${tutorCount} pendidik belum memiliki SK Pengangkatan. Klik Sinkronisasi Ulang untuk generate otomatis.`,
  });

  // 8. Berita Acara Pemeriksaan Kas
  const baLast = db
    .prepare('SELECT nomor_ba, saldo_bku, selisih FROM berita_acara_kas WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1')
    .get(jenjangId, tahun) as { nomor_ba: string; saldo_bku: number; selisih: number } | undefined;
  checks.push({
    kode: 'BA_KAS_VS_BKU',
    judul: 'Rekonsiliasi Berita Acara Pemeriksaan Kas',
    status: !baLast ? 'PERINGATAN' : Math.abs(baLast.selisih) < 1 && Math.abs(baLast.saldo_bku - sBku) < 1 ? 'VALID' : 'PERINGATAN',
    detail: !baLast
      ? `Belum ada Berita Acara Pemeriksaan Kas TA ${tahun} tersimpan.`
      : Math.abs(baLast.selisih) < 1 && Math.abs(baLast.saldo_bku - sBku) < 1
        ? `BA Kas (${baLast.nomor_ba}) sesuai dengan saldo BKU terkini (selisih Rp 0).`
        : `BA Kas (${baLast.nomor_ba}) perlu diperbarui agar sama dengan saldo BKU terkini (Rp ${sBku.toLocaleString('id-ID')}).`,
  });

  const validCount = checks.filter((c) => c.status === 'VALID').length;
  const warningCount = checks.filter((c) => c.status === 'PERINGATAN').length;
  const errorCount = checks.filter((c) => c.status === 'ERROR').length;

  return {
    jenjang_id: jenjangId,
    tahun,
    jenjang_kode: jRow?.kode || `J${jenjangId}`,
    jenjang_nama: jRow?.nama || 'Lembaga',
    total_checks: checks.length,
    valid_count: validCount,
    warning_count: warningCount,
    error_count: errorCount,
    sehat: errorCount === 0,
    checks,
  };
}

export function repairDatabaseCorrelation(db: Database.Database, jenjangId: number, tahun = 2026) {
  db.transaction(() => {
    // 1. Rebuild deterministic ledger (BKU, KAS, BANK)
    rebuildBukuKas(db, jenjangId, tahun);

    // 2. Sync status_bukti from dokumen_pendukung
    db.prepare(
      `UPDATE transaksi
       SET status_bukti = CASE
         WHEN EXISTS (SELECT 1 FROM dokumen_pendukung d WHERE d.transaksi_id = transaksi.id) THEN 'LENGKAP'
         ELSE 'BELUM_LENGKAP'
       END
       WHERE jenjang_id = ? AND tahun = ?`
    ).run(jenjangId, tahun);

    // 3. Ensure every Kertas Kerja ARKAS row has a matching alokasi_anggaran row and updated persen_honor (non-Madin Ula/Wustha only)
    const jKodeRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const jKodeUpper = String(jKodeRow?.kode || '').toUpperCase();
    if (jKodeUpper !== 'ULA' && jKodeUpper !== 'WST') {
      const kkRows = db
        .prepare('SELECT * FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?')
        .all(jenjangId, tahun) as any[];
      for (const kk of kkRows) {
        if (kk.alokasi_id) {
          const alokExists = db.prepare('SELECT id FROM alokasi_anggaran WHERE id = ?').get(kk.alokasi_id);
          if (alokExists) {
            db.prepare('UPDATE alokasi_anggaran SET kategori_id = ?, nama_kegiatan = ?, jumlah_anggaran = ? WHERE id = ?').run(
              kk.kategori_id,
              kk.nama_kegiatan,
              kk.total_anggaran,
              kk.alokasi_id
            );
            continue;
          }
        }
        const kodeAng = `ARK-${jenjangId}-${tahun}-${kk.id}-${String(kk.kode_kegiatan_snp || '01').replace(/[^a-zA-Z0-9.]/g, '')}`;
        const ins = db
          .prepare(
            `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(jenjangId, kk.tahun || tahun, kk.kategori_id, kodeAng, kk.nama_kegiatan, kk.uraian_belanja, kk.total_anggaran);
        db.prepare('UPDATE arkas_kertas_kerja SET alokasi_id = ? WHERE id = ?').run(Number(ins.lastInsertRowid), kk.id);
      }

      const totalPagu = (
        db.prepare('SELECT COALESCE(SUM(pagu), 0) as t FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
      ).t;
      const honorSum = (
        db.prepare('SELECT COALESCE(SUM(total_anggaran), 0) as t FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ? AND is_honor = 1').get(jenjangId, tahun) as { t: number }
      ).t;
      const honorPct = totalPagu > 0 ? Math.round((honorSum / totalPagu) * 1000) / 10 : 0;
      db.prepare('UPDATE arkas_pengesahan SET persen_honor = ?, updated_at = datetime(\'now\', \'localtime\') WHERE jenjang_id = ? AND tahun = ?').run(
        honorPct,
        jenjangId,
        tahun
      );
    }
  })();
}

export function copyMasterDataAcrossYears(db: Database.Database, jenjangId: number, fromTahun: number, toTahun: number) {
  let copiedUstadz = 0;
  let copiedSantri = 0;
  db.transaction(() => {
    const srcUstadz = db.prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, fromTahun) as any[];
    const existingUstadzNames = new Set(
      (db.prepare('SELECT LOWER(nama) as n FROM ustadz WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, toTahun) as Array<{ n: string }>).map((r) => r.n)
    );
    const insU = db.prepare(
      `INSERT INTO ustadz (
        jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir, nama_ibu_kandung,
        alamat, rt_rw, desa, kecamatan, kabupaten, email, email_madrasah, password_awal, no_hp, status_kepegawaian, jenis_ptk,
        status_penugasan, status_sertifikasi,
        pendidikan_terakhir, jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, mapel_diampu,
        jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
        foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path,
        scan_ijazah_sma_path, scan_ijazah_s1_path, scan_ijazah_s2_path, scan_npwp_path, scan_rekening_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const u of srcUstadz) {
      if (existingUstadzNames.has(String(u.nama || '').toLowerCase())) continue;
      insU.run(
        jenjangId,
        toTahun,
        u.nama,
        u.nik || '',
        u.nuptk || '',
        u.npk || '',
        u.nip || '',
        u.jenis_kelamin || 'L',
        u.tempat_lahir || '',
        u.tanggal_lahir || '',
        u.nama_ibu_kandung || '',
        u.alamat || '',
        u.rt_rw || '',
        u.desa || '',
        u.kecamatan || '',
        u.kabupaten || '',
        u.email || '',
        u.email_madrasah || '',
        u.password_awal || '',
        u.no_hp || '',
        u.status_kepegawaian || 'Non PNS',
        u.jenis_ptk || 'Guru Mapel',
        u.status_penugasan || 'Satminkal',
        u.status_sertifikasi || 'Belum Sertifikasi',
        u.pendidikan_terakhir || 'S-1',
        u.jurusan || '',
        u.tahun_lulus || '',
        u.tmt_pengangkatan || '',
        u.tugas_tambahan || '',
        u.mapel_diampu || '',
        u.jabatan,
        u.status_npwp,
        u.npwp || '',
        u.honor_bulanan || 0,
        u.no_rekening || '',
        u.nama_bank || '',
        u.aktif ?? 1,
        u.foto_path || '',
        u.scan_ktp_path || '',
        u.scan_kk_path || '',
        u.scan_akta_path || '',
        u.scan_ijazah_sd_path || '',
        u.scan_ijazah_smp_path || '',
        u.scan_ijazah_sma_path || '',
        u.scan_ijazah_s1_path || '',
        u.scan_ijazah_s2_path || '',
        u.scan_npwp_path || '',
        u.scan_rekening_path || ''
      );
      copiedUstadz++;
    }

    const srcSantri = db.prepare('SELECT * FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, fromTahun) as any[];
    const existingKelasRows = db.prepare('SELECT id, LOWER(nama_kelas) as n FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, toTahun) as Array<{ id: number; n: string }>;
    const existingKelasMap = new Map(existingKelasRows.map((r) => [r.n, r.id]));
    const insS = db.prepare(
      `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, alias, kurikulum, wali_kelas, jumlah_putra, jumlah_putri, keterangan, aktif)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const oldToNewKelas = new Map<number, number>();
    for (const s of srcSantri) {
      const key = String(s.nama_kelas || '').toLowerCase();
      const exId = existingKelasMap.get(key);
      if (exId) {
        oldToNewKelas.set(s.id, exId);
        continue;
      }
      const resK = insS.run(
        jenjangId,
        toTahun,
        s.tingkat,
        s.nama_kelas,
        s.alias || '',
        s.kurikulum || 'Kurikulum Merdeka',
        s.wali_kelas || '',
        s.jumlah_putra || 0,
        s.jumlah_putri || 0,
        s.keterangan || '',
        s.aktif ?? 1
      );
      oldToNewKelas.set(s.id, Number(resK.lastInsertRowid));
      copiedSantri++;
    }

    // Copy individual siswa if target year has none
    const targetSiswaCount = (db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, toTahun) as { c: number }).c;
    if (targetSiswaCount === 0) {
      const srcSiswa = db.prepare("SELECT * FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF'").all(jenjangId, fromTahun) as any[];
      const insSiswa = db.prepare(
        `INSERT INTO siswa (
          jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
          agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
          nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali,
          kebutuhan_khusus, disabilitas, nomor_kip_pip, status,
          foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const sw of srcSiswa) {
        const mappedKelasId = sw.kelas_id ? (oldToNewKelas.get(sw.kelas_id) ?? null) : null;
        insSiswa.run(
          jenjangId,
          toTahun,
          mappedKelasId,
          sw.nis || '',
          sw.nisn || '',
          sw.nik || '',
          sw.no_kk || '',
          sw.nama,
          sw.jenis_kelamin || 'L',
          sw.tempat_lahir || '',
          sw.tanggal_lahir || '',
          sw.agama || 'Islam',
          sw.anak_ke ?? 1,
          sw.jumlah_saudara ?? 1,
          sw.alamat || '',
          sw.rt_rw || '',
          sw.dusun || '',
          sw.desa || '',
          sw.kecamatan || '',
          sw.kabupaten || '',
          sw.kode_pos || '',
          sw.no_hp || '',
          sw.nama_ayah || '',
          sw.nik_ayah || '',
          sw.pekerjaan_ayah || '',
          sw.nama_ibu || '',
          sw.nik_ibu || '',
          sw.pekerjaan_ibu || '',
          sw.nama_wali || '',
          sw.no_hp_wali || '',
          sw.kebutuhan_khusus || 'Tidak Ada',
          sw.disabilitas || 'Tidak Ada',
          sw.nomor_kip_pip || '',
          sw.status || 'AKTIF',
          sw.foto_path || '',
          sw.scan_ktp_path || '',
          sw.scan_kk_path || '',
          sw.scan_akta_path || '',
          sw.scan_ijazah_sd_path || '',
          sw.scan_ijazah_smp_path || '',
          sw.scan_ijazah_sma_path || ''
        );
      }
    }

    // Copy mata pelajaran if target year has none
    const targetMapelCount = (db.prepare('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, toTahun) as { c: number }).c;
    if (targetMapelCount === 0) {
      const srcMapel = db.prepare('SELECT * FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, fromTahun) as any[];
      const insM = db.prepare(
        `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of srcMapel) {
        insM.run(jenjangId, toTahun, m.kurikulum, m.kode_mapel, m.nama_mapel, m.kelompok || 'Wajib', m.kkm ?? 75, m.jam_per_minggu ?? 2, m.guru_pengampu || '', m.aktif ?? 1);
      }
    }
  })();
  return { copiedUstadz, copiedSantri };
}

export interface MapelPresetItem {
  kode_mapel: string;
  nama_mapel: string;
  kelompok: string;
  kkm: number;
  jam_per_minggu: number;
}

export const KURIKULUM_MAPEL_CATALOG: Record<string, MapelPresetItem[]> = {
  'Kurikulum Merdeka': [
    { kode_mapel: 'PAI', nama_mapel: 'Pendidikan Agama Islam & Budi Pekerti', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'PP', nama_mapel: 'Pendidikan Pancasila', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'BIND', nama_mapel: 'Bahasa Indonesia', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'MTK', nama_mapel: 'Matematika', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'IPAS', nama_mapel: 'Ilmu Pengetahuan Alam & Sosial (IPAS)', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'BING', nama_mapel: 'Bahasa Inggris', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'PJOK', nama_mapel: 'Pendidikan Jasmani, Olahraga & Kesehatan', kelompok: 'Wajib Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'SBK', nama_mapel: 'Seni Budaya & Prakarya', kelompok: 'Pilihan / Seni', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'INF', nama_mapel: 'Informatika / Literasi Digital', kelompok: 'Wajib / Teknologi', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'MULOK', nama_mapel: 'Muatan Lokal Bahasa Daerah / Keagamaan', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'P5', nama_mapel: 'Projek Penguatan Profil Pelajar Pancasila (P5)', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
  ],
  'Kurikulum 2013': [
    { kode_mapel: 'PAI', nama_mapel: 'Pendidikan Agama Islam', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'PPKN', nama_mapel: 'Pendidikan Pancasila & Kewarganegaraan', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'BIND', nama_mapel: 'Bahasa Indonesia', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'MTK', nama_mapel: 'Matematika', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'IPA', nama_mapel: 'Ilmu Pengetahuan Alam (IPA)', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'IPS', nama_mapel: 'Ilmu Pengetahuan Sosial (IPS)', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'BING', nama_mapel: 'Bahasa Inggris', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'SBDP', nama_mapel: 'Seni Budaya dan Prakarya', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'PJOK', nama_mapel: 'Pendidikan Jasmani, Olahraga & Kesehatan', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'BAR', nama_mapel: 'Bahasa Arab Dasar', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
  ],
  'Kurikulum Diniyah / Salafiyah': [
    { kode_mapel: 'QUR', nama_mapel: 'Al-Qur’an & Tajwid', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'HAD', nama_mapel: 'Hadits & Musthalah Hadits', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'AQD', nama_mapel: 'Aqidah Akhlaq / Tauhid', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'FQH', nama_mapel: 'Fiqih & Praktik Ibadah', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'SKI', nama_mapel: 'Tarikh / Sejarah Kebudayaan Islam', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'BAR', nama_mapel: 'Bahasa Arab', kelompok: 'Bahasa & Alat', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'NHW', nama_mapel: 'Ilmu Nahwu (Jurumiyah / Imrithi)', kelompok: 'Bahasa & Alat', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'SHR', nama_mapel: 'Ilmu Shorof (Amtsilah Tashrifiyah)', kelompok: 'Bahasa & Alat', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'KHT', nama_mapel: 'Imla’ & Khat / Kaligrafi Arab', kelompok: 'Keterampilan Diniyah', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'THF', nama_mapel: 'Tahfidz Juz Amma & Doa Harian', kelompok: 'Keterampilan Diniyah', kkm: 75, jam_per_minggu: 2 },
  ],
  'Kurikulum Kesetaraan (PKBM Paket A/B/C)': [
    { kode_mapel: 'PAI-K', nama_mapel: 'Pendidikan Agama & Budi Pekerti', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'PPKN-K', nama_mapel: 'Pendidikan Pancasila & Kewarganegaraan', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'BIND-K', nama_mapel: 'Bahasa Indonesia', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'MTK-K', nama_mapel: 'Matematika', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'IPA-K', nama_mapel: 'Ilmu Pengetahuan Alam (IPA)', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'IPS-K', nama_mapel: 'Ilmu Pengetahuan Sosial (IPS)', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'BING-K', nama_mapel: 'Bahasa Inggris', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
    { kode_mapel: 'PMB', nama_mapel: 'Pemberdayaan & Kewirausahaan', kelompok: 'Kelompok Khusus PNF', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'KTR', nama_mapel: 'Keterampilan Fungsional / Vokasi (Komputer & Desain)', kelompok: 'Kelompok Khusus PNF', kkm: 75, jam_per_minggu: 4 },
    { kode_mapel: 'SBJ-K', nama_mapel: 'Seni Budaya, Prakarya & Olahraga', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
  ],
};

function ensureDapodikEmisColumns(db: Database.Database) {
  const ustadzCols = new Set(
    (db.prepare('PRAGMA table_info(ustadz)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const ustadzMigrations: Array<[string, string]> = [
    ['nip', "TEXT DEFAULT ''"],
    ['jenis_kelamin', "TEXT DEFAULT 'L'"],
    ['tempat_lahir', "TEXT DEFAULT ''"],
    ['tanggal_lahir', "TEXT DEFAULT ''"],
    ['nama_ibu_kandung', "TEXT DEFAULT ''"],
    ['alamat', "TEXT DEFAULT ''"],
    ['rt_rw', "TEXT DEFAULT ''"],
    ['desa', "TEXT DEFAULT ''"],
    ['kecamatan', "TEXT DEFAULT ''"],
    ['kabupaten', "TEXT DEFAULT ''"],
    ['email', "TEXT DEFAULT ''"],
    ['no_hp', "TEXT DEFAULT ''"],
    ['status_kepegawaian', "TEXT DEFAULT 'GTY / Honor Yayasan'"],
    ['jenis_ptk', "TEXT DEFAULT 'Guru Mapel / Ustadz'"],
    ['pendidikan_terakhir', "TEXT DEFAULT 'S-1'"],
    ['jurusan', "TEXT DEFAULT ''"],
    ['tahun_lulus', "TEXT DEFAULT ''"],
    ['tmt_pengangkatan', "TEXT DEFAULT ''"],
    ['tugas_tambahan', "TEXT DEFAULT ''"],
    ['mapel_diampu', "TEXT DEFAULT ''"],
    ['foto_path', "TEXT DEFAULT ''"],
    ['scan_ktp_path', "TEXT DEFAULT ''"],
    ['scan_kk_path', "TEXT DEFAULT ''"],
    ['scan_akta_path', "TEXT DEFAULT ''"],
    ['scan_ijazah_sd_path', "TEXT DEFAULT ''"],
    ['scan_ijazah_smp_path', "TEXT DEFAULT ''"],
    ['scan_ijazah_sma_path', "TEXT DEFAULT ''"],
    ['scan_ijazah_s1_path', "TEXT DEFAULT ''"],
    ['scan_ijazah_s2_path', "TEXT DEFAULT ''"],
    ['scan_npwp_path', "TEXT DEFAULT ''"],
    ['npk', "TEXT DEFAULT ''"],
    ['status_penugasan', "TEXT DEFAULT 'Satminkal'"],
    ['status_sertifikasi', "TEXT DEFAULT 'Belum Sertifikasi'"],
    ['email_madrasah', "TEXT DEFAULT ''"],
    ['password_awal', "TEXT DEFAULT ''"],
    ['scan_rekening_path', "TEXT DEFAULT ''"],
    ['nomor_induk_guru', "TEXT DEFAULT ''"],
  ];
  for (const [col, def] of ustadzMigrations) {
    if (!ustadzCols.has(col)) {
      db.exec(`ALTER TABLE ustadz ADD COLUMN ${col} ${def}`);
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS ustadz_riwayat_penugasan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      ustadz_id INTEGER NOT NULL REFERENCES ustadz(id) ON DELETE CASCADE,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      jabatan TEXT NOT NULL DEFAULT '',
      tugas_tambahan TEXT DEFAULT '',
      mapel_diampu TEXT DEFAULT '',
      status_kepegawaian TEXT DEFAULT 'GTY / Honor Yayasan',
      honor_bulanan REAL NOT NULL DEFAULT 0,
      status_aktif INTEGER NOT NULL DEFAULT 1,
      tmt_mulai TEXT DEFAULT '',
      tanggal_selesai TEXT DEFAULT '',
      catatan TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_ustadz_nig ON ustadz(jenjang_id, nomor_induk_guru);
    CREATE INDEX IF NOT EXISTS idx_ustadz_riwayat_ustadz ON ustadz_riwayat_penugasan(ustadz_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_ustadz_riwayat_orang ON ustadz_riwayat_penugasan(orang_id, jenjang_id);
  `);

  const kelasCols = new Set(
    (db.prepare('PRAGMA table_info(santri_kelas)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const kelasMigrations: Array<[string, string]> = [
    ['kurikulum', "TEXT DEFAULT 'Kurikulum Merdeka'"],
    ['alias', "TEXT DEFAULT ''"],
    ['aktif', 'INTEGER NOT NULL DEFAULT 1'],
  ];
  for (const [col, def] of kelasMigrations) {
    if (!kelasCols.has(col)) {
      db.exec(`ALTER TABLE santri_kelas ADD COLUMN ${col} ${def}`);
    }
  }

  const siswaCols = new Set(
    (db.prepare('PRAGMA table_info(siswa)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const siswaMigrations: Array<[string, string]> = [
    ['kebutuhan_khusus', "TEXT DEFAULT 'Tidak Ada'"],
    ['disabilitas', "TEXT DEFAULT 'Tidak Ada'"],
    ['nomor_kip_pip', "TEXT DEFAULT ''"],
  ];
  for (const [col, def] of siswaMigrations) {
    if (!siswaCols.has(col)) {
      db.exec(`ALTER TABLE siswa ADD COLUMN ${col} ${def}`);
    }
  }
}

export function syncKelasStudentCounts(db: Database.Database, kelasId: number | null | undefined) {
  if (!kelasId || !Number.isFinite(kelasId)) return;
  const stats = db
    .prepare(
      `SELECT
         COUNT(*) as total_rows,
         SUM(CASE WHEN status = 'AKTIF' AND jenis_kelamin = 'L' THEN 1 ELSE 0 END) as putra,
         SUM(CASE WHEN status = 'AKTIF' AND jenis_kelamin = 'P' THEN 1 ELSE 0 END) as putri
       FROM siswa WHERE kelas_id = ?`
    )
    .get(kelasId) as { total_rows: number; putra: number | null; putri: number | null } | undefined;
  if (stats && stats.total_rows > 0) {
    db.prepare('UPDATE santri_kelas SET jumlah_putra = ?, jumlah_putri = ? WHERE id = ?').run(
      Number(stats.putra || 0),
      Number(stats.putri || 0),
      kelasId
    );
  }
}

function seedDapodikEmisSampleIfEmpty(db: Database.Database) {
  // Backfill realistic curriculum & alias on existing santri_kelas only when empty/generic
  db.exec(`
    UPDATE santri_kelas
    SET kurikulum = CASE
      WHEN jenjang_id IN (1, 2) THEN 'Kurikulum Diniyah / Salafiyah'
      WHEN jenjang_id = 3 THEN 'Kurikulum Kesetaraan (PKBM Paket A/B/C)'
      ELSE 'Kurikulum Merdeka'
    END
    WHERE COALESCE(kurikulum, '') = '';
    UPDATE santri_kelas SET alias = nama_kelas WHERE COALESCE(alias, '') = '';
  `);

  // Backfill Dapodik/EMIS identity hints on seeded ustadz when blank
  db.exec(`
    UPDATE ustadz
    SET jenis_kelamin = CASE WHEN LOWER(nama) LIKE '%ustadzah%' OR LOWER(nama) LIKE '%siti%' OR LOWER(nama) LIKE '%nurul%' OR LOWER(nama) LIKE '%fatimatuz%' OR LOWER(nama) LIKE '%dewi%' OR LOWER(nama) LIKE '%rina%' THEN 'P' ELSE 'L' END,
        pendidikan_terakhir = CASE WHEN LOWER(nama) LIKE '%m.pd%' THEN 'S-2 Pendidikan Islam' WHEN LOWER(nama) LIKE '%s.%' OR LOWER(nama) LIKE '%drs%' THEN 'S-1' ELSE 'Pondok Pesantren / Ma’had Aly' END,
        kabupaten = CASE WHEN COALESCE(kabupaten, '') = '' THEN 'Probolinggo' ELSE kabupaten END,
        kecamatan = CASE WHEN COALESCE(kecamatan, '') = '' THEN 'Banyuanyar' ELSE kecamatan END,
        desa = CASE WHEN COALESCE(desa, '') = '' THEN 'Banyuanyar' ELSE desa END,
        tmt_pengangkatan = CASE WHEN COALESCE(tmt_pengangkatan, '') = '' THEN '2026-07-01' ELSE tmt_pengangkatan END,
        mapel_diampu = CASE WHEN COALESCE(mapel_diampu, '') = '' THEN jabatan ELSE mapel_diampu END
    WHERE COALESCE(mapel_diampu, '') = '';
  `);

  // Seed Mata Pelajaran catalog per jenjang in 2026 if that jenjang has none
  const jenjangRows = db.prepare('SELECT id, kode FROM jenjang').all() as Array<{ id: number; kode: string }>;
  const insM = db.prepare(
    `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu, aktif)
     VALUES (?, 2026, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  db.transaction(() => {
    for (const j of jenjangRows) {
      const existingM = (db.prepare('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = 2026').get(j.id) as { c: number }).c;
      if (existingM > 0) continue;
      const kur =
        j.kode === 'PKBM'
          ? 'Kurikulum Kesetaraan (PKBM Paket A/B/C)'
          : j.kode === 'ULA' || j.kode === 'WST'
            ? 'Kurikulum Diniyah / Salafiyah'
            : 'Kurikulum Merdeka';
      const items = KURIKULUM_MAPEL_CATALOG[kur] || [];
      const gRows = db.prepare('SELECT nama FROM ustadz WHERE jenjang_id = ? AND tahun = 2026 ORDER BY id ASC').all(j.id) as Array<{ nama: string }>;
      items.forEach((it, idx) => {
        const guru = gRows.length > 0 ? gRows[idx % gRows.length].nama : '';
        insM.run(j.id, kur, it.kode_mapel, it.nama_mapel, it.kelompok, it.kkm, it.jam_per_minggu, guru);
      });
    }
  })();

  // Seed individual siswa rows per jenjang matching 2026 santri_kelas counts when that jenjang has 0 siswa
  const putraFirst = ['Ahmad', 'Muhammad', 'M.', 'Abdul', 'Fajar', 'Rizki', 'Ilham', 'Hasan', 'Husain', 'Zainal', 'Salman', 'Bagus', 'Farhan', 'Hafizh', 'Naufal', 'Dani', 'Syaiful', 'Lukman', 'Wahyu', 'Budi'];
  const putriFirst = ['Siti', 'Nur', 'Aisyah', 'Fatimah', 'Dewi', 'Putri', 'Nadia', 'Zahra', 'Lailatul', 'Khusnul', 'Aminah', 'Rahma', 'Safira', 'Aulia', 'Hidayatul', 'Rina', 'Maya', 'Wulan', 'Nabila', 'Khumairoh'];
  const lastNames = ['Fauzi', 'Hidayat', 'Mubarok', 'Maulana', 'Ramadhan', 'Hakim', 'Pratama', 'Saputra', 'Wijaya', 'Lestari', 'Maghfiroh', 'Khasanah', 'Azizah', 'Rohmah', 'Santoso', 'Nugroho', 'Syahputra', 'Anshori', 'Firmansyah', 'Mustofa'];
  const jobs = ['Petani', 'Wiraswasta', 'Pedagang', 'Buruh Tani', 'Karyawan Swasta', 'Guru Honorer', 'Sopir', 'Penjahit'];
  const desas = ['Banyuanyar', 'Klenang Kidul', 'Klenang Lor', 'Liprak Wetan', 'Tarokan', 'Gading Wetan'];

  const insSw = db.prepare(
    `INSERT INTO siswa (
      jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
      agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
      nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali, status
    ) VALUES (?, 2026, ?, ?, ?, ?, ?, ?, ?, 'Probolinggo', ?, 'Islam', ?, ?, ?, ?, ?, ?, 'Banyuanyar', 'Probolinggo', '67275', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF')`
  );

  let seq = 1 + (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM siswa').get() as { m: number }).m;
  for (const j of jenjangRows) {
    const existingSw = (db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = 2026').get(j.id) as { c: number }).c;
    if (existingSw > 0) continue;

    const kelas2026 = db
      .prepare('SELECT id, jenjang_id, tahun, tingkat, nama_kelas, jumlah_putra, jumlah_putri FROM santri_kelas WHERE jenjang_id = ? AND tahun = 2026 ORDER BY id ASC')
      .all(j.id) as Array<{ id: number; jenjang_id: number; tahun: number; tingkat: string; nama_kelas: string; jumlah_putra: number; jumlah_putri: number }>;
    if (kelas2026.length === 0) continue;

    db.transaction(() => {
      for (const kl of kelas2026) {
        const baseBirthYear = kl.jenjang_id === 1 ? 2015 : kl.jenjang_id === 2 ? 2012 : j.kode === 'MTS' ? 2012 : 2009;
        const makeStudent = (jk: 'L' | 'P', idxInGender: number) => {
          const fn = jk === 'L' ? putraFirst[(seq + idxInGender) % putraFirst.length] : putriFirst[(seq + idxInGender) % putriFirst.length];
          const ln = lastNames[(seq * 3 + idxInGender) % lastNames.length];
          const mid = jk === 'L' ? putraFirst[(seq + 5) % putraFirst.length] : putriFirst[(seq + 7) % putriFirst.length];
          const nama = `${fn} ${mid === fn ? 'Nur' : mid} ${ln}`;
          const nis = `26${kl.jenjang_id}${String(seq).padStart(4, '0')}`;
          const nisn = `0${String(baseBirthYear).slice(-2)}${String(1000000 + seq).slice(-7)}`;
          const nik = `351314${String(10 + (seq % 18)).padStart(2, '0')}0${1 + (seq % 9)}${String(baseBirthYear).slice(-2)}00${String(seq % 99).padStart(2, '0')}`;
          const noKk = `3513141205${String(10 + (seq % 15)).padStart(2, '0')}${String(1000 + seq).slice(-4)}`;
          const tglLahir = `${baseBirthYear + (seq % 3)}-${String(1 + (seq % 12)).padStart(2, '0')}-${String(1 + (seq % 28)).padStart(2, '0')}`;
          const desa = desas[seq % desas.length];
          const ayah = `${putraFirst[(seq + 2) % putraFirst.length]} ${ln}`;
          const ibu = `${putriFirst[(seq + 4) % putriFirst.length]} ${lastNames[(seq + 6) % lastNames.length]}`;
          const nikAyah = `35131411027800${String(seq % 90 + 10)}`;
          const nikIbu = `35131451068200${String(seq % 90 + 10)}`;
          const hp = `085234${String(100000 + seq * 13).slice(-6)}`;
          insSw.run(
            kl.jenjang_id,
            kl.id,
            nis,
            nisn,
            nik,
            noKk,
            nama,
            jk,
            tglLahir,
            1 + (seq % 3),
            2 + (seq % 3),
            `Dusun Krajan RT 0${1 + (seq % 4)} / RW 0${1 + (seq % 2)}`,
            `00${1 + (seq % 4)}/00${1 + (seq % 2)}`,
            'Krajan',
            desa,
            hp,
            ayah,
            nikAyah,
            jobs[seq % jobs.length],
            ibu,
            nikIbu,
            'Ibu Rumah Tangga',
            ayah,
            hp
          );
          seq++;
        };

        for (let i = 0; i < Number(kl.jumlah_putra || 0); i++) makeStudent('L', i);
        for (let i = 0; i < Number(kl.jumlah_putri || 0); i++) makeStudent('P', i);
      }
    })();
  }
}

function ensureMultiLembagaSchemaAndSeed(db: Database.Database) {
  // 1. Ensure pengguna supports SUPER_ADMIN_YAYASAN + jenjang_id + allowed_jenjang_ids
  const userCols = new Set(
    (db.prepare('PRAGMA table_info(pengguna)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const tableDefRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='pengguna'")
    .get() as { sql: string } | undefined;
  const hasSuperRoleConstraint = String(tableDefRow?.sql || '').includes('SUPER_ADMIN_YAYASAN');

  if (!hasSuperRoleConstraint || !userCols.has('jenjang_id') || !userCols.has('allowed_jenjang_ids')) {
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        const selectJenjangExpr = userCols.has('jenjang_id')
          ? 'jenjang_id'
          : "CASE WHEN role = 'SUPER_ADMIN_YAYASAN' THEN NULL ELSE 1 END";
        const selectAllowedExpr = userCols.has('allowed_jenjang_ids')
          ? "COALESCE(allowed_jenjang_ids, '[]')"
          : "'[]'";
        db.exec(`
          CREATE TABLE pengguna_ml_new (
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
          INSERT INTO pengguna_ml_new (id, nama, username, password_hash, role, jenjang_id, allowed_jenjang_ids, status, created_at)
          SELECT id, nama, username, password_hash, role, ${selectJenjangExpr}, ${selectAllowedExpr}, status, created_at FROM pengguna;
          DROP TABLE pengguna;
          ALTER TABLE pengguna_ml_new RENAME TO pengguna;
        `);
      })();
      db.prepare('PRAGMA foreign_key_check').all();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Ensure legacy non-yayasan accounts without jenjang_id default to jenjang_id = 1
  db.prepare(
    "UPDATE pengguna SET jenjang_id = 1 WHERE role != 'SUPER_ADMIN_YAYASAN' AND jenjang_id IS NULL"
  ).run();

  const refreshedUserCols = new Set(
    (db.prepare('PRAGMA table_info(pengguna)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!refreshedUserCols.has('token_version')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1');
  }
  if (!refreshedUserCols.has('must_change_password')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  }
  if (!refreshedUserCols.has('password_changed_at')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN password_changed_at TEXT');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      revoked_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens(expires_at);

    CREATE TABLE IF NOT EXISTS print_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
      tahun INTEGER NOT NULL DEFAULT 2026,
      tahap TEXT NOT NULL DEFAULT 'TAHUNAN',
      jenis_laporan TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'PDF',
      nama_file TEXT DEFAULT '',
      dicetak_oleh INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      dicetak_oleh_nama TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_print_log_unit_year ON print_log(jenjang_id, tahun, created_at);
  `);

  const trxCols = new Set(
    (db.prepare('PRAGMA table_info(transaksi)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!trxCols.has('honor_penerima_json')) {
    db.exec("ALTER TABLE transaksi ADD COLUMN honor_penerima_json TEXT DEFAULT '[]'");
  }

  const lkDefRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='lampiran_kegiatan'")
    .get() as { sql?: string } | undefined;
  const lkSql = String(lkDefRow?.sql || '');
  if (lkSql && (!lkSql.includes("'UNDANGAN'") || !lkSql.includes("'PAKET_RAPAT'"))) {
    const lkCols = new Set(
      (db.prepare('PRAGMA table_info(lampiran_kegiatan)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const jExpr = lkCols.has('jenjang_id') ? 'COALESCE(jenjang_id, 1)' : '1';
    const tExpr = lkCols.has('tahun') ? 'COALESCE(tahun, 2026)' : '2026';
    const dExpr = lkCols.has('detail_json') ? "COALESCE(detail_json, '')" : "''";
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE lampiran_kegiatan_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jenjang_id INTEGER NOT NULL DEFAULT 1 REFERENCES jenjang(id),
            tahun INTEGER NOT NULL DEFAULT 2026,
            jenis TEXT NOT NULL CHECK(jenis IN ('UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR', 'SURAT_TUGAS', 'BERITA_ACARA', 'PAKET_RAPAT')),
            nomor_dokumen TEXT DEFAULT '',
            judul TEXT NOT NULL,
            tanggal TEXT NOT NULL,
            waktu TEXT DEFAULT '',
            tempat TEXT DEFAULT '',
            agenda_uraian TEXT DEFAULT '',
            peserta_json TEXT DEFAULT '[]',
            detail_json TEXT DEFAULT '',
            transaksi_id INTEGER REFERENCES transaksi(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
          );
          INSERT INTO lampiran_kegiatan_new (id, jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, detail_json, transaksi_id, created_at)
          SELECT id, ${jExpr}, ${tExpr}, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, ${dExpr}, transaksi_id, created_at
          FROM lampiran_kegiatan;
          DROP TABLE lampiran_kegiatan;
          ALTER TABLE lampiran_kegiatan_new RENAME TO lampiran_kegiatan;
        `);
      })();
      const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
      if (fkViolations.length > 0) {
        throw new Error(`Foreign key violation after lampiran_kegiatan migration: ${JSON.stringify(fkViolations[0])}`);
      }
    } finally {
      db.pragma('foreign_keys = ON');
    }
  } else if (lkSql) {
    const lkCols = new Set(
      (db.prepare('PRAGMA table_info(lampiran_kegiatan)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!lkCols.has('detail_json')) {
      db.exec("ALTER TABLE lampiran_kegiatan ADD COLUMN detail_json TEXT DEFAULT ''");
    }
  }

  // 2. Ensure global operational tables have jenjang_id isolation columns
  const rekananCols = new Set(
    (db.prepare('PRAGMA table_info(rekanan)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!rekananCols.has('jenjang_id')) {
    db.exec('ALTER TABLE rekanan ADD COLUMN jenjang_id INTEGER NOT NULL DEFAULT 1');
  }

  const auditCols = new Set(
    (db.prepare('PRAGMA table_info(audit_log)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!auditCols.has('jenjang_id')) {
    db.exec('ALTER TABLE audit_log ADD COLUMN jenjang_id INTEGER');
  }

  const backupCols = new Set(
    (db.prepare('PRAGMA table_info(backup_log)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!backupCols.has('jenjang_id')) {
    db.exec('ALTER TABLE backup_log ADD COLUMN jenjang_id INTEGER');
  }
  if (!backupCols.has('created_by')) {
    db.exec('ALTER TABLE backup_log ADD COLUMN created_by INTEGER');
  }

  // Ensure helpful multi-tenant indexes exist
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_transaksi_jenjang_tahun ON transaksi(jenjang_id, tahun, status);
    CREATE INDEX IF NOT EXISTS idx_alokasi_jenjang_tahun ON alokasi_anggaran(jenjang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_pencairan_jenjang_tahun ON pencairan_dana(jenjang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_pagu_jenjang_tahun ON pagu_anggaran(jenjang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_rekanan_jenjang ON rekanan(jenjang_id);
    CREATE INDEX IF NOT EXISTS idx_audit_jenjang ON audit_log(jenjang_id, waktu);
    CREATE INDEX IF NOT EXISTS idx_pengguna_jenjang ON pengguna(jenjang_id, role);
  `);

  // 3. Seed Super Admin Yayasan & per-lembaga user accounts for all 7 active units
  const getJid = (kode: string): number | null => {
    const r = db.prepare('SELECT id FROM jenjang WHERE kode = ?').get(kode) as { id: number } | undefined;
    return r?.id ?? null;
  };
  const wstId = getJid('WST');
  const pkbmId = getJid('PKBM');
  const mtsId = getJid('MTS');
  const maId = getJid('MA');
  const smkId = getJid('SMK');
  const ponpesId = getJid('PONPES');

  const insUser = db.prepare(`
    INSERT OR IGNORE INTO pengguna (nama, username, password_hash, role, jenjang_id, allowed_jenjang_ids, status)
    VALUES (?, ?, ?, ?, ?, '[]', 'AKTIF')
  `);
  const hasSuperAdmin = db
    .prepare("SELECT id FROM pengguna WHERE role = 'SUPER_ADMIN_YAYASAN' LIMIT 1")
    .get();
  if (!hasSuperAdmin) {
    insUser.run('Super Admin Yayasan', 'yayasan', bcrypt.hashSync('yayasan2026', 10), 'SUPER_ADMIN_YAYASAN', null);
  }

  const instAccountSeeds: Array<[string, string, string, string, number | null, string[]]> = [
    ['Admin MDT Wustha', 'admin_wst', 'lembaga2026', 'ADMIN', wstId, []],
    ['Bendahara MDT Wustha', 'bendahara_wst', 'lembaga2026', 'BENDAHARA', wstId, []],
    ['Kepala MDT Wustha', 'kepala_wst', 'lembaga2026', 'KEPALA_MADRASAH', wstId, []],
    ['Admin PKBM', 'admin_pkbm', 'lembaga2026', 'ADMIN', pkbmId, []],
    ['Bendahara PKBM', 'bendahara_pkbm', 'lembaga2026', 'BENDAHARA', pkbmId, []],
    ['Ketua PKBM', 'kepala_pkbm', 'lembaga2026', 'KEPALA_MADRASAH', pkbmId, []],
    ['Admin MTs Miftahul Huda', 'admin_mts', 'lembaga2026', 'ADMIN', mtsId, ['Admin MTs Miftahul Ulum']],
    ['Bendahara MTs Miftahul Huda', 'bendahara_mts', 'lembaga2026', 'BENDAHARA', mtsId, ['Bendahara MTs Miftahul Ulum']],
    ['Kepala MTs Miftahul Huda', 'kepala_mts', 'lembaga2026', 'KEPALA_MADRASAH', mtsId, ['Kepala MTs Miftahul Ulum']],
    ['Admin MA Unggulan', 'admin_ma', 'lembaga2026', 'ADMIN', maId, ['Admin MA Miftahul Ulum']],
    ['Bendahara MA Unggulan', 'bendahara_ma', 'lembaga2026', 'BENDAHARA', maId, ['Bendahara MA Miftahul Ulum']],
    ['Kepala MA Unggulan', 'kepala_ma', 'lembaga2026', 'KEPALA_MADRASAH', maId, ['Kepala MA Miftahul Ulum']],
    ['Admin SMK Bhakti', 'admin_smk', 'lembaga2026', 'ADMIN', smkId, ['Admin SMK Miftahul Ulum']],
    ['Bendahara SMK Bhakti', 'bendahara_smk', 'lembaga2026', 'BENDAHARA', smkId, ['Bendahara SMK Miftahul Ulum']],
    ['Kepala SMK Bhakti', 'kepala_smk', 'lembaga2026', 'KEPALA_MADRASAH', smkId, ['Kepala SMK Miftahul Ulum']],
    ['Admin Pondok Pesantren', 'admin_ponpes', 'lembaga2026', 'ADMIN', ponpesId, []],
    ['Bendahara Pondok Pesantren', 'bendahara_ponpes', 'lembaga2026', 'BENDAHARA', ponpesId, []],
    ['Pimpinan Pondok Pesantren', 'kepala_ponpes', 'lembaga2026', 'KEPALA_MADRASAH', ponpesId, []],
  ];
  for (const [nama, uname, pass, role, jId, legacyNames] of instAccountSeeds) {
    if (!jId) continue;
    const exists = db.prepare('SELECT id, nama FROM pengguna WHERE username = ?').get(uname) as
      | { id: number; nama: string }
      | undefined;
    if (!exists) {
      insUser.run(nama, uname, bcrypt.hashSync(pass, 10), role, jId);
    } else if (legacyNames.includes(exists.nama)) {
      db.prepare('UPDATE pengguna SET nama = ? WHERE id = ?').run(nama, exists.id);
    }
  }

  // 4. Starter rekanan hanya jika SPJ_SEED_SAMPLE_DATA=true agar unit baru di produksi tidak tercemari data contoh
  if (process.env.SPJ_SEED_SAMPLE_DATA === 'true') {
    const activeJenjangs = db
      .prepare('SELECT id, kode, nama_singkat FROM jenjang WHERE aktif = 1 ORDER BY id ASC')
      .all() as Array<{ id: number; kode: string; nama_singkat: string }>;
    const insRek = db.prepare(`
      INSERT INTO rekanan (jenjang_id, nama_toko, alamat, telepon, npwp, nama_pemilik, nama_bank, no_rekening, kategori_usaha, aktif)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    for (const j of activeJenjangs) {
      const cnt = (db.prepare('SELECT COUNT(*) as c FROM rekanan WHERE jenjang_id = ?').get(j.id) as { c: number }).c;
      if (cnt === 0) {
        insRek.run(
          j.id,
          `Toko Sumber Ilmu (${j.nama_singkat})`,
          'Jl. Raya Banyuanyar No. 18 Probolinggo',
          '085234112233',
          '35.123.456.7-625.000',
          'H. Abdurrahman',
          'Bank Jatim',
          `014700${j.id}01`,
          'ATK & Perlengkapan Sekolah'
        );
        insRek.run(
          j.id,
          `CV Pustaka Nusantara (${j.nama_singkat})`,
          'Jl. KH. Wachid Hasyim No. 22 Pasuruan',
          '085234998877',
          '44.887.123.4-625.000',
          'Ahmad Muzakki',
          'BRI',
          `00920100${j.id}02`,
          'Buku Pelajaran & Modul'
        );
      }
    }
  }
}

function ensureChildTableJenjangIsolation(db: Database.Database) {
  const childTables = [
    'detail_transaksi',
    'kwitansi',
    'nota',
    'pajak',
    'dokumen_pendukung',
    'persetujuan',
  ];
  for (const tbl of childTables) {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!cols.has('jenjang_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN jenjang_id INTEGER NOT NULL DEFAULT 1`);
    }
    // Backfill & keep jenjang_id synchronized with parent transaksi
    db.exec(`
      UPDATE ${tbl}
      SET jenjang_id = COALESCE((SELECT t.jenjang_id FROM transaksi t WHERE t.id = ${tbl}.transaksi_id), jenjang_id)
      WHERE EXISTS (SELECT 1 FROM transaksi t WHERE t.id = ${tbl}.transaksi_id AND t.jenjang_id != ${tbl}.jenjang_id);
      CREATE INDEX IF NOT EXISTS idx_${tbl}_jenjang ON ${tbl}(jenjang_id);
    `);
  }
}

function ensureCentralPeopleRegistrySchema(db: Database.Database) {
  db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_orang_nik ON orang_induk(nik);
    CREATE INDEX IF NOT EXISTS idx_orang_nisn ON orang_induk(nisn);
    CREATE INDEX IF NOT EXISTS idx_orang_nuptk ON orang_induk(nuptk);
    CREATE INDEX IF NOT EXISTS idx_orang_peran_jenjang ON orang_peran_unit(jenjang_id, peran_kategori, status_keanggotaan);
  `);

  for (const tbl of ['ustadz', 'siswa']) {
    const cols = new Set(
      (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!cols.has('orang_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${tbl}_orang ON ${tbl}(orang_id)`);
  }

  // Additive fields for Pondok Pesantren kamar leader & Santri Mutakharrijin
  try {
    const siswaCols = new Set(
      (db.prepare('PRAGMA table_info(siswa)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!siswaCols.has('kategori_santri')) {
      db.exec("ALTER TABLE siswa ADD COLUMN kategori_santri TEXT NOT NULL DEFAULT 'REGULER'");
    }
  } catch {
    // ignore if table not ready
  }
  try {
    const peranCols = new Set(
      (db.prepare('PRAGMA table_info(orang_peran_unit)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!peranCols.has('sub_peran')) {
      db.exec("ALTER TABLE orang_peran_unit ADD COLUMN sub_peran TEXT DEFAULT ''");
    }
  } catch {
    // ignore if table not ready
  }
  try {
    const kelasCols = new Set(
      (db.prepare('PRAGMA table_info(santri_kelas)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!kelasCols.has('ketua_kamar_siswa_id')) {
      db.exec('ALTER TABLE santri_kelas ADD COLUMN ketua_kamar_siswa_id INTEGER REFERENCES siswa(id) ON DELETE SET NULL');
    }
    if (!kelasCols.has('ketua_kamar_nama')) {
      db.exec("ALTER TABLE santri_kelas ADD COLUMN ketua_kamar_nama TEXT DEFAULT ''");
    }
  } catch {
    // ignore if table not ready
  }

  // Defensive partial UNIQUE indexes to guard against duplicate NIK/NISN within same unit & year
  const safeUniqueIndexes = [
    {
      name: 'idx_uniq_ustadz_unit_tahun_nik',
      checkSql: `SELECT jenjang_id, tahun, nik, COUNT(*) AS c FROM ustadz WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10 GROUP BY jenjang_id, tahun, nik HAVING c > 1 LIMIT 1`,
      createSql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_uniq_ustadz_unit_tahun_nik ON ustadz(jenjang_id, tahun, nik) WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10`,
    },
    {
      name: 'idx_uniq_siswa_unit_tahun_nik',
      checkSql: `SELECT jenjang_id, tahun, nik, COUNT(*) AS c FROM siswa WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10 GROUP BY jenjang_id, tahun, nik HAVING c > 1 LIMIT 1`,
      createSql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_uniq_siswa_unit_tahun_nik ON siswa(jenjang_id, tahun, nik) WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10`,
    },
    {
      name: 'idx_uniq_siswa_unit_tahun_nisn',
      checkSql: `SELECT jenjang_id, tahun, nisn, COUNT(*) AS c FROM siswa WHERE LENGTH(TRIM(COALESCE(nisn, ''))) >= 8 GROUP BY jenjang_id, tahun, nisn HAVING c > 1 LIMIT 1`,
      createSql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_uniq_siswa_unit_tahun_nisn ON siswa(jenjang_id, tahun, nisn) WHERE LENGTH(TRIM(COALESCE(nisn, ''))) >= 8`,
    },
    {
      name: 'idx_uniq_orang_induk_nik',
      checkSql: `SELECT TRIM(nik) AS n, COUNT(*) AS c FROM orang_induk WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10 GROUP BY TRIM(nik) HAVING c > 1 LIMIT 1`,
      createSql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_uniq_orang_induk_nik ON orang_induk(TRIM(nik)) WHERE LENGTH(TRIM(COALESCE(nik, ''))) >= 10`,
    },
  ];
  for (const idx of safeUniqueIndexes) {
    try {
      const conflict = db.prepare(idx.checkSql).get();
      if (!conflict) {
        db.exec(idx.createSql);
      }
    } catch {
      // Skip if legacy data prevents creating unique index
    }
  }

  const orangCount = (db.prepare('SELECT COUNT(*) as c FROM orang_induk').get() as { c: number }).c;
  if (orangCount === 0) {
    syncCentralPeopleRegistry(db);
  }
  backfillUstadzNigAndRiwayat(db);
}

export function createNigAllocator(db: Database.Database, jenjangId: number, tahun: number) {
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const existing = (
    db
      .prepare("SELECT nomor_induk_guru FROM ustadz WHERE COALESCE(nomor_induk_guru, '') != ''")
      .all() as Array<{ nomor_induk_guru: string }>
  ).map((r) => r.nomor_induk_guru);
  return createNigAllocatorFromExisting(existing, jRow?.kode || `J${jenjangId}`, tahun);
}

export function recordUstadzRiwayat(
  db: Database.Database,
  ustadzId: number,
  catatan = 'Pembaruan data penugasan & honorarium'
) {
  const u = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(ustadzId) as any;
  if (!u) return;
  db.prepare(
    `INSERT INTO ustadz_riwayat_penugasan (
       orang_id, ustadz_id, jenjang_id, tahun, jabatan, tugas_tambahan, mapel_diampu,
       status_kepegawaian, honor_bulanan, status_aktif, tmt_mulai, catatan
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    u.orang_id ?? null,
    u.id,
    u.jenjang_id,
    Number(u.tahun || 2026),
    String(u.jabatan || ''),
    String(u.tugas_tambahan || ''),
    String(u.mapel_diampu || ''),
    String(u.status_kepegawaian || 'GTY / Honor Yayasan'),
    Number(u.honor_bulanan || 0),
    Number(u.aktif ?? 1) ? 1 : 0,
    String(u.tmt_pengangkatan || ''),
    catatan
  );
}

export function backfillUstadzNigAndRiwayat(db: Database.Database) {
  const missingNig = db
    .prepare("SELECT id, jenjang_id, tahun FROM ustadz WHERE COALESCE(nomor_induk_guru, '') = '' ORDER BY jenjang_id ASC, tahun ASC, id ASC")
    .all() as Array<{ id: number; jenjang_id: number; tahun: number }>;
  if (missingNig.length > 0) {
    const cache = new Map<string, ReturnType<typeof createNigAllocator>>();
    const upd = db.prepare('UPDATE ustadz SET nomor_induk_guru = ? WHERE id = ?');
    db.transaction(() => {
      for (const row of missingNig) {
        const key = `${row.jenjang_id}_${row.tahun}`;
        let alloc = cache.get(key);
        if (!alloc) {
          alloc = createNigAllocator(db, row.jenjang_id, row.tahun);
          cache.set(key, alloc);
        }
        upd.run(alloc.next(), row.id);
      }
    })();
  }

  const missingHistory = db
    .prepare(
      `SELECT u.id FROM ustadz u
       WHERE NOT EXISTS (SELECT 1 FROM ustadz_riwayat_penugasan r WHERE r.ustadz_id = u.id)
       ORDER BY u.id ASC`
    )
    .all() as Array<{ id: number }>;
  if (missingHistory.length > 0) {
    db.transaction(() => {
      for (const row of missingHistory) {
        recordUstadzRiwayat(db, row.id, 'Penugasan awal tersinkronisasi');
      }
    })();
  }
}

export function upsertCentralPersonForUnit(
  db: Database.Database,
  input: {
    existingOrangId?: number | null;
    jenjangId: number;
    peranKategori: 'SANTRI' | 'SISWA' | 'USTADZ_GURU' | 'PEGAWAI' | 'PENGURUS';
    nama: string;
    nik?: string;
    nisn?: string;
    nuptk?: string;
    jenisKelamin?: string;
    tempatLahir?: string;
    tanggalLahir?: string;
    noHp?: string;
    email?: string;
    alamat?: string;
    fotoPath?: string;
    jabatanAtauKelas?: string;
    nomorIndukUnit?: string;
    ustadzId?: number | null;
    siswaId?: number | null;
    tahunMulai?: number;
    statusKeanggotaan?: 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF';
  }
): number {
  const cleanName = String(input.nama || '').trim();
  const cleanNik = isNonEmptyIdentity(input.nik, 10) ? cleanIdentityCode(input.nik) : '';
  const cleanNisn = isNonEmptyIdentity(input.nisn, 8) ? cleanIdentityCode(input.nisn) : '';
  const cleanNuptk = isNonEmptyIdentity(input.nuptk, 12) ? cleanIdentityCode(input.nuptk) : '';
  const cleanTgl = normalizeDateInput(input.tanggalLahir || '').normalized;
  const jk = input.jenisKelamin === 'P' ? 'P' : 'L';
  const statusAnggota = input.statusKeanggotaan || 'AKTIF';

  const allPeople = db
    .prepare('SELECT id, kode_yayasan, nik, nisn, nuptk, nama_lengkap, jenis_kelamin, tanggal_lahir FROM orang_induk')
    .all() as Array<{
    id: number;
    kode_yayasan: string;
    nik: string;
    nisn: string;
    nuptk: string;
    nama_lengkap: string;
    jenis_kelamin: string;
    tanggal_lahir: string;
  }>;

  const matchOutcome = matchCentralPersonCandidate(
    {
      existingOrangId: input.existingOrangId,
      nama: cleanName,
      nik: cleanNik,
      nisn: cleanNisn,
      nuptk: cleanNuptk,
      tanggalLahir: cleanTgl,
      allowNameOnlyMatch: !cleanNik && !cleanNisn && !cleanNuptk,
    },
    allPeople
  );

  let found: { id: number } | undefined =
    matchOutcome.matchedId && !matchOutcome.conflict ? { id: matchOutcome.matchedId } : undefined;

  let orangId: number;
  if (found) {
    orangId = found.id;
    db.prepare(
      `UPDATE orang_induk SET
        nik = CASE WHEN COALESCE(nik, '') = '' AND ? != '' THEN ? ELSE nik END,
        nisn = CASE WHEN COALESCE(nisn, '') = '' AND ? != '' THEN ? ELSE nisn END,
        nuptk = CASE WHEN COALESCE(nuptk, '') = '' AND ? != '' THEN ? ELSE nuptk END,
        tempat_lahir = CASE WHEN COALESCE(tempat_lahir, '') = '' AND ? != '' THEN ? ELSE tempat_lahir END,
        tanggal_lahir = CASE WHEN COALESCE(tanggal_lahir, '') = '' AND ? != '' THEN ? ELSE tanggal_lahir END,
        no_hp = CASE WHEN COALESCE(no_hp, '') = '' AND ? != '' THEN ? ELSE no_hp END,
        email = CASE WHEN COALESCE(email, '') = '' AND ? != '' THEN ? ELSE email END,
        alamat = CASE WHEN COALESCE(alamat, '') = '' AND ? != '' THEN ? ELSE alamat END,
        foto_path = CASE WHEN COALESCE(foto_path, '') = '' AND ? != '' THEN ? ELSE foto_path END,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      cleanNik, cleanNik,
      cleanNisn, cleanNisn,
      cleanNuptk, cleanNuptk,
      String(input.tempatLahir || '').trim(), String(input.tempatLahir || '').trim(),
      cleanTgl, cleanTgl,
      String(input.noHp || '').trim(), String(input.noHp || '').trim(),
      String(input.email || '').trim(), String(input.email || '').trim(),
      String(input.alamat || '').trim(), String(input.alamat || '').trim(),
      String(input.fotoPath || '').trim(), String(input.fotoPath || '').trim(),
      orangId
    );
  } else {
    const nextSeq = ((db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM orang_induk').get() as { m: number }).m || 0) + 1;
    const kodeYayasan = `YYS-${String(nextSeq).padStart(5, '0')}`;
    const res = db
      .prepare(
        `INSERT INTO orang_induk (
          kode_yayasan, nik, nisn, nuptk, nama_lengkap, jenis_kelamin,
          tempat_lahir, tanggal_lahir, no_hp, email, alamat, foto_path, status_aktif
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        kodeYayasan,
        cleanNik,
        cleanNisn,
        cleanNuptk,
        cleanName,
        jk,
        String(input.tempatLahir || '').trim(),
        cleanTgl,
        String(input.noHp || '').trim(),
        String(input.email || '').trim(),
        String(input.alamat || '').trim(),
        String(input.fotoPath || '').trim()
      );
    orangId = Number(res.lastInsertRowid);
  }

  db.prepare(
    `INSERT INTO orang_peran_unit (
      orang_id, jenjang_id, peran_kategori, jabatan_atau_kelas, nomor_induk_unit,
      ustadz_id, siswa_id, tahun_mulai, status_keanggotaan
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(orang_id, jenjang_id, peran_kategori) DO UPDATE SET
      jabatan_atau_kelas = CASE WHEN excluded.jabatan_atau_kelas != '' THEN excluded.jabatan_atau_kelas ELSE orang_peran_unit.jabatan_atau_kelas END,
      nomor_induk_unit = CASE WHEN excluded.nomor_induk_unit != '' THEN excluded.nomor_induk_unit ELSE orang_peran_unit.nomor_induk_unit END,
      ustadz_id = COALESCE(excluded.ustadz_id, orang_peran_unit.ustadz_id),
      siswa_id = COALESCE(excluded.siswa_id, orang_peran_unit.siswa_id),
      status_keanggotaan = excluded.status_keanggotaan,
      updated_at = datetime('now', 'localtime')`
  ).run(
    orangId,
    input.jenjangId,
    input.peranKategori,
    String(input.jabatanAtauKelas || '').trim(),
    String(input.nomorIndukUnit || '').trim(),
    input.ustadzId ?? null,
    input.siswaId ?? null,
    input.tahunMulai || 2026,
    statusAnggota
  );

  return orangId;
}

export function syncCentralPeopleRegistry(db: Database.Database): {
  totalOrang: number;
  totalPeran: number;
  linkedUstadz: number;
  linkedSiswa: number;
} {
  let linkedUstadz = 0;
  let linkedSiswa = 0;
  const jenjangCodeMap = new Map<number, string>(
    (db.prepare('SELECT id, kode FROM jenjang').all() as Array<{ id: number; kode: string }>).map((j) => [j.id, j.kode.toUpperCase()])
  );

  db.transaction(() => {
    const ustadzRows = db.prepare('SELECT * FROM ustadz ORDER BY tahun ASC, id ASC').all() as any[];
    for (const u of ustadzRows) {
      const jabLow = String(u.jabatan || '').toLowerCase();
      const peran: 'PEGAWAI' | 'USTADZ_GURU' =
        /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(jabLow) &&
        !/guru|ustadz|tutor/.test(jabLow)
          ? 'PEGAWAI'
          : 'USTADZ_GURU';
      const oid = upsertCentralPersonForUnit(db, {
        existingOrangId: u.orang_id,
        jenjangId: Number(u.jenjang_id || 1),
        peranKategori: peran,
        nama: u.nama,
        nik: u.nik,
        nuptk: u.nuptk,
        jenisKelamin: u.jenis_kelamin,
        tempatLahir: u.tempat_lahir,
        tanggalLahir: u.tanggal_lahir,
        noHp: u.no_hp,
        email: u.email,
        alamat: u.alamat,
        fotoPath: u.foto_path,
        jabatanAtauKelas: u.jabatan,
        nomorIndukUnit: u.nuptk || u.nip || u.nik,
        ustadzId: u.id,
        tahunMulai: Number(u.tahun || 2026),
        statusKeanggotaan: u.aktif ? 'AKTIF' : 'NONAKTIF',
      });
      if (u.orang_id !== oid) {
        db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(oid, u.id);
      }
      linkedUstadz++;
    }

    const siswaRows = db
      .prepare(
        `SELECT s.*, k.nama_kelas
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         ORDER BY s.tahun ASC, s.id ASC`
      )
      .all() as any[];
    for (const s of siswaRows) {
      const jCode = jenjangCodeMap.get(Number(s.jenjang_id || 1)) || '';
      const peran: 'SANTRI' | 'SISWA' = ['ULA', 'WST', 'PONPES'].includes(jCode) ? 'SANTRI' : 'SISWA';
      const statusMap: Record<string, 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF'> = {
        AKTIF: 'AKTIF',
        LULUS: 'LULUS',
        PINDAH: 'PINDAH',
        NONAKTIF: 'NONAKTIF',
      };
      const oid = upsertCentralPersonForUnit(db, {
        existingOrangId: s.orang_id,
        jenjangId: Number(s.jenjang_id || 1),
        peranKategori: peran,
        nama: s.nama,
        nik: s.nik,
        nisn: s.nisn,
        jenisKelamin: s.jenis_kelamin,
        tempatLahir: s.tempat_lahir,
        tanggalLahir: s.tanggal_lahir,
        noHp: s.no_hp,
        alamat: [s.alamat, s.desa, s.kecamatan, s.kabupaten].filter(Boolean).join(', '),
        fotoPath: s.foto_path,
        jabatanAtauKelas: s.nama_kelas || 'Peserta Didik / Santri',
        nomorIndukUnit: s.nis || s.nisn,
        siswaId: s.id,
        tahunMulai: Number(s.tahun || 2026),
        statusKeanggotaan: statusMap[String(s.status || 'AKTIF')] || 'AKTIF',
      });
      if (s.orang_id !== oid) {
        db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(oid, s.id);
      }
      linkedSiswa++;
    }

    // Also correlate active Yayasan Pengurus into central people registry without duplicating existing individuals
    const hasPengurusTbl = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='yayasan_pengurus'")
      .get();
    if (hasPengurusTbl) {
      syncPengurusToCentralPeople(db);
    }
  })();

  const totalOrang = (db.prepare('SELECT COUNT(*) as c FROM orang_induk').get() as { c: number }).c;
  const totalPeran = (db.prepare('SELECT COUNT(*) as c FROM orang_peran_unit').get() as { c: number }).c;
  return { totalOrang, totalPeran, linkedUstadz, linkedSiswa };
}

export function syncPengurusToCentralPeople(db: Database.Database) {
  const pengurusRows = db
    .prepare('SELECT * FROM yayasan_pengurus ORDER BY urutan ASC, id ASC')
    .all() as any[];
  const anchorJenjang =
    (db.prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)
      ?.id || 1;
  for (const row of pengurusRows) {
    if (!row.nama || !String(row.nama).trim()) continue;
    const oid = upsertCentralPersonForUnit(db, {
      existingOrangId: row.orang_id,
      jenjangId: anchorJenjang,
      peranKategori: 'PENGURUS',
      nama: row.nama,
      nik: row.nik || '',
      noHp: row.no_hp || '',
      alamat: row.alamat || '',
      jabatanAtauKelas: row.jabatan || 'Pengurus Yayasan',
      nomorIndukUnit: row.nik || '',
      tahunMulai: 2026,
      statusKeanggotaan: row.aktif ? 'AKTIF' : 'NONAKTIF',
    });
    if (row.orang_id !== oid) {
      db.prepare('UPDATE yayasan_pengurus SET orang_id = ? WHERE id = ?').run(oid, row.id);
    }
  }
}

export function syncYayasanToUnitProfiles(db: Database.Database) {
  const yp = db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any;
  if (!yp) return;
  const ketuaRow = db
    .prepare(
      "SELECT nama FROM yayasan_pengurus WHERE aktif = 1 AND LOWER(jabatan) LIKE '%ketua pengurus%' ORDER BY urutan ASC, id ASC LIMIT 1"
    )
    .get() as { nama: string } | undefined;

  const namaKetua = (ketuaRow?.nama || yp.nama_ketua_yayasan || '').trim();
  if (namaKetua && namaKetua !== yp.nama_ketua_yayasan) {
    db.prepare('UPDATE yayasan_profil SET nama_ketua_yayasan = ? WHERE id = ?').run(namaKetua, yp.id);
  }

  const aktaStr = yp.no_akta_pendirian
    ? yp.tanggal_akta_pendirian && !String(yp.no_akta_pendirian).includes(yp.tanggal_akta_pendirian)
      ? `${yp.no_akta_pendirian} (${yp.tanggal_akta_pendirian})`
      : yp.no_akta_pendirian
    : '';
  const alamatFull =
    (yp.alamat_lengkap || '').trim() ||
    [yp.desa_kelurahan, yp.kecamatan, yp.kabupaten_kota, yp.provinsi, yp.kode_pos].filter(Boolean).join(', ');

  const desaStr = (yp.desa_kelurahan || '').trim();
  const kecStr = (yp.kecamatan || '').trim();
  const kabStr = (yp.kabupaten_kota || '').trim();
  const provStr = (yp.provinsi || '').trim();

  db.prepare(
    `UPDATE profil_madrasah SET
      alamat = CASE WHEN ? != '' THEN ? ELSE alamat END,
      desa = CASE WHEN ? != '' THEN ? ELSE desa END,
      kecamatan = CASE WHEN ? != '' THEN ? ELSE kecamatan END,
      kabupaten = CASE WHEN ? != '' THEN ? ELSE kabupaten END,
      provinsi = CASE WHEN ? != '' THEN ? ELSE provinsi END,
      nama_yayasan = ?,
      akta_notaris = ?,
      sk_kemenkumham = ?,
      alamat_yayasan = ?,
      telepon_yayasan = ?,
      nama_ketua_yayasan = ?,
      tempat_penetapan_sk = ?,
      kop_yayasan_path = CASE WHEN ? != '' THEN ? ELSE kop_yayasan_path END,
      updated_at = datetime('now', 'localtime')`
  ).run(
    alamatFull,
    alamatFull,
    desaStr,
    desaStr,
    kecStr,
    kecStr,
    kabStr,
    kabStr,
    provStr,
    provStr,
    yp.nama_lengkap || '',
    aktaStr,
    yp.no_sk_kemenkumham || '',
    alamatFull,
    yp.no_telepon_wa || '',
    namaKetua,
    yp.tempat_penetapan_sk || '',
    yp.kop_yayasan_path || '',
    yp.kop_yayasan_path || ''
  );
}

function ensureYayasanSchemaAndSeed(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS yayasan_profil (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nama_lengkap TEXT NOT NULL DEFAULT '',
      singkatan TEXT DEFAULT '',
      no_akta_pendirian TEXT DEFAULT '',
      tanggal_akta_pendirian TEXT DEFAULT '',
      nama_notaris TEXT DEFAULT '',
      no_sk_kemenkumham TEXT DEFAULT '',
      npwp_yayasan TEXT DEFAULT '',
      nib TEXT DEFAULT '',
      alamat_lengkap TEXT DEFAULT '',
      desa_kelurahan TEXT DEFAULT '',
      kecamatan TEXT DEFAULT '',
      kabupaten_kota TEXT DEFAULT '',
      provinsi TEXT DEFAULT '',
      kode_pos TEXT DEFAULT '',
      no_telepon_wa TEXT DEFAULT '',
      email_resmi TEXT DEFAULT '',
      website_medsos TEXT DEFAULT '',
      tempat_penetapan_sk TEXT DEFAULT '',
      nama_ketua_yayasan TEXT DEFAULT '',
      kop_yayasan_path TEXT DEFAULT '',
      logo_yayasan_path TEXT DEFAULT '',
      stempel_yayasan_path TEXT DEFAULT '',
      sejarah_pendirian TEXT DEFAULT '',
      latar_belakang TEXT DEFAULT '',
      visi TEXT DEFAULT '',
      misi TEXT DEFAULT '',
      tujuan TEXT DEFAULT '',
      struktur_organisasi TEXT DEFAULT '',
      bagan_struktur_path TEXT DEFAULT '',
      program_kerja_tahunan TEXT DEFAULT '',
      program_unggulan TEXT DEFAULT '',
      kerja_sama_instansi TEXT DEFAULT '',
      prestasi_yayasan TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS yayasan_pengurus (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      yayasan_id INTEGER NOT NULL DEFAULT 1 REFERENCES yayasan_profil(id) ON DELETE CASCADE,
      jabatan TEXT NOT NULL,
      urutan INTEGER NOT NULL DEFAULT 10,
      nama TEXT NOT NULL,
      nik TEXT DEFAULT '',
      alamat TEXT DEFAULT '',
      no_hp TEXT DEFAULT '',
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS yayasan_dokumen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      yayasan_id INTEGER NOT NULL DEFAULT 1 REFERENCES yayasan_profil(id) ON DELETE CASCADE,
      jenjang_id INTEGER REFERENCES jenjang(id) ON DELETE SET NULL,
      kategori_dokumen TEXT NOT NULL,
      judul_dokumen TEXT NOT NULL,
      nomor_dokumen TEXT DEFAULT '',
      tanggal_dokumen TEXT DEFAULT '',
      tanggal_berlaku_sampai TEXT DEFAULT '',
      nama_file TEXT NOT NULL DEFAULT '',
      lokasi_file TEXT NOT NULL DEFAULT '',
      ukuran_bytes INTEGER NOT NULL DEFAULT 0,
      keterangan TEXT DEFAULT '',
      uploaded_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_yayasan_pengurus_jabatan ON yayasan_pengurus(jabatan, aktif);
    CREATE INDEX IF NOT EXISTS idx_yayasan_dokumen_kat ON yayasan_dokumen(kategori_dokumen, jenjang_id);
  `);

  const ypCount = (db.prepare('SELECT COUNT(*) as c FROM yayasan_profil').get() as { c: number }).c;
  if (ypCount === 0) {
    const p1 = (db.prepare('SELECT * FROM profil_madrasah ORDER BY jenjang_id ASC, id ASC LIMIT 1').get() as any) || {};
    const kopAny = (
      db
        .prepare("SELECT kop_yayasan_path FROM profil_madrasah WHERE COALESCE(kop_yayasan_path, '') != '' ORDER BY jenjang_id ASC LIMIT 1")
        .get() as { kop_yayasan_path?: string } | undefined
    )?.kop_yayasan_path;

    const info = db
      .prepare(
        `INSERT INTO yayasan_profil (
          nama_lengkap, singkatan, no_akta_pendirian, tanggal_akta_pendirian, nama_notaris,
          no_sk_kemenkumham, npwp_yayasan, nib, alamat_lengkap, desa_kelurahan, kecamatan,
          kabupaten_kota, provinsi, kode_pos, no_telepon_wa, email_resmi, website_medsos,
          tempat_penetapan_sk, nama_ketua_yayasan, kop_yayasan_path, logo_yayasan_path, stempel_yayasan_path,
          sejarah_pendirian, latar_belakang, visi, misi, tujuan
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        p1.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”',
        'YPS BHAKTI',
        p1.akta_notaris || 'No. 4/2016',
        '',
        '',
        p1.sk_kemenkumham || 'AHU-0023927.AH.01.04.Tahun 2015',
        '',
        '',
        p1.alamat_yayasan || 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274',
        p1.desa || 'Suruhan Lor',
        p1.kecamatan || 'Bandung',
        p1.kabupaten || 'Tulungagung',
        p1.provinsi || 'Jawa Timur',
        '66274',
        p1.telepon_yayasan || '081334337330',
        '',
        '',
        p1.tempat_penetapan_sk || 'Bandung – Tulungagung',
        p1.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.',
        kopAny || p1.kop_yayasan_path || '',
        p1.logo_path || '',
        p1.stempel_path || '',
        '',
        '',
        '',
        '',
        ''
      );
    const yayasanId = Number(info.lastInsertRowid || 1);
    const pengurusCount = (db.prepare('SELECT COUNT(*) as c FROM yayasan_pengurus').get() as { c: number }).c;
    if (pengurusCount === 0 && (p1.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.')) {
      db.prepare(
        `INSERT INTO yayasan_pengurus (yayasan_id, jabatan, urutan, nama, nik, alamat, no_hp, aktif)
         VALUES (?, 'Ketua Pengurus', 3, ?, '', ?, ?, 1)`
      ).run(
        yayasanId,
        p1.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.',
        p1.alamat_yayasan || 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274',
        p1.telepon_yayasan || '081334337330'
      );
    }
    syncPengurusToCentralPeople(db);
  }
  syncYayasanToUnitProfiles(db);
}

function ensureAllUnitBaselines(db: Database.Database) {
  const unitDefaults: Array<{
    kode: string;
    namaMadrasah: string;
    legacyNamaMadrasah: string[];
    dinasTujuan: string;
    kurikulum: string;
  }> = [
    {
      kode: 'ULA',
      namaMadrasah: 'Madrasah Diniyah Ula Miftahul Ulum',
      legacyNamaMadrasah: [],
      dinasTujuan: 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
      kurikulum: 'Kurikulum Madrasah Diniyah (KMA / MDT)',
    },
    {
      kode: 'WST',
      namaMadrasah: 'Madrasah Diniyah Wustho Miftahul Ulum',
      legacyNamaMadrasah: [],
      dinasTujuan: 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
      kurikulum: 'Kurikulum Madrasah Diniyah (KMA / MDT)',
    },
    {
      kode: 'PKBM',
      namaMadrasah: 'PKBM Miftahul Ulum',
      legacyNamaMadrasah: [],
      dinasTujuan: 'Dinas Pendidikan Kabupaten Cq. Bidang PAUD & Pendidikan Nonformal (PNF)',
      kurikulum: 'Kurikulum Pendidikan Kesetaraan (Paket A / B / C)',
    },
    {
      kode: 'MTS',
      namaMadrasah: 'MTs Miftahul Huda',
      legacyNamaMadrasah: ['MTs Miftahul Ulum'],
      dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
      kurikulum: 'Kurikulum Merdeka',
    },
    {
      kode: 'MA',
      namaMadrasah: 'MA Unggulan',
      legacyNamaMadrasah: ['MA Miftahul Ulum'],
      dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
      kurikulum: 'Kurikulum Merdeka',
    },
    {
      kode: 'SMK',
      namaMadrasah: 'SMK Bhakti',
      legacyNamaMadrasah: ['SMK Miftahul Ulum'],
      dinasTujuan: 'Cabang Dinas Pendidikan Wilayah Probolinggo Prov. Jawa Timur',
      kurikulum: 'Kurikulum Merdeka',
    },
    {
      kode: 'PONPES',
      namaMadrasah: 'Pondok Pesantren',
      legacyNamaMadrasah: [],
      dinasTujuan: 'Kantor Kementerian Agama Cq. Seksi PD Pontren & Yayasan',
      kurikulum: 'Kurikulum Pondok Pesantren / Salafiyah',
    },
  ];

  const p1 = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = 1 LIMIT 1').get() as any) || {};
  for (const unit of unitDefaults) {
    const jRow = db.prepare('SELECT id FROM jenjang WHERE kode = ?').get(unit.kode) as { id: number } | undefined;
    if (!jRow) continue;
    const pRow = db
      .prepare('SELECT id, nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
      .get(jRow.id) as { id: number; nama_madrasah: string } | undefined;
    if (!pRow) {
      db.prepare(
        `INSERT INTO profil_madrasah (
          jenjang_id, nama_madrasah, alamat, desa, kecamatan, kabupaten, provinsi,
          dinas_tujuan, kurikulum_aktif, nama_yayasan, akta_notaris, sk_kemenkumham,
          alamat_yayasan, telepon_yayasan, nama_ketua_yayasan, tempat_penetapan_sk
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        jRow.id,
        unit.namaMadrasah,
        p1.alamat || '',
        p1.desa || '',
        p1.kecamatan || '',
        p1.kabupaten || '',
        p1.provinsi || '',
        unit.dinasTujuan,
        unit.kurikulum,
        p1.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”',
        p1.akta_notaris || '',
        p1.sk_kemenkumham || '',
        p1.alamat_yayasan || '',
        p1.telepon_yayasan || '',
        p1.nama_ketua_yayasan || '',
        p1.tempat_penetapan_sk || ''
      );
    } else if (unit.legacyNamaMadrasah.includes(pRow.nama_madrasah)) {
      db.prepare('UPDATE profil_madrasah SET nama_madrasah = ? WHERE id = ?').run(unit.namaMadrasah, pRow.id);
    }
  }
}

function seedNewLembagaSamplesIfEmpty(db: Database.Database) {
  const configs: Array<{
    kode: string;
    nama: string;
    nomorIdentitas: string;
    kepala: string;
    bendahara: string;
    sekretaris: string;
    komite: string;
    bank: string;
    rekening: string;
    tahunBerdiri: string;
    dinasTujuan: string;
    alamatDinas: string;
    sumberDana: string;
    pagu: number;
    tahap1: number;
    tahap2: number;
    kelasPrefix: string[];
    pengelola1: string;
    pengelola2: string;
  }> = [
    {
      kode: 'MTS',
      nama: 'MTs Miftahul Huda',
      nomorIdentitas: '121235130049',
      kepala: 'H. Muhammad Arifin, M.Pd',
      bendahara: 'Nurul Hasanah, S.E',
      sekretaris: 'M. Syahrul Munir, S.Pd',
      komite: 'KH. Zainuddin',
      bank: 'BRI Syariah / BSI',
      rekening: '7145001122',
      tahunBerdiri: '2010',
      dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
      alamatDinas: 'Jl. Raya Panglima Sudirman No. 210 Probolinggo',
      sumberDana: 'BOS Madrasah Tsanawiyah 2026',
      pagu: 45000000,
      tahap1: 22500000,
      tahap2: 22500000,
      kelasPrefix: ['Kelas VII MTs', 'Kelas VIII MTs', 'Kelas IX MTs'],
      pengelola1: 'H. Muhammad Arifin, M.Pd',
      pengelola2: 'Nurul Hasanah, S.E',
    },
    {
      kode: 'MA',
      nama: 'MA Unggulan',
      nomorIdentitas: '131235130050',
      kepala: 'Drs. H. Abdul Ghofur, M.Pd.I',
      bendahara: 'Fitriyatul Laili, S.Ak',
      sekretaris: 'Ahmad Baihaqi, S.Kom',
      komite: 'KH. Muhtarom',
      bank: 'Bank Syariah Indonesia (BSI)',
      rekening: '7145003344',
      tahunBerdiri: '2013',
      dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
      alamatDinas: 'Jl. Raya Panglima Sudirman No. 210 Probolinggo',
      sumberDana: 'BOS Madrasah Aliyah 2026',
      pagu: 55000000,
      tahap1: 27500000,
      tahap2: 27500000,
      kelasPrefix: ['Kelas X MA', 'Kelas XI MA', 'Kelas XII MA'],
      pengelola1: 'Drs. H. Abdul Ghofur, M.Pd.I',
      pengelola2: 'Fitriyatul Laili, S.Ak',
    },
    {
      kode: 'SMK',
      nama: 'SMK Bhakti',
      nomorIdentitas: '20579851',
      kepala: 'Ir. H. Syaiful Bahri, M.T',
      bendahara: 'Dewi Rahmawati, S.E',
      sekretaris: 'Rizky Pratama, S.Kom',
      komite: 'H. Musthofa Kamal',
      bank: 'Bank Jatim',
      rekening: '0147998811',
      tahunBerdiri: '2016',
      dinasTujuan: 'Cabang Dinas Pendidikan Wilayah Probolinggo Prov. Jawa Timur',
      alamatDinas: 'Jl. Raya Dringu No. 88 Probolinggo',
      sumberDana: 'BOS Reguler SMK 2026',
      pagu: 75000000,
      tahap1: 37500000,
      tahap2: 37500000,
      kelasPrefix: ['Kelas X SMK TKJ', 'Kelas XI SMK TKJ', 'Kelas XII SMK TKJ'],
      pengelola1: 'Ir. H. Syaiful Bahri, M.T',
      pengelola2: 'Dewi Rahmawati, S.E',
    },
  ];

  const p1 = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = 1 LIMIT 1').get() as any) || {};
  const katRows = db.prepare('SELECT id, kode_kategori FROM kategori_belanja').all() as Array<{ id: number; kode_kategori: string }>;
  const katMap = new Map(katRows.map((k) => [k.kode_kategori, k.id]));

  for (const cfg of configs) {
    const jRow = db.prepare('SELECT id FROM jenjang WHERE kode = ?').get(cfg.kode) as { id: number } | undefined;
    if (!jRow) continue;
    const jId = jRow.id;

    const pCount = (db.prepare('SELECT COUNT(*) as c FROM profil_madrasah WHERE jenjang_id = ?').get(jId) as { c: number }).c;
    if (pCount === 0) {
      db.prepare(
        `INSERT INTO profil_madrasah (
          jenjang_id, nama_madrasah, nomor_identitas, alamat, desa, kecamatan, kabupaten, provinsi,
          nama_kepala, nama_bendahara, nama_sekretaris, nama_komite, nama_bank, nomor_rekening,
          logo_path, stempel_path, telepon, tahun_berdiri, nomor_surat_pengantar, nomor_surat_laporan,
          tanggal_laporan, periode_laporan, dinas_tujuan, alamat_dinas, kurikulum_aktif
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        jId,
        cfg.nama,
        cfg.nomorIdentitas,
        p1.alamat || 'Jl. Pondok Pesantren No. 14 Dusun Sumber Sari',
        p1.desa || 'Banyuanyar',
        p1.kecamatan || 'Banyuanyar',
        p1.kabupaten || 'Probolinggo',
        p1.provinsi || 'Jawa Timur',
        cfg.kepala,
        cfg.bendahara,
        cfg.sekretaris,
        cfg.komite,
        cfg.bank,
        cfg.rekening,
        p1.logo_path || '',
        p1.stempel_path || '',
        '085234567890',
        cfg.tahunBerdiri,
        `010/${cfg.kode}-MU/BOS/VI/2026`,
        `011/${cfg.kode}-MU/BOS/VI/2026`,
        '2026-06-29',
        'Tahap I & II (Januari s.d. Desember 2026)',
        cfg.dinasTujuan,
        cfg.alamatDinas,
        'Kurikulum Merdeka'
      );
    }

    const paguCount = (db.prepare('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = ?').get(jId) as { c: number }).c;
    if (paguCount > 0) continue;

    db.transaction(() => {
      const instAdmin = db
        .prepare('SELECT id FROM pengguna WHERE jenjang_id = ? ORDER BY id ASC LIMIT 1')
        .get(jId) as { id: number } | undefined;
      const instKepala = db
        .prepare("SELECT id FROM pengguna WHERE jenjang_id = ? AND role = 'KEPALA_MADRASAH' LIMIT 1")
        .get(jId) as { id: number } | undefined;
      const actorId = instAdmin?.id ?? null;
      const peninjauId = instKepala?.id ?? actorId;

      db.prepare(
        `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
         VALUES (?, 2026, ?, ?, '2026-01-15', ?, ?)`
      ).run(jId, cfg.sumberDana, cfg.pagu, `SK-PAGU/${cfg.kode}/2026/001`, `Pagu ${cfg.sumberDana} ${cfg.nama}`);

      db.prepare(
        `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
         VALUES (?, 2026, 'Tahap I (Januari - Juni)', ?, '2026-02-12', ?, ?, ?, ?, 'DITERIMA', ?)`
      ).run(jId, `PCR/${cfg.kode}/2026/0001`, cfg.tahap1, cfg.bank, cfg.rekening, `Pencairan Tahap I ${cfg.nama}`, actorId);
      db.prepare(
        `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, status, created_by)
         VALUES (?, 2026, 'Tahap II (Juli - Desember)', ?, '2026-07-16', ?, ?, ?, ?, 'DITERIMA', ?)`
      ).run(jId, `PCR/${cfg.kode}/2026/0002`, cfg.tahap2, cfg.bank, cfg.rekening, `Pencairan Tahap II ${cfg.nama}`, actorId);

      // Ustadz / Guru
      const insU = db.prepare(
        `INSERT INTO ustadz (jenjang_id, tahun, nama, nik, nuptk, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif)
         VALUES (?, 2026, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      );
      insU.run(jId, cfg.kepala, `35130501018000${jId}1`, `700100${jId}01`, `Kepala ${cfg.nama}`, 'NPWP', `55.100.200.${jId}-625.000`, 1000000, cfg.rekening, cfg.bank);
      insU.run(jId, cfg.bendahara, `35130502028500${jId}2`, `700100${jId}02`, `Bendahara BOS ${cfg.nama}`, 'NON_NPWP', '', 750000, cfg.rekening, cfg.bank);
      insU.run(jId, cfg.sekretaris, `35130503038800${jId}3`, `700100${jId}03`, `Guru & Operator ${cfg.nama}`, 'NON_NPWP', '', 700000, `700000${jId}3`, cfg.bank);
      insU.run(jId, `Ustadz Abdul Aziz, S.Pd (${cfg.kode})`, `35130504049000${jId}4`, `700100${jId}04`, `Guru Mata Pelajaran ${cfg.kode}`, 'NON_NPWP', '', 650000, `700000${jId}4`, cfg.bank);

      // Santri Kelas
      const insK = db.prepare(
        `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, kurikulum, wali_kelas, jumlah_putra, jumlah_putri, keterangan)
         VALUES (?, 2026, ?, ?, 'Kurikulum Merdeka', ?, ?, ?, ?)`
      );
      cfg.kelasPrefix.forEach((kName, idx) => {
        insK.run(jId, `Tingkat ${idx + 1}`, kName, cfg.sekretaris, 14 + idx * 2, 13 + idx, `Rombel ${kName}`);
      });

      // Alokasi Anggaran balanced 100% with Pagu
      const pHonor = Math.round(cfg.pagu * 0.36);
      const pBuku = Math.round(cfg.pagu * 0.22);
      const pAtk = Math.round(cfg.pagu * 0.14);
      const pAsesmen = Math.round(cfg.pagu * 0.12);
      const pDaya = Math.round(cfg.pagu * 0.08);
      const pSarpras = cfg.pagu - (pHonor + pBuku + pAtk + pAsesmen + pDaya);

      const insAlok = db.prepare(
        `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
         VALUES (?, 2026, ?, ?, ?, ?, ?)`
      );
      const alokIds: Record<string, number> = {};
      const alokDefs: Array<[string, string, string, string, number]> = [
        ['5.1.10', `${cfg.kode}-5.1.10.01`, `Honorarium Guru & Tendik Non-ASN ${cfg.kode}`, `Honorarium pendidik dan pengelola BOS ${cfg.nama}`, pHonor],
        ['5.1.2', `${cfg.kode}-5.1.2.01`, `Pengadaan Buku & Bahan Ajar ${cfg.kode}`, `Pengadaan buku teks pelajaran & referensi perpustakaan ${cfg.nama}`, pBuku],
        ['5.1.5', `${cfg.kode}-5.1.5.01`, `ATK & Administrasi ${cfg.kode}`, `Kebutuhan kertas, tinta, & administrasi perkantoran ${cfg.nama}`, pAtk],
        ['5.1.4', `${cfg.kode}-5.1.4.01`, `Asesmen & Evaluasi Pembelajaran ${cfg.kode}`, `Penyelenggaraan ujian, ANBK, & evaluasi belajar ${cfg.nama}`, pAsesmen],
        ['5.1.7', `${cfg.kode}-5.1.7.01`, `Langganan Daya Listrik & Internet ${cfg.kode}`, `Pembayaran listrik dan layanan internet pembelajaran ${cfg.nama}`, pDaya],
        ['5.1.8', `${cfg.kode}-5.1.8.01`, `Pemeliharaan Sarana & Prasarana ${cfg.kode}`, `Perawatan ruang kelas, lab, dan fasilitas belajar ${cfg.nama}`, pSarpras],
      ];
      for (const [kKat, kAng, nKeg, ur, jml] of alokDefs) {
        const resA = insAlok.run(jId, katMap.get(kKat) || 1, kAng, nKeg, ur, jml);
        alokIds[kKat] = Number(resA.lastInsertRowid);
      }

      // Mutasi Kas (Tarik Tunai)
      const tarik1 = Math.round(cfg.tahap1 * 0.45);
      db.prepare(
        `INSERT INTO mutasi_kas (jenjang_id, tahun, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab, status, created_by)
         VALUES (?, 2026, ?, '2026-02-18', 'TARIK_TUNAI', ?, ?, ?, 'TERCATAT', ?)`
      ).run(jId, `MTS/${cfg.kode}/2026/0001`, tarik1, `Penarikan tunai operasional Tahap I ${cfg.nama}`, cfg.bendahara, actorId);

      // Transaksi (3 DISETUJUI + 1 MENUNGGU so SPJ progress shows realistic progress)
      const insTrx = db.prepare(
        `INSERT INTO transaksi (
          jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
          uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
          status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
        ) VALUES (?, 2026, ?, ?, 'PENGELUARAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', ?, ?, 0, ?, ?)`
      );
      const insDet = db.prepare(
        `INSERT INTO detail_transaksi (transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?)`
      );
      const insKwt = db.prepare(
        `INSERT INTO kwitansi (transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'F4')`
      );
      const insNota = db.prepare(
        `INSERT INTO nota (transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
      );
      const insDok = db.prepare(
        `INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
         VALUES (?, 'BUKTI_ASLI', ?, ?, ?, 'TERVERIFIKASI')`
      );
      const insApp = db.prepare(
        `INSERT INTO persetujuan (transaksi_id, peninjau_id, status_persetujuan, catatan)
         VALUES (?, ?, 'DISETUJUI', ?)`
      );
      const insPjk = db.prepare(
        `INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, nomor_bukti_setor, tanggal_setor, status_pembayaran)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'SUDAH_SETOR')`
      );

      const trxList = [
        {
          no: `TRX/${cfg.kode}/2026/0001`,
          kwt: `KWT/${cfg.kode}/2026/0001`,
          nota: `NOT/${cfg.kode}/2026/0001`,
          tgl: '2026-02-22',
          kat: '5.1.5',
          keg: `ATK & Administrasi ${cfg.kode}`,
          uraian: `Belanja ATK, Kertas F4/A4 & Tinta Printer Operasional ${cfg.nama}`,
          penerima: `Toko Sumber Ilmu (${cfg.kode})`,
          alamat: 'Jl. Raya Banyuanyar No. 18 Probolinggo',
          metode: 'TUNAI' as const,
          statusBukti: 'LENGKAP' as const,
          statusPersetujuan: 'DISETUJUI' as const,
          vol: 10,
          sat: 'Paket',
          harga: Math.round(pAtk * 0.055),
          pajak: 0,
        },
        {
          no: `TRX/${cfg.kode}/2026/0002`,
          kwt: `KWT/${cfg.kode}/2026/0002`,
          nota: null,
          tgl: '2026-03-15',
          kat: '5.1.10',
          keg: `Honorarium Guru & Tendik Non-ASN ${cfg.kode}`,
          uraian: `Pembayaran Honorarium Guru & Tendik Non-ASN Triwulan I ${cfg.nama}`,
          penerima: `${cfg.pengelola1} dkk`,
          alamat: cfg.nama,
          metode: 'TRANSFER' as const,
          statusBukti: 'LENGKAP' as const,
          statusPersetujuan: 'DISETUJUI' as const,
          vol: 3,
          sat: 'Bulan',
          harga: Math.round(pHonor * 0.18),
          pajak: 0,
        },
        {
          no: `TRX/${cfg.kode}/2026/0003`,
          kwt: `KWT/${cfg.kode}/2026/0003`,
          nota: `NOT/${cfg.kode}/2026/0002`,
          tgl: '2026-04-18',
          kat: '5.1.2',
          keg: `Pengadaan Buku & Bahan Ajar ${cfg.kode}`,
          uraian: `Pengadaan Buku Teks Pelajaran Kurikulum Merdeka ${cfg.nama}`,
          penerima: `CV Pustaka Nusantara (${cfg.kode})`,
          alamat: 'Jl. KH. Wachid Hasyim No. 22 Pasuruan',
          metode: 'TRANSFER' as const,
          statusBukti: 'LENGKAP' as const,
          statusPersetujuan: 'DISETUJUI' as const,
          vol: 80,
          sat: 'Eks',
          harga: Math.round((pBuku * 0.65) / 80),
          pajak: Math.round(pBuku * 0.65 * 0.015),
        },
        {
          no: `TRX/${cfg.kode}/2026/0004`,
          kwt: `KWT/${cfg.kode}/2026/0004`,
          nota: `NOT/${cfg.kode}/2026/0003`,
          tgl: '2026-08-20',
          kat: '5.1.8',
          keg: `Pemeliharaan Sarana & Prasarana ${cfg.kode}`,
          uraian: `Perbaikan Meja Kursi & Pengecatan Ruang Kelas ${cfg.nama}`,
          penerima: 'TB Bangunan Barokah Jaya',
          alamat: 'Banyuanyar, Probolinggo',
          metode: 'TUNAI' as const,
          statusBukti: 'BELUM_LENGKAP' as const,
          statusPersetujuan: 'MENUNGGU' as const,
          vol: 1,
          sat: 'Paket',
          harga: Math.round(pSarpras * 0.45),
          pajak: 0,
        },
      ];

      for (const td of trxList) {
        const sub = td.vol * td.harga;
        const tot = sub + td.pajak;
        const folderRel = `bukti_transaksi/jenjang_${jId}/${td.no.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        const resT = insTrx.run(
          jId,
          td.no,
          td.tgl,
          katMap.get(td.kat) || 1,
          alokIds[td.kat] || null,
          td.keg,
          td.uraian,
          td.penerima,
          td.alamat,
          td.metode,
          sub,
          td.pajak,
          tot,
          td.statusBukti,
          td.statusPersetujuan,
          folderRel,
          actorId
        );
        const trxId = Number(resT.lastInsertRowid);
        insDet.run(trxId, td.uraian, td.vol, td.sat, td.harga, sub);
        insKwt.run(trxId, td.kwt, td.tgl, `Bendahara ${cfg.nama}`, tot, terbilangSimple(tot), td.uraian, td.penerima);
        if (td.nota) {
          insNota.run(trxId, td.nota, td.tgl, td.penerima, td.alamat, cfg.bendahara, sub, td.pajak, tot);
        }
        if (td.pajak > 0) {
          insPjk.run(trxId, 'PPH_22', sub, 1.5, td.pajak, `NTPN-${cfg.kode}-260418`, td.tgl);
        }
        if (td.statusBukti === 'LENGKAP') {
          const pdfRel = `${folderRel}/bukti_${td.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
          writeMinimalProofPdf(
            path.join(STORAGE_DIR, pdfRel),
            `BUKTI TRANSAKSI ${td.no}`,
            `${td.uraian} - ${td.penerima} (Rp ${tot.toLocaleString('id-ID')})`
          );
          insDok.run(trxId, `bukti_${td.no.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`, pdfRel, `Scan bukti ${td.no}`);
        }
        if (td.statusPersetujuan === 'DISETUJUI') {
          insApp.run(trxId, peninjauId, `Diverifikasi dan disetujui Kepala ${cfg.nama}`);
        }
      }

      // Inventaris & Lampiran
      db.prepare(
        `INSERT INTO inventaris (jenjang_id, tahun, kode_barang, nama_barang, kategori, sumber_dana, tanggal_perolehan, jumlah, satuan, harga_satuan, total_nilai, kondisi, lokasi, keterangan)
         VALUES (?, 2026, ?, ?, 'Buku / Kitab', ?, '2026-04-18', 80, 'Eks', ?, ?, 'BAIK', ?, ?)`
      ).run(
        jId,
        `INV-${cfg.kode}-2026-01`,
        `Buku Teks Kurikulum Merdeka ${cfg.kode}`,
        cfg.sumberDana,
        Math.round((pBuku * 0.65) / 80),
        Math.round(pBuku * 0.65),
        `Perpustakaan ${cfg.nama}`,
        `Pengadaan BOS ${cfg.kode} TA 2026`
      );

      db.prepare(
        `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json)
         VALUES (?, 2026, 'DAFTAR_HADIR', ?, ?, '2026-02-05', '09.00 - 11.30 WIB', ?, ?, ?)`
      ).run(
        jId,
        `001/DH/${cfg.kode}-MU/II/2026`,
        `Rapat Penyusunan RKAS BOS ${cfg.nama} TA 2026`,
        `Ruang Guru ${cfg.nama}`,
        `Pembahasan prioritas alokasi anggaran dan standar biaya BOS ${cfg.nama} TA 2026.`,
        JSON.stringify([
          { nama: cfg.kepala, jabatan: `Kepala ${cfg.nama}`, keterangan: 'Hadir' },
          { nama: cfg.bendahara, jabatan: `Bendahara ${cfg.nama}`, keterangan: 'Hadir' },
          { nama: cfg.sekretaris, jabatan: `Sekretaris / Operator ${cfg.nama}`, keterangan: 'Hadir' },
        ])
      );

      rebuildBukuKas(db, jId, 2026);
    })();
  }
}



