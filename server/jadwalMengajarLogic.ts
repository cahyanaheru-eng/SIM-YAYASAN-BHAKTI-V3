export type HariKode = 'SENIN' | 'SELASA' | 'RABU' | 'KAMIS' | 'JUMAT' | 'SABTU' | 'MINGGU';
export type JenisGuru = 'GURU_MAPEL' | 'GURU_KELAS' | 'GURU_BK' | 'PEMBINA' | 'USTADZ';
export type PenempatanGuru = 'SATMINKAL' | 'NON_SATMINKAL';
export type TipeGuru = 'UTAMA' | 'TAMBAHAN';
export type SlotTipe = 'PELAJARAN' | 'UPACARA' | 'ISTIRAHAT' | 'LITERASI' | 'SHALAT' | 'KEGIATAN';
export type ApplyMode = 'FILL_EMPTY' | 'OVERWRITE';

export const HARI_ORDER: HariKode[] = [
  'SENIN',
  'SELASA',
  'RABU',
  'KAMIS',
  'JUMAT',
  'SABTU',
  'MINGGU',
];

export const HARI_LABELS: Record<HariKode, string> = {
  SENIN: 'Senin',
  SELASA: 'Selasa',
  RABU: 'Rabu',
  KAMIS: 'Kamis',
  JUMAT: 'Jumat',
  SABTU: 'Sabtu',
  MINGGU: 'Minggu',
};

export const SLOT_TIPE_LABELS: Record<SlotTipe, string> = {
  PELAJARAN: 'Pelajaran',
  UPACARA: 'Upacara',
  ISTIRAHAT: 'Istirahat',
  LITERASI: 'Literasi / Pembiasaan',
  SHALAT: 'Shalat Berjamaah',
  KEGIATAN: 'Kegiatan Khusus',
};

export interface JedaConfig {
  after_jam: number;
  durasi_menit: number;
  label: string;
}

export interface JamSlotTime {
  jam_ke: number;
  mulai: string;
  selesai: string;
  jeda_setelah?: {
    mulai: string;
    selesai: string;
    durasi_menit: number;
    label: string;
  } | null;
}

export interface ModelJadwalTimeConfig {
  jam_mulai_pertama?: string;
  durasi_jp_menit?: number;
  max_jam?: number;
  jeda?: JedaConfig[];
}

export const DEFAULT_JAM_MULAI = '06:45';
export const DEFAULT_DURASI_JP_MENIT = 40;

export function parseTimeToMinutes(hhmm: string, fallbackMinutes = 6 * 60 + 45): number {
  const m = String(hhmm || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallbackMinutes;
  }
  return h * 60 + min;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function generateJamSlots(config: ModelJadwalTimeConfig = {}): JamSlotTime[] {
  const startMin = parseTimeToMinutes(config.jam_mulai_pertama || DEFAULT_JAM_MULAI, 6 * 60 + 45);
  const durasi = Math.max(15, Math.min(120, Math.round(Number(config.durasi_jp_menit || DEFAULT_DURASI_JP_MENIT))));
  const maxJam = Math.max(1, Math.min(16, Math.round(Number(config.max_jam || 10))));
  const jedaByAfter = new Map<number, JedaConfig>();
  if (Array.isArray(config.jeda)) {
    for (const j of config.jeda) {
      const after = Math.round(Number(j?.after_jam || 0));
      const d = Math.round(Number(j?.durasi_menit || 0));
      if (after >= 1 && after <= maxJam && d > 0 && d <= 120) {
        jedaByAfter.set(after, {
          after_jam: after,
          durasi_menit: d,
          label: String(j?.label || 'Istirahat').trim() || 'Istirahat',
        });
      }
    }
  }

  const out: JamSlotTime[] = [];
  let cursor = startMin;
  for (let jam = 1; jam <= maxJam; jam++) {
    const mulai = formatMinutesToHHMM(cursor);
    cursor += durasi;
    const selesai = formatMinutesToHHMM(cursor);
    const jeda = jedaByAfter.get(jam);
    if (jeda) {
      const jMulai = formatMinutesToHHMM(cursor);
      cursor += jeda.durasi_menit;
      const jSelesai = formatMinutesToHHMM(cursor);
      out.push({
        jam_ke: jam,
        mulai,
        selesai,
        jeda_setelah: { mulai: jMulai, selesai: jSelesai, durasi_menit: jeda.durasi_menit, label: jeda.label },
      });
    } else {
      out.push({ jam_ke: jam, mulai, selesai, jeda_setelah: null });
    }
  }
  return out;
}

export const DEFAULT_JAM_WAKTU: Record<number, { mulai: string; selesai: string }> = Object.fromEntries(
  generateJamSlots({ jam_mulai_pertama: DEFAULT_JAM_MULAI, durasi_jp_menit: DEFAULT_DURASI_JP_MENIT, max_jam: 12 }).map(
    (s) => [s.jam_ke, { mulai: s.mulai, selesai: s.selesai }]
  )
);

export function getDefaultMaxJamPerHari(defaultMax = 10): Record<HariKode, number> {
  return {
    SENIN: defaultMax,
    SELASA: defaultMax,
    RABU: defaultMax,
    KAMIS: defaultMax,
    JUMAT: Math.min(defaultMax, 6),
    SABTU: Math.min(defaultMax, 8),
    MINGGU: 0,
  };
}

export function normalizeHari(raw: unknown): HariKode | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (HARI_ORDER.includes(s as HariKode)) return s as HariKode;
  return null;
}

export function normalizeJamKe(raw: unknown, maxJam = 16): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > maxJam) return null;
  return n;
}

export function normalizeSlotTipe(raw: unknown): SlotTipe {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'UPACARA' || s === 'ISTIRAHAT' || s === 'LITERASI' || s === 'SHALAT' || s === 'KEGIATAN') {
    return s;
  }
  return 'PELAJARAN';
}

export function normalizeJenisGuru(raw: unknown): JenisGuru {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '_');
  if (s === 'GURU_KELAS' || s === 'GURU_BK' || s === 'PEMBINA' || s === 'USTADZ') return s;
  return 'GURU_MAPEL';
}

export function normalizePenempatan(raw: unknown): PenempatanGuru {
  const s = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (s === 'NON_SATMINKAL' || s === 'NONSATMINKAL') return 'NON_SATMINKAL';
  return 'SATMINKAL';
}

export function normalizeTipeGuru(raw: unknown): TipeGuru {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'TAMBAHAN') return 'TAMBAHAN';
  return 'UTAMA';
}

export interface PengampuLite {
  id: number;
  guru_id: number;
  mapel_id: number | null;
  mapel_nama: string;
}

export interface ScheduleSlotInput {
  id?: number | null;
  hari: HariKode;
  jam_ke: number;
  slot_tipe?: SlotTipe;
  label_kegiatan?: string;
  pengampu_id?: number | null;
  mapel_id?: number | null;
  guru_id?: number | null;
  guru_orang_id?: number | null;
  guru_nama?: string;
  mapel_nama?: string;
  jam_mulai?: string;
  jam_selesai?: string;
  catatan?: string;
  aktif?: number | boolean;
}

export interface ExistingSlotRecord {
  id: number;
  rombel_id: number;
  rombel_label: string;
  jenjang_id: number;
  jenjang_nama_singkat: string;
  tahun: number;
  semester: string;
  hari: HariKode;
  jam_ke: number;
  slot_tipe?: SlotTipe;
  guru_id: number | null;
  guru_orang_id: number | null;
  guru_nama: string;
  mapel_nama: string;
}

export interface ScheduleConflict {
  type: 'CROSS_ROMBEL' | 'CROSS_UNIT' | 'INTRA_BATCH_DUPLICATE';
  hari: HariKode;
  jam_ke: number;
  guru_id: number;
  guru_nama: string;
  mapel_nama: string;
  conflict_rombel_id?: number;
  conflict_rombel_label: string;
  conflict_jenjang?: string;
  conflict_mapel_nama?: string;
  message: string;
}

export function validatePengampuDuplicate(
  existing: PengampuLite[],
  candidate: { guru_id: number; mapel_id: number | null; mapel_nama: string },
  excludeId?: number | null
): { duplicate: boolean; message: string } {
  const normName = String(candidate.mapel_nama || '').trim().toLowerCase();
  const found = existing.find((row) => {
    if (excludeId && row.id === excludeId) return false;
    if (Number(row.guru_id) !== Number(candidate.guru_id)) return false;
    if (candidate.mapel_id !== null && row.mapel_id !== null) {
      return Number(row.mapel_id) === Number(candidate.mapel_id);
    }
    return String(row.mapel_nama || '').trim().toLowerCase() === normName;
  });
  if (found) {
    return {
      duplicate: true,
      message: 'Kombinasi guru dan mata pelajaran tersebut sudah terdaftar di rombel ini.',
    };
  }
  return { duplicate: false, message: '' };
}

export function calculateJtmByPengampu(
  pengampuList: PengampuLite[],
  slots: Array<{
    id?: number | null;
    slot_tipe?: SlotTipe;
    pengampu_id?: number | null;
    guru_id?: number | null;
    mapel_id?: number | null;
    aktif?: number | boolean;
  }>
): { byPengampuId: Record<number, number>; totalJtmRombel: number } {
  const byPengampuId: Record<number, number> = {};
  for (const p of pengampuList) byPengampuId[p.id] = 0;

  let totalJtmRombel = 0;
  for (const s of slots) {
    if (s.aktif === 0 || s.aktif === false) continue;
    const tipe = normalizeSlotTipe(s.slot_tipe);
    if (tipe !== 'PELAJARAN') continue;
    if (!s.mapel_id && !s.guru_id && !s.pengampu_id) continue;
    totalJtmRombel++;

    if (s.pengampu_id && byPengampuId[s.pengampu_id] !== undefined) {
      byPengampuId[s.pengampu_id]++;
      continue;
    }
    if (s.guru_id && s.mapel_id) {
      const match = pengampuList.find(
        (p) => Number(p.guru_id) === Number(s.guru_id) && Number(p.mapel_id) === Number(s.mapel_id)
      );
      if (match) {
        byPengampuId[match.id]++;
      }
    }
  }

  return { byPengampuId, totalJtmRombel };
}

function sameTeacher(
  a: { guru_id?: number | null; guru_orang_id?: number | null },
  b: { guru_id?: number | null; guru_orang_id?: number | null }
): boolean {
  if (!a.guru_id || !b.guru_id) return false;
  if (Number(a.guru_id) === Number(b.guru_id)) return true;
  if (a.guru_orang_id && b.guru_orang_id && Number(a.guru_orang_id) === Number(b.guru_orang_id)) {
    return true;
  }
  return false;
}

export function detectScheduleConflicts(
  candidateSlots: ScheduleSlotInput[],
  otherRombelSlots: ExistingSlotRecord[],
  targetRombelId: number,
  targetJenjangId: number
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  const activeCandidates = candidateSlots.filter(
    (s) =>
      s.aktif !== 0 &&
      s.aktif !== false &&
      normalizeSlotTipe(s.slot_tipe) === 'PELAJARAN' &&
      s.guru_id
  );

  for (const cand of activeCandidates) {
    const guruId = Number(cand.guru_id);
    const guruLabel = cand.guru_nama || `Guru #${guruId}`;
    const mapelLabel = cand.mapel_nama || 'Mata Pelajaran';

    for (const ext of otherRombelSlots) {
      if (Number(ext.rombel_id) === Number(targetRombelId)) continue;
      if (ext.hari !== cand.hari || Number(ext.jam_ke) !== Number(cand.jam_ke)) continue;
      if (ext.slot_tipe && normalizeSlotTipe(ext.slot_tipe) !== 'PELAJARAN') continue;
      if (!sameTeacher(cand, ext)) continue;

      const isCrossUnit = Number(ext.jenjang_id) !== Number(targetJenjangId);
      const unitInfo = isCrossUnit && ext.jenjang_nama_singkat ? ` (${ext.jenjang_nama_singkat})` : '';
      const mapelExt = ext.mapel_nama ? ` — ${ext.mapel_nama}` : '';

      conflicts.push({
        type: isCrossUnit ? 'CROSS_UNIT' : 'CROSS_ROMBEL',
        hari: cand.hari,
        jam_ke: cand.jam_ke,
        guru_id: guruId,
        guru_nama: guruLabel,
        mapel_nama: mapelLabel,
        conflict_rombel_id: ext.rombel_id,
        conflict_rombel_label: `${ext.rombel_label}${unitInfo}`,
        conflict_jenjang: ext.jenjang_nama_singkat,
        conflict_mapel_nama: ext.mapel_nama,
        message: `Bentrok: ${guruLabel} sudah mengajar di ${ext.rombel_label}${unitInfo}${mapelExt} pada ${HARI_LABELS[cand.hari]} Jam ke-${cand.jam_ke}.`,
      });
    }
  }

  for (let i = 0; i < activeCandidates.length; i++) {
    for (let j = i + 1; j < activeCandidates.length; j++) {
      const a = activeCandidates[i];
      const b = activeCandidates[j];
      if (a.hari === b.hari && Number(a.jam_ke) === Number(b.jam_ke) && sameTeacher(a, b)) {
        conflicts.push({
          type: 'INTRA_BATCH_DUPLICATE',
          hari: a.hari,
          jam_ke: a.jam_ke,
          guru_id: Number(a.guru_id),
          guru_nama: a.guru_nama || `Guru #${a.guru_id}`,
          mapel_nama: a.mapel_nama || 'Mata Pelajaran',
          conflict_rombel_id: targetRombelId,
          conflict_rombel_label: 'Rombel ini',
          message: `Bentrok ganda: ${a.guru_nama || `Guru #${a.guru_id}`} dipasang dua kali pada ${HARI_LABELS[a.hari]} Jam ke-${a.jam_ke}.`,
        });
      }
    }
  }

  return conflicts;
}

export interface RegulasiMapelItem {
  mapel_id: number;
  kode_mapel: string;
  nama_mapel: string;
  jenis_mapel: string;
  kelompok: string;
  target_jp: number;
  terjadwal_jp: number;
  kurang_jp: number;
  lebih_jp: number;
  memenuhi: boolean;
  luar_target?: boolean;
}

export interface TeacherLoadWarning {
  guru_id: number;
  guru_nama: string;
  total_jp: number;
  max_jp: number;
  over_limit: boolean;
}

export interface RegulasiSummary {
  target_jp: number;
  terjadwal_jp: number;
  terpenuhi_jp: number;
  kurang_jp: number;
  lebih_jp: number;
  percent: number;
  status: 'LENGKAP' | 'BELUM_LENGKAP';
  perMapel: RegulasiMapelItem[];
  teacherLoads: TeacherLoadWarning[];
}

export function calculateRegulasiSummary(
  mapels: Array<{
    id: number;
    kode_mapel: string;
    nama_mapel: string;
    jenis_mapel?: string;
    kelompok?: string;
    jam_per_minggu: number;
    aktif?: number;
  }>,
  rombelSlots: Array<{
    slot_tipe?: SlotTipe;
    mapel_id?: number | null;
    aktif?: number | boolean;
  }>,
  allTeacherSlots: Array<{
    slot_tipe?: SlotTipe;
    guru_id?: number | null;
    guru_nama?: string;
    aktif?: number | boolean;
  }>,
  maxJpGuruMinggu = 40,
  extraMapelMeta: Array<{
    id: number;
    kode_mapel: string;
    nama_mapel: string;
    jenis_mapel?: string;
    kelompok?: string;
  }> = []
): RegulasiSummary {
  const scheduledByMapel = new Map<number, number>();
  let terjadwal_jp = 0;

  for (const s of rombelSlots) {
    if (s.aktif === 0 || s.aktif === false) continue;
    if (normalizeSlotTipe(s.slot_tipe) !== 'PELAJARAN') continue;
    if (!s.mapel_id) continue;
    terjadwal_jp++;
    scheduledByMapel.set(Number(s.mapel_id), (scheduledByMapel.get(Number(s.mapel_id)) || 0) + 1);
  }

  let target_jp = 0;
  let terpenuhi_jp = 0;
  let total_kurang = 0;
  let total_lebih = 0;
  const perMapel: RegulasiMapelItem[] = [];
  const includedMapelIds = new Set<number>();

  for (const m of mapels) {
    if (m.aktif === 0) continue;
    const mid = Number(m.id);
    includedMapelIds.add(mid);
    const t = Math.max(0, Number(m.jam_per_minggu || 0));
    const s = scheduledByMapel.get(mid) || 0;
    const kurang = Math.max(0, t - s);
    const lebih = Math.max(0, s - t);
    target_jp += t;
    terpenuhi_jp += Math.min(s, t);
    total_kurang += kurang;
    total_lebih += lebih;
    perMapel.push({
      mapel_id: m.id,
      kode_mapel: m.kode_mapel,
      nama_mapel: m.nama_mapel,
      jenis_mapel: m.jenis_mapel || 'WAJIB',
      kelompok: m.kelompok || 'Wajib',
      target_jp: t,
      terjadwal_jp: s,
      kurang_jp: kurang,
      lebih_jp: lebih,
      memenuhi: s >= t,
      luar_target: false,
    });
  }

  // Ensure every scheduled subject appears in perMapel so SUM(perMapel.terjadwal_jp) === terjadwal_jp
  const extraLookup = new Map<number, { id: number; kode_mapel: string; nama_mapel: string; jenis_mapel?: string; kelompok?: string }>();
  for (const em of extraMapelMeta) {
    extraLookup.set(Number(em.id), em);
  }
  for (const [mid, s] of scheduledByMapel.entries()) {
    if (includedMapelIds.has(mid) || s <= 0) continue;
    const meta = extraLookup.get(mid);
    total_lebih += s;
    perMapel.push({
      mapel_id: mid,
      kode_mapel: meta?.kode_mapel || `M${mid}`,
      nama_mapel: meta?.nama_mapel || `Mata Pelajaran #${mid}`,
      jenis_mapel: meta?.jenis_mapel || 'WAJIB',
      kelompok: meta?.kelompok || 'Luar Kurikulum Aktif',
      target_jp: 0,
      terjadwal_jp: s,
      kurang_jp: 0,
      lebih_jp: s,
      memenuhi: true,
      luar_target: true,
    });
  }

  const kurang_jp = total_kurang;
  const lebih_jp = total_lebih;
  const percent = target_jp > 0 ? Math.min(100, Math.round((terpenuhi_jp / target_jp) * 100)) : 100;
  const status: 'LENGKAP' | 'BELUM_LENGKAP' = total_kurang === 0 ? 'LENGKAP' : 'BELUM_LENGKAP';

  const loadMap = new Map<number, { guru_nama: string; total_jp: number }>();
  for (const ts of allTeacherSlots) {
    if (ts.aktif === 0 || ts.aktif === false) continue;
    if (normalizeSlotTipe(ts.slot_tipe) !== 'PELAJARAN') continue;
    if (!ts.guru_id) continue;
    const gid = Number(ts.guru_id);
    const cur = loadMap.get(gid) || { guru_nama: ts.guru_nama || `Guru #${gid}`, total_jp: 0 };
    cur.total_jp++;
    loadMap.set(gid, cur);
  }

  const teacherLoads: TeacherLoadWarning[] = Array.from(loadMap.entries())
    .map(([guru_id, v]) => ({
      guru_id,
      guru_nama: v.guru_nama,
      total_jp: v.total_jp,
      max_jp: maxJpGuruMinggu,
      over_limit: v.total_jp > maxJpGuruMinggu,
    }))
    .sort((a, b) => b.total_jp - a.total_jp);

  return { target_jp, terjadwal_jp, terpenuhi_jp, kurang_jp, lebih_jp, percent, status, perMapel, teacherLoads };
}

export interface TemplateApplyRombelPreview {
  rombel_id: number;
  rombel_label: string;
  will_apply_count: number;
  skipped_existing_count: number;
  skipped_limit_count: number;
  conflicts: ScheduleConflict[];
}

export function previewTemplateApply(
  templateSlots: ScheduleSlotInput[],
  targetRombels: Array<{ id: number; label: string; jenjang_id: number }>,
  existingAllSlots: ExistingSlotRecord[],
  mode: ApplyMode,
  options: {
    hari_libur: HariKode[];
    max_jam_per_hari: Record<HariKode, number>;
    max_jp_guru_minggu?: number;
  }
): {
  rombelPreviews: TemplateApplyRombelPreview[];
  totalConflicts: number;
  teacherOverloads: TeacherLoadWarning[];
} {
  const liburSet = new Set<HariKode>(options.hari_libur || []);
  const targetIdSet = new Set(targetRombels.map((r) => Number(r.id)));
  const maxJpGuru = Number(options.max_jp_guru_minggu || 40);

  // Track simulated slots so multi-rombel apply catches conflicts between target rombels too!
  const workingExternal: ExistingSlotRecord[] = existingAllSlots.filter((s) => {
    if (!targetIdSet.has(Number(s.rombel_id))) return true;
    return mode === 'FILL_EMPTY';
  });

  const rombelPreviews: TemplateApplyRombelPreview[] = [];
  let totalConflicts = 0;

  for (const r of targetRombels) {
    const existingForThis = existingAllSlots.filter((s) => Number(s.rombel_id) === Number(r.id));
    const existingKeySet = new Set(existingForThis.map((s) => `${s.hari}:${s.jam_ke}`));
    const candidatesToApply: ScheduleSlotInput[] = [];
    let skipped_existing_count = 0;
    let skipped_limit_count = 0;

    for (const ts of templateSlots) {
      if (liburSet.has(ts.hari)) {
        skipped_limit_count++;
        continue;
      }
      const maxH = options.max_jam_per_hari?.[ts.hari] ?? 10;
      if (ts.jam_ke > maxH || maxH <= 0) {
        skipped_limit_count++;
        continue;
      }
      const key = `${ts.hari}:${ts.jam_ke}`;
      if (mode === 'FILL_EMPTY' && existingKeySet.has(key)) {
        skipped_existing_count++;
        continue;
      }
      candidatesToApply.push(ts);
    }

    const otherSlots = workingExternal.filter((s) => Number(s.rombel_id) !== Number(r.id));
    const conflicts = detectScheduleConflicts(candidatesToApply, otherSlots, r.id, r.jenjang_id);
    totalConflicts += conflicts.length;

    const conflictedKeys = new Set(conflicts.map((c) => `${c.hari}:${c.jam_ke}`));
    const validToStage = candidatesToApply.filter((c) => !conflictedKeys.has(`${c.hari}:${c.jam_ke}`));

    for (const s of validToStage) {
      if (normalizeSlotTipe(s.slot_tipe) !== 'PELAJARAN' || !s.guru_id) continue;
      workingExternal.push({
        id: -1,
        rombel_id: r.id,
        rombel_label: r.label,
        jenjang_id: r.jenjang_id,
        jenjang_nama_singkat: '',
        tahun: 0,
        semester: '',
        hari: s.hari,
        jam_ke: s.jam_ke,
        slot_tipe: s.slot_tipe,
        guru_id: Number(s.guru_id),
        guru_orang_id: s.guru_orang_id ?? null,
        guru_nama: s.guru_nama || `Guru #${s.guru_id}`,
        mapel_nama: s.mapel_nama || '',
      });
    }

    rombelPreviews.push({
      rombel_id: r.id,
      rombel_label: r.label,
      will_apply_count: validToStage.length,
      skipped_existing_count,
      skipped_limit_count,
      conflicts,
    });
  }

  const teacherTotals = new Map<number, { guru_nama: string; total_jp: number }>();
  for (const s of workingExternal) {
    if (s.slot_tipe && normalizeSlotTipe(s.slot_tipe) !== 'PELAJARAN') continue;
    if (!s.guru_id) continue;
    const gid = Number(s.guru_id);
    const cur = teacherTotals.get(gid) || { guru_nama: s.guru_nama || `Guru #${gid}`, total_jp: 0 };
    cur.total_jp++;
    teacherTotals.set(gid, cur);
  }

  const teacherOverloads: TeacherLoadWarning[] = Array.from(teacherTotals.entries())
    .map(([guru_id, v]) => ({
      guru_id,
      guru_nama: v.guru_nama,
      total_jp: v.total_jp,
      max_jp: maxJpGuru,
      over_limit: v.total_jp > maxJpGuru,
    }))
    .filter((t) => t.over_limit)
    .sort((a, b) => b.total_jp - a.total_jp);

  return { rombelPreviews, totalConflicts, teacherOverloads };
}

export function sanitizeCsvField(value: unknown): string {
  let str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes(';')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
