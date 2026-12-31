import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStrukturLayoutBuckets,
  computeDewanGuruGridMetrics,
  F4_LANDSCAPE_MM,
  F4_LANDSCAPE_PT,
  filterDewanGuru,
  isPengurusSlot,
  normalizePersonName,
  resolveNodeSlot,
  type GuruCandidate,
  type StrukturNodeLike,
} from './strukturOrganisasiLogic';

test('normalizePersonName handles casing, spaces, punctuation, and Ust./Ustadzah prefixes', () => {
  assert.equal(normalizePersonName('Pariyah, S.Pd.'), 'pariyah s pd');
  assert.equal(normalizePersonName('  PARIYAH   S.Pd  '), 'pariyah s pd');
  assert.equal(normalizePersonName('Yuni Indria Sari, S.Pd.'), normalizePersonName('yuni indria sari s.pd'));
  assert.equal(normalizePersonName('Ust. KH. Ahmad Muzakki, S.Pd.I'), normalizePersonName('KH. Ahmad Muzakki, S.Pd.I'));
  assert.equal(normalizePersonName('Ustadzah Siti Aminah, S.E'), normalizePersonName('Siti Aminah, S.E'));
  assert.equal(normalizePersonName('Ustadz M. Nurul Huda, S.Pd'), normalizePersonName('M. Nurul Huda, S.Pd'));
});

test('F4 landscape constants match 330x215mm proportions', () => {
  assert.equal(F4_LANDSCAPE_MM.width, 330);
  assert.ok(F4_LANDSCAPE_PT[0] > F4_LANDSCAPE_PT[1], 'width must exceed height for landscape');
  assert.equal(F4_LANDSCAPE_PT[0], 935.52);
  assert.equal(F4_LANDSCAPE_PT[1], 612.12);
});

test('resolveNodeSlot maps both explicit slot_key and legacy nodes', () => {
  assert.equal(resolveNodeSlot({ id: 'top-yayasan', jabatan: 'Pembina Yayasan', level: 1 }), 'direktur');
  assert.equal(resolveNodeSlot({ id: 'top-komite', jabatan: 'Komite / Pengawas Unit', level: 1 }), 'komite');
  assert.equal(resolveNodeSlot({ id: 'kepala-divisi', jabatan: 'Kepala MTs', level: 2 }), 'kepala');
  assert.equal(resolveNodeSlot({ id: 'bendahara', jabatan: 'Bendahara Unit', level: 3 }), 'bendahara');
  assert.equal(resolveNodeSlot({ id: 'sekretaris', jabatan: 'Sekretaris & Operator EMIS', level: 3 }), 'operator');
  assert.equal(resolveNodeSlot({ id: 'm1', jabatan: 'Waka Kurikulum', level: 4 }), 'waka_kurikulum');
  assert.equal(resolveNodeSlot({ id: 'm2', jabatan: 'Waka Kesiswaan', level: 4 }), 'waka_kesiswaan');
  assert.equal(resolveNodeSlot({ id: 'm3', jabatan: 'Waka Sarpras', level: 4 }), 'waka_sarpras');
  assert.equal(resolveNodeSlot({ id: 'm4', jabatan: 'Waka Humas', level: 4 }), 'waka_humas');
  assert.equal(
    resolveNodeSlot({ id: 'custom-1', jabatan: 'Staf Khusus', level: 4, slot_key: 'komite' }),
    'komite'
  );
});

test('isPengurusSlot identifies direktur and komite only', () => {
  assert.equal(isPengurusSlot('direktur'), true);
  assert.equal(isPengurusSlot('komite'), true);
  assert.equal(isPengurusSlot('kepala'), false);
  assert.equal(isPengurusSlot('waka_kurikulum'), false);
  assert.equal(isPengurusSlot('operator'), false);
});

test('buildStrukturLayoutBuckets arranges all hierarchy tiers properly', () => {
  const nodes: StrukturNodeLike[] = [
    { id: 'd', jabatan: 'DIREKTUR PENDIDIKAN FORMAL', nama: 'Gus Hamim', level: 1, slot_key: 'direktur' },
    { id: 'k', jabatan: 'KOMITE SEKOLAH', nama: 'H. Suyono', level: 2, slot_key: 'komite' },
    { id: 'kp', jabatan: 'KEPALA SEKOLAH', nama: 'Yuni Indria Sari, S.Pd.', level: 2, slot_key: 'kepala' },
    { id: 'b', jabatan: 'BENDAHARA', nama: 'Dra. Marsini', level: 2, slot_key: 'bendahara' },
    { id: 'w4', jabatan: 'WAKA HUMAS', nama: 'Nurul', level: 3, slot_key: 'waka_humas' },
    { id: 'w1', jabatan: 'WAKA KURIKULUM', nama: 'Iva', level: 3, slot_key: 'waka_kurikulum' },
    { id: 'w3', jabatan: 'WAKA SARPRAS', nama: 'Hari', level: 3, slot_key: 'waka_sarpras' },
    { id: 'w2', jabatan: 'WAKA KESISWAAN', nama: 'Samrotul', level: 3, slot_key: 'waka_kesiswaan' },
    { id: 'op', jabatan: 'OPERATOR SEKOLAH', nama: 'Heru', level: 4, slot_key: 'operator' },
  ];

  const buckets = buildStrukturLayoutBuckets(nodes);
  assert.equal(buckets.direktur?.nama, 'Gus Hamim');
  assert.equal(buckets.komite?.nama, 'H. Suyono');
  assert.equal(buckets.kepala?.nama, 'Yuni Indria Sari, S.Pd.');
  assert.equal(buckets.bendahara?.nama, 'Dra. Marsini');
  assert.equal(buckets.operator?.nama, 'Heru');
  assert.deepEqual(
    buckets.wakas.map((w) => w.jabatan),
    ['WAKA KURIKULUM', 'WAKA KESISWAAN', 'WAKA SARPRAS', 'WAKA HUMAS']
  );
  assert.equal(buckets.extras.length, 0);
});

test('filterDewanGuru excludes structural officials by guru_id and normalized name', () => {
  const guruList: GuruCandidate[] = [
    { id: 1, nama: 'Yuni Indria Sari, S.Pd.' },
    { id: 2, nama: 'Iva Agustina, S.Pd.I' },
    { id: 3, nama: 'Drs. Mukarti' },
    { id: 4, nama: 'Pariyah, S.Pd' },
    { id: 5, nama: 'Suratmi, S.Ag' },
    { id: 6, nama: 'Heru Cahyono, S.Pd.' },
  ];

  const nodes: StrukturNodeLike[] = [
    { id: 'kp', jabatan: 'KEPALA SEKOLAH', nama: 'YUNI INDRIA SARI S.Pd', level: 2, slot_key: 'kepala' },
    { id: 'w1', jabatan: 'WAKA KURIKULUM', nama: 'Ibu Iva', level: 3, slot_key: 'waka_kurikulum', guru_id: 2 },
    { id: 'op', jabatan: 'OPERATOR SEKOLAH', nama: 'Heru Cahyono, S.Pd.', level: 4, slot_key: 'operator' },
  ];

  const dewan = filterDewanGuru(guruList, nodes, 'Yuni Indria Sari, S.Pd.');
  assert.deepEqual(
    dewan.map((g) => g.id),
    [3, 4, 5]
  );
});

test('computeDewanGuruGridMetrics switches to 3 columns and stays within box height for large staff', () => {
  const small: GuruCandidate[] = Array.from({ length: 13 }, (_, i) => ({ id: i + 1, nama: `Guru ${i + 1}` }));
  const mSmall = computeDewanGuruGridMetrics(small, 140);
  assert.equal(mSmall.columns, 2);
  assert.equal(mSmall.columnItems[0].length, 7);
  assert.equal(mSmall.columnItems[1].length, 6);
  assert.ok(mSmall.maxRows * mSmall.lineHeight <= 145);

  const large: GuruCandidate[] = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, nama: `Guru ${i + 1}` }));
  const mLarge = computeDewanGuruGridMetrics(large, 140);
  assert.equal(mLarge.columns, 3);
  assert.equal(mLarge.columnItems[0].length, 10);
  assert.ok(mLarge.fontSize >= 6.2);
  assert.ok(mLarge.maxRows * mLarge.lineHeight <= 140);
});
