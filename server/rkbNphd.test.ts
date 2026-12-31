import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const TEMP_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spj-rkb-nphd-test-'));
const BACKUP_SRC_DB = path.resolve(
  process.cwd(),
  'SPJ_MIFTAHUL_ULUM/storage/backups/pre_input_cepat_backup.db'
);

fs.copyFileSync(BACKUP_SRC_DB, path.join(TEMP_STORAGE_DIR, 'spj_miftahul_ulum_2026.db'));
process.env.SPJ_STORAGE_DIR = TEMP_STORAGE_DIR;

const dbMod = await import('./db.ts');
const stageMod = await import('./reportStage.ts');
const rkbMod = await import('./rkbNphd.ts');
const reportsMod = await import('./reports.ts');
const lpjMod = await import('./lpjTemplate.ts');
const arkasMod = await import('./arkas2026.ts');

const { getDb, ensureDirectories, rebuildBukuKas, auditDatabaseCorrelation } = dbMod;
const { isMadinUlaOrWustha, shouldZeroPriorStage } = stageMod;
const {
  getMadinRkbKategoriRows,
  getOrInitRkbNphd,
  saveRkbNphd,
  syncRkbToAlokasiAndPagu,
  generateRkbNphdExcel,
} = rkbMod;
const { buildBkuSheetData } = reportsMod;
const { buildLpjMasterData } = lpjMod;
const { ensureArkasDefaultsForJenjang, buildArkasWordNodes } = arkasMod;

test.before(() => {
  ensureDirectories();
  getDb();
});

test.after(() => {
  fs.rmSync(TEMP_STORAGE_DIR, { recursive: true, force: true });
});

test('isMadinUlaOrWustha and getMadinRkbKategoriRows align 8 items strictly for ULA & WST', () => {
  const db = getDb();
  assert.equal(isMadinUlaOrWustha(db, 1), true); // ULA
  assert.equal(isMadinUlaOrWustha(db, 2), true); // WST
  assert.equal(isMadinUlaOrWustha(db, 3), false); // PKBM
  assert.equal(isMadinUlaOrWustha(db, 4), false); // MTS

  const { rkbRows } = getMadinRkbKategoriRows(db);
  assert.equal(rkbRows.length, 8);
  assert.equal(rkbRows[0].madin_rkb_no, 1);
  assert.equal(rkbRows[0].kode_kategori, '5.1.2');
  assert.equal(rkbRows[6].madin_rkb_no, 7);
  assert.equal(rkbRows[6].kode_kategori, '5.1.8');
  assert.equal(rkbRows[7].madin_rkb_no, 8);
  assert.equal(rkbRows[7].kode_kategori, '5.1.10');

  // Verify non-Madin units are rejected from RKB NPHD mutation & Excel export
  assert.throws(() => saveRkbNphd(db, 3, 2026, 'TAHUNAN', {}), /hanya berlaku khusus untuk Madin Ula/);
});

test('RKB NPHD save, flexible sumber_dana, sync to alokasi_anggaran, and Excel format verification', async () => {
  const db = getDb();
  const jenjangId = 1; // ULA
  const tahun = 2026;
  const customSumberDana = 'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana APBD Kabupaten (SK Dinas)';

  const init = getOrInitRkbNphd(db, jenjangId, tahun, 'TAHUNAN');
  assert.equal(init.supported, true);
  assert.equal(init.items.length, 8);
  assert.equal(init.sisa_tahap_sebelumnya, 0);

  const itemsPayload = init.items.map((it) => {
    if (it.no === 3) return { ...it, jumlah: 3080000, keterangan: 'Pembelajaran & Lomba' };
    if (it.no === 5) return { ...it, jumlah: 1775000 };
    if (it.no === 7) return { ...it, jumlah: 545000 };
    if (it.no === 8) return { ...it, jumlah: 7200000 };
    return { ...it, jumlah: 0 };
  });

  const saved = saveRkbNphd(db, jenjangId, tahun, 'TAHUNAN', {
    sumber_dana: customSumberDana,
    nomor_dinas: '900 / 7677 / 25.02 / 2026',
    nomor_lembaga: '061/YPB.MU/SK/X/2026',
    tanggal_naskah: '20 Oktober 2026',
    ustadz_bulan: 6,
    ustadz_nominal: 300000,
    ustadz_jumlah: 4,
    items: itemsPayload,
    pihak_kedua_lembaga: 'Nama lembaga',
    pihak_kedua_nama: 'MUHAMMAD FARIS MUHIBBUDIN',
  });

  assert.equal(saved.total_santri, 5400000);
  assert.equal(saved.total_ustadz, 7200000);
  assert.equal(saved.total_rkb, 12600000);
  assert.equal(saved.sisa_tahap_sebelumnya, 0);
  assert.equal(saved.items[7].uraian, 'Bantuan untuk ustadz : 6 bln x Rp. 300.000 x 4 Orang');

  // Sync to alokasi_anggaran & pagu_anggaran
  const syncRes = syncRkbToAlokasiAndPagu(db, jenjangId, tahun, 'TAHUNAN');
  assert.equal(syncRes.synced_count, 8);
  assert.equal(syncRes.total_rkb, 12600000);

  const paguAfter = db
    .prepare('SELECT sumber_dana, pagu FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC LIMIT 1')
    .get(jenjangId, tahun) as { sumber_dana: string; pagu: number };
  assert.equal(paguAfter.sumber_dana, customSumberDana);
  assert.equal(paguAfter.pagu, 12600000);

  const alokRkb = db
    .prepare("SELECT kode_anggaran, jumlah_anggaran FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kode_anggaran LIKE 'RKB-%' ORDER BY kode_anggaran ASC")
    .all(jenjangId, tahun) as Array<{ kode_anggaran: string; jumlah_anggaran: number }>;
  assert.equal(alokRkb.length, 8);
  assert.equal(alokRkb.find((r) => r.kode_anggaran === 'RKB-03')?.jumlah_anggaran, 3080000);
  assert.equal(alokRkb.find((r) => r.kode_anggaran === 'RKB-08')?.jumlah_anggaran, 7200000);

  // Check LPJ master reflects custom sumber_dana
  const lpj = buildLpjMasterData(db, jenjangId, tahun, 'TAHUNAN');
  assert.equal(lpj.sumberDana, customSumberDana);

  // Generate Excel and inspect structure via ExcelJS reload
  const buf = await generateRkbNphdExcel(db, jenjangId, tahun, 'TAHUNAN');
  assert.ok(buf.byteLength > 2000);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.getWorksheet('RKB NPHD');
  assert.ok(ws, 'Worksheet RKB NPHD must exist');

  assert.equal(ws!.getCell('C1').value, 'Lampiran Naskah Perjanjian Hibah Daerah');
  assert.equal(ws!.getCell('C2').value, ': 900 / 7677 / 25.02 / 2026');
  assert.equal(ws!.getCell('C3').value, ': 061/YPB.MU/SK/X/2026');
  assert.equal(ws!.getCell('C4').value, 'Tanggal');
  assert.equal(ws!.getCell('D4').value, ': 20 Oktober 2026');
  assert.equal(ws!.getCell('A6').value, 'RENCANA KEBUTUHAN BIAYA');
  assert.equal(ws!.getCell('A7').value, `Pada Program/Kegiatan ${customSumberDana}`);
  assert.equal(ws!.getCell('A8').font?.color?.argb, 'FFFF0000');
  assert.equal(ws!.getCell('A9').font?.color?.argb, 'FFFF0000');
  assert.equal(ws!.getCell('A10').value, 'Tahun Anggaran 2026');
  assert.equal(ws!.getCell('A13').value, 'A.');
  assert.equal(ws!.getCell('B13').value, 'Bantuan untuk santri dipergunakan :');
  assert.equal(ws!.getCell('A14').value, '1.');
  assert.equal(ws!.getCell('C16').value, 3080000);
  assert.equal(ws!.getCell('D16').value, 'Pembelajaran & Lomba');
  assert.equal(ws!.getCell('B21').value, 'Bantuan untuk ustadz : 6 bln x Rp. 300.000 x 4 Orang');
  assert.equal(ws!.getCell('C21').value, 7200000);
  assert.equal(ws!.getCell('B22').value, 'JUMLAH');
  assert.deepEqual((ws!.getCell('C22').value as any)?.formula, 'SUM(C14:C21)');
  assert.equal((ws!.getCell('C22').value as any)?.result, 12600000);
  assert.equal(ws!.getCell('B25').value, 'Pihak Kedua');
  assert.equal(ws!.getCell('C25').value, 'Pihak Kesatu');
  assert.equal(ws!.getCell('B31').value, 'MUHAMMAD FARIS MUHIBBUDIN');
  assert.equal(ws!.getCell('C31').value, 'SUDARMAJI, S.Sos., M.Si');
  assert.equal(ws!.getCell('C33').value, 'NIP 197101101991011002');
});

test('Madin Ula & Wustha always zero prior-stage remaining balance even when Tahap 1 is open', () => {
  const db = getDb();
  const tahun = 2026;

  // Test on WST (jenjangId = 2) with explicit Stage 1 positive leftover
  const wstId = 2;
  db.prepare('DELETE FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ?').run(wstId, tahun);
  db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, uraian,
      nama_penerima, metode_pembayaran, jumlah, pajak, total_dibayar, status, status_persetujuan, created_by
    ) VALUES (?, ?, ?, ?, 'PENERIMAAN', 'Sisa Dana Tahap 1 WST', 'Bendahara WST', 'TRANSFER', 10000000, 0, 10000000, 'TERCATAT', 'DISETUJUI', 1)`
  ).run(wstId, tahun, `TRX_WST_T1_${Date.now()}`, `${tahun}-03-10`);
  rebuildBukuKas(db, wstId, tahun);

  assert.equal(shouldZeroPriorStage(db, wstId, tahun), true);
  const bkuWstT2 = buildBkuSheetData(db, 'TAHUNAN', '', '', wstId, tahun, 'TAHAP_2');
  assert.equal(bkuWstT2.saldoLalu, 0);
  assert.equal(bkuWstT2.penerimaanRows.some((r) => /Saldo Tahap I/i.test(r.uraian)), false);

  const lpjWstT2 = buildLpjMasterData(db, wstId, tahun, 'TAHAP_2');
  assert.equal(lpjWstT2.saldoAwalTahap, 0);
});

test('Madin Ula & Wustha do not use ARKAS (no defaults seeded, no Word/SPJ ARKAS section, RKB audit used instead)', () => {
  const db = getDb();
  const tahun = 2026;

  // Clear any legacy arkas rows on ULA/WST to simulate fresh state and ensure ensureArkasDefaultsForJenjang is a no-op
  for (const jId of [1, 2]) {
    db.prepare('DELETE FROM arkas_tahapan WHERE jenjang_id = ? AND tahun = ?').run(jId, tahun);
    db.prepare('DELETE FROM arkas_pengesahan WHERE jenjang_id = ? AND tahun = ?').run(jId, tahun);
    ensureArkasDefaultsForJenjang(db, jId, tahun);

    const tCount = (db.prepare('SELECT COUNT(*) as c FROM arkas_tahapan WHERE jenjang_id = ? AND tahun = ?').get(jId, tahun) as { c: number }).c;
    const pCount = (db.prepare('SELECT COUNT(*) as c FROM arkas_pengesahan WHERE jenjang_id = ? AND tahun = ?').get(jId, tahun) as { c: number }).c;
    assert.equal(tCount, 0);
    assert.equal(pCount, 0);

    // Word ARKAS nodes must be empty for ULA & WST
    const wordNodes = buildArkasWordNodes(db, jId, tahun, 'TAHUNAN');
    assert.equal(wordNodes.length, 0);

    // Database correlation audit should inspect RKB_NPHD_MADIN and emit no ARKAS checks
    const audit = auditDatabaseCorrelation(db, jId, tahun);
    assert.ok(audit.checks.some((c) => c.kode === 'RKB_NPHD_MADIN'));
    assert.equal(audit.checks.some((c) => /^ARKAS_/i.test(c.kode) || /BATAS_HONOR_2026/.test(c.kode)), false);
  }

  // Non-Madin unit (PKBM = 3) retains ARKAS correlation audit
  const pkbmAudit = auditDatabaseCorrelation(db, 3, tahun);
  assert.ok(pkbmAudit.checks.some((c) => /^ARKAS_/i.test(c.kode)));
  assert.equal(pkbmAudit.checks.some((c) => c.kode === 'RKB_NPHD_MADIN'), false);
});

