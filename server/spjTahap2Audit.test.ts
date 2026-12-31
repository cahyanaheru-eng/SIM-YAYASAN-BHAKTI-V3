import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import AdmZip from 'adm-zip';
import path from 'path';
import { getTahapInfo, matchesPencairanStage } from './reportStage.ts';
import { buildLpjMasterData } from './lpjTemplate.ts';
import { generateSpjWordDocx } from './reports.ts';

function openReadonlyProdDb(): Database.Database {
  const dbPath = path.resolve('SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db');
  return new Database(dbPath, { readonly: true });
}

function extractDocxText(buffer: Buffer): string {
  const zip = new AdmZip(buffer);
  const xml = zip.readAsText('word/document.xml');
  return xml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

test('matchesPencairanStage honors explicit Tahap II label even when tanggal_pencairan is before July', () => {
  const stageT1 = getTahapInfo('TAHAP_1', 2026);
  const stageT2 = getTahapInfo('TAHAP_2', 2026);
  const stageFull = getTahapInfo('TAHUNAN', 2026);

  const earlyTahap2 = {
    status: 'DITERIMA',
    tahap: 'Tahap II',
    tanggal_pencairan: '2026-05-12',
    jumlah: 18000000,
  };
  const normalTahap1 = {
    status: 'DITERIMA',
    tahap: 'Tahap I',
    tanggal_pencairan: '2026-02-10',
    jumlah: 18000000,
  };
  const pendingRow = {
    status: 'PROSES',
    tahap: 'Tahap II',
    tanggal_pencairan: '2026-07-10',
    jumlah: 5000000,
  };

  assert.equal(matchesPencairanStage(earlyTahap2, stageT1), false, 'Tahap II early disbursement must NOT leak into Tahap I');
  assert.equal(matchesPencairanStage(earlyTahap2, stageT2), true, 'Tahap II early disbursement MUST appear in Tahap II');
  assert.equal(matchesPencairanStage(normalTahap1, stageT1), true);
  assert.equal(matchesPencairanStage(normalTahap1, stageT2), false);
  assert.equal(matchesPencairanStage(pendingRow, stageT2), false);
  assert.equal(matchesPencairanStage(earlyTahap2, stageFull), true);
});

test('buildLpjMasterData separates ULA Tahap I and Tahap II accurately without mixing', () => {
  const db = openReadonlyProdDb();
  try {
    const t1 = buildLpjMasterData(db, 1, 2026, 'TAHAP_1');
    const t2 = buildLpjMasterData(db, 1, 2026, 'TAHAP_2');
    const full = buildLpjMasterData(db, 1, 2026, 'TAHUNAN');

    assert.equal(t1.totalDiterima, 18000000, 'ULA Tahap I diterima must be Rp 18.000.000');
    assert.equal(t2.totalDiterima, 18000000, 'ULA Tahap II diterima must be Rp 18.000.000 (not 0 or 4.053.500)');
    assert.equal(full.totalDiterima, 36000000, 'ULA Tahunan diterima must be Rp 36.000.000');

    assert.equal(t1.jumlahTotal, 31796500);
    assert.equal(t2.jumlahTotal, 4053500);
    assert.equal(full.jumlahTotal, 35850000);
    assert.equal(t1.jumlahTotal + t2.jumlahTotal, full.jumlahTotal);
  } finally {
    db.close();
  }
});

test('generateSpjWordDocx Tahap II for ULA and MTS contains exact stage-separated figures', async () => {
  const db = openReadonlyProdDb();
  try {
    const ulaBuf = await generateSpjWordDocx(db, {
      jenjangId: 1,
      tahun: 2026,
      tahap: 'TAHAP_2',
      sections: ['PERNYATAAN', 'SPTJM', 'PENERIMAAN', 'ALOKASI', 'REALISASI'],
    });
    const ulaText = extractDocxText(ulaBuf);
    assert.ok(ulaText.includes('SP2D/0512/BPPDGS/2026'), 'ULA Tahap II Word must include SP2D/0512/BPPDGS/2026');
    assert.ok(!ulaText.includes('SP2D/0184/BPPDGS/2026'), 'ULA Tahap II Word must NOT include Tahap I SP2D/0184');
    assert.ok(ulaText.includes('18.000.000'), 'ULA Tahap II Word must show Rp 18.000.000');
    assert.ok(ulaText.includes('4.053.500'), 'ULA Tahap II Word must show Tahap II realization Rp 4.053.500');
    assert.ok(ulaText.includes('31.796.500'), 'ULA Tahap II Word separated Real. Tahap I column must show Rp 31.796.500');
    assert.ok(ulaText.includes('Real. Tahap II'), 'ULA Tahap II Word must show separated Real. Tahap II column');

    const mtsBuf = await generateSpjWordDocx(db, {
      jenjangId: 4,
      tahun: 2026,
      tahap: 'TAHAP_2',
      sections: ['PERNYATAAN', 'SPTJM', 'PENERIMAAN', 'ALOKASI', 'REALISASI'],
    });
    const mtsText = extractDocxText(mtsBuf);
    assert.ok(mtsText.includes('PCR/MTS/2026/0002'), 'MTS Tahap II Word must include PCR/MTS/2026/0002');
    assert.ok(!mtsText.includes('PCR/MTS/2026/0001'), 'MTS Tahap II Word must NOT include Tahap I PCR/MTS/2026/0001');
    assert.ok(mtsText.includes('22.500.000'), 'MTS Tahap II Word must show Rp 22.500.000');
    assert.ok(mtsText.includes('22.725.000'), 'MTS Tahap II Word must show Tahap II realization Rp 22.725.000');
    assert.ok(mtsText.includes('3.755.435'), 'MTS Tahap II Word must show Saldo Lanjutan Tahap I Rp 3.755.435');
    assert.ok(mtsText.includes('Jumlah Dana Tersedia'), 'MTS Tahap II Word PERNYATAAN must include Jumlah Dana Tersedia');
    assert.ok(/Total Cair Tahunan/i.test(mtsText), 'MTS Tahap II Word PENERIMAAN must show Total Cair Tahunan');
    // Sisa Pagu Belum Cair for MTS must be Rp 0 (45.000.000 pagu - 45.000.000 total cair), NOT 22.500.000!
    assert.ok(mtsText.includes('45.000.000'), 'MTS Tahap II Word PENERIMAAN must show full year cair 45.000.000');
    assert.ok(/Sisa Pagu Belum Cair\s+Rp\s*0\b/i.test(mtsText), 'MTS Sisa Pagu Belum Cair must be Rp 0');
  } finally {
    db.close();
  }
});
