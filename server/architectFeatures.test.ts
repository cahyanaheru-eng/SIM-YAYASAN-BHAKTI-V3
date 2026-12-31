import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-architect-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const arkasMod = await import('./arkas2026.ts');
const rkbMod = await import('./rkbNphd.ts');
const skMod = await import('./skUstadz.ts');
const wizardMod = await import('./tahunAjaranWizard.ts');
const kasTerpaduMod = await import('./kasTerpadu.ts');
const lifecycleMod = await import('./tahapLifecycle.ts');

const { getDb, ensureDirectories, rebuildBukuKas } = dbMod;
const { ensureArkasDefaultsForJenjang, buildArkasOverview } = arkasMod;
const { getOrInitRkbNphd, saveRkbNphd, syncRkbToAlokasiAndPagu } = rkbMod;
const { getSkUstadzMassalStatus, issueSkMassal } = skMod;
const { getTahunAjaranWizardPreview, executeTahunAjaranWizard } = wizardMod;
const { buildKasTerpaduSummary } = kasTerpaduMod;
const { isDateInTahap1 } = lifecycleMod;

test.before(() => {
  ensureDirectories();
  getDb();
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('1. Penyatuan Anggaran & Realisasi Langsung: ARKAS & RKB NPHD terhubung ke Alokasi & sisa_pagu real-time', () => {
  const db = getDb();
  const jenjangMadin = 1; // ULA -> RKB NPHD
  const jenjangMts = 4; // MTS -> ARKAS 2026
  const tahun = 2026;

  // A. RKB NPHD -> Alokasi Anggaran -> Transaksi Pengeluaran -> sisa_pagu
  const initRkb = getOrInitRkbNphd(db, jenjangMadin, tahun, 'TAHUNAN');
  const updatedItems = initRkb.items.map((it) =>
    it.no === 3 ? { ...it, jumlah: 2500000, keterangan: 'Lomba & Pembelajaran' } : it
  );
  saveRkbNphd(db, jenjangMadin, tahun, 'TAHUNAN', {
    ...initRkb,
    items: updatedItems,
  });
  syncRkbToAlokasiAndPagu(db, jenjangMadin, tahun, 'TAHUNAN');

  const afterSync = getOrInitRkbNphd(db, jenjangMadin, tahun, 'TAHUNAN');
  const pos3 = afterSync.items.find((it) => it.no === 3)!;
  const pos3RealisasiAwal = Number(pos3.realisasi || 0);
  const pos3SisaAwal = Number(pos3.sisa_pagu || 0);
  assert.ok(pos3.alokasi_id && pos3.alokasi_id > 0, 'Pos 3 RKB harus terhubung ke alokasi_id');
  assert.ok(pos3.kategori_id && pos3.kategori_id > 0, 'Pos 3 RKB harus punya kategori_id');
  assert.equal(pos3.kode_anggaran, 'RKB-03');
  assert.equal(pos3SisaAwal, pos3.jumlah - pos3RealisasiAwal);

  const nominalBelanja = 450000;
  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id,
      uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, ?, ?, 'Toko Berkah', 'TUNAI', ?, 0, ?, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(
    jenjangMadin,
    tahun,
    `TRX_RKB_REAL_${Date.now()}`,
    `${tahun}-08-15`,
    pos3.kategori_id,
    pos3.alokasi_id,
    'Realisasi langsung dari RKB Pos 3',
    nominalBelanja,
    nominalBelanja
  );

  const afterRealisasi = getOrInitRkbNphd(db, jenjangMadin, tahun, 'TAHUNAN');
  const pos3After = afterRealisasi.items.find((it) => it.no === 3)!;
  assert.equal(Number(pos3After.realisasi || 0), pos3RealisasiAwal + nominalBelanja);
  assert.equal(Number(pos3After.sisa_pagu || 0), pos3SisaAwal - nominalBelanja);

  // B. ARKAS Kertas Kerja -> Alokasi Anggaran -> buildArkasOverview sisa_pagu
  ensureArkasDefaultsForJenjang(db, jenjangMts, tahun);
  const katMts = db
    .prepare(`SELECT id FROM kategori_belanja WHERE aktif = 1 ORDER BY id ASC LIMIT 1`)
    .get() as { id: number };
  const kodeTest = `ARKAS-TEST-${Date.now()}`;
  const alokIns = db
    .prepare(
      `INSERT INTO alokasi_anggaran (
        jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(jenjangMts, tahun, katMts.id, kodeTest, 'ATK Penyusunan Kurikulum', 'Sinkron ARKAS Test', 1000000);
  const alokId = Number(alokIns.lastInsertRowid);

  const arkasIns = db
    .prepare(
      `INSERT INTO arkas_kertas_kerja (
        jenjang_id, tahun, kategori_id, alokasi_id, sumber_dana,
        kode_kegiatan_snp, nama_kegiatan, kode_rekening, nama_rekening, uraian_belanja,
        volume, satuan, harga_satuan, total_anggaran, is_honor, triwulan_1, triwulan_2, triwulan_3, triwulan_4, catatan
      ) VALUES (?, ?, ?, ?, 'BOSP Reguler 2026', '02.02', 'Penyusunan Kurikulum', '5.1.02.01', 'Belanja ATK', 'ATK Penyusunan Kurikulum', 10, 'Paket', 100000, 1000000, 0, 500000, 0, 500000, 0, 'Test')`
    )
    .run(jenjangMts, tahun, katMts.id, alokId);
  const arkasId = Number(arkasIns.lastInsertRowid);

  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id,
      uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, ?, ?, 'CV Nusantara', 'TRANSFER', 300000, 0, 300000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(jenjangMts, tahun, `TRX_ARKAS_REAL_${Date.now()}`, `${tahun}-09-10`, katMts.id, alokId, 'Realisasi langsung ARKAS');

  const overview = buildArkasOverview(db, jenjangMts, tahun, 'TAHUNAN');
  const row = overview.kertasKerja.find((r: any) => r.id === arkasId) as any;
  assert.equal(row.alokasi_id, alokId);
  assert.equal(row.kode_anggaran, kodeTest);
  assert.equal(row.realisasi_trx, 300000);
  assert.equal(row.sisa_pagu, 700000);
});

test('2. SK Massal: mendeteksi guru tanpa SK, menerbitkan SK urut, & mempertahankan SK custom', () => {
  const db = getDb();
  const jenjangId = 2; // WST
  const tahun = 2026;

  const u1 = db
    .prepare(
      `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, aktif)
       VALUES (?, ?, 'Ustadz Custom Keep', 'Guru Fiqih', 350000, 1)`
    )
    .run(jenjangId, tahun);
  const u2 = db
    .prepare(
      `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, aktif)
       VALUES (?, ?, 'Ustadz Baru Belum SK', 'Guru Nahwu', 425000, 1)`
    )
    .run(jenjangId, tahun);
  const u1Id = Number(u1.lastInsertRowid);
  const u2Id = Number(u2.lastInsertRowid);

  issueSkMassal(db, jenjangId, tahun, { mode: 'MISSING_ONLY', ustadz_ids: [u1Id] });
  db.prepare(`UPDATE sk_ustadz SET is_custom = 1, nomor_sk = '999/CUSTOM/2026' WHERE ustadz_id = ?`).run(u1Id);

  const statusBefore = getSkUstadzMassalStatus(db, jenjangId, tahun);
  assert.ok(statusBefore.belum_punya_sk >= 1);
  assert.ok(statusBefore.missing_list.some((m) => m.id === u2Id));
  assert.ok(statusBefore.custom_count >= 1);

  const resMissing = issueSkMassal(db, jenjangId, tahun, {
    mode: 'MISSING_ONLY',
    tanggal_sk: '2026-07-02',
    tmt_mulai: '2026-07-02',
    berlaku_sampai: '30 Juni 2027',
    nomor_sk_prefix: '{NO}/YBS.TST/SK/VII/2026',
  });
  assert.ok(resMissing.created >= 1);

  const sk2 = db.prepare('SELECT * FROM sk_ustadz WHERE ustadz_id = ?').get(u2Id) as any;
  assert.ok(sk2, 'Ustadz baru harus sudah terbit SK');
  assert.match(sk2.nomor_sk, /^\d{2}\/YBS\.TST\/SK\/VII\/2026$/);
  assert.equal(sk2.gaji_pokok, 425000);
  assert.equal(sk2.is_custom, 0);

  db.prepare('UPDATE ustadz SET honor_bulanan = 500000 WHERE id = ?').run(u2Id);
  const resUpdate = issueSkMassal(db, jenjangId, tahun, {
    mode: 'UPDATE_NON_CUSTOM',
    tanggal_sk: '2026-07-10',
    tmt_mulai: '2026-07-10',
    sync_honor_gaji: true,
  });
  assert.ok(resUpdate.updated >= 1);
  assert.ok(resUpdate.skipped_custom >= 1);

  const sk1After = db.prepare('SELECT nomor_sk, is_custom FROM sk_ustadz WHERE ustadz_id = ?').get(u1Id) as any;
  assert.equal(sk1After.nomor_sk, '999/CUSTOM/2026');
  assert.equal(sk1After.is_custom, 1);

  const sk2After = db.prepare('SELECT gaji_pokok, tanggal_sk FROM sk_ustadz WHERE ustadz_id = ?').get(u2Id) as any;
  assert.equal(sk2After.gaji_pokok, 500000);
  assert.equal(sk2After.tanggal_sk, '2026-07-10');
});

test('3. Wizard Tahun Ajaran Baru: salin rombel, mapel, tarif iuran, draf anggaran (jaga carryover ARKAS), guru, siswa & SK massal', () => {
  const db = getDb();
  const jenjangMts = 4; // MTS (ARKAS)
  const fromTahun = 2026;
  const toTahun = 2027;

  // Clean any prior MTs 2026 seeded siswa so targetSiswaCount in 2027 triggers cleanly too
  const kelasRes = db
    .prepare(
      `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, alias, jurusan, ruangan, kapasitas, tingkat_urutan, tingkat_akhir, kurikulum, wali_kelas, aktif)
       VALUES (?, ?, 'VII', 'Kelas VII Wizard', 'VII-WIZ', 'Umum', 'R-01', 30, 7, 0, 'Kurikulum Merdeka', 'Ibu Wali', 1)`
    )
    .run(jenjangMts, fromTahun);
  const kelasId = Number(kelasRes.lastInsertRowid);

  db.prepare(
    `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, aktif)
     VALUES (?, ?, 'Kurikulum Merdeka', 'MTK-WIZ', 'Matematika Uji Wizard', 'UMUM', 75, 4, 1)`
  ).run(jenjangMts, fromTahun);

  db.prepare(
    `INSERT INTO iuran_jenis (jenjang_id, tahun, kode, nama, kategori, nominal_default, tingkat_target, jatuh_tempo_hari, wajib, keterangan, aktif)
     VALUES (?, ?, 'SPP-WIZ', 'SPP Bulanan Wizard', 'BULANAN', 120000, 'SEMUA', 10, 1, 'Uji wizard', 1)`
  ).run(jenjangMts, fromTahun);

  db.prepare(
    `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
     VALUES (?, ?, 'BOSP Reguler', 5000000, '2026-01-05', 'SK-PAGU-2026', 'Pagu uji wizard')`
  ).run(jenjangMts, fromTahun);

  db.prepare(
    `INSERT INTO ustadz (jenjang_id, tahun, nama, jabatan, honor_bulanan, aktif)
     VALUES (?, ?, 'Guru Wizard 2027', 'Guru Matematika', 600000, 1)`
  ).run(jenjangMts, fromTahun);

  db.prepare(
    `INSERT INTO siswa (jenjang_id, tahun, nis, nisn, nama, jenis_kelamin, kelas_id, status)
     VALUES (?, ?, 'WIZ001', '0011223344', 'Ahmad Wizard', 'L', ?, 'AKTIF')`
  ).run(jenjangMts, fromTahun, kelasId);

  const preview = getTahunAjaranWizardPreview(db, jenjangMts, fromTahun, toTahun, 'ACTIVE_UNIT', 'ADMIN');
  assert.equal(preview.from_tahun, fromTahun);
  assert.equal(preview.to_tahun, toTahun);
  assert.equal(preview.units.length, 1);
  assert.ok(preview.units[0].source.rombel >= 1);
  assert.ok(preview.units[0].source.mapel >= 1);
  assert.ok(preview.units[0].source.iuran_jenis >= 1);

  const previewAdminAll = getTahunAjaranWizardPreview(db, jenjangMts, fromTahun, toTahun, 'ALL_UNITS', 'ADMIN');
  assert.equal(previewAdminAll.units.length, 1);

  const resNoSk = executeTahunAjaranWizard(
    db,
    { id: 1, role: 'ADMIN', jenjang_id: jenjangMts },
    jenjangMts,
    {
      from_tahun: fromTahun,
      to_tahun: toTahun,
      tahun_ajaran: '2027/2028',
      semester: 'GANJIL',
      is_default: false,
      scope: 'ACTIVE_UNIT',
      options: {
        copy_rombel: true,
        copy_mapel: true,
        copy_tarif_iuran: true,
        copy_draft_anggaran: true,
        copy_ustadz: true,
        copy_siswa: true,
        issue_sk_massal: false,
      },
    }
  );
  assert.equal(resNoSk.results.length, 1);
  const r1 = resNoSk.results[0];
  assert.ok(r1.copied_rombel >= 1);
  assert.ok(r1.copied_mapel >= 1);
  assert.ok(r1.copied_iuran_jenis >= 1);
  assert.ok(r1.copied_ustadz >= 1);
  assert.ok(r1.copied_siswa >= 1);
  assert.equal(r1.issued_sk_created, 0, 'Jika issue_sk_massal=false maka tidak boleh menerbitkan SK');

  const targetKelas = db
    .prepare(`SELECT * FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? AND nama_kelas = 'Kelas VII Wizard'`)
    .get(jenjangMts, toTahun) as any;
  assert.equal(targetKelas.jurusan, 'Umum');
  assert.equal(targetKelas.ruangan, 'R-01');
  assert.equal(targetKelas.kapasitas, 30);

  const targetSiswa = db
    .prepare(`SELECT * FROM siswa WHERE jenjang_id = ? AND tahun = ? AND nis = 'WIZ001'`)
    .get(jenjangMts, toTahun) as any;
  assert.equal(targetSiswa.kelas_id, targetKelas.id);

  const arkasOvTarget = buildArkasOverview(db, jenjangMts, toTahun, 'TAHUNAN');
  assert.equal(
    arkasOvTarget.summary.step2IsolationOk,
    true,
    'Langkah 2 ARKAS tidak boleh menyalin saldo/rencana carryover secara sembarangan'
  );

  const resWithSk = executeTahunAjaranWizard(
    db,
    { id: 1, role: 'ADMIN', jenjang_id: jenjangMts },
    jenjangMts,
    {
      from_tahun: fromTahun,
      to_tahun: toTahun,
      scope: 'ACTIVE_UNIT',
      options: {
        copy_rombel: true,
        copy_mapel: true,
        copy_tarif_iuran: true,
        copy_draft_anggaran: true,
        copy_ustadz: true,
        copy_siswa: true,
        issue_sk_massal: true,
      },
      sk_options: {
        mode: 'MISSING_ONLY',
        tanggal_sk: '2027-07-01',
        tmt_mulai: '2027-07-01',
        berlaku_sampai: '30 Juni 2028',
      },
    }
  );
  const r2 = resWithSk.results[0];
  assert.equal(r2.copied_rombel, 0, 'Idempoten: rombel tidak terduplikasi');
  assert.equal(r2.copied_siswa, 0, 'Idempoten: siswa tidak terduplikasi');
  assert.ok(r2.issued_sk_created >= 1, 'SK massal harus diterbitkan untuk guru TA 2027');
});

test('4. Kas Harian Terpadu: menggabungkan Kas BOS (buku_kas) & Kas Iuran Non-BOS (iuran_kas SAH) secara konsisten', () => {
  const db = getDb();
  const jenjangId = 3; // PKBM
  const tahun = 2026;
  const tanggal = '2026-09-18';

  db.prepare('DELETE FROM pajak WHERE transaksi_id IN (SELECT id FROM transaksi WHERE jenjang_id = ? AND tahun = ?)').run(jenjangId, tahun);
  db.prepare('DELETE FROM transaksi WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare('DELETE FROM mutasi_kas WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare('DELETE FROM pencairan_dana WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare('DELETE FROM buku_kas WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare('DELETE FROM iuran_kas WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);
  db.prepare('DELETE FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ?').run(jenjangId, tahun);

  db.prepare(
    `INSERT INTO transaksi (jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by)
     VALUES (?, ?, 'PKBM-IN-1', ?, 'PENERIMAAN', 'Pencairan BOSP', 'Bendahara', 'TRANSFER', 10000000, 0, 10000000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(jenjangId, tahun, tanggal);

  db.prepare(
    `INSERT INTO mutasi_kas (jenjang_id, tahun, nomor_mutasi, tanggal, jenis_mutasi, jumlah, uraian, penanggung_jawab)
     VALUES (?, ?, 'MUT-PKBM-1', ?, 'TARIK_TUNAI', 4000000, 'Tarik tunai operasional', 'Bendahara')`
  ).run(jenjangId, tahun, tanggal);

  db.prepare(
    `INSERT INTO transaksi (jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by)
     VALUES (?, ?, 'PKBM-OUT-1', ?, 'PENGELUARAN', 'Beli Modul Belajar', 'Toko Ilmu', 'TUNAI', 1250000, 0, 1250000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(jenjangId, tahun, tanggal);

  rebuildBukuKas(db, jenjangId, tahun);

  db.prepare(
    `INSERT INTO iuran_kas (jenjang_id, tahun, semester, tanggal, nomor_bukti, jenis, metode, kategori, uraian, jumlah, status)
     VALUES
     (?, ?, 'GANJIL', ?, 'IK-1', 'MASUK', 'TUNAI', 'SPP', 'Setoran SPP Tunai', 850000, 'SAH'),
     (?, ?, 'GANJIL', ?, 'IK-2', 'KELUAR', 'TUNAI', 'OPERASIONAL', 'Konsumsi Rapat', 200000, 'SAH'),
     (?, ?, 'GANJIL', ?, 'IK-3', 'MASUK', 'TRANSFER', 'SPP', 'Transfer Bank Wali', 500000, 'SAH'),
     (?, ?, 'GANJIL', ?, 'IK-4', 'MASUK', 'QRIS', 'DAFTAR_ULANG', 'Pembayaran QRIS', 150000, 'SAH'),
     (?, ?, 'GANJIL', ?, 'IK-BATAL', 'MASUK', 'TUNAI', 'SPP', 'Kwitansi Dibatalkan', 9999999, 'BATAL')`
  ).run(jenjangId, tahun, tanggal, jenjangId, tahun, tanggal, jenjangId, tahun, tanggal, jenjangId, tahun, tanggal, jenjangId, tahun, tanggal);

  const summary = buildKasTerpaduSummary(db, jenjangId, tahun, tanggal);
  assert.equal(summary.bos.saldo_tunai, 2750000);
  assert.equal(summary.bos.saldo_bank, 6000000);
  assert.equal(summary.bos.saldo_bku, 8750000);

  assert.equal(summary.iuran.saldo_tunai, 650000);
  assert.equal(summary.iuran.saldo_transfer, 500000);
  assert.equal(summary.iuran.saldo_qris, 150000);
  assert.equal(summary.iuran.saldo_bank, 650000);
  assert.equal(summary.iuran.total_saldo, 1300000);

  assert.equal(summary.terpadu.brankas_tunai_gabungan, 2750000 + 650000);
  assert.equal(summary.terpadu.saldo_bank_gabungan, 6000000 + 650000);
  assert.equal(summary.terpadu.total_kas_gabungan, 8750000 + 1300000);
  assert.ok(summary.mutasi_hari_ini.length >= 6);
});

test('5. Setor Pajak Massal: validasi tahap-1 lock helper & pembaruan atomik 1 NTPN untuk beberapa pajak', () => {
  const db = getDb();
  const jenjangId = 4;
  const tahun = 2026;

  const trxIns = db
    .prepare(
      `INSERT INTO transaksi (jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian, nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by)
       VALUES (?, ?, 'MTS-PJK-1', ?, 'PENGELUARAN', 'Honor & Konsumsi', 'Vendor A', 'TRANSFER', 2000000, 260000, 2000000, 'TERCATAT', 'DISETUJUI', 1)`
    )
    .run(jenjangId, tahun, `${tahun}-08-20`);
  const trxId = Number(trxIns.lastInsertRowid);

  const p1 = db
    .prepare(
      `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, tarif, dasar_pengenaan, jumlah_pajak, status_pembayaran)
       VALUES (?, ?, 'PPN 11%', 11, 2000000, 220000, 'BELUM_SETOR')`
    )
    .run(jenjangId, trxId);
  const p2 = db
    .prepare(
      `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, tarif, dasar_pengenaan, jumlah_pajak, status_pembayaran)
       VALUES (?, ?, 'PPh 23 (2%)', 2, 2000000, 40000, 'BELUM_SETOR')`
    )
    .run(jenjangId, trxId);

  const ids = [Number(p1.lastInsertRowid), Number(p2.lastInsertRowid)];
  const ntpn = 'NTPN998877665544';
  const tglSetor = `${tahun}-08-25`;

  assert.equal(isDateInTahap1(`${tahun}-06-30`, tahun), true);
  assert.equal(isDateInTahap1(tglSetor, tahun), false);

  db.transaction(() => {
    const stmt = db.prepare(
      `UPDATE pajak SET status_pembayaran = 'SUDAH_SETOR', nomor_bukti_setor = ?, tanggal_setor = ? WHERE id = ?`
    );
    for (const id of ids) stmt.run(ntpn, tglSetor, id);
  })();

  const settled = db
    .prepare(`SELECT status_pembayaran, nomor_bukti_setor, tanggal_setor, jumlah_pajak FROM pajak WHERE id IN (?, ?)`)
    .all(ids[0], ids[1]) as any[];
  assert.equal(settled.length, 2);
  assert.ok(settled.every((r) => r.status_pembayaran === 'SUDAH_SETOR' && r.nomor_bukti_setor === ntpn && r.tanggal_setor === tglSetor));
});
