import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { isBlockedStoragePath } from './auth.ts';
import { isTahunAnggaranLocked, assertTahunAnggaranUnlocked, logPrintEvent } from './db.ts';

function createMemoryDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE tahun_anggaran (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tahun INTEGER NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'AKTIF'
    );
    CREATE TABLE print_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL,
      tahun INTEGER NOT NULL,
      tahap TEXT DEFAULT 'TAHUNAN',
      jenis_laporan TEXT NOT NULL,
      format TEXT DEFAULT 'PDF',
      nama_file TEXT DEFAULT '',
      dicetak_oleh INTEGER,
      dicetak_oleh_nama TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE orang_induk (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nama TEXT NOT NULL,
      nik TEXT DEFAULT ''
    );
    CREATE UNIQUE INDEX idx_uniq_orang_induk_nik
      ON orang_induk(TRIM(nik))
      WHERE nik IS NOT NULL AND LENGTH(TRIM(nik)) >= 10;
  `);
  return db;
}

test('isBlockedStoragePath blocks sensitive directories, traversal, and executable/db extensions', () => {
  assert.equal(isBlockedStoragePath('backups/pre_audit.db'), true);
  assert.equal(isBlockedStoragePath('BACKUPS/something.pdf'), true);
  assert.equal(isBlockedStoragePath('_tmp_upload/data.pdf'), true);
  assert.equal(isBlockedStoragePath('../secret.txt'), true);
  assert.equal(isBlockedStoragePath('unit1/../../secret.db'), true);
  assert.equal(isBlockedStoragePath('unit1/file\0.pdf'), true);
  assert.equal(isBlockedStoragePath('data/spj.db'), true);
  assert.equal(isBlockedStoragePath('data/spj.db-wal'), true);
  assert.equal(isBlockedStoragePath('data/spj.sqlite3'), true);
  assert.equal(isBlockedStoragePath('archive/backup.zip'), true);
  assert.equal(isBlockedStoragePath('config/.env'), true);
  assert.equal(isBlockedStoragePath('scripts/run.bat'), true);
  assert.equal(isBlockedStoragePath('scripts/run.ps1'), true);
  assert.equal(isBlockedStoragePath('assets/xss.html'), true);
  assert.equal(isBlockedStoragePath('assets/icon.svg'), true);
  assert.equal(isBlockedStoragePath('assets/script.mjs'), true);
});

test('isBlockedStoragePath permits legitimate document and raster image uploads', () => {
  assert.equal(isBlockedStoragePath('bukti/nota_001.pdf'), false);
  assert.equal(isBlockedStoragePath('foto/profil_madrasah.png'), false);
  assert.equal(isBlockedStoragePath('dokumen/sk_ustadz.jpg'), false);
  assert.equal(isBlockedStoragePath('dokumen/lampiran.jpeg'), false);
});

test('isTahunAnggaranLocked and assertTahunAnggaranUnlocked enforce closed-year protection', () => {
  const db = createMemoryDb();
  db.prepare('INSERT INTO tahun_anggaran (tahun, status) VALUES (?, ?)').run(2025, 'TUTUP');
  db.prepare('INSERT INTO tahun_anggaran (tahun, status) VALUES (?, ?)').run(2026, 'AKTIF');

  assert.equal(isTahunAnggaranLocked(db, 2025), true);
  assert.equal(isTahunAnggaranLocked(db, 2026), false);
  assert.equal(isTahunAnggaranLocked(db, 2099), false);

  const captured: { status: number; body: Record<string, unknown> | null } = { status: 0, body: null };
  const mockRes = {
    status(code: number) {
      captured.status = code;
      return {
        json(body: Record<string, unknown>) {
          captured.body = body;
          return body;
        },
      };
    },
  };

  assert.equal(assertTahunAnggaranUnlocked(db, 2025, mockRes, 'tambah transaksi'), false);
  assert.equal(captured.status, 409);
  assert.equal(captured.body?.code, 'TAHUN_TERKUNCI');

  captured.status = 0;
  assert.equal(assertTahunAnggaranUnlocked(db, 2026, mockRes, 'tambah transaksi'), true);
  assert.equal(captured.status, 0);
  db.close();
});

test('logPrintEvent records print history safely', () => {
  const db = createMemoryDb();
  logPrintEvent(db, {
    jenjangId: 4,
    tahun: 2026,
    tahap: 'TAHAP_1',
    jenisLaporan: 'PAKET_LPJ_PDF',
    format: 'PDF',
    namaFile: 'lpj_mts_2026.pdf',
    actorId: 1,
    actorNama: 'Super Admin',
  });

  const rows = db
    .prepare('SELECT jenjang_id, tahun, tahap, jenis_laporan, format, nama_file, dicetak_oleh_nama FROM print_log')
    .all() as Array<{
    jenjang_id: number;
    tahun: number;
    tahap: string;
    jenis_laporan: string;
    format: string;
    nama_file: string;
    dicetak_oleh_nama: string;
  }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].jenjang_id, 4);
  assert.equal(rows[0].tahap, 'TAHAP_1');
  assert.equal(rows[0].jenis_laporan, 'PAKET_LPJ_PDF');
  assert.equal(rows[0].dicetak_oleh_nama, 'Super Admin');
  db.close();
});

test('orang_induk partial unique index prevents duplicate NIK while permitting empty values', () => {
  const db = createMemoryDb();
  const insert = db.prepare('INSERT INTO orang_induk (nama, nik) VALUES (?, ?)');
  insert.run('Orang A', '3504010101900001');
  insert.run('Tanpa NIK 1', '');
  insert.run('Tanpa NIK 2', '');

  assert.throws(() => {
    insert.run('Orang Duplikat', ' 3504010101900001 ');
  });
  db.close();
});
