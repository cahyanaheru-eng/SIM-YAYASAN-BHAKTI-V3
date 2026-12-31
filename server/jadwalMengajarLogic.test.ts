import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateJtmByPengampu,
  calculateRegulasiSummary,
  DEFAULT_DURASI_JP_MENIT,
  DEFAULT_JAM_MULAI,
  detectScheduleConflicts,
  generateJamSlots,
  getDefaultMaxJamPerHari,
  previewTemplateApply,
  sanitizeCsvField,
  validatePengampuDuplicate,
} from './jadwalMengajarLogic';

test('generateJamSlots starts at 06:45 with 40 min per JP matching EMIS GTK PDF', () => {
  const slots = generateJamSlots({
    jam_mulai_pertama: DEFAULT_JAM_MULAI,
    durasi_jp_menit: DEFAULT_DURASI_JP_MENIT,
    max_jam: 10,
  });
  assert.equal(slots.length, 10);
  assert.equal(slots[0].mulai, '06:45');
  assert.equal(slots[0].selesai, '07:25');
  assert.equal(slots[1].mulai, '07:25');
  assert.equal(slots[2].mulai, '08:05');
  assert.equal(slots[3].mulai, '08:45');
  assert.equal(slots[4].mulai, '09:25');
  assert.equal(slots[5].mulai, '10:05');
  assert.equal(slots[6].mulai, '10:45');
  assert.equal(slots[7].mulai, '11:25');
  assert.equal(slots[8].mulai, '12:05');
  assert.equal(slots[9].mulai, '12:45');
  assert.equal(slots[9].selesai, '13:25');
});

test('generateJamSlots shifts subsequent periods when jeda/istirahat is configured', () => {
  const slots = generateJamSlots({
    jam_mulai_pertama: '06:45',
    durasi_jp_menit: 40,
    max_jam: 5,
    jeda: [{ after_jam: 4, durasi_menit: 15, label: 'Istirahat 1' }],
  });
  assert.equal(slots[3].selesai, '09:25');
  assert.equal(slots[3].jeda_setelah?.mulai, '09:25');
  assert.equal(slots[3].jeda_setelah?.selesai, '09:40');
  assert.equal(slots[4].mulai, '09:40');
  assert.equal(slots[4].selesai, '10:20');
});

test('validatePengampuDuplicate catches duplicate guru + mapel in same rombel', () => {
  const existing = [{ id: 1, guru_id: 10, mapel_id: 5, mapel_nama: 'Matematika' }];
  assert.equal(validatePengampuDuplicate(existing, { guru_id: 10, mapel_id: 5, mapel_nama: 'Matematika' }).duplicate, true);
  assert.equal(validatePengampuDuplicate(existing, { guru_id: 10, mapel_id: 6, mapel_nama: 'IPA' }).duplicate, false);
  assert.equal(validatePengampuDuplicate(existing, { guru_id: 10, mapel_id: 5, mapel_nama: 'Matematika' }, 1).duplicate, false);
});

test('calculateJtmByPengampu ignores non-lesson slots', () => {
  const pengampu = [
    { id: 1, guru_id: 10, mapel_id: 5, mapel_nama: 'MTK' },
    { id: 2, guru_id: 11, mapel_id: 6, mapel_nama: 'IPA' },
  ];
  const slots = [
    { pengampu_id: 1, guru_id: 10, mapel_id: 5, slot_tipe: 'PELAJARAN' as const, aktif: 1 },
    { pengampu_id: 1, guru_id: 10, mapel_id: 5, slot_tipe: 'PELAJARAN' as const, aktif: 1 },
    { pengampu_id: null, guru_id: null, mapel_id: null, slot_tipe: 'UPACARA' as const, aktif: 1 },
    { pengampu_id: 2, guru_id: 11, mapel_id: 6, slot_tipe: 'PELAJARAN' as const, aktif: 1 },
  ];
  const res = calculateJtmByPengampu(pengampu, slots);
  assert.equal(res.byPengampuId[1], 2);
  assert.equal(res.byPengampuId[2], 1);
  assert.equal(res.totalJtmRombel, 3);
});

test('detectScheduleConflicts catches cross-rombel and cross-unit via guru_orang_id', () => {
  const conflicts = detectScheduleConflicts(
    [
      { hari: 'SENIN', jam_ke: 1, slot_tipe: 'PELAJARAN', guru_id: 20, guru_orang_id: 99, guru_nama: 'Ust. Budi', mapel_nama: 'Fiqih' },
      { hari: 'SENIN', jam_ke: 2, slot_tipe: 'UPACARA', guru_id: 20, guru_orang_id: 99, guru_nama: 'Ust. Budi', mapel_nama: 'Upacara' },
    ],
    [
      {
        id: 1,
        rombel_id: 2,
        rombel_label: 'Kelas VIII',
        jenjang_id: 5,
        jenjang_nama_singkat: 'MA',
        tahun: 2026,
        semester: 'GANJIL',
        hari: 'SENIN',
        jam_ke: 1,
        slot_tipe: 'PELAJARAN',
        guru_id: 77,
        guru_orang_id: 99,
        guru_nama: 'Ust. Budi',
        mapel_nama: 'Al-Quran',
      },
    ],
    1,
    4
  );
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].type, 'CROSS_UNIT');
});

test('calculateRegulasiSummary reports lengkap vs belum lengkap and teacher overload', () => {
  const mapels = [
    { id: 1, kode_mapel: 'MTK', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Umum', jam_per_minggu: 2, aktif: 1 },
    { id: 2, kode_mapel: 'IPA', nama_mapel: 'IPA', jenis_mapel: 'WAJIB', kelompok: 'Umum', jam_per_minggu: 2, aktif: 1 },
  ];
  const slots = [
    { slot_tipe: 'PELAJARAN' as const, mapel_id: 1, aktif: 1 },
    { slot_tipe: 'PELAJARAN' as const, mapel_id: 1, aktif: 1 },
    { slot_tipe: 'PELAJARAN' as const, mapel_id: 2, aktif: 1 },
  ];
  const teacherSlots = Array.from({ length: 5 }, () => ({
    slot_tipe: 'PELAJARAN' as const,
    guru_id: 1,
    guru_nama: 'Guru A',
    aktif: 1,
  }));
  const r = calculateRegulasiSummary(mapels, slots, teacherSlots, 4);
  assert.equal(r.target_jp, 4);
  assert.equal(r.terjadwal_jp, 3);
  assert.equal(r.kurang_jp, 1);
  assert.equal(r.percent, 75);
  assert.equal(r.status, 'BELUM_LENGKAP');
  assert.equal(r.perMapel[0].memenuhi, true);
  assert.equal(r.perMapel[1].memenuhi, false);
  assert.equal(r.teacherLoads[0].over_limit, true);
});

test('previewTemplateApply catches conflicts between two target rombels during multi-rombel assign', () => {
  const templateSlots = [
    { hari: 'SENIN' as const, jam_ke: 1, slot_tipe: 'PELAJARAN' as const, mapel_id: 1, guru_id: 10, guru_nama: 'Bu Ani', mapel_nama: 'MTK' },
    { hari: 'MINGGU' as const, jam_ke: 1, slot_tipe: 'PELAJARAN' as const, mapel_id: 1, guru_id: 10, guru_nama: 'Bu Ani', mapel_nama: 'MTK' },
    { hari: 'JUMAT' as const, jam_ke: 8, slot_tipe: 'PELAJARAN' as const, mapel_id: 1, guru_id: 10, guru_nama: 'Bu Ani', mapel_nama: 'MTK' },
  ];
  const res = previewTemplateApply(
    templateSlots,
    [
      { id: 1, label: 'VII-A', jenjang_id: 4 },
      { id: 2, label: 'VII-B', jenjang_id: 4 },
    ],
    [],
    'OVERWRITE',
    {
      hari_libur: ['MINGGU'],
      max_jam_per_hari: getDefaultMaxJamPerHari(10),
      max_jp_guru_minggu: 40,
    }
  );
  assert.equal(res.rombelPreviews[0].will_apply_count, 1);
  assert.equal(res.rombelPreviews[0].skipped_limit_count, 2);
  assert.equal(res.rombelPreviews[1].will_apply_count, 0);
  assert.equal(res.rombelPreviews[1].conflicts.length, 1);
  assert.equal(res.totalConflicts, 1);
});

test('calculateRegulasiSummary reports real shortage, fulfilled percent, excess JP, and extra scheduled mapels', () => {
  const mapels = [
    { id: 1, kode_mapel: 'PAI', nama_mapel: 'PAI', jenis_mapel: 'WAJIB', jam_per_minggu: 3, aktif: 1 },
    { id: 2, kode_mapel: 'PP', nama_mapel: 'Pendidikan Pancasila', jenis_mapel: 'WAJIB', jam_per_minggu: 2, aktif: 1 },
    { id: 3, kode_mapel: 'BIND', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', jam_per_minggu: 4, aktif: 1 },
    { id: 4, kode_mapel: 'MTK', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', jam_per_minggu: 4, aktif: 1 },
    { id: 5, kode_mapel: 'IPAS', nama_mapel: 'IPAS', jenis_mapel: 'WAJIB', jam_per_minggu: 4, aktif: 1 },
    { id: 6, kode_mapel: 'BING', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', jam_per_minggu: 2, aktif: 1 },
    { id: 7, kode_mapel: 'PJOK', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', jam_per_minggu: 2, aktif: 1 },
    { id: 8, kode_mapel: 'INF', nama_mapel: 'Informatika', jenis_mapel: 'WAJIB', jam_per_minggu: 2, aktif: 1 },
    { id: 9, kode_mapel: 'SBK', nama_mapel: 'Seni Budaya', jenis_mapel: 'PILIHAN', jam_per_minggu: 2, aktif: 1 },
    { id: 10, kode_mapel: 'MULOK', nama_mapel: 'Mulok', jenis_mapel: 'MULOK', jam_per_minggu: 2, aktif: 1 },
    { id: 11, kode_mapel: 'P5', nama_mapel: 'P5', jenis_mapel: 'KOKURIKULER', jam_per_minggu: 2, aktif: 1 },
  ];
  const slots: Array<{ slot_tipe: 'PELAJARAN'; mapel_id: number; aktif: number }> = [];
  for (const [id, count] of [
    [1, 3], [2, 2], [3, 4], [4, 4], [5, 4], [6, 2], [7, 2], [8, 2], [99, 8],
  ]) {
    for (let i = 0; i < count; i++) {
      slots.push({ slot_tipe: 'PELAJARAN', mapel_id: id, aktif: 1 });
    }
  }
  const extraMeta = [
    { id: 99, kode_mapel: 'SKI', nama_mapel: 'Sejarah Kebudayaan Islam', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag' },
  ];
  const r = calculateRegulasiSummary(mapels, slots, [], 40, extraMeta);
  assert.equal(r.target_jp, 29);
  assert.equal(r.terjadwal_jp, 31);
  assert.equal(r.terpenuhi_jp, 23);
  assert.equal(r.kurang_jp, 6);
  assert.equal(r.lebih_jp, 8);
  assert.equal(r.percent, 79);
  assert.equal(r.status, 'BELUM_LENGKAP');
  const totalFromPerMapel = r.perMapel.reduce((acc, row) => acc + row.terjadwal_jp, 0);
  assert.equal(totalFromPerMapel, 31);
  const skiRow = r.perMapel.find((row) => row.mapel_id === 99);
  assert.ok(skiRow);
  assert.equal(skiRow.luar_target, true);
  assert.equal(skiRow.target_jp, 0);
  assert.equal(skiRow.terjadwal_jp, 8);
  assert.equal(skiRow.lebih_jp, 8);
});

test('sanitizeCsvField escapes formula prefixes and commas', () => {
  assert.equal(sanitizeCsvField('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeCsvField('Senin, Pagi'), '"Senin, Pagi"');
});
