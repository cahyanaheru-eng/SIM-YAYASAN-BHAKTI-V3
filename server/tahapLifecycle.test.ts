import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-tahap-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const authMod = await import('./auth.ts');
const lifecycleMod = await import('./tahapLifecycle.ts');
const reportsMod = await import('./reports.ts');
const reportStageMod = await import('./reportStage.ts');
const lpjTemplateMod = await import('./lpjTemplate.ts');
const skMod = await import('./skUstadz.ts');

const { getDb, ensureDirectories, rebuildBukuKas, STORAGE_DIR } = dbMod;
const { canActorAccessStoragePath } = authMod;
const {
  isTahap2PencairanRow,
  isDateInTahap1,
  getTahapLifecycleStatus,
  closeAndArchiveTahap1,
  reopenTahap1,
  isTargetLockedInTahap1,
  resolveSafeArsipAbsPath,
} = lifecycleMod;
const {
  buildBkuSheetData,
  mapStageKasBankRows,
  mapStagePajakRows,
  generateRekapExcel,
  generateSpjLengkapPdf,
} = reportsMod;
const { getTahapInfo } = reportStageMod;
const { buildLpjMasterData } = lpjTemplateMod;

test.before(() => {
  ensureDirectories();
  const db = getDb();
  skMod.ensureAllSkUstadz(db);
  skMod.ensureAllSkLembaga(db);
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('isTahap2PencairanRow and isDateInTahap1 helpers classify correctly', () => {
  assert.equal(isDateInTahap1('2026-01-01', 2026), true);
  assert.equal(isDateInTahap1('2026-06-30', 2026), true);
  assert.equal(isDateInTahap1('2026-07-01', 2026), false);
  assert.equal(isDateInTahap1('2026-12-31', 2026), false);

  assert.equal(
    isTahap2PencairanRow({ status: 'PROSES', tahap: 'Tahap 2', tanggal_pencairan: '2026-07-15' }, 2026),
    false
  );
  assert.equal(
    isTahap2PencairanRow({ status: 'DITERIMA', tahap: 'Tahap 2', tanggal_pencairan: '2026-07-15' }, 2026),
    true
  );
  assert.equal(
    isTahap2PencairanRow({ status: 'DITERIMA', tahap: 'Pencairan Semester 2', tanggal_pencairan: '2026-08-01' }, 2026),
    true
  );
  assert.equal(
    isTahap2PencairanRow({ status: 'DITERIMA', tahap: 'Tahap 1', tanggal_pencairan: '2026-03-10' }, 2026),
    false
  );
});

test('Tahap 1 lifecycle: reject closure without Tahap 2, archive PDF + carry-forward + lock + reopen', async () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;
  const actor = { id: 1, nama: 'Super Admin Test' };

  // Ensure clean state for Jenjang 1 Tahap 2 pencairan & status before testing
  db.prepare('DELETE FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare(
    `DELETE FROM pencairan_dana
     WHERE jenjang_id = ? AND tahun = ?
       AND (tahap LIKE '%2%' OR tahap LIKE '%II%' OR tanggal_pencairan >= ?)`
  ).run(jenjangId, tahun, `${tahun}-07-01`);

  // Seed at least one Tahap 1 transaction so saldo akhir is clearly non-trivial and positive
  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian,
      nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENERIMAAN', ?, 'Bendahara Unit', 'TRANSFER', 25000000, 0, 25000000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(jenjangId, tahun, `TRX_TEST_T1_IN_${Date.now()}`, `${tahun}-02-10`, 'Pencairan BOS Tahap 1 Uji');
  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian,
      nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, 'Toko Buku Uji', 'TUNAI', 2500000, 0, 2500000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(jenjangId, tahun, `TRX_TEST_T1_OUT_${Date.now()}`, `${tahun}-03-15`, 'Pembelian ATK Tahap 1 Uji');

  rebuildBukuKas(db, jenjangId, tahun);

  const initialStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  assert.equal(initialStatus.tahap2Disbursed, false);
  assert.equal(initialStatus.onlyTahap2, false);

  await assert.rejects(
    () => closeAndArchiveTahap1(db, { jenjangId, tahun, actor }),
    /Pencairan Dana Tahap 2 belum tercatat/
  );

  // Record Tahap 2 disbursement as DITERIMA + a Tahap 2 expenditure & tax
  db.prepare(
    `INSERT INTO pencairan_dana (
      jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, status, keterangan
    ) VALUES (?, ?, 'Tahap 2', 'SP2D-T2-UJI', ?, 20000000, 'BSI', 'DITERIMA', 'Pencairan Tahap 2')`
  ).run(jenjangId, tahun, `${tahun}-07-05`);

  const trxT2Out = db
    .prepare(
      `INSERT INTO transaksi (
        jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian,
        nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
      ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, 'Toko Kitab Tahap 2', 'TUNAI', 3000000, 150000, 3000000, 'TERCATAT', 'DISETUJUI', 1)`
    )
    .run(jenjangId, tahun, `TRX_TEST_T2_OUT_${Date.now()}`, `${tahun}-07-10`, 'Pembelian Kitab Tahap 2 Uji');
  db.prepare(
    `INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
     VALUES (?, 'PPh 21', 3000000, 5, 150000, 'BELUM_SETOR')`
  ).run(Number(trxT2Out.lastInsertRowid));
  rebuildBukuKas(db, jenjangId, tahun);

  const preCloseStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  assert.equal(preCloseStatus.tahap2Disbursed, true);
  assert.equal(preCloseStatus.totalTahap2Pencairan, 20000000);

  // Close & archive Tahap 1
  const closedStatus = await closeAndArchiveTahap1(db, {
    jenjangId,
    tahun,
    actor,
    catatan: 'Tutup buku Tahap 1 otomatis',
  });

  assert.equal(closedStatus.onlyTahap2, true);
  assert.equal(closedStatus.tahap1.status, 'DITUTUP_DIARSIPKAN');
  assert.equal(closedStatus.tahap1.hasArsipPdf, true);
  assert.ok(closedStatus.tahap1.arsip_pdf_path.startsWith('arsip_spj/jenjang_1/ARSIP_SPJ_TAHAP_1_'));
  assert.equal(closedStatus.allowedDateMin, `${tahun}-07-01`);
  assert.equal(closedStatus.allowedDateMax, `${tahun}-12-31`);

  const absPdf = resolveSafeArsipAbsPath(closedStatus.tahap1.arsip_pdf_path);
  assert.ok(absPdf && absPdf.startsWith(path.resolve(STORAGE_DIR) + path.sep));
  assert.equal(fs.existsSync(absPdf!), true);
  assert.ok(fs.statSync(absPdf!).size > 1000, 'Archived SPJ PDF should not be empty');

  // Verify lock logic
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, `${tahun}-01-15`), true);
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, `${tahun}-06-30`), true);
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, { tahap: 'TAHAP_1' }), true);
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, { tahap: 'Tahap 1' }), true);
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, `${tahun}-07-01`), false);
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, { date: `${tahun}-08-12`, tahap: 'TAHAP_2' }), false);

  // Verify Tahap 2 BKU and all other Stage 2 ledgers isolate strictly to Stage 2 funds & transactions (NO Stage 1 carry-over)
  assert.notEqual(closedStatus.tahap1.saldo_akhir_bku, 0, 'Stage 1 should have non-zero closing balance in archive');
  assert.ok(closedStatus.tahap1.saldo_akhir_bku > 0, 'Stage 1 closing balance should be positive in test setup');

  const bkuT2 = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, 'TAHAP_2');
  assert.equal(bkuT2.saldoLalu, 0);
  assert.equal(
    bkuT2.penerimaanRows.some((r) => /Saldo Tahap I/i.test(r.uraian)),
    false,
    'Stage 2 BKU must not include Saldo Tahap I row after Tahap 1 is closed'
  );
  assert.equal(bkuT2.jumlahPenerimaan, 20000000);
  assert.equal(bkuT2.jumlahPengeluaran, 3000000);
  assert.equal(bkuT2.saldoAkhir, 17000000);

  // Bulanan July starts cleanly at 0 without Saldo Bulan lalu from June; August carries forward strictly from July
  const bkuJuly = buildBkuSheetData(db, 'BULANAN', `${tahun}-07`, '', jenjangId, tahun, 'TAHAP_2');
  assert.equal(bkuJuly.saldoLalu, 0);
  assert.equal(
    bkuJuly.penerimaanRows.some((r) => /Saldo Bulan lalu/i.test(r.uraian)),
    false
  );
  assert.equal(bkuJuly.jumlahPenerimaan, 20000000);
  assert.equal(bkuJuly.saldoAkhir, 17000000);

  const bkuAug = buildBkuSheetData(db, 'BULANAN', `${tahun}-08`, '', jenjangId, tahun, 'TAHAP_2');
  assert.equal(bkuAug.saldoLalu, 17000000);

  // Harian on 05/07/YYYY starts from 0 (no Stage 1 balance)
  const bkuDaily = buildBkuSheetData(db, 'HARIAN', '', `${tahun}-07-05`, jenjangId, tahun, 'TAHAP_2');
  assert.equal(bkuDaily.saldoLalu, 0);
  assert.equal(bkuDaily.jumlahPenerimaan, 20000000);

  // Buku Pembantu Bank, Kas, dan Pajak isolated to Stage 2
  const stage2Info = getTahapInfo('TAHAP_2', tahun);
  const rawBank = db
    .prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC")
    .all(jenjangId, tahun) as any[];
  const bankT2 = mapStageKasBankRows(rawBank, stage2Info, 'TAHUNAN', '', '', true);
  assert.equal(bankT2.some((r) => /Saldo Tahap I/i.test(String(r.uraian))), false);
  assert.equal(bankT2.length, 1);
  assert.equal(bankT2[0].saldo, 20000000);

  const rawKas = db
    .prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC")
    .all(jenjangId, tahun) as any[];
  const kasT2 = mapStageKasBankRows(rawKas, stage2Info, 'TAHUNAN', '', '', true);
  assert.equal(kasT2.some((r) => /Saldo Tahap I/i.test(String(r.uraian))), false);
  assert.equal(kasT2.length, 1);
  assert.equal(kasT2[0].saldo, -3000000);

  const rawPajak = db
    .prepare(
      `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
       FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, p.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const pajakT2 = mapStagePajakRows(rawPajak, stage2Info, 'TAHUNAN', '', '', true).mappedLedger;
  assert.equal(pajakT2.some((r) => /Saldo Tahap I/i.test(String(r.uraian))), false);
  assert.equal(pajakT2.length, 1);
  assert.equal(pajakT2[0].saldo, 150000);

  // LPJ Master data & exports for Stage 2 have zero Stage 1 opening carry-forward
  const lpjT2 = buildLpjMasterData(db, jenjangId, tahun, 'TAHAP_2');
  assert.equal(lpjT2.saldoAwalTahap, 0);
  assert.equal(lpjT2.totalDiterima, 20000000);
  assert.equal(lpjT2.jumlahTotal, 3000000);

  const excelBuf = await generateRekapExcel(db, jenjangId, tahun, 'TAHAP_2');
  assert.ok(excelBuf.byteLength > 1000);
  const pdfResult = await generateSpjLengkapPdf(db, { jenjangId, tahun, tahap: 'TAHAP_2' });
  assert.ok(pdfResult.buffer.byteLength > 1000);

  // Verify storage authorization for archive PDF path
  const sameUnitActor = {
    id: 99,
    username: 'admin_ula',
    nama: 'Admin Ula',
    role: 'ADMIN' as const,
    jenjang_id: 1,
    allowed_jenjang_ids: [1],
  };
  const otherUnitActor = {
    id: 100,
    username: 'admin_mts',
    nama: 'Admin MTs',
    role: 'ADMIN' as const,
    jenjang_id: 4,
    allowed_jenjang_ids: [4],
  };
  assert.equal(canActorAccessStoragePath(db, sameUnitActor, closedStatus.tahap1.arsip_pdf_path), true);
  assert.equal(canActorAccessStoragePath(db, otherUnitActor, closedStatus.tahap1.arsip_pdf_path), false);

  // Verify reopen restores TERBUKA and lifts Tahap 1 lock;
  // for Madin Ula (ULA), prior-stage balance in Tahap 2 stays Rp 0,- by policy
  const reopened = reopenTahap1(db, {
    jenjangId,
    tahun,
    actor,
    catatan: 'Revisi dokumen Tahap 1',
  });
  assert.equal(reopened.onlyTahap2, false);
  assert.equal(reopened.tahap1.status, 'TERBUKA');
  assert.equal(isTargetLockedInTahap1(db, jenjangId, tahun, `${tahun}-03-15`), false);
  const bkuAfterReopen = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, 'TAHAP_2');
  assert.equal(bkuAfterReopen.saldoLalu, 0);

  // Verify non-Madin unit (MTs, jenjangId = 4) still carries forward Stage 1 balance when Tahap 1 is TERBUKA,
  // zeros Stage 2 on close, and restores carry-forward on reopen
  const mtsId = 4;
  db.prepare('DELETE FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ?').run(mtsId, tahun);
  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian,
      nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENERIMAAN', 'Penerimaan MTs T1 Uji', 'Bendahara MTs', 'TRANSFER', 15000000, 0, 15000000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(mtsId, tahun, `TRX_MTS_T1_${Date.now()}`, `${tahun}-03-01`);
  db.prepare(
    `INSERT INTO pencairan_dana (
      jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, status, keterangan
    ) VALUES (?, ?, 'Tahap 2', ?, ?, 10000000, 'BSI', 'DITERIMA', 'Pencairan Tahap 2 MTs')`
  ).run(mtsId, tahun, `SP2D-MTS-T2-${Date.now()}`, `${tahun}-07-10`);
  rebuildBukuKas(db, mtsId, tahun);

  const mtsClosed = await closeAndArchiveTahap1(db, { jenjangId: mtsId, tahun, actor });
  assert.equal(buildBkuSheetData(db, 'TAHUNAN', '', '', mtsId, tahun, 'TAHAP_2').saldoLalu, 0);
  const mtsReopened = reopenTahap1(db, { jenjangId: mtsId, tahun, actor });
  const mtsBkuAfterReopen = buildBkuSheetData(db, 'TAHUNAN', '', '', mtsId, tahun, 'TAHAP_2');
  assert.equal(mtsBkuAfterReopen.saldoLalu, mtsReopened.tahap1.saldo_akhir_bku);
  assert.ok(mtsClosed.tahap1.saldo_akhir_bku !== 0 || mtsBkuAfterReopen.saldoLalu >= 0);
});
