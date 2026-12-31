import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import Database from 'better-sqlite3';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkas-import-test-'));
const testDbPath = path.join(tmpDir, 'test.db');
const liveDbPath = path.resolve('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db');
if (fs.existsSync(liveDbPath)) {
  fs.copyFileSync(liveDbPath, testDbPath);
}
process.env.SPJ_DB_PATH = testDbPath;
process.env.SPJ_STORAGE_DIR = path.join(tmpDir, 'storage');

const { getDb, auditDatabaseCorrelation } = await import('./db.ts');
const {
  buildArkasImportTemplate,
  commitArkasImport,
  parseIndoDate,
  parseIndoNumber,
  previewArkasImport,
} = await import('./arkasImport.ts');

async function buildSamplePdf(lines: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.font('Helvetica').fontSize(9);
    for (const line of lines) {
      doc.text(line, { width: 520 });
      doc.moveDown(0.35);
    }
    doc.end();
  });
}

test('1. parseIndoNumber & parseIndoDate handle Indonesian formats cleanly', () => {
  assert.equal(parseIndoNumber('Rp 1.500.000,00'), 1500000);
  assert.equal(parseIndoNumber('2.750.000,-'), 2750000);
  assert.equal(parseIndoNumber('1,250,000.50'), 1250000.5);
  assert.equal(parseIndoNumber('(500.000)'), -500000);
  assert.equal(parseIndoNumber('-'), 0);

  assert.deepEqual(parseIndoDate('15 Des 2026'), { iso: '2026-12-15', valid: true });
  assert.deepEqual(parseIndoDate('05/08/2026'), { iso: '2026-08-05', valid: true });
  assert.deepEqual(parseIndoDate('2026-12-23'), { iso: '2026-12-23', valid: true });
  assert.equal(parseIndoDate('32/13/2026').valid, false);
});

test('2. Excel RKAS & BKU templates round-trip through preview + safe auto-backup commit', async () => {
  const db = getDb();
  const pkbmId = 3;
  const beforeKk = (db.prepare('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = 2026').get(pkbmId) as any).c;
  const beforeTrx = (db.prepare('SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ? AND tahun = 2026').get(pkbmId) as any).c;

  // RKAS template preview & commit
  const rkasTpl = await buildArkasImportTemplate(db, pkbmId, 2026, 'RKAS');
  const rkasPrev = await previewArkasImport(db, pkbmId, 2026, {
    originalname: rkasTpl.filename,
    buffer: rkasTpl.buffer,
    size: rkasTpl.buffer.length,
  });
  assert.equal(rkasPrev.ok, true);
  assert.equal(rkasPrev.sourceFormat, 'EXCEL');
  assert.equal(rkasPrev.detectedDocType, 'RKAS');
  assert.ok(rkasPrev.rows.length >= 1);

  // RECONCILE_ONLY must NOT change database
  const recon = await commitArkasImport(db, pkbmId, 2026, 1, {
    docType: 'RKAS',
    syncMode: 'RECONCILE_ONLY',
    fileName: rkasTpl.filename,
    rows: rkasPrev.rows,
  });
  assert.equal(recon.inserted, 0);
  const afterReconKk = (db.prepare('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = 2026').get(pkbmId) as any).c;
  assert.equal(afterReconKk, beforeKk);

  // UPSERT_SAFE commit MUST backup first and preserve existing rows
  const committed = await commitArkasImport(db, pkbmId, 2026, 1, {
    docType: 'RKAS',
    syncMode: 'UPSERT_SAFE',
    fileName: rkasTpl.filename,
    updatePaguIfDifferent: false,
    rows: rkasPrev.rows,
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.inserted, 1);
  assert.ok(committed.backupFile.startsWith('pre_import_arkas_RKAS_PKBM_2026_'));
  const afterKk = (db.prepare('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = 2026').get(pkbmId) as any).c;
  assert.equal(afterKk, beforeKk + 1);

  // Duplicate check on re-preview
  const rkasRePrev = await previewArkasImport(db, pkbmId, 2026, {
    originalname: rkasTpl.filename,
    buffer: rkasTpl.buffer,
    size: rkasTpl.buffer.length,
  });
  assert.equal(rkasRePrev.rows[0].action, 'DUPLIKAT');
  assert.equal(rkasRePrev.rows[0].selected, false);

  // BKU template preview & commit
  const bkuTpl = await buildArkasImportTemplate(db, pkbmId, 2026, 'BKU');
  const bkuPrev = await previewArkasImport(db, pkbmId, 2026, {
    originalname: bkuTpl.filename,
    buffer: bkuTpl.buffer,
    size: bkuTpl.buffer.length,
  });
  assert.equal(bkuPrev.detectedDocType, 'BKU');
  assert.equal(bkuPrev.rows.length, 1);
  assert.equal(bkuPrev.rows[0].action, 'BARU');

  const bkuCommit = await commitArkasImport(db, pkbmId, 2026, 1, {
    docType: 'BKU',
    syncMode: 'INSERT_ONLY',
    fileName: bkuTpl.filename,
    rows: bkuPrev.rows,
  });
  assert.equal(bkuCommit.inserted, 1);
  const afterTrx = (db.prepare('SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ? AND tahun = 2026').get(pkbmId) as any).c;
  assert.equal(afterTrx, beforeTrx + 1);

  // Verify ledger & correlation stay healthy (BKU == KAS + BANK, kwitansi & detail exist)
  const audit = auditDatabaseCorrelation(db, pkbmId, 2026);
  const trxIntegrity = audit.checks.find((c) => c.kode === 'INTEGRITAS_TRANSAKSI');
  assert.ok(trxIntegrity && trxIntegrity.status !== 'ERROR', trxIntegrity?.detail);
});

test('3. PDF ARKAS 4 Kertas Kerja & BKU parse cleanly locally via pdfjs-dist', async () => {
  const db = getDb();
  const rkasPdfBuf = await buildSamplePdf([
    'KERTAS KERJA RKAS BOSP TAHUN ANGGARAN 2026',
    'Nama Satuan Pendidikan : PKBM Miftahul Ulum',
    'NPSN : P9980142',
    'Sumber Dana : BOP Kesetaraan Reguler 2026',
    '03.03.05 Pelaksanaan Pembelajaran Tutorial & Vokasi',
    '5.1.02.01.01.0024 Belanja Alat/Bahan untuk Kegiatan Kantor',
    '1. Bahan Praktik Komputer Warga Belajar Paket C 4 Paket 350.000 1.400.000',
    '07.12.01 Pembayaran Honorarium Pendidik Non-ASN',
    '5.1.02.02.01.0013 Belanja Jasa Tenaga Pendidikan',
    '2. Honorarium Tutor Tambahan Desember 2026 2 Bulan 750.000 1.500.000',
    'JUMLAH TOTAL 2.900.000',
  ]);
  const rkasPdfPrev = await previewArkasImport(db, 3, 2026, {
    originalname: 'Kertas_Kerja_RKAS_PKBM_Des_2026.pdf',
    buffer: rkasPdfBuf,
    size: rkasPdfBuf.length,
  });
  assert.equal(rkasPdfPrev.sourceFormat, 'PDF');
  assert.equal(rkasPdfPrev.detectedDocType, 'RKAS');
  assert.equal(rkasPdfPrev.metadata.npsn, 'P9980142');
  assert.ok(rkasPdfPrev.rows.length >= 2, `Expected >=2 RKAS PDF rows, got ${rkasPdfPrev.rows.length}`);
  assert.ok(rkasPdfPrev.rows.some((r) => r.is_honor === true));

  const bkuPdfBuf = await buildSamplePdf([
    'BUKU KAS UMUM (BKU) PENATAUSAHAAN',
    'BULAN : DESEMBER 2026',
    'Nama Sekolah : PKBM Miftahul Ulum NPSN : P9980142',
    'Tanggal No Bukti Uraian Penerimaan Pengeluaran Saldo',
    '05-12-2026 BPU99 Pembelian Spidol dan Kertas A4 Tutorial 0 325.000 2.175.000',
    '10-12-2026 BNU88 Tarik Tunai Bank Jatim Operasional 1.000.000 0 2.175.000',
  ]);
  const bkuPdfPrev = await previewArkasImport(db, 3, 2026, {
    originalname: 'BKU_PKBM_Desember_2026.pdf',
    buffer: bkuPdfBuf,
    size: bkuPdfBuf.length,
  });
  assert.equal(bkuPdfPrev.sourceFormat, 'PDF');
  assert.equal(bkuPdfPrev.detectedDocType, 'BKU');
  assert.ok(bkuPdfPrev.rows.length >= 2, `Expected >=2 BKU PDF rows, got ${bkuPdfPrev.rows.length}`);
  assert.equal(bkuPdfPrev.rows[0].tanggal, '2026-12-05');
  assert.equal(bkuPdfPrev.rows[0].pengeluaran, 325000);
  assert.equal(bkuPdfPrev.rows[1].sub_jenis, 'TARIK_TUNAI');
});

test.after(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
});
