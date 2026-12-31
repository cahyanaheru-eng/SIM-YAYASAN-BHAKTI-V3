import PDFDocument from 'pdfkit';
import type Database from 'better-sqlite3';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageOrientation,
  Paragraph,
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

export interface PaketRapatKop {
  yayasan: string;
  akta_notaris: string;
  menkumham: string;
  lembaga: string;
  alamat: string;
}

export interface PaketRapatUndangan {
  nomor: string;
  lampiran: string;
  hal: string;
  kepada_label: string;
  kepada_yth: string;
  kepada_instansi: string;
  kepada_di: string;
  kepada_tempat: string;
  salam: string;
  pembuka: string;
  hari: string;
  tanggal_teks: string;
  jam: string;
  tempat: string;
  keperluan: string;
  penutup: string;
  ttd_tempat_tanggal: string;
  ttd_jabatan_1: string;
  ttd_jabatan_2: string;
  ttd_nama: string;
}

export interface PaketRapatDaftarHadirRow {
  nama: string;
  jabatan: string;
  tanda_tangan?: string;
}

export interface PaketRapatDaftarHadir {
  judul: string;
  rows: PaketRapatDaftarHadirRow[];
  ttd_tempat_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
}

export interface PaketRapatNotulenRow {
  nama: string;
  usulan: string;
  tindak_lanjut: string;
}

export interface PaketRapatNotulen {
  judul: string;
  subjudul_tanggal: string;
  rows: PaketRapatNotulenRow[];
  ttd_tempat_tanggal: string;
  ttd_jabatan: string;
  ttd_nama: string;
}

export interface PaketRapatDetail {
  kop: PaketRapatKop;
  undangan: PaketRapatUndangan;
  daftar_hadir: PaketRapatDaftarHadir;
  notulen: PaketRapatNotulen;
}

const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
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
const ROMAWI = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function parseIsoDate(iso?: string | null): Date | null {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtTanggalPanjang(iso?: string | null): string {
  const d = parseIsoDate(iso);
  if (!d) return String(iso || '-');
  return `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function fmtHariTgl(iso?: string | null): { hari: string; tanggal: string; hariTanggal: string } {
  const d = parseIsoDate(iso);
  if (!d) {
    return { hari: '-', tanggal: String(iso || '-'), hariTanggal: String(iso || '-') };
  }
  const hari = HARI_ID[d.getDay()];
  const tanggal = `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
  return { hari, tanggal, hariTanggal: `${hari}, ${tanggal}` };
}

function fmtTanggalMinusOneDay(iso?: string | null): string {
  const d = parseIsoDate(iso);
  if (!d) return fmtTanggalPanjang(iso);
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
  return `${prev.getDate()} ${BULAN_ID[prev.getMonth()]} ${prev.getFullYear()}`;
}

function cleanKopName(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return 'MADRASAH DINIYAH MIFTAHUL ULUM';
  return s.replace(/^[“"\s]+|[”"\s]+$/g, '').toUpperCase();
}

function cleanTitleTopic(raw?: string | null): string {
  let s = String(raw || '').trim();
  s = s.replace(/^(undangan|notulen|daftar hadir)\s+(rapat\s+)?/i, '').trim();
  if (!s) return 'Rapat Koordinasi Kegiatan';
  return s;
}

function buildAlamatLine(profil: any, yayasan: any): string {
  const alamat = String(profil?.alamat || yayasan?.alamat_lengkap || 'Ds. Suruhan Lor').trim();
  const kec = String(profil?.kecamatan || yayasan?.kecamatan || 'Bandung').trim();
  const kab = String(profil?.kabupaten || yayasan?.kabupaten || 'Tulungagung').trim();
  const telp = String(profil?.telepon || yayasan?.telepon || '089671255270').trim();
  const parts: string[] = [];
  if (alamat) parts.push(`Alamat : ${alamat}`);
  if (kec && !alamat.toLowerCase().includes(kec.toLowerCase())) parts.push(`Kec. ${kec}`);
  if (kab && !alamat.toLowerCase().includes(kab.toLowerCase())) parts.push(`Kab. ${kab}`);
  if (telp) parts.push(`Telp. ${telp}`);
  return parts.join('  ');
}

function getKepalaUnitLabels(jenjangKode: string, namaMadrasah: string): { jab1: string; jab2: string; jabSingle: string } {
  const k = (jenjangKode || '').toUpperCase();
  if (k === 'ULA') return { jab1: 'Kepala Madin Ula', jab2: 'Miftahul Ulum', jabSingle: 'Kepala Madrasah' };
  if (k === 'WST') return { jab1: 'Kepala Madin Wustha', jab2: 'Miftahul Ulum', jabSingle: 'Kepala Madrasah' };
  if (k === 'PKBM') return { jab1: 'Ketua PKBM', jab2: 'Miftahul Ulum', jabSingle: 'Ketua PKBM' };
  if (k === 'SMK') return { jab1: 'Kepala Sekolah', jab2: namaMadrasah || 'SMK Bhakti', jabSingle: 'Kepala Sekolah' };
  if (k === 'PONPES') return { jab1: 'Pengasuh', jab2: namaMadrasah || 'Pondok Pesantren', jabSingle: 'Pengasuh Pondok Pesantren' };
  return { jab1: 'Kepala Madrasah', jab2: namaMadrasah || '', jabSingle: 'Kepala Madrasah' };
}

function getDefaultNomorSurat(docRow: any, jenjangKode: string): string {
  if (docRow?.nomor_dokumen && String(docRow.nomor_dokumen).trim()) {
    return String(docRow.nomor_dokumen).trim();
  }
  const d = parseIsoDate(docRow?.tanggal);
  const bln = d ? ROMAWI[d.getMonth()] : 'VII';
  const thn = d ? d.getFullYear() : Number(docRow?.tahun || 2026);
  const kodeMap: Record<string, string> = {
    ULA: 'YPB.MD.MU/U',
    WST: 'YPB.MD.MU/W',
    PKBM: 'YPB.PKBM.MU',
    MTS: 'YPB.MTS.MH',
    MA: 'YPB.MA.U',
    SMK: 'YPB.SMK.B',
    PONPES: 'YPB.PP',
  };
  const seg = kodeMap[(jenjangKode || '').toUpperCase()] || 'YPB.MU';
  return `021/${seg}/${bln}/${thn}`;
}

export function buildDefaultPaketRapatDetail(db: Database.Database, docRow: any): PaketRapatDetail {
  const jenjangId = Number(docRow?.jenjang_id || 1);
  const jenjangRow = (db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any) || {};
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  let yayasan: any = {};
  try {
    yayasan = (db.prepare('SELECT * FROM yayasan_profil LIMIT 1').get() as any) || {};
  } catch {
    yayasan = {};
  }

  const jenjangKode = String(jenjangRow?.kode || '').toUpperCase();
  const isMadinUla = jenjangKode === 'ULA';
  const isMadinWst = jenjangKode === 'WST';

  const namaYayasan = String(
    profil?.nama_yayasan || yayasan?.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”'
  ).trim();
  const aktaRaw = String(profil?.akta_notaris || yayasan?.akta_notaris || 'No. 4/2015').trim();
  const aktaLine = /^akta/i.test(aktaRaw) ? aktaRaw : `Akta  Notaris : ${aktaRaw}`;
  const menkumRaw = String(
    profil?.sk_kemenkumham || yayasan?.no_sk_kemenkumham || 'AHU0023927.AH.01.04.Tahun 2015'
  ).trim();
  const menkumLine = /^menkum/i.test(menkumRaw) ? menkumRaw : `MENKUMHAMRI : ${menkumRaw}`;

  const rawNamaUnit = isMadinUla || isMadinWst
    ? 'MADRASAH DINIYAH MIFTAHUL ULUM'
    : cleanKopName(profil?.nama_madrasah || jenjangRow?.nama);
  const lembagaKop = `“ ${rawNamaUnit}”`;
  const alamatKop = buildAlamatLine(profil, yayasan);

  const kab = String(profil?.kabupaten || yayasan?.kabupaten || 'Tulungagung').trim();
  const namaKepala = String(profil?.nama_kepala || 'ALI NGIMRON').trim().toUpperCase();
  const namaInstansi = String(profil?.nama_madrasah || jenjangRow?.nama || 'Madrasah Diniyah Ula Miftahul Ulum').trim();
  const labels = getKepalaUnitLabels(jenjangKode, namaInstansi);
  const { hari, tanggal, hariTanggal } = fmtHariTgl(docRow?.tanggal);
  const tglUndangan = fmtTanggalMinusOneDay(docRow?.tanggal);

  const rawJudul = String(docRow?.judul || 'Rapat Persiapan Peserta Didik Baru').trim();
  const topik = cleanTitleTopic(rawJudul);
  const topikUpper = topik.toUpperCase();
  const hasRapatWord = /\brapat\b/i.test(topik);
  const keperluanText = hasRapatWord ? topik : `Rapat ${topik}`;

  // Peserta list
  let peserta: Array<{ nama: string; jabatan: string; keterangan?: string }> = [];
  try {
    const parsed = JSON.parse(docRow?.peserta_json || '[]');
    if (Array.isArray(parsed)) peserta = parsed;
  } catch {
    peserta = [];
  }
  if (peserta.length === 0) {
    const thn = Number(docRow?.tahun || 2026);
    const ustRows = db
      .prepare('SELECT nama, jabatan FROM ustadz WHERE jenjang_id = ? AND tahun = ? AND aktif = 1 ORDER BY id ASC')
      .all(jenjangId, thn) as Array<{ nama: string; jabatan: string }>;
    if (ustRows.length > 0) {
      peserta = ustRows.map((u) => ({ nama: u.nama, jabatan: u.jabatan || 'Guru', keterangan: 'Hadir' }));
    } else {
      peserta = [
        { nama: profil?.nama_kepala || 'Kepala Lembaga', jabatan: 'Kamad' },
        { nama: profil?.nama_sekretaris || 'Sekretaris', jabatan: 'Sekretaris' },
        { nama: profil?.nama_bendahara || 'Bendahara', jabatan: 'Bendahara' },
      ];
    }
  }

  const daftarHadirRows: PaketRapatDaftarHadirRow[] = peserta.map((p) => ({
    nama: String(p.nama || '').trim(),
    jabatan: String(p.jabatan || 'Guru').trim(),
    tanda_tangan: '',
  }));

  const notulenRows: PaketRapatNotulenRow[] = parseNotulenRowsFromText(
    docRow?.agenda_uraian,
    peserta,
    profil?.nama_kepala || namaKepala,
    keperluanText
  );

  const tempatDefault =
    String(docRow?.tempat || '').trim() ||
    (isMadinUla || isMadinWst
      ? 'MADIN Miftahul Ulum Suruhan Lor Bandung'
      : `${namaInstansi} ${String(profil?.kecamatan || 'Bandung').trim()}`);

  const jamDefault = String(docRow?.waktu || '').trim() || '19.00 WIB (Ba’da Isyak)';

  return {
    kop: {
      yayasan: namaYayasan,
      akta_notaris: aktaLine,
      menkumham: menkumLine,
      lembaga: lembagaKop,
      alamat: alamatKop,
    },
    undangan: {
      nomor: getDefaultNomorSurat(docRow, jenjangKode),
      lampiran: '-',
      hal: 'Penting',
      kepada_label: 'Kepada',
      kepada_yth: 'Yth. Bapak/ibu guru',
      kepada_instansi: namaInstansi,
      kepada_di: 'Di',
      kepada_tempat: 'TEMPAT',
      salam: 'Assalamu alaikum Wr. Wb',
      pembuka: 'Dengan ini kami mengharap dengan hormat atas kehadiran Bapak ibu untuk hadir pada :',
      hari,
      tanggal_teks: tanggal,
      jam: jamDefault,
      tempat: tempatDefault,
      keperluan: keperluanText,
      penutup: 'Demikian surat undangan ini kami sampaikan, dan atas kehadirannya kami ucapkan terima kasih.',
      ttd_tempat_tanggal: `${kab}, ${tglUndangan}`,
      ttd_jabatan_1: labels.jab1,
      ttd_jabatan_2: labels.jab2,
      ttd_nama: namaKepala,
    },
    daftar_hadir: {
      judul: /^daftar\s+hadir\b/i.test(rawJudul)
        ? rawJudul.toUpperCase()
        : `DAFTAR HADIR GURU MENGHADIRI ${hasRapatWord ? topikUpper : `RAPAT ${topikUpper}`}`,
      rows: daftarHadirRows,
      ttd_tempat_tanggal: `${kab}, ${tanggal}`,
      ttd_jabatan: labels.jabSingle,
      ttd_nama: namaKepala,
    },
    notulen: {
      judul: /^notulen\b/i.test(rawJudul)
        ? rawJudul.toUpperCase()
        : `NOTULEN RAPAT GURU ${topikUpper.replace(/^RAPAT\s+/i, '')}`,
      subjudul_tanggal: hariTanggal,
      rows: notulenRows,
      ttd_tempat_tanggal: `${kab}, ${tanggal}`,
      ttd_jabatan: labels.jabSingle,
      ttd_nama: namaKepala,
    },
  };
}

function parseNotulenRowsFromText(
  agendaRaw: unknown,
  peserta: Array<{ nama: string; jabatan?: string }>,
  fallbackKepala: string,
  keperluanText: string
): PaketRapatNotulenRow[] {
  const agendaText = String(agendaRaw || '').trim();
  const rows: PaketRapatNotulenRow[] = [];
  if (agendaText) {
    // Strip leading label like "Hasil Rapat:" before splitting numbered points like "1) ...; 2) ...; 3) ..."
    const cleaned = agendaText.replace(/^hasil\s+rapat\s*:\s*/i, '').trim();
    const hasInlineNumbered = /(?:^|[\n;])\s*\d+[).]\s+/.test(cleaned);
    const segments = hasInlineNumbered
      ? cleaned
          .split(/(?:\n+|;\s*)(?=\d+[).]\s+)/)
          .map((s) => s.replace(/^\d+[).]\s*/, '').replace(/;\s*$/, '').trim())
          .filter(Boolean)
      : cleaned
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean);
    segments.forEach((line, idx) => {
      const speaker =
        peserta[idx]?.nama ||
        (idx === 0 ? fallbackKepala : peserta[0]?.nama || fallbackKepala);
      rows.push({
        nama: speaker,
        usulan: line,
        tindak_lanjut: '',
      });
    });
  }
  if (rows.length === 0) {
    rows.push({
      nama: peserta[0]?.nama || fallbackKepala,
      usulan: `Pembukaan dan penyampaian agenda ${keperluanText}`,
      tindak_lanjut: '',
    });
  }
  return rows;
}

export function buildMergedPaketRapatDetail(db: Database.Database, rows: any[]): PaketRapatDetail {
  const sorted = [...rows].sort((a, b) => {
    const rank = (j: string) =>
      j === 'PAKET_RAPAT' ? 0 : j === 'UNDANGAN' ? 1 : j === 'NOTULEN' ? 2 : j === 'DAFTAR_HADIR' ? 3 : 9;
    return rank(String(a?.jenis || '')) - rank(String(b?.jenis || ''));
  });
  const paketRow = sorted.find((r) => r?.jenis === 'PAKET_RAPAT');
  if (paketRow) return parsePaketRapatDetail(db, paketRow);

  const undRow = sorted.find((r) => r?.jenis === 'UNDANGAN');
  const notuRow = sorted.find((r) => r?.jenis === 'NOTULEN');
  const dhRow = sorted.find((r) => r?.jenis === 'DAFTAR_HADIR');
  const primary = undRow || notuRow || dhRow || sorted[0];
  const base = parsePaketRapatDetail(db, primary);

  const parsePeserta = (r: any): Array<{ nama: string; jabatan: string; keterangan?: string }> => {
    try {
      const parsed = JSON.parse(r?.peserta_json || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  if (undRow) {
    const uTopic = cleanTitleTopic(String(undRow.judul || ''));
    const hasRapatWord = /\brapat\b/i.test(uTopic);
    const kep = uTopic ? (hasRapatWord ? uTopic : `Rapat ${uTopic}`) : base.undangan.keperluan;
    base.undangan.nomor = String(undRow.nomor_dokumen || base.undangan.nomor).trim() || base.undangan.nomor;
    base.undangan.keperluan = String(undRow.agenda_uraian || '').trim()
      ? `${kep} (${String(undRow.agenda_uraian).trim()})`
      : kep;
    if (undRow.waktu) base.undangan.jam = String(undRow.waktu).trim();
    if (undRow.tempat) base.undangan.tempat = String(undRow.tempat).trim();
  }

  const dhPeserta = dhRow ? parsePeserta(dhRow) : [];
  if (dhRow && dhPeserta.length > 0) {
    base.daftar_hadir.rows = dhPeserta.map((p) => ({
      nama: String(p.nama || '').trim(),
      jabatan: String(p.jabatan || 'Guru').trim(),
      tanda_tangan: '',
    }));
  }
  if (dhRow?.judul) {
    const rawDhJudul = String(dhRow.judul).trim();
    const dhTopic = cleanTitleTopic(rawDhJudul);
    base.daftar_hadir.judul = /^daftar\s+hadir\b/i.test(rawDhJudul)
      ? rawDhJudul.toUpperCase()
      : `DAFTAR HADIR GURU MENGHADIRI ${/\brapat\b/i.test(dhTopic) ? dhTopic.toUpperCase() : `RAPAT ${dhTopic.toUpperCase()}`}`;
  }

  if (notuRow) {
    const notuPeserta = parsePeserta(notuRow).length > 0 ? parsePeserta(notuRow) : dhPeserta;
    const rawNotuJudul = String(notuRow.judul || '').trim();
    const notuTopic = cleanTitleTopic(rawNotuJudul);
    base.notulen.judul = /^notulen\b/i.test(rawNotuJudul)
      ? rawNotuJudul.toUpperCase()
      : `NOTULEN RAPAT GURU ${notuTopic.toUpperCase().replace(/^RAPAT\s+/i, '')}`;
    base.notulen.rows = parseNotulenRowsFromText(
      notuRow.agenda_uraian,
      notuPeserta,
      base.notulen.ttd_nama,
      base.undangan.keperluan
    );
  }

  return base;
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : val == null ? fallback : String(val);
}

export function sanitizePaketRapatDetail(input: any, fallback: PaketRapatDetail): PaketRapatDetail {
  const kop = input?.kop || {};
  const und = input?.undangan || {};
  const dh = input?.daftar_hadir || {};
  const notu = input?.notulen || {};

  const dhRows: PaketRapatDaftarHadirRow[] = Array.isArray(dh.rows)
    ? dh.rows.slice(0, 200).map((r: any) => ({
        nama: asStr(r?.nama),
        jabatan: asStr(r?.jabatan),
        tanda_tangan: asStr(r?.tanda_tangan),
      }))
    : fallback.daftar_hadir.rows;

  const notuRows: PaketRapatNotulenRow[] = Array.isArray(notu.rows)
    ? notu.rows.slice(0, 150).map((r: any) => ({
        nama: asStr(r?.nama),
        usulan: asStr(r?.usulan),
        tindak_lanjut: asStr(r?.tindak_lanjut),
      }))
    : fallback.notulen.rows;

  return {
    kop: {
      yayasan: asStr(kop.yayasan, fallback.kop.yayasan),
      akta_notaris: asStr(kop.akta_notaris, fallback.kop.akta_notaris),
      menkumham: asStr(kop.menkumham, fallback.kop.menkumham),
      lembaga: asStr(kop.lembaga, fallback.kop.lembaga),
      alamat: asStr(kop.alamat, fallback.kop.alamat),
    },
    undangan: {
      nomor: asStr(und.nomor, fallback.undangan.nomor),
      lampiran: asStr(und.lampiran, fallback.undangan.lampiran),
      hal: asStr(und.hal, fallback.undangan.hal),
      kepada_label: asStr(und.kepada_label, fallback.undangan.kepada_label),
      kepada_yth: asStr(und.kepada_yth, fallback.undangan.kepada_yth),
      kepada_instansi: asStr(und.kepada_instansi, fallback.undangan.kepada_instansi),
      kepada_di: asStr(und.kepada_di, fallback.undangan.kepada_di),
      kepada_tempat: asStr(und.kepada_tempat, fallback.undangan.kepada_tempat),
      salam: asStr(und.salam, fallback.undangan.salam),
      pembuka: asStr(und.pembuka, fallback.undangan.pembuka),
      hari: asStr(und.hari, fallback.undangan.hari),
      tanggal_teks: asStr(und.tanggal_teks, fallback.undangan.tanggal_teks),
      jam: asStr(und.jam, fallback.undangan.jam),
      tempat: asStr(und.tempat, fallback.undangan.tempat),
      keperluan: asStr(und.keperluan, fallback.undangan.keperluan),
      penutup: asStr(und.penutup, fallback.undangan.penutup),
      ttd_tempat_tanggal: asStr(und.ttd_tempat_tanggal, fallback.undangan.ttd_tempat_tanggal),
      ttd_jabatan_1: asStr(und.ttd_jabatan_1, fallback.undangan.ttd_jabatan_1),
      ttd_jabatan_2: asStr(und.ttd_jabatan_2, fallback.undangan.ttd_jabatan_2),
      ttd_nama: asStr(und.ttd_nama, fallback.undangan.ttd_nama),
    },
    daftar_hadir: {
      judul: asStr(dh.judul, fallback.daftar_hadir.judul),
      rows: dhRows.length ? dhRows : [{ nama: '', jabatan: '' }],
      ttd_tempat_tanggal: asStr(dh.ttd_tempat_tanggal, fallback.daftar_hadir.ttd_tempat_tanggal),
      ttd_jabatan: asStr(dh.ttd_jabatan, fallback.daftar_hadir.ttd_jabatan),
      ttd_nama: asStr(dh.ttd_nama, fallback.daftar_hadir.ttd_nama),
    },
    notulen: {
      judul: asStr(notu.judul, fallback.notulen.judul),
      subjudul_tanggal: asStr(notu.subjudul_tanggal, fallback.notulen.subjudul_tanggal),
      rows: notuRows.length ? notuRows : [{ nama: '', usulan: '', tindak_lanjut: '' }],
      ttd_tempat_tanggal: asStr(notu.ttd_tempat_tanggal, fallback.notulen.ttd_tempat_tanggal),
      ttd_jabatan: asStr(notu.ttd_jabatan, fallback.notulen.ttd_jabatan),
      ttd_nama: asStr(notu.ttd_nama, fallback.notulen.ttd_nama),
    },
  };
}

export function parsePaketRapatDetail(db: Database.Database, docRow: any): PaketRapatDetail {
  const fallback = buildDefaultPaketRapatDetail(db, docRow);
  const raw = docRow?.detail_json;
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return sanitizePaketRapatDetail(parsed, fallback);
    }
  } catch {
    // ignore malformed json and return default
  }
  return fallback;
}

// ==================== PDF RENDERER (F4 PORTRAIT 215x330mm, EXACT MATCH TO RAPAT MADIN ULA.PDF) ====================
const F4_PORTRAIT: [number, number] = [609.45, 935.43];

function drawPdfKopSurat(
  doc: PDFKit.PDFDocument,
  kop: PaketRapatKop,
  profil: any,
  left: number,
  width: number,
  startY: number
): number {
  const uploadedY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, left + width, startY, 94);
  if (uploadedY !== null) {
    return uploadedY + 6;
  }

  let y = startY;
  const logoAbs = resolveKopImageFile(profil?.logo_path);
  const textLeft = logoAbs ? left + 68 : left;
  const textW = logoAbs ? width - 68 : width;
  if (logoAbs) {
    try {
      doc.image(logoAbs, left, startY + 2, { fit: [60, 60] });
    } catch {
      // ignore invalid logo
    }
  }

  doc.fillColor('#000000');

  doc.font('Times-Bold').fontSize(12.2).text(kop.yayasan || '', textLeft, y, { width: textW, align: 'center', lineGap: 1 });
  y = doc.y + 1;

  doc.font('Times-Roman').fontSize(9.5).text(kop.akta_notaris || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1;

  doc.font('Times-Roman').fontSize(9.5).text(kop.menkumham || '', textLeft, y, { width: textW, align: 'center' });
  y = doc.y + 1.5;

  doc.font('Times-Bold').fontSize(12.8).text(kop.lembaga || '', textLeft, y, { width: textW, align: 'center', characterSpacing: 0.25 });
  y = doc.y + 1.5;

  doc.font('Times-Italic').fontSize(9.2).text(kop.alamat || '', textLeft, y, { width: textW, align: 'center' });
  y = Math.max(doc.y + 6, logoAbs ? startY + 68 : doc.y + 6);

  // Classic double horizontal line (thick top, thin bottom)
  doc.save();
  doc.lineWidth(2.6).strokeColor('#000000').moveTo(left, y).lineTo(left + width, y).stroke();
  doc.lineWidth(0.75).strokeColor('#000000').moveTo(left, y + 3.8).lineTo(left + width, y + 3.8).stroke();
  doc.restore();

  return y + 16;
}

export type PaketRapatPageKind = 'UNDANGAN' | 'DAFTAR_HADIR' | 'NOTULEN';

export function renderPaketRapatDetailPagesOnPdfDoc(
  _db: Database.Database,
  doc: PDFKit.PDFDocument,
  detail: PaketRapatDetail,
  profil: any,
  pages: PaketRapatPageKind[] = ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'],
  addFirstPage = false
) {
  const left = 58;
  const top = 40;
  const rightMargin = 58;
  const activePages: PaketRapatPageKind[] = pages.length ? pages : ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'];

  activePages.forEach((kind, pageIdx) => {
    if (pageIdx > 0 || addFirstPage) {
      doc.addPage({ size: F4_PORTRAIT, margin: 0 });
    }
    const width = doc.page.width - left - rightMargin;

    if (kind === 'UNDANGAN') {
      let y = drawPdfKopSurat(doc, detail.kop, profil, left, width, top);
      const und = detail.undangan;
      const fontSize = 11.2;
      const labelW = 42;
      const colonX = left + labelW;
      const valX = colonX + 9;
      doc.fillColor('#000000').font('Times-Roman').fontSize(fontSize);

      const metaRows: Array<[string, string]> = [
        ['No', und.nomor],
        ['Lamp', und.lampiran],
        ['Hal', und.hal],
      ];
      for (const [k, v] of metaRows) {
        doc.font('Times-Roman').fontSize(fontSize).text(k, left, y, { width: labelW });
        doc.text(':', colonX, y, { width: 8 });
        const h = doc.heightOfString(v || ' ', { width: width - labelW - 10 });
        doc.text(v || ' ', valX, y, { width: width - labelW - 10 });
        y += Math.max(18, h + 4);
      }

      y += 18;
      const indentX = left + 38;
      const bodyW = width - 38;

      doc.font('Times-Roman').fontSize(fontSize);
      doc.text(und.kepada_label || 'Kepada', indentX, y, { width: bodyW });
      y = doc.y + 4;
      doc.text(und.kepada_yth || 'Yth. Bapak/ibu guru', indentX, y, { width: bodyW });
      y = doc.y + 4;
      doc.text(und.kepada_instansi || '', indentX, y, { width: bodyW });
      y = doc.y + 4;
      doc.text(und.kepada_di || 'Di', indentX, y, { width: bodyW });
      y = doc.y + 6;
      doc.font('Times-Bold').text(und.kepada_tempat || 'TEMPAT', indentX + 36, y, { width: bodyW - 36 });
      y = doc.y + 24;

      doc.font('Times-Roman').fontSize(fontSize).text(und.salam || 'Assalamu alaikum Wr. Wb', indentX, y, { width: bodyW });
      y = doc.y + 8;
      doc.text(und.pembuka || '', indentX, y, { width: bodyW, lineGap: 4 });
      y = doc.y + 22;

      const dLabelW = 68;
      const dColonX = indentX + dLabelW;
      const dValX = dColonX + 10;
      const dValW = left + width - dValX;
      const eventRows: Array<[string, string, boolean]> = [
        ['Hari', und.hari, false],
        ['Tanggal', und.tanggal_teks, false],
        ['Jam', und.jam, false],
        ['Tempat', und.tempat, false],
        ['Keperluan', und.keperluan, true],
      ];
      for (const [k, v, boldVal] of eventRows) {
        doc.font('Times-Roman').fontSize(fontSize).text(k, indentX, y, { width: dLabelW });
        doc.text(':', dColonX, y, { width: 9 });
        doc.font(boldVal ? 'Times-Bold' : 'Times-Roman').fontSize(fontSize);
        const valStr = v || ' ';
        const h = doc.heightOfString(valStr, { width: dValW });
        doc.text(valStr, dValX, y, { width: dValW });
        y += Math.max(19, h + 5);
      }

      y += 18;
      doc.font('Times-Roman').fontSize(fontSize).text(und.penutup || '', indentX, y, {
        width: bodyW,
        lineGap: 4,
      });
      y = doc.y + 72;

      const sigX = left + width - 168;
      const sigW = 168;
      doc.font('Times-Roman').fontSize(fontSize).text(und.ttd_tempat_tanggal || '', sigX, y, { width: sigW, align: 'left' });
      y = doc.y + 4;
      doc.text(und.ttd_jabatan_1 || '', sigX, y, { width: sigW, align: 'left' });
      if (und.ttd_jabatan_2) {
        y = doc.y + 4;
        doc.text(und.ttd_jabatan_2, sigX, y, { width: sigW, align: 'left' });
      }
      y = doc.y + 66;
      doc.font('Times-Bold').fontSize(fontSize).text(und.ttd_nama || '', sigX, y, {
        width: sigW,
        align: 'left',
        underline: true,
      });
    } else if (kind === 'DAFTAR_HADIR') {
      const dhWidth = width;
      let dy = drawPdfKopSurat(doc, detail.kop, profil, left, dhWidth, top);

      const dh = detail.daftar_hadir;
      doc.fillColor('#000000').font('Times-Bold').fontSize(11.6).text(dh.judul || 'DAFTAR HADIR GURU', left, dy, {
        width: dhWidth,
        align: 'center',
      });
      dy = doc.y + 18;

      const dhCols = [
        Math.round(dhWidth * 0.07),
        Math.round(dhWidth * 0.30),
        Math.round(dhWidth * 0.28),
        dhWidth - Math.round(dhWidth * 0.07) - Math.round(dhWidth * 0.30) - Math.round(dhWidth * 0.28),
      ];

      const drawDhHeader = (yy: number) => {
        const hdrH = 22;
        let cx = left;
        doc.save().lineWidth(0.75).strokeColor('#000000');
        const hdrs = ['NO', 'NAMA', 'JABATAN', 'TANDA TANGAN'];
        hdrs.forEach((h, i) => {
          doc.rect(cx, yy, dhCols[i], hdrH).stroke();
          doc.fillColor('#000000').font('Times-Roman').fontSize(10.5).text(h, cx + 2, yy + 6, {
            width: dhCols[i] - 4,
            align: 'center',
          });
          cx += dhCols[i];
        });
        doc.restore();
        return yy + hdrH;
      };

      dy = drawDhHeader(dy);
      const dhRows = dh.rows.length > 0 ? dh.rows : [{ nama: '', jabatan: '' }];
      dhRows.forEach((row, idx) => {
        doc.font('Times-Roman').fontSize(10.2);
        const hNama = doc.heightOfString(row.nama || ' ', { width: dhCols[1] - 10 });
        const hJab = doc.heightOfString(row.jabatan || ' ', { width: dhCols[2] - 10 });
        const rowH = Math.max(21, Math.max(hNama, hJab) + 9);
        if (dy + rowH > doc.page.height - 135) {
          doc.addPage({ size: F4_PORTRAIT, margin: 0 });
          dy = drawPdfKopSurat(doc, detail.kop, profil, left, dhWidth, top);
          dy = drawDhHeader(dy);
        }
        let cx = left;
        doc.save().lineWidth(0.75).strokeColor('#000000');
        for (let i = 0; i < 4; i++) {
          doc.rect(cx, dy, dhCols[i], rowH).stroke();
          cx += dhCols[i];
        }
        doc.restore();

        const num = idx + 1;
        const textY = dy + (rowH - 10) / 2;
        doc.fillColor('#000000').font('Times-Roman').fontSize(10.2);
        doc.text(String(num), left + 2, textY, { width: dhCols[0] - 4, align: 'left' });
        doc.text(row.nama || '', left + dhCols[0] + 5, textY, { width: dhCols[1] - 10, align: 'left' });
        doc.text(row.jabatan || '', left + dhCols[0] + dhCols[1] + 5, textY, { width: dhCols[2] - 10, align: 'left' });

        const sigColX = left + dhCols[0] + dhCols[1] + dhCols[2];
        const sigLabel = (row.tanda_tangan && row.tanda_tangan.trim()) || String(num);
        if (num % 2 === 1) {
          doc.text(sigLabel, sigColX + 6, textY, { width: dhCols[3] / 2 - 8, align: 'left' });
        } else {
          doc.text(sigLabel, sigColX + dhCols[3] * 0.44, textY, { width: dhCols[3] * 0.52, align: 'left' });
        }
        dy += rowH;
      });

      dy += 34;
      if (dy + 110 > doc.page.height - 30) {
        doc.addPage({ size: F4_PORTRAIT, margin: 0 });
        dy = top + 16;
      }
      const dhSigW = 165;
      const dhSigX = left + dhWidth - dhSigW - 10;
      doc.fillColor('#000000').font('Times-Roman').fontSize(10.8);
      doc.text(dh.ttd_tempat_tanggal || '', dhSigX, dy, { width: dhSigW, align: 'center' });
      dy = doc.y + 6;
      doc.text(dh.ttd_jabatan || 'Kepala Madrasah', dhSigX, dy, { width: dhSigW, align: 'center' });
      dy = doc.y + 52;
      doc.font('Times-Bold').fontSize(10.8).text(dh.ttd_nama || '', dhSigX, dy, {
        width: dhSigW,
        align: 'center',
        underline: true,
      });
    } else if (kind === 'NOTULEN') {
      const nWidth = width;
      let ny = drawPdfKopSurat(doc, detail.kop, profil, left, nWidth, top);

      const notu = detail.notulen;
      doc.fillColor('#000000').font('Times-Bold').fontSize(11.6).text(notu.judul || 'NOTULEN RAPAT GURU', left, ny, {
        width: nWidth,
        align: 'center',
      });
      ny = doc.y + 2;
      if (notu.subjudul_tanggal) {
        doc.font('Times-Bold').fontSize(11).text(notu.subjudul_tanggal, left, ny, {
          width: nWidth,
          align: 'center',
        });
        ny = doc.y;
      }
      ny += 14;

      const nCols = [
        Math.round(nWidth * 0.07),
        Math.round(nWidth * 0.21),
        Math.round(nWidth * 0.40),
        nWidth - Math.round(nWidth * 0.07) - Math.round(nWidth * 0.21) - Math.round(nWidth * 0.40),
      ];

      const drawNotuHeader = (yy: number) => {
        const hdrH = 26;
        let cx = left;
        doc.save().lineWidth(0.75).strokeColor('#000000');
        const hdrs = ['NO', 'NAMA', 'USULAN', 'Tindak Lanjut'];
        hdrs.forEach((h, i) => {
          doc.rect(cx, yy, nCols[i], hdrH).stroke();
          doc.fillColor('#000000').font('Times-Bold').fontSize(10.5).text(h, cx + 3, yy + (i === 3 ? 4 : 8), {
            width: nCols[i] - 6,
            align: 'center',
          });
          cx += nCols[i];
        });
        doc.restore();
        return yy + hdrH;
      };

      ny = drawNotuHeader(ny);
      const notuRows = notu.rows.length > 0 ? notu.rows : [{ nama: '', usulan: '', tindak_lanjut: '' }];
      notuRows.forEach((row, idx) => {
        doc.font('Times-Roman').fontSize(10.2);
        const hNama = doc.heightOfString(row.nama || ' ', { width: nCols[1] - 10, lineGap: 2 });
        const hUsulan = doc.heightOfString(row.usulan || ' ', { width: nCols[2] - 12, lineGap: 3 });
        const hTl = doc.heightOfString(row.tindak_lanjut || ' ', { width: nCols[3] - 12, lineGap: 3 });
        const rowH = Math.max(42, Math.max(hNama, hUsulan, hTl) + 14);
        if (ny + rowH > doc.page.height - 135) {
          doc.addPage({ size: F4_PORTRAIT, margin: 0 });
          ny = drawPdfKopSurat(doc, detail.kop, profil, left, nWidth, top);
          ny = drawNotuHeader(ny);
        }
        let cx = left;
        doc.save().lineWidth(0.75).strokeColor('#000000');
        for (let i = 0; i < 4; i++) {
          doc.rect(cx, ny, nCols[i], rowH).stroke();
          cx += nCols[i];
        }
        doc.restore();

        doc.fillColor('#000000').font('Times-Roman').fontSize(10.2);
        doc.text(String(idx + 1), left + 2, ny + (rowH - 10) / 2, { width: nCols[0] - 4, align: 'center' });
        doc.text(row.nama || '', left + nCols[0] + 6, ny + Math.max(6, (rowH - hNama) / 2), {
          width: nCols[1] - 12,
          align: 'left',
          lineGap: 2,
        });
        doc.text(row.usulan || '', left + nCols[0] + nCols[1] + 6, ny + Math.max(6, (rowH - hUsulan) / 2), {
          width: nCols[2] - 12,
          align: 'left',
          lineGap: 3,
        });
        if (row.tindak_lanjut) {
          doc.text(row.tindak_lanjut, left + nCols[0] + nCols[1] + nCols[2] + 6, ny + Math.max(6, (rowH - hTl) / 2), {
            width: nCols[3] - 12,
            align: 'left',
            lineGap: 3,
          });
        }
        ny += rowH;
      });

      ny += 30;
      if (ny + 110 > doc.page.height - 30) {
        doc.addPage({ size: F4_PORTRAIT, margin: 0 });
        ny = top + 16;
      }
      const nSigW = 165;
      const nSigX = left + nWidth - nSigW - 10;
      doc.fillColor('#000000').font('Times-Roman').fontSize(10.8);
      doc.text(notu.ttd_tempat_tanggal || '', nSigX, ny, { width: nSigW, align: 'center' });
      ny = doc.y + 3;
      doc.text(notu.ttd_jabatan || 'Kepala Madrasah', nSigX, ny, { width: nSigW, align: 'center' });
      ny = doc.y + 52;
      doc.font('Times-Bold').fontSize(10.8).text(notu.ttd_nama || '', nSigX, ny, {
        width: nSigW,
        align: 'center',
        underline: true,
      });
    }
  });
}

export function renderPaketRapatPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  docRow: any,
  addFirstPage = false
) {
  const detail = parsePaketRapatDetail(db, docRow);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
  renderPaketRapatDetailPagesOnPdfDoc(db, doc, detail, profil, ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'], addFirstPage);
}

export async function generatePaketRapatPdf(db: Database.Database, id: number): Promise<Buffer> {
  const docRow = db
    .prepare(
      `SELECT lk.*, t.nomor_transaksi
       FROM lampiran_kegiatan lk
       LEFT JOIN transaksi t ON t.id = lk.transaksi_id
       WHERE lk.id = ?`
    )
    .get(id) as any;
  if (!docRow) throw new Error('Dokumen lampiran kegiatan tidak ditemukan.');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_PORTRAIT, margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderPaketRapatPagesOnPdfDoc(db, doc, docRow, false);
    doc.end();
  });
}

// ==================== WORD (.DOCX) BUILDER (EXACT MATCH TO RAPAT MADIN ULA.PDF) ====================
const NO_BORDER = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};
const NO_TABLE_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};
const BLACK_CELL_BORDER = {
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
    size: opts.size ?? 23, // 11.5pt
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color ?? '000000',
    underline: opts.underline ? { type: UnderlineType.SINGLE } : undefined,
  });
}

function buildWordKopSurat(kop: PaketRapatKop, profil: any, pageBreakBefore = false): Paragraph[] {
  const uploaded = makeUploadedKopWordNode(profil?.kop_surat_path, 630, 130);
  if (uploaded && uploaded.length > 0) {
    const out: Paragraph[] = [];
    if (pageBreakBefore) {
      out.push(new Paragraph({ pageBreakBefore: true, spacing: { before: 0, after: 0 }, children: [] }));
    }
    out.push(...uploaded);
    return out;
  }

  return [
    new Paragraph({
      pageBreakBefore,
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 20 },
      children: [tnr(kop.yayasan || '', { bold: true, size: 24 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 15 },
      children: [tnr(kop.akta_notaris || '', { size: 19 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 20 },
      children: [tnr(kop.menkumham || '', { size: 19 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 20 },
      children: [tnr(kop.lembaga || '', { bold: true, size: 26 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 60 },
      children: [tnr(kop.alamat || '', { italics: true, size: 18 })],
    }),
    // Double line matching classic Indonesian Kop Surat
    new Paragraph({
      spacing: { before: 0, after: 200 },
      border: {
        top: { style: BorderStyle.SINGLE, size: 24, color: '000000', space: 1 },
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

const DEFAULT_RAPAT_CONTENT_DXA = convertMillimetersToTwip(175); // F4 (215mm) - 2*20mm margin

function buildBorderlessKvTable(
  rows: Array<{ label: string; value: string; boldValue?: boolean }>,
  labelPct: number,
  leftIndentTwip = 0,
  totalWidthDxa = DEFAULT_RAPAT_CONTENT_DXA
): Table {
  const colonPct = 3;
  const valPct = Math.max(20, 100 - labelPct - colonPct);
  const availDxa = Math.max(4000, totalWidthDxa - leftIndentTwip);
  const colW = pctToDxa(availDxa, [labelPct, colonPct, valPct]);
  return new Table({
    width: { size: availDxa, type: WidthType.DXA },
    columnWidths: colW,
    layout: TableLayoutType.FIXED,
    indent: leftIndentTwip ? { size: leftIndentTwip, type: 'dxa' } : undefined,
    borders: NO_TABLE_BORDERS,
    rows: rows.map(
      (r) =>
        new TableRow({
          children: [
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[0], type: WidthType.DXA },
              margins: { top: 20, bottom: 20, left: 0, right: 0 },
              children: [new Paragraph({ spacing: { before: 10, after: 30 }, children: [tnr(r.label, { size: 23 })] })],
            }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[1], type: WidthType.DXA },
              margins: { top: 20, bottom: 20, left: 0, right: 0 },
              children: [new Paragraph({ spacing: { before: 10, after: 30 }, children: [tnr(':', { size: 23 })] })],
            }),
            new TableCell({
              borders: NO_BORDER,
              width: { size: colW[2], type: WidthType.DXA },
              margins: { top: 20, bottom: 20, left: 0, right: 0 },
              children: [
                new Paragraph({
                  spacing: { before: 10, after: 30 },
                  children: [tnr(r.value, { size: 23, bold: r.boldValue })],
                }),
              ],
            }),
          ],
        })
    ),
  });
}

function buildRightSignatureTable(
  lines: string[],
  nama: string,
  align: 'left' | 'center' = 'center',
  spaceBefore = 420,
  totalWidthDxa = DEFAULT_RAPAT_CONTENT_DXA
): Table {
  const al = align === 'left' ? AlignmentType.LEFT : AlignmentType.CENTER;
  const colW = pctToDxa(totalWidthDxa, [60, 40]);
  return new Table({
    width: { size: totalWidthDxa, type: WidthType.DXA },
    columnWidths: colW,
    layout: TableLayoutType.FIXED,
    borders: NO_TABLE_BORDERS,
    rows: [
      new TableRow({
        children: [
          new TableCell({
            borders: NO_BORDER,
            width: { size: colW[0], type: WidthType.DXA },
            children: [new Paragraph({ spacing: { before: spaceBefore }, children: [] })],
          }),
          new TableCell({
            borders: NO_BORDER,
            width: { size: colW[1], type: WidthType.DXA },
            children: [
              ...lines.map(
                (line, idx) =>
                  new Paragraph({
                    alignment: al,
                    spacing: { before: idx === 0 ? spaceBefore : 20, after: 20 },
                    children: [tnr(line, { size: 22 })],
                  })
              ),
              new Paragraph({ spacing: { before: 700, after: 0 }, children: [] }),
              new Paragraph({
                alignment: al,
                spacing: { before: 0, after: 0 },
                children: [tnr(nama, { bold: true, underline: true, size: 22 })],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

export function buildPaketRapatDetailWordNodes(
  detail: PaketRapatDetail,
  profil?: any,
  pages: PaketRapatPageKind[] = ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'],
  contentWidthDxa = DEFAULT_RAPAT_CONTENT_DXA
): Array<Paragraph | Table> {
  const nodes: Array<Paragraph | Table> = [];
  const indentTwip = convertMillimetersToTwip(13);
  const activePages: PaketRapatPageKind[] = pages.length ? pages : ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'];

  activePages.forEach((kind, pageIdx) => {
    const breakBefore = pageIdx > 0;
    if (kind === 'UNDANGAN') {
      nodes.push(...buildWordKopSurat(detail.kop, profil, breakBefore));
      const und = detail.undangan;
      nodes.push(
        buildBorderlessKvTable(
          [
            { label: 'No', value: und.nomor },
            { label: 'Lamp', value: und.lampiran },
            { label: 'Hal', value: und.hal },
          ],
          10,
          0,
          contentWidthDxa
        )
      );
      nodes.push(
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 280, after: 40 },
          children: [tnr(und.kepada_label || 'Kepada', { size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 0, after: 40 },
          children: [tnr(und.kepada_yth || '', { size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 0, after: 40 },
          children: [tnr(und.kepada_instansi || '', { size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 0, after: 80 },
          children: [tnr(und.kepada_di || 'Di', { size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip + convertMillimetersToTwip(12) },
          spacing: { before: 0, after: 320 },
          children: [tnr(und.kepada_tempat || 'TEMPAT', { bold: true, size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 0, after: 100 },
          children: [tnr(und.salam || 'Assalamu alaikum Wr. Wb', { size: 23 })],
        }),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 0, after: 280, line: 340 },
          children: [tnr(und.pembuka || '', { size: 23 })],
        }),
        buildBorderlessKvTable(
          [
            { label: 'Hari', value: und.hari },
            { label: 'Tanggal', value: und.tanggal_teks },
            { label: 'Jam', value: und.jam },
            { label: 'Tempat', value: und.tempat },
            { label: 'Keperluan', value: und.keperluan, boldValue: true },
          ],
          19,
          indentTwip,
          contentWidthDxa
        ),
        new Paragraph({
          indent: { left: indentTwip },
          spacing: { before: 280, after: 200, line: 340 },
          children: [tnr(und.penutup || '', { size: 23 })],
        }),
        buildRightSignatureTable(
          [und.ttd_tempat_tanggal, und.ttd_jabatan_1, ...(und.ttd_jabatan_2 ? [und.ttd_jabatan_2] : [])],
          und.ttd_nama,
          'left',
          700,
          contentWidthDxa
        )
      );
    } else if (kind === 'DAFTAR_HADIR') {
      nodes.push(...buildWordKopSurat(detail.kop, profil, breakBefore));
      const dh = detail.daftar_hadir;
      const dhColW = pctToDxa(contentWidthDxa, [7, 30, 28, 35]);
      nodes.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 60, after: 240 },
          children: [tnr(dh.judul || 'DAFTAR HADIR GURU', { bold: true, size: 23 })],
        }),
        new Table({
          width: { size: contentWidthDxa, type: WidthType.DXA },
          columnWidths: dhColW,
          layout: TableLayoutType.FIXED,
          rows: [
            new TableRow({
              tableHeader: true,
              children: ['NO', 'NAMA', 'JABATAN', 'TANDA TANGAN'].map(
                (label, idx) =>
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: dhColW[idx], type: WidthType.DXA },
                    verticalAlign: VerticalAlign.CENTER,
                    margins: { top: 60, bottom: 60, left: 60, right: 60 },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        children: [tnr(label, { size: 21 })],
                      }),
                    ],
                  })
              ),
            }),
            ...(dh.rows.length > 0 ? dh.rows : [{ nama: '', jabatan: '' }]).map((row, idx) => {
              const num = idx + 1;
              const isEven = num % 2 === 0;
              const sigText = (row.tanda_tangan && row.tanda_tangan.trim()) || String(num);
              return new TableRow({
                height: { value: 380, rule: 'atLeast' },
                children: [
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: dhColW[0], type: WidthType.DXA },
                    verticalAlign: VerticalAlign.CENTER,
                    margins: { top: 45, bottom: 45, left: 60, right: 40 },
                    children: [new Paragraph({ children: [tnr(String(num), { size: 21 })] })],
                  }),
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: dhColW[1], type: WidthType.DXA },
                    verticalAlign: VerticalAlign.CENTER,
                    margins: { top: 45, bottom: 45, left: 80, right: 60 },
                    children: [new Paragraph({ children: [tnr(row.nama || '', { size: 21 })] })],
                  }),
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: dhColW[2], type: WidthType.DXA },
                    verticalAlign: VerticalAlign.CENTER,
                    margins: { top: 45, bottom: 45, left: 80, right: 60 },
                    children: [new Paragraph({ children: [tnr(row.jabatan || '', { size: 21 })] })],
                  }),
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: dhColW[3], type: WidthType.DXA },
                    verticalAlign: VerticalAlign.CENTER,
                    margins: { top: 45, bottom: 45, left: 90, right: 90 },
                    children: [
                      new Paragraph({
                        indent: isEven ? { left: convertMillimetersToTwip(26) } : undefined,
                        children: [tnr(sigText, { size: 21 })],
                      }),
                    ],
                  }),
                ],
              });
            }),
          ],
        }),
        buildRightSignatureTable([dh.ttd_tempat_tanggal, dh.ttd_jabatan], dh.ttd_nama, 'center', 480, contentWidthDxa)
      );
    } else if (kind === 'NOTULEN') {
      nodes.push(...buildWordKopSurat(detail.kop, profil, breakBefore));
      const notu = detail.notulen;
      const nColW = pctToDxa(contentWidthDxa, [7, 21, 40, 32]);
      nodes.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 20 },
          children: [tnr(notu.judul || 'NOTULEN RAPAT GURU', { bold: true, size: 23 })],
        })
      );
      if (notu.subjudul_tanggal) {
        nodes.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 200 },
            children: [tnr(notu.subjudul_tanggal, { bold: true, size: 22 })],
          })
        );
      }
      nodes.push(
        new Table({
          width: { size: contentWidthDxa, type: WidthType.DXA },
          columnWidths: nColW,
          layout: TableLayoutType.FIXED,
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                ['NO', VerticalAlign.CENTER],
                ['NAMA', VerticalAlign.CENTER],
                ['USULAN', VerticalAlign.CENTER],
                ['Tindak Lanjut', VerticalAlign.TOP],
              ].map(
                ([label, vAlign], idx) =>
                  new TableCell({
                    borders: BLACK_CELL_BORDER,
                    width: { size: nColW[idx], type: WidthType.DXA },
                    verticalAlign: vAlign as any,
                    margins: { top: 80, bottom: 80, left: 80, right: 80 },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        children: [tnr(String(label), { bold: true, size: 21 })],
                      }),
                    ],
                  })
              ),
            }),
            ...(notu.rows.length > 0 ? notu.rows : [{ nama: '', usulan: '', tindak_lanjut: '' }]).map(
              (row, idx) =>
                new TableRow({
                  height: { value: 780, rule: 'atLeast' },
                  children: [
                    new TableCell({
                      borders: BLACK_CELL_BORDER,
                      width: { size: nColW[0], type: WidthType.DXA },
                      verticalAlign: VerticalAlign.CENTER,
                      margins: { top: 80, bottom: 80, left: 60, right: 60 },
                      children: [
                        new Paragraph({
                          alignment: AlignmentType.CENTER,
                          children: [tnr(String(idx + 1), { size: 21 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      borders: BLACK_CELL_BORDER,
                      width: { size: nColW[1], type: WidthType.DXA },
                      verticalAlign: VerticalAlign.CENTER,
                      margins: { top: 80, bottom: 80, left: 80, right: 80 },
                      children: [
                        new Paragraph({
                          spacing: { line: 280 },
                          children: [tnr(row.nama || '', { size: 21 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      borders: BLACK_CELL_BORDER,
                      width: { size: nColW[2], type: WidthType.DXA },
                      verticalAlign: VerticalAlign.CENTER,
                      margins: { top: 80, bottom: 80, left: 90, right: 90 },
                      children: [
                        new Paragraph({
                          spacing: { line: 300 },
                          children: [tnr(row.usulan || '', { size: 21 })],
                        }),
                      ],
                    }),
                    new TableCell({
                      borders: BLACK_CELL_BORDER,
                      width: { size: nColW[3], type: WidthType.DXA },
                      verticalAlign: VerticalAlign.CENTER,
                      margins: { top: 80, bottom: 80, left: 90, right: 90 },
                      children: [
                        new Paragraph({
                          spacing: { line: 300 },
                          children: [tnr(row.tindak_lanjut || '', { size: 21 })],
                        }),
                      ],
                    }),
                  ],
                })
            ),
          ],
        }),
        buildRightSignatureTable([notu.ttd_tempat_tanggal, notu.ttd_jabatan], notu.ttd_nama, 'center', 440, contentWidthDxa)
      );
    }
  });

  return nodes;
}

export function buildPaketRapatWordNodes(
  detail: PaketRapatDetail,
  profil?: any,
  contentWidthDxa = DEFAULT_RAPAT_CONTENT_DXA
): Array<Paragraph | Table> {
  return buildPaketRapatDetailWordNodes(detail, profil, ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'], contentWidthDxa);
}

export async function generatePaketRapatDocx(db: Database.Database, id: number): Promise<{ buffer: Buffer; filename: string }> {
  const docRow = db
    .prepare(
      `SELECT lk.*, t.nomor_transaksi
       FROM lampiran_kegiatan lk
       LEFT JOIN transaksi t ON t.id = lk.transaksi_id
       WHERE lk.id = ?`
    )
    .get(id) as any;
  if (!docRow) throw new Error('Dokumen lampiran kegiatan tidak ditemukan.');

  const detail = parsePaketRapatDetail(db, docRow);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
  const docx = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Times New Roman', size: 22, color: '000000' },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertMillimetersToTwip(215),
              height: convertMillimetersToTwip(330),
              orientation: PageOrientation.PORTRAIT,
            },
            margin: {
              top: convertMillimetersToTwip(14),
              bottom: convertMillimetersToTwip(16),
              left: convertMillimetersToTwip(20),
              right: convertMillimetersToTwip(20),
            },
          },
        },
        children: buildPaketRapatWordNodes(detail, profil),
      },
    ],
  });

  const buffer = await Packer.toBuffer(docx);
  const safeJudul = String(docRow.judul || `Rapat_${id}`)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return {
    buffer,
    filename: `Paket_Rapat_${safeJudul || id}.docx`,
  };
}
