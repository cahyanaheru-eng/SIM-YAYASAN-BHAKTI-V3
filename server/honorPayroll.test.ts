import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-honor-payroll-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const tahapMod = await import('./tahapLifecycle.ts');
const honorMod = await import('./honorPayroll.ts');

const { getDb, ensureDirectories } = dbMod;
const { closeAndArchiveTahap1 } = tahapMod;
const { createHonorKolektif } = honorMod;

test.before(() => {
  ensureDirectories();
  getDb();
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('createHonorKolektif atomically records collective payroll, details, kwitansi, nota, pajak, and BKU', () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;
  const actor = db.prepare('SELECT id FROM pengguna LIMIT 1').get() as { id: number };
  assert.ok(actor);

  // Ensure 2 active teachers exist for jenjang 1 in 2026
  const insUstadz = db.prepare(
    `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, status_npwp, aktif)
     VALUES (?, ?, ?, ?, ?, 'NON_NPWP', 1)`
  );
  const u1 = Number(insUstadz.run(jenjangId, tahun, 'Ustadz Ahmad Test', 'Wali Kelas', 300000).lastInsertRowid);
  const u2 = Number(insUstadz.run(jenjangId, tahun, 'Ustadzah Fatimah Test', 'Guru Kitab', 350000).lastInsertRowid);

  const res = createHonorKolektif(db, actor.id, jenjangId, tahun, {
    bulan: 8,
    tanggal: '2026-08-25',
    metode_pembayaran: 'TRANSFER',
    mode: 'KOLEKTIF',
    jenis_pajak: 'PPH_21',
    tarif_pajak: 5,
    buat_kwitansi_otomatis: true,
    buat_nota_otomatis: true,
    entries: [
      { ustadz_id: u1, bulan_jumlah: 1, nominal: 300000, keterangan: 'Agustus' },
      { ustadz_id: u2, bulan_jumlah: 2, nominal: 700000, keterangan: 'Rapel Jul-Agu' },
    ],
  });

  assert.equal(res.ok, true, res.error || 'Honor kolektif harus berhasil');
  assert.equal(res.createdCount, 1);
  assert.equal(res.penerimaCount, 2);
  assert.equal(res.subtotal, 1000000);
  assert.equal(res.pajak, 50000);
  assert.equal(res.totalDibayar, 1050000);

  const trxId = res.transaksiIds[0];
  const trx = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(trxId) as any;
  assert.equal(trx.jenis_transaksi, 'PENGELUARAN');
  assert.equal(trx.total_dibayar, 1050000);
  assert.equal(trx.metode_pembayaran, 'TRANSFER');

  const details = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(trxId) as any[];
  assert.equal(details.length, 2);

  const kwitansi = db.prepare('SELECT * FROM kwitansi WHERE transaksi_id = ?').get(trxId) as any;
  const nota = db.prepare('SELECT * FROM nota WHERE transaksi_id = ?').get(trxId) as any;
  assert.ok(kwitansi, 'Kwitansi kolektif harus otomatis dibuat');
  assert.ok(nota, 'Nota daftar rincian honor harus otomatis dibuat');

  // Verify SPJ readiness metrics including pajak_count and pajak_belum_setor
  const readinessRow = db
    .prepare(
      `SELECT (SELECT id FROM kwitansi kw WHERE kw.transaksi_id = t.id LIMIT 1) as kwitansi_id,
              (SELECT id FROM nota nt WHERE nt.transaksi_id = t.id LIMIT 1) as nota_id,
              COALESCE((SELECT COUNT(*) FROM pajak p WHERE p.transaksi_id = t.id), 0) as pajak_count,
              COALESCE((SELECT COUNT(*) FROM pajak p WHERE p.transaksi_id = t.id AND p.status_pembayaran != 'SUDAH_SETOR'), 0) as pajak_belum_setor
       FROM transaksi t WHERE t.id = ?`
    )
    .get(trxId) as any;
  assert.ok(readinessRow.kwitansi_id);
  assert.ok(readinessRow.nota_id);
  assert.equal(readinessRow.pajak_count, 1);
  assert.equal(readinessRow.pajak_belum_setor, 1);

  const bkuEntry = db.prepare('SELECT * FROM buku_kas WHERE transaksi_id = ?').get(trxId) as any;
  assert.ok(bkuEntry, 'BKU harus langsung tersinkronisasi');
  assert.equal(bkuEntry.pengeluaran, 1050000);
});

test('createHonorKolektif supports INDIVIDU mode and blocks cross-unit teacher IDs', () => {
  const db = getDb();
  const actor = db.prepare('SELECT id FROM pengguna LIMIT 1').get() as { id: number };
  const insUstadz = db.prepare(
    `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, status_npwp, aktif)
     VALUES (?, ?, ?, ?, ?, 'NON_NPWP', 1)`
  );
  const uUnit1a = Number(insUstadz.run(1, 2026, 'Guru Satu A', 'Guru', 250000).lastInsertRowid);
  const uUnit1b = Number(insUstadz.run(1, 2026, 'Guru Satu B', 'Guru', 250000).lastInsertRowid);
  const uUnit2 = Number(insUstadz.run(2, 2026, 'Guru Unit Dua', 'Guru', 400000).lastInsertRowid);

  const crossUnitRes = createHonorKolektif(db, actor.id, 1, 2026, {
    bulan: 9,
    tanggal: '2026-09-10',
    entries: [{ ustadz_id: uUnit2, nominal: 400000 }],
  });
  assert.equal(crossUnitRes.ok, false);
  assert.equal(crossUnitRes.status, 403);

  const indRes = createHonorKolektif(db, actor.id, 1, 2026, {
    bulan: 9,
    tanggal: '2026-09-10',
    mode: 'INDIVIDU',
    metode_pembayaran: 'TUNAI',
    entries: [
      { ustadz_id: uUnit1a, nominal: 250000 },
      { ustadz_id: uUnit1b, nominal: 250000 },
    ],
  });
  assert.equal(indRes.ok, true);
  assert.equal(indRes.createdCount, 2);
  assert.equal(indRes.totalDibayar, 500000);
});

test('createHonorKolektif enforces allocation overrun guard and Tahap I archive lock', async () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;
  const actor = db.prepare('SELECT id, nama FROM pengguna LIMIT 1').get() as { id: number; nama: string };
  const u = Number(
    db
      .prepare(
        `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, status_npwp, aktif)
         VALUES (?, ?, 'Guru Overrun Test', 'Guru', 500000, 'NON_NPWP', 1)`
      )
      .run(jenjangId, tahun).lastInsertRowid
  );
  const kat = db.prepare('SELECT id FROM kategori_belanja LIMIT 1').get() as { id: number };
  const alokId = Number(
    db
      .prepare(
        `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
         VALUES (?, ?, ?, 'ALOK-TEST-HONOR', 'Honor Uji', 'Alokasi Kecil', 100000)`
      )
      .run(jenjangId, tahun, kat.id).lastInsertRowid
  );

  // First call without overrun confirmation -> 409
  const blocked = createHonorKolektif(db, actor.id, jenjangId, tahun, {
    bulan: 10,
    tanggal: '2026-10-05',
    alokasi_id: alokId,
    entries: [{ ustadz_id: u, nominal: 500000 }],
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.overrun, true);

  // Confirmed overrun -> allowed and flagged
  const confirmed = createHonorKolektif(db, actor.id, jenjangId, tahun, {
    bulan: 10,
    tanggal: '2026-10-05',
    alokasi_id: alokId,
    konfirmasi_melebihi_alokasi: true,
    entries: [{ ustadz_id: u, nominal: 500000 }],
  });
  assert.equal(confirmed.ok, true);
  const trx = db.prepare('SELECT melebihi_alokasi FROM transaksi WHERE id = ?').get(confirmed.transaksiIds[0]) as any;
  assert.equal(trx.melebihi_alokasi, 1);

  // Record Tahap 2 pencairan, lock Tahap I, and ensure Tahap I date is rejected
  db.prepare(
    `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, status, keterangan)
     VALUES (?, ?, 'Tahap 2', 'SP2D-T2-HONOR', '2026-07-05', 5000000, 'BSI', 'DITERIMA', 'Pencairan Tahap 2 Test')`
  ).run(jenjangId, tahun);

  await closeAndArchiveTahap1(db, {
    jenjangId,
    tahun,
    actor: { id: actor.id, nama: actor.nama || 'Tester' },
    catatan: 'Penutupan Tahap I uji',
  });
  const stageLocked = createHonorKolektif(db, actor.id, jenjangId, tahun, {
    bulan: 3,
    tanggal: '2026-03-15',
    entries: [{ ustadz_id: u, nominal: 500000 }],
  });
  assert.equal(stageLocked.ok, false);
  assert.equal(stageLocked.status, 403);
});
