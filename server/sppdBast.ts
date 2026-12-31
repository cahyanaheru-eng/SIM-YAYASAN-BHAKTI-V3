import PDFDocument from 'pdfkit';
import type Database from 'better-sqlite3';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import { drawUploadedKopPdf, makeUploadedKopWordNode, resolveKopImageFile } from './kopHelper.ts';

// ==================== TYPES ====================
export interface SuratTugasKop {
  baris_1: string;
  baris_2: string;
  nama_unit: string;
  alamat: string;
  kontak: string;
}

export interface SuratTugasPesertaRow {
  nama: string;
  nip_nik: string;
  pangkat_gol: string;
  jabatan: string;
}

export interface SuratTugasDetail {
  doc_kind: 'SURAT_TUGAS';
  kop: SuratTugasKop;
  judul: string;
  nomor: string;
  dasar_1: string;
  dasar_2: string;
  kepada_rows: SuratTugasPesertaRow[];
  untuk: string;
  hari_tanggal: string;
  waktu: string;
  tempat: string;
  penutup: string;
  ttd_tempat: string;
  ttd_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
  ttd_nip: string;
}

export interface BastItemRow {
  nama_barang: string;
  spesifikasi: string;
  vol: string;
  satuan: string;
  harga_satuan: string;
  jumlah_harga: string;
  kondisi: string;
}

export interface BastDetail {
  doc_kind: 'BERITA_ACARA';
  kop: SuratTugasKop;
  judul: string;
  subjudul: string;
  nomor: string;
  kalimat_pembuka: string;
  pihak1_nama: string;
  pihak1_jabatan: string;
  pihak1_perusahaan: string;
  pihak1_alamat: string;
  pihak1_telepon: string;
  pihak2_nama: string;
  pihak2_nip: string;
  pihak2_jabatan: string;
  pihak2_instansi: string;
  pihak2_alamat: string;
  spk_nomor: string;
  spk_tanggal: string;
  nota_nomor: string;
  nota_tanggal: string;
  sumber_dana_label: string;
  tahun_anggaran: string;
  items: BastItemRow[];
  total_jumlah: string;
  terbilang: string;
  penutup: string;
  ttd_tempat_tanggal: string;
  ttd_pihak1_label_toko: string;
  ttd_pihak1_nama: string;
  ttd_pihak1_jabatan: string;
  ttd_pihak2_label_jabatan: string;
  ttd_pihak2_nama: string;
  ttd_pihak2_nip: string;
}

// ==================== HELPERS ====================
const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];
const ROMAWI = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const F4_PORTRAIT: [number, number] = [609.45, 935.43];

function terbilangAngka(n: number): string {
  const num = Math.floor(Math.abs(n));
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  if (num < 12) return satuan[num];
  if (num < 20) return `${terbilangAngka(num - 10)} belas`;
  if (num < 100) return `${terbilangAngka(Math.floor(num / 10))} puluh ${terbilangAngka(num % 10)}`.trim();
  if (num < 200) return `seratus ${terbilangAngka(num - 100)}`.trim();
  if (num < 1000) return `${terbilangAngka(Math.floor(num / 100))} ratus ${terbilangAngka(num % 100)}`.trim();
  if (num < 2000) return `seribu ${terbilangAngka(num - 1000)}`.trim();
  if (num < 1_000_000) return `${terbilangAngka(Math.floor(num / 1000))} ribu ${terbilangAngka(num % 1000)}`.trim();
  if (num < 1_000_000_000) return `${terbilangAngka(Math.floor(num / 1_000_000))} juta ${terbilangAngka(num % 1_000_000)}`.trim();
  if (num < 1_000_000_000_000) return `${terbilangAngka(Math.floor(num / 1_000_000_000))} miliar ${terbilangAngka(num % 1_000_000_000)}`.trim();
  return `${terbilangAngka(Math.floor(num / 1_000_000_000_000))} triliun ${terbilangAngka(num % 1_000_000_000_000)}`.trim();
}

export function terbilangRupiahBaku(amount: number): string {
  const n = Math.round(Number(amount || 0));
  if (!Number.isFinite(n) || n === 0) return 'nol';
  return terbilangAngka(n).replace(/\s+/g, ' ').trim();
}

function parseIso(iso?: string | null): Date | null {
  const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtTanggalID(iso?: string | null): string {
  const d = parseIso(iso);
  if (!d) return String(iso || '-');
  return `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function fmtHariTanggalID(iso?: string | null): string {
  const d = parseIso(iso);
  if (!d) return String(iso || '-');
  return `${HARI_ID[d.getDay()]}, ${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function fmtTanggalNumeric(iso?: string | null): string {
  const d = parseIso(iso);
  if (!d) return '.... - .... - 2026';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd} - ${mm} - ${d.getFullYear()}`;
}

function fmtNumberID(val: number): string {
  return Math.round(Number(val || 0)).toLocaleString('id-ID');
}

function parseNumeric(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const raw = String(val || '').replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.');
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function getUnitDanaMeta(jenjangKode: string): {
  singkat: string;
  lengkap: string;
  kepala: string;
  instansiTerm: string;
  rencanaTerm: string;
} {
  const k = (jenjangKode || '').toUpperCase();
  if (k === 'PKBM') {
    return {
      singkat: 'BOSP',
      lengkap: 'Bantuan Operasional Satuan Pendidikan (BOSP)',
      kepala: 'Ketua PKBM',
      instansiTerm: 'PKBM',
      rencanaTerm: 'RKAS',
    };
  }
  if (k === 'ULA' || k === 'WST') {
    return {
      singkat: 'BPPDGS',
      lengkap: 'Bantuan Operasional / BPPDGS',
      kepala: 'Kepala Madrasah',
      instansiTerm: 'Madrasah',
      rencanaTerm: 'RKAM',
    };
  }
  if (k === 'SMK') {
    return {
      singkat: 'BOSP',
      lengkap: 'Bantuan Operasional Satuan Pendidikan (BOSP)',
      kepala: 'Kepala Sekolah',
      instansiTerm: 'Sekolah',
      rencanaTerm: 'RKAS',
    };
  }
  return {
    singkat: 'BOS',
    lengkap: 'Bantuan Operasional Sekolah / Madrasah (BOS)',
    kepala: 'Kepala Madrasah',
    instansiTerm: 'Madrasah',
    rencanaTerm: 'RKAM',
  };
}

function buildKopMeta(profil: any, yayasan: any, jenjangRow: any): SuratTugasKop {
  const alamat = String(profil?.alamat || yayasan?.alamat_lengkap || 'Ds. Suruhan Lor, Kec. Bandung, Kab. Tulungagung').trim();
  const telp = String(profil?.telepon || yayasan?.telepon || '-').trim();
  const email = String(profil?.email || yayasan?.email || '-').trim();
  const npsn = String(profil?.nomor_identitas || '-').trim();
  return {
    baris_1: String(profil?.nama_yayasan || yayasan?.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”').trim().toUpperCase(),
    baris_2: String(profil?.sk_kemenkumham || yayasan?.no_sk_kemenkumham || 'DINAS PENDIDIKAN / KEMENAG').trim(),
    nama_unit: String(profil?.nama_madrasah || jenjangRow?.nama || 'NAMA SATUAN PENDIDIKAN').trim().toUpperCase(),
    alamat: `Alamat : ${alamat}`,
    kontak: `Telp. ${telp} | Email : ${email} | NSM/NPSN : ${npsn}`,
  };
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

// ==================== DEFAULT BUILDERS ====================
export function buildDefaultSuratTugasDetail(db: Database.Database, docRow: any): SuratTugasDetail {
  const jenjangId = Number(docRow?.jenjang_id || 1);
  const tahun = Number(docRow?.tahun || 2026);
  const jenjangRow = (db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any) || {};
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  let yayasan: any = {};
  try { yayasan = (db.prepare('SELECT * FROM yayasan_profil LIMIT 1').get() as any) || {}; } catch { /* ignore */ }

  const kode = String(jenjangRow?.kode || '').toUpperCase();
  const meta = getUnitDanaMeta(kode);
  const namaUnit = String(profil?.nama_madrasah || jenjangRow?.nama || 'Madrasah').trim();
  const kab = String(profil?.kabupaten || yayasan?.kabupaten || 'Tulungagung').trim();
  const d = parseIso(docRow?.tanggal);
  const blnRomawi = d ? ROMAWI[d.getMonth()] : 'VII';

  // Populate kepada_rows from peserta_json or active ustadz
  let peserta: Array<{ nama: string; jabatan?: string; nip_nik?: string; pangkat_gol?: string }> = [];
  try {
    const parsed = JSON.parse(docRow?.peserta_json || '[]');
    if (Array.isArray(parsed)) peserta = parsed;
  } catch { /* ignore */ }

  const ustRows = db
    .prepare('SELECT nama, nip, nik, jabatan, status_kepegawaian FROM ustadz WHERE jenjang_id = ? AND aktif = 1 ORDER BY id ASC')
    .all(jenjangId) as Array<{ nama: string; nip?: string; nik?: string; jabatan?: string; status_kepegawaian?: string }>;
  const byName = new Map(ustRows.map((u) => [u.nama.trim().toLowerCase(), u]));

  const kepadaRows: SuratTugasPesertaRow[] =
    peserta.length > 0
      ? peserta.map((p) => {
          const match = byName.get(String(p.nama || '').trim().toLowerCase());
          return {
            nama: String(p.nama || '').trim(),
            nip_nik: String(p.nip_nik || match?.nip || match?.nik || '-').trim(),
            pangkat_gol: String(p.pangkat_gol || '-').trim(),
            jabatan: String(p.jabatan || match?.jabatan || 'Guru').trim(),
          };
        })
      : [{ nama: '', nip_nik: '', pangkat_gol: '-', jabatan: '' }];

  const judulKegiatan = String(docRow?.judul || 'Kegiatan Rapat / Koordinasi').trim();
  const agendaText = String(docRow?.agenda_uraian || '').trim();
  const nomorDefault = String(docRow?.nomor_dokumen || '').trim() || `800 / ${String(docRow?.id || '001').padStart(3, '0')} / ${kode || 'UNIT'} / ${blnRomawi} / ${tahun}`;
  const ttdJabatanClean = /^(madrasah|sekolah|smk|smp|sd|mi|mts|ma|pkbm)\b/i.test(namaUnit)
    ? `Kepala ${namaUnit},`
    : `${meta.kepala} ${namaUnit},`;

  return {
    doc_kind: 'SURAT_TUGAS',
    kop: buildKopMeta(profil, yayasan, jenjangRow),
    judul: 'SURAT TUGAS',
    nomor: nomorDefault,
    dasar_1: `Surat Undangan / Surat Edaran dari [Instansi Pengundang] Nomor: .................... tanggal ${fmtTanggalID(docRow?.tanggal)} perihal ${judulKegiatan}.`,
    dasar_2: `Program Kerja dan ${meta.rencanaTerm} ${namaUnit} Tahun Anggaran ${tahun}.`,
    kepada_rows: kepadaRows,
    untuk: agendaText || `Melaksanakan tugas menghadiri / mengikuti kegiatan ${judulKegiatan} yang diselenggarakan pada:`,
    hari_tanggal: fmtHariTanggalID(docRow?.tanggal),
    waktu: String(docRow?.waktu || '08.00 WIB s.d. selesai').trim(),
    tempat: String(docRow?.tempat || namaUnit).trim(),
    penutup: `Demikian Surat Tugas ini dibuat untuk dilaksanakan dengan penuh rasa tanggung jawab dan setelah selesai melaksanakan tugas agar melaporkan hasilnya secara tertulis kepada ${meta.kepala}.`,
    ttd_tempat: kab,
    ttd_tanggal: fmtTanggalID(docRow?.tanggal),
    ttd_jabatan: ttdJabatanClean,
    ttd_nama: String(profil?.nama_kepala || '..............................').trim().toUpperCase(),
    ttd_nip: String(profil?.nip_kepala || '-').trim(),
  };
}

export function buildDefaultBastDetail(db: Database.Database, docRow: any): BastDetail {
  const jenjangId = Number(docRow?.jenjang_id || 1);
  const tahun = Number(docRow?.tahun || 2026);
  const jenjangRow = (db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any) || {};
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  let yayasan: any = {};
  try { yayasan = (db.prepare('SELECT * FROM yayasan_profil LIMIT 1').get() as any) || {}; } catch { /* ignore */ }

  const kode = String(jenjangRow?.kode || '').toUpperCase();
  const meta = getUnitDanaMeta(kode);
  const namaUnit = String(profil?.nama_madrasah || jenjangRow?.nama || 'Madrasah').trim();
  const kab = String(profil?.kabupaten || yayasan?.kabupaten || 'Tulungagung').trim();
  const alamatSekolah = String(profil?.alamat || yayasan?.alamat_lengkap || '').trim();

  // Pull linked transaction, vendor (rekanan), nota, kwitansi, and detail_transaksi
  let trx: any = null;
  let rekanan: any = null;
  let nota: any = null;
  let kwitansi: any = null;
  let trxItems: any[] = [];
  if (docRow?.transaksi_id) {
    trx = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(Number(docRow.transaksi_id)) as any;
    if (trx) {
      if (trx.nama_penerima) {
        rekanan = db
          .prepare('SELECT * FROM rekanan WHERE jenjang_id = ? AND LOWER(TRIM(nama_toko)) = LOWER(TRIM(?)) LIMIT 1')
          .get(jenjangId, String(trx.nama_penerima)) as any;
      }
      nota = db.prepare('SELECT * FROM nota WHERE transaksi_id = ? ORDER BY id DESC LIMIT 1').get(trx.id) as any;
      kwitansi = db.prepare('SELECT * FROM kwitansi WHERE transaksi_id = ? ORDER BY id DESC LIMIT 1').get(trx.id) as any;
      trxItems = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ? ORDER BY id ASC').all(trx.id) as any[];
    }
  }

  const effectiveDateIso = trx?.tanggal || docRow?.tanggal;
  const d = parseIso(effectiveDateIso);
  const blnRomawi = d ? ROMAWI[d.getMonth()] : 'VII';
  const pembukaTanggal = d
    ? `Pada hari ini, ${HARI_ID[d.getDay()]} tanggal ${terbilangAngka(d.getDate())} bulan ${BULAN_ID[d.getMonth()]} tahun ${terbilangAngka(d.getFullYear())} (${fmtTanggalNumeric(effectiveDateIso)}), yang bertanda tangan di bawah ini:`
    : `Pada hari ini, .................... tanggal .................... bulan .................... tahun ${terbilangAngka(tahun)} (.... - .... - ${tahun}), yang bertanda tangan di bawah ini:`;

  const items: BastItemRow[] =
    trxItems.length > 0
      ? trxItems.map((it) => {
          const vol = Number(it.volume || 1);
          const harga = Number(it.harga_satuan || 0);
          const sub = Number(it.subtotal ?? vol * harga);
          return {
            nama_barang: String(it.nama_barang || ''),
            spesifikasi: '-',
            vol: String(vol),
            satuan: String(it.satuan || 'buah'),
            harga_satuan: fmtNumberID(harga),
            jumlah_harga: fmtNumberID(sub),
            kondisi: 'Baik / Lengkap',
          };
        })
      : trx
        ? [
            {
              nama_barang: String(trx.uraian || docRow?.judul || 'Barang / Jasa'),
              spesifikasi: '-',
              vol: '1',
              satuan: 'paket',
              harga_satuan: fmtNumberID(Number(trx.jumlah || 0)),
              jumlah_harga: fmtNumberID(Number(trx.jumlah || 0)),
              kondisi: 'Baik / Lengkap',
            },
          ]
        : [
            { nama_barang: '', spesifikasi: '', vol: '', satuan: '', harga_satuan: '', jumlah_harga: '', kondisi: 'Baik / Lengkap' },
            { nama_barang: '', spesifikasi: '', vol: '', satuan: '', harga_satuan: '', jumlah_harga: '', kondisi: 'Baik / Lengkap' },
          ];

  const totalNum = trxItems.length > 0
    ? trxItems.reduce((s, it) => s + Number(it.subtotal ?? Number(it.volume || 1) * Number(it.harga_satuan || 0)), 0)
    : Number(trx?.jumlah || 0);

  const nomorDefault =
    String(docRow?.nomor_dokumen || '').trim() ||
    `${String(docRow?.id || '001').padStart(3, '0')} / ${blnRomawi} / BAST-${meta.singkat} / ${tahun}`;

  const pihak1Toko = String(rekanan?.nama_toko || trx?.nama_penerima || '').trim();
  const pihak1Nama = String(rekanan?.nama_pemilik || '').trim();
  const pihak1Alamat = String(rekanan?.alamat || trx?.alamat_penerima || '').trim();
  const pihak1Telp = String(rekanan?.telepon || '').trim();

  return {
    doc_kind: 'BERITA_ACARA',
    kop: buildKopMeta(profil, yayasan, jenjangRow),
    judul: 'BERITA ACARA SERAH TERIMA (BAST)',
    subjudul: `PEMBELIAN BARANG / JASA DANA ${meta.singkat} TAHUN ANGGARAN ${tahun}`,
    nomor: nomorDefault,
    kalimat_pembuka: pembukaTanggal,
    pihak1_nama: pihak1Nama || '[Nama Lengkap Penyedia / Pemilik Toko]',
    pihak1_jabatan: 'Pemilik / Direktur / Pimpinan',
    pihak1_perusahaan: pihak1Toko || '[Nama Toko / CV / PT]',
    pihak1_alamat: pihak1Alamat || '[Alamat Lengkap Penyedia]',
    pihak1_telepon: pihak1Telp || '-',
    pihak2_nama: String(profil?.nama_kepala || '[Nama Lengkap Kepala]').trim(),
    pihak2_nip: String(profil?.nip_kepala || '-').trim(),
    pihak2_jabatan: `${meta.kepala} / Tim Pengelola Dana ${meta.singkat}`,
    pihak2_instansi: namaUnit,
    pihak2_alamat: alamatSekolah || kab,
    spk_nomor: trx?.nomor_transaksi ? `SP/${trx.nomor_transaksi}` : '....................',
    spk_tanggal: fmtTanggalID(effectiveDateIso),
    nota_nomor: nota?.nomor_nota || kwitansi?.nomor_kwitansi || trx?.nomor_transaksi || '....................',
    nota_tanggal: fmtTanggalID(nota?.tanggal || kwitansi?.tanggal || effectiveDateIso),
    sumber_dana_label: meta.lengkap,
    tahun_anggaran: String(tahun),
    items,
    total_jumlah: totalNum > 0 ? fmtNumberID(totalNum) : '',
    terbilang: totalNum > 0 ? terbilangRupiahBaku(totalNum) : '............................................................',
    penutup: `Barang/jasa tersebut di atas telah diperiksa bersama dalam keadaan baik, cukup, lengkap, dan sesuai dengan pesanan serta spesifikasi yang disepakati. Demikian Berita Acara Serah Terima (BAST) ini dibuat dengan sebenarnya dalam rangkap secukupnya untuk dipergunakan sebagaimana mestinya sebagai bahan pertanggungjawaban (LPJ) Dana ${meta.singkat} ${kab} Tahun Anggaran ${tahun}.`,
    ttd_tempat_tanggal: `${kab}, ${fmtTanggalID(effectiveDateIso)}`,
    ttd_pihak1_label_toko: pihak1Toko || '[Nama Toko / Penyedia]',
    ttd_pihak1_nama: pihak1Nama || '',
    ttd_pihak1_jabatan: 'Pemilik / Direktur',
    ttd_pihak2_label_jabatan: meta.kepala,
    ttd_pihak2_nama: String(profil?.nama_kepala || '').trim(),
    ttd_pihak2_nip: String(profil?.nip_kepala || '').trim(),
  };
}

// ==================== SANITIZERS & PARSERS ====================
export function sanitizeSuratTugasDetail(input: any, fallback: SuratTugasDetail): SuratTugasDetail {
  const kop = input?.kop || {};
  const rows: SuratTugasPesertaRow[] = Array.isArray(input?.kepada_rows)
    ? input.kepada_rows.slice(0, 100).map((r: any) => ({
        nama: asStr(r?.nama),
        nip_nik: asStr(r?.nip_nik),
        pangkat_gol: asStr(r?.pangkat_gol),
        jabatan: asStr(r?.jabatan),
      }))
    : fallback.kepada_rows;

  return {
    doc_kind: 'SURAT_TUGAS',
    kop: {
      baris_1: asStr(kop.baris_1, fallback.kop.baris_1),
      baris_2: asStr(kop.baris_2, fallback.kop.baris_2),
      nama_unit: asStr(kop.nama_unit, fallback.kop.nama_unit),
      alamat: asStr(kop.alamat, fallback.kop.alamat),
      kontak: asStr(kop.kontak, fallback.kop.kontak),
    },
    judul: asStr(input?.judul, fallback.judul),
    nomor: asStr(input?.nomor, fallback.nomor),
    dasar_1: asStr(input?.dasar_1, fallback.dasar_1),
    dasar_2: asStr(input?.dasar_2, fallback.dasar_2),
    kepada_rows: rows.length > 0 ? rows : [{ nama: '', nip_nik: '', pangkat_gol: '', jabatan: '' }],
    untuk: asStr(input?.untuk, fallback.untuk),
    hari_tanggal: asStr(input?.hari_tanggal, fallback.hari_tanggal),
    waktu: asStr(input?.waktu, fallback.waktu),
    tempat: asStr(input?.tempat, fallback.tempat),
    penutup: asStr(input?.penutup, fallback.penutup),
    ttd_tempat: asStr(input?.ttd_tempat, fallback.ttd_tempat),
    ttd_tanggal: asStr(input?.ttd_tanggal, fallback.ttd_tanggal),
    ttd_jabatan: asStr(input?.ttd_jabatan, fallback.ttd_jabatan),
    ttd_nama: asStr(input?.ttd_nama, fallback.ttd_nama),
    ttd_nip: asStr(input?.ttd_nip, fallback.ttd_nip),
  };
}

export function parseSuratTugasDetail(db: Database.Database, docRow: any): SuratTugasDetail {
  const fallback = buildDefaultSuratTugasDetail(db, docRow);
  const raw = docRow?.detail_json;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.doc_kind === 'SURAT_TUGAS') {
      return sanitizeSuratTugasDetail(parsed, fallback);
    }
  } catch { /* ignore */ }
  return fallback;
}

export function sanitizeBastDetail(input: any, fallback: BastDetail): BastDetail {
  const kop = input?.kop || {};
  const items: BastItemRow[] = Array.isArray(input?.items)
    ? input.items.slice(0, 120).map((r: any) => ({
        nama_barang: asStr(r?.nama_barang),
        spesifikasi: asStr(r?.spesifikasi),
        vol: asStr(r?.vol),
        satuan: asStr(r?.satuan),
        harga_satuan: asStr(r?.harga_satuan),
        jumlah_harga: asStr(r?.jumlah_harga),
        kondisi: asStr(r?.kondisi, 'Baik / Lengkap'),
      }))
    : fallback.items;

  let totalStr = asStr(input?.total_jumlah, fallback.total_jumlah);
  let terbilangStr = asStr(input?.terbilang, fallback.terbilang);
  const computedSum = items.reduce((s, it) => s + parseNumeric(it.jumlah_harga), 0);
  if (!totalStr && computedSum > 0) {
    totalStr = fmtNumberID(computedSum);
    terbilangStr = terbilangRupiahBaku(computedSum);
  }

  return {
    doc_kind: 'BERITA_ACARA',
    kop: {
      baris_1: asStr(kop.baris_1, fallback.kop.baris_1),
      baris_2: asStr(kop.baris_2, fallback.kop.baris_2),
      nama_unit: asStr(kop.nama_unit, fallback.kop.nama_unit),
      alamat: asStr(kop.alamat, fallback.kop.alamat),
      kontak: asStr(kop.kontak, fallback.kop.kontak),
    },
    judul: asStr(input?.judul, fallback.judul),
    subjudul: asStr(input?.subjudul, fallback.subjudul),
    nomor: asStr(input?.nomor, fallback.nomor),
    kalimat_pembuka: asStr(input?.kalimat_pembuka, fallback.kalimat_pembuka),
    pihak1_nama: asStr(input?.pihak1_nama, fallback.pihak1_nama),
    pihak1_jabatan: asStr(input?.pihak1_jabatan, fallback.pihak1_jabatan),
    pihak1_perusahaan: asStr(input?.pihak1_perusahaan, fallback.pihak1_perusahaan),
    pihak1_alamat: asStr(input?.pihak1_alamat, fallback.pihak1_alamat),
    pihak1_telepon: asStr(input?.pihak1_telepon, fallback.pihak1_telepon),
    pihak2_nama: asStr(input?.pihak2_nama, fallback.pihak2_nama),
    pihak2_nip: asStr(input?.pihak2_nip, fallback.pihak2_nip),
    pihak2_jabatan: asStr(input?.pihak2_jabatan, fallback.pihak2_jabatan),
    pihak2_instansi: asStr(input?.pihak2_instansi, fallback.pihak2_instansi),
    pihak2_alamat: asStr(input?.pihak2_alamat, fallback.pihak2_alamat),
    spk_nomor: asStr(input?.spk_nomor, fallback.spk_nomor),
    spk_tanggal: asStr(input?.spk_tanggal, fallback.spk_tanggal),
    nota_nomor: asStr(input?.nota_nomor, fallback.nota_nomor),
    nota_tanggal: asStr(input?.nota_tanggal, fallback.nota_tanggal),
    sumber_dana_label: asStr(input?.sumber_dana_label, fallback.sumber_dana_label),
    tahun_anggaran: asStr(input?.tahun_anggaran, fallback.tahun_anggaran),
    items: items.length > 0 ? items : [{ nama_barang: '', spesifikasi: '', vol: '', satuan: '', harga_satuan: '', jumlah_harga: '', kondisi: 'Baik / Lengkap' }],
    total_jumlah: totalStr,
    terbilang: terbilangStr,
    penutup: asStr(input?.penutup, fallback.penutup),
    ttd_tempat_tanggal: asStr(input?.ttd_tempat_tanggal, fallback.ttd_tempat_tanggal),
    ttd_pihak1_label_toko: asStr(input?.ttd_pihak1_label_toko, fallback.ttd_pihak1_label_toko),
    ttd_pihak1_nama: asStr(input?.ttd_pihak1_nama, fallback.ttd_pihak1_nama),
    ttd_pihak1_jabatan: asStr(input?.ttd_pihak1_jabatan, fallback.ttd_pihak1_jabatan),
    ttd_pihak2_label_jabatan: asStr(input?.ttd_pihak2_label_jabatan, fallback.ttd_pihak2_label_jabatan),
    ttd_pihak2_nama: asStr(input?.ttd_pihak2_nama, fallback.ttd_pihak2_nama),
    ttd_pihak2_nip: asStr(input?.ttd_pihak2_nip, fallback.ttd_pihak2_nip),
  };
}

export function parseBastDetail(db: Database.Database, docRow: any): BastDetail {
  const fallback = buildDefaultBastDetail(db, docRow);
  const raw = docRow?.detail_json;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.doc_kind === 'BERITA_ACARA') {
      return sanitizeBastDetail(parsed, fallback);
    }
  } catch { /* ignore */ }
  return fallback;
}

// ==================== SHARED PDF & WORD KOP SURAT ====================
function drawOfficialKopPdf(
  doc: PDFKit.PDFDocument,
  kop: SuratTugasKop,
  profil: any,
  left: number,
  width: number,
  startY: number,
  maxH: number = 86
): number {
  const uploadedY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, left + width, startY, maxH);
  if (uploadedY !== null) return uploadedY + 4;

  const logoAbs = resolveKopImageFile(profil?.logo_path);
  const textLeft = logoAbs ? left + 68 : left;
  const textW = logoAbs ? width - 68 : width;
  if (logoAbs) {
    try { doc.image(logoAbs, left, startY + 2, { fit: [60, 60] }); } catch { /* ignore */ }
  }

  let y = startY;
  doc.fillColor('#000000');
  doc.font('Times-Bold').fontSize(11.5).text(kop.baris_1 || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1;
  doc.font('Times-Bold').fontSize(11).text(kop.baris_2 || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1;
  doc.font('Times-Bold').fontSize(13).text(kop.nama_unit || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1.5;
  doc.font('Times-Roman').fontSize(8.5).text(kop.alamat || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1;
  doc.font('Times-Roman').fontSize(8.5).text(kop.kontak || '', textLeft, y, { width: textW, align: 'center' });
  y = Math.max(doc.y + 6, logoAbs ? startY + 68 : doc.y + 6);

  doc.save();
  doc.lineWidth(2.4).strokeColor('#000000').moveTo(left, y).lineTo(left + width, y).stroke();
  doc.lineWidth(0.75).strokeColor('#000000').moveTo(left, y + 3.5).lineTo(left + width, y + 3.5).stroke();
  doc.restore();
  return y + 14;
}

const NO_BORDER = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};
const NO_TBL_BORDERS = {
  ...NO_BORDER,
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};
const BLK_BORDER = {
  top: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  left: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  right: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
};

function tnr(
  text: string,
  opts: { bold?: boolean; italics?: boolean; underline?: boolean; size?: number; color?: string } = {}
): TextRun {
  return new TextRun({
    text,
    font: 'Times New Roman',
    size: opts.size ?? 20, // 10pt default
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color ?? '000000',
    underline: opts.underline ? { type: UnderlineType.SINGLE } : undefined,
  });
}

function buildOfficialKopWord(kop: SuratTugasKop, profil: any, pageBreakBefore = false): Paragraph[] {
  const uploaded = makeUploadedKopWordNode(profil?.kop_surat_path, 630, 128);
  if (uploaded && uploaded.length > 0) {
    const out: Paragraph[] = [];
    if (pageBreakBefore) out.push(new Paragraph({ pageBreakBefore: true, spacing: { before: 0, after: 0 }, children: [] }));
    out.push(...uploaded);
    return out;
  }
  return [
    new Paragraph({ pageBreakBefore, alignment: AlignmentType.CENTER, spacing: { before: 0, after: 15 }, children: [tnr(kop.baris_1, { bold: true, size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 15 }, children: [tnr(kop.baris_2, { bold: true, size: 21 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 15 }, children: [tnr(kop.nama_unit, { bold: true, size: 25 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 10 }, children: [tnr(kop.alamat, { size: 17 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 50 }, children: [tnr(kop.kontak, { size: 17 })] }),
    new Paragraph({
      spacing: { before: 0, after: 180 },
      border: {
        top: { style: BorderStyle.SINGLE, size: 22, color: '000000', space: 1 },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000', space: 2 },
      },
      children: [new TextRun({ text: '', size: 2 })],
    }),
  ];
}

function pctToDxa(totalDxa: number, pcts: number[]): number[] {
  const out = pcts.map((p) => Math.floor((totalDxa * p) / 100));
  const diff = totalDxa - out.reduce((a, b) => a + b, 0);
  if (out.length > 0) out[out.length - 1] += diff;
  return out;
}

const DEFAULT_ST_CONTENT_DXA = convertMillimetersToTwip(179); // F4 (215mm) - 2*18mm
const DEFAULT_BAST_CONTENT_DXA = convertMillimetersToTwip(183); // F4 (215mm) - 2*16mm

function buildKvTableWord(
  rows: Array<[string, string]>,
  labelPct: number,
  fontSize = 20,
  spaceAfter = 20,
  totalWidthDxa = DEFAULT_ST_CONTENT_DXA
): Table {
  const valPct = Math.max(20, 97 - labelPct);
  const colW = pctToDxa(totalWidthDxa, [labelPct, 3, valPct]);
  return new Table({
    width: { size: totalWidthDxa, type: WidthType.DXA },
    columnWidths: colW,
    layout: TableLayoutType.FIXED,
    borders: NO_TBL_BORDERS,
    rows: rows.map(
      ([k, v]) =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[0], type: WidthType.DXA },
              margins: { top: 15, bottom: 15, left: 0, right: 20 },
              children: [new Paragraph({ spacing: { before: 0, after: spaceAfter }, children: [tnr(k, { size: fontSize })] })],
            }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[1], type: WidthType.DXA },
              margins: { top: 15, bottom: 15, left: 0, right: 0 },
              children: [new Paragraph({ spacing: { before: 0, after: spaceAfter }, children: [tnr(':', { size: fontSize })] })],
            }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[2], type: WidthType.DXA },
              margins: { top: 15, bottom: 15, left: 20, right: 0 },
              children: [new Paragraph({ spacing: { before: 0, after: spaceAfter }, children: [tnr(v, { size: fontSize })] })],
            }),
          ],
        })
    ),
  });
}

// ==================== SURAT TUGAS / SPPD PDF ====================
export function renderSuratTugasPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  docRow: any,
  addFirstPage = false
) {
  const detail = parseSuratTugasDetail(db, docRow);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
  if (addFirstPage) doc.addPage({ size: F4_PORTRAIT, margin: 0 });
  const left = 50;
  const width = doc.page.width - left * 2;
  let y = drawOfficialKopPdf(doc, detail.kop, profil, left, width, 40);

  doc.fillColor('#000000').font('Times-Bold').fontSize(13).text(detail.judul || 'SURAT TUGAS', left, y, {
    width,
    align: 'center',
    underline: true,
  });
  y = doc.y + 3;
  doc.font('Times-Roman').fontSize(10.5).text(`Nomor : ${detail.nomor}`, left, y, { width, align: 'center' });
  y = doc.y + 16;

  // Dasar block
  doc.font('Times-Roman').fontSize(10.2);
  doc.text('Dasar', left, y, { width: 88 });
  doc.text(':', left + 88, y, { width: 10 });
  const dasarW = width - 114;
  doc.text('1.', left + 98, y, { width: 16 });
  doc.text(detail.dasar_1, left + 114, y, { width: dasarW, lineGap: 2 });
  y = doc.y + 4;
  doc.text('2.', left + 98, y, { width: 16 });
  doc.text(detail.dasar_2, left + 114, y, { width: dasarW, lineGap: 2 });
  y = doc.y + 18;

  // MEMERINTAHKAN :
  doc.font('Times-Bold').fontSize(11).text('MEMERINTAHKAN :', left, y, { width, align: 'center' });
  y = doc.y + 10;
  doc.font('Times-Bold').fontSize(10.2).text('Kepada :', left, y);
  y = doc.y + 6;

  // 5-col table
  const cols = [
    Math.round(width * 0.06),
    Math.round(width * 0.29),
    Math.round(width * 0.23),
    Math.round(width * 0.18),
    width - Math.round(width * 0.06) - Math.round(width * 0.29) - Math.round(width * 0.23) - Math.round(width * 0.18),
  ];
  const headers = ['No', 'Nama Lengkap', 'NIP / NIK', 'Pangkat / Gol.', 'Jabatan'];
  const drawHdr = (yy: number) => {
    const hh = 22;
    let cx = left;
    doc.save().lineWidth(0.75).strokeColor('#000000');
    headers.forEach((h, i) => {
      doc.rect(cx, yy, cols[i], hh).fillAndStroke('#F1F5F9', '#000000');
      doc.fillColor('#000000').font('Times-Bold').fontSize(9.8).text(h, cx + 3, yy + 6, { width: cols[i] - 6, align: 'center' });
      cx += cols[i];
    });
    doc.restore();
    return yy + hh;
  };
  y = drawHdr(y);

  const rows = detail.kepada_rows.length > 0 ? detail.kepada_rows : [{ nama: '', nip_nik: '', pangkat_gol: '', jabatan: '' }];
  rows.forEach((r, idx) => {
    doc.font('Times-Roman').fontSize(9.8);
    const hNama = doc.heightOfString(r.nama || ' ', { width: cols[1] - 8 });
    const hJab = doc.heightOfString(r.jabatan || ' ', { width: cols[4] - 8 });
    const rowH = Math.max(22, Math.max(hNama, hJab) + 10);
    if (y + rowH > doc.page.height - 200) {
      doc.addPage({ size: F4_PORTRAIT, margin: 0 });
      y = drawOfficialKopPdf(doc, detail.kop, profil, left, width, 40);
      y = drawHdr(y);
    }
    let cx = left;
    doc.save().lineWidth(0.75).strokeColor('#000000');
    cols.forEach((cw) => { doc.rect(cx, y, cw, rowH).stroke(); cx += cw; });
    doc.restore();
    doc.fillColor('#000000').font('Times-Roman').fontSize(9.8);
    const ty = y + (rowH - 9.5) / 2;
    doc.text(String(idx + 1), left + 2, ty, { width: cols[0] - 4, align: 'center' });
    doc.text(r.nama || '', left + cols[0] + 5, y + 6, { width: cols[1] - 10 });
    doc.text(r.nip_nik || '', left + cols[0] + cols[1] + 5, ty, { width: cols[2] - 10, align: 'center' });
    doc.text(r.pangkat_gol || '', left + cols[0] + cols[1] + cols[2] + 5, ty, { width: cols[3] - 10, align: 'center' });
    doc.text(r.jabatan || '', left + cols[0] + cols[1] + cols[2] + cols[3] + 5, y + 6, { width: cols[4] - 10 });
    y += rowH;
  });

  y += 18;
  const kvPairs: Array<[string, string, boolean]> = [
    ['Untuk', detail.untuk, true],
    ['Hari / Tanggal', detail.hari_tanggal, false],
    ['Waktu', detail.waktu, false],
    ['Tempat', detail.tempat, false],
  ];
  for (const [k, v, boldLbl] of kvPairs) {
    doc.font(boldLbl ? 'Times-Bold' : 'Times-Roman').fontSize(10.2).text(k, left, y, { width: 88 });
    doc.font('Times-Roman').text(':', left + 88, y, { width: 10 });
    const h = doc.heightOfString(v || ' ', { width: width - 102, lineGap: 2 });
    doc.text(v || ' ', left + 100, y, { width: width - 102, lineGap: 2 });
    y += Math.max(17, h + 5);
  }

  y += 14;
  doc.font('Times-Roman').fontSize(10.2).text(detail.penutup, left, y, { width, align: 'justify', lineGap: 2.5 });
  y = doc.y + 30;

  // Signature block (right side)
  const sigW = 205;
  const sigX = left + width - sigW;
  doc.font('Times-Roman').fontSize(10.2);
  doc.text('Ditetapkan di', sigX, y, { width: 68 });
  doc.text(`: ${detail.ttd_tempat}`, sigX + 68, y, { width: sigW - 68 });
  y = doc.y + 2;
  doc.text('Pada tanggal', sigX, y, { width: 68 });
  doc.text(`: ${detail.ttd_tanggal}`, sigX + 68, y, { width: sigW - 68 });
  y = doc.y + 6;
  doc.save().dash(3, { space: 2 }).lineWidth(0.75).strokeColor('#000000').moveTo(sigX, y).lineTo(sigX + sigW, y).stroke().restore();
  y += 8;
  doc.font('Times-Bold').fontSize(10.2).text(detail.ttd_jabatan, sigX, y, { width: sigW });
  y = doc.y + 52;
  doc.font('Times-Bold').fontSize(10.2).text(detail.ttd_nama, sigX, y, { width: sigW, underline: true });
  y = doc.y + 2;
  doc.font('Times-Roman').fontSize(9.8).text(`NIP. ${detail.ttd_nip || '-'}`, sigX, y, { width: sigW });
}

export async function generateSuratTugasPdf(db: Database.Database, id: number): Promise<Buffer> {
  const row = db.prepare('SELECT lk.*, t.nomor_transaksi FROM lampiran_kegiatan lk LEFT JOIN transaksi t ON t.id = lk.transaksi_id WHERE lk.id = ?').get(id) as any;
  if (!row) throw new Error('Surat Tugas tidak ditemukan.');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_PORTRAIT, margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderSuratTugasPagesOnPdfDoc(db, doc, row, false);
    doc.end();
  });
}

// ==================== SURAT TUGAS / SPPD WORD ====================
export function buildSuratTugasWordNodes(
  detail: SuratTugasDetail,
  profil?: any,
  contentWidthDxa = DEFAULT_ST_CONTENT_DXA
): Array<Paragraph | Table> {
  const nodes: Array<Paragraph | Table> = [];
  const dasarColW = pctToDxa(contentWidthDxa, [14, 3, 83]);
  const kepadaColW = pctToDxa(contentWidthDxa, [6, 29, 23, 18, 24]);
  const sigColW = pctToDxa(contentWidthDxa, [58, 42]);
  nodes.push(...buildOfficialKopWord(detail.kop, profil, false));
  nodes.push(
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 40, after: 40 }, children: [tnr(detail.judul || 'SURAT TUGAS', { bold: true, underline: true, size: 26 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 220 }, children: [tnr(`Nomor : ${detail.nomor}`, { size: 21 })] }),
    new Table({
      width: { size: contentWidthDxa, type: WidthType.DXA },
      columnWidths: dasarColW,
      layout: TableLayoutType.FIXED,
      borders: NO_TBL_BORDERS,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({ borders: NO_BORDER, width: { size: dasarColW[0], type: WidthType.DXA }, children: [new Paragraph({ children: [tnr('Dasar', { size: 20 })] })] }),
            new TableCell({ borders: NO_BORDER, width: { size: dasarColW[1], type: WidthType.DXA }, children: [new Paragraph({ children: [tnr(':', { size: 20 })] })] }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: dasarColW[2], type: WidthType.DXA },
              children: [
                new Paragraph({ spacing: { after: 60, line: 270 }, children: [tnr(`1. ${detail.dasar_1}`, { size: 20 })] }),
                new Paragraph({ spacing: { after: 60, line: 270 }, children: [tnr(`2. ${detail.dasar_2}`, { size: 20 })] }),
              ],
            }),
          ],
        }),
      ],
    }),
    new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 240, after: 140 }, children: [tnr('MEMERINTAHKAN :', { bold: true, size: 22 })] }),
    new Paragraph({ keepNext: true, spacing: { before: 0, after: 80 }, children: [tnr('Kepada :', { bold: true, size: 20 })] }),
    new Table({
      width: { size: contentWidthDxa, type: WidthType.DXA },
      columnWidths: kepadaColW,
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          tableHeader: true,
          cantSplit: true,
          children: ['No', 'Nama Lengkap', 'NIP / NIK', 'Pangkat / Gol.', 'Jabatan'].map((lbl, idx) =>
            new TableCell({
              borders: BLK_BORDER,
              width: { size: kepadaColW[idx], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 60, bottom: 60, left: 60, right: 60 },
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(lbl, { bold: true, size: 19 })] })],
            })
          ),
        }),
        ...detail.kepada_rows.map((r, i) =>
          new TableRow({
            cantSplit: true,
            height: { value: 380, rule: 'atLeast' },
            children: [
              new TableCell({ borders: BLK_BORDER, width: { size: kepadaColW[0], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(String(i + 1), { size: 19 })] })] }),
              new TableCell({ borders: BLK_BORDER, width: { size: kepadaColW[1], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 80, right: 60 }, children: [new Paragraph({ children: [tnr(r.nama || '', { size: 19 })] })] }),
              new TableCell({ borders: BLK_BORDER, width: { size: kepadaColW[2], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 60, right: 60 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(r.nip_nik || '', { size: 19 })] })] }),
              new TableCell({ borders: BLK_BORDER, width: { size: kepadaColW[3], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 60, right: 60 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(r.pangkat_gol || '', { size: 19 })] })] }),
              new TableCell({ borders: BLK_BORDER, width: { size: kepadaColW[4], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 50, bottom: 50, left: 80, right: 60 }, children: [new Paragraph({ children: [tnr(r.jabatan || '', { size: 19 })] })] }),
            ],
          })
        ),
      ],
    }),
    new Paragraph({ spacing: { before: 200, after: 40 }, children: [] }),
    buildKvTableWord([
      ['Untuk', detail.untuk],
      ['Hari / Tanggal', detail.hari_tanggal],
      ['Waktu', detail.waktu],
      ['Tempat', detail.tempat],
    ], 18, 20, 40, contentWidthDxa),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { before: 220, after: 320, line: 280 }, children: [tnr(detail.penutup, { size: 20 })] }),
    new Table({
      width: { size: contentWidthDxa, type: WidthType.DXA },
      columnWidths: sigColW,
      layout: TableLayoutType.FIXED,
      borders: NO_TBL_BORDERS,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({ borders: NO_BORDER, width: { size: sigColW[0], type: WidthType.DXA }, children: [new Paragraph({ children: [] })] }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: sigColW[1], type: WidthType.DXA },
              children: [
                new Paragraph({ spacing: { after: 20 }, children: [tnr(`Ditetapkan di  : ${detail.ttd_tempat}`, { size: 20 })] }),
                new Paragraph({
                  spacing: { after: 80 },
                  border: { bottom: { style: BorderStyle.DASHED, size: 6, color: '000000', space: 4 } },
                  children: [tnr(`Pada tanggal   : ${detail.ttd_tanggal}`, { size: 20 })],
                }),
                new Paragraph({ spacing: { before: 60, after: 0 }, children: [tnr(detail.ttd_jabatan, { bold: true, size: 20 })] }),
                new Paragraph({ spacing: { before: 700, after: 0 }, children: [] }),
                new Paragraph({ spacing: { after: 15 }, children: [tnr(detail.ttd_nama, { bold: true, underline: true, size: 20 })] }),
                new Paragraph({ children: [tnr(`NIP. ${detail.ttd_nip || '-'}`, { size: 19 })] }),
              ],
            }),
          ],
        }),
      ],
    })
  );
  return nodes;
}

export async function generateSuratTugasDocx(db: Database.Database, id: number): Promise<{ buffer: Buffer; filename: string }> {
  const row = db.prepare('SELECT lk.*, t.nomor_transaksi FROM lampiran_kegiatan lk LEFT JOIN transaksi t ON t.id = lk.transaksi_id WHERE lk.id = ?').get(id) as any;
  if (!row) throw new Error('Surat Tugas tidak ditemukan.');
  const detail = parseSuratTugasDetail(db, row);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(row.jenjang_id || 1)) as any) || {};
  const docx = new Document({
    styles: { default: { document: { run: { font: 'Times New Roman', size: 20, color: '000000', language: { value: 'id-ID' } } } } },
    sections: [{
      properties: {
        page: {
          size: { width: convertMillimetersToTwip(215), height: convertMillimetersToTwip(330), orientation: PageOrientation.PORTRAIT },
          margin: { top: convertMillimetersToTwip(14), bottom: convertMillimetersToTwip(16), left: convertMillimetersToTwip(18), right: convertMillimetersToTwip(18) },
        },
      },
      children: buildSuratTugasWordNodes(detail, profil),
    }],
  });
  const safe = String(row.judul || `Surat_Tugas_${id}`).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 44);
  return { buffer: await Packer.toBuffer(docx), filename: `Surat_Tugas_${safe || id}.docx` };
}

// ==================== BAST (BERITA ACARA SERAH TERIMA) PDF ====================
export function renderBastPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  docRow: any,
  addFirstPage = false
) {
  const detail = parseBastDetail(db, docRow);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
  if (addFirstPage) doc.addPage({ size: F4_PORTRAIT, margin: 0 });
  const left = 48;
  const width = doc.page.width - left * 2;
  let y = drawOfficialKopPdf(doc, detail.kop, profil, left, width, 32, 74);

  doc.fillColor('#000000').font('Times-Bold').fontSize(11.5).text(detail.judul, left, y, { width, align: 'center', underline: true });
  y = doc.y + 2;
  doc.font('Times-Bold').fontSize(10.5).text(detail.subjudul, left, y, { width, align: 'center' });
  y = doc.y + 2;
  doc.font('Times-Roman').fontSize(9.5).text(`Nomor : ${detail.nomor}`, left, y, { width, align: 'center' });
  y = doc.y + 12;

  doc.font('Times-Roman').fontSize(9.4).text(detail.kalimat_pembuka, left, y, { width, align: 'justify', lineGap: 2 });
  y = doc.y + 8;

  const drawParty = (heading: string, pairs: Array<[string, string]>, roleName: string, roleDesc: string) => {
    doc.font('Times-Bold').fontSize(9.4).text(heading, left, y);
    y = doc.y + 4;
    for (const [k, v] of pairs) {
      doc.font('Times-Roman').fontSize(9.2).text(k, left + 4, y, { width: 122 });
      doc.text(':', left + 126, y, { width: 8 });
      const h = doc.heightOfString(v || ' ', { width: width - 138 });
      doc.text(v || ' ', left + 136, y, { width: width - 138 });
      y += Math.max(13, h + 1.5);
    }
    doc.font('Times-Roman').fontSize(9.2).text(`Selanjutnya disebut sebagai `, left + 4, y + 2, { continued: true });
    doc.font('Times-Bold').text(roleName, { continued: true });
    doc.font('Times-Roman').text(` ${roleDesc}`);
    y = doc.y + 7;
  };

  drawParty(
    'I. PIHAK PERTAMA (Penyedia / Toko / Rekanan):',
    [
      ['Nama', detail.pihak1_nama],
      ['Jabatan', detail.pihak1_jabatan],
      ['Nama Perusahaan / Toko', detail.pihak1_perusahaan],
      ['Alamat', detail.pihak1_alamat],
      ['No. Telepon / HP', detail.pihak1_telepon],
    ],
    'PIHAK PERTAMA',
    '(yang menyerahkan barang/jasa).'
  );

  drawParty(
    'II. PIHAK KEDUA (Satuan Pendidikan / Penerima):',
    [
      ['Nama', detail.pihak2_nama],
      ['NIP', detail.pihak2_nip],
      ['Jabatan', detail.pihak2_jabatan],
      ['Nama Satuan Pendidikan', detail.pihak2_instansi],
      ['Alamat', detail.pihak2_alamat],
    ],
    'PIHAK KEDUA',
    '(yang menerima barang/jasa).'
  );

  const refText = `Berdasarkan Nota Pesanan / Surat Pesanan / SPK Nomor: ${detail.spk_nomor} tanggal ${detail.spk_tanggal} dan Nota Pembelian / Faktur / Kwitansi Nomor: ${detail.nota_nomor} tanggal ${detail.nota_tanggal} yang dibiayai dari Dana ${detail.sumber_dana_label} Tahun Anggaran ${detail.tahun_anggaran}, dengan ini PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA, dan PIHAK KEDUA menerima dari PIHAK PERTAMA barang/jasa dengan rincian sebagai berikut:`;
  doc.font('Times-Roman').fontSize(9.2).text(refText, left, y, { width, align: 'justify', lineGap: 2 });
  y = doc.y + 9;

  // 8-column table
  const cols = [
    Math.round(width * 0.05),
    Math.round(width * 0.25),
    Math.round(width * 0.16),
    Math.round(width * 0.06),
    Math.round(width * 0.08),
    Math.round(width * 0.13),
    Math.round(width * 0.14),
    width - Math.round(width * 0.05) - Math.round(width * 0.25) - Math.round(width * 0.16) - Math.round(width * 0.06) - Math.round(width * 0.08) - Math.round(width * 0.13) - Math.round(width * 0.14),
  ];
  const hdrs = ['No', 'Nama / Jenis Barang atau Jasa', 'Spesifikasi / Merk', 'Vol', 'Satuan', 'Harga Satuan\n(Rp)', 'Jumlah Harga\n(Rp)', 'Kondisi'];
  const drawHdr = (yy: number) => {
    const hh = 26;
    let cx = left;
    doc.save().lineWidth(0.7).strokeColor('#000000');
    hdrs.forEach((h, i) => {
      doc.rect(cx, yy, cols[i], hh).fillAndStroke('#F1F5F9', '#000000');
      doc.fillColor('#000000').font('Times-Bold').fontSize(8.2).text(h, cx + 2, yy + (h.includes('\n') ? 4 : 8), { width: cols[i] - 4, align: 'center' });
      cx += cols[i];
    });
    doc.restore();
    return yy + hh;
  };
  y = drawHdr(y);

  detail.items.forEach((it, idx) => {
    doc.font('Times-Roman').fontSize(8.4);
    const hNama = doc.heightOfString(it.nama_barang || ' ', { width: cols[1] - 6 });
    const hKond = doc.heightOfString(it.kondisi || ' ', { width: cols[7] - 6 });
    const rowH = Math.max(22, Math.max(hNama, hKond) + 8);
    if (y + rowH > doc.page.height - 145) {
      doc.addPage({ size: F4_PORTRAIT, margin: 0 });
      y = drawOfficialKopPdf(doc, detail.kop, profil, left, width, 32, 74);
      y = drawHdr(y);
    }
    let cx = left;
    doc.save().lineWidth(0.7).strokeColor('#000000');
    cols.forEach((cw) => { doc.rect(cx, y, cw, rowH).stroke(); cx += cw; });
    doc.restore();
    doc.fillColor('#000000').font('Times-Roman').fontSize(8.4);
    const vals: Array<[string, 'left' | 'center' | 'right']> = [
      [String(idx + 1), 'center'],
      [it.nama_barang || '', 'left'],
      [it.spesifikasi || '', 'center'],
      [it.vol || '', 'center'],
      [it.satuan || '', 'center'],
      [it.harga_satuan || '', 'right'],
      [it.jumlah_harga || '', 'right'],
      [it.kondisi || 'Baik / Lengkap', 'center'],
    ];
    let rx = left;
    vals.forEach(([v, al], i) => {
      doc.text(v, rx + 3, y + 6, { width: cols[i] - 6, align: al });
      rx += cols[i];
    });
    y += rowH;
  });

  // Total row
  const totSpanW = cols[0] + cols[1] + cols[2] + cols[3] + cols[4] + cols[5];
  doc.save().lineWidth(0.7).strokeColor('#000000');
  doc.rect(left, y, totSpanW, 20).stroke();
  doc.rect(left + totSpanW, y, cols[6], 20).stroke();
  doc.rect(left + totSpanW + cols[6], y, cols[7], 20).stroke();
  doc.restore();
  doc.fillColor('#000000').font('Times-Bold').fontSize(8.6);
  doc.text('JUMLAH TOTAL (Rp)', left + 4, y + 6, { width: totSpanW - 10, align: 'right' });
  doc.text(detail.total_jumlah || '', left + totSpanW + 3, y + 6, { width: cols[6] - 6, align: 'right' });
  y += 28;

  doc.font('Times-BoldItalic').fontSize(9).text('Terbilang : ', left, y, { continued: true });
  doc.font('Times-Italic').text(`${detail.terbilang} rupiah`);
  y = doc.y + 10;

  doc.font('Times-Roman').fontSize(9.1).text(detail.penutup, left, y, { width, align: 'justify', lineGap: 2 });
  y = doc.y + 18;

  if (y + 115 > doc.page.height - 24) {
    doc.addPage({ size: F4_PORTRAIT, margin: 0 });
    y = 48;
  }

  const colW = width / 2;
  doc.font('Times-Roman').fontSize(9.3).text(detail.ttd_tempat_tanggal, left + colW, y, { width: colW, align: 'center' });
  y += 14;
  doc.font('Times-Bold').fontSize(9.5);
  doc.text('PIHAK PERTAMA', left, y, { width: colW, align: 'center' });
  doc.text('PIHAK KEDUA', left + colW, y, { width: colW, align: 'center' });
  y += 12;
  doc.font('Times-Roman').fontSize(9.2);
  doc.text('Yang Menyerahkan,', left, y, { width: colW, align: 'center' });
  doc.text('Yang Menerima,', left + colW, y, { width: colW, align: 'center' });
  y += 12;
  doc.text(detail.ttd_pihak1_label_toko, left, y, { width: colW, align: 'center' });
  doc.text(detail.ttd_pihak2_label_jabatan, left + colW, y, { width: colW, align: 'center' });
  y += 42;
  doc.font('Times-Bold').fontSize(9.2);
  doc.text(`( ${detail.ttd_pihak1_nama || '........................................'} )`, left, y, { width: colW, align: 'center' });
  doc.text(`( ${detail.ttd_pihak2_nama || '........................................'} )`, left + colW, y, { width: colW, align: 'center' });
  y += 12;
  doc.font('Times-Roman').fontSize(8.9);
  doc.text(detail.ttd_pihak1_jabatan || 'Pemilik / Direktur', left, y, { width: colW, align: 'center' });
  doc.text(`NIP. ${detail.ttd_pihak2_nip || '-'}`, left + colW, y, { width: colW, align: 'center' });
}

export async function generateBastPdf(db: Database.Database, id: number): Promise<Buffer> {
  const row = db.prepare('SELECT lk.*, t.nomor_transaksi FROM lampiran_kegiatan lk LEFT JOIN transaksi t ON t.id = lk.transaksi_id WHERE lk.id = ?').get(id) as any;
  if (!row) throw new Error('BAST tidak ditemukan.');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_PORTRAIT, margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderBastPagesOnPdfDoc(db, doc, row, false);
    doc.end();
  });
}

// ==================== BAST WORD (.DOCX) ====================
export function buildBastWordNodes(
  detail: BastDetail,
  profil?: any,
  contentWidthDxa = DEFAULT_BAST_CONTENT_DXA
): Array<Paragraph | Table> {
  const nodes: Array<Paragraph | Table> = [];
  const itemColW = pctToDxa(contentWidthDxa, [5, 25, 16, 6, 8, 13, 14, 13]);
  const span6W = itemColW.slice(0, 6).reduce((a, b) => a + b, 0);
  const sigColW = pctToDxa(contentWidthDxa, [50, 50]);
  nodes.push(...buildOfficialKopWord(detail.kop, profil, false));
  nodes.push(
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 20, after: 20 }, children: [tnr(detail.judul, { bold: true, underline: true, size: 23 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 20 }, children: [tnr(detail.subjudul, { bold: true, size: 21 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 140 }, children: [tnr(`Nomor : ${detail.nomor}`, { size: 19 })] }),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { after: 100, line: 260 }, children: [tnr(detail.kalimat_pembuka, { size: 19 })] }),
    new Paragraph({ keepNext: true, spacing: { before: 40, after: 40 }, children: [tnr('I. PIHAK PERTAMA (Penyedia / Toko / Rekanan):', { bold: true, size: 19 })] }),
    buildKvTableWord([
      ['Nama', detail.pihak1_nama],
      ['Jabatan', detail.pihak1_jabatan],
      ['Nama Perusahaan / Toko', detail.pihak1_perusahaan],
      ['Alamat', detail.pihak1_alamat],
      ['No. Telepon / HP', detail.pihak1_telepon],
    ], 26, 18, 12, contentWidthDxa),
    new Paragraph({ spacing: { before: 20, after: 100 }, children: [tnr('Selanjutnya disebut sebagai ', { size: 18 }), tnr('PIHAK PERTAMA', { bold: true, size: 18 }), tnr(' (yang menyerahkan barang/jasa).', { size: 18 })] }),
    new Paragraph({ keepNext: true, spacing: { before: 20, after: 40 }, children: [tnr('II. PIHAK KEDUA (Satuan Pendidikan / Penerima):', { bold: true, size: 19 })] }),
    buildKvTableWord([
      ['Nama', detail.pihak2_nama],
      ['NIP', detail.pihak2_nip],
      ['Jabatan', detail.pihak2_jabatan],
      ['Nama Satuan Pendidikan', detail.pihak2_instansi],
      ['Alamat', detail.pihak2_alamat],
    ], 26, 18, 12, contentWidthDxa),
    new Paragraph({ spacing: { before: 20, after: 100 }, children: [tnr('Selanjutnya disebut sebagai ', { size: 18 }), tnr('PIHAK KEDUA', { bold: true, size: 18 }), tnr(' (yang menerima barang/jasa).', { size: 18 })] }),
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { before: 20, after: 120, line: 260 },
      children: [tnr(`Berdasarkan Nota Pesanan / Surat Pesanan / SPK Nomor: ${detail.spk_nomor} tanggal ${detail.spk_tanggal} dan Nota Pembelian / Faktur / Kwitansi Nomor: ${detail.nota_nomor} tanggal ${detail.nota_tanggal} yang dibiayai dari Dana ${detail.sumber_dana_label} Tahun Anggaran ${detail.tahun_anggaran}, dengan ini PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA, dan PIHAK KEDUA menerima dari PIHAK PERTAMA barang/jasa dengan rincian sebagai berikut:`, { size: 18 })],
    }),
    new Table({
      width: { size: contentWidthDxa, type: WidthType.DXA },
      columnWidths: itemColW,
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          tableHeader: true,
          cantSplit: true,
          children: [
            'No', 'Nama / Jenis Barang atau Jasa', 'Spesifikasi / Merk', 'Vol', 'Satuan', 'Harga Satuan (Rp)', 'Jumlah Harga (Rp)', 'Kondisi',
          ].map((lbl, idx) =>
            new TableCell({
              borders: BLK_BORDER,
              width: { size: itemColW[idx], type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 50, bottom: 50, left: 40, right: 40 },
              children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(lbl, { bold: true, size: 16 })] })],
            })
          ),
        }),
        ...detail.items.map((it, i) =>
          new TableRow({
            cantSplit: true,
            height: { value: 320, rule: 'atLeast' },
            children: [
              [String(i + 1), AlignmentType.CENTER],
              [it.nama_barang, AlignmentType.LEFT],
              [it.spesifikasi, AlignmentType.CENTER],
              [it.vol, AlignmentType.CENTER],
              [it.satuan, AlignmentType.CENTER],
              [it.harga_satuan, AlignmentType.RIGHT],
              [it.jumlah_harga, AlignmentType.RIGHT],
              [it.kondisi || 'Baik / Lengkap', AlignmentType.CENTER],
            ].map(([val, al], idx) =>
              new TableCell({
                borders: BLK_BORDER,
                width: { size: itemColW[idx], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                margins: { top: 40, bottom: 40, left: 50, right: 50 },
                children: [new Paragraph({ alignment: al as any, children: [tnr(String(val || ''), { size: 16 })] })],
              })
            ),
          })
        ),
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              columnSpan: 6,
              width: { size: span6W, type: WidthType.DXA },
              borders: BLK_BORDER,
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 45, bottom: 45, left: 60, right: 80 },
              children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [tnr('JUMLAH TOTAL (Rp)', { bold: true, size: 17 })] })],
            }),
            new TableCell({
              width: { size: itemColW[6], type: WidthType.DXA },
              borders: BLK_BORDER,
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 45, bottom: 45, left: 50, right: 50 },
              children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [tnr(detail.total_jumlah || '', { bold: true, size: 17 })] })],
            }),
            new TableCell({
              width: { size: itemColW[7], type: WidthType.DXA },
              borders: BLK_BORDER,
              children: [new Paragraph({ children: [] })],
            }),
          ],
        }),
      ],
    }),
    new Paragraph({ spacing: { before: 120, after: 100 }, children: [tnr('Terbilang : ', { bold: true, italics: true, size: 18 }), tnr(`${detail.terbilang} rupiah`, { italics: true, size: 18 })] }),
    new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { before: 20, after: 200, line: 260 }, children: [tnr(detail.penutup, { size: 18 })] }),
    new Table({
      width: { size: contentWidthDxa, type: WidthType.DXA },
      columnWidths: sigColW,
      layout: TableLayoutType.FIXED,
      borders: NO_TBL_BORDERS,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              borders: NO_BORDER,
              width: { size: sigColW[0], type: WidthType.DXA },
              children: [
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 20 }, children: [tnr('', { size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr('PIHAK PERTAMA', { bold: true, size: 19 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr('Yang Menyerahkan,', { size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr(detail.ttd_pihak1_label_toko, { size: 18 })] }),
                new Paragraph({ spacing: { before: 650, after: 0 }, children: [] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr(`( ${detail.ttd_pihak1_nama || '........................................'} )`, { bold: true, size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(detail.ttd_pihak1_jabatan || 'Pemilik / Direktur', { size: 17 })] }),
              ],
            }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: sigColW[1], type: WidthType.DXA },
              children: [
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 20 }, children: [tnr(detail.ttd_tempat_tanggal, { size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr('PIHAK KEDUA', { bold: true, size: 19 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr('Yang Menerima,', { size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr(detail.ttd_pihak2_label_jabatan, { size: 18 })] }),
                new Paragraph({ spacing: { before: 650, after: 0 }, children: [] }),
                new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 15 }, children: [tnr(`( ${detail.ttd_pihak2_nama || '........................................'} )`, { bold: true, size: 18 })] }),
                new Paragraph({ alignment: AlignmentType.CENTER, children: [tnr(`NIP. ${detail.ttd_pihak2_nip || '-'}`, { size: 17 })] }),
              ],
            }),
          ],
        }),
      ],
    })
  );
  return nodes;
}

export async function generateBastDocx(db: Database.Database, id: number): Promise<{ buffer: Buffer; filename: string }> {
  const row = db.prepare('SELECT lk.*, t.nomor_transaksi FROM lampiran_kegiatan lk LEFT JOIN transaksi t ON t.id = lk.transaksi_id WHERE lk.id = ?').get(id) as any;
  if (!row) throw new Error('BAST tidak ditemukan.');
  const detail = parseBastDetail(db, row);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(row.jenjang_id || 1)) as any) || {};
  const docx = new Document({
    styles: { default: { document: { run: { font: 'Times New Roman', size: 18, color: '000000', language: { value: 'id-ID' } } } } },
    sections: [{
      properties: {
        page: {
          size: { width: convertMillimetersToTwip(215), height: convertMillimetersToTwip(330), orientation: PageOrientation.PORTRAIT },
          margin: { top: convertMillimetersToTwip(13), bottom: convertMillimetersToTwip(14), left: convertMillimetersToTwip(16), right: convertMillimetersToTwip(16) },
        },
      },
      children: buildBastWordNodes(detail, profil),
    }],
  });
  const safe = String(row.judul || `BAST_${id}`).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 44);
  return { buffer: await Packer.toBuffer(docx), filename: `BAST_${safe || id}.docx` };
}
