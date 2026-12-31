import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-preflight-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const preflightMod = await import('./preflight.ts');

const { getDb, ensureDirectories } = dbMod;
const { getPreFlightAndWorkspaceSummary, quickFixProfilFields, quickFixSiswaIdentitas } = preflightMod;

test.before(() => {
  ensureDirectories();
  getDb();
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('getPreFlightAndWorkspaceSummary audits SPJ readiness, taxes, workspace stages, and academic counts', () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;

  // Deliberately clear key profil fields to verify detection
  db.prepare(
    `UPDATE profil_madrasah SET nama_kepala = '', nama_bendahara = '', nama_bank = '', nomor_rekening = '' WHERE jenjang_id = ?`
  ).run(jenjangId);

  // Add a student missing NIK and NISN
  const sId = Number(
    db
      .prepare(
        `INSERT INTO siswa (jenjang_id, tahun, nis, nisn, nik, nama, jenis_kelamin, status)
         VALUES (?, ?, '9901', '', '', 'Santri Uji PreFlight', 'L', 'AKTIF')`
      )
      .run(jenjangId, tahun).lastInsertRowid
  );
  assert.ok(sId > 0);

  // Add an expenditure with unpaid tax and missing proof/kwitansi
  const trxId = Number(
    db
      .prepare(
        `INSERT INTO transaksi (jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, nama_kegiatan, uraian, nama_penerima, jumlah, pajak, total_dibayar, metode_pembayaran, status_bukti, status_persetujuan, status)
         VALUES (?, ?, 'TRX-PREFLIGHT-1', '2026-08-15', 'PENGELUARAN', 1, 'Kegiatan Uji', 'Pembelian ATK', 'Toko Uji', 500000, 25000, 525000, 'TUNAI', 'BELUM_LENGKAP', 'MENUNGGU', 'TERCATAT')`
      )
      .run(jenjangId, tahun).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
     VALUES (?, ?, 'PPH_21', 500000, 5, 25000, 'BELUM_SETOR')`
  ).run(jenjangId, trxId);

  const report = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, 'GANJIL', 'TAHUNAN');

  assert.equal(report.jenjangId, jenjangId);
  assert.equal(report.summary.spjReady, false);
  assert.ok(report.missingProfilFields.some((f) => f.key === 'nama_kepala'));
  assert.ok(report.missingProfilFields.some((f) => f.key === 'nomor_rekening'));
  assert.ok(report.siswaMissingIdentity.some((s) => s.id === sId));

  const profilCheck = report.checks.find((c) => c.id === 'spj_profil');
  assert.equal(profilCheck?.status, 'FAIL');
  assert.equal(profilCheck?.inlineFixType, 'PROFIL');

  const pajakCheck = report.checks.find((c) => c.id === 'spj_pajak_setor');
  assert.equal(pajakCheck?.status, 'FAIL');
  assert.ok(report.workspace.bendahara.kelengkapan.pajakBelumSetorCount >= 1);
  assert.ok(report.workspace.bendahara.kelengkapan.pajakBelumSetorNominal >= 25000);
  assert.ok(report.workspace.bendahara.kelengkapan.totalPendingCount >= 1);

  const siswaIdentityCheck = report.checks.find((c) => c.id === 'akad_identitas_siswa');
  assert.equal(siswaIdentityCheck?.status, 'FAIL');
  assert.equal(siswaIdentityCheck?.inlineFixType, 'SISWA_IDENTITAS');
});

test('quickFixProfilFields updates only whitelisted fields and advances Admin checklist & SPJ check', () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;
  const actor = db.prepare('SELECT id FROM pengguna LIMIT 1').get() as { id: number };

  const before = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, 'GANJIL', 'TAHUNAN');
  const beforePct = before.workspace.admin.completionPercent;

  const res = quickFixProfilFields(db, actor.id, jenjangId, {
    nama_kepala: 'KH. Ahmad Mudzakir',
    nama_bendahara: 'Siti Rahmah, S.Pd',
    nama_bank: 'Bank Jatim',
    nomor_rekening: '0123456789',
    nomor_identitas: '311235040001',
    alamat: 'Ds. Suruhan Lor Kec. Bandung',
  });

  assert.equal(res.ok, true);
  assert.equal(res.updatedFields.length, 6);

  const after = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, 'GANJIL', 'TAHUNAN');
  assert.equal(after.missingProfilFields.length, 0);
  const profilCheck = after.checks.find((c) => c.id === 'spj_profil');
  assert.equal(profilCheck?.status, 'PASS');
  assert.ok(after.workspace.admin.completionPercent >= beforePct);
});

test('quickFixSiswaIdentitas updates unit-owned students and blocks cross-unit tampering', () => {
  const db = getDb();
  const actor = db.prepare('SELECT id FROM pengguna LIMIT 1').get() as { id: number };

  const unit1SiswaId = Number(
    db
      .prepare(
        `INSERT INTO siswa (jenjang_id, tahun, nis, nisn, nik, nama, jenis_kelamin, status)
         VALUES (1, 2026, '9902', '', '', 'Siswa Unit 1', 'P', 'AKTIF')`
      )
      .run().lastInsertRowid
  );
  const unit2SiswaId = Number(
    db
      .prepare(
        `INSERT INTO siswa (jenjang_id, tahun, nis, nisn, nik, nama, jenis_kelamin, status)
         VALUES (2, 2026, '9903', '', '', 'Siswa Unit 2', 'L', 'AKTIF')`
      )
      .run().lastInsertRowid
  );

  const crossUnit = quickFixSiswaIdentitas(db, actor.id, 1, [
    { siswa_id: unit2SiswaId, nik: '3504010101010001', nisn: '0099887766' },
  ]);
  assert.equal(crossUnit.ok, false);
  assert.equal(crossUnit.status, 403);

  const validFix = quickFixSiswaIdentitas(db, actor.id, 1, [
    { siswa_id: unit1SiswaId, nik: '3504010101010002', nisn: '0099887767' },
  ]);
  assert.equal(validFix.ok, true);
  assert.equal(validFix.updatedCount, 1);

  const row = db.prepare('SELECT nik, nisn FROM siswa WHERE id = ?').get(unit1SiswaId) as any;
  assert.equal(row.nik, '3504010101010002');
  assert.equal(row.nisn, '0099887767');
});
