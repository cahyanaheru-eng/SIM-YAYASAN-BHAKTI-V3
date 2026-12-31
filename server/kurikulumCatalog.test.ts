import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findCurriculumPresetByName,
  getUnitCurriculums,
  normalizeCurriculumAlias,
  normalizeJenisMapel,
  STRICT_CURRICULUM_UNITS,
  summarizeMapelList,
  UNIT_CURRICULUM_CATALOG,
} from './kurikulumCatalog';

test('getUnitCurriculums returns unit-specific options with Wajib and Pilihan mapels', () => {
  for (const kode of ['ULA', 'WST', 'MTS', 'MA', 'SMK', 'PKBM', 'PONPES']) {
    const opts = getUnitCurriculums(kode);
    assert.ok(opts.length >= 1, `Expected curriculum options for ${kode}`);
    const first = opts[0];
    assert.ok(first.items.some((i) => i.jenis_mapel === 'WAJIB'), `${kode} should have WAJIB`);
    assert.ok(first.items.some((i) => i.jenis_mapel === 'PILIHAN'), `${kode} should have PILIHAN`);
  }
  assert.deepEqual(
    UNIT_CURRICULUM_CATALOG.MTS.map((c) => c.nama),
    ['Kurikulum Merdeka', 'Kurikulum 13']
  );
  assert.deepEqual(
    UNIT_CURRICULUM_CATALOG.MA.map((c) => c.nama),
    ['Kurikulum Merdeka', 'Kurikulum 13']
  );
  assert.ok(STRICT_CURRICULUM_UNITS.has('MTS'));
  assert.ok(STRICT_CURRICULUM_UNITS.has('MA'));
});

test('normalizeCurriculumAlias and findCurriculumPresetByName handle legacy names for MTS and MA', () => {
  assert.equal(normalizeCurriculumAlias('Kurikulum Merdeka MTs (KMA)'), 'Kurikulum Merdeka');
  assert.equal(normalizeCurriculumAlias('Kurikulum Merdeka MA (KMA)'), 'Kurikulum Merdeka');
  assert.equal(normalizeCurriculumAlias('Kurikulum 2013 (K-13)'), 'Kurikulum 13');
  assert.equal(normalizeCurriculumAlias('Kurikulum 2013 MTs (K-13)'), 'Kurikulum 13');
  assert.equal(findCurriculumPresetByName('MA', 'Kurikulum 13')?.kode, 'K13-MA');
  assert.equal(findCurriculumPresetByName('MTS', 'Kurikulum 2013 (K-13)')?.kode, 'K13-MTS');
  assert.equal(findCurriculumPresetByName('MA', 'Kurikulum Diniyah / Salafiyah'), undefined);
});

test('normalizeJenisMapel classifies explicit and fallback values accurately', () => {
  assert.equal(normalizeJenisMapel('WAJIB'), 'WAJIB');
  assert.equal(normalizeJenisMapel('pilihan'), 'PILIHAN');
  assert.equal(normalizeJenisMapel('', 'Muatan Lokal'), 'MULOK');
  assert.equal(normalizeJenisMapel('', 'Kokurikuler P5RA'), 'KOKURIKULER');
  assert.equal(normalizeJenisMapel('', 'Pilihan / Seni'), 'PILIHAN');
  assert.equal(normalizeJenisMapel('', 'PAI Kemenag'), 'WAJIB');
});

test('summarizeMapelList computes totals for active rows only', () => {
  const s = summarizeMapelList([
    { jenis_mapel: 'WAJIB', jam_per_minggu: 4, aktif: 1 },
    { jenis_mapel: 'PILIHAN', jam_per_minggu: 2, aktif: 1 },
    { jenis_mapel: 'MULOK', jam_per_minggu: 2, aktif: 1 },
    { jenis_mapel: 'KOKURIKULER', jam_per_minggu: 2, aktif: 1 },
    { jenis_mapel: 'WAJIB', jam_per_minggu: 10, aktif: 0 },
  ]);
  assert.equal(s.total_mapel, 4);
  assert.equal(s.total_jp, 10);
  assert.equal(s.wajib_jp, 4);
  assert.equal(s.pilihan_jp, 2);
  assert.equal(s.mulok_jp, 2);
  assert.equal(s.kokurikuler_jp, 2);
});
