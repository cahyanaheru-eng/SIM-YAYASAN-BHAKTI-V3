import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  computeSpjResetPreview,
  executeSpjReset,
  resolveSafeStorageFile,
} from './spjReset.ts';
import type { ActorContext } from './auth.ts';

const WORKSPACE_DB = path.resolve('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db');

function makeTempFixture() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-reset-test-'));
  const storageDir = path.join(tmpRoot, 'storage');
  const outsideFile = path.join(tmpRoot, 'outside-secret.txt');
  fs.mkdirSync(storageDir, { recursive: true });
  fs.writeFileSync(outsideFile, 'DO NOT DELETE');

  const dbPath = path.join(storageDir, 'test.db');
  fs.copyFileSync(WORKSPACE_DB, dbPath);
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');

  return { tmpRoot, storageDir, outsideFile, dbPath, db };
}

function makeActor(role: ActorContext['role']): ActorContext {
  return {
    id: 1,
    nama: 'Super Admin Test',
    username: 'yayasan',
    role,
    jenjang_id: null,
    allowed_jenjang_ids: [1, 2, 3, 4, 5, 6, 7],
  };
}

test('resolveSafeStorageFile rejects traversal, absolute paths, backups, and db files', () => {
  const storageDir = path.join(os.tmpdir(), 'safe-check-root');
  assert.equal(resolveSafeStorageFile(storageDir, '../outside.pdf'), null);
  assert.equal(resolveSafeStorageFile(storageDir, '../../etc/passwd'), null);
  assert.equal(resolveSafeStorageFile(storageDir, '/etc/passwd'), null);
  assert.equal(resolveSafeStorageFile(storageDir, 'backups/BACKUP_1.db'), null);
  assert.equal(resolveSafeStorageFile(storageDir, 'backups/note.txt'), null);
  assert.equal(resolveSafeStorageFile(storageDir, 'spj_miftahul_ulum_2026.db'), null);
  assert.equal(resolveSafeStorageFile(storageDir, 'spj_miftahul_ulum_2026.db-wal'), null);
  assert.equal(resolveSafeStorageFile(storageDir, 'bukti_transaksi/a\0b.pdf'), null);

  const ok = resolveSafeStorageFile(storageDir, 'bukti_transaksi/TRX_2026_0001/Bukti.pdf');
  assert.equal(ok, path.resolve(storageDir, 'bukti_transaksi/TRX_2026_0001/Bukti.pdf'));
});

test('executeSpjReset rejects non-SUPER_ADMIN_YAYASAN roles', async () => {
  const { tmpRoot, storageDir, db } = makeTempFixture();
  try {
    await assert.rejects(
      () =>
        executeSpjReset(db, makeActor('ADMIN'), storageDir, {
          tahun: 2026,
          tahap: 'TAHAP_1',
          jenjangIds: [1],
          includePagu: false,
          includeInventaris: false,
          resetCounters: false,
        }),
      /Hanya Super Admin Yayasan/
    );
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TAHAP_1 reset deletes only Jan-Jun, creates backup, removes only safe files, preserves TAHAP_2', async () => {
  const { tmpRoot, storageDir, outsideFile, db } = makeTempFixture();
  try {
    const t1Trx = db
      .prepare("SELECT id FROM transaksi WHERE jenjang_id = 1 AND tahun = 2026 AND tanggal BETWEEN '2026-01-01' AND '2026-06-30' ORDER BY id LIMIT 1")
      .get() as { id: number };
    const t2TrxBefore = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 1 AND tahun = 2026 AND tanggal BETWEEN '2026-07-01' AND '2026-12-31'").get() as { c: number }).c
    );
    assert.ok(t1Trx && t2TrxBefore > 0, 'fixture needs both Tahap 1 and Tahap 2 transactions for unit 1');

    // Create dummy Tahap 1 file + shared file referenced by a surviving unit 2 doc + traversal path
    const t1Dir = path.join(storageDir, 'bukti_transaksi', 'TRX_T1_TEST');
    fs.mkdirSync(t1Dir, { recursive: true });
    const t1File = path.join(t1Dir, 'nota_t1.pdf');
    fs.writeFileSync(t1File, 'pdf-content');

    const sharedRel = 'bukti_transaksi/SHARED_UNIT/shared.pdf';
    const sharedAbs = path.join(storageDir, sharedRel);
    fs.mkdirSync(path.dirname(sharedAbs), { recursive: true });
    fs.writeFileSync(sharedAbs, 'shared');

    const unit2Trx = db.prepare('SELECT id FROM transaksi WHERE jenjang_id = 2 LIMIT 1').get() as { id: number };
    db.prepare(`INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, tanggal_upload, jenjang_id) VALUES (?, 'NOTA', 'nota_t1.pdf', 'bukti_transaksi/TRX_T1_TEST/nota_t1.pdf', '2026-03-01', 1)`).run(t1Trx.id);
    db.prepare(`INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, tanggal_upload, jenjang_id) VALUES (?, 'NOTA', 'shared.pdf', ?, '2026-03-01', 1)`).run(t1Trx.id, sharedRel);
    db.prepare(`INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, tanggal_upload, jenjang_id) VALUES (?, 'NOTA', 'shared.pdf', ?, '2026-03-01', 2)`).run(unit2Trx.id, sharedRel);
    db.prepare(`INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, tanggal_upload, jenjang_id) VALUES (?, 'NOTA', 'evil.pdf', '../outside-secret.txt', '2026-03-01', 1)`).run(t1Trx.id);

    const preview = computeSpjResetPreview(db, storageDir, {
      tahun: 2026,
      tahap: 'TAHAP_1',
      jenjangIds: [1],
      includePagu: false,
      includeInventaris: false,
      resetCounters: false,
    });
    assert.ok(preview.counts.transaksi > 0);
    assert.equal(preview.filesExistingOnDisk, 2); // t1File + sharedAbs (outside-secret.txt rejected!)

    const res = await executeSpjReset(db, makeActor('SUPER_ADMIN_YAYASAN'), storageDir, {
      tahun: 2026,
      tahap: 'TAHAP_1',
      jenjangIds: [1],
      includePagu: false,
      includeInventaris: false,
      resetCounters: false,
    });

    assert.equal(res.ok, true);
    assert.ok(fs.existsSync(path.join(storageDir, 'backups', res.backupFile)), 'backup .db must exist');
    assert.equal(fs.existsSync(t1File), false, 'Tahap 1 file must be permanently deleted');
    assert.equal(fs.existsSync(sharedAbs), true, 'file still referenced by unit 2 must NOT be deleted');
    assert.equal(fs.existsSync(outsideFile), true, 'traversal file outside STORAGE_DIR must NOT be deleted');
    assert.equal(res.deletedFilesCount, 1);

    const t1After = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 1 AND tahun = 2026 AND tanggal BETWEEN '2026-01-01' AND '2026-06-30'").get() as { c: number }).c
    );
    const t2After = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 1 AND tahun = 2026 AND tanggal BETWEEN '2026-07-01' AND '2026-12-31'").get() as { c: number }).c
    );
    assert.equal(t1After, 0);
    assert.equal(t2After, t2TrxBefore);

    const backupRow = db.prepare('SELECT id, jenis_backup FROM backup_log WHERE id = ?').get(res.backupId) as { id: number; jenis_backup: string };
    assert.equal(backupRow.jenis_backup, 'OTOMATIS');
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TAHAP_2 reset deletes only Jul-Des and preserves TAHAP_1', async () => {
  const { tmpRoot, storageDir, db } = makeTempFixture();
  try {
    const t1Before = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 2 AND tahun = 2026 AND tanggal BETWEEN '2026-01-01' AND '2026-06-30'").get() as { c: number }).c
    );
    await executeSpjReset(db, makeActor('SUPER_ADMIN_YAYASAN'), storageDir, {
      tahun: 2026,
      tahap: 'TAHAP_2',
      jenjangIds: [2],
      includePagu: false,
      includeInventaris: false,
      resetCounters: false,
    });
    const t1After = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 2 AND tahun = 2026 AND tanggal BETWEEN '2026-01-01' AND '2026-06-30'").get() as { c: number }).c
    );
    const t2After = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM transaksi WHERE jenjang_id = 2 AND tahun = 2026 AND tanggal BETWEEN '2026-07-01' AND '2026-12-31'").get() as { c: number }).c
    );
    assert.equal(t1After, t1Before);
    assert.equal(t2After, 0);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('TAHUNAN reset across ALL units with includePagu + resetCounters clears SPJ/kas/pagu and preserves master data', async () => {
  const { tmpRoot, storageDir, db } = makeTempFixture();
  try {
    const masterBefore = {
      jenjang: Number((db.prepare('SELECT COUNT(*) AS c FROM jenjang').get() as { c: number }).c),
      profil: Number((db.prepare('SELECT COUNT(*) AS c FROM profil_madrasah').get() as { c: number }).c),
      ustadz: Number((db.prepare('SELECT COUNT(*) AS c FROM ustadz').get() as { c: number }).c),
      siswa: Number((db.prepare('SELECT COUNT(*) AS c FROM siswa').get() as { c: number }).c),
      rekanan: Number((db.prepare('SELECT COUNT(*) AS c FROM rekanan').get() as { c: number }).c),
      pengguna: Number((db.prepare('SELECT COUNT(*) AS c FROM pengguna').get() as { c: number }).c),
    };
    const allIds = (db.prepare('SELECT id FROM jenjang ORDER BY id').all() as Array<{ id: number }>).map((r) => r.id);

    const res = await executeSpjReset(db, makeActor('SUPER_ADMIN_YAYASAN'), storageDir, {
      tahun: 2026,
      tahap: 'TAHUNAN',
      jenjangIds: allIds,
      includePagu: true,
      includeInventaris: false,
      resetCounters: true,
    });
    assert.equal(res.ok, true);

    for (const tbl of [
      'transaksi',
      'detail_transaksi',
      'kwitansi',
      'nota',
      'dokumen_pendukung',
      'pajak',
      'persetujuan',
      'pencairan_dana',
      'mutasi_kas',
      'berita_acara_kas',
      'lampiran_kegiatan',
      'spj_tahap_status',
      'spj_draft_sections',
      'pagu_anggaran',
      'alokasi_anggaran',
      'buku_kas',
    ]) {
      const c = Number((db.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number }).c);
      assert.equal(c, 0, `${tbl} must be empty after full annual reset`);
    }

    const counters = db.prepare('SELECT nomor_terakhir FROM pengaturan_nomor WHERE tahun = 2026').all() as Array<{ nomor_terakhir: number }>;
    for (const row of counters) {
      assert.equal(row.nomor_terakhir, 0);
    }

    // Master data untouched
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM jenjang').get() as { c: number }).c), masterBefore.jenjang);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM profil_madrasah').get() as { c: number }).c), masterBefore.profil);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM ustadz').get() as { c: number }).c), masterBefore.ustadz);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM siswa').get() as { c: number }).c), masterBefore.siswa);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM rekanan').get() as { c: number }).c), masterBefore.rekanan);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM pengguna').get() as { c: number }).c), masterBefore.pengguna);

    // Inventaris preserved with detached transaksi_id
    const danglingInv = Number((db.prepare('SELECT COUNT(*) AS c FROM inventaris WHERE transaksi_id IS NOT NULL').get() as { c: number }).c);
    assert.equal(danglingInv, 0);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
