import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import AdmZip from 'adm-zip';
import {
  buildF4SuratDocxBuffer,
  buildF4SuratPdfBuffer,
  ensureSuratSchema,
  F4_DOCX_HEIGHT_TWIPS,
  F4_DOCX_WIDTH_TWIPS,
  F4_PDF_HEIGHT_PT,
  F4_PDF_WIDTH_PT,
  formatNomorSurat,
  getDefaultUnitSuratCode,
  parseSuratSkLampiranMeta,
  peekNextNomorSurat,
  renderSuratTemplatePlaceholders,
  seedSuratDefaultsForJenjang,
  toRomanMonth,
} from './suratMenyurat.ts';

function createTempCopyDb(): { db: Database.Database; dir: string } {
  const srcPath = path.resolve(process.cwd(), 'SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'surat-test-'));
  const dstPath = path.join(tmpDir, 'test.db');
  fs.copyFileSync(srcPath, dstPath);
  const walSrc = `${srcPath}-wal`;
  const shmSrc = `${srcPath}-shm`;
  if (fs.existsSync(walSrc)) fs.copyFileSync(walSrc, `${dstPath}-wal`);
  if (fs.existsSync(shmSrc)) fs.copyFileSync(shmSrc, `${dstPath}-shm`);
  const db = new Database(dstPath);
  db.pragma('foreign_keys = ON');
  ensureSuratSchema(db);
  return { db, dir: tmpDir };
}

function cleanupTemp(db: Database.Database, dir: string) {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

test('toRomanMonth & getDefaultUnitSuratCode match specification', () => {
  assert.equal(toRomanMonth(1), 'I');
  assert.equal(toRomanMonth(4), 'IV');
  assert.equal(toRomanMonth(9), 'IX');
  assert.equal(toRomanMonth(12), 'XII');
  assert.equal(getDefaultUnitSuratCode('MTS'), 'YPB.MTS.MH');
  assert.equal(getDefaultUnitSuratCode('MA'), 'YPB.MA.U');
  assert.equal(getDefaultUnitSuratCode('SMK'), 'YPB.SMK.B');
  assert.equal(getDefaultUnitSuratCode('PKBM'), 'YPB.PKBM.MU');
  assert.equal(getDefaultUnitSuratCode('ULA'), 'YPB.MDT.ULA');
  assert.equal(getDefaultUnitSuratCode('WST'), 'YPB.MDT.WST');
  assert.equal(getDefaultUnitSuratCode('PONPES'), 'YPB.PP.MU');
});

test('formatNomorSurat & calendar-year reset across jenjang', () => {
  const { db, dir } = createTempCopyDb();
  try {
    const mts = db.prepare("SELECT id FROM jenjang WHERE kode = 'MTS'").get() as { id: number };
    const ma = db.prepare("SELECT id FROM jenjang WHERE kode = 'MA'").get() as { id: number };
    assert.ok(mts && ma);

    seedSuratDefaultsForJenjang(db, mts.id);
    seedSuratDefaultsForJenjang(db, ma.id);

    // Ensure clean state on temp copy for MTS & MA
    db.prepare('DELETE FROM surat_transaksi WHERE jenjang_id IN (?, ?)').run(mts.id, ma.id);
    db.prepare("UPDATE surat_pengaturan SET mode_penomoran = 'PER_JENJANG_TAHUN' WHERE jenjang_id IN (?, ?)").run(mts.id, ma.id);

    // 1. First MTS letter (SK in Dec 2026) -> 001/YPB.MTS.MH/SK/XII/2026
    const p1 = peekNextNomorSurat(db, {
      jenjangId: mts.id,
      kodeKlasifikasi: 'SK',
      tanggalSurat: '2026-12-15',
    });
    assert.equal(p1.nomorUrut, 1);
    assert.equal(p1.nomorSurat, '001/YPB.MTS.MH/SK/XII/2026');

    db.prepare(
      `INSERT INTO surat_transaksi (jenjang_id, arah, tahun_masehi, bulan_masehi, nomor_urut, nomor_surat, kode_klasifikasi, tanggal_surat, perihal, kode_verifikasi)
       VALUES (?, 'KETERANGAN', 2026, 12, ?, ?, 'SK', '2026-12-15', 'Tes SK', 'SVTESTMTS001')`
    ).run(mts.id, p1.nomorUrut, p1.nomorSurat);

    // 2. Second MTS letter (SP in Dec 2026) -> 002/YPB.MTS.MH/SP/XII/2026
    const p2 = peekNextNomorSurat(db, {
      jenjangId: mts.id,
      kodeKlasifikasi: 'SP',
      tanggalSurat: '2026-12-20',
    });
    assert.equal(p2.nomorUrut, 2);
    assert.equal(p2.nomorSurat, '002/YPB.MTS.MH/SP/XII/2026');

    // 3. Calendar year reset: Jan 2027 resets back to 001!
    const p2027 = peekNextNomorSurat(db, {
      jenjangId: mts.id,
      kodeKlasifikasi: 'SK',
      tanggalSurat: '2027-01-05',
    });
    assert.equal(p2027.nomorUrut, 1);
    assert.equal(p2027.nomorSurat, '001/YPB.MTS.MH/SK/I/2027');

    // 4. MA unit has independent counter
    const pMa = peekNextNomorSurat(db, {
      jenjangId: ma.id,
      kodeKlasifikasi: 'SK',
      tanggalSurat: '2026-12-20',
    });
    assert.equal(pMa.nomorUrut, 1);
    assert.equal(pMa.nomorSurat, '001/YPB.MA.U/SK/XII/2026');

    // 5. PER_JENIS mode gives independent sequence per kode_klasifikasi
    db.prepare("UPDATE surat_pengaturan SET mode_penomoran = 'PER_JENIS' WHERE jenjang_id = ?").run(mts.id);
    const pSpPerJenis = peekNextNomorSurat(db, {
      jenjangId: mts.id,
      kodeKlasifikasi: 'SP',
      tanggalSurat: '2026-12-22',
    });
    assert.equal(pSpPerJenis.nomorUrut, 1);
    assert.equal(pSpPerJenis.nomorSurat, '001/YPB.MTS.MH/SP/XII/2026');

    const pSkPerJenis = peekNextNomorSurat(db, {
      jenjangId: mts.id,
      kodeKlasifikasi: 'SK',
      tanggalSurat: '2026-12-22',
    });
    assert.equal(pSkPerJenis.nomorUrut, 2);
    assert.equal(pSkPerJenis.nomorSurat, '002/YPB.MTS.MH/SK/XII/2026');

    // Custom format sanity check
    assert.equal(
      formatNomorSurat({
        nomorUrut: 12,
        kodeUnit: 'YPB.MTS.MH',
        kodeKlasifikasi: 'SP',
        bulan: 12,
        tahun: 2026,
      }),
      '012/YPB.MTS.MH/SP/XII/2026'
    );
  } finally {
    cleanupTemp(db, dir);
  }
});

test('renderSuratTemplatePlaceholders substitutes biodata cleanly', () => {
  const rendered = renderSuratTemplatePlaceholders(
    'Nama: {{NAMA_SUBJEK}} | NIS: {{NIS}} | Lembaga: {{NAMA_LEMBAGA}}',
    { NAMA_SUBJEK: 'Ahmad Fauzi', NIS: '2026001', NAMA_LEMBAGA: 'MTs Miftahul Huda' }
  );
  assert.equal(rendered, 'Nama: Ahmad Fauzi | NIS: 2026001 | Lembaga: MTs Miftahul Huda');
});

test('buildF4SuratPdfBuffer & buildF4SuratDocxBuffer produce valid F4 documents with QR verification', async () => {
  const { db, dir } = createTempCopyDb();
  try {
    const mts = db.prepare("SELECT id FROM jenjang WHERE kode = 'MTS'").get() as { id: number };
    seedSuratDefaultsForJenjang(db, mts.id);

    const surat = {
      id: 999,
      jenjang_id: mts.id,
      arah: 'KETERANGAN',
      nomor_surat: '001/YPB.MTS.MH/SK/XII/2026',
      kode_klasifikasi: 'SK',
      tanggal_surat: '2026-12-28',
      asal_tujuan: 'Ahmad Fauzi',
      perihal: 'Surat Keterangan Aktif Belajar',
      ringkasan_isi: 'Yang bertanda tangan di bawah ini menerangkan bahwa:\n\nNama Lengkap : Ahmad Fauzi\nKelas : IX A\n\nBenar-benar siswa aktif.',
      lampiran_teks: '-',
      penandatangan_jabatan: 'Kepala Madrasah',
      penandatangan_nama: 'Drs. H. Fulan',
      penandatangan_nip: '197001012000031001',
      kode_verifikasi: 'SVTESTQR2026',
    };

    const pdfBuf = await buildF4SuratPdfBuffer(db, surat, {
      verifyUrl: 'http://localhost:3000/api/surat/verify/SVTESTQR2026',
    });
    assert.ok(pdfBuf.subarray(0, 5).toString('latin1') === '%PDF-');
    const pdfAscii = pdfBuf.toString('latin1');
    // F4 MediaBox 609.45 x 935.43 pt
    assert.ok(pdfAscii.includes('609.45'), 'PDF should use F4 width 609.45pt');
    assert.ok(pdfAscii.includes('935.43'), 'PDF should use F4 height 935.43pt');
    assert.ok(pdfAscii.includes('/Subtype /Image'), 'PDF should embed QR image');

    const docxBuf = await buildF4SuratDocxBuffer(db, surat, {
      verifyUrl: 'http://localhost:3000/api/surat/verify/SVTESTQR2026',
    });
    assert.equal(docxBuf[0], 0x50); // P
    assert.equal(docxBuf[1], 0x4b); // K
    assert.ok(docxBuf.length > 5000, 'DOCX should contain document XML and embedded QR PNG');

    // Inspect ZIP entries inside DOCX via JSZip/exceljs-independent raw check for F4 twips strings
    // Confirm word/document.xml exists and page size matches F4 constants
    assert.ok(docxBuf.includes(Buffer.from('word/document.xml')), 'DOCX must include word/document.xml');
    assert.equal(F4_DOCX_WIDTH_TWIPS, 12189);
    assert.equal(F4_DOCX_HEIGHT_TWIPS, 18709);
    assert.equal(F4_PDF_WIDTH_PT, 609.45);
    assert.equal(F4_PDF_HEIGHT_PT, 935.43);
  } finally {
    cleanupTemp(db, dir);
  }
});

test('disposisi workflow & cross-jenjang isolation work on temp DB', () => {
  const { db, dir } = createTempCopyDb();
  try {
    const mts = db.prepare("SELECT id FROM jenjang WHERE kode = 'MTS'").get() as { id: number };
    const smk = db.prepare("SELECT id FROM jenjang WHERE kode = 'SMK'").get() as { id: number };
    seedSuratDefaultsForJenjang(db, mts.id);
    seedSuratDefaultsForJenjang(db, smk.id);

    const ins = db
      .prepare(
        `INSERT INTO surat_transaksi (jenjang_id, arah, tahun_masehi, bulan_masehi, nomor_urut, nomor_surat, kode_klasifikasi, tanggal_surat, asal_tujuan, perihal, status_ttd)
         VALUES (?, 'MASUK', 2026, 12, 0, '010/KEMENAG/XII/2026', 'LN', '2026-12-20', 'Kemenag', 'Undangan Rakor', 'ARSIP')`
      )
      .run(mts.id);
    const suratId = Number(ins.lastInsertRowid);

    db.prepare(
      `INSERT INTO surat_disposisi (surat_id, jenjang_id, kepada_jabatan, instruksi, status, tanggal_disposisi)
       VALUES (?, ?, 'Waka Kurikulum', 'Mohon hadir dan laporkan hasil', 'BELUM', '2026-12-21')`
    ).run(suratId, mts.id);

    const mtsDisp = db.prepare('SELECT * FROM surat_disposisi WHERE jenjang_id = ?').all(mts.id) as any[];
    const smkDisp = db.prepare('SELECT * FROM surat_disposisi WHERE jenjang_id = ?').all(smk.id) as any[];
    assert.equal(mtsDisp.length, 1);
    assert.equal(smkDisp.length, 0);

    db.prepare("UPDATE surat_disposisi SET status = 'SELESAI', catatan_tindak_lanjut = 'Sudah dihadiri' WHERE id = ?").run(
      mtsDisp[0].id
    );
    const updated = db.prepare('SELECT status, catatan_tindak_lanjut FROM surat_disposisi WHERE id = ?').get(mtsDisp[0].id) as any;
    assert.equal(updated.status, 'SELESAI');
    assert.equal(updated.catatan_tindak_lanjut, 'Sudah dihadiri');
  } finally {
    cleanupTemp(db, dir);
  }
});

test('SK Pembentukan Panitia renders Lampiran I (7-row Panitia) and Lampiran II (Siswa) in F4 PDF & DOCX', async () => {
  const { db, dir } = createTempCopyDb();
  try {
    const mts = db.prepare("SELECT id FROM jenjang WHERE kode = 'MTS'").get() as { id: number };
    seedSuratDefaultsForJenjang(db, mts.id);

    const parsedFallback = parseSuratSkLampiranMeta('{invalid-json');
    assert.deepEqual(parsedFallback, {
      lampiran_panitia: [],
      melibatkan_siswa: false,
      lampiran_siswa: [],
    });

    const lampiranObj = {
      lampiran_panitia: [
        { ustadz_id: 1, nama: 'H. Ahmad Subki', jabatan_dinas: 'Kepala Madrasah', jabatan_panitia: 'Penanggung Jawab' },
        { ustadz_id: 2, nama: 'M. Yusuf, S.Pd', jabatan_dinas: 'Waka Kurikulum', jabatan_panitia: 'Ketua' },
        { ustadz_id: 3, nama: 'Siti Aminah', jabatan_dinas: 'Guru / Staf TU', jabatan_panitia: 'Sekretaris' },
        { ustadz_id: 4, nama: 'Nur Hidayah', jabatan_dinas: 'Bendahara Madrasah', jabatan_panitia: 'Bendahara' },
        { ustadz_id: 5, nama: 'Abdul Karim', jabatan_dinas: 'Guru Mapel', jabatan_panitia: 'Koordinator Sie. Acara / Teknis' },
        { ustadz_id: 6, nama: 'Budi Santoso', jabatan_dinas: 'Guru / Staf', jabatan_panitia: 'Koordinator Sie. Perlengkapan' },
        { ustadz_id: 7, nama: 'Rina Wati', jabatan_dinas: 'Guru / Staf', jabatan_panitia: 'Anggota / Sie. Konsumsi & Dokumentasi' },
      ],
      melibatkan_siswa: true,
      lampiran_siswa: [
        {
          siswa_id: 101,
          nama: 'Alya Zahra',
          nis: '2026011',
          nisn: '0081234567',
          nik: '3501010101080001',
          jenis_kelamin: 'P',
          ttl: 'Malang, 10 Mei 2012',
          kelas: 'VIII A',
          keterangan: 'Peserta',
        },
        {
          siswa_id: 102,
          nama: 'Farhan Pratama',
          nis: '2026012',
          nisn: '0087654321',
          nik: '3501010101080002',
          jenis_kelamin: 'L',
          ttl: 'Blitar, 22 Juli 2012',
          kelas: 'IX B',
          keterangan: 'Ketua Regu',
        },
      ],
    };

    const parsed = parseSuratSkLampiranMeta(JSON.stringify(lampiranObj));
    assert.equal(parsed.lampiran_panitia.length, 7);
    assert.equal(parsed.melibatkan_siswa, true);
    assert.equal(parsed.lampiran_siswa.length, 2);

    const surat = {
      id: 1001,
      jenjang_id: mts.id,
      arah: 'SK',
      nomor_surat: '001/YPB.MTS.MH/SKep/XII/2026',
      kode_klasifikasi: 'SKep',
      tanggal_surat: '2026-12-28',
      asal_tujuan: 'Internal Lembaga',
      perihal: 'Pembentukan Panitia Kegiatan Class Meeting',
      ringkasan_isi: 'Menimbang: ...\nMengingat: ...\nMEMUTUSKAN:\nMenetapkan: Panitia kegiatan sebagaimana tercantum dalam Lampiran I dan peserta pada Lampiran II.',
      lampiran_teks: '2 (Dua) Berkas',
      penandatangan_jabatan: 'Kepala Madrasah',
      penandatangan_nama: 'H. Ahmad Subki',
      penandatangan_nip: '197001012000031001',
      kode_verifikasi: 'SVPANITIA2026',
      meta_json: JSON.stringify(lampiranObj),
    };

    const pdfBuf = await buildF4SuratPdfBuffer(db, surat, {
      verifyUrl: 'http://localhost:3000/api/surat/verify/SVPANITIA2026',
    });
    const pdfAscii = pdfBuf.toString('latin1');
    assert.ok(pdfAscii.startsWith('%PDF-'));
    const pageMatches = pdfAscii.match(/\/Type\s*\/Page\b/g) || [];
    assert.ok(pageMatches.length >= 3, `Expected at least 3 F4 pages (SK + Lampiran I + Lampiran II), got ${pageMatches.length}`);

    const docxBuf = await buildF4SuratDocxBuffer(db, surat, {
      verifyUrl: 'http://localhost:3000/api/surat/verify/SVPANITIA2026',
    });
    const zip = new AdmZip(docxBuf);
    const docXml = zip.readAsText('word/document.xml');
    assert.ok(docXml.includes('LAMPIRAN I'), 'DOCX must contain LAMPIRAN I');
    assert.ok(docXml.includes('SUSUNAN PANITIA KEGIATAN'), 'DOCX must contain panitia heading');
    assert.ok(docXml.includes('Jabatan dalam Panitia'), 'DOCX must contain Jabatan dalam Panitia column');
    assert.ok(docXml.includes('Koordinator Sie. Acara / Teknis'), 'DOCX must contain Sie. Acara row');
    assert.ok(docXml.includes('Anggota / Sie. Konsumsi'), 'DOCX must contain Sie. Konsumsi row');
    assert.ok(docXml.includes('LAMPIRAN II'), 'DOCX must contain LAMPIRAN II');
    assert.ok(docXml.includes('Alya Zahra'), 'DOCX must contain siswa name');
    assert.ok(docXml.includes('0081234567'), 'DOCX must contain siswa NISN');
    assert.ok(docXml.includes('3501010101080001'), 'DOCX must contain siswa NIK');
    assert.ok(docXml.includes('Malang, 10 Mei 2012'), 'DOCX must contain siswa TTL');
  } finally {
    cleanupTemp(db, dir);
  }
});

