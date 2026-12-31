import type express from 'express';
import type Database from 'better-sqlite3';
import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  auditDatabaseCorrelation,
  getDb,
  getTahunFromReq,
  logAudit,
  repairDatabaseCorrelation,
} from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import { F4_LPJ_PORTRAIT, buildLpjMasterData, fmtRpDotDash } from './lpjTemplate.ts';
import { ensureAllSkLembaga, ensureAllSkUstadz } from './skUstadz.ts';
import { drawUploadedKopPdf, makeUploadedKopWordNode } from './kopHelper.ts';
import { getTahapInfo, isMadinUlaOrWustha, normalizeReportTahap, type ReportTahap } from './reportStage.ts';

const MADIN_NO_ARKAS_ERROR = 'Madin Ula dan Wustha tidak menggunakan ARKAS. Gunakan menu RKB Lampiran NPHD.';

export const PERMENDIKDASMEN_8_2026 = {
  nomor: 'Permendikdasmen Nomor 8 Tahun 2026',
  tentang: 'Petunjuk Teknis Pengelolaan Dana Bantuan Operasional Satuan Pendidikan (BOSP)',
  ditetapkan: '5 Februari 2026',
  diundangkan: '6 Februari 2026',
  mulai_berlaku: '6 Februari 2026',
  menggantikan: 'Permendikdasmen Nomor 8 Tahun 2025',
  batas_maks_honor_persen: 40,
  catatan_penting:
    'Ketentuan dan nominal tahun 2025 DILARANG dipakai otomatis untuk menyusun anggaran 2026. Penyusunan RKAS 2026 wajib mengacu Juknis 2026 serta referensi kegiatan dan rekening belanja ARKAS 2026.',
};

export const ARKAS_12_STEPS_TEMPLATE: Array<{
  nomor: number;
  nama: string;
  deskripsi: string;
}> = [
  {
    nomor: 1,
    nama: 'Persiapan data sekolah',
    deskripsi:
      'Validasi NPSN, sinkronisasi data Dapodik/EMIS, jumlah peserta didik/warga belajar (Paket A/B/C), pendidik/tutor, dan SK Tim Pengelola Dana BOSP 2026.',
  },
  {
    nomor: 2,
    nama: 'Evaluasi penggunaan BOS tahun 2025',
    deskripsi:
      'Evaluasi historis serapan dan capaian anggaran tahun 2025 sebagai referensi mutu. Ketentuan dan angka tahun 2025 TIDAK boleh otomatis disalin ke RKAS 2026.',
  },
  {
    nomor: 3,
    nama: 'Mengidentifikasi kebutuhan sekolah tahun 2026',
    deskripsi:
      'Inventarisasi kebutuhan riil satuan pendidikan tahun 2026 bersama guru/tutor, tenaga kependidikan, dan komite satuan pendidikan.',
  },
  {
    nomor: 4,
    nama: 'Menyusun Rapor Pendidikan dan menentukan prioritas',
    deskripsi:
      'Analisis capaian Rapor Pendidikan (Literasi, Numerasi, Karakter, Kualitas Pembelajaran, Iklim Keamanan) melalui Perencanaan Berbasis Data (PBD).',
  },
  {
    nomor: 5,
    nama: 'Menyusun RKT 2026',
    deskripsi:
      'Penyusunan Rencana Kerja Tahunan (RKT) 2026 berdasarkan program prioritas hasil Rapor Pendidikan dan kebutuhan riil satuan pendidikan.',
  },
  {
    nomor: 6,
    nama: 'Menyusun RKAS 2026 dan rincian anggaran',
    deskripsi:
      'Menjabarkan RKT 2026 menjadi Rencana Kegiatan dan Anggaran Sekolah (RKAS) dengan volume, satuan, dan harga satuan terukur (bukan gelondongan).',
  },
  {
    nomor: 7,
    nama: 'Memasukkan anggaran ke Kertas Kerja ARKAS',
    deskripsi:
      'Menginput rincian ke Kertas Kerja ARKAS 2026 menggunakan Kode Kegiatan SNP & Kode Rekening Belanja resmi, sekaligus tersinkron dengan Alokasi Anggaran.',
  },
  {
    nomor: 8,
    nama: 'Memeriksa dan mereviu anggaran',
    deskripsi:
      'Memastikan total RKAS seimbang 100% dengan Pagu BOSP 2026, porsi Honorarium Non-ASN tidak melampaui 40%, dan sesuai Permendikdasmen No. 8 Tahun 2026.',
  },
  {
    nomor: 9,
    nama: 'Mengajukan dan mendapatkan pengesahan RKAS',
    deskripsi:
      'Mengajukan Kertas Kerja ARKAS 2026 kepada Tim BOSP Dinas Pendidikan Kabupaten/Instansi Pembina hingga memperoleh persetujuan/pengesahan resmi.',
  },
  {
    nomor: 10,
    nama: 'Melaksanakan kegiatan dan belanja',
    deskripsi:
      'Merealisasikan kegiatan dan belanja sesuai RKAS 2026 yang disahkan disertai bukti transaksi sah (kwitansi, nota, daftar hadir, berita acara).',
  },
  {
    nomor: 11,
    nama: 'Mencatat transaksi dalam BKU dan administrasi pajak',
    deskripsi:
      'Membukukan penerimaan, penarikan/setor kas-bank, belanja ke BKU, Buku Pembantu Kas & Bank, serta memungut/menyetor pajak PPh/PPN.',
  },
  {
    nomor: 12,
    nama: 'Menyusun laporan realisasi dan pertanggungjawaban',
    deskripsi:
      'Menyusun Laporan Realisasi BOSP/ARKAS 2026, SPTJM, BA Pemeriksaan Kas, KIB Inventaris, dan mencetak SPJ Lengkap 1-Klik beserta seluruh lampirannya.',
  },
];

export const REFERENSI_KOMPONEN_2026 = [
  { kodeKat: '5.1.1', nama: 'Penerimaan Peserta Didik / Warga Belajar Baru', pasal: 'Komponen 1 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.2', nama: 'Pengembangan Perpustakaan / Layanan Pojok Baca & Modul', pasal: 'Komponen 2 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.3', nama: 'Pelaksanaan Kegiatan Pembelajaran & Bermain / Vokasi', pasal: 'Komponen 3 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.4', nama: 'Pelaksanaan Kegiatan Evaluasi / Asesmen & Uji Kesetaraan', pasal: 'Komponen 4 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.5', nama: 'Pelaksanaan Administrasi Kegiatan Satuan Pendidikan', pasal: 'Komponen 5 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.6', nama: 'Pengembangan Profesi Pendidik / Tutor & Tendik', pasal: 'Komponen 6 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.7', nama: 'Pembiayaan Langganan Daya dan Jasa', pasal: 'Komponen 7 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.8', nama: 'Pemeliharaan Sarana dan Prasarana Satuan Pendidikan', pasal: 'Komponen 8 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.9', nama: 'Penyediaan Alat Multimedia Pembelajaran', pasal: 'Komponen 9 Permendikdasmen 8/2026' },
  { kodeKat: '5.1.10', nama: 'Pembayaran Honorarium Pendidik/Tutor & Tendik Non-ASN (Maks 40%)', pasal: 'Komponen 10 Permendikdasmen 8/2026' },
];

export const REFERENSI_KEGIATAN_SNP_2026 = [
  { kode: '02.01.01', nama: 'Pelaksanaan Pendaftaran Warga Belajar / Peserta Didik Baru', kodeKat: '5.1.1' },
  { kode: '05.02.01', nama: 'Pengembangan Perpustakaan & Pengadaan Modul Kesetaraan Paket A/B/C', kodeKat: '5.1.2' },
  { kode: '03.03.05', nama: 'Pelaksanaan Pembelajaran Tutorial & Keterampilan Vokasi', kodeKat: '5.1.3' },
  { kode: '08.04.01', nama: 'Pelaksanaan Asesmen Nasional (ANBK) & Uji Kesetaraan', kodeKat: '5.1.4' },
  { kode: '06.05.01', nama: 'Pengelolaan Administrasi Satuan Pendidikan, Dapodik & ARKAS', kodeKat: '5.1.5' },
  { kode: '04.06.01', nama: 'Peningkatan Kompetensi Tutor / Workshop Kurikulum Merdeka', kodeKat: '5.1.6' },
  { kode: '06.07.01', nama: 'Pembiayaan Langganan Daya Listrik, Air & Layanan Internet', kodeKat: '5.1.7' },
  { kode: '05.08.01', nama: 'Pemeliharaan Ringan Ruang Belajar / Tutorial & Sanitasi', kodeKat: '5.1.8' },
  { kode: '05.09.01', nama: 'Penyediaan Perangkat TIK & Alat Multimedia Pembelajaran', kodeKat: '5.1.9' },
  { kode: '07.12.01', nama: 'Pembayaran Honorarium Pendidik / Tutor Non-ASN & Pengelola', kodeKat: '5.1.10' },
];

export const REFERENSI_REKENING_ARKAS_2026 = [
  { kode: '5.1.02.01.01.0024', nama: 'Belanja Alat/Bahan untuk Kegiatan Kantor - Alat Tulis Kantor / Bahan Praktik', isHonor: false },
  { kode: '5.1.02.01.01.0026', nama: 'Belanja Alat/Bahan untuk Kegiatan Kantor - Bahan Cetak & Soal Evaluasi', isHonor: false },
  { kode: '5.1.02.01.01.0053', nama: 'Belanja Bahan Cetak Modul / Buku Pelajaran Kesetaraan', isHonor: false },
  { kode: '5.1.02.02.01.0013', nama: 'Belanja Jasa Tenaga Pendidikan / Honorarium Tutor Non-ASN', isHonor: true },
  { kode: '5.1.02.02.01.0061', nama: 'Belanja Kawat/Faksimili/Internet/TV Berlangganan & Daya Listrik', isHonor: false },
  { kode: '5.1.02.03.02.0117', nama: 'Belanja Pemeliharaan Bangunan & Sarana Prasarana Belajar', isHonor: false },
  { kode: '5.2.05.01.01.0001', nama: 'Belanja Modal Buku Perpustakaan / Bahan Pustaka', isHonor: false },
  { kode: '5.2.02.10.01.0002', nama: 'Belanja Modal Peralatan Komputer / Multimedia Pembelajaran', isHonor: false },
];

export function ensureArkasDefaultsForJenjang(db: Database.Database, jenjangId: number, tahun = 2026) {
  if (isMadinUlaOrWustha(db, jenjangId)) return;
  const existingCount = (
    db.prepare('SELECT COUNT(*) as c FROM arkas_tahapan WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { c: number }
  ).c;

  if (existingCount === 0) {
    const ins = db.prepare(
      `INSERT INTO arkas_tahapan (jenjang_id, tahun, nomor_langkah, nama_langkah, deskripsi, status, catatan, data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of ARKAS_12_STEPS_TEMPLATE) {
      const payload =
        s.nomor === 2
          ? JSON.stringify({ isHistoricalOnly: true, carryoverBlocked: true })
          : '{}';
      const defaultStatus = s.nomor === 1 ? 'SELESAI' : 'BELUM';
      const defaultNote =
        s.nomor === 2
          ? 'Evaluasi historis tahun 2025 saja — dilarang dipakai otomatis ke anggaran 2026.'
          : '';
      ins.run(jenjangId, tahun, s.nomor, s.nama, s.deskripsi, defaultStatus, defaultNote, payload);
    }
  }

  const hasPengesahan = db
    .prepare('SELECT id FROM arkas_pengesahan WHERE jenjang_id = ? AND tahun = ?')
    .get(jenjangId, tahun);
  if (!hasPengesahan) {
    db.prepare(
      `INSERT INTO arkas_pengesahan (jenjang_id, tahun, status_reviu, status_pengesahan, peninjau_dinas, catatan_reviu, persen_honor)
       VALUES (?, ?, 'DRAFT', 'DRAFT', 'Tim BOS/BOSP Dinas Pendidikan Kabupaten', 'Menunggu penyusunan & reviu RKAS 2026.', 0)`
    ).run(jenjangId, tahun);
  }
}

export function buildArkasOverview(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  ensureArkasDefaultsForJenjang(db, jenjangId, tahun);
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);

  const jenjang = db.prepare('SELECT * FROM jenjang WHERE id = ?').get(jenjangId) as any;
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const paguTotal = (
    db.prepare('SELECT COALESCE(SUM(pagu), 0) as t FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jenjangId, tahun) as { t: number }
  ).t;

  const tahapan = db
    .prepare('SELECT * FROM arkas_tahapan WHERE jenjang_id = ? AND tahun = ? ORDER BY nomor_langkah ASC')
    .all(jenjangId, tahun) as any[];

  const raporRkt = db
    .prepare('SELECT * FROM arkas_rapor_rkt WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC')
    .all(jenjangId, tahun) as any[];

  const kertasKerjaRaw = db
    .prepare(
      `SELECT kk.*, kb.kode_kategori, kb.nama_kategori,
              r.kode_indikator, r.program_rkt,
              COALESCE(aa.kode_anggaran, '') as kode_anggaran
       FROM arkas_kertas_kerja kk
       LEFT JOIN kategori_belanja kb ON kb.id = kk.kategori_id
       LEFT JOIN arkas_rapor_rkt r ON r.id = kk.rkt_id
       LEFT JOIN alokasi_anggaran aa ON aa.id = kk.alokasi_id
       WHERE kk.jenjang_id = ? AND kk.tahun = ?
       ORDER BY kk.kode_kegiatan_snp ASC, kk.id ASC`
    )
    .all(jenjangId, tahun) as any[];

  const trxPengeluaranAll = (
    db
      .prepare(
        `SELECT alokasi_id, kategori_id, total_dibayar, tanggal
         FROM transaksi
         WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN' AND jenis_transaksi = 'PENGELUARAN'`
      )
      .all(jenjangId, tahun) as Array<{ alokasi_id: number | null; kategori_id: number | null; total_dibayar: number; tanggal: string }>
  ).filter((t) => stage.matchesDate(t.tanggal));

  const realisasiByAlokasi = new Map<number, number>();
  const unallocatedRealisasiByKategori = new Map<number, number>();
  for (const t of trxPengeluaranAll) {
    const amt = Number(t.total_dibayar || 0);
    if (t.alokasi_id) {
      realisasiByAlokasi.set(t.alokasi_id, (realisasiByAlokasi.get(t.alokasi_id) || 0) + amt);
    } else if (t.kategori_id) {
      unallocatedRealisasiByKategori.set(t.kategori_id, (unallocatedRealisasiByKategori.get(t.kategori_id) || 0) + amt);
    }
  }
  const claimedFallbackCategories = new Set<number>();
  const kertasKerja = kertasKerjaRaw.map((kk) => {
    let realisasiTrx = 0;
    if (kk.alokasi_id) {
      realisasiTrx = realisasiByAlokasi.get(Number(kk.alokasi_id)) || 0;
    } else if (kk.kategori_id && !claimedFallbackCategories.has(Number(kk.kategori_id))) {
      claimedFallbackCategories.add(Number(kk.kategori_id));
      realisasiTrx = unallocatedRealisasiByKategori.get(Number(kk.kategori_id)) || 0;
    }
    const anggaranTahap =
      stage.tahap === 'TAHAP_1'
        ? Number(kk.triwulan_1 || 0) + Number(kk.triwulan_2 || 0)
        : stage.tahap === 'TAHAP_2'
          ? Number(kk.triwulan_3 || 0) + Number(kk.triwulan_4 || 0)
          : Number(kk.total_anggaran || 0);
    return {
      ...kk,
      anggaran_tahap: anggaranTahap,
      realisasi_trx: realisasiTrx,
      sisa_pagu: Number(kk.total_anggaran || 0) - realisasiTrx,
      sisa_pagu_tahap: anggaranTahap - realisasiTrx,
    };
  });

  const pengesahan = db
    .prepare('SELECT * FROM arkas_pengesahan WHERE jenjang_id = ? AND tahun = ? LIMIT 1')
    .get(jenjangId, tahun) as any;

  const totalRkas = kertasKerja.reduce((s, r) => s + Number(r.total_anggaran || 0), 0);
  const totalRkasTahap = kertasKerja.reduce((s, r) => s + Number(r.anggaran_tahap || 0), 0);
  const totalRealisasiTrx = trxPengeluaranAll.reduce((s, t) => s + Number(t.total_dibayar || 0), 0);
  const honorTotal = kertasKerja
    .filter((r) => Number(r.is_honor) === 1 || String(r.kode_kategori || '').trim() === '5.1.10')
    .reduce((s, r) => s + Number(r.total_anggaran || 0), 0);
  const basePaguForHonor = paguTotal > 0 ? paguTotal : totalRkas;
  const honorPct = basePaguForHonor > 0 ? Math.round((honorTotal / basePaguForHonor) * 1000) / 10 : 0;
  const selisihPaguRkas = paguTotal - totalRkas;
  const isBalanced = paguTotal > 0 && Math.abs(selisihPaguRkas) < 1;
  const isHonorValid = honorPct <= PERMENDIKDASMEN_8_2026.batas_maks_honor_persen;

  const step2Row = tahapan.find((t) => t.nomor_langkah === 2);
  let step2Payload: any = {};
  try {
    step2Payload = JSON.parse(step2Row?.data_json || '{}');
  } catch {
    step2Payload = {};
  }
  const step2IsolationOk = step2Payload?.carryoverBlocked !== false;

  const completedSteps = tahapan.filter((t) => t.status === 'SELESAI').length;
  const auditKorelasi = auditDatabaseCorrelation(db, jenjangId, tahun);

  return {
    tahun,
    tahap: stage.tahap,
    periodeLabel: stage.label,
    legalBasis: PERMENDIKDASMEN_8_2026,
    jenjang,
    profil,
    summary: {
      paguTotal,
      totalRkas,
      totalRkasTahap,
      totalRealisasi: totalRealisasiTrx,
      selisihPaguRkas,
      honorTotal,
      honorPct,
      maxHonorPct: PERMENDIKDASMEN_8_2026.batas_maks_honor_persen,
      isBalanced,
      isHonorValid,
      step2IsolationOk,
      completedSteps,
      totalSteps: 12,
      realisasiPersen: totalRkasTahap > 0 ? Math.round((totalRealisasiTrx / totalRkasTahap) * 1000) / 10 : 0,
    },
    tahapan,
    raporRkt,
    kertasKerja,
    pengesahan,
    auditKorelasi,
    referensi: {
      komponen: REFERENSI_KOMPONEN_2026,
      kegiatanSnp: REFERENSI_KEGIATAN_SNP_2026,
      rekeningBelanja: REFERENSI_REKENING_ARKAS_2026,
    },
  };
}

function drawArkasKop(doc: PDFKit.PDFDocument, data: ReturnType<typeof buildLpjMasterData>): number {
  const left = 48;
  const right = doc.page.width - 48;
  const uploadedY = drawUploadedKopPdf(doc, data.profil?.kop_surat_path, left, right, 36, 88);
  if (uploadedY !== null) {
    return uploadedY;
  }
  const width = right - left;
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12.5).text(data.kopLine1, left, 38, { width, align: 'center' });
  let nextY = 54;
  if (data.kopLine2) {
    doc.fontSize(12.5).text(data.kopLine2, left, nextY, { width, align: 'center' });
    nextY += 16;
  }
  doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(data.kopAlamat, left, nextY, { width, align: 'center' });
  const lineY = nextY + 18;
  doc.moveTo(left, lineY).lineTo(right, lineY).lineWidth(1.8).strokeColor('#0F172A').stroke();
  doc.moveTo(left, lineY + 3).lineTo(right, lineY + 3).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return lineY + 14;
}

export function renderArkasSectionOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  jenjangId: number,
  isFirstPageInDoc = false,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  if (isMadinUlaOrWustha(db, jenjangId)) return;
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const master = buildLpjMasterData(db, jenjangId, tahun, stage.tahap);
  const overview = buildArkasOverview(db, jenjangId, tahun, stage.tahap);

  if (!isFirstPageInDoc) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  let y = drawArkasKop(doc, master);
  const left = 48;
  const width = doc.page.width - 96;

  // Editorial Page 11+ Title Block
  doc.rect(left, y, 4, 28).fill('#14532D');
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.5).text(
    `KERTAS KERJA RKAS & SINKRONISASI ARKAS — ${stage.label.toUpperCase()}`,
    left + 12,
    y + 1,
    { width: width - 12 }
  );
  doc.font('Helvetica').fontSize(8.2).fillColor('#475569').text(
    `Acuan: ${PERMENDIKDASMEN_8_2026.nomor} · Periode: ${stage.periodeLong} · Lembaga: ${master.namaMadrasah} (${master.profil?.nomor_identitas || '-'})`,
    left + 12,
    y + 16,
    { width: width - 12 }
  );
  y += 38;

  // 4-Card KPI Strip
  const sum = overview.summary;
  const angLabel = stage.tahap === 'TAHUNAN' ? 'Total RKAS' : `RKAS ${stage.shortLabel}`;
  const kpiItems = [
    { label: 'Pagu Tahunan', value: fmtRpDotDash(sum.paguTotal), accent: '#0F172A' },
    { label: angLabel, value: fmtRpDotDash(sum.totalRkasTahap), accent: '#14532D' },
    { label: 'Realisasi Belanja', value: fmtRpDotDash(sum.totalRealisasi), accent: '#0369A1' },
    {
      label: 'Honor Non-ASN (<=40%)',
      value: `${sum.honorPct.toFixed(1)}% · ${sum.completedSteps}/12`,
      accent: sum.isHonorValid ? '#15803D' : '#B91C1C',
    },
  ];
  const gap = 8;
  const cardW = (width - gap * (kpiItems.length - 1)) / kpiItems.length;
  const cardH = 38;
  kpiItems.forEach((it, idx) => {
    const kx = left + idx * (cardW + gap);
    doc.rect(kx, y, cardW, cardH).fillAndStroke('#F8FAFC', '#CBD5E1');
    doc.rect(kx, y, cardW, 3).fill(it.accent);
    doc.fillColor('#64748B').font('Helvetica').fontSize(6.8).text(it.label.toUpperCase(), kx + 6, y + 7, { width: cardW - 12 });
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(it.value, kx + 6, y + 19, { width: cardW - 12 });
  });
  y += cardH + 8;

  doc.rect(left, y, width, 18).fillAndStroke('#F0FDF4', '#BBF7D0');
  doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(7.5).text(
    `Status Pengesahan: ${overview.pengesahan?.status_pengesahan || 'DRAFT'} (${overview.pengesahan?.nomor_pengesahan || '-'}) · Peninjau: ${overview.pengesahan?.peninjau_dinas || '-'}`,
    left + 8,
    y + 5,
    { width: width - 16 }
  );
  y += 28;

  // Tabel 12 Tahapan Penyusunan ARKAS 2026
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text('A. PROGRES 12 TAHAPAN PENYUSUNAN ARKAS 2026', left, y);
  y += 14;

  const tCols = [26, 174, 60, width - 260];
  const tHeaders = ['No', 'Tahapan Penyusunan ARKAS 2026', 'Status', 'Catatan Verifikasi'];
  const drawTahapanHeader = (yy: number) => {
    doc.rect(left, yy, width, 20).fillAndStroke('#1E293B', '#1E293B');
    let tx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
    tHeaders.forEach((h, i) => {
      doc.text(h, tx + 4, yy + 6, { width: tCols[i] - 8, align: i === 0 || i === 2 ? 'center' : 'left' });
      tx += tCols[i];
    });
    return yy + 20;
  };
  y = drawTahapanHeader(y);

  for (const step of overview.tahapan) {
    const note = step.catatan || step.deskripsi || '-';
    doc.font('Helvetica').fontSize(7.5);
    const hNote = doc.heightOfString(note, { width: tCols[3] - 8, lineGap: 1.5 });
    const hName = doc.heightOfString(step.nama_langkah, { width: tCols[1] - 8, lineGap: 1.5 });
    const rowH = Math.max(18, Math.max(hNote, hName) + 8);
    if (y + rowH > doc.page.height - 64) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = drawTahapanHeader(48);
    }
    doc.rect(left, y, width, rowH).fillAndStroke(step.nomor_langkah % 2 === 0 ? '#F8FAFC' : '#FFFFFF', '#CBD5E1');
    const vals = [String(step.nomor_langkah), step.nama_langkah, step.status, note];
    let x = left;
    vals.forEach((v, i) => {
      const colColor = i === 2 ? (v === 'SELESAI' ? '#15803D' : v === 'PROSES' ? '#B45309' : '#64748B') : '#0F172A';
      doc.fillColor(colColor).font(i === 2 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
      doc.text(v, x + 4, y + 4, { width: tCols[i] - 8, align: i === 0 || i === 2 ? 'center' : 'left', lineGap: 1.5 });
      x += tCols[i];
    });
    y += rowH;
  }

  y += 16;
  if (y > doc.page.height - 150) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }

  // Tabel Kertas Kerja RKAS 2026
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text('B. RINCIAN KERTAS KERJA RKAS ARKAS 2026 & REALISASI', left, y);
  y += 14;

  const kCols = [22, 52, 160, 56, 74, 72, width - 436];
  const kHeaders = ['No', 'Kode SNP', 'Kegiatan & Uraian Belanja', 'Vol/Sat', 'Anggaran', 'Realisasi', 'Kode Rekening'];
  const drawKkHeader = (yy: number) => {
    doc.rect(left, yy, width, 20).fillAndStroke('#14532D', '#14532D');
    let kx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.2);
    kHeaders.forEach((h, i) => {
      doc.text(h, kx + 3, yy + 6, { width: kCols[i] - 6, align: i === 4 || i === 5 ? 'right' : i === 0 ? 'center' : 'left' });
      kx += kCols[i];
    });
    return yy + 20;
  };
  y = drawKkHeader(y);

  if (overview.kertasKerja.length === 0) {
    doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
    doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(
      'Belum ada rincian Kertas Kerja ARKAS pada jenjang ini.',
      left + 8,
      y + 8,
      { width: width - 16, align: 'center' }
    );
    y += 24;
  } else {
    overview.kertasKerja.forEach((kk, idx) => {
      const kegText = `${kk.nama_kegiatan}\n${kk.uraian_belanja}`;
      const volText = `${kk.volume} ${kk.satuan}`;
      const rekText = String(kk.kode_rekening || '-');
      doc.font('Helvetica').fontSize(7.2);
      const hKeg = doc.heightOfString(kegText, { width: kCols[2] - 6, lineGap: 1.5 });
      const hVol = doc.heightOfString(volText, { width: kCols[3] - 6 });
      const hRek = doc.heightOfString(rekText, { width: kCols[6] - 6 });
      const rowH = Math.max(22, Math.max(hKeg, hVol, hRek) + 8);
      if (y + rowH > doc.page.height - 84) {
        doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
        y = drawKkHeader(48);
      }
      doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(7.2);
      const vals = [
        String(idx + 1),
        kk.kode_kegiatan_snp,
        kegText,
        volText,
        fmtRpDotDash(kk.anggaran_tahap),
        fmtRpDotDash(kk.realisasi_trx),
        rekText,
      ];
      let x = left;
      vals.forEach((v, i) => {
        doc.text(v, x + 3, y + 4, {
          width: kCols[i] - 6,
          align: i === 4 || i === 5 ? 'right' : i === 0 ? 'center' : 'left',
          lineGap: 1.5,
        });
        x += kCols[i];
      });
      y += rowH;
    });

    if (y + 24 > doc.page.height - 60) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = drawKkHeader(48);
    }
    doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
    doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(7.5);
    doc.text(`TOTAL RKAS (${stage.shortLabel}) & REALISASI`, left + 6, y + 7, { width: kCols[0] + kCols[1] + kCols[2] + kCols[3] - 12 });
    const xAng = left + kCols[0] + kCols[1] + kCols[2] + kCols[3];
    doc.text(fmtRpDotDash(sum.totalRkasTahap), xAng + 3, y + 7, { width: kCols[4] - 6, align: 'right' });
    doc.text(fmtRpDotDash(sum.totalRealisasi), xAng + kCols[4] + 3, y + 7, { width: kCols[5] - 6, align: 'right' });
    y += 24;
  }

  y += 18;
  if (y > doc.page.height - 110) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  const colS = width / 2;
  const jKode = String((overview.jenjang as any)?.kode || '').toUpperCase();
  const kepalaLabel = master.isPkbm ? 'Kepala PKBM' : jKode === 'SMK' ? 'Kepala Sekolah' : 'Kepala Madrasah';
  doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5);
  doc.text(`Mengetahui,\n${kepalaLabel},`, left, y, { width: colS, align: 'center' });
  doc.text(`${master.kota}, ${master.tanggalPanjang}\n${master.isPkbm ? 'Bendahara BOSP / Operator ARKAS,' : 'Bendahara BOS,'}`, left + colS, y, { width: colS, align: 'center' });
  doc.font('Helvetica-Bold').text(master.profil?.nama_kepala || '..............................', left, y + 58, { width: colS, align: 'center', underline: true });
  doc.text(master.profil?.nama_bendahara || '..............................', left + colS, y + 58, { width: colS, align: 'center', underline: true });
}

export async function generateArkasPdf(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderArkasSectionOnPdfDoc(db, doc, jenjangId, true, tahun, tahapInput);
    doc.end();
  });
}

export function buildArkasWordNodes(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Array<Paragraph | Table> {
  if (isMadinUlaOrWustha(db, jenjangId)) return [];
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const master = buildLpjMasterData(db, jenjangId, tahun, stage.tahap);
  const overview = buildArkasOverview(db, jenjangId, tahun, stage.tahap);
  const nodes: Array<Paragraph | Table> = [];
  const border = { style: BorderStyle.SINGLE, size: 4, color: '64748B' };
  const cellBorders = { top: border, bottom: border, left: border, right: border };

  const uploadedKop = makeUploadedKopWordNode(master.profil?.kop_surat_path, 630, 128);
  if (uploadedKop) {
    nodes.push(...uploadedKop);
  }

  nodes.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `KERTAS KERJA RKAS & SINKRONISASI ARKAS — ${stage.label.toUpperCase()}`,
          bold: true,
          size: 24,
          font: 'Times New Roman',
          color: '14532D',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: `Acuan: ${PERMENDIKDASMEN_8_2026.nomor} · Periode: ${stage.periodeLong}`,
          italics: true,
          size: 19,
          font: 'Times New Roman',
          color: '475569',
        }),
      ],
    })
  );

  // KPI Summary Strip Table
  const sum = overview.summary;
  nodes.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            ['PAGU TAHUNAN', fmtRpDotDash(sum.paguTotal)],
            [`RKAS ${stage.shortLabel.toUpperCase()}`, fmtRpDotDash(sum.totalRkasTahap)],
            ['REALISASI BELANJA', fmtRpDotDash(sum.totalRealisasi)],
            ['HONOR NON-ASN (<=40%)', `${sum.honorPct.toFixed(1)}% (${sum.completedSteps}/12)`],
          ].map(
            ([lbl, val]) =>
              new TableCell({
                borders: cellBorders,
                shading: { fill: 'F8FAFC' },
                width: { size: 25, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    spacing: { before: 40, after: 20 },
                    children: [new TextRun({ text: lbl, bold: true, size: 15, color: '64748B', font: 'Calibri' })],
                  }),
                  new Paragraph({
                    spacing: { before: 0, after: 40 },
                    children: [new TextRun({ text: val, bold: true, size: 18, color: '14532D', font: 'Calibri' })],
                  }),
                ],
              })
          ),
        }),
      ],
    }),
    new Paragraph({
      spacing: { before: 80, after: 120 },
      children: [
        new TextRun({
          text: `Lembaga: ${master.namaMadrasah} (${master.profil?.nomor_identitas || '-'}) | Status Pengesahan: ${overview.pengesahan?.status_pengesahan || 'DRAFT'} (${overview.pengesahan?.nomor_pengesahan || '-'})`,
          size: 18,
          font: 'Times New Roman',
          color: '334155',
        }),
      ],
    })
  );

  // Tabel 12 Tahapan
  nodes.push(
    new Paragraph({
      spacing: { before: 100, after: 80 },
      children: [new TextRun({ text: 'A. PROGRES 12 TAHAPAN PENYUSUNAN ARKAS 2026', bold: true, size: 21, font: 'Times New Roman', color: '14532D' })],
    })
  );
  const stepRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: ['No', 'Tahapan ARKAS 2026', 'Status', 'Catatan'].map(
        (hdr, i) =>
          new TableCell({
            borders: cellBorders,
            width: { size: i === 0 ? 7 : i === 1 ? 35 : i === 2 ? 13 : 45, type: WidthType.PERCENTAGE },
            shading: { fill: '1E293B' },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: hdr, bold: true, color: 'FFFFFF', size: 18, font: 'Times New Roman' })],
              }),
            ],
          })
      ),
    }),
    ...overview.tahapan.map(
      (s, idx) =>
        new TableRow({
          children: [
            String(s.nomor_langkah),
            s.nama_langkah,
            s.status,
            s.catatan || s.deskripsi || '-',
          ].map(
            (val, i) =>
              new TableCell({
                borders: cellBorders,
                shading: idx % 2 === 1 ? { fill: 'F8FAFC' } : undefined,
                children: [
                  new Paragraph({
                    alignment: i === 0 || i === 2 ? AlignmentType.CENTER : AlignmentType.LEFT,
                    children: [new TextRun({ text: val, bold: i === 2, size: 18, font: 'Times New Roman' })],
                  }),
                ],
              })
          ),
        })
    ),
  ];
  nodes.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: stepRows }));

  // Tabel Kertas Kerja
  nodes.push(
    new Paragraph({
      spacing: { before: 200, after: 80 },
      children: [new TextRun({ text: 'B. KERTAS KERJA RKAS ARKAS 2026 & REALISASI', bold: true, size: 21, font: 'Times New Roman', color: '14532D' })],
    })
  );
  const kkTableRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: ['No', 'SNP', 'Kegiatan & Uraian', 'Vol/Sat', 'Anggaran', 'Realisasi', 'Kode Rekening'].map(
        (hdr, i) =>
          new TableCell({
            borders: cellBorders,
            width: { size: i === 0 ? 5 : i === 1 ? 10 : i === 2 ? 32 : i === 3 ? 10 : i === 6 ? 15 : 14, type: WidthType.PERCENTAGE },
            shading: { fill: '14532D' },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: hdr, bold: true, color: 'FFFFFF', size: 17, font: 'Times New Roman' })],
              }),
            ],
          })
      ),
    }),
    ...(overview.kertasKerja.length > 0
      ? [
          ...overview.kertasKerja.map(
            (kk, idx) =>
              new TableRow({
                children: [
                  String(idx + 1),
                  kk.kode_kegiatan_snp,
                  `${kk.nama_kegiatan} — ${kk.uraian_belanja}`,
                  `${kk.volume} ${kk.satuan}`,
                  fmtRpDotDash(kk.anggaran_tahap),
                  fmtRpDotDash(kk.realisasi_trx),
                  kk.kode_rekening || '-',
                ].map(
                  (val, i) =>
                    new TableCell({
                      borders: cellBorders,
                      shading: idx % 2 === 1 ? { fill: 'F8FAFC' } : undefined,
                      children: [
                        new Paragraph({
                          alignment: i === 0 ? AlignmentType.CENTER : i === 4 || i === 5 ? AlignmentType.RIGHT : AlignmentType.LEFT,
                          children: [new TextRun({ text: val, size: 17, font: 'Times New Roman' })],
                        }),
                      ],
                    })
                ),
              })
          ),
          new TableRow({
            children: [
              new TableCell({
                columnSpan: 4,
                borders: cellBorders,
                shading: { fill: 'DCFCE7' },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: `TOTAL RKAS (${stage.shortLabel}) & REALISASI`, bold: true, size: 17, color: '14532D', font: 'Times New Roman' })],
                  }),
                ],
              }),
              new TableCell({
                borders: cellBorders,
                shading: { fill: 'DCFCE7' },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [new TextRun({ text: fmtRpDotDash(sum.totalRkasTahap), bold: true, size: 17, color: '14532D', font: 'Times New Roman' })],
                  }),
                ],
              }),
              new TableCell({
                borders: cellBorders,
                shading: { fill: 'DCFCE7' },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    children: [new TextRun({ text: fmtRpDotDash(sum.totalRealisasi), bold: true, size: 17, color: '14532D', font: 'Times New Roman' })],
                  }),
                ],
              }),
              new TableCell({
                borders: cellBorders,
                shading: { fill: 'DCFCE7' },
                children: [new Paragraph({ children: [] })],
              }),
            ],
          }),
        ]
      : [
          new TableRow({
            children: [
              new TableCell({
                columnSpan: 7,
                borders: cellBorders,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: 'Belum ada data Kertas Kerja ARKAS 2026.', size: 18, font: 'Times New Roman' })],
                  }),
                ],
              }),
            ],
          }),
        ]),
  ];
  nodes.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: kkTableRows }));

  return nodes;
}

export function registerArkasRoutes(app: express.Express) {
  const ARKAS_WRITE_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'] as const;

  app.get('/api/arkas/overview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR, supported: false });
    }
    const tahun = getTahunFromReq(req);
    const tahap = normalizeReportTahap(req.query.tahap);
    res.json(buildArkasOverview(db, jenjangId, tahun, tahap));
  });

  app.put('/api/arkas/tahapan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID tahapan tidak valid.' });
    const row = db.prepare('SELECT * FROM arkas_tahapan WHERE id = ?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Tahapan ARKAS tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
    if (isMadinUlaOrWustha(db, row.jenjang_id)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }

    const b = req.body || {};
    const status = ['BELUM', 'PROSES', 'SELESAI'].includes(b.status) ? b.status : row.status;
    const catatan = b.catatan !== undefined ? String(b.catatan) : row.catatan;
    let dataJson = row.data_json || '{}';
    if (b.data && typeof b.data === 'object') {
      const merged = row.nomor_langkah === 2 ? { ...b.data, isHistoricalOnly: true, carryoverBlocked: true } : b.data;
      dataJson = JSON.stringify(merged);
    }
    db.prepare(
      "UPDATE arkas_tahapan SET status = ?, catatan = ?, data_json = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
    ).run(status, catatan, dataJson, id);
    logAudit(db, actor.id, 'UPDATE_ARKAS_TAHAPAN', 'arkas_tahapan', id, `Langkah ${row.nomor_langkah} (${row.nama_langkah}) -> ${status}`, row.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/arkas/rapor-rkt', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.kode_indikator || !b.dimensi_rapor || !b.program_rkt || !b.kegiatan_rkt) {
      return res.status(400).json({ error: 'Kode indikator, dimensi rapor, program RKT, dan kegiatan RKT wajib diisi.' });
    }
    const prioritas = ['TINGGI', 'SEDANG', 'RENDAH'].includes(b.prioritas) ? b.prioritas : 'SEDANG';
    const info = db
      .prepare(
        `INSERT INTO arkas_rapor_rkt (
          jenjang_id, tahun, kode_indikator, dimensi_rapor, akar_masalah, rekomendasi_pbd,
          program_rkt, kegiatan_rkt, prioritas, status_sinkron
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERSINKRON')`
      )
      .run(
        jenjangId,
        tahun,
        String(b.kode_indikator).trim(),
        String(b.dimensi_rapor).trim(),
        String(b.akar_masalah || '').trim(),
        String(b.rekomendasi_pbd || '').trim(),
        String(b.program_rkt).trim(),
        String(b.kegiatan_rkt).trim(),
        prioritas
      );
    logAudit(db, actor.id, 'TAMBAH_RKT_ARKAS', 'arkas_rapor_rkt', Number(info.lastInsertRowid), `Menambah RKT ${b.program_rkt} (${tahun})`, jenjangId);
    res.json({ id: Number(info.lastInsertRowid) });
  });

  app.delete('/api/arkas/rapor-rkt/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID RKT tidak valid.' });
    const row = db.prepare('SELECT id, jenjang_id FROM arkas_rapor_rkt WHERE id = ?').get(id) as { id: number; jenjang_id: number } | undefined;
    if (!row) return res.status(404).json({ error: 'Indikator RKT tidak ditemukan.' });
    if (!assertRecordJenjang(actor, row.jenjang_id, res)) return;
    if (isMadinUlaOrWustha(db, row.jenjang_id)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    db.prepare('DELETE FROM arkas_rapor_rkt WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_RKT_ARKAS', 'arkas_rapor_rkt', id, `Menghapus indikator RKT ID ${id}`, row.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/arkas/kertas-kerja', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const kategoriId = Number(b.kategori_id || 0);
    if (!kategoriId || !b.kode_kegiatan_snp || !b.nama_kegiatan || !b.kode_rekening || !b.uraian_belanja) {
      return res.status(400).json({ error: 'Kategori, kode SNP, nama kegiatan, kode rekening, dan uraian belanja wajib diisi.' });
    }
    const rktId = b.rkt_id ? Number(b.rkt_id) : null;
    if (rktId) {
      const rktRow = db.prepare('SELECT jenjang_id FROM arkas_rapor_rkt WHERE id = ?').get(rktId) as { jenjang_id: number } | undefined;
      if (!rktRow || rktRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Indikator RKT yang dipilih bukan milik lembaga aktif.' });
      }
    }
    const volume = Math.max(0.01, Number(b.volume || 1));
    const hargaSatuan = Math.max(0, Number(b.harga_satuan || 0));
    const totalAnggaran = Math.round(volume * hargaSatuan);
    const tw1 = Number(b.triwulan_1 ?? Math.round(totalAnggaran / 4));
    const tw2 = Number(b.triwulan_2 ?? Math.round(totalAnggaran / 4));
    const tw3 = Number(b.triwulan_3 ?? Math.round(totalAnggaran / 4));
    const tw4 = Number(b.triwulan_4 ?? Math.max(0, totalAnggaran - tw1 - tw2 - tw3));
    const katRow = db.prepare('SELECT kode_kategori FROM kategori_belanja WHERE id = ?').get(kategoriId) as
      | { kode_kategori: string }
      | undefined;
    if (!katRow) {
      return res.status(400).json({ error: 'Kategori belanja tidak ditemukan.' });
    }
    const isHonor = b.is_honor ? 1 : katRow.kode_kategori === '5.1.10' ? 1 : 0;

    let insertedId = 0;
    db.transaction(() => {
      const jenjangRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const kodeAng = `${jenjangRow?.kode || 'ARK'}-${String(b.kode_kegiatan_snp).trim()}-${Date.now().toString().slice(-4)}`;
      const insAlok = db
        .prepare(
          `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(jenjangId, tahun, kategoriId, kodeAng, String(b.nama_kegiatan).trim(), String(b.uraian_belanja).trim(), totalAnggaran);
      const alokasiId = Number(insAlok.lastInsertRowid);

      const insKk = db
        .prepare(
          `INSERT INTO arkas_kertas_kerja (
            jenjang_id, tahun, rkt_id, kategori_id, alokasi_id, sumber_dana,
            kode_kegiatan_snp, nama_kegiatan, kode_rekening, nama_rekening, uraian_belanja,
            volume, satuan, harga_satuan, total_anggaran, is_honor, triwulan_1, triwulan_2, triwulan_3, triwulan_4, catatan
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          jenjangId,
          tahun,
          rktId,
          kategoriId,
          alokasiId,
          String(b.sumber_dana || `BOP Kesetaraan Reguler ${tahun}`).trim(),
          String(b.kode_kegiatan_snp).trim(),
          String(b.nama_kegiatan).trim(),
          String(b.kode_rekening).trim(),
          String(b.nama_rekening || '').trim(),
          String(b.uraian_belanja).trim(),
          volume,
          String(b.satuan || 'Unit').trim(),
          hargaSatuan,
          totalAnggaran,
          isHonor,
          tw1,
          tw2,
          tw3,
          tw4,
          String(b.catatan || 'Mengacu Permendikdasmen No. 8 Tahun 2026').trim()
        );
      insertedId = Number(insKk.lastInsertRowid);
      repairDatabaseCorrelation(db, jenjangId, tahun);
    })();

    logAudit(db, actor.id, 'TAMBAH_KERTAS_KERJA_ARKAS', 'arkas_kertas_kerja', insertedId, `Menambah RKAS ${b.nama_kegiatan} (Rp ${totalAnggaran})`, jenjangId);
    res.json({ id: insertedId });
  });

  app.put('/api/arkas/kertas-kerja/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID kertas kerja tidak valid.' });
    const existing = db.prepare('SELECT * FROM arkas_kertas_kerja WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Baris Kertas Kerja ARKAS tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (isMadinUlaOrWustha(db, existing.jenjang_id)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }

    const b = req.body || {};
    const nextRktId = b.rkt_id !== undefined ? (b.rkt_id ? Number(b.rkt_id) : null) : existing.rkt_id;
    if (nextRktId) {
      const rktRow = db.prepare('SELECT jenjang_id FROM arkas_rapor_rkt WHERE id = ?').get(nextRktId) as { jenjang_id: number } | undefined;
      if (!rktRow || rktRow.jenjang_id !== existing.jenjang_id) {
        return res.status(403).json({ error: 'Indikator RKT yang dipilih bukan milik lembaga ini.' });
      }
    }
    const kategoriId = Number(b.kategori_id || existing.kategori_id);
    const volume = Math.max(0.01, Number(b.volume ?? existing.volume));
    const hargaSatuan = Math.max(0, Number(b.harga_satuan ?? existing.harga_satuan));
    const totalAnggaran = Math.round(volume * hargaSatuan);
    const isHonor = b.is_honor !== undefined ? (b.is_honor ? 1 : 0) : existing.is_honor;

    db.transaction(() => {
      db.prepare(
        `UPDATE arkas_kertas_kerja SET
          rkt_id = ?, kategori_id = ?, kode_kegiatan_snp = ?, nama_kegiatan = ?,
          kode_rekening = ?, nama_rekening = ?, uraian_belanja = ?,
          volume = ?, satuan = ?, harga_satuan = ?, total_anggaran = ?, is_honor = ?,
          triwulan_1 = ?, triwulan_2 = ?, triwulan_3 = ?, triwulan_4 = ?, catatan = ?
         WHERE id = ?`
      ).run(
        nextRktId,
        kategoriId,
        String(b.kode_kegiatan_snp ?? existing.kode_kegiatan_snp).trim(),
        String(b.nama_kegiatan ?? existing.nama_kegiatan).trim(),
        String(b.kode_rekening ?? existing.kode_rekening).trim(),
        String(b.nama_rekening ?? existing.nama_rekening).trim(),
        String(b.uraian_belanja ?? existing.uraian_belanja).trim(),
        volume,
        String(b.satuan ?? existing.satuan).trim(),
        hargaSatuan,
        totalAnggaran,
        isHonor,
        Number(b.triwulan_1 ?? existing.triwulan_1),
        Number(b.triwulan_2 ?? existing.triwulan_2),
        Number(b.triwulan_3 ?? existing.triwulan_3),
        Number(b.triwulan_4 ?? existing.triwulan_4),
        String(b.catatan ?? existing.catatan).trim(),
        id
      );

      if (existing.alokasi_id) {
        db.prepare('UPDATE alokasi_anggaran SET kategori_id = ?, nama_kegiatan = ?, uraian = ?, jumlah_anggaran = ? WHERE id = ?').run(
          kategoriId,
          String(b.nama_kegiatan ?? existing.nama_kegiatan).trim(),
          String(b.uraian_belanja ?? existing.uraian_belanja).trim(),
          totalAnggaran,
          existing.alokasi_id
        );
      }
      repairDatabaseCorrelation(db, existing.jenjang_id, existing.tahun || 2026);
    })();

    logAudit(db, actor.id, 'UBAH_KERTAS_KERJA_ARKAS', 'arkas_kertas_kerja', id, `Memperbarui Kertas Kerja ARKAS ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/arkas/kertas-kerja/:id/ensure-alokasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID kertas kerja tidak valid.' });
    const kk = db.prepare('SELECT * FROM arkas_kertas_kerja WHERE id = ?').get(id) as any;
    if (!kk) return res.status(404).json({ error: 'Baris Kertas Kerja ARKAS tidak ditemukan.' });
    if (!assertRecordJenjang(actor, kk.jenjang_id, res)) return;
    if (isMadinUlaOrWustha(db, kk.jenjang_id)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }

    if (kk.alokasi_id) {
      const existingAlok = db
        .prepare('SELECT id, kategori_id, kode_anggaran FROM alokasi_anggaran WHERE id = ?')
        .get(kk.alokasi_id) as { id: number; kategori_id: number; kode_anggaran: string } | undefined;
      if (existingAlok) {
        return res.json({
          ok: true,
          alokasi_id: existingAlok.id,
          kategori_id: existingAlok.kategori_id,
          kode_anggaran: existingAlok.kode_anggaran,
        });
      }
    }

    let createdAlokasiId = 0;
    let kodeAng = '';
    db.transaction(() => {
      const jenjangRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(kk.jenjang_id) as { kode: string } | undefined;
      const baseKode = `${jenjangRow?.kode || 'ARK'}-${String(kk.kode_kegiatan_snp || '00').trim()}-${kk.id}`;
      kodeAng = baseKode;
      let suffix = 1;
      while (
        db
          .prepare('SELECT id FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kode_anggaran = ?')
          .get(kk.jenjang_id, kk.tahun || 2026, kodeAng)
      ) {
        kodeAng = `${baseKode}-${suffix++}`;
      }
      const ins = db
        .prepare(
          `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          kk.jenjang_id,
          kk.tahun || 2026,
          kk.kategori_id,
          kodeAng,
          String(kk.nama_kegiatan || '').trim(),
          String(kk.uraian_belanja || '').trim(),
          Number(kk.total_anggaran || 0)
        );
      createdAlokasiId = Number(ins.lastInsertRowid);
      db.prepare('UPDATE arkas_kertas_kerja SET alokasi_id = ? WHERE id = ?').run(createdAlokasiId, kk.id);
      repairDatabaseCorrelation(db, kk.jenjang_id, kk.tahun || 2026);
    })();

    logAudit(db, actor.id, 'LINK_ALOKASI_ARKAS', 'arkas_kertas_kerja', id, `Menautkan KK ARKAS ID ${id} ke Alokasi ${kodeAng}`, kk.jenjang_id);
    res.json({
      ok: true,
      alokasi_id: createdAlokasiId,
      kategori_id: kk.kategori_id,
      kode_anggaran: kodeAng,
    });
  });

  app.delete('/api/arkas/kertas-kerja/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'ID kertas kerja tidak valid.' });
    const existing = db.prepare('SELECT * FROM arkas_kertas_kerja WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Baris Kertas Kerja tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (isMadinUlaOrWustha(db, existing.jenjang_id)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }

    if (existing.alokasi_id) {
      const trxLinked = (
        db.prepare("SELECT COUNT(*) as c FROM transaksi WHERE alokasi_id = ? AND status != 'DIBATALKAN'").get(existing.alokasi_id) as { c: number }
      ).c;
      if (trxLinked > 0) {
        return res.status(400).json({ error: 'Tidak dapat dihapus karena pos alokasi ini sudah memiliki transaksi aktif.' });
      }
    }

    db.transaction(() => {
      db.prepare('DELETE FROM arkas_kertas_kerja WHERE id = ?').run(id);
      if (existing.alokasi_id) {
        db.prepare('DELETE FROM alokasi_anggaran WHERE id = ?').run(existing.alokasi_id);
      }
      repairDatabaseCorrelation(db, existing.jenjang_id, existing.tahun || 2026);
    })();

    logAudit(db, actor.id, 'HAPUS_KERTAS_KERJA_ARKAS', 'arkas_kertas_kerja', id, `Menghapus Kertas Kerja ARKAS ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/arkas/pengesahan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId)) {
      return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
    }
    const tahun = getTahunFromReq(req);
    ensureArkasDefaultsForJenjang(db, jenjangId, tahun);
    const b = req.body || {};
    const statusPengesahan = ['DRAFT', 'MENUNGGU_REVIU', 'REVISI', 'DISAHKAN'].includes(b.status_pengesahan)
      ? b.status_pengesahan
      : 'MENUNGGU_REVIU';

    const overview = buildArkasOverview(db, jenjangId, tahun);
    if (statusPengesahan === 'DISAHKAN') {
      if (!overview.summary.isHonorValid) {
        return res.status(400).json({
          error: `Pengesahan ditolak: Honorarium Non-ASN (${overview.summary.honorPct}%) melebihi batas maksimal 40% sesuai Permendikdasmen No. 8 Tahun 2026.`,
        });
      }
      if (!overview.summary.isBalanced) {
        return res.status(400).json({
          error: `Pengesahan ditolak: Total RKAS (${overview.summary.totalRkas}) belum seimbang dengan Pagu BOSP (${overview.summary.paguTotal}).`,
        });
      }
    }

    const statusReviu = statusPengesahan === 'DISAHKAN' ? 'LOLOS_REVIU' : statusPengesahan;
    db.prepare(
      `UPDATE arkas_pengesahan SET
        status_reviu = ?,
        status_pengesahan = ?,
        nomor_pengesahan = ?,
        tanggal_pengajuan = ?,
        tanggal_pengesahan = ?,
        peninjau_dinas = ?,
        catatan_reviu = ?,
        persen_honor = ?,
        updated_at = datetime('now', 'localtime')
       WHERE jenjang_id = ? AND tahun = ?`
    ).run(
      statusReviu,
      statusPengesahan,
      String(b.nomor_pengesahan || '').trim(),
      String(b.tanggal_pengajuan || new Date().toISOString().slice(0, 10)).trim(),
      statusPengesahan === 'DISAHKAN' ? String(b.tanggal_pengesahan || new Date().toISOString().slice(0, 10)).trim() : String(b.tanggal_pengesahan || '').trim(),
      String(b.peninjau_dinas || 'Tim BOSP Dinas Pendidikan Kabupaten').trim(),
      String(b.catatan_reviu || '').trim(),
      overview.summary.honorPct,
      jenjangId,
      tahun
    );
    logAudit(db, actor.id, 'PENGESAHAN_ARKAS', 'arkas_pengesahan', jenjangId, `Status pengesahan RKAS ${tahun} -> ${statusPengesahan}`, jenjangId);
    res.json({ ok: true });
  });

  app.get('/api/arkas/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      if (isMadinUlaOrWustha(db, jenjangId)) {
        return res.status(400).json({ error: MADIN_NO_ARKAS_ERROR });
      }
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const safeKode = String(jRow?.kode || 'LEMBAGA').replace(/[^a-zA-Z0-9_-]/g, '');
      const buf = await generateArkasPdf(db, jenjangId, tahun, tahap);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="Kertas_Kerja_ARKAS_${tahun}${stage.fileSuffix}_${safeKode}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/database/audit-korelasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const single = auditDatabaseCorrelation(db, jenjangId, tahun);
    const allJenjang =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? (db.prepare('SELECT id FROM jenjang ORDER BY id ASC').all() as Array<{ id: number }>).map((j) =>
            auditDatabaseCorrelation(db, j.id, tahun)
          )
        : [single];
    res.json({ current: single, all: allJenjang, tahun });
  });

  app.post('/api/database/repair-korelasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...ARKAS_WRITE_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const scopeAll = String(req.body?.allJenjang || '') === '1';
    if (scopeAll && actor.role !== 'SUPER_ADMIN_YAYASAN') {
      return res.status(403).json({ error: 'Sinkronisasi lintas seluruh lembaga hanya diizinkan untuk Super Admin Yayasan.' });
    }
    const ids = scopeAll
      ? (db.prepare('SELECT id FROM jenjang ORDER BY id ASC').all() as Array<{ id: number }>).map((j) => j.id)
      : [jenjangId];

    for (const jId of ids) {
      ensureArkasDefaultsForJenjang(db, jId, tahun);
      repairDatabaseCorrelation(db, jId, tahun);
      ensureAllSkUstadz(db, jId, tahun);
      ensureAllSkLembaga(db, jId, tahun);
    }
    logAudit(db, actor.id, 'REPAIR_KORELASI_DB', 'database', jenjangId, `Sinkronisasi & perbaikan korelasi database TA ${tahun} (${ids.join(',')})`, jenjangId);
    const current = auditDatabaseCorrelation(db, jenjangId, tahun);
    res.json({
      ok: true,
      tahun,
      current,
      all:
        actor.role === 'SUPER_ADMIN_YAYASAN'
          ? (db.prepare('SELECT id FROM jenjang ORDER BY id ASC').all() as Array<{ id: number }>).map((j) =>
              auditDatabaseCorrelation(db, j.id, tahun)
            )
          : [current],
    });
  });
}
