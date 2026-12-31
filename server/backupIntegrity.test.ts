import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { verifyStagingSqliteIntegrity } from './backupIntegrity.ts';

function copyToTemp(srcRel: string, tmpDir: string, name: string): string {
  const dest = path.join(tmpDir, name);
  fs.copyFileSync(path.resolve(srcRel), dest);
  return dest;
}

test('verifyStagingSqliteIntegrity accepts healthy backup DB without REINDEX', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-'));
  try {
    const dbPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'healthy.db');
    const res = verifyStagingSqliteIntegrity(dbPath);
    assert.equal(res.ok, true);
    assert.equal(res.repairedIndexes, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStagingSqliteIntegrity repairs index-only mismatches on staging copy and preserves rows', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-'));
  try {
    for (const fname of ['pre_pkbm_terms_20261223.db', 'pre_reindex_audit_log_20261223.db']) {
      const src = path.join('SPJ_MIFTAHUL_ULUM/storage/backups', fname);
      if (!fs.existsSync(src)) continue;
      const dbPath = copyToTemp(src, tmpDir, fname);

      const beforeDb = new Database(dbPath, { readonly: true });
      const trxBefore = Number((beforeDb.prepare('SELECT COUNT(*) AS c FROM transaksi').get() as { c: number }).c);
      // Use NOT INDEXED so COUNT(*) reads true table rows rather than the stale secondary index
      const auditBefore = Number((beforeDb.prepare('SELECT COUNT(*) AS c FROM audit_log NOT INDEXED').get() as { c: number }).c);
      beforeDb.close();

      const res = verifyStagingSqliteIntegrity(dbPath);
      assert.equal(res.ok, true, `${fname} should be repaired cleanly`);
      assert.equal(res.repairedIndexes, true);
      assert.ok((res.repairedMessages || []).length > 0);

      // Re-verify repaired file is completely clean and no sidecars remain
      assert.equal(fs.existsSync(`${dbPath}-wal`), false);
      assert.equal(fs.existsSync(`${dbPath}-shm`), false);

      const afterDb = new Database(dbPath, { readonly: true });
      const check = afterDb.prepare('PRAGMA integrity_check(20)').all() as Array<{ integrity_check: string }>;
      assert.deepEqual(check, [{ integrity_check: 'ok' }]);
      assert.equal(Number((afterDb.prepare('SELECT COUNT(*) AS c FROM transaksi').get() as { c: number }).c), trxBefore);
      assert.equal(Number((afterDb.prepare('SELECT COUNT(*) AS c FROM audit_log').get() as { c: number }).c), auditBefore);
      afterDb.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStagingSqliteIntegrity rejects non-index corruption, missing core tables, and non-SQLite files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-'));
  try {
    // 1. Non-SQLite file
    const fakePath = path.join(tmpDir, 'fake.db');
    fs.writeFileSync(fakePath, 'NOT A SQLITE DATABASE'.repeat(20));
    const fakeRes = verifyStagingSqliteIntegrity(fakePath);
    assert.equal(fakeRes.ok, false);

    // 2. Valid SQLite DB missing core app tables
    const emptyPath = path.join(tmpDir, 'empty.db');
    const emptyDb = new Database(emptyPath);
    emptyDb.exec('CREATE TABLE foo (id INTEGER PRIMARY KEY);');
    emptyDb.close();
    const emptyRes = verifyStagingSqliteIntegrity(emptyPath);
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.error || '', /tabel inti/);

    // 3. Corrupted core table data page (transaksi) — MUST be rejected, never silently recovered
    const corruptPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'corrupt.db');
    const meta = new Database(corruptPath, { readonly: true });
    const pageSize = Number(meta.pragma('page_size', { simple: true }));
    const trxPage = meta.prepare("SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'transaksi'").get() as {
      rootpage: number;
    };
    meta.close();
    const fd = fs.openSync(corruptPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(pageSize, 0xff), 0, pageSize, (trxPage.rootpage - 1) * pageSize);
    fs.closeSync(fd);
    const corruptRes = verifyStagingSqliteIntegrity(corruptPath);
    assert.equal(corruptRes.ok, false);
    assert.match(corruptRes.error || '', /transaksi/i);

    // 4. Truncated DB file
    const truncPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'truncated.db');
    const origSize = fs.statSync(truncPath).size;
    fs.truncateSync(truncPath, Math.floor(origSize * 0.7));
    const truncRes = verifyStagingSqliteIntegrity(truncPath);
    assert.equal(truncRes.ok, false);
    assert.match(truncRes.error || '', /terpotong|tidak lengkap/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStagingSqliteIntegrity recovers a malformed explicit secondary index B-tree safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-idx-'));
  try {
    const dbPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'bad_index_page.db');
    const metaDb = new Database(dbPath, { readonly: true });
    const pageSize = Number(metaDb.pragma('page_size', { simple: true }));
    const idxRow = metaDb
      .prepare("SELECT rootpage FROM sqlite_master WHERE type = 'index' AND name = 'idx_audit_waktu'")
      .get() as { rootpage: number };
    const auditBefore = Number((metaDb.prepare('SELECT COUNT(*) AS c FROM audit_log NOT INDEXED').get() as { c: number }).c);
    const trxBefore = Number((metaDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c);
    metaDb.close();

    assert.ok(idxRow?.rootpage > 1);
    // Corrupt ONLY the secondary index root page bytes
    const fd = fs.openSync(dbPath, 'r+');
    const offset = (idxRow.rootpage - 1) * pageSize;
    fs.writeSync(fd, Buffer.alloc(pageSize, 0xaa), 0, pageSize, offset);
    fs.closeSync(fd);

    const res = verifyStagingSqliteIntegrity(dbPath);
    assert.equal(res.ok, true, `expected recovery of corrupted secondary index, got: ${res.error}`);
    assert.equal(res.repairedIndexes, true);

    const checkDb = new Database(dbPath, { readonly: true });
    assert.deepEqual(checkDb.pragma('integrity_check(20)'), [{ integrity_check: 'ok' }]);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM audit_log NOT INDEXED').get() as { c: number }).c), auditBefore);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c), trxBefore);
    checkDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStagingSqliteIntegrity safely rebuilds corrupted regenerable sk_lembaga table while preserving all financial and master data', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-sk-'));
  try {
    const dbPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'bad_sk_lembaga.db');
    const metaDb = new Database(dbPath, { readonly: true });
    const pageSize = Number(metaDb.pragma('page_size', { simple: true }));
    const skRow = metaDb
      .prepare("SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'sk_lembaga'")
      .get() as { rootpage: number };
    const countsBefore = {
      transaksi: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c),
      kwitansi: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM kwitansi NOT INDEXED').get() as { c: number }).c),
      pencairan: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM pencairan_dana NOT INDEXED').get() as { c: number }).c),
      mutasi: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM mutasi_kas NOT INDEXED').get() as { c: number }).c),
      pagu: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM pagu_anggaran NOT INDEXED').get() as { c: number }).c),
      pengguna: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM pengguna NOT INDEXED').get() as { c: number }).c),
      ustadz: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM ustadz NOT INDEXED').get() as { c: number }).c),
      siswa: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM siswa NOT INDEXED').get() as { c: number }).c),
    };
    metaDb.close();

    assert.ok(skRow?.rootpage > 1);
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(pageSize, 0xff), 0, pageSize, (skRow.rootpage - 1) * pageSize);
    fs.closeSync(fd);

    const res = verifyStagingSqliteIntegrity(dbPath);
    assert.equal(res.ok, true, `expected recovery of sk_lembaga, got: ${res.error}`);
    assert.deepEqual(res.salvagedTables, ['sk_lembaga']);

    const checkDb = new Database(dbPath, { readonly: true });
    assert.deepEqual(checkDb.pragma('integrity_check(20)'), [{ integrity_check: 'ok' }]);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c), countsBefore.transaksi);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM kwitansi NOT INDEXED').get() as { c: number }).c), countsBefore.kwitansi);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM pencairan_dana NOT INDEXED').get() as { c: number }).c), countsBefore.pencairan);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM mutasi_kas NOT INDEXED').get() as { c: number }).c), countsBefore.mutasi);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM pagu_anggaran NOT INDEXED').get() as { c: number }).c), countsBefore.pagu);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM pengguna NOT INDEXED').get() as { c: number }).c), countsBefore.pengguna);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM ustadz NOT INDEXED').get() as { c: number }).c), countsBefore.ustadz);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM siswa NOT INDEXED').get() as { c: number }).c), countsBefore.siswa);
    checkDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStagingSqliteIntegrity safely rebuilds corrupted regenerable sk_ustadz table while preserving all financial and master data', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-integrity-sk-ust-'));
  try {
    const dbPath = copyToTemp('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db', tmpDir, 'bad_sk_ustadz.db');
    const metaDb = new Database(dbPath, { readonly: true });
    const pageSize = Number(metaDb.pragma('page_size', { simple: true }));
    const skRow = metaDb
      .prepare("SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = 'sk_ustadz'")
      .get() as { rootpage: number };
    const countsBefore = {
      transaksi: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c),
      ustadz: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM ustadz NOT INDEXED').get() as { c: number }).c),
      siswa: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM siswa NOT INDEXED').get() as { c: number }).c),
      orang_induk: Number((metaDb.prepare('SELECT COUNT(*) AS c FROM orang_induk NOT INDEXED').get() as { c: number }).c),
    };
    metaDb.close();

    assert.ok(skRow?.rootpage > 1);
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(pageSize, 0xff), 0, pageSize, (skRow.rootpage - 1) * pageSize);
    fs.closeSync(fd);

    const res = verifyStagingSqliteIntegrity(dbPath);
    assert.equal(res.ok, true, `expected recovery of sk_ustadz, got: ${res.error}`);
    assert.deepEqual(res.salvagedTables, ['sk_ustadz']);

    const checkDb = new Database(dbPath, { readonly: true });
    assert.deepEqual(checkDb.pragma('integrity_check(20)'), [{ integrity_check: 'ok' }]);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM transaksi NOT INDEXED').get() as { c: number }).c), countsBefore.transaksi);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM ustadz NOT INDEXED').get() as { c: number }).c), countsBefore.ustadz);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM siswa NOT INDEXED').get() as { c: number }).c), countsBefore.siswa);
    assert.equal(Number((checkDb.prepare('SELECT COUNT(*) AS c FROM orang_induk NOT INDEXED').get() as { c: number }).c), countsBefore.orang_induk);
    checkDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

