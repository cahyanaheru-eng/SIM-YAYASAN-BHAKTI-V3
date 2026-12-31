import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-audit-fixes-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const authMod = await import('./auth.ts');
const spjRulesMod = await import('./spjRules.ts');
const preflightMod = await import('./preflight.ts');
const reportsMod = await import('./reports.ts');
const arkasMod = await import('./arkas2026.ts');
const lpjDraftsMod = await import('./lpjDrafts.ts');
const skMod = await import('./skUstadz.ts');

const { getDb, ensureDirectories, rebuildBukuKas, STORAGE_DIR } = dbMod;
const {
  createAuthToken,
  verifyAuthToken,
  revokeToken,
  getAuthenticatedActor,
  canActorAccessStoragePath,
} = authMod;
const {
  isKonsumsiTransaction,
  isHonorTransaction,
  resolveHonorRecipientsForTrx,
  matchSkUstadzForRecipients,
  evaluateTransaksiSpjRules,
} = spjRulesMod;
const { getPreFlightAndWorkspaceSummary } = preflightMod;
const { checkSpjCompleteness, generateSpjLengkapPdf, generateSpjWordDocx } = reportsMod;
const { generateArkasPdf } = arkasMod;
const { generateSingleDraftPdf, generateSingleDraftWordDocx } = lpjDraftsMod;

test.before(() => {
  ensureDirectories();
  const db = getDb();
  skMod.ensureAllSkUstadz(db);
  skMod.ensureAllSkLembaga(db);
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('1. Security hardening: jti revocation, token_version bump invalidation, and storage path isolation', () => {
  const db = getDb();
  const userRow = db
    .prepare("SELECT id, role, jenjang_id, COALESCE(token_version, 1) as token_version FROM pengguna WHERE status = 'AKTIF' LIMIT 1")
    .get() as { id: number; role: any; jenjang_id: number | null; token_version: number };
  assert.ok(userRow);

  const tokenA = createAuthToken(userRow);
  const payloadA = verifyAuthToken(tokenA);
  assert.ok(payloadA?.jti);
  assert.equal(payloadA?.ver, userRow.token_version);

  const fakeReq = (tok: string) => ({ headers: { authorization: `Bearer ${tok}` } } as any);
  assert.equal(getAuthenticatedActor(fakeReq(tokenA))?.id, userRow.id);

  // Logout revocation via jti
  assert.equal(revokeToken(db, tokenA), true);
  assert.equal(getAuthenticatedActor(fakeReq(tokenA)), null);

  // Fresh token works, then bumping token_version invalidates it immediately
  const tokenB = createAuthToken(userRow);
  assert.equal(getAuthenticatedActor(fakeReq(tokenB))?.id, userRow.id);

  db.prepare('UPDATE pengguna SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(userRow.id);
  assert.equal(getAuthenticatedActor(fakeReq(tokenB)), null);

  // Storage path access isolation (cross-unit + private docs + traversal)
  const adminUla = {
    id: 501,
    nama: 'Admin ULA',
    username: 'admin_ula_test',
    role: 'ADMIN' as const,
    jenjang_id: 1,
    allowed_jenjang_ids: [1],
  };
  const bendaharaUla = {
    id: 502,
    nama: 'Bendahara ULA',
    username: 'bendahara_ula_test',
    role: 'BENDAHARA' as const,
    jenjang_id: 1,
    allowed_jenjang_ids: [1],
  };
  assert.equal(canActorAccessStoragePath(db, adminUla, 'bukti_transaksi/jenjang_1/nota.jpg'), true);
  assert.equal(canActorAccessStoragePath(db, adminUla, 'bukti_transaksi/jenjang_4/nota.jpg'), false);
  assert.equal(canActorAccessStoragePath(db, bendaharaUla, 'berkas_guru/jenjang_1/ktp.jpg'), false);
  assert.equal(canActorAccessStoragePath(db, adminUla, '../spj_miftahul_ulum_2026.db'), false);
});

test('2. SPJ Rule *1 (Konsumsi/Rapat): flags missing Undangan, Notulen, Daftar Hadir, Foto Kegiatan until fulfilled', () => {
  const db = getDb();
  const jenjangId = 1;
  const tahun = 2026;
  const trxNo = `TRX-KONSUMSI-${Date.now()}`;
  const trxDate = `${tahun}-08-12`;

  // Ensure clean profil so spj_profil does not interfere
  db.prepare(
    `UPDATE profil_madrasah
     SET nama_kepala = 'KH. Ahmad', nama_bendahara = 'Siti Rahmah', nama_bank = 'BSI',
         nomor_rekening = '700123456', nomor_identitas = '311235040001', alamat = 'Banyuanyar'
     WHERE jenjang_id = ?`
  ).run(jenjangId);

  const trxId = Number(
    db
      .prepare(
        `INSERT INTO transaksi (
          jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, nama_kegiatan, uraian,
          nama_penerima, jumlah, pajak, total_dibayar, metode_pembayaran, status_bukti, status_persetujuan, status, created_by
        ) VALUES (?, ?, ?, ?, 'PENGELUARAN', 'Rapat Dewan Guru', 'Konsumsi Makan Siang & Snack Rapat', 'Warung Barokah', 450000, 0, 450000, 'TUNAI', 'LENGKAP', 'DISETUJUI', 'TERCATAT', 1)`
      )
      .run(jenjangId, tahun, trxNo, trxDate).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima)
     VALUES (?, ?, ?, ?, 'Bendahara', 450000, 'Empat Ratus Lima Puluh Ribu Rupiah', 'Konsumsi Rapat', 'Warung Barokah')`
  ).run(jenjangId, trxId, `KWT-${trxNo}`, trxDate);
  db.prepare(
    `INSERT INTO dokumen_pendukung (jenjang_id, transaksi_id, jenis_dokumen, nama_file, lokasi_file)
     VALUES (?, ?, 'NOTA_ASLI', 'nota.pdf', ?)`
  ).run(jenjangId, trxId, `bukti_transaksi/jenjang_${jenjangId}/${trxNo}/nota.pdf`);

  const trxRow = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(trxId) as any;
  assert.equal(isKonsumsiTransaction(trxRow), true);

  const evalBefore = evaluateTransaksiSpjRules(db, trxRow);
  assert.ok(evalBefore.rule1Issues.some((msg) => /Undangan/i.test(msg)));
  assert.ok(evalBefore.rule1Issues.some((msg) => /Notulen/i.test(msg)));
  assert.ok(evalBefore.rule1Issues.some((msg) => /Daftar Hadir/i.test(msg)));
  assert.ok(evalBefore.rule1Issues.some((msg) => /FOTO_KEGIATAN/i.test(msg)));

  const compBefore = checkSpjCompleteness(db, jenjangId, tahun, 'TAHAP_2');
  const trxIssueBefore = compBefore.issues.find((i) => i.transaksi_id === trxId);
  assert.ok(trxIssueBefore && trxIssueBefore.kekurangan.length >= 4);

  const pfBefore = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, 'GANJIL', 'TAHAP_2');
  const rule1CheckBefore = pfBefore.checks.find((c) => c.id === 'spj_konsumsi_rapat');
  assert.equal(rule1CheckBefore?.status, 'WARN');
  assert.ok(rule1CheckBefore?.details?.some((d) => d.includes(trxNo)));

  // Fulfill all Rule *1 requirements with matching date & FOTO_KEGIATAN
  const insLk = db.prepare(
    `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, transaksi_id)
     VALUES (?, ?, ?, ?, ?, ?, '09.00 WIB', 'Aula', 'Rapat evaluasi', ?, ?)`
  );
  const pesertaJson = JSON.stringify([{ nama: 'Peserta A', jabatan: 'Guru', keterangan: 'Hadir' }]);
  insLk.run(jenjangId, tahun, 'UNDANGAN', `UND/${trxNo}`, 'Undangan Rapat', trxDate, pesertaJson, trxId);
  insLk.run(jenjangId, tahun, 'NOTULEN', `NOT/${trxNo}`, 'Notulen Rapat', trxDate, pesertaJson, trxId);
  insLk.run(jenjangId, tahun, 'DAFTAR_HADIR', `DH/${trxNo}`, 'Daftar Hadir Rapat', trxDate, pesertaJson, trxId);

  const fotoRel = `bukti_transaksi/jenjang_${jenjangId}/${trxNo}/foto_rapat.png`;
  const fotoAbs = path.join(STORAGE_DIR, fotoRel);
  fs.mkdirSync(path.dirname(fotoAbs), { recursive: true });
  // Tiny valid 1x1 PNG bytes
  fs.writeFileSync(
    fotoAbs,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8m0AAAAASUVORK5CYII=',
      'base64'
    )
  );
  db.prepare(
    `INSERT INTO dokumen_pendukung (jenjang_id, transaksi_id, jenis_dokumen, nama_file, lokasi_file)
     VALUES (?, ?, 'FOTO_KEGIATAN', 'foto_rapat.png', ?)`
  ).run(jenjangId, trxId, fotoRel);

  const evalAfter = evaluateTransaksiSpjRules(db, trxRow);
  assert.equal(evalAfter.rule1Issues.length, 0);

  const compAfter = checkSpjCompleteness(db, jenjangId, tahun, 'TAHAP_2');
  assert.equal(compAfter.issues.some((i) => i.transaksi_id === trxId), false);
  const pfAfter = getPreFlightAndWorkspaceSummary(db, jenjangId, tahun, 'GANJIL', 'TAHAP_2');
  assert.equal(pfAfter.checks.find((c) => c.id === 'spj_konsumsi_rapat')?.status, 'PASS');
});

test('3. SPJ Rule *2 (Honor/Transport) & Sequential Paket PDF/DOCX filtering SK Ustadz to actual recipients', async () => {
  const db = getDb();
  const jenjangId = 4; // MTS
  const tahun = 2026;

  // Insert two active ustadz with SK: only Ustadz Alpha is paid in honor transaction
  const u1Id = Number(
    db
      .prepare(
        `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, aktif)
         VALUES (?, ?, 'Ust. Alpha Audit', 'Guru Mapel', 800000, 1)`
      )
      .run(jenjangId, tahun).lastInsertRowid
  );
  const u2Id = Number(
    db
      .prepare(
        `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, aktif)
         VALUES (?, ?, 'Ust. Beta Tidak Dibayar', 'Guru Mapel', 700000, 1)`
      )
      .run(jenjangId, tahun).lastInsertRowid
  );

  // Create SK ONLY for u2 initially so u1 fails missing SK check
  const sk2Id = skMod.ensureSkForUstadz(db, u2Id, tahun);
  db.prepare('UPDATE sk_ustadz SET nomor_sk = ? WHERE id = ?').run('SK-BETA-002', sk2Id);

  const trxNo = `TRX-HONOR-${Date.now()}`;
  const trxDate = `${tahun}-09-10`;
  const honorPenerimaMismatch = JSON.stringify([
    { ustadz_id: u1Id, nama: 'Ust. Alpha Audit', jabatan: 'Guru Mapel', bulan_jumlah: 1, nominal: 500000, pajak: 0, diterima: 500000 },
  ]);

  const trxId = Number(
    db
      .prepare(
        `INSERT INTO transaksi (
          jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, nama_kegiatan, uraian,
          nama_penerima, jumlah, pajak, total_dibayar, metode_pembayaran, honor_penerima_json, status_bukti, status_persetujuan, status, created_by
        ) VALUES (?, ?, ?, ?, 'PENGELUARAN', 'Pembayaran Honorarium Guru', 'Honor Mengajar Bulan September', 'Ust. Alpha Audit', 800000, 0, 800000, 'TRANSFER', ?, 'LENGKAP', 'DISETUJUI', 'TERCATAT', 1)`
      )
      .run(jenjangId, tahun, trxNo, trxDate, honorPenerimaMismatch).lastInsertRowid
  );
  db.prepare(
    `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima)
     VALUES (?, ?, ?, ?, 'Bendahara', 800000, 'Delapan Ratus Ribu Rupiah', 'Honor Mengajar', 'Ust. Alpha Audit')`
  ).run(jenjangId, trxId, `KWT-${trxNo}`, trxDate);
  db.prepare(
    `INSERT INTO dokumen_pendukung (jenjang_id, transaksi_id, jenis_dokumen, nama_file, lokasi_file)
     VALUES (?, ?, 'BUKTI_TRANSFER', 'tf.pdf', ?)`
  ).run(jenjangId, trxId, `bukti_transaksi/jenjang_${jenjangId}/${trxNo}/tf.pdf`);

  const trxRowBefore = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(trxId) as any;
  assert.equal(isHonorTransaction(trxRowBefore), true);
  const evalBefore = evaluateTransaksiSpjRules(db, trxRowBefore);
  assert.ok(evalBefore.rule2Issues.some((m) => /Daftar Hadir/i.test(m)));
  assert.ok(evalBefore.rule2Issues.some((m) => /SK Guru\/Ustadz/i.test(m) && m.includes('Ust. Alpha Audit')));
  assert.ok(evalBefore.rule2Issues.some((m) => /berbeda dengan nominal transaksi/i.test(m)));

  // Fix: add DAFTAR_HADIR, add SK for u1, and match honor_penerima_json nominal to 800000
  db.prepare(
    `INSERT INTO lampiran_kegiatan (jenjang_id, tahun, jenis, nomor_dokumen, judul, tanggal, waktu, tempat, agenda_uraian, peserta_json, transaksi_id)
     VALUES (?, ?, 'DAFTAR_HADIR', ?, 'Daftar Hadir Mengajar September', ?, '07.00 WIB', 'Madrasah', 'Daftar hadir guru penerima honor', ?, ?)`
  ).run(
    jenjangId,
    tahun,
    `DH/${trxNo}`,
    trxDate,
    JSON.stringify([{ nama: 'Ust. Alpha Audit', jabatan: 'Guru Mapel', keterangan: 'Hadir' }]),
    trxId
  );
  const sk1Id = skMod.ensureSkForUstadz(db, u1Id, tahun);
  db.prepare('UPDATE sk_ustadz SET nomor_sk = ? WHERE id = ?').run('SK-ALPHA-001', sk1Id);
  db.prepare('UPDATE transaksi SET honor_penerima_json = ? WHERE id = ?').run(
    JSON.stringify([
      { ustadz_id: u1Id, nama: 'Ust. Alpha Audit', jabatan: 'Guru Mapel', bulan_jumlah: 1, nominal: 800000, pajak: 0, diterima: 800000 },
    ]),
    trxId
  );

  const trxRowAfter = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(trxId) as any;
  const evalAfter = evaluateTransaksiSpjRules(db, trxRowAfter);
  assert.equal(evalAfter.rule2Issues.length, 0);

  const recipients = resolveHonorRecipientsForTrx(db, trxRowAfter);
  assert.equal(recipients.length, 1);
  assert.equal(recipients[0].ustadz_id, u1Id);
  assert.equal(recipients[0].nominal, 800000);

  const allSkMts = skMod.getAllSkUstadz(db, jenjangId, tahun);
  const matchedSk = matchSkUstadzForRecipients(allSkMts, recipients);
  assert.equal(matchedSk.some((s) => s.ustadz_id === u1Id), true);
  assert.equal(matchedSk.some((s) => s.ustadz_id === u2Id), false);

  rebuildBukuKas(db, jenjangId, tahun);

  // Verify Sequential Paket SPJ PDF & Word outputs
  const { buffer: pdfBuf } = await generateSpjLengkapPdf(db, {
    jenjangId,
    tahun,
    tahap: 'TAHAP_2',
    includeSptjm: true,
  });
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfBuf.byteLength > 2000);

  const docxBuf = await generateSpjWordDocx(db, {
    jenjangId,
    tahun,
    tahap: 'TAHAP_2',
    includeSptjm: true,
  });
  assert.equal(docxBuf.subarray(0, 2).toString('utf8'), 'PK');
  const zip = new AdmZip(docxBuf);
  const docXml = zip.readAsText('word/document.xml');
  assert.ok(docXml.includes('Ust. Alpha Audit'), 'DOCX must include paid honor recipient and SK');
  assert.ok(docXml.includes('SK-ALPHA-001'), 'DOCX must include matched SK Ustadz number');
  assert.equal(
    docXml.includes('SK-BETA-002'),
    false,
    'DOCX must NOT dump unrelated SK Ustadz when honor recipients exist'
  );
});

test('4. Editorial Pages 11+ PDFs & DOCX (ARKAS & LPJ Drafts) render cleanly', async () => {
  const db = getDb();
  const arkasPdf = await generateArkasPdf(db, 4, 2026);
  assert.equal(arkasPdf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(arkasPdf.byteLength > 1500);

  const sptjmPdf = await generateSingleDraftPdf(db, 'KATA_PENGANTAR', 1, 2026, 'TAHAP_2');
  assert.equal(sptjmPdf.subarray(0, 5).toString('utf8'), '%PDF-');

  const sptjmDocx = await generateSingleDraftWordDocx(db, 'KATA_PENGANTAR', 1, 2026, 'TAHAP_2');
  assert.equal(sptjmDocx.subarray(0, 2).toString('utf8'), 'PK');
});
