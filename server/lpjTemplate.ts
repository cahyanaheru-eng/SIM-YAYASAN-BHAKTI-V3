import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import {
  AlignmentType,
  BorderStyle,
  ImageRun,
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
import { STORAGE_DIR } from './db.ts';
import { drawUploadedKopPdf, makeUploadedKopWordNode } from './kopHelper.ts';
import {
  getTahapInfo,
  isMadinUlaOrWustha,
  matchesPencairanStage,
  normalizeReportTahap,
  shouldZeroPriorStage,
  type ReportTahap,
} from './reportStage.ts';

export const F4_LPJ_PORTRAIT: [number, number] = [612.12, 935.52];

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function terbilangAngkaLpj(n: number): string {
  const satuan = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  if (n < 12) return satuan[n];
  if (n < 20) return `${terbilangAngkaLpj(n - 10)} Belas`;
  if (n < 100) return `${terbilangAngkaLpj(Math.floor(n / 10))} Puluh ${terbilangAngkaLpj(n % 10)}`.trim();
  if (n < 200) return `Seratus ${terbilangAngkaLpj(n - 100)}`.trim();
  if (n < 1000) return `${terbilangAngkaLpj(Math.floor(n / 100))} Ratus ${terbilangAngkaLpj(n % 100)}`.trim();
  if (n < 2000) return `Seribu ${terbilangAngkaLpj(n - 1000)}`.trim();
  if (n < 1_000_000) return `${terbilangAngkaLpj(Math.floor(n / 1000))} Ribu ${terbilangAngkaLpj(n % 1000)}`.trim();
  if (n < 1_000_000_000) return `${terbilangAngkaLpj(Math.floor(n / 1_000_000))} Juta ${terbilangAngkaLpj(n % 1_000_000)}`.trim();
  if (n < 1_000_000_000_000) return `${terbilangAngkaLpj(Math.floor(n / 1_000_000_000))} Miliar ${terbilangAngkaLpj(n % 1_000_000_000)}`.trim();
  return `${terbilangAngkaLpj(Math.floor(n / 1_000_000_000_000))} Triliun ${terbilangAngkaLpj(n % 1_000_000_000_000)}`.trim();
}

export function terbilangRupiahLpj(amount: number): string {
  const n = Math.round(Number(amount) || 0);
  if (n === 0) return 'Nol Rupiah';
  const words = terbilangAngkaLpj(Math.abs(n)).replace(/\s+/g, ' ').trim();
  return `${n < 0 ? 'Minus ' : ''}${words} Rupiah`;
}

export function fmtRpComma(n: number | null | undefined): string {
  const v = Math.abs(Number(n || 0));
  if (v < 0.005) return '0,00';
  return v.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtRpTableCell(n: number | null | undefined): string {
  const v = Math.abs(Number(n || 0));
  if (v < 0.005) return '-';
  return v.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtRpDotDash(n: number | null | undefined): string {
  const v = Math.round(Math.abs(Number(n || 0)));
  const abs = v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp. ${abs},-`;
}

function fmtTglPanjangLpj(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  const d = parseInt(m[3], 10);
  const b = BULAN_ID[parseInt(m[2], 10) - 1] || m[2];
  return `${d} ${b} ${m[1]}`;
}

function resolveLocalFile(relOrAbs: string | null | undefined): string | null {
  if (!relOrAbs) return null;
  if (fs.existsSync(relOrAbs)) return relOrAbs;
  const fromStorage = path.join(STORAGE_DIR, relOrAbs.replace(/^\/+/, ''));
  if (fs.existsSync(fromStorage)) return fromStorage;
  return null;
}

function isImageFile(filePath: string | null): boolean {
  if (!filePath) return false;
  const ext = path.extname(filePath).toLowerCase();
  return ['.png', '.jpg', '.jpeg'].includes(ext);
}

function getImageType(filePath: string): 'png' | 'jpg' {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.png' ? 'png' : 'jpg';
}

function splitMadrasahNameForKop(rawName: string): { line1: string; line2: string; shortName: string } {
  const clean = (rawName || 'Madrasah Diniyah Miftahul Ulum').trim();
  const quoted = clean.match(/^(.*?)\s*[“"]([^”"]+)[”"]\s*$/);
  if (quoted && quoted[1].trim() && quoted[2].trim()) {
    return {
      line1: quoted[1].trim().toUpperCase(),
      line2: `“${quoted[2].trim().toUpperCase()}”`,
      shortName: quoted[2].trim(),
    };
  }
  const pkbmMatch = clean.match(/^(PKBM|Pusat\s+Kegiatan\s+Belajar\s+Masyarakat(?:\s*\(PKBM\))?)\s+(.+)$/i);
  if (pkbmMatch && pkbmMatch[2].trim()) {
    return {
      line1: 'PUSAT KEGIATAN BELAJAR MASYARAKAT (PKBM)',
      line2: `“${pkbmMatch[2].trim().toUpperCase()}”`,
      shortName: clean,
    };
  }
  const muMatch = clean.match(/^(Madrasah\s+Diniyah(?:\s+Takmiliyah)?(?:\s+Ula|\s+Wustha|\s+Ulya)?)\s+(.+)$/i);
  if (muMatch && muMatch[2].trim()) {
    return {
      line1: muMatch[1].trim().toUpperCase(),
      line2: `“${muMatch[2].trim().toUpperCase()}”`,
      shortName: clean,
    };
  }
  return {
    line1: clean.toUpperCase(),
    line2: '',
    shortName: clean,
  };
}

export interface LpjRincianItem {
  no: string;
  uraian: string;
  jumlah: number;
  isHeader?: boolean;
}

export interface LpjMasterData {
  tahun: number;
  tahunAjaran: string;
  tahap: ReportTahap;
  tahapLabel: string;
  saldoAwalTahap: number;
  jenjangKode: string;
  jenjangNama: string;
  isPkbm: boolean;
  isSmk: boolean;
  isFormalMadrasah: boolean;
  isPonpes: boolean;
  isMadinDiniyah: boolean;
  sumberDana: string;
  kepalaLabel: string;
  komiteLabel: string;
  profil: any;
  namaMadrasah: string;
  kopLine1: string;
  kopLine2: string;
  kopAlamat: string;
  kota: string;
  desa: string;
  kecamatan: string;
  kabupaten: string;
  provinsi: string;
  alamatLembaga: string;
  tanggalIso: string;
  tanggalPanjang: string;
  periodeLaporan: string;
  dinasTujuanLines: string[];
  alamatDinas: string;
  tahunBerdiri: string;
  nomorSuratPengantar: string;
  nomorSuratLaporan: string;
  totalDiterima: number;
  totalDiterimaTerbilang: string;
  bantuanSantri: number;
  bantuanGuru: number;
  jumlahTotal: number;
  rincianItems: LpjRincianItem[];
  logoPath: string | null;
  stempelPath: string | null;
  scanImages: Array<{ path: string; label: string }>;
}

function mapToBppdgsBucket(kodeKat: string, kodeAnggaran: string, namaKegiatan: string, uraian: string): number {
  const k = (kodeKat || '').trim();
  const ka = (kodeAnggaran || '').trim().toUpperCase();
  const rkbMatch = ka.match(/^RKB-0?([1-8])$/);
  if (rkbMatch) return Number(rkbMatch[1]);
  const txt = `${kodeAnggaran || ''} ${namaKegiatan || ''} ${uraian || ''}`.toLowerCase();

  // Exact category code priority first
  if (k === '5.1.10') return 8;
  if (k === '5.1.2') return 1;
  if (k === '5.1.1') return 2;
  if (k === '5.1.3' || k === '5.1.9') return 3;
  if (k === '5.1.4') return 4;
  if (k === '5.1.6') return 6;
  if (k === '5.1.5' || k === '5.1.7') return 5;
  if (k === '5.1.8') {
    return /atk|manajemen|insentif|bendahara|penanggungjawab|surat\s*menyurat|penyusunan\s*laporan|operasional\s*dan\s*manajemen|bppdgs/.test(txt)
      ? 7
      : 5;
  }

  // Fallback keyword classification
  if (/ustadz|guru|honorarium|bantuan\s*transport.*guru/.test(txt)) return 8;
  if (/buku\s*teks|kitab|perpustakaan|inventaris\s*madrasah/.test(txt)) return 1;
  if (/santri\s*baru|ppdb|formulir\s*pendaftaran|penerimaan\s*santri/.test(txt)) return 2;
  if (/penggandaan\s*bahan|soal|ujian|ulangan/.test(txt)) return 4;
  if (/pembelajaran|remidial|pengayaan|peraga|olahraga|kesenian|lomba|multimedia/.test(txt)) return 3;
  if (/peningkatan\s*mutu|pelatihan|workshop|kkg|mgmp|profesi\s*ustadz/.test(txt)) return 6;
  if (/atk|manajemen\s*pengelolaan|insentif|bendahara|penanggungjawab|surat\s*menyurat|penyusunan\s*laporan|operasional\s*dan\s*manajemen|bppdgs/.test(txt)) return 7;
  return 5;
}

export function buildLpjMasterData(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): LpjMasterData {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const taRow = db.prepare('SELECT tahun_ajaran FROM tahun_anggaran WHERE tahun = ? LIMIT 1').get(tahun) as
    | { tahun_ajaran?: string }
    | undefined;
  const tahunAjaran = taRow?.tahun_ajaran || `${tahun}/${tahun + 1}`;
  const jenjangRow = db.prepare('SELECT id, kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as
    | { id: number; kode: string; nama: string }
    | undefined;
  const jenjangKode = (jenjangRow?.kode || (jenjangId === 7 ? 'PONPES' : jenjangId === 6 ? 'SMK' : jenjangId === 5 ? 'MA' : jenjangId === 4 ? 'MTS' : jenjangId === 3 ? 'PKBM' : jenjangId === 2 ? 'WST' : 'ULA')).toUpperCase();
  const jenjangNama = jenjangRow?.nama || 'Madrasah Diniyah Miftahul Ulum';
  const isPkbm = jenjangKode === 'PKBM';
  const isSmk = jenjangKode === 'SMK';
  const isPonpes = jenjangKode === 'PONPES';
  const isFormalMadrasah = jenjangKode === 'MTS' || jenjangKode === 'MA';
  const isMadinDiniyah = isMadinUlaOrWustha(db, jenjangId);
  const kepalaLabel = isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : isPonpes ? 'Pimpinan Pondok Pesantren' : 'Kepala Madrasah';
  const komiteLabel = isPkbm ? 'Ketua Komite PKBM' : isSmk ? 'Ketua Komite Sekolah' : isPonpes ? 'Pengurus Pondok Pesantren' : 'Ketua Komite Madrasah';
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const pagus = db.prepare('SELECT * FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').all(tahun, jenjangId) as any[];
  let rkbRow: any = undefined;
  try {
    rkbRow = db
      .prepare(
        `SELECT * FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ? AND tahap IN (?, 'TAHUNAN')
         ORDER BY CASE WHEN tahap = ? THEN 0 ELSE 1 END LIMIT 1`
      )
      .get(jenjangId, tahun, stage.tahap, stage.tahap);
  } catch {
    rkbRow = undefined;
  }
  const rawSumberPagu = String(pagus[0]?.sumber_dana || '').trim();
  const resolvedSumberDana =
    String(rkbRow?.sumber_dana || '').trim() ||
    (rawSumberPagu && !/^BOS Madrasah Diniyah$/i.test(rawSumberPagu) ? rawSumberPagu : '') ||
    `Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi ${(profil.provinsi || 'Jawa Timur').trim()}`;
  const allPencairans = db
    .prepare("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan ASC, id ASC")
    .all(jenjangId, tahun) as any[];
  const pencairans = allPencairans.filter((p) => matchesPencairanStage(p, stage));
  const alokasis = db
    .prepare(
      `SELECT a.*, k.kode_kategori, k.nama_kategori
       FROM alokasi_anggaran a
       LEFT JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?
       ORDER BY a.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const allTrxs = db
    .prepare(
      `SELECT t.*, k.kode_kategori, k.nama_kategori, a.kode_anggaran, a.nama_kegiatan as alok_nama
       FROM transaksi t
       LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, t.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const trxs = allTrxs.filter((t) => stage.matchesDate(t.tanggal));
  const allDoks = db
    .prepare(
      `SELECT d.*, t.nomor_transaksi, t.uraian as trx_uraian, t.tanggal as trx_tanggal
       FROM dokumen_pendukung d
       JOIN transaksi t ON t.id = d.transaksi_id
       WHERE t.jenjang_id = ? AND t.tahun = ?
       ORDER BY d.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const doks = allDoks.filter((d) => stage.matchesDate(d.trx_tanggal));

  let saldoAwalTahap = 0;
  if (stage.tahap === 'TAHAP_2' && !shouldZeroPriorStage(db, jenjangId, tahun)) {
    const priorBku = db
      .prepare(
        `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as s
         FROM buku_kas
         WHERE jenjang_id = ? AND tahun = ? AND jenis_buku = 'BKU' AND tanggal < ?`
      )
      .get(jenjangId, tahun, stage.startIso) as { s: number } | undefined;
    saldoAwalTahap = Number(priorBku?.s || 0);
  }

  const totalPencairan = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
  const totalPagu = pagus.reduce((s, p) => s + Number(p.pagu || 0), 0);
  const totalPenerimaanTrx = trxs
    .filter((t) => t.jenis_transaksi === 'PENERIMAAN')
    .reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);

  const pengeluaranTrxs = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN');
  const buckets: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
  const ustadzNotes: string[] = [];

  if (pengeluaranTrxs.length > 0) {
    for (const t of pengeluaranTrxs) {
      const b = mapToBppdgsBucket(t.kode_kategori, t.kode_anggaran, t.alok_nama || t.nama_kegiatan, t.uraian);
      buckets[b] += Number(t.total_dibayar || t.jumlah || 0);
      if (b === 8 && t.uraian) ustadzNotes.push(String(t.uraian).trim());
    }
  } else if (stage.tahap === 'TAHUNAN' && alokasis.length > 0) {
    for (const a of alokasis) {
      const b = mapToBppdgsBucket(a.kode_kategori, a.kode_anggaran, a.nama_kegiatan, a.uraian);
      buckets[b] += Number(a.jumlah_anggaran || 0);
      if (b === 8 && (a.uraian || a.nama_kegiatan)) ustadzNotes.push(String(a.uraian || a.nama_kegiatan).trim());
    }
  }

  const bantuanSantri = buckets[1] + buckets[2] + buckets[3] + buckets[4] + buckets[5] + buckets[6] + buckets[7];
  const bantuanGuru = buckets[8];
  const jumlahTotal = bantuanSantri + bantuanGuru;

  const totalDiterima =
    stage.tahap === 'TAHUNAN'
      ? totalPencairan > 0
        ? totalPencairan
        : totalPenerimaanTrx > 0
          ? totalPenerimaanTrx
          : totalPagu > 0
            ? totalPagu
            : jumlahTotal
      : totalPencairan > 0
        ? totalPencairan
        : totalPenerimaanTrx > 0
          ? totalPenerimaanTrx
          : jumlahTotal;

  const ustadzDetail = isPkbm
    ? `Honorarium Tutor & Tenaga Kependidikan Non-ASN (Maks 40%): ${ustadzNotes[0] || `Pembayaran honorarium tutor Paket A/B/C & pengelola BOSP ${tahun}`}`
    : isSmk
      ? `Pembayaran Honorarium Guru & Tenaga Kependidikan Non-ASN Sekolah: ${ustadzNotes[0] || `Pembayaran honorarium guru & tendik SMK tahun ${tahun}`}`
      : isFormalMadrasah
        ? `Pembayaran Honorarium Guru & Tenaga Kependidikan Madrasah: ${ustadzNotes[0] || `Pembayaran honorarium guru & tenaga kependidikan tahun ${tahun}`}`
        : ustadzNotes.length > 0
          ? `Bantuan untuk ustadz : ${ustadzNotes[0]}`
          : 'Bantuan untuk ustadz : Pembayaran honorarium / transport guru diniyah';

  const rincianItems: LpjRincianItem[] = isPkbm
    ? [
        { no: 'A.', uraian: 'Penggunaan Dana BOP Kesetaraan untuk Kegiatan Pembelajaran Warga Belajar (Paket A/B/C):', jumlah: 0, isHeader: true },
        { no: '1', uraian: 'Pengembangan perpustakaan, pengadaan modul pembelajaran kesetaraan Paket A/B/C dan buku literasi', jumlah: buckets[1] },
        { no: '2', uraian: 'Pelaksanaan kegiatan penerimaan warga belajar baru (PPDB Kesetaraan) dan pendataan Dapodik', jumlah: buckets[2] },
        {
          no: '3',
          uraian:
            'Pelaksanaan kegiatan pembelajaran tutorial, keterampilan vokasi kewirausahaan, bahan praktik, dan pengayaan warga belajar',
          jumlah: buckets[3],
        },
        {
          no: '4',
          uraian: 'Pelaksanaan kegiatan asesmen nasional (ANBK), evaluasi pembelajaran, dan Uji Pendidikan Kesetaraan (UPK)',
          jumlah: buckets[4],
        },
        {
          no: '5',
          uraian:
            `Pelaksanaan administrasi kegiatan satuan pendidikan (ATK, manajemen ARKAS ${tahun}, langganan daya listrik, air, internet, serta pemeliharaan sarpras ruang tutorial)`,
          jumlah: buckets[5] + buckets[7],
        },
        {
          no: '6',
          uraian:
            'Pengembangan profesi pendidik/tutor kesetaraan dan tenaga kependidikan dalam implementasi Kurikulum Merdeka',
          jumlah: buckets[6],
        },
        { no: 'B.', uraian: 'Pembayaran Honorarium Pendidik/Tutor Non-ASN (Permendikdasmen No. 8 Tahun 2026):', jumlah: 0, isHeader: true },
        { no: '7', uraian: ustadzDetail, jumlah: buckets[8] },
      ]
    : isSmk
      ? [
          { no: 'A.', uraian: 'Penggunaan Dana BOS/BOSP Sekolah Menengah Kejuruan (SMK):', jumlah: 0, isHeader: true },
          { no: '1', uraian: 'Pengembangan perpustakaan, bahan ajar kejuruan, dan buku referensi sekolah', jumlah: buckets[1] },
          { no: '2', uraian: 'Pelaksanaan kegiatan Penerimaan Peserta Didik Baru (SPMB/PPDB) dan pendataan Dapodik', jumlah: buckets[2] },
          {
            no: '3',
            uraian:
              'Kegiatan pembelajaran, praktik bengkel/laboratorium kejuruan, Uji Kompetensi Keahlian (UKK), PKL/Prakerin, serta ekstrakurikuler siswa',
            jumlah: buckets[3],
          },
          {
            no: '4',
            uraian: 'Pelaksanaan asesmen nasional (ANBK), asesmen sumatif, dan evaluasi pembelajaran sekolah',
            jumlah: buckets[4],
          },
          {
            no: '5',
            uraian: `Pelaksanaan administrasi kegiatan sekolah (ATK, ARKAS ${tahun}, langganan daya dan jasa, serta pemeliharaan sarana prasarana sekolah)`,
            jumlah: buckets[5] + buckets[7],
          },
          {
            no: '6',
            uraian: 'Pengembangan profesi guru kejuruan dan tenaga kependidikan (MGMP/workshop kompetensi)',
            jumlah: buckets[6],
          },
          { no: 'B.', uraian: 'Pembayaran Honorarium Guru & Tenaga Kependidikan Non-ASN:', jumlah: 0, isHeader: true },
          { no: '7', uraian: ustadzDetail, jumlah: buckets[8] },
        ]
      : isFormalMadrasah
        ? [
            { no: 'A.', uraian: 'Penggunaan Dana BOS Madrasah untuk Kegiatan Operasional Pembelajaran:', jumlah: 0, isHeader: true },
            { no: '1', uraian: 'Pengembangan perpustakaan dan pengadaan buku teks pelajaran / referensi madrasah', jumlah: buckets[1] },
            { no: '2', uraian: 'Kegiatan Penerimaan Peserta Didik Baru Madrasah (PPDBM) dan pendataan EMIS', jumlah: buckets[2] },
            {
              no: '3',
              uraian:
                'Kegiatan pembelajaran, ekstrakurikuler, remedial, pengayaan, praktikum, olahraga, kesenian, dan lomba madrasah',
              jumlah: buckets[3],
            },
            {
              no: '4',
              uraian: 'Pelaksanaan asesmen madrasah, ANBK, ujian semester, serta penggandaan bahan evaluasi',
              jumlah: buckets[4],
            },
            {
              no: '5',
              uraian: 'Pengelolaan administrasi kegiatan madrasah, ATK, langganan daya & jasa, konsumsi rapat, serta pemeliharaan sarpras madrasah',
              jumlah: buckets[5] + buckets[7],
            },
            {
              no: '6',
              uraian: 'Pengembangan profesi guru dan tenaga kependidikan madrasah (KKG/MGMP/workshop)',
              jumlah: buckets[6],
            },
            { no: 'B.', uraian: 'Pembayaran Honorarium Guru & Tenaga Kependidikan Non-PNS:', jumlah: 0, isHeader: true },
            { no: '7', uraian: ustadzDetail, jumlah: buckets[8] },
          ]
        : [
        { no: 'A.', uraian: 'Bantuan untuk santri dipergunakan :', jumlah: 0, isHeader: true },
        { no: '1', uraian: 'Pembelian atau pengadaan buku teks pelajaran untuk inventaris madrasah dan Boleh dipinjamkan kepada Siswa', jumlah: buckets[1] },
        { no: '2', uraian: 'Kegiatan dalam rangka penerimaan santri baru.Untuk administrasi pendaftaran, pendftaran ulang, penggandaan', jumlah: buckets[2] },
        {
          no: '3',
          uraian:
            'Kegiatan pembelajaran dan proses belajar mengajar, remidial, pengayaan, pemantapan persiapan ujian, olahraga, kesenian, pembelian dan pengadaan bahan, bantu ajar, peraga, membiayai pendaftaran, transportasi dan pengadaan konsumsi dalam rangka mengikuti lomba',
          jumlah: buckets[3],
        },
        {
          no: '4',
          uraian: 'Penggandaan bahan pembelajaran, surat, soal untuk ujian atau ulangan, berkas madrasah baik itu umum atau administrasi',
          jumlah: buckets[4],
        },
        {
          no: '5',
          uraian:
            'Penggandaan dan pembelian bahan habis pakai pengelolaan administrasi madrasah, pembelajaran, abonemen koran,majalah, minuman atau makanan ringan kebutuhan sehari-hari di madrasah, konsumsi rapat pengurus madrasah dengan orang tua santri atau komite',
          jumlah: buckets[5],
        },
        {
          no: '6',
          uraian:
            'Kegiatan peningkatan mutu pendidik yaitu pembiayaan pengembangan profesi ustadz seperti mengikutkan pelatihan berupa bantuan transport dan konsumsi',
          jumlah: buckets[6],
        },
        {
          no: '7',
          uraian:
            'Kegiatan operasional dan manajemen pengelolaan BPPDGS di lembaga, berupa pembelian ATK, penggandaan bahan dan berkas, biaya surat menyurat, uang insentif dan transport bagi bendahara dan penanggungjawab dana, pengadministrasian keuangan, penyusunan laporan dan penyampaian laporan pelaksanaan program kegiatan BPPDGS di madrasah.',
          jumlah: buckets[7],
        },
        { no: '8', uraian: ustadzDetail, jumlah: buckets[8] },
      ];

  const namaMadrasah = (profil.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum').trim();
  const { line1, line2 } = splitMadrasahNameForKop(namaMadrasah);
  const desa = (profil.desa || '').trim();
  const kecamatan = (profil.kecamatan || '').trim();
  const kabupaten = (profil.kabupaten || '').trim();
  const provinsi = (profil.provinsi || 'Jawa Timur').trim();
  const alamatLembaga = (profil.alamat || '').trim();
  const telepon = (profil.telepon || '').trim();

  const alamatParts = [
    alamatLembaga || (desa ? `Ds. ${desa}` : ''),
    desa && alamatLembaga && !alamatLembaga.toLowerCase().includes(desa.toLowerCase()) ? `Ds. ${desa}` : '',
    kecamatan ? `Kec. ${kecamatan}` : '',
    kabupaten ? `Kab. ${kabupaten}` : '',
  ].filter(Boolean);
  const kopAlamat = `Alamat : ${alamatParts.join(' ') || '-'}${telepon ? `  Telp. ${telepon}` : ''}`;

  const kota = kabupaten || kecamatan || 'Madrasah';
  const rawProfilDate = (profil.tanggal_laporan || '').trim();
  const tanggalIso =
    stage.tahap === 'TAHAP_1'
      ? (stage.matchesDate(rawProfilDate) ? rawProfilDate : `${tahun}-06-30`)
      : stage.tahap === 'TAHAP_2'
        ? (stage.matchesDate(rawProfilDate) ? rawProfilDate : `${tahun}-12-31`)
        : rawProfilDate || `${tahun}-12-31`;
  const tanggalPanjang = fmtTglPanjangLpj(tanggalIso);
  const periodeLaporan =
    stage.tahap === 'TAHUNAN'
      ? (profil.periode_laporan || '').trim() || stage.periodeLong
      : stage.periodeLong;
  const rawDinas = (profil.dinas_tujuan || '').trim() || 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas';
  const dinasTujuanLines = rawDinas.includes('Cq.')
    ? [rawDinas.split('Cq.')[0].trim(), `Cq. ${rawDinas.split('Cq.')[1].trim()}`]
    : [rawDinas];

  const scanImages: Array<{ path: string; label: string }> = [];
  for (const p of pencairans) {
    const resolved = resolveLocalFile(p.bukti_path);
    if (resolved && isImageFile(resolved)) {
      scanImages.push({ path: resolved, label: `${p.tahap} (${p.nomor_sp2d})` });
    }
  }
  for (const d of doks) {
    const jd = String(d.jenis_dokumen || '').toUpperCase();
    const ket = String(d.keterangan || '').toLowerCase();
    if (jd.includes('TABUNGAN') || jd.includes('PENCAIRAN') || jd.includes('REKENING') || ket.includes('pengambilan') || ket.includes('tabungan')) {
      const resolved = resolveLocalFile(d.lokasi_file);
      if (resolved && isImageFile(resolved) && !scanImages.some((s) => s.path === resolved)) {
        scanImages.push({ path: resolved, label: d.nama_file || d.jenis_dokumen });
      }
    }
  }

  return {
    tahun,
    tahunAjaran,
    tahap: stage.tahap,
    tahapLabel: stage.label,
    saldoAwalTahap,
    jenjangKode,
    jenjangNama,
    isPkbm,
    isSmk,
    isFormalMadrasah,
    isPonpes,
    isMadinDiniyah,
    sumberDana: resolvedSumberDana,
    kepalaLabel,
    komiteLabel,
    profil,
    namaMadrasah,
    kopLine1: line1,
    kopLine2: line2,
    kopAlamat,
    kota,
    desa,
    kecamatan,
    kabupaten,
    provinsi,
    alamatLembaga,
    tanggalIso,
    tanggalPanjang,
    periodeLaporan,
    dinasTujuanLines,
    alamatDinas: (profil.alamat_dinas || '').trim(),
    tahunBerdiri: (profil.tahun_berdiri || '').trim(),
    nomorSuratPengantar: (profil.nomor_surat_pengantar || '').trim(),
    nomorSuratLaporan: (profil.nomor_surat_laporan || '').trim(),
    totalDiterima,
    totalDiterimaTerbilang: terbilangRupiahLpj(totalDiterima),
    bantuanSantri,
    bantuanGuru,
    jumlahTotal,
    rincianItems,
    logoPath: resolveLocalFile(profil.logo_path),
    stempelPath: resolveLocalFile(profil.stempel_path),
    scanImages,
  };
}

function drawKopLpjPdf(doc: PDFKit.PDFDocument, data: LpjMasterData, topY = 44): number {
  const pageW = doc.page.width;
  const left = 64;
  const right = pageW - 60;
  const uploadedY = drawUploadedKopPdf(doc, data.profil?.kop_surat_path, left, right, topY, 92);
  if (uploadedY !== null) {
    return uploadedY + 6;
  }
  const textLeft = data.logoPath && isImageFile(data.logoPath) ? left + 74 : left;
  const textW = right - textLeft;

  if (data.logoPath && isImageFile(data.logoPath)) {
    try {
      doc.image(data.logoPath, left, topY + 2, { fit: [64, 64] });
    } catch {
      // ignore invalid image
    }
  }

  doc.fillColor('#000000').font('Times-Bold').fontSize(12.5).text(data.kopLine1, textLeft, topY + 4, {
    width: textW,
    align: 'center',
  });
  if (data.kopLine2) {
    doc.font('Times-Bold').fontSize(17.5).text(data.kopLine2, textLeft, topY + 23, {
      width: textW,
      align: 'center',
    });
  }
  doc.font('Times-Italic').fontSize(9).text(data.kopAlamat, textLeft, data.kopLine2 ? topY + 48 : topY + 28, {
    width: textW,
    align: 'center',
  });

  const ruleY = topY + 66;
  doc.moveTo(left, ruleY).lineTo(right, ruleY).lineWidth(2.4).strokeColor('#000000').stroke();
  doc.moveTo(left, ruleY + 3).lineTo(right, ruleY + 3).lineWidth(0.75).strokeColor('#000000').stroke();
  return ruleY + 20;
}

function drawRightSignatureLpjPdf(
  doc: PDFKit.PDFDocument,
  data: LpjMasterData,
  y: number,
  options: { showDate: boolean; jabatanLine: string; extraLines?: number } = { showDate: true, jabatanLine: '' }
) {
  const sigX = 325;
  const sigW = 225;
  let curY = y;
  doc.fillColor('#000000').font('Times-Roman').fontSize(11);
  if (options.showDate) {
    doc.text(`${data.kota},  ${data.tanggalPanjang}`, sigX, curY, { width: sigW, align: 'left' });
    curY += 15;
  }
  doc.text(options.jabatanLine || `Kepala ${data.namaMadrasah}`, sigX, curY, { width: sigW, align: 'left' });
  if (data.stempelPath && isImageFile(data.stempelPath)) {
    try {
      doc.image(data.stempelPath, sigX + 12, curY + 14, { fit: [64, 64] });
    } catch {
      // ignore
    }
  }
  curY += options.extraLines ?? 78;
  const kepala = (data.profil?.nama_kepala || '..............................').toUpperCase();
  doc.font('Times-Bold').fontSize(11).text(kepala, sigX, curY, {
    width: sigW,
    align: 'left',
    underline: true,
  });
}

export function renderLpjMasterPagesOnPdfDoc(
  doc: PDFKit.PDFDocument,
  data: LpjMasterData,
  selected: Set<string>,
  tocEntries: Array<{ title: string; pageIndex: number }>,
  currentPageIndex: () => number,
  customPdfHandler?: (sectionKey: string, doc: PDFKit.PDFDocument, data: LpjMasterData) => boolean
) {
  const left = 68;
  const right = F4_LPJ_PORTRAIT[0] - 62;
  const width = right - left;
  let hasStartedPage = false;

  const ensureNewPage = () => {
    if (!hasStartedPage) {
      hasStartedPage = true;
      return;
    }
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  };

  // HALAMAN 1: COVER LPJ
  if (selected.has('COVER_LPJ')) {
    ensureNewPage();
    tocEntries.push({
      title: data.isPkbm
        ? 'Sampul Depan / Cover LPJ BOSP PKBM (Hal. 1)'
        : data.isSmk
          ? 'Sampul Depan / Cover LPJ BOS/BOSP SMK (Hal. 1)'
          : data.isFormalMadrasah
            ? `Sampul Depan / Cover LPJ BOS ${data.jenjangKode} (Hal. 1)`
            : 'Sampul Depan / Cover LPJ BPPDGS (Hal. 1)',
      pageIndex: currentPageIndex(),
    });
    if (customPdfHandler?.('COVER_LPJ', doc, data)) {
      // handled by custom draft
    } else {
    doc.rect(45, 58, F4_LPJ_PORTRAIT[0] - 90, F4_LPJ_PORTRAIT[1] - 102).lineWidth(1.8).strokeColor('#1E3A8A').stroke();

    doc.fillColor('#000000').font('Times-Bold').fontSize(13);
    const stageBanner = data.tahap !== 'TAHUNAN' ? [`PERIODE : ${data.periodeLaporan.toUpperCase()}`] : [];
    const coverLines = [
      ...(data.isPkbm
        ? [
            'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)',
            'DANA BANTUAN OPERASIONAL PENYELENGGARAAN',
            'PENDIDIKAN KESETARAAN (BOP KESETARAAN / BOSP)',
            `TERINTEGRASI ARKAS TAHUN ${data.tahun} (PERMENDIKDASMEN NO. 8/2026)`,
            `DINAS PENDIDIKAN KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`,
            `TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`,
          ]
        : data.isSmk
          ? [
              'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)',
              'DANA BANTUAN OPERASIONAL SATUAN PENDIDIKAN (BOSP / BOS SMK)',
              'SEKOLAH MENENGAH KEJURUAN',
              `TERINTEGRASI ARKAS TAHUN ${data.tahun} (PERMENDIKDASMEN NO. 8/2026)`,
              `DINAS PENDIDIKAN PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`,
              `TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`,
            ]
          : data.isFormalMadrasah
            ? [
                'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)',
                'DANA BANTUAN OPERASIONAL SEKOLAH (BOS MADRASAH)',
                `${data.jenjangKode === 'MA' ? 'MADRASAH ALIYAH' : 'MADRASAH TSANAWIYAH'}`,
                `KEMENTERIAN AGAMA KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`,
                `PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`,
                `TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`,
              ]
            : [
                'LAPORAN PERTANGGUNGJAWABAN (LPJ)',
                'BANTUAN PENYELENGGARAAN PENDIDIKAN DINIYAH',
                'DAN GURU SWASTA (BPPDGS)',
                'SUMBERDANA BANTUAN KEUANGAN KHUSUS (BKK)',
                `PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`,
                `TAHUN ${data.tahun} (${data.tahunAjaran})`,
              ]),
      ...stageBanner,
    ];
    let cy = 114;
    for (const ln of coverLines) {
      doc.text(ln, left, cy, { width, align: 'center' });
      cy += 18;
    }

    if (data.logoPath && isImageFile(data.logoPath)) {
      try {
        doc.image(data.logoPath, F4_LPJ_PORTRAIT[0] / 2 - 96, 290, { fit: [192, 192] });
      } catch {
        // ignore
      }
    }

    const metaPairs: Array<[string, string]> = [
      ['PERIODE PELAPORAN', data.periodeLaporan.toUpperCase()],
      ['NAMA LEMBAGA', (data.namaMadrasah || '-').toUpperCase()],
      ['ALAMAT LEMBAGA', (data.alamatLembaga || '-').toUpperCase()],
      ['DESA', (data.desa || '-').toUpperCase()],
      ['KECAMATAN', (data.kecamatan || '-').toUpperCase()],
      ['KABUPATEN', (data.kabupaten || '-').toUpperCase()],
    ];
    let my = 695;
    doc.font('Times-Bold').fontSize(11);
    for (const [k, v] of metaPairs) {
      const valTxt = `:  ${v}`;
      const rowH = Math.max(20, doc.heightOfString(valTxt, { width: width - 170 }) + 6);
      doc.text(k, left + 2, my, { width: 162 });
      doc.text(valTxt, left + 166, my, { width: width - 170 });
      my += rowH;
    }
    }
  }

  // HALAMAN 2: SURAT PENGANTAR
  if (selected.has('SURAT_PENGANTAR')) {
    ensureNewPage();
    tocEntries.push({ title: 'Surat Pengantar LPJ (Hal. 2)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('SURAT_PENGANTAR', doc, data)) {
    let y = drawKopLpjPdf(doc, data, 44);

    doc.fillColor('#000000').font('Times-Bold').fontSize(12.5).text('SURAT PENGANTAR', left, y, {
      width,
      align: 'center',
      underline: true,
    });
    y += 16;
    doc.font('Times-Roman').fontSize(10.5).text(`Nomor : ${data.nomorSuratPengantar || '...................................'}`, left, y, {
      width,
      align: 'center',
    });
    y += 28;

    const toX = 355;
    doc.font('Times-Roman').fontSize(10.5);
    doc.text('Kepada :', toX, y);
    y += 14;
    data.dinasTujuanLines.forEach((dl, idx) => {
      const lineTxt = idx === 0 && !/^yth\.?\s/i.test(dl) ? `Yth. ${dl}` : dl;
      doc.text(lineTxt, toX, y);
      y += 14;
    });
    doc.text(`Kabupaten ${data.kabupaten || '..................'}`, toX, y);
    y += 14;
    doc.text('Di', toX, y);
    y += 14;
    doc.text((data.kabupaten || '..................').toUpperCase(), toX, y, { underline: true });
    y += 34;

    const colW = [32, 224, 92, 134];
    const hdrs = ['NO', 'JENIS SURAT YANG DIKIRIM', 'JUMLAH', 'KETERANGAN'];
    const hdrH = 30;
    let cx = left;
    doc.font('Times-Bold').fontSize(10);
    hdrs.forEach((h, i) => {
      doc.rect(cx, y, colW[i], hdrH).lineWidth(0.75).strokeColor('#000000').stroke();
      doc.text(h, cx + 4, y + 10, { width: colW[i] - 8, align: 'center' });
      cx += colW[i];
    });
    y += hdrH;

    const jenisTxt = data.isPkbm
      ? `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) ARKAS Tahun ${data.tahun} mengacu Permendikdasmen Nomor 8 Tahun 2026 ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`
      : `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana ${data.sumberDana} Tahun ${data.tahun} ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`;
    const ketTxt = 'Dikirim dengan hormat sebagai laporan untuk menjadikan periksa';
    doc.font('Times-Roman').fontSize(10);
    const bodyH = Math.max(125, doc.heightOfString(jenisTxt, { width: colW[1] - 12, lineGap: 3 }) + 22);

    cx = left;
    colW.forEach((cw) => {
      doc.rect(cx, y, cw, bodyH).lineWidth(0.75).strokeColor('#000000').stroke();
      cx += cw;
    });
    doc.text('1', left + 4, y + 10, { width: colW[0] - 8, align: 'center' });
    doc.text(jenisTxt, left + colW[0] + 6, y + 10, { width: colW[1] - 12, align: 'justify', lineGap: 3 });
    doc.text('1(satu) bendel', left + colW[0] + colW[1] + 5, y + 10, { width: colW[2] - 10, align: 'left' });
    doc.text(ketTxt, left + colW[0] + colW[1] + colW[2] + 6, y + 10, { width: colW[3] - 12, align: 'left', lineGap: 3 });

    y += bodyH + 60;
    drawRightSignatureLpjPdf(doc, data, y, { showDate: true, jabatanLine: `Kepala ${data.namaMadrasah}`, extraLines: 72 });
    }
  }

  // HALAMAN 3: SURAT LAPORAN PERTANGGUNGJAWABAN BPPDGS
  if (selected.has('SURAT_LAPORAN')) {
    ensureNewPage();
    tocEntries.push({ title: 'Surat Laporan LPJ BPPDGS (Hal. 3)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('SURAT_LAPORAN', doc, data)) {
    let y = drawKopLpjPdf(doc, data, 44);

    doc.fillColor('#000000').font('Times-Roman').fontSize(10.5);
    doc.text(`${data.kota},  ${data.tanggalPanjang}`, left, y, { width, align: 'right' });
    y += 22;

    doc.text('Nomor', left, y).text(`: ${data.nomorSuratLaporan || '...................................'}`, left + 70, y);
    y += 16;
    doc.text('Lamp.', left, y).text(': 1 Bendel', left + 70, y);
    y += 16;
    doc.text('Perihal', left, y);
    const stageSuffixText = data.tahap !== 'TAHUNAN' ? ` — ${data.periodeLaporan}` : '';
    doc.font('Times-Bold').text(
      data.isPkbm
        ? `: Laporan Pertanggungjawaban BOSP (BOP Kesetaraan) & ARKAS ${data.tahun}${stageSuffixText}`
        : data.isSmk
          ? `: Laporan Pertanggungjawaban Dana BOS / BOSP SMK & ARKAS ${data.tahun}${stageSuffixText}`
          : data.isFormalMadrasah
            ? `: Laporan Pertanggungjawaban Dana BOS Madrasah Tahun ${data.tahun}${stageSuffixText}`
            : `: Laporan Pertanggungjawaban BPPDGS tahun ${data.tahun}${stageSuffixText}`,
      left + 70,
      y,
      { underline: true, width: width - 70 }
    );
    y += 32;

    doc.font('Times-Roman').fontSize(10.5);
    doc.text('Kepada', left, y);
    y += 16;
    doc.text(
      data.isPkbm
        ? `Yth. Kepala Dinas Pendidikan Kabupaten ${data.kabupaten || '..................'}`
        : data.isSmk
          ? `Yth. Kepala Dinas Pendidikan Provinsi ${data.provinsi || 'Jawa Timur'}`
          : data.isFormalMadrasah
            ? `Yth. Kepala Kantor Kementerian Agama Kabupaten ${data.kabupaten || '..................'}`
            : `Yth. Bupati ${data.kabupaten || '..................'}`,
      left,
      y
    );
    y += 16;
    doc.text(
      data.isPkbm
        ? 'c.q. Bidang PAUD dan Pendidikan Nonformal (PNF)'
        : data.isSmk
          ? `c.q. Cabang Dinas Pendidikan Wilayah Kabupaten ${data.kabupaten || '..................'}`
          : data.isFormalMadrasah
            ? 'c.q. Seksi Pendidikan Madrasah (Pendma)'
            : 'c.q. Kepala Dinas Pendidikan',
      left + 28,
      y
    );
    y += 16;
    if (data.alamatDinas) {
      doc.text(data.alamatDinas, left + 28, y);
      y += 16;
    }
    doc.text('di', left + 28, y);
    y += 16;
    doc.font('Times-Bold').text((data.kabupaten || '..................').toUpperCase(), left + 28, y, { underline: true });
    y += 32;

    doc.font('Times-Roman').fontSize(10.5).text('Kami yang bertanda tangan dibawah ini:', left, y);
    y += 18;
    doc.text('Nama', left, y).text(`: ${data.profil?.nama_kepala || '..............................'}`, left + 96, y);
    y += 16;
    doc.text('Jabatan', left, y).text(`: Kepala ${data.namaMadrasah}`, left + 96, y);
    y += 16;
    doc.text('Alamat', left, y).text(`: Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}`, left + 96, y);
    y += 15;
    doc.text(`Kabupaten ${data.kabupaten || '-'}`, left + 104, y);
    y += 28;

    doc.text('Dengan ini melaporkan bahwa :', left, y);
    y += 18;
    const saldoCarryNote = data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0
      ? ` dengan saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}`
      : '';
    const p1 = data.isPkbm
      ? `Telah menerima dan merealisasikan dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui mekanisme ARKAS ${data.tahun}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${saldoCarryNote}.`
      : `Telah menerima dana ${data.sumberDana} periode ${data.periodeLaporan}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${saldoCarryNote}.`;
    doc.text('1.', left + 6, y);
    doc.text(p1, left + 24, y, { width: width - 24, align: 'justify', lineGap: 4 });
    y += doc.heightOfString(p1, { width: width - 24, lineGap: 4 }) + 10;

    const p2 = data.isPkbm
      ? `Dana tersebut telah dipergunakan untuk operasional penyelenggaraan Pendidikan Kesetaraan (Paket A, B, dan C) pada periode ${data.periodeLaporan} sesuai RKAS ARKAS Tahun ${data.tahun} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026.`
      : `Dana tersebut telah dipergunakan untuk operasional penyelenggaraan pendidikan pada periode ${data.periodeLaporan} sesuai dengan rencana anggaran dan biaya yang ditetapkan pada tahun ${data.tahun}.`;
    doc.text('2.', left + 6, y);
    doc.text(p2, left + 24, y, { width: width - 24, align: 'justify', lineGap: 4 });
    y += doc.heightOfString(p2, { width: width - 24, lineGap: 4 }) + 12;

    doc.text('Demikian laporan ini disampaikan, untuk dipergunakan sebagaimana mestinya', left, y, { width, align: 'justify', lineGap: 4 });
    y += 36;
    drawRightSignatureLpjPdf(doc, data, y, { showDate: false, jabatanLine: `Kepala ${data.namaMadrasah}`, extraLines: 72 });
    }
  }

  // HALAMAN 4: BAB I PENDAHULUAN
  if (selected.has('BAB_I')) {
    ensureNewPage();
    tocEntries.push({ title: 'BAB I Pendahuluan (Hal. 4)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('BAB_I', doc, data)) {
    let y = 68;
    doc.fillColor('#000000').font('Times-Bold').fontSize(12).text('BAB I', left, y, { width, align: 'center' });
    y += 18;
    doc.text('PENDAHULUAN', left, y, { width, align: 'center' });
    y += 34;

    doc.font('Times-Roman').fontSize(11).text('A. Latar Belakang', left, y);
    y += 20;

    const paras = data.isPkbm
      ? [
          'Pusat Kegiatan Belajar Masyarakat (PKBM) merupakan satuan pendidikan nonformal yang menyelenggarakan layanan Pendidikan Kesetaraan Program Paket A (Setara SD), Paket B (Setara SMP), dan Paket C (Setara SMA) guna memperluas akses dan pemerataan mutu pendidikan masyarakat.',
          `Dalam pelaksanaan tata kelola keuangan tahun anggaran ${data.tahun}, ${data.namaMadrasah} (NPSN: ${data.profil?.nomor_identitas || '-'}) berpedoman pada Peraturan Menteri Pendidikan Dasar dan Menengah (Permendikdasmen) Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana Bantuan Operasional Satuan Pendidikan (BOSP) yang ditetapkan pada tanggal 5 Februari 2026 dan berlaku efektif tanggal 6 Februari 2026 (menggantikan Permendikdasmen Nomor 8 Tahun 2025).`,
          `Penyusunan Rencana Kerja dan Anggaran Satuan Pendidikan (RKAS) ${data.tahun} dilakukan melalui aplikasi ARKAS ${data.tahun} berbasis Rapor Pendidikan dan Perencanaan Berbasis Data (PBD) tanpa memakai otomatis ketentuan tahun 2025, dengan menjaga porsi honorarium pendidik/tutor Non-ASN di bawah batas maksimal 40%.`,
          `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}, melayani warga belajar Paket A, Paket B, dan Paket C di bawah pembinaan Dinas Pendidikan Kabupaten ${data.kabupaten || '-'}.`,
          `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} mengelola Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan Reguler penerimaan tahap berjalan sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` ditambah sisa saldo dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''} untuk mendukung kelancaran tutorial, pengadaan modul, asesmen ANBK/UPK, dan operasional lembaga.`,
        ]
      : [
          'Madrasah diniyah merupakan lembaga Pendidikan pembentuk akhlak paling utama, Madrasah sebagai tempat Pendidikan yang sebenarnya dimana pembentukan karakter diawasi pelaksanaanya.',
          'Agama sebagai jadi diri bangsa Indonesia sebagai bentuk pelaksanaan Sila pertama Pancasila Ketuhanan Yang Maha Esa, Manusia yang berketuhanan bisa melaksanakan fungsinya apabila mengenal dan mengerti agamanya.',
          'Pada Agama Islam Pendidikan agama secara khusus dilaksanakan melalui sekolah-sekolah agama yang kita kenal dengan madrasah. Madrasah diniyah memberikan pembelajaran dan pendidikan bagi anak-anak Islam dalam memahami sekaligus mempraktekan agama.',
          `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}${data.tahunBerdiri ? ` didirikan pada tahun ${data.tahunBerdiri}` : ''}, melayani pendidikan diniyah untuk masyarakat Desa ${data.desa || '-'} Kecamatan ${data.kecamatan || '-'} dan sekitarnya.`,
          `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} menerima dan mengelola bantuan operasional pendidikan dari Pemerintah Kabupaten ${data.kabupaten || '-'} sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` serta saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}, sehingga operasional penyelenggaraan di ${data.namaMadrasah} dapat berjalan lebih baik dan lancar.`,
        ];

    doc.font('Times-Roman').fontSize(11);
    for (const para of paras) {
      doc.text(para, left, y, { width, align: 'justify', indent: 36, lineGap: 5 });
      y += doc.heightOfString(para, { width, indent: 36, lineGap: 5 }) + 12;
    }
    }
  }

  // HALAMAN 5-6: BAB II PELAKSANAAN PROGRAM
  if (selected.has('BAB_II')) {
    ensureNewPage();
    tocEntries.push({ title: 'BAB II Pelaksanaan Program (Hal. 5-6)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('BAB_II', doc, data)) {
    let y = 68;
    doc.fillColor('#000000').font('Times-Bold').fontSize(12).text('BAB II', left, y, { width, align: 'center' });
    y += 18;
    doc.text('PELAKSANAAN PROGRAM', left, y, { width, align: 'center' });
    y += 30;

    const intro = data.isPkbm
      ? `Pelaksanaan Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan periode ${data.periodeLaporan} pada ${data.namaMadrasah} dengan penerimaan tahap berjalan Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}) direalisasikan berdasarkan RKAS ARKAS ${data.tahun} sesuai Permendikdasmen Nomor 8 Tahun 2026 dengan rincian penggunaan sebagai berikut :`
      : `Pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} dengan penerimaan tahap berjalan Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}), digunakan untuk membiayai operasional penyelenggaraan pendidikan dengan uraian realisasi sebagai berikut :`;
    doc.font('Times-Roman').fontSize(11).text(intro, left, y, { width, align: 'justify', indent: 36, lineGap: 5 });
    y += doc.heightOfString(intro, { width, indent: 36, lineGap: 5 }) + 16;

    const colW = [34, 326, 122];
    const hdrH = 42;
    const hdrCells = [
      { txt: 'No', yOff: 15 },
      { txt: 'Rincian Program / Kegiatan', yOff: 15 },
      { txt: 'Rencana Kebutuhan Biaya (Rp)', yOff: 6 },
    ];
    let cx = left;
    doc.font('Times-Roman').fontSize(10);
    hdrCells.forEach((hc, i) => {
      doc.rect(cx, y, colW[i], hdrH).lineWidth(0.75).strokeColor('#000000').stroke();
      doc.text(hc.txt, cx + 6, y + hc.yOff, { width: colW[i] - 12, align: 'center' });
      cx += colW[i];
    });
    y += hdrH;

    for (const item of data.rincianItems) {
      doc.font('Times-Roman').fontSize(9.5);
      const rh = item.isHeader
        ? 22
        : Math.max(24, doc.heightOfString(item.uraian, { width: colW[1] - 12, lineGap: 2 }) + 12);
      if (y + rh > F4_LPJ_PORTRAIT[1] - 65) {
        doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
        y = 64;
      }
      cx = left;
      colW.forEach((cw) => {
        doc.rect(cx, y, cw, rh).lineWidth(0.75).strokeColor('#000000').stroke();
        cx += cw;
      });
      doc.text(item.no, left + 4, y + 6, { width: colW[0] - 8, align: 'center' });
      doc.text(item.uraian, left + colW[0] + 6, y + 6, { width: colW[1] - 12, align: 'left', lineGap: 2 });
      if (!item.isHeader) {
        doc.text(fmtRpTableCell(item.jumlah), left + colW[0] + colW[1] + 6, y + rh / 2 - 5, {
          width: colW[2] - 12,
          align: 'right',
        });
      }
      y += rh;
    }

    // JUMLAH row (kolom kiri & tengah digabung sesuai LPJ.pdf Hal. 5)
    const jmlH = 24;
    doc.rect(left, y, colW[0] + colW[1], jmlH).lineWidth(0.75).strokeColor('#000000').stroke();
    doc.rect(left + colW[0] + colW[1], y, colW[2], jmlH).lineWidth(0.75).strokeColor('#000000').stroke();
    doc.font('Times-Roman').fontSize(10).text('JUMLAH', left + 6, y + 7, { width: colW[0] + colW[1] - 12, align: 'center' });
    doc.font('Times-Italic').fontSize(10).text(fmtRpComma(data.jumlahTotal), left + colW[0] + colW[1] + 6, y + 7, {
      width: colW[2] - 12,
      align: 'right',
    });

    // Halaman 6: Paragraf penutup BAB II
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    let y6 = 68;
    const p6a = data.isPkbm
      ? `Dengan adanya Dana BOP Kesetaraan / BOSP Tahun ${data.tahun} melalui tata kelola ARKAS, kegiatan tutorial Paket A, B, dan C, pengadaan modul belajar, asesmen ANBK/UPK, serta pemberian honorarium tutor Non-ASN pada PKBM Miftahul Ulum dapat terlaksana secara transparan, akuntabel, dan tepat sasaran.`
      : 'Dengan bantuan ini madrasah diniyah diringankan didalam melaksanakan operasional. Lembaga penyelenggara, ustad/ pendidik dan santri mendapat bantuan yang bisa dibebankan pada bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) sehingga pelaksanaan kegiatan belajar dan mengajar di madrasah menjadi lancar dan optimal.';
    const p6b = data.isPkbm
      ? `Adapun realisasi belanja BOP Kesetaraan tersebut digunakan untuk membiayai beban operasional pendidikan kesetaraan pada periode ${data.periodeLaporan} sesuai Kertas Kerja RKAS ${data.tahun} yang disahkan oleh Dinas Pendidikan Kabupaten.`
      : `Adapun pelaksanaan bantuan penyelenggaraan Pendidikan Diniyah dan guru swasta digunakan untuk membiayai beban pengeluaran ${data.periodeLaporan}.`;
    doc.font('Times-Roman').fontSize(11);
    doc.text(p6a, left, y6, { width, align: 'justify', indent: 36, lineGap: 5 });
    y6 += doc.heightOfString(p6a, { width, indent: 36, lineGap: 5 }) + 14;
    doc.text(p6b, left, y6, { width, align: 'justify', indent: 36, lineGap: 5 });
    }
  }

  // HALAMAN 7: BAB III PENUTUP
  if (selected.has('BAB_III')) {
    ensureNewPage();
    tocEntries.push({ title: 'BAB III Penutup (Hal. 7)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('BAB_III', doc, data)) {
    let y = 68;
    doc.fillColor('#000000').font('Times-Bold').fontSize(12).text('BAB III', left, y, { width, align: 'center' });
    y += 18;
    doc.text('PENUTUP', left, y, { width, align: 'center' });
    y += 32;

    doc.font('Times-Roman').fontSize(11);
    doc.text('A. Kesimpulan', left, y);
    y += 18;
    const kesimpulan = data.isPkbm
      ? [
          `Pengelolaan Dana BOP Kesetaraan / BOSP Tahun Anggaran ${data.tahun} pada PKBM Miftahul Ulum telah dilaksanakan sesuai 12 tahapan ARKAS ${data.tahun} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026 mulai dari perencanaan RKT/RKAS hingga pelaporan.`,
          'Dukungan dana BOP Kesetaraan sangat berperan penting dalam peningkatan kompetensi literasi, numerasi, keterampilan vokasi, dan kelulusan warga belajar Program Paket A, Paket B, dan Paket C.',
        ]
      : [
          'Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), dapat berjalan lancar dan tidak menemui kendala yang berarti mulai dari tahap persiapan sampai dengan pelaksanaan kegiatan.',
          'Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), sangat diperlukan untuk menunjang belajar mengajar di madrasah, kehadiran madrasah diniyah dalam membentuk budaya dan karakter bangsa sangat penting dan tidak tergantikan.',
        ];
    for (const item of kesimpulan) {
      doc.text('-', left + 4, y);
      doc.text(item, left + 24, y, { width: width - 24, align: 'justify', lineGap: 5 });
      y += doc.heightOfString(item, { width: width - 24, lineGap: 5 }) + 10;
    }

    y += 10;
    doc.text('B. Saran dan Harapan', left, y);
    y += 18;
    const saran = data.isPkbm
      ? [
          'Pembinaan berkelanjutan dari Dinas Pendidikan Kabupaten terkait sinkronisasi Dapodik, Rapor Pendidikan, dan ARKAS sangat diharapkan agar akuntabilitas BOSP semakin meningkat.',
          'Dengan keberlanjutan dana BOP Kesetaraan sesuai Juknis 2026, diharapkan PKBM semakin optimal dalam menuntaskan wajib belajar 12 tahun dan kecakapan kerja masyarakat.',
        ]
      : [
          'Jumlah bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) belum mencukupi sepenuhnya dalam penyelenggaraan operasional pendidikan.',
          'Dengan jumlah bantuan yang mencukupi diharapkan peran madrasah diniyah di dalam menciptakan generasi bangsa yang beriman, bertakwa dan berkarakter pancasila dapat terwujud.',
        ];
    for (const item of saran) {
      doc.text('-', left + 4, y);
      doc.text(item, left + 24, y, { width: width - 24, align: 'justify', lineGap: 5 });
      y += doc.heightOfString(item, { width: width - 24, lineGap: 5 }) + 10;
    }

    y += 10;
    const penutup = data.isPkbm
      ? `Demikian laporan pertanggungjawaban pelaksanaan Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Seluruh bukti transaksi, kwitansi, nota, pajak, BKU, dan lampiran pendukung dilampirkan sebagai satu kesatuan utuh.`
      : `Demikian laporan pertanggungjawaban pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Bukti-bukti pengeluaran dan penggunaan dana dilampirkan sebagai satu kesatuan tidak terpisahkan dari laporan ini.`;
    doc.text(penutup, left, y, { width, align: 'justify', indent: 36, lineGap: 5 });
    y += doc.heightOfString(penutup, { width, indent: 36, lineGap: 5 }) + 28;
    drawRightSignatureLpjPdf(doc, data, y, { showDate: true, jabatanLine: `Kepala ${data.namaMadrasah}`, extraLines: 72 });
    }
  }

  // HALAMAN 8: PERNYATAAN TANGGUNG JAWAB
  if (selected.has('PERNYATAAN')) {
    ensureNewPage();
    tocEntries.push({ title: 'Pernyataan Tanggung Jawab (Hal. 8)', pageIndex: currentPageIndex() });
    if (!customPdfHandler?.('PERNYATAAN', doc, data)) {
    let y = drawKopLpjPdf(doc, data, 44);

    doc.fillColor('#000000').font('Times-Bold').fontSize(12).text('PERNYATAAN TANGGUNG JAWAB', left, y, { width, align: 'center' });
    y += 28;

    doc.font('Times-Roman').fontSize(10.5);
    doc.text('Yang bertanda tangan di bawah ini :', left, y);
    y += 16;
    doc.text('Nama', left, y).text(`: ${data.profil?.nama_kepala || '..............................'}`, left + 76, y);
    y += 15;
    doc.text('Jabatan', left, y).text(`: Kepala/Pengelola ${data.namaMadrasah}`, left + 76, y);
    y += 15;
    doc.text('Alamat', left, y).text(`: Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}`, left + 76, y, { width: width - 76 });
    y += 30;

    doc.text('dengan ini menyatakan bahwa:', left, y);
    y += 18;

    const st1 = data.isPkbm
      ? `Belanja Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui ARKAS pada ${data.namaMadrasah} telah digunakan sesuai ketentuan Permendikdasmen Nomor 8 Tahun 2026 dan tidak untuk keperluan pribadi.`
      : `Belanja Bantuan Operasional Penyelenggaraan Pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} telah digunakan dalam rangka mendukung operasional lembaga dan tidak untuk keperluan pribadi.`;
    doc.text('1.', left, y);
    doc.text(st1, left + 22, y, { width: width - 22, align: 'justify', lineGap: 4 });
    y += doc.heightOfString(st1, { width: width - 22, lineGap: 4 }) + 10;

    const st2 = data.isPkbm
      ? `Penggunaan Belanja Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} adalah sebagai berikut:`
      : `Penggunaan Belanja Dana Bantuan Operasional periode ${data.periodeLaporan} adalah sebagai berikut:`;
    doc.text('2.', left, y);
    doc.text(st2, left + 22, y, { width: width - 22, align: 'justify', lineGap: 4 });
    y += doc.heightOfString(st2, { width: width - 22, lineGap: 4 }) + 8;

    if (data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0) {
      doc.text('Saldo Lanjutan dari Tahap I', left + 46, y);
      doc.text('Rp.', left + 275, y);
      doc.text(fmtRpComma(data.saldoAwalTahap), left + 300, y, { width: 95, align: 'right' });
      y += 16;
    }
    doc.text(data.isPkbm ? 'Penerimaan Dana BOP Kesetaraan' : 'Penerimaan Dana BPPDGS', left + 46, y);
    doc.text('Rp.', left + 275, y);
    doc.text(fmtRpComma(data.totalDiterima), left + 300, y, { width: 95, align: 'right' });
    y += 16;
    doc.text(data.isPkbm ? 'Penggunaan Dana BOP Kesetaraan' : 'Penggunaan Dana BPPDGS', left + 46, y);
    y += 16;
    doc.text(data.isPkbm ? 'a. Operasional Pembelajaran Warga Belajar' : 'a. Bantuan Santri', left + 46, y);
    doc.text('Rp', left + 275, y);
    doc.text(fmtRpComma(data.bantuanSantri), left + 300, y, { width: 95, align: 'right' });
    y += 16;
    doc.text(data.isPkbm ? 'b. Honorarium Tutor Non-ASN' : 'b. Bantuan Guru', left + 46, y);
    doc.text('Rp', left + 275, y);
    doc.text(fmtRpComma(data.bantuanGuru), left + 300, y, { width: 95, align: 'right' });
    y += 16;
    doc.text('(Bukti penggunaan terlampir)', left + 46, y);
    y += 24;

    const st3 =
      'Apabila dikemudian hari pernyataan ini tidak sesuai dengan keadaan yang sebenarnya, saya bersedia dikenakan sanksi administrasi dan/atau dituntut ganti rugi dan/atau tuntutan lainnya sesuai dengan ketentuan peraturan perundang-undangan yang berlaku.';
    doc.text('3.', left, y);
    doc.text(st3, left + 22, y, { width: width - 22, align: 'justify', lineGap: 4 });
    y += doc.heightOfString(st3, { width: width - 22, lineGap: 4 }) + 14;

    doc.text('Demikian surat pernyataan ini dibuat dengan sebenarnya, untuk dipergunakan sebagaimana mestinya.', left, y, {
      width,
      align: 'justify',
      indent: 36,
      lineGap: 4,
    });
    y += 50;
    drawRightSignatureLpjPdf(doc, data, y, { showDate: true, jabatanLine: `Kepala ${data.namaMadrasah}`, extraLines: 72 });
    }
  }

  // HALAMAN 9: SCAN PENGAMBILAN DANA
  if (selected.has('SCAN_PENGAMBILAN')) {
    ensureNewPage();
    const scanTitle = `${
      data.isPkbm
        ? 'SCAN PENGAMBILAN DANA BOSP / BOP KESETARAAN'
        : (data.isSmk || data.isFormalMadrasah)
          ? 'SCAN PENGAMBILAN DANA BOS / BOSP'
          : 'SCAN PENGAMBILAN DANA BPPDGS'
    }${data.tahap !== 'TAHUNAN' ? ` — ${data.tahap === 'TAHAP_1' ? 'TAHAP I' : 'TAHAP II'}` : ''}`;
    tocEntries.push({ title: `${scanTitle} (Hal. 9)`, pageIndex: currentPageIndex() });
    let y = 78;
    doc.fillColor('#000000').font('Times-Bold').fontSize(12).text(scanTitle, left, y, {
      width,
      align: 'center',
      underline: true,
    });
    y += 18;
    doc.font('Times-Italic').fontSize(10).text(`Periode: ${data.periodeLaporan}`, left, y, { width, align: 'center' });
    y += 18;

    if (data.scanImages.length === 0) {
      doc.rect(left + 12, y, width - 24, 220).lineWidth(1).dash(5, { space: 4 }).strokeColor('#64748B').stroke().undash();
      doc
        .fillColor('#475569')
        .font('Times-Italic')
        .fontSize(10.5)
        .text(
          'Belum ada file scan buku tabungan / bukti pengambilan dana yang diunggah.\nSilakan unggah bukti scan pada menu Pencairan Dana atau Dokumen Pendukung agar tampil otomatis di halaman ini.',
          left + 28,
          y + 92,
          { width: width - 56, align: 'center', lineGap: 4 }
        );
    } else {
      data.scanImages.forEach((img, idx) => {
        if (idx > 0) {
          doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
          y = 78;
          doc.fillColor('#000000').font('Times-Bold').fontSize(12).text(scanTitle, left, y, {
            width,
            align: 'center',
            underline: true,
          });
          y += 28;
        }
        try {
          doc.image(img.path, left + 6, y, { fit: [width - 12, 620], align: 'center' });
        } catch {
          doc.font('Times-Italic').fontSize(10).text(`Gagal memuat gambar scan: ${img.label}`, left, y);
        }
      });
    }
  }
}

export function buildLpjWordSections(
  data: LpjMasterData,
  selected: Set<string>,
  customWordHandler?: (sectionKey: string, data: LpjMasterData) => any[] | null
): any[] {
  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const mTop = convertMillimetersToTwip(18);
  const mBot = convertMillimetersToTwip(18);
  const mLeft = convertMillimetersToTwip(24);
  const mRight = convertMillimetersToTwip(22);

  const font = 'Bookman Old Style';
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };
  const gridBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
    left: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
    right: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  };

  const pB = (
    text: string,
    opts: {
      bold?: boolean;
      italics?: boolean;
      underline?: boolean;
      size?: number;
      align?: any;
      indent?: number;
      hanging?: number;
      line?: number;
      before?: number;
      after?: number;
      pageBreakBefore?: boolean;
    } = {}
  ) =>
    new Paragraph({
      alignment: opts.align ?? AlignmentType.LEFT,
      pageBreakBefore: opts.pageBreakBefore,
      indent: opts.indent !== undefined || opts.hanging !== undefined ? { firstLine: opts.indent, hanging: opts.hanging } : undefined,
      spacing: {
        before: opts.before ?? 0,
        after: opts.after ?? 100,
        line: opts.line ?? 276,
      },
      children: [
        new TextRun({
          text,
          bold: opts.bold,
          italics: opts.italics,
          underline: opts.underline ? { type: UnderlineType.SINGLE } : undefined,
          size: opts.size ?? 22,
          color: '000000',
          font,
        }),
      ],
    });

  const makeKopWordNodes = (): Array<Paragraph | Table> => {
    const uploadedKop = makeUploadedKopWordNode(data.profil?.kop_surat_path, 630, 130);
    if (uploadedKop) {
      return uploadedKop;
    }
    let logoParagraph = new Paragraph({ children: [] });
    if (data.logoPath && isImageFile(data.logoPath)) {
      try {
        logoParagraph = new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              type: getImageType(data.logoPath),
              data: fs.readFileSync(data.logoPath),
              transformation: { width: 78, height: 78 },
            }),
          ],
        });
      } catch {
        // ignore invalid image
      }
    }
    const kopBottomBorder = {
      ...noBorder,
      bottom: { style: BorderStyle.THICK_THIN_SMALL_GAP, size: 18, color: '000000' },
    };

    const textParas: Paragraph[] = [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 40 },
        children: [new TextRun({ text: data.kopLine1, bold: true, size: 25, font, color: '000000' })],
      }),
    ];
    if (data.kopLine2) {
      textParas.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 20, after: 40 },
          children: [new TextRun({ text: data.kopLine2, bold: true, size: 34, font, color: '000000' })],
        })
      );
    }
    textParas.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 20, after: 80 },
        children: [new TextRun({ text: data.kopAlamat, italics: true, size: 18, font, color: '000000' })],
      })
    );

    return [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: kopBottomBorder,
                width: { size: 18, type: WidthType.PERCENTAGE },
                children: [logoParagraph],
              }),
              new TableCell({
                borders: kopBottomBorder,
                width: { size: 82, type: WidthType.PERCENTAGE },
                children: textParas,
              }),
            ],
          }),
        ],
      }),
    ];
  };

  const makeSignatureWordTable = (showDate: boolean): Table => {
    const kepala = (data.profil?.nama_kepala || '..............................').toUpperCase();
    const rightParas: Paragraph[] = [];
    if (showDate) {
      rightParas.push(pB(`${data.kota}, ${data.tanggalPanjang}`, { size: 22, after: 20 }));
    }
    rightParas.push(pB(`Kepala ${data.namaMadrasah}`, { size: 22, after: 40 }));

    if (data.stempelPath && isImageFile(data.stempelPath)) {
      try {
        rightParas.push(
          new Paragraph({
            spacing: { before: 40, after: 40 },
            children: [
              new ImageRun({
                type: getImageType(data.stempelPath),
                data: fs.readFileSync(data.stempelPath),
                transformation: { width: 72, height: 72 },
              }),
            ],
          })
        );
      } catch {
        rightParas.push(pB('', { before: 520, after: 200 }));
      }
    } else {
      rightParas.push(pB('', { before: 620, after: 260 }));
    }

    rightParas.push(pB(kepala, { bold: true, underline: true, size: 22, after: 0 }));

    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({ borders: noBorder, width: { size: 52, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
            new TableCell({ borders: noBorder, width: { size: 48, type: WidthType.PERCENTAGE }, children: rightParas }),
          ],
        }),
      ],
    });
  };

  const sectionsOut: any[] = [];

  // SECTION COVER (Page 1 dengan bingkai biru navy sesuai LPJ.pdf)
  if (selected.has('COVER_LPJ')) {
    const customCover = customWordHandler?.('COVER_LPJ', data);
    let coverChildren: any[];
    if (customCover) {
      coverChildren = customCover;
    } else {
      const stageBand = data.tahap !== 'TAHUNAN' ? [pB(`PERIODE : ${data.periodeLaporan.toUpperCase()}`, { bold: true, size: 22, align: AlignmentType.CENTER, after: 40 })] : [];
      coverChildren = [
        ...(data.isPkbm
          ? [
              pB('LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', { bold: true, size: 26, align: AlignmentType.CENTER, before: 400, after: 40 }),
              pB('DANA BANTUAN OPERASIONAL PENYELENGGARAAN', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
              pB('PENDIDIKAN KESETARAAN (BOP KESETARAAN / BOSP)', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
              pB(`TERINTEGRASI ARKAS TAHUN ${data.tahun} (PERMENDIKDASMEN NO. 8/2026)`, { bold: true, size: 22, align: AlignmentType.CENTER, after: 40 }),
              pB(`DINAS PENDIDIKAN KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`, { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
              pB(`TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`, { bold: true, size: 26, align: AlignmentType.CENTER, after: stageBand.length ? 40 : 800 }),
            ]
          : data.isSmk
            ? [
                pB('LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', { bold: true, size: 26, align: AlignmentType.CENTER, before: 400, after: 40 }),
                pB('DANA BANTUAN OPERASIONAL SATUAN PENDIDIKAN (BOSP / BOS SMK)', { bold: true, size: 25, align: AlignmentType.CENTER, after: 40 }),
                pB('SEKOLAH MENENGAH KEJURUAN', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                pB(`TERINTEGRASI ARKAS TAHUN ${data.tahun} (PERMENDIKDASMEN NO. 8/2026)`, { bold: true, size: 22, align: AlignmentType.CENTER, after: 40 }),
                pB(`DINAS PENDIDIKAN PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
                pB(`TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`, { bold: true, size: 26, align: AlignmentType.CENTER, after: stageBand.length ? 40 : 800 }),
              ]
            : data.isFormalMadrasah
              ? [
                  pB('LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', { bold: true, size: 26, align: AlignmentType.CENTER, before: 400, after: 40 }),
                  pB('DANA BANTUAN OPERASIONAL SEKOLAH (BOS MADRASAH)', { bold: true, size: 25, align: AlignmentType.CENTER, after: 40 }),
                  pB(data.jenjangKode === 'MA' ? 'MADRASAH ALIYAH' : 'MADRASAH TSANAWIYAH', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                  pB(`KEMENTERIAN AGAMA KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`, { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
                  pB(`PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
                  pB(`TAHUN ANGGARAN ${data.tahun} (${data.tahunAjaran})`, { bold: true, size: 26, align: AlignmentType.CENTER, after: stageBand.length ? 40 : 800 }),
                ]
              : [
                  pB('LAPORAN PERTANGGUNGJAWABAN (LPJ)', { bold: true, size: 26, align: AlignmentType.CENTER, before: 400, after: 40 }),
                  pB('BANTUAN PENYELENGGARAAN PENDIDIKAN DINIYAH', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                  pB('DAN GURU SWASTA (BPPDGS)', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                  pB('SUMBERDANA BANTUAN KEUANGAN KHUSUS (BKK)', { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                  pB(`PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, { bold: true, size: 26, align: AlignmentType.CENTER, after: 40 }),
                  pB(`TAHUN ${data.tahun} (${data.tahunAjaran})`, { bold: true, size: 26, align: AlignmentType.CENTER, after: stageBand.length ? 40 : 800 }),
                ]),
        ...(stageBand.length ? [pB(`PERIODE : ${data.periodeLaporan.toUpperCase()}`, { bold: true, size: 22, align: AlignmentType.CENTER, after: 760 })] : []),
      ];

      if (data.logoPath && isImageFile(data.logoPath)) {
        try {
          coverChildren.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 300, after: 1400 },
              children: [
                new ImageRun({
                  type: getImageType(data.logoPath),
                  data: fs.readFileSync(data.logoPath),
                  transformation: { width: 220, height: 220 },
                }),
              ],
            })
          );
        } catch {
          coverChildren.push(pB('', { after: 2800 }));
        }
      } else {
        coverChildren.push(pB('', { after: 3200 }));
      }

      const coverRows: Array<[string, string]> = [
        ['PERIODE PELAPORAN', data.periodeLaporan.toUpperCase()],
        ['NAMA LEMBAGA', (data.namaMadrasah || '-').toUpperCase()],
        ['ALAMAT LEMBAGA', (data.alamatLembaga || '-').toUpperCase()],
        ['DESA', (data.desa || '-').toUpperCase()],
        ['KECAMATAN', (data.kecamatan || '-').toUpperCase()],
        ['KABUPATEN', (data.kabupaten || '-').toUpperCase()],
      ];
      coverChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: coverRows.map(
            ([k, v]) =>
              new TableRow({
                children: [
                  new TableCell({ borders: noBorder, width: { size: 34, type: WidthType.PERCENTAGE }, children: [pB(k, { bold: true, size: 22, after: 60 })] }),
                  new TableCell({ borders: noBorder, width: { size: 4, type: WidthType.PERCENTAGE }, children: [pB(':', { bold: true, size: 22, after: 60 })] }),
                  new TableCell({ borders: noBorder, width: { size: 62, type: WidthType.PERCENTAGE }, children: [pB(v, { bold: true, size: 22, after: 60 })] }),
                ],
              })
          ),
        })
      );
    }

    const blueBorder = { style: BorderStyle.SINGLE, size: 14, space: 24, color: '1E3A8A' };
    sectionsOut.push({
      properties: {
        page: {
          size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
          margin: { top: mTop, bottom: mBot, left: mLeft, right: mRight },
          borders: {
            pageBorderTop: blueBorder,
            pageBorderRight: blueBorder,
            pageBorderBottom: blueBorder,
            pageBorderLeft: blueBorder,
          },
        },
      },
      children: coverChildren,
    });
  }

  // SECTION HALAMAN 2 - 9 (F4 Portrait tanpa bingkai cover & tanpa footer mengganggu)
  const lpjBodyChildren: any[] = [];
  const pushPage = (items: any[]) => {
    if (lpjBodyChildren.length > 0) {
      lpjBodyChildren.push(
        new Paragraph({
          pageBreakBefore: true,
          spacing: { before: 0, after: 0, line: 20 },
          children: [new TextRun({ text: '', size: 2 })],
        })
      );
    }
    lpjBodyChildren.push(...items);
  };

  if (selected.has('SURAT_PENGANTAR')) {
    const customPengantar = customWordHandler?.('SURAT_PENGANTAR', data);
    if (customPengantar) {
      pushPage(customPengantar);
    } else {
    const pengantarRows = [
      ...makeKopWordNodes(),
      pB('SURAT PENGANTAR', { bold: true, underline: true, size: 24, align: AlignmentType.CENTER, before: 240, after: 40 }),
      pB(`Nomor : ${data.nomorSuratPengantar || '...................................'}`, { size: 21, align: AlignmentType.CENTER, after: 280 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({ borders: noBorder, width: { size: 55, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
              new TableCell({
                borders: noBorder,
                width: { size: 45, type: WidthType.PERCENTAGE },
                children: [
                  pB('Kepada :', { size: 21, after: 20 }),
                  ...data.dinasTujuanLines.map((dl, idx) =>
                    pB(idx === 0 && !/^yth\.?\s/i.test(dl) ? `Yth. ${dl}` : dl, { size: 21, after: 20 })
                  ),
                  pB(`Kabupaten ${data.kabupaten || '..................'}`, { size: 21, after: 20 }),
                  pB('Di', { size: 21, after: 20 }),
                  pB((data.kabupaten || '..................').toUpperCase(), { underline: true, size: 21, after: 200 }),
                ],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 80, after: 80 }, children: [] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({ borders: gridBorder, width: { size: 8, type: WidthType.PERCENTAGE }, children: [pB('NO', { bold: true, size: 20, align: AlignmentType.CENTER, before: 60, after: 60 })] }),
              new TableCell({ borders: gridBorder, width: { size: 48, type: WidthType.PERCENTAGE }, children: [pB('JENIS SURAT YANG DIKIRIM', { bold: true, size: 20, align: AlignmentType.CENTER, before: 60, after: 60 })] }),
              new TableCell({ borders: gridBorder, width: { size: 18, type: WidthType.PERCENTAGE }, children: [pB('JUMLAH', { bold: true, size: 20, align: AlignmentType.CENTER, before: 60, after: 60 })] }),
              new TableCell({ borders: gridBorder, width: { size: 26, type: WidthType.PERCENTAGE }, children: [pB('KETERANGAN', { bold: true, size: 20, align: AlignmentType.CENTER, before: 60, after: 60 })] }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({ borders: gridBorder, children: [pB('1', { size: 20, align: AlignmentType.CENTER, before: 80 })] }),
              new TableCell({
                borders: gridBorder,
                children: [
                  pB(
                    data.isPkbm
                      ? `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) ARKAS Tahun ${data.tahun} mengacu Permendikdasmen Nomor 8 Tahun 2026 ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`
                      : `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana ${data.sumberDana} Tahun ${data.tahun} ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`,
                    { size: 20, align: AlignmentType.JUSTIFIED, before: 80, after: 120 }
                  ),
                ],
              }),
              new TableCell({ borders: gridBorder, children: [pB('1(satu) bendel', { size: 20, before: 80 })] }),
              new TableCell({ borders: gridBorder, children: [pB('Dikirim dengan hormat sebagai laporan untuk menjadikan periksa', { size: 20, before: 80 })] }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 420, after: 40 }, children: [] }),
      makeSignatureWordTable(true),
    ];
    pushPage(pengantarRows);
    }
  }

  if (selected.has('SURAT_LAPORAN')) {
    const customLaporan = customWordHandler?.('SURAT_LAPORAN', data);
    if (customLaporan) {
      pushPage(customLaporan);
    } else {
    const stageSuffixText = data.tahap !== 'TAHUNAN' ? ` — ${data.periodeLaporan}` : '';
    const metaRows: Array<[string, string, boolean]> = [
      ['Nomor', `: ${data.nomorSuratLaporan || '...................................'}`, false],
      ['Lamp.', ': 1 Bendel', false],
      [
        'Perihal',
        data.isPkbm
          ? `: Laporan Pertanggungjawaban BOSP (BOP Kesetaraan) & ARKAS ${data.tahun}${stageSuffixText}`
          : data.isSmk
            ? `: Laporan Pertanggungjawaban Dana BOS / BOSP SMK & ARKAS ${data.tahun}${stageSuffixText}`
            : data.isFormalMadrasah
              ? `: Laporan Pertanggungjawaban Dana BOS Madrasah Tahun ${data.tahun}${stageSuffixText}`
              : `: Laporan Pertanggungjawaban BPPDGS tahun ${data.tahun}${stageSuffixText}`,
        true,
      ],
    ];
    const idRows: Array<[string, string]> = [
      ['Nama', `: ${data.profil?.nama_kepala || '..............................'}`],
      ['Jabatan', `: Kepala ${data.namaMadrasah}`],
      ['Alamat', `: Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}\n  Kabupaten ${data.kabupaten || '-'}`],
    ];

    pushPage([
      ...makeKopWordNodes(),
      pB(`${data.kota}, ${data.tanggalPanjang}`, { size: 21, align: AlignmentType.RIGHT, before: 180, after: 180 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: metaRows.map(
          ([k, v, u]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 16, type: WidthType.PERCENTAGE }, children: [pB(k, { size: 21, after: 40 })] }),
                new TableCell({ borders: noBorder, width: { size: 84, type: WidthType.PERCENTAGE }, children: [pB(v, { bold: u, underline: u, size: 21, after: 40 })] }),
              ],
            })
        ),
      }),
      pB('Kepada', { size: 21, before: 220, after: 20 }),
      pB(
        data.isPkbm
          ? `Yth. Kepala Dinas Pendidikan Kabupaten ${data.kabupaten || '..................'}`
          : data.isSmk
            ? `Yth. Kepala Dinas Pendidikan Provinsi ${data.provinsi || 'Jawa Timur'}`
            : data.isFormalMadrasah
              ? `Yth. Kepala Kantor Kementerian Agama Kabupaten ${data.kabupaten || '..................'}`
              : `Yth. Bupati ${data.kabupaten || '..................'}`,
        { size: 21, after: 20 }
      ),
      pB(
        data.isPkbm
          ? 'c.q. Bidang PAUD dan Pendidikan Nonformal (PNF)'
          : data.isSmk
            ? `c.q. Cabang Dinas Pendidikan Wilayah Kabupaten ${data.kabupaten || '..................'}`
            : data.isFormalMadrasah
              ? 'c.q. Seksi Pendidikan Madrasah (Pendma)'
              : 'c.q. Kepala Dinas Pendidikan',
        { size: 21, indent: 560, after: 20 }
      ),
      ...(data.alamatDinas ? [pB(data.alamatDinas, { size: 21, indent: 560, after: 20 })] : []),
      pB('di', { size: 21, indent: 560, after: 20 }),
      pB((data.kabupaten || '..................').toUpperCase(), { bold: true, underline: true, size: 21, indent: 560, after: 260 }),
      pB('Kami yang bertanda tangan dibawah ini:', { size: 21, after: 80 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: idRows.map(
          ([k, v]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 20, type: WidthType.PERCENTAGE }, children: [pB(k, { size: 21, after: 40 })] }),
                new TableCell({ borders: noBorder, width: { size: 80, type: WidthType.PERCENTAGE }, children: [pB(v, { size: 21, after: 40 })] }),
              ],
            })
        ),
      }),
      pB('Dengan ini melaporkan bahwa :', { size: 21, before: 200, after: 80 }),
      pB(
        data.isPkbm
          ? `1. Telah menerima dan merealisasikan dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui mekanisme ARKAS ${data.tahun}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` serta saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}.`
          : `1. Telah menerima dana ${data.sumberDana} periode ${data.periodeLaporan}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` serta saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}.`,
        { size: 21, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 80 }
      ),
      pB(
        data.isPkbm
          ? `2. Dana tersebut telah dipergunakan untuk operasional penyelenggaraan Pendidikan Kesetaraan (Paket A, B, dan C) pada periode ${data.periodeLaporan} sesuai RKAS ARKAS Tahun ${data.tahun} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026.`
          : `2. Dana tersebut telah dipergunakan untuk operasional penyelenggaraan pendidikan pada periode ${data.periodeLaporan} sesuai dengan rencana anggaran dan biaya yang ditetapkan pada tahun ${data.tahun}.`,
        { size: 21, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 120 }
      ),
      pB('Demikian laporan ini disampaikan, untuk dipergunakan sebagaimana mestinya', { size: 21, align: AlignmentType.JUSTIFIED, after: 320 }),
      makeSignatureWordTable(false),
    ]);
    }
  }

  if (selected.has('BAB_I')) {
    const customBab1 = customWordHandler?.('BAB_I', data);
    if (customBab1) {
      pushPage(customBab1);
    } else {
    const paras = data.isPkbm
      ? [
          'Pusat Kegiatan Belajar Masyarakat (PKBM) merupakan satuan pendidikan nonformal yang menyelenggarakan layanan Pendidikan Kesetaraan Program Paket A (Setara SD), Paket B (Setara SMP), dan Paket C (Setara SMA) guna memperluas akses dan pemerataan mutu pendidikan masyarakat.',
          `Dalam pelaksanaan tata kelola keuangan tahun anggaran ${data.tahun}, ${data.namaMadrasah} (NPSN: ${data.profil?.nomor_identitas || '-'}) berpedoman pada Peraturan Menteri Pendidikan Dasar dan Menengah (Permendikdasmen) Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana Bantuan Operasional Satuan Pendidikan (BOSP) yang ditetapkan pada tanggal 5 Februari 2026 dan berlaku efektif tanggal 6 Februari 2026 (menggantikan Permendikdasmen Nomor 8 Tahun 2025).`,
          `Penyusunan Rencana Kerja dan Anggaran Satuan Pendidikan (RKAS) ${data.tahun} dilakukan melalui aplikasi ARKAS ${data.tahun} berbasis Rapor Pendidikan dan Perencanaan Berbasis Data (PBD) tanpa memakai otomatis ketentuan tahun 2025, dengan menjaga porsi honorarium pendidik/tutor Non-ASN di bawah batas maksimal 40%.`,
          `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}, melayani warga belajar Paket A, Paket B, dan Paket C di bawah pembinaan Dinas Pendidikan Kabupaten ${data.kabupaten || '-'}.`,
          `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} menerima Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan Reguler sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` ditambah saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''} untuk mendukung kelancaran tutorial, pengadaan modul, asesmen ANBK/UPK, dan operasional lembaga.`,
        ]
      : [
          'Madrasah diniyah merupakan lembaga Pendidikan pembentuk akhlak paling utama, Madrasah sebagai tempat Pendidikan yang sebenarnya dimana pembentukan karakter diawasi pelaksanaanya.',
          'Agama sebagai jadi diri bangsa Indonesia sebagai bentuk pelaksanaan Sila pertama Pancasila Ketuhanan Yang Maha Esa, Manusia yang berketuhanan bisa melaksanakan fungsinya apabila mengenal dan mengerti agamanya.',
          'Pada Agama Islam Pendidikan agama secara khusus dilaksanakan melalui sekolah-sekolah agama yang kita kenal dengan madrasah. Madrasah diniyah memberikan pembelajaran dan pendidikan bagi anak-anak Islam dalam memahami sekaligus mempraktekan agama.',
          `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}${data.tahunBerdiri ? ` didirikan pada tahun ${data.tahunBerdiri}` : ''}, melayani pendidikan diniyah untuk masyarakat Desa ${data.desa || '-'} Kecamatan ${data.kecamatan || '-'} dan sekitarnya.`,
          `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} menerima dan mengelola bantuan operasional pendidikan dari Pemerintah Kabupaten ${data.kabupaten || '-'} Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` ditambah saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}, sehingga operasional penyelenggaraan di ${data.namaMadrasah} dapat berjalan lebih baik dan lancar.`,
        ];
    pushPage([
      pB('BAB I', { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
      pB('PENDAHULUAN', { bold: true, size: 24, align: AlignmentType.CENTER, after: 320 }),
      pB('A. Latar Belakang', { size: 22, after: 120 }),
      ...paras.map((txt) => pB(txt, { size: 22, align: AlignmentType.JUSTIFIED, indent: 720, line: 360, after: 140 })),
    ]);
    }
  }

  if (selected.has('BAB_II')) {
    const customBab2 = customWordHandler?.('BAB_II', data);
    if (customBab2) {
      pushPage(customBab2);
    } else {
    const bab2TableRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          new TableCell({ borders: gridBorder, width: { size: 8, type: WidthType.PERCENTAGE }, children: [pB('No', { size: 20, align: AlignmentType.CENTER, before: 80, after: 80 })] }),
          new TableCell({ borders: gridBorder, width: { size: 67, type: WidthType.PERCENTAGE }, children: [pB('Rincian Program / Kegiatan', { size: 20, align: AlignmentType.CENTER, before: 80, after: 80 })] }),
          new TableCell({ borders: gridBorder, width: { size: 25, type: WidthType.PERCENTAGE }, children: [pB('Rencana Kebutuhan Biaya (Rp)', { size: 20, align: AlignmentType.CENTER, before: 40, after: 40 })] }),
        ],
      }),
      ...data.rincianItems.map(
        (item) =>
          new TableRow({
            children: [
              new TableCell({ borders: gridBorder, children: [pB(item.no, { size: 19, align: AlignmentType.CENTER, before: 40, after: 40 })] }),
              new TableCell({ borders: gridBorder, children: [pB(item.uraian, { size: 19, before: 40, after: 40, line: 240 })] }),
              new TableCell({
                borders: gridBorder,
                children: [pB(item.isHeader ? '' : fmtRpTableCell(item.jumlah), { size: 19, align: AlignmentType.RIGHT, before: 40, after: 40 })],
              }),
            ],
          })
      ),
      new TableRow({
        children: [
          new TableCell({ columnSpan: 2, borders: gridBorder, children: [pB('JUMLAH', { size: 20, align: AlignmentType.CENTER, before: 40, after: 40 })] }),
          new TableCell({ borders: gridBorder, children: [pB(fmtRpComma(data.jumlahTotal), { italics: true, size: 20, align: AlignmentType.RIGHT, before: 40, after: 40 })] }),
        ],
      }),
    ];

    pushPage([
      pB('BAB II', { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
      pB('PELAKSANAAN PROGRAM', { bold: true, size: 24, align: AlignmentType.CENTER, after: 280 }),
      pB(
        data.isPkbm
          ? `Pelaksanaan Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan periode ${data.periodeLaporan} pada ${data.namaMadrasah} sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}) direalisasikan berdasarkan RKAS ARKAS ${data.tahun} sesuai Permendikdasmen Nomor 8 Tahun 2026 dengan rincian sebagai berikut :`
          : `Pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}), digunakan untuk membiayai operasional penyelenggaraan pendidikan dengan uraian sebagai berikut :`,
        { size: 22, align: AlignmentType.JUSTIFIED, indent: 720, line: 340, after: 180 }
      ),
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: bab2TableRows }),
      pB(
        data.isPkbm
          ? `Dengan adanya Dana BOP Kesetaraan / BOSP Tahun ${data.tahun} melalui tata kelola ARKAS, kegiatan tutorial Paket A, B, dan C, pengadaan modul belajar, asesmen ANBK/UPK, serta pemberian honorarium tutor Non-ASN pada PKBM Miftahul Ulum dapat terlaksana secara transparan, akuntabel, dan tepat sasaran.`
          : 'Dengan bantuan ini madrasah diniyah diringankan didalam melaksanakan operasional. Lembaga penyelenggara, ustad/ pendidik dan santri mendapat bantuan yang bisa dibebankan pada bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) sehingga pelaksanaan kegiatan belajar dan mengajar di madrasah menjadi lancar dan optimal.',
        { size: 22, align: AlignmentType.JUSTIFIED, indent: 720, line: 360, after: 180, pageBreakBefore: true }
      ),
      pB(
        data.isPkbm
          ? `Adapun realisasi belanja BOP Kesetaraan tersebut digunakan untuk membiayai beban operasional pendidikan kesetaraan pada periode ${data.periodeLaporan} sesuai Kertas Kerja RKAS ${data.tahun} yang disahkan oleh Dinas Pendidikan Kabupaten.`
          : `Adapun pelaksanaan bantuan penyelenggaraan Pendidikan Diniyah dan guru swasta digunakan untuk membiayai beban pengeluaran ${data.periodeLaporan}.`,
        { size: 22, align: AlignmentType.JUSTIFIED, indent: 720, line: 360, after: 180 }
      ),
    ]);
    }
  }

  if (selected.has('BAB_III')) {
    const customBab3 = customWordHandler?.('BAB_III', data);
    if (customBab3) {
      pushPage(customBab3);
    } else {
    pushPage([
      pB('BAB III', { bold: true, size: 24, align: AlignmentType.CENTER, after: 40 }),
      pB('PENUTUP', { bold: true, size: 24, align: AlignmentType.CENTER, after: 280 }),
      pB('A. Kesimpulan', { size: 22, after: 80 }),
      pB(
        data.isPkbm
          ? `-   Pengelolaan Dana BOP Kesetaraan / BOSP Tahun Anggaran ${data.tahun} pada PKBM Miftahul Ulum telah dilaksanakan sesuai 12 tahapan ARKAS ${data.tahun} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026 mulai dari perencanaan RKT/RKAS hingga pelaporan.`
          : '-   Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), dapat berjalan lancar dan tidak menemui kendala yang berarti mulai dari tahap persiapan sampai dengan pelaksanaan kegiatan.',
        { size: 22, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 100 }
      ),
      pB(
        data.isPkbm
          ? '-   Dukungan dana BOP Kesetaraan sangat berperan penting dalam peningkatan kompetensi literasi, numerasi, keterampilan vokasi, dan kelulusan warga belajar Program Paket A, Paket B, dan Paket C.'
          : '-   Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), sangat diperlukan untuk menunjang belajar mengajar di madrasah, kehadiran madrasah diniyah dalam membentuk budaya dan karakter bangsa sangat penting dan tidak tergantikan.',
        { size: 22, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 200 }
      ),
      pB('B. Saran dan Harapan', { size: 22, after: 80 }),
      pB(
        data.isPkbm
          ? '-   Pembinaan berkelanjutan dari Dinas Pendidikan Kabupaten terkait sinkronisasi Dapodik, Rapor Pendidikan, dan ARKAS sangat diharapkan agar akuntabilitas BOSP semakin meningkat.'
          : '-   Jumlah bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) belum mencukupi sepenuhnya dalam penyelenggaraan operasional pendidikan.',
        { size: 22, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 100 }
      ),
      pB(
        data.isPkbm
          ? '-   Dengan keberlanjutan dana BOP Kesetaraan sesuai Juknis 2026, diharapkan PKBM semakin optimal dalam menuntaskan wajib belajar 12 tahun dan kecakapan kerja masyarakat.'
          : '-   Dengan jumlah bantuan yang mencukupi diharapkan peran madrasah diniyah di dalam menciptakan generasi bangsa yang beriman, bertakwa dan berkarakter pancasila dapat terwujud.',
        { size: 22, align: AlignmentType.JUSTIFIED, hanging: 360, line: 340, after: 220 }
      ),
      pB(
        data.isPkbm
          ? `Demikian laporan pertanggungjawaban pelaksanaan Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Seluruh bukti transaksi, kwitansi, nota, pajak, BKU, dan lampiran pendukung dilampirkan sebagai satu kesatuan utuh.`
          : `Demikian laporan pertanggungjawaban pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Bukti-bukti pengeluaran dan penggunaan dana dilampirkan sebagai satu kesatuan tidak terpisahkan dari laporan ini.`,
        { size: 22, align: AlignmentType.JUSTIFIED, indent: 720, line: 340, after: 280 }
      ),
      makeSignatureWordTable(true),
    ]);
    }
  }

  if (selected.has('PERNYATAAN')) {
    const customPernyataan = customWordHandler?.('PERNYATAAN', data);
    if (customPernyataan) {
      pushPage(customPernyataan);
    } else {
    const idRowsPernyataan: Array<[string, string]> = [
      ['Nama', `: ${data.profil?.nama_kepala || '..............................'}`],
      ['Jabatan', `: Kepala/Pengelola ${data.namaMadrasah}`],
      ['Alamat', `: Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}`],
    ];
    const saldoAwalPernyataan = data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? data.saldoAwalTahap : 0;
    const totalDanaTersedia = saldoAwalPernyataan + data.totalDiterima;
    const sisaSaldoAkhir = totalDanaTersedia - data.jumlahTotal;
    const rincianRinc: Array<[string, string, string]> = [
      ...(saldoAwalPernyataan > 0
        ? ([['Saldo Lanjutan dari Tahap I', 'Rp.', fmtRpComma(saldoAwalPernyataan)]] as Array<[string, string, string]>)
        : []),
      ...(data.isPkbm
        ? ([
            [`Penerimaan Dana BOP Kesetaraan (${data.tahapLabel})`, 'Rp.', fmtRpComma(data.totalDiterima)],
            ...(saldoAwalPernyataan > 0 ? [['Jumlah Dana Tersedia', 'Rp.', fmtRpComma(totalDanaTersedia)]] : []),
            ['Penggunaan Dana BOP Kesetaraan', '', ''],
            ['a. Operasional Pembelajaran Warga Belajar', 'Rp', fmtRpComma(data.bantuanSantri)],
            ['b. Honorarium Tutor Non-ASN', 'Rp', fmtRpComma(data.bantuanGuru)],
            ['Jumlah Penggunaan Periode Ini', 'Rp.', fmtRpComma(data.jumlahTotal)],
            ['Sisa Saldo Akhir Periode', 'Rp.', fmtRpComma(sisaSaldoAkhir)],
            ['(Bukti penggunaan terlampir)', '', ''],
          ] as Array<[string, string, string]>)
        : ([
            [`Penerimaan Dana BPPDGS (${data.tahapLabel})`, 'Rp.', fmtRpComma(data.totalDiterima)],
            ...(saldoAwalPernyataan > 0 ? [['Jumlah Dana Tersedia', 'Rp.', fmtRpComma(totalDanaTersedia)]] : []),
            ['Penggunaan Dana BPPDGS', '', ''],
            ['a. Bantuan Santri', 'Rp', fmtRpComma(data.bantuanSantri)],
            ['b. Bantuan Guru', 'Rp', fmtRpComma(data.bantuanGuru)],
            ['Jumlah Penggunaan Periode Ini', 'Rp.', fmtRpComma(data.jumlahTotal)],
            ['Sisa Saldo Akhir Periode', 'Rp.', fmtRpComma(sisaSaldoAkhir)],
            ['(Bukti penggunaan terlampir)', '', ''],
          ] as Array<[string, string, string]>)),
    ];

    pushPage([
      ...makeKopWordNodes(),
      pB('PERNYATAAN TANGGUNG JAWAB', { bold: true, size: 24, align: AlignmentType.CENTER, before: 240, after: 240 }),
      pB('Yang bertanda tangan di bawah ini :', { size: 21, after: 60 }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: idRowsPernyataan.map(
          ([k, v]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 18, type: WidthType.PERCENTAGE }, children: [pB(k, { size: 21, after: 40 })] }),
                new TableCell({ borders: noBorder, width: { size: 82, type: WidthType.PERCENTAGE }, children: [pB(v, { size: 21, after: 40 })] }),
              ],
            })
        ),
      }),
      pB('dengan ini menyatakan bahwa:', { size: 21, before: 160, after: 80 }),
      pB(
        data.isPkbm
          ? `1. Belanja Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui ARKAS pada ${data.namaMadrasah} telah digunakan sesuai ketentuan Permendikdasmen Nomor 8 Tahun 2026 dan tidak untuk keperluan pribadi.`
          : `1. Belanja Bantuan Operasional Penyelenggaraan Pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} telah digunakan dalam rangka mendukung operasional lembaga dan tidak untuk keperluan pribadi.`,
        { size: 21, align: AlignmentType.JUSTIFIED, hanging: 360, line: 320, after: 100 }
      ),
      pB(
        data.isPkbm
          ? `2. Penggunaan Belanja Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} adalah sebagai berikut:`
          : `2. Penggunaan Belanja Dana Bantuan Operasional periode ${data.periodeLaporan} adalah sebagai berikut:`,
        { size: 21, align: AlignmentType.JUSTIFIED, hanging: 360, line: 320, after: 60 }
      ),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: rincianRinc.map(
          ([lbl, cur, amt]) =>
            new TableRow({
              children: [
                new TableCell({ borders: noBorder, width: { size: 10, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
                new TableCell({ borders: noBorder, width: { size: 48, type: WidthType.PERCENTAGE }, children: [pB(lbl, { size: 21, after: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 8, type: WidthType.PERCENTAGE }, children: [pB(cur, { size: 21, after: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 22, type: WidthType.PERCENTAGE }, children: [pB(amt, { size: 21, align: AlignmentType.RIGHT, after: 20 })] }),
                new TableCell({ borders: noBorder, width: { size: 12, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
              ],
            })
        ),
      }),
      pB(
        '3. Apabila dikemudian hari pernyataan ini tidak sesuai dengan keadaan yang sebenarnya, saya bersedia dikenakan sanksi administrasi dan/atau dituntut ganti rugi dan/atau tuntutan lainnya sesuai dengan ketentuan peraturan perundang-undangan yang berlaku.',
        { size: 21, align: AlignmentType.JUSTIFIED, hanging: 360, line: 320, before: 120, after: 120 }
      ),
      pB('Demikian surat pernyataan ini dibuat dengan sebenarnya, untuk dipergunakan sebagaimana mestinya.', {
        size: 21,
        align: AlignmentType.JUSTIFIED,
        indent: 720,
        line: 320,
        after: 280,
      }),
      makeSignatureWordTable(true),
    ]);
    }
  }

  if (selected.has('SCAN_PENGAMBILAN')) {
    const scanTitle = `${
      data.isPkbm
        ? 'SCAN PENGAMBILAN DANA BOSP / BOP KESETARAAN'
        : (data.isSmk || data.isFormalMadrasah)
          ? 'SCAN PENGAMBILAN DANA BOS / BOSP'
          : 'SCAN PENGAMBILAN DANA BPPDGS'
    }${data.tahap !== 'TAHUNAN' ? ` — ${data.tahap === 'TAHAP_1' ? 'TAHAP I' : 'TAHAP II'}` : ''}`;
    const scanNodes: any[] = [
      pB(scanTitle, { bold: true, underline: true, size: 24, align: AlignmentType.CENTER, after: 80 }),
      pB(`Periode: ${data.periodeLaporan}`, { italics: true, size: 20, align: AlignmentType.CENTER, after: 200 }),
    ];
    if (data.scanImages.length === 0) {
      scanNodes.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({
                  borders: gridBorder,
                  children: [
                    pB(
                      'Belum ada file scan buku tabungan / bukti pengambilan dana yang diunggah. Silakan unggah pada menu Pencairan Dana atau Dokumen Pendukung.',
                      { italics: true, size: 20, align: AlignmentType.CENTER, before: 600, after: 600 }
                    ),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    } else {
      data.scanImages.forEach((img, idx) => {
        if (idx > 0) {
          scanNodes.push(new Paragraph({ pageBreakBefore: true, children: [] }));
          scanNodes.push(pB(scanTitle, { bold: true, underline: true, size: 24, align: AlignmentType.CENTER, after: 240 }));
        }
        try {
          scanNodes.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new ImageRun({
                  type: getImageType(img.path),
                  data: fs.readFileSync(img.path),
                  transformation: { width: 520, height: 680 },
                }),
              ],
            })
          );
        } catch {
          scanNodes.push(pB(`Gagal memuat gambar: ${img.label}`, { italics: true, size: 20 }));
        }
      });
    }
    pushPage(scanNodes);
  }

  if (lpjBodyChildren.length > 0) {
    sectionsOut.push({
      properties: {
        page: {
          size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
          margin: { top: mTop, bottom: mBot, left: mLeft, right: mRight },
        },
      },
      children: lpjBodyChildren,
    });
  }

  return sectionsOut;
}
