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
import { getSemesterFromReq, normalizeSemester, type SemesterKode } from './akademik.ts';
import { drawUploadedKopPdf } from './kopHelper.ts';

const WRITE_PENILAIAN_ROLES: UserRole[] = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS'];
const VALID_PRESENSI = new Set(['H', 'S', 'I', 'A']);
const VALID_KEPUTUSAN = new Set(['', 'LANJUT', 'NAIK_KELAS', 'TINGGAL_KELAS', 'LULUS', 'TIDAK_LULUS']);

const BULAN_NAMA = [
  '',
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function safeText(v: unknown, maxLen = 300): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function safeScore(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const clamped = Math.max(0, Math.min(100, Math.round(n * 10) / 10));
  return clamped;
}

function safeIntNonNeg(v: unknown, max = 365): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(max, n);
}

function isValidIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function safeFilenameToken(raw: string): string {
  return String(raw || 'UNIT').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'UNIT';
}

function sanitizeExcelCell(v: unknown): string | number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

function formatTglIndo(iso: string | null | undefined): string {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '-';
  const monthIdx = Number(m[2]);
  return `${Number(m[3])} ${BULAN_NAMA[monthIdx] || m[2]} ${m[1]}`;
}

export interface NilaiBobotConfig {
  bobot_tugas: number;
  bobot_uh: number;
  bobot_pts: number;
  bobot_pas: number;
  skala_a: number;
  skala_b: number;
  skala_c: number;
}

const DEFAULT_BOBOT: NilaiBobotConfig = {
  bobot_tugas: 25,
  bobot_uh: 25,
  bobot_pts: 20,
  bobot_pas: 30,
  skala_a: 90,
  skala_b: 80,
  skala_c: 70,
};

function getOrDefaultBobot(db: Database.Database, jenjangId: number, tahun: number, semester: SemesterKode): NilaiBobotConfig {
  const row = db
    .prepare(
      `SELECT bobot_tugas, bobot_uh, bobot_pts, bobot_pas, skala_a, skala_b, skala_c
       FROM nilai_bobot
       WHERE jenjang_id = ? AND tahun = ? AND semester = ? LIMIT 1`
    )
    .get(jenjangId, tahun, semester) as any;
  if (!row) return { ...DEFAULT_BOBOT };
  return {
    bobot_tugas: Number(row.bobot_tugas ?? 25),
    bobot_uh: Number(row.bobot_uh ?? 25),
    bobot_pts: Number(row.bobot_pts ?? 20),
    bobot_pas: Number(row.bobot_pas ?? 30),
    skala_a: Number(row.skala_a ?? 90),
    skala_b: Number(row.skala_b ?? 80),
    skala_c: Number(row.skala_c ?? 70),
  };
}

function computeNilaiAkhir(
  parts: { tugas: number | null; uh: number | null; pts: number | null; pas: number | null },
  bobot: NilaiBobotConfig
): number | null {
  const entries: Array<{ val: number; w: number }> = [];
  if (parts.tugas !== null && bobot.bobot_tugas > 0) entries.push({ val: parts.tugas, w: bobot.bobot_tugas });
  if (parts.uh !== null && bobot.bobot_uh > 0) entries.push({ val: parts.uh, w: bobot.bobot_uh });
  if (parts.pts !== null && bobot.bobot_pts > 0) entries.push({ val: parts.pts, w: bobot.bobot_pts });
  if (parts.pas !== null && bobot.bobot_pas > 0) entries.push({ val: parts.pas, w: bobot.bobot_pas });
  if (entries.length === 0) return null;
  const sumW = entries.reduce((acc, e) => acc + e.w, 0);
  if (sumW <= 0) return null;
  const weighted = entries.reduce((acc, e) => acc + e.val * e.w, 0) / sumW;
  return Math.round(weighted * 10) / 10;
}

function computePredikat(nilai: number | null, bobot: NilaiBobotConfig): string {
  if (nilai === null) return '';
  if (nilai >= bobot.skala_a) return 'A';
  if (nilai >= bobot.skala_b) return 'B';
  if (nilai >= bobot.skala_c) return 'C';
  return 'D';
}

function generateDeskripsiOtomatis(namaMapel: string, predikat: string): string {
  const m = namaMapel || 'mata pelajaran ini';
  switch (predikat) {
    case 'A':
      return `Menunjukkan penguasaan kompetensi yang sangat baik dan konsisten pada ${m}.`;
    case 'B':
      return `Menunjukkan penguasaan kompetensi yang baik pada sebagian besar materi ${m}.`;
    case 'C':
      return `Menunjukkan penguasaan kompetensi yang cukup pada ${m}; perlu latihan tambahan untuk optimalisasi.`;
    case 'D':
      return `Perlu bimbingan dan pendampingan lebih intensif untuk mencapai ketuntasan pada ${m}.`;
    default:
      return '';
  }
}

function parseEkskulJson(raw: unknown): Array<{ nama: string; predikat: string; keterangan: string }> {
  let arr: any[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  return arr
    .slice(0, 8)
    .map((it) => ({
      nama: safeText(it?.nama, 80),
      predikat: safeText(it?.predikat || 'B', 20),
      keterangan: safeText(it?.keterangan, 160),
    }))
    .filter((it) => it.nama.length > 0);
}

export function ensurePenilaianSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nilai_bobot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      bobot_tugas REAL NOT NULL DEFAULT 25,
      bobot_uh REAL NOT NULL DEFAULT 25,
      bobot_pts REAL NOT NULL DEFAULT 20,
      bobot_pas REAL NOT NULL DEFAULT 30,
      skala_a REAL NOT NULL DEFAULT 90,
      skala_b REAL NOT NULL DEFAULT 80,
      skala_c REAL NOT NULL DEFAULT 70,
      updated_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, semester)
    );

    CREATE TABLE IF NOT EXISTS nilai_siswa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      mapel_id INTEGER NOT NULL REFERENCES mata_pelajaran(id) ON DELETE CASCADE,
      nilai_tugas REAL,
      nilai_uh REAL,
      nilai_pts REAL,
      nilai_pas REAL,
      nilai_keterampilan REAL,
      nilai_akhir REAL,
      predikat TEXT DEFAULT '',
      kkm_snapshot REAL NOT NULL DEFAULT 70,
      tuntas INTEGER NOT NULL DEFAULT 0,
      deskripsi TEXT DEFAULT '',
      updated_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, semester, siswa_id, mapel_id)
    );

    CREATE TABLE IF NOT EXISTS presensi_harian (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      tanggal TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'H' CHECK(status IN ('H', 'S', 'I', 'A')),
      keterangan TEXT DEFAULT '',
      actor_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, siswa_id, tanggal)
    );

    CREATE TABLE IF NOT EXISTS rapor_catatan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      sikap_spiritual TEXT DEFAULT 'Baik — Taat beribadah, berdoa sebelum dan sesudah belajar, serta menjaga adab.',
      sikap_sosial TEXT DEFAULT 'Baik — Disiplin, santun, jujur, dan mampu bekerja sama dengan teman.',
      ekskul_json TEXT DEFAULT '[]',
      prestasi_text TEXT DEFAULT '',
      sakit_override INTEGER,
      izin_override INTEGER,
      alpa_override INTEGER,
      catatan_wali TEXT DEFAULT '',
      keputusan TEXT DEFAULT '',
      tanggal_rapor TEXT DEFAULT '',
      updated_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, semester, siswa_id)
    );

    CREATE INDEX IF NOT EXISTS idx_nilai_siswa_lookup ON nilai_siswa(jenjang_id, tahun, semester, kelas_id, mapel_id);
    CREATE INDEX IF NOT EXISTS idx_nilai_siswa_student ON nilai_siswa(siswa_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_presensi_harian_lookup ON presensi_harian(jenjang_id, tahun, semester, kelas_id, tanggal);
    CREATE INDEX IF NOT EXISTS idx_presensi_harian_siswa ON presensi_harian(siswa_id, tahun, semester);
    CREATE INDEX IF NOT EXISTS idx_rapor_catatan_lookup ON rapor_catatan(jenjang_id, tahun, semester, siswa_id);
  `);
}

function getDefaultMapelPresetByKode(kode: string): Array<{
  kode_mapel: string;
  nama_mapel: string;
  kelompok: string;
  kkm: number;
  jam_per_minggu: number;
}> {
  const k = String(kode || '').toUpperCase();
  if (k === 'PONPES') {
    return [
      { kode_mapel: 'AQD', nama_mapel: 'Aqidah / Tauhid', kelompok: 'Diniyah', kkm: 75, jam_per_minggu: 3 },
      { kode_mapel: 'FQH', nama_mapel: 'Fiqih (Safinatun Najah / Fathul Qorib)', kelompok: 'Diniyah', kkm: 75, jam_per_minggu: 4 },
      { kode_mapel: 'AKH', nama_mapel: 'Akhlaq / Tasawuf', kelompok: 'Diniyah', kkm: 75, jam_per_minggu: 2 },
      { kode_mapel: 'NHW', nama_mapel: 'Nahwu (Jurumiyah / Imrithi)', kelompok: 'Alat', kkm: 70, jam_per_minggu: 4 },
      { kode_mapel: 'SRF', nama_mapel: 'Shorof (Amtsilah Tashrifiyah)', kelompok: 'Alat', kkm: 70, jam_per_minggu: 3 },
      { kode_mapel: 'THF', nama_mapel: 'Al-Qur\'an / Tahfidz & Tajwid', kelompok: 'Al-Qur\'an', kkm: 75, jam_per_minggu: 6 },
      { kode_mapel: 'HDT', nama_mapel: 'Hadits (Arba\'in / Bulughul Maram)', kelompok: 'Diniyah', kkm: 72, jam_per_minggu: 2 },
    ];
  }
  if (k === 'ULA' || k === 'WST') {
    return [
      { kode_mapel: 'QRH', nama_mapel: 'Al-Qur\'an Hadits', kelompok: 'Wajib', kkm: 70, jam_per_minggu: 3 },
      { kode_mapel: 'AQA', nama_mapel: 'Aqidah Akhlaq', kelompok: 'Wajib', kkm: 70, jam_per_minggu: 2 },
      { kode_mapel: 'FQH', nama_mapel: 'Fiqih', kelompok: 'Wajib', kkm: 70, jam_per_minggu: 3 },
      { kode_mapel: 'SKI', nama_mapel: 'Tarikh / SKI', kelompok: 'Wajib', kkm: 70, jam_per_minggu: 2 },
      { kode_mapel: 'ARB', nama_mapel: 'Bahasa Arab', kelompok: 'Wajib', kkm: 68, jam_per_minggu: 2 },
      { kode_mapel: 'PBD', nama_mapel: 'Praktik Ibadah & BTQ', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
    ];
  }
  if (k === 'PKBM') {
    return [
      { kode_mapel: 'PAI', nama_mapel: 'Pendidikan Agama & Budi Pekerti', kelompok: 'Umum', kkm: 70, jam_per_minggu: 2 },
      { kode_mapel: 'PKN', nama_mapel: 'Pendidikan Pancasila', kelompok: 'Umum', kkm: 70, jam_per_minggu: 2 },
      { kode_mapel: 'BIN', nama_mapel: 'Bahasa Indonesia', kelompok: 'Umum', kkm: 70, jam_per_minggu: 3 },
      { kode_mapel: 'MTK', nama_mapel: 'Matematika', kelompok: 'Umum', kkm: 68, jam_per_minggu: 3 },
      { kode_mapel: 'BIG', nama_mapel: 'Bahasa Inggris', kelompok: 'Umum', kkm: 68, jam_per_minggu: 2 },
      { kode_mapel: 'IPA', nama_mapel: 'IPA / IPS Terpadu', kelompok: 'Umum', kkm: 70, jam_per_minggu: 2 },
      { kode_mapel: 'KTR', nama_mapel: 'Keterampilan & Pemberdayaan', kelompok: 'Khusus', kkm: 75, jam_per_minggu: 3 },
    ];
  }
  return [
    { kode_mapel: 'PAI', nama_mapel: 'Pendidikan Agama Islam', kelompok: 'A - Wajib', kkm: 75, jam_per_minggu: 3 },
    { kode_mapel: 'PKN', nama_mapel: 'Pendidikan Pancasila', kelompok: 'A - Wajib', kkm: 72, jam_per_minggu: 2 },
    { kode_mapel: 'BIN', nama_mapel: 'Bahasa Indonesia', kelompok: 'A - Wajib', kkm: 72, jam_per_minggu: 4 },
    { kode_mapel: 'MTK', nama_mapel: 'Matematika', kelompok: 'A - Wajib', kkm: 70, jam_per_minggu: 4 },
    { kode_mapel: 'BIG', nama_mapel: 'Bahasa Inggris', kelompok: 'A - Wajib', kkm: 70, jam_per_minggu: 3 },
    { kode_mapel: 'IPA', nama_mapel: 'Ilmu Pengetahuan Alam', kelompok: 'A - Wajib', kkm: 72, jam_per_minggu: 4 },
    { kode_mapel: 'IPS', nama_mapel: 'Ilmu Pengetahuan Sosial', kelompok: 'A - Wajib', kkm: 72, jam_per_minggu: 3 },
    { kode_mapel: 'INF', nama_mapel: 'Informatika / TIK', kelompok: 'B - Pilihan', kkm: 75, jam_per_minggu: 2 },
  ];
}

function buildLegerData(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  semester: SemesterKode,
  kelasId: number
) {
  const kelas = db
    .prepare('SELECT * FROM santri_kelas WHERE id = ? AND jenjang_id = ?')
    .get(kelasId, jenjangId) as any;
  if (!kelas) return null;

  const mapels = db
    .prepare(
      `SELECT id, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu
       FROM mata_pelajaran
       WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
       ORDER BY kelompok ASC, id ASC`
    )
    .all(jenjangId, tahun) as Array<{
    id: number;
    kode_mapel: string;
    nama_mapel: string;
    kelompok: string;
    kkm: number;
    jam_per_minggu: number;
    guru_pengampu: string;
  }>;

  const students = db
    .prepare(
      `SELECT s.id, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.status
       FROM siswa s
       WHERE s.jenjang_id = ? AND s.tahun = ? AND s.kelas_id = ? AND s.status = 'AKTIF'
       ORDER BY s.nama ASC`
    )
    .all(jenjangId, tahun, kelasId) as Array<{
    id: number;
    nis: string;
    nisn: string;
    nama: string;
    jenis_kelamin: string;
    status: string;
  }>;

  const gradeRows = db
    .prepare(
      `SELECT siswa_id, mapel_id, nilai_akhir, nilai_keterampilan, predikat, kkm_snapshot, tuntas
       FROM nilai_siswa
       WHERE jenjang_id = ? AND tahun = ? AND semester = ?`
    )
    .all(jenjangId, tahun, semester) as any[];
  const gradeMap = new Map<string, any>();
  for (const g of gradeRows) {
    gradeMap.set(`${g.siswa_id}_${g.mapel_id}`, g);
  }

  const presRows = db
    .prepare(
      `SELECT siswa_id,
              SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END) as h,
              SUM(CASE WHEN status = 'S' THEN 1 ELSE 0 END) as s,
              SUM(CASE WHEN status = 'I' THEN 1 ELSE 0 END) as i,
              SUM(CASE WHEN status = 'A' THEN 1 ELSE 0 END) as a
       FROM presensi_harian
       WHERE jenjang_id = ? AND tahun = ? AND semester = ?
       GROUP BY siswa_id`
    )
    .all(jenjangId, tahun, semester) as any[];
  const presMap = new Map<number, { h: number; s: number; i: number; a: number }>();
  for (const p of presRows) {
    presMap.set(Number(p.siswa_id), {
      h: Number(p.h || 0),
      s: Number(p.s || 0),
      i: Number(p.i || 0),
      a: Number(p.a || 0),
    });
  }

  const rows = students.map((st) => {
    const scores: Record<
      number,
      { nilai_akhir: number | null; predikat: string; tuntas: number; kkm: number; keterampilan: number | null }
    > = {};
    let total = 0;
    let filled = 0;
    let belumTuntas = 0;
    for (const mp of mapels) {
      const g = gradeMap.get(`${st.id}_${mp.id}`);
      if (g && g.nilai_akhir !== null && g.nilai_akhir !== undefined) {
        const na = Number(g.nilai_akhir);
        const kkm = Number(g.kkm_snapshot || mp.kkm || 70);
        const tnt = na >= kkm ? 1 : 0;
        scores[mp.id] = {
          nilai_akhir: na,
          predikat: g.predikat || '',
          tuntas: tnt,
          kkm,
          keterampilan: g.nilai_keterampilan !== null && g.nilai_keterampilan !== undefined ? Number(g.nilai_keterampilan) : null,
        };
        total += na;
        filled++;
        if (!tnt) belumTuntas++;
      } else {
        scores[mp.id] = { nilai_akhir: null, predikat: '', tuntas: 0, kkm: Number(mp.kkm || 70), keterampilan: null };
      }
    }
    const rataRata = filled > 0 ? Math.round((total / filled) * 100) / 100 : 0;
    const pres = presMap.get(st.id) || { h: 0, s: 0, i: 0, a: 0 };
    return {
      siswa_id: st.id,
      nis: st.nis || '',
      nisn: st.nisn || '',
      nama: st.nama,
      jenis_kelamin: st.jenis_kelamin || 'L',
      scores,
      filledCount: filled,
      totalNilai: Math.round(total * 10) / 10,
      rataRata,
      belumTuntas,
      peringkat: 0,
      presensi: pres,
    };
  });

  // Compute dense ranks only for students with at least 1 score
  const ranked = [...rows]
    .filter((r) => r.filledCount > 0)
    .sort((a, b) => b.rataRata - a.rataRata || b.totalNilai - a.totalNilai || a.nama.localeCompare(b.nama));
  let curRank = 0;
  let prevAvg = -1;
  ranked.forEach((r, idx) => {
    if (r.rataRata !== prevAvg) {
      curRank = idx + 1;
      prevAvg = r.rataRata;
    }
    r.peringkat = curRank;
  });

  // Subject averages
  const mapelAverages: Record<number, number | null> = {};
  for (const mp of mapels) {
    const vals = rows.map((r) => r.scores[mp.id]?.nilai_akhir).filter((v): v is number => v !== null && v !== undefined);
    mapelAverages[mp.id] = vals.length > 0 ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
  }

  return { kelas, mapels, rows, mapelAverages };
}

async function generateRaporPdf(
  db: Database.Database,
  siswaId: number,
  tahun: number,
  semester: SemesterKode
): Promise<{ buf: Buffer; siswaNama: string; nis: string }> {
  const siswa = db
    .prepare(
      `SELECT s.*, k.tingkat as tingkat_kelas, k.nama_kelas, k.wali_kelas, k.jurusan,
              j.kode as jenjang_kode, j.nama as jenjang_nama, j.nama_singkat
       FROM siswa s
       LEFT JOIN santri_kelas k ON k.id = s.kelas_id
       JOIN jenjang j ON j.id = s.jenjang_id
       WHERE s.id = ?`
    )
    .get(siswaId) as any;
  if (!siswa) throw new Error('Siswa tidak ditemukan.');

  const profil = db
    .prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(siswa.jenjang_id) as any;

  const semRow = db
    .prepare('SELECT tanggal_rapor FROM semester_akademik WHERE tahun = ? AND semester = ? LIMIT 1')
    .get(tahun, semester) as { tanggal_rapor?: string } | undefined;

  const mapels = db
    .prepare(
      `SELECT id, kode_mapel, nama_mapel, kelompok, kkm
       FROM mata_pelajaran
       WHERE jenjang_id = ? AND tahun = ? AND aktif = 1
       ORDER BY kelompok ASC, id ASC`
    )
    .all(siswa.jenjang_id, tahun) as any[];

  const gradeRows = db
    .prepare(
      `SELECT * FROM nilai_siswa
       WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ?`
    )
    .all(siswa.jenjang_id, tahun, semester, siswaId) as any[];
  const gMap = new Map<number, any>(gradeRows.map((g) => [Number(g.mapel_id), g]));

  const presAgg = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END) as h,
         SUM(CASE WHEN status = 'S' THEN 1 ELSE 0 END) as s,
         SUM(CASE WHEN status = 'I' THEN 1 ELSE 0 END) as i,
         SUM(CASE WHEN status = 'A' THEN 1 ELSE 0 END) as a
       FROM presensi_harian
       WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ?`
    )
    .get(siswa.jenjang_id, tahun, semester, siswaId) as any;

  const cat = db
    .prepare(
      `SELECT * FROM rapor_catatan
       WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ? LIMIT 1`
    )
    .get(siswa.jenjang_id, tahun, semester, siswaId) as any;

  // Class rank lookup
  let rankText = '-';
  if (siswa.kelas_id) {
    const leger = buildLegerData(db, siswa.jenjang_id, tahun, semester, siswa.kelas_id);
    const mine = leger?.rows.find((r) => r.siswa_id === siswaId);
    if (mine && mine.peringkat > 0) {
      rankText = `${mine.peringkat} dari ${leger!.rows.length} siswa`;
    }
  }

  const ekskuls = parseEkskulJson(cat?.ekskul_json);
  const sakit = cat?.sakit_override !== null && cat?.sakit_override !== undefined ? Number(cat.sakit_override) : Number(presAgg?.s || 0);
  const izin = cat?.izin_override !== null && cat?.izin_override !== undefined ? Number(cat.izin_override) : Number(presAgg?.i || 0);
  const alpa = cat?.alpa_override !== null && cat?.alpa_override !== undefined ? Number(cat.alpa_override) : Number(presAgg?.a || 0);
  const tglRapor = cat?.tanggal_rapor || semRow?.tanggal_rapor || new Date().toISOString().slice(0, 10);

  const buf = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: [609.45, 935.43], margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const left = 36;
    const right = pageW - 36;
    const contentW = right - left;

    const ensureSpace = (needed: number) => {
      if (y + needed > pageH - 46) {
        doc.addPage();
        y = 36;
      }
    };

    // Kop Surat
    let y = 28;
    const kopY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, right, y, 76);
    if (kopY) {
      y = kopY + 4;
    } else {
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor('#1e293b')
        .text((profil?.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL BHAKTI SURUHAN LOR').toUpperCase(), left, y, {
          width: contentW,
          align: 'center',
        });
      y += 14;
      doc
        .font('Helvetica-Bold')
        .fontSize(13.5)
        .fillColor('#3B449B')
        .text((profil?.nama_madrasah || siswa.jenjang_nama || 'LEMBAGA PENDIDIKAN').toUpperCase(), left, y, {
          width: contentW,
          align: 'center',
        });
      y += 17;
      const alamat = [profil?.alamat, profil?.desa, profil?.kecamatan, profil?.kabupaten].filter(Boolean).join(', ');
      if (alamat) {
        doc.font('Helvetica').fontSize(8.2).fillColor('#475569').text(alamat, left, y, { width: contentW, align: 'center' });
        y += 11;
      }
      doc.moveTo(left, y).lineTo(right, y).lineWidth(1.6).strokeColor('#3B449B').stroke();
      doc.moveTo(left, y + 2.5).lineTo(right, y + 2.5).lineWidth(0.6).strokeColor('#3B449B').stroke();
      y += 10;
    }

    // Title
    doc.rect(left, y, contentW, 22).fill('#EEF2FF');
    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor('#1e293b')
      .text('LAPORAN HASIL BELAJAR SISWA (RAPOR)', left, y + 6, { width: contentW, align: 'center' });
    y += 30;

    // Student Identity Block
    const colL = left;
    const colR = left + contentW * 0.54;
    const drawKv = (x: number, yy: number, label: string, val: string, labelW = 92) => {
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(label, x, yy, { width: labelW });
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0f172a').text(`: ${val || '-'}`, x + labelW, yy, {
        width: contentW * 0.45 - labelW + 25,
        ellipsis: true,
        lineBreak: false,
      });
    };
    const kelasDisp = siswa.nama_kelas
      ? siswa.tingkat_kelas
        ? `${siswa.tingkat_kelas} - ${siswa.nama_kelas}`
        : siswa.nama_kelas
      : '-';
    drawKv(colL, y, 'Nama Peserta Didik', siswa.nama);
    drawKv(colR, y, 'Kelas / Rombel', kelasDisp, 88);
    y += 13;
    drawKv(colL, y, 'NIS / NISN', `${siswa.nis || '-'} / ${siswa.nisn || '-'}`);
    drawKv(colR, y, 'Semester', semester === 'GENAP' ? '2 (Genap)' : '1 (Ganjil)', 88);
    y += 13;
    drawKv(colL, y, 'Unit Lembaga', profil?.nama_madrasah || siswa.jenjang_nama);
    drawKv(colR, y, 'Tahun Ajaran', `${tahun}/${tahun + 1}`, 88);
    y += 13;
    drawKv(colL, y, 'Kurikulum', profil?.kurikulum_aktif || 'Kurikulum Lembaga');
    drawKv(colR, y, 'Peringkat Kelas', rankText, 88);
    y += 18;

    // Section A: Sikap
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#3B449B').text('A. SIKAP & KARAKTER', left, y);
    y += 13;
    const spText =
      cat?.sikap_spiritual || 'Baik — Taat beribadah, berdoa sebelum dan sesudah belajar, serta menjaga adab.';
    const soText =
      cat?.sikap_sosial || 'Baik — Disiplin, santun, jujur, dan mampu bekerja sama dengan teman.';
    const drawAttRow = (lbl: string, txt: string) => {
      const h = Math.max(20, doc.heightOfString(txt, { width: contentW - 124 }) + 8);
      ensureSpace(h);
      doc.rect(left, y, 112, h).fillAndStroke('#f8fafc', '#cbd5e1');
      doc.rect(left + 112, y, contentW - 112, h).stroke('#cbd5e1');
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#1e293b').text(lbl, left + 6, y + 5, { width: 100 });
      doc.font('Helvetica').fontSize(8).fillColor('#0f172a').text(txt, left + 118, y + 5, { width: contentW - 124 });
      y += h;
    };
    drawAttRow('Sikap Spiritual', spText);
    drawAttRow('Sikap Sosial', soText);
    y += 12;

    // Section B: Capaian Hasil Belajar (Nilai Mapel)
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#3B449B').text('B. CAPAIAN HASIL BELAJAR', left, y);
    y += 13;

    const wNo = 24;
    const wMapel = 152;
    const wKkm = 34;
    const wAkhir = 40;
    const wPred = 34;
    const wKet = 40;
    const wDesc = contentW - (wNo + wMapel + wKkm + wAkhir + wPred + wKet);

    const drawGradeHeader = () => {
      doc.rect(left, y, contentW, 20).fill('#3B449B');
      doc.font('Helvetica-Bold').fontSize(7.6).fillColor('#ffffff');
      let cx = left;
      doc.text('No', cx, y + 6, { width: wNo, align: 'center' }); cx += wNo;
      doc.text('Mata Pelajaran', cx + 4, y + 6, { width: wMapel - 8 }); cx += wMapel;
      doc.text('KKM', cx, y + 6, { width: wKkm, align: 'center' }); cx += wKkm;
      doc.text('Nilai', cx, y + 6, { width: wAkhir, align: 'center' }); cx += wAkhir;
      doc.text('Pred.', cx, y + 6, { width: wPred, align: 'center' }); cx += wPred;
      doc.text('Prakt.', cx, y + 6, { width: wKet, align: 'center' }); cx += wKet;
      doc.text('Deskripsi Capaian Kompetensi', cx + 4, y + 6, { width: wDesc - 8 });
      y += 20;
    };
    drawGradeHeader();

    let sumAkhir = 0;
    let countAkhir = 0;
    if (mapels.length === 0) {
      doc.rect(left, y, contentW, 22).stroke('#cbd5e1');
      doc.font('Helvetica-Oblique').fontSize(8).fillColor('#64748b').text('Belum ada mata pelajaran aktif pada unit ini.', left + 8, y + 7);
      y += 22;
    } else {
      mapels.forEach((mp, idx) => {
        const g = gMap.get(Number(mp.id));
        const na = g && g.nilai_akhir !== null && g.nilai_akhir !== undefined ? Number(g.nilai_akhir) : null;
        const nk = g && g.nilai_keterampilan !== null && g.nilai_keterampilan !== undefined ? Number(g.nilai_keterampilan) : null;
        const kkm = Number(g?.kkm_snapshot || mp.kkm || 70);
        const pred = g?.predikat || '-';
        const desc = g?.deskripsi || (na !== null ? generateDeskripsiOtomatis(mp.nama_mapel, pred) : '-');
        if (na !== null) {
          sumAkhir += na;
          countAkhir++;
        }
        const hMapel = doc.font('Helvetica').fontSize(7.8).heightOfString(mp.nama_mapel, { width: wMapel - 8 });
        const hDesc = doc.font('Helvetica').fontSize(7.3).heightOfString(desc, { width: wDesc - 8 });
        const rowH = Math.max(19, Math.max(hMapel, hDesc) + 8);
        if (y + rowH > pageH - 52) {
          doc.addPage();
          y = 36;
          drawGradeHeader();
        }
        if (idx % 2 === 1) {
          doc.rect(left, y, contentW, rowH).fill('#f8fafc');
        }
        let cx = left;
        for (const w of [wNo, wMapel, wKkm, wAkhir, wPred, wKet, wDesc]) {
          doc.rect(cx, y, w, rowH).lineWidth(0.35).strokeColor('#cbd5e1').stroke();
          cx += w;
        }
        cx = left;
        doc.font('Helvetica').fontSize(7.8).fillColor('#0f172a');
        doc.text(String(idx + 1), cx, y + 5, { width: wNo, align: 'center' }); cx += wNo;
        doc.font('Helvetica-Bold').text(mp.nama_mapel, cx + 4, y + 5, { width: wMapel - 8 }); cx += wMapel;
        doc.font('Helvetica').text(String(kkm), cx, y + 5, { width: wKkm, align: 'center' }); cx += wKkm;
        doc
          .font('Helvetica-Bold')
          .fillColor(na !== null && na < kkm ? '#b91c1c' : '#0f172a')
          .text(na !== null ? String(na) : '-', cx, y + 5, { width: wAkhir, align: 'center' });
        cx += wAkhir;
        doc.font('Helvetica-Bold').fillColor('#1e293b').text(pred, cx, y + 5, { width: wPred, align: 'center' }); cx += wPred;
        doc.font('Helvetica').fillColor('#0f172a').text(nk !== null ? String(nk) : '-', cx, y + 5, { width: wKet, align: 'center' }); cx += wKet;
        doc.font('Helvetica').fontSize(7.3).fillColor('#334155').text(desc, cx + 4, y + 4.5, { width: wDesc - 8 });
        y += rowH;
      });
    }

    // Total & Average strip
    ensureSpace(22);
    const avg = countAkhir > 0 ? (sumAkhir / countAkhir).toFixed(2) : '-';
    doc.rect(left, y, contentW, 19).fillAndStroke('#f1f5f9', '#94a3b8');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a');
    doc.text('Jumlah & Rata-Rata Nilai Akhir', left + 8, y + 5.5, { width: wNo + wMapel + wKkm - 10 });
    doc.text(
      `Total: ${countAkhir > 0 ? Math.round(sumAkhir * 10) / 10 : '-'}   |   Rata-Rata: ${avg}   |   Peringkat: ${rankText}`,
      left + wNo + wMapel + wKkm,
      y + 5.5,
      { width: contentW - (wNo + wMapel + wKkm) - 8, align: 'right' }
    );
    y += 28;

    // Section C: Ekstrakurikuler & D: Ketidakhadiran side by side
    const leftBoxW = contentW * 0.62;
    const rightBoxW = contentW - leftBoxW - 12;
    const eksRows = ekskuls.length > 0 ? ekskuls : [{ nama: '-', predikat: '-', keterangan: 'Belum ada data ekstrakurikuler' }];
    const blockH = Math.max(eksRows.length * 16 + 22, 3 * 16 + 22);
    ensureSpace(blockH + 20);

    doc.font('Helvetica-Bold').fontSize(9).fillColor('#3B449B').text('C. EKSTRAKURIKULER', left, y);
    doc.text('D. KETIDAKHADIRAN', left + leftBoxW + 12, y);
    y += 13;

    const startY = y;
    // Left table: Ekskul
    doc.rect(left, y, leftBoxW, 16).fill('#e2e8f0').stroke('#cbd5e1');
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#1e293b');
    doc.text('Kegiatan', left + 5, y + 4, { width: 115 });
    doc.text('Pred.', left + 122, y + 4, { width: 32, align: 'center' });
    doc.text('Keterangan', left + 158, y + 4, { width: leftBoxW - 162 });
    let ly = y + 16;
    for (const ek of eksRows) {
      doc.rect(left, ly, leftBoxW, 16).lineWidth(0.35).stroke('#cbd5e1');
      doc.font('Helvetica').fontSize(7.5).fillColor('#0f172a');
      doc.text(ek.nama, left + 5, ly + 4, { width: 115, ellipsis: true, lineBreak: false });
      doc.text(ek.predikat, left + 122, ly + 4, { width: 32, align: 'center', lineBreak: false });
      doc.text(ek.keterangan, left + 158, ly + 4, { width: leftBoxW - 162, ellipsis: true, lineBreak: false });
      ly += 16;
    }

    // Right table: Attendance
    const rx = left + leftBoxW + 12;
    doc.rect(rx, startY, rightBoxW, 16).fill('#e2e8f0').stroke('#cbd5e1');
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#1e293b');
    doc.text('Keterangan', rx + 6, startY + 4, { width: rightBoxW - 60 });
    doc.text('Jumlah', rx + rightBoxW - 56, startY + 4, { width: 50, align: 'right' });
    const attItems = [
      ['Sakit', `${sakit} hari`],
      ['Izin', `${izin} hari`],
      ['Tanpa Keterangan (Alpa)', `${alpa} hari`],
    ];
    let ry = startY + 16;
    for (const [k, v] of attItems) {
      doc.rect(rx, ry, rightBoxW, 16).lineWidth(0.35).stroke('#cbd5e1');
      doc.font('Helvetica').fontSize(7.5).fillColor('#0f172a').text(k, rx + 6, ry + 4, { width: rightBoxW - 60 });
      doc.font('Helvetica-Bold').text(v, rx + rightBoxW - 56, ry + 4, { width: 50, align: 'right' });
      ry += 16;
    }
    y = Math.max(ly, ry) + 12;

    // Optional Prestasi
    if (cat?.prestasi_text && String(cat.prestasi_text).trim()) {
      const pTxt = String(cat.prestasi_text).trim();
      const ph = Math.max(22, doc.font('Helvetica').fontSize(8).heightOfString(pTxt, { width: contentW - 14 }) + 10);
      ensureSpace(ph + 20);
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#3B449B').text('E. PRESTASI SISWA', left, y);
      y += 12;
      doc.rect(left, y, contentW, ph).lineWidth(0.4).stroke('#cbd5e1');
      doc.font('Helvetica').fontSize(8).fillColor('#0f172a').text(pTxt, left + 7, y + 5, { width: contentW - 14 });
      y += ph + 10;
    }

    // Catatan Wali Kelas
    const catatanText =
      (cat?.catatan_wali && String(cat.catatan_wali).trim()) ||
      'Terus tingkatkan semangat belajar, kedisiplinan, dan akhlak mulia baik di lingkungan madrasah maupun di rumah.';
    const ch = Math.max(28, doc.font('Helvetica').fontSize(8).heightOfString(catatanText, { width: contentW - 14 }) + 12);
    ensureSpace(ch + 24);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#3B449B').text('CATATAN WALI KELAS', left, y);
    y += 12;
    doc.rect(left, y, contentW, ch).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.font('Helvetica-Oblique').fontSize(8).fillColor('#1e293b').text(catatanText, left + 7, y + 6, { width: contentW - 14 });
    y += ch + 10;

    // Keputusan Rapor (jika diisi atau semester genap)
    const keputusanLabelMap: Record<string, string> = {
      NAIK_KELAS: 'Berdasarkan pencapaian kompetensi pada semester ganjil dan genap, peserta didik ditetapkan: NAIK KELAS.',
      TINGGAL_KELAS: 'Berdasarkan pencapaian kompetensi pada semester ganjil dan genap, peserta didik ditetapkan: TINGGAL KELAS.',
      LULUS: 'Berdasarkan hasil evaluasi akhir satuan pendidikan, peserta didik dinyatakan: LULUS.',
      TIDAK_LULUS: 'Berdasarkan hasil evaluasi akhir satuan pendidikan, peserta didik dinyatakan: BELUM LULUS.',
      LANJUT: 'Peserta didik dapat melanjutkan pembelajaran ke semester berikutnya.',
    };
    const kepKey = String(cat?.keputusan || '').toUpperCase();
    if (kepKey && keputusanLabelMap[kepKey]) {
      ensureSpace(34);
      doc.rect(left, y, contentW, 24).fillAndStroke('#EEF2FF', '#3B449B');
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#1e293b')
        .text(`KEPUTUSAN: ${keputusanLabelMap[kepKey]}`, left + 8, y + 7.5, { width: contentW - 16 });
      y += 32;
    }

    // Signatures (3 parties)
    ensureSpace(115);
    const kota = profil?.kabupaten || 'Tulungagung';
    const colW = contentW / 3;
    const sigTop = y + 8;

    doc.font('Helvetica').fontSize(8.2).fillColor('#334155');
    doc.text('Mengetahui,', left, sigTop, { width: colW, align: 'center' });
    doc.text('Orang Tua / Wali,', left, sigTop + 11, { width: colW, align: 'center' });

    doc.text('Mengetahui,', left + colW, sigTop, { width: colW, align: 'center' });
    doc.text('Kepala Madrasah / Sekolah,', left + colW, sigTop + 11, { width: colW, align: 'center' });

    doc.text(`${kota}, ${formatTglIndo(tglRapor)}`, left + colW * 2, sigTop, { width: colW, align: 'center' });
    doc.text('Wali Kelas,', left + colW * 2, sigTop + 11, { width: colW, align: 'center' });

    const nameY = sigTop + 62;
    doc.font('Helvetica-Bold').fontSize(8.3).fillColor('#0f172a');
    doc.text(`( ${siswa.nama_wali || siswa.nama_ayah || '............................'} )`, left, nameY, { width: colW, align: 'center' });
    doc.text(`( ${profil?.nama_kepala || '............................'} )`, left + colW, nameY, { width: colW, align: 'center' });
    doc.text(`( ${siswa.wali_kelas || '............................'} )`, left + colW * 2, nameY, { width: colW, align: 'center' });

    doc
      .font('Helvetica-Oblique')
      .fontSize(6.8)
      .fillColor('#64748b')
      .text(
        `Dicetak dari SIM YAYASAN BHAKTI · Rapor Resmi ${siswa.nama_singkat || ''} TA ${tahun}/${tahun + 1} (${semester})`,
        left,
        pageH - 24,
        { width: contentW, align: 'center' }
      );

    doc.end();
  });

  return { buf, siswaNama: siswa.nama, nis: siswa.nis || siswa.nisn || String(siswaId) };
}

export function registerPenilaianRoutes(app: express.Express) {
  ensurePenilaianSchema(getDb());

  // ==================== 1. RINGKASAN & ANALITIK PENILAIAN ====================
  app.get('/api/penilaian/ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    const siswaCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF'")
        .get(jenjangId, tahun) as { c: number }
    ).c;
    const mapelCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND aktif = 1')
        .get(jenjangId, tahun) as { c: number }
    ).c;

    const gAgg = db
      .prepare(
        `SELECT
           COUNT(*) as filled_count,
           COALESCE(AVG(nilai_akhir), 0) as rata_rata,
           SUM(CASE WHEN tuntas = 1 THEN 1 ELSE 0 END) as tuntas_count,
           SUM(CASE WHEN tuntas = 0 THEN 1 ELSE 0 END) as belum_tuntas_count,
           SUM(CASE WHEN predikat = 'A' THEN 1 ELSE 0 END) as pred_a,
           SUM(CASE WHEN predikat = 'B' THEN 1 ELSE 0 END) as pred_b,
           SUM(CASE WHEN predikat = 'C' THEN 1 ELSE 0 END) as pred_c,
           SUM(CASE WHEN predikat = 'D' THEN 1 ELSE 0 END) as pred_d
         FROM nilai_siswa
         WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND nilai_akhir IS NOT NULL`
      )
      .get(jenjangId, tahun, semester) as any;

    const totalSlot = siswaCount * mapelCount;
    const filledCount = Number(gAgg?.filled_count || 0);
    const progresPersen = totalSlot > 0 ? Math.min(100, Math.round((filledCount / totalSlot) * 1000) / 10) : 0;
    const ketuntasanPersen = filledCount > 0 ? Math.round((Number(gAgg?.tuntas_count || 0) / filledCount) * 1000) / 10 : 0;

    const pAgg = db
      .prepare(
        `SELECT
           COUNT(*) as total_rec,
           COUNT(DISTINCT tanggal) as total_hari,
           SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END) as h,
           SUM(CASE WHEN status = 'S' THEN 1 ELSE 0 END) as s,
           SUM(CASE WHEN status = 'I' THEN 1 ELSE 0 END) as i,
           SUM(CASE WHEN status = 'A' THEN 1 ELSE 0 END) as a
         FROM presensi_harian
         WHERE jenjang_id = ? AND tahun = ? AND semester = ?`
      )
      .get(jenjangId, tahun, semester) as any;
    const totalPres = Number(pAgg?.total_rec || 0);
    const hadirPersen = totalPres > 0 ? Math.round((Number(pAgg?.h || 0) / totalPres) * 1000) / 10 : 0;

    const perRombel = db
      .prepare(
        `SELECT k.id, k.tingkat, k.nama_kelas,
                (SELECT COUNT(*) FROM siswa s WHERE s.kelas_id = k.id AND s.status = 'AKTIF') as siswa_count,
                (SELECT COUNT(*) FROM nilai_siswa n JOIN siswa s ON s.id = n.siswa_id
                 WHERE s.kelas_id = k.id AND n.tahun = ? AND n.semester = ? AND n.nilai_akhir IS NOT NULL) as nilai_filled,
                (SELECT ROUND(AVG(n.nilai_akhir), 1) FROM nilai_siswa n JOIN siswa s ON s.id = n.siswa_id
                 WHERE s.kelas_id = k.id AND n.tahun = ? AND n.semester = ? AND n.nilai_akhir IS NOT NULL) as rata_rata,
                (SELECT SUM(CASE WHEN n.tuntas = 1 THEN 1 ELSE 0 END) FROM nilai_siswa n JOIN siswa s ON s.id = n.siswa_id
                 WHERE s.kelas_id = k.id AND n.tahun = ? AND n.semester = ? AND n.nilai_akhir IS NOT NULL) as tuntas_count
         FROM santri_kelas k
         WHERE k.jenjang_id = ? AND k.tahun = ? AND k.aktif = 1
         ORDER BY COALESCE(k.tingkat_urutan, 99) ASC, k.nama_kelas ASC`
      )
      .all(tahun, semester, tahun, semester, tahun, semester, jenjangId, tahun) as any[];

    const catatanCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM rapor_catatan WHERE jenjang_id = ? AND tahun = ? AND semester = ?')
        .get(jenjangId, tahun, semester) as { c: number }
    ).c;

    res.json({
      jenjangId,
      tahun,
      semester,
      bobot: getOrDefaultBobot(db, jenjangId, tahun, semester),
      kpi: {
        siswaCount,
        mapelCount,
        totalSlot,
        filledCount,
        progresPersen,
        rataRata: filledCount > 0 ? Math.round(Number(gAgg?.rata_rata || 0) * 10) / 10 : 0,
        tuntasCount: Number(gAgg?.tuntas_count || 0),
        belumTuntasCount: Number(gAgg?.belum_tuntas_count || 0),
        ketuntasanPersen,
        hadirPersen,
        totalHariPresensi: Number(pAgg?.total_hari || 0),
        presensiH: Number(pAgg?.h || 0),
        presensiS: Number(pAgg?.s || 0),
        presensiI: Number(pAgg?.i || 0),
        presensiA: Number(pAgg?.a || 0),
        catatanCount,
      },
      predikat: {
        A: Number(gAgg?.pred_a || 0),
        B: Number(gAgg?.pred_b || 0),
        C: Number(gAgg?.pred_c || 0),
        D: Number(gAgg?.pred_d || 0),
      },
      perRombel: perRombel.map((r) => {
        const slot = Number(r.siswa_count || 0) * mapelCount;
        const filled = Number(r.nilai_filled || 0);
        return {
          ...r,
          label: r.tingkat ? `${r.tingkat} - ${r.nama_kelas}` : r.nama_kelas,
          progresPersen: slot > 0 ? Math.min(100, Math.round((filled / slot) * 1000) / 10) : 0,
          rataRata: r.rata_rata !== null && r.rata_rata !== undefined ? Number(r.rata_rata) : 0,
          tuntasPersen: filled > 0 ? Math.round((Number(r.tuntas_count || 0) / filled) * 1000) / 10 : 0,
        };
      }),
    });
  });

  app.get('/api/penilaian/yayasan-ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    const allowedIds =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? (db.prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{ id: number }>).map((r) => r.id)
        : actor.allowed_jenjang_ids;
    if (allowedIds.length === 0) return res.json({ tahun, semester, units: [] });

    const ph = allowedIds.map(() => '?').join(', ');
    const jenjangs = db
      .prepare(`SELECT id, kode, nama_singkat FROM jenjang WHERE id IN (${ph}) ORDER BY id ASC`)
      .all(...allowedIds) as Array<{ id: number; kode: string; nama_singkat: string }>;

    const units = jenjangs.map((j) => {
      const sCount = (
        db.prepare("SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF'").get(j.id, tahun) as any
      ).c;
      const mCount = (
        db.prepare('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND aktif = 1').get(j.id, tahun) as any
      ).c;
      const g = db
        .prepare(
          `SELECT COUNT(*) as filled, ROUND(AVG(nilai_akhir), 1) as avg_n,
                  SUM(CASE WHEN tuntas = 1 THEN 1 ELSE 0 END) as tnt
           FROM nilai_siswa WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND nilai_akhir IS NOT NULL`
        )
        .get(j.id, tahun, semester) as any;
      const p = db
        .prepare(
          `SELECT COUNT(*) as tot, SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END) as h
           FROM presensi_harian WHERE jenjang_id = ? AND tahun = ? AND semester = ?`
        )
        .get(j.id, tahun, semester) as any;
      const filled = Number(g?.filled || 0);
      const slot = sCount * mCount;
      const totP = Number(p?.tot || 0);
      return {
        jenjang_id: j.id,
        kode: j.kode,
        nama_singkat: j.nama_singkat,
        siswa_count: sCount,
        mapel_count: mCount,
        nilai_filled: filled,
        progres_persen: slot > 0 ? Math.min(100, Math.round((filled / slot) * 1000) / 10) : 0,
        rata_rata: g?.avg_n !== null && g?.avg_n !== undefined ? Number(g.avg_n) : 0,
        ketuntasan_persen: filled > 0 ? Math.round((Number(g?.tnt || 0) / filled) * 1000) / 10 : 0,
        hadir_persen: totP > 0 ? Math.round((Number(p?.h || 0) / totP) * 1000) / 10 : 0,
      };
    });

    res.json({ tahun, semester, units });
  });

  // Helper 1-click preset mapel if unit has no active subjects
  app.post('/api/penilaian/mapel/quick-preset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_PENILAIAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const presets = getDefaultMapelPresetByKode(jRow?.kode || '');
    const kurikulum = jRow?.kode === 'PONPES' || jRow?.kode === 'ULA' || jRow?.kode === 'WST' ? 'Kurikulum Diniyah / Pesantren' : 'Kurikulum Merdeka';

    let created = 0;
    db.transaction(() => {
      const existing = new Set(
        (
          db
            .prepare('SELECT LOWER(kode_mapel) as k FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?')
            .all(jenjangId, tahun) as Array<{ k: string }>
        ).map((r) => r.k)
      );
      const ins = db.prepare(
        `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 1)`
      );
      for (const p of presets) {
        if (!existing.has(p.kode_mapel.toLowerCase())) {
          ins.run(jenjangId, tahun, kurikulum, p.kode_mapel, p.nama_mapel, p.kelompok, p.kkm, p.jam_per_minggu);
          created++;
        }
      }
    })();

    logAudit(db, actor.id, 'QUICK_PRESET_MAPEL', 'mata_pelajaran', jenjangId, `Tambah ${created} mapel preset TA ${tahun}`, jenjangId);
    res.json({ ok: true, created });
  });

  // ==================== 2. BOBOT NILAI & SKALA PREDIKAT ====================
  app.get('/api/penilaian/bobot', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    res.json(getOrDefaultBobot(db, jenjangId, tahun, semester));
  });

  app.put('/api/penilaian/bobot', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_PENILAIAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));

    const bt = Math.max(0, Math.min(100, Math.round(Number(b.bobot_tugas ?? 25))));
    const bu = Math.max(0, Math.min(100, Math.round(Number(b.bobot_uh ?? 25))));
    const bp = Math.max(0, Math.min(100, Math.round(Number(b.bobot_pts ?? 20))));
    const ba = Math.max(0, Math.min(100, Math.round(Number(b.bobot_pas ?? 30))));
    if (bt + bu + bp + ba !== 100) {
      return res.status(400).json({ error: `Total bobot harus tepat 100% (saat ini ${bt + bu + bp + ba}%).` });
    }
    const sa = Math.max(1, Math.min(100, Math.round(Number(b.skala_a ?? 90))));
    const sb = Math.max(1, Math.min(99, Math.round(Number(b.skala_b ?? 80))));
    const sc = Math.max(1, Math.min(98, Math.round(Number(b.skala_c ?? 70))));
    if (!(sa > sb && sb > sc)) {
      return res.status(400).json({ error: 'Batas predikat harus berurutan menurun (A > B > C).' });
    }

    const newBobot: NilaiBobotConfig = {
      bobot_tugas: bt,
      bobot_uh: bu,
      bobot_pts: bp,
      bobot_pas: ba,
      skala_a: sa,
      skala_b: sb,
      skala_c: sc,
    };

    db.transaction(() => {
      db.prepare(
        `INSERT INTO nilai_bobot (
           jenjang_id, tahun, semester, bobot_tugas, bobot_uh, bobot_pts, bobot_pas, skala_a, skala_b, skala_c, updated_by, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
         ON CONFLICT(jenjang_id, tahun, semester) DO UPDATE SET
           bobot_tugas = excluded.bobot_tugas,
           bobot_uh = excluded.bobot_uh,
           bobot_pts = excluded.bobot_pts,
           bobot_pas = excluded.bobot_pas,
           skala_a = excluded.skala_a,
           skala_b = excluded.skala_b,
           skala_c = excluded.skala_c,
           updated_by = excluded.updated_by,
           updated_at = datetime('now', 'localtime')`
      ).run(jenjangId, tahun, semester, bt, bu, bp, ba, sa, sb, sc, actor.id);

      // Recompute existing scores under the updated weights
      const existing = db
        .prepare('SELECT id, nilai_tugas, nilai_uh, nilai_pts, nilai_pas, kkm_snapshot FROM nilai_siswa WHERE jenjang_id = ? AND tahun = ? AND semester = ?')
        .all(jenjangId, tahun, semester) as any[];
      const upd = db.prepare('UPDATE nilai_siswa SET nilai_akhir = ?, predikat = ?, tuntas = ? WHERE id = ?');
      for (const r of existing) {
        const na = computeNilaiAkhir(
          {
            tugas: r.nilai_tugas !== null ? Number(r.nilai_tugas) : null,
            uh: r.nilai_uh !== null ? Number(r.nilai_uh) : null,
            pts: r.nilai_pts !== null ? Number(r.nilai_pts) : null,
            pas: r.nilai_pas !== null ? Number(r.nilai_pas) : null,
          },
          newBobot
        );
        const pred = computePredikat(na, newBobot);
        const tuntas = na !== null && na >= Number(r.kkm_snapshot || 70) ? 1 : 0;
        upd.run(na, pred, tuntas, r.id);
      }
    })();

    logAudit(db, actor.id, 'UBAH_BOBOT_NILAI', 'nilai_bobot', jenjangId, `Bobot ${bt}/${bu}/${bp}/${ba} Skala ${sa}/${sb}/${sc} (${semester} ${tahun})`, jenjangId);
    res.json({ ok: true, bobot: newBobot });
  });

  // ==================== 3. INPUT NILAI PER ROMBEL & MAPEL ====================
  app.get('/api/penilaian/nilai', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasId = Number(req.query.kelasId || 0);
    const mapelId = Number(req.query.mapelId || 0);
    if (!kelasId || !mapelId) {
      return res.json({ bobot: getOrDefaultBobot(db, jenjangId, tahun, semester), mapel: null, rows: [] });
    }

    const kelas = db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!kelas || !assertRecordJenjang(actor, kelas.jenjang_id, res)) return;
    const mapel = db.prepare('SELECT * FROM mata_pelajaran WHERE id = ?').get(mapelId) as any;
    if (!mapel || !assertRecordJenjang(actor, mapel.jenjang_id, res)) return;

    const bobot = getOrDefaultBobot(db, jenjangId, tahun, semester);
    const rows = db
      .prepare(
        `SELECT s.id as siswa_id, s.nis, s.nisn, s.nama, s.jenis_kelamin,
                n.id as nilai_id, n.nilai_tugas, n.nilai_uh, n.nilai_pts, n.nilai_pas,
                n.nilai_keterampilan, n.nilai_akhir, n.predikat,
                COALESCE(n.kkm_snapshot, ?) as kkm,
                COALESCE(n.tuntas, 0) as tuntas,
                COALESCE(n.deskripsi, '') as deskripsi
         FROM siswa s
         LEFT JOIN nilai_siswa n
           ON n.siswa_id = s.id AND n.jenjang_id = ? AND n.tahun = ? AND n.semester = ? AND n.mapel_id = ?
         WHERE s.jenjang_id = ? AND s.tahun = ? AND s.kelas_id = ? AND s.status = 'AKTIF'
         ORDER BY s.nama ASC`
      )
      .all(Number(mapel.kkm || 70), jenjangId, tahun, semester, mapelId, jenjangId, tahun, kelasId);

    res.json({ bobot, kelas, mapel, rows });
  });

  app.post('/api/penilaian/nilai/batch', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_PENILAIAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const kelasId = Number(b.kelas_id || 0);
    const mapelId = Number(b.mapel_id || 0);
    const items = Array.isArray(b.items) ? b.items : [];
    const autoDesc = b.auto_deskripsi !== false;

    const kelas = db.prepare('SELECT id, jenjang_id, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!kelas || kelas.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Rombel tidak ditemukan atau bukan milik unit aktif.' });
    }
    const mapel = db.prepare('SELECT id, jenjang_id, nama_mapel, kkm FROM mata_pelajaran WHERE id = ?').get(mapelId) as any;
    if (!mapel || mapel.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Mata pelajaran tidak ditemukan atau bukan milik unit aktif.' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'Tidak ada data nilai yang dikirim.' });
    }

    const bobot = getOrDefaultBobot(db, jenjangId, tahun, semester);
    const kkm = Number(mapel.kkm || 70);
    const validSiswaSet = new Set(
      (
        db
          .prepare('SELECT id FROM siswa WHERE jenjang_id = ? AND tahun = ?')
          .all(jenjangId, tahun) as Array<{ id: number }>
      ).map((r) => r.id)
    );

    let saved = 0;
    let cleared = 0;
    try {
      db.transaction(() => {
        const upsert = db.prepare(
          `INSERT INTO nilai_siswa (
             jenjang_id, tahun, semester, kelas_id, siswa_id, mapel_id,
             nilai_tugas, nilai_uh, nilai_pts, nilai_pas, nilai_keterampilan,
             nilai_akhir, predikat, kkm_snapshot, tuntas, deskripsi, updated_by, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
           ON CONFLICT(jenjang_id, tahun, semester, siswa_id, mapel_id) DO UPDATE SET
             kelas_id = excluded.kelas_id,
             nilai_tugas = excluded.nilai_tugas,
             nilai_uh = excluded.nilai_uh,
             nilai_pts = excluded.nilai_pts,
             nilai_pas = excluded.nilai_pas,
             nilai_keterampilan = excluded.nilai_keterampilan,
             nilai_akhir = excluded.nilai_akhir,
             predikat = excluded.predikat,
             kkm_snapshot = excluded.kkm_snapshot,
             tuntas = excluded.tuntas,
             deskripsi = excluded.deskripsi,
             updated_by = excluded.updated_by,
             updated_at = datetime('now', 'localtime')`
        );
        const delStmt = db.prepare(
          'DELETE FROM nilai_siswa WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ? AND mapel_id = ?'
        );

        for (const it of items) {
          const sid = Number(it?.siswa_id);
          if (!validSiswaSet.has(sid)) {
            throw new Error(`Siswa ID ${sid} tidak valid atau bukan milik lembaga aktif.`);
          }
          const tugas = safeScore(it?.nilai_tugas);
          const uh = safeScore(it?.nilai_uh);
          const pts = safeScore(it?.nilai_pts);
          const pas = safeScore(it?.nilai_pas);
          const ket = safeScore(it?.nilai_keterampilan);
          const rawDesc = safeText(it?.deskripsi, 350);

          if (tugas === null && uh === null && pts === null && pas === null && ket === null && !rawDesc) {
            const info = delStmt.run(jenjangId, tahun, semester, sid, mapelId);
            if (info.changes > 0) cleared++;
            continue;
          }

          const na = computeNilaiAkhir({ tugas, uh, pts, pas }, bobot);
          const pred = computePredikat(na, bobot);
          const tuntas = na !== null && na >= kkm ? 1 : 0;
          const desc = rawDesc || (autoDesc && pred ? generateDeskripsiOtomatis(mapel.nama_mapel, pred) : '');

          upsert.run(
            jenjangId,
            tahun,
            semester,
            kelasId,
            sid,
            mapelId,
            tugas,
            uh,
            pts,
            pas,
            ket,
            na,
            pred,
            kkm,
            tuntas,
            desc,
            actor.id
          );
          saved++;
        }
      })();
    } catch (e: any) {
      return res.status(403).json({ error: e?.message || 'Gagal menyimpan nilai siswa.' });
    }

    logAudit(
      db,
      actor.id,
      'INPUT_NILAI_BATCH',
      'nilai_siswa',
      mapelId,
      `${mapel.nama_mapel} · ${kelas.nama_kelas} (${saved} disimpan, ${cleared} dikosongkan) ${semester} ${tahun}`,
      jenjangId
    );
    res.json({ ok: true, saved, cleared });
  });

  // ==================== 4. PRESENSI HARIAN & REKAP ====================
  app.get('/api/penilaian/presensi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasId = Number(req.query.kelasId || 0);
    const tanggal = safeText(req.query.tanggal, 20) || new Date().toISOString().slice(0, 10);
    if (!isValidIsoDate(tanggal)) {
      return res.status(400).json({ error: 'Format tanggal tidak valid (YYYY-MM-DD).' });
    }
    if (!kelasId) return res.json({ tanggal, rows: [], savedCount: 0 });

    const kelas = db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!kelas || !assertRecordJenjang(actor, kelas.jenjang_id, res)) return;

    const rows = db
      .prepare(
        `SELECT s.id as siswa_id, s.nis, s.nisn, s.nama, s.jenis_kelamin,
                p.id as presensi_id,
                COALESCE(p.status, 'H') as status,
                COALESCE(p.keterangan, '') as keterangan,
                CASE WHEN p.id IS NOT NULL THEN 1 ELSE 0 END as tersimpan
         FROM siswa s
         LEFT JOIN presensi_harian p
           ON p.siswa_id = s.id AND p.jenjang_id = ? AND p.tanggal = ?
         WHERE s.jenjang_id = ? AND s.tahun = ? AND s.kelas_id = ? AND s.status = 'AKTIF'
         ORDER BY s.nama ASC`
      )
      .all(jenjangId, tanggal, jenjangId, tahun, kelasId) as any[];

    const recentDates = db
      .prepare(
        `SELECT tanggal,
                SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END) as h,
                SUM(CASE WHEN status = 'S' THEN 1 ELSE 0 END) as s,
                SUM(CASE WHEN status = 'I' THEN 1 ELSE 0 END) as i,
                SUM(CASE WHEN status = 'A' THEN 1 ELSE 0 END) as a
         FROM presensi_harian
         WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND kelas_id = ?
         GROUP BY tanggal
         ORDER BY tanggal DESC
         LIMIT 10`
      )
      .all(jenjangId, tahun, semester, kelasId);

    res.json({
      tanggal,
      kelas,
      rows,
      savedCount: rows.filter((r) => r.tersimpan === 1).length,
      recentDates,
    });
  });

  app.post('/api/penilaian/presensi/batch', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_PENILAIAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const kelasId = Number(b.kelas_id || 0);
    const tanggal = safeText(b.tanggal, 20);
    const items = Array.isArray(b.items) ? b.items : [];

    if (!isValidIsoDate(tanggal)) {
      return res.status(400).json({ error: 'Format tanggal wajib YYYY-MM-DD.' });
    }
    const kelas = db.prepare('SELECT id, jenjang_id, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!kelas || kelas.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Rombel tidak ditemukan atau bukan milik lembaga aktif.' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'Daftar presensi siswa kosong.' });
    }

    const validSiswaSet = new Set(
      (
        db.prepare('SELECT id FROM siswa WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, tahun) as Array<{ id: number }>
      ).map((r) => r.id)
    );

    let saved = 0;
    try {
      db.transaction(() => {
        const upsert = db.prepare(
          `INSERT INTO presensi_harian (
             jenjang_id, tahun, semester, kelas_id, siswa_id, tanggal, status, keterangan, actor_id, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
           ON CONFLICT(jenjang_id, siswa_id, tanggal) DO UPDATE SET
             semester = excluded.semester,
             kelas_id = excluded.kelas_id,
             status = excluded.status,
             keterangan = excluded.keterangan,
             actor_id = excluded.actor_id,
             updated_at = datetime('now', 'localtime')`
        );
        for (const it of items) {
          const sid = Number(it?.siswa_id);
          if (!validSiswaSet.has(sid)) {
            throw new Error(`Siswa ID ${sid} bukan milik unit aktif.`);
          }
          const st = String(it?.status || 'H').toUpperCase();
          if (!VALID_PRESENSI.has(st)) {
            throw new Error(`Status presensi "${st}" tidak valid (harus H/S/I/A).`);
          }
          upsert.run(jenjangId, tahun, semester, kelasId, sid, tanggal, st, safeText(it?.keterangan, 160), actor.id);
          saved++;
        }
      })();
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Gagal menyimpan presensi.' });
    }

    logAudit(db, actor.id, 'INPUT_PRESENSI', 'presensi_harian', kelasId, `Presensi ${kelas.nama_kelas} tgl ${tanggal} (${saved} siswa)`, jenjangId);
    res.json({ ok: true, saved });
  });

  app.get('/api/penilaian/presensi/rekap', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasId = Number(req.query.kelasId || 0);
    const bulan = req.query.bulan ? Number(req.query.bulan) : 0;

    if (!kelasId) return res.json({ rows: [], totalHari: 0 });
    const kelas = db.prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as any;
    if (!kelas || !assertRecordJenjang(actor, kelas.jenjang_id, res)) return;

    const hasBulan = Number.isInteger(bulan) && bulan >= 1 && bulan <= 12;
    const mm = String(bulan).padStart(2, '0');
    const dateCond = hasBulan ? " AND substr(p.tanggal, 6, 2) = ?" : '';

    const sql = `
      SELECT s.id as siswa_id, s.nis, s.nisn, s.nama, s.jenis_kelamin,
             COALESCE(SUM(CASE WHEN p.status = 'H' THEN 1 ELSE 0 END), 0) as hadir,
             COALESCE(SUM(CASE WHEN p.status = 'S' THEN 1 ELSE 0 END), 0) as sakit,
             COALESCE(SUM(CASE WHEN p.status = 'I' THEN 1 ELSE 0 END), 0) as izin,
             COALESCE(SUM(CASE WHEN p.status = 'A' THEN 1 ELSE 0 END), 0) as alpa,
             COUNT(p.id) as total_hari
      FROM siswa s
      LEFT JOIN presensi_harian p
        ON p.siswa_id = s.id AND p.jenjang_id = ? AND p.tahun = ? AND p.semester = ?${dateCond}
      WHERE s.jenjang_id = ? AND s.tahun = ? AND s.kelas_id = ? AND s.status = 'AKTIF'
      GROUP BY s.id
      ORDER BY s.nama ASC
    `;
    const params: any[] = hasBulan
      ? [jenjangId, tahun, semester, mm, jenjangId, tahun, kelasId]
      : [jenjangId, tahun, semester, jenjangId, tahun, kelasId];
    const rows = (db.prepare(sql).all(...params) as any[]).map((r) => {
      const tot = Number(r.total_hari || 0);
      const h = Number(r.hadir || 0);
      return {
        ...r,
        hadir: h,
        sakit: Number(r.sakit || 0),
        izin: Number(r.izin || 0),
        alpa: Number(r.alpa || 0),
        total_hari: tot,
        persen_hadir: tot > 0 ? Math.round((h / tot) * 1000) / 10 : 0,
      };
    });

    const totalHariQuery = hasBulan
      ? db
          .prepare(
            "SELECT COUNT(DISTINCT tanggal) as c FROM presensi_harian WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND kelas_id = ? AND substr(tanggal, 6, 2) = ?"
          )
          .get(jenjangId, tahun, semester, kelasId, mm)
      : db
          .prepare(
            'SELECT COUNT(DISTINCT tanggal) as c FROM presensi_harian WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND kelas_id = ?'
          )
          .get(jenjangId, tahun, semester, kelasId);

    res.json({ kelas, totalHari: Number((totalHariQuery as any)?.c || 0), rows });
  });

  // ==================== 5. LEGER NILAI PER ROMBEL ====================
  app.get('/api/penilaian/leger', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasId = Number(req.query.kelasId || 0);
    if (!kelasId) return res.json({ kelas: null, mapels: [], rows: [], mapelAverages: {} });

    const data = buildLegerData(db, jenjangId, tahun, semester, kelasId);
    if (!data) return res.status(404).json({ error: 'Rombel tidak ditemukan pada unit aktif.' });
    res.json({ tahun, semester, ...data });
  });

  // ==================== 6. CATATAN RAPOR & CETAK RAPOR PDF ====================
  app.get('/api/penilaian/rapor/catatan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const siswaId = Number(req.query.siswaId || 0);
    if (!siswaId) return res.status(400).json({ error: 'Parameter siswaId wajib diisi.' });

    const siswa = db
      .prepare('SELECT id, jenjang_id, kelas_id, nama, nis, nisn FROM siswa WHERE id = ?')
      .get(siswaId) as any;
    if (!siswa || !assertRecordJenjang(actor, siswa.jenjang_id, res)) return;

    const cat = db
      .prepare('SELECT * FROM rapor_catatan WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ? LIMIT 1')
      .get(jenjangId, tahun, semester, siswaId) as any;

    const presAgg = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'H' THEN 1 ELSE 0 END), 0) as hadir,
           COALESCE(SUM(CASE WHEN status = 'S' THEN 1 ELSE 0 END), 0) as sakit,
           COALESCE(SUM(CASE WHEN status = 'I' THEN 1 ELSE 0 END), 0) as izin,
           COALESCE(SUM(CASE WHEN status = 'A' THEN 1 ELSE 0 END), 0) as alpa
         FROM presensi_harian
         WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ?`
      )
      .get(jenjangId, tahun, semester, siswaId) as any;

    const semRow = db
      .prepare('SELECT tanggal_rapor FROM semester_akademik WHERE tahun = ? AND semester = ? LIMIT 1')
      .get(tahun, semester) as { tanggal_rapor?: string } | undefined;

    const gradeStats = db
      .prepare(
        `SELECT COUNT(*) as filled, ROUND(AVG(nilai_akhir), 1) as avg_n,
                SUM(CASE WHEN tuntas = 0 THEN 1 ELSE 0 END) as belum_tuntas
         FROM nilai_siswa
         WHERE jenjang_id = ? AND tahun = ? AND semester = ? AND siswa_id = ? AND nilai_akhir IS NOT NULL`
      )
      .get(jenjangId, tahun, semester, siswaId) as any;

    res.json({
      siswa,
      presensiAuto: presAgg || { hadir: 0, sakit: 0, izin: 0, alpa: 0 },
      gradeStats: {
        filled: Number(gradeStats?.filled || 0),
        avg: gradeStats?.avg_n !== null && gradeStats?.avg_n !== undefined ? Number(gradeStats.avg_n) : 0,
        belumTuntas: Number(gradeStats?.belum_tuntas || 0),
      },
      catatan: {
        sikap_spiritual:
          cat?.sikap_spiritual ?? 'Baik — Taat beribadah, berdoa sebelum dan sesudah belajar, serta menjaga adab.',
        sikap_sosial:
          cat?.sikap_sosial ?? 'Baik — Disiplin, santun, jujur, dan mampu bekerja sama dengan teman.',
        ekskul: parseEkskulJson(cat?.ekskul_json),
        prestasi_text: cat?.prestasi_text || '',
        sakit_override: cat?.sakit_override ?? null,
        izin_override: cat?.izin_override ?? null,
        alpa_override: cat?.alpa_override ?? null,
        catatan_wali: cat?.catatan_wali || '',
        keputusan: cat?.keputusan || '',
        tanggal_rapor: cat?.tanggal_rapor || semRow?.tanggal_rapor || new Date().toISOString().slice(0, 10),
      },
    });
  });

  app.put('/api/penilaian/rapor/catatan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_PENILAIAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const siswaId = Number(b.siswa_id || 0);

    const siswa = db.prepare('SELECT id, jenjang_id, kelas_id, nama FROM siswa WHERE id = ?').get(siswaId) as any;
    if (!siswa || siswa.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Siswa tidak ditemukan atau bukan milik unit aktif.' });
    }

    const keputusan = safeText(b.keputusan, 24).toUpperCase();
    if (!VALID_KEPUTUSAN.has(keputusan)) {
      return res.status(400).json({ error: 'Nilai keputusan rapor tidak valid.' });
    }
    const tglRapor = safeText(b.tanggal_rapor, 20);
    if (tglRapor && !isValidIsoDate(tglRapor)) {
      return res.status(400).json({ error: 'Format tanggal rapor wajib YYYY-MM-DD.' });
    }
    const ekskuls = parseEkskulJson(b.ekskul);

    db.prepare(
      `INSERT INTO rapor_catatan (
         jenjang_id, tahun, semester, kelas_id, siswa_id,
         sikap_spiritual, sikap_sosial, ekskul_json, prestasi_text,
         sakit_override, izin_override, alpa_override, catatan_wali,
         keputusan, tanggal_rapor, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
       ON CONFLICT(jenjang_id, tahun, semester, siswa_id) DO UPDATE SET
         kelas_id = excluded.kelas_id,
         sikap_spiritual = excluded.sikap_spiritual,
         sikap_sosial = excluded.sikap_sosial,
         ekskul_json = excluded.ekskul_json,
         prestasi_text = excluded.prestasi_text,
         sakit_override = excluded.sakit_override,
         izin_override = excluded.izin_override,
         alpa_override = excluded.alpa_override,
         catatan_wali = excluded.catatan_wali,
         keputusan = excluded.keputusan,
         tanggal_rapor = excluded.tanggal_rapor,
         updated_by = excluded.updated_by,
         updated_at = datetime('now', 'localtime')`
    ).run(
      jenjangId,
      tahun,
      semester,
      siswa.kelas_id ?? null,
      siswaId,
      safeText(b.sikap_spiritual, 400),
      safeText(b.sikap_sosial, 400),
      JSON.stringify(ekskuls),
      safeText(b.prestasi_text, 400),
      safeIntNonNeg(b.sakit_override),
      safeIntNonNeg(b.izin_override),
      safeIntNonNeg(b.alpa_override),
      safeText(b.catatan_wali, 600),
      keputusan,
      tglRapor,
      actor.id
    );

    logAudit(db, actor.id, 'SIMPAN_CATATAN_RAPOR', 'rapor_catatan', siswaId, `Rapor ${siswa.nama} (${semester} ${tahun})`, jenjangId);
    res.json({ ok: true });
  });

  app.get('/api/penilaian/rapor/:siswaId/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const siswaId = Number(req.params.siswaId || 0);
    const siswa = db.prepare('SELECT id, jenjang_id FROM siswa WHERE id = ?').get(siswaId) as any;
    if (!siswa) return res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    if (!assertRecordJenjang(actor, siswa.jenjang_id, res)) return;

    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    try {
      const { buf, siswaNama, nis } = await generateRaporPdf(db, siswaId, tahun, semester);
      const fname = `Rapor_${safeFilenameToken(siswaNama)}_${safeFilenameToken(nis)}_${tahun}_${semester}.pdf`;
      const disp = String(req.query.download || '') === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${disp}; filename="${fname}"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat PDF rapor.' });
    }
  });

  // ==================== 7. EXPORT EXCEL LEGER & PRESENSI ====================
  app.get('/api/penilaian/export-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const kelasIdParam = req.query.kelasId ? Number(req.query.kelasId) : 0;

    const jRow = db.prepare('SELECT kode, nama_singkat, nama FROM jenjang WHERE id = ?').get(jenjangId) as any;
    const kelasList = kelasIdParam
      ? (db.prepare('SELECT id, tingkat, nama_kelas FROM santri_kelas WHERE id = ? AND jenjang_id = ?').all(kelasIdParam, jenjangId) as any[])
      : (db.prepare('SELECT id, tingkat, nama_kelas FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? AND aktif = 1 ORDER BY COALESCE(tingkat_urutan, 99), nama_kelas').all(jenjangId, tahun) as any[]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIM YAYASAN BHAKTI';

    // Sheet 1: Leger Nilai
    const wsLeger = wb.addWorksheet('Leger Nilai');
    wsLeger.addRow([`LEGER NILAI SISWA — ${jRow?.nama_singkat || 'UNIT'} · TA ${tahun}/${tahun + 1} (${semester})`]);
    wsLeger.addRow([]);
    const mapels = db
      .prepare('SELECT id, kode_mapel, nama_mapel, kkm FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND aktif = 1 ORDER BY kelompok ASC, id ASC')
      .all(jenjangId, tahun) as any[];
    const hLeger = wsLeger.addRow([
      'No',
      'Rombel',
      'NIS',
      'Nama Siswa',
      'L/P',
      ...mapels.map((m) => sanitizeExcelCell(`${m.kode_mapel || m.nama_mapel.slice(0, 6)} (${m.kkm})`)),
      'Jumlah',
      'Rata-Rata',
      'Rank',
      'H',
      'S',
      'I',
      'A',
    ]);
    hLeger.font = { bold: true };

    let no = 1;
    for (const k of kelasList) {
      const ld = buildLegerData(db, jenjangId, tahun, semester, k.id);
      if (!ld) continue;
      const kLabel = k.tingkat ? `${k.tingkat} - ${k.nama_kelas}` : k.nama_kelas;
      for (const r of ld.rows) {
        wsLeger.addRow([
          no++,
          sanitizeExcelCell(kLabel),
          sanitizeExcelCell(r.nis),
          sanitizeExcelCell(r.nama),
          sanitizeExcelCell(r.jenis_kelamin),
          ...mapels.map((m) => r.scores[m.id]?.nilai_akhir ?? ''),
          r.totalNilai,
          r.rataRata,
          r.peringkat || '-',
          r.presensi.h,
          r.presensi.s,
          r.presensi.i,
          r.presensi.a,
        ]);
      }
    }

    // Sheet 2: Rincian Nilai per Mapel
    const wsDet = wb.addWorksheet('Rincian Nilai Mapel');
    wsDet.addRow([`RINCIAN KOMPONEN NILAI — ${jRow?.nama_singkat || 'UNIT'} · TA ${tahun}/${tahun + 1} (${semester})`]);
    wsDet.addRow([]);
    const hDet = wsDet.addRow([
      'No', 'Rombel', 'NIS', 'Nama Siswa', 'Mata Pelajaran', 'KKM',
      'Tugas', 'UH', 'PTS', 'PAS', 'Keterampilan', 'Nilai Akhir', 'Predikat', 'Tuntas', 'Deskripsi',
    ]);
    hDet.font = { bold: true };
    const detSql = kelasIdParam
      ? `SELECT n.*, s.nis, s.nama as siswa_nama, COALESCE(k.nama_kelas, '-') as nama_kelas, m.nama_mapel
         FROM nilai_siswa n
         JOIN siswa s ON s.id = n.siswa_id
         JOIN mata_pelajaran m ON m.id = n.mapel_id
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE n.jenjang_id = ? AND n.tahun = ? AND n.semester = ? AND s.kelas_id = ?
         ORDER BY k.nama_kelas ASC, m.id ASC, s.nama ASC`
      : `SELECT n.*, s.nis, s.nama as siswa_nama, COALESCE(k.nama_kelas, '-') as nama_kelas, m.nama_mapel
         FROM nilai_siswa n
         JOIN siswa s ON s.id = n.siswa_id
         JOIN mata_pelajaran m ON m.id = n.mapel_id
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE n.jenjang_id = ? AND n.tahun = ? AND n.semester = ?
         ORDER BY k.nama_kelas ASC, m.id ASC, s.nama ASC`;
    const detRows = (
      kelasIdParam
        ? db.prepare(detSql).all(jenjangId, tahun, semester, kelasIdParam)
        : db.prepare(detSql).all(jenjangId, tahun, semester)
    ) as any[];
    detRows.forEach((r, i) => {
      wsDet.addRow([
        i + 1,
        sanitizeExcelCell(r.nama_kelas),
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.siswa_nama),
        sanitizeExcelCell(r.nama_mapel),
        Number(r.kkm_snapshot || 70),
        r.nilai_tugas ?? '',
        r.nilai_uh ?? '',
        r.nilai_pts ?? '',
        r.nilai_pas ?? '',
        r.nilai_keterampilan ?? '',
        r.nilai_akhir ?? '',
        sanitizeExcelCell(r.predikat || ''),
        r.tuntas ? 'Tuntas' : 'Belum',
        sanitizeExcelCell(r.deskripsi || ''),
      ]);
    });

    // Sheet 3: Rekap Presensi
    const wsPres = wb.addWorksheet('Rekap Presensi');
    wsPres.addRow([`REKAP PRESENSI SISWA — ${jRow?.nama_singkat || 'UNIT'} · TA ${tahun}/${tahun + 1} (${semester})`]);
    wsPres.addRow([]);
    const hPres = wsPres.addRow(['No', 'Rombel', 'NIS', 'Nama Siswa', 'Hadir (H)', 'Sakit (S)', 'Izin (I)', 'Alpa (A)', 'Total Hari', '% Hadir']);
    hPres.font = { bold: true };
    const pSql = kelasIdParam
      ? `SELECT s.nis, s.nama, COALESCE(k.nama_kelas, '-') as nama_kelas,
                COALESCE(SUM(CASE WHEN p.status='H' THEN 1 ELSE 0 END), 0) as h,
                COALESCE(SUM(CASE WHEN p.status='S' THEN 1 ELSE 0 END), 0) as s,
                COALESCE(SUM(CASE WHEN p.status='I' THEN 1 ELSE 0 END), 0) as i,
                COALESCE(SUM(CASE WHEN p.status='A' THEN 1 ELSE 0 END), 0) as a,
                COUNT(p.id) as tot
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         LEFT JOIN presensi_harian p ON p.siswa_id = s.id AND p.jenjang_id = ? AND p.tahun = ? AND p.semester = ?
         WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF' AND s.kelas_id = ?
         GROUP BY s.id ORDER BY k.nama_kelas ASC, s.nama ASC`
      : `SELECT s.nis, s.nama, COALESCE(k.nama_kelas, '-') as nama_kelas,
                COALESCE(SUM(CASE WHEN p.status='H' THEN 1 ELSE 0 END), 0) as h,
                COALESCE(SUM(CASE WHEN p.status='S' THEN 1 ELSE 0 END), 0) as s,
                COALESCE(SUM(CASE WHEN p.status='I' THEN 1 ELSE 0 END), 0) as i,
                COALESCE(SUM(CASE WHEN p.status='A' THEN 1 ELSE 0 END), 0) as a,
                COUNT(p.id) as tot
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         LEFT JOIN presensi_harian p ON p.siswa_id = s.id AND p.jenjang_id = ? AND p.tahun = ? AND p.semester = ?
         WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF'
         GROUP BY s.id ORDER BY k.nama_kelas ASC, s.nama ASC`;
    const pRows = (
      kelasIdParam
        ? db.prepare(pSql).all(jenjangId, tahun, semester, jenjangId, tahun, kelasIdParam)
        : db.prepare(pSql).all(jenjangId, tahun, semester, jenjangId, tahun)
    ) as any[];
    pRows.forEach((r, idx) => {
      const tot = Number(r.tot || 0);
      const h = Number(r.h || 0);
      const pct = tot > 0 ? Math.round((h / tot) * 1000) / 10 : 0;
      wsPres.addRow([
        idx + 1,
        sanitizeExcelCell(r.nama_kelas),
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.nama),
        h,
        Number(r.s || 0),
        Number(r.i || 0),
        Number(r.a || 0),
        tot,
        `${pct}%`,
      ]);
    });

    for (const ws of [wsLeger, wsDet, wsPres]) {
      ws.getRow(1).font = { bold: true, size: 12 };
      ws.columns.forEach((c, idx) => {
        c.width = idx === 3 ? 26 : idx === 0 ? 6 : 13;
      });
    }

    const token = safeFilenameToken(jRow?.kode || 'UNIT');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Leger_Nilai_Presensi_${token}_${tahun}_${semester}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });
}
