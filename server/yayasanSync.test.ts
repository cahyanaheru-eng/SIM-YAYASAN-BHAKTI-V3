import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { upsertCentralPersonForUnit } from './db.ts';
import {
  createCrossUnitGuruAssignments,
  detectDuplicateGuruGroups,
  ensureAlfiyahKelasForWst,
  ensureLinkedStudentEnrollments,
  formatServerRombelLabel,
  getDefaultLinkedTargetCodes,
  getLinkedEnrollmentTargetsForJenjang,
  mergeDuplicateGuruRecords,
  registerSantriMutakharrijin,
  resolveRequestedLinkedTargetIds,
  syncGuruBiodataAcrossUnits,
  syncSiswaBiodataAcrossUnits,
} from './yayasanSync.ts';
import { commitPreparedSiswaRows } from './inputCepatRoutes.ts';
import { createNisAllocator, formatNisYearSegment, normalizeTahunMasuk } from './extraRoutes.ts';

const LIVE_DB_PATH = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM',
  'storage',
  'spj_miftahul_ulum_2026.db'
);

function openTempCopyDb(): { db: Database.Database; cleanup: () => void } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yayasan-sync-test-'));
  const tmpDb = path.join(tmpDir, 'test.db');
  fs.copyFileSync(LIVE_DB_PATH, tmpDb);
  // Copy WAL/SHM if present so snapshot is consistent
  for (const suffix of ['-wal', '-shm']) {
    const src = `${LIVE_DB_PATH}${suffix}`;
    if (fs.existsSync(src)) fs.copyFileSync(src, `${tmpDb}${suffix}`);
  }
  const db = new Database(tmpDb);
  db.pragma('foreign_keys = ON');
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function getJenjangId(db: Database.Database, kode: string): number {
  const row = db.prepare('SELECT id FROM jenjang WHERE UPPER(kode) = ?').get(kode.toUpperCase()) as { id: number };
  assert.ok(row, `jenjang ${kode} must exist`);
  return Number(row.id);
}

function insertTestSiswa(
  db: Database.Database,
  params: { jenjangId: number; nama: string; nik: string; nisn: string; nis: string; kelasId?: number | null; alamat?: string }
): { siswaId: number; orangId: number } {
  const jKode = (db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(params.jenjangId) as { kode: string }).kode;
  const info = db
    .prepare(
      `INSERT INTO siswa (jenjang_id, tahun, kelas_id, nis, nisn, nik, nama, jenis_kelamin, alamat, no_hp, nama_ayah, status)
       VALUES (?, 2026, ?, ?, ?, ?, ?, 'L', ?, '081234567890', 'H. Ahmad', 'AKTIF')`
    )
    .run(params.jenjangId, params.kelasId ?? null, params.nis, params.nisn, params.nik, params.nama, params.alamat || 'Jl. Pesantren 1');
  const siswaId = Number(info.lastInsertRowid);
  const orangId = upsertCentralPersonForUnit(db, {
    jenjangId: params.jenjangId,
    peranKategori: ['ULA', 'WST', 'PONPES'].includes(jKode.toUpperCase()) ? 'SANTRI' : 'SISWA',
    nama: params.nama,
    nik: params.nik,
    nisn: params.nisn,
    jenisKelamin: 'L',
    noHp: '081234567890',
    alamat: params.alamat || 'Jl. Pesantren 1',
    jabatanAtauKelas: 'Test',
    nomorIndukUnit: params.nis,
    siswaId,
    tahunMulai: 2026,
    statusKeanggotaan: 'AKTIF',
  });
  db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(orangId, siswaId);
  return { siswaId, orangId };
}

test('auto-enrollment matrix matches foundation rules strictly', () => {
  assert.deepEqual(getDefaultLinkedTargetCodes('MTS'), ['ULA', 'PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('MA'), ['WST', 'PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('SMK'), ['WST', 'PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('PKBM'), ['PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('ULA'), ['PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('WST'), ['PONPES']);
  assert.deepEqual(getDefaultLinkedTargetCodes('PONPES'), []);
});

test('MTS/MA/SMK/PKBM/ULA student auto-enrollment creates linked records sharing 1 orang_induk and handles PONPES without classes', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    const mtsId = getJenjangId(db, 'MTS');
    const maId = getJenjangId(db, 'MA');
    const smkId = getJenjangId(db, 'SMK');
    const pkbmId = getJenjangId(db, 'PKBM');
    const ulaId = getJenjangId(db, 'ULA');
    const wstId = getJenjangId(db, 'WST');
    const ponpesId = getJenjangId(db, 'PONPES');

    // MTS -> ULA + PONPES (3 rows, 1 orang_induk, PONPES kelas_id = NULL)
    const mts = insertTestSiswa(db, {
      jenjangId: mtsId,
      nama: 'Zaki MTs Test',
      nik: '3513990101100001',
      nisn: '0101100001',
      nis: 'MTS-TEST-001',
    });
    const mtsTargets = resolveRequestedLinkedTargetIds(db, mtsId, undefined);
    const mtsLinked = ensureLinkedStudentEnrollments(db, {
      sourceSiswaId: mts.siswaId,
      sourceJenjangId: mtsId,
      orangId: mts.orangId,
      tahun: 2026,
      semester: 'GANJIL',
      tahunMasuk: 2026,
      targetJenjangIds: mtsTargets,
      actorId: 1,
      actorName: 'Tester',
    });
    assert.deepEqual(
      mtsLinked.map((l) => l.kode),
      ['ULA', 'PONPES']
    );
    assert.equal(mtsLinked.every((l) => l.action === 'CREATED'), true);
    const ponpesLink = mtsLinked.find((l) => l.kode === 'PONPES')!;
    assert.equal(ponpesLink.kelas_id, null);
    const zakiRows = db.prepare('SELECT jenjang_id, orang_id, nis FROM siswa WHERE orang_id = ?').all(mts.orangId) as any[];
    assert.equal(zakiRows.length, 3);
    assert.equal(new Set(zakiRows.map((r) => r.nis)).size, 3);

    // Re-running enrollment on same NIK links existing without duplicating
    const mtsRetry = ensureLinkedStudentEnrollments(db, {
      sourceSiswaId: mts.siswaId,
      sourceJenjangId: mtsId,
      orangId: mts.orangId,
      tahun: 2026,
      semester: 'GANJIL',
      tahunMasuk: 2026,
      targetJenjangIds: [ulaId, ponpesId],
      actorId: 1,
    });
    assert.equal(mtsRetry.every((l) => l.action === 'LINKED_EXISTING'), true);
    assert.equal((db.prepare('SELECT COUNT(*) as c FROM siswa WHERE orang_id = ?').get(mts.orangId) as { c: number }).c, 3);

    // MA -> WST + PONPES
    const ma = insertTestSiswa(db, {
      jenjangId: maId,
      nama: 'Fani MA Test',
      nik: '3513990101100002',
      nisn: '0101100002',
      nis: 'MA-TEST-001',
    });
    const maLinked = ensureLinkedStudentEnrollments(db, {
      sourceSiswaId: ma.siswaId,
      sourceJenjangId: maId,
      orangId: ma.orangId,
      tahun: 2026,
      semester: 'GANJIL',
      tahunMasuk: 2026,
      targetJenjangIds: getLinkedEnrollmentTargetsForJenjang(db, maId).map((t) => t.id),
      actorId: 1,
    });
    assert.deepEqual(
      maLinked.map((l) => l.kode),
      ['WST', 'PONPES']
    );

    // SMK -> WST + PONPES
    const smk = insertTestSiswa(db, {
      jenjangId: smkId,
      nama: 'Raka SMK Test',
      nik: '3513990101100003',
      nisn: '0101100003',
      nis: 'SMK-TEST-001',
    });
    const smkLinked = ensureLinkedStudentEnrollments(db, {
      sourceSiswaId: smk.siswaId,
      sourceJenjangId: smkId,
      orangId: smk.orangId,
      tahun: 2026,
      semester: 'GANJIL',
      tahunMasuk: 2026,
      targetJenjangIds: [wstId, ponpesId],
      actorId: 1,
    });
    assert.deepEqual(
      smkLinked.map((l) => l.kode),
      ['WST', 'PONPES']
    );

    // PKBM -> PONPES only
    const pkbm = insertTestSiswa(db, {
      jenjangId: pkbmId,
      nama: 'Bima PKBM Test',
      nik: '3513990101100004',
      nisn: '0101100004',
      nis: 'PKBM-TEST-001',
    });
    const pkbmTargets = resolveRequestedLinkedTargetIds(db, pkbmId, undefined);
    const pkbmLinked = ensureLinkedStudentEnrollments(db, {
      sourceSiswaId: pkbm.siswaId,
      sourceJenjangId: pkbmId,
      orangId: pkbm.orangId,
      tahun: 2026,
      semester: 'GANJIL',
      tahunMasuk: 2026,
      targetJenjangIds: pkbmTargets,
      actorId: 1,
    });
    assert.deepEqual(
      pkbmLinked.map((l) => l.kode),
      ['PONPES']
    );

    // ULA -> PONPES only (NO reverse link to MTs)
    const ulaTargets = resolveRequestedLinkedTargetIds(db, ulaId, undefined);
    assert.deepEqual(ulaTargets, [ponpesId]);

    // Exception toggle: empty array disables auto-enrollment
    assert.deepEqual(resolveRequestedLinkedTargetIds(db, mtsId, []), []);

    // Shared biodata sync propagates alamat/no_hp/ayah WITHOUT touching target unit NIS
    db.prepare(`UPDATE siswa SET alamat = 'Jl. Baru No. 99', no_hp = '089900001111', nama_ayah = 'H. Karim' WHERE id = ?`).run(
      mts.siswaId
    );
    const syncedCount = syncSiswaBiodataAcrossUnits(db, mts.siswaId);
    assert.equal(syncedCount, 2);
    const ulaRow = db
      .prepare('SELECT nis, alamat, no_hp, nama_ayah, status FROM siswa WHERE orang_id = ? AND jenjang_id = ?')
      .get(mts.orangId, ulaId) as any;
    assert.equal(ulaRow.alamat, 'Jl. Baru No. 99');
    assert.equal(ulaRow.no_hp, '089900001111');
    assert.equal(ulaRow.nama_ayah, 'H. Karim');
    assert.notEqual(ulaRow.nis, 'MTS-TEST-001');
  } finally {
    cleanup();
  }
});

test('multi-unit guru assignment sets Non-Satminkal, honor 0, separate NIG/SK, and syncs shared biodata cleanly', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    const mtsId = getJenjangId(db, 'MTS');
    const maId = getJenjangId(db, 'MA');
    const smkId = getJenjangId(db, 'SMK');

    const info = db
      .prepare(
        `INSERT INTO ustadz (jenjang_id, tahun, nama, nik, nuptk, jenis_kelamin, no_hp, alamat, jabatan, honor_bulanan, status_penugasan, nomor_induk_guru, aktif)
         VALUES (?, 2026, 'Ustadz Test Multi', '3513992202880001', '', 'L', '08111111111', 'Alamat Lama', 'Guru Matematika', 1500000, 'Satminkal', 'NIG-TEST-001', 1)`
      )
      .run(mtsId);
    const ustadzId = Number(info.lastInsertRowid);
    const orangId = upsertCentralPersonForUnit(db, {
      jenjangId: mtsId,
      peranKategori: 'USTADZ_GURU',
      nama: 'Ustadz Test Multi',
      nik: '3513992202880001',
      jenisKelamin: 'L',
      noHp: '08111111111',
      alamat: 'Alamat Lama',
      jabatanAtauKelas: 'Guru Matematika',
      nomorIndukUnit: 'NIG-TEST-001',
      ustadzId,
      tahunMulai: 2026,
      statusKeanggotaan: 'AKTIF',
    });
    db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(orangId, ustadzId);

    const assigned = createCrossUnitGuruAssignments(db, {
      sourceUstadzId: ustadzId,
      sourceJenjangId: mtsId,
      orangId,
      tahun: 2026,
      extraJenjangIds: [maId, smkId],
      allowedJenjangIds: null,
    });
    assert.equal(assigned.length, 2);
    assert.equal(assigned.every((a) => a.action === 'CREATED'), true);

    const maGuru = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(assigned[0].ustadz_id) as any;
    assert.equal(maGuru.orang_id, orangId);
    assert.equal(maGuru.status_penugasan, 'Non-Satminkal / Lintas Unit');
    assert.equal(maGuru.honor_bulanan, 0);
    assert.notEqual(maGuru.nomor_induk_guru, 'NIG-TEST-001');
    const skCount = (db.prepare('SELECT COUNT(*) as c FROM sk_ustadz WHERE ustadz_id = ?').get(maGuru.id) as { c: number }).c;
    assert.ok(skCount >= 1);

    // Update shared biodata on primary unit; honor/jabatan on MA must stay untouched
    db.prepare(`UPDATE ustadz SET jabatan = 'Wakakur MTs', no_hp = '08222222222', no_rekening = '1234567890' WHERE id = ?`).run(
      ustadzId
    );
    const updatedLinked = syncGuruBiodataAcrossUnits(db, ustadzId);
    assert.equal(updatedLinked, 2);
    const maAfter = db.prepare('SELECT jabatan, honor_bulanan, no_hp, no_rekening FROM ustadz WHERE id = ?').get(maGuru.id) as any;
    assert.equal(maAfter.no_hp, '08222222222');
    assert.equal(maAfter.no_rekening, '1234567890');
    assert.equal(maAfter.jabatan, 'Guru Matematika');
    assert.equal(maAfter.honor_bulanan, 0);
  } finally {
    cleanup();
  }
});

test('detectDuplicateGuruGroups finds real Abdul Aziz & Siti Aminah pairs and merge unifies Abdul Aziz cleanly', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    const groups = detectDuplicateGuruGroups(db);
    const azizGroup = groups.find((g) => g.groupKey.includes('abdul aziz'));
    const sitiGroup = groups.find((g) => g.groupKey.includes('siti aminah'));
    assert.ok(azizGroup, 'Abdul Aziz duplicate group must be detected');
    assert.ok(sitiGroup, 'Siti Aminah similar-name group must be detected');
    assert.equal(azizGroup.members.length, 3);

    const primary = azizGroup.members[0];
    const dups = azizGroup.members.slice(1).map((m) => m.id);
    const beforeOrangCount = (db.prepare('SELECT COUNT(*) as c FROM orang_induk').get() as { c: number }).c;

    const merged = mergeDuplicateGuruRecords(db, {
      primaryUstadzId: primary.id,
      duplicateUstadzIds: dups,
      cleanName: 'Ustadz Abdul Aziz, S.Pd',
      canonicalNik: primary.nik,
      actorId: 1,
    });
    assert.equal(merged.ok, true);
    assert.equal(merged.mergedCount, 2);
    assert.equal(merged.orphanedRemoved, 2);

    const afterOrangCount = (db.prepare('SELECT COUNT(*) as c FROM orang_induk').get() as { c: number }).c;
    assert.equal(afterOrangCount, beforeOrangCount - 2);

    const allAzizRows = db
      .prepare('SELECT id, orang_id, status_penugasan FROM ustadz WHERE id IN (?, ?, ?)')
      .all(primary.id, dups[0], dups[1]) as any[];
    assert.equal(new Set(allAzizRows.map((r) => r.orang_id)).size, 1);
    assert.equal(
      allAzizRows.find((r) => r.id === primary.id).status_penugasan,
      'Satminkal'
    );
    assert.equal(
      allAzizRows.find((r) => r.id === dups[0]).status_penugasan,
      'Non-Satminkal / Lintas Unit'
    );

    // No longer flagged as duplicate after merge
    const groupsAfter = detectDuplicateGuruGroups(db);
    assert.equal(
      groupsAfter.find((g) => g.groupKey.includes('abdul aziz')),
      undefined
    );
  } finally {
    cleanup();
  }
});

test('commitPreparedSiswaRows auto-enrolls imported MTS Excel students into ULA and PONPES', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    const mtsId = getJenjangId(db, 'MTS');
    const result = commitPreparedSiswaRows(
      db,
      1,
      mtsId,
      2026,
      'GANJIL',
      [
        {
          sheet: 'Sheet1',
          baris: 2,
          status: 'BARU',
          alasan: 'OK',
          nama: 'Nadia Excel MTs',
          nisn: '0109998887',
          nik: '3513999901100099',
          noKk: '',
          rawNis: 'AUTO',
          isAutoNisFlag: true,
          tahunMasuk: 2026,
          jk: 'P',
          tempatLahir: 'Probolinggo',
          tglLahir: '2013-05-10',
          ayah: 'Sutrisno',
          ibu: 'Aminah',
          wali: '',
          noHp: '081299998888',
          alamat: 'Desa Sumber',
          desa: 'Sumber',
          kecamatan: 'Sumber',
          kabupaten: 'Probolinggo',
          kebutuhanKhusus: 'Tidak Ada',
          disabilitas: 'Tidak Ada',
          nomorKipPip: '',
          studentStatus: 'AKTIF',
          namaKelas: 'VII A',
          rawKelas: 'VII A',
          tingkatKelas: '7',
          hasEffectiveKelas: true,
          colFlags: {
            colNisn: true,
            colNik: true,
            colKk: false,
            colJk: true,
            colTtl: true,
            colAyah: true,
            colIbu: true,
            colWali: false,
            colHp: true,
            colAlamat: true,
            colDesa: true,
            colKec: true,
            colKab: true,
            colKeb: false,
            colDis: false,
            colKip: false,
            colStatus: true,
          },
        } as any,
      ],
      { autoLink: true, actorName: 'Tester' }
    );
    assert.equal(result.imported, 1);
    assert.equal(result.autoLinkedCount, 2);
    const nadiaRows = db
      .prepare(
        `SELECT s.jenjang_id, j.kode, s.orang_id
         FROM siswa s JOIN jenjang j ON j.id = s.jenjang_id
         WHERE s.nik = '3513999901100099'
         ORDER BY s.jenjang_id`
      )
      .all() as any[];
    assert.equal(nadiaRows.length, 3);
    assert.equal(new Set(nadiaRows.map((r) => r.orang_id)).size, 1);
    assert.deepEqual(
      nadiaRows.map((r) => r.kode).sort(),
      ['MTS', 'PONPES', 'ULA']
    );
  } finally {
    cleanup();
  }
});

test('PONPES room formatting renders Pondok Putra Kamar 01 without em-dash or duplicated prefix', () => {
  assert.equal(formatServerRombelLabel('Pondok Putra', 'Kamar 01', 'PONPES'), 'Pondok Putra Kamar 01');
  assert.equal(formatServerRombelLabel('Pondok Putri', 'Pondok Putri Kamar 02', 'PONPES'), 'Pondok Putri Kamar 02');
  assert.equal(formatServerRombelLabel('Kelas 7', 'VII-A', 'MTS'), 'Kelas 7 — VII-A');
  assert.equal(formatServerRombelLabel('', '', 'PONPES'), '');
});

test('registerSantriMutakharrijin creates/reuses WST Alfiyah, keeps formal school LULUS, enrolls PONPES+WST AKTIF, and supports ketua kamar', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    // Apply additive migrations on the temp DB copy if not yet applied
    const ensureCol = (table: string, col: string, ddl: string) => {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    ensureCol('siswa', 'kategori_santri', "kategori_santri TEXT NOT NULL DEFAULT 'REGULER'");
    ensureCol('orang_peran_unit', 'sub_peran', "sub_peran TEXT DEFAULT ''");
    ensureCol('santri_kelas', 'ketua_kamar_siswa_id', 'ketua_kamar_siswa_id INTEGER REFERENCES siswa(id) ON DELETE SET NULL');
    ensureCol('santri_kelas', 'ketua_kamar_nama', "ketua_kamar_nama TEXT DEFAULT ''");

    const maId = getJenjangId(db, 'MA');
    const ponpesId = getJenjangId(db, 'PONPES');
    const wstId = getJenjangId(db, 'WST');

    // Create a Pondok Putra Kamar 01
    const kamarInfo = db
      .prepare(
        `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, kapasitas, tingkat_urutan, tingkat_akhir, aktif)
         VALUES (?, 2026, 'Pondok Putra', 'Kamar 01', 20, 1, 0, 1)`
      )
      .run(ponpesId);
    const kamarId = Number(kamarInfo.lastInsertRowid);

    // Create a graduating MA student
    const grad = insertTestSiswa(db, {
      jenjangId: maId,
      nama: 'Ahmad Alumni Mengabdi',
      nik: '3513990505070001',
      nisn: '0075050001',
      nis: 'MA-GRAD-001',
    });
    db.prepare(`UPDATE siswa SET status = 'LULUS' WHERE id = ?`).run(grad.siswaId);

    // ensureAlfiyahKelasForWst creates once and reuses on second call
    const firstAlfiyah = ensureAlfiyahKelasForWst(db, 2026);
    assert.equal(firstAlfiyah.created, true);
    assert.match(firstAlfiyah.nama_kelas.toLowerCase(), /alfiyah/);
    const alfiyahRow = db
      .prepare('SELECT tingkat_akhir, tingkat_urutan FROM santri_kelas WHERE id = ?')
      .get(firstAlfiyah.id) as { tingkat_akhir: number; tingkat_urutan: number };
    assert.equal(alfiyahRow.tingkat_akhir, 1);
    assert.ok(alfiyahRow.tingkat_urutan >= 4);
    const secondAlfiyah = ensureAlfiyahKelasForWst(db, 2026);
    assert.equal(secondAlfiyah.created, false);
    assert.equal(secondAlfiyah.id, firstAlfiyah.id);

    // Register as Santri Mutakharrijin
    const outcome = registerSantriMutakharrijin(db, {
      sourceSiswaId: grad.siswaId,
      tahun: 2026,
      semester: 'GANJIL',
      ponpesKamarId: kamarId,
      catatan: 'Pengabdian pengurus pondok',
      actorId: 1,
      actorName: 'Tester',
    });
    assert.equal(outcome.ponpes_kamar_id, kamarId);
    assert.equal(outcome.ponpes_kamar_label, 'Pondok Putra Kamar 01');
    assert.equal(outcome.wst_kelas_id, firstAlfiyah.id);

    // Formal school stays LULUS
    const maAfter = db.prepare('SELECT status, kategori_santri FROM siswa WHERE id = ?').get(grad.siswaId) as any;
    assert.equal(maAfter.status, 'LULUS');

    // PONPES and WST are AKTIF + MUTAKHARRIJIN
    const ppAfter = db.prepare('SELECT status, kategori_santri, kelas_id FROM siswa WHERE id = ?').get(outcome.ponpes_siswa_id) as any;
    assert.equal(ppAfter.status, 'AKTIF');
    assert.equal(ppAfter.kategori_santri, 'MUTAKHARRIJIN');
    assert.equal(ppAfter.kelas_id, kamarId);

    const wstAfter = db.prepare('SELECT status, kategori_santri, kelas_id FROM siswa WHERE id = ?').get(outcome.wst_siswa_id) as any;
    assert.equal(wstAfter.status, 'AKTIF');
    assert.equal(wstAfter.kategori_santri, 'MUTAKHARRIJIN');
    assert.equal(wstAfter.kelas_id, firstAlfiyah.id);

    // Central orang_peran_unit has sub_peran = 'SANTRI_MUTAKHARRIJIN' on both PONPES & WST
    const peranRows = db
      .prepare('SELECT jenjang_id, status_keanggotaan, sub_peran FROM orang_peran_unit WHERE orang_id = ? AND jenjang_id IN (?, ?)')
      .all(grad.orangId, ponpesId, wstId) as any[];
    assert.equal(peranRows.length, 2);
    assert.equal(peranRows.every((p) => p.status_keanggotaan === 'AKTIF' && p.sub_peran === 'SANTRI_MUTAKHARRIJIN'), true);

    // Assign as Ketua Kamar
    db.prepare('UPDATE santri_kelas SET ketua_kamar_siswa_id = ?, ketua_kamar_nama = ? WHERE id = ?').run(
      outcome.ponpes_siswa_id,
      'Ahmad Alumni Mengabdi',
      kamarId
    );
    const kamarAfter = db.prepare('SELECT ketua_kamar_siswa_id, ketua_kamar_nama FROM santri_kelas WHERE id = ?').get(kamarId) as any;
    assert.equal(kamarAfter.ketua_kamar_siswa_id, outcome.ponpes_siswa_id);
    assert.equal(kamarAfter.ketua_kamar_nama, 'Ahmad Alumni Mengabdi');

    // Idempotent on retry: no duplicate rows created
    const retry = registerSantriMutakharrijin(db, {
      sourceSiswaId: grad.siswaId,
      tahun: 2026,
      semester: 'GANJIL',
      ponpesKamarId: kamarId,
      actorId: 1,
      actorName: 'Tester',
    });
    assert.equal(retry.ponpes_siswa_id, outcome.ponpes_siswa_id);
    assert.equal(retry.wst_siswa_id, outcome.wst_siswa_id);
    const totalRowsForOrang = (db.prepare('SELECT COUNT(*) as c FROM siswa WHERE orang_id = ?').get(grad.orangId) as { c: number }).c;
    assert.equal(totalRowsForOrang, 3); // MA (LULUS) + PONPES (AKTIF/MUTAKHARRIJIN) + WST (AKTIF/MUTAKHARRIJIN)
  } finally {
    cleanup();
  }
});

test('NIS format uses [NSM/NPSN][YY][0001] for MTS, MA, PKBM, SMK including transfer students across grades', () => {
  const { db, cleanup } = openTempCopyDb();
  try {
    assert.equal(formatNisYearSegment('MTS', 2026), '26');
    assert.equal(formatNisYearSegment('MA', 2026), '26');
    assert.equal(formatNisYearSegment('PKBM', 2026), '26');
    assert.equal(formatNisYearSegment('SMK', 2026), '26');
    assert.equal(formatNisYearSegment('ULA', 2026), '2026');
    assert.equal(formatNisYearSegment('WST', 2026), '2026');
    assert.equal(normalizeTahunMasuk('26', 2025), 2026);
    assert.equal(normalizeTahunMasuk(2024, 2026), 2024);

    const mtsId = getJenjangId(db, 'MTS');
    const maId = getJenjangId(db, 'MA');
    const pkbmId = getJenjangId(db, 'PKBM');
    const smkId = getJenjangId(db, 'SMK');
    const ulaId = getJenjangId(db, 'ULA');

    // Clear siswa only on temp copy so sequences start cleanly at 0001
    db.prepare('DELETE FROM siswa').run();

    // Seed one legacy 4-digit year NIS in MTS — must NOT pollute 2-digit YY sequence
    db.prepare(
      `INSERT INTO siswa (jenjang_id, tahun, nis, nama, jenis_kelamin, status)
       VALUES (?, 2026, '12123504004120260001', 'Legacy Student', 'L', 'AKTIF')`
    ).run(mtsId);

    const mtsAlloc = createNisAllocator(db, mtsId, 2026);
    assert.equal(mtsAlloc.info.useTwoDigitYear, true);
    assert.equal(mtsAlloc.info.tahunDigits, 2);
    const mtsNew = mtsAlloc.next(2026); // Kelas VII masuk 2026
    assert.equal(mtsNew, '121235040041260001');
    // Insert MTS new student & simulate transfer student (siswa pindahan) entering in 2026 into Kelas VIII/IX
    db.prepare(
      `INSERT INTO siswa (jenjang_id, tahun, nis, nama, jenis_kelamin, status)
       VALUES (?, 2026, ?, 'Siswa Baru VII', 'L', 'AKTIF')`
    ).run(mtsId, mtsNew);
    const mtsAlloc2 = createNisAllocator(db, mtsId, 2026);
    const mtsTransfer = mtsAlloc2.next(2026); // Pindahan masuk 2026 meski tingkat kelas beda
    assert.equal(mtsTransfer, '121235040041260002');
    // 2-digit string '26' also continues the same 2026 entry cohort
    assert.equal(mtsAlloc2.next('26'), '121235040041260003');
    // Different entry year (2025) starts cleanly at 250001
    assert.equal(mtsAlloc2.next(2025), '121235040041250001');

    // Verify MA, PKBM, SMK start at YY + 0001
    assert.equal(createNisAllocator(db, maId, 2026).peek(2026), '131235040051260001');
    assert.equal(createNisAllocator(db, pkbmId, 2026).peek(2026), 'P9980142260001');
    assert.equal(createNisAllocator(db, smkId, 2026).peek(2026), '20547861260001');

    // Non-listed units (ULA) keep 4-digit year format
    assert.equal(createNisAllocator(db, ulaId, 2026).peek(2026), '31123528014220260001');
  } finally {
    cleanup();
  }
});


