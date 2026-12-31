import type express from 'express';
import type Database from 'better-sqlite3';
import PDFDocument from 'pdfkit';
import { getDb, logAudit } from './db.ts';
import {
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import { resolveKopImageFile } from './kopHelper.ts';

export type NomorIndukMode = 'AUTO_NISN_NIS' | 'NISN' | 'NIS';
export type ModeLogoBelakang = 'AUTO' | 'KEMENAG' | 'LOGO_SEKOLAH';
export type PrintLayoutMode = 'paired' | 'duplex' | 'front_only';

export interface KartuPelajarConfig {
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  jenjang_nama_singkat: string;
  instansi_atas: string;
  nama_sekolah: string;
  alamat_baris: string;
  label_kepala: string;
  nama_kepala: string;
  nomor_induk_mode: NomorIndukMode;
  warna_utama: string;
  warna_aksen: string;
  warna_rim: string;
  mode_logo_belakang: ModeLogoBelakang;
  logo_kartu_path: string;
  stempel_kartu_path: string;
  ttd_kartu_path: string;
  tampilkan_stempel: boolean;
  tampilkan_ttd: boolean;
  profil_logo_path: string;
  profil_stempel_path: string;
  divisi_ttd_path: string;
  effective_logo_path: string;
  effective_stempel_path: string;
  effective_ttd_path: string;
  defaults: {
    instansi_atas: string;
    nama_sekolah: string;
    alamat_baris: string;
    label_kepala: string;
    nama_kepala: string;
  };
}

const WRITE_KARTU_ROLES = [
  'SUPER_ADMIN_YAYASAN',
  'ADMIN',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
] as const;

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

function sanitizeHexColor(val: unknown, fallback: string): string {
  const s = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

export function ensureKartuPelajarTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kartu_pelajar_config (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL UNIQUE REFERENCES jenjang(id) ON DELETE CASCADE,
      instansi_atas TEXT NOT NULL DEFAULT '',
      nama_sekolah TEXT NOT NULL DEFAULT '',
      alamat_baris TEXT NOT NULL DEFAULT '',
      label_kepala TEXT NOT NULL DEFAULT '',
      nama_kepala TEXT NOT NULL DEFAULT '',
      nomor_induk_mode TEXT NOT NULL DEFAULT 'AUTO_NISN_NIS',
      warna_utama TEXT NOT NULL DEFAULT '#005414',
      warna_aksen TEXT NOT NULL DEFAULT '#22D829',
      warna_rim TEXT NOT NULL DEFAULT '#E5E7EB',
      mode_logo_belakang TEXT NOT NULL DEFAULT 'AUTO',
      logo_kartu_path TEXT NOT NULL DEFAULT '',
      stempel_kartu_path TEXT NOT NULL DEFAULT '',
      ttd_kartu_path TEXT NOT NULL DEFAULT '',
      tampilkan_stempel INTEGER NOT NULL DEFAULT 1,
      tampilkan_ttd INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);
}

function buildSchoolDefaults(db: Database.Database, jenjangId: number) {
  const jenjang = (db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any) || {
    id: jenjangId,
    kode: 'UNIT',
    nama: 'Lembaga Pendidikan',
    nama_singkat: 'Unit',
  };
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const yp = (db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any) || {};
  const hasDivisiTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='divisi_dokumen_profil'")
    .get();
  const divisi = hasDivisiTable
    ? ((db.prepare('SELECT ttd_kepala_path FROM divisi_dokumen_profil WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {})
    : {};

  const kode = String(jenjang.kode || '').toUpperCase();
  const kabRaw = String(profil.kabupaten || yp.kabupaten_kota || 'Tulungagung').trim();
  const kabClean = kabRaw.replace(/^(?:Kab\.?|Kabupaten)\s*/i, '').trim() || 'Tulungagung';
  const desaClean = String(profil.desa || yp.desa_kelurahan || 'Suruhan Lor')
    .replace(/^(?:Desa|Ds\.?)\s*/i, '')
    .trim();
  const kecClean = String(profil.kecamatan || yp.kecamatan || 'Bandung')
    .replace(/^(?:Kec\.?|Kecamatan)\s*/i, '')
    .trim();

  const isKemenagUnit = ['MA', 'MTS', 'MI', 'ULA', 'WST'].includes(kode);
  const defaultInstansi = isKemenagUnit
    ? `KEMENTERIAN AGAMA KABUPATEN ${kabClean.toUpperCase()}`
    : String(yp.nama_lengkap || profil.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL BHAKTI SURUHAN LOR').toUpperCase();

  const rawSchoolName = String(profil.nama_madrasah || jenjang.nama || jenjang.nama_singkat || '').trim();
  const defaultNamaSekolah =
    kode === 'MA' && /^MA\s+Unggulan$/i.test(rawSchoolName)
      ? 'MADRASAH ALIYAH UNGGULAN'
      : rawSchoolName.toUpperCase();

  const defaultAlamatBaris =
    [desaClean, kecClean, kabClean].filter(Boolean).join(' – ') || 'Suruhan Lor – Bandung – Tulungagung';

  const defaultLabelKepala =
    kode === 'SMK'
      ? 'Kepala Sekolah'
      : kode === 'PKBM'
        ? 'Ketua PKBM'
        : kode === 'PONPES'
          ? 'Pengasuh Pondok'
          : 'Kepala Madrasah';

  const defaultNamaKepala = String(profil.nama_kepala || '').trim();

  return {
    jenjang,
    profil,
    yp,
    divisi,
    kode,
    isKemenagUnit,
    defaultInstansi,
    defaultNamaSekolah,
    defaultAlamatBaris,
    defaultLabelKepala,
    defaultNamaKepala,
  };
}

export function getKartuPelajarConfig(db: Database.Database, jenjangId: number): KartuPelajarConfig {
  ensureKartuPelajarTable(db);
  const d = buildSchoolDefaults(db, jenjangId);
  const saved = (db.prepare('SELECT * FROM kartu_pelajar_config WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || null;

  const nomorIndukMode: NomorIndukMode =
    saved?.nomor_induk_mode === 'NIS' || saved?.nomor_induk_mode === 'NISN'
      ? saved.nomor_induk_mode
      : 'AUTO_NISN_NIS';
  const modeLogoBelakang: ModeLogoBelakang =
    saved?.mode_logo_belakang === 'KEMENAG' || saved?.mode_logo_belakang === 'LOGO_SEKOLAH'
      ? saved.mode_logo_belakang
      : 'AUTO';

  const logoKartuPath = String(saved?.logo_kartu_path || '').trim();
  const stempelKartuPath = String(saved?.stempel_kartu_path || '').trim();
  const ttdKartuPath = String(saved?.ttd_kartu_path || '').trim();
  const profilLogoPath = String(d.profil.logo_path || d.yp.logo_yayasan_path || '').trim();
  const profilStempelPath = String(d.profil.stempel_path || d.yp.stempel_yayasan_path || '').trim();
  const divisiTtdPath = String(d.divisi.ttd_kepala_path || '').trim();

  const effectiveLogoPath =
    modeLogoBelakang === 'KEMENAG'
      ? ''
      : modeLogoBelakang === 'LOGO_SEKOLAH'
        ? logoKartuPath || profilLogoPath
        : logoKartuPath || (!d.isKemenagUnit ? profilLogoPath : '');

  return {
    jenjang_id: jenjangId,
    jenjang_kode: String(d.jenjang.kode || ''),
    jenjang_nama: String(d.jenjang.nama || ''),
    jenjang_nama_singkat: String(d.jenjang.nama_singkat || ''),
    instansi_atas: String(saved?.instansi_atas || '').trim() || d.defaultInstansi,
    nama_sekolah: String(saved?.nama_sekolah || '').trim() || d.defaultNamaSekolah,
    alamat_baris: String(saved?.alamat_baris || '').trim() || d.defaultAlamatBaris,
    label_kepala: String(saved?.label_kepala || '').trim() || d.defaultLabelKepala,
    nama_kepala: String(saved?.nama_kepala || '').trim() || d.defaultNamaKepala,
    nomor_induk_mode: nomorIndukMode,
    warna_utama: sanitizeHexColor(saved?.warna_utama, '#005414'),
    warna_aksen: sanitizeHexColor(saved?.warna_aksen, '#22D829'),
    warna_rim: sanitizeHexColor(saved?.warna_rim, '#E5E7EB'),
    mode_logo_belakang: modeLogoBelakang,
    logo_kartu_path: logoKartuPath,
    stempel_kartu_path: stempelKartuPath,
    ttd_kartu_path: ttdKartuPath,
    tampilkan_stempel: saved ? Number(saved.tampilkan_stempel) !== 0 : true,
    tampilkan_ttd: saved ? Number(saved.tampilkan_ttd) !== 0 : true,
    profil_logo_path: profilLogoPath,
    profil_stempel_path: profilStempelPath,
    divisi_ttd_path: divisiTtdPath,
    effective_logo_path: effectiveLogoPath,
    effective_stempel_path: stempelKartuPath || profilStempelPath,
    effective_ttd_path: ttdKartuPath || divisiTtdPath,
    defaults: {
      instansi_atas: d.defaultInstansi,
      nama_sekolah: d.defaultNamaSekolah,
      alamat_baris: d.defaultAlamatBaris,
      label_kepala: d.defaultLabelKepala,
      nama_kepala: d.defaultNamaKepala,
    },
  };
}

export function saveKartuPelajarConfig(
  db: Database.Database,
  jenjangId: number,
  body: any
): KartuPelajarConfig {
  ensureKartuPelajarTable(db);
  const current = getKartuPelajarConfig(db, jenjangId);

  const nomorMode: NomorIndukMode =
    body?.nomor_induk_mode === 'NIS' || body?.nomor_induk_mode === 'NISN'
      ? body.nomor_induk_mode
      : body?.nomor_induk_mode === 'AUTO_NISN_NIS'
        ? 'AUTO_NISN_NIS'
        : current.nomor_induk_mode;

  const logoMode: ModeLogoBelakang =
    body?.mode_logo_belakang === 'KEMENAG' ||
    body?.mode_logo_belakang === 'LOGO_SEKOLAH' ||
    body?.mode_logo_belakang === 'AUTO'
      ? body.mode_logo_belakang
      : current.mode_logo_belakang;

  const instansiAtas = body?.instansi_atas !== undefined ? String(body.instansi_atas).trim() : current.instansi_atas;
  const namaSekolah = body?.nama_sekolah !== undefined ? String(body.nama_sekolah).trim() : current.nama_sekolah;
  const alamatBaris = body?.alamat_baris !== undefined ? String(body.alamat_baris).trim() : current.alamat_baris;
  const labelKepala = body?.label_kepala !== undefined ? String(body.label_kepala).trim() : current.label_kepala;
  const namaKepala = body?.nama_kepala !== undefined ? String(body.nama_kepala).trim() : current.nama_kepala;
  const warnaUtama = sanitizeHexColor(body?.warna_utama ?? current.warna_utama, '#005414');
  const warnaAksen = sanitizeHexColor(body?.warna_aksen ?? current.warna_aksen, '#22D829');
  const warnaRim = sanitizeHexColor(body?.warna_rim ?? current.warna_rim, '#E5E7EB');
  const logoKartuPath = body?.logo_kartu_path !== undefined ? String(body.logo_kartu_path).trim() : current.logo_kartu_path;
  const stempelKartuPath = body?.stempel_kartu_path !== undefined ? String(body.stempel_kartu_path).trim() : current.stempel_kartu_path;
  const ttdKartuPath = body?.ttd_kartu_path !== undefined ? String(body.ttd_kartu_path).trim() : current.ttd_kartu_path;
  const tampilkanStempel = body?.tampilkan_stempel !== undefined ? (body.tampilkan_stempel ? 1 : 0) : current.tampilkan_stempel ? 1 : 0;
  const tampilkanTtd = body?.tampilkan_ttd !== undefined ? (body.tampilkan_ttd ? 1 : 0) : current.tampilkan_ttd ? 1 : 0;

  db.prepare(
    `INSERT INTO kartu_pelajar_config (
      jenjang_id, instansi_atas, nama_sekolah, alamat_baris, label_kepala, nama_kepala,
      nomor_induk_mode, warna_utama, warna_aksen, warna_rim, mode_logo_belakang,
      logo_kartu_path, stempel_kartu_path, ttd_kartu_path, tampilkan_stempel, tampilkan_ttd, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(jenjang_id) DO UPDATE SET
      instansi_atas = excluded.instansi_atas,
      nama_sekolah = excluded.nama_sekolah,
      alamat_baris = excluded.alamat_baris,
      label_kepala = excluded.label_kepala,
      nama_kepala = excluded.nama_kepala,
      nomor_induk_mode = excluded.nomor_induk_mode,
      warna_utama = excluded.warna_utama,
      warna_aksen = excluded.warna_aksen,
      warna_rim = excluded.warna_rim,
      mode_logo_belakang = excluded.mode_logo_belakang,
      logo_kartu_path = excluded.logo_kartu_path,
      stempel_kartu_path = excluded.stempel_kartu_path,
      ttd_kartu_path = excluded.ttd_kartu_path,
      tampilkan_stempel = excluded.tampilkan_stempel,
      tampilkan_ttd = excluded.tampilkan_ttd,
      updated_at = datetime('now', 'localtime')`
  ).run(
    jenjangId,
    instansiAtas,
    namaSekolah,
    alamatBaris,
    labelKepala,
    namaKepala,
    nomorMode,
    warnaUtama,
    warnaAksen,
    warnaRim,
    logoMode,
    logoKartuPath,
    stempelKartuPath,
    ttdKartuPath,
    tampilkanStempel,
    tampilkanTtd
  );

  return getKartuPelajarConfig(db, jenjangId);
}

export function resetKartuPelajarConfig(db: Database.Database, jenjangId: number): KartuPelajarConfig {
  ensureKartuPelajarTable(db);
  db.prepare('DELETE FROM kartu_pelajar_config WHERE jenjang_id = ?').run(jenjangId);
  return getKartuPelajarConfig(db, jenjangId);
}

export function formatTanggalLahirKartu(isoDate: string | null | undefined): string {
  const raw = String(isoDate || '').trim();
  if (!raw) return '-';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = m[1];
    const monthIdx = parseInt(m[2], 10) - 1;
    const day = parseInt(m[3], 10);
    return `${day} ${BULAN_ID[monthIdx] || m[2]} ${year}`;
  }
  const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const monthIdx = parseInt(dmy[2], 10) - 1;
    return `${day} ${BULAN_ID[monthIdx] || dmy[2]} ${dmy[3]}`;
  }
  return raw;
}

export function formatTtlKartu(tempat: string | null | undefined, tgl: string | null | undefined): string {
  const t = String(tempat || '').trim();
  const d = formatTanggalLahirKartu(tgl);
  if (t && d !== '-') return `${t}, ${d}`;
  if (t) return t;
  return d;
}

export function formatAlamatKartu(s: {
  alamat?: string | null;
  dusun?: string | null;
  desa?: string | null;
  kecamatan?: string | null;
  kabupaten?: string | null;
}): string {
  const parts: string[] = [];
  const base = String(s.alamat || '').trim();
  const dusun = String(s.dusun || '').trim();
  const desa = String(s.desa || '').trim();
  const kec = String(s.kecamatan || '').trim();
  const kab = String(s.kabupaten || '').trim();

  const lowerAll = base.toLowerCase();
  if (base) {
    parts.push(base);
  } else if (dusun) {
    parts.push(/dusun|dsn/i.test(dusun) ? dusun : `Dsn. ${dusun}`);
  }
  if (desa && !lowerAll.includes(desa.toLowerCase())) {
    parts.push(/^(?:ds\.?|desa)\s/i.test(desa) ? desa : `Ds. ${desa}`);
  }
  if (kec && !lowerAll.includes(kec.toLowerCase())) {
    parts.push(/^(?:kec\.?|kecamatan)\s/i.test(kec) ? kec : `Kec. ${kec}`);
  }
  if (kab && !lowerAll.includes(kab.toLowerCase())) {
    parts.push(/^(?:kab\.?|kabupaten|kota)\s/i.test(kab) ? kab : `Kab. ${kab}`);
  }
  return parts.join(', ') || '-';
}

export function resolveNomorIndukKartu(
  s: { nisn?: string | null; nis?: string | null },
  mode: NomorIndukMode
): { label: string; value: string } {
  const nisn = String(s.nisn || '').trim();
  const nis = String(s.nis || '').trim();
  if (mode === 'NISN') {
    return { label: 'NISN', value: nisn || nis || '-' };
  }
  if (mode === 'NIS') {
    return { label: 'NIS', value: nis || nisn || '-' };
  }
  if (nisn) return { label: 'NISN', value: nisn };
  return { label: 'NIS', value: nis || '-' };
}

// ==================== PDFKIT HIGH-RESOLUTION GENERATOR ====================

const MM_TO_PT = 72 / 25.4;
const CARD_W_PT = 85.6 * MM_TO_PT; // 242.65 pt
const CARD_H_PT = 54.0 * MM_TO_PT; // 153.07 pt

function fitSingleLineFontSize(
  doc: any,
  text: string,
  fontName: string,
  desiredPt: number,
  minPt: number,
  maxWidth: number
): number {
  let size = desiredPt;
  while (size > minPt) {
    doc.font(fontName).fontSize(size);
    if (doc.widthOfString(text) <= maxWidth) return size;
    size -= 0.35;
  }
  return minPt;
}

function drawVectorKemenagCrestPdf(doc: any, cx: number, cy: number, size: number) {
  const rOuter = size * 0.52;
  const rInner = size * 0.45;
  const ptsOuter: Array<[number, number]> = [];
  const ptsInner: Array<[number, number]> = [];
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    ptsOuter.push([cx + rOuter * Math.cos(a), cy + rOuter * Math.sin(a)]);
    ptsInner.push([cx + rInner * Math.cos(a), cy + rInner * Math.sin(a)]);
  }

  doc.save();
  // Gold pentagon border
  doc.moveTo(ptsOuter[0][0], ptsOuter[0][1]);
  for (let i = 1; i < 5; i++) doc.lineTo(ptsOuter[i][0], ptsOuter[i][1]);
  doc.closePath().fillColor('#FACC15').fill();

  // Dark green inner pentagon
  doc.moveTo(ptsInner[0][0], ptsInner[0][1]);
  for (let i = 1; i < 5; i++) doc.lineTo(ptsInner[i][0], ptsInner[i][1]);
  doc.closePath().fillColor('#044E15').fill();

  // Top gold star
  const starY = cy - rInner * 0.56;
  const starR = size * 0.068;
  const starInner = starR * 0.42;
  doc.moveTo(cx, starY - starR);
  for (let i = 1; i < 10; i++) {
    const r = i % 2 === 0 ? starR : starInner;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    doc.lineTo(cx + r * Math.cos(ang), starY + r * Math.sin(ang));
  }
  doc.closePath().fillColor('#FACC15').fill();

  // Wreath left (cotton white dots) & right (paddy gold arcs)
  doc
    .lineWidth(size * 0.025)
    .strokeColor('#FFFFFF')
    .moveTo(cx - size * 0.04, cy + size * 0.24)
    .bezierCurveTo(cx - size * 0.29, cy + size * 0.16, cx - size * 0.31, cy - size * 0.12, cx - size * 0.12, cy - size * 0.26)
    .stroke();
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const bx = cx - size * (0.23 - 0.1 * Math.abs(t - 0.45));
    const by = cy + size * (0.12 - 0.34 * t);
    doc.circle(bx, by, size * 0.024).fillColor('#FFFFFF').fill();
  }

  doc
    .lineWidth(size * 0.03)
    .strokeColor('#FACC15')
    .moveTo(cx + size * 0.04, cy + size * 0.24)
    .bezierCurveTo(cx + size * 0.29, cy + size * 0.16, cx + size * 0.31, cy - size * 0.12, cx + size * 0.12, cy - size * 0.26)
    .stroke();

  // Open Quran / Book in center
  const bkY = cy - size * 0.03;
  doc
    .moveTo(cx, bkY - size * 0.07)
    .lineTo(cx - size * 0.15, bkY - size * 0.1)
    .lineTo(cx - size * 0.15, bkY + size * 0.08)
    .lineTo(cx, bkY + size * 0.11)
    .lineTo(cx + size * 0.15, bkY + size * 0.08)
    .lineTo(cx + size * 0.15, bkY - size * 0.1)
    .closePath()
    .fillColor('#FDE047')
    .fill();
  doc
    .lineWidth(size * 0.015)
    .strokeColor('#111827')
    .moveTo(cx, bkY - size * 0.07)
    .lineTo(cx, bkY + size * 0.11)
    .stroke();

  // Rehal / Stand X
  doc
    .lineWidth(size * 0.025)
    .strokeColor('#FFFFFF')
    .moveTo(cx - size * 0.12, bkY + size * 0.11)
    .lineTo(cx + size * 0.1, bkY + size * 0.22)
    .moveTo(cx + size * 0.12, bkY + size * 0.11)
    .lineTo(cx - size * 0.1, bkY + size * 0.22)
    .stroke();

  // Ribbon banner at bottom
  const ribY = cy + size * 0.25;
  doc
    .roundedRect(cx - size * 0.24, ribY, size * 0.48, size * 0.095, 1.5)
    .fillColor('#FFFFFF')
    .strokeColor('#111827')
    .lineWidth(0.5)
    .fillAndStroke();
  doc
    .fillColor('#044E15')
    .font('Helvetica-Bold')
    .fontSize(Math.max(3.2, size * 0.055))
    .text('IKHLAS BERAMAL', cx - size * 0.24, ribY + size * 0.022, {
      width: size * 0.48,
      align: 'center',
      lineBreak: false,
    });
  doc.restore();
}

function drawVectorSchoolStampPdf(
  doc: any,
  cx: number,
  cy: number,
  radius: number,
  schoolShortName: string
) {
  doc.save();
  doc.opacity(0.84);
  doc.translate(cx, cy);
  doc.rotate(-8);

  // Outer & inner blue circles
  doc.circle(0, 0, radius).lineWidth(1.15).strokeColor('#1D4ED8').stroke();
  doc.circle(0, 0, radius * 0.85).lineWidth(0.55).strokeColor('#1D4ED8').stroke();
  doc.circle(0, 0, radius * 0.56).lineWidth(0.6).strokeColor('#1D4ED8').stroke();

  // Center horizontal stamp plate
  doc.rect(-radius * 0.62, -radius * 0.19, radius * 1.24, radius * 0.38).fillColor('#FFFFFF').fill();
  doc.rect(-radius * 0.62, -radius * 0.19, radius * 1.24, radius * 0.38).lineWidth(0.55).strokeColor('#1D4ED8').stroke();

  const label = (schoolShortName || 'MADRASAH').toUpperCase().slice(0, 18);
  const fSize = fitSingleLineFontSize(doc, label, 'Helvetica-Bold', radius * 0.26, 4.2, radius * 1.15);
  doc
    .fillColor('#1D4ED8')
    .font('Helvetica-Bold')
    .fontSize(fSize)
    .text(label, -radius * 0.6, -fSize * 0.42, {
      width: radius * 1.2,
      align: 'center',
      lineBreak: false,
    });

  // Top & bottom arc micro-labels
  doc
    .font('Helvetica-Bold')
    .fontSize(Math.max(3.3, radius * 0.16))
    .text('YAYASAN PENDIDIKAN', -radius * 0.72, -radius * 0.74, {
      width: radius * 1.44,
      align: 'center',
      lineBreak: false,
    });
  doc
    .font('Helvetica-Bold')
    .fontSize(Math.max(3.2, radius * 0.15))
    .text('SURUHAN LOR', -radius * 0.72, radius * 0.56, {
      width: radius * 1.44,
      align: 'center',
      lineBreak: false,
    });

  doc.restore();
}

function drawCardFrontPdf(
  doc: any,
  x0: number,
  y0: number,
  student: any,
  cfg: KartuPelajarConfig,
  showCutBorder = true
) {
  const s = CARD_W_PT / 856; // 856 x 540 design space -> CR80 points
  const px = (vx: number) => x0 + vx * s;
  const py = (vy: number) => y0 + vy * s;

  doc.save();
  // Clip strictly inside card bounds
  doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).clip();

  // White card background
  doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).fillColor('#FFFFFF').fill();

  // Top Bright Lime-Green Accent Curve peeking under left & right corners
  doc
    .moveTo(px(0), py(0))
    .lineTo(px(856), py(0))
    .lineTo(px(856), py(70))
    .bezierCurveTo(px(834), py(115), px(765), py(133), px(630), py(133))
    .lineTo(px(210), py(133))
    .bezierCurveTo(px(96), py(133), px(24), py(112), px(0), py(75))
    .closePath()
    .fillColor(cfg.warna_aksen)
    .fill();

  // Top Deep Forest Green Header Banner
  doc
    .moveTo(px(0), py(0))
    .lineTo(px(856), py(0))
    .lineTo(px(856), py(28))
    .bezierCurveTo(px(826), py(104), px(752), py(130), px(618), py(130))
    .lineTo(px(235), py(130))
    .bezierCurveTo(px(118), py(130), px(38), py(104), px(0), py(58))
    .closePath()
    .fillColor(cfg.warna_utama)
    .fill();

  // Top Header Text (3 lines centered)
  const instansiSize = fitSingleLineFontSize(doc, cfg.instansi_atas.toUpperCase(), 'Helvetica-Bold', 17.5 * s, 4.6, 760 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(instansiSize)
    .text(cfg.instansi_atas.toUpperCase(), px(48), py(20), {
      width: 760 * s,
      align: 'center',
      lineBreak: false,
    });

  const namaSekolahSize = fitSingleLineFontSize(doc, cfg.nama_sekolah.toUpperCase(), 'Helvetica-Bold', 31.5 * s, 6.2, 770 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(namaSekolahSize)
    .text(cfg.nama_sekolah.toUpperCase(), px(43), py(48), {
      width: 770 * s,
      align: 'center',
      lineBreak: false,
    });

  const alamatBarisSize = fitSingleLineFontSize(doc, cfg.alamat_baris, 'Helvetica-Bold', 19 * s, 4.8, 760 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(alamatBarisSize)
    .text(cfg.alamat_baris, px(48), py(90), {
      width: 760 * s,
      align: 'center',
      lineBreak: false,
    });

  // Bottom-Left Light Gray Arc Rim
  doc
    .moveTo(px(0), py(218))
    .bezierCurveTo(px(195), py(184), px(395), py(305), px(504), py(540))
    .lineTo(px(0), py(540))
    .closePath()
    .fillColor(cfg.warna_rim)
    .fill();

  // Bottom-Left Bright Lime-Green Sweeping Curve
  doc
    .moveTo(px(0), py(238))
    .bezierCurveTo(px(190), py(206), px(382), py(326), px(484), py(540))
    .lineTo(px(0), py(540))
    .closePath()
    .fillColor(cfg.warna_aksen)
    .fill();

  // Student Identity Text Rows
  const ni = resolveNomorIndukKartu(student, cfg.nomor_induk_mode);
  const ttlText = formatTtlKartu(student.tempat_lahir, student.tanggal_lahir);
  const jkText =
    String(student.jenis_kelamin || '').toUpperCase() === 'P'
      ? 'Perempuan'
      : String(student.jenis_kelamin || '').toUpperCase() === 'L'
        ? 'Laki-laki'
        : String(student.jenis_kelamin || '-');
  const alamatText = formatAlamatKartu(student);

  const infoRows: Array<{ label: string; value: string; multi?: boolean }> = [
    { label: ni.label, value: ni.value },
    { label: 'Nama', value: String(student.nama || '-') },
    { label: 'Tempat, Tgl Lahir', value: ttlText },
    { label: 'Jenis Kelamin', value: jkText },
    { label: 'Alamat', value: alamatText, multi: true },
  ];

  const baseInfoSize = 19.5 * s;
  const xLabel = px(124);
  const xColon = px(332);
  const xValue = px(347);
  const maxValWidth = px(828) - xValue;

  let curY = py(154);
  const rowStep = 33.5 * s;

  for (const row of infoRows) {
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(baseInfoSize);
    doc.text(row.label, xLabel, curY, { lineBreak: false });
    doc.text(':', xColon, curY, { lineBreak: false });

    if (row.multi) {
      doc.font('Helvetica-Bold').fontSize(baseInfoSize).text(row.value, xValue, curY, {
        width: maxValWidth,
        lineGap: 2.5 * s,
      });
    } else {
      const fSize = fitSingleLineFontSize(doc, row.value, 'Helvetica-Bold', baseInfoSize, 4.5, maxValWidth);
      doc.font('Helvetica-Bold').fontSize(fSize).text(row.value, xValue, curY, {
        width: maxValWidth,
        lineBreak: false,
      });
    }
    curY += rowStep;
  }

  // Student Photo (Bottom-Left)
  const photoX = px(96);
  const photoY = py(326);
  const photoW = 148 * s;
  const photoH = 196 * s;

  const fotoAbs = resolveKopImageFile(student.foto_path);
  doc.save();
  doc.rect(photoX, photoY, photoW, photoH).fillColor('#DC0018').fill();
  doc.rect(photoX, photoY, photoW, photoH).clip();
  if (fotoAbs) {
    try {
      doc.image(fotoAbs, photoX, photoY, {
        cover: [photoW, photoH],
        align: 'center',
        valign: 'center',
      });
    } catch {
      // Fallback silhouette inside red frame
      doc.circle(photoX + photoW / 2, photoY + photoH * 0.36, photoW * 0.22).fillColor('#FDE68A').fill();
      doc
        .ellipse(photoX + photoW / 2, photoY + photoH * 0.92, photoW * 0.38, photoH * 0.32)
        .fillColor('#FFFFFF')
        .fill();
    }
  } else {
    doc.circle(photoX + photoW / 2, photoY + photoH * 0.36, photoW * 0.22).fillColor('#FDE68A').fill();
    doc
      .ellipse(photoX + photoW / 2, photoY + photoH * 0.92, photoW * 0.38, photoH * 0.32)
      .fillColor('#FFFFFF')
      .fill();
  }
  doc.restore();
  doc.rect(photoX, photoY, photoW, photoH).lineWidth(0.75).strokeColor('#FFFFFF').stroke();

  // Headmaster Stamp & Signature Block (Bottom-Right)
  const sigAreaX = px(515);
  const sigAreaW = 305 * s;
  const sigCenterX = sigAreaX + sigAreaW / 2;

  const lblHead = cfg.label_kepala || 'Kepala Madrasah';
  const lblSize = fitSingleLineFontSize(doc, lblHead, 'Helvetica-Bold', 19.5 * s, 4.8, sigAreaW);
  doc
    .fillColor('#1F2937')
    .font('Helvetica-Bold')
    .fontSize(lblSize)
    .text(lblHead, sigAreaX, py(386), {
      width: sigAreaW,
      align: 'center',
      lineBreak: false,
    });

  // Stamp behind/over signature area
  if (cfg.tampilkan_stempel) {
    const stempelAbs = resolveKopImageFile(cfg.effective_stempel_path);
    if (stempelAbs) {
      try {
        doc.save();
        doc.opacity(0.82);
        const stSize = 128 * s;
        doc.image(stempelAbs, sigCenterX - stSize / 2, py(382), { fit: [stSize, stSize] });
        doc.restore();
      } catch {
        drawVectorSchoolStampPdf(doc, sigCenterX, py(445), 62 * s, cfg.jenjang_nama_singkat || cfg.nama_sekolah);
      }
    } else {
      drawVectorSchoolStampPdf(doc, sigCenterX, py(445), 62 * s, cfg.jenjang_nama_singkat || cfg.nama_sekolah);
    }
  }

  // Headmaster Signature scan (if uploaded)
  if (cfg.tampilkan_ttd) {
    const ttdAbs = resolveKopImageFile(cfg.effective_ttd_path);
    if (ttdAbs) {
      try {
        doc.image(ttdAbs, sigCenterX - 65 * s, py(410), { fit: [130 * s, 72 * s] });
      } catch {
        // ignore invalid signature image
      }
    }
  }

  // Underlined Headmaster Name
  const headName = cfg.nama_kepala || 'Nama Kepala Sekolah';
  const headNameSize = fitSingleLineFontSize(doc, headName, 'Helvetica-Bold', 20.5 * s, 4.8, sigAreaW);
  const headY = py(492);
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(headNameSize)
    .text(headName, sigAreaX, headY, {
      width: sigAreaW,
      align: 'center',
      underline: true,
      lineBreak: false,
    });

  doc.restore();

  if (showCutBorder) {
    doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).lineWidth(0.6).strokeColor('#111827').stroke();
  }
}

function drawCardBackPdf(
  doc: any,
  x0: number,
  y0: number,
  cfg: KartuPelajarConfig,
  showCutBorder = true
) {
  const s = CARD_W_PT / 856;
  const px = (vx: number) => x0 + vx * s;
  const py = (vy: number) => y0 + vy * s;

  doc.save();
  doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).clip();

  // White backing (for subtle corner notches under top lime bar)
  doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).fillColor('#FFFFFF').fill();

  // Main Deep Forest Green Body
  doc.rect(px(0), py(42), CARD_W_PT, py(540) - py(42)).fillColor(cfg.warna_utama).fill();

  // Left & Right white corner crescents at y=42..64 matching reference back card
  doc
    .moveTo(px(0), py(42))
    .lineTo(px(0), py(66))
    .lineTo(px(28), py(64))
    .bezierCurveTo(px(12), py(62), px(2), py(54), px(0), py(42))
    .closePath()
    .fillColor('#FFFFFF')
    .fill();
  doc
    .moveTo(px(856), py(42))
    .lineTo(px(856), py(66))
    .lineTo(px(828), py(64))
    .bezierCurveTo(px(844), py(62), px(854), py(54), px(856), py(42))
    .closePath()
    .fillColor('#FFFFFF')
    .fill();

  // Top Bright Lime-Green Band
  doc
    .moveTo(px(0), py(0))
    .lineTo(px(856), py(0))
    .lineTo(px(856), py(42))
    .bezierCurveTo(px(854), py(58), px(840), py(64), px(818), py(64))
    .lineTo(px(38), py(64))
    .bezierCurveTo(px(16), py(64), px(2), py(58), px(0), py(42))
    .closePath()
    .fillColor(cfg.warna_aksen)
    .fill();

  // Bottom White Ribbon Curve + Bright Lime-Green Double Wave
  doc
    .moveTo(px(0), py(430))
    .bezierCurveTo(px(165), py(365), px(295), py(512), px(472), py(512))
    .bezierCurveTo(px(632), py(512), px(738), py(358), px(856), py(374))
    .lineTo(px(856), py(540))
    .lineTo(px(0), py(540))
    .closePath()
    .fillColor('#FFFFFF')
    .fill();

  doc
    .moveTo(px(0), py(437))
    .bezierCurveTo(px(165), py(372), px(295), py(519), px(472), py(519))
    .bezierCurveTo(px(632), py(519), px(738), py(365), px(856), py(381))
    .lineTo(px(856), py(540))
    .lineTo(px(0), py(540))
    .closePath()
    .fillColor(cfg.warna_aksen)
    .fill();

  // Center Crest Logo
  const logoCenterX = px(428);
  const logoCenterY = py(184);
  const logoSize = 148 * s;
  const logoAbs = resolveKopImageFile(cfg.effective_logo_path);
  if (logoAbs) {
    try {
      doc.image(logoAbs, logoCenterX - logoSize / 2, logoCenterY - logoSize / 2, {
        fit: [logoSize, logoSize],
        align: 'center',
        valign: 'center',
      });
    } catch {
      drawVectorKemenagCrestPdf(doc, logoCenterX, logoCenterY, logoSize);
    }
  } else {
    drawVectorKemenagCrestPdf(doc, logoCenterX, logoCenterY, logoSize);
  }

  // Centered White Typography Below Logo
  const instSize = fitSingleLineFontSize(doc, cfg.instansi_atas.toUpperCase(), 'Helvetica-Bold', 18.5 * s, 4.6, 780 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(instSize)
    .text(cfg.instansi_atas.toUpperCase(), px(38), py(286), {
      width: 780 * s,
      align: 'center',
      lineBreak: false,
    });

  const nameSize = fitSingleLineFontSize(doc, cfg.nama_sekolah.toUpperCase(), 'Helvetica-Bold', 31 * s, 6.0, 780 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(nameSize)
    .text(cfg.nama_sekolah.toUpperCase(), px(38), py(314), {
      width: 780 * s,
      align: 'center',
      lineBreak: false,
    });

  const addrSize = fitSingleLineFontSize(doc, cfg.alamat_baris, 'Helvetica-Bold', 19.5 * s, 4.8, 780 * s);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(addrSize)
    .text(cfg.alamat_baris, px(38), py(356), {
      width: 780 * s,
      align: 'center',
      lineBreak: false,
    });

  doc.restore();

  if (showCutBorder) {
    doc.rect(x0, y0, CARD_W_PT, CARD_H_PT).lineWidth(0.6).strokeColor('#111827').stroke();
  }
}

export async function generateKartuPelajarPdf(
  db: Database.Database,
  params: {
    jenjangId: number;
    tahun: number;
    studentIds?: number[];
    kelasId?: number | null;
    statusFilter?: string;
    layout?: PrintLayoutMode;
    showCutBorder?: boolean;
  }
): Promise<Buffer> {
  const { jenjangId, tahun, studentIds, kelasId, statusFilter, layout = 'paired', showCutBorder = true } = params;
  const cfg = getKartuPelajarConfig(db, jenjangId);

  let sql = `
    SELECT s.*, k.nama_kelas, k.tingkat as tingkat_kelas
    FROM siswa s
    LEFT JOIN santri_kelas k ON k.id = s.kelas_id
    WHERE s.jenjang_id = ? AND s.tahun = ?
  `;
  const sqlParams: any[] = [jenjangId, tahun];

  if (Array.isArray(studentIds) && studentIds.length > 0) {
    const cleanIds = studentIds.filter((n) => Number.isInteger(n) && n > 0);
    if (cleanIds.length === 0) {
      throw new Error('Daftar siswa yang dipilih untuk dicetak tidak valid.');
    }
    sql += ` AND s.id IN (${cleanIds.map(() => '?').join(', ')})`;
    sqlParams.push(...cleanIds);
  } else {
    if (kelasId && Number.isInteger(kelasId) && kelasId > 0) {
      sql += ' AND s.kelas_id = ?';
      sqlParams.push(kelasId);
    }
    if (statusFilter && statusFilter !== 'SEMUA') {
      sql += ' AND s.status = ?';
      sqlParams.push(statusFilter);
    }
  }
  sql += ' ORDER BY k.tingkat ASC, k.nama_kelas ASC, s.nama ASC';

  const students = db.prepare(sql).all(...sqlParams) as any[];
  if (students.length === 0) {
    throw new Error('Tidak ada data siswa yang sesuai untuk dicetak ke kartu pelajar.');
  }

  return await new Promise<Buffer>((resolve, reject) => {
    const F4_SIZE: [number, number] = [609.45, 935.43];
    const doc = new PDFDocument({
      size: F4_SIZE, // F4 215 x 330 mm
      margin: 0,
      info: {
        Title: `Kartu Pelajar ${cfg.nama_sekolah} - TA ${tahun}`,
        Author: cfg.nama_sekolah,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width; // 609.45 pt
    const pageH = doc.page.height; // 935.43 pt
    const colGap = 24;
    const rowGap = 22;
    const gridW = CARD_W_PT * 2 + colGap;
    const startX = (pageW - gridW) / 2;
    const rowsPerPage = 4;
    const gridH = CARD_H_PT * rowsPerPage + rowGap * (rowsPerPage - 1);
    const startY = (pageH - gridH) / 2;

    if (layout === 'paired') {
      for (let i = 0; i < students.length; i++) {
        const slot = i % rowsPerPage;
        if (i > 0 && slot === 0) {
          doc.addPage({ size: F4_SIZE, margin: 0 });
        }
        const y = startY + slot * (CARD_H_PT + rowGap);
        drawCardFrontPdf(doc, startX, y, students[i], cfg, showCutBorder);
        drawCardBackPdf(doc, startX + CARD_W_PT + colGap, y, cfg, showCutBorder);
      }
    } else if (layout === 'front_only') {
      const perPage = 8;
      for (let i = 0; i < students.length; i++) {
        const slot = i % perPage;
        if (i > 0 && slot === 0) {
          doc.addPage({ size: F4_SIZE, margin: 0 });
        }
        const col = slot % 2;
        const row = Math.floor(slot / 2);
        const x = startX + col * (CARD_W_PT + colGap);
        const y = startY + row * (CARD_H_PT + rowGap);
        drawCardFrontPdf(doc, x, y, students[i], cfg, showCutBorder);
      }
    } else {
      // duplex: front sheet (8 cards) followed by mirrored back sheet (8 cards)
      const perPage = 8;
      for (let start = 0; start < students.length; start += perPage) {
        if (start > 0) doc.addPage({ size: F4_SIZE, margin: 0 });
        const batch = students.slice(start, start + perPage);
        batch.forEach((st, idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          const x = startX + col * (CARD_W_PT + colGap);
          const y = startY + row * (CARD_H_PT + rowGap);
          drawCardFrontPdf(doc, x, y, st, cfg, showCutBorder);
        });
        doc.addPage({ size: F4_SIZE, margin: 0 });
        batch.forEach((_st, idx) => {
          const col = idx % 2;
          const mirroredCol = col === 0 ? 1 : 0; // mirror for horizontal F4 duplex flip
          const row = Math.floor(idx / 2);
          const x = startX + mirroredCol * (CARD_W_PT + colGap);
          const y = startY + row * (CARD_H_PT + rowGap);
          drawCardBackPdf(doc, x, y, cfg, showCutBorder);
        });
      }
    }

    doc.end();
  });
}

function getTahunFromReq(req: express.Request): number {
  const raw = Number(req.query.tahun || req.headers['x-tahun-anggaran'] || req.body?.tahun || 2026);
  return Number.isFinite(raw) && raw >= 2020 && raw <= 2100 ? Math.floor(raw) : 2026;
}

function parseIdsInput(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  }
  return [];
}

export function registerKartuPelajarRoutes(app: express.Express): void {
  app.get('/api/kartu-pelajar/config', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    res.json(getKartuPelajarConfig(db, jenjangId));
  });

  app.put('/api/kartu-pelajar/config', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_KARTU_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const updated = saveKartuPelajarConfig(db, jenjangId, req.body || {});
    logAudit(
      db,
      actor.id,
      'UBAH_KONFIG_KARTU_PELAJAR',
      'kartu_pelajar_config',
      jenjangId,
      `Memperbarui desain & identitas Kartu Pelajar untuk ${updated.nama_sekolah}`,
      jenjangId
    );
    res.json({ ok: true, config: updated });
  });

  app.post('/api/kartu-pelajar/config/reset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...WRITE_KARTU_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const updated = resetKartuPelajarConfig(db, jenjangId);
    logAudit(
      db,
      actor.id,
      'RESET_KONFIG_KARTU_PELAJAR',
      'kartu_pelajar_config',
      jenjangId,
      `Mengembalikan desain Kartu Pelajar ke bawaan referensi untuk ${updated.nama_sekolah}`,
      jenjangId
    );
    res.json({ ok: true, config: updated });
  });

  const handlePdfRequest = async (req: express.Request, res: express.Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const rawIds = req.method === 'POST' ? req.body?.ids : req.query.ids;
      const studentIds = parseIdsInput(rawIds);
      const rawKelasId = req.method === 'POST' ? req.body?.kelasId : req.query.kelasId;
      const kelasId = rawKelasId ? Number(rawKelasId) : null;
      const statusFilter = String((req.method === 'POST' ? req.body?.status : req.query.status) || 'AKTIF');
      const rawLayout = String((req.method === 'POST' ? req.body?.layout : req.query.layout) || 'paired');
      const layout: PrintLayoutMode =
        rawLayout === 'duplex' || rawLayout === 'front_only' ? rawLayout : 'paired';
      const showCutBorder =
        String((req.method === 'POST' ? req.body?.cutBorder : req.query.cutBorder) ?? '1') !== '0';

      const pdfBuf = await generateKartuPelajarPdf(db, {
        jenjangId,
        tahun,
        studentIds,
        kelasId: kelasId && Number.isInteger(kelasId) ? kelasId : null,
        statusFilter,
        layout,
        showCutBorder,
      });

      const cfg = getKartuPelajarConfig(db, jenjangId);
      const safeKode = (cfg.jenjang_kode || 'UNIT').replace(/[^a-zA-Z0-9_-]/g, '');
      const isDownload = String(req.query.download || req.body?.download || '') === '1';
      const filename =
        studentIds.length === 1
          ? `Kartu_Pelajar_${safeKode}_ID${studentIds[0]}_${tahun}.pdf`
          : `Kartu_Pelajar_Massal_${safeKode}_${tahun}.pdf`;

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
      res.send(pdfBuf);
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Gagal menyusun PDF Kartu Pelajar.' });
    }
  };

  app.get('/api/kartu-pelajar/pdf', handlePdfRequest);
  app.post('/api/kartu-pelajar/pdf', handlePdfRequest);
}
