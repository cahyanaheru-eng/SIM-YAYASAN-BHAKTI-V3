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

const WRITE_IURAN_ROLES: UserRole[] = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'];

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

const BULAN_URUT_TA = [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6];

function safeText(v: unknown, maxLen = 250): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function safeAmount(v: unknown, max = 1_000_000_000): number {
  const n = Math.round(Number(v ?? 0));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, n);
}

function sanitizeExcelCell(v: unknown): string | number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

function safeFilenameToken(raw: string): string {
  return String(raw || 'UNIT').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'UNIT';
}

function formatRp(n: number): string {
  const rounded = Math.round(Number(n || 0));
  const abs = Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return rounded < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
}

function formatTglIndo(iso: string | null | undefined): string {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '-';
  const monthIdx = Number(m[2]);
  return `${Number(m[3])} ${BULAN_NAMA[monthIdx] || m[2]} ${m[1]}`;
}

function terbilang(amount: number): string {
  const SAT = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const conv = (n: number): string => {
    n = Math.floor(Math.abs(n));
    if (n === 0) return '';
    if (n < 12) return SAT[n];
    if (n < 20) return `${conv(n - 10)} Belas`;
    if (n < 100) return `${conv(Math.floor(n / 10))} Puluh ${conv(n % 10)}`.trim();
    if (n < 200) return `Seratus ${conv(n - 100)}`.trim();
    if (n < 1000) return `${conv(Math.floor(n / 100))} Ratus ${conv(n % 100)}`.trim();
    if (n < 2000) return `Seribu ${conv(n - 1000)}`.trim();
    if (n < 1_000_000) return `${conv(Math.floor(n / 1000))} Ribu ${conv(n % 1000)}`.trim();
    if (n < 1_000_000_000) return `${conv(Math.floor(n / 1_000_000))} Juta ${conv(n % 1_000_000)}`.trim();
    return `${conv(Math.floor(n / 1_000_000_000))} Miliar ${conv(n % 1_000_000_000)}`.trim();
  };
  const r = Math.round(amount || 0);
  if (r === 0) return 'Nol Rupiah';
  return `${r < 0 ? 'Minus ' : ''}${conv(r).replace(/\s+/g, ' ').trim()} Rupiah`;
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86_400_000);
}

function nextSequentialCode(
  db: Database.Database,
  table: 'iuran_tagihan' | 'iuran_pembayaran' | 'iuran_kas',
  col: 'nomor_tagihan' | 'nomor_kwitansi' | 'nomor_bukti',
  prefix: string,
  pad = 4
): string {
  const row = db
    .prepare(`SELECT ${col} as val FROM ${table} WHERE ${col} LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(`${prefix}%`) as { val?: string } | undefined;
  let seq = 1;
  if (row?.val) {
    const tail = row.val.slice(prefix.length).match(/^\d+/);
    if (tail) seq = Number(tail[0]) + 1;
  }
  while (true) {
    const candidate = `${prefix}${String(seq).padStart(pad, '0')}`;
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${col} = ? LIMIT 1`).get(candidate);
    if (!exists) return candidate;
    seq++;
  }
}

export function ensureIuranSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS iuran_jenis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      kode TEXT NOT NULL,
      nama TEXT NOT NULL,
      kategori TEXT NOT NULL DEFAULT 'BULANAN' CHECK(kategori IN ('BULANAN', 'SEMESTER', 'TAHUNAN', 'INSIDENTIL')),
      nominal_default REAL NOT NULL DEFAULT 0 CHECK(nominal_default >= 0),
      tingkat_target TEXT DEFAULT '',
      jatuh_tempo_hari INTEGER NOT NULL DEFAULT 10 CHECK(jatuh_tempo_hari >= 1 AND jatuh_tempo_hari <= 28),
      wajib INTEGER NOT NULL DEFAULT 1,
      keterangan TEXT DEFAULT '',
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, tahun, kode)
    );

    CREATE TABLE IF NOT EXISTS iuran_keringanan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      jenis_id INTEGER REFERENCES iuran_jenis(id) ON DELETE CASCADE,
      nama_program TEXT NOT NULL,
      tipe_potongan TEXT NOT NULL DEFAULT 'PERSEN' CHECK(tipe_potongan IN ('PERSEN', 'NOMINAL')),
      nilai_potongan REAL NOT NULL DEFAULT 0 CHECK(nilai_potongan >= 0),
      keterangan TEXT DEFAULT '',
      aktif INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS iuran_tagihan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      kelas_id INTEGER REFERENCES santri_kelas(id) ON DELETE SET NULL,
      nama_kelas_snapshot TEXT DEFAULT '',
      jenis_id INTEGER NOT NULL REFERENCES iuran_jenis(id) ON DELETE RESTRICT,
      nama_jenis_snapshot TEXT NOT NULL,
      nomor_tagihan TEXT NOT NULL UNIQUE,
      periode_key TEXT NOT NULL,
      periode_label TEXT NOT NULL,
      bulan INTEGER NOT NULL DEFAULT 0,
      tahun_bulan INTEGER NOT NULL DEFAULT 0,
      jatuh_tempo TEXT DEFAULT '',
      nominal_awal REAL NOT NULL DEFAULT 0 CHECK(nominal_awal >= 0),
      potongan REAL NOT NULL DEFAULT 0 CHECK(potongan >= 0),
      keterangan_potongan TEXT DEFAULT '',
      nominal_akhir REAL NOT NULL DEFAULT 0 CHECK(nominal_akhir >= 0),
      terbayar REAL NOT NULL DEFAULT 0 CHECK(terbayar >= 0),
      sisa REAL NOT NULL DEFAULT 0 CHECK(sisa >= 0),
      status TEXT NOT NULL DEFAULT 'BELUM_BAYAR'
        CHECK(status IN ('BELUM_BAYAR', 'SEBAGIAN', 'LUNAS', 'BEBAS', 'BATAL')),
      catatan TEXT DEFAULT '',
      created_by INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(jenjang_id, siswa_id, jenis_id, periode_key)
    );

    CREATE TABLE IF NOT EXISTS iuran_pembayaran (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      siswa_id INTEGER NOT NULL REFERENCES siswa(id) ON DELETE CASCADE,
      orang_id INTEGER REFERENCES orang_induk(id) ON DELETE SET NULL,
      nomor_kwitansi TEXT NOT NULL UNIQUE,
      tanggal_bayar TEXT NOT NULL,
      metode_pembayaran TEXT NOT NULL DEFAULT 'TUNAI' CHECK(metode_pembayaran IN ('TUNAI', 'TRANSFER', 'QRIS')),
      referensi_bank TEXT DEFAULT '',
      nama_pembayar TEXT DEFAULT '',
      total_bayar REAL NOT NULL DEFAULT 0 CHECK(total_bayar >= 0),
      keterangan TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'SAH' CHECK(status IN ('SAH', 'BATAL')),
      alasan_batal TEXT DEFAULT '',
      dibatalkan_oleh INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      dibatalkan_pada TEXT DEFAULT '',
      kasir_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      kasir_nama TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS iuran_pembayaran_detail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      pembayaran_id INTEGER NOT NULL REFERENCES iuran_pembayaran(id) ON DELETE CASCADE,
      tagihan_id INTEGER NOT NULL REFERENCES iuran_tagihan(id) ON DELETE RESTRICT,
      jumlah_bayar REAL NOT NULL CHECK(jumlah_bayar > 0)
    );

    CREATE TABLE IF NOT EXISTS iuran_kas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jenjang_id INTEGER NOT NULL REFERENCES jenjang(id) ON DELETE CASCADE,
      tahun INTEGER NOT NULL DEFAULT 2026,
      semester TEXT NOT NULL DEFAULT 'GANJIL' CHECK(semester IN ('GANJIL', 'GENAP')),
      tanggal TEXT NOT NULL,
      nomor_bukti TEXT NOT NULL UNIQUE,
      jenis TEXT NOT NULL CHECK(jenis IN ('MASUK', 'KELUAR')),
      metode TEXT NOT NULL DEFAULT 'TUNAI' CHECK(metode IN ('TUNAI', 'TRANSFER', 'QRIS')),
      kategori TEXT NOT NULL DEFAULT 'Penerimaan Iuran Siswa',
      uraian TEXT NOT NULL,
      jumlah REAL NOT NULL CHECK(jumlah > 0),
      pembayaran_id INTEGER REFERENCES iuran_pembayaran(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'SAH' CHECK(status IN ('SAH', 'BATAL')),
      actor_id INTEGER REFERENCES pengguna(id) ON DELETE SET NULL,
      actor_nama TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_iuran_jenis_unit ON iuran_jenis(jenjang_id, tahun, aktif);
    CREATE INDEX IF NOT EXISTS idx_iuran_keringanan_unit ON iuran_keringanan(jenjang_id, tahun, siswa_id, aktif);
    CREATE INDEX IF NOT EXISTS idx_iuran_tagihan_unit ON iuran_tagihan(jenjang_id, tahun, status);
    CREATE INDEX IF NOT EXISTS idx_iuran_tagihan_siswa ON iuran_tagihan(siswa_id, tahun, bulan);
    CREATE INDEX IF NOT EXISTS idx_iuran_tagihan_kelas ON iuran_tagihan(kelas_id, tahun, status);
    CREATE INDEX IF NOT EXISTS idx_iuran_pembayaran_unit ON iuran_pembayaran(jenjang_id, tahun, tanggal_bayar DESC);
    CREATE INDEX IF NOT EXISTS idx_iuran_detail_bayar ON iuran_pembayaran_detail(pembayaran_id);
    CREATE INDEX IF NOT EXISTS idx_iuran_detail_tagihan ON iuran_pembayaran_detail(tagihan_id);
    CREATE INDEX IF NOT EXISTS idx_iuran_kas_unit ON iuran_kas(jenjang_id, tahun, tanggal ASC, id ASC);
  `);
}

function getPresetsByJenjangKode(kode: string): Array<{
  kode: string;
  nama: string;
  kategori: 'BULANAN' | 'SEMESTER' | 'TAHUNAN' | 'INSIDENTIL';
  nominal_default: number;
  keterangan: string;
}> {
  const k = String(kode || '').toUpperCase();
  if (k === 'PONPES') {
    return [
      { kode: 'SYAHRIAH', nama: 'Syahriah Bulanan Pondok', kategori: 'BULANAN', nominal_default: 150000, keterangan: 'Iuran bulanan asrama, listrik, air & pembinaan' },
      { kode: 'MAKAN', nama: 'Uang Makan Santri', kategori: 'BULANAN', nominal_default: 350000, keterangan: 'Konsumsi harian santri mukim' },
      { kode: 'DAFTAR_ULANG', nama: 'Daftar Ulang Tahunan', kategori: 'TAHUNAN', nominal_default: 200000, keterangan: 'Administrasi awal tahun ajaran' },
      { kode: 'KITAB', nama: 'Kitab & Modul Kepesantrenan', kategori: 'TAHUNAN', nominal_default: 150000, keterangan: 'Pengadaan kitab kuning & buku pegangan' },
      { kode: 'HAFLAH', nama: 'Kegiatan Haflah / Imtihan', kategori: 'INSIDENTIL', nominal_default: 100000, keterangan: 'Partisipasi kegiatan akhir tahun pondok' },
    ];
  }
  if (k === 'ULA' || k === 'WST') {
    return [
      { kode: 'SYAHRIAH', nama: 'Infaq / Syahriah Diniyah', kategori: 'BULANAN', nominal_default: 25000, keterangan: 'Iuran bulanan operasional diniyah non-BOS' },
      { kode: 'UJIAN', nama: 'Ujian / Imtihan Semester', kategori: 'SEMESTER', nominal_default: 30000, keterangan: 'Pelaksanaan evaluasi belajar semester' },
      { kode: 'KITAB', nama: 'Kitab & Raport Diniyah', kategori: 'TAHUNAN', nominal_default: 75000, keterangan: 'Buku pegangan santri & sampul raport' },
      { kode: 'SERAGAM', nama: 'Seragam / Atribut Santri', kategori: 'INSIDENTIL', nominal_default: 150000, keterangan: 'Pengadaan seragam santri baru' },
    ];
  }
  if (k === 'PKBM') {
    return [
      { kode: 'SPP', nama: 'Iuran Kegiatan Belajar (Komite)', kategori: 'BULANAN', nominal_default: 50000, keterangan: 'Sumbangan bulanan kegiatan non-BOSP' },
      { kode: 'MODUL', nama: 'Modul & ATK Tutorial', kategori: 'SEMESTER', nominal_default: 75000, keterangan: 'Penggandaan modul Paket A/B/C' },
      { kode: 'UJIAN', nama: 'Asesmen Pendidikan Kesetaraan', kategori: 'TAHUNAN', nominal_default: 150000, keterangan: 'Kegiatan ujian akhir kesetaraan' },
    ];
  }
  if (k === 'SMK') {
    return [
      { kode: 'SPP', nama: 'SPP / Sumbangan Komite Bulanan', kategori: 'BULANAN', nominal_default: 125000, keterangan: 'Iuran bulanan komite (terpisah dari BOS)' },
      { kode: 'PRAKTIKUM', nama: 'Iuran Praktikum Kejuruan', kategori: 'SEMESTER', nominal_default: 150000, keterangan: 'Bahan habis pakai lab/bengkel kejuruan' },
      { kode: 'DAFTAR_ULANG', nama: 'Daftar Ulang Tahunan', kategori: 'TAHUNAN', nominal_default: 250000, keterangan: 'Pengembangan layanan siswa tahunan' },
      { kode: 'SERAGAM', nama: 'Seragam & Wearpack', kategori: 'INSIDENTIL', nominal_default: 450000, keterangan: 'Seragam khas & baju praktik siswa baru' },
      { kode: 'PKL', nama: 'Kegiatan PKL / Prakerin', kategori: 'INSIDENTIL', nominal_default: 350000, keterangan: 'Pembekalan & monitoring praktik kerja industri' },
    ];
  }
  // MTs / MA default
  return [
    { kode: 'SPP', nama: 'SPP / Infaq Komite Bulanan', kategori: 'BULANAN', nominal_default: 75000, keterangan: 'Iuran bulanan komite madrasah (terpisah dari BOS)' },
    { kode: 'UJIAN', nama: 'Kegiatan Penilaian Semester', kategori: 'SEMESTER', nominal_default: 60000, keterangan: 'Dukungan kegiatan PTS/PAS non-BOS' },
    { kode: 'DAFTAR_ULANG', nama: 'Daftar Ulang / OSIS / LKS', kategori: 'TAHUNAN', nominal_default: 200000, keterangan: 'Kegiatan kesiswaan & penunjang belajar' },
    { kode: 'SERAGAM', nama: 'Seragam Khas Madrasah', kategori: 'INSIDENTIL', nominal_default: 300000, keterangan: 'Seragam olahraga, batik & atribut' },
  ];
}

function recalculateTagihan(db: Database.Database, tagihanId: number) {
  const t = db.prepare('SELECT * FROM iuran_tagihan WHERE id = ?').get(tagihanId) as any;
  if (!t || t.status === 'BATAL') return;
  const paidRow = db
    .prepare(
      `SELECT COALESCE(SUM(d.jumlah_bayar), 0) as paid
       FROM iuran_pembayaran_detail d
       JOIN iuran_pembayaran p ON p.id = d.pembayaran_id
       WHERE d.tagihan_id = ? AND p.status = 'SAH'`
    )
    .get(tagihanId) as { paid: number };
  const terbayar = Math.max(0, Math.round(Number(paidRow?.paid || 0)));
  const nominalAkhir = Math.max(0, Math.round(Number(t.nominal_awal || 0) - Number(t.potongan || 0)));
  const sisa = Math.max(0, nominalAkhir - terbayar);
  let status = 'BELUM_BAYAR';
  if (nominalAkhir === 0) status = 'BEBAS';
  else if (sisa === 0 && terbayar >= nominalAkhir) status = 'LUNAS';
  else if (terbayar > 0) status = 'SEBAGIAN';
  db.prepare(
    `UPDATE iuran_tagihan
     SET nominal_akhir = ?, terbayar = ?, sisa = ?, status = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(nominalAkhir, terbayar, sisa, status, tagihanId);
}

function computeBestDiscount(
  nominalAwal: number,
  discounts: Array<{ nama_program: string; tipe_potongan: string; nilai_potongan: number; jenis_id: number | null }>
): { potongan: number; keterangan: string } {
  if (!discounts || discounts.length === 0 || nominalAwal <= 0) return { potongan: 0, keterangan: '' };
  let totalPotongan = 0;
  const labels: string[] = [];
  for (const d of discounts) {
    const val = Number(d.nilai_potongan || 0);
    if (val <= 0) continue;
    const pot = d.tipe_potongan === 'PERSEN' ? Math.round((nominalAwal * Math.min(100, val)) / 100) : Math.round(val);
    if (pot > 0) {
      totalPotongan += pot;
      labels.push(
        d.tipe_potongan === 'PERSEN'
          ? `${d.nama_program} (${Math.min(100, val)}%)`
          : `${d.nama_program} (${formatRp(pot)})`
      );
    }
  }
  const capped = Math.min(nominalAwal, totalPotongan);
  return { potongan: capped, keterangan: labels.join(' + ').slice(0, 220) };
}

async function generateKwitansiIuranPdf(db: Database.Database, pembayaranId: number): Promise<Buffer> {
  const pay = db
    .prepare(
      `SELECT p.*, s.nama as siswa_nama, s.nis, s.nisn, s.jenis_kelamin,
              j.kode as jenjang_kode, j.nama as jenjang_nama, j.nama_singkat,
              (SELECT k.nama_kelas FROM santri_kelas k WHERE k.id = s.kelas_id LIMIT 1) as nama_kelas
       FROM iuran_pembayaran p
       JOIN siswa s ON s.id = p.siswa_id
       JOIN jenjang j ON j.id = p.jenjang_id
       WHERE p.id = ?`
    )
    .get(pembayaranId) as any;
  if (!pay) throw new Error('Pembayaran tidak ditemukan.');

  const details = db
    .prepare(
      `SELECT d.jumlah_bayar, t.nomor_tagihan, t.nama_jenis_snapshot, t.periode_label,
              t.nominal_awal, t.potongan, t.nominal_akhir, t.sisa, t.status as tagihan_status,
              t.nama_kelas_snapshot
       FROM iuran_pembayaran_detail d
       JOIN iuran_tagihan t ON t.id = d.tagihan_id
       WHERE d.pembayaran_id = ?
       ORDER BY t.tahun_bulan ASC, t.bulan ASC, t.id ASC`
    )
    .all(pembayaranId) as any[];

  const profil = db
    .prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(pay.jenjang_id) as any;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', layout: 'landscape', margin: 28 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width;
    const left = 28;
    const right = pageW - 28;
    const contentW = right - left;

    // Optional uploaded Kop Surat
    let y = 24;
    const kopY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, right, y, 56);
    if (kopY) {
      y = kopY;
    } else {
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor('#1e293b')
        .text((profil?.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL BHAKTI SURUHAN LOR').toUpperCase(), left, y, {
          width: contentW,
          align: 'center',
        });
      y += 13;
      doc
        .font('Helvetica-Bold')
        .fontSize(13)
        .fillColor('#3B449B')
        .text((profil?.nama_madrasah || pay.jenjang_nama || 'LEMBAGA PENDIDIKAN').toUpperCase(), left, y, {
          width: contentW,
          align: 'center',
        });
      y += 15;
      const alamat = [profil?.alamat, profil?.desa, profil?.kecamatan, profil?.kabupaten].filter(Boolean).join(', ');
      if (alamat) {
        doc.font('Helvetica').fontSize(8).fillColor('#475569').text(alamat, left, y, { width: contentW, align: 'center' });
        y += 11;
      }
      doc.moveTo(left, y).lineTo(right, y).lineWidth(1.4).strokeColor('#3B449B').stroke();
      doc.moveTo(left, y + 2).lineTo(right, y + 2).lineWidth(0.5).strokeColor('#3B449B').stroke();
      y += 8;
    }

    // Watermark if BATAL
    if (pay.status === 'BATAL') {
      doc.save();
      doc.rotate(-22, { origin: [pageW / 2, doc.page.height / 2] });
      doc.font('Helvetica-Bold').fontSize(52).fillColor('#dc2626').fillOpacity(0.18).text('DIBATALKAN', 120, 175, {
        align: 'center',
      });
      doc.restore();
      doc.fillOpacity(1);
    }

    // Receipt title strip
    doc.rect(left, y, contentW, 20).fill('#EEF2FF');
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#1e293b')
      .text('BUKTI PEMBAYARAN IURAN SISWA (NON-BOS)', left + 8, y + 5, { width: contentW - 160 });
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#3B449B')
      .text(`No: ${pay.nomor_kwitansi}`, right - 180, y + 5, { width: 172, align: 'right' });
    y += 26;

    // Student & Payment Metadata
    const kelasLabel = details[0]?.nama_kelas_snapshot || pay.nama_kelas || '-';
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
    doc.text('Telah Terima Dari', left, y);
    doc.font('Helvetica-Bold').text(`: ${pay.nama_pembayar || pay.siswa_nama}`, left + 92, y);
    doc.font('Helvetica').text('Tanggal Bayar', right - 190, y);
    doc.font('Helvetica-Bold').text(`: ${formatTglIndo(pay.tanggal_bayar)}`, right - 115, y);
    y += 12;

    doc.font('Helvetica').text('Nama Siswa / NIS', left, y);
    doc.font('Helvetica-Bold').text(`: ${pay.siswa_nama} (${pay.nis || pay.nisn || '-'})`, left + 92, y);
    doc.font('Helvetica').text('Metode / Ref', right - 190, y);
    doc
      .font('Helvetica-Bold')
      .text(`: ${pay.metode_pembayaran}${pay.referensi_bank ? ` (${pay.referensi_bank})` : ''}`, right - 115, y);
    y += 12;

    doc.font('Helvetica').text('Kelas / Rombel', left, y);
    doc.font('Helvetica-Bold').text(`: ${kelasLabel}`, left + 92, y);
    doc.font('Helvetica').text('Tahun Ajaran', right - 190, y);
    doc.font('Helvetica-Bold').text(`: ${pay.tahun}/${Number(pay.tahun) + 1} (${pay.semester})`, right - 115, y);
    y += 16;

    // Items Table Header
    const colNo = left;
    const colUraian = left + 24;
    const colPeriode = left + 225;
    const colStatus = left + 335;
    const colSisa = left + 395;
    const colBayar = right - 88;

    doc.rect(left, y, contentW, 17).fill('#3B449B');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
    doc.text('No', colNo + 5, y + 5, { width: 18 });
    doc.text('Jenis Iuran', colUraian + 2, y + 5, { width: 198 });
    doc.text('Periode', colPeriode + 2, y + 5, { width: 105 });
    doc.text('Status', colStatus + 2, y + 5, { width: 58 });
    doc.text('Sisa', colSisa, y + 5, { width: 62, align: 'right' });
    doc.text('Dibayar', colBayar, y + 5, { width: 82, align: 'right' });
    y += 17;

    details.slice(0, 8).forEach((d, idx) => {
      const bg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';
      doc.rect(left, y, contentW, 16).fill(bg);
      doc.rect(left, y, contentW, 16).lineWidth(0.3).strokeColor('#cbd5e1').stroke();
      doc.font('Helvetica').fontSize(8).fillColor('#0f172a');
      doc.text(String(idx + 1), colNo + 5, y + 4, { width: 18 });
      doc.text(d.nama_jenis_snapshot, colUraian + 2, y + 4, { width: 196, ellipsis: true, lineBreak: false });
      doc.text(d.periode_label, colPeriode + 2, y + 4, { width: 105, ellipsis: true, lineBreak: false });
      doc.text(d.tagihan_status === 'LUNAS' ? 'LUNAS' : 'CICILAN', colStatus + 2, y + 4, { width: 58 });
      doc.text(formatRp(d.sisa), colSisa, y + 4, { width: 62, align: 'right' });
      doc.font('Helvetica-Bold').text(formatRp(d.jumlah_bayar), colBayar, y + 4, { width: 82, align: 'right' });
      y += 16;
    });
    if (details.length > 8) {
      doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#475569').text(`... dan ${details.length - 8} rincian lainnya`, left + 6, y + 3);
      y += 13;
    }

    // Total & Terbilang
    doc.rect(left, y, contentW, 20).fill('#f1f5f9').strokeColor('#94a3b8').lineWidth(0.5).stroke();
    doc
      .font('Helvetica-BoldOblique')
      .fontSize(8)
      .fillColor('#1e293b')
      .text(`Terbilang: # ${terbilang(pay.total_bayar)} #`, left + 8, y + 6, { width: contentW - 150, ellipsis: true });
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#15803D')
      .text(formatRp(pay.total_bayar), right - 140, y + 5, { width: 132, align: 'right' });
    y += 26;

    if (pay.keterangan) {
      doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(`Catatan: ${pay.keterangan}`, left, y);
      y += 12;
    }

    // Signatures
    const sigY = Math.max(y + 4, doc.page.height - 92);
    const kota = profil?.kabupaten || 'Tulungagung';
    doc.font('Helvetica').fontSize(8).fillColor('#334155');
    doc.text('Penyetor / Wali Murid,', left + 30, sigY, { width: 160, align: 'center' });
    doc.text(`${kota}, ${formatTglIndo(pay.tanggal_bayar)}`, right - 200, sigY - 10, { width: 175, align: 'center' });
    doc.text('Bendahara / Penerima,', right - 200, sigY, { width: 175, align: 'center' });

    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0f172a');
    doc.text(`( ${pay.nama_pembayar || pay.siswa_nama} )`, left + 20, sigY + 40, { width: 180, align: 'center' });
    doc.text(`( ${profil?.nama_bendahara || pay.kasir_nama || 'Bendahara'} )`, right - 210, sigY + 40, {
      width: 195,
      align: 'center',
    });

    doc
      .font('Helvetica-Oblique')
      .fontSize(6.8)
      .fillColor('#64748b')
      .text(
        'Dicetak dari SIM YAYASAN BHAKTI · Pembukuan Iuran Siswa Non-BOS (Terpisah dari Dana BOS/BOSP).',
        left,
        doc.page.height - 22,
        { width: contentW, align: 'center' }
      );

    doc.end();
  });
}

export function registerIuranRoutes(app: express.Express) {
  ensureIuranSchema(getDb());

  // ==================== 1. RINGKASAN & ANALITIK IURAN ====================
  app.get('/api/iuran/ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const today = new Date().toISOString().slice(0, 10);

    const agg = db
      .prepare(
        `SELECT
           COUNT(*) as total_tagihan_count,
           COALESCE(SUM(nominal_awal), 0) as total_bruto,
           COALESCE(SUM(potongan), 0) as total_potongan,
           COALESCE(SUM(nominal_akhir), 0) as total_tagihan,
           COALESCE(SUM(terbayar), 0) as total_terbayar,
           COALESCE(SUM(sisa), 0) as total_tunggakan,
           SUM(CASE WHEN status = 'LUNAS' THEN 1 ELSE 0 END) as count_lunas,
           SUM(CASE WHEN status = 'BEBAS' THEN 1 ELSE 0 END) as count_bebas,
           SUM(CASE WHEN status = 'SEBAGIAN' THEN 1 ELSE 0 END) as count_sebagian,
           SUM(CASE WHEN status = 'BELUM_BAYAR' THEN 1 ELSE 0 END) as count_belum,
           COUNT(DISTINCT CASE WHEN sisa > 0 THEN siswa_id END) as siswa_menunggak
         FROM iuran_tagihan
         WHERE jenjang_id = ? AND tahun = ? AND status != 'BATAL'`
      )
      .get(jenjangId, tahun) as any;

    const totalTagihan = Number(agg?.total_tagihan || 0);
    const totalTerbayar = Number(agg?.total_terbayar || 0);
    const kolektibilitasPersen = totalTagihan > 0 ? Math.round((totalTerbayar / totalTagihan) * 1000) / 10 : 0;

    // Aging of receivables
    const openRows = db
      .prepare(
        `SELECT sisa, jatuh_tempo FROM iuran_tagihan
         WHERE jenjang_id = ? AND tahun = ? AND status IN ('BELUM_BAYAR', 'SEBAGIAN') AND sisa > 0`
      )
      .all(jenjangId, tahun) as Array<{ sisa: number; jatuh_tempo: string }>;
    const aging = {
      belumJatuhTempo: { count: 0, amount: 0 },
      d1_30: { count: 0, amount: 0 },
      d31_60: { count: 0, amount: 0 },
      d61_90: { count: 0, amount: 0 },
      gt90: { count: 0, amount: 0 },
    };
    for (const r of openRows) {
      const amt = Number(r.sisa || 0);
      if (!r.jatuh_tempo || r.jatuh_tempo >= today) {
        aging.belumJatuhTempo.count++;
        aging.belumJatuhTempo.amount += amt;
      } else {
        const diff = daysBetweenIso(r.jatuh_tempo, today);
        if (diff <= 30) {
          aging.d1_30.count++;
          aging.d1_30.amount += amt;
        } else if (diff <= 60) {
          aging.d31_60.count++;
          aging.d31_60.amount += amt;
        } else if (diff <= 90) {
          aging.d61_90.count++;
          aging.d61_90.amount += amt;
        } else {
          aging.gt90.count++;
          aging.gt90.amount += amt;
        }
      }
    }

    // Monthly collection trend across TA (Juli..Juni)
    const bulanan = BULAN_URUT_TA.map((b) => {
      const tb = b >= 7 ? tahun : tahun + 1;
      const row = db
        .prepare(
          `SELECT
             COALESCE(SUM(nominal_akhir), 0) as ditagih,
             COALESCE(SUM(terbayar), 0) as terbayar,
             COALESCE(SUM(sisa), 0) as sisa
           FROM iuran_tagihan
           WHERE jenjang_id = ? AND tahun = ? AND bulan = ? AND status != 'BATAL'`
        )
        .get(jenjangId, tahun, b) as any;
      return {
        bulan: b,
        tahunBulan: tb,
        label: `${BULAN_NAMA[b].slice(0, 3)} ${String(tb).slice(2)}`,
        ditagih: Number(row?.ditagih || 0),
        terbayar: Number(row?.terbayar || 0),
        sisa: Number(row?.sisa || 0),
      };
    });

    // Breakdown by jenis iuran
    const perJenis = db
      .prepare(
        `SELECT j.id, j.kode, j.nama, j.kategori, j.nominal_default,
                COUNT(t.id) as jumlah_tagihan,
                COALESCE(SUM(CASE WHEN t.status != 'BATAL' THEN t.nominal_akhir ELSE 0 END), 0) as ditagih,
                COALESCE(SUM(CASE WHEN t.status != 'BATAL' THEN t.terbayar ELSE 0 END), 0) as terbayar,
                COALESCE(SUM(CASE WHEN t.status != 'BATAL' THEN t.sisa ELSE 0 END), 0) as sisa
         FROM iuran_jenis j
         LEFT JOIN iuran_tagihan t ON t.jenis_id = j.id
         WHERE j.jenjang_id = ? AND j.tahun = ?
         GROUP BY j.id
         ORDER BY j.aktif DESC, j.kategori ASC, j.nama ASC`
      )
      .all(jenjangId, tahun);

    // Cashbook balances (strictly separate from BOS!)
    const kasAgg = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN jenis = 'MASUK' THEN jumlah ELSE 0 END), 0) as total_masuk,
           COALESCE(SUM(CASE WHEN jenis = 'KELUAR' THEN jumlah ELSE 0 END), 0) as total_keluar,
           COALESCE(SUM(CASE WHEN metode = 'TUNAI' AND jenis = 'MASUK' THEN jumlah WHEN metode = 'TUNAI' AND jenis = 'KELUAR' THEN -jumlah ELSE 0 END), 0) as saldo_tunai,
           COALESCE(SUM(CASE WHEN metode != 'TUNAI' AND jenis = 'MASUK' THEN jumlah WHEN metode != 'TUNAI' AND jenis = 'KELUAR' THEN -jumlah ELSE 0 END), 0) as saldo_bank
         FROM iuran_kas
         WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH'`
      )
      .get(jenjangId, tahun) as any;

    const jumlahKeringanan = (
      db
        .prepare('SELECT COUNT(*) as c FROM iuran_keringanan WHERE jenjang_id = ? AND tahun = ? AND aktif = 1')
        .get(jenjangId, tahun) as { c: number }
    ).c;

    const recentPayments = db
      .prepare(
        `SELECT p.*, s.nama as siswa_nama, s.nis
         FROM iuran_pembayaran p
         JOIN siswa s ON s.id = p.siswa_id
         WHERE p.jenjang_id = ? AND p.tahun = ?
         ORDER BY p.tanggal_bayar DESC, p.id DESC
         LIMIT 8`
      )
      .all(jenjangId, tahun);

    res.json({
      jenjangId,
      tahun,
      semester,
      kpi: {
        totalTagihanCount: Number(agg?.total_tagihan_count || 0),
        totalBruto: Number(agg?.total_bruto || 0),
        totalPotongan: Number(agg?.total_potongan || 0),
        totalTagihan,
        totalTerbayar,
        totalTunggakan: Number(agg?.total_tunggakan || 0),
        kolektibilitasPersen,
        countLunas: Number(agg?.count_lunas || 0),
        countBebas: Number(agg?.count_bebas || 0),
        countSebagian: Number(agg?.count_sebagian || 0),
        countBelum: Number(agg?.count_belum || 0),
        siswaMenunggak: Number(agg?.siswa_menunggak || 0),
        jumlahKeringanan,
        kasMasuk: Number(kasAgg?.total_masuk || 0),
        kasKeluar: Number(kasAgg?.total_keluar || 0),
        saldoKasIuran: Number(kasAgg?.total_masuk || 0) - Number(kasAgg?.total_keluar || 0),
        saldoTunai: Number(kasAgg?.saldo_tunai || 0),
        saldoBank: Number(kasAgg?.saldo_bank || 0),
      },
      aging,
      bulanan,
      perJenis,
      recentPayments,
    });
  });

  app.get('/api/iuran/yayasan-ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);

    const allowedIds =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? (db.prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{ id: number }>).map((r) => r.id)
        : actor.allowed_jenjang_ids;
    if (allowedIds.length === 0) return res.json({ tahun, units: [], totals: {} });

    const ph = allowedIds.map(() => '?').join(', ');
    const jenjangRows = db
      .prepare(`SELECT id, kode, nama_singkat, nama FROM jenjang WHERE id IN (${ph}) ORDER BY id ASC`)
      .all(...allowedIds) as Array<{ id: number; kode: string; nama_singkat: string; nama: string }>;

    const units = jenjangRows.map((j) => {
      const a = db
        .prepare(
          `SELECT
             COALESCE(SUM(nominal_akhir), 0) as ditagih,
             COALESCE(SUM(potongan), 0) as potongan,
             COALESCE(SUM(terbayar), 0) as terbayar,
             COALESCE(SUM(sisa), 0) as tunggakan,
             COUNT(DISTINCT CASE WHEN sisa > 0 THEN siswa_id END) as siswa_menunggak
           FROM iuran_tagihan
           WHERE jenjang_id = ? AND tahun = ? AND status != 'BATAL'`
        )
        .get(j.id, tahun) as any;
      const k = db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN jenis = 'MASUK' THEN jumlah ELSE -jumlah END), 0) as saldo_kas
           FROM iuran_kas
           WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH'`
        )
        .get(j.id, tahun) as { saldo_kas: number };
      const ditagih = Number(a?.ditagih || 0);
      const terbayar = Number(a?.terbayar || 0);
      return {
        jenjang_id: j.id,
        kode: j.kode,
        nama_singkat: j.nama_singkat,
        ditagih,
        potongan: Number(a?.potongan || 0),
        terbayar,
        tunggakan: Number(a?.tunggakan || 0),
        siswa_menunggak: Number(a?.siswa_menunggak || 0),
        kolektibilitas: ditagih > 0 ? Math.round((terbayar / ditagih) * 1000) / 10 : 0,
        saldo_kas: Number(k?.saldo_kas || 0),
      };
    });

    const totals = units.reduce(
      (acc, u) => ({
        ditagih: acc.ditagih + u.ditagih,
        potongan: acc.potongan + u.potongan,
        terbayar: acc.terbayar + u.terbayar,
        tunggakan: acc.tunggakan + u.tunggakan,
        siswa_menunggak: acc.siswa_menunggak + u.siswa_menunggak,
        saldo_kas: acc.saldo_kas + u.saldo_kas,
      }),
      { ditagih: 0, potongan: 0, terbayar: 0, tunggakan: 0, siswa_menunggak: 0, saldo_kas: 0 }
    );

    res.json({
      tahun,
      units,
      totals: {
        ...totals,
        kolektibilitas: totals.ditagih > 0 ? Math.round((totals.terbayar / totals.ditagih) * 1000) / 10 : 0,
      },
    });
  });

  // ==================== 2. MASTER JENIS & TARIF IURAN ====================
  app.get('/api/iuran/jenis', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);

    const rows = db
      .prepare(
        `SELECT j.*,
                (SELECT COUNT(*) FROM iuran_tagihan t WHERE t.jenis_id = j.id AND t.status != 'BATAL') as tagihan_count,
                (SELECT COALESCE(SUM(t.terbayar), 0) FROM iuran_tagihan t WHERE t.jenis_id = j.id AND t.status != 'BATAL') as total_terbayar
         FROM iuran_jenis j
         WHERE j.jenjang_id = ? AND j.tahun = ?
         ORDER BY j.aktif DESC, j.kategori ASC, j.nama ASC`
      )
      .all(jenjangId, tahun);
    res.json(rows);
  });

  app.post('/api/iuran/jenis/apply-preset', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const presets = getPresetsByJenjangKode(jRow?.kode || '');

    let created = 0;
    let skipped = 0;
    db.transaction(() => {
      const check = db.prepare('SELECT id FROM iuran_jenis WHERE jenjang_id = ? AND tahun = ? AND kode = ?');
      const ins = db.prepare(
        `INSERT INTO iuran_jenis (jenjang_id, tahun, kode, nama, kategori, nominal_default, jatuh_tempo_hari, wajib, keterangan, aktif)
         VALUES (?, ?, ?, ?, ?, ?, 10, 1, ?, 1)`
      );
      for (const p of presets) {
        if (check.get(jenjangId, tahun, p.kode)) {
          skipped++;
          continue;
        }
        ins.run(jenjangId, tahun, p.kode, p.nama, p.kategori, p.nominal_default, p.keterangan);
        created++;
      }
    })();

    logAudit(db, actor.id, 'PRESET_IURAN', 'iuran_jenis', jenjangId, `Terapkan preset jenis iuran (${created} baru, ${skipped} ada) TA ${tahun}`, jenjangId);
    res.json({ ok: true, created, skipped });
  });

  app.post('/api/iuran/jenis', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const b = req.body || {};
    const nama = safeText(b.nama, 120);
    const kodeRaw = safeText(b.kode || nama, 30)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '_')
      .slice(0, 24);
    if (!nama || !kodeRaw) return res.status(400).json({ error: 'Nama dan kode jenis iuran wajib diisi.' });
    const kategori = ['BULANAN', 'SEMESTER', 'TAHUNAN', 'INSIDENTIL'].includes(String(b.kategori || '').toUpperCase())
      ? String(b.kategori).toUpperCase()
      : 'BULANAN';
    const nominal = safeAmount(b.nominal_default);
    const jatuhTempoHari = Math.max(1, Math.min(28, Math.floor(Number(b.jatuh_tempo_hari || 10))));

    try {
      const info = db
        .prepare(
          `INSERT INTO iuran_jenis (
             jenjang_id, tahun, kode, nama, kategori, nominal_default,
             tingkat_target, jatuh_tempo_hari, wajib, keterangan, aktif
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          jenjangId,
          tahun,
          kodeRaw,
          nama,
          kategori,
          nominal,
          safeText(b.tingkat_target, 60),
          jatuhTempoHari,
          b.wajib === 0 || b.wajib === false ? 0 : 1,
          safeText(b.keterangan, 250),
          b.aktif === 0 || b.aktif === false ? 0 : 1
        );
      logAudit(db, actor.id, 'TAMBAH_JENIS_IURAN', 'iuran_jenis', Number(info.lastInsertRowid), `${kodeRaw} - ${nama} (${formatRp(nominal)})`, jenjangId);
      res.json({ id: Number(info.lastInsertRowid) });
    } catch (e: any) {
      if (String(e?.message || '').includes('UNIQUE')) {
        return res.status(409).json({ error: `Kode jenis iuran "${kodeRaw}" sudah ada pada TA ${tahun}.` });
      }
      return res.status(400).json({ error: 'Gagal menyimpan jenis iuran.' });
    }
  });

  app.put('/api/iuran/jenis/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM iuran_jenis WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Jenis iuran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const b = req.body || {};
    const nama = safeText(b.nama ?? prev.nama, 120);
    if (!nama) return res.status(400).json({ error: 'Nama jenis iuran wajib diisi.' });
    const kategori = ['BULANAN', 'SEMESTER', 'TAHUNAN', 'INSIDENTIL'].includes(String(b.kategori || prev.kategori).toUpperCase())
      ? String(b.kategori || prev.kategori).toUpperCase()
      : prev.kategori;
    const nominal = safeAmount(b.nominal_default ?? prev.nominal_default);
    const jatuhTempoHari = Math.max(1, Math.min(28, Math.floor(Number(b.jatuh_tempo_hari ?? prev.jatuh_tempo_hari ?? 10))));

    try {
      db.prepare(
        `UPDATE iuran_jenis SET
           nama = ?, kategori = ?, nominal_default = ?, tingkat_target = ?,
           jatuh_tempo_hari = ?, wajib = ?, keterangan = ?, aktif = ?,
           updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        nama,
        kategori,
        nominal,
        safeText(b.tingkat_target ?? prev.tingkat_target, 60),
        jatuhTempoHari,
        b.wajib === 0 || b.wajib === false ? 0 : 1,
        safeText(b.keterangan ?? prev.keterangan, 250),
        b.aktif === 0 || b.aktif === false ? 0 : 1,
        id
      );
      logAudit(db, actor.id, 'UBAH_JENIS_IURAN', 'iuran_jenis', id, `Update ${nama} (${formatRp(nominal)})`, prev.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      if (String(e?.message || '').includes('UNIQUE')) {
        return res.status(400).json({ error: `Jenis iuran "${nama}" sudah terdaftar pada tahun ini.` });
      }
      return res.status(400).json({ error: e?.message || 'Gagal memperbarui jenis iuran.' });
    }
  });

  app.delete('/api/iuran/jenis/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, nama FROM iuran_jenis WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Jenis iuran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const used = (db.prepare('SELECT COUNT(*) as c FROM iuran_tagihan WHERE jenis_id = ?').get(id) as { c: number }).c;
    if (used > 0) {
      return res.status(409).json({
        error: `Jenis iuran "${prev.nama}" sudah digunakan oleh ${used} tagihan. Nonaktifkan saja agar arsip tetap aman.`,
      });
    }
    db.prepare('DELETE FROM iuran_jenis WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_JENIS_IURAN', 'iuran_jenis', id, `Hapus ${prev.nama}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 3. BEASISWA / KERINGANAN SISWA ====================
  app.get('/api/iuran/keringanan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);

    const rows = db
      .prepare(
        `SELECT kr.*, s.nama as siswa_nama, s.nis, s.nisn,
                (SELECT k.nama_kelas FROM santri_kelas k WHERE k.id = s.kelas_id LIMIT 1) as nama_kelas,
                COALESCE(j.nama, 'Semua Jenis Iuran') as nama_jenis
         FROM iuran_keringanan kr
         JOIN siswa s ON s.id = kr.siswa_id
         LEFT JOIN iuran_jenis j ON j.id = kr.jenis_id
         WHERE kr.jenjang_id = ? AND kr.tahun = ?
         ORDER BY kr.aktif DESC, s.nama ASC`
      )
      .all(jenjangId, tahun);
    res.json(rows);
  });

  app.post('/api/iuran/keringanan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.body?.tahun || getTahunFromReq(req));
    const b = req.body || {};

    const siswaId = Number(b.siswa_id);
    const siswa = db.prepare('SELECT id, jenjang_id, orang_id, nama FROM siswa WHERE id = ?').get(siswaId) as any;
    if (!siswa || siswa.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Siswa tidak ditemukan atau bukan milik lembaga aktif.' });
    }
    const jenisId = b.jenis_id ? Number(b.jenis_id) : null;
    if (jenisId) {
      const j = db.prepare('SELECT id, jenjang_id FROM iuran_jenis WHERE id = ?').get(jenisId) as any;
      if (!j || j.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Jenis iuran bukan milik lembaga aktif.' });
      }
    }
    const namaProgram = safeText(b.nama_program, 120);
    if (!namaProgram) return res.status(400).json({ error: 'Nama program beasiswa/keringanan wajib diisi.' });
    const tipe = String(b.tipe_potongan || '').toUpperCase() === 'NOMINAL' ? 'NOMINAL' : 'PERSEN';
    const rawNilai = Number(b.nilai_potongan || 0);
    if (!Number.isFinite(rawNilai) || rawNilai <= 0) {
      return res.status(400).json({ error: 'Nilai potongan harus lebih dari 0.' });
    }
    const nilai = tipe === 'PERSEN' ? Math.min(100, Math.round(rawNilai * 100) / 100) : safeAmount(rawNilai);

    const info = db
      .prepare(
        `INSERT INTO iuran_keringanan (
           jenjang_id, tahun, siswa_id, orang_id, jenis_id, nama_program, tipe_potongan, nilai_potongan, keterangan, aktif
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        jenjangId,
        tahun,
        siswaId,
        siswa.orang_id ?? null,
        jenisId,
        namaProgram,
        tipe,
        nilai,
        safeText(b.keterangan, 250)
      );
    logAudit(db, actor.id, 'TAMBAH_KERINGANAN', 'iuran_keringanan', Number(info.lastInsertRowid), `${siswa.nama}: ${namaProgram} (${tipe} ${nilai})`, jenjangId);
    res.json({ id: Number(info.lastInsertRowid) });
  });

  app.delete('/api/iuran/keringanan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT id, jenjang_id, nama_program FROM iuran_keringanan WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data keringanan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    db.prepare('DELETE FROM iuran_keringanan WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_KERINGANAN', 'iuran_keringanan', id, `Hapus keringanan ${prev.nama_program}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 4. GENERATOR TAGIHAN MASSAL & DAFTAR TAGIHAN ====================
  app.post('/api/iuran/tagihan/generate', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester: SemesterKode = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const jenisId = Number(b.jenis_id);
    const jenis = db.prepare('SELECT * FROM iuran_jenis WHERE id = ?').get(jenisId) as any;
    if (!jenis || jenis.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Jenis iuran tidak ditemukan atau bukan milik lembaga aktif.' });
    }

    const nominalAwal = b.nominal_override !== undefined && b.nominal_override !== '' && b.nominal_override !== null
      ? safeAmount(b.nominal_override)
      : safeAmount(jenis.nominal_default);

    const kelasIds = Array.isArray(b.kelas_ids)
      ? b.kelas_ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const siswaIdsExplicit = Array.isArray(b.siswa_ids)
      ? b.siswa_ids.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const applyKeringanan = b.terapkan_keringanan !== false;

    // Resolve target students strictly inside jenjangId & tahun
    let studentSql = `
      SELECT s.id, s.orang_id, s.kelas_id, s.nama, COALESCE(k.tingkat, '') as tingkat, COALESCE(k.nama_kelas, '') as nama_kelas
      FROM siswa s
      LEFT JOIN santri_kelas k ON k.id = s.kelas_id
      WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF'
    `;
    const sParams: any[] = [jenjangId, tahun];
    if (siswaIdsExplicit.length > 0) {
      studentSql += ` AND s.id IN (${siswaIdsExplicit.map(() => '?').join(', ')})`;
      sParams.push(...siswaIdsExplicit);
    } else if (kelasIds.length > 0) {
      studentSql += ` AND s.kelas_id IN (${kelasIds.map(() => '?').join(', ')})`;
      sParams.push(...kelasIds);
    } else if (jenis.tingkat_target && String(jenis.tingkat_target).trim()) {
      studentSql += ` AND LOWER(COALESCE(k.tingkat, '')) = LOWER(?)`;
      sParams.push(String(jenis.tingkat_target).trim());
    }
    const students = db.prepare(studentSql).all(...sParams) as Array<{
      id: number;
      orang_id: number | null;
      kelas_id: number | null;
      nama: string;
      tingkat: string;
      nama_kelas: string;
    }>;

    if (students.length === 0) {
      return res.status(400).json({ error: 'Tidak ada siswa aktif yang memenuhi kriteria target tagihan.' });
    }

    // Build periods
    type PeriodSpec = { key: string; label: string; bulan: number; tahunBulan: number; sem: SemesterKode; jatuhTempo: string };
    const periods: PeriodSpec[] = [];
    const dueDay = String(Math.max(1, Math.min(28, Number(jenis.jatuh_tempo_hari || 10)))).padStart(2, '0');

    if (jenis.kategori === 'BULANAN') {
      const months: number[] = Array.isArray(b.bulan_list)
        ? Array.from(new Set(b.bulan_list.map((m: any) => Number(m)).filter((m: number) => Number.isInteger(m) && m >= 1 && m <= 12)))
        : [];
      if (months.length === 0) {
        return res.status(400).json({ error: 'Pilih minimal satu bulan untuk iuran kategori BULANAN.' });
      }
      for (const m of months) {
        const tb = m >= 7 ? tahun : tahun + 1;
        const mm = String(m).padStart(2, '0');
        periods.push({
          key: `${tb}-${mm}`,
          label: `${BULAN_NAMA[m]} ${tb}`,
          bulan: m,
          tahunBulan: tb,
          sem: m >= 7 ? 'GANJIL' : 'GENAP',
          jatuhTempo: `${tb}-${mm}-${dueDay}`,
        });
      }
    } else if (jenis.kategori === 'SEMESTER') {
      const semLabel = semester === 'GENAP' ? 'Genap' : 'Ganjil';
      const defaultDue = safeText(b.jatuh_tempo, 20) || (semester === 'GENAP' ? `${tahun + 1}-02-${dueDay}` : `${tahun}-08-${dueDay}`);
      periods.push({
        key: `SMT-${tahun}-${semester}`,
        label: `Semester ${semLabel} ${tahun}/${tahun + 1}`,
        bulan: 0,
        tahunBulan: semester === 'GENAP' ? tahun + 1 : tahun,
        sem: semester,
        jatuhTempo: defaultDue,
      });
    } else if (jenis.kategori === 'TAHUNAN') {
      const defaultDue = safeText(b.jatuh_tempo, 20) || `${tahun}-08-${dueDay}`;
      periods.push({
        key: `TA-${tahun}`,
        label: `Tahun Ajaran ${tahun}/${tahun + 1}`,
        bulan: 0,
        tahunBulan: tahun,
        sem: semester,
        jatuhTempo: defaultDue,
      });
    } else {
      const labelCustom = safeText(b.periode_label, 80) || `${jenis.nama} ${tahun}`;
      const keyCustom = `INS-${tahun}-${labelCustom.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 28)}`;
      const defaultDue = safeText(b.jatuh_tempo, 20) || new Date().toISOString().slice(0, 10);
      periods.push({
        key: keyCustom,
        label: labelCustom,
        bulan: 0,
        tahunBulan: tahun,
        sem: semester,
        jatuhTempo: defaultDue,
      });
    }

    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const unitToken = safeFilenameToken(jRow?.kode || 'UNIT').toUpperCase();
    const prefix = `TAG-${unitToken}-${tahun}-`;

    const checkDup = db.prepare(
      'SELECT id FROM iuran_tagihan WHERE jenjang_id = ? AND siswa_id = ? AND jenis_id = ? AND periode_key = ?'
    );
    const getDiscounts = db.prepare(
      `SELECT nama_program, tipe_potongan, nilai_potongan, jenis_id
       FROM iuran_keringanan
       WHERE jenjang_id = ? AND tahun = ? AND siswa_id = ? AND aktif = 1
         AND (jenis_id IS NULL OR jenis_id = ?)`
    );
    const insTagihan = db.prepare(
      `INSERT INTO iuran_tagihan (
         jenjang_id, tahun, semester, siswa_id, orang_id, kelas_id, nama_kelas_snapshot,
         jenis_id, nama_jenis_snapshot, nomor_tagihan, periode_key, periode_label,
         bulan, tahun_bulan, jatuh_tempo, nominal_awal, potongan, keterangan_potongan,
         nominal_akhir, terbayar, sisa, status, catatan, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    );

    let created = 0;
    let skipped = 0;
    let totalNominalAkhir = 0;

    db.transaction(() => {
      // Seed sequence once inside transaction for speed
      const lastRow = db
        .prepare('SELECT nomor_tagihan as val FROM iuran_tagihan WHERE nomor_tagihan LIKE ? ORDER BY id DESC LIMIT 1')
        .get(`${prefix}%`) as { val?: string } | undefined;
      let seq = 1;
      if (lastRow?.val) {
        const m = lastRow.val.slice(prefix.length).match(/^\d+/);
        if (m) seq = Number(m[0]) + 1;
      }

      for (const s of students) {
        const discList = applyKeringanan ? (getDiscounts.all(jenjangId, tahun, s.id, jenisId) as any[]) : [];
        const { potongan, keterangan } = computeBestDiscount(nominalAwal, discList);
        const nominalAkhir = Math.max(0, nominalAwal - potongan);
        const status = nominalAkhir === 0 ? 'BEBAS' : 'BELUM_BAYAR';
        const kelasSnap = s.nama_kelas ? (s.tingkat ? `${s.tingkat} - ${s.nama_kelas}` : s.nama_kelas) : 'Tanpa Rombel';

        for (const p of periods) {
          if (checkDup.get(jenjangId, s.id, jenisId, p.key)) {
            skipped++;
            continue;
          }
          const nomor = `${prefix}${String(seq).padStart(5, '0')}`;
          seq++;
          insTagihan.run(
            jenjangId,
            tahun,
            p.sem,
            s.id,
            s.orang_id ?? null,
            s.kelas_id ?? null,
            kelasSnap,
            jenisId,
            jenis.nama,
            nomor,
            p.key,
            p.label,
            p.bulan,
            p.tahunBulan,
            p.jatuhTempo,
            nominalAwal,
            potongan,
            keterangan,
            nominalAkhir,
            nominalAkhir,
            status,
            safeText(b.catatan, 250),
            actor.id
          );
          created++;
          totalNominalAkhir += nominalAkhir;
        }
      }
    })();

    logAudit(
      db,
      actor.id,
      'GENERATE_TAGIHAN_IURAN',
      'iuran_tagihan',
      jenisId,
      `Generate ${created} tagihan ${jenis.nama} (${skipped} dilewati, total ${formatRp(totalNominalAkhir)})`,
      jenjangId
    );
    res.json({ ok: true, created, skipped, totalNominalAkhir, siswaCount: students.length, periodeCount: periods.length });
  });

  app.get('/api/iuran/tagihan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const kelasId = req.query.kelasId ? Number(req.query.kelasId) : null;
    const jenisId = req.query.jenisId ? Number(req.query.jenisId) : null;
    const siswaId = req.query.siswaId ? Number(req.query.siswaId) : null;
    const bulan = req.query.bulan ? Number(req.query.bulan) : null;
    const status = safeText(req.query.status, 30).toUpperCase();
    const q = safeText(req.query.q, 100).toLowerCase();
    const limit = Math.min(600, Math.max(20, Number(req.query.limit || 250)));

    let sql = `
      SELECT t.*, s.nama as siswa_nama, s.nis, s.nisn, s.jenis_kelamin, s.no_hp, s.no_hp_wali,
             j.kode as jenis_kode, j.kategori as jenis_kategori
      FROM iuran_tagihan t
      JOIN siswa s ON s.id = t.siswa_id
      JOIN iuran_jenis j ON j.id = t.jenis_id
      WHERE t.jenjang_id = ? AND t.tahun = ?
    `;
    const params: any[] = [jenjangId, tahun];

    if (kelasId && Number.isInteger(kelasId) && kelasId > 0) {
      sql += ' AND t.kelas_id = ?';
      params.push(kelasId);
    }
    if (jenisId && Number.isInteger(jenisId) && jenisId > 0) {
      sql += ' AND t.jenis_id = ?';
      params.push(jenisId);
    }
    if (siswaId && Number.isInteger(siswaId) && siswaId > 0) {
      sql += ' AND t.siswa_id = ?';
      params.push(siswaId);
    }
    if (bulan && Number.isInteger(bulan) && bulan >= 1 && bulan <= 12) {
      sql += ' AND t.bulan = ?';
      params.push(bulan);
    }
    if (status === 'TUNGGAKAN') {
      sql += " AND t.status IN ('BELUM_BAYAR', 'SEBAGIAN') AND t.sisa > 0";
    } else if (status && status !== 'SEMUA') {
      sql += ' AND t.status = ?';
      params.push(status);
    } else if (!status) {
      sql += " AND t.status != 'BATAL'";
    }

    sql += ' ORDER BY t.nama_kelas_snapshot ASC, s.nama ASC, t.tahun_bulan ASC, t.bulan ASC, t.id DESC';
    let rows = db.prepare(sql).all(...params) as any[];
    if (q) {
      rows = rows.filter((r) =>
        [r.siswa_nama, r.nis, r.nisn, r.nomor_tagihan, r.nama_jenis_snapshot, r.periode_label, r.nama_kelas_snapshot].some(
          (v) => String(v || '').toLowerCase().includes(q)
        )
      );
    }
    const totalRows = rows.length;
    const totals = rows.reduce(
      (acc, r) => {
        if (r.status === 'BATAL') return acc;
        return {
          nominal_akhir: acc.nominal_akhir + Number(r.nominal_akhir || 0),
          potongan: acc.potongan + Number(r.potongan || 0),
          terbayar: acc.terbayar + Number(r.terbayar || 0),
          sisa: acc.sisa + Number(r.sisa || 0),
        };
      },
      { nominal_akhir: 0, potongan: 0, terbayar: 0, sisa: 0 }
    );
    res.json({ rows: rows.slice(0, limit), totalRows, totals });
  });

  app.put('/api/iuran/tagihan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM iuran_tagihan WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (prev.status === 'BATAL') return res.status(400).json({ error: 'Tagihan yang dibatalkan tidak dapat diubah.' });

    const b = req.body || {};
    const nominalAwal = b.nominal_awal !== undefined ? safeAmount(b.nominal_awal) : safeAmount(prev.nominal_awal);
    const potongan = Math.min(nominalAwal, b.potongan !== undefined ? safeAmount(b.potongan) : safeAmount(prev.potongan));
    const nominalAkhir = nominalAwal - potongan;
    if (nominalAkhir < Number(prev.terbayar || 0)) {
      return res.status(400).json({
        error: `Nominal akhir (${formatRp(nominalAkhir)}) tidak boleh lebih kecil dari jumlah yang sudah dibayar (${formatRp(prev.terbayar)}).`,
      });
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE iuran_tagihan
         SET nominal_awal = ?, potongan = ?, keterangan_potongan = ?, jatuh_tempo = ?, catatan = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        nominalAwal,
        potongan,
        safeText(b.keterangan_potongan ?? prev.keterangan_potongan, 220),
        safeText(b.jatuh_tempo ?? prev.jatuh_tempo, 20),
        safeText(b.catatan ?? prev.catatan, 250),
        id
      );
      recalculateTagihan(db, id);
    })();
    logAudit(db, actor.id, 'UBAH_TAGIHAN_IURAN', 'iuran_tagihan', id, `Ubah ${prev.nomor_tagihan}: akhir=${formatRp(nominalAkhir)}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/iuran/tagihan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM iuran_tagihan WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Tagihan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (Number(prev.terbayar || 0) > 0) {
      return res.status(409).json({
        error: 'Tagihan sudah memiliki pembayaran. Batalkan kwitansi pembayaran terkait terlebih dahulu.',
      });
    }
    const hasAnyDetail = (db.prepare('SELECT COUNT(*) as c FROM iuran_pembayaran_detail WHERE tagihan_id = ?').get(id) as { c: number }).c;
    if (hasAnyDetail > 0) {
      db.prepare("UPDATE iuran_tagihan SET status = 'BATAL', sisa = 0, updated_at = datetime('now', 'localtime') WHERE id = ?").run(id);
    } else {
      db.prepare('DELETE FROM iuran_tagihan WHERE id = ?').run(id);
    }
    logAudit(db, actor.id, 'HAPUS_TAGIHAN_IURAN', 'iuran_tagihan', id, `Hapus/batal tagihan ${prev.nomor_tagihan}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 5. PEMBAYARAN, KWITANSI PDF & BATAL BAYAR ====================
  app.get('/api/iuran/pembayaran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const q = safeText(req.query.q, 100).toLowerCase();
    const status = safeText(req.query.status, 20).toUpperCase();
    const limit = Math.min(300, Math.max(20, Number(req.query.limit || 150)));

    let sql = `
      SELECT p.*, s.nama as siswa_nama, s.nis, s.nisn,
             (SELECT k.nama_kelas FROM santri_kelas k WHERE k.id = s.kelas_id LIMIT 1) as nama_kelas,
             (SELECT COUNT(*) FROM iuran_pembayaran_detail d WHERE d.pembayaran_id = p.id) as item_count,
             (SELECT GROUP_CONCAT(t.nama_jenis_snapshot || ' (' || t.periode_label || ')', '; ')
              FROM iuran_pembayaran_detail d JOIN iuran_tagihan t ON t.id = d.tagihan_id
              WHERE d.pembayaran_id = p.id) as ringkasan_item
      FROM iuran_pembayaran p
      JOIN siswa s ON s.id = p.siswa_id
      WHERE p.jenjang_id = ? AND p.tahun = ?
    `;
    const params: any[] = [jenjangId, tahun];
    if (status === 'SAH' || status === 'BATAL') {
      sql += ' AND p.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY p.tanggal_bayar DESC, p.id DESC LIMIT ?';
    params.push(limit);

    let rows = db.prepare(sql).all(...params) as any[];
    if (q) {
      rows = rows.filter((r) =>
        [r.nomor_kwitansi, r.siswa_nama, r.nis, r.nisn, r.nama_pembayar, r.ringkasan_item].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      );
    }
    res.json(rows);
  });

  app.post('/api/iuran/pembayaran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};

    const siswaId = Number(b.siswa_id);
    const siswa = db.prepare('SELECT id, jenjang_id, orang_id, tahun, nama FROM siswa WHERE id = ?').get(siswaId) as any;
    if (!siswa || siswa.jenjang_id !== jenjangId) {
      return res.status(403).json({ error: 'Siswa tidak ditemukan atau bukan milik lembaga aktif.' });
    }
    const tahun = Number(b.tahun || siswa.tahun || getTahunFromReq(req));
    const semester: SemesterKode = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const tanggalBayar = safeText(b.tanggal_bayar, 20) || new Date().toISOString().slice(0, 10);
    const metode = ['TUNAI', 'TRANSFER', 'QRIS'].includes(String(b.metode_pembayaran || '').toUpperCase())
      ? String(b.metode_pembayaran).toUpperCase()
      : 'TUNAI';
    const items = Array.isArray(b.items) ? b.items : [];
    if (items.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal satu tagihan yang akan dibayar.' });
    }

    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const unitToken = safeFilenameToken(jRow?.kode || 'UNIT').toUpperCase();

    let createdId = 0;
    let nomorKwitansi = '';
    let totalBayar = 0;

    try {
      db.transaction(() => {
        const validated: Array<{ tagihan: any; jumlah: number }> = [];
        const seen = new Set<number>();

        for (const it of items) {
          const tid = Number(it?.tagihan_id);
          const amt = safeAmount(it?.jumlah_bayar);
          if (!Number.isInteger(tid) || tid <= 0 || amt <= 0) {
            throw new Error('Nominal pembayaran tiap tagihan harus lebih dari Rp 0.');
          }
          if (seen.has(tid)) throw new Error('Terdapat tagihan ganda dalam satu transaksi pembayaran.');
          seen.add(tid);

          const t = db.prepare('SELECT * FROM iuran_tagihan WHERE id = ?').get(tid) as any;
          if (!t || t.jenjang_id !== jenjangId || t.siswa_id !== siswaId) {
            throw new Error(`Tagihan ID ${tid} bukan milik siswa atau lembaga aktif.`);
          }
          if (t.status === 'BATAL' || t.status === 'LUNAS' || t.status === 'BEBAS') {
            throw new Error(`Tagihan ${t.nama_jenis_snapshot} (${t.periode_label}) sudah berstatus ${t.status}.`);
          }
          const sisaServer = Math.max(0, Math.round(Number(t.nominal_akhir || 0) - Number(t.terbayar || 0)));
          if (amt > sisaServer) {
            throw new Error(
              `Pembayaran ${t.nama_jenis_snapshot} (${t.periode_label}) melebihi sisa tagihan (${formatRp(sisaServer)}).`
            );
          }
          validated.push({ tagihan: t, jumlah: amt });
          totalBayar += amt;
        }

        nomorKwitansi = nextSequentialCode(db, 'iuran_pembayaran', 'nomor_kwitansi', `KWI-IUR-${unitToken}-${tahun}-`, 4);
        const info = db
          .prepare(
            `INSERT INTO iuran_pembayaran (
               jenjang_id, tahun, semester, siswa_id, orang_id, nomor_kwitansi,
               tanggal_bayar, metode_pembayaran, referensi_bank, nama_pembayar,
               total_bayar, keterangan, status, kasir_id, kasir_nama
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SAH', ?, ?)`
          )
          .run(
            jenjangId,
            tahun,
            semester,
            siswaId,
            siswa.orang_id ?? null,
            nomorKwitansi,
            tanggalBayar,
            metode,
            safeText(b.referensi_bank, 80),
            safeText(b.nama_pembayar, 120) || siswa.nama,
            totalBayar,
            safeText(b.keterangan, 250),
            actor.id,
            actor.nama
          );
        createdId = Number(info.lastInsertRowid);

        const insDetail = db.prepare(
          'INSERT INTO iuran_pembayaran_detail (jenjang_id, pembayaran_id, tagihan_id, jumlah_bayar) VALUES (?, ?, ?, ?)'
        );
        const labelParts: string[] = [];
        for (const v of validated) {
          insDetail.run(jenjangId, createdId, v.tagihan.id, v.jumlah);
          recalculateTagihan(db, v.tagihan.id);
          labelParts.push(`${v.tagihan.nama_jenis_snapshot} (${v.tagihan.periode_label})`);
        }

        // Automatically post to separate Non-BOS Student Fee Cashbook (iuran_kas)
        const nomorBuktiKas = nextSequentialCode(db, 'iuran_kas', 'nomor_bukti', `KAS-IUR-${unitToken}-${tahun}-`, 4);
        db.prepare(
          `INSERT INTO iuran_kas (
             jenjang_id, tahun, semester, tanggal, nomor_bukti, jenis, metode,
             kategori, uraian, jumlah, pembayaran_id, status, actor_id, actor_nama
           ) VALUES (?, ?, ?, ?, ?, 'MASUK', ?, 'Penerimaan Iuran Siswa', ?, ?, ?, 'SAH', ?, ?)`
        ).run(
          jenjangId,
          tahun,
          semester,
          tanggalBayar,
          nomorBuktiKas,
          metode,
          `${nomorKwitansi} — ${siswa.nama}: ${labelParts.join(', ')}`.slice(0, 240),
          totalBayar,
          createdId,
          actor.id,
          actor.nama
        );
      })();
    } catch (e: any) {
      return res.status(400).json({ error: e?.message || 'Gagal mencatat pembayaran iuran.' });
    }

    logAudit(
      db,
      actor.id,
      'BAYAR_IURAN_SISWA',
      'iuran_pembayaran',
      createdId,
      `${nomorKwitansi} · ${siswa.nama} · ${formatRp(totalBayar)} (${metode})`,
      jenjangId
    );
    res.json({ ok: true, id: createdId, nomor_kwitansi: nomorKwitansi, total_bayar: totalBayar });
  });

  app.post('/api/iuran/pembayaran/:id/batal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const pay = db.prepare('SELECT * FROM iuran_pembayaran WHERE id = ?').get(id) as any;
    if (!pay) return res.status(404).json({ error: 'Kwitansi pembayaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, pay.jenjang_id, res)) return;
    if (pay.status === 'BATAL') return res.status(400).json({ error: 'Pembayaran ini sudah dibatalkan sebelumnya.' });

    const alasan = safeText(req.body?.alasan, 250) || 'Dibatalkan oleh bendahara/admin';
    db.transaction(() => {
      db.prepare(
        `UPDATE iuran_pembayaran
         SET status = 'BATAL', alasan_batal = ?, dibatalkan_oleh = ?, dibatalkan_pada = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(alasan, actor.id, id);
      db.prepare("UPDATE iuran_kas SET status = 'BATAL' WHERE pembayaran_id = ?").run(id);
      const dets = db
        .prepare('SELECT tagihan_id FROM iuran_pembayaran_detail WHERE pembayaran_id = ?')
        .all(id) as Array<{ tagihan_id: number }>;
      for (const d of dets) {
        recalculateTagihan(db, d.tagihan_id);
      }
    })();

    logAudit(db, actor.id, 'BATAL_BAYAR_IURAN', 'iuran_pembayaran', id, `Batal ${pay.nomor_kwitansi}: ${alasan}`, pay.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/iuran/pembayaran/:id/kwitansi-pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const pay = db.prepare('SELECT id, jenjang_id, nomor_kwitansi FROM iuran_pembayaran WHERE id = ?').get(id) as any;
    if (!pay) return res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, pay.jenjang_id, res)) return;

    try {
      const buf = await generateKwitansiIuranPdf(db, id);
      const fname = `Kwitansi_${safeFilenameToken(pay.nomor_kwitansi)}.pdf`;
      const disp = String(req.query.download || '') === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${disp}; filename="${fname}"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat PDF kwitansi.' });
    }
  });

  // ==================== 6. KARTU SPP 12 BULAN & REKAP TUNGGAKAN ====================
  app.get('/api/iuran/kartu-spp', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const kelasId = req.query.kelasId ? Number(req.query.kelasId) : null;
    let jenisId = req.query.jenisId ? Number(req.query.jenisId) : null;
    const q = safeText(req.query.q, 80).toLowerCase();

    const jenisBulanan = db
      .prepare(
        `SELECT id, kode, nama, nominal_default FROM iuran_jenis
         WHERE jenjang_id = ? AND tahun = ? AND kategori = 'BULANAN' AND aktif = 1
         ORDER BY id ASC`
      )
      .all(jenjangId, tahun) as Array<{ id: number; kode: string; nama: string; nominal_default: number }>;

    if (!jenisId && jenisBulanan.length > 0) jenisId = jenisBulanan[0].id;

    let sSql = `
      SELECT s.id, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.kelas_id,
             COALESCE(k.tingkat, '') as tingkat, COALESCE(k.nama_kelas, 'Tanpa Rombel') as nama_kelas
      FROM siswa s
      LEFT JOIN santri_kelas k ON k.id = s.kelas_id
      WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF'
    `;
    const sParams: any[] = [jenjangId, tahun];
    if (kelasId && Number.isInteger(kelasId) && kelasId > 0) {
      sSql += ' AND s.kelas_id = ?';
      sParams.push(kelasId);
    }
    sSql += ' ORDER BY COALESCE(k.tingkat_urutan, 99) ASC, k.nama_kelas ASC, s.nama ASC';
    let students = db.prepare(sSql).all(...sParams) as any[];
    if (q) {
      students = students.filter((s) =>
        [s.nama, s.nis, s.nisn, s.nama_kelas].some((v) => String(v || '').toLowerCase().includes(q))
      );
    }

    const billMap = new Map<string, any>();
    if (jenisId) {
      const bills = db
        .prepare(
          `SELECT id, siswa_id, bulan, nominal_akhir, terbayar, sisa, status
           FROM iuran_tagihan
           WHERE jenjang_id = ? AND tahun = ? AND jenis_id = ? AND bulan BETWEEN 1 AND 12 AND status != 'BATAL'`
        )
        .all(jenjangId, tahun, jenisId) as any[];
      for (const b of bills) {
        billMap.set(`${b.siswa_id}_${b.bulan}`, b);
      }
    }

    const matrix = students.slice(0, 200).map((s) => {
      const cells: Record<number, { id: number; status: string; sisa: number; terbayar: number; nominal: number } | null> = {};
      let totalSisa = 0;
      let totalTerbayar = 0;
      for (const m of BULAN_URUT_TA) {
        const b = billMap.get(`${s.id}_${m}`);
        if (b) {
          cells[m] = {
            id: b.id,
            status: b.status,
            sisa: Number(b.sisa || 0),
            terbayar: Number(b.terbayar || 0),
            nominal: Number(b.nominal_akhir || 0),
          };
          totalSisa += Number(b.sisa || 0);
          totalTerbayar += Number(b.terbayar || 0);
        } else {
          cells[m] = null;
        }
      }
      return { ...s, cells, totalSisa, totalTerbayar };
    });

    res.json({
      tahun,
      selectedJenisId: jenisId,
      jenisBulanan,
      months: BULAN_URUT_TA.map((m) => ({
        bulan: m,
        short: BULAN_NAMA[m].slice(0, 3),
        label: `${BULAN_NAMA[m]} ${m >= 7 ? tahun : tahun + 1}`,
      })),
      rows: matrix,
      totalStudents: students.length,
    });
  });

  app.get('/api/iuran/tunggakan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const kelasId = req.query.kelasId ? Number(req.query.kelasId) : null;
    const q = safeText(req.query.q, 80).toLowerCase();
    const today = new Date().toISOString().slice(0, 10);

    let sql = `
      SELECT s.id as siswa_id, s.nis, s.nisn, s.nama, s.jenis_kelamin, s.no_hp, s.no_hp_wali,
             s.nama_ayah, s.nama_ibu,
             COALESCE(MAX(t.nama_kelas_snapshot), 'Tanpa Rombel') as nama_kelas,
             COUNT(t.id) as jumlah_tagihan,
             COALESCE(SUM(t.nominal_akhir), 0) as total_tagihan,
             COALESCE(SUM(t.terbayar), 0) as total_terbayar,
             COALESCE(SUM(t.sisa), 0) as total_tunggakan,
             MIN(NULLIF(t.jatuh_tempo, '')) as jatuh_tempo_terlama,
             GROUP_CONCAT(t.nama_jenis_snapshot || ' ' || t.periode_label, ', ') as rincian
      FROM iuran_tagihan t
      JOIN siswa s ON s.id = t.siswa_id
      WHERE t.jenjang_id = ? AND t.tahun = ? AND t.status IN ('BELUM_BAYAR', 'SEBAGIAN') AND t.sisa > 0
    `;
    const params: any[] = [jenjangId, tahun];
    if (kelasId && Number.isInteger(kelasId) && kelasId > 0) {
      sql += ' AND t.kelas_id = ?';
      params.push(kelasId);
    }
    sql += ' GROUP BY s.id ORDER BY total_tunggakan DESC, s.nama ASC';

    let rows = (db.prepare(sql).all(...params) as any[]).map((r) => ({
      ...r,
      hari_terlambat:
        r.jatuh_tempo_terlama && r.jatuh_tempo_terlama < today ? daysBetweenIso(r.jatuh_tempo_terlama, today) : 0,
    }));
    if (q) {
      rows = rows.filter((r) =>
        [r.nama, r.nis, r.nisn, r.nama_kelas, r.rincian].some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    res.json({ rows, totalTunggakan: rows.reduce((a, b) => a + Number(b.total_tunggakan || 0), 0) });
  });

  // ==================== 7. BUKU KAS IURAN (TERPISAH DARI BOS!) ====================
  app.get('/api/iuran/kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);

    const raw = db
      .prepare(
        `SELECT * FROM iuran_kas
         WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH'
         ORDER BY tanggal ASC, id ASC`
      )
      .all(jenjangId, tahun) as any[];

    let saldo = 0;
    let totalMasuk = 0;
    let totalKeluar = 0;
    let saldoTunai = 0;
    let saldoBank = 0;

    const rows = raw.map((r) => {
      const amt = Number(r.jumlah || 0);
      if (r.jenis === 'MASUK') {
        saldo += amt;
        totalMasuk += amt;
        if (r.metode === 'TUNAI') saldoTunai += amt;
        else saldoBank += amt;
      } else {
        saldo -= amt;
        totalKeluar += amt;
        if (r.metode === 'TUNAI') saldoTunai -= amt;
        else saldoBank -= amt;
      }
      return { ...r, saldo_berjalan: saldo };
    });

    res.json({
      rows: rows.reverse(), // newest first for display, with accurate running balances
      summary: { totalMasuk, totalKeluar, saldoAkhir: saldo, saldoTunai, saldoBank },
    });
  });

  app.post('/api/iuran/kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    const tahun = Number(b.tahun || getTahunFromReq(req));
    const semester: SemesterKode = normalizeSemester(b.semester, getSemesterFromReq(req, db, tahun));
    const jenis = String(b.jenis || '').toUpperCase() === 'MASUK' ? 'MASUK' : 'KELUAR';
    const metode = ['TUNAI', 'TRANSFER', 'QRIS'].includes(String(b.metode || '').toUpperCase())
      ? String(b.metode).toUpperCase()
      : 'TUNAI';
    const tanggal = safeText(b.tanggal, 20) || new Date().toISOString().slice(0, 10);
    const kategori = safeText(b.kategori, 80) || (jenis === 'MASUK' ? 'Pemasukan Non-BOS Lainnya' : 'Operasional Non-BOS');
    const uraian = safeText(b.uraian, 250);
    const jumlah = safeAmount(b.jumlah);
    if (!uraian || jumlah <= 0) {
      return res.status(400).json({ error: 'Uraian transaksi dan jumlah (> Rp 0) wajib diisi.' });
    }

    const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
    const unitToken = safeFilenameToken(jRow?.kode || 'UNIT').toUpperCase();
    const nomorBukti = nextSequentialCode(
      db,
      'iuran_kas',
      'nomor_bukti',
      `KAS-${jenis === 'MASUK' ? 'M' : 'K'}-${unitToken}-${tahun}-`,
      4
    );

    const info = db
      .prepare(
        `INSERT INTO iuran_kas (
           jenjang_id, tahun, semester, tanggal, nomor_bukti, jenis, metode,
           kategori, uraian, jumlah, status, actor_id, actor_nama
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SAH', ?, ?)`
      )
      .run(jenjangId, tahun, semester, tanggal, nomorBukti, jenis, metode, kategori, uraian, jumlah, actor.id, actor.nama);

    logAudit(db, actor.id, 'KAS_IURAN_MANUAL', 'iuran_kas', Number(info.lastInsertRowid), `${nomorBukti} ${jenis} ${formatRp(jumlah)} - ${uraian}`, jenjangId);
    res.json({ id: Number(info.lastInsertRowid), nomor_bukti: nomorBukti });
  });

  app.delete('/api/iuran/kas/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, WRITE_IURAN_ROLES, res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM iuran_kas WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Catatan kas iuran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    if (prev.pembayaran_id) {
      return res.status(409).json({
        error: 'Baris kas ini otomatis dari pembayaran iuran siswa. Batalkan melalui menu Riwayat Pembayaran / Kwitansi.',
      });
    }
    db.prepare("UPDATE iuran_kas SET status = 'BATAL' WHERE id = ?").run(id);
    logAudit(db, actor.id, 'BATAL_KAS_IURAN', 'iuran_kas', id, `Batalkan ${prev.nomor_bukti}`, prev.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== 8. EXPORT EXCEL KEUANGAN IURAN ====================
  app.get('/api/iuran/export-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jRow = db.prepare('SELECT kode, nama_singkat, nama FROM jenjang WHERE id = ?').get(jenjangId) as any;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SIM YAYASAN BHAKTI';

    // Sheet 1: Daftar Tagihan
    const wsTag = wb.addWorksheet('Tagihan Siswa');
    wsTag.addRow([`DAFTAR TAGIHAN IURAN SISWA (NON-BOS) — ${jRow?.nama || 'UNIT'} TA ${tahun}/${tahun + 1}`]);
    wsTag.addRow([]);
    const h1 = wsTag.addRow([
      'No', 'No. Tagihan', 'NIS', 'Nama Siswa', 'Rombel', 'Jenis Iuran', 'Periode',
      'Jatuh Tempo', 'Nominal Awal', 'Potongan', 'Nominal Akhir', 'Terbayar', 'Sisa', 'Status',
    ]);
    h1.font = { bold: true };
    const tRows = db
      .prepare(
        `SELECT t.*, s.nama as siswa_nama, s.nis
         FROM iuran_tagihan t JOIN siswa s ON s.id = t.siswa_id
         WHERE t.jenjang_id = ? AND t.tahun = ? AND t.status != 'BATAL'
         ORDER BY t.nama_kelas_snapshot ASC, s.nama ASC, t.tahun_bulan ASC, t.bulan ASC`
      )
      .all(jenjangId, tahun) as any[];
    tRows.forEach((r, i) => {
      wsTag.addRow([
        i + 1,
        sanitizeExcelCell(r.nomor_tagihan),
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.siswa_nama),
        sanitizeExcelCell(r.nama_kelas_snapshot),
        sanitizeExcelCell(r.nama_jenis_snapshot),
        sanitizeExcelCell(r.periode_label),
        sanitizeExcelCell(r.jatuh_tempo || ''),
        Number(r.nominal_awal || 0),
        Number(r.potongan || 0),
        Number(r.nominal_akhir || 0),
        Number(r.terbayar || 0),
        Number(r.sisa || 0),
        sanitizeExcelCell(r.status),
      ]);
    });

    // Sheet 2: Riwayat Pembayaran
    const wsPay = wb.addWorksheet('Pembayaran & Kwitansi');
    wsPay.addRow([`RIWAYAT PEMBAYARAN IURAN SISWA — ${jRow?.nama_singkat || 'UNIT'} TA ${tahun}/${tahun + 1}`]);
    wsPay.addRow([]);
    const h2 = wsPay.addRow([
      'No', 'No. Kwitansi', 'Tanggal', 'NIS', 'Nama Siswa', 'Penyetor', 'Metode', 'Ref Bank', 'Total Bayar', 'Status', 'Kasir',
    ]);
    h2.font = { bold: true };
    const pRows = db
      .prepare(
        `SELECT p.*, s.nama as siswa_nama, s.nis
         FROM iuran_pembayaran p JOIN siswa s ON s.id = p.siswa_id
         WHERE p.jenjang_id = ? AND p.tahun = ?
         ORDER BY p.tanggal_bayar DESC, p.id DESC`
      )
      .all(jenjangId, tahun) as any[];
    pRows.forEach((r, i) => {
      wsPay.addRow([
        i + 1,
        sanitizeExcelCell(r.nomor_kwitansi),
        sanitizeExcelCell(r.tanggal_bayar),
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.siswa_nama),
        sanitizeExcelCell(r.nama_pembayar || ''),
        sanitizeExcelCell(r.metode_pembayaran),
        sanitizeExcelCell(r.referensi_bank || ''),
        Number(r.total_bayar || 0),
        sanitizeExcelCell(r.status),
        sanitizeExcelCell(r.kasir_nama || ''),
      ]);
    });

    // Sheet 3: Rekap Tunggakan per Siswa
    const wsTgk = wb.addWorksheet('Rekap Tunggakan');
    wsTgk.addRow([`REKAP TUNGGAKAN SISWA — ${jRow?.nama_singkat || 'UNIT'} TA ${tahun}/${tahun + 1}`]);
    wsTgk.addRow([]);
    const h3 = wsTgk.addRow([
      'No', 'NIS', 'Nama Siswa', 'Rombel', 'No. HP Wali', 'Jml Item', 'Total Tagihan', 'Terbayar', 'Total Tunggakan', 'Rincian',
    ]);
    h3.font = { bold: true };
    const gRows = db
      .prepare(
        `SELECT s.nis, s.nama, s.no_hp_wali, COALESCE(MAX(t.nama_kelas_snapshot), '-') as nama_kelas,
                COUNT(t.id) as jml, SUM(t.nominal_akhir) as tag, SUM(t.terbayar) as byr, SUM(t.sisa) as sisa,
                GROUP_CONCAT(t.nama_jenis_snapshot || ' ' || t.periode_label, ', ') as rincian
         FROM iuran_tagihan t JOIN siswa s ON s.id = t.siswa_id
         WHERE t.jenjang_id = ? AND t.tahun = ? AND t.status IN ('BELUM_BAYAR', 'SEBAGIAN') AND t.sisa > 0
         GROUP BY s.id ORDER BY sisa DESC, s.nama ASC`
      )
      .all(jenjangId, tahun) as any[];
    gRows.forEach((r, i) => {
      wsTgk.addRow([
        i + 1,
        sanitizeExcelCell(r.nis || ''),
        sanitizeExcelCell(r.nama),
        sanitizeExcelCell(r.nama_kelas),
        sanitizeExcelCell(r.no_hp_wali || ''),
        Number(r.jml || 0),
        Number(r.tag || 0),
        Number(r.byr || 0),
        Number(r.sisa || 0),
        sanitizeExcelCell(r.rincian || ''),
      ]);
    });

    // Sheet 4: Buku Kas Iuran (Non-BOS)
    const wsKas = wb.addWorksheet('Buku Kas Iuran (Non-BOS)');
    wsKas.addRow([`BUKU KAS IURAN / KOMITE / SYAHRIAH (TERPISAH DARI BOS) — ${jRow?.nama_singkat || 'UNIT'} TA ${tahun}/${tahun + 1}`]);
    wsKas.addRow([]);
    const h4 = wsKas.addRow(['No', 'Tanggal', 'No. Bukti', 'Kategori', 'Uraian', 'Metode', 'Masuk', 'Keluar', 'Saldo']);
    h4.font = { bold: true };
    const kRows = db
      .prepare("SELECT * FROM iuran_kas WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH' ORDER BY tanggal ASC, id ASC")
      .all(jenjangId, tahun) as any[];
    let bal = 0;
    kRows.forEach((r, i) => {
      const msk = r.jenis === 'MASUK' ? Number(r.jumlah || 0) : 0;
      const klr = r.jenis === 'KELUAR' ? Number(r.jumlah || 0) : 0;
      bal += msk - klr;
      wsKas.addRow([
        i + 1,
        sanitizeExcelCell(r.tanggal),
        sanitizeExcelCell(r.nomor_bukti),
        sanitizeExcelCell(r.kategori),
        sanitizeExcelCell(r.uraian),
        sanitizeExcelCell(r.metode),
        msk,
        klr,
        bal,
      ]);
    });

    for (const ws of [wsTag, wsPay, wsTgk, wsKas]) {
      ws.getRow(1).font = { bold: true, size: 12 };
      ws.columns.forEach((c) => {
        c.width = 18;
      });
    }

    const token = safeFilenameToken(jRow?.kode || 'UNIT');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Laporan_Iuran_Siswa_${token}_${tahun}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });
}
