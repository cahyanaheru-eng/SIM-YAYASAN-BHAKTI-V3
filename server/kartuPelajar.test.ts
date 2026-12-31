import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-kartu-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const authMod = await import('./auth.ts');
const kartuMod = await import('./kartuPelajar.ts');

const { getDb, ensureDirectories } = dbMod;
const { canActorAccessStoragePath } = authMod;
const {
  ensureKartuPelajarTable,
  getKartuPelajarConfig,
  saveKartuPelajarConfig,
  resetKartuPelajarConfig,
  generateKartuPelajarPdf,
} = kartuMod;

// Minimal valid 1x1 red PNG
const MINI_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function countPdfPages(buf: Buffer): number {
  const txt = buf.toString('latin1');
  const matches = txt.match(/\/Type\s*\/Page\b/g);
  return matches ? matches.length : 0;
}

test.before(() => {
  ensureDirectories();
  const db = getDb();
  ensureKartuPelajarTable(db);
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('per-school config defaults, isolated save, and reset work properly', () => {
  const db = getDb();

  const maRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'MA' LIMIT 1").get() as { id: number } | undefined;
  const smkRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'SMK' LIMIT 1").get() as { id: number } | undefined;
  assert.ok(maRow?.id, 'Jenjang MA harus tersedia');
  assert.ok(smkRow?.id, 'Jenjang SMK harus tersedia');

  const maCfg = getKartuPelajarConfig(db, maRow.id);
  const smkCfg = getKartuPelajarConfig(db, smkRow.id);

  assert.match(maCfg.instansi_atas, /KEMENTERIAN AGAMA KABUPATEN/i);
  assert.equal(maCfg.nama_sekolah, 'MADRASAH ALIYAH UNGGULAN');
  assert.equal(maCfg.label_kepala, 'Kepala Madrasah');
  assert.equal(smkCfg.label_kepala, 'Kepala Sekolah');

  const updatedMa = saveKartuPelajarConfig(db, maRow.id, {
    instansi_atas: 'KEMENTERIAN AGAMA KABUPATEN TULUNGAGUNG',
    nama_sekolah: 'MA UNGGULAN CAMPURDARAT',
    alamat_baris: 'Suruhan Lor – Bandung – Tulungagung',
    label_kepala: 'Kepala Madrasah',
    nama_kepala: 'Eris Siswanto, S.Pd.',
    warna_utama: '#005414',
    warna_aksen: '#22D829',
    nomor_induk_mode: 'NISN',
  });

  assert.equal(updatedMa.nama_sekolah, 'MA UNGGULAN CAMPURDARAT');
  assert.equal(updatedMa.nama_kepala, 'Eris Siswanto, S.Pd.');
  assert.equal(updatedMa.nomor_induk_mode, 'NISN');

  // Ensure SMK config stays untouched
  const smkAfter = getKartuPelajarConfig(db, smkRow.id);
  assert.notEqual(smkAfter.nama_sekolah, 'MA UNGGULAN CAMPURDARAT');
  assert.equal(smkAfter.label_kepala, 'Kepala Sekolah');

  const resetMa = resetKartuPelajarConfig(db, maRow.id);
  assert.equal(resetMa.nama_sekolah, maCfg.defaults.nama_sekolah);
  assert.equal(resetMa.warna_utama, '#005414');
});

test('generateKartuPelajarPdf creates paired, duplex, and front_only A4 PDFs with real student photo', async () => {
  const db = getDb();
  const maRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'MA' LIMIT 1").get() as { id: number };
  const jenjangId = maRow.id;
  const tahun = 2026;

  // Save synthetic PNG photo in storage for one student
  const photoRel = `bukti_transaksi/jenjang_${jenjangId}/siswa_doc/test_pasfoto.png`;
  const photoAbs = path.join(TEMP_STORAGE_DIR, photoRel);
  fs.mkdirSync(path.dirname(photoAbs), { recursive: true });
  fs.writeFileSync(photoAbs, Buffer.from(MINI_PNG_B64, 'base64'));

  // Insert 9 students so duplex spans 2 pairs of front+back pages (4 pages total)
  const insertedIds: number[] = [];
  const insertStmt = db.prepare(`
    INSERT INTO siswa (
      jenjang_id, tahun, nis, nisn, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
      alamat, desa, kecamatan, kabupaten, status, foto_path
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?)
  `);

  for (let i = 1; i <= 9; i++) {
    const res = insertStmt.run(
      jenjangId,
      tahun,
      `202699${String(i).padStart(2, '0')}`,
      `00537744${String(i).padStart(2, '0')}`,
      i === 1 ? 'Inma Uttaslimah' : `Siswa Uji Kartu ${i}`,
      i % 2 === 1 ? 'P' : 'L',
      'Tulungagung',
      '2005-04-10',
      i === 1 ? 'Ds. Campurdarat, Kec. Campurdarat' : 'Dsn. Suruhan',
      i === 1 ? 'Campurdarat' : 'Suruhan Lor',
      i === 1 ? 'Campurdarat' : 'Bandung',
      'Tulungagung',
      i <= 2 ? photoRel : ''
    );
    insertedIds.push(Number(res.lastInsertRowid));
  }

  // 1. Individual paired front + back (1 page)
  const singlePdf = await generateKartuPelajarPdf(db, {
    jenjangId,
    tahun,
    studentIds: [insertedIds[0]],
    layout: 'paired',
    showCutBorder: true,
  });
  assert.ok(singlePdf.subarray(0, 5).toString('utf8') === '%PDF-');
  assert.equal(countPdfPages(singlePdf), 1);

  // 2. Batch duplex (9 students => 8+1 cards => 4 pages: front1, back1, front2, back2)
  const duplexPdf = await generateKartuPelajarPdf(db, {
    jenjangId,
    tahun,
    studentIds: insertedIds,
    layout: 'duplex',
    showCutBorder: true,
  });
  assert.ok(duplexPdf.subarray(0, 5).toString('utf8') === '%PDF-');
  assert.equal(countPdfPages(duplexPdf), 4);

  // 3. Batch front_only (9 students => 2 pages)
  const frontOnlyPdf = await generateKartuPelajarPdf(db, {
    jenjangId,
    tahun,
    studentIds: insertedIds,
    layout: 'front_only',
    showCutBorder: false,
  });
  assert.ok(frontOnlyPdf.subarray(0, 5).toString('utf8') === '%PDF-');
  assert.equal(countPdfPages(frontOnlyPdf), 2);

  // 4. Empty result throws clean error
  await assert.rejects(
    () =>
      generateKartuPelajarPdf(db, {
        jenjangId,
        tahun,
        studentIds: [99999999],
      }),
    /Tidak ada data siswa/
  );
});

test('storage path ACL grants BENDAHARA student photo only and scopes card assets per school', () => {
  const db = getDb();
  const maRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'MA' LIMIT 1").get() as { id: number };
  const smkRow = db.prepare("SELECT id FROM jenjang WHERE kode = 'SMK' LIMIT 1").get() as { id: number };

  const ktpRel = `berkas_siswa/jenjang_${maRow.id}/ktp_test.png`;
  const fotoRel = `berkas_siswa/jenjang_${maRow.id}/foto_test.png`;
  const logoKartuRel = `kartu_pelajar/logo_ma_test.png`;

  db.prepare(
    `INSERT INTO siswa (
      jenjang_id, tahun, nis, nama, jenis_kelamin, status, foto_path, scan_ktp_path
    ) VALUES (?, 2026, '20268888', 'Siswa ACL Uji', 'L', 'AKTIF', ?, ?)`
  ).run(maRow.id, fotoRel, ktpRel);

  saveKartuPelajarConfig(db, maRow.id, {
    logo_kartu_path: logoKartuRel,
  });

  const bendaharaMa = {
    id: 50,
    nama: 'Bendahara MA',
    username: 'bendahara_ma',
    role: 'BENDAHARA' as const,
    jenjang_id: maRow.id,
    allowed_jenjang_ids: [maRow.id],
  };

  const sekretarisSmk = {
    id: 51,
    nama: 'Sekretaris SMK',
    username: 'sekretaris_smk',
    role: 'SEKRETARIS' as const,
    jenjang_id: smkRow.id,
    allowed_jenjang_ids: [smkRow.id],
  };

  assert.equal(canActorAccessStoragePath(db, bendaharaMa, fotoRel), true);
  assert.equal(canActorAccessStoragePath(db, bendaharaMa, ktpRel), false);
  assert.equal(canActorAccessStoragePath(db, bendaharaMa, logoKartuRel), true);
  assert.equal(canActorAccessStoragePath(db, sekretarisSmk, fotoRel), false);
  assert.equal(canActorAccessStoragePath(db, sekretarisSmk, logoKartuRel), false);
});
