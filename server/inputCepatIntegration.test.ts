import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import ExcelJS from 'exceljs';

const TEMP_STORAGE_DIR = `/tmp/input_cepat_test_storage_${process.pid}`;
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

// Isolate storage BEFORE importing ./db so DB_PATH & STORAGE_DIR point to temp storage
fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
fs.mkdirSync(TEMP_STORAGE_DIR, { recursive: true });
fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const authMod = await import('./auth.ts');
const extraMod = await import('./extraRoutes.ts');
const akademikMod = await import('./akademik.ts');
const skMod = await import('./skUstadz.ts');
const inputCepatMod = await import('./inputCepatRoutes.ts');

const { getDb, reloadDb, DB_PATH, ensureDirectories } = dbMod;
const { createAuthToken, canActorAccessStoragePath } = authMod;

let server: http.Server;
let baseUrl = '';
let superAdminToken = '';
let mtsAdminToken = '';
let mtsBendaharaActor: any = null;
let mtsAdminActor: any = null;
let maAdminActor: any = null;

async function buildExcelBuffer(headers: string[], rows: any[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRow(headers);
  for (const r of rows) {
    ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function apiJson(
  method: string,
  urlPath: string,
  token: string,
  body?: any
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function apiUploadExcel(
  urlPath: string,
  token: string,
  buffer: Buffer,
  fileName = 'test.xlsx'
): Promise<{ status: number; data: any }> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  form.append('file', blob, fileName);
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test.before(async () => {
  ensureDirectories();
  const db = getDb();
  skMod.ensureAllSkUstadz(db);
  skMod.ensureAllSkLembaga(db);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  extraMod.registerExtraRoutes(app);
  akademikMod.registerAkademikRoutes(app);
  inputCepatMod.registerInputCepatRoutes(app);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const superRow = db.prepare("SELECT * FROM pengguna WHERE role = 'SUPER_ADMIN_YAYASAN' LIMIT 1").get() as any;
  const mtsAdminRow = db.prepare("SELECT * FROM pengguna WHERE username = 'admin_mts' LIMIT 1").get() as any;
  assert.ok(superRow, 'Super admin user must exist in backup DB');
  assert.ok(mtsAdminRow, 'admin_mts user must exist in backup DB');

  superAdminToken = createAuthToken(superRow);
  mtsAdminToken = createAuthToken(mtsAdminRow);

  mtsAdminActor = {
    id: mtsAdminRow.id,
    username: mtsAdminRow.username,
    nama: mtsAdminRow.nama,
    role: 'ADMIN',
    jenjang_id: 4,
    allowed_jenjang_ids: [4],
  };
  mtsBendaharaActor = {
    id: 999,
    username: 'bendahara_mts',
    nama: 'Bendahara MTs',
    role: 'BENDAHARA',
    jenjang_id: 4,
    allowed_jenjang_ids: [4],
  };
  maAdminActor = {
    id: 998,
    username: 'admin_ma',
    nama: 'Admin MA',
    role: 'ADMIN',
    jenjang_id: 5,
    allowed_jenjang_ids: [5],
  };
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    getDb().close();
  } catch {
    // ignore
  }
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('Scenario 1: Input satu guru baru (auto NIG, orang_induk, riwayat, SK, dan tidak salah cocok saat NIK kosong)', async () => {
  const res = await apiJson('POST', '/api/input-cepat/guru?jenjangId=4&tahun=2026', mtsAdminToken, {
    nama: 'Ust. Zulfikar Test, S.Pd',
    jenis_kelamin: 'L',
    nik: '',
    nuptk: '',
    jabatan: 'Guru Matematika',
    mapel_diampu: 'Matematika',
    status_kepegawaian: 'GTY / Honor Yayasan',
    pendidikan_terakhir: 'S-1',
    jurusan: 'Pendidikan Matematika',
    honor_bulanan: 1250000,
    no_rekening: '0041234567',
    nama_bank: 'Bank Jatim',
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.match(res.data.nomor_induk_guru, /^G-MTS-2026-\d{4}$/);
  assert.ok(res.data.orang_id > 0);
  assert.ok(res.data.skId > 0);

  // Second teacher with empty NIK and different name must NOT reuse the same orang_id
  const res2 = await apiJson('POST', '/api/input-cepat/guru?jenjangId=4&tahun=2026', mtsAdminToken, {
    nama: 'Ust. Ahmad Blank NIK',
    jenis_kelamin: 'L',
    nik: '-',
    nuptk: '',
    jabatan: 'Guru Bahasa Arab',
    honor_bulanan: 900000,
  });
  assert.equal(res2.status, 200);
  assert.notEqual(res2.data.orang_id, res.data.orang_id);

  // Check riwayat endpoint
  const riw = await apiJson('GET', `/api/input-cepat/guru/${res.data.id}/riwayat`, mtsAdminToken);
  assert.equal(riw.status, 200);
  assert.ok(riw.data.riwayat.length >= 1);
  assert.equal(riw.data.riwayat[0].honor_bulanan, 1250000);
});

test('Scenario 2: Input satu siswa baru (auto NIS per lembaga, orang_induk, riwayat rombel, log mutasi)', async () => {
  const initRes = await apiJson('GET', '/api/input-cepat/init?jenjangId=4&tahun=2026', mtsAdminToken);
  assert.equal(initRes.status, 200);
  const kelasId = initRes.data.kelasList[0]?.id ?? null;

  const res = await apiJson('POST', '/api/input-cepat/siswa?jenjangId=4&tahun=2026', mtsAdminToken, {
    nama: 'Santri MTs Test Satu',
    jenis_kelamin: 'L',
    nik: '3513990101120001',
    nisn: '0129990001',
    tanggal_lahir: '2012-03-15',
    tempat_lahir: 'Probolinggo',
    kelas_id: kelasId,
    nama_ayah: 'Bapak Satu',
    nama_ibu: 'Ibu Satu',
    no_hp: '081234567890',
    alamat: 'Jl. Pesantren No. 1',
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(String(res.data.nis).length >= 6);
  assert.ok(res.data.orang_id > 0);

  const db = getDb();
  const riw = db.prepare('SELECT * FROM siswa_riwayat_rombel WHERE siswa_id = ?').get(res.data.id) as any;
  assert.ok(riw, 'siswa_riwayat_rombel row must exist');
  const log = db.prepare('SELECT * FROM siswa_log_mutasi WHERE siswa_id = ?').get(res.data.id) as any;
  assert.ok(log, 'siswa_log_mutasi row must exist');
  assert.equal(log.aksi, 'DAFTAR_BARU');
});

test('Scenario 3, 4 & 5: Impor 100 guru & 150 siswa, pratinjau error report, rollback atomik, & impor ulang tanpa duplikasi', async () => {
  const db = getDb();
  const initialGuruCount = (db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c;
  const initialSiswaCount = (db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c;

  // Build 100-teacher Excel workbook for MTs (jenjang 4)
  const guruHeaders = [
    'No', 'Nama Lengkap & Gelar', 'L/P', 'NIK (16 Digit)', 'NUPTK', 'Jabatan', 'Mapel Diampu',
    'Status Kepegawaian', 'Honor/Bulan (Rp)', 'No Rekening', 'Nama Bank', 'Aktif (Ya/Tidak)',
  ];
  const guruRows: any[][] = [];
  for (let i = 1; i <= 100; i++) {
    const pad = String(i).padStart(4, '0');
    guruRows.push([
      i,
      `Guru Massal MTs ${pad}`,
      i % 2 === 0 ? 'P' : 'L',
      `351388010180${pad}`,
      `880000000000${pad}`,
      'Guru Mapel',
      `Mapel ${i}`,
      'GTY / Honor Yayasan',
      750000 + i * 1000,
      `1000${pad}`,
      'Bank Jatim',
      'Ya',
    ]);
  }
  const guruBuf = await buildExcelBuffer(guruHeaders, guruRows);

  // Preview 100 teachers -> must NOT write to DB
  const prevGuru = await apiUploadExcel('/api/input-cepat/excel/preview?jenjangId=4&tahun=2026&jenis=guru', mtsAdminToken, guruBuf, 'guru100.xlsx');
  assert.equal(prevGuru.status, 200, JSON.stringify(prevGuru.data));
  assert.equal(prevGuru.data.summary.totalBaris, 100);
  assert.equal(prevGuru.data.summary.baru, 100);
  assert.equal(prevGuru.data.summary.bermasalah, 0);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialGuruCount);

  // Commit 100 teachers
  const commitGuru = await apiUploadExcel('/api/input-cepat/excel/commit?jenjangId=4&tahun=2026&jenis=guru', mtsAdminToken, guruBuf, 'guru100.xlsx');
  assert.equal(commitGuru.status, 200, JSON.stringify(commitGuru.data));
  assert.equal(commitGuru.data.imported, 100);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialGuruCount + 100);

  // Re-import the exact same 100-teacher file -> 0 baru, 100 dilewati, 0 duplicates
  const rePrevGuru = await apiUploadExcel('/api/input-cepat/excel/preview?jenjangId=4&tahun=2026&jenis=guru', mtsAdminToken, guruBuf, 'guru100.xlsx');
  assert.equal(rePrevGuru.status, 200);
  assert.equal(rePrevGuru.data.summary.baru, 0);
  assert.equal(rePrevGuru.data.summary.diperbarui, 0);
  assert.equal(rePrevGuru.data.summary.dilewati, 100);

  const reCommitGuru = await apiUploadExcel('/api/input-cepat/excel/commit?jenjangId=4&tahun=2026&jenis=guru', mtsAdminToken, guruBuf, 'guru100.xlsx');
  assert.equal(reCommitGuru.status, 200);
  assert.equal(reCommitGuru.data.imported, 0);
  assert.equal(reCommitGuru.data.skipped, 100);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialGuruCount + 100);

  // Build 150-student Excel workbook for MTs (jenjang 4)
  const siswaHeaders = [
    'No', 'NIS', 'NISN', 'NIK', 'Nama Lengkap', 'L/P', 'Tempat Lahir', 'Tanggal Lahir',
    'Kelas', 'Nama Ayah', 'Nama Ibu', 'No HP', 'Alamat', 'Status',
  ];
  const siswaRows: any[][] = [];
  for (let i = 1; i <= 150; i++) {
    const pad = String(i).padStart(4, '0');
    const kelasNama = i <= 50 ? '7A Uji' : i <= 100 ? '8A Uji' : '9A Uji';
    siswaRows.push([
      i,
      'AUTO',
      `012300${pad}`,
      `351377010112${pad}`,
      `Siswa Massal MTs ${pad}`,
      i % 2 === 0 ? 'P' : 'L',
      'Probolinggo',
      '2012-07-10',
      kelasNama,
      `Ayah ${pad}`,
      `Ibu ${pad}`,
      `08120000${pad}`,
      `Alamat Desa ${i}`,
      'AKTIF',
    ]);
  }
  const siswaBuf = await buildExcelBuffer(siswaHeaders, siswaRows);

  const prevSiswa = await apiUploadExcel('/api/input-cepat/excel/preview?jenjangId=4&tahun=2026&jenis=siswa', mtsAdminToken, siswaBuf, 'siswa150.xlsx');
  assert.equal(prevSiswa.status, 200, JSON.stringify(prevSiswa.data));
  assert.equal(prevSiswa.data.summary.totalBaris, 150);
  assert.equal(prevSiswa.data.summary.baru, 150);
  assert.equal(prevSiswa.data.summary.bermasalah, 0);

  const commitSiswa = await apiUploadExcel('/api/input-cepat/excel/commit?jenjangId=4&tahun=2026&jenis=siswa', mtsAdminToken, siswaBuf, 'siswa150.xlsx');
  assert.equal(commitSiswa.status, 200, JSON.stringify(commitSiswa.data));
  assert.equal(commitSiswa.data.imported, 150);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialSiswaCount + 150);

  // Verify 150 distinct NIS values were generated for the imported batch
  const distinctNisCount = (
    db.prepare("SELECT COUNT(DISTINCT nis) as c FROM siswa WHERE jenjang_id = 4 AND tahun = 2026 AND nama LIKE 'Siswa Massal MTs %'").get() as any
  ).c;
  assert.equal(distinctNisCount, 150);

  // Re-import exact same 150-student file -> 0 baru, 150 dilewati, 0 duplicates
  const rePrevSiswa = await apiUploadExcel('/api/input-cepat/excel/preview?jenjangId=4&tahun=2026&jenis=siswa', mtsAdminToken, siswaBuf, 'siswa150.xlsx');
  assert.equal(rePrevSiswa.status, 200);
  assert.equal(rePrevSiswa.data.summary.baru, 0);
  assert.equal(rePrevSiswa.data.summary.diperbarui, 0);
  assert.equal(rePrevSiswa.data.summary.dilewati, 150);

  const reCommitSiswa = await apiUploadExcel('/api/input-cepat/excel/commit?jenjangId=4&tahun=2026&jenis=siswa', mtsAdminToken, siswaBuf, 'siswa150.xlsx');
  assert.equal(reCommitSiswa.status, 200);
  assert.equal(reCommitSiswa.data.imported, 0);
  assert.equal(reCommitSiswa.data.skipped, 150);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialSiswaCount + 150);

  // Error validation + atomic rejection when skipErrors=0 + error report download
  const badBuf = await buildExcelBuffer(
    ['Nama', 'NIK', 'L/P'],
    [
      ['Siswa Valid Sementara', '3513660101120001', 'L'],
      ['Siswa NIK Pendek', '12345', 'P'],
    ]
  );
  const badPrev = await apiUploadExcel('/api/input-cepat/excel/preview?jenjangId=4&tahun=2026&jenis=siswa', mtsAdminToken, badBuf, 'bad.xlsx');
  assert.equal(badPrev.status, 200);
  assert.equal(badPrev.data.summary.baru, 1);
  assert.equal(badPrev.data.summary.bermasalah, 1);

  // With skipErrors=0, NEITHER row may be saved
  const badCommit = await apiUploadExcel('/api/input-cepat/excel/commit?jenjangId=4&tahun=2026&jenis=siswa&skipErrors=0', mtsAdminToken, badBuf, 'bad.xlsx');
  assert.equal(badCommit.status, 400);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = 4 AND tahun = 2026').get() as any).c, initialSiswaCount + 150);

  // Download error report in CSV & XLSX
  const csvRes = await fetch(`${baseUrl}/api/input-cepat/excel/error-report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mtsAdminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ format: 'csv', jenis: 'siswa', errors: badPrev.data.errors }),
  });
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('Siswa NIK Pendek'));
});

test('Scenario 6: Guru mengajar di dua lembaga (MTs & MA) + ubah status + riwayat honor', async () => {
  const gRes = await apiJson('POST', '/api/input-cepat/guru?jenjangId=4&tahun=2026', superAdminToken, {
    nama: 'Ust. Lintas Unit MTs MA',
    nik: '3513550101850001',
    nuptk: '5500000000000001',
    jabatan: 'Guru Fiqih',
    honor_bulanan: 1000000,
  });
  assert.equal(gRes.status, 200, JSON.stringify(gRes.data));
  const orangId = gRes.data.orang_id;

  const lintas = await apiJson('POST', `/api/input-cepat/guru/${gRes.data.id}/tugaskan-lintas`, superAdminToken, {
    target_jenjang_id: 5, // MA
    tahun: 2026,
    jabatan: 'Guru Ushul Fiqih MA',
    mapel_diampu: 'Ushul Fiqih',
    honor_bulanan: 1400000,
  });
  assert.equal(lintas.status, 200, JSON.stringify(lintas.data));
  assert.match(lintas.data.nomor_induk_guru, /^G-MA-2026-\d{4}$/);

  const db = getDb();
  const orangCount = (db.prepare("SELECT COUNT(*) as c FROM orang_induk WHERE nik = '3513550101850001'").get() as any).c;
  assert.equal(orangCount, 1);

  const roles = db.prepare('SELECT jenjang_id, peran_kategori, nomor_induk_unit FROM orang_peran_unit WHERE orang_id = ?').all(orangId) as any[];
  assert.equal(roles.length, 2);

  // Toggle status inactive and verify history preserves record
  const patchRes = await apiJson('PATCH', `/api/input-cepat/guru/${lintas.data.id}/status`, superAdminToken, {
    aktif: 0,
    honor_bulanan: 1400000,
    catatan: 'Cuti tugas belajar',
  });
  assert.equal(patchRes.status, 200);
  const riwRes = await apiJson('GET', `/api/input-cepat/guru/${lintas.data.id}/riwayat`, superAdminToken);
  assert.equal(riwRes.status, 200);
  assert.equal(riwRes.data.penempatanLintasLembaga.length, 2);
  assert.ok(riwRes.data.riwayat.some((r: any) => String(r.catatan).includes('Cuti tugas belajar')));
});

test('Scenario 7: Santri pondok sekaligus siswa MTs tanpa duplikasi profil orang_induk', async () => {
  // 1. Register as Santri PONPES (jenjangId = 7)
  const ponpesRes = await apiJson('POST', '/api/input-cepat/siswa?jenjangId=7&tahun=2026', superAdminToken, {
    nama: 'Muhammad Santri Rangkap',
    jenis_kelamin: 'L',
    nik: '3513440101120001',
    nisn: '0124440001',
    tanggal_lahir: '2012-08-17',
    nama_ayah: 'H. Abdullah',
  });
  assert.equal(ponpesRes.status, 200, JSON.stringify(ponpesRes.data));

  // 2. Search via Cari dan Gunakan Data Lama
  const searchRes = await apiJson('GET', '/api/input-cepat/cari-orang?jenjangId=4&q=Santri+Rangkap', superAdminToken);
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.data.items.some((x: any) => x.id === ponpesRes.data.orang_id));

  // 3. Register same person in MTs (jenjangId = 4) using existing_orang_id
  const mtsRes = await apiJson('POST', '/api/input-cepat/siswa?jenjangId=4&tahun=2026', superAdminToken, {
    existing_orang_id: ponpesRes.data.orang_id,
    nama: 'Muhammad Santri Rangkap',
    jenis_kelamin: 'L',
    nik: '3513440101120001',
    nisn: '0124440001',
    tanggal_lahir: '2012-08-17',
    nama_ayah: 'H. Abdullah',
  });
  assert.equal(mtsRes.status, 200, JSON.stringify(mtsRes.data));
  assert.equal(mtsRes.data.orang_id, ponpesRes.data.orang_id);

  const db = getDb();
  const orangRows = db.prepare("SELECT id FROM orang_induk WHERE nik = '3513440101120001'").all();
  assert.equal(orangRows.length, 1);
  const unitRoles = db
    .prepare('SELECT jenjang_id, peran_kategori FROM orang_peran_unit WHERE orang_id = ? ORDER BY jenjang_id ASC')
    .all(ponpesRes.data.orang_id) as any[];
  assert.deepEqual(unitRoles, [
    { jenjang_id: 1, peran_kategori: 'SANTRI' },
    { jenjang_id: 4, peran_kategori: 'SISWA' },
    { jenjang_id: 7, peran_kategori: 'SANTRI' },
  ]);
});

test('Scenario 8 & 9: Kenaikan kelas massal & Mutasi siswa mempertahankan riwayat tahunan', async () => {
  const db = getDb();
  // Create target rombel in TA 2027 for MTs (jenjang 4)
  const k2027 = db
    .prepare(
      `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, kurikulum, tingkat_urutan, aktif)
       VALUES (4, 2027, 'VIII', '8A Naik Uji', 'Kurikulum Merdeka', 8, 1)`
    )
    .run();
  const targetKelasId = Number(k2027.lastInsertRowid);

  // Pick 2 active students from '7A Uji' in TA 2026
  const sampleStudents = db
    .prepare(
      `SELECT s.id, s.orang_id, s.nama FROM siswa s
       JOIN santri_kelas k ON k.id = s.kelas_id
       WHERE s.jenjang_id = 4 AND s.tahun = 2026 AND k.nama_kelas = '7A Uji' AND s.status = 'AKTIF'
       LIMIT 3`
    )
    .all() as Array<{ id: number; orang_id: number; nama: string }>;
  assert.equal(sampleStudents.length, 3);

  // Batch promote 2 students from 2026 -> 2027
  const promoRes = await apiJson('POST', '/api/akademik/proses-massal?jenjangId=4&tahun=2026', mtsAdminToken, {
    dari_tahun: 2026,
    dari_semester: 'GANJIL',
    ke_tahun: 2027,
    ke_semester: 'GANJIL',
    no_sk_keputusan: 'SK-NAIK-2027',
    items: [
      { siswa_id: sampleStudents[0].id, aksi: 'NAIK_KELAS', target_kelas_id: targetKelasId },
      { siswa_id: sampleStudents[1].id, aksi: 'NAIK_KELAS', target_kelas_id: targetKelasId },
    ],
  });
  assert.equal(promoRes.status, 200, JSON.stringify(promoRes.data));
  assert.equal(promoRes.data.summary.naik_kelas, 2);

  // Historical 2026 row must stay NAIK_KELAS, and 2027 row must exist as AKTIF in targetKelasId
  const hist2026 = db
    .prepare('SELECT status_akhir, nama_kelas_snapshot FROM siswa_riwayat_rombel WHERE siswa_id = ? AND tahun = 2026')
    .get(sampleStudents[0].id) as any;
  assert.equal(hist2026.status_akhir, 'NAIK_KELAS');
  const hist2027 = db
    .prepare('SELECT r.status_akhir, r.nama_kelas_snapshot FROM siswa_riwayat_rombel r WHERE r.orang_id = ? AND r.tahun = 2027')
    .get(sampleStudents[0].orang_id) as any;
  assert.equal(hist2027.status_akhir, 'AKTIF');
  assert.equal(hist2027.nama_kelas_snapshot, '8A Naik Uji');

  // Scenario 9: Mutasi Keluar (PINDAH) for student #3
  const mutRes = await apiJson('POST', '/api/akademik/proses-massal?jenjangId=4&tahun=2026', mtsAdminToken, {
    dari_tahun: 2026,
    dari_semester: 'GANJIL',
    items: [
      {
        siswa_id: sampleStudents[2].id,
        aksi: 'PINDAH',
        tujuan_pindah: 'MTs Negeri 1 Probolinggo',
        no_sk_keputusan: 'SURAT-PINDAH-01',
      },
    ],
  });
  assert.equal(mutRes.status, 200, JSON.stringify(mutRes.data));
  assert.equal(mutRes.data.summary.pindah, 1);

  const sAfter = db.prepare('SELECT status FROM siswa WHERE id = ?').get(sampleStudents[2].id) as any;
  assert.equal(sAfter.status, 'PINDAH');
  const mutList = await apiJson('GET', '/api/akademik/mutasi?jenjangId=4', mtsAdminToken);
  assert.equal(mutList.status, 200);
  assert.ok(mutList.data.keluarRows.some((r: any) => r.siswa_id === sampleStudents[2].id && r.status_akhir === 'PINDAH'));
});

test('Scenario 10: Hak akses dokumen pribadi & pemulihan backup', async () => {
  const db = getDb();

  // 1. Verify private document access rules across roles & institutions
  const siswaFile = 'berkas_siswa/jenjang_4/ktp_test.pdf';
  const guruFile = 'berkas_guru/jenjang_4/ktp_guru.pdf';
  const bankFile = 'berkas_guru/jenjang_4/rekening_guru.pdf';
  db.prepare('INSERT INTO siswa (jenjang_id, tahun, nis, nama, scan_ktp_path) VALUES (4, 2026, ?, ?, ?)').run('99901', 'Doc Test Siswa', siswaFile);
  db.prepare('INSERT INTO ustadz (jenjang_id, tahun, nama, scan_ktp_path, scan_rekening_path) VALUES (4, 2026, ?, ?, ?)').run('Doc Test Guru', guruFile, bankFile);

  assert.equal(canActorAccessStoragePath(db, mtsAdminActor, siswaFile), true);
  assert.equal(canActorAccessStoragePath(db, mtsAdminActor, guruFile), true);
  assert.equal(canActorAccessStoragePath(db, maAdminActor, siswaFile), false, 'Cross-institution admin must be blocked');
  assert.equal(canActorAccessStoragePath(db, mtsBendaharaActor, siswaFile), false, 'Bendahara must be blocked from student ID docs');
  assert.equal(canActorAccessStoragePath(db, mtsBendaharaActor, guruFile), false, 'Bendahara must be blocked from teacher KTP');
  assert.equal(canActorAccessStoragePath(db, mtsBendaharaActor, bankFile), true, 'Bendahara may view teacher bank scan for payroll');

  // 2. Verify backup snapshot & restore flow
  const guruCountBefore = (db.prepare('SELECT COUNT(*) as c FROM ustadz').get() as any).c;
  const siswaCountBefore = (db.prepare('SELECT COUNT(*) as c FROM siswa').get() as any).c;

  const snapPath = path.join(TEMP_STORAGE_DIR, 'manual_restore_snapshot.db');
  await db.backup(snapPath);
  assert.ok(fs.statSync(snapPath).size > 0);

  // Simulate accidental destructive mutation
  db.prepare('DELETE FROM siswa WHERE jenjang_id = 4').run();
  assert.ok((db.prepare('SELECT COUNT(*) as c FROM siswa').get() as any).c < siswaCountBefore);

  // Restore snapshot and reload database connection
  db.close();
  fs.copyFileSync(snapPath, DB_PATH);
  const restoredDb = reloadDb();

  assert.equal((restoredDb.prepare('SELECT COUNT(*) as c FROM ustadz').get() as any).c, guruCountBefore);
  assert.equal((restoredDb.prepare('SELECT COUNT(*) as c FROM siswa').get() as any).c, siswaCountBefore);
});

test('Scenario 11: Impor Excel Guru & Siswa via /api/ustadz/excel-import dan /api/yayasan/excel-import', async () => {
  const db = getDb();

  // 1. Impor Guru format EMIS 4.0 ke ULA (jenjangId=1) via /api/yayasan/excel-import?jenis=ustadz
  const emisGuruBuf = await buildExcelBuffer(
    ['Nama Lengkap', 'NIK', 'NUPTK', 'Status Kepegawaian', 'NIP', 'Jenis Kelamin', 'Tempat Lahir', 'Tanggal Lahir', 'Nomor Handphone', 'Email', 'Email Akun Madrasah Digital', 'Password Awal', 'Tugas', 'Mata Pelajaran', 'Penempatan'],
    [['Ust. Impor Yayasan Uji', '3513010101850001', '1234567890123456', 'Non PNS', '', 'L', 'Probolinggo', '1985-01-01', '081234567890', 'ust.uji@example.com', '', '', 'Guru Mapel', 'Fiqih', 'Satminkal']]
  );
  const yayGuruRes = await apiUploadExcel('/api/yayasan/excel-import?jenjangId=1&jenis=ustadz&tahun=2026', superAdminToken, emisGuruBuf, 'guru_emis_ula.xlsx');
  assert.equal(yayGuruRes.status, 200, JSON.stringify(yayGuruRes.data));
  assert.equal(yayGuruRes.data.imported, 1);

  const insertedUla = db.prepare("SELECT nomor_induk_guru, nama FROM ustadz WHERE jenjang_id = 1 AND nik = '3513010101850001'").get() as any;
  assert.ok(insertedUla, 'Inserted ULA teacher must exist');
  assert.match(insertedUla.nomor_induk_guru, /^G-ULA-2026-\d{4}$/);

  // 2. Re-import via /api/ustadz/excel-import?jenjangId=1 updates without duplicating
  const directGuruRes = await apiUploadExcel('/api/ustadz/excel-import?jenjangId=1&tahun=2026', superAdminToken, emisGuruBuf, 'guru_direct_ula.xlsx');
  assert.equal(directGuruRes.status, 200, JSON.stringify(directGuruRes.data));
  assert.equal(directGuruRes.data.updated, 1);
  assert.equal(directGuruRes.data.imported, 0);

  // 3. Import non-EMIS Guru to SMK (jenjangId=6)
  const smkGuruBuf = await buildExcelBuffer(
    ['No', 'Nama Lengkap & Gelar', 'NIK', 'NUPTK', 'Jabatan', 'Honor Bulanan (Rp)'],
    [[1, 'Guru SMK Excel Uji, S.Pd', '3513010202900002', '', 'Guru Produktif', 1200000]]
  );
  const smkRes = await apiUploadExcel('/api/ustadz/excel-import?jenjangId=6&tahun=2026', superAdminToken, smkGuruBuf, 'guru_smk.xlsx');
  assert.equal(smkRes.status, 200, JSON.stringify(smkRes.data));
  assert.equal(smkRes.data.imported, 1);

  // 4. Import Siswa via /api/yayasan/excel-import?jenjangId=6&jenis=siswa
  const smkSiswaBuf = await buildExcelBuffer(
    ['No', 'NIS (Kosongkan = Otomatis)', 'NISN', 'NIK', 'Nama Lengkap Siswa', 'L/P', 'Tingkat - Rombel', 'Status'],
    [[1, '', '0099887766', '3513010505080003', 'Siswa SMK Excel Uji', 'L', 'X - RPL 1', 'AKTIF']]
  );
  const siswaRes = await apiUploadExcel('/api/yayasan/excel-import?jenjangId=6&jenis=siswa&tahun=2026', superAdminToken, smkSiswaBuf, 'siswa_smk.xlsx');
  assert.equal(siswaRes.status, 200, JSON.stringify(siswaRes.data));
  assert.equal(siswaRes.data.imported, 1);
});

