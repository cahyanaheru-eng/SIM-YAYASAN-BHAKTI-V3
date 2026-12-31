import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import {
  buildDaftarNilaiHarianExcelBuffer,
  buildDaftarNilaiHarianPdfBuffer,
  loadDaftarNilaiHarianData,
} from './daftarNilaiHarian.ts';

function openTempCopyDb(): { db: Database.Database; cleanup: () => void } {
  const srcPath = path.resolve(process.cwd(), 'SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nilai-harian-test-'));
  const dstPath = path.join(tmpDir, 'test.db');
  fs.copyFileSync(srcPath, dstPath);
  const wal = `${srcPath}-wal`;
  const shm = `${srcPath}-shm`;
  if (fs.existsSync(wal)) fs.copyFileSync(wal, `${dstPath}-wal`);
  if (fs.existsSync(shm)) fs.copyFileSync(shm, `${dstPath}-shm`);
  const db = new Database(dstPath);
  db.pragma('foreign_keys = ON');
  return {
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('loadDaftarNilaiHarianData, Excel multi-sheet (No, NIS, Nama, Keterangan + 5 blank cols), and F4 PDF generation', async () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    const mts = db.prepare("SELECT id FROM jenjang WHERE kode = 'MTS'").get() as { id: number };
    assert.ok(mts);

    db.prepare('DELETE FROM siswa WHERE jenjang_id = ?').run(mts.id);
    db.prepare('DELETE FROM santri_kelas WHERE jenjang_id = ?').run(mts.id);

    const k1 = Number(
      db
        .prepare(
          `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, wali_kelas, kapasitas, tingkat_urutan, aktif)
           VALUES (?, 2026, 'Kelas 7', 'VII-A', 'Ust. Ahmad', 32, 1, 1)`
        )
        .run(mts.id).lastInsertRowid
    );
    const k2 = Number(
      db
        .prepare(
          `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, wali_kelas, kapasitas, tingkat_urutan, aktif)
           VALUES (?, 2026, 'Kelas 8', 'VIII-A', 'Ust. Budi', 32, 2, 1)`
        )
        .run(mts.id).lastInsertRowid
    );

    const insSiswa = db.prepare(
      `INSERT INTO siswa (jenjang_id, tahun, kelas_id, nis, nama, jenis_kelamin, status)
       VALUES (?, 2026, ?, ?, ?, ?, ?)`
    );
    insSiswa.run(mts.id, k1, '121235040041260002', 'Zaki Mubarak', 'L', 'AKTIF');
    insSiswa.run(mts.id, k1, '121235040041260001', 'Alya Zahra', 'P', 'AKTIF');
    insSiswa.run(mts.id, k1, '121235040041260003', 'Pindahan Keluar', 'L', 'PINDAH');

    // Add 45 students to class VIII-A to verify multi-page PDF overflow handling
    for (let i = 1; i <= 45; i++) {
      insSiswa.run(
        mts.id,
        k2,
        `12123504004126${String(10 + i).padStart(4, '0')}`,
        `Siswa VIII-A #${String(i).padStart(2, '0')}`,
        i % 2 === 0 ? 'P' : 'L',
        'AKTIF'
      );
    }

    // 1. Single class, active only
    const single = loadDaftarNilaiHarianData(db, mts.id, {
      tahun: 2026,
      semester: 'GANJIL',
      kelasId: k1,
      allClasses: false,
      mapel: 'Matematika',
      guru: 'Siti Rahma, S.Pd',
      extraRows: 3,
      includeAllStatus: false,
    });
    assert.equal(single.sheets.length, 1);
    assert.equal(single.sheets[0].siswa.length, 2);
    // Alphabetical ordering
    assert.equal(single.sheets[0].siswa[0].nama, 'Alya Zahra');
    assert.equal(single.sheets[0].siswa[1].nama, 'Zaki Mubarak');
    assert.equal(single.meta.blank_cols, 5);

    // 2. All classes Excel workbook (2 tabs: VII-A and VIII-A)
    const all = loadDaftarNilaiHarianData(db, mts.id, {
      tahun: 2026,
      semester: 'GANJIL',
      allClasses: true,
      mapel: 'Matematika',
      guru: 'Siti Rahma, S.Pd',
      extraRows: 2,
      includeAllStatus: false,
    });
    assert.equal(all.sheets.length, 2);

    const xlsxBuf = await buildDaftarNilaiHarianExcelBuffer(all.meta, all.sheets);
    assert.equal(xlsxBuf[0], 0x50); // P
    assert.equal(xlsxBuf[1], 0x4b); // K

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as any);
    assert.equal(wb.worksheets.length, 2);
    assert.equal(wb.worksheets[0].name, 'VII-A');
    assert.equal(wb.worksheets[1].name, 'VIII-A');

    const s1 = wb.worksheets[0];
    assert.equal(s1.getCell('A9').value, 'No');
    assert.equal(s1.getCell('B9').value, 'NIS');
    assert.equal(s1.getCell('C9').value, 'Nama');
    assert.equal(s1.getCell('D9').value, 'Keterangan');
    // Verify 5 blank columns (D..H = cols 4..8) on row 11
    assert.equal(s1.getCell('A11').value, 1);
    assert.equal(s1.getCell('B11').value, '121235040041260001');
    assert.equal(s1.getCell('C11').value, 'Alya Zahra');
    for (let col = 4; col <= 8; col++) {
      assert.equal(s1.getCell(11, col).value, '');
    }

    // 3. Multi-page F4 PDF (VII-A = 1 page, VIII-A = 45 rows -> 2 pages => total >= 3 pages)
    const pdfBuf = await buildDaftarNilaiHarianPdfBuffer(all.meta, all.sheets);
    const pdfAscii = pdfBuf.toString('latin1');
    assert.ok(pdfAscii.startsWith('%PDF-'));
    assert.ok(pdfAscii.includes('609.45'), 'PDF must use F4 width 609.45pt');
    assert.ok(pdfAscii.includes('935.43'), 'PDF must use F4 height 935.43pt');
    const pages = pdfAscii.match(/\/Type\s*\/Page\b/g) || [];
    assert.ok(pages.length >= 3, `Expected at least 3 F4 PDF pages for VII-A + 45-row VIII-A, got ${pages.length}`);

    // 4. Verify includeAllStatus brings back PINDAH student
    const withPindah = loadDaftarNilaiHarianData(db, mts.id, {
      tahun: 2026,
      kelasId: k1,
      includeAllStatus: true,
    });
    assert.equal(withPindah.sheets[0].siswa.length, 3);
  } finally {
    cleanup();
  }
});
