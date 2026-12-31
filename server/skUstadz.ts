import fs from 'fs';
import PDFDocument from 'pdfkit';
import type Database from 'better-sqlite3';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import { getDefaultTahun } from './db.ts';
import { buildLpjMasterData, F4_LPJ_PORTRAIT, type LpjMasterData } from './lpjTemplate.ts';
import { type SpjBlock } from './lpjDrafts.ts';
import { drawUploadedKopPdf, makeUploadedKopWordNode } from './kopHelper.ts';

export type SkLembagaJenis = 'BENDAHARA' | 'OPERATOR_DAPODIK_EMIS';

export interface SkUstadzRecord {
  id: number;
  jenjang_id: number;
  tahun: number;
  ustadz_id: number;
  nomor_sk: string;
  tanggal_sk: string;
  tmt_mulai: string;
  berlaku_sampai: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  pendidikan_terakhir: string;
  tugas_mengajar: string;
  gaji_pokok: number;
  tunjangan: number;
  nomor_surat_usulan: string;
  tembusan: string[];
  judul: string;
  blocks: SpjBlock[];
  is_custom: boolean;
  updated_at?: string;
  // Joined from ustadz
  nama_ustadz: string;
  nik: string;
  nuptk: string;
  jabatan: string;
  honor_bulanan: number;
  aktif: number;
}

export interface SkLembagaRecord {
  id: number;
  jenjang_id: number;
  tahun: number;
  jenis_sk: SkLembagaJenis;
  nama_petugas: string;
  nip_nik: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  pendidikan_terakhir: string;
  jabatan_tugas: string;
  nomor_sk: string;
  tanggal_sk: string;
  tmt_mulai: string;
  berlaku_sampai: string;
  honor_bulanan: number;
  judul: string;
  blocks: SpjBlock[];
  tembusan: string[];
  is_custom: boolean;
  updated_at?: string;
}

const BULAN_ID = [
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

const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function fmtTanggalIndo(iso: string | null | undefined, fallbackTahun = 2026): string {
  if (!iso) return `02 Januari ${fallbackTahun}`;
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${String(parseInt(m[3], 10)).padStart(2, '0')} ${BULAN_ID[parseInt(m[2], 10) - 1] || m[2]} ${m[1]}`;
}

export function fmtRpSkValue(n: number | null | undefined): string {
  const v = Math.round(Math.abs(Number(n || 0)));
  const abs = v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp ${abs},-`;
}

function isImageFile(filePath: string | null | undefined): boolean {
  if (!filePath || !fs.existsSync(filePath)) return false;
  return /\.(png|jpe?g)$/i.test(filePath);
}

function getImageType(filePath: string): 'png' | 'jpg' {
  return /\.png$/i.test(filePath) ? 'png' : 'jpg';
}

function splitYayasanName(rawName: string): { line1: string; line2: string } {
  const clean = (rawName || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”').trim();
  const quoted = clean.match(/^(.*?)\s*([“"][^”"]+[”"])\s*$/);
  if (quoted && quoted[1].trim() && quoted[2].trim()) {
    return {
      line1: quoted[1].trim().toUpperCase(),
      line2: quoted[2].trim().toUpperCase(),
    };
  }
  return { line1: clean.toUpperCase(), line2: '' };
}

function parseTembusanJson(raw: string | null | undefined, fallback: string[]): string[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((x) => String(x)).filter((x) => x.trim().length > 0);
    }
  } catch {
    // ignore
  }
  return fallback;
}

function defaultTembusanYayasan(data: LpjMasterData): string[] {
  const kab = data.kabupaten || 'Probolinggo';
  if (data.isPkbm) {
    return [
      `Kepala Dinas Pendidikan Kabupaten ${kab};`,
      `Kepala ${data.namaMadrasah};`,
      'Arsip',
    ];
  }
  if (data.isSmk) {
    return [
      `Kepala Cabang Dinas Pendidikan Wilayah Kabupaten ${kab};`,
      `Kepala ${data.namaMadrasah};`,
      'Arsip',
    ];
  }
  return [
    `Kepala Kantor Kementerian Agama Kabupaten ${kab};`,
    `Kepala ${data.namaMadrasah};`,
    'Arsip',
  ];
}

function defaultTembusanLembaga(data: LpjMasterData, jenis: SkLembagaJenis): string[] {
  const kab = data.kabupaten || 'Probolinggo';
  const yayasan = data.profil?.nama_yayasan || 'Ketua Yayasan';
  if (data.isPkbm) {
    return [
      `Kepala Dinas Pendidikan Kabupaten ${kab} c.q. Bidang PAUD & PNF;`,
      `${yayasan};`,
      jenis === 'BENDAHARA' ? 'Bendahara BOSP / Pengelola Keuangan;' : 'Operator ARKAS / Dapodik;',
      'Arsip',
    ];
  }
  if (data.isSmk) {
    return [
      `Kepala Cabang Dinas Pendidikan Wilayah Kabupaten ${kab};`,
      `${yayasan};`,
      jenis === 'BENDAHARA' ? 'Bendahara BOS / BOSP Sekolah;' : 'Operator Dapodik / ARKAS;',
      'Arsip',
    ];
  }
  return [
    `Kepala Kantor Kementerian Agama Kabupaten ${kab};`,
    `${yayasan};`,
    'Arsip',
  ];
}

interface YayasanInfo {
  namaYayasan: string;
  line1: string;
  line2: string;
  aktaNotaris: string;
  skKemenkumham: string;
  alamatYayasan: string;
  teleponYayasan: string;
  ketuaYayasan: string;
  tempatPenetapan: string;
}

function extractYayasanInfo(data: LpjMasterData): YayasanInfo {
  const p = data.profil || {};
  const namaYayasan = (p.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”').trim();
  const split = splitYayasanName(namaYayasan);
  return {
    namaYayasan,
    line1: split.line1,
    line2: split.line2,
    aktaNotaris: (p.akta_notaris || 'No. 4/2016').trim(),
    skKemenkumham: (p.sk_kemenkumham || 'AHU-0023927.AH.01.04.Tahun 2015').trim(),
    alamatYayasan: (p.alamat_yayasan || 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274').trim(),
    teleponYayasan: (p.telepon_yayasan || '081334337330').trim(),
    ketuaYayasan: (p.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.').trim(),
    tempatPenetapan: (p.tempat_penetapan_sk || data.kota || 'Bandung – Tulungagung').trim(),
  };
}

// ==================== 1. SK PENGANGKATAN GURU / USTADZ (YAYASAN) ====================

export function generateDefaultSkBlocks(
  db: Database.Database,
  ustadz: {
    id: number;
    jenjang_id: number;
    nama: string;
    nik?: string;
    nuptk?: string;
    jabatan?: string;
    honor_bulanan?: number;
  },
  meta: {
    tahun?: number;
    nomor_sk: string;
    tanggal_sk: string;
    tmt_mulai: string;
    berlaku_sampai: string;
    tempat_lahir?: string;
    tanggal_lahir?: string;
    pendidikan_terakhir?: string;
    tugas_mengajar?: string;
    gaji_pokok?: number;
    tunjangan?: number;
    nomor_surat_usulan?: string;
    judul?: string;
  },
  prebuiltData?: LpjMasterData
): SpjBlock[] {
  const jenjangId = ustadz.jenjang_id || 1;
  const tahun = meta.tahun || prebuiltData?.tahun || getDefaultTahun(db);
  const data = prebuiltData || buildLpjMasterData(db, jenjangId, tahun);
  const yayasan = extractYayasanInfo(data);
  const namaMadrasah = data.namaMadrasah || 'Madrasah Diniyah Miftahul Ulum';
  const ttlParts = [meta.tempat_lahir?.trim(), meta.tanggal_lahir?.trim()].filter(Boolean);
  const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;
  const tugas = (
    meta.tugas_mengajar ||
    ustadz.jabatan ||
    (data.isPkbm ? 'Tutor Pendidikan Kesetaraan' : data.isSmk ? 'Guru Sekolah Menengah Kejuruan' : data.isFormalMadrasah ? 'Guru Madrasah' : 'Ustadz / Guru Diniyah')
  ).trim();
  const pendidikan = (
    meta.pendidikan_terakhir ||
    ((data.isPkbm || data.isSmk || data.isFormalMadrasah) ? 'S-1 Pendidikan' : 'Pondok Pesantren / S-1')
  ).trim();
  const jenisTenaga = data.isPkbm ? 'Tutor Tidak Tetap' : (data.isSmk || data.isFormalMadrasah) ? 'Guru Tidak Tetap' : 'Guru Tidak Tetap / Ustadz';
  const judul = (
    meta.judul ||
    (data.isPkbm ? 'PENGANGKATAN TUTOR PENDIDIKAN KESETARAAN' : 'PENGANGKATAN GURU TIDAK TETAP')
  ).trim();
  const gajiPokok = meta.gaji_pokok ?? Number(ustadz.honor_bulanan || 0);
  const tunjangan = meta.tunjangan ?? 0;
  const noUsulan = (
    meta.nomor_surat_usulan ||
    `${data.jenjangKode || 'MU'}/pp.00.05/01/I/${tahun}`
  ).trim();

  const rememberingText = (data.isPkbm || data.isSmk)
    ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP, serta Anggaran Dasar dan Anggaran Rumah Tangga ${yayasan.namaYayasan}.`
    : `Keputusan Direktur Jenderal Kelembagaan Islam Nomor: 28.A/E/1990 tentang Syarat-Syarat dan Tata Cara Pendirian Madrasah Swasta, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan serta peraturan perundang-undangan pendidikan madrasah terkait yang berlaku.`;

  return [
    { id: 'sk_h1', type: 'heading', text: 'SURAT KEPUTUSAN', align: 'center', bold: true, fontSize: 12 },
    {
      id: 'sk_h2',
      type: 'heading',
      text: `KETUA ${yayasan.namaYayasan.toUpperCase()}`,
      align: 'center',
      bold: true,
      fontSize: 10.5,
    },
    { id: 'sk_no', type: 'paragraph', text: `Nomor: ${meta.nomor_sk}`, align: 'center', italic: true, fontSize: 10 },
    {
      id: 'sk_tentang',
      type: 'paragraph',
      text: `TENTANG\n${judul.toUpperCase()}\nPADA ${namaMadrasah.toUpperCase()}`,
      align: 'center',
      bold: true,
      fontSize: 10.5,
    },
    {
      id: 'sk_membaca',
      type: 'kv',
      label: 'MEMBACA',
      text: `Surat Usulan dari Kepala ${namaMadrasah} Nomor: ${noUsulan} tentang Pengangkatan ${jenisTenaga}.`,
      fontSize: 10,
    },
    {
      id: 'sk_menimbang',
      type: 'kv',
      label: 'MENIMBANG',
      text: `a. Bahwa masih dibutuhkan ${jenisTenaga} untuk membantu kelancaran kegiatan belajar mengajar di ${namaMadrasah};\nb. Bahwa nama yang diusulkan telah memenuhi persyaratan administratif maupun kelayakan mengajar sesuai ketentuan yang berlaku.`,
      fontSize: 10,
    },
    {
      id: 'sk_mengingat',
      type: 'kv',
      label: 'MENGINGAT',
      text: rememberingText,
      fontSize: 10,
    },
    { id: 'sk_memutuskan', type: 'heading', text: 'MEMUTUSKAN', align: 'center', bold: true, fontSize: 11 },
    { id: 'sk_menetapkan', type: 'subheading', text: 'MENETAPKAN', align: 'left', bold: true, fontSize: 10.5 },
    {
      id: 'sk_pertama',
      type: 'kv',
      label: 'PERTAMA',
      text: `Mengangkat menjadi ${jenisTenaga} pada ${yayasan.namaYayasan} kepada:`,
      fontSize: 10,
    },
    {
      id: 'sk_bio_1',
      type: 'kv',
      label: 'Nama Lengkap & Gelar',
      text: ustadz.nama,
      bold: true,
      fontSize: 10,
    },
    {
      id: 'sk_bio_2',
      type: 'kv',
      label: 'Tempat, Tanggal Lahir',
      text: ttlText,
      fontSize: 10,
    },
    {
      id: 'sk_bio_3',
      type: 'kv',
      label: 'Pendidikan Terakhir',
      text: pendidikan,
      fontSize: 10,
    },
    {
      id: 'sk_bio_4',
      type: 'kv',
      label: 'Unit Kerja & Tugas',
      text: `${tugas} di ${namaMadrasah}`,
      fontSize: 10,
    },
    {
      id: 'sk_bio_5',
      type: 'kv',
      label: 'Masa Tugas (TMT)',
      text: `${fmtTanggalIndo(meta.tmt_mulai, tahun)} s.d. ${meta.berlaku_sampai}`,
      fontSize: 10,
    },
    {
      id: 'sk_kedua',
      type: 'kv',
      label: 'KEDUA',
      text: `Kepada yang bersangkutan diberikan gaji pokok sebesar ${fmtRpSkValue(gajiPokok)} dan tunjangan sebesar ${fmtRpSkValue(tunjangan)} per bulan sesuai kemampuan keuangan yayasan.`,
      fontSize: 10,
    },
    {
      id: 'sk_ketiga',
      type: 'kv',
      label: 'KETIGA',
      text: `1. Keputusan ini disampaikan kepada yang bersangkutan untuk diketahui dan dilaksanakan dengan penuh tanggung jawab;\n2. Apabila di kemudian hari terdapat kekeliruan dalam penetapan ini, akan diadakan pembetulan sebagaimana mestinya.`,
      fontSize: 10,
    },
    {
      id: 'sk_keempat',
      type: 'kv',
      label: 'KEEMPAT',
      text: 'Keputusan ini mulai berlaku sejak tanggal ditetapkan.',
      fontSize: 10,
    },
  ];
}

function nextNomorSkForJenjang(db: Database.Database, jenjangId: number, tahun: number): string {
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const jKode = (jRow?.kode || `J${jenjangId}`).toUpperCase();
  const cnt = (
    db.prepare('SELECT COUNT(*) as c FROM sk_ustadz WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { c: number }
  ).c;
  let seq = cnt + 1;
  while (true) {
    const candidate = `${String(seq).padStart(2, '0')}/YPS-${jKode}/SK/GTT/I/${tahun}`;
    const exists = db.prepare('SELECT id FROM sk_ustadz WHERE nomor_sk = ?').get(candidate);
    if (!exists) return candidate;
    seq++;
  }
}

function ensureSkForUstadzRow(db: Database.Database, u: any, explicitTahun?: number): number {
  if (!u || u.id == null) throw new Error('Data ustadz tidak ditemukan.');
  const existing = db.prepare('SELECT id FROM sk_ustadz WHERE ustadz_id = ?').get(u.id) as { id: number } | undefined;
  if (existing) return existing.id;

  const jenjangId = Number(u.jenjang_id || 1);
  const tahun = Number(explicitTahun || u.tahun || getDefaultTahun(db));
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const jKode = (jRow?.kode || 'ULA').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';
  const isPonpes = jKode === 'PONPES';
  const isFormalMadrasah = jKode === 'MTS' || jKode === 'MA';
  const data = buildLpjMasterData(db, jenjangId, tahun);

  const nomorSk = nextNomorSkForJenjang(db, jenjangId, tahun);
  const tanggalSk = `${tahun}-07-01`;
  const tmtMulai = `${tahun}-07-01`;
  const berlakuSampai = `30 Juni ${tahun + 1}`;
  const tugas = u.jabatan || (isPkbm ? 'Tutor Pendidikan Kesetaraan' : isSmk ? 'Guru Sekolah Menengah Kejuruan' : isPonpes ? 'Ustadz / Pengajar Pondok Pesantren' : isFormalMadrasah ? 'Guru Madrasah' : 'Ustadz / Guru Diniyah');
  const pendidikan = (isPkbm || isSmk || isFormalMadrasah) ? 'S-1 Pendidikan' : 'Pondok Pesantren / S-1';
  const judul = isPkbm ? 'PENGANGKATAN TUTOR PENDIDIKAN KESETARAAN' : isPonpes ? 'PENGANGKATAN USTADZ / PENGURUS PONDOK PESANTREN' : 'PENGANGKATAN GURU TIDAK TETAP';
  const gajiPokok = Number(u.honor_bulanan || 0);
  const tunjangan = 0;
  const noUsulan = `${jKode || 'MU'}/pp.00.05/01/VI/${tahun}`;
  const tembusan = defaultTembusanYayasan(data);

  const blocks = generateDefaultSkBlocks(
    db,
    u,
    {
      tahun,
      nomor_sk: nomorSk,
      tanggal_sk: tanggalSk,
      tmt_mulai: tmtMulai,
      berlaku_sampai: berlakuSampai,
      pendidikan_terakhir: pendidikan,
      tugas_mengajar: tugas,
      gaji_pokok: gajiPokok,
      tunjangan,
      nomor_surat_usulan: noUsulan,
      judul,
    },
    data
  );

  const info = db
    .prepare(
      `INSERT INTO sk_ustadz (
        jenjang_id, tahun, ustadz_id, nomor_sk, tanggal_sk, tmt_mulai, berlaku_sampai,
        tempat_lahir, tanggal_lahir, pendidikan_terakhir, tugas_mengajar,
        gaji_pokok, tunjangan, nomor_surat_usulan, tembusan_json,
        judul, blocks_json, is_custom
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      jenjangId,
      tahun,
      u.id,
      nomorSk,
      tanggalSk,
      tmtMulai,
      berlakuSampai,
      pendidikan,
      tugas,
      gajiPokok,
      tunjangan,
      noUsulan,
      JSON.stringify(tembusan),
      judul,
      JSON.stringify(blocks)
    );

  return Number(info.lastInsertRowid);
}

export function ensureSkForUstadz(db: Database.Database, ustadzId: number, explicitTahun?: number): number {
  if (ustadzId === null || ustadzId === undefined) {
    throw new Error('Data ustadz tidak ditemukan.');
  }
  const existing = db.prepare('SELECT id FROM sk_ustadz WHERE ustadz_id = ?').get(ustadzId) as { id: number } | undefined;
  if (existing) return existing.id;

  const u =
    (db.prepare('SELECT * FROM ustadz WHERE id = ?').get(ustadzId) as any) ||
    (db.prepare('SELECT * FROM ustadz WHERE CAST(id AS TEXT) = CAST(? AS TEXT)').get(ustadzId) as any);
  if (!u) throw new Error('Data ustadz tidak ditemukan.');
  return ensureSkForUstadzRow(db, u, explicitTahun);
}

export function ensureAllSkUstadz(db: Database.Database, jenjangId?: number, tahun?: number): { created: number } {
  try {
    db.prepare('UPDATE ustadz SET id = rowid WHERE id IS NULL').run();
  } catch {
    // ignore if primary key cannot be null or rowid update is unnecessary
  }

  let query = `SELECT u.* FROM ustadz u LEFT JOIN sk_ustadz s ON s.ustadz_id = u.id WHERE s.id IS NULL AND u.id IS NOT NULL`;
  const params: any[] = [];
  if (jenjangId !== undefined) {
    query += ` AND u.jenjang_id = ?`;
    params.push(jenjangId);
  }
  if (tahun !== undefined) {
    query += ` AND u.tahun = ?`;
    params.push(tahun);
  }
  query += ` ORDER BY u.jenjang_id ASC, u.id ASC`;

  const missing = db.prepare(query).all(...params) as any[];
  let created = 0;
  db.transaction(() => {
    for (const row of missing) {
      if (!row || row.id === null || row.id === undefined) continue;
      try {
        ensureSkForUstadzRow(db, row, tahun);
        created++;
      } catch (err) {
        console.warn(`[ensureAllSkUstadz] Melewati baris ustadz id=${row.id}:`, err);
      }
    }
  })();
  return { created };
}

export interface SkMassalOptions {
  mode?: 'MISSING_ONLY' | 'UPDATE_NON_CUSTOM' | 'ALL';
  ustadz_ids?: number[];
  tanggal_sk?: string;
  tmt_mulai?: string;
  berlaku_sampai?: string;
  nomor_surat_usulan?: string;
  nomor_sk_prefix?: string;
  judul?: string;
  sync_honor_gaji?: boolean;
}

export interface SkMassalStatus {
  jenjang_id: number;
  tahun: number;
  total_ustadz: number;
  total_aktif: number;
  sudah_punya_sk: number;
  belum_punya_sk: number;
  draft_otomatis_count: number;
  custom_count: number;
  missing_list: Array<{ id: number; nama: string; jabatan: string; honor_bulanan: number }>;
  all_teachers: Array<{
    id: number;
    nama: string;
    jabatan: string;
    honor_bulanan: number;
    aktif: number;
    has_sk: boolean;
    sk_id: number | null;
    nomor_sk: string;
    is_custom: boolean;
  }>;
}

export function getSkUstadzMassalStatus(db: Database.Database, jenjangId: number, tahun = 2026): SkMassalStatus {
  try {
    db.prepare('UPDATE ustadz SET id = rowid WHERE id IS NULL').run();
  } catch {
    // ignore
  }
  const rows = db
    .prepare(
      `SELECT u.id, u.nama, u.jabatan, u.honor_bulanan, u.aktif,
              s.id as sk_id, s.nomor_sk, COALESCE(s.is_custom, 0) as is_custom
       FROM ustadz u
       LEFT JOIN sk_ustadz s ON s.ustadz_id = u.id
       WHERE u.jenjang_id = ? AND u.tahun = ? AND u.id IS NOT NULL
       ORDER BY u.aktif DESC, u.id ASC`
    )
    .all(jenjangId, tahun) as Array<{
    id: number;
    nama: string;
    jabatan: string;
    honor_bulanan: number;
    aktif: number;
    sk_id: number | null;
    nomor_sk: string | null;
    is_custom: number;
  }>;

  let totalAktif = 0;
  let sudahPunyaSk = 0;
  let draftOtomatisCount = 0;
  let customCount = 0;
  const missingList: Array<{ id: number; nama: string; jabatan: string; honor_bulanan: number }> = [];
  const allTeachers: SkMassalStatus['all_teachers'] = [];

  for (const r of rows) {
    const isAktif = Number(r.aktif ?? 1) === 1;
    if (isAktif) totalAktif++;
    const hasSk = r.sk_id != null;
    if (hasSk) {
      sudahPunyaSk++;
      if (Number(r.is_custom) === 1) customCount++;
      else draftOtomatisCount++;
    } else if (isAktif) {
      missingList.push({
        id: r.id,
        nama: r.nama,
        jabatan: r.jabatan || '',
        honor_bulanan: Number(r.honor_bulanan || 0),
      });
    }
    allTeachers.push({
      id: r.id,
      nama: r.nama,
      jabatan: r.jabatan || '',
      honor_bulanan: Number(r.honor_bulanan || 0),
      aktif: Number(r.aktif ?? 1),
      has_sk: hasSk,
      sk_id: r.sk_id ?? null,
      nomor_sk: r.nomor_sk || '',
      is_custom: Number(r.is_custom) === 1,
    });
  }

  return {
    jenjang_id: jenjangId,
    tahun,
    total_ustadz: rows.length,
    total_aktif: totalAktif,
    sudah_punya_sk: sudahPunyaSk,
    belum_punya_sk: missingList.length,
    draft_otomatis_count: draftOtomatisCount,
    custom_count: customCount,
    missing_list: missingList,
    all_teachers: allTeachers,
  };
}

function allocateCustomOrDefaultNomorSk(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  prefixPattern?: string,
  startSeq?: number
): { nomorSk: string; nextSeq: number } {
  const cleanPrefix = String(prefixPattern || '').trim();
  if (!cleanPrefix) {
    return {
      nomorSk: nextNomorSkForJenjang(db, jenjangId, tahun),
      nextSeq: (startSeq || 1) + 1,
    };
  }
  let seq = Math.max(1, Number(startSeq || 1));
  while (true) {
    const seqStr = String(seq).padStart(2, '0');
    const candidate = cleanPrefix.includes('{NO}')
      ? cleanPrefix.replace(/\{NO\}/g, seqStr)
      : `${seqStr}/${cleanPrefix.replace(/^\/+/, '')}`;
    const exists = db.prepare('SELECT id FROM sk_ustadz WHERE nomor_sk = ?').get(candidate);
    if (!exists) return { nomorSk: candidate, nextSeq: seq + 1 };
    seq++;
  }
}

export function issueSkMassal(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  options: SkMassalOptions = {}
): {
  created: number;
  updated: number;
  skipped_custom: number;
  total_processed: number;
  lembaga_created: number;
} {
  try {
    db.prepare('UPDATE ustadz SET id = rowid WHERE id IS NULL').run();
  } catch {
    // ignore
  }

  const mode = options.mode || 'MISSING_ONLY';
  const idFilter =
    Array.isArray(options.ustadz_ids) && options.ustadz_ids.length > 0
      ? new Set(options.ustadz_ids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))
      : null;

  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const jKode = (jRow?.kode || 'ULA').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';
  const isPonpes = jKode === 'PONPES';
  const isFormalMadrasah = jKode === 'MTS' || jKode === 'MA';
  const data = buildLpjMasterData(db, jenjangId, tahun);

  const defaultTanggalSk = String(options.tanggal_sk || '').trim() || `${tahun}-07-01`;
  const defaultTmtMulai = String(options.tmt_mulai || '').trim() || `${tahun}-07-01`;
  const defaultBerlaku = String(options.berlaku_sampai || '').trim() || `30 Juni ${tahun + 1}`;
  const defaultNoUsulan = String(options.nomor_surat_usulan || '').trim() || `${jKode || 'MU'}/pp.00.05/01/VI/${tahun}`;
  const defaultJudul =
    String(options.judul || '').trim() ||
    (isPkbm
      ? 'PENGANGKATAN TUTOR PENDIDIKAN KESETARAAN'
      : isPonpes
        ? 'PENGANGKATAN USTADZ / PENGURUS PONDOK PESANTREN'
        : 'PENGANGKATAN GURU TIDAK TETAP');
  const defaultPendidikan = isPkbm || isSmk || isFormalMadrasah ? 'S-1 Pendidikan' : 'Pondok Pesantren / S-1';
  const defaultTembusan = defaultTembusanYayasan(data);

  const teachers = db
    .prepare(
      `SELECT u.*, s.id as existing_sk_id, s.nomor_sk as existing_nomor_sk, s.tanggal_sk as existing_tanggal_sk,
              s.tmt_mulai as existing_tmt_mulai, s.berlaku_sampai as existing_berlaku_sampai,
              s.tempat_lahir as existing_tempat_lahir, s.tanggal_lahir as existing_tanggal_lahir,
              s.pendidikan_terakhir as existing_pendidikan, s.tugas_mengajar as existing_tugas,
              s.gaji_pokok as existing_gaji_pokok, s.tunjangan as existing_tunjangan,
              s.nomor_surat_usulan as existing_no_usulan, s.tembusan_json as existing_tembusan_json,
              s.judul as existing_judul, COALESCE(s.is_custom, 0) as existing_is_custom
       FROM ustadz u
       LEFT JOIN sk_ustadz s ON s.ustadz_id = u.id
       WHERE u.jenjang_id = ? AND u.tahun = ? AND u.id IS NOT NULL
       ORDER BY u.aktif DESC, u.id ASC`
    )
    .all(jenjangId, tahun) as any[];

  let created = 0;
  let updated = 0;
  let skippedCustom = 0;
  let totalProcessed = 0;
  let seq = 1;

  db.transaction(() => {
    for (const u of teachers) {
      if (idFilter) {
        if (!idFilter.has(Number(u.id))) continue;
      } else if (Number(u.aktif ?? 1) !== 1 && !u.existing_sk_id) {
        continue;
      }

      if (!u.existing_sk_id) {
        const allocated = allocateCustomOrDefaultNomorSk(db, jenjangId, tahun, options.nomor_sk_prefix, seq);
        seq = allocated.nextSeq;
        const tugas =
          u.jabatan ||
          (isPkbm
            ? 'Tutor Pendidikan Kesetaraan'
            : isSmk
              ? 'Guru Sekolah Menengah Kejuruan'
              : isPonpes
                ? 'Ustadz / Pengajar Pondok Pesantren'
                : isFormalMadrasah
                  ? 'Guru Madrasah'
                  : 'Ustadz / Guru Diniyah');
        const gajiPokok = Number(u.honor_bulanan || 0);
        const blocks = generateDefaultSkBlocks(
          db,
          u,
          {
            tahun,
            nomor_sk: allocated.nomorSk,
            tanggal_sk: defaultTanggalSk,
            tmt_mulai: defaultTmtMulai,
            berlaku_sampai: defaultBerlaku,
            pendidikan_terakhir: u.pendidikan_terakhir || defaultPendidikan,
            tugas_mengajar: tugas,
            gaji_pokok: gajiPokok,
            tunjangan: 0,
            nomor_surat_usulan: defaultNoUsulan,
            judul: defaultJudul,
          },
          data
        );

        db.prepare(
          `INSERT INTO sk_ustadz (
            jenjang_id, tahun, ustadz_id, nomor_sk, tanggal_sk, tmt_mulai, berlaku_sampai,
            tempat_lahir, tanggal_lahir, pendidikan_terakhir, tugas_mengajar,
            gaji_pokok, tunjangan, nomor_surat_usulan, tembusan_json,
            judul, blocks_json, is_custom
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          jenjangId,
          tahun,
          u.id,
          allocated.nomorSk,
          defaultTanggalSk,
          defaultTmtMulai,
          defaultBerlaku,
          String(u.tempat_lahir || ''),
          String(u.tanggal_lahir || ''),
          String(u.pendidikan_terakhir || defaultPendidikan),
          tugas,
          gajiPokok,
          0,
          defaultNoUsulan,
          JSON.stringify(defaultTembusan),
          defaultJudul,
          JSON.stringify(blocks)
        );
        created++;
        totalProcessed++;
      } else if (mode === 'UPDATE_NON_CUSTOM' || mode === 'ALL') {
        if (mode === 'UPDATE_NON_CUSTOM' && Number(u.existing_is_custom) === 1) {
          skippedCustom++;
          continue;
        }
        let nextNomor = String(u.existing_nomor_sk || '');
        if (options.nomor_sk_prefix && String(options.nomor_sk_prefix).trim()) {
          const allocated = allocateCustomOrDefaultNomorSk(db, jenjangId, tahun, options.nomor_sk_prefix, seq);
          seq = allocated.nextSeq;
          nextNomor = allocated.nomorSk;
        }
        const nextTanggalSk = String(options.tanggal_sk || '').trim() || String(u.existing_tanggal_sk || defaultTanggalSk);
        const nextTmt = String(options.tmt_mulai || '').trim() || String(u.existing_tmt_mulai || defaultTmtMulai);
        const nextBerlaku = String(options.berlaku_sampai || '').trim() || String(u.existing_berlaku_sampai || defaultBerlaku);
        const nextNoUsulan = String(options.nomor_surat_usulan || '').trim() || String(u.existing_no_usulan || defaultNoUsulan);
        const nextJudul = String(options.judul || '').trim() || String(u.existing_judul || defaultJudul);
        const nextGaji = options.sync_honor_gaji
          ? Number(u.honor_bulanan || 0)
          : Number(u.existing_gaji_pokok ?? u.honor_bulanan ?? 0);
        const nextPendidikan = String(u.existing_pendidikan || u.pendidikan_terakhir || defaultPendidikan);
        const nextTugas = String(u.existing_tugas || u.jabatan || '');
        const nextTunjangan = Number(u.existing_tunjangan || 0);

        const blocks = generateDefaultSkBlocks(
          db,
          u,
          {
            tahun,
            nomor_sk: nextNomor,
            tanggal_sk: nextTanggalSk,
            tmt_mulai: nextTmt,
            berlaku_sampai: nextBerlaku,
            tempat_lahir: u.existing_tempat_lahir || u.tempat_lahir || '',
            tanggal_lahir: u.existing_tanggal_lahir || u.tanggal_lahir || '',
            pendidikan_terakhir: nextPendidikan,
            tugas_mengajar: nextTugas,
            gaji_pokok: nextGaji,
            tunjangan: nextTunjangan,
            nomor_surat_usulan: nextNoUsulan,
            judul: nextJudul,
          },
          data
        );

        db.prepare(
          `UPDATE sk_ustadz SET
            nomor_sk = ?, tanggal_sk = ?, tmt_mulai = ?, berlaku_sampai = ?,
            gaji_pokok = ?, nomor_surat_usulan = ?, judul = ?,
            blocks_json = ?, is_custom = 0, updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        ).run(
          nextNomor,
          nextTanggalSk,
          nextTmt,
          nextBerlaku,
          nextGaji,
          nextNoUsulan,
          nextJudul,
          JSON.stringify(blocks),
          u.existing_sk_id
        );
        updated++;
        totalProcessed++;
      }
    }
  })();

  const lembagaRes = ensureAllSkLembaga(db, jenjangId, tahun);
  return {
    created,
    updated,
    skipped_custom: skippedCustom,
    total_processed: totalProcessed,
    lembaga_created: lembagaRes.created,
  };
}

function hydrateSkRow(db: Database.Database, row: any, prebuiltData?: LpjMasterData): SkUstadzRecord {
  const tahun = Number(row.tahun || 2026);
  const data = prebuiltData || buildLpjMasterData(db, row.jenjang_id || 1, tahun);
  const defaultTembusan = defaultTembusanYayasan(data);
  const tembusan = parseTembusanJson(row.tembusan_json, defaultTembusan);

  let blocks: SpjBlock[] = [];
  if (row.is_custom && row.blocks_json) {
    try {
      const parsed = JSON.parse(row.blocks_json);
      if (Array.isArray(parsed) && parsed.length > 0) blocks = parsed;
    } catch {
      // fall back to regenerated default
    }
  }
  if (blocks.length === 0) {
    blocks = generateDefaultSkBlocks(
      db,
      {
        id: row.ustadz_id,
        jenjang_id: row.jenjang_id,
        nama: row.nama_ustadz,
        nik: row.nik,
        nuptk: row.nuptk,
        jabatan: row.jabatan,
        honor_bulanan: row.honor_bulanan,
      },
      {
        tahun,
        nomor_sk: row.nomor_sk,
        tanggal_sk: row.tanggal_sk,
        tmt_mulai: row.tmt_mulai,
        berlaku_sampai: row.berlaku_sampai,
        tempat_lahir: row.tempat_lahir,
        tanggal_lahir: row.tanggal_lahir,
        pendidikan_terakhir: row.pendidikan_terakhir,
        tugas_mengajar: row.tugas_mengajar,
        gaji_pokok: Number(row.gaji_pokok ?? row.honor_bulanan ?? 0),
        tunjangan: Number(row.tunjangan ?? 0),
        nomor_surat_usulan: row.nomor_surat_usulan || '',
        judul: row.judul,
      },
      data
    );
  }
  return {
    id: row.id,
    jenjang_id: row.jenjang_id,
    tahun,
    ustadz_id: row.ustadz_id,
    nomor_sk: row.nomor_sk,
    tanggal_sk: row.tanggal_sk,
    tmt_mulai: row.tmt_mulai,
    berlaku_sampai: row.berlaku_sampai,
    tempat_lahir: row.tempat_lahir || '',
    tanggal_lahir: row.tanggal_lahir || '',
    pendidikan_terakhir: row.pendidikan_terakhir || '',
    tugas_mengajar: row.tugas_mengajar || row.jabatan || '',
    gaji_pokok: Number(row.gaji_pokok ?? row.honor_bulanan ?? 0),
    tunjangan: Number(row.tunjangan ?? 0),
    nomor_surat_usulan: row.nomor_surat_usulan || '',
    tembusan,
    judul: row.judul || 'PENGANGKATAN GURU TIDAK TETAP',
    blocks,
    is_custom: Boolean(row.is_custom),
    updated_at: row.updated_at,
    nama_ustadz: row.nama_ustadz,
    nik: row.nik || '',
    nuptk: row.nuptk || '',
    jabatan: row.jabatan || '',
    honor_bulanan: Number(row.honor_bulanan || 0),
    aktif: Number(row.aktif ?? 1),
  };
}

export function getAllSkUstadz(db: Database.Database, jenjangId = 1, tahun = 2026): SkUstadzRecord[] {
  ensureAllSkUstadz(db, jenjangId, tahun);
  const data = buildLpjMasterData(db, jenjangId, tahun);
  const rows = db
    .prepare(
      `SELECT s.*, u.nama as nama_ustadz, u.nik, u.nuptk, u.jabatan, u.honor_bulanan, u.aktif
       FROM sk_ustadz s
       JOIN ustadz u ON u.id = s.ustadz_id
       WHERE s.jenjang_id = ? AND u.tahun = ?
       ORDER BY u.aktif DESC, u.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  return rows.map((r) => hydrateSkRow(db, r, data));
}

export function getSkUstadzById(db: Database.Database, skId: number): SkUstadzRecord | null {
  const row = db
    .prepare(
      `SELECT s.*, u.nama as nama_ustadz, u.nik, u.nuptk, u.jabatan, u.honor_bulanan, u.aktif
       FROM sk_ustadz s
       JOIN ustadz u ON u.id = s.ustadz_id
       WHERE s.id = ?`
    )
    .get(skId) as any;
  if (!row) return null;
  return hydrateSkRow(db, row);
}

export function updateSkUstadz(
  db: Database.Database,
  skId: number,
  payload: {
    nomor_sk?: string;
    tanggal_sk?: string;
    tmt_mulai?: string;
    berlaku_sampai?: string;
    tempat_lahir?: string;
    tanggal_lahir?: string;
    pendidikan_terakhir?: string;
    tugas_mengajar?: string;
    gaji_pokok?: number;
    tunjangan?: number;
    nomor_surat_usulan?: string;
    tembusan?: string[];
    judul?: string;
    blocks?: SpjBlock[];
    regenerateBlocks?: boolean;
  }
): SkUstadzRecord {
  const cur = getSkUstadzById(db, skId);
  if (!cur) throw new Error('Data SK Ustadz tidak ditemukan.');

  const nextNomor = (payload.nomor_sk ?? cur.nomor_sk).trim();
  const nextTgl = (payload.tanggal_sk ?? cur.tanggal_sk).trim();
  const nextTmt = (payload.tmt_mulai ?? cur.tmt_mulai).trim();
  const nextBerlaku = (payload.berlaku_sampai ?? cur.berlaku_sampai).trim();
  const nextTptLahir = (payload.tempat_lahir ?? cur.tempat_lahir).trim();
  const nextTglLahir = (payload.tanggal_lahir ?? cur.tanggal_lahir).trim();
  const nextPendidikan = (payload.pendidikan_terakhir ?? cur.pendidikan_terakhir).trim();
  const nextTugas = (payload.tugas_mengajar ?? cur.tugas_mengajar).trim();
  const nextGajiPokok = payload.gaji_pokok !== undefined ? Math.max(0, Number(payload.gaji_pokok || 0)) : cur.gaji_pokok;
  const nextTunjangan = payload.tunjangan !== undefined ? Math.max(0, Number(payload.tunjangan || 0)) : cur.tunjangan;
  const nextNoUsulan = (payload.nomor_surat_usulan ?? cur.nomor_surat_usulan).trim();
  const nextTembusan = Array.isArray(payload.tembusan)
    ? payload.tembusan.map((t) => String(t).trim()).filter(Boolean)
    : cur.tembusan;
  const nextJudul = (payload.judul ?? cur.judul).trim();

  let nextBlocks: SpjBlock[];
  let isCustom = cur.is_custom ? 1 : 0;

  if (payload.regenerateBlocks) {
    nextBlocks = generateDefaultSkBlocks(
      db,
      {
        id: cur.ustadz_id,
        jenjang_id: cur.jenjang_id,
        nama: cur.nama_ustadz,
        nik: cur.nik,
        nuptk: cur.nuptk,
        jabatan: cur.jabatan,
        honor_bulanan: cur.honor_bulanan,
      },
      {
        tahun: cur.tahun,
        nomor_sk: nextNomor,
        tanggal_sk: nextTgl,
        tmt_mulai: nextTmt,
        berlaku_sampai: nextBerlaku,
        tempat_lahir: nextTptLahir,
        tanggal_lahir: nextTglLahir,
        pendidikan_terakhir: nextPendidikan,
        tugas_mengajar: nextTugas,
        gaji_pokok: nextGajiPokok,
        tunjangan: nextTunjangan,
        nomor_surat_usulan: nextNoUsulan,
        judul: nextJudul,
      }
    );
    isCustom = 0;
  } else if (Array.isArray(payload.blocks)) {
    nextBlocks = payload.blocks;
    isCustom = 1;
  } else {
    nextBlocks = cur.blocks;
  }

  db.prepare(
    `UPDATE sk_ustadz SET
      nomor_sk = ?, tanggal_sk = ?, tmt_mulai = ?, berlaku_sampai = ?,
      tempat_lahir = ?, tanggal_lahir = ?, pendidikan_terakhir = ?, tugas_mengajar = ?,
      gaji_pokok = ?, tunjangan = ?, nomor_surat_usulan = ?, tembusan_json = ?,
      judul = ?, blocks_json = ?, is_custom = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(
    nextNomor,
    nextTgl,
    nextTmt,
    nextBerlaku,
    nextTptLahir,
    nextTglLahir,
    nextPendidikan,
    nextTugas,
    nextGajiPokok,
    nextTunjangan,
    nextNoUsulan,
    JSON.stringify(nextTembusan),
    nextJudul,
    JSON.stringify(nextBlocks),
    isCustom,
    skId
  );

  return getSkUstadzById(db, skId)!;
}

// ==================== 2. RENDERER YAYASAN (EXACT MATCH REFERENCE PDF + WORD) ====================

function drawKopYayasanPdf(doc: PDFKit.PDFDocument, data: LpjMasterData, yStart = 34): number {
  const yayasan = extractYayasanInfo(data);
  const left = 46;
  const right = doc.page.width - 46;
  const uploadedY = drawUploadedKopPdf(doc, data.profil?.kop_yayasan_path || data.profil?.kop_surat_path, left, right, yStart, 92);
  if (uploadedY !== null) {
    return uploadedY;
  }

  if (data.logoPath && isImageFile(data.logoPath)) {
    try {
      doc.image(data.logoPath, left + 2, yStart + 2, { fit: [64, 64] });
    } catch {
      // ignore invalid image
    }
  }

  const textLeft = data.logoPath && isImageFile(data.logoPath) ? left + 74 : left;
  const textWidth = right - textLeft;

  let curY = yStart;
  doc
    .fillColor('#0F172A')
    .font('Times-Bold')
    .fontSize(14)
    .text(yayasan.line1, textLeft, curY, { width: textWidth, align: 'center' });
  curY += 17;

  if (yayasan.line2) {
    doc
      .font('Times-Bold')
      .fontSize(16.5)
      .text(yayasan.line2, textLeft, curY, { width: textWidth, align: 'center' });
    curY += 20;
  }

  doc
    .font('Times-Bold')
    .fontSize(8.5)
    .text(
      `Akta Notaris: ${yayasan.aktaNotaris}  |  SK Kemenkumham RI: ${yayasan.skKemenkumham}`,
      textLeft,
      curY,
      { width: textWidth, align: 'center' }
    );
  curY += 12;

  doc
    .font('Times-Italic')
    .fontSize(8.5)
    .text(
      `Alamat: ${yayasan.alamatYayasan}  |  Telp. ${yayasan.teleponYayasan}`,
      textLeft,
      curY,
      { width: textWidth, align: 'center' }
    );

  const lineY = Math.max(yStart + 68, curY + 14);
  doc.moveTo(left, lineY).lineTo(right, lineY).lineWidth(2).strokeColor('#0F172A').stroke();
  doc.moveTo(left, lineY + 3).lineTo(right, lineY + 3).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return lineY + 14;
}

function drawKopLembagaPdf(doc: PDFKit.PDFDocument, data: LpjMasterData, yStart = 34): number {
  const left = 46;
  const right = doc.page.width - 46;
  const uploadedY = drawUploadedKopPdf(doc, data.profil?.kop_surat_path, left, right, yStart, 92);
  if (uploadedY !== null) {
    return uploadedY;
  }

  if (data.logoPath && isImageFile(data.logoPath)) {
    try {
      doc.image(data.logoPath, left + 2, yStart + 2, { fit: [64, 64] });
    } catch {
      // ignore invalid image
    }
  }

  const textLeft = data.logoPath && isImageFile(data.logoPath) ? left + 74 : left;
  const textWidth = right - textLeft;

  let curY = yStart;
  doc
    .fillColor('#0F172A')
    .font('Times-Bold')
    .fontSize(13)
    .text(data.kopLine1, textLeft, curY, { width: textWidth, align: 'center' });
  curY += 16;

  if (data.kopLine2) {
    doc
      .font('Times-Bold')
      .fontSize(15.5)
      .text(data.kopLine2, textLeft, curY, { width: textWidth, align: 'center' });
    curY += 19;
  }

  if (data.profil?.nomor_identitas) {
    doc
      .font('Times-Bold')
      .fontSize(8.5)
      .text(
        `${(data.isPkbm || data.isSmk) ? 'NPSN' : 'NSM / Statistik'}: ${data.profil.nomor_identitas}${data.profil?.telepon ? `  |  Telp. ${data.profil.telepon}` : ''}`,
        textLeft,
        curY,
        { width: textWidth, align: 'center' }
      );
    curY += 12;
  }

  doc
    .font('Times-Italic')
    .fontSize(8.5)
    .text(data.kopAlamat, textLeft, curY, { width: textWidth, align: 'center' });

  const lineY = Math.max(yStart + 68, curY + 14);
  doc.moveTo(left, lineY).lineTo(right, lineY).lineWidth(2).strokeColor('#0F172A').stroke();
  doc.moveTo(left, lineY + 3).lineTo(right, lineY + 3).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return lineY + 14;
}

export function renderSkUstadzOnPdfDoc(
  doc: PDFKit.PDFDocument,
  sk: SkUstadzRecord,
  prebuiltData: LpjMasterData
) {
  const data: LpjMasterData = {
    ...prebuiltData,
    tanggalPanjang: fmtTanggalIndo(sk.tanggal_sk, sk.tahun),
  };
  const yayasan = extractYayasanInfo(data);
  const left = 52;
  const pageW = doc.page.width;
  const width = pageW - left * 2;
  let y = drawKopYayasanPdf(doc, data, 34);

  const checkBreak = (needed: number) => {
    if (y + needed > doc.page.height - 46) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = 44;
    }
  };

  if (sk.is_custom) {
    // Render user-edited blocks cleanly with Yayasan Kop & Signature
    for (const blk of sk.blocks) {
      const sz = blk.fontSize || 10.5;
      const fontName = blk.bold ? 'Times-Bold' : blk.italic ? 'Times-Italic' : 'Times-Roman';
      if (blk.type === 'kv') {
        const lblW = 115;
        const valW = width - lblW - 14;
        doc.font('Times-Roman').fontSize(sz);
        const h = Math.max(15, doc.heightOfString(blk.text || '-', { width: valW, align: 'justify' }));
        checkBreak(h + 4);
        doc.font('Times-Roman').text(blk.label || '', left, y, { width: lblW });
        doc.text(':', left + lblW, y);
        doc.font(blk.bold ? 'Times-Bold' : 'Times-Roman').text(blk.text || '-', left + lblW + 10, y, { width: valW, align: 'justify' });
        y += h + 5;
      } else {
        doc.font(fontName).fontSize(sz);
        const h = doc.heightOfString(blk.text || '', { width, align: blk.align || 'left' });
        checkBreak(h + 6);
        doc.text(blk.text || '', left, y, { width, align: blk.align || 'left', underline: blk.underline });
        y += h + 6;
      }
    }
  } else {
    // Exact reference PDF template layout
    doc.fillColor('#0F172A').font('Times-Bold').fontSize(12).text('SURAT KEPUTUSAN', left, y, { width, align: 'center' });
    y += 16;
    doc
      .font('Times-Bold')
      .fontSize(10.5)
      .text(`KETUA ${yayasan.namaYayasan.toUpperCase()}`, left, y, { width, align: 'center' });
    y += 15;
    doc.font('Times-Italic').fontSize(10).text(`Nomor: ${sk.nomor_sk}`, left, y, { width, align: 'center' });
    y += 20;

    doc.font('Times-Bold').fontSize(10).text('TENTANG', left, y, { width, align: 'center' });
    y += 14;
    doc.font('Times-Bold').fontSize(10.5).text(sk.judul.toUpperCase(), left, y, { width, align: 'center' });
    y += 14;
    doc
      .font('Times-Bold')
      .fontSize(10.5)
      .text(`PADA ${data.namaMadrasah.toUpperCase()}`, left, y, { width, align: 'center' });
    y += 22;

    const labelW = 92;
    const colonX = left + labelW;
    const contentX = colonX + 12;
    const contentW = left + width - contentX;

    const drawClauseRow = (label: string, text: string) => {
      doc.font('Times-Roman').fontSize(10);
      const h = doc.heightOfString(text, { width: contentW, align: 'justify', lineGap: 2 });
      checkBreak(h + 8);
      doc.fillColor('#0F172A').font('Times-Roman').fontSize(10).text(label, left, y, { width: labelW });
      doc.text(':', colonX, y);
      doc.text(text, contentX, y, { width: contentW, align: 'justify', lineGap: 2 });
      y += h + 8;
    };

    const jenisTenaga = data.isPkbm ? 'Tutor Tidak Tetap' : 'Guru Tidak Tetap';
    const noUsulan = sk.nomor_surat_usulan || `${data.jenjangKode || 'MU'}/pp.00.05/01/VI/${sk.tahun}`;
    drawClauseRow(
      'MEMBACA',
      `Surat Usulan dari Kepala ${data.namaMadrasah} Nomor: ${noUsulan} tentang Pengangkatan ${jenisTenaga}.`
    );
    drawClauseRow(
      'MENIMBANG',
      `a. Bahwa masih dibutuhkan ${jenisTenaga} untuk membantu kelancaran kegiatan belajar mengajar di ${data.namaMadrasah};\nb. Bahwa nama yang diusulkan telah memenuhi persyaratan administratif maupun kelayakan mengajar sesuai ketentuan yang berlaku.`
    );
    drawClauseRow(
      'MENGINGAT',
      (data.isPkbm || data.isSmk)
        ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP, serta Anggaran Dasar dan Anggaran Rumah Tangga ${yayasan.namaYayasan}.`
        : `Keputusan Direktur Jenderal Kelembagaan Islam Nomor: 28.A/E/1990 tentang Syarat-Syarat dan Tata Cara Pendirian Madrasah Swasta, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan serta peraturan perundang-undangan pendidikan madrasah terkait yang berlaku.`
    );

    y += 4;
    checkBreak(38);
    doc.font('Times-Bold').fontSize(11).text('MEMUTUSKAN', left, y, { width, align: 'center' });
    y += 18;
    doc.font('Times-Roman').fontSize(10).text('MENETAPKAN', left, y);
    y += 16;

    // PERTAMA intro
    const pertamaIntro = `Mengangkat menjadi ${jenisTenaga} pada ${yayasan.namaYayasan} kepada:`;
    doc.font('Times-Roman').fontSize(10);
    const introH = doc.heightOfString(pertamaIntro, { width: contentW, align: 'justify' });
    checkBreak(introH + 115);
    doc.text('PERTAMA', left, y, { width: labelW });
    doc.text(':', colonX, y);
    doc.text(pertamaIntro, contentX, y, { width: contentW, align: 'justify' });
    y += introH + 8;

    // Left-vertical-bar bordered 5-row detail block (exact reference layout)
    const ttlParts = [sk.tempat_lahir?.trim(), sk.tanggal_lahir?.trim()].filter(Boolean);
    const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;
    const detailRows: Array<[string, string, boolean]> = [
      ['Nama Lengkap & Gelar', sk.nama_ustadz, true],
      ['Tempat, Tanggal Lahir', ttlText, false],
      ['Pendidikan Terakhir', sk.pendidikan_terakhir || '-', false],
      ['Unit Kerja & Tugas', `${sk.tugas_mengajar || sk.jabatan || jenisTenaga} di ${data.namaMadrasah}`, false],
      ['Masa Tugas (TMT)', `${fmtTanggalIndo(sk.tmt_mulai, sk.tahun)} s.d. ${sk.berlaku_sampai}`, false],
    ];

    const barX = contentX + 2;
    const barStartY = y - 2;
    const bioLblX = contentX + 10;
    const bioLblW = 122;
    const bioColX = bioLblX + bioLblW;
    const bioValX = bioColX + 10;
    const bioValW = left + width - bioValX;

    for (const [lbl, val, isBold] of detailRows) {
      doc.font(isBold ? 'Times-Bold' : 'Times-Roman').fontSize(10);
      const rh = Math.max(15, doc.heightOfString(val, { width: bioValW }));
      doc.font('Times-Roman').fontSize(10).text(lbl, bioLblX, y, { width: bioLblW });
      doc.text(':', bioColX, y);
      doc.font(isBold ? 'Times-Bold' : 'Times-Roman').text(val, bioValX, y, { width: bioValW });
      y += rh + 4;
    }

    // Draw the vertical left bar spanning the 5 rows
    doc
      .moveTo(barX, barStartY)
      .lineTo(barX, y - 2)
      .lineWidth(1.5)
      .strokeColor('#0F172A')
      .stroke();
    y += 10;

    drawClauseRow(
      'KEDUA',
      `Kepada yang bersangkutan diberikan gaji pokok sebesar ${fmtRpSkValue(sk.gaji_pokok)} dan tunjangan sebesar ${fmtRpSkValue(sk.tunjangan)} per bulan sesuai kemampuan keuangan yayasan.`
    );
    drawClauseRow(
      'KETIGA',
      `1. Keputusan ini disampaikan kepada yang bersangkutan untuk diketahui dan dilaksanakan dengan penuh tanggung jawab;\n2. Apabila di kemudian hari terdapat kekeliruan dalam penetapan ini, akan diadakan pembetulan sebagaimana mestinya.`
    );
    drawClauseRow('KEEMPAT', 'Keputusan ini mulai berlaku sejak tanggal ditetapkan.');
  }

  // Signature block (right half) + Bottom-left Tembusan
  checkBreak(165);
  y += 12;
  const sigX = left + width * 0.52;
  const sigW = width * 0.48;
  const sigLblW = 76;

  doc.fillColor('#0F172A').font('Times-Roman').fontSize(10);
  doc.text('Ditetapkan di', sigX, y, { width: sigLblW });
  doc.text(`: ${yayasan.tempatPenetapan}`, sigX + sigLblW, y, { width: sigW - sigLblW });
  y += 14;
  doc.text('Pada tanggal', sigX, y, { width: sigLblW });
  doc.text(`: ${fmtTanggalIndo(sk.tanggal_sk, sk.tahun)}`, sigX + sigLblW, y, { width: sigW - sigLblW });
  y += 18;

  doc.font('Times-Bold').fontSize(10);
  const ketuaLine = yayasan.line2 ? yayasan.line1.replace(/^YAYASAN\s+/i, 'Ketua Yayasan ') : `Ketua ${yayasan.namaYayasan}`;
  doc.text(ketuaLine, sigX, y, { width: sigW });
  y += 13;
  if (yayasan.line2) {
    doc.text(yayasan.line2, sigX, y, { width: sigW });
    y += 14;
  }

  if (data.stempelPath && isImageFile(data.stempelPath)) {
    try {
      doc.image(data.stempelPath, sigX + 6, y + 2, { fit: [62, 62] });
    } catch {
      // ignore
    }
  }

  const signY = y + 52;
  doc
    .font('Times-Bold')
    .fontSize(10.5)
    .text(yayasan.ketuaYayasan, sigX, signY, { width: sigW, underline: true });

  // Bottom-left Tembusan
  let tembY = signY + 26;
  if (tembY + 55 > doc.page.height - 32) {
    tembY = doc.page.height - 76;
  }
  const tembList = sk.tembusan.length > 0 ? sk.tembusan : defaultTembusanYayasan(data);
  doc.font('Times-Bold').fontSize(9.5).text('Tembusan disampaikan kepada Yth.:', left, tembY);
  tembY += 13;
  doc.font('Times-Roman').fontSize(9);
  tembList.forEach((item, idx) => {
    doc.text(`${idx + 1}. ${item}`, left, tembY, { width: width * 0.65 });
    tembY += 12;
  });
}

export function buildSkUstadzWordNodes(sk: SkUstadzRecord, prebuiltData: LpjMasterData): any[] {
  const data: LpjMasterData = {
    ...prebuiltData,
    tanggalPanjang: fmtTanggalIndo(sk.tanggal_sk, sk.tahun),
  };
  const yayasan = extractYayasanInfo(data);
  const font = 'Times New Roman';
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };
  const kopBottomBorder = {
    ...noBorder,
    bottom: { style: BorderStyle.THICK_THIN_SMALL_GAP, size: 18, color: '000000' },
  };
  const leftBarBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.SINGLE, size: 12, color: '000000' },
  };

  const nodes: any[] = [];

  // Kop Yayasan
  const uploadedKopYayasan = makeUploadedKopWordNode(data.profil?.kop_yayasan_path || data.profil?.kop_surat_path, 630, 130);
  if (uploadedKopYayasan) {
    nodes.push(...uploadedKopYayasan, new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }));
  } else {
    let logoPara = new Paragraph({ children: [] });
    if (data.logoPath && isImageFile(data.logoPath)) {
      try {
        logoPara = new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: getImageType(data.logoPath),
              data: fs.readFileSync(data.logoPath),
              transformation: { width: 72, height: 72 },
            }),
          ],
        });
      } catch {
        // ignore
      }
    }
    const kopTextParas: Paragraph[] = [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 20, after: 20 },
        children: [new TextRun({ text: yayasan.line1, bold: true, size: 26, font, color: '000000' })],
      }),
    ];
    if (yayasan.line2) {
      kopTextParas.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 10, after: 30 },
          children: [new TextRun({ text: yayasan.line2, bold: true, size: 32, font, color: '000000' })],
        })
      );
    }
    kopTextParas.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 20 },
        children: [
          new TextRun({
            text: `Akta Notaris: ${yayasan.aktaNotaris}  |  SK Kemenkumham RI: ${yayasan.skKemenkumham}`,
            bold: true,
            size: 17,
            font,
            color: '000000',
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 60 },
        children: [
          new TextRun({
            text: `Alamat: ${yayasan.alamatYayasan}  |  Telp. ${yayasan.teleponYayasan}`,
            italics: true,
            size: 17,
            font,
            color: '000000',
          }),
        ],
      })
    );

    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({ borders: kopBottomBorder, width: { size: 16, type: WidthType.PERCENTAGE }, children: [logoPara] }),
              new TableCell({ borders: kopBottomBorder, width: { size: 84, type: WidthType.PERCENTAGE }, children: kopTextParas }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 120, after: 40 }, children: [] })
    );
  }

  const pWord = (text: string, opts: { bold?: boolean; italics?: boolean; underline?: boolean; size?: number; align?: any; spaceBefore?: number; spaceAfter?: number } = {}) =>
    new Paragraph({
      alignment: opts.align ?? AlignmentType.LEFT,
      spacing: { before: opts.spaceBefore ?? 20, after: opts.spaceAfter ?? 40 },
      children: [
        new TextRun({
          text,
          bold: opts.bold,
          italics: opts.italics,
          underline: opts.underline ? { type: UnderlineType.SINGLE } : undefined,
          size: opts.size ?? 20,
          font,
          color: '000000',
        }),
      ],
    });

  const makeClauseRow = (label: string, lines: string[]) =>
    new TableRow({
      children: [
        new TableCell({ borders: noBorder, width: { size: 19, type: WidthType.PERCENTAGE }, children: [pWord(label, { size: 20 })] }),
        new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
        new TableCell({
          borders: noBorder,
          width: { size: 78, type: WidthType.PERCENTAGE },
          children: lines.map((ln) => pWord(ln, { size: 20, align: AlignmentType.JUSTIFIED, spaceAfter: 60 })),
        }),
      ],
    });

  if (sk.is_custom) {
    for (const blk of sk.blocks) {
      if (blk.type === 'kv') {
        nodes.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ borders: noBorder, width: { size: 25, type: WidthType.PERCENTAGE }, children: [pWord(blk.label || '', { size: 20 })] }),
                  new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
                  new TableCell({ borders: noBorder, width: { size: 72, type: WidthType.PERCENTAGE }, children: String(blk.text || '').split('\n').map((l) => pWord(l, { bold: blk.bold, size: 20, align: AlignmentType.JUSTIFIED })) }),
                ],
              }),
            ],
          })
        );
      } else {
        for (const ln of String(blk.text || '').split('\n')) {
          nodes.push(
            pWord(ln, {
              bold: blk.bold ?? blk.type === 'heading',
              italics: blk.italic,
              underline: blk.underline,
              size: Math.round((blk.fontSize || 10.5) * 2),
              align: blk.align === 'center' ? AlignmentType.CENTER : blk.align === 'right' ? AlignmentType.RIGHT : blk.align === 'justify' ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
            })
          );
        }
      }
    }
  } else {
    const jenisTenaga = data.isPkbm ? 'Tutor Tidak Tetap' : 'Guru Tidak Tetap';
    const noUsulan = sk.nomor_surat_usulan || `${data.jenjangKode || 'MU'}/pp.00.05/01/VI/${sk.tahun}`;
    const ttlParts = [sk.tempat_lahir?.trim(), sk.tanggal_lahir?.trim()].filter(Boolean);
    const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;

    nodes.push(
      pWord('SURAT KEPUTUSAN', { bold: true, size: 24, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`KETUA ${yayasan.namaYayasan.toUpperCase()}`, { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`Nomor: ${sk.nomor_sk}`, { italics: true, size: 20, align: AlignmentType.CENTER, spaceAfter: 160 }),
      pWord('TENTANG', { bold: true, size: 20, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(sk.judul.toUpperCase(), { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`PADA ${data.namaMadrasah.toUpperCase()}`, { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 160 })
    );

    const rememberText = (data.isPkbm || data.isSmk)
      ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP, serta Anggaran Dasar dan Anggaran Rumah Tangga ${yayasan.namaYayasan}.`
      : `Keputusan Direktur Jenderal Kelembagaan Islam Nomor: 28.A/E/1990 tentang Syarat-Syarat dan Tata Cara Pendirian Madrasah Swasta, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan serta peraturan perundang-undangan pendidikan madrasah terkait yang berlaku.`;

    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          makeClauseRow('MEMBACA', [
            `Surat Usulan dari Kepala ${data.namaMadrasah} Nomor: ${noUsulan} tentang Pengangkatan ${jenisTenaga}.`,
          ]),
          makeClauseRow('MENIMBANG', [
            `a. Bahwa masih dibutuhkan ${jenisTenaga} untuk membantu kelancaran kegiatan belajar mengajar di ${data.namaMadrasah};`,
            'b. Bahwa nama yang diusulkan telah memenuhi persyaratan administratif maupun kelayakan mengajar sesuai ketentuan yang berlaku.',
          ]),
          makeClauseRow('MENGINGAT', [rememberText]),
        ],
      }),
      pWord('MEMUTUSKAN', { bold: true, size: 22, align: AlignmentType.CENTER, spaceBefore: 140, spaceAfter: 80 }),
      pWord('MENETAPKAN', { size: 20, spaceAfter: 80 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          makeClauseRow('PERTAMA', [`Mengangkat menjadi ${jenisTenaga} pada ${yayasan.namaYayasan} kepada:`]),
        ],
      })
    );

    // Indented 5-row left-vertical-bar detail table
    const detailRows: Array<[string, string, boolean]> = [
      ['Nama Lengkap & Gelar', sk.nama_ustadz, true],
      ['Tempat, Tanggal Lahir', ttlText, false],
      ['Pendidikan Terakhir', sk.pendidikan_terakhir || '-', false],
      ['Unit Kerja & Tugas', `${sk.tugas_mengajar || sk.jabatan || jenisTenaga} di ${data.namaMadrasah}`, false],
      ['Masa Tugas (TMT)', `${fmtTanggalIndo(sk.tmt_mulai, sk.tahun)} s.d. ${sk.berlaku_sampai}`, false],
    ];
    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: detailRows.map(
          ([lbl, val, isBold]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 22, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
                new TableCell({ borders: leftBarBorder, width: { size: 26, type: WidthType.PERCENTAGE }, children: [pWord(`  ${lbl}`, { size: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 49, type: WidthType.PERCENTAGE }, children: [pWord(val, { bold: isBold, size: 20 })] }),
              ],
            })
        ),
      }),
      new Paragraph({ spacing: { before: 40, after: 40 }, children: [] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          makeClauseRow('KEDUA', [
            `Kepada yang bersangkutan diberikan gaji pokok sebesar ${fmtRpSkValue(sk.gaji_pokok)} dan tunjangan sebesar ${fmtRpSkValue(sk.tunjangan)} per bulan sesuai kemampuan keuangan yayasan.`,
          ]),
          makeClauseRow('KETIGA', [
            '1. Keputusan ini disampaikan kepada yang bersangkutan untuk diketahui dan dilaksanakan dengan penuh tanggung jawab;',
            '2. Apabila di kemudian hari terdapat kekeliruan dalam penetapan ini, akan diadakan pembetulan sebagaimana mestinya.',
          ]),
          makeClauseRow('KEEMPAT', ['Keputusan ini mulai berlaku sejak tanggal ditetapkan.']),
        ],
      })
    );
  }

  // Signature right + Tembusan bottom-left
  const ketuaLine = yayasan.line2 ? yayasan.line1.replace(/^YAYASAN\s+/i, 'Ketua Yayasan ') : `Ketua ${yayasan.namaYayasan}`;
  nodes.push(
    new Paragraph({ spacing: { before: 160, after: 40 }, children: [] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: noBorder, width: { size: 52, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            new TableCell({
              borders: noBorder,
              width: { size: 48, type: WidthType.PERCENTAGE },
              children: [
                pWord(`Ditetapkan di  : ${yayasan.tempatPenetapan}`, { size: 20, spaceAfter: 20 }),
                pWord(`Pada tanggal   : ${fmtTanggalIndo(sk.tanggal_sk, sk.tahun)}`, { size: 20, spaceAfter: 80 }),
                pWord(ketuaLine, { bold: true, size: 20, spaceAfter: yayasan.line2 ? 20 : 540 }),
                ...(yayasan.line2 ? [pWord(yayasan.line2, { bold: true, size: 20, spaceAfter: 540 })] : []),
                pWord(yayasan.ketuaYayasan, { bold: true, underline: true, size: 21 }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  const tembList = sk.tembusan.length > 0 ? sk.tembusan : defaultTembusanYayasan(data);
  nodes.push(
    pWord('Tembusan disampaikan kepada Yth.:', { bold: true, size: 19, spaceBefore: 160, spaceAfter: 20 }),
    ...tembList.map((item, idx) => pWord(`${idx + 1}. ${item}`, { size: 18, spaceAfter: 20 }))
  );

  return nodes;
}

export async function generateSingleSkWordDocx(db: Database.Database, skId: number): Promise<Buffer> {
  const sk = getSkUstadzById(db, skId);
  if (!sk) throw new Error('SK Pengangkatan Ustadz tidak ditemukan.');
  const master = buildLpjMasterData(db, sk.jenjang_id, sk.tahun);

  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
            margin: {
              top: convertMillimetersToTwip(14),
              bottom: convertMillimetersToTwip(14),
              left: convertMillimetersToTwip(20),
              right: convertMillimetersToTwip(18),
            },
          },
        },
        children: buildSkUstadzWordNodes(sk, master),
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

export async function generateAllSkWordDocx(db: Database.Database, jenjangId = 1, tahun = 2026): Promise<Buffer> {
  const all = getAllSkUstadz(db, jenjangId, tahun);
  if (all.length === 0) throw new Error('Belum ada data Ustadz/Guru pada jenjang dan tahun ajaran ini.');
  const master = buildLpjMasterData(db, jenjangId, tahun);

  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const pageConfig = {
    page: {
      size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
      margin: {
        top: convertMillimetersToTwip(14),
        bottom: convertMillimetersToTwip(14),
        left: convertMillimetersToTwip(20),
        right: convertMillimetersToTwip(18),
      },
    },
  };

  const sections = all.map((sk) => ({
    properties: pageConfig,
    children: buildSkUstadzWordNodes(sk, master),
  }));

  const doc = new Document({ sections });
  return Buffer.from(await Packer.toBuffer(doc));
}

export async function generateSingleSkPdf(db: Database.Database, skId: number): Promise<Buffer> {
  const sk = getSkUstadzById(db, skId);
  if (!sk) throw new Error('SK Pengangkatan Ustadz tidak ditemukan.');
  const master = buildLpjMasterData(db, sk.jenjang_id, sk.tahun);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderSkUstadzOnPdfDoc(doc, sk, master);
    doc.end();
  });
}

export async function generateAllSkPdf(db: Database.Database, jenjangId = 1, tahun = 2026): Promise<Buffer> {
  const all = getAllSkUstadz(db, jenjangId, tahun);
  if (all.length === 0) throw new Error('Belum ada data Ustadz/Guru pada jenjang dan tahun ajaran ini.');
  const master = buildLpjMasterData(db, jenjangId, tahun);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    all.forEach((sk, idx) => {
      if (idx > 0) doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      renderSkUstadzOnPdfDoc(doc, sk, master);
    });

    doc.end();
  });
}

// ==================== 3. SK LEMBAGA (SK BENDAHARA & SK OPERATOR DAPODIK / EMIS) ====================

export function generateDefaultSkLembagaBlocks(
  db: Database.Database,
  jenis: SkLembagaJenis,
  meta: {
    jenjang_id: number;
    tahun: number;
    nama_petugas: string;
    nip_nik?: string;
    tempat_lahir?: string;
    tanggal_lahir?: string;
    pendidikan_terakhir?: string;
    jabatan_tugas?: string;
    nomor_sk: string;
    tanggal_sk: string;
    tmt_mulai: string;
    berlaku_sampai: string;
    honor_bulanan?: number;
    judul?: string;
  },
  prebuiltData?: LpjMasterData
): SpjBlock[] {
  const data = prebuiltData || buildLpjMasterData(db, meta.jenjang_id, meta.tahun);
  const namaMadrasah = data.namaMadrasah || 'Madrasah Diniyah Miftahul Ulum';
  const roleHeadline = data.isPkbm ? 'KETUA PKBM' : data.isSmk ? 'KEPALA SEKOLAH' : data.isPonpes ? 'PIMPINAN PONDOK PESANTREN' : 'KEPALA MADRASAH';
  const isBendahara = jenis === 'BENDAHARA';
  const defaultTitle = isBendahara
    ? data.isPkbm
      ? 'PENGANGKATAN BENDAHARA DANA BOSP / BOP KESETARAAN'
      : data.isSmk
        ? 'PENGANGKATAN BENDAHARA SEKOLAH / PENGELOLA DANA BOS & BOSP'
        : data.isFormalMadrasah
          ? 'PENGANGKATAN BENDAHARA MADRASAH / PENGELOLA DANA BOS'
          : 'PENGANGKATAN BENDAHARA MADRASAH / PENGELOLA DANA BOS & BPPDGS'
    : (data.isPkbm || data.isSmk)
      ? 'PENGANGKATAN OPERATOR DAPODIK DAN ARKAS'
      : 'PENGANGKATAN OPERATOR EMIS DAN PENDATAAN MADRASAH';
  const judul = (meta.judul || defaultTitle).trim();
  const tugas = (
    meta.jabatan_tugas ||
    (isBendahara
      ? data.isPkbm
        ? 'Bendahara BOSP / Pengelola Keuangan PKBM'
        : data.isSmk
          ? 'Bendahara Sekolah / Pengelola Dana BOS & BOSP'
          : 'Bendahara Madrasah / Pengelola Keuangan'
      : data.isPkbm
        ? 'Operator Dapodik & Aplikasi ARKAS PKBM'
        : data.isSmk
          ? 'Operator Dapodik & Aplikasi ARKAS Sekolah'
          : 'Operator EMIS & Administrasi Madrasah')
  ).trim();
  const ttlParts = [meta.tempat_lahir?.trim(), meta.tanggal_lahir?.trim()].filter(Boolean);
  const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;

  const menimbangText = isBendahara
    ? `a. Bahwa untuk tertib administrasi pengelolaan, pembukuan, dan penyusunan Laporan Pertanggungjawaban (SPJ) keuangan pada ${namaMadrasah} Tahun Anggaran ${meta.tahun}, dipandang perlu menetapkan Bendahara;\nb. Bahwa saudara yang namanya tercantum dalam Keputusan ini dinilai cakap, jujur, dan mampu melaksanakan tugas kebendaharaan sesuai ketentuan.`
    : `a. Bahwa dalam rangka kelancaran pendataan satuan pendidikan, pendidik, peserta didik, serta sinkronisasi aplikasi ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : data.isFormalMadrasah ? 'EMIS & e-RKAM' : 'EMIS & Pendataan Diniyah'} pada ${namaMadrasah} Tahun Pelajaran ${meta.tahun}/${meta.tahun + 1}, dipandang perlu menetapkan Operator;\nb. Bahwa saudara yang namanya tercantum dalam Keputusan ini memiliki kompetensi teknis dan tanggung jawab untuk melaksanakan tugas dimaksud.`;

  const mengingatText = (data.isPkbm || data.isSmk)
    ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP Tahun ${meta.tahun}, serta Hasil Rapat Pimpinan dan Pengurus ${namaMadrasah}.`
    : `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan, Juknis BOS/BPPDGS Tahun ${meta.tahun}, serta Hasil Musyawarah Pengurus ${namaMadrasah}.`;

  return [
    { id: 'skl_h1', type: 'heading', text: 'SURAT KEPUTUSAN', align: 'center', bold: true, fontSize: 12 },
    { id: 'skl_h2', type: 'heading', text: `${roleHeadline} ${namaMadrasah.toUpperCase()}`, align: 'center', bold: true, fontSize: 10.5 },
    { id: 'skl_no', type: 'paragraph', text: `Nomor: ${meta.nomor_sk}`, align: 'center', italic: true, fontSize: 10 },
    {
      id: 'skl_tentang',
      type: 'paragraph',
      text: `TENTANG\n${judul.toUpperCase()}\nTAHUN PELAJARAN ${meta.tahun}/${meta.tahun + 1}`,
      align: 'center',
      bold: true,
      fontSize: 10.5,
    },
    { id: 'skl_menimbang', type: 'kv', label: 'MENIMBANG', text: menimbangText, fontSize: 10 },
    { id: 'skl_mengingat', type: 'kv', label: 'MENGINGAT', text: mengingatText, fontSize: 10 },
    { id: 'skl_memutuskan', type: 'heading', text: 'MEMUTUSKAN', align: 'center', bold: true, fontSize: 11 },
    { id: 'skl_menetapkan', type: 'subheading', text: 'MENETAPKAN', align: 'left', bold: true, fontSize: 10.5 },
    {
      id: 'skl_pertama',
      type: 'kv',
      label: 'PERTAMA',
      text: `Mengangkat dan menugaskan nama di bawah ini sebagai ${tugas} pada ${namaMadrasah}:`,
      fontSize: 10,
    },
    { id: 'skl_bio_1', type: 'kv', label: 'Nama Lengkap & Gelar', text: meta.nama_petugas || '(Belum Diisi)', bold: true, fontSize: 10 },
    { id: 'skl_bio_2', type: 'kv', label: 'NIK / NUPTK / NIP', text: meta.nip_nik || '-', fontSize: 10 },
    { id: 'skl_bio_3', type: 'kv', label: 'Tempat, Tanggal Lahir', text: ttlText, fontSize: 10 },
    { id: 'skl_bio_4', type: 'kv', label: 'Pendidikan Terakhir', text: meta.pendidikan_terakhir || 'S-1', fontSize: 10 },
    { id: 'skl_bio_5', type: 'kv', label: 'Jabatan / Tugas', text: tugas, bold: true, fontSize: 10 },
    { id: 'skl_bio_6', type: 'kv', label: 'Masa Tugas (TMT)', text: `${fmtTanggalIndo(meta.tmt_mulai, meta.tahun)} s.d. ${meta.berlaku_sampai}`, fontSize: 10 },
    {
      id: 'skl_kedua',
      type: 'kv',
      label: 'KEDUA',
      text: isBendahara
        ? `Bendahara bertanggung jawab melakukan pencatatan penerimaan dan belanja pada BKU, Kas Tunai, Bank, administrasi pajak, serta penyusunan laporan SPJ tepat waktu; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(meta.honor_bulanan || 0)}/bulan).`
        : `Operator ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : 'EMIS'} bertanggung jawab mengelola validasi data kelembagaan, data peserta didik/santri, data PTK/guru, dan pelaporan berkala; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(meta.honor_bulanan || 0)}/bulan).`,
      fontSize: 10,
    },
    {
      id: 'skl_ketiga',
      type: 'kv',
      label: 'KETIGA',
      text: 'Keputusan ini berlaku sejak tanggal ditetapkan, dan apabila terdapat kekeliruan di kemudian hari akan diadakan pembetulan sebagaimana mestinya.',
      fontSize: 10,
    },
  ];
}

function hydrateSkLembagaRow(db: Database.Database, row: any, prebuiltData?: LpjMasterData): SkLembagaRecord {
  const tahun = Number(row.tahun || 2026);
  const data = prebuiltData || buildLpjMasterData(db, row.jenjang_id || 1, tahun);
  const jenis = row.jenis_sk as SkLembagaJenis;
  const tembusan = parseTembusanJson(row.tembusan_json, defaultTembusanLembaga(data, jenis));

  let blocks: SpjBlock[] = [];
  if (row.is_custom && row.blocks_json) {
    try {
      const parsed = JSON.parse(row.blocks_json);
      if (Array.isArray(parsed) && parsed.length > 0) blocks = parsed;
    } catch {
      // ignore
    }
  }
  if (blocks.length === 0) {
    blocks = generateDefaultSkLembagaBlocks(
      db,
      jenis,
      {
        jenjang_id: row.jenjang_id,
        tahun,
        nama_petugas: row.nama_petugas,
        nip_nik: row.nip_nik,
        tempat_lahir: row.tempat_lahir,
        tanggal_lahir: row.tanggal_lahir,
        pendidikan_terakhir: row.pendidikan_terakhir,
        jabatan_tugas: row.jabatan_tugas,
        nomor_sk: row.nomor_sk,
        tanggal_sk: row.tanggal_sk,
        tmt_mulai: row.tmt_mulai,
        berlaku_sampai: row.berlaku_sampai,
        honor_bulanan: Number(row.honor_bulanan || 0),
        judul: row.judul,
      },
      data
    );
  }

  return {
    id: row.id,
    jenjang_id: row.jenjang_id,
    tahun,
    jenis_sk: jenis,
    nama_petugas: row.nama_petugas || '',
    nip_nik: row.nip_nik || '',
    tempat_lahir: row.tempat_lahir || '',
    tanggal_lahir: row.tanggal_lahir || '',
    pendidikan_terakhir: row.pendidikan_terakhir || '',
    jabatan_tugas: row.jabatan_tugas || '',
    nomor_sk: row.nomor_sk,
    tanggal_sk: row.tanggal_sk,
    tmt_mulai: row.tmt_mulai,
    berlaku_sampai: row.berlaku_sampai,
    honor_bulanan: Number(row.honor_bulanan || 0),
    judul: row.judul,
    blocks,
    tembusan,
    is_custom: Boolean(row.is_custom),
    updated_at: row.updated_at,
  };
}

export function ensureAllSkLembaga(db: Database.Database, jenjangId = 1, tahun = 2026): { created: number } {
  const data = buildLpjMasterData(db, jenjangId, tahun);
  const jKode = data.jenjangKode || 'MU';
  const jenisList: SkLembagaJenis[] = ['BENDAHARA', 'OPERATOR_DAPODIK_EMIS'];
  let created = 0;

  db.transaction(() => {
    for (const jenis of jenisList) {
      const exists = db
        .prepare('SELECT id FROM sk_lembaga WHERE jenjang_id = ? AND tahun = ? AND jenis_sk = ?')
        .get(jenjangId, tahun, jenis);
      if (exists) continue;

      const isBendahara = jenis === 'BENDAHARA';
      const namaPetugas = isBendahara
        ? data.profil?.nama_bendahara || 'Bendahara Lembaga'
        : data.profil?.nama_operator || (data.isPkbm ? 'Ahmad Fauzan, S.Pd' : 'M. Ridwan, S.Pd');
      const nomorSk = isBendahara
        ? `001/SK-BND/${jKode}/${ROMAN_MONTHS[6]}/${tahun}`
        : `002/SK-OPR/${jKode}/${ROMAN_MONTHS[6]}/${tahun}`;
      const jabatanTugas = isBendahara
        ? data.isPkbm
          ? 'Bendahara BOSP / Pengelola Keuangan PKBM'
          : data.isSmk
            ? 'Bendahara Sekolah / Pengelola Dana BOS & BOSP'
            : data.isPonpes
              ? 'Bendahara Pondok Pesantren'
              : data.isFormalMadrasah
                ? 'Bendahara Madrasah / Pengelola Dana BOS'
                : 'Bendahara Madrasah / Pengelola BOS & BPPDGS'
        : (data.isPkbm || data.isSmk)
          ? 'Operator Dapodik & Aplikasi ARKAS'
          : data.isPonpes
            ? 'Operator EMIS Pontren & Data Yayasan'
            : 'Operator EMIS & Pendataan Madrasah';
      const judul = isBendahara
        ? data.isPkbm
          ? 'PENGANGKATAN BENDAHARA DANA BOSP / BOP KESETARAAN'
          : data.isSmk
            ? 'PENGANGKATAN BENDAHARA SEKOLAH'
            : data.isPonpes
              ? 'PENGANGKATAN BENDAHARA PONDOK PESANTREN'
              : 'PENGANGKATAN BENDAHARA MADRASAH'
        : (data.isPkbm || data.isSmk)
          ? 'PENGANGKATAN OPERATOR DAPODIK DAN ARKAS'
          : data.isPonpes
            ? 'PENGANGKATAN OPERATOR EMIS PONTREN'
            : 'PENGANGKATAN OPERATOR EMIS MADRASAH';

      const tanggalSk = `${tahun}-07-01`;
      const tmtMulai = `${tahun}-07-01`;
      const berlakuSampai = `30 Juni ${tahun + 1}`;
      const honor = isBendahara ? 400000 : 350000;
      const blocks = generateDefaultSkLembagaBlocks(
        db,
        jenis,
        {
          jenjang_id: jenjangId,
          tahun,
          nama_petugas: namaPetugas,
          pendidikan_terakhir: 'S-1',
          jabatan_tugas: jabatanTugas,
          nomor_sk: nomorSk,
          tanggal_sk: tanggalSk,
          tmt_mulai: tmtMulai,
          berlaku_sampai: berlakuSampai,
          honor_bulanan: honor,
          judul,
        },
        data
      );

      db.prepare(
        `INSERT INTO sk_lembaga (
          jenjang_id, tahun, jenis_sk, nama_petugas, nip_nik, tempat_lahir, tanggal_lahir,
          pendidikan_terakhir, jabatan_tugas, nomor_sk, tanggal_sk, tmt_mulai, berlaku_sampai,
          honor_bulanan, judul, blocks_json, tembusan_json, is_custom
        ) VALUES (?, ?, ?, ?, '', '', '', 'S-1', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
        jenjangId,
        tahun,
        jenis,
        namaPetugas,
        jabatanTugas,
        nomorSk,
        tanggalSk,
        tmtMulai,
        berlakuSampai,
        honor,
        judul,
        JSON.stringify(blocks),
        JSON.stringify(defaultTembusanLembaga(data, jenis))
      );
      created++;
    }
  })();

  return { created };
}

export function getAllSkLembaga(db: Database.Database, jenjangId = 1, tahun = 2026): SkLembagaRecord[] {
  ensureAllSkLembaga(db, jenjangId, tahun);
  const data = buildLpjMasterData(db, jenjangId, tahun);
  const rows = db
    .prepare('SELECT * FROM sk_lembaga WHERE jenjang_id = ? AND tahun = ? ORDER BY CASE jenis_sk WHEN \'BENDAHARA\' THEN 1 ELSE 2 END')
    .all(jenjangId, tahun) as any[];
  return rows.map((r) => hydrateSkLembagaRow(db, r, data));
}

export function getSkLembagaByJenis(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  jenis: SkLembagaJenis
): SkLembagaRecord | null {
  ensureAllSkLembaga(db, jenjangId, tahun);
  const row = db
    .prepare('SELECT * FROM sk_lembaga WHERE jenjang_id = ? AND tahun = ? AND jenis_sk = ?')
    .get(jenjangId, tahun, jenis) as any;
  if (!row) return null;
  return hydrateSkLembagaRow(db, row);
}

export function updateSkLembaga(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  jenis: SkLembagaJenis,
  payload: {
    nama_petugas?: string;
    nip_nik?: string;
    tempat_lahir?: string;
    tanggal_lahir?: string;
    pendidikan_terakhir?: string;
    jabatan_tugas?: string;
    nomor_sk?: string;
    tanggal_sk?: string;
    tmt_mulai?: string;
    berlaku_sampai?: string;
    honor_bulanan?: number;
    judul?: string;
    tembusan?: string[];
    blocks?: SpjBlock[];
    regenerateBlocks?: boolean;
  }
): SkLembagaRecord {
  const cur = getSkLembagaByJenis(db, jenjangId, tahun, jenis);
  if (!cur) throw new Error('SK Lembaga tidak ditemukan.');

  const nextPetugas = (payload.nama_petugas ?? cur.nama_petugas).trim();
  const nextNip = (payload.nip_nik ?? cur.nip_nik).trim();
  const nextTptLahir = (payload.tempat_lahir ?? cur.tempat_lahir).trim();
  const nextTglLahir = (payload.tanggal_lahir ?? cur.tanggal_lahir).trim();
  const nextPendidikan = (payload.pendidikan_terakhir ?? cur.pendidikan_terakhir).trim();
  const nextJabatan = (payload.jabatan_tugas ?? cur.jabatan_tugas).trim();
  const nextNomor = (payload.nomor_sk ?? cur.nomor_sk).trim();
  const nextTgl = (payload.tanggal_sk ?? cur.tanggal_sk).trim();
  const nextTmt = (payload.tmt_mulai ?? cur.tmt_mulai).trim();
  const nextBerlaku = (payload.berlaku_sampai ?? cur.berlaku_sampai).trim();
  const nextHonor = payload.honor_bulanan !== undefined ? Math.max(0, Number(payload.honor_bulanan || 0)) : cur.honor_bulanan;
  const nextJudul = (payload.judul ?? cur.judul).trim();
  const nextTembusan = Array.isArray(payload.tembusan)
    ? payload.tembusan.map((t) => String(t).trim()).filter(Boolean)
    : cur.tembusan;

  let nextBlocks: SpjBlock[];
  let isCustom = cur.is_custom ? 1 : 0;

  if (payload.regenerateBlocks) {
    nextBlocks = generateDefaultSkLembagaBlocks(db, jenis, {
      jenjang_id: jenjangId,
      tahun,
      nama_petugas: nextPetugas,
      nip_nik: nextNip,
      tempat_lahir: nextTptLahir,
      tanggal_lahir: nextTglLahir,
      pendidikan_terakhir: nextPendidikan,
      jabatan_tugas: nextJabatan,
      nomor_sk: nextNomor,
      tanggal_sk: nextTgl,
      tmt_mulai: nextTmt,
      berlaku_sampai: nextBerlaku,
      honor_bulanan: nextHonor,
      judul: nextJudul,
    });
    isCustom = 0;
  } else if (Array.isArray(payload.blocks)) {
    nextBlocks = payload.blocks;
    isCustom = 1;
  } else {
    nextBlocks = cur.blocks;
  }

  db.prepare(
    `UPDATE sk_lembaga SET
      nama_petugas = ?, nip_nik = ?, tempat_lahir = ?, tanggal_lahir = ?,
      pendidikan_terakhir = ?, jabatan_tugas = ?, nomor_sk = ?, tanggal_sk = ?,
      tmt_mulai = ?, berlaku_sampai = ?, honor_bulanan = ?, judul = ?,
      tembusan_json = ?, blocks_json = ?, is_custom = ?, updated_at = datetime('now', 'localtime')
     WHERE jenjang_id = ? AND tahun = ? AND jenis_sk = ?`
  ).run(
    nextPetugas,
    nextNip,
    nextTptLahir,
    nextTglLahir,
    nextPendidikan,
    nextJabatan,
    nextNomor,
    nextTgl,
    nextTmt,
    nextBerlaku,
    nextHonor,
    nextJudul,
    JSON.stringify(nextTembusan),
    JSON.stringify(nextBlocks),
    isCustom,
    jenjangId,
    tahun,
    jenis
  );

  return getSkLembagaByJenis(db, jenjangId, tahun, jenis)!;
}

export function renderSkLembagaOnPdfDoc(
  doc: PDFKit.PDFDocument,
  sk: SkLembagaRecord,
  prebuiltData: LpjMasterData
) {
  const data: LpjMasterData = {
    ...prebuiltData,
    tanggalPanjang: fmtTanggalIndo(sk.tanggal_sk, sk.tahun),
  };
  const left = 52;
  const pageW = doc.page.width;
  const width = pageW - left * 2;
  let y = drawKopLembagaPdf(doc, data, 34);
  const roleHeadline = data.isPkbm ? 'KETUA PKBM' : data.isSmk ? 'KEPALA SEKOLAH' : data.isPonpes ? 'PIMPINAN PONDOK PESANTREN' : 'KEPALA MADRASAH';
  const roleSigned = data.isPkbm ? 'Ketua PKBM' : data.isSmk ? 'Kepala Sekolah' : data.isPonpes ? 'Pimpinan Pondok Pesantren' : 'Kepala Madrasah';

  const checkBreak = (needed: number) => {
    if (y + needed > doc.page.height - 46) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = 44;
    }
  };

  if (sk.is_custom) {
    for (const blk of sk.blocks) {
      const sz = blk.fontSize || 10.5;
      const fontName = blk.bold ? 'Times-Bold' : blk.italic ? 'Times-Italic' : 'Times-Roman';
      if (blk.type === 'kv') {
        const lblW = 115;
        const valW = width - lblW - 14;
        doc.font('Times-Roman').fontSize(sz);
        const h = Math.max(15, doc.heightOfString(blk.text || '-', { width: valW, align: 'justify' }));
        checkBreak(h + 4);
        doc.font('Times-Roman').text(blk.label || '', left, y, { width: lblW });
        doc.text(':', left + lblW, y);
        doc.font(blk.bold ? 'Times-Bold' : 'Times-Roman').text(blk.text || '-', left + lblW + 10, y, { width: valW, align: 'justify' });
        y += h + 5;
      } else {
        doc.font(fontName).fontSize(sz);
        const h = doc.heightOfString(blk.text || '', { width, align: blk.align || 'left' });
        checkBreak(h + 6);
        doc.text(blk.text || '', left, y, { width, align: blk.align || 'left', underline: blk.underline });
        y += h + 6;
      }
    }
  } else {
    doc.fillColor('#0F172A').font('Times-Bold').fontSize(12).text('SURAT KEPUTUSAN', left, y, { width, align: 'center' });
    y += 16;
    doc.font('Times-Bold').fontSize(10.5).text(`${roleHeadline} ${data.namaMadrasah.toUpperCase()}`, left, y, { width, align: 'center' });
    y += 15;
    doc.font('Times-Italic').fontSize(10).text(`Nomor: ${sk.nomor_sk}`, left, y, { width, align: 'center' });
    y += 20;

    doc.font('Times-Bold').fontSize(10).text('TENTANG', left, y, { width, align: 'center' });
    y += 14;
    doc.font('Times-Bold').fontSize(10.5).text(sk.judul.toUpperCase(), left, y, { width, align: 'center' });
    y += 14;
    doc.font('Times-Bold').fontSize(10.5).text(`TAHUN PELAJARAN ${sk.tahun}/${sk.tahun + 1}`, left, y, { width, align: 'center' });
    y += 22;

    const labelW = 92;
    const colonX = left + labelW;
    const contentX = colonX + 12;
    const contentW = left + width - contentX;
    const isBendahara = sk.jenis_sk === 'BENDAHARA';

    const drawClauseRow = (label: string, text: string) => {
      doc.font('Times-Roman').fontSize(10);
      const h = doc.heightOfString(text, { width: contentW, align: 'justify', lineGap: 2 });
      checkBreak(h + 8);
      doc.fillColor('#0F172A').font('Times-Roman').fontSize(10).text(label, left, y, { width: labelW });
      doc.text(':', colonX, y);
      doc.text(text, contentX, y, { width: contentW, align: 'justify', lineGap: 2 });
      y += h + 8;
    };

    const menimbangText = isBendahara
      ? `a. Bahwa untuk tertib administrasi pengelolaan, pembukuan, dan penyusunan Laporan Pertanggungjawaban (SPJ) keuangan pada ${data.namaMadrasah} Tahun Anggaran ${sk.tahun}, dipandang perlu menetapkan Bendahara;\nb. Bahwa saudara yang namanya tercantum dalam Keputusan ini dinilai cakap, jujur, dan mampu melaksanakan tugas kebendaharaan sesuai ketentuan.`
      : `a. Bahwa dalam rangka kelancaran pendataan satuan pendidikan, pendidik, peserta didik, serta sinkronisasi aplikasi ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : data.isFormalMadrasah ? 'EMIS & e-RKAM' : 'EMIS & Pendataan Diniyah'} pada ${data.namaMadrasah} Tahun Pelajaran ${sk.tahun}/${sk.tahun + 1}, dipandang perlu menetapkan Operator;\nb. Bahwa saudara yang namanya tercantum dalam Keputusan ini memiliki kompetensi teknis dan tanggung jawab untuk melaksanakan tugas dimaksud.`;

    const mengingatText = (data.isPkbm || data.isSmk)
      ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP Tahun ${sk.tahun}, serta Hasil Rapat Pimpinan dan Pengurus ${data.namaMadrasah}.`
      : `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan, Juknis BOS/BPPDGS Tahun ${sk.tahun}, serta Hasil Musyawarah Pengurus ${data.namaMadrasah}.`;

    drawClauseRow('MENIMBANG', menimbangText);
    drawClauseRow('MENGINGAT', mengingatText);

    y += 4;
    checkBreak(38);
    doc.font('Times-Bold').fontSize(11).text('MEMUTUSKAN', left, y, { width, align: 'center' });
    y += 18;
    doc.font('Times-Roman').fontSize(10).text('MENETAPKAN', left, y);
    y += 16;

    const intro = `Mengangkat dan menugaskan nama di bawah ini sebagai ${sk.jabatan_tugas} pada ${data.namaMadrasah}:`;
    doc.font('Times-Roman').fontSize(10);
    const introH = doc.heightOfString(intro, { width: contentW, align: 'justify' });
    checkBreak(introH + 125);
    doc.text('PERTAMA', left, y, { width: labelW });
    doc.text(':', colonX, y);
    doc.text(intro, contentX, y, { width: contentW, align: 'justify' });
    y += introH + 8;

    const ttlParts = [sk.tempat_lahir?.trim(), sk.tanggal_lahir?.trim()].filter(Boolean);
    const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;
    const detailRows: Array<[string, string, boolean]> = [
      ['Nama Lengkap & Gelar', sk.nama_petugas || '(Belum Diisi)', true],
      ['NIK / NUPTK / NIP', sk.nip_nik || '-', false],
      ['Tempat, Tanggal Lahir', ttlText, false],
      ['Pendidikan Terakhir', sk.pendidikan_terakhir || 'S-1', false],
      ['Jabatan / Tugas', sk.jabatan_tugas, true],
      ['Masa Tugas (TMT)', `${fmtTanggalIndo(sk.tmt_mulai, sk.tahun)} s.d. ${sk.berlaku_sampai}`, false],
    ];

    const barX = contentX + 2;
    const barStartY = y - 2;
    const bioLblX = contentX + 10;
    const bioLblW = 122;
    const bioColX = bioLblX + bioLblW;
    const bioValX = bioColX + 10;
    const bioValW = left + width - bioValX;

    for (const [lbl, val, isBold] of detailRows) {
      doc.font(isBold ? 'Times-Bold' : 'Times-Roman').fontSize(10);
      const rh = Math.max(15, doc.heightOfString(val, { width: bioValW }));
      doc.font('Times-Roman').fontSize(10).text(lbl, bioLblX, y, { width: bioLblW });
      doc.text(':', bioColX, y);
      doc.font(isBold ? 'Times-Bold' : 'Times-Roman').text(val, bioValX, y, { width: bioValW });
      y += rh + 4;
    }

    doc.moveTo(barX, barStartY).lineTo(barX, y - 2).lineWidth(1.5).strokeColor('#0F172A').stroke();
    y += 10;

    drawClauseRow(
      'KEDUA',
      isBendahara
        ? `Bendahara bertanggung jawab melakukan pencatatan penerimaan dan belanja pada BKU, Kas Tunai, Bank, administrasi pajak, serta penyusunan laporan SPJ tepat waktu; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(sk.honor_bulanan)}/bulan).`
        : `Operator ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : 'EMIS'} bertanggung jawab mengelola validasi data kelembagaan, data peserta didik/santri, data PTK/guru, dan pelaporan berkala; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(sk.honor_bulanan)}/bulan).`
    );
    drawClauseRow(
      'KETIGA',
      'Keputusan ini berlaku sejak tanggal ditetapkan, dan apabila terdapat kekeliruan di kemudian hari akan diadakan pembetulan sebagaimana mestinya.'
    );
  }

  checkBreak(165);
  y += 12;
  const sigX = left + width * 0.52;
  const sigW = width * 0.48;
  const sigLblW = 76;

  doc.fillColor('#0F172A').font('Times-Roman').fontSize(10);
  doc.text('Ditetapkan di', sigX, y, { width: sigLblW });
  doc.text(`: ${data.kota || data.kabupaten || 'Madrasah'}`, sigX + sigLblW, y, { width: sigW - sigLblW });
  y += 14;
  doc.text('Pada tanggal', sigX, y, { width: sigLblW });
  doc.text(`: ${fmtTanggalIndo(sk.tanggal_sk, sk.tahun)}`, sigX + sigLblW, y, { width: sigW - sigLblW });
  y += 18;

  doc.font('Times-Bold').fontSize(10);
  doc.text(`${roleSigned}`, sigX, y, { width: sigW });
  y += 13;
  doc.text(data.namaMadrasah, sigX, y, { width: sigW });
  y += 14;

  if (data.stempelPath && isImageFile(data.stempelPath)) {
    try {
      doc.image(data.stempelPath, sigX + 6, y + 2, { fit: [62, 62] });
    } catch {
      // ignore
    }
  }

  const signY = y + 52;
  doc
    .font('Times-Bold')
    .fontSize(10.5)
    .text(data.profil?.nama_kepala || '( .............................. )', sigX, signY, { width: sigW, underline: true });

  let tembY = signY + 26;
  if (tembY + 55 > doc.page.height - 32) {
    tembY = doc.page.height - 76;
  }
  const tembList = sk.tembusan.length > 0 ? sk.tembusan : defaultTembusanLembaga(data, sk.jenis_sk);
  doc.font('Times-Bold').fontSize(9.5).text('Tembusan disampaikan kepada Yth.:', left, tembY);
  tembY += 13;
  doc.font('Times-Roman').fontSize(9);
  tembList.forEach((item, idx) => {
    doc.text(`${idx + 1}. ${item}`, left, tembY, { width: width * 0.65 });
    tembY += 12;
  });
}

export function buildSkLembagaWordNodes(sk: SkLembagaRecord, prebuiltData: LpjMasterData): any[] {
  const data: LpjMasterData = {
    ...prebuiltData,
    tanggalPanjang: fmtTanggalIndo(sk.tanggal_sk, sk.tahun),
  };
  const font = 'Times New Roman';
  const roleHeadline = data.isPkbm ? 'KETUA PKBM' : data.isSmk ? 'KEPALA SEKOLAH' : data.isPonpes ? 'PIMPINAN PONDOK PESANTREN' : 'KEPALA MADRASAH';
  const roleSigned = data.isPkbm ? 'Ketua PKBM' : data.isSmk ? 'Kepala Sekolah' : data.isPonpes ? 'Pimpinan Pondok Pesantren' : 'Kepala Madrasah';

  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };
  const kopBottomBorder = {
    ...noBorder,
    bottom: { style: BorderStyle.THICK_THIN_SMALL_GAP, size: 18, color: '000000' },
  };
  const leftBarBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.SINGLE, size: 12, color: '000000' },
  };

  const nodes: any[] = [];

  const uploadedKopLembaga = makeUploadedKopWordNode(data.profil?.kop_surat_path, 630, 130);
  if (uploadedKopLembaga) {
    nodes.push(...uploadedKopLembaga, new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }));
  } else {
    let logoPara = new Paragraph({ children: [] });
    if (data.logoPath && isImageFile(data.logoPath)) {
      try {
        logoPara = new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: getImageType(data.logoPath),
              data: fs.readFileSync(data.logoPath),
              transformation: { width: 72, height: 72 },
            }),
          ],
        });
      } catch {
        // ignore
      }
    }

    const kopTextParas: Paragraph[] = [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 20, after: 20 },
        children: [new TextRun({ text: data.kopLine1, bold: true, size: 25, font, color: '000000' })],
      }),
    ];
    if (data.kopLine2) {
      kopTextParas.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 10, after: 20 },
          children: [new TextRun({ text: data.kopLine2, bold: true, size: 30, font, color: '000000' })],
        })
      );
    }
    if (data.profil?.nomor_identitas) {
      kopTextParas.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 10, after: 20 },
          children: [
            new TextRun({
              text: `${(data.isPkbm || data.isSmk) ? 'NPSN' : 'NSM / Statistik'}: ${data.profil.nomor_identitas}${data.profil?.telepon ? `  |  Telp. ${data.profil.telepon}` : ''}`,
              bold: true,
              size: 17,
              font,
              color: '000000',
            }),
          ],
        })
      );
    }
    kopTextParas.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 60 },
        children: [new TextRun({ text: data.kopAlamat, italics: true, size: 17, font, color: '000000' })],
      })
    );

    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({ borders: kopBottomBorder, width: { size: 16, type: WidthType.PERCENTAGE }, children: [logoPara] }),
              new TableCell({ borders: kopBottomBorder, width: { size: 84, type: WidthType.PERCENTAGE }, children: kopTextParas }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 120, after: 40 }, children: [] })
    );
  }

  const pWord = (text: string, opts: { bold?: boolean; italics?: boolean; underline?: boolean; size?: number; align?: any; spaceBefore?: number; spaceAfter?: number } = {}) =>
    new Paragraph({
      alignment: opts.align ?? AlignmentType.LEFT,
      spacing: { before: opts.spaceBefore ?? 20, after: opts.spaceAfter ?? 40 },
      children: [
        new TextRun({
          text,
          bold: opts.bold,
          italics: opts.italics,
          underline: opts.underline ? { type: UnderlineType.SINGLE } : undefined,
          size: opts.size ?? 20,
          font,
          color: '000000',
        }),
      ],
    });

  const makeClauseRow = (label: string, lines: string[]) =>
    new TableRow({
      children: [
        new TableCell({ borders: noBorder, width: { size: 19, type: WidthType.PERCENTAGE }, children: [pWord(label, { size: 20 })] }),
        new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
        new TableCell({
          borders: noBorder,
          width: { size: 78, type: WidthType.PERCENTAGE },
          children: lines.map((ln) => pWord(ln, { size: 20, align: AlignmentType.JUSTIFIED, spaceAfter: 60 })),
        }),
      ],
    });

  if (sk.is_custom) {
    for (const blk of sk.blocks) {
      if (blk.type === 'kv') {
        nodes.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ borders: noBorder, width: { size: 25, type: WidthType.PERCENTAGE }, children: [pWord(blk.label || '', { size: 20 })] }),
                  new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
                  new TableCell({ borders: noBorder, width: { size: 72, type: WidthType.PERCENTAGE }, children: String(blk.text || '').split('\n').map((l) => pWord(l, { bold: blk.bold, size: 20, align: AlignmentType.JUSTIFIED })) }),
                ],
              }),
            ],
          })
        );
      } else {
        for (const ln of String(blk.text || '').split('\n')) {
          nodes.push(
            pWord(ln, {
              bold: blk.bold ?? blk.type === 'heading',
              italics: blk.italic,
              underline: blk.underline,
              size: Math.round((blk.fontSize || 10.5) * 2),
              align: blk.align === 'center' ? AlignmentType.CENTER : blk.align === 'right' ? AlignmentType.RIGHT : blk.align === 'justify' ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
            })
          );
        }
      }
    }
  } else {
    const isBendahara = sk.jenis_sk === 'BENDAHARA';
    const ttlParts = [sk.tempat_lahir?.trim(), sk.tanggal_lahir?.trim()].filter(Boolean);
    const ttlText = ttlParts.length > 0 ? ttlParts.join(', ') : `${data.kabupaten || 'Probolinggo'}, -`;

    const menimbangLines = isBendahara
      ? [
          `a. Bahwa untuk tertib administrasi pengelolaan, pembukuan, dan penyusunan Laporan Pertanggungjawaban (SPJ) keuangan pada ${data.namaMadrasah} Tahun Anggaran ${sk.tahun}, dipandang perlu menetapkan Bendahara;`,
          'b. Bahwa saudara yang namanya tercantum dalam Keputusan ini dinilai cakap, jujur, dan mampu melaksanakan tugas kebendaharaan sesuai ketentuan.',
        ]
      : [
          `a. Bahwa dalam rangka kelancaran pendataan satuan pendidikan, pendidik, peserta didik, serta sinkronisasi aplikasi ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : data.isFormalMadrasah ? 'EMIS & e-RKAM' : 'EMIS & Pendataan Diniyah'} pada ${data.namaMadrasah} Tahun Pelajaran ${sk.tahun}/${sk.tahun + 1}, dipandang perlu menetapkan Operator;`,
          'b. Bahwa saudara yang namanya tercantum dalam Keputusan ini memiliki kompetensi teknis dan tanggung jawab untuk melaksanakan tugas dimaksud.',
        ];
    const mengingatText = (data.isPkbm || data.isSmk)
      ? `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Menteri Pendidikan Dasar dan Menengah Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana BOSP Tahun ${sk.tahun}, serta Hasil Rapat Pimpinan dan Pengurus ${data.namaMadrasah}.`
      : `Undang-Undang Nomor 20 Tahun 2003 tentang Sistem Pendidikan Nasional, Peraturan Pemerintah Nomor 55 Tahun 2007 tentang Pendidikan Agama dan Keagamaan, Juknis BOS/BPPDGS Tahun ${sk.tahun}, serta Hasil Musyawarah Pengurus ${data.namaMadrasah}.`;

    nodes.push(
      pWord('SURAT KEPUTUSAN', { bold: true, size: 24, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`${roleHeadline} ${data.namaMadrasah.toUpperCase()}`, { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`Nomor: ${sk.nomor_sk}`, { italics: true, size: 20, align: AlignmentType.CENTER, spaceAfter: 160 }),
      pWord('TENTANG', { bold: true, size: 20, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(sk.judul.toUpperCase(), { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 20 }),
      pWord(`TAHUN PELAJARAN ${sk.tahun}/${sk.tahun + 1}`, { bold: true, size: 21, align: AlignmentType.CENTER, spaceAfter: 160 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          makeClauseRow('MENIMBANG', menimbangLines),
          makeClauseRow('MENGINGAT', [mengingatText]),
        ],
      }),
      pWord('MEMUTUSKAN', { bold: true, size: 22, align: AlignmentType.CENTER, spaceBefore: 140, spaceAfter: 80 }),
      pWord('MENETAPKAN', { size: 20, spaceAfter: 80 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [makeClauseRow('PERTAMA', [`Mengangkat dan menugaskan nama di bawah ini sebagai ${sk.jabatan_tugas} pada ${data.namaMadrasah}:`])],
      })
    );

    const detailRows: Array<[string, string, boolean]> = [
      ['Nama Lengkap & Gelar', sk.nama_petugas || '(Belum Diisi)', true],
      ['NIK / NUPTK / NIP', sk.nip_nik || '-', false],
      ['Tempat, Tanggal Lahir', ttlText, false],
      ['Pendidikan Terakhir', sk.pendidikan_terakhir || 'S-1', false],
      ['Jabatan / Tugas', sk.jabatan_tugas, true],
      ['Masa Tugas (TMT)', `${fmtTanggalIndo(sk.tmt_mulai, sk.tahun)} s.d. ${sk.berlaku_sampai}`, false],
    ];

    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: detailRows.map(
          ([lbl, val, isBold]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 22, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
                new TableCell({ borders: leftBarBorder, width: { size: 26, type: WidthType.PERCENTAGE }, children: [pWord(`  ${lbl}`, { size: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 3, type: WidthType.PERCENTAGE }, children: [pWord(':', { size: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 49, type: WidthType.PERCENTAGE }, children: [pWord(val, { bold: isBold, size: 20 })] }),
              ],
            })
        ),
      }),
      new Paragraph({ spacing: { before: 40, after: 40 }, children: [] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          makeClauseRow('KEDUA', [
            isBendahara
              ? `Bendahara bertanggung jawab melakukan pencatatan penerimaan dan belanja pada BKU, Kas Tunai, Bank, administrasi pajak, serta penyusunan laporan SPJ tepat waktu; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(sk.honor_bulanan)}/bulan).`
              : `Operator ${(data.isPkbm || data.isSmk) ? 'Dapodik & ARKAS' : 'EMIS'} bertanggung jawab mengelola validasi data kelembagaan, data peserta didik/santri, data PTK/guru, dan pelaporan berkala; dan menerima honorarium sesuai kemampuan anggaran (${fmtRpSkValue(sk.honor_bulanan)}/bulan).`,
          ]),
          makeClauseRow('KETIGA', [
            'Keputusan ini berlaku sejak tanggal ditetapkan, dan apabila terdapat kekeliruan di kemudian hari akan diadakan pembetulan sebagaimana mestinya.',
          ]),
        ],
      })
    );
  }

  nodes.push(
    new Paragraph({ spacing: { before: 160, after: 40 }, children: [] }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: noBorder, width: { size: 52, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            new TableCell({
              borders: noBorder,
              width: { size: 48, type: WidthType.PERCENTAGE },
              children: [
                pWord(`Ditetapkan di  : ${data.kota || data.kabupaten || 'Madrasah'}`, { size: 20, spaceAfter: 20 }),
                pWord(`Pada tanggal   : ${fmtTanggalIndo(sk.tanggal_sk, sk.tahun)}`, { size: 20, spaceAfter: 80 }),
                pWord(roleSigned, { bold: true, size: 20, spaceAfter: 20 }),
                pWord(data.namaMadrasah, { bold: true, size: 20, spaceAfter: 540 }),
                pWord(data.profil?.nama_kepala || '( .............................. )', { bold: true, underline: true, size: 21 }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  const tembList = sk.tembusan.length > 0 ? sk.tembusan : defaultTembusanLembaga(data, sk.jenis_sk);
  nodes.push(
    pWord('Tembusan disampaikan kepada Yth.:', { bold: true, size: 19, spaceBefore: 160, spaceAfter: 20 }),
    ...tembList.map((item, idx) => pWord(`${idx + 1}. ${item}`, { size: 18, spaceAfter: 20 }))
  );

  return nodes;
}

export async function generateSingleSkLembagaPdf(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  jenis: SkLembagaJenis
): Promise<Buffer> {
  const sk = getSkLembagaByJenis(db, jenjangId, tahun, jenis);
  if (!sk) throw new Error('SK Lembaga tidak ditemukan.');
  const master = buildLpjMasterData(db, jenjangId, tahun);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderSkLembagaOnPdfDoc(doc, sk, master);
    doc.end();
  });
}

export async function generateSingleSkLembagaWordDocx(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  jenis: SkLembagaJenis
): Promise<Buffer> {
  const sk = getSkLembagaByJenis(db, jenjangId, tahun, jenis);
  if (!sk) throw new Error('SK Lembaga tidak ditemukan.');
  const master = buildLpjMasterData(db, jenjangId, tahun);

  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
            margin: {
              top: convertMillimetersToTwip(14),
              bottom: convertMillimetersToTwip(14),
              left: convertMillimetersToTwip(20),
              right: convertMillimetersToTwip(18),
            },
          },
        },
        children: buildSkLembagaWordNodes(sk, master),
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
