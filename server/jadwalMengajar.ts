import type express from 'express';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDb, getTahunFromReq, logAudit } from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
  type UserRole,
} from './auth.ts';
import { getSemesterFromReq, type SemesterKode } from './akademik.ts';
import { getUnitCurriculums, JENIS_MAPEL_LABELS, normalizeJenisMapel } from './kurikulumCatalog.ts';
import {
  calculateJtmByPengampu,
  calculateRegulasiSummary,
  DEFAULT_DURASI_JP_MENIT,
  DEFAULT_JAM_MULAI,
  detectScheduleConflicts,
  generateJamSlots,
  getDefaultMaxJamPerHari,
  HARI_LABELS,
  HARI_ORDER,
  normalizeHari,
  normalizeJamKe,
  normalizeJenisGuru,
  normalizePenempatan,
  normalizeSlotTipe,
  normalizeTipeGuru,
  previewTemplateApply,
  sanitizeCsvField,
  SLOT_TIPE_LABELS,
  validatePengampuDuplicate,
  type ApplyMode,
  type ExistingSlotRecord,
  type HariKode,
  type JedaConfig,
  type ScheduleSlotInput,
  type SlotTipe,
} from './jadwalMengajarLogic.ts';

const WRITE_JADWAL_ROLES: UserRole[] = [
  'SUPER_ADMIN_YAYASAN',
  'ADMIN',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
];

function safeText(v: unknown, maxLen = 200): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function safeExcelCell(v: unknown): string | number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

function safeFilenameToken(raw: string): string {
  return String(raw || 'ROMBEL').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'ROMBEL';
}

function formatRombelTitle(tingkat: string, namaKelas: string): string {
  const t = String(tingkat || '').trim();
  const n = String(namaKelas || '').trim();
  if (!t) return n || '-';
  if (!n) return t;
  if (n.toLowerCase().includes(t.toLowerCase())) return n;
  return `${t} — ${n}`;
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  try {
    const parsed = JSON.parse(String(raw ?? ''));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function sanitizeHariLibur(raw: unknown): HariKode[] {
  const arr = Array.isArray(raw) ? raw : [];
  const valid = new Set<HariKode>();
  for (const h of arr) {
    const norm = normalizeHari(h);
    if (norm) valid.add(norm);
  }
  return Array.from(valid);
}

function sanitizeMaxJamPerHari(raw: unknown, defaultMax = 10): Record<HariKode, number> {
  const base = getDefaultMaxJamPerHari(defaultMax);
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    for (const h of HARI_ORDER) {
      if (obj[h] !== undefined && obj[h] !== null && obj[h] !== '') {
        const n = Math.round(Number(obj[h]));
        if (Number.isFinite(n)) {
          base[h] = Math.max(0, Math.min(16, n));
        }
      }
    }
  }
  return base;
}

function sanitizeJedaList(raw: unknown): JedaConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: JedaConfig[] = [];
  for (const item of raw) {
    const after = Math.round(Number(item?.after_jam || 0));
    const durasi = Math.round(Number(item?.durasi_menit || 0));
    if (after >= 1 && after <= 15 && durasi >= 5 && durasi <= 120) {
      out.push({
        after_jam: after,
        durasi_menit: durasi,
        label: safeText(item?.label || 'Istirahat', 40) || 'Istirahat',
      });
    }
  }
  return out.sort((a, b) => a.after_jam - b.after_jam);
}

export function ensureJadwalSchema(db: Database.Database) {
  // Check if legacy tables reference real_subjects and migrate cleanly to mata_pelajaran
  const pengampuMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'pengampu_rombel'")
    .get() as { sql?: string } | undefined;
  const jadwalMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jadwal_mengajar'")
    .get() as { sql?: string } | undefined;

  const needsLegacyRebuild =
    (pengampuMeta?.sql && pengampuMeta.sql.includes('real_subjects')) ||
    (jadwalMeta?.sql && jadwalMeta.sql.includes('real_subjects'));

  if (needsLegacyRebuild) {
    const hasRealTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'real_subjects'").get()
    );
    const buildMapelLookup = () => {
      const mapByRealId = new Map<number, number>();
      if (!hasRealTable) return mapByRealId;
      const realRows = db
        .prepare('SELECT id, jenjang_id, tahun, internal_name, legacy_mapel_id FROM real_subjects')
        .all() as Array<{ id: number; jenjang_id: number; tahun: number; internal_name: string; legacy_mapel_id: number | null }>;
      const mpRows = db
        .prepare('SELECT id, jenjang_id, tahun, LOWER(TRIM(nama_mapel)) as nm FROM mata_pelajaran')
        .all() as Array<{ id: number; jenjang_id: number; tahun: number; nm: string }>;
      const mpByKey = new Map<string, number>();
      const mpIds = new Set<number>();
      for (const m of mpRows) {
        mpByKey.set(`${m.jenjang_id}:${m.tahun}:${m.nm}`, m.id);
        mpIds.add(m.id);
      }
      for (const rs of realRows) {
        if (rs.legacy_mapel_id && mpIds.has(rs.legacy_mapel_id)) {
          mapByRealId.set(rs.id, rs.legacy_mapel_id);
        } else {
          const found = mpByKey.get(`${rs.jenjang_id}:${rs.tahun}:${String(rs.internal_name || '').trim().toLowerCase()}`);
          if (found) mapByRealId.set(rs.id, found);
        }
      }
      return mapByRealId;
    };

    const realToMapel = buildMapelLookup();
    const oldPengampu = pengampuMeta ? (db.prepare('SELECT * FROM pengampu_rombel').all() as any[]) : [];
    const oldJadwal = jadwalMeta ? (db.prepare('SELECT * FROM jadwal_mengajar').all() as any[]) : [];

    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(`DROP TABLE IF EXISTS jadwal_mengajar;`);
        db.exec(`DROP TABLE IF EXISTS pengampu_rombel;`);
        db.exec(`
          CREATE TABLE pengampu_rombel (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
            rombel_id INTEGER NOT NULL REFERENCES santri_kelas(id) ON DELETE CASCADE,
            tahun INTEGER NOT NULL DEFAULT 2026,
            semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
            mapel_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
            mapel_nama TEXT NOT NULL DEFAULT '',
            guru_id INTEGER NOT NULL REFERENCES ustadz(id) ON DELETE CASCADE,
            jenis_guru TEXT NOT NULL DEFAULT 'GURU_MAPEL' CHECK(jenis_guru IN ('GURU_MAPEL', 'GURU_KELAS', 'GURU_BK', 'PEMBINA', 'USTADZ')),
            penempatan TEXT NOT NULL DEFAULT 'SATMINKAL' CHECK(penempatan IN ('SATMINKAL', 'NON_SATMINKAL')),
            tipe TEXT NOT NULL DEFAULT 'UTAMA' CHECK(tipe IN ('UTAMA', 'TAMBAHAN')),
            jtm_rombel INTEGER NOT NULL DEFAULT 0 CHECK(jtm_rombel >= 0),
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
          );
          CREATE TABLE jadwal_mengajar (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
            rombel_id INTEGER NOT NULL REFERENCES santri_kelas(id) ON DELETE CASCADE,
            tahun INTEGER NOT NULL DEFAULT 2026,
            semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
            hari TEXT NOT NULL CHECK(hari IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU')),
            jam_ke INTEGER NOT NULL CHECK(jam_ke >= 1 AND jam_ke <= 16),
            slot_tipe TEXT NOT NULL DEFAULT 'PELAJARAN' CHECK(slot_tipe IN ('PELAJARAN', 'UPACARA', 'ISTIRAHAT', 'LITERASI', 'SHALAT', 'KEGIATAN')),
            label_kegiatan TEXT DEFAULT '',
            pengampu_id INTEGER REFERENCES pengampu_rombel(id) ON DELETE SET NULL,
            mapel_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
            guru_id INTEGER REFERENCES ustadz(id) ON DELETE SET NULL,
            jam_mulai TEXT DEFAULT '',
            jam_selesai TEXT DEFAULT '',
            catatan TEXT DEFAULT '',
            aktif INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            UNIQUE(rombel_id, tahun, semester, hari, jam_ke)
          );
        `);

        const insP = db.prepare(
          `INSERT INTO pengampu_rombel (id, jenjang_id, rombel_id, tahun, semester, mapel_id, mapel_nama, guru_id, jenis_guru, penempatan, tipe, jtm_rombel, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const p of oldPengampu) {
          const mappedId = p.mapel_id ? (realToMapel.get(Number(p.mapel_id)) ?? null) : null;
          insP.run(
            p.id,
            p.jenjang_id,
            p.rombel_id,
            p.tahun,
            p.semester,
            mappedId,
            p.mapel_nama || '',
            p.guru_id,
            normalizeJenisGuru(p.jenis_guru),
            normalizePenempatan(p.penempatan),
            normalizeTipeGuru(p.tipe),
            Number(p.jtm_rombel || 0),
            p.created_at || new Date().toISOString(),
            p.updated_at || new Date().toISOString()
          );
        }

        const insJ = db.prepare(
          `INSERT INTO jadwal_mengajar (id, jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan, pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'PELAJARAN', '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const j of oldJadwal) {
          const mappedId = j.mapel_id ? (realToMapel.get(Number(j.mapel_id)) ?? null) : null;
          insJ.run(
            j.id,
            j.jenjang_id,
            j.rombel_id,
            j.tahun,
            j.semester,
            j.hari,
            j.jam_ke,
            j.pengampu_id ?? null,
            mappedId,
            j.guru_id ?? null,
            j.jam_mulai || '',
            j.jam_selesai || '',
            j.catatan || '',
            j.aktif === 0 ? 0 : 1,
            j.created_at || new Date().toISOString(),
            j.updated_at || new Date().toISOString()
          );
        }
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS pengampu_rombel (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      rombel_id INTEGER NOT NULL REFERENCES santri_kelas(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      mapel_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
      mapel_nama TEXT NOT NULL DEFAULT '',
      guru_id INTEGER NOT NULL REFERENCES ustadz(id) ON DELETE CASCADE,
      jenis_guru TEXT NOT NULL DEFAULT 'GURU_MAPEL' CHECK(jenis_guru IN ('GURU_MAPEL', 'GURU_KELAS', 'GURU_BK', 'PEMBINA', 'USTADZ')),
      penempatan TEXT NOT NULL DEFAULT 'SATMINKAL' CHECK(penempatan IN ('SATMINKAL', 'NON_SATMINKAL')),
      tipe TEXT NOT NULL DEFAULT 'UTAMA' CHECK(tipe IN ('UTAMA', 'TAMBAHAN')),
      jtm_rombel INTEGER NOT NULL DEFAULT 0 CHECK(jtm_rombel >= 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS jadwal_mengajar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      rombel_id INTEGER NOT NULL REFERENCES santri_kelas(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      hari TEXT NOT NULL CHECK(hari IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU')),
      jam_ke INTEGER NOT NULL CHECK(jam_ke >= 1 AND jam_ke <= 16),
      slot_tipe TEXT NOT NULL DEFAULT 'PELAJARAN' CHECK(slot_tipe IN ('PELAJARAN', 'UPACARA', 'ISTIRAHAT', 'LITERASI', 'SHALAT', 'KEGIATAN')),
      label_kegiatan TEXT DEFAULT '',
      pengampu_id INTEGER REFERENCES pengampu_rombel(id) ON DELETE SET NULL,
      mapel_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
      guru_id INTEGER REFERENCES ustadz(id) ON DELETE SET NULL,
      jam_mulai TEXT DEFAULT '',
      jam_selesai TEXT DEFAULT '',
      catatan TEXT DEFAULT '',
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(rombel_id, tahun, semester, hari, jam_ke)
    );

    CREATE TABLE IF NOT EXISTS model_jadwal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      nama_model TEXT NOT NULL,
      kurikulum TEXT NOT NULL DEFAULT '',
      deskripsi TEXT DEFAULT '',
      jam_mulai_pertama TEXT NOT NULL DEFAULT '06:45',
      durasi_jp_menit INTEGER NOT NULL DEFAULT 40 CHECK(durasi_jp_menit >= 15 AND durasi_jp_menit <= 120),
      max_jam_default INTEGER NOT NULL DEFAULT 10 CHECK(max_jam_default >= 1 AND max_jam_default <= 16),
      max_jp_guru_minggu INTEGER NOT NULL DEFAULT 40 CHECK(max_jp_guru_minggu >= 1 AND max_jp_guru_minggu <= 80),
      hari_libur_json TEXT NOT NULL DEFAULT '["MINGGU"]',
      max_jam_per_hari_json TEXT NOT NULL DEFAULT '{}',
      jeda_json TEXT NOT NULL DEFAULT '[]',
      is_default INTEGER NOT NULL DEFAULT 0,
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS model_jadwal_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      model_id INTEGER NOT NULL REFERENCES model_jadwal(id) ON DELETE CASCADE,
      hari TEXT NOT NULL CHECK(hari IN ('SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU')),
      jam_ke INTEGER NOT NULL CHECK(jam_ke >= 1 AND jam_ke <= 16),
      slot_tipe TEXT NOT NULL DEFAULT 'PELAJARAN' CHECK(slot_tipe IN ('PELAJARAN', 'UPACARA', 'ISTIRAHAT', 'LITERASI', 'SHALAT', 'KEGIATAN')),
      label_kegiatan TEXT DEFAULT '',
      mapel_id INTEGER REFERENCES mata_pelajaran(id) ON DELETE SET NULL,
      guru_id INTEGER REFERENCES ustadz(id) ON DELETE SET NULL,
      UNIQUE(model_id, hari, jam_ke)
    );

    CREATE TABLE IF NOT EXISTS rombel_model_jadwal (
      rombel_id INTEGER NOT NULL REFERENCES santri_kelas(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      model_id INTEGER NOT NULL REFERENCES model_jadwal(id) ON DELETE CASCADE,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      PRIMARY KEY (rombel_id, tahun, semester)
    );

    CREATE INDEX IF NOT EXISTS idx_pengampu_rombel_lookup ON pengampu_rombel(rombel_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_pengampu_guru_lookup ON pengampu_rombel(guru_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_jadwal_rombel_day ON jadwal_mengajar(rombel_id, tahun, semester, hari);
    CREATE INDEX IF NOT EXISTS idx_jadwal_conflict_lookup ON jadwal_mengajar(tahun, semester, hari, jam_ke, guru_id);
    CREATE INDEX IF NOT EXISTS idx_model_jadwal_scope ON model_jadwal(jenjang_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_model_jadwal_slots_model ON model_jadwal_slots(model_id);
  `);

  // Safe column additions for existing jadwal_mengajar created before slot_tipe
  const jmCols = new Set(
    (db.prepare('PRAGMA table_info(jadwal_mengajar)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!jmCols.has('slot_tipe')) {
    db.exec("ALTER TABLE jadwal_mengajar ADD COLUMN slot_tipe TEXT NOT NULL DEFAULT 'PELAJARAN';");
  }
  if (!jmCols.has('label_kegiatan')) {
    db.exec("ALTER TABLE jadwal_mengajar ADD COLUMN label_kegiatan TEXT DEFAULT '';");
  }
}

function hydrateModelRow(row: any, db?: Database.Database) {
  const hariLibur = sanitizeHariLibur(safeParseJson<string[]>(row.hari_libur_json, ['MINGGU']));
  const maxDefault = Math.max(1, Math.min(16, Number(row.max_jam_default || 10)));
  const maxJamPerHari = sanitizeMaxJamPerHari(safeParseJson<Record<string, number>>(row.max_jam_per_hari_json, {}), maxDefault);
  for (const h of hariLibur) {
    maxJamPerHari[h] = 0;
  }
  const maxOverall = Math.max(
    1,
    ...HARI_ORDER.map((h) => (hariLibur.includes(h) ? 0 : Number(maxJamPerHari[h] ?? maxDefault)))
  );
  const jeda = sanitizeJedaList(safeParseJson<JedaConfig[]>(row.jeda_json, []));
  const jamMulai = safeText(row.jam_mulai_pertama || DEFAULT_JAM_MULAI, 10) || DEFAULT_JAM_MULAI;
  const durasiJp = Math.max(15, Math.min(120, Number(row.durasi_jp_menit || DEFAULT_DURASI_JP_MENIT)));
  const generatedJamTimes = generateJamSlots({
    jam_mulai_pertama: jamMulai,
    durasi_jp_menit: durasiJp,
    max_jam: maxOverall,
    jeda,
  });

  let slotCount = Number(row.slot_count ?? 0);
  let assignedRombelCount = Number(row.assigned_rombel_count ?? 0);
  if (db && row.slot_count === undefined) {
    slotCount = (db.prepare('SELECT COUNT(*) as c FROM model_jadwal_slots WHERE model_id = ?').get(row.id) as { c: number }).c;
  }
  if (db && row.assigned_rombel_count === undefined) {
    assignedRombelCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM rombel_model_jadwal WHERE model_id = ? AND tahun = ? AND semester = ?')
        .get(row.id, row.tahun, row.semester) as { c: number }
    ).c;
  }

  return {
    id: row.id,
    jenjang_id: row.jenjang_id,
    tahun: row.tahun,
    semester: row.semester,
    nama_model: row.nama_model,
    kurikulum: row.kurikulum || '',
    deskripsi: row.deskripsi || '',
    jam_mulai_pertama: jamMulai,
    durasi_jp_menit: durasiJp,
    max_jam_default: maxDefault,
    max_jp_guru_minggu: Math.max(1, Number(row.max_jp_guru_minggu || 40)),
    hari_libur: hariLibur,
    max_jam_per_hari: maxJamPerHari,
    max_jam_tertinggi: maxOverall,
    jeda,
    generated_jam_times: generatedJamTimes,
    is_default: Boolean(row.is_default),
    aktif: Boolean(row.aktif),
    slot_count: slotCount,
    assigned_rombel_count: assignedRombelCount,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function ensureDefaultModelJadwalForUnit(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  semester: SemesterKode
) {
  const existing = db
    .prepare('SELECT * FROM model_jadwal WHERE jenjang_id = ? AND tahun = ? AND semester = ? ORDER BY is_default DESC, id ASC LIMIT 1')
    .get(jenjangId, tahun, semester) as any;
  if (existing) return existing;

  const jRow = db.prepare('SELECT kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string; nama: string } | undefined;
  const kurRow = db
    .prepare('SELECT kurikulum FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? LIMIT 1')
    .get(jenjangId, tahun) as { kurikulum: string } | undefined;
  const defaultKur = kurRow?.kurikulum || getUnitCurriculums(jRow?.kode || 'MTS')[0]?.nama || 'Kurikulum Merdeka';
  const maxPerHari = getDefaultMaxJamPerHari(10);
  const namaModel = `Jadwal PELAJARAN ${tahun}-${tahun + 1}`;

  const info = db
    .prepare(
      `INSERT INTO model_jadwal (
         jenjang_id, tahun, semester, nama_model, kurikulum, deskripsi,
         jam_mulai_pertama, durasi_jp_menit, max_jam_default, max_jp_guru_minggu,
         hari_libur_json, max_jam_per_hari_json, jeda_json, is_default, aktif
       ) VALUES (?, ?, ?, ?, ?, ?, '06:45', 40, 10, 40, ?, ?, '[]', 1, 1)`
    )
    .run(
      jenjangId,
      tahun,
      semester,
      namaModel,
      defaultKur,
      `Template default ${jRow?.nama || 'Sekolah'} · Jam masuk 06:45 (40 menit/JP)`,
      JSON.stringify(['MINGGU']),
      JSON.stringify(maxPerHari)
    );
  const createdId = Number(info.lastInsertRowid);
  return db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(createdId) as any;
}

function getAssignedModelForRombel(
  db: Database.Database,
  rombelId: number,
  jenjangId: number,
  tahun: number,
  semester: SemesterKode
) {
  const link = db
    .prepare(
      `SELECT m.*
       FROM rombel_model_jadwal rm
       JOIN model_jadwal m ON m.id = rm.model_id
       WHERE rm.rombel_id = ? AND rm.tahun = ? AND rm.semester = ?`
    )
    .get(rombelId, tahun, semester) as any;
  if (link) return hydrateModelRow(link, db);
  const def = ensureDefaultModelJadwalForUnit(db, jenjangId, tahun, semester);
  return hydrateModelRow(def, db);
}

function recalculateAndPersistJtm(
  db: Database.Database,
  rombelId: number,
  tahun: number,
  semester: SemesterKode
) {
  const pengampuRows = db
    .prepare(
      `SELECT id, guru_id, mapel_id, mapel_nama
       FROM pengampu_rombel
       WHERE rombel_id = ? AND tahun = ? AND semester = ?`
    )
    .all(rombelId, tahun, semester) as Array<{
      id: number;
      guru_id: number;
      mapel_id: number | null;
      mapel_nama: string;
    }>;

  const activeSlots = db
    .prepare(
      `SELECT id, slot_tipe, pengampu_id, guru_id, mapel_id, aktif
       FROM jadwal_mengajar
       WHERE rombel_id = ? AND tahun = ? AND semester = ? AND aktif = 1`
    )
    .all(rombelId, tahun, semester) as Array<{
      id: number;
      slot_tipe: SlotTipe;
      pengampu_id: number | null;
      guru_id: number | null;
      mapel_id: number | null;
      aktif: number;
    }>;

  const { byPengampuId, totalJtmRombel } = calculateJtmByPengampu(pengampuRows, activeSlots);

  const upd = db.prepare(
    `UPDATE pengampu_rombel SET jtm_rombel = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  );
  for (const p of pengampuRows) {
    upd.run(byPengampuId[p.id] || 0, p.id);
  }
  return { byPengampuId, totalJtmRombel };
}

function loadAllActiveSlots(
  db: Database.Database,
  tahun: number,
  semester: SemesterKode,
  excludeRombelId?: number
): ExistingSlotRecord[] {
  const params: any[] = [tahun, semester];
  let extraWhere = '';
  if (excludeRombelId !== undefined) {
    extraWhere = 'AND jm.rombel_id != ?';
    params.push(excludeRombelId);
  }
  const rows = db
    .prepare(
      `SELECT jm.id, jm.rombel_id, jm.jenjang_id, jm.tahun, jm.semester, jm.hari, jm.jam_ke, jm.slot_tipe,
              jm.guru_id, u.orang_id as guru_orang_id, COALESCE(u.nama, '') as guru_nama,
              k.tingkat, k.nama_kelas,
              COALESCE(j.nama_singkat, j.nama, '') as jenjang_nama_singkat,
              COALESCE(mp.nama_mapel, pr.mapel_nama, jm.label_kegiatan, '') as mapel_nama
       FROM jadwal_mengajar jm
       JOIN santri_kelas k ON k.id = jm.rombel_id
       JOIN jenjang j ON j.id = jm.jenjang_id
       LEFT JOIN ustadz u ON u.id = jm.guru_id
       LEFT JOIN mata_pelajaran mp ON mp.id = jm.mapel_id
       LEFT JOIN pengampu_rombel pr ON pr.id = jm.pengampu_id
       WHERE jm.tahun = ?
         AND jm.semester = ?
         AND jm.aktif = 1
         AND jm.slot_tipe = 'PELAJARAN'
         AND jm.guru_id IS NOT NULL
         ${extraWhere}`
    )
    .all(...params) as any[];

  return rows.map((r) => ({
    id: r.id,
    rombel_id: r.rombel_id,
    rombel_label: formatRombelTitle(r.tingkat, r.nama_kelas),
    jenjang_id: r.jenjang_id,
    jenjang_nama_singkat: r.jenjang_nama_singkat,
    tahun: r.tahun,
    semester: r.semester,
    hari: r.hari as HariKode,
    jam_ke: Number(r.jam_ke),
    slot_tipe: normalizeSlotTipe(r.slot_tipe),
    guru_id: r.guru_id,
    guru_orang_id: r.guru_orang_id ?? null,
    guru_nama: r.guru_nama || `Guru #${r.guru_id}`,
    mapel_nama: r.mapel_nama || '',
  }));
}

function ensurePengampuForSlot(
  db: Database.Database,
  jenjangId: number,
  rombelId: number,
  tahun: number,
  semester: SemesterKode,
  mapelId: number | null,
  guruId: number | null,
  mapelNamaFallback = ''
): number | null {
  if (!guruId) return null;
  const existing = db
    .prepare(
      `SELECT id FROM pengampu_rombel
       WHERE rombel_id = ? AND tahun = ? AND semester = ? AND guru_id = ?
         AND ((mapel_id IS NULL AND ? IS NULL) OR mapel_id = ?)
       LIMIT 1`
    )
    .get(rombelId, tahun, semester, guruId, mapelId, mapelId) as { id: number } | undefined;
  if (existing) return existing.id;

  let mapelNama = mapelNamaFallback;
  if (mapelId && !mapelNama) {
    const mp = db.prepare('SELECT nama_mapel FROM mata_pelajaran WHERE id = ?').get(mapelId) as { nama_mapel: string } | undefined;
    mapelNama = mp?.nama_mapel || '';
  }
  const info = db
    .prepare(
      `INSERT INTO pengampu_rombel (jenjang_id, rombel_id, tahun, semester, mapel_id, mapel_nama, guru_id, jenis_guru, penempatan, tipe, jtm_rombel)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'GURU_MAPEL', 'SATMINKAL', 'UTAMA', 0)`
    )
    .run(jenjangId, rombelId, tahun, semester, mapelId, mapelNama || 'Mata Pelajaran', guruId);
  return Number(info.lastInsertRowid);
}

function normalizeLookupName(s: unknown): string {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeKurikulumKey(s: unknown): string {
  const k = normalizeLookupName(s);
  if (
    k === 'kurikulum merdeka' ||
    k === 'kurikulum merdeka mts (kma)' ||
    k === 'kurikulum merdeka ma (kma)' ||
    k === 'merdeka'
  ) {
    return 'kurikulum merdeka';
  }
  if (
    k === 'kurikulum 13' ||
    k === 'kurikulum 2013' ||
    k === 'kurikulum 2013 (k-13)' ||
    k === 'kurikulum 2013 mts (k-13)' ||
    k === 'k-13' ||
    k === 'k13'
  ) {
    return 'kurikulum 13';
  }
  return k;
}

function ensureJadwalSeedForRombel(
  db: Database.Database,
  rombel: { id: number; jenjang_id: number; tingkat: string; nama_kelas: string; kurikulum?: string },
  tahun: number,
  semester: SemesterKode
) {
  const existingSlots = (
    db
      .prepare('SELECT COUNT(*) as c FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ?')
      .get(rombel.id, tahun, semester) as { c: number }
  ).c;
  if (existingSlots > 0) return;

  const allUnitMapels = db
    .prepare(
      `SELECT id, kode_mapel, nama_mapel, kurikulum, jam_per_minggu, guru_id, guru_pengampu
       FROM mata_pelajaran
       WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
       ORDER BY CASE jenis_mapel WHEN 'WAJIB' THEN 1 WHEN 'PILIHAN' THEN 2 WHEN 'MULOK' THEN 3 ELSE 4 END, id ASC`
    )
    .all(rombel.jenjang_id, tahun) as Array<{
    id: number;
    kode_mapel: string;
    nama_mapel: string;
    kurikulum?: string;
    jam_per_minggu: number;
    guru_id?: number | null;
    guru_pengampu?: string | null;
  }>;

  const kurKey = normalizeKurikulumKey(rombel.kurikulum);
  const matchingKurMapels = kurKey
    ? allUnitMapels.filter((m) => normalizeKurikulumKey(m.kurikulum) === kurKey)
    : allUnitMapels;
  const mapels = matchingKurMapels.length > 0 ? matchingKurMapels : allUnitMapels;

  const teachers = db
    .prepare('SELECT id, nama, orang_id FROM ustadz WHERE jenjang_id = ? AND aktif = 1 ORDER BY id ASC')
    .all(rombel.jenjang_id) as Array<{ id: number; nama: string; orang_id: number | null }>;

  if (mapels.length === 0 || teachers.length === 0) return;

  const teacherById = new Map<number, { id: number; nama: string; orang_id: number | null }>();
  const teacherByName = new Map<string, { id: number; nama: string; orang_id: number | null }>();
  for (const t of teachers) {
    teacherById.set(Number(t.id), t);
    const n = normalizeLookupName(t.nama);
    if (n && !teacherByName.has(n)) teacherByName.set(n, t);
  }

  // Prefer existing pengampu_rombel mapping for this rombel/semester
  const existingPengampu = db
    .prepare(
      `SELECT mapel_id, guru_id
       FROM pengampu_rombel
       WHERE rombel_id = ? AND tahun = ? AND semester = ? AND mapel_id IS NOT NULL AND guru_id IS NOT NULL
       ORDER BY id ASC`
    )
    .all(rombel.id, tahun, semester) as Array<{ mapel_id: number; guru_id: number }>;
  const pengampuGuruByMapel = new Map<number, number>();
  for (const p of existingPengampu) {
    if (!pengampuGuruByMapel.has(Number(p.mapel_id))) {
      pengampuGuruByMapel.set(Number(p.mapel_id), Number(p.guru_id));
    }
  }

  const resolveTeacher = (mp: (typeof mapels)[number]) => {
    // 1. Existing pengampu_rombel for this rombel & mapel
    const pGid = pengampuGuruByMapel.get(Number(mp.id));
    if (pGid && teacherById.has(pGid)) return teacherById.get(pGid)!;
    // 2. Explicit mata_pelajaran.guru_id
    if (mp.guru_id && teacherById.has(Number(mp.guru_id))) return teacherById.get(Number(mp.guru_id))!;
    // 3. Exact trimmed case-insensitive match of mata_pelajaran.guru_pengampu
    const nameKey = normalizeLookupName(mp.guru_pengampu);
    if (nameKey && teacherByName.has(nameKey)) return teacherByName.get(nameKey)!;
    // Never invent or round-robin assign a wrong teacher
    return null;
  };

  const assignments: Array<{
    mapel: (typeof mapels)[number];
    teacher: { id: number; nama: string; orang_id: number | null };
    remaining: number;
  }> = [];

  for (const mp of mapels) {
    const matchedTeacher = resolveTeacher(mp);
    if (!matchedTeacher) continue;
    assignments.push({
      mapel: mp,
      teacher: matchedTeacher,
      remaining: Math.max(1, Math.min(8, Math.round(Number(mp.jam_per_minggu || 2)))),
    });
  }

  if (assignments.length === 0) return;

  const model = getAssignedModelForRombel(db, rombel.id, rombel.jenjang_id, tahun, semester);
  const timeByJam = new Map<number, { mulai: string; selesai: string }>();
  for (const t of model.generated_jam_times) {
    timeByJam.set(t.jam_ke, { mulai: t.mulai, selesai: t.selesai });
  }

  const otherSlots = loadAllActiveSlots(db, tahun, semester, rombel.id);
  const busyKey = (hari: string, jam: number, guruId: number, orangId: number | null) =>
    otherSlots.some(
      (s) =>
        s.hari === hari &&
        s.jam_ke === jam &&
        (s.guru_id === guruId || (orangId && s.guru_orang_id && s.guru_orang_id === orangId))
    );

  const days = HARI_ORDER.filter((h) => !model.hari_libur.includes(h));
  const usedDayJam = new Set<string>();

  db.transaction(() => {
    const insSlot = db.prepare(
      `INSERT OR IGNORE INTO jadwal_mengajar (
         jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan,
         pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif
       ) VALUES (?, ?, ?, ?, ?, ?, 'PELAJARAN', '', ?, ?, ?, ?, ?, '', 1)`
    );

    const pengampuCache = new Map<string, number>();

    for (const hari of days) {
      const maxH = Math.min(Number(model.max_jam_per_hari[hari] ?? model.max_jam_default), 10);
      for (let jam = 1; jam <= maxH; jam++) {
        if (usedDayJam.has(`${hari}:${jam}`)) continue;
        // Prefer subject with most remaining JP that doesn't conflict
        const candidate = assignments
          .filter((a) => a.remaining > 0 && !busyKey(hari, jam, a.teacher.id, a.teacher.orang_id))
          .sort((a, b) => b.remaining - a.remaining)[0];
        if (!candidate) continue;

        const cacheKey = `${candidate.mapel.id}:${candidate.teacher.id}`;
        let pengampuId = pengampuCache.get(cacheKey);
        if (!pengampuId) {
          const pId = ensurePengampuForSlot(
            db,
            rombel.jenjang_id,
            rombel.id,
            tahun,
            semester,
            candidate.mapel.id,
            candidate.teacher.id,
            candidate.mapel.nama_mapel
          );
          if (pId) {
            pengampuId = pId;
            pengampuCache.set(cacheKey, pId);
          }
        }
        const tw = timeByJam.get(jam) || { mulai: '06:45', selesai: '07:25' };
        insSlot.run(
          rombel.jenjang_id,
          rombel.id,
          tahun,
          semester,
          hari,
          jam,
          pengampuId ?? null,
          candidate.mapel.id,
          candidate.teacher.id,
          tw.mulai,
          tw.selesai
        );
        usedDayJam.add(`${hari}:${jam}`);
        candidate.remaining--;
      }
    }

    recalculateAndPersistJtm(db, rombel.id, tahun, semester);
  })();
}

function loadRombelPayload(
  db: Database.Database,
  rombelId: number,
  tahun: number,
  semester: SemesterKode
) {
  const rombel = db
    .prepare(
      `SELECT k.*, j.kode as jenjang_kode, j.nama as jenjang_nama, j.nama_singkat as jenjang_nama_singkat
       FROM santri_kelas k
       JOIN jenjang j ON j.id = k.jenjang_id
       WHERE k.id = ?`
    )
    .get(rombelId) as any;
  if (!rombel) return null;

  ensureJadwalSeedForRombel(db, rombel, tahun, semester);

  const profil = db
    .prepare('SELECT nama_madrasah, nomor_identitas, kurikulum_aktif FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(rombel.jenjang_id) as { nama_madrasah?: string; nomor_identitas?: string; kurikulum_aktif?: string } | undefined;

  const modelJadwal = getAssignedModelForRombel(db, rombelId, rombel.jenjang_id, tahun, semester);
  const availableModelsRaw = db
    .prepare(
      `SELECT m.*,
              (SELECT COUNT(*) FROM model_jadwal_slots s WHERE s.model_id = m.id) as slot_count,
              (SELECT COUNT(*) FROM rombel_model_jadwal rm WHERE rm.model_id = m.id AND rm.tahun = m.tahun AND rm.semester = m.semester) as assigned_rombel_count
       FROM model_jadwal m
       WHERE m.jenjang_id = ? AND m.tahun = ? AND m.semester = ? AND m.aktif = 1
       ORDER BY m.is_default DESC, m.id ASC`
    )
    .all(rombel.jenjang_id, tahun, semester) as any[];
  const availableModels = availableModelsRaw.map((m) => hydrateModelRow(m));

  const pengampuRows = db
    .prepare(
      `SELECT pr.*,
              COALESCE(u.nama, '') as guru_nama,
              u.orang_id as guru_orang_id,
              COALESCE(mp.kode_mapel, '') as mapel_kode,
              COALESCE(mp.jenis_mapel, 'WAJIB') as mapel_jenis,
              COALESCE(mp.kelompok, '') as mapel_kelompok
       FROM pengampu_rombel pr
       LEFT JOIN ustadz u ON u.id = pr.guru_id
       LEFT JOIN mata_pelajaran mp ON mp.id = pr.mapel_id
       WHERE pr.rombel_id = ? AND pr.tahun = ? AND pr.semester = ?
       ORDER BY pr.id ASC`
    )
    .all(rombelId, tahun, semester) as any[];

  const slotsRows = db
    .prepare(
      `SELECT jm.*,
              COALESCE(u.nama, '') as guru_nama,
              u.orang_id as guru_orang_id,
              COALESCE(mp.kode_mapel, '') as mapel_kode,
              COALESCE(mp.nama_mapel, pr.mapel_nama, '') as mapel_nama,
              COALESCE(mp.jenis_mapel, 'WAJIB') as mapel_jenis,
              COALESCE(mp.kelompok, '') as mapel_kelompok,
              COALESCE(mp.jam_per_minggu, 0) as mapel_target_jp
       FROM jadwal_mengajar jm
       LEFT JOIN ustadz u ON u.id = jm.guru_id
       LEFT JOIN mata_pelajaran mp ON mp.id = jm.mapel_id
       LEFT JOIN pengampu_rombel pr ON pr.id = jm.pengampu_id
       WHERE jm.rombel_id = ? AND jm.tahun = ? AND jm.semester = ? AND jm.aktif = 1
       ORDER BY jm.hari ASC, jm.jam_ke ASC`
    )
    .all(rombelId, tahun, semester) as any[];

  const mapelOptions = (
    db
      .prepare(
        `SELECT id, kode_mapel, nama_mapel, kurikulum, jenis_mapel, kelompok, kkm, jam_per_minggu, guru_id, guru_pengampu, aktif
         FROM mata_pelajaran
         WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
         ORDER BY CASE jenis_mapel WHEN 'WAJIB' THEN 1 WHEN 'PILIHAN' THEN 2 WHEN 'MULOK' THEN 3 ELSE 4 END, id ASC`
      )
      .all(rombel.jenjang_id, tahun) as any[]
  ).map((m) => ({
    ...m,
    jenis_mapel: normalizeJenisMapel(m.jenis_mapel, m.kelompok || ''),
  }));

  const guruOptions = db
    .prepare('SELECT id, nama, orang_id, jabatan FROM ustadz WHERE jenjang_id = ? AND aktif = 1 ORDER BY nama ASC')
    .all(rombel.jenjang_id) as any[];

  const otherRombelSlots = loadAllActiveSlots(db, tahun, semester, rombelId);
  const allActiveSlots = loadAllActiveSlots(db, tahun, semester);

  // Filter mapels matching rombel's kurikulum if any exist; otherwise use all unit mapels for regulasi
  const kurFilterKey = normalizeKurikulumKey(rombel.kurikulum);
  const mapelsForRegulasi = kurFilterKey
    ? mapelOptions.filter((m) => normalizeKurikulumKey(m.kurikulum) === kurFilterKey)
    : mapelOptions;
  const regulasiMapelPool = mapelsForRegulasi.length > 0 ? mapelsForRegulasi : mapelOptions;

  const regulasi = calculateRegulasiSummary(
    regulasiMapelPool,
    slotsRows.map((s) => ({ slot_tipe: normalizeSlotTipe(s.slot_tipe), mapel_id: s.mapel_id, aktif: s.aktif })),
    allActiveSlots.map((s) => ({ slot_tipe: s.slot_tipe, guru_id: s.guru_id, guru_nama: s.guru_nama, aktif: 1 })),
    modelJadwal.max_jp_guru_minggu,
    mapelOptions
  );

  const jumlahSiswa = (
    db.prepare("SELECT COUNT(*) as c FROM siswa WHERE kelas_id = ? AND status = 'AKTIF'").get(rombelId) as { c: number }
  ).c;

  const timeByJam = new Map<number, { mulai: string; selesai: string }>();
  for (const t of modelJadwal.generated_jam_times) {
    timeByJam.set(t.jam_ke, { mulai: t.mulai, selesai: t.selesai });
  }

  return {
    header: {
      rombel_id: rombel.id,
      jenjang_id: rombel.jenjang_id,
      jenjang_kode: rombel.jenjang_kode,
      jenjang_nama: rombel.jenjang_nama,
      nama_lembaga: profil?.nama_madrasah || rombel.jenjang_nama,
      npsn: profil?.nomor_identitas || '-',
      tahun,
      tahun_ajaran: `${tahun}/${tahun + 1}`,
      semester,
      tingkat: rombel.tingkat || '-',
      nama_kelas: rombel.nama_kelas || '-',
      rombel_label: formatRombelTitle(rombel.tingkat, rombel.nama_kelas),
      wali_kelas: rombel.wali_kelas || '-',
      ruangan: rombel.ruangan || '-',
      kurikulum: rombel.kurikulum || profil?.kurikulum_aktif || 'Kurikulum Merdeka',
      jurusan: rombel.jurusan || '-',
      jumlah_siswa: jumlahSiswa || Number(rombel.jumlah_putra || 0) + Number(rombel.jumlah_putri || 0),
      kapasitas: Number(rombel.kapasitas || 32),
      total_jtm: regulasi.terjadwal_jp,
      total_pengampu: pengampuRows.length,
    },
    modelJadwal,
    availableModels,
    regulasi,
    pengampu: pengampuRows.map((p) => ({
      ...p,
      mapel_jenis: normalizeJenisMapel(p.mapel_jenis, p.mapel_kelompok || ''),
      mapel_nama: p.mapel_nama || '-',
    })),
    slots: slotsRows.map((s) => {
      const tw = timeByJam.get(Number(s.jam_ke));
      return {
        ...s,
        slot_tipe: normalizeSlotTipe(s.slot_tipe),
        mapel_jenis: normalizeJenisMapel(s.mapel_jenis, s.mapel_kelompok || ''),
        jam_mulai: tw?.mulai || s.jam_mulai || '06:45',
        jam_selesai: tw?.selesai || s.jam_selesai || '07:25',
      };
    }),
    otherRombelSlots,
    mapelOptions,
    guruOptions,
  };
}

export function registerJadwalMengajarRoutes(app: express.Express) {
  ensureJadwalSchema(getDb());

  // ==================== A. MODEL JADWAL (TEMPLATE) ====================
  app.get('/api/model-jadwal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    ensureJadwalSchema(db);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    ensureDefaultModelJadwalForUnit(db, jenjangId, tahun, semester);

    const rows = db
      .prepare(
        `SELECT m.*,
                (SELECT COUNT(*) FROM model_jadwal_slots s WHERE s.model_id = m.id) as slot_count,
                (SELECT COUNT(*) FROM rombel_model_jadwal rm WHERE rm.model_id = m.id AND rm.tahun = m.tahun AND rm.semester = m.semester) as assigned_rombel_count
         FROM model_jadwal m
         WHERE m.jenjang_id = ? AND m.tahun = ? AND m.semester = ? AND m.aktif = 1
         ORDER BY m.is_default DESC, m.id ASC`
      )
      .all(jenjangId, tahun, semester) as any[];

    const rombels = db
      .prepare(
        `SELECT k.id, k.tingkat, k.nama_kelas, k.kurikulum, k.wali_kelas,
                rm.model_id as assigned_model_id
         FROM santri_kelas k
         LEFT JOIN rombel_model_jadwal rm
           ON rm.rombel_id = k.id AND rm.tahun = ? AND rm.semester = ?
         WHERE k.jenjang_id = ? AND k.tahun = ? AND k.aktif = 1
         ORDER BY k.tingkat_urutan ASC, k.nama_kelas ASC`
      )
      .all(tahun, semester, jenjangId, tahun) as any[];

    res.json({
      models: rows.map((r) => hydrateModelRow(r)),
      rombels: rombels.map((r) => ({
        ...r,
        label: formatRombelTitle(r.tingkat, r.nama_kelas),
      })),
    });
  });

  app.get('/api/model-jadwal/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;

    const slots = db
      .prepare(
        `SELECT s.*,
                COALESCE(mp.kode_mapel, '') as mapel_kode,
                COALESCE(mp.nama_mapel, '') as mapel_nama,
                COALESCE(mp.jenis_mapel, 'WAJIB') as mapel_jenis,
                COALESCE(mp.kelompok, '') as mapel_kelompok,
                COALESCE(u.nama, '') as guru_nama,
                u.orang_id as guru_orang_id
         FROM model_jadwal_slots s
         LEFT JOIN mata_pelajaran mp ON mp.id = s.mapel_id
         LEFT JOIN ustadz u ON u.id = s.guru_id
         WHERE s.model_id = ?
         ORDER BY s.hari ASC, s.jam_ke ASC`
      )
      .all(id) as any[];

    const mapelOptions = (
      db
        .prepare(
          `SELECT id, kode_mapel, nama_mapel, kurikulum, jenis_mapel, kelompok, jam_per_minggu, guru_id, guru_pengampu
           FROM mata_pelajaran
           WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
           ORDER BY CASE jenis_mapel WHEN 'WAJIB' THEN 1 WHEN 'PILIHAN' THEN 2 WHEN 'MULOK' THEN 3 ELSE 4 END, id ASC`
        )
        .all(row.jenjang_id, row.tahun) as any[]
    ).map((m) => ({
      ...m,
      jenis_mapel: normalizeJenisMapel(m.jenis_mapel, m.kelompok || ''),
    }));

    const guruOptions = db
      .prepare('SELECT id, nama, orang_id, jabatan FROM ustadz WHERE jenjang_id = ? AND aktif = 1 ORDER BY nama ASC')
      .all(row.jenjang_id) as any[];

    const rombels = db
      .prepare(
        `SELECT k.id, k.tingkat, k.nama_kelas, k.kurikulum, k.wali_kelas,
                rm.model_id as assigned_model_id
         FROM santri_kelas k
         LEFT JOIN rombel_model_jadwal rm
           ON rm.rombel_id = k.id AND rm.tahun = ? AND rm.semester = ?
         WHERE k.jenjang_id = ? AND k.tahun = ? AND k.aktif = 1
         ORDER BY k.tingkat_urutan ASC, k.nama_kelas ASC`
      )
      .all(row.tahun, row.semester, row.jenjang_id, row.tahun) as any[];

    res.json({
      model: hydrateModelRow(row, db),
      slots: slots.map((s) => ({
        ...s,
        slot_tipe: normalizeSlotTipe(s.slot_tipe),
        mapel_jenis: normalizeJenisMapel(s.mapel_jenis, s.mapel_kelompok || ''),
      })),
      mapelOptions,
      guruOptions,
      rombels: rombels.map((r) => ({ ...r, label: formatRombelTitle(r.tingkat, r.nama_kelas) })),
    });
  });

  app.post('/api/model-jadwal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const b = req.body || {};
    const namaModel = safeText(b.nama_model, 120);
    if (!namaModel) return res.status(400).json({ error: 'Nama model jadwal wajib diisi.' });

    const maxDefault = Math.max(1, Math.min(16, Math.round(Number(b.max_jam_default || 10))));
    const hariLibur = sanitizeHariLibur(b.hari_libur ?? ['MINGGU']);
    const maxPerHari = sanitizeMaxJamPerHari(b.max_jam_per_hari, maxDefault);
    for (const h of hariLibur) maxPerHari[h] = 0;
    const jeda = sanitizeJedaList(b.jeda);
    const jamMulai = safeText(b.jam_mulai_pertama || DEFAULT_JAM_MULAI, 10) || DEFAULT_JAM_MULAI;
    const durasi = Math.max(15, Math.min(120, Math.round(Number(b.durasi_jp_menit || DEFAULT_DURASI_JP_MENIT))));
    const maxJpGuru = Math.max(1, Math.min(80, Math.round(Number(b.max_jp_guru_minggu || 40))));

    const info = db
      .prepare(
        `INSERT INTO model_jadwal (
           jenjang_id, tahun, semester, nama_model, kurikulum, deskripsi,
           jam_mulai_pertama, durasi_jp_menit, max_jam_default, max_jp_guru_minggu,
           hari_libur_json, max_jam_per_hari_json, jeda_json, is_default, aktif
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        jenjangId,
        tahun,
        semester,
        namaModel,
        safeText(b.kurikulum || '', 120),
        safeText(b.deskripsi || '', 300),
        jamMulai,
        durasi,
        maxDefault,
        maxJpGuru,
        JSON.stringify(hariLibur),
        JSON.stringify(maxPerHari),
        JSON.stringify(jeda),
        b.is_default ? 1 : 0
      );
    const id = Number(info.lastInsertRowid);
    logAudit(db, actor.id, 'TAMBAH_MODEL_JADWAL', 'model_jadwal', id, `Membuat model jadwal ${namaModel}`, jenjangId);
    res.json({ id, model: hydrateModelRow(db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id), db) });
  });

  app.put('/api/model-jadwal/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const b = req.body || {};
    const namaModel = safeText(b.nama_model ?? prev.nama_model, 120);
    if (!namaModel) return res.status(400).json({ error: 'Nama model jadwal wajib diisi.' });

    const maxDefault = Math.max(1, Math.min(16, Math.round(Number(b.max_jam_default ?? prev.max_jam_default ?? 10))));
    const hariLibur = sanitizeHariLibur(b.hari_libur ?? safeParseJson(prev.hari_libur_json, ['MINGGU']));
    const maxPerHari = sanitizeMaxJamPerHari(
      b.max_jam_per_hari ?? safeParseJson(prev.max_jam_per_hari_json, {}),
      maxDefault
    );
    for (const h of hariLibur) maxPerHari[h] = 0;
    const jeda = sanitizeJedaList(b.jeda ?? safeParseJson(prev.jeda_json, []));
    const jamMulai = safeText(b.jam_mulai_pertama ?? prev.jam_mulai_pertama ?? DEFAULT_JAM_MULAI, 10) || DEFAULT_JAM_MULAI;
    const durasi = Math.max(15, Math.min(120, Math.round(Number(b.durasi_jp_menit ?? prev.durasi_jp_menit ?? DEFAULT_DURASI_JP_MENIT))));
    const maxJpGuru = Math.max(1, Math.min(80, Math.round(Number(b.max_jp_guru_minggu ?? prev.max_jp_guru_minggu ?? 40))));

    db.prepare(
      `UPDATE model_jadwal
       SET nama_model = ?, kurikulum = ?, deskripsi = ?, jam_mulai_pertama = ?, durasi_jp_menit = ?,
           max_jam_default = ?, max_jp_guru_minggu = ?, hari_libur_json = ?, max_jam_per_hari_json = ?,
           jeda_json = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      namaModel,
      safeText(b.kurikulum ?? prev.kurikulum ?? '', 120),
      safeText(b.deskripsi ?? prev.deskripsi ?? '', 300),
      jamMulai,
      durasi,
      maxDefault,
      maxJpGuru,
      JSON.stringify(hariLibur),
      JSON.stringify(maxPerHari),
      JSON.stringify(jeda),
      id
    );
    logAudit(db, actor.id, 'UBAH_MODEL_JADWAL', 'model_jadwal', id, `Memperbarui model jadwal ${namaModel}`, prev.jenjang_id);
    res.json({ ok: true, model: hydrateModelRow(db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id), db) });
  });

  app.post('/api/model-jadwal/:id/duplicate', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const namaBaru = safeText(req.body?.nama_model || `${prev.nama_model} (Salinan)`, 120);
    const targetTahun = Number(req.body?.tahun || prev.tahun);
    const targetSem = (String(req.body?.semester || prev.semester).toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL') as SemesterKode;

    let newId = 0;
    db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO model_jadwal (
             jenjang_id, tahun, semester, nama_model, kurikulum, deskripsi,
             jam_mulai_pertama, durasi_jp_menit, max_jam_default, max_jp_guru_minggu,
             hari_libur_json, max_jam_per_hari_json, jeda_json, is_default, aktif
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
        )
        .run(
          prev.jenjang_id,
          targetTahun,
          targetSem,
          namaBaru,
          prev.kurikulum,
          prev.deskripsi,
          prev.jam_mulai_pertama,
          prev.durasi_jp_menit,
          prev.max_jam_default,
          prev.max_jp_guru_minggu,
          prev.hari_libur_json,
          prev.max_jam_per_hari_json,
          prev.jeda_json
        );
      newId = Number(info.lastInsertRowid);
      const oldSlots = db.prepare('SELECT hari, jam_ke, slot_tipe, label_kegiatan, mapel_id, guru_id FROM model_jadwal_slots WHERE model_id = ?').all(id) as any[];
      const insSlot = db.prepare(
        `INSERT INTO model_jadwal_slots (model_id, hari, jam_ke, slot_tipe, label_kegiatan, mapel_id, guru_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of oldSlots) {
        insSlot.run(newId, s.hari, s.jam_ke, s.slot_tipe, s.label_kegiatan || '', s.mapel_id ?? null, s.guru_id ?? null);
      }
    })();

    logAudit(db, actor.id, 'DUPLIKASI_MODEL_JADWAL', 'model_jadwal', newId, `Menduplikasi model ${prev.nama_model} -> ${namaBaru}`, prev.jenjang_id);
    res.json({ id: newId, model: hydrateModelRow(db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(newId), db) });
  });

  app.delete('/api/model-jadwal/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    db.prepare('DELETE FROM model_jadwal WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_MODEL_JADWAL', 'model_jadwal', id, `Menghapus model jadwal ${prev.nama_model}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.put('/api/model-jadwal/:id/slots', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const slotsInput = Array.isArray(req.body?.slots) ? req.body.slots : [];
    db.transaction(() => {
      db.prepare('DELETE FROM model_jadwal_slots WHERE model_id = ?').run(id);
      const ins = db.prepare(
        `INSERT INTO model_jadwal_slots (model_id, hari, jam_ke, slot_tipe, label_kegiatan, mapel_id, guru_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of slotsInput) {
        const hari = normalizeHari(s.hari);
        const jamKe = normalizeJamKe(s.jam_ke);
        if (!hari || !jamKe) continue;
        const tipe = normalizeSlotTipe(s.slot_tipe);
        if (tipe === 'PELAJARAN') {
          const mapelId = s.mapel_id ? Number(s.mapel_id) : null;
          const guruId = s.guru_id ? Number(s.guru_id) : null;
          if (!mapelId && !guruId) continue;
          ins.run(id, hari, jamKe, tipe, '', mapelId, guruId);
        } else {
          const label = safeText(s.label_kegiatan || SLOT_TIPE_LABELS[tipe], 80);
          ins.run(id, hari, jamKe, tipe, label, null, null);
        }
      }
      db.prepare("UPDATE model_jadwal SET updated_at = datetime('now', 'localtime') WHERE id = ?").run(id);
    })();

    logAudit(db, actor.id, 'SIMPAN_SLOT_MODEL_JADWAL', 'model_jadwal_slots', id, `Menyimpan slot template model ${prev.nama_model}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/model-jadwal/:id/preview-apply', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const modelRaw = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!modelRaw) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, modelRaw.jenjang_id, res)) return;

    const model = hydrateModelRow(modelRaw, db);
    const rombelIds: number[] = Array.isArray(req.body?.rombel_ids)
      ? req.body.rombel_ids.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const mode: ApplyMode = req.body?.mode === 'OVERWRITE' ? 'OVERWRITE' : 'FILL_EMPTY';
    if (rombelIds.length === 0) return res.status(400).json({ error: 'Pilih minimal satu rombongan belajar.' });

    const targetRombels = rombelIds
      .map((rid) =>
        db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(rid) as any
      )
      .filter((r) => r && Number(r.jenjang_id) === Number(model.jenjang_id))
      .map((r) => ({ id: r.id, jenjang_id: r.jenjang_id, label: formatRombelTitle(r.tingkat, r.nama_kelas) }));

    const tplSlotsRaw = db
      .prepare(
        `SELECT s.*, COALESCE(mp.nama_mapel, '') as mapel_nama, COALESCE(u.nama, '') as guru_nama, u.orang_id as guru_orang_id
         FROM model_jadwal_slots s
         LEFT JOIN mata_pelajaran mp ON mp.id = s.mapel_id
         LEFT JOIN ustadz u ON u.id = s.guru_id
         WHERE s.model_id = ?
         ORDER BY s.hari ASC, s.jam_ke ASC`
      )
      .all(id) as any[];

    const templateSlots: ScheduleSlotInput[] = tplSlotsRaw.map((s) => ({
      hari: s.hari as HariKode,
      jam_ke: Number(s.jam_ke),
      slot_tipe: normalizeSlotTipe(s.slot_tipe),
      label_kegiatan: s.label_kegiatan || '',
      mapel_id: s.mapel_id ?? null,
      guru_id: s.guru_id ?? null,
      guru_orang_id: s.guru_orang_id ?? null,
      guru_nama: s.guru_nama || '',
      mapel_nama: s.mapel_nama || '',
    }));

    const existingAll = loadAllActiveSlots(db, model.tahun, model.semester as SemesterKode);
    const preview = previewTemplateApply(templateSlots, targetRombels, existingAll, mode, {
      hari_libur: model.hari_libur,
      max_jam_per_hari: model.max_jam_per_hari,
      max_jp_guru_minggu: model.max_jp_guru_minggu,
    });

    res.json({ mode, model_nama: model.nama_model, ...preview });
  });

  app.post('/api/model-jadwal/:id/apply', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const modelRaw = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!modelRaw) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, modelRaw.jenjang_id, res)) return;

    const model = hydrateModelRow(modelRaw, db);
    const rombelIds: number[] = Array.isArray(req.body?.rombel_ids)
      ? req.body.rombel_ids.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const mode: ApplyMode = req.body?.mode === 'OVERWRITE' ? 'OVERWRITE' : 'FILL_EMPTY';
    const skipConflicts = Boolean(req.body?.skip_conflicts);

    if (rombelIds.length === 0) return res.status(400).json({ error: 'Pilih minimal satu rombongan belajar.' });

    const targetRombels = rombelIds
      .map((rid) =>
        db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(rid) as any
      )
      .filter((r) => r && Number(r.jenjang_id) === Number(model.jenjang_id))
      .map((r) => ({ id: r.id, jenjang_id: r.jenjang_id, label: formatRombelTitle(r.tingkat, r.nama_kelas) }));

    if (targetRombels.length === 0) {
      return res.status(400).json({ error: 'Tidak ada rombel valid di unit ini.' });
    }

    const tplSlotsRaw = db
      .prepare(
        `SELECT s.*, COALESCE(mp.nama_mapel, '') as mapel_nama, COALESCE(u.nama, '') as guru_nama, u.orang_id as guru_orang_id
         FROM model_jadwal_slots s
         LEFT JOIN mata_pelajaran mp ON mp.id = s.mapel_id
         LEFT JOIN ustadz u ON u.id = s.guru_id
         WHERE s.model_id = ?
         ORDER BY s.hari ASC, s.jam_ke ASC`
      )
      .all(id) as any[];

    const templateSlots: ScheduleSlotInput[] = tplSlotsRaw.map((s) => ({
      hari: s.hari as HariKode,
      jam_ke: Number(s.jam_ke),
      slot_tipe: normalizeSlotTipe(s.slot_tipe),
      label_kegiatan: s.label_kegiatan || '',
      mapel_id: s.mapel_id ?? null,
      guru_id: s.guru_id ?? null,
      guru_orang_id: s.guru_orang_id ?? null,
      guru_nama: s.guru_nama || '',
      mapel_nama: s.mapel_nama || '',
    }));

    const existingAll = loadAllActiveSlots(db, model.tahun, model.semester as SemesterKode);
    const preview = previewTemplateApply(templateSlots, targetRombels, existingAll, mode, {
      hari_libur: model.hari_libur,
      max_jam_per_hari: model.max_jam_per_hari,
      max_jp_guru_minggu: model.max_jp_guru_minggu,
    });

    if (preview.totalConflicts > 0 && !skipConflicts) {
      return res.status(409).json({
        error: `Ditemukan ${preview.totalConflicts} konflik jadwal guru. Centang "Lewati slot bentrok" atau perbaiki template terlebih dahulu.`,
        ...preview,
      });
    }

    const timeByJam = new Map<number, { mulai: string; selesai: string }>();
    for (const t of model.generated_jam_times) {
      timeByJam.set(t.jam_ke, { mulai: t.mulai, selesai: t.selesai });
    }

    let appliedTotal = 0;
    db.transaction(() => {
      const linkStmt = db.prepare(
        `INSERT INTO rombel_model_jadwal (rombel_id, tahun, semester, model_id, assigned_at)
         VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
         ON CONFLICT(rombel_id, tahun, semester) DO UPDATE SET model_id = excluded.model_id, assigned_at = datetime('now', 'localtime')`
      );
      const upsertSlot = db.prepare(
        `INSERT INTO jadwal_mengajar (
           jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan,
           pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 1, datetime('now', 'localtime'))
         ON CONFLICT(rombel_id, tahun, semester, hari, jam_ke) DO UPDATE SET
           slot_tipe = excluded.slot_tipe,
           label_kegiatan = excluded.label_kegiatan,
           pengampu_id = excluded.pengampu_id,
           mapel_id = excluded.mapel_id,
           guru_id = excluded.guru_id,
           jam_mulai = excluded.jam_mulai,
           jam_selesai = excluded.jam_selesai,
           aktif = 1,
           updated_at = datetime('now', 'localtime')`
      );

      for (const rPrev of preview.rombelPreviews) {
        const rombelId = rPrev.rombel_id;
        linkStmt.run(rombelId, model.tahun, model.semester, id);

        if (templateSlots.length > 0 && mode === 'OVERWRITE') {
          db.prepare('DELETE FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ?').run(
            rombelId,
            model.tahun,
            model.semester
          );
        }

        const existingKeys = new Set<string>(
          (
            db
              .prepare('SELECT hari, jam_ke FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ? AND aktif = 1')
              .all(rombelId, model.tahun, model.semester) as Array<{ hari: string; jam_ke: number }>
          ).map((e) => `${e.hari}:${e.jam_ke}`)
        );
        const conflictKeys = new Set(rPrev.conflicts.map((c) => `${c.hari}:${c.jam_ke}`));

        for (const ts of templateSlots) {
          if (model.hari_libur.includes(ts.hari)) continue;
          const maxH = model.max_jam_per_hari[ts.hari] ?? model.max_jam_default;
          if (ts.jam_ke > maxH || maxH <= 0) continue;
          const key = `${ts.hari}:${ts.jam_ke}`;
          if (mode === 'FILL_EMPTY' && existingKeys.has(key)) continue;
          if (conflictKeys.has(key)) continue;

          const tw = timeByJam.get(ts.jam_ke) || { mulai: '06:45', selesai: '07:25' };
          const tipe = normalizeSlotTipe(ts.slot_tipe);
          let pengampuId: number | null = null;
          if (tipe === 'PELAJARAN' && ts.guru_id) {
            pengampuId = ensurePengampuForSlot(
              db,
              model.jenjang_id,
              rombelId,
              model.tahun,
              model.semester as SemesterKode,
              ts.mapel_id ?? null,
              Number(ts.guru_id),
              ts.mapel_nama || ''
            );
          }
          upsertSlot.run(
            model.jenjang_id,
            rombelId,
            model.tahun,
            model.semester,
            ts.hari,
            ts.jam_ke,
            tipe,
            tipe === 'PELAJARAN' ? '' : ts.label_kegiatan || SLOT_TIPE_LABELS[tipe],
            pengampuId,
            tipe === 'PELAJARAN' ? (ts.mapel_id ?? null) : null,
            tipe === 'PELAJARAN' ? (ts.guru_id ?? null) : null,
            tw.mulai,
            tw.selesai
          );
          appliedTotal++;
        }

        recalculateAndPersistJtm(db, rombelId, model.tahun, model.semester as SemesterKode);
      }
    })();

    logAudit(
      db,
      actor.id,
      'TERAPKAN_MODEL_JADWAL',
      'model_jadwal',
      id,
      `Menerapkan model ${model.nama_model} ke ${targetRombels.length} rombel (${appliedTotal} slot, mode ${mode})`,
      model.jenjang_id
    );
    res.json({ ok: true, appliedTotal, rombelCount: targetRombels.length, ...preview });
  });

  // Export Model Jadwal Excel
  app.get('/api/model-jadwal/:id/export/excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const modelRaw = db.prepare('SELECT * FROM model_jadwal WHERE id = ?').get(id) as any;
    if (!modelRaw) return res.status(404).json({ error: 'Model jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, modelRaw.jenjang_id, res)) return;
    const model = hydrateModelRow(modelRaw, db);
    const slots = db
      .prepare(
        `SELECT s.*, COALESCE(mp.nama_mapel, '') as mapel_nama, COALESCE(u.nama, '') as guru_nama
         FROM model_jadwal_slots s
         LEFT JOIN mata_pelajaran mp ON mp.id = s.mapel_id
         LEFT JOIN ustadz u ON u.id = s.guru_id
         WHERE s.model_id = ?`
      )
      .all(id) as any[];
    const slotMap = new Map<string, any>();
    for (const s of slots) slotMap.set(`${s.hari}:${s.jam_ke}`, s);

    const activeDays = HARI_ORDER.filter((h) => !model.hari_libur.includes(h));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Model Jadwal');
    ws.addRow([`Template Model Jadwal: ${model.nama_model}`]);
    ws.addRow([`Tahun ${model.tahun}/${model.tahun + 1} (${model.semester}) | Masuk: ${model.jam_mulai_pertama} | ${model.durasi_jp_menit} menit/JP`]);
    ws.addRow([]);
    const hdr = ws.addRow(['JAM / WAKTU', ...activeDays.map((h) => HARI_LABELS[h])]);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    });
    for (const jt of model.generated_jam_times) {
      const cells: (string | number)[] = [`Jam ${jt.jam_ke}\n${jt.mulai}–${jt.selesai}`];
      for (const h of activeDays) {
        if (jt.jam_ke > (model.max_jam_per_hari[h] ?? model.max_jam_default)) {
          cells.push('—');
          continue;
        }
        const s = slotMap.get(`${h}:${jt.jam_ke}`);
        if (!s) cells.push('');
        else if (s.slot_tipe !== 'PELAJARAN') cells.push(safeExcelCell(s.label_kegiatan || SLOT_TIPE_LABELS[s.slot_tipe as SlotTipe]));
        else cells.push(safeExcelCell(`${s.mapel_nama || '-'}\n${s.guru_nama || '-'}`));
      }
      ws.addRow(cells);
    }
    ws.columns.forEach((c, i) => {
      c.width = i === 0 ? 18 : 24;
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Model_Jadwal_${safeFilenameToken(model.nama_model)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // ==================== B. JADWAL MENGAJAR PER ROMBEL ====================
  app.get('/api/rombel/:rombelId/jadwal-mengajar', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const payload = loadRombelPayload(db, rombelId, tahun, semester);
    if (!payload) return res.status(404).json({ error: 'Rombongan belajar tidak ditemukan.' });
    if (!assertRecordJenjang(actor, payload.header.jenjang_id, res)) return;
    res.json(payload);
  });

  // Single cell upsert from EMIS matrix modal
  app.put('/api/rombel/:rombelId/jadwal-mengajar/slot', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const rombel = db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(rombelId) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombongan belajar tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const b = req.body || {};
    const hari = normalizeHari(b.hari);
    const jamKe = normalizeJamKe(b.jam_ke);
    if (!hari || !jamKe) return res.status(400).json({ error: 'Hari atau jam ke tidak valid.' });

    const tipe = normalizeSlotTipe(b.slot_tipe);
    const model = getAssignedModelForRombel(db, rombelId, rombel.jenjang_id, tahun, semester);
    const tw = model.generated_jam_times.find((t) => t.jam_ke === jamKe) || { mulai: '06:45', selesai: '07:25' };

    if (tipe === 'PELAJARAN') {
      const mapelId = b.mapel_id ? Number(b.mapel_id) : null;
      const guruId = b.guru_id ? Number(b.guru_id) : null;
      if (!mapelId && !guruId) {
        db.prepare('DELETE FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ? AND hari = ? AND jam_ke = ?').run(
          rombelId, tahun, semester, hari, jamKe
        );
        recalculateAndPersistJtm(db, rombelId, tahun, semester);
        return res.json(loadRombelPayload(db, rombelId, tahun, semester));
      }
      if (guruId) {
        const guru = db.prepare('SELECT id, nama, orang_id FROM ustadz WHERE id = ?').get(guruId) as any;
        const mapel = mapelId ? (db.prepare('SELECT id, nama_mapel FROM mata_pelajaran WHERE id = ?').get(mapelId) as any) : null;
        const otherSlots = loadAllActiveSlots(db, tahun, semester, rombelId);
        const conflicts = detectScheduleConflicts(
          [
            {
              hari,
              jam_ke: jamKe,
              slot_tipe: 'PELAJARAN',
              guru_id: guruId,
              guru_orang_id: guru?.orang_id ?? null,
              guru_nama: guru?.nama || '',
              mapel_nama: mapel?.nama_mapel || '',
            },
          ],
          otherSlots,
          rombelId,
          rombel.jenjang_id
        );
        if (conflicts.length > 0) {
          return res.status(409).json({ error: conflicts[0].message, conflicts });
        }
      }

      db.transaction(() => {
        const pengampuId = guruId
          ? ensurePengampuForSlot(db, rombel.jenjang_id, rombelId, tahun, semester, mapelId, guruId)
          : null;
        db.prepare(
          `INSERT INTO jadwal_mengajar (
             jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan,
             pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'PELAJARAN', '', ?, ?, ?, ?, ?, ?, 1, datetime('now', 'localtime'))
           ON CONFLICT(rombel_id, tahun, semester, hari, jam_ke) DO UPDATE SET
             slot_tipe = 'PELAJARAN',
             label_kegiatan = '',
             pengampu_id = excluded.pengampu_id,
             mapel_id = excluded.mapel_id,
             guru_id = excluded.guru_id,
             jam_mulai = excluded.jam_mulai,
             jam_selesai = excluded.jam_selesai,
             catatan = excluded.catatan,
             aktif = 1,
             updated_at = datetime('now', 'localtime')`
        ).run(
          rombel.jenjang_id,
          rombelId,
          tahun,
          semester,
          hari,
          jamKe,
          pengampuId,
          mapelId,
          guruId,
          tw.mulai,
          tw.selesai,
          safeText(b.catatan || '', 200)
        );
        recalculateAndPersistJtm(db, rombelId, tahun, semester);
      })();
    } else {
      const label = safeText(b.label_kegiatan || SLOT_TIPE_LABELS[tipe], 80);
      db.transaction(() => {
        db.prepare(
          `INSERT INTO jadwal_mengajar (
             jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan,
             pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, 1, datetime('now', 'localtime'))
           ON CONFLICT(rombel_id, tahun, semester, hari, jam_ke) DO UPDATE SET
             slot_tipe = excluded.slot_tipe,
             label_kegiatan = excluded.label_kegiatan,
             pengampu_id = NULL,
             mapel_id = NULL,
             guru_id = NULL,
             jam_mulai = excluded.jam_mulai,
             jam_selesai = excluded.jam_selesai,
             catatan = excluded.catatan,
             aktif = 1,
             updated_at = datetime('now', 'localtime')`
        ).run(
          rombel.jenjang_id,
          rombelId,
          tahun,
          semester,
          hari,
          jamKe,
          tipe,
          label,
          tw.mulai,
          tw.selesai,
          safeText(b.catatan || '', 200)
        );
        recalculateAndPersistJtm(db, rombelId, tahun, semester);
      })();
    }

    logAudit(db, actor.id, 'SIMPAN_SLOT_JADWAL', 'jadwal_mengajar', rombelId, `Update ${hari} Jam ke-${jamKe} (${tipe})`, rombel.jenjang_id);
    res.json(loadRombelPayload(db, rombelId, tahun, semester));
  });

  app.post('/api/rombel/:rombelId/jadwal-mengajar/pengampu', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const rombel = db.prepare('SELECT id, jenjang_id FROM santri_kelas WHERE id = ?').get(rombelId) as { id: number; jenjang_id: number } | undefined;
    if (!rombel) return res.status(404).json({ error: 'Rombongan belajar tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const b = req.body || {};
    const guruId = Number(b.guru_id);
    const mapelId = b.mapel_id ? Number(b.mapel_id) : null;
    if (!guruId || !Number.isInteger(guruId)) {
      return res.status(400).json({ error: 'Guru wajib dipilih.' });
    }
    const guruRow = db.prepare('SELECT id, nama FROM ustadz WHERE id = ?').get(guruId) as { id: number; nama: string } | undefined;
    if (!guruRow) return res.status(400).json({ error: 'Data guru tidak ditemukan.' });

    let mapelNama = safeText(b.mapel_nama || '', 160);
    if (mapelId) {
      const mp = db.prepare('SELECT id, nama_mapel FROM mata_pelajaran WHERE id = ?').get(mapelId) as { id: number; nama_mapel: string } | undefined;
      if (mp) mapelNama = mp.nama_mapel;
    }
    if (!mapelNama) return res.status(400).json({ error: 'Mata pelajaran wajib dipilih.' });

    const existing = db
      .prepare('SELECT id, guru_id, mapel_id, mapel_nama FROM pengampu_rombel WHERE rombel_id = ? AND tahun = ? AND semester = ?')
      .all(rombelId, tahun, semester) as any[];
    const dup = validatePengampuDuplicate(existing, { guru_id: guruId, mapel_id: mapelId, mapel_nama: mapelNama });
    if (dup.duplicate) return res.status(409).json({ error: dup.message });

    const info = db
      .prepare(
        `INSERT INTO pengampu_rombel (jenjang_id, rombel_id, tahun, semester, mapel_id, mapel_nama, guru_id, jenis_guru, penempatan, tipe, jtm_rombel)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        rombel.jenjang_id,
        rombelId,
        tahun,
        semester,
        mapelId,
        mapelNama,
        guruId,
        normalizeJenisGuru(b.jenis_guru),
        normalizePenempatan(b.penempatan),
        normalizeTipeGuru(b.tipe)
      );

    recalculateAndPersistJtm(db, rombelId, tahun, semester);
    logAudit(db, actor.id, 'TAMBAH_PENGAMPU_ROMBEL', 'pengampu_rombel', Number(info.lastInsertRowid), `Menambah ${guruRow.nama} (${mapelNama})`, rombel.jenjang_id);
    res.json(loadRombelPayload(db, rombelId, tahun, semester));
  });

  app.delete('/api/rombel/:rombelId/jadwal-mengajar/pengampu/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const id = Number(req.params.id);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const prev = db.prepare('SELECT id, jenjang_id FROM pengampu_rombel WHERE id = ? AND rombel_id = ?').get(id, rombelId) as any;
    if (!prev) return res.status(404).json({ error: 'Data guru pengampu tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    db.prepare('DELETE FROM pengampu_rombel WHERE id = ?').run(id);
    recalculateAndPersistJtm(db, rombelId, tahun, semester);
    logAudit(db, actor.id, 'HAPUS_PENGAMPU_ROMBEL', 'pengampu_rombel', id, `Menghapus pengampu ID ${id}`, prev.jenjang_id);
    res.json(loadRombelPayload(db, rombelId, tahun, semester));
  });

  app.post('/api/rombel/:rombelId/jadwal-mengajar/check-conflict', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const rombel = db.prepare('SELECT id, jenjang_id FROM santri_kelas WHERE id = ?').get(rombelId) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const otherSlots = loadAllActiveSlots(db, tahun, semester, rombelId);
    const rawSlots = Array.isArray(req.body?.slots) ? req.body.slots : [];
    const guruCache = new Map<number, any>();
    const mapelCache = new Map<number, any>();

    const candidates: ScheduleSlotInput[] = [];
    for (const s of rawSlots) {
      const hari = normalizeHari(s.hari);
      const jamKe = normalizeJamKe(s.jam_ke);
      if (!hari || !jamKe) continue;
      const tipe = normalizeSlotTipe(s.slot_tipe);
      if (tipe !== 'PELAJARAN' || !s.guru_id) continue;
      const gid = Number(s.guru_id);
      if (!guruCache.has(gid)) guruCache.set(gid, db.prepare('SELECT id, nama, orang_id FROM ustadz WHERE id = ?').get(gid));
      const mid = s.mapel_id ? Number(s.mapel_id) : null;
      if (mid && !mapelCache.has(mid)) mapelCache.set(mid, db.prepare('SELECT id, nama_mapel FROM mata_pelajaran WHERE id = ?').get(mid));
      const g = guruCache.get(gid);
      const m = mid ? mapelCache.get(mid) : null;
      candidates.push({
        hari,
        jam_ke: jamKe,
        slot_tipe: tipe,
        guru_id: gid,
        guru_orang_id: g?.orang_id ?? null,
        guru_nama: g?.nama || '',
        mapel_nama: m?.nama_mapel || '',
      });
    }

    const conflicts = detectScheduleConflicts(candidates, otherSlots, rombelId, rombel.jenjang_id);
    res.json({ conflicts });
  });

  app.put('/api/rombel/:rombelId/jadwal-mengajar/slots', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const rombel = db.prepare('SELECT id, jenjang_id FROM santri_kelas WHERE id = ?').get(rombelId) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombongan belajar tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const hariFilter = req.body?.hari ? normalizeHari(req.body.hari) : null;
    const rawSlots = Array.isArray(req.body?.slots) ? req.body.slots : [];
    const model = getAssignedModelForRombel(db, rombelId, rombel.jenjang_id, tahun, semester);
    const timeByJam = new Map<number, { mulai: string; selesai: string }>();
    for (const t of model.generated_jam_times) timeByJam.set(t.jam_ke, { mulai: t.mulai, selesai: t.selesai });

    const candidates: ScheduleSlotInput[] = [];
    for (const s of rawSlots) {
      const hari = normalizeHari(s.hari || hariFilter);
      const jamKe = normalizeJamKe(s.jam_ke);
      if (!hari || !jamKe) continue;
      const tipe = normalizeSlotTipe(s.slot_tipe);
      if (tipe === 'PELAJARAN') {
        const gid = s.guru_id ? Number(s.guru_id) : null;
        const mid = s.mapel_id ? Number(s.mapel_id) : null;
        if (!gid && !mid) continue;
        const g = gid ? (db.prepare('SELECT id, nama, orang_id FROM ustadz WHERE id = ?').get(gid) as any) : null;
        const m = mid ? (db.prepare('SELECT id, nama_mapel FROM mata_pelajaran WHERE id = ?').get(mid) as any) : null;
        candidates.push({
          hari,
          jam_ke: jamKe,
          slot_tipe: 'PELAJARAN',
          mapel_id: mid,
          guru_id: gid,
          guru_orang_id: g?.orang_id ?? null,
          guru_nama: g?.nama || '',
          mapel_nama: m?.nama_mapel || '',
          catatan: safeText(s.catatan || '', 200),
        });
      } else {
        candidates.push({
          hari,
          jam_ke: jamKe,
          slot_tipe: tipe,
          label_kegiatan: safeText(s.label_kegiatan || SLOT_TIPE_LABELS[tipe], 80),
          mapel_id: null,
          guru_id: null,
        });
      }
    }

    const otherSlots = loadAllActiveSlots(db, tahun, semester, rombelId);
    const conflicts = detectScheduleConflicts(candidates, otherSlots, rombelId, rombel.jenjang_id);
    if (conflicts.length > 0) {
      return res.status(409).json({ error: conflicts[0].message, conflicts });
    }

    db.transaction(() => {
      if (hariFilter) {
        db.prepare('DELETE FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ? AND hari = ?').run(
          rombelId, tahun, semester, hariFilter
        );
      } else {
        db.prepare('DELETE FROM jadwal_mengajar WHERE rombel_id = ? AND tahun = ? AND semester = ?').run(
          rombelId, tahun, semester
        );
      }
      const ins = db.prepare(
        `INSERT INTO jadwal_mengajar (
           jenjang_id, rombel_id, tahun, semester, hari, jam_ke, slot_tipe, label_kegiatan,
           pengampu_id, mapel_id, guru_id, jam_mulai, jam_selesai, catatan, aktif
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      );
      for (const c of candidates) {
        const tw = timeByJam.get(c.jam_ke) || { mulai: '06:45', selesai: '07:25' };
        const pengampuId =
          c.slot_tipe === 'PELAJARAN' && c.guru_id
            ? ensurePengampuForSlot(db, rombel.jenjang_id, rombelId, tahun, semester, c.mapel_id ?? null, Number(c.guru_id))
            : null;
        ins.run(
          rombel.jenjang_id,
          rombelId,
          tahun,
          semester,
          c.hari,
          c.jam_ke,
          c.slot_tipe || 'PELAJARAN',
          c.slot_tipe === 'PELAJARAN' ? '' : c.label_kegiatan || '',
          pengampuId,
          c.mapel_id ?? null,
          c.guru_id ?? null,
          tw.mulai,
          tw.selesai,
          c.catatan || ''
        );
      }
      recalculateAndPersistJtm(db, rombelId, tahun, semester);
    })();

    logAudit(db, actor.id, 'SIMPAN_JADWAL_MENGAJAR', 'jadwal_mengajar', rombelId, `Menyimpan ${candidates.length} slot`, rombel.jenjang_id);
    res.json(loadRombelPayload(db, rombelId, tahun, semester));
  });

  app.delete('/api/rombel/:rombelId/jadwal-mengajar/slots/:slotId', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_JADWAL_ROLES, res)) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const slotId = Number(req.params.slotId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const prev = db.prepare('SELECT id, jenjang_id FROM jadwal_mengajar WHERE id = ? AND rombel_id = ?').get(slotId, rombelId) as any;
    if (!prev) return res.status(404).json({ error: 'Slot jadwal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM jadwal_mengajar WHERE id = ?').run(slotId);
    recalculateAndPersistJtm(db, rombelId, tahun, semester);
    res.json(loadRombelPayload(db, rombelId, tahun, semester));
  });

  // ==================== C. EXPORT EXCEL / CSV / PDF ====================
  app.get('/api/rombel/:rombelId/jadwal-mengajar/export/excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const payload = loadRombelPayload(db, rombelId, tahun, semester);
    if (!payload) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, payload.header.jenjang_id, res)) return;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Matriks Jadwal');
    ws.addRow([`Jadwal Kelas ${payload.header.rombel_label} — ${payload.header.nama_lembaga}`]);
    ws.addRow([`Model: ${payload.modelJadwal.nama_model} | Masuk: ${payload.modelJadwal.jam_mulai_pertama} (${payload.modelJadwal.durasi_jp_menit} mnt/JP) | Kurikulum: ${payload.header.kurikulum}`]);
    ws.addRow([`Kesesuaian Regulasi: Target ${payload.regulasi.target_jp} JP · Terjadwal ${payload.regulasi.terjadwal_jp} JP · Kurang ${payload.regulasi.kurang_jp} JP (${payload.regulasi.percent}%)`]);
    ws.addRow([]);

    const activeDays = HARI_ORDER.filter((h) => !payload.modelJadwal.hari_libur.includes(h));
    const hdr = ws.addRow(['JAM / WAKTU', ...activeDays.map((h) => HARI_LABELS[h])]);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    });

    const slotMap = new Map<string, any>();
    for (const s of payload.slots) slotMap.set(`${s.hari}:${s.jam_ke}`, s);

    for (const jt of payload.modelJadwal.generated_jam_times) {
      const rowCells: (string | number)[] = [`Jam ${jt.jam_ke} (${jt.mulai}–${jt.selesai})`];
      for (const h of activeDays) {
        if (jt.jam_ke > (payload.modelJadwal.max_jam_per_hari[h] ?? payload.modelJadwal.max_jam_default)) {
          rowCells.push('—');
          continue;
        }
        const s = slotMap.get(`${h}:${jt.jam_ke}`);
        if (!s) rowCells.push('');
        else if (s.slot_tipe !== 'PELAJARAN') rowCells.push(safeExcelCell(s.label_kegiatan || SLOT_TIPE_LABELS[s.slot_tipe as SlotTipe]));
        else rowCells.push(safeExcelCell(`${s.mapel_nama}\n[${JENIS_MAPEL_LABELS[s.mapel_jenis as keyof typeof JENIS_MAPEL_LABELS] || 'Wajib'}] ${s.guru_nama || '-'}`));
      }
      ws.addRow(rowCells);
    }
    ws.columns.forEach((c, i) => {
      c.width = i === 0 ? 22 : 26;
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Jadwal_${safeFilenameToken(payload.header.nama_kelas)}_${tahun}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  app.get('/api/rombel/:rombelId/jadwal-mengajar/export/csv', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const payload = loadRombelPayload(db, rombelId, tahun, semester);
    if (!payload) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, payload.header.jenjang_id, res)) return;

    const lines = ['Hari,Jam Ke,Mulai,Selesai,Tipe,Mata Pelajaran / Kegiatan,Jenis,Guru Pengampu'];
    for (const s of payload.slots) {
      lines.push(
        [
          sanitizeCsvField(HARI_LABELS[s.hari as HariKode] || s.hari),
          sanitizeCsvField(s.jam_ke),
          sanitizeCsvField(s.jam_mulai),
          sanitizeCsvField(s.jam_selesai),
          sanitizeCsvField(SLOT_TIPE_LABELS[s.slot_tipe as SlotTipe] || s.slot_tipe),
          sanitizeCsvField(s.slot_tipe === 'PELAJARAN' ? s.mapel_nama : s.label_kegiatan),
          sanitizeCsvField(s.slot_tipe === 'PELAJARAN' ? s.mapel_jenis : '-'),
          sanitizeCsvField(s.slot_tipe === 'PELAJARAN' ? s.guru_nama : '-'),
        ].join(',')
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Jadwal_${safeFilenameToken(payload.header.nama_kelas)}_${tahun}.csv"`);
    res.send(`\uFEFF${lines.join('\n')}`);
  });

  app.get('/api/rombel/:rombelId/jadwal-mengajar/export/pdf', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rombelId = Number(req.params.rombelId);
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req);
    const payload = loadRombelPayload(db, rombelId, tahun, semester);
    if (!payload) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, payload.header.jenjang_id, res)) return;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Jadwal_${safeFilenameToken(payload.header.nama_kelas)}_${tahun}.pdf"`);

    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
    doc.pipe(res);

    doc.fontSize(14).font('Helvetica-Bold').text(`Jadwal Kelas ${payload.header.rombel_label}`);
    doc.fontSize(9).font('Helvetica').fillColor('#475569').text(
      `${payload.header.nama_lembaga} · Tahun Ajaran ${payload.header.tahun_ajaran} (${payload.header.semester}) · Model: ${payload.modelJadwal.nama_model} · Masuk: ${payload.modelJadwal.jam_mulai_pertama} (${payload.modelJadwal.durasi_jp_menit} mnt/JP)`
    );
    doc.fontSize(9).text(
      `Kesesuaian Regulasi: Target ${payload.regulasi.target_jp} JP · Terjadwal ${payload.regulasi.terjadwal_jp} JP · Kurang ${payload.regulasi.kurang_jp} JP (${payload.regulasi.percent}% - ${payload.regulasi.status === 'LENGKAP' ? 'Lengkap' : 'Belum Lengkap'})`
    );
    doc.moveDown(0.8);

    const activeDays = HARI_ORDER.filter((h) => !payload.modelJadwal.hari_libur.includes(h));
    const usableW = doc.page.width - 60;
    const jamColW = 72;
    const dayW = (usableW - jamColW) / Math.max(1, activeDays.length);
    const slotMap = new Map<string, any>();
    for (const s of payload.slots) slotMap.set(`${s.hari}:${s.jam_ke}`, s);

    let y = doc.y;
    const hdrH = 22;
    doc.rect(30, y, jamColW, hdrH).fill('#0f766e');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8).text('JAM', 34, y + 7, { width: jamColW - 8, align: 'center' });
    activeDays.forEach((h, i) => {
      const x = 30 + jamColW + i * dayW;
      doc.rect(x, y, dayW, hdrH).fill('#0f766e');
      doc.fillColor('#ffffff').text(HARI_LABELS[h].toUpperCase(), x + 3, y + 7, { width: dayW - 6, align: 'center' });
    });
    y += hdrH;

    const rowH = 38;
    for (const jt of payload.modelJadwal.generated_jam_times) {
      if (y + rowH > doc.page.height - 30) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 30 });
        y = 30;
      }
      doc.rect(30, y, jamColW, rowH).stroke('#cbd5e1');
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5).text(`Jam ${jt.jam_ke}`, 34, y + 10, { width: jamColW - 8, align: 'center' });
      doc.font('Helvetica').fillColor('#64748b').fontSize(6.5).text(`${jt.mulai}–${jt.selesai}`, 34, y + 21, { width: jamColW - 8, align: 'center' });

      activeDays.forEach((h, i) => {
        const x = 30 + jamColW + i * dayW;
        doc.rect(x, y, dayW, rowH).stroke('#cbd5e1');
        if (jt.jam_ke > (payload.modelJadwal.max_jam_per_hari[h] ?? payload.modelJadwal.max_jam_default)) {
          doc.fillColor('#94a3b8').fontSize(7).text('—', x + 3, y + 15, { width: dayW - 6, align: 'center' });
          return;
        }
        const s = slotMap.get(`${h}:${jt.jam_ke}`);
        if (!s) return;
        if (s.slot_tipe !== 'PELAJARAN') {
          doc.fillColor('#0369a1').font('Helvetica-Bold').fontSize(7).text(s.label_kegiatan || SLOT_TIPE_LABELS[s.slot_tipe as SlotTipe], x + 4, y + 14, { width: dayW - 8, align: 'center' });
        } else {
          doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7).text(String(s.mapel_nama || '-'), x + 4, y + 6, { width: dayW - 8, height: 18, ellipsis: true });
          doc.fillColor('#475569').font('Helvetica').fontSize(6.2).text(String(s.guru_nama || '-'), x + 4, y + 24, { width: dayW - 8, height: 11, ellipsis: true });
        }
      });
      y += rowH;
    }

    doc.end();
  });
}
