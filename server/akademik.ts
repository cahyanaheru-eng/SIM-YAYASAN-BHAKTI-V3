import type express from 'express';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import {
  getDb,
  getTahunFromReq,
  logAudit,
  syncKelasStudentCounts,
  upsertCentralPersonForUnit,
} from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
  type UserRole,
} from './auth.ts';
import {
  ensureAlfiyahKelasForWst,
  formatServerRombelLabel,
  registerSantriMutakharrijin,
} from './yayasanSync.ts';
import { registerDaftarNilaiHarianRoutes } from './daftarNilaiHarian.ts';

export type SemesterKode = 'GANJIL' | 'GENAP';

export type AksiAkademik =
  | 'LANJUT_SEMESTER'
  | 'NAIK_KELAS'
  | 'TINGGAL_KELAS'
  | 'LULUS'
  | 'PINDAH'
  | 'KELUAR';

const WRITE_AKADEMIK_ROLES: UserRole[] = [
  'SUPER_ADMIN_YAYASAN',
  'ADMIN',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
];

const VALID_SEMESTERS = new Set<SemesterKode>(['GANJIL', 'GENAP']);
const VALID_AKSI = new Set<AksiAkademik>([
  'LANJUT_SEMESTER',
  'NAIK_KELAS',
  'TINGGAL_KELAS',
  'LULUS',
  'PINDAH',
  'KELUAR',
]);

function safeText(v: unknown, maxLen = 250): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function sanitizeExcelCell(v: unknown): string | number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function safeFilenameToken(raw: string): string {
  return String(raw || 'UNIT')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40) || 'UNIT';
}

export function normalizeSemester(raw: unknown, fallback: SemesterKode = 'GANJIL'): SemesterKode {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'GENAP' || s === '2' || s === 'SMT2' || s === 'II') return 'GENAP';
  if (s === 'GANJIL' || s === '1' || s === 'SMT1' || s === 'I') return 'GANJIL';
  return fallback;
}

export function getActiveSemesterForYear(db: Database.Database, tahun: number): SemesterKode {
  try {
    const row = db
      .prepare('SELECT semester FROM semester_akademik WHERE tahun = ? AND is_aktif = 1 LIMIT 1')
      .get(tahun) as { semester: string } | undefined;
    if (row?.semester && VALID_SEMESTERS.has(row.semester as SemesterKode)) {
      return row.semester as SemesterKode;
    }
  } catch {
    // ignore if table not yet initialized
  }
  return 'GANJIL';
}

export function getSemesterFromReq(
  req: { query?: any; headers?: any; body?: any },
  db?: Database.Database,
  tahunOverride?: number
): SemesterKode {
  const raw = req?.query?.semester ?? req?.headers?.['x-semester'] ?? req?.body?.semester;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    return normalizeSemester(raw, 'GANJIL');
  }
  const d = db || getDb();
  const tahun = tahunOverride ?? getTahunFromReq(req);
  return getActiveSemesterForYear(d, tahun);
}

function inferTingkatOrderAndFinal(tingkat: string, jenjangKode: string): { urutan: number; isFinal: number } {
  const t = String(tingkat || '').trim().toUpperCase();
  const kode = String(jenjangKode || '').trim().toUpperCase();

  const romanMap: Record<string, number> = {
    XII: 12,
    XI: 11,
    X: 10,
    IX: 9,
    VIII: 8,
    VII: 7,
    VI: 6,
    V: 5,
    IV: 4,
    III: 3,
    II: 2,
    I: 1,
  };

  let urutan = 0;
  const numMatch = t.match(/\b(1[0-2]|[1-9])\b/);
  if (numMatch) {
    urutan = Number(numMatch[1]);
  } else {
    for (const [rom, val] of Object.entries(romanMap)) {
      const re = new RegExp(`(^|[^A-Z])${rom}([^A-Z]|$)`);
      if (re.test(t)) {
        urutan = val;
        break;
      }
    }
  }
  if (urutan <= 0) {
    if (t.includes('AWAL') || t.includes('ULA') || t.includes('SATU') || t.includes('DASAR')) urutan = 1;
    else if (t.includes('WUSTHA') || t.includes('DUA') || t.includes('MENENGAH')) urutan = 2;
    else if (t.includes('ULYA') || t.includes('TIGA') || t.includes('LANJUT') || t.includes('AKHIR')) urutan = 3;
    else urutan = 1;
  }

  let isFinal = 0;
  if (kode === 'ULA' && (urutan === 4 || urutan === 6)) isFinal = urutan === 6 ? 1 : 0;
  else if (kode === 'WST' && urutan >= 2 && urutan === 3) isFinal = 1;
  else if (kode === 'MTS' && urutan === 9) isFinal = 1;
  else if ((kode === 'MA' || kode === 'SMK') && urutan === 12) isFinal = 1;
  else if (kode === 'PKBM' && (urutan === 6 || urutan === 9 || urutan === 12)) isFinal = 1;
  else if (t.includes('AKHIR') || t.includes('XII') || t.includes('IX')) isFinal = 1;

  return { urutan, isFinal };
}

export function ensureSemestersForYear(db: Database.Database, tahun: number, tahunAjaranLabel?: string) {
  const taRow = db
    .prepare('SELECT tahun, tahun_ajaran FROM tahun_anggaran WHERE tahun = ?')
    .get(tahun) as { tahun: number; tahun_ajaran: string } | undefined;
  const label = taRow?.tahun_ajaran || tahunAjaranLabel || `${tahun}/${tahun + 1}`;
  if (!taRow) {
    db.prepare(
      `INSERT OR IGNORE INTO tahun_anggaran (tahun, tahun_ajaran, keterangan, status, is_default)
       VALUES (?, ?, ?, 'AKTIF', 0)`
    ).run(tahun, label, `Tahun Ajaran ${label}`);
  }

  const existing = db
    .prepare('SELECT semester, is_aktif FROM semester_akademik WHERE tahun = ?')
    .all(tahun) as Array<{ semester: string; is_aktif: number }>;
  const hasGanjil = existing.some((r) => r.semester === 'GANJIL');
  const hasGenap = existing.some((r) => r.semester === 'GENAP');
  const hasAnyActive = existing.some((r) => r.is_aktif === 1);

  if (!hasGanjil) {
    db.prepare(
      `INSERT OR IGNORE INTO semester_akademik
       (tahun, semester, nama_semester, tanggal_mulai, tanggal_selesai, tanggal_rapor, status, is_aktif, keterangan)
       VALUES (?, 'GANJIL', ?, ?, ?, ?, 'AKTIF', ?, ?)`
    ).run(
      tahun,
      `Semester Ganjil TA ${label}`,
      `${tahun}-07-14`,
      `${tahun}-12-20`,
      `${tahun}-12-19`,
      hasAnyActive ? 0 : 1,
      'Semester 1 (Juli – Desember)'
    );
  }
  if (!hasGenap) {
    db.prepare(
      `INSERT OR IGNORE INTO semester_akademik
       (tahun, semester, nama_semester, tanggal_mulai, tanggal_selesai, tanggal_rapor, status, is_aktif, keterangan)
       VALUES (?, 'GENAP', ?, ?, ?, ?, 'DRAFT', 0, ?)`
    ).run(
      tahun,
      `Semester Genap TA ${label}`,
      `${tahun + 1}-01-05`,
      `${tahun + 1}-06-20`,
      `${tahun + 1}-06-19`,
      'Semester 2 (Januari – Juni)'
    );
  }
}

export function ensureAkademikSchema(db: Database.Database) {
  // 1. Additive columns on santri_kelas (rombel)
  const kelasCols = new Set(
    (db.prepare('PRAGMA table_info(santri_kelas)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const kelasMigrations: Array<[string, string]> = [
    ['jurusan', "TEXT DEFAULT ''"],
    ['ruangan', "TEXT DEFAULT ''"],
    ['kapasitas', 'INTEGER NOT NULL DEFAULT 36'],
    ['wali_kelas_id', 'INTEGER REFERENCES ustadz(id) ON DELETE SET NULL'],
    ['tingkat_urutan', 'INTEGER NOT NULL DEFAULT 0'],
    ['tingkat_akhir', 'INTEGER NOT NULL DEFAULT 0'],
    ['ketua_kamar_siswa_id', 'INTEGER REFERENCES siswa(id) ON DELETE SET NULL'],
    ['ketua_kamar_nama', "TEXT DEFAULT ''"],
  ];
  for (const [col, def] of kelasMigrations) {
    if (!kelasCols.has(col)) {
      db.exec(`ALTER TABLE santri_kelas ADD COLUMN ${col} ${def}`);
    }
  }
  const siswaCols = new Set(
    (db.prepare('PRAGMA table_info(siswa)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!siswaCols.has('kategori_santri')) {
    db.exec("ALTER TABLE siswa ADD COLUMN kategori_santri TEXT NOT NULL DEFAULT 'REGULER'");
  }
  try {
    const peranCols = new Set(
      (db.prepare('PRAGMA table_info(orang_peran_unit)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    if (!peranCols.has('sub_peran')) {
      db.exec("ALTER TABLE orang_peran_unit ADD COLUMN sub_peran TEXT DEFAULT ''");
    }
  } catch {
    // ignore if orang_peran_unit not yet initialized
  }

  // Backfill tingkat_urutan & tingkat_akhir only where tingkat_urutan = 0
  const unrankedKelas = db
    .prepare(
      `SELECT k.id, k.tingkat, COALESCE(j.kode, '') as jenjang_kode
       FROM santri_kelas k
       LEFT JOIN jenjang j ON j.id = k.jenjang_id
       WHERE COALESCE(k.tingkat_urutan, 0) = 0`
    )
    .all() as Array<{ id: number; tingkat: string; jenjang_kode: string }>;
  if (unrankedKelas.length > 0) {
    const updRank = db.prepare('UPDATE santri_kelas SET tingkat_urutan = ?, tingkat_akhir = ? WHERE id = ?');
    for (const k of unrankedKelas) {
      const { urutan, isFinal } = inferTingkatOrderAndFinal(k.tingkat, k.jenjang_kode);
      updRank.run(urutan, isFinal, k.id);
    }
  }

  // 2. Semester Akademik table
  db.exec(`
    CREATE TABLE IF NOT EXISTS semester_akademik (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tahun INTEGER NOT NULL,
      semester TEXT NOT NULL CHECK(semester IN ('GANJIL', 'GENAP')),
      nama_semester TEXT NOT NULL,
      tanggal_mulai TEXT DEFAULT '',
      tanggal_selesai TEXT DEFAULT '',
      tanggal_rapor TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'AKTIF' CHECK(status IN ('DRAFT', 'AKTIF', 'SELESAI')),
      is_aktif INTEGER NOT NULL DEFAULT 0,
      keterangan TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(tahun, semester)
    );

    CREATE TABLE IF NOT EXISTS siswa_riwayat_rombel (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      tahun INTEGER NOT NULL,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
      tingkat_snapshot TEXT DEFAULT '',
      nama_kelas_snapshot TEXT DEFAULT '',
      jurusan_snapshot TEXT DEFAULT '',
      wali_kelas_snapshot TEXT DEFAULT '',
      nomor_absen INTEGER NOT NULL DEFAULT 0,
      jenis_pendaftaran TEXT NOT NULL DEFAULT 'BARU'
        CHECK(jenis_pendaftaran IN ('BARU', 'NAIK_KELAS', 'TINGGAL_KELAS', 'PINDAHAN', 'LANJUT_SEMESTER', 'KEMBALI')),
      status_akhir TEXT NOT NULL DEFAULT 'AKTIF'
        CHECK(status_akhir IN ('AKTIF', 'NAIK_KELAS', 'TINGGAL_KELAS', 'LULUS', 'PINDAH', 'KELUAR', 'NONAKTIF')),
      tanggal_masuk TEXT DEFAULT '',
      tanggal_keputusan TEXT DEFAULT '',
      no_sk_keputusan TEXT DEFAULT '',
      no_ijazah TEXT DEFAULT '',
      no_skl TEXT DEFAULT '',
      tujuan_pindah TEXT DEFAULT '',
      catatan TEXT DEFAULT '',
      diproses_oleh INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      diproses_pada TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, siswa_id, tahun, semester)
    );

    CREATE TABLE IF NOT EXISTS siswa_log_mutasi (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      aksi TEXT NOT NULL
        CHECK(aksi IN ('DAFTAR_BARU', 'PENEMPATAN_ROMBEL', 'PINDAH_ROMBEL', 'LANJUT_SEMESTER', 'NAIK_KELAS', 'TINGGAL_KELAS', 'LULUS', 'PINDAH_KELUAR', 'KELUAR_DO', 'AKTIFKAN_KEMBALI')),
      dari_tahun INTEGER,
      dari_semester TEXT DEFAULT '',
      dari_kelas_nama TEXT DEFAULT '',
      ke_tahun INTEGER,
      ke_semester TEXT DEFAULT '',
      ke_kelas_nama TEXT DEFAULT '',
      tanggal_efektif TEXT DEFAULT '',
      nomor_dokumen TEXT DEFAULT '',
      keterangan TEXT DEFAULT '',
      actor_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      actor_nama TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_semester_tahun ON semester_akademik(tahun, is_aktif);
    CREATE INDEX IF NOT EXISTS idx_riwayat_rombel_lookup ON siswa_riwayat_rombel(jenjang_id, tahun, semester, kelas_id);
    CREATE INDEX IF NOT EXISTS idx_riwayat_rombel_siswa ON siswa_riwayat_rombel(siswa_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_riwayat_rombel_orang ON siswa_riwayat_rombel(orang_id, tahun);
    CREATE INDEX IF NOT EXISTS idx_riwayat_rombel_status ON siswa_riwayat_rombel(jenjang_id, status_akhir, tahun);
    CREATE INDEX IF NOT EXISTS idx_log_mutasi_lookup ON siswa_log_mutasi(jenjang_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_log_mutasi_orang ON siswa_log_mutasi(orang_id, created_at DESC);
  `);

  // Ensure every configured tahun_anggaran has GANJIL & GENAP rows
  const years = db.prepare('SELECT tahun, tahun_ajaran FROM tahun_anggaran ORDER BY tahun ASC').all() as Array<{
    tahun: number;
    tahun_ajaran: string;
  }>;
  for (const y of years) {
    ensureSemestersForYear(db, y.tahun, y.tahun_ajaran);
  }

  // Baseline backfill of siswa -> siswa_riwayat_rombel (idempotent, never overwrites existing decisions)
  syncSiswaRiwayatBaseline(db);
}

function mapSiswaStatusToRiwayat(status: string): string {
  const s = String(status || 'AKTIF').toUpperCase();
  if (s === 'LULUS') return 'LULUS';
  if (s === 'PINDAH') return 'PINDAH';
  if (s === 'NONAKTIF') return 'NONAKTIF';
  return 'AKTIF';
}

export function syncSiswaRiwayatBaseline(
  db: Database.Database,
  opts?: { jenjangId?: number; tahun?: number; semester?: SemesterKode }
): { inserted: number; updated: number } {
  const semester = opts?.semester || 'GANJIL';
  const where: string[] = [];
  const params: any[] = [];
  if (opts?.jenjangId) {
    where.push('s.jenjang_id = ?');
    params.push(opts.jenjangId);
  }
  if (opts?.tahun) {
    where.push('s.tahun = ?');
    params.push(opts.tahun);
  }

  const rows = db
    .prepare(
      `SELECT s.id, s.jenjang_id, s.orang_id, s.tahun, s.kelas_id, s.status, s.created_at,
              k.tingkat, k.nama_kelas, COALESCE(k.jurusan, '') as jurusan, COALESCE(k.wali_kelas, '') as wali_kelas
       FROM siswa s
       LEFT JOIN santri_kelas k ON k.id = s.kelas_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY s.jenjang_id ASC, s.tahun ASC, s.kelas_id ASC, s.nama ASC`
    )
    .all(...params) as Array<{
    id: number;
    jenjang_id: number;
    orang_id: number | null;
    tahun: number;
    kelas_id: number | null;
    status: string;
    created_at: string;
    tingkat: string | null;
    nama_kelas: string | null;
    jurusan: string;
    wali_kelas: string;
  }>;

  let inserted = 0;
  let updated = 0;
  const checkStmt = db.prepare(
    'SELECT id, kelas_id, orang_id, status_akhir FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND siswa_id = ? AND tahun = ? AND semester = ?'
  );
  const insertStmt = db.prepare(
    `INSERT INTO siswa_riwayat_rombel (
       jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
       tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
       nomor_absen, jenis_pendaftaran, status_akhir, tanggal_masuk
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'BARU', ?, ?)`
  );
  const updateOrangStmt = db.prepare(
    `UPDATE siswa_riwayat_rombel SET orang_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  );

  for (const s of rows) {
    const existing = checkStmt.get(s.jenjang_id, s.id, s.tahun, semester) as
      | { id: number; kelas_id: number | null; orang_id: number | null; status_akhir: string }
      | undefined;
    if (!existing) {
      const tanggalMasuk = s.created_at ? String(s.created_at).slice(0, 10) : `${s.tahun}-07-14`;
      insertStmt.run(
        s.jenjang_id,
        s.id,
        s.orang_id ?? null,
        s.tahun,
        semester,
        s.kelas_id ?? null,
        s.tingkat || '',
        s.nama_kelas || '',
        s.jurusan || '',
        s.wali_kelas || '',
        mapSiswaStatusToRiwayat(s.status),
        tanggalMasuk
      );
      inserted++;
    } else if (s.orang_id && !existing.orang_id) {
      updateOrangStmt.run(s.orang_id, existing.id);
      updated++;
    }
  }
  return { inserted, updated };
}

export function syncSingleSiswaRiwayat(
  db: Database.Database,
  siswaId: number,
  semesterOverride?: SemesterKode
) {
  try {
    const s = db
      .prepare(
        `SELECT s.id, s.jenjang_id, s.orang_id, s.tahun, s.kelas_id, s.status,
                k.tingkat, k.nama_kelas, COALESCE(k.jurusan, '') as jurusan, COALESCE(k.wali_kelas, '') as wali_kelas
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE s.id = ?`
      )
      .get(siswaId) as any;
    if (!s) return;
    const semester = semesterOverride || getActiveSemesterForYear(db, Number(s.tahun || 2026));
    const existing = db
      .prepare(
        'SELECT id, status_akhir FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND siswa_id = ? AND tahun = ? AND semester = ?'
      )
      .get(s.jenjang_id, s.id, s.tahun, semester) as { id: number; status_akhir: string } | undefined;
    if (!existing) {
      db.prepare(
        `INSERT INTO siswa_riwayat_rombel (
           jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
           tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
           jenis_pendaftaran, status_akhir, tanggal_masuk
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'BARU', ?, date('now', 'localtime'))`
      ).run(
        s.jenjang_id,
        s.id,
        s.orang_id ?? null,
        s.tahun,
        semester,
        s.kelas_id ?? null,
        s.tingkat || '',
        s.nama_kelas || '',
        s.jurusan || '',
        s.wali_kelas || '',
        mapSiswaStatusToRiwayat(s.status)
      );
    } else {
      const nextStatus =
        existing.status_akhir === 'NAIK_KELAS' || existing.status_akhir === 'TINGGAL_KELAS'
          ? existing.status_akhir
          : mapSiswaStatusToRiwayat(s.status);
      db.prepare(
        `UPDATE siswa_riwayat_rombel
         SET orang_id = COALESCE(?, orang_id),
             kelas_id = ?,
             tingkat_snapshot = ?,
             nama_kelas_snapshot = ?,
             jurusan_snapshot = ?,
             wali_kelas_snapshot = ?,
             status_akhir = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        s.orang_id ?? null,
        s.kelas_id ?? null,
        s.tingkat || '',
        s.nama_kelas || '',
        s.jurusan || '',
        s.wali_kelas || '',
        nextStatus,
        existing.id
      );
    }
  } catch {
    // Non-blocking sync safeguard
  }
}

function getPeranKategoriForJenjang(db: Database.Database, jenjangId: number): 'SANTRI' | 'SISWA' {
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  return ['ULA', 'WST', 'PONPES'].includes(String(jRow?.kode || '').toUpperCase()) ? 'SANTRI' : 'SISWA';
}

export function registerAkademikRoutes(app: express.Express) {
  // Ensure schema ready on route registration
  ensureAkademikSchema(getDb());

  // ==================== 1. SEMESTER & KALENDER AKADEMIK ====================
  app.get('/api/akademik/semester', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();

    const years = db.prepare('SELECT tahun, tahun_ajaran FROM tahun_anggaran ORDER BY tahun DESC').all() as Array<{
      tahun: number;
      tahun_ajaran: string;
    }>;
    for (const y of years) {
      ensureSemestersForYear(db, y.tahun, y.tahun_ajaran);
    }

    const filterTahun = req.query.tahun ? Number(req.query.tahun) : null;
    if (filterTahun && Number.isInteger(filterTahun) && filterTahun >= 2020 && filterTahun <= 2099) {
      ensureSemestersForYear(db, filterTahun);
      const rows = db
        .prepare(
          `SELECT sa.*, ta.tahun_ajaran, ta.status as status_tahun, ta.is_default as is_default_tahun
           FROM semester_akademik sa
           LEFT JOIN tahun_anggaran ta ON ta.tahun = sa.tahun
           WHERE sa.tahun = ?
           ORDER BY CASE sa.semester WHEN 'GANJIL' THEN 1 ELSE 2 END ASC`
        )
        .all(filterTahun);
      return res.json(rows);
    }

    const rows = db
      .prepare(
        `SELECT sa.*, ta.tahun_ajaran, ta.status as status_tahun, ta.is_default as is_default_tahun
         FROM semester_akademik sa
         LEFT JOIN tahun_anggaran ta ON ta.tahun = sa.tahun
         ORDER BY sa.tahun DESC, CASE sa.semester WHEN 'GANJIL' THEN 1 ELSE 2 END ASC`
      )
      .all();
    res.json(rows);
  });

  app.post('/api/akademik/semester', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun);
    if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2099) {
      return res.status(400).json({ error: 'Tahun ajaran tidak valid (2020–2099).' });
    }
    const semester = normalizeSemester(b.semester);
    const status = ['DRAFT', 'AKTIF', 'SELESAI'].includes(String(b.status || '').toUpperCase())
      ? String(b.status).toUpperCase()
      : 'AKTIF';
    const isAktif = b.is_aktif === true || Number(b.is_aktif) === 1 ? 1 : 0;

    ensureSemestersForYear(db, tahun, safeText(b.tahun_ajaran, 30) || `${tahun}/${tahun + 1}`);
    const taRow = db.prepare('SELECT tahun_ajaran FROM tahun_anggaran WHERE tahun = ?').get(tahun) as
      | { tahun_ajaran: string }
      | undefined;
    const namaSemester =
      safeText(b.nama_semester, 120) ||
      `Semester ${semester === 'GANJIL' ? 'Ganjil' : 'Genap'} TA ${taRow?.tahun_ajaran || `${tahun}/${tahun + 1}`}`;

    db.transaction(() => {
      if (isAktif === 1) {
        db.prepare('UPDATE semester_akademik SET is_aktif = 0 WHERE tahun = ?').run(tahun);
      }
      db.prepare(
        `UPDATE semester_akademik
         SET nama_semester = ?,
             tanggal_mulai = ?,
             tanggal_selesai = ?,
             tanggal_rapor = ?,
             status = ?,
             is_aktif = ?,
             keterangan = ?,
             updated_at = datetime('now', 'localtime')
         WHERE tahun = ? AND semester = ?`
      ).run(
        namaSemester,
        safeText(b.tanggal_mulai, 20),
        safeText(b.tanggal_selesai, 20),
        safeText(b.tanggal_rapor, 20),
        isAktif === 1 && status === 'DRAFT' ? 'AKTIF' : status,
        isAktif,
        safeText(b.keterangan, 250),
        tahun,
        semester
      );
    })();

    logAudit(
      db,
      actor.id,
      'ATUR_SEMESTER',
      'semester_akademik',
      tahun,
      `Memperbarui ${namaSemester} (status=${status}, aktif=${isAktif})`,
      actor.jenjang_id ?? 1
    );
    res.json({ ok: true, tahun, semester });
  });

  app.post('/api/akademik/semester/aktifkan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun);
    if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2099) {
      return res.status(400).json({ error: 'Tahun ajaran tidak valid.' });
    }
    const semester = normalizeSemester(req.body?.semester);
    ensureSemestersForYear(db, tahun);
    db.transaction(() => {
      db.prepare('UPDATE semester_akademik SET is_aktif = 0 WHERE tahun = ?').run(tahun);
      db.prepare(
        `UPDATE semester_akademik
         SET is_aktif = 1,
             status = CASE WHEN status = 'DRAFT' THEN 'AKTIF' ELSE status END,
             updated_at = datetime('now', 'localtime')
         WHERE tahun = ? AND semester = ?`
      ).run(tahun, semester);
    })();
    logAudit(
      db,
      actor.id,
      'AKTIFKAN_SEMESTER',
      'semester_akademik',
      tahun,
      `Mengaktifkan Semester ${semester} TA ${tahun}`,
      actor.jenjang_id ?? 1
    );
    res.json({ ok: true, tahun, semester });
  });

  // ==================== 2. RINGKASAN & ANALITIK AKADEMIK ====================
  app.get('/api/akademik/ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    ensureSemestersForYear(db, tahun);
    const semester = getSemesterFromReq(req, db, tahun);

    // Ensure baseline records for GANJIL if unit already has siswa in this year
    if (semester === 'GANJIL') {
      syncSiswaRiwayatBaseline(db, { jenjangId, tahun, semester: 'GANJIL' });
    }

    const semesterRow = db
      .prepare('SELECT * FROM semester_akademik WHERE tahun = ? AND semester = ?')
      .get(tahun, semester);

    const statusCounts = db
      .prepare(
        `SELECT
           COUNT(*) as total_tercatat,
           SUM(CASE WHEN r.status_akhir = 'AKTIF' THEN 1 ELSE 0 END) as aktif,
           SUM(CASE WHEN r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'L' THEN 1 ELSE 0 END) as aktif_l,
           SUM(CASE WHEN r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'P' THEN 1 ELSE 0 END) as aktif_p,
           SUM(CASE WHEN r.status_akhir = 'AKTIF' AND r.kelas_id IS NULL THEN 1 ELSE 0 END) as tanpa_rombel,
           SUM(CASE WHEN r.status_akhir = 'NAIK_KELAS' THEN 1 ELSE 0 END) as naik_kelas,
           SUM(CASE WHEN r.status_akhir = 'TINGGAL_KELAS' THEN 1 ELSE 0 END) as tinggal_kelas,
           SUM(CASE WHEN r.status_akhir = 'LULUS' THEN 1 ELSE 0 END) as lulus,
           SUM(CASE WHEN r.status_akhir = 'PINDAH' THEN 1 ELSE 0 END) as pindah,
           SUM(CASE WHEN r.status_akhir IN ('KELUAR', 'NONAKTIF') THEN 1 ELSE 0 END) as keluar
         FROM siswa_riwayat_rombel r
         JOIN siswa s ON s.id = r.siswa_id
         WHERE r.jenjang_id = ? AND r.tahun = ? AND r.semester = ?`
      )
      .get(jenjangId, tahun, semester) as any;

    const totalSiswaMasterTahun = (
      db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as {
        c: number;
      }
    ).c;

    const totalAlumniSemuaTahun = (
      db
        .prepare("SELECT COUNT(*) as c FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND status_akhir = 'LULUS'")
        .get(jenjangId) as { c: number }
    ).c;

    const rombelStats = db
      .prepare(
        `SELECT
           k.id, k.tingkat, k.nama_kelas, COALESCE(k.alias, '') as alias,
           COALESCE(k.jurusan, '') as jurusan, COALESCE(k.ruangan, '') as ruangan,
           COALESCE(k.kapasitas, 36) as kapasitas,
           COALESCE(k.wali_kelas, '') as wali_kelas,
           COALESCE(k.tingkat_urutan, 1) as tingkat_urutan,
           COALESCE(k.tingkat_akhir, 0) as tingkat_akhir,
           k.aktif,
           (SELECT COUNT(*) FROM siswa_riwayat_rombel r
            WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF') as aktif_count,
           (SELECT COUNT(*) FROM siswa_riwayat_rombel r
            JOIN siswa s ON s.id = r.siswa_id
            WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'L') as putra_count,
           (SELECT COUNT(*) FROM siswa_riwayat_rombel r
            JOIN siswa s ON s.id = r.siswa_id
            WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'P') as putri_count,
           (SELECT COUNT(*) FROM siswa_riwayat_rombel r
            WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ?) as total_count
         FROM santri_kelas k
         WHERE k.jenjang_id = ? AND k.tahun = ? AND k.aktif = 1
         ORDER BY k.tingkat_urutan ASC, k.tingkat ASC, k.nama_kelas ASC`
      )
      .all(tahun, semester, tahun, semester, tahun, semester, tahun, semester, jenjangId, tahun) as any[];

    const totalKapasitas = rombelStats.reduce((sum, r) => sum + Number(r.kapasitas || 0), 0);
    const totalTerisiRombel = rombelStats.reduce((sum, r) => sum + Number(r.aktif_count || 0), 0);
    const okupansiPersen = totalKapasitas > 0 ? Math.round((totalTerisiRombel / totalKapasitas) * 1000) / 10 : 0;

    // Historical trend per year
    const trenTahun = db
      .prepare(
        `SELECT
           ta.tahun,
           ta.tahun_ajaran,
           (SELECT COUNT(DISTINCT r.siswa_id) FROM siswa_riwayat_rombel r
            WHERE r.jenjang_id = ? AND r.tahun = ta.tahun AND r.status_akhir IN ('AKTIF', 'NAIK_KELAS', 'TINGGAL_KELAS')) as siswa_belajar,
           (SELECT COUNT(DISTINCT r.siswa_id) FROM siswa_riwayat_rombel r
            WHERE r.jenjang_id = ? AND r.tahun = ta.tahun AND r.status_akhir = 'LULUS') as lulus,
           (SELECT COUNT(DISTINCT r.siswa_id) FROM siswa_riwayat_rombel r
            WHERE r.jenjang_id = ? AND r.tahun = ta.tahun AND r.status_akhir IN ('PINDAH', 'KELUAR')) as mutasi_keluar,
           (SELECT COUNT(*) FROM santri_kelas k WHERE k.jenjang_id = ? AND k.tahun = ta.tahun AND k.aktif = 1) as rombel
         FROM tahun_anggaran ta
         ORDER BY ta.tahun ASC`
      )
      .all(jenjangId, jenjangId, jenjangId, jenjangId);

    const recentLogs = db
      .prepare(
        `SELECT l.*, s.nama as siswa_nama, s.nis, s.nisn
         FROM siswa_log_mutasi l
         LEFT JOIN siswa s ON s.id = l.siswa_id
         WHERE l.jenjang_id = ?
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT 8`
      )
      .all(jenjangId);

    // Check GANJIL count when viewing GENAP and GENAP is still empty
    const ganjilAktifCount =
      semester === 'GENAP'
        ? (
            db
              .prepare(
                `SELECT COUNT(*) as c FROM siswa_riwayat_rombel
                 WHERE jenjang_id = ? AND tahun = ? AND semester = 'GANJIL' AND status_akhir = 'AKTIF'`
              )
              .get(jenjangId, tahun) as { c: number }
          ).c
        : 0;

    res.json({
      jenjangId,
      tahun,
      semester,
      semesterInfo: semesterRow,
      kpi: {
        totalTercatat: Number(statusCounts?.total_tercatat || 0),
        totalSiswaMasterTahun,
        siswaAktif: Number(statusCounts?.aktif || 0),
        aktifPutra: Number(statusCounts?.aktif_l || 0),
        aktifPutri: Number(statusCounts?.aktif_p || 0),
        tanpaRombel: Number(statusCounts?.tanpa_rombel || 0),
        naikKelas: Number(statusCounts?.naik_kelas || 0),
        tinggalKelas: Number(statusCounts?.tinggal_kelas || 0),
        lulusSemesterIni: Number(statusCounts?.lulus || 0),
        totalAlumniSemuaTahun,
        pindah: Number(statusCounts?.pindah || 0),
        keluar: Number(statusCounts?.keluar || 0),
        jumlahRombel: rombelStats.length,
        totalKapasitas,
        okupansiPersen,
        ganjilSiapLanjutGenap: semester === 'GENAP' && Number(statusCounts?.total_tercatat || 0) === 0 ? ganjilAktifCount : 0,
      },
      distribusiRombel: rombelStats,
      trenTahun,
      recentLogs,
    });
  });

  app.get('/api/akademik/yayasan-ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    const allowedIds =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? (db.prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{ id: number }>).map(
            (r) => r.id
          )
        : actor.allowed_jenjang_ids;
    if (allowedIds.length === 0) return res.json({ tahun, semester, units: [], retensiLintasUnit: [] });

    const placeholders = allowedIds.map(() => '?').join(', ');
    const jenjangRows = db
      .prepare(`SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id IN (${placeholders}) ORDER BY id ASC`)
      .all(...allowedIds) as Array<{ id: number; kode: string; nama: string; nama_singkat: string }>;

    const units = jenjangRows.map((j) => {
      if (semester === 'GANJIL') {
        syncSiswaRiwayatBaseline(db, { jenjangId: j.id, tahun, semester: 'GANJIL' });
      }
      const st = db
        .prepare(
          `SELECT
             SUM(CASE WHEN r.status_akhir = 'AKTIF' THEN 1 ELSE 0 END) as aktif,
             SUM(CASE WHEN r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'L' THEN 1 ELSE 0 END) as putra,
             SUM(CASE WHEN r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'P' THEN 1 ELSE 0 END) as putri,
             SUM(CASE WHEN r.status_akhir = 'NAIK_KELAS' THEN 1 ELSE 0 END) as naik,
             SUM(CASE WHEN r.status_akhir = 'TINGGAL_KELAS' THEN 1 ELSE 0 END) as tinggal,
             SUM(CASE WHEN r.status_akhir = 'LULUS' THEN 1 ELSE 0 END) as lulus,
             SUM(CASE WHEN r.status_akhir IN ('PINDAH', 'KELUAR') THEN 1 ELSE 0 END) as mutasi
           FROM siswa_riwayat_rombel r
           JOIN siswa s ON s.id = r.siswa_id
           WHERE r.jenjang_id = ? AND r.tahun = ? AND r.semester = ?`
        )
        .get(j.id, tahun, semester) as any;
      const rom = db
        .prepare(
          `SELECT COUNT(*) as c, COALESCE(SUM(kapasitas), 0) as kap
           FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? AND aktif = 1`
        )
        .get(j.id, tahun) as { c: number; kap: number };
      const alumniTotal = (
        db
          .prepare("SELECT COUNT(*) as c FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND status_akhir = 'LULUS'")
          .get(j.id) as { c: number }
      ).c;
      return {
        jenjang_id: j.id,
        kode: j.kode,
        nama_singkat: j.nama_singkat,
        nama: j.nama,
        rombel: Number(rom?.c || 0),
        kapasitas: Number(rom?.kap || 0),
        aktif: Number(st?.aktif || 0),
        putra: Number(st?.putra || 0),
        putri: Number(st?.putri || 0),
        naik: Number(st?.naik || 0),
        tinggal: Number(st?.tinggal || 0),
        lulus: Number(st?.lulus || 0),
        mutasi: Number(st?.mutasi || 0),
        alumniTotal,
      };
    });

    // Cross-unit retention (only for SUPER_ADMIN_YAYASAN so cross-unit PII/stats stay strictly scoped)
    let retensiLintasUnit: any[] = [];
    if (actor.role === 'SUPER_ADMIN_YAYASAN') {
      retensiLintasUnit = db
        .prepare(
          `SELECT
             j1.nama_singkat as dari_unit,
             j2.nama_singkat as ke_unit,
             COUNT(DISTINCT r1.orang_id) as jumlah_alumni_lanjut
           FROM siswa_riwayat_rombel r1
           JOIN siswa_riwayat_rombel r2
             ON r1.orang_id = r2.orang_id
            AND r1.orang_id IS NOT NULL
            AND r1.jenjang_id != r2.jenjang_id
            AND r2.tahun >= r1.tahun
           JOIN jenjang j1 ON j1.id = r1.jenjang_id
           JOIN jenjang j2 ON j2.id = r2.jenjang_id
           WHERE r1.status_akhir = 'LULUS'
           GROUP BY r1.jenjang_id, r2.jenjang_id
           ORDER BY jumlah_alumni_lanjut DESC`
        )
        .all();
    }

    res.json({ tahun, semester, units, retensiLintasUnit });
  });

  // ==================== 3. MANAJEMEN KELAS & ROMBEL ====================
  app.get('/api/akademik/rombel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    if (semester === 'GANJIL') {
      syncSiswaRiwayatBaseline(db, { jenjangId, tahun, semester: 'GANJIL' });
    }

    const rows = db
      .prepare(
        `SELECT k.*,
                COALESCE(u.nama, k.wali_kelas, '') as wali_kelas_display,
                COALESCE(kk.nama, k.ketua_kamar_nama, '') as ketua_kamar_display,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ?) as terdaftar_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF') as aktif_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 JOIN siswa s ON s.id = r.siswa_id
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'L') as putra_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 JOIN siswa s ON s.id = r.siswa_id
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'P') as putri_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 JOIN siswa s ON s.id = r.siswa_id
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND COALESCE(s.kategori_santri, 'REGULER') = 'MUTAKHARRIJIN') as mutakharrijin_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'NAIK_KELAS') as naik_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'TINGGAL_KELAS') as tinggal_count,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'LULUS') as lulus_count
         FROM santri_kelas k
         LEFT JOIN ustadz u ON u.id = k.wali_kelas_id
         LEFT JOIN siswa kk ON kk.id = k.ketua_kamar_siswa_id
         WHERE k.jenjang_id = ? AND k.tahun = ?
         ORDER BY k.aktif DESC, k.tingkat_urutan ASC, k.tingkat ASC, k.nama_kelas ASC`
      )
      .all(
        tahun, semester,
        tahun, semester,
        tahun, semester,
        tahun, semester,
        tahun, semester,
        tahun, semester,
        tahun, semester,
        tahun, semester,
        jenjangId, tahun
      ) as any[];

    const waliOptions = db
      .prepare(
        `SELECT id, nama, jabatan, nuptk
         FROM ustadz
         WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
         ORDER BY nama ASC`
      )
      .all(jenjangId, tahun);

    const unassignedCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM siswa_riwayat_rombel
           WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND kelas_id IS NULL AND status_akhir = 'AKTIF'`
        )
        .get(jenjangId, tahun, semester) as { c: number }
    ).c;

    res.json({
      tahun,
      semester,
      rombels: rows.map((r) => ({
        ...r,
        kapasitas: Number(r.kapasitas || 36),
        okupansi_persen:
          Number(r.kapasitas || 0) > 0
            ? Math.round((Number(r.aktif_count || 0) / Number(r.kapasitas)) * 1000) / 10
            : 0,
      })),
      waliOptions,
      unassignedCount,
    });
  });

  app.post('/api/akademik/rombel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2099) {
      return res.status(400).json({ error: 'Tahun ajaran tidak valid.' });
    }
    const b = req.body || {};
    const tingkat = safeText(b.tingkat, 40);
    const namaKelas = safeText(b.nama_kelas, 80);
    if (!tingkat || !namaKelas) {
      return res.status(400).json({ error: 'Tingkat dan nama rombel/kelas wajib diisi.' });
    }

    let waliKelasId: number | null = b.wali_kelas_id ? Number(b.wali_kelas_id) : null;
    let waliKelasNama = safeText(b.wali_kelas, 120);
    if (waliKelasId) {
      const u = db.prepare('SELECT id, jenjang_id, nama FROM ustadz WHERE id = ?').get(waliKelasId) as
        | { id: number; jenjang_id: number; nama: string }
        | undefined;
      if (!u || u.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Wali kelas yang dipilih bukan milik lembaga aktif.' });
      }
      if (!waliKelasNama) waliKelasNama = u.nama;
    } else {
      waliKelasId = null;
    }

    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const isPonpesUnit = String(jRow?.kode || '').toUpperCase() === 'PONPES';
    const inferred = inferTingkatOrderAndFinal(tingkat, jRow?.kode || '');
    const tingkatUrutan = isPonpesUnit
      ? tingkat.toLowerCase().includes('putri')
        ? 2
        : 1
      : Number.isInteger(Number(b.tingkat_urutan)) && Number(b.tingkat_urutan) > 0
      ? Math.min(20, Number(b.tingkat_urutan))
      : inferred.urutan;
    const tingkatAkhir = isPonpesUnit
      ? 0
      : b.tingkat_akhir !== undefined
      ? b.tingkat_akhir
        ? 1
        : 0
      : inferred.isFinal;
    const kapasitas = Math.max(1, Math.min(500, Math.floor(Number(b.kapasitas || 36))));

    let ketuaKamarSiswaId: number | null = b.ketua_kamar_siswa_id ? Number(b.ketua_kamar_siswa_id) : null;
    let ketuaKamarNama = safeText(b.ketua_kamar_nama, 120);
    if (ketuaKamarSiswaId) {
      const sRow = db.prepare('SELECT id, jenjang_id, nama FROM siswa WHERE id = ?').get(ketuaKamarSiswaId) as
        | { id: number; jenjang_id: number; nama: string }
        | undefined;
      if (!sRow || sRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Ketua kamar yang dipilih bukan santri milik lembaga aktif.' });
      }
      if (!ketuaKamarNama) ketuaKamarNama = sRow.nama;
    } else {
      ketuaKamarSiswaId = null;
    }

    ensureSemestersForYear(db, tahun);

    const info = db
      .prepare(
        `INSERT INTO santri_kelas (
           jenjang_id, tahun, tingkat, nama_kelas, alias, kurikulum,
           jurusan, ruangan, kapasitas, wali_kelas_id, wali_kelas,
           ketua_kamar_siswa_id, ketua_kamar_nama,
           tingkat_urutan, tingkat_akhir, jumlah_putra, jumlah_putri, keterangan, aktif
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      )
      .run(
        jenjangId,
        tahun,
        tingkat,
        namaKelas,
        safeText(b.alias, 60),
        safeText(b.kurikulum || (isPonpesUnit ? 'Kurikulum Diniyah / Salafiyah' : 'Kurikulum Merdeka'), 100),
        safeText(b.jurusan, 100),
        safeText(b.ruangan, 60),
        kapasitas,
        waliKelasId,
        waliKelasNama,
        ketuaKamarSiswaId,
        ketuaKamarNama,
        tingkatUrutan,
        tingkatAkhir,
        safeText(b.keterangan, 250),
        b.aktif === 0 || b.aktif === false ? 0 : 1
      );

    const newId = Number(info.lastInsertRowid);
    logAudit(
      db,
      actor.id,
      'TAMBAH_ROMBEL',
      'santri_kelas',
      newId,
      `${isPonpesUnit ? 'Kamar' : 'Rombel'} ${formatServerRombelLabel(tingkat, namaKelas, jRow?.kode)} (TA ${tahun})`,
      jenjangId
    );
    res.json({ id: newId });
  });

  app.put('/api/akademik/rombel/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID rombel tidak valid.' });
    const prev = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const b = req.body || {};
    const tingkat = safeText(b.tingkat ?? prev.tingkat, 40);
    const namaKelas = safeText(b.nama_kelas ?? prev.nama_kelas, 80);
    if (!tingkat || !namaKelas) {
      return res.status(400).json({ error: 'Tingkat dan nama rombel wajib diisi.' });
    }

    let waliKelasId: number | null =
      b.wali_kelas_id !== undefined ? (b.wali_kelas_id ? Number(b.wali_kelas_id) : null) : prev.wali_kelas_id;
    let waliKelasNama = safeText(b.wali_kelas ?? prev.wali_kelas, 120);
    if (waliKelasId) {
      const u = db.prepare('SELECT id, jenjang_id, nama FROM ustadz WHERE id = ?').get(waliKelasId) as
        | { id: number; jenjang_id: number; nama: string }
        | undefined;
      if (!u || u.jenjang_id !== prev.jenjang_id) {
        return res.status(403).json({ error: 'Wali kelas yang dipilih bukan milik lembaga ini.' });
      }
      waliKelasNama = safeText(b.wali_kelas, 120) || u.nama;
    }

    const jRowU = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(prev.jenjang_id) as { kode: string } | undefined;
    const isPonpesUnitU = String(jRowU?.kode || '').toUpperCase() === 'PONPES';
    const kapasitas = Math.max(1, Math.min(500, Math.floor(Number(b.kapasitas ?? prev.kapasitas ?? 36))));
    const tingkatUrutan = isPonpesUnitU
      ? tingkat.toLowerCase().includes('putri')
        ? 2
        : 1
      : Math.max(1, Math.min(20, Math.floor(Number(b.tingkat_urutan ?? prev.tingkat_urutan ?? 1))));
    const tingkatAkhir = isPonpesUnitU
      ? 0
      : b.tingkat_akhir !== undefined
      ? b.tingkat_akhir
        ? 1
        : 0
      : Number(prev.tingkat_akhir || 0);
    const jurusan = safeText(b.jurusan ?? prev.jurusan, 100);
    const aktif = b.aktif === 0 || b.aktif === false ? 0 : 1;

    let ketuaKamarSiswaId: number | null =
      b.ketua_kamar_siswa_id !== undefined
        ? b.ketua_kamar_siswa_id
          ? Number(b.ketua_kamar_siswa_id)
          : null
        : prev.ketua_kamar_siswa_id ?? null;
    let ketuaKamarNama = safeText(b.ketua_kamar_nama ?? prev.ketua_kamar_nama, 120);
    if (ketuaKamarSiswaId) {
      const sRow = db.prepare('SELECT id, jenjang_id, nama FROM siswa WHERE id = ?').get(ketuaKamarSiswaId) as
        | { id: number; jenjang_id: number; nama: string }
        | undefined;
      if (!sRow || sRow.jenjang_id !== prev.jenjang_id) {
        return res.status(403).json({ error: 'Ketua kamar yang dipilih bukan santri milik lembaga ini.' });
      }
      ketuaKamarNama = safeText(b.ketua_kamar_nama, 120) || sRow.nama;
    }

    try {
      db.transaction(() => {
        db.prepare(
          `UPDATE santri_kelas SET
             tingkat = ?, nama_kelas = ?, alias = ?, kurikulum = ?,
             jurusan = ?, ruangan = ?, kapasitas = ?, wali_kelas_id = ?, wali_kelas = ?,
             ketua_kamar_siswa_id = ?, ketua_kamar_nama = ?,
             tingkat_urutan = ?, tingkat_akhir = ?, keterangan = ?, aktif = ?
           WHERE id = ?`
        ).run(
          tingkat,
          namaKelas,
          safeText(b.alias ?? prev.alias, 60),
          safeText(b.kurikulum ?? prev.kurikulum, 100),
          jurusan,
          safeText(b.ruangan ?? prev.ruangan, 60),
          kapasitas,
          waliKelasId,
          waliKelasNama,
          ketuaKamarSiswaId,
          ketuaKamarNama,
          tingkatUrutan,
          tingkatAkhir,
          safeText(b.keterangan ?? prev.keterangan, 250),
          aktif,
          id
        );

        // Refresh snapshot ONLY on still-active enrollments so historical decisions remain intact
        db.prepare(
          `UPDATE siswa_riwayat_rombel
           SET tingkat_snapshot = ?, nama_kelas_snapshot = ?, jurusan_snapshot = ?, wali_kelas_snapshot = ?,
               updated_at = datetime('now', 'localtime')
           WHERE kelas_id = ? AND status_akhir = 'AKTIF'`
        ).run(tingkat, namaKelas, jurusan, waliKelasNama, id);
      })();

      logAudit(db, actor.id, 'UBAH_ROMBEL', 'santri_kelas', id, `Memperbarui ${isPonpesUnitU ? 'kamar' : 'rombel'} ${formatServerRombelLabel(tingkat, namaKelas, jRowU?.kode)}`, prev.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      if (String(e?.message || '').includes('UNIQUE')) {
        return res.status(400).json({ error: `Rombel ${tingkat} - ${namaKelas} sudah terdaftar pada tahun ajaran ini.` });
      }
      return res.status(400).json({ error: e?.message || 'Gagal memperbarui data rombel.' });
    }
  });

  app.delete('/api/akademik/rombel/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, nama_kelas FROM santri_kelas WHERE id = ?').get(id) as
      | { id: number; jenjang_id: number; nama_kelas: string }
      | undefined;
    if (!prev) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const aktifCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM siswa_riwayat_rombel WHERE kelas_id = ? AND status_akhir = 'AKTIF'")
        .get(id) as { c: number }
    ).c;
    if (aktifCount > 0 && String(req.query.force || '') !== '1') {
      return res.status(409).json({
        error: `Rombel "${prev.nama_kelas}" masih memiliki ${aktifCount} siswa aktif. Pindahkan siswa terlebih dahulu atau nonaktifkan rombel.`,
      });
    }
    db.prepare('DELETE FROM santri_kelas WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_ROMBEL', 'santri_kelas', id, `Menghapus rombel ${prev.nama_kelas}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/akademik/rombel/salin-tahun', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const dariTahun = Number(req.body?.dari_tahun || getTahunFromReq(req));
    const keTahun = Number(req.body?.ke_tahun || dariTahun + 1);
    if (
      !Number.isInteger(dariTahun) ||
      !Number.isInteger(keTahun) ||
      dariTahun < 2020 ||
      keTahun < 2020 ||
      keTahun > 2099 ||
      dariTahun === keTahun
    ) {
      return res.status(400).json({ error: 'Tahun asal dan tahun tujuan harus berbeda dan valid (2020–2099).' });
    }

    ensureSemestersForYear(db, keTahun);

    const sources = db
      .prepare(
        `SELECT * FROM santri_kelas
         WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
         ORDER BY tingkat_urutan ASC, tingkat ASC, nama_kelas ASC`
      )
      .all(jenjangId, dariTahun) as any[];
    if (sources.length === 0) {
      return res.status(400).json({ error: `Tidak ada rombel aktif pada TA ${dariTahun}/${dariTahun + 1} untuk disalin.` });
    }

    let created = 0;
    let skipped = 0;
    db.transaction(() => {
      const checkDup = db.prepare(
        'SELECT id FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? AND LOWER(tingkat) = LOWER(?) AND LOWER(nama_kelas) = LOWER(?)'
      );
      const ins = db.prepare(
        `INSERT INTO santri_kelas (
           jenjang_id, tahun, tingkat, nama_kelas, alias, kurikulum,
           jurusan, ruangan, kapasitas, wali_kelas_id, wali_kelas,
           tingkat_urutan, tingkat_akhir, jumlah_putra, jumlah_putri, keterangan, aktif
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 0, ?, 1)`
      );
      for (const s of sources) {
        const dup = checkDup.get(jenjangId, keTahun, s.tingkat, s.nama_kelas);
        if (dup) {
          skipped++;
          continue;
        }
        ins.run(
          jenjangId,
          keTahun,
          s.tingkat,
          s.nama_kelas,
          s.alias || '',
          s.kurikulum || 'Kurikulum Merdeka',
          s.jurusan || '',
          s.ruangan || '',
          Number(s.kapasitas || 36),
          s.wali_kelas || '',
          Number(s.tingkat_urutan || 1),
          Number(s.tingkat_akhir || 0),
          s.keterangan || ''
        );
        created++;
      }
    })();

    logAudit(
      db,
      actor.id,
      'SALIN_ROMBEL_TAHUN',
      'santri_kelas',
      jenjangId,
      `Menyalin ${created} rombel (${skipped} sudah ada) dari TA ${dariTahun} ke TA ${keTahun}`,
      jenjangId
    );
    res.json({ ok: true, created, skipped, dariTahun, keTahun });
  });

  app.get('/api/akademik/rombel/:id/anggota', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID rombel tidak valid.' });
    const rombel = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(id) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const tahun = Number(req.query.tahun || rombel.tahun);
    const semester = getSemesterFromReq(req, db, tahun);

    if (semester === 'GANJIL') {
      syncSiswaRiwayatBaseline(db, { jenjangId: rombel.jenjang_id, tahun, semester: 'GANJIL' });
    }

    const anggota = db
      .prepare(
        `SELECT r.*, s.nis, s.nisn, s.nik, s.nama, s.jenis_kelamin, s.tempat_lahir, s.tanggal_lahir,
                s.no_hp, s.nama_ayah, s.nama_ibu, s.status as siswa_status,
                COALESCE(s.kategori_santri, 'REGULER') as kategori_santri
         FROM siswa_riwayat_rombel r
         JOIN siswa s ON s.id = r.siswa_id
         WHERE r.jenjang_id = ? AND r.kelas_id = ? AND r.tahun = ? AND r.semester = ?
         ORDER BY CASE WHEN r.nomor_absen > 0 THEN 0 ELSE 1 END ASC, r.nomor_absen ASC, s.nama ASC`
      )
      .all(rombel.jenjang_id, id, tahun, semester);

    // Students in the same unit & year who are not placed in any rombel for this semester
    const unassigned = db
      .prepare(
        `SELECT s.id, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.status
         FROM siswa s
         WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF'
           AND NOT EXISTS (
             SELECT 1 FROM siswa_riwayat_rombel r
             WHERE r.siswa_id = s.id AND r.jenjang_id = s.jenjang_id AND r.tahun = ? AND r.semester = ? AND r.kelas_id IS NOT NULL
           )
         ORDER BY s.nama ASC`
      )
      .all(rombel.jenjang_id, tahun, tahun, semester);

    res.json({ rombel, tahun, semester, anggota, unassigned });
  });

  app.post('/api/akademik/rombel/:id/tambah-anggota', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const kelasId = Number(req.params.id);
    const rombel = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const tahun = Number(req.body?.tahun || rombel.tahun);
    const semester = getSemesterFromReq(req, db, tahun);
    const siswaIds = Array.isArray(req.body?.siswa_ids)
      ? Array.from(new Set(req.body.siswa_ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)))
      : [];
    if (siswaIds.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal satu siswa untuk dimasukkan ke rombel.' });
    }

    const jenisPendaftaran = ['BARU', 'NAIK_KELAS', 'TINGGAL_KELAS', 'PINDAHAN', 'LANJUT_SEMESTER', 'KEMBALI'].includes(
      String(req.body?.jenis_pendaftaran || '').toUpperCase()
    )
      ? String(req.body.jenis_pendaftaran).toUpperCase()
      : 'BARU';

    // Verify all students belong to the same unit
    let added = 0;
    try {
      db.transaction(() => {
        const getSiswa = db.prepare('SELECT * FROM siswa WHERE id = ?');
        const maxAbsenRow = db
          .prepare(
            'SELECT COALESCE(MAX(nomor_absen), 0) as m FROM siswa_riwayat_rombel WHERE kelas_id = ? AND tahun = ? AND semester = ?'
          )
          .get(kelasId, tahun, semester) as { m: number };
        let nextAbsen = Number(maxAbsenRow?.m || 0);

        for (const sid of siswaIds) {
          const s = getSiswa.get(sid) as any;
          if (!s || s.jenjang_id !== rombel.jenjang_id) {
            throw new Error(`Siswa ID ${sid} tidak ditemukan atau bukan milik lembaga ini.`);
          }
          nextAbsen++;
          db.prepare(
            `INSERT INTO siswa_riwayat_rombel (
               jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
               tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
               nomor_absen, jenis_pendaftaran, status_akhir, tanggal_masuk, diproses_oleh, diproses_pada
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', date('now', 'localtime'), ?, datetime('now', 'localtime'))
             ON CONFLICT(jenjang_id, siswa_id, tahun, semester) DO UPDATE SET
               kelas_id = excluded.kelas_id,
               tingkat_snapshot = excluded.tingkat_snapshot,
               nama_kelas_snapshot = excluded.nama_kelas_snapshot,
               jurusan_snapshot = excluded.jurusan_snapshot,
               wali_kelas_snapshot = excluded.wali_kelas_snapshot,
               status_akhir = 'AKTIF',
               updated_at = datetime('now', 'localtime')`
          ).run(
            rombel.jenjang_id,
            s.id,
            s.orang_id ?? null,
            tahun,
            semester,
            kelasId,
            rombel.tingkat || '',
            rombel.nama_kelas || '',
            rombel.jurusan || '',
            rombel.wali_kelas || '',
            nextAbsen,
            jenisPendaftaran,
            actor.id
          );
          if (Number(s.tahun) === tahun) {
            db.prepare('UPDATE siswa SET kelas_id = ?, updated_at = datetime(\'now\', \'localtime\') WHERE id = ?').run(
              kelasId,
              s.id
            );
          }
          db.prepare(
            `INSERT INTO siswa_log_mutasi (
               jenjang_id, siswa_id, orang_id, aksi, ke_tahun, ke_semester, ke_kelas_nama,
               tanggal_efektif, keterangan, actor_id, actor_nama
             ) VALUES (?, ?, ?, 'PENEMPATAN_ROMBEL', ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
          ).run(
            rombel.jenjang_id,
            s.id,
            s.orang_id ?? null,
            tahun,
            semester,
            `${rombel.tingkat} - ${rombel.nama_kelas}`,
            `Penempatan ke rombel ${rombel.nama_kelas}`,
            actor.id,
            actor.nama
          );
          added++;
        }
        syncKelasStudentCounts(db, kelasId);
      })();
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Gagal menambahkan anggota rombel.' });
    }

    logAudit(
      db,
      actor.id,
      'TAMBAH_ANGGOTA_ROMBEL',
      'santri_kelas',
      kelasId,
      `Menempatkan ${added} siswa ke ${rombel.nama_kelas} (${tahun} ${semester})`,
      rombel.jenjang_id
    );
    res.json({ ok: true, added });
  });

  app.post('/api/akademik/rombel/pindah-rombel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const semester = getSemesterFromReq(req, db, tahun);
    const targetKelasId = Number(req.body?.target_kelas_id);
    const catatan = safeText(req.body?.catatan, 250);
    const siswaIds = Array.isArray(req.body?.siswa_ids)
      ? Array.from(new Set(req.body.siswa_ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)))
      : [];

    if (!Number.isInteger(targetKelasId) || targetKelasId <= 0 || siswaIds.length === 0) {
      return res.status(400).json({ error: 'Pilih siswa dan rombel tujuan yang valid.' });
    }
    const target = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(targetKelasId) as any;
    if (!target || target.jenjang_id !== jenjangId || Number(target.tahun) !== tahun) {
      return res.status(403).json({ error: 'Rombel tujuan harus berada di lembaga dan tahun ajaran yang sama.' });
    }

    const touchedOldKelas = new Set<number>();
    let moved = 0;
    try {
      db.transaction(() => {
        for (const sid of siswaIds) {
          const r = db
            .prepare(
              'SELECT * FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND siswa_id = ? AND tahun = ? AND semester = ?'
            )
            .get(jenjangId, sid, tahun, semester) as any;
          if (!r) throw new Error(`Riwayat siswa ID ${sid} tidak ditemukan pada semester ini.`);
          if (r.kelas_id === targetKelasId) continue;
          if (r.kelas_id) touchedOldKelas.add(Number(r.kelas_id));
          db.prepare(
            `UPDATE siswa_riwayat_rombel
             SET kelas_id = ?,
                 tingkat_snapshot = ?,
                 nama_kelas_snapshot = ?,
                 jurusan_snapshot = ?,
                 wali_kelas_snapshot = ?,
                 updated_at = datetime('now', 'localtime')
             WHERE id = ?`
          ).run(
            targetKelasId,
            target.tingkat || '',
            target.nama_kelas || '',
            target.jurusan || '',
            target.wali_kelas || '',
            r.id
          );
          db.prepare("UPDATE siswa SET kelas_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ? AND jenjang_id = ?").run(
            targetKelasId,
            sid,
            jenjangId
          );
          if (r.orang_id) {
            db.prepare(
              `UPDATE orang_peran_unit SET jabatan_atau_kelas = ?, updated_at = datetime('now', 'localtime')
               WHERE orang_id = ? AND jenjang_id = ? AND peran_kategori IN ('SANTRI', 'SISWA')`
            ).run(target.nama_kelas, r.orang_id, jenjangId);
          }
          db.prepare(
            `INSERT INTO siswa_log_mutasi (
               jenjang_id, siswa_id, orang_id, aksi,
               dari_tahun, dari_semester, dari_kelas_nama,
               ke_tahun, ke_semester, ke_kelas_nama,
               tanggal_efektif, keterangan, actor_id, actor_nama
             ) VALUES (?, ?, ?, 'PINDAH_ROMBEL', ?, ?, ?, ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
          ).run(
            jenjangId,
            sid,
            r.orang_id ?? null,
            tahun,
            semester,
            r.nama_kelas_snapshot ? `${r.tingkat_snapshot} - ${r.nama_kelas_snapshot}` : 'Tanpa Rombel',
            tahun,
            semester,
            `${target.tingkat} - ${target.nama_kelas}`,
            catatan || `Pindah rombel ke ${target.nama_kelas}`,
            actor.id,
            actor.nama
          );
          moved++;
        }
        for (const oldId of touchedOldKelas) syncKelasStudentCounts(db, oldId);
        syncKelasStudentCounts(db, targetKelasId);
      })();
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Gagal memindahkan rombel.' });
    }

    logAudit(db, actor.id, 'PINDAH_ROMBEL', 'santri_kelas', targetKelasId, `Memindahkan ${moved} siswa ke ${target.nama_kelas}`, jenjangId);
    res.json({ ok: true, moved });
  });

  app.post('/api/akademik/rombel/:id/urutkan-absen', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const kelasId = Number(req.params.id);
    const rombel = db.prepare('SELECT id, jenjang_id, tahun, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!rombel) return res.status(404).json({ error: 'Rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const tahun = Number(req.body?.tahun || rombel.tahun);
    const semester = getSemesterFromReq(req, db, tahun);
    const customOrder = Array.isArray(req.body?.order) ? req.body.order : null;

    db.transaction(() => {
      const upd = db.prepare(
        "UPDATE siswa_riwayat_rombel SET nomor_absen = ?, updated_at = datetime('now', 'localtime') WHERE id = ? AND kelas_id = ? AND jenjang_id = ?"
      );
      if (customOrder && customOrder.length > 0) {
        for (const item of customOrder) {
          const rid = Number(item?.riwayat_id);
          const no = Math.max(0, Math.min(999, Math.floor(Number(item?.nomor_absen || 0))));
          if (Number.isInteger(rid) && rid > 0) {
            upd.run(no, rid, kelasId, rombel.jenjang_id);
          }
        }
      } else {
        const rows = db
          .prepare(
            `SELECT r.id
             FROM siswa_riwayat_rombel r
             JOIN siswa s ON s.id = r.siswa_id
             WHERE r.jenjang_id = ? AND r.kelas_id = ? AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF'
             ORDER BY LOWER(s.nama) ASC`
          )
          .all(rombel.jenjang_id, kelasId, tahun, semester) as Array<{ id: number }>;
        rows.forEach((row, idx) => upd.run(idx + 1, row.id, kelasId, rombel.jenjang_id));
      }
    })();

    res.json({ ok: true });
  });

  // ==================== 4. PENEMPATAN & WIZARD KENAIKAN / KELULUSAN ====================
  app.post('/api/akademik/sinkron-riwayat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const semester = getSemesterFromReq(req, db, tahun);
    const result = syncSiswaRiwayatBaseline(db, { jenjangId, tahun, semester });
    res.json({ ok: true, ...result, tahun, semester });
  });

  app.get('/api/akademik/penempatan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasIdRaw = req.query.kelasId ? String(req.query.kelasId) : '';
    const status = req.query.status ? String(req.query.status).toUpperCase() : 'SEMUA';
    const q = safeText(req.query.q, 100).toLowerCase();
    const keTahun = req.query.keTahun ? Number(req.query.keTahun) : tahun + 1;

    if (semester === 'GANJIL') {
      syncSiswaRiwayatBaseline(db, { jenjangId, tahun, semester: 'GANJIL' });
    }

    let sql = `
      SELECT r.*,
             s.nis, s.nisn, s.nik, s.nama, s.jenis_kelamin, s.no_hp, s.nama_ayah, s.nama_ibu,
             s.status as siswa_status,
             COALESCE(s.kategori_santri, 'REGULER') as kategori_santri,
             COALESCE(k.tingkat, r.tingkat_snapshot) as tingkat,
             COALESCE(k.nama_kelas, r.nama_kelas_snapshot) as nama_kelas,
             COALESCE(k.tingkat_urutan, 1) as tingkat_urutan,
             COALESCE(k.tingkat_akhir, 0) as tingkat_akhir
      FROM siswa_riwayat_rombel r
      JOIN siswa s ON s.id = r.siswa_id
      LEFT JOIN santri_kelas k ON k.id = r.kelas_id
      WHERE r.jenjang_id = ? AND r.tahun = ? AND r.semester = ?
    `;
    const params: any[] = [jenjangId, tahun, semester];
    if (kelasIdRaw === 'NONE') {
      sql += ' AND r.kelas_id IS NULL';
    } else if (kelasIdRaw && Number.isInteger(Number(kelasIdRaw)) && Number(kelasIdRaw) > 0) {
      sql += ' AND r.kelas_id = ?';
      params.push(Number(kelasIdRaw));
    }
    if (status && status !== 'SEMUA') {
      sql += ' AND r.status_akhir = ?';
      params.push(status);
    }
    sql += ' ORDER BY COALESCE(k.tingkat_urutan, 99) ASC, COALESCE(k.nama_kelas, r.nama_kelas_snapshot) ASC, CASE WHEN r.nomor_absen > 0 THEN 0 ELSE 1 END ASC, r.nomor_absen ASC, s.nama ASC';

    let rows = db.prepare(sql).all(...params) as any[];
    if (q) {
      rows = rows.filter((r) =>
        [r.nama, r.nis, r.nisn, r.nik, r.nama_kelas, r.tingkat].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
    }

    // Target year rombels for promotion wizard
    const targetRombels = db
      .prepare(
        `SELECT id, tahun, tingkat, nama_kelas, jurusan, ruangan, kapasitas, wali_kelas, tingkat_urutan, tingkat_akhir
         FROM santri_kelas
         WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
         ORDER BY tingkat_urutan ASC, tingkat ASC, nama_kelas ASC`
      )
      .all(jenjangId, keTahun) as any[];

    const sameYearRombels = db
      .prepare(
        `SELECT id, tahun, tingkat, nama_kelas, jurusan, ruangan, kapasitas, wali_kelas, tingkat_urutan, tingkat_akhir
         FROM santri_kelas
         WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
         ORDER BY tingkat_urutan ASC, tingkat ASC, nama_kelas ASC`
      )
      .all(jenjangId, tahun) as any[];

    res.json({ tahun, semester, keTahun, rows, targetRombels, sameYearRombels });
  });

  app.post('/api/akademik/proses-massal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};

    const dariTahun = Number(b.dari_tahun || getTahunFromReq(req));
    const dariSemester = normalizeSemester(b.dari_semester, 'GANJIL');
    const keTahunDefault = Number(b.ke_tahun || dariTahun + 1);
    const keSemesterDefault = normalizeSemester(b.ke_semester, 'GANJIL');
    const tanggalKeputusan = safeText(b.tanggal_keputusan, 20) || new Date().toISOString().slice(0, 10);
    const noSkDefault = safeText(b.no_sk_keputusan, 100);
    const items = Array.isArray(b.items) ? b.items : [];

    if (!Number.isInteger(dariTahun) || dariTahun < 2020 || dariTahun > 2099) {
      return res.status(400).json({ error: 'Tahun ajaran asal tidak valid.' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'Tidak ada siswa yang dipilih untuk diproses.' });
    }
    if (items.length > 1000) {
      return res.status(400).json({ error: 'Maksimal 1.000 siswa dalam satu kali proses massal.' });
    }

    const peranKategori = getPeranKategoriForJenjang(db, jenjangId);

    const summary = {
      lanjut_semester: 0,
      naik_kelas: 0,
      tinggal_kelas: 0,
      lulus: 0,
      mutakharrijin: 0,
      pindah: 0,
      keluar: 0,
      total: 0,
    };
    const touchedKelasIds = new Set<number>();

    const needsNextYear = items.some((it: any) => it?.aksi === 'NAIK_KELAS' || it?.aksi === 'TINGGAL_KELAS');
    if (needsNextYear) {
      if (!Number.isInteger(keTahunDefault) || keTahunDefault < 2020 || keTahunDefault > 2099 || keTahunDefault === dariTahun) {
        return res.status(400).json({
          error: 'Tahun ajaran tujuan untuk Kenaikan / Tinggal Kelas harus berbeda dari tahun asal dan valid (2020–2099).',
        });
      }
      ensureSemestersForYear(db, keTahunDefault);
    }
    ensureSemestersForYear(db, dariTahun);

    try {
      db.transaction(() => {
        const findTargetSiswaByOrang = db.prepare(
          'SELECT id FROM siswa WHERE jenjang_id = ? AND tahun = ? AND orang_id = ? LIMIT 1'
        );
        const findTargetSiswaByIdentity = db.prepare(
          `SELECT id FROM siswa
           WHERE jenjang_id = ? AND tahun = ?
             AND (
               (? != '' AND nisn = ?)
               OR (? != '' AND nik = ?)
               OR (LOWER(nama) = LOWER(?) AND tanggal_lahir = ?)
             )
           LIMIT 1`
        );
        const cloneSiswaStmt = db.prepare(
          `INSERT INTO siswa (
             jenjang_id, tahun, kelas_id, orang_id, nis, nisn, nik, no_kk, nama, jenis_kelamin,
             tempat_lahir, tanggal_lahir, agama, anak_ke, jumlah_saudara,
             alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
             nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali,
             status, foto_path, scan_ktp_path, scan_kk_path, scan_akta_path,
             scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
           ) VALUES (
             ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?,
             'AKTIF', ?, ?, ?, ?, ?, ?, ?
           )`
        );

        for (const rawItem of items) {
          const siswaId = Number(rawItem?.siswa_id);
          const aksi = String(rawItem?.aksi || '').toUpperCase() as AksiAkademik;
          if (!Number.isInteger(siswaId) || siswaId <= 0 || !VALID_AKSI.has(aksi)) {
            throw new Error(`Data aksi tidak valid untuk siswa ID ${rawItem?.siswa_id}.`);
          }

          const siswa = db.prepare('SELECT * FROM siswa WHERE id = ?').get(siswaId) as any;
          if (!siswa || siswa.jenjang_id !== jenjangId) {
            throw new Error(`Siswa ID ${siswaId} tidak ditemukan atau bukan milik lembaga aktif.`);
          }

          // Ensure source riwayat exists
          let srcRiwayat = db
            .prepare(
              'SELECT * FROM siswa_riwayat_rombel WHERE jenjang_id = ? AND siswa_id = ? AND tahun = ? AND semester = ?'
            )
            .get(jenjangId, siswaId, dariTahun, dariSemester) as any;

          if (!srcRiwayat) {
            const kSrc = siswa.kelas_id
              ? (db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(siswa.kelas_id) as any)
              : null;
            const insSrc = db
              .prepare(
                `INSERT INTO siswa_riwayat_rombel (
                   jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
                   tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
                   jenis_pendaftaran, status_akhir, tanggal_masuk
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'BARU', 'AKTIF', ?)`
              )
              .run(
                jenjangId,
                siswaId,
                siswa.orang_id ?? null,
                dariTahun,
                dariSemester,
                siswa.kelas_id ?? null,
                kSrc?.tingkat || '',
                kSrc?.nama_kelas || '',
                kSrc?.jurusan || '',
                kSrc?.wali_kelas || '',
                `${dariTahun}-07-14`
              );
            srcRiwayat = db
              .prepare('SELECT * FROM siswa_riwayat_rombel WHERE id = ?')
              .get(Number(insSrc.lastInsertRowid));
          }

          // Guarantee orang_id exists so longitudinal tracking always links cleanly
          let orangId: number | null = siswa.orang_id ?? srcRiwayat.orang_id ?? null;
          if (!orangId) {
            orangId = upsertCentralPersonForUnit(db, {
              jenjangId,
              peranKategori,
              nama: siswa.nama,
              nik: siswa.nik || '',
              nisn: siswa.nisn || '',
              jenisKelamin: siswa.jenis_kelamin === 'P' ? 'P' : 'L',
              tempatLahir: siswa.tempat_lahir || '',
              tanggalLahir: siswa.tanggal_lahir || '',
              noHp: siswa.no_hp || '',
              alamat: [siswa.alamat, siswa.desa, siswa.kecamatan, siswa.kabupaten].filter(Boolean).join(', '),
              fotoPath: siswa.foto_path || '',
              jabatanAtauKelas: srcRiwayat.nama_kelas_snapshot || 'Peserta Didik',
              nomorIndukUnit: siswa.nis || siswa.nisn || '',
              siswaId: siswa.id,
              tahunMulai: dariTahun,
              statusKeanggotaan: 'AKTIF',
            });
            db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(orangId, siswa.id);
            db.prepare('UPDATE siswa_riwayat_rombel SET orang_id = ? WHERE id = ?').run(orangId, srcRiwayat.id);
          }

          if (srcRiwayat.kelas_id) touchedKelasIds.add(Number(srcRiwayat.kelas_id));
          const dariKelasLabel = srcRiwayat.nama_kelas_snapshot
            ? `${srcRiwayat.tingkat_snapshot} - ${srcRiwayat.nama_kelas_snapshot}`
            : 'Tanpa Rombel';
          const noSk = safeText(rawItem?.no_sk_keputusan, 100) || noSkDefault;
          const noIjazah = safeText(rawItem?.no_ijazah, 100);
          const noSkl = safeText(rawItem?.no_skl, 100);
          const tujuanPindah = safeText(rawItem?.tujuan_pindah, 150);
          const catatan = safeText(rawItem?.catatan, 250);

          if (aksi === 'LANJUT_SEMESTER') {
            const nextSem: SemesterKode = dariSemester === 'GANJIL' ? 'GENAP' : 'GANJIL';
            const targetKelasId = rawItem?.target_kelas_id ? Number(rawItem.target_kelas_id) : srcRiwayat.kelas_id;
            let tKelas: any = null;
            if (targetKelasId) {
              tKelas = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(targetKelasId);
              if (!tKelas || tKelas.jenjang_id !== jenjangId || Number(tKelas.tahun) !== dariTahun) {
                throw new Error(`Rombel tujuan lanjut semester untuk ${siswa.nama} tidak valid.`);
              }
              touchedKelasIds.add(targetKelasId);
            }

            db.prepare(
              `INSERT INTO siswa_riwayat_rombel (
                 jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
                 tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
                 nomor_absen, jenis_pendaftaran, status_akhir, tanggal_masuk, catatan, diproses_oleh, diproses_pada
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LANJUT_SEMESTER', 'AKTIF', ?, ?, ?, datetime('now', 'localtime'))
               ON CONFLICT(jenjang_id, siswa_id, tahun, semester) DO UPDATE SET
                 kelas_id = excluded.kelas_id,
                 tingkat_snapshot = excluded.tingkat_snapshot,
                 nama_kelas_snapshot = excluded.nama_kelas_snapshot,
                 jurusan_snapshot = excluded.jurusan_snapshot,
                 wali_kelas_snapshot = excluded.wali_kelas_snapshot,
                 status_akhir = 'AKTIF',
                 catatan = CASE WHEN excluded.catatan != '' THEN excluded.catatan ELSE siswa_riwayat_rombel.catatan END,
                 updated_at = datetime('now', 'localtime')`
            ).run(
              jenjangId,
              siswaId,
              orangId,
              dariTahun,
              nextSem,
              tKelas ? tKelas.id : null,
              tKelas?.tingkat || '',
              tKelas?.nama_kelas || '',
              tKelas?.jurusan || '',
              tKelas?.wali_kelas || '',
              Number(srcRiwayat.nomor_absen || 0),
              tanggalKeputusan,
              catatan,
              actor.id
            );

            if (tKelas) {
              db.prepare("UPDATE siswa SET kelas_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
                tKelas.id,
                siswaId
              );
            }

            db.prepare(
              `INSERT INTO siswa_log_mutasi (
                 jenjang_id, siswa_id, orang_id, aksi,
                 dari_tahun, dari_semester, dari_kelas_nama,
                 ke_tahun, ke_semester, ke_kelas_nama,
                 tanggal_efektif, nomor_dokumen, keterangan, actor_id, actor_nama
               ) VALUES (?, ?, ?, 'LANJUT_SEMESTER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              jenjangId,
              siswaId,
              orangId,
              dariTahun,
              dariSemester,
              dariKelasLabel,
              dariTahun,
              nextSem,
              tKelas ? `${tKelas.tingkat} - ${tKelas.nama_kelas}` : 'Tanpa Rombel',
              tanggalKeputusan,
              noSk,
              catatan || `Lanjut ke Semester ${nextSem} TA ${dariTahun}/${dariTahun + 1}`,
              actor.id,
              actor.nama
            );
            summary.lanjut_semester++;
          } else if (aksi === 'NAIK_KELAS' || aksi === 'TINGGAL_KELAS') {
            const targetKelasId = rawItem?.target_kelas_id ? Number(rawItem.target_kelas_id) : null;
            let tKelas: any = null;
            if (targetKelasId) {
              tKelas = db.prepare('SELECT * FROM santri_kelas WHERE id = ?').get(targetKelasId);
              if (!tKelas || tKelas.jenjang_id !== jenjangId || Number(tKelas.tahun) !== keTahunDefault) {
                throw new Error(
                  `Rombel tujuan untuk ${siswa.nama} harus milik lembaga aktif di TA ${keTahunDefault}/${keTahunDefault + 1}.`
                );
              }
              touchedKelasIds.add(targetKelasId);
            }

            // 1. Update source riwayat decision (do NOT mutate source siswa.status so archive count stays accurate)
            db.prepare(
              `UPDATE siswa_riwayat_rombel
               SET status_akhir = ?,
                   tanggal_keputusan = ?,
                   no_sk_keputusan = ?,
                   catatan = ?,
                   diproses_oleh = ?,
                   diproses_pada = datetime('now', 'localtime'),
                   updated_at = datetime('now', 'localtime')
               WHERE id = ?`
            ).run(aksi, tanggalKeputusan, noSk, catatan, actor.id, srcRiwayat.id);

            // 2. Clone or reuse siswa row in keTahunDefault
            let nextSiswaId: number | null = null;
            if (orangId) {
              const found = findTargetSiswaByOrang.get(jenjangId, keTahunDefault, orangId) as
                | { id: number }
                | undefined;
              if (found) nextSiswaId = found.id;
            }
            if (!nextSiswaId) {
              const foundId = findTargetSiswaByIdentity.get(
                jenjangId,
                keTahunDefault,
                siswa.nisn || '',
                siswa.nisn || '',
                siswa.nik || '',
                siswa.nik || '',
                siswa.nama,
                siswa.tanggal_lahir || ''
              ) as { id: number } | undefined;
              if (foundId) nextSiswaId = foundId.id;
            }

            if (nextSiswaId) {
              db.prepare(
                `UPDATE siswa
                 SET kelas_id = ?, orang_id = COALESCE(orang_id, ?), status = 'AKTIF',
                     updated_at = datetime('now', 'localtime')
                 WHERE id = ?`
              ).run(tKelas ? tKelas.id : null, orangId, nextSiswaId);
            } else {
              const cloned = cloneSiswaStmt.run(
                jenjangId,
                keTahunDefault,
                tKelas ? tKelas.id : null,
                orangId,
                siswa.nis || '',
                siswa.nisn || '',
                siswa.nik || '',
                siswa.no_kk || '',
                siswa.nama,
                siswa.jenis_kelamin === 'P' ? 'P' : 'L',
                siswa.tempat_lahir || '',
                siswa.tanggal_lahir || '',
                siswa.agama || 'Islam',
                Number(siswa.anak_ke || 1),
                Number(siswa.jumlah_saudara || 1),
                siswa.alamat || '',
                siswa.rt_rw || '',
                siswa.dusun || '',
                siswa.desa || '',
                siswa.kecamatan || '',
                siswa.kabupaten || '',
                siswa.kode_pos || '',
                siswa.no_hp || '',
                siswa.nama_ayah || '',
                siswa.nik_ayah || '',
                siswa.pekerjaan_ayah || '',
                siswa.nama_ibu || '',
                siswa.nik_ibu || '',
                siswa.pekerjaan_ibu || '',
                siswa.nama_wali || '',
                siswa.no_hp_wali || '',
                siswa.foto_path || '',
                siswa.scan_ktp_path || '',
                siswa.scan_kk_path || '',
                siswa.scan_akta_path || '',
                siswa.scan_ijazah_sd_path || '',
                siswa.scan_ijazah_smp_path || '',
                siswa.scan_ijazah_sma_path || ''
              );
              nextSiswaId = Number(cloned.lastInsertRowid);
            }

            // 3. Create/update target riwayat rombel
            db.prepare(
              `INSERT INTO siswa_riwayat_rombel (
                 jenjang_id, siswa_id, orang_id, tahun, semester, kelas_id,
                 tingkat_snapshot, nama_kelas_snapshot, jurusan_snapshot, wali_kelas_snapshot,
                 nomor_absen, jenis_pendaftaran, status_akhir, tanggal_masuk, no_sk_keputusan, catatan,
                 diproses_oleh, diproses_pada
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'AKTIF', ?, ?, ?, ?, datetime('now', 'localtime'))
               ON CONFLICT(jenjang_id, siswa_id, tahun, semester) DO UPDATE SET
                 kelas_id = excluded.kelas_id,
                 tingkat_snapshot = excluded.tingkat_snapshot,
                 nama_kelas_snapshot = excluded.nama_kelas_snapshot,
                 jurusan_snapshot = excluded.jurusan_snapshot,
                 wali_kelas_snapshot = excluded.wali_kelas_snapshot,
                 jenis_pendaftaran = excluded.jenis_pendaftaran,
                 status_akhir = 'AKTIF',
                 updated_at = datetime('now', 'localtime')`
            ).run(
              jenjangId,
              nextSiswaId,
              orangId,
              keTahunDefault,
              keSemesterDefault,
              tKelas ? tKelas.id : null,
              tKelas?.tingkat || '',
              tKelas?.nama_kelas || '',
              tKelas?.jurusan || '',
              tKelas?.wali_kelas || '',
              aksi,
              tanggalKeputusan,
              noSk,
              catatan,
              actor.id
            );

            // 4. Keep central registry pointing to current active role/class
            if (orangId) {
              db.prepare(
                `UPDATE orang_peran_unit
                 SET jabatan_atau_kelas = ?, siswa_id = ?, status_keanggotaan = 'AKTIF',
                     updated_at = datetime('now', 'localtime')
                 WHERE orang_id = ? AND jenjang_id = ? AND peran_kategori IN ('SANTRI', 'SISWA')`
              ).run(tKelas?.nama_kelas || 'Peserta Didik', nextSiswaId, orangId, jenjangId);
            }

            db.prepare(
              `INSERT INTO siswa_log_mutasi (
                 jenjang_id, siswa_id, orang_id, aksi,
                 dari_tahun, dari_semester, dari_kelas_nama,
                 ke_tahun, ke_semester, ke_kelas_nama,
                 tanggal_efektif, nomor_dokumen, keterangan, actor_id, actor_nama
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              jenjangId,
              nextSiswaId,
              orangId,
              aksi,
              dariTahun,
              dariSemester,
              dariKelasLabel,
              keTahunDefault,
              keSemesterDefault,
              tKelas ? `${tKelas.tingkat} - ${tKelas.nama_kelas}` : 'Belum Ditempatkan',
              tanggalKeputusan,
              noSk,
              catatan ||
                (aksi === 'NAIK_KELAS'
                  ? `Naik kelas ke ${tKelas?.nama_kelas || 'TA baru'}`
                  : `Tinggal kelas / mengulang di ${tKelas?.nama_kelas || 'tingkat sama'}`),
              actor.id,
              actor.nama
            );

            if (aksi === 'NAIK_KELAS') summary.naik_kelas++;
            else summary.tinggal_kelas++;
          } else {
            // Terminal transitions: LULUS | PINDAH | KELUAR
            const siswaStatusTarget = aksi === 'LULUS' ? 'LULUS' : aksi === 'PINDAH' ? 'PINDAH' : 'NONAKTIF';
            const logAksi = aksi === 'LULUS' ? 'LULUS' : aksi === 'PINDAH' ? 'PINDAH_KELUAR' : 'KELUAR_DO';

            db.prepare(
              `UPDATE siswa_riwayat_rombel
               SET status_akhir = ?,
                   tanggal_keputusan = ?,
                   no_sk_keputusan = ?,
                   no_ijazah = ?,
                   no_skl = ?,
                   tujuan_pindah = ?,
                   catatan = ?,
                   diproses_oleh = ?,
                   diproses_pada = datetime('now', 'localtime'),
                   updated_at = datetime('now', 'localtime')
               WHERE id = ?`
            ).run(aksi, tanggalKeputusan, noSk, noIjazah, noSkl, tujuanPindah, catatan, actor.id, srcRiwayat.id);

            db.prepare("UPDATE siswa SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
              siswaStatusTarget,
              siswaId
            );

            if (orangId) {
              db.prepare(
                `UPDATE orang_peran_unit
                 SET status_keanggotaan = ?, updated_at = datetime('now', 'localtime')
                 WHERE orang_id = ? AND jenjang_id = ? AND peran_kategori IN ('SANTRI', 'SISWA')`
              ).run(siswaStatusTarget, orangId, jenjangId);
            }

            db.prepare(
              `INSERT INTO siswa_log_mutasi (
                 jenjang_id, siswa_id, orang_id, aksi,
                 dari_tahun, dari_semester, dari_kelas_nama,
                 tanggal_efektif, nomor_dokumen, keterangan, actor_id, actor_nama
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              jenjangId,
              siswaId,
              orangId,
              logAksi,
              dariTahun,
              dariSemester,
              dariKelasLabel,
              tanggalKeputusan,
              noIjazah || noSkl || noSk,
              [tujuanPindah ? `Tujuan: ${tujuanPindah}` : '', catatan].filter(Boolean).join(' · ') ||
                (aksi === 'LULUS' ? 'Dinyatakan Lulus / Alumni' : aksi === 'PINDAH' ? 'Pindah / Mutasi Keluar' : 'Keluar / Nonaktif'),
              actor.id,
              actor.nama
            );

            if (aksi === 'LULUS') {
              summary.lulus++;
              if (rawItem?.lanjut_mutakharrijin) {
                registerSantriMutakharrijin(db, {
                  sourceSiswaId: siswaId,
                  tahun: dariTahun,
                  semester: dariSemester,
                  ponpesKamarId: rawItem?.ponpes_kamar_id ? Number(rawItem.ponpes_kamar_id) : null,
                  catatan: catatan || `Lulus & mengabdi sebagai Santri Mutakharrijīn + Madin Wustha (Alfiyah)`,
                  actorId: actor.id,
                  actorName: actor.nama || actor.username || '',
                });
                summary.mutakharrijin++;
              }
            } else if (aksi === 'PINDAH') summary.pindah++;
            else summary.keluar++;
          }

          summary.total++;
        }

        for (const kid of touchedKelasIds) {
          syncKelasStudentCounts(db, kid);
        }
      })();
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Proses massal dibatalkan karena terjadi kesalahan validasi.' });
    }

    logAudit(
      db,
      actor.id,
      'PROSES_AKADEMIK_MASSAL',
      'siswa_riwayat_rombel',
      jenjangId,
      `Proses massal ${summary.total} siswa (Naik:${summary.naik_kelas}, Tinggal:${summary.tinggal_kelas}, LanjutSmt:${summary.lanjut_semester}, Lulus:${summary.lulus}, Pindah:${summary.pindah}, Keluar:${summary.keluar})`,
      jenjangId
    );
    res.json({ ok: true, summary });
  });

  app.post('/api/akademik/batalkan-status', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const riwayatId = Number(req.body?.riwayat_id);
    const alasan = safeText(req.body?.alasan, 250) || 'Diaktifkan kembali oleh operator';
    if (!Number.isInteger(riwayatId) || riwayatId <= 0) {
      return res.status(400).json({ error: 'ID riwayat tidak valid.' });
    }
    const r = db.prepare('SELECT * FROM siswa_riwayat_rombel WHERE id = ?').get(riwayatId) as any;
    if (!r) return res.status(404).json({ error: 'Data riwayat tidak ditemukan.' });
    if (!assertRecordJenjang(actor, r.jenjang_id, res)) return;

    db.transaction(() => {
      db.prepare(
        `UPDATE siswa_riwayat_rombel
         SET status_akhir = 'AKTIF',
             catatan = ?,
             diproses_oleh = ?,
             diproses_pada = datetime('now', 'localtime'),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(alasan, actor.id, riwayatId);
      db.prepare("UPDATE siswa SET status = 'AKTIF', updated_at = datetime('now', 'localtime') WHERE id = ?").run(
        r.siswa_id
      );
      if (r.orang_id) {
        db.prepare(
          `UPDATE orang_peran_unit
           SET status_keanggotaan = 'AKTIF', updated_at = datetime('now', 'localtime')
           WHERE orang_id = ? AND jenjang_id = ? AND peran_kategori IN ('SANTRI', 'SISWA')`
        ).run(r.orang_id, r.jenjang_id);
      }
      if (r.kelas_id) syncKelasStudentCounts(db, r.kelas_id);
      db.prepare(
        `INSERT INTO siswa_log_mutasi (
           jenjang_id, siswa_id, orang_id, aksi,
           dari_tahun, dari_semester, dari_kelas_nama,
           ke_tahun, ke_semester, ke_kelas_nama,
           tanggal_efektif, keterangan, actor_id, actor_nama
         ) VALUES (?, ?, ?, 'AKTIFKAN_KEMBALI', ?, ?, ?, ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
      ).run(
        r.jenjang_id,
        r.siswa_id,
        r.orang_id ?? null,
        r.tahun,
        r.semester,
        r.nama_kelas_snapshot || 'Tanpa Rombel',
        r.tahun,
        r.semester,
        r.nama_kelas_snapshot || 'Tanpa Rombel',
        `Batal status ${r.status_akhir}: ${alasan}`,
        actor.id,
        actor.nama
      );
    })();

    logAudit(
      db,
      actor.id,
      'AKTIFKAN_KEMBALI_SISWA',
      'siswa_riwayat_rombel',
      riwayatId,
      `Mengaktifkan kembali siswa ID ${r.siswa_id} dari status ${r.status_akhir}`,
      r.jenjang_id
    );
    res.json({ ok: true });
  });

  // ==================== 5. ALUMNI, MUTASI & RIWAYAT PERJALANAN SISWA ====================
  app.get('/api/akademik/alumni', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const filterTahun = req.query.tahunLulus ? Number(req.query.tahunLulus) : null;
    const q = safeText(req.query.q, 100).toLowerCase();

    let sql = `
      SELECT r.*, s.nis, s.nisn, s.nik, s.nama, s.jenis_kelamin, s.tempat_lahir, s.tanggal_lahir,
             s.no_hp, s.nama_ayah, s.nama_ibu, s.alamat, s.desa, s.kecamatan,
             ta.tahun_ajaran
      FROM siswa_riwayat_rombel r
      JOIN siswa s ON s.id = r.siswa_id
      LEFT JOIN tahun_anggaran ta ON ta.tahun = r.tahun
      WHERE r.jenjang_id = ? AND r.status_akhir = 'LULUS'
    `;
    const params: any[] = [jenjangId];
    if (filterTahun && Number.isInteger(filterTahun) && filterTahun >= 2020) {
      sql += ' AND r.tahun = ?';
      params.push(filterTahun);
    }
    sql += ' ORDER BY r.tahun DESC, r.nama_kelas_snapshot ASC, s.nama ASC';

    let rows = db.prepare(sql).all(...params) as any[];
    if (q) {
      rows = rows.filter((r) =>
        [r.nama, r.nis, r.nisn, r.no_ijazah, r.no_skl, r.tujuan_pindah, r.nama_kelas_snapshot].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
    }

    // Detect internal Yayasan continuation via orang_id strictly scoped to actor's authorized units
    const otherAllowedIds =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? null
        : actor.allowed_jenjang_ids.filter((id) => id !== jenjangId);

    const findContinuationAll = db.prepare(
      `SELECT DISTINCT j.kode, j.nama_singkat, op.status_keanggotaan, op.jabatan_atau_kelas
       FROM orang_peran_unit op
       JOIN jenjang j ON j.id = op.jenjang_id
       WHERE op.orang_id = ? AND op.jenjang_id != ? AND op.peran_kategori IN ('SANTRI', 'SISWA')`
    );
    const findContinuationScoped =
      otherAllowedIds && otherAllowedIds.length > 0
        ? db.prepare(
            `SELECT DISTINCT j.kode, j.nama_singkat, op.status_keanggotaan, op.jabatan_atau_kelas
             FROM orang_peran_unit op
             JOIN jenjang j ON j.id = op.jenjang_id
             WHERE op.orang_id = ? AND op.jenjang_id IN (${otherAllowedIds.map(() => '?').join(', ')})
               AND op.peran_kategori IN ('SANTRI', 'SISWA')`
          )
        : null;

    const enriched = rows.map((r) => ({
      ...r,
      lanjut_internal: !r.orang_id
        ? []
        : actor.role === 'SUPER_ADMIN_YAYASAN'
        ? findContinuationAll.all(r.orang_id, jenjangId)
        : findContinuationScoped && otherAllowedIds
        ? findContinuationScoped.all(r.orang_id, ...otherAllowedIds)
        : [],
    }));

    const tahunOptions = db
      .prepare(
        `SELECT DISTINCT tahun FROM siswa_riwayat_rombel
         WHERE jenjang_id = ? AND status_akhir = 'LULUS' ORDER BY tahun DESC`
      )
      .all(jenjangId)
      .map((x: any) => x.tahun);

    res.json({ rows: enriched, tahunOptions });
  });

  app.put('/api/akademik/alumni/:riwayatId', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const riwayatId = Number(req.params.riwayatId);
    const prev = db.prepare('SELECT * FROM siswa_riwayat_rombel WHERE id = ?').get(riwayatId) as any;
    if (!prev) return res.status(404).json({ error: 'Data alumni tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const b = req.body || {};
    db.prepare(
      `UPDATE siswa_riwayat_rombel
       SET no_ijazah = ?,
           no_skl = ?,
           no_sk_keputusan = ?,
           tanggal_keputusan = ?,
           tujuan_pindah = ?,
           catatan = ?,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      safeText(b.no_ijazah ?? prev.no_ijazah, 100),
      safeText(b.no_skl ?? prev.no_skl, 100),
      safeText(b.no_sk_keputusan ?? prev.no_sk_keputusan, 100),
      safeText(b.tanggal_keputusan ?? prev.tanggal_keputusan, 20),
      safeText(b.tujuan_pindah ?? prev.tujuan_pindah, 150),
      safeText(b.catatan ?? prev.catatan, 250),
      riwayatId
    );
    logAudit(db, actor.id, 'UBAH_DATA_ALUMNI', 'siswa_riwayat_rombel', riwayatId, `Memperbarui data ijazah/kelulusan riwayat ID ${riwayatId}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/akademik/mutasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const q = safeText(req.query.q, 100).toLowerCase();
    const limit = Math.min(300, Math.max(20, Number(req.query.limit || 150)));

    let keluarRows = db
      .prepare(
        `SELECT r.*, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.no_hp, s.nama_ayah, s.nama_ibu,
                ta.tahun_ajaran
         FROM siswa_riwayat_rombel r
         JOIN siswa s ON s.id = r.siswa_id
         LEFT JOIN tahun_anggaran ta ON ta.tahun = r.tahun
         WHERE r.jenjang_id = ? AND r.status_akhir IN ('PINDAH', 'KELUAR', 'NONAKTIF')
         ORDER BY r.tanggal_keputusan DESC, r.tahun DESC, s.nama ASC`
      )
      .all(jenjangId) as any[];

    let logs = db
      .prepare(
        `SELECT l.*, s.nama as siswa_nama, s.nis, s.nisn
         FROM siswa_log_mutasi l
         LEFT JOIN siswa s ON s.id = l.siswa_id
         WHERE l.jenjang_id = ?
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT ?`
      )
      .all(jenjangId, limit) as any[];

    if (q) {
      keluarRows = keluarRows.filter((r) =>
        [r.nama, r.nis, r.nisn, r.tujuan_pindah, r.no_sk_keputusan, r.nama_kelas_snapshot].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
      logs = logs.filter((l) =>
        [l.siswa_nama, l.nis, l.nisn, l.aksi, l.dari_kelas_nama, l.ke_kelas_nama, l.keterangan, l.nomor_dokumen].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
    }

    res.json({ keluarRows, logs });
  });

  app.get('/api/akademik/siswa/:id/riwayat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const siswaId = Number(req.params.id);
    if (!Number.isInteger(siswaId) || siswaId <= 0) return res.status(400).json({ error: 'ID siswa tidak valid.' });
    const siswa = db.prepare('SELECT * FROM siswa WHERE id = ?').get(siswaId) as any;
    if (!siswa) return res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
    if (!assertRecordJenjang(actor, siswa.jenjang_id, res)) return;

    const allowedIds =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? null
        : actor.allowed_jenjang_ids;

    let riwayat: any[] = [];
    let logs: any[] = [];
    if (siswa.orang_id) {
      if (allowedIds) {
        const ph = allowedIds.map(() => '?').join(', ');
        riwayat = db
          .prepare(
            `SELECT r.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama, ta.tahun_ajaran
             FROM siswa_riwayat_rombel r
             JOIN jenjang j ON j.id = r.jenjang_id
             LEFT JOIN tahun_anggaran ta ON ta.tahun = r.tahun
             WHERE r.orang_id = ? AND r.jenjang_id IN (${ph})
             ORDER BY r.tahun DESC, CASE r.semester WHEN 'GENAP' THEN 2 ELSE 1 END DESC, j.id ASC`
          )
          .all(siswa.orang_id, ...allowedIds);
        logs = db
          .prepare(
            `SELECT l.*, j.nama_singkat as jenjang_nama
             FROM siswa_log_mutasi l
             JOIN jenjang j ON j.id = l.jenjang_id
             WHERE l.orang_id = ? AND l.jenjang_id IN (${ph})
             ORDER BY l.created_at DESC, l.id DESC`
          )
          .all(siswa.orang_id, ...allowedIds);
      } else {
        riwayat = db
          .prepare(
            `SELECT r.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama, ta.tahun_ajaran
             FROM siswa_riwayat_rombel r
             JOIN jenjang j ON j.id = r.jenjang_id
             LEFT JOIN tahun_anggaran ta ON ta.tahun = r.tahun
             WHERE r.orang_id = ?
             ORDER BY r.tahun DESC, CASE r.semester WHEN 'GENAP' THEN 2 ELSE 1 END DESC, j.id ASC`
          )
          .all(siswa.orang_id);
        logs = db
          .prepare(
            `SELECT l.*, j.nama_singkat as jenjang_nama
             FROM siswa_log_mutasi l
             JOIN jenjang j ON j.id = l.jenjang_id
             WHERE l.orang_id = ?
             ORDER BY l.created_at DESC, l.id DESC`
          )
          .all(siswa.orang_id);
      }
    } else {
      riwayat = db
        .prepare(
          `SELECT r.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama, ta.tahun_ajaran
           FROM siswa_riwayat_rombel r
           JOIN jenjang j ON j.id = r.jenjang_id
           LEFT JOIN tahun_anggaran ta ON ta.tahun = r.tahun
           WHERE r.siswa_id = ?
           ORDER BY r.tahun DESC, CASE r.semester WHEN 'GENAP' THEN 2 ELSE 1 END DESC`
        )
        .all(siswaId);
      logs = db
        .prepare(
          `SELECT l.*, j.nama_singkat as jenjang_nama
           FROM siswa_log_mutasi l
           JOIN jenjang j ON j.id = l.jenjang_id
           WHERE l.siswa_id = ?
           ORDER BY l.created_at DESC, l.id DESC`
        )
        .all(siswaId);
    }

    res.json({ siswa, riwayat, logs });
  });

  // ==================== 6. EXPORT EXCEL AKADEMIK ====================
  app.get('/api/akademik/export-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    const jRow = db.prepare('SELECT kode, nama_singkat, nama FROM jenjang WHERE id = ?').get(jenjangId) as
      | { kode: string; nama_singkat: string; nama: string }
      | undefined;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIM YAYASAN BHAKTI';

    // Sheet 1: Rekap Rombel
    const wsRombel = wb.addWorksheet('Rekap Rombel');
    wsRombel.addRow([`REKAP KELAS & ROMBEL — ${jRow?.nama || 'LEMBAGA'}`]);
    wsRombel.addRow([`Tahun Ajaran ${tahun}/${tahun + 1} — Semester ${semester}`]);
    wsRombel.addRow([]);
    const hdr1 = wsRombel.addRow([
      'No', 'Urutan', 'Tingkat', 'Nama Rombel', 'Jurusan / Asrama', 'Ruangan',
      'Wali Kelas', 'Kurikulum', 'Kapasitas', 'Putra (L)', 'Putri (P)', 'Total Aktif', 'Tingkat Akhir',
    ]);
    hdr1.font = { bold: true };
    const rombels = db
      .prepare(
        `SELECT k.*,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r JOIN siswa s ON s.id = r.siswa_id
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'L') as l_cnt,
                (SELECT COUNT(*) FROM siswa_riwayat_rombel r JOIN siswa s ON s.id = r.siswa_id
                 WHERE r.kelas_id = k.id AND r.tahun = ? AND r.semester = ? AND r.status_akhir = 'AKTIF' AND s.jenis_kelamin = 'P') as p_cnt
         FROM santri_kelas k
         WHERE k.jenjang_id = ? AND k.tahun = ?
         ORDER BY k.tingkat_urutan ASC, k.nama_kelas ASC`
      )
      .all(tahun, semester, tahun, semester, jenjangId, tahun) as any[];
    rombels.forEach((r, i) => {
      wsRombel.addRow([
        i + 1,
        Number(r.tingkat_urutan || 1),
        sanitizeExcelCell(r.tingkat),
        sanitizeExcelCell(r.nama_kelas),
        sanitizeExcelCell(r.jurusan || '-'),
        sanitizeExcelCell(r.ruangan || '-'),
        sanitizeExcelCell(r.wali_kelas || '-'),
        sanitizeExcelCell(r.kurikulum || '-'),
        Number(r.kapasitas || 36),
        Number(r.l_cnt || 0),
        Number(r.p_cnt || 0),
        Number(r.l_cnt || 0) + Number(r.p_cnt || 0),
        r.tingkat_akhir ? 'Ya' : 'Tidak',
      ]);
    });

    // Sheet 2: Penempatan Siswa Semester Ini
    const wsPen = wb.addWorksheet('Penempatan Siswa');
    wsPen.addRow([`DAFTAR PENEMPATAN SISWA — ${jRow?.nama_singkat || 'UNIT'} (TA ${tahun}/${tahun + 1} - ${semester})`]);
    wsPen.addRow([]);
    const hdr2 = wsPen.addRow([
      'No', 'Absen', 'NIS', 'NISN', 'Nama Lengkap', 'L/P', 'Tingkat', 'Rombel',
      'Jenis Pendaftaran', 'Status Akhir', 'No. SK / Keputusan', 'Tanggal Keputusan', 'Catatan',
    ]);
    hdr2.font = { bold: true };
    const penRows = db
      .prepare(
        `SELECT r.*, s.nis, s.nisn, s.nama, s.jenis_kelamin
         FROM siswa_riwayat_rombel r
         JOIN siswa s ON s.id = r.siswa_id
         WHERE r.jenjang_id = ? AND r.tahun = ? AND r.semester = ?
         ORDER BY r.tingkat_snapshot ASC, r.nama_kelas_snapshot ASC, r.nomor_absen ASC, s.nama ASC`
      )
      .all(jenjangId, tahun, semester) as any[];
    penRows.forEach((r, i) => {
      wsPen.addRow([
        i + 1,
        Number(r.nomor_absen || 0) || '',
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.nisn || ''),
        sanitizeExcelCell(r.nama || ''),
        sanitizeExcelCell(r.jenis_kelamin || ''),
        sanitizeExcelCell(r.tingkat_snapshot || ''),
        sanitizeExcelCell(r.nama_kelas_snapshot || 'Tanpa Rombel'),
        sanitizeExcelCell(r.jenis_pendaftaran || ''),
        sanitizeExcelCell(r.status_akhir || ''),
        sanitizeExcelCell(r.no_sk_keputusan || ''),
        sanitizeExcelCell(r.tanggal_keputusan || ''),
        sanitizeExcelCell(r.catatan || ''),
      ]);
    });

    // Sheet 3: Alumni & Lulusan
    const wsAlu = wb.addWorksheet('Alumni & Lulusan');
    wsAlu.addRow([`ARSIP ALUMNI / LULUSAN — ${jRow?.nama_singkat || 'UNIT'}`]);
    wsAlu.addRow([]);
    const hdr3 = wsAlu.addRow([
      'No', 'Tahun Lulus', 'NIS', 'NISN', 'Nama Lengkap', 'L/P', 'Kelas Terakhir',
      'No. Ijazah', 'No. SKL', 'No. SK Kelulusan', 'Tanggal Lulus', 'Melanjutkan Ke', 'Catatan',
    ]);
    hdr3.font = { bold: true };
    const alumniRows = db
      .prepare(
        `SELECT r.*, s.nis, s.nisn, s.nama, s.jenis_kelamin
         FROM siswa_riwayat_rombel r
         JOIN siswa s ON s.id = r.siswa_id
         WHERE r.jenjang_id = ? AND r.status_akhir = 'LULUS'
         ORDER BY r.tahun DESC, s.nama ASC`
      )
      .all(jenjangId) as any[];
    alumniRows.forEach((r, i) => {
      wsAlu.addRow([
        i + 1,
        `${r.tahun}/${Number(r.tahun) + 1}`,
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.nisn || ''),
        sanitizeExcelCell(r.nama || ''),
        sanitizeExcelCell(r.jenis_kelamin || ''),
        sanitizeExcelCell(r.nama_kelas_snapshot || ''),
        sanitizeExcelCell(r.no_ijazah || ''),
        sanitizeExcelCell(r.no_skl || ''),
        sanitizeExcelCell(r.no_sk_keputusan || ''),
        sanitizeExcelCell(r.tanggal_keputusan || ''),
        sanitizeExcelCell(r.tujuan_pindah || ''),
        sanitizeExcelCell(r.catatan || ''),
      ]);
    });

    for (const ws of [wsRombel, wsPen, wsAlu]) {
      ws.columns.forEach((col) => {
        col.width = Math.max(12, Math.min(34, (col.width || 16)));
      });
      ws.getRow(1).font = { bold: true, size: 13 };
    }

    const token = safeFilenameToken(jRow?.kode || 'UNIT');
    const filename = `Tata_Kelola_Siswa_${token}_${tahun}_${semester}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // 1-click set Ketua Kamar for Pondok Pesantren (or any class leader)
  app.post('/api/akademik/rombel/:id/set-ketua-kamar', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const kelasId = Number(req.params.id);
    if (!Number.isInteger(kelasId) || kelasId <= 0) return res.status(400).json({ error: 'ID kamar/rombel tidak valid.' });
    const rombel = db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!rombel) return res.status(404).json({ error: 'Kamar/rombel tidak ditemukan.' });
    if (!assertRecordJenjang(actor, rombel.jenjang_id, res)) return;

    const siswaIdRaw = req.body?.siswa_id;
    let ketuaId: number | null = null;
    let ketuaNama = safeText(req.body?.nama || req.body?.ketua_kamar_nama, 120);
    if (siswaIdRaw && Number(siswaIdRaw) > 0) {
      const s = db.prepare('SELECT id, jenjang_id, nama FROM siswa WHERE id = ?').get(Number(siswaIdRaw)) as
        | { id: number; jenjang_id: number; nama: string }
        | undefined;
      if (!s || s.jenjang_id !== rombel.jenjang_id) {
        return res.status(403).json({ error: 'Santri yang dipilih bukan milik lembaga ini.' });
      }
      ketuaId = s.id;
      ketuaNama = s.nama;
    }

    db.prepare('UPDATE santri_kelas SET ketua_kamar_siswa_id = ?, ketua_kamar_nama = ? WHERE id = ?').run(
      ketuaId,
      ketuaNama,
      kelasId
    );
    logAudit(
      db,
      actor.id,
      'SET_KETUA_KAMAR',
      'santri_kelas',
      kelasId,
      `Menetapkan ketua kamar ${ketuaNama || '(dikosongkan)'} pada ${rombel.tingkat} ${rombel.nama_kelas}`,
      rombel.jenjang_id
    );
    res.json({ ok: true, ketua_kamar_siswa_id: ketuaId, ketua_kamar_nama: ketuaNama });
  });

  // Pondok Pesantren: list kamar options & WST Alfiyah option for graduation / Mutakharrijin dialogs
  app.get('/api/ponpes/kamar-options', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const ponpes = db.prepare("SELECT id FROM jenjang WHERE UPPER(kode) = 'PONPES' LIMIT 1").get() as { id: number } | undefined;
    const wst = db.prepare("SELECT id FROM jenjang WHERE UPPER(kode) = 'WST' LIMIT 1").get() as { id: number } | undefined;
    const kamarList = ponpes
      ? (db
          .prepare(
            `SELECT id, tingkat, nama_kelas, kapasitas, ketua_kamar_nama
             FROM santri_kelas
             WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1
             ORDER BY tingkat_urutan ASC, tingkat ASC, nama_kelas ASC`
          )
          .all(ponpes.id, tahun) as Array<{ id: number; tingkat: string; nama_kelas: string; kapasitas: number; ketua_kamar_nama: string }>)
          .map((k) => ({ ...k, label: formatServerRombelLabel(k.tingkat, k.nama_kelas, 'PONPES') }))
      : [];
    const wstKelasList = wst
      ? (db
          .prepare(
            `SELECT id, tingkat, nama_kelas, tingkat_urutan, tingkat_akhir
             FROM santri_kelas
             WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1
             ORDER BY tingkat_urutan DESC, nama_kelas ASC`
          )
          .all(wst.id, tahun) as any[])
      : [];
    res.json({ tahun, kamarList, wstKelasList });
  });

  // Pondok Pesantren: list Santri Mutakharrijin & candidates (alumni / active students)
  app.get('/api/ponpes/mutakharrijin', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const ponpes = db.prepare("SELECT id FROM jenjang WHERE UPPER(kode) = 'PONPES' LIMIT 1").get() as { id: number } | undefined;
    const wst = db.prepare("SELECT id FROM jenjang WHERE UPPER(kode) = 'WST' LIMIT 1").get() as { id: number } | undefined;
    if (!ponpes) return res.json({ rows: [], items: [], candidates: [] });

    const rawItems = db
      .prepare(
        `SELECT s.id, s.orang_id, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.status, s.kategori_santri,
                k.id as kamar_id, k.tingkat as kamar_pondok, k.nama_kelas as kamar_nama,
                ws.nis as wst_nis, wk.tingkat as wst_tingkat, wk.nama_kelas as wst_kelas_nama
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         LEFT JOIN siswa ws ON ws.orang_id = s.orang_id AND ws.jenjang_id = ? AND ws.tahun = s.tahun
         LEFT JOIN santri_kelas wk ON wk.id = ws.kelas_id
         WHERE s.jenjang_id = ? AND s.tahun = ? AND COALESCE(s.kategori_santri, 'REGULER') = 'MUTAKHARRIJIN'
         ORDER BY s.nama ASC`
      )
      .all(wst?.id ?? -1, ponpes.id, tahun) as any[];

    const rows = rawItems.map((m) => ({
      ...m,
      kamar_label: m.kamar_pondok || m.kamar_nama ? formatServerRombelLabel(m.kamar_pondok, m.kamar_nama, 'PONPES') : '',
      wst_kelas_label:
        m.wst_tingkat || m.wst_kelas_nama ? formatServerRombelLabel(m.wst_tingkat, m.wst_kelas_nama, 'WST') : '',
    }));

    const candidates = db
      .prepare(
        `SELECT s.id, s.orang_id, s.nama, s.jenis_kelamin, s.nis, s.nisn, s.status,
                j.kode as jenjang_kode, j.nama_singkat as jenjang_nama
         FROM siswa s
         JOIN jenjang j ON j.id = s.jenjang_id
         WHERE UPPER(j.kode) IN ('MTS', 'MA', 'SMK', 'PKBM', 'PONPES')
           AND s.tahun = ?
           AND COALESCE(s.kategori_santri, 'REGULER') != 'MUTAKHARRIJIN'
         ORDER BY CASE WHEN s.status = 'LULUS' THEN 0 ELSE 1 END, s.nama ASC
         LIMIT 200`
      )
      .all(tahun);

    res.json({ rows, items: rows, candidates });
  });

  // Pondok Pesantren: register/promote student as Santri Mutakharrijin + auto-enroll in WST Alfiyah
  app.post('/api/ponpes/mutakharrijin', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_AKADEMIK_ROLES, res)) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const semester = getSemesterFromReq(req, db, tahun);
    const sourceSiswaId = Number(req.body?.source_siswa_id);
    if (!Number.isInteger(sourceSiswaId) || sourceSiswaId <= 0) {
      return res.status(400).json({ error: 'Pilih santri/siswa yang akan didaftarkan sebagai Santri Mutakharrijīn.' });
    }
    const src = db.prepare('SELECT id, jenjang_id FROM siswa WHERE id = ?').get(sourceSiswaId) as
      | { id: number; jenjang_id: number }
      | undefined;
    if (!src) return res.status(404).json({ error: 'Data santri/siswa tidak ditemukan.' });
    if (!assertRecordJenjang(actor, src.jenjang_id, res)) return;

    try {
      const outcome = db.transaction(() =>
        registerSantriMutakharrijin(db, {
          sourceSiswaId,
          tahun,
          semester,
          ponpesKamarId: req.body?.ponpes_kamar_id ? Number(req.body.ponpes_kamar_id) : null,
          wstKelasId: req.body?.wst_kelas_id ? Number(req.body.wst_kelas_id) : null,
          catatan: safeText(req.body?.catatan, 250),
          actorId: actor.id,
          actorName: actor.nama || actor.username || '',
        })
      )();
      res.json({ ok: true, outcome });
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Gagal mendaftarkan Santri Mutakharrijīn.' });
    }
  });

  registerDaftarNilaiHarianRoutes(app);
}
