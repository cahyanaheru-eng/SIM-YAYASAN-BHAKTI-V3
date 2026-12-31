import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-transaksi-excel-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const tahapMod = await import('./tahapLifecycle.ts');
const excelMod = await import('./transaksiExcel.ts');

const { getDb, ensureDirectories } = dbMod;
const { closeAndArchiveTahap1 } = tahapMod;
const { buildPengeluaranExcelTemplate, importPengeluaranFromWorkbook } = excelMod;

test.before(() => {
  ensureDirectories();
  getDb();
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('buildPengeluaranExcelTemplate creates 2 sheets tailored to Madin (RKB) and non-Madin units', async () => {
  const db = getDb();

  const ulaTpl = await buildPengeluaranExcelTemplate(db, 1, 2026);
  assert.match(ulaTpl.filename, /Template_Transaksi_Pengeluaran_ULA_2026\.xlsx$/);
  const wbUla = new ExcelJS.Workbook();
  await wbUla.xlsx.load(ulaTpl.buffer as any);

  const wsUla = wbUla.getWorksheet('Transaksi Pengeluaran');
  const refUla = wbUla.getWorksheet('Referensi & Petunjuk');
  assert.ok(wsUla, 'Sheet Transaksi Pengeluaran harus ada');
  assert.ok(refUla, 'Sheet Referensi & Petunjuk harus ada');
  assert.equal(wsUla.getCell('B4').value, 'No. Transaksi');
  assert.equal(wsUla.getCell('J4').value, 'Metode Pembayaran');
  assert.equal(wsUla.getCell('P4').value, 'Jenis Pajak');

  let foundRkbPos = false;
  refUla.eachRow((r) => {
    const val = String(r.getCell(1).value || '');
    if (val.includes('RKB-01')) foundRkbPos = true;
  });
  assert.equal(foundRkbPos, true, 'Referensi ULA harus memuat kode Pos RKB-01..08');

  const pkbmTpl = await buildPengeluaranExcelTemplate(db, 3, 2026);
  assert.match(pkbmTpl.filename, /Template_Transaksi_Pengeluaran_PKBM_2026\.xlsx$/);
  const wbPkbm = new ExcelJS.Workbook();
  await wbPkbm.xlsx.load(pkbmTpl.buffer as any);
  const refPkbm = wbPkbm.getWorksheet('Referensi & Petunjuk');
  assert.ok(refPkbm);
  let hasRkbInPkbm = false;
  refPkbm.eachRow((r) => {
    const val = String(r.getCell(1).value || '');
    if (val.includes('RKB-01')) hasRkbInPkbm = true;
  });
  assert.equal(hasRkbInPkbm, false, 'Unit non-Madin tidak memakai kode RKB NPHD');
});

test('importPengeluaranFromWorkbook supports preview, multi-item grouping, tax, kwitansi, nota, and BKU sync', async () => {
  const db = getDb();
  const jenjangId = 1; // ULA
  const tahun = 2026;
  const actor = db.prepare('SELECT id FROM pengguna LIMIT 1').get() as { id: number };
  assert.ok(actor);

  const countBefore = (
    db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ? AND jenis_transaksi = 'PENGELUARAN'`).get(jenjangId) as { c: number }
  ).c;

  // Build workbook from template and populate rows
  const { buffer } = await buildPengeluaranExcelTemplate(db, jenjangId, tahun);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet('Transaksi Pengeluaran')!;

  // Replace sample rows 5 & 6 and add row 7 (rows 5 & 6 share explicit No. Transaksi -> 1 multi-item tx)
  ws.getRow(5).values = [
    1,
    'BATCH-ATK-001',
    '2026-08-12',
    'RKB-05',
    '',
    'Belanja ATK Madrasah',
    'Pembelian ATK & Kertas HVS',
    'Toko Berkah Stationery',
    'Tulungagung',
    'TUNAI',
    'Kertas HVS F4 70gr',
    4,
    'Rim',
    55000,
    0,
    'PPN',
    11,
  ];
  ws.getRow(6).values = [
    2,
    'BATCH-ATK-001',
    '2026-08-12',
    'RKB-05',
    '',
    'Belanja ATK Madrasah',
    'Pembelian ATK & Kertas HVS',
    'Toko Berkah Stationery',
    'Tulungagung',
    'TUNAI',
    'Tinta Printer Hitam',
    2,
    'Botol',
    90000,
    0,
    'PPN',
    11,
  ];
  ws.getRow(7).values = [
    3,
    'AUTO',
    '2026-08-14',
    'RKB-07',
    '',
    'Operasional Manajemen BPPDGS',
    'Pengadaan Map & Materai',
    'Koperasi Maju',
    'Kec. Bandung',
    'TRANSFER',
    'Map & Materai 10000',
    10,
    'Lembar',
    12000,
    0,
    'NON_PAJAK',
    0,
  ];

  const previewRes = importPengeluaranFromWorkbook(db, actor.id, jenjangId, tahun, wb, {
    mode: 'preview',
    buatKwitansi: true,
    buatNota: true,
  });

  assert.equal(previewRes.ok, true);
  assert.equal(previewRes.totalRows, 3);
  assert.equal(previewRes.totalTransactions, 2);
  assert.equal(previewRes.validCount, 2);
  assert.equal(previewRes.errorCount, 0);

  // Group 1: (4*55000 + 2*90000) = 400.000, PPN 11% = 44.000 -> total = 444.000
  const expectedUraian1 =
    'Pembayaran Kertas HVS F4 70gr, Tinta Printer Hitam Toko Berkah Stationery Pada Tanggal : 12/08/2026';
  const expectedUraian2 =
    'Pembayaran Map & Materai 10000 Koperasi Maju Pada Tanggal : 14/08/2026';
  assert.equal(previewRes.rows[0].items.length, 2);
  assert.equal(previewRes.rows[0].subtotal, 400000);
  assert.equal(previewRes.rows[0].pajak, 44000);
  assert.equal(previewRes.rows[0].total_dibayar, 444000);
  assert.equal(previewRes.rows[0].nomor_transaksi, 'BATCH-ATK-001');
  assert.equal(previewRes.rows[0].uraian, expectedUraian1);

  // Group 2: 10*12000 = 120.000
  assert.equal(previewRes.rows[1].auto_number, true);
  assert.equal(previewRes.rows[1].total_dibayar, 120000);
  assert.equal(previewRes.rows[1].metode_pembayaran, 'TRANSFER');
  assert.equal(previewRes.rows[1].uraian, expectedUraian2);

  // Verify preview wrote nothing to database
  const countAfterPreview = (
    db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ? AND jenis_transaksi = 'PENGELUARAN'`).get(jenjangId) as { c: number }
  ).c;
  assert.equal(countAfterPreview, countBefore);

  // Now commit
  const commitRes = importPengeluaranFromWorkbook(db, actor.id, jenjangId, tahun, wb, {
    mode: 'commit',
    buatKwitansi: true,
    buatNota: true,
  });
  assert.equal(commitRes.ok, true);
  assert.equal(commitRes.imported, 2);
  assert.equal(commitRes.totalNominal, 564000);

  const trx1 = db
    .prepare('SELECT * FROM transaksi WHERE jenjang_id = ? AND nomor_transaksi = ?')
    .get(jenjangId, 'BATCH-ATK-001') as any;
  assert.ok(trx1);
  assert.equal(trx1.total_dibayar, 444000);
  assert.equal(trx1.uraian, expectedUraian1);

  const trx1Items = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(trx1.id) as any[];
  assert.equal(trx1Items.length, 2);

  const trx1Kwt = db.prepare('SELECT * FROM kwitansi WHERE transaksi_id = ?').get(trx1.id) as any;
  const trx1Nota = db.prepare('SELECT * FROM nota WHERE transaksi_id = ?').get(trx1.id) as any;
  const trx1Tax = db.prepare('SELECT * FROM pajak WHERE transaksi_id = ?').get(trx1.id) as any;
  const trx1Bku = db.prepare("SELECT * FROM buku_kas WHERE transaksi_id = ? AND jenis_buku = 'BKU'").get(trx1.id) as any;
  assert.ok(trx1Kwt && trx1Kwt.jumlah_angka === 444000);
  assert.equal(trx1Kwt.untuk_pembayaran, expectedUraian1);
  assert.ok(trx1Nota && trx1Nota.total === 444000);
  assert.ok(trx1Tax && trx1Tax.jumlah_pajak === 44000);
  assert.ok(trx1Bku && trx1Bku.pengeluaran === 444000);
  assert.equal(trx1Bku.uraian, expectedUraian1);
});

test('importPengeluaranFromWorkbook enforces closed Tahap 1 guard, allocation overrun guard, and atomic zero-partial rollback', async () => {
  const db = getDb();
  const jenjangId = 2; // WST
  const tahun = 2026;
  const actor = db.prepare('SELECT id, nama FROM pengguna LIMIT 1').get() as { id: number; nama: string };

  // Add tight alokasi, record Tahap 2 pencairan, and close Tahap 1 for jenjangId = 2
  const kat = db.prepare('SELECT id, kode_kategori FROM kategori_belanja WHERE aktif = 1 LIMIT 1').get() as any;
  db.prepare(
    `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kode_anggaran, kategori_id, nama_kegiatan, jumlah_anggaran)
     VALUES (?, ?, 'ALOK-TEST-01', ?, 'Kegiatan Terbatas', 100000)`
  ).run(jenjangId, tahun, kat.id);

  db.prepare(
    `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, status, keterangan)
     VALUES (?, ?, 'Tahap 2', 'SP2D-T2-TEST', '2026-07-05', 5000000, 'BSI', 'DITERIMA', 'Pencairan Tahap 2 Test')`
  ).run(jenjangId, tahun);

  await closeAndArchiveTahap1(db, {
    jenjangId,
    tahun,
    actor: { id: actor.id, nama: actor.nama || 'Tester' },
    catatan: 'Tutup Tahap I Test',
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Transaksi Pengeluaran');
  ws.getRow(1).values = [
    'No',
    'No. Transaksi',
    'Tanggal (YYYY-MM-DD)',
    'Kode Kategori',
    'Kode Alokasi / Kegiatan',
    'Nama Kegiatan',
    'Uraian Transaksi',
    'Nama Toko / Penerima',
    'Alamat Toko / Penerima',
    'Metode Pembayaran',
    'Nama Barang / Jasa',
    'Volume',
    'Satuan',
    'Harga Satuan (Rp)',
    'Diskon (Rp)',
    'Jenis Pajak',
    'Tarif Pajak (%)',
  ];
  // Row 2: Valid Tahap 2 row
  ws.getRow(2).values = [
    1,
    'AUTO',
    '2026-08-05',
    kat.kode_kategori,
    'ALOK-TEST-01',
    'Kegiatan Terbatas',
    'Belanja Valid',
    'Toko Satu',
    'Tulungagung',
    'TUNAI',
    'Spidol',
    2,
    'Box',
    25000,
    0,
    'NON_PAJAK',
    0,
  ];
  // Row 3: Locked Tahap 1 date (2026-03-10) AND exceeds allocation (150.000 > remaining 50.000)
  ws.getRow(3).values = [
    2,
    'AUTO',
    '2026-03-10',
    kat.kode_kategori,
    'ALOK-TEST-01',
    'Kegiatan Terbatas',
    'Belanja Tahap 1 Terkunci',
    'Toko Dua',
    'Tulungagung',
    'TUNAI',
    'Banner',
    1,
    'Paket',
    150000,
    0,
    'NON_PAJAK',
    0,
  ];

  const countBefore = (
    db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ?`).get(jenjangId) as { c: number }
  ).c;

  const commitBlocked = importPengeluaranFromWorkbook(db, actor.id, jenjangId, tahun, wb, {
    mode: 'commit',
    allowOverrun: false,
  });
  assert.equal(commitBlocked.ok, false);
  assert.equal(commitBlocked.errorCount, 1);
  assert.equal(commitBlocked.imported, 0);
  assert.match(commitBlocked.rows[1].messages.join(' '), /Tahap I/);
  assert.match(commitBlocked.rows[1].messages.join(' '), /melebihi sisa alokasi/);

  const countAfter = (
    db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ?`).get(jenjangId) as { c: number }
  ).c;
  assert.equal(countAfter, countBefore, 'Jika ada 1 baris error, baris valid pun tidak boleh masuk sebagian');

  // Fix row 3 date to Tahap 2 and allowOverrun: true -> should succeed with WARNING
  ws.getCell('C3').value = '2026-08-06';
  const commitOverrun = importPengeluaranFromWorkbook(db, actor.id, jenjangId, tahun, wb, {
    mode: 'commit',
    allowOverrun: true,
  });
  assert.equal(commitOverrun.ok, true);
  assert.equal(commitOverrun.warningCount, 1);
  assert.equal(commitOverrun.imported, 2);
  assert.equal(commitOverrun.rows[1].melebihi_alokasi, true);
});
