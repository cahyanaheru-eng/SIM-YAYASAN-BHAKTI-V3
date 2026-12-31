import fs from 'fs';
import path from 'path';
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
import { STORAGE_DIR } from './db.ts';
import {
  F4_LPJ_PORTRAIT,
  buildLpjMasterData,
  fmtRpComma,
  fmtRpDotDash,
  fmtRpTableCell,
  type LpjMasterData,
} from './lpjTemplate.ts';
import { drawUploadedKopPdf, makeUploadedKopWordNode } from './kopHelper.ts';
import { getTahapInfo, normalizeReportTahap, type ReportTahap } from './reportStage.ts';
import type { ResolvedHonorRecipient } from './spjRules.ts';
import {
  buildMergedPaketRapatDetail,
  buildPaketRapatDetailWordNodes,
  buildPaketRapatWordNodes,
  generatePaketRapatPdf,
  parsePaketRapatDetail,
  renderPaketRapatDetailPagesOnPdfDoc,
  renderPaketRapatPagesOnPdfDoc,
  type PaketRapatPageKind,
} from './paketRapat.ts';
import {
  buildBastWordNodes,
  buildSuratTugasWordNodes,
  generateBastPdf,
  generateSuratTugasPdf,
  parseBastDetail,
  parseSuratTugasDetail,
  renderBastPagesOnPdfDoc,
  renderSuratTugasPagesOnPdfDoc,
} from './sppdBast.ts';

export type SpjBlockType = 'heading' | 'subheading' | 'paragraph' | 'bullet' | 'kv' | 'table';

export interface SpjBlock {
  id: string;
  type: SpjBlockType;
  text: string;
  label?: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  indent?: boolean;
  fontSize?: number;
  pageBreakBefore?: boolean;
  headers?: string[];
  rows?: string[][];
}

export interface SpjDraftSection {
  section_key: string;
  judul: string;
  blocks: SpjBlock[];
  is_custom: boolean;
  updated_at?: string;
  show_kop?: boolean;
  show_signature?: boolean;
  has_cover_frame?: boolean;
}

export const EDITABLE_SECTION_META: Array<{
  key: string;
  judul: string;
  show_kop: boolean;
  show_signature: boolean;
  has_cover_frame: boolean;
}> = [
  { key: 'COVER_LPJ', judul: 'Hal. 1 — Sampul / Cover LPJ BPPDGS', show_kop: false, show_signature: false, has_cover_frame: true },
  { key: 'SURAT_PENGANTAR', judul: 'Hal. 2 — Surat Pengantar LPJ', show_kop: true, show_signature: true, has_cover_frame: false },
  { key: 'SURAT_LAPORAN', judul: 'Hal. 3 — Surat Laporan LPJ BPPDGS', show_kop: true, show_signature: true, has_cover_frame: false },
  { key: 'BAB_I', judul: 'Hal. 4 — BAB I Pendahuluan', show_kop: false, show_signature: false, has_cover_frame: false },
  { key: 'BAB_II', judul: 'Hal. 5–6 — BAB II Pelaksanaan Program & Rincian', show_kop: false, show_signature: false, has_cover_frame: false },
  { key: 'BAB_III', judul: 'Hal. 7 — BAB III Penutup', show_kop: false, show_signature: true, has_cover_frame: false },
  { key: 'PERNYATAAN', judul: 'Hal. 8 — Pernyataan Tanggung Jawab BPPDGS', show_kop: true, show_signature: true, has_cover_frame: false },
  { key: 'SPTJM', judul: 'Tambahan — SPTJM Kepala Madrasah', show_kop: true, show_signature: true, has_cover_frame: false },
];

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
  return path.extname(filePath).toLowerCase() === '.png' ? 'png' : 'jpg';
}

export function generateDefaultBlocksForSection(
  db: Database.Database,
  sectionKey: string,
  prebuiltData?: LpjMasterData,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): SpjBlock[] {
  const data = prebuiltData || buildLpjMasterData(db, jenjangId, tahun, tahapInput);
  const yr = data.tahun || tahun;
  const stageBlocks: SpjBlock[] =
    data.tahap !== 'TAHUNAN'
      ? [{ id: 'c_stage', type: 'heading', text: `PERIODE : ${data.periodeLaporan.toUpperCase()}`, align: 'center', bold: true, fontSize: 11.5 }]
      : [];
  const metaCoverTail: SpjBlock[] = [
    { id: 'c_per', type: 'kv', label: 'PERIODE PELAPORAN', text: data.periodeLaporan.toUpperCase(), bold: true, fontSize: 11 },
    { id: 'c7', type: 'kv', label: 'NAMA LEMBAGA', text: (data.namaMadrasah || '-').toUpperCase(), bold: true, fontSize: 11 },
    { id: 'c8', type: 'kv', label: 'ALAMAT LEMBAGA', text: (data.alamatLembaga || '-').toUpperCase(), bold: true, fontSize: 11 },
    { id: 'c9', type: 'kv', label: 'DESA', text: (data.desa || '-').toUpperCase(), bold: true, fontSize: 11 },
    { id: 'c10', type: 'kv', label: 'KECAMATAN', text: (data.kecamatan || '-').toUpperCase(), bold: true, fontSize: 11 },
    { id: 'c11', type: 'kv', label: 'KABUPATEN', text: (data.kabupaten || '-').toUpperCase(), bold: true, fontSize: 11 },
  ];

  switch (sectionKey) {
    case 'COVER_LPJ':
      return data.isPkbm
        ? [
            { id: 'c1', type: 'heading', text: 'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', align: 'center', bold: true, fontSize: 13 },
            { id: 'c2', type: 'heading', text: 'DANA BANTUAN OPERASIONAL PENYELENGGARAAN', align: 'center', bold: true, fontSize: 13 },
            { id: 'c3', type: 'heading', text: 'PENDIDIKAN KESETARAAN (BOP KESETARAAN / BOSP)', align: 'center', bold: true, fontSize: 13 },
            { id: 'c4', type: 'heading', text: `TERINTEGRASI ARKAS TAHUN ${yr} (PERMENDIKDASMEN NO. 8/2026)`, align: 'center', bold: true, fontSize: 11.5 },
            { id: 'c5', type: 'heading', text: `DINAS PENDIDIKAN KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`, align: 'center', bold: true, fontSize: 12.5 },
            { id: 'c6', type: 'heading', text: `TAHUN ANGGARAN ${yr}`, align: 'center', bold: true, fontSize: 13 },
            ...stageBlocks,
            ...metaCoverTail,
          ]
        : data.isSmk
          ? [
              { id: 'c1', type: 'heading', text: 'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', align: 'center', bold: true, fontSize: 13 },
              { id: 'c2', type: 'heading', text: 'DANA BANTUAN OPERASIONAL SATUAN PENDIDIKAN (BOSP / BOS SMK)', align: 'center', bold: true, fontSize: 12.5 },
              { id: 'c3', type: 'heading', text: 'SEKOLAH MENENGAH KEJURUAN', align: 'center', bold: true, fontSize: 13 },
              { id: 'c4', type: 'heading', text: `TERINTEGRASI ARKAS TAHUN ${yr} (PERMENDIKDASMEN NO. 8/2026)`, align: 'center', bold: true, fontSize: 11.5 },
              { id: 'c5', type: 'heading', text: `DINAS PENDIDIKAN PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, align: 'center', bold: true, fontSize: 12.5 },
              { id: 'c6', type: 'heading', text: `TAHUN ANGGARAN ${yr}`, align: 'center', bold: true, fontSize: 13 },
              ...stageBlocks,
              ...metaCoverTail,
            ]
          : data.isFormalMadrasah
            ? [
                { id: 'c1', type: 'heading', text: 'LAPORAN PERTANGGUNGJAWABAN (LPJ / SPJ)', align: 'center', bold: true, fontSize: 13 },
                { id: 'c2', type: 'heading', text: 'DANA BANTUAN OPERASIONAL SEKOLAH (BOS MADRASAH)', align: 'center', bold: true, fontSize: 12.5 },
                { id: 'c3', type: 'heading', text: data.jenjangKode === 'MA' ? 'MADRASAH ALIYAH' : 'MADRASAH TSANAWIYAH', align: 'center', bold: true, fontSize: 13 },
                { id: 'c4', type: 'heading', text: `KEMENTERIAN AGAMA KABUPATEN ${(data.kabupaten || 'PROBOLINGGO').toUpperCase()}`, align: 'center', bold: true, fontSize: 12 },
                { id: 'c5', type: 'heading', text: `PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, align: 'center', bold: true, fontSize: 13 },
                { id: 'c6', type: 'heading', text: `TAHUN ANGGARAN ${yr}`, align: 'center', bold: true, fontSize: 13 },
                ...stageBlocks,
                ...metaCoverTail,
              ]
            : [
                { id: 'c1', type: 'heading', text: 'LAPORAN PERTANGGUNGJAWABAN (LPJ)', align: 'center', bold: true, fontSize: 13 },
                { id: 'c2', type: 'heading', text: 'BANTUAN PENYELENGGARAAN PENDIDIKAN DINIYAH', align: 'center', bold: true, fontSize: 13 },
                { id: 'c3', type: 'heading', text: 'DAN GURU SWASTA (BPPDGS)', align: 'center', bold: true, fontSize: 13 },
                { id: 'c4', type: 'heading', text: 'SUMBERDANA BANTUAN KEUANGAN KHUSUS (BKK)', align: 'center', bold: true, fontSize: 13 },
                { id: 'c5', type: 'heading', text: `PROVINSI ${(data.provinsi || 'JAWA TIMUR').toUpperCase()}`, align: 'center', bold: true, fontSize: 13 },
                { id: 'c6', type: 'heading', text: `TAHUN ${yr}`, align: 'center', bold: true, fontSize: 13 },
                ...stageBlocks,
                ...metaCoverTail,
              ];

    case 'SURAT_PENGANTAR':
      return [
        { id: 'sp1', type: 'heading', text: 'SURAT PENGANTAR', align: 'center', bold: true, underline: true, fontSize: 12.5 },
        { id: 'sp2', type: 'paragraph', text: `Nomor : ${data.nomorSuratPengantar || '...................................'}`, align: 'center', fontSize: 10.5 },
        {
          id: 'sp3',
          type: 'paragraph',
          text: `Kepada :\n${data.dinasTujuanLines.map((dl, idx) => (idx === 0 && !/^yth\.?\s/i.test(dl) ? `Yth. ${dl}` : dl)).join('\n')}\nKabupaten ${data.kabupaten || '..................'}\nDi ${(data.kabupaten || '..................').toUpperCase()}`,
          align: 'right',
          fontSize: 10.5,
        },
        {
          id: 'sp4',
          type: 'table',
          text: 'Tabel Surat Pengantar',
          headers: ['NO', 'JENIS SURAT YANG DIKIRIM', 'JUMLAH', 'KETERANGAN'],
          rows: [
            [
              '1',
              data.isPkbm
                ? `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) ARKAS Tahun ${yr} mengacu Permendikdasmen Nomor 8 Tahun 2026 ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`
                : data.isSmk
                  ? `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Operasional Satuan Pendidikan (BOSP / BOS SMK) ARKAS Tahun ${yr} ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`
                  : data.isFormalMadrasah
                    ? `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Operasional Sekolah (BOS Madrasah) Tahun ${yr} ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`
                    : `Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Penyelenggaraan Pendidikan Diniyah Dan Guru Swasta (BPPDGS) Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi ${data.provinsi || 'Jawa Timur'} Tahun ${yr} ${data.periodeLaporan} Sebesar ${fmtRpDotDash(data.totalDiterima)} (${data.totalDiterimaTerbilang}).`,
              '1 (satu) bendel',
              'Dikirim dengan hormat sebagai laporan untuk menjadikan periksa',
            ],
          ],
          fontSize: 10,
        },
      ];

    case 'SURAT_LAPORAN':
      return [
        { id: 'sl0', type: 'paragraph', text: `${data.kota}, ${data.tanggalPanjang}`, align: 'right', fontSize: 10.5 },
        { id: 'sl1', type: 'kv', label: 'Nomor', text: data.nomorSuratLaporan || '...................................', fontSize: 10.5 },
        { id: 'sl2', type: 'kv', label: 'Lamp.', text: '1 Bendel', fontSize: 10.5 },
        {
          id: 'sl3',
          type: 'kv',
          label: 'Perihal',
          text: (data.isPkbm
            ? `Laporan Pertanggungjawaban BOSP (BOP Kesetaraan) & ARKAS ${yr}`
            : data.isSmk
              ? `Laporan Pertanggungjawaban Dana BOS / BOSP SMK & ARKAS ${yr}`
              : data.isFormalMadrasah
                ? `Laporan Pertanggungjawaban Dana BOS Madrasah Tahun ${yr}`
                : `Laporan Pertanggungjawaban BPPDGS tahun ${yr}`) + (data.tahap !== 'TAHUNAN' ? ` — ${data.periodeLaporan}` : ''),
          bold: true,
          underline: true,
          fontSize: 10.5,
        },
        {
          id: 'sl4',
          type: 'paragraph',
          text: data.isPkbm
            ? `Kepada\nYth. Kepala Dinas Pendidikan Kabupaten ${data.kabupaten || '..................'}\nc.q. Bidang PAUD dan Pendidikan Nonformal (PNF)\n${data.alamatDinas ? `${data.alamatDinas}\n` : ''}di ${(data.kabupaten || '..................').toUpperCase()}`
            : data.isSmk
              ? `Kepada\nYth. Kepala Dinas Pendidikan Provinsi ${data.provinsi || 'Jawa Timur'}\nc.q. Cabang Dinas Pendidikan Wilayah Kabupaten ${data.kabupaten || '..................'}\n${data.alamatDinas ? `${data.alamatDinas}\n` : ''}di ${(data.kabupaten || '..................').toUpperCase()}`
              : data.isFormalMadrasah
                ? `Kepada\nYth. Kepala Kantor Kementerian Agama Kabupaten ${data.kabupaten || '..................'}\nc.q. Seksi Pendidikan Madrasah (Pendma)\n${data.alamatDinas ? `${data.alamatDinas}\n` : ''}di ${(data.kabupaten || '..................').toUpperCase()}`
                : `Kepada\nYth. Bupati ${data.kabupaten || '..................'}\nc.q. Kepala Dinas Pendidikan\n${data.alamatDinas ? `${data.alamatDinas}\n` : ''}di ${(data.kabupaten || '..................').toUpperCase()}`,
          align: 'left',
          fontSize: 10.5,
        },
        { id: 'sl5', type: 'paragraph', text: 'Kami yang bertanda tangan dibawah ini:', fontSize: 10.5 },
        { id: 'sl6', type: 'kv', label: 'Nama', text: data.profil?.nama_kepala || '..............................', fontSize: 10.5 },
        { id: 'sl7', type: 'kv', label: 'Jabatan', text: `Kepala ${data.namaMadrasah}`, fontSize: 10.5 },
        { id: 'sl8', type: 'kv', label: 'Alamat', text: `Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}`, fontSize: 10.5 },
        { id: 'sl9', type: 'paragraph', text: 'Dengan ini melaporkan bahwa :', fontSize: 10.5 },
        {
          id: 'sl10',
          type: 'bullet',
          text: data.isPkbm
            ? `Telah menerima dan merealisasikan dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui mekanisme ARKAS ${yr}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` dengan saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}.`
            : `Telah menerima dana bantuan penyelenggaraan Pendidikan Diniyah dan Guru Swasta Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi ${data.provinsi || 'Jawa Timur'} periode ${data.periodeLaporan}, sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` dengan saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}.`,
          align: 'justify',
          fontSize: 10.5,
        },
        {
          id: 'sl11',
          type: 'bullet',
          text: data.isPkbm
            ? `Dana tersebut telah dipergunakan untuk operasional penyelenggaraan Pendidikan Kesetaraan (Paket A, B, dan C) pada periode ${data.periodeLaporan} sesuai RKAS ARKAS Tahun ${yr} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026.`
            : `Dana tersebut telah dipergunakan untuk operasional penyelenggaraan pendidikan pada periode ${data.periodeLaporan} sesuai dengan rencana anggaran dan biaya yang ditetapkan pada tahun ${yr}.`,
          align: 'justify',
          fontSize: 10.5,
        },
        {
          id: 'sl12',
          type: 'paragraph',
          text: 'Demikian laporan ini disampaikan, untuk dipergunakan sebagaimana mestinya.',
          align: 'justify',
          fontSize: 10.5,
        },
      ];

    case 'BAB_I':
      return data.isPkbm
        ? [
            { id: 'b1_h1', type: 'heading', text: 'BAB I', align: 'center', bold: true, fontSize: 12 },
            { id: 'b1_h2', type: 'heading', text: 'PENDAHULUAN', align: 'center', bold: true, fontSize: 12 },
            { id: 'b1_sub', type: 'subheading', text: 'A. Latar Belakang', bold: true, fontSize: 11 },
            {
              id: 'b1_p1',
              type: 'paragraph',
              text: 'Pusat Kegiatan Belajar Masyarakat (PKBM) merupakan satuan pendidikan nonformal yang menyelenggarakan layanan Pendidikan Kesetaraan Program Paket A (Setara SD), Paket B (Setara SMP), dan Paket C (Setara SMA) guna memperluas akses dan pemerataan mutu pendidikan masyarakat.',
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p2',
              type: 'paragraph',
              text: `Dalam pelaksanaan tata kelola keuangan tahun anggaran ${yr}, ${data.namaMadrasah} (NPSN: ${data.profil?.nomor_identitas || '-'}) berpedoman pada Peraturan Menteri Pendidikan Dasar dan Menengah (Permendikdasmen) Nomor 8 Tahun 2026 tentang Petunjuk Teknis Pengelolaan Dana Bantuan Operasional Satuan Pendidikan (BOSP) yang ditetapkan tanggal 5 Februari 2026 dan berlaku efektif tanggal 6 Februari 2026 (menggantikan Permendikdasmen Nomor 8 Tahun 2025).`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p3',
              type: 'paragraph',
              text: `Penyusunan Rencana Kerja dan Anggaran Satuan Pendidikan (RKAS) ${yr} dilakukan melalui aplikasi ARKAS ${yr} berbasis Rapor Pendidikan dan Perencanaan Berbasis Data (PBD) tanpa memakai otomatis ketentuan tahun 2025, dengan menjaga porsi honorarium pendidik/tutor Non-ASN di bawah batas maksimal 40%.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p4',
              type: 'paragraph',
              text: `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}, melayani warga belajar Paket A, Paket B, dan Paket C di bawah pembinaan Dinas Pendidikan Kabupaten ${data.kabupaten || '-'}.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p5',
              type: 'paragraph',
              text: `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} mengelola Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan Reguler sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` ditambah saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''} untuk mendukung kelancaran tutorial, pengadaan modul, asesmen ANBK/UPK, dan operasional lembaga.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
          ]
        : [
            { id: 'b1_h1', type: 'heading', text: 'BAB I', align: 'center', bold: true, fontSize: 12 },
            { id: 'b1_h2', type: 'heading', text: 'PENDAHULUAN', align: 'center', bold: true, fontSize: 12 },
            { id: 'b1_sub', type: 'subheading', text: 'A. Latar Belakang', bold: true, fontSize: 11 },
            {
              id: 'b1_p1',
              type: 'paragraph',
              text: 'Madrasah diniyah merupakan lembaga Pendidikan pembentuk akhlak paling utama, Madrasah sebagai tempat Pendidikan yang sebenarnya dimana pembentukan karakter diawasi pelaksanaanya.',
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p2',
              type: 'paragraph',
              text: 'Agama sebagai jati diri bangsa Indonesia sebagai bentuk pelaksanaan Sila pertama Pancasila Ketuhanan Yang Maha Esa, Manusia yang berketuhanan bisa melaksanakan fungsinya apabila mengenal dan mengerti agamanya.',
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p3',
              type: 'paragraph',
              text: 'Pada Agama Islam Pendidikan agama secara khusus dilaksanakan melalui sekolah-sekolah agama yang kita kenal dengan madrasah. Madrasah diniyah memberikan pembelajaran dan pendidikan bagi anak-anak Islam dalam memahami sekaligus mempraktekan agama.',
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p4',
              type: 'paragraph',
              text: `${data.namaMadrasah} beralamat di Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}${data.tahunBerdiri ? ` didirikan pada tahun ${data.tahunBerdiri}` : ''}, melayani pendidikan diniyah untuk masyarakat Desa ${data.desa || '-'} Kecamatan ${data.kecamatan || '-'} dan sekitarnya.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
            {
              id: 'b1_p5',
              type: 'paragraph',
              text: `Pada periode ${data.periodeLaporan}, ${data.namaMadrasah} menerima dan mengelola bantuan operasional pendidikan dari Pemerintah Kabupaten ${data.kabupaten || '-'} Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang})${data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0 ? ` serta saldo awal lanjutan dari Tahap I sebesar Rp. ${fmtRpComma(data.saldoAwalTahap)}` : ''}, sehingga operasional penyelenggaraan di ${data.namaMadrasah} dapat berjalan lebih baik dan lancar.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
          ];

    case 'BAB_II':
      return [
        { id: 'b2_h1', type: 'heading', text: 'BAB II', align: 'center', bold: true, fontSize: 12 },
        { id: 'b2_h2', type: 'heading', text: 'PELAKSANAAN PROGRAM', align: 'center', bold: true, fontSize: 12 },
        {
          id: 'b2_p1',
          type: 'paragraph',
          text: data.isPkbm
            ? `Pelaksanaan Dana Bantuan Operasional Penyelenggaraan (BOP) Kesetaraan periode ${data.periodeLaporan} pada ${data.namaMadrasah} sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}) direalisasikan berdasarkan RKAS ARKAS ${yr} sesuai Permendikdasmen Nomor 8 Tahun 2026 dengan rincian sebagai berikut :`
            : `Pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} sebesar Rp. ${fmtRpComma(data.totalDiterima)} (${data.totalDiterimaTerbilang}), digunakan untuk membiayai operasional penyelenggaraan pendidikan dengan uraian sebagai berikut :`,
          align: 'justify',
          indent: true,
          fontSize: 11,
        },
        {
          id: 'b2_tbl',
          type: 'table',
          text: 'Tabel Rincian Pelaksanaan Program',
          headers: ['No', 'Rincian Program / Kegiatan', 'Rencana Kebutuhan Biaya (Rp)'],
          rows: [
            ...data.rincianItems.map((it) => [it.no, it.uraian, it.isHeader ? '' : fmtRpTableCell(it.jumlah)]),
            ['', 'JUMLAH', fmtRpComma(data.jumlahTotal)],
          ],
          fontSize: 9.5,
        },
        {
          id: 'b2_p2',
          type: 'paragraph',
          text: data.isPkbm
            ? `Dengan adanya Dana BOP Kesetaraan / BOSP Tahun ${yr} melalui tata kelola ARKAS, kegiatan tutorial Paket A, B, dan C, pengadaan modul belajar, asesmen ANBK/UPK, serta pemberian honorarium tutor Non-ASN pada PKBM Miftahul Ulum dapat terlaksana secara transparan, akuntabel, dan tepat sasaran.`
            : 'Dengan bantuan ini madrasah diniyah diringankan didalam melaksanakan operasional. Lembaga penyelenggara, ustad/ pendidik dan santri mendapat bantuan yang bisa dibebankan pada bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) sehingga pelaksanaan kegiatan belajar dan mengajar di madrasah menjadi lancar dan optimal.',
          align: 'justify',
          indent: true,
          pageBreakBefore: true,
          fontSize: 11,
        },
        {
          id: 'b2_p3',
          type: 'paragraph',
          text: data.isPkbm
            ? `Adapun realisasi belanja BOP Kesetaraan tersebut digunakan untuk membiayai beban operasional pendidikan kesetaraan pada periode ${data.periodeLaporan} sesuai Kertas Kerja RKAS ${yr} yang disahkan oleh Dinas Pendidikan Kabupaten.`
            : `Adapun pelaksanaan bantuan penyelenggaraan Pendidikan Diniyah dan guru swasta digunakan untuk membiayai beban pengeluaran ${data.periodeLaporan}.`,
          align: 'justify',
          indent: true,
          fontSize: 11,
        },
      ];

    case 'BAB_III':
      return data.isPkbm
        ? [
            { id: 'b3_h1', type: 'heading', text: 'BAB III', align: 'center', bold: true, fontSize: 12 },
            { id: 'b3_h2', type: 'heading', text: 'PENUTUP', align: 'center', bold: true, fontSize: 12 },
            { id: 'b3_s1', type: 'subheading', text: 'A. Kesimpulan', bold: true, fontSize: 11 },
            {
              id: 'b3_k1',
              type: 'bullet',
              text: `Pengelolaan Dana BOP Kesetaraan / BOSP Tahun Anggaran ${yr} pada PKBM Miftahul Ulum telah dilaksanakan sesuai 12 tahapan ARKAS ${yr} dan berpedoman pada Permendikdasmen Nomor 8 Tahun 2026 mulai dari perencanaan RKT/RKAS hingga pelaporan.`,
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_k2',
              type: 'bullet',
              text: 'Dukungan dana BOP Kesetaraan sangat berperan penting dalam peningkatan kompetensi literasi, numerasi, keterampilan vokasi, dan kelulusan warga belajar Program Paket A, Paket B, dan Paket C.',
              align: 'justify',
              fontSize: 11,
            },
            { id: 'b3_s2', type: 'subheading', text: 'B. Saran dan Harapan', bold: true, fontSize: 11 },
            {
              id: 'b3_r1',
              type: 'bullet',
              text: 'Pembinaan berkelanjutan dari Dinas Pendidikan Kabupaten terkait sinkronisasi Dapodik, Rapor Pendidikan, dan ARKAS sangat diharapkan agar akuntabilitas BOSP semakin meningkat.',
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_r2',
              type: 'bullet',
              text: `Dengan keberlanjutan dana BOP Kesetaraan sesuai Juknis ${yr > 2026 ? `Tahun ${yr} / 2026` : '2026'}, diharapkan PKBM semakin optimal dalam menuntaskan wajib belajar 12 tahun dan kecakapan kerja masyarakat.`,
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_p',
              type: 'paragraph',
              text: `Demikian laporan pertanggungjawaban pelaksanaan Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Seluruh bukti transaksi, kwitansi, nota, pajak, BKU, dan lampiran pendukung dilampirkan sebagai satu kesatuan utuh.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
          ]
        : [
            { id: 'b3_h1', type: 'heading', text: 'BAB III', align: 'center', bold: true, fontSize: 12 },
            { id: 'b3_h2', type: 'heading', text: 'PENUTUP', align: 'center', bold: true, fontSize: 12 },
            { id: 'b3_s1', type: 'subheading', text: 'A. Kesimpulan', bold: true, fontSize: 11 },
            {
              id: 'b3_k1',
              type: 'bullet',
              text: 'Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), dapat berjalan lancar dan tidak menemui kendala yang berarti mulai dari tahap persiapan sampai dengan pelaksanaan kegiatan.',
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_k2',
              type: 'bullet',
              text: 'Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), sangat diperlukan untuk menunjang belajar mengajar di madrasah, kehadiran madrasah diniyah dalam membentuk budaya dan karakter bangsa sangat penting dan tidak tergantikan.',
              align: 'justify',
              fontSize: 11,
            },
            { id: 'b3_s2', type: 'subheading', text: 'B. Saran dan Harapan', bold: true, fontSize: 11 },
            {
              id: 'b3_r1',
              type: 'bullet',
              text: 'Jumlah bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) belum mencukupi sepenuhnya dalam penyelenggaraan operasional pendidikan.',
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_r2',
              type: 'bullet',
              text: 'Dengan jumlah bantuan yang mencukupi diharapkan peran madrasah diniyah di dalam menciptakan generasi bangsa yang beriman, bertakwa dan berkarakter pancasila dapat terwujud.',
              align: 'justify',
              fontSize: 11,
            },
            {
              id: 'b3_p',
              type: 'paragraph',
              text: `Demikian laporan pertanggungjawaban pelaksanaan bantuan operasional pendidikan periode ${data.periodeLaporan} ini kami sampaikan dengan sebenar-benarnya. Bukti-bukti pengeluaran dan penggunaan dana dilampirkan sebagai satu kesatuan tidak terpisahkan dari laporan ini.`,
              align: 'justify',
              indent: true,
              fontSize: 11,
            },
          ];

    case 'PERNYATAAN':
      return [
        { id: 'py_h1', type: 'heading', text: 'PERNYATAAN TANGGUNG JAWAB', align: 'center', bold: true, fontSize: 12 },
        { id: 'py_p0', type: 'paragraph', text: 'Yang bertanda tangan di bawah ini :', fontSize: 10.5 },
        { id: 'py_kv1', type: 'kv', label: 'Nama', text: data.profil?.nama_kepala || '..............................', fontSize: 10.5 },
        { id: 'py_kv2', type: 'kv', label: 'Jabatan', text: `Kepala/Pengelola ${data.namaMadrasah}`, fontSize: 10.5 },
        { id: 'py_kv3', type: 'kv', label: 'Alamat', text: `Desa ${data.desa || '-'}, Kecamatan ${data.kecamatan || '-'}, Kabupaten ${data.kabupaten || '-'}`, fontSize: 10.5 },
        { id: 'py_p1', type: 'paragraph', text: 'dengan ini menyatakan bahwa:', fontSize: 10.5 },
        {
          id: 'py_b1',
          type: 'bullet',
          text: data.isPkbm
            ? `Belanja Dana Bantuan Operasional Penyelenggaraan (BOP) Pendidikan Kesetaraan (BOSP) periode ${data.periodeLaporan} melalui ARKAS pada ${data.namaMadrasah} telah digunakan sesuai ketentuan Permendikdasmen Nomor 8 Tahun 2026 dan tidak untuk keperluan pribadi.`
            : `Belanja Bantuan Operasional Penyelenggaraan Pendidikan periode ${data.periodeLaporan} pada ${data.namaMadrasah} telah digunakan dalam rangka mendukung operasional lembaga dan tidak untuk keperluan pribadi.`,
          align: 'justify',
          fontSize: 10.5,
        },
        {
          id: 'py_b2',
          type: 'bullet',
          text: data.isPkbm
            ? `Penggunaan Belanja Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} adalah sebagai berikut:`
            : `Penggunaan Belanja Dana Bantuan Operasional periode ${data.periodeLaporan} adalah sebagai berikut:`,
          align: 'justify',
          fontSize: 10.5,
        },
        {
          id: 'py_tbl',
          type: 'table',
          text: 'Ringkasan Penggunaan Dana',
          headers: ['Uraian', 'Mata Uang', 'Jumlah'],
          rows: [
            ...(data.tahap === 'TAHAP_2' && data.saldoAwalTahap > 0
              ? ([['Saldo Lanjutan dari Tahap I', 'Rp.', fmtRpComma(data.saldoAwalTahap)]] as string[][])
              : []),
            ...(data.isPkbm
              ? [
                  ['Penerimaan Dana BOP Kesetaraan', 'Rp.', fmtRpComma(data.totalDiterima)],
                  ['a. Operasional Pembelajaran Warga Belajar', 'Rp', fmtRpComma(data.bantuanSantri)],
                  ['b. Honorarium Tutor Non-ASN', 'Rp', fmtRpComma(data.bantuanGuru)],
                ]
              : [
                  ['Penerimaan Dana BPPDGS', 'Rp.', fmtRpComma(data.totalDiterima)],
                  ['a. Bantuan Santri', 'Rp', fmtRpComma(data.bantuanSantri)],
                  ['b. Bantuan Guru', 'Rp', fmtRpComma(data.bantuanGuru)],
                ]),
          ],
          fontSize: 10.5,
        },
        {
          id: 'py_b3',
          type: 'bullet',
          text: 'Apabila dikemudian hari pernyataan ini tidak sesuai dengan keadaan yang sebenarnya, saya bersedia dikenakan sanksi administrasi dan/atau dituntut ganti rugi dan/atau tuntutan lainnya sesuai dengan ketentuan peraturan perundang-undangan yang berlaku.',
          align: 'justify',
          fontSize: 10.5,
        },
        {
          id: 'py_p2',
          type: 'paragraph',
          text: 'Demikian surat pernyataan ini dibuat dengan sebenarnya, untuk dipergunakan sebagaimana mestinya.',
          align: 'justify',
          indent: true,
          fontSize: 10.5,
        },
      ];

    case 'SPTJM':
      return [
        { id: 'sj_h1', type: 'heading', text: 'SURAT PERNYATAAN TANGGUNG JAWAB MUTLAK (SPTJM)', align: 'center', bold: true, underline: true, fontSize: 12 },
        { id: 'sj_p1', type: 'paragraph', text: 'Yang bertanda tangan di bawah ini:', fontSize: 10.5 },
        { id: 'sj_kv1', type: 'kv', label: 'Nama', text: data.profil?.nama_kepala || '..............................', fontSize: 10.5 },
        { id: 'sj_kv2', type: 'kv', label: 'Jabatan', text: `Kepala ${data.namaMadrasah}`, fontSize: 10.5 },
        { id: 'sj_kv3', type: 'kv', label: 'Alamat', text: `${data.alamatLembaga || '-'}, Desa ${data.desa || '-'}, Kec. ${data.kecamatan || '-'}, Kab. ${data.kabupaten || '-'}`, fontSize: 10.5 },
        {
          id: 'sj_p2',
          type: 'paragraph',
          text: data.isPkbm
            ? `Menyatakan dengan sesungguhnya bahwa saya bertanggung jawab penuh atas kebenaran formal dan material seluruh transaksi pengeluaran dan bukti pertanggungjawaban Dana BOP Kesetaraan / BOSP periode ${data.periodeLaporan} sebesar Rp. ${fmtRpComma(data.jumlahTotal)} pada ${data.namaMadrasah} sesuai Permendikdasmen Nomor 8 Tahun 2026.`
            : data.isSmk
              ? `Menyatakan dengan sesungguhnya bahwa saya bertanggung jawab penuh atas kebenaran formal dan material seluruh transaksi pengeluaran dan bukti pertanggungjawaban Dana BOS / BOSP SMK periode ${data.periodeLaporan} sebesar Rp. ${fmtRpComma(data.jumlahTotal)} pada ${data.namaMadrasah} sesuai ketentuan peraturan perundang-undangan.`
              : `Menyatakan dengan sesungguhnya bahwa saya bertanggung jawab penuh atas kebenaran formal dan material seluruh transaksi pengeluaran dan bukti pertanggungjawaban Dana BOS / BPPDGS periode ${data.periodeLaporan} sebesar Rp. ${fmtRpComma(data.jumlahTotal)} pada ${data.namaMadrasah}.`,
          align: 'justify',
          indent: true,
          fontSize: 10.5,
        },
        {
          id: 'sj_p3',
          type: 'paragraph',
          text: `Seluruh bukti pengeluaran asli (kwitansi, nota pembelian, bukti setor pajak, serta dokumen pendukung lainnya) telah disimpan secara tertib di ${data.isPkbm ? 'PKBM' : data.isSmk ? 'sekolah' : 'madrasah'} dan siap diaudit oleh aparat pengawas fungsional maupun instansi terkait.`,
          align: 'justify',
          indent: true,
          fontSize: 10.5,
        },
        {
          id: 'sj_p4',
          type: 'paragraph',
          text: 'Demikian Surat Pernyataan Tanggung Jawab Mutlak ini dibuat dengan sebenar-benarnya tanpa paksaan dari pihak manapun.',
          align: 'justify',
          indent: true,
          fontSize: 10.5,
        },
      ];

    default:
      return [];
  }
}

export function getAllSpjDrafts(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): SpjDraftSection[] {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const data = buildLpjMasterData(db, jenjangId, tahun, stage.tahap);
  const savedRows = db.prepare('SELECT * FROM spj_draft_sections WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, tahun) as Array<{
    section_key: string;
    judul: string;
    blocks_json: string;
    is_custom: number;
    updated_at: string;
  }>;
  const savedMap = new Map(savedRows.map((r) => [r.section_key, r]));

  return EDITABLE_SECTION_META.map((meta) => {
    const storageKey = stage.draftStorageKey(meta.key);
    const saved = savedMap.get(storageKey);
    if (saved && saved.is_custom === 1) {
      let blocks: SpjBlock[] = [];
      try {
        blocks = JSON.parse(saved.blocks_json);
      } catch {
        blocks = generateDefaultBlocksForSection(db, meta.key, data, jenjangId, tahun, stage.tahap);
      }
      return {
        section_key: meta.key,
        judul: saved.judul || meta.judul,
        blocks,
        is_custom: true,
        updated_at: saved.updated_at,
        show_kop: meta.show_kop,
        show_signature: meta.show_signature,
        has_cover_frame: meta.has_cover_frame,
      };
    }
    return {
      section_key: meta.key,
      judul: meta.judul,
      blocks: generateDefaultBlocksForSection(db, meta.key, data, jenjangId, tahun, stage.tahap),
      is_custom: false,
      show_kop: meta.show_kop,
      show_signature: meta.show_signature,
      has_cover_frame: meta.has_cover_frame,
    };
  });
}

export function getCustomDraftMap(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Map<string, SpjDraftSection> {
  const all = getAllSpjDrafts(db, jenjangId, tahun, tahapInput);
  const map = new Map<string, SpjDraftSection>();
  for (const s of all) {
    if (s.is_custom) map.set(s.section_key, s);
  }
  return map;
}

export function saveSpjDraftSection(
  db: Database.Database,
  sectionKey: string,
  judul: string,
  blocks: SpjBlock[],
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const storageKey = stage.draftStorageKey(sectionKey);
  const json = JSON.stringify(blocks);
  db.prepare(
    `INSERT INTO spj_draft_sections (jenjang_id, tahun, section_key, judul, blocks_json, is_custom, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, datetime('now', 'localtime'))
     ON CONFLICT(jenjang_id, tahun, section_key) DO UPDATE SET
       judul = excluded.judul,
       blocks_json = excluded.blocks_json,
       is_custom = 1,
       updated_at = datetime('now', 'localtime')`
  ).run(jenjangId, tahun, storageKey, judul, json);
}

export function resetSpjDraftSection(
  db: Database.Database,
  sectionKey: string,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const storageKey = stage.draftStorageKey(sectionKey);
  db.prepare('DELETE FROM spj_draft_sections WHERE jenjang_id = ? AND tahun = ? AND section_key = ?').run(jenjangId, tahun, storageKey);
}

function mapAlignDocx(align?: string) {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

export function renderDraftBlocksToWordNodes(
  blocks: SpjBlock[],
  data: LpjMasterData,
  meta: { key: string; show_kop: boolean; show_signature: boolean; has_cover_frame: boolean }
): any[] {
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

  const nodes: any[] = [];

  if (meta.show_kop) {
    const uploadedKop = makeUploadedKopWordNode(data.profil?.kop_surat_path, 630, 130);
    if (uploadedKop) {
      nodes.push(...uploadedKop);
      nodes.push(new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }));
    } else {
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
      nodes.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                new TableCell({ borders: kopBottomBorder, width: { size: 18, type: WidthType.PERCENTAGE }, children: [logoParagraph] }),
                new TableCell({ borders: kopBottomBorder, width: { size: 82, type: WidthType.PERCENTAGE }, children: textParas }),
              ],
            }),
          ],
        })
      );
      nodes.push(new Paragraph({ spacing: { before: 120, after: 40 }, children: [] }));
    }
  }

  let insertedCoverLogo = false;
  let kvGroup: SpjBlock[] = [];

  const flushKvGroup = () => {
    if (kvGroup.length === 0) return;
    nodes.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: kvGroup.map(
          (kv) =>
            new TableRow({
              children: [
                new TableCell({
                  borders: noBorder,
                  width: { size: 28, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      spacing: { before: 20, after: 40 },
                      children: [
                        new TextRun({
                          text: kv.label || '',
                          bold: kv.bold,
                          size: Math.round((kv.fontSize || 11) * 2),
                          font,
                          color: '000000',
                        }),
                      ],
                    }),
                  ],
                }),
                new TableCell({
                  borders: noBorder,
                  width: { size: 4, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      spacing: { before: 20, after: 40 },
                      children: [
                        new TextRun({
                          text: ':',
                          bold: kv.bold,
                          size: Math.round((kv.fontSize || 11) * 2),
                          font,
                          color: '000000',
                        }),
                      ],
                    }),
                  ],
                }),
                new TableCell({
                  borders: noBorder,
                  width: { size: 68, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      spacing: { before: 20, after: 40 },
                      children: [
                        new TextRun({
                          text: kv.text || '',
                          bold: kv.bold,
                          underline: kv.underline ? { type: UnderlineType.SINGLE } : undefined,
                          size: Math.round((kv.fontSize || 11) * 2),
                          font,
                          color: '000000',
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            })
        ),
      })
    );
    kvGroup = [];
  };

  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (meta.key === 'COVER_LPJ' && blk.type === 'kv' && !insertedCoverLogo) {
      insertedCoverLogo = true;
      if (data.logoPath && isImageFile(data.logoPath)) {
        try {
          nodes.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 400, after: 1200 },
              children: [
                new ImageRun({
                  type: getImageType(data.logoPath),
                  data: fs.readFileSync(data.logoPath),
                  transformation: { width: 210, height: 210 },
                }),
              ],
            })
          );
        } catch {
          nodes.push(new Paragraph({ spacing: { after: 2400 }, children: [] }));
        }
      } else {
        nodes.push(new Paragraph({ spacing: { after: 2600 }, children: [] }));
      }
    }

    if (blk.type === 'kv') {
      kvGroup.push(blk);
      continue;
    }
    flushKvGroup();

    if (blk.type === 'table') {
      const headers = blk.headers || [];
      const rows = blk.rows || [];
      const sz = Math.round((blk.fontSize || 10) * 2);
      const tableRows: TableRow[] = [];
      if (headers.length > 0) {
        tableRows.push(
          new TableRow({
            tableHeader: true,
            children: headers.map(
              (h) =>
                new TableCell({
                  borders: gridBorder,
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { before: 50, after: 50 },
                      children: [new TextRun({ text: h, bold: true, size: sz, font, color: '000000' })],
                    }),
                  ],
                })
            ),
          })
        );
      }
      for (const r of rows) {
        tableRows.push(
          new TableRow({
            children: r.map((cell, ci) => {
              const isNumCol = ci === r.length - 1 && /[\d.,-]+/.test(cell) && headers.length <= 3;
              return new TableCell({
                borders: gridBorder,
                children: [
                  new Paragraph({
                    alignment: ci === 0 && r.length >= 3 && cell.length <= 4 ? AlignmentType.CENTER : isNumCol ? AlignmentType.RIGHT : AlignmentType.LEFT,
                    spacing: { before: 40, after: 40 },
                    children: [new TextRun({ text: cell, size: sz, font, color: '000000' })],
                  }),
                ],
              });
            }),
          })
        );
      }
      nodes.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }));
      nodes.push(new Paragraph({ spacing: { before: 80, after: 80 }, children: [] }));
      continue;
    }

    const lines = String(blk.text || '').split('\n');
    lines.forEach((ln, idx) => {
      const prefix = blk.type === 'bullet' && idx === 0 ? '•  ' : '';
      nodes.push(
        new Paragraph({
          alignment: mapAlignDocx(blk.align),
          pageBreakBefore: idx === 0 ? blk.pageBreakBefore : false,
          indent:
            blk.type === 'bullet'
              ? { left: 360, hanging: 240 }
              : blk.indent
                ? { firstLine: 720 }
                : undefined,
          spacing: {
            before: blk.type === 'heading' ? 60 : blk.type === 'subheading' ? 140 : 40,
            after: blk.type === 'heading' ? 40 : 100,
            line: 320,
          },
          children: [
            new TextRun({
              text: `${prefix}${ln}`,
              bold: blk.bold ?? blk.type === 'heading',
              italics: blk.italic,
              underline: blk.underline ? { type: UnderlineType.SINGLE } : undefined,
              size: Math.round((blk.fontSize || (blk.type === 'heading' ? 12 : 11)) * 2),
              font,
              color: '000000',
            }),
          ],
        })
      );
    });
  }
  flushKvGroup();

  if (meta.show_signature) {
    const kepala = (data.profil?.nama_kepala || '..............................').toUpperCase();
    const rightParas: Paragraph[] = [
      new Paragraph({
        spacing: { before: 200, after: 20 },
        children: [new TextRun({ text: `${data.kota}, ${data.tanggalPanjang}`, size: 22, font, color: '000000' })],
      }),
      new Paragraph({
        spacing: { before: 0, after: 40 },
        children: [new TextRun({ text: `Kepala ${data.namaMadrasah}`, size: 22, font, color: '000000' })],
      }),
    ];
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
        rightParas.push(new Paragraph({ spacing: { before: 500, after: 200 }, children: [] }));
      }
    } else {
      rightParas.push(new Paragraph({ spacing: { before: 600, after: 240 }, children: [] }));
    }
    rightParas.push(
      new Paragraph({
        children: [
          new TextRun({
            text: kepala,
            bold: true,
            underline: { type: UnderlineType.SINGLE },
            size: 22,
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
              new TableCell({ borders: noBorder, width: { size: 52, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [] })] }),
              new TableCell({ borders: noBorder, width: { size: 48, type: WidthType.PERCENTAGE }, children: rightParas }),
            ],
          }),
        ],
      })
    );
  }

  return nodes;
}

export async function generateSingleDraftWordDocx(
  db: Database.Database,
  sectionKey: string,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  const data = buildLpjMasterData(db, jenjangId, tahun, tahapInput);
  const all = getAllSpjDrafts(db, jenjangId, tahun, tahapInput);
  const sec = all.find((s) => s.section_key === sectionKey) || all[0];
  const meta = EDITABLE_SECTION_META.find((m) => m.key === sec.section_key) || EDITABLE_SECTION_META[0];

  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const mTop = convertMillimetersToTwip(18);
  const mBot = convertMillimetersToTwip(18);
  const mLeft = convertMillimetersToTwip(24);
  const mRight = convertMillimetersToTwip(22);
  const blueBorder = { style: BorderStyle.SINGLE, size: 14, space: 24, color: '1E3A8A' };

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
            margin: { top: mTop, bottom: mBot, left: mLeft, right: mRight },
            borders: meta.has_cover_frame
              ? {
                  pageBorderTop: blueBorder,
                  pageBorderRight: blueBorder,
                  pageBorderBottom: blueBorder,
                  pageBorderLeft: blueBorder,
                }
              : undefined,
          },
        },
        children: renderDraftBlocksToWordNodes(sec.blocks, data, meta),
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

export function renderDraftBlocksOnPdfDoc(
  doc: PDFKit.PDFDocument,
  blocks: SpjBlock[],
  data: LpjMasterData,
  meta: { key: string; show_kop: boolean; show_signature: boolean; has_cover_frame: boolean }
) {
  const left = 68;
  const right = F4_LPJ_PORTRAIT[0] - 62;
  const width = right - left;
  let y = 52;

  if (meta.has_cover_frame) {
    doc.rect(45, 58, F4_LPJ_PORTRAIT[0] - 90, F4_LPJ_PORTRAIT[1] - 102).lineWidth(1.8).strokeColor('#1E3A8A').stroke();
    y = 108;
  }

  if (meta.show_kop) {
    const uploadedY = drawUploadedKopPdf(doc, data.profil?.kop_surat_path, left, right, 44, 92);
    if (uploadedY !== null) {
      y = uploadedY + 6;
    } else {
      const textLeft = data.logoPath && isImageFile(data.logoPath) ? left + 74 : left;
      const textW = right - textLeft;
      if (data.logoPath && isImageFile(data.logoPath)) {
        try {
          doc.image(data.logoPath, left, 46, { fit: [64, 64] });
        } catch {
          // ignore
        }
      }
      doc.fillColor('#000000').font('Times-Bold').fontSize(12.5).text(data.kopLine1, textLeft, 48, { width: textW, align: 'center' });
      if (data.kopLine2) {
        doc.font('Times-Bold').fontSize(17.5).text(data.kopLine2, textLeft, 67, { width: textW, align: 'center' });
      }
      doc.font('Times-Italic').fontSize(9).text(data.kopAlamat, textLeft, data.kopLine2 ? 92 : 72, { width: textW, align: 'center' });
      const ruleY = 110;
      doc.moveTo(left, ruleY).lineTo(right, ruleY).lineWidth(2.4).strokeColor('#000000').stroke();
      doc.moveTo(left, ruleY + 3).lineTo(right, ruleY + 3).lineWidth(0.75).strokeColor('#000000').stroke();
      y = ruleY + 20;
    }
  }

  let coverLogoRendered = false;
  for (const blk of blocks) {
    if (blk.pageBreakBefore) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = 64;
    }

    if (meta.has_cover_frame && blk.type === 'kv' && !coverLogoRendered) {
      coverLogoRendered = true;
      if (data.logoPath && isImageFile(data.logoPath)) {
        try {
          doc.image(data.logoPath, F4_LPJ_PORTRAIT[0] / 2 - 92, Math.max(y + 20, 275), { fit: [184, 184] });
        } catch {
          // ignore
        }
      }
      y = Math.max(y + 230, 680);
    }

    if (y > F4_LPJ_PORTRAIT[1] - 90) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = 64;
    }

    const fontName = blk.bold && blk.italic ? 'Times-BoldItalic' : blk.bold ? 'Times-Bold' : blk.italic ? 'Times-Italic' : 'Times-Roman';
    const fontSize = blk.fontSize || (blk.type === 'heading' ? 12 : 11);

    if (blk.type === 'kv') {
      doc.fillColor('#000000').font(fontName).fontSize(fontSize);
      const valStr = `:  ${blk.text || ''}`;
      const rowH = Math.max(18, doc.heightOfString(valStr, { width: width - 150 }) + 4);
      doc.text(blk.label || '', left, y, { width: 140 });
      doc.text(valStr, left + 144, y, { width: width - 144, underline: blk.underline });
      y += rowH;
      continue;
    }

    if (blk.type === 'table') {
      const headers = blk.headers || [];
      const rows = blk.rows || [];
      const colsCount = Math.max(headers.length, rows[0]?.length || 1);
      const colW =
        colsCount === 3
          ? [38, width - 160, 122]
          : colsCount === 4
            ? [34, 222, 92, width - 348]
            : Array(colsCount).fill(width / colsCount);

      if (headers.length > 0) {
        const hdrH = 26;
        let cx = left;
        doc.font('Times-Bold').fontSize(9.5).fillColor('#000000');
        headers.forEach((h, idx) => {
          doc.rect(cx, y, colW[idx], hdrH).lineWidth(0.75).strokeColor('#000000').stroke();
          doc.text(h, cx + 4, y + 8, { width: colW[idx] - 8, align: 'center' });
          cx += colW[idx];
        });
        y += hdrH;
      }

      for (const r of rows) {
        doc.font('Times-Roman').fontSize(9.5);
        let maxH = 22;
        r.forEach((c, idx) => {
          maxH = Math.max(maxH, doc.heightOfString(c || '', { width: colW[idx] - 10, lineGap: 2 }) + 10);
        });
        if (y + maxH > F4_LPJ_PORTRAIT[1] - 70) {
          doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
          y = 64;
        }
        let cx = left;
        r.forEach((c, idx) => {
          doc.rect(cx, y, colW[idx], maxH).lineWidth(0.75).strokeColor('#000000').stroke();
          const align = idx === 0 && r.length >= 3 && (c || '').length <= 4 ? 'center' : idx === r.length - 1 && colsCount === 3 ? 'right' : 'left';
          doc.text(c || '', cx + 5, y + 5, { width: colW[idx] - 10, align, lineGap: 2 });
          cx += colW[idx];
        });
        y += maxH;
      }
      y += 14;
      continue;
    }

    const textStr = blk.type === 'bullet' ? `•  ${blk.text || ''}` : blk.text || '';
    const xStart = blk.type === 'bullet' ? left + 16 : left;
    const textW = blk.type === 'bullet' ? width - 16 : width;
    doc.fillColor('#000000').font(fontName).fontSize(fontSize);
    doc.text(textStr, xStart, y, {
      width: textW,
      align: (blk.align || 'left') as any,
      indent: blk.indent ? 32 : 0,
      lineGap: 4,
      underline: blk.underline,
    });
    y += doc.heightOfString(textStr, { width: textW, indent: blk.indent ? 32 : 0, lineGap: 4 }) + (blk.type === 'heading' ? 6 : 10);
  }

  if (meta.show_signature) {
    if (y + 115 > F4_LPJ_PORTRAIT[1] - 48) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = 64;
    } else {
      y += 24;
    }
    const sigX = 325;
    const sigW = 225;
    doc.fillColor('#000000').font('Times-Roman').fontSize(11);
    doc.text(`${data.kota},  ${data.tanggalPanjang}`, sigX, y, { width: sigW, align: 'left' });
    doc.text(`Kepala ${data.namaMadrasah}`, sigX, y + 15, { width: sigW, align: 'left' });
    if (data.stempelPath && isImageFile(data.stempelPath)) {
      try {
        doc.image(data.stempelPath, sigX + 12, y + 29, { fit: [64, 64] });
      } catch {
        // ignore
      }
    }
    const kepala = (data.profil?.nama_kepala || '..............................').toUpperCase();
    doc.font('Times-Bold').fontSize(11).text(kepala, sigX, y + 90, { width: sigW, align: 'left', underline: true });
  }
}

export async function generateSingleDraftPdf(
  db: Database.Database,
  sectionKey: string,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  const data = buildLpjMasterData(db, jenjangId, tahun, tahapInput);
  const all = getAllSpjDrafts(db, jenjangId, tahun, tahapInput);
  const sec = all.find((s) => s.section_key === sectionKey) || all[0];
  const meta = EDITABLE_SECTION_META.find((m) => m.key === sec.section_key) || EDITABLE_SECTION_META[0];

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderDraftBlocksOnPdfDoc(doc, sec.blocks, data, meta);
    doc.end();
  });
}

// ==================== PDF GENERATORS FOR NEW MENUS ====================

function fmtRp(n: number | null | undefined): string {
  const v = Math.round(Number(n || 0));
  const abs = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return v < 0 ? `-Rp${abs}` : `Rp${abs}`;
}

function fmtTgl(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso);
}

function drawStandardKop(doc: PDFKit.PDFDocument, profil: any): number {
  const left = 48;
  const right = doc.page.width - 48;
  const uploadedY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, right, 36, 88);
  if (uploadedY !== null) {
    return uploadedY;
  }
  const width = right - left;
  const logoFile = resolveLocalFile(profil?.logo_path);
  if (logoFile && isImageFile(logoFile)) {
    try {
      doc.image(logoFile, left, 38, { fit: [52, 52] });
    } catch {
      // ignore
    }
  }
  const tLeft = logoFile ? left + 62 : left;
  const tW = right - tLeft;
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(13).text((profil?.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum').toUpperCase(), tLeft, 40, { width: tW, align: 'center' });
  const al = [profil?.alamat, profil?.desa ? `Ds. ${profil.desa}` : '', profil?.kecamatan ? `Kec. ${profil.kecamatan}` : '', profil?.kabupaten ? `Kab. ${profil.kabupaten}` : ''].filter(Boolean).join(', ');
  doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(al || '-', tLeft, 58, { width: tW, align: 'center' });
  doc.moveTo(left, 94).lineTo(right, 94).lineWidth(1.8).strokeColor('#0F172A').stroke();
  doc.moveTo(left, 97).lineTo(right, 97).lineWidth(0.75).strokeColor('#0F172A').stroke();
  return 112;
}

function drawEditorialPage11Header(
  doc: PDFKit.PDFDocument,
  profil: any,
  title: string,
  subtitle: string
): number {
  let y = drawStandardKop(doc, profil);
  const left = 48;
  const width = doc.page.width - 96;
  doc.rect(left, y, 4, 28).fill('#14532D');
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.5).text(title, left + 12, y + 1, { width: width - 12 });
  doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(subtitle, left + 12, y + 16, { width: width - 12 });
  return y + 36;
}

function drawKpiStripPdf(
  doc: PDFKit.PDFDocument,
  y: number,
  left: number,
  width: number,
  items: Array<{ label: string; value: string; accent?: string }>
): number {
  const gap = 8;
  const cardW = (width - gap * (items.length - 1)) / items.length;
  const h = 38;
  items.forEach((it, idx) => {
    const x = left + idx * (cardW + gap);
    doc.rect(x, y, cardW, h).fillAndStroke('#F8FAFC', '#CBD5E1');
    doc.rect(x, y, cardW, 3).fill(it.accent || '#14532D');
    doc.fillColor('#64748B').font('Helvetica').fontSize(7).text(it.label.toUpperCase(), x + 7, y + 8, { width: cardW - 14 });
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text(it.value, x + 7, y + 20, { width: cardW - 14 });
  });
  return y + h + 12;
}

export function renderTandaTerimaHonorForTrxOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  trx: any,
  recipients: ResolvedHonorRecipient[],
  addFirstPage = false
) {
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(trx.jenjang_id || 1) as any) || {};
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(trx.jenjang_id || 1) as { kode: string } | undefined;
  const jKode = (jRow?.kode || '').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';

  if (addFirstPage) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  const left = 48;
  const width = doc.page.width - 96;
  let y = drawEditorialPage11Header(
    doc,
    profil,
    'DAFTAR PENERIMAAN HONORARIUM / TRANSPORT (PER TRANSAKSI)',
    `Ref. BKU: ${trx.nomor_transaksi} · Tanggal: ${fmtTgl(trx.tanggal)} · ${trx.nama_kegiatan || trx.uraian}`
  );

  const sumGross = recipients.reduce((s, r) => s + Number(r.nominal || 0), 0);
  const sumPajak = recipients.reduce((s, r) => s + Number(r.pajak || 0), 0);
  const sumNet = recipients.reduce((s, r) => s + Number(r.diterima || 0), 0);

  y = drawKpiStripPdf(doc, y, left, width, [
    { label: 'Nomor Transaksi', value: String(trx.nomor_transaksi || '-') },
    { label: 'Jumlah Penerima', value: `${recipients.length} Orang`, accent: '#0369A1' },
    { label: 'Total Honor / Gross', value: fmtRp(sumGross), accent: '#14532D' },
    { label: 'Total Dibayar (BKU)', value: fmtRp(trx.total_dibayar || sumNet), accent: '#15803D' },
  ]);

  const cols = [24, 128, 86, 70, 56, 66, 86]; // 516
  const headers = ['No', 'Nama Penerima', 'Jabatan / Unsur', 'Honor Kotor', 'Pajak', 'Diterima', 'Tanda Tangan'];
  const drawTableHeader = (yy: number) => {
    doc.rect(left, yy, width, 22).fillAndStroke('#14532D', '#14532D');
    let cx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
    headers.forEach((h, i) => {
      doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i >= 3 && i <= 5 ? 'right' : 'center' });
      cx += cols[i];
    });
    return yy + 22;
  };
  y = drawTableHeader(y);

  if (recipients.length === 0) {
    doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
    doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Belum ada rincian penerima honor untuk transaksi ini.', left + 6, y + 7, { width: width - 12, align: 'center' });
    y += 24;
  } else {
    recipients.forEach((r, idx) => {
      doc.font('Helvetica').fontSize(8);
      const hNama = doc.heightOfString(r.nama, { width: cols[1] - 8 });
      const hJab = doc.heightOfString(r.jabatan || '-', { width: cols[2] - 8 });
      const rowH = Math.max(26, Math.max(hNama, hJab) + 10);
      if (y + rowH > doc.page.height - 130) {
        doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
        y = drawTableHeader(48);
      }
      doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(8);
      const vals = [
        String(idx + 1),
        r.nama,
        r.jabatan || '-',
        fmtRp(r.nominal),
        fmtRp(r.pajak),
        fmtRp(r.diterima),
        `${idx + 1}. ............`,
      ];
      let x = left;
      vals.forEach((v, i) => {
        doc.text(v, x + 4, y + 7, { width: cols[i] - 8, align: i === 0 ? 'center' : i >= 3 && i <= 5 ? 'right' : 'left' });
        x += cols[i];
      });
      y += rowH;
    });
  }

  doc.rect(left, y, width, 24).fillAndStroke('#DCFCE7', '#86EFAC');
  doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8);
  doc.text('JUMLAH TOTAL (SESUAI BKU)', left + 6, y + 8, { width: cols[0] + cols[1] + cols[2] - 12 });
  const xAmt = left + cols[0] + cols[1] + cols[2];
  doc.text(fmtRp(sumGross), xAmt + 3, y + 8, { width: cols[3] - 6, align: 'right' });
  doc.text(fmtRp(sumPajak), xAmt + cols[3] + 3, y + 8, { width: cols[4] - 6, align: 'right' });
  doc.text(fmtRp(sumNet), xAmt + cols[3] + cols[4] + 3, y + 8, { width: cols[5] - 6, align: 'right' });

  y += 38;
  if (y + 105 > doc.page.height - 40) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  const colS = width / 2;
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
  doc.text(`Mengetahui / Menyetujui,\n${isPkbm ? 'Kepala PKBM,' : isSmk ? 'Kepala Sekolah,' : 'Kepala Madrasah,'}`, left, y, { width: colS, align: 'center' });
  doc.text(`${profil?.kabupaten || (isPkbm ? 'PKBM' : isSmk ? 'Sekolah' : 'Madrasah')}, ${fmtTgl(trx.tanggal)}\n${(isPkbm || isSmk) ? 'Bendahara BOSP / BOS,' : 'Bendahara BOS,'}`, left + colS, y, { width: colS, align: 'center' });
  doc.font('Helvetica-Bold').text(profil?.nama_kepala || '..............................', left, y + 66, { width: colS, align: 'center', underline: true });
  doc.text(profil?.nama_bendahara || '..............................', left + colS, y + 66, { width: colS, align: 'center', underline: true });
}

export function buildTandaTerimaHonorForTrxWordNodes(
  db: Database.Database,
  trx: any,
  recipients: ResolvedHonorRecipient[]
): Array<Paragraph | Table> {
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(trx.jenjang_id || 1) as any) || {};
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(trx.jenjang_id || 1) as { kode: string } | undefined;
  const jKode = (jRow?.kode || '').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';
  const sumGross = recipients.reduce((s, r) => s + Number(r.nominal || 0), 0);
  const sumPajak = recipients.reduce((s, r) => s + Number(r.pajak || 0), 0);
  const sumNet = recipients.reduce((s, r) => s + Number(r.diterima || 0), 0);

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `DAFTAR PENERIMAAN HONORARIUM / TRANSPORT (${trx.nomor_transaksi})`,
          bold: true,
          size: 22,
          font: 'Times New Roman',
          color: '14532D',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `Tanggal BKU: ${fmtTgl(trx.tanggal)} | Kegiatan: ${trx.nama_kegiatan || trx.uraian} | Total Dibayar: ${fmtRp(trx.total_dibayar || sumNet)}`,
          italics: true,
          size: 18,
          font: 'Times New Roman',
        }),
      ],
    }),
    makeSimpleWordTable(
      ['No', 'Nama Penerima', 'Jabatan', 'Honor Kotor', 'Pajak', 'Diterima', 'Tanda Tangan'],
      [
        ...recipients.map((r, i) => [
          String(i + 1),
          r.nama,
          r.jabatan || '-',
          fmtRp(r.nominal),
          fmtRp(r.pajak),
          fmtRp(r.diterima),
          `${i + 1}. ............`,
        ]),
        ['', 'JUMLAH TOTAL (SESUAI BKU)', '', fmtRp(sumGross), fmtRp(sumPajak), fmtRp(sumNet), ''],
      ],
      [3, 4, 5]
    ),
    new Paragraph({
      spacing: { before: 140, after: 40 },
      children: [
        new TextRun({
          text: `Mengetahui ${isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah'}: ${profil?.nama_kepala || '..................'}   |   Bendahara: ${profil?.nama_bendahara || '..................'}`,
          size: 18,
          font: 'Times New Roman',
        }),
      ],
    }),
  ];
}

export function renderHonorUstadzPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  periodeLabel?: string,
  jenjangId = 1,
  addFirstPage = false,
  tahun = 2026
) {
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const jKode = (jRow?.kode || '').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';
  const isFormalMadrasah = jKode === 'MTS' || jKode === 'MA';
  const rows = db.prepare('SELECT * FROM ustadz WHERE aktif = 1 AND jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jenjangId, tahun) as any[];
  const periodStr = periodeLabel || `Bulan Berjalan ${tahun}`;

  if (addFirstPage) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  const left = 48;
  const width = doc.page.width - 96;
  const titleStr = isPkbm
    ? 'DAFTAR PENERIMAAN HONORARIUM TUTOR / PENDIDIK PKBM'
    : isSmk
      ? 'DAFTAR PENERIMAAN HONORARIUM GURU & TENDIK SEKOLAH'
      : isFormalMadrasah
        ? 'DAFTAR PENERIMAAN HONORARIUM GURU & TENDIK MADRASAH'
        : 'DAFTAR PENERIMAAN HONORARIUM USTADZ / GURU DINIYAH';

  let y = drawEditorialPage11Header(doc, profil, titleStr, `Periode: ${periodStr} · Tahun Anggaran ${tahun}`);
  const totalHonorBulanan = rows.reduce((s, r) => s + Number(r.honor_bulanan || 0), 0);
  y = drawKpiStripPdf(doc, y, left, width, [
    { label: 'Jumlah Pendidik Aktif', value: `${rows.length} Orang` },
    { label: 'Total Honor / Bulan', value: fmtRp(totalHonorBulanan), accent: '#14532D' },
    { label: 'Tahun Anggaran', value: String(tahun), accent: '#0369A1' },
  ]);

  const cols = [26, 130, 95, 70, 62, 65, 68]; // total 516
  const headers = ['No', isPkbm ? 'Nama Tutor / Tendik' : (isSmk || isFormalMadrasah) ? 'Nama Guru / Tendik' : 'Nama Ustadz / Guru', 'Jabatan', 'Honor Kotor', 'PPh 21', 'Diterima', 'Tanda Tangan'];
  const drawHdr = (yy: number) => {
    doc.rect(left, yy, width, 24).fillAndStroke('#14532D', '#14532D');
    let cx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    headers.forEach((h, i) => {
      doc.text(h, cx + 3, yy + 8, { width: cols[i] - 6, align: i >= 3 && i <= 5 ? 'right' : 'center' });
      cx += cols[i];
    });
    return yy + 24;
  };
  y = drawHdr(y);

  let sumKotor = 0;
  let sumPph = 0;
  let sumBersih = 0;

  if (rows.length === 0) {
    doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
    doc.fillColor('#64748B').font('Helvetica').fontSize(8.5).text('Belum ada data penerima honorarium aktif.', left + 6, y + 7, { width: width - 12, align: 'center' });
    y += 24;
  } else {
    rows.forEach((r, idx) => {
      doc.font('Helvetica').fontSize(8);
      const hNama = doc.heightOfString(String(r.nama || ''), { width: cols[1] - 8 });
      const hJab = doc.heightOfString(String(r.jabatan || ''), { width: cols[2] - 8 });
      const rowH = Math.max(26, Math.max(hNama, hJab) + 10);
      if (y + rowH > doc.page.height - 130) {
        doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
        y = drawHdr(48);
      }
      const kotor = Number(r.honor_bulanan || 0);
      const pph = 0;
      const bersih = kotor - pph;
      sumKotor += kotor;
      sumPph += pph;
      sumBersih += bersih;

      doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(8);
      const vals = [String(idx + 1), r.nama, r.jabatan, fmtRp(kotor), fmtRp(pph), fmtRp(bersih), `${idx + 1}. ............`];
      let x = left;
      vals.forEach((v, i) => {
        doc.text(v, x + 4, y + 8, { width: cols[i] - 8, align: i === 0 ? 'center' : i >= 3 && i <= 5 ? 'right' : 'left' });
        x += cols[i];
      });
      y += rowH;
    });
  }

  doc.rect(left, y, width, 24).fillAndStroke('#DCFCE7', '#86EFAC');
  doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8.5);
  doc.text('JUMLAH TOTAL', left + 6, y + 8, { width: cols[0] + cols[1] + cols[2] - 12 });
  const xAmt = left + cols[0] + cols[1] + cols[2];
  doc.text(fmtRp(sumKotor), xAmt + 3, y + 8, { width: cols[3] - 6, align: 'right' });
  doc.text(fmtRp(sumPph), xAmt + cols[3] + 3, y + 8, { width: cols[4] - 6, align: 'right' });
  doc.text(fmtRp(sumBersih), xAmt + cols[3] + cols[4] + 3, y + 8, { width: cols[5] - 6, align: 'right' });

  y += 42;
  if (y + 100 > doc.page.height - 40) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  const colS = width / 2;
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
  doc.text(`Mengetahui,\n${isPkbm ? 'Kepala PKBM,' : isSmk ? 'Kepala Sekolah,' : 'Kepala Madrasah,'}`, left, y, { width: colS, align: 'center' });
  doc.text(`${profil?.kabupaten || (isPkbm ? 'PKBM' : isSmk ? 'Sekolah' : 'Madrasah')}, ${fmtTgl(new Date().toISOString().slice(0, 10))}\n${(isPkbm || isSmk) ? 'Bendahara BOSP / BOS,' : 'Bendahara BOS,'}`, left + colS, y, { width: colS, align: 'center' });
  doc.font('Helvetica-Bold').text(profil?.nama_kepala || '..............................', left, y + 66, { width: colS, align: 'center', underline: true });
  doc.text(profil?.nama_bendahara || '..............................', left + colS, y + 66, { width: colS, align: 'center', underline: true });
}

export async function generateHonorUstadzPdf(
  db: Database.Database,
  periodeLabel?: string,
  jenjangId = 1,
  tahun = 2026
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderHonorUstadzPagesOnPdfDoc(db, doc, periodeLabel, jenjangId, false, tahun);
    doc.end();
  });
}

export function renderBaKasPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  ba: any,
  addFirstPage = false
) {
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(ba.jenjang_id || 1) as any) || {};
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(ba.jenjang_id || 1) as { kode: string } | undefined;
  const isPkbm = jRow?.kode === 'PKBM';
  const isSmk = jRow?.kode === 'SMK';
  let pecahan: Record<string, number> = {};
  try {
    pecahan = JSON.parse(ba.rincian_pecahan_json || '{}');
  } catch {
    pecahan = {};
  }

  if (addFirstPage) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  const left = 48;
  const width = doc.page.width - 96;
  let y = drawEditorialPage11Header(
    doc,
    profil,
    'BERITA ACARA PEMERIKSAAN KAS & REKONSILIASI SALDO',
    `Nomor: ${ba.nomor_ba} · Periode: ${ba.periode_bulan} · Tanggal: ${fmtTgl(ba.tanggal)}`
  );

  const totalFisikDanBank = Number(ba.kas_fisik_kertas || 0) + Number(ba.kas_fisik_logam || 0) + Number(ba.saldo_bank_rekening || 0);
  const selisihVal = Number(ba.selisih || 0);
  y = drawKpiStripPdf(doc, y, left, width, [
    { label: 'Saldo Buku (BKU)', value: fmtRp(ba.saldo_bku), accent: '#14532D' },
    { label: 'Kas Fisik + Bank', value: fmtRp(totalFisikDanBank), accent: '#0369A1' },
    { label: 'Selisih Pemeriksaan', value: fmtRp(selisihVal), accent: selisihVal === 0 ? '#15803D' : '#B45309' },
  ]);

  const intro = `Pada hari ini tanggal ${fmtTgl(ba.tanggal)}, yang bertanda tangan di bawah ini Kepala ${profil?.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum'} telah melakukan pemeriksaan kas dan rekonsiliasi saldo terhadap ${isPkbm ? 'Bendahara BOSP' : 'Bendahara BOS'} (${profil?.nama_bendahara || '-'}) dengan rincian pembukuan dan fisik sebagai berikut:`;
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9.2).text(intro, left, y, { width, align: 'justify', lineGap: 3 });
  y += doc.heightOfString(intro, { width, lineGap: 3 }) + 14;

  const summaryRows: Array<[string, string]> = [
    ['1. Saldo Buku Kas Umum (BKU)', fmtRp(ba.saldo_bku)],
    ['2. Saldo Buku Pembantu Kas Tunai (Buku)', fmtRp(ba.saldo_kas_buku)],
    ['3. Saldo Buku Pembantu Bank (Buku)', fmtRp(ba.saldo_bank_buku)],
    ['4. Total Kas Fisik Uang Kertas', fmtRp(ba.kas_fisik_kertas)],
    ['5. Total Kas Fisik Uang Logam', fmtRp(ba.kas_fisik_logam)],
    ['6. Saldo Rekening Koran / Buku Tabungan Bank', fmtRp(ba.saldo_bank_rekening)],
    ['7. Total Kas Fisik + Saldo Rekening Bank', fmtRp(totalFisikDanBank)],
    ['8. Selisih Pembukuan vs Fisik', fmtRp(ba.selisih)],
  ];

  doc.rect(left, y, width, 20).fillAndStroke('#14532D', '#14532D');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
  doc.text('Komponen Pemeriksaan Saldo', left + 8, y + 6, { width: width - 160 });
  doc.text('Nominal (Rp)', left + width - 150, y + 6, { width: 142, align: 'right' });
  y += 20;

  summaryRows.forEach(([k, v], i) => {
    doc.rect(left, y, width, 20).fillAndStroke(i === 7 ? '#FEF3C7' : i % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
    doc.fillColor('#0F172A').font(i >= 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.8);
    doc.text(k, left + 8, y + 6, { width: width - 160 });
    doc.text(v, left + width - 150, y + 6, { width: 142, align: 'right' });
    y += 20;
  });

  y += 16;
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Rincian Pecahan Uang Tunai Fisik (Cash Opname)', left, y);
  y += 14;
  const denoms = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];
  const nonZeroDenoms = denoms.filter((d) => Number(pecahan[String(d)] || 0) > 0);
  if (nonZeroDenoms.length === 0) {
    doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Tidak ada pecahan tunai dicatat (Rp0).', left, y);
    y += 16;
  } else {
    const dCols = [160, 120, 100, width - 380];
    doc.rect(left, y, width, 18).fillAndStroke('#E2E8F0', '#94A3B8');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(7.5);
    ['Pecahan', 'Jenis', 'Jumlah Keping/Lbr', 'Subtotal'].forEach((h, i) => {
      doc.text(h, left + dCols.slice(0, i).reduce((a, b) => a + b, 0) + 4, y + 5, { width: dCols[i] - 8, align: i >= 2 ? 'right' : 'left' });
    });
    y += 18;
    nonZeroDenoms.forEach((d, idx) => {
      const qty = Number(pecahan[String(d)] || 0);
      doc.rect(left, y, width, 18).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(8);
      const vals = [fmtRp(d), d >= 1000 ? 'Uang Kertas' : 'Uang Logam', String(qty), fmtRp(d * qty)];
      let x = left;
      vals.forEach((v, i) => {
        doc.text(v, x + 4, y + 5, { width: dCols[i] - 8, align: i >= 2 ? 'right' : 'left' });
        x += dCols[i];
      });
      y += 18;
    });
  }

  if (ba.catatan) {
    y += 12;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Catatan Pemeriksaan:', left, y);
    y += 13;
    doc.font('Helvetica').fontSize(8.8).text(ba.catatan, left, y, { width });
    y += doc.heightOfString(ba.catatan, { width }) + 14;
  }

  y += 22;
  if (y + 100 > doc.page.height - 40) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  const colS = width / 2;
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
  doc.text(`Pemeriksa / ${isPkbm ? 'Kepala PKBM,' : isSmk ? 'Kepala Sekolah,' : 'Kepala Madrasah,'}`, left, y, { width: colS, align: 'center' });
  doc.text('Pemegang Kas / Bendahara,', left + colS, y, { width: colS, align: 'center' });
  doc.font('Helvetica-Bold').text(profil?.nama_kepala || '..............................', left, y + 66, { width: colS, align: 'center', underline: true });
  doc.text(profil?.nama_bendahara || '..............................', left + colS, y + 66, { width: colS, align: 'center', underline: true });
}

export async function generateBeritaAcaraKasPdf(db: Database.Database, baId: number): Promise<Buffer> {
  const ba = db.prepare('SELECT * FROM berita_acara_kas WHERE id = ?').get(baId) as any;
  if (!ba) throw new Error('Berita Acara Pemeriksaan Kas tidak ditemukan.');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderBaKasPagesOnPdfDoc(db, doc, ba, false);
    doc.end();
  });
}

export function renderInventarisPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  jenjangId = 1,
  addFirstPage = false,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const isPkbm = jRow?.kode === 'PKBM';
  const isSmk = jRow?.kode === 'SMK';
  const allRows = db.prepare('SELECT * FROM inventaris WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal_perolehan ASC, id ASC').all(jenjangId, tahun) as any[];
  const rows = stage.tahap === 'TAHUNAN' ? allRows : allRows.filter((r) => stage.matchesDate(r.tanggal_perolehan));

  if (addFirstPage) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  const left = 48;
  const width = doc.page.width - 96;
  const titleStr = isPkbm
    ? `KARTU INVENTARIS BARANG / ASET PKBM (KIB TA ${tahun})`
    : isSmk
      ? `KARTU INVENTARIS BARANG / ASET SEKOLAH (KIB TA ${tahun})`
      : `KARTU INVENTARIS BARANG / ASET MADRASAH (TA ${tahun})`;

  let y = drawEditorialPage11Header(doc, profil, titleStr, `Periode Perolehan: ${stage.label}`);
  const grandTotalVal = rows.reduce((s, r) => s + Number(r.total_nilai || 0), 0);
  const baikCount = rows.filter((r) => r.kondisi === 'BAIK').length;

  y = drawKpiStripPdf(doc, y, left, width, [
    { label: 'Total Item Aset', value: `${rows.length} Jenis Barang` },
    { label: 'Kondisi Baik', value: `${baikCount} / ${rows.length} Item`, accent: '#0369A1' },
    { label: 'Total Nilai Perolehan', value: fmtRp(grandTotalVal), accent: '#14532D' },
  ]);

  const cols = [24, 65, 130, 72, 42, 65, 68, 50]; // 516
  const headers = ['No', 'Kode', 'Nama Barang', 'Kategori', 'Qty', 'Harga', 'Total', 'Kondisi'];
  const drawHdr = (yy: number) => {
    doc.rect(left, yy, width, 22).fillAndStroke('#14532D', '#14532D');
    let cx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
    headers.forEach((h, i) => {
      doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i >= 4 && i <= 6 ? 'right' : 'left' });
      cx += cols[i];
    });
    return yy + 22;
  };
  y = drawHdr(y);

  let grandTotal = 0;
  if (rows.length === 0) {
    doc.rect(left, y, width, 22).fillAndStroke('#FFFFFF', '#CBD5E1');
    doc.fillColor('#64748B').font('Helvetica').fontSize(8).text('Belum ada data inventaris aset.', left + 6, y + 7, { width: width - 12, align: 'center' });
    y += 22;
  } else {
    rows.forEach((r, idx) => {
      doc.font('Helvetica').fontSize(7.5);
      const hNama = doc.heightOfString(String(r.nama_barang || ''), { width: cols[2] - 6 });
      const hKat = doc.heightOfString(String(r.kategori || ''), { width: cols[3] - 6 });
      const rowH = Math.max(20, Math.max(hNama, hKat) + 8);
      if (y + rowH > doc.page.height - 120) {
        doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
        y = drawHdr(48);
      }
      grandTotal += Number(r.total_nilai || 0);
      doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(7.5);
      const vals = [
        String(idx + 1),
        r.kode_barang,
        r.nama_barang,
        r.kategori,
        `${r.jumlah} ${r.satuan}`,
        fmtRp(r.harga_satuan),
        fmtRp(r.total_nilai),
        r.kondisi,
      ];
      let x = left;
      vals.forEach((v, i) => {
        doc.text(v, x + 3, y + 5, { width: cols[i] - 6, align: i >= 4 && i <= 6 ? 'right' : 'left' });
        x += cols[i];
      });
      y += rowH;
    });
  }

  doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
  doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8.5);
  doc.text('TOTAL NILAI ASET', left + 6, y + 7, { width: 320 });
  doc.text(fmtRp(grandTotal), left + 330, y + 7, { width: 136, align: 'right' });

  y += 40;
  if (y + 95 > doc.page.height - 40) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9).text(`Kepala ${profil?.nama_madrasah || (isPkbm ? 'PKBM' : isSmk ? 'Sekolah' : 'Madrasah')}`, left + width - 200, y, { width: 200, align: 'center' });
  doc.font('Helvetica-Bold').text(profil?.nama_kepala || '..............................', left + width - 200, y + 62, { width: 200, align: 'center', underline: true });
}

export async function generateInventarisPdf(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderInventarisPagesOnPdfDoc(db, doc, jenjangId, false, tahun, tahapInput);
    doc.end();
  });
}

const MEETING_KINDS = new Set(['UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR']);

export function groupLampiranRowsForExport(rows: any[]): any[] {
  const out: any[] = [];
  const txWithPaket = new Set<number>();
  for (const r of rows) {
    if (r?.jenis === 'PAKET_RAPAT' && r.transaksi_id != null) {
      txWithPaket.add(Number(r.transaksi_id));
    }
  }

  const meetingGroups = new Map<string, any[]>();
  const orderedEntries: Array<{ type: 'single'; row: any } | { type: 'group'; key: string }> = [];

  for (const r of rows) {
    const j = String(r?.jenis || '');
    if (j === 'PAKET_RAPAT' || j === 'SURAT_TUGAS' || j === 'BERITA_ACARA' || !MEETING_KINDS.has(j)) {
      orderedEntries.push({ type: 'single', row: r });
      continue;
    }
    if (r.transaksi_id != null && txWithPaket.has(Number(r.transaksi_id))) {
      continue; // PAKET_RAPAT already covers UNDANGAN + DAFTAR_HADIR + NOTULEN for this transaction
    }
    const key =
      r.transaksi_id != null
        ? `tx:${Number(r.transaksi_id)}`
        : `dt:${Number(r.jenjang_id || 1)}|${String(r.tanggal || '')}|${String(r.tempat || '').trim().toLowerCase()}`;
    const existing = meetingGroups.get(key);
    if (existing) {
      existing.push(r);
    } else {
      meetingGroups.set(key, [r]);
      orderedEntries.push({ type: 'group', key });
    }
  }

  for (const ent of orderedEntries) {
    if (ent.type === 'single') {
      out.push(ent.row);
    } else {
      const grp = meetingGroups.get(ent.key) || [];
      if (grp.length === 0) continue;
      if (grp.length === 1) {
        out.push(grp[0]);
      } else {
        const distinctKinds = new Set(grp.map((g) => String(g.jenis || '')));
        if (distinctKinds.size >= 2) {
          const primary = grp.find((g) => g.jenis === 'UNDANGAN') || grp[0];
          out.push({ ...primary, jenis: 'MERGED_RAPAT', _merged_rows: grp });
        } else {
          out.push(...grp);
        }
      }
    }
  }

  return out;
}

export function renderLampiranKegiatanPagesOnPdfDoc(
  db: Database.Database,
  doc: PDFKit.PDFDocument,
  docRow: any,
  addFirstPage = false
) {
  if (docRow?.jenis === 'PAKET_RAPAT') {
    renderPaketRapatPagesOnPdfDoc(db, doc, docRow, addFirstPage);
    return;
  }
  if (docRow?.jenis === 'MERGED_RAPAT' && Array.isArray(docRow?._merged_rows)) {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
    const detail = buildMergedPaketRapatDetail(db, docRow._merged_rows);
    renderPaketRapatDetailPagesOnPdfDoc(db, doc, detail, profil, ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN'], addFirstPage);
    return;
  }
  if (MEETING_KINDS.has(String(docRow?.jenis || ''))) {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(docRow?.jenjang_id || 1)) as any) || {};
    const detail = parsePaketRapatDetail(db, docRow);
    renderPaketRapatDetailPagesOnPdfDoc(db, doc, detail, profil, [docRow.jenis as PaketRapatPageKind], addFirstPage);
    return;
  }
  if (docRow?.jenis === 'SURAT_TUGAS') {
    renderSuratTugasPagesOnPdfDoc(db, doc, docRow, addFirstPage);
    return;
  }
  if (docRow?.jenis === 'BERITA_ACARA') {
    renderBastPagesOnPdfDoc(db, doc, docRow, addFirstPage);
    return;
  }
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(docRow.jenjang_id || 1) as any) || {};
  let peserta: Array<{ nama: string; jabatan: string; keterangan?: string }> = [];
  try {
    peserta = JSON.parse(docRow.peserta_json || '[]');
  } catch {
    peserta = [];
  }

  let refTrxNo = docRow.nomor_transaksi || '';
  if (!refTrxNo && docRow.transaksi_id) {
    const tr = db.prepare('SELECT nomor_transaksi FROM transaksi WHERE id = ?').get(docRow.transaksi_id) as { nomor_transaksi?: string } | undefined;
    refTrxNo = tr?.nomor_transaksi || '';
  }

  if (addFirstPage) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
  }
  const left = 48;
  const width = doc.page.width - 96;

  const titleMap: Record<string, string> = {
    UNDANGAN: 'SURAT UNDANGAN RAPAT / KEGIATAN',
    NOTULEN: 'NOTULEN RAPAT / HASIL PELAKSANAAN KEGIATAN',
    DAFTAR_HADIR: 'DAFTAR HADIR PESERTA KEGIATAN / RAPAT',
    SURAT_TUGAS: 'SURAT TUGAS / PERJALANAN DINAS (SPPD)',
    BERITA_ACARA: 'BERITA ACARA PELAKSANAAN KEGIATAN',
  };
  const subtitleParts = [
    docRow.nomor_dokumen ? `Nomor: ${docRow.nomor_dokumen}` : null,
    `Tanggal: ${fmtTgl(docRow.tanggal)}`,
    refTrxNo ? `Ref. BKU: ${refTrxNo}` : null,
  ].filter(Boolean);

  let y = drawEditorialPage11Header(
    doc,
    profil,
    titleMap[docRow.jenis] || String(docRow.jenis || 'LAMPIRAN KEGIATAN').replace(/_/g, ' '),
    subtitleParts.join(' · ')
  );

  // Framed metadata box
  const metaPairs: Array<[string, string]> = [
    ['Kegiatan / Acara', docRow.judul || '-'],
    ['Hari / Tanggal', fmtTgl(docRow.tanggal)],
    ['Waktu Pelaksanaan', docRow.waktu || '-'],
    ['Tempat Kegiatan', docRow.tempat || profil?.nama_madrasah || '-'],
  ];
  if (refTrxNo) {
    metaPairs.push(['Tautan Transaksi / BKU', refTrxNo]);
  }
  const boxTop = y;
  let boxCurY = y + 8;
  metaPairs.forEach(([k, v]) => {
    doc.font('Helvetica').fontSize(9);
    const vh = Math.max(13, doc.heightOfString(String(v), { width: width - 150 }));
    boxCurY += vh + 4;
  });
  const boxH = boxCurY - boxTop + 4;
  doc.rect(left, boxTop, width, boxH).fillAndStroke('#F8FAFC', '#CBD5E1');
  let my = boxTop + 8;
  metaPairs.forEach(([k, v]) => {
    doc.fillColor('#334155').font('Helvetica-Bold').fontSize(9).text(k, left + 10, my, { width: 126 });
    doc.fillColor('#0F172A').font('Helvetica').text(`: ${v}`, left + 136, my, { width: width - 148 });
    const vh = Math.max(13, doc.heightOfString(String(v), { width: width - 148 }));
    my += vh + 4;
  });
  y = boxTop + boxH + 12;

  if (docRow.agenda_uraian) {
    const narTitle =
      docRow.jenis === 'UNDANGAN'
        ? 'Isi Undangan & Agenda Rapat'
        : docRow.jenis === 'NOTULEN'
          ? 'Risalah Pembahasan & Keputusan Rapat'
          : 'Agenda / Uraian Pelaksanaan';
    doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(9).text(narTitle, left, y);
    y += 13;
    doc.font('Helvetica').fontSize(9.2);
    const textH = doc.heightOfString(docRow.agenda_uraian, { width: width - 18, align: 'justify', lineGap: 3 });
    doc.rect(left, y, width, textH + 14).fillAndStroke('#FFFFFF', '#CBD5E1');
    doc.fillColor('#0F172A').text(docRow.agenda_uraian, left + 9, y + 7, { width: width - 18, align: 'justify', lineGap: 3 });
    y += textH + 26;
  }

  const isDaftarHadir = docRow.jenis === 'DAFTAR_HADIR' || docRow.jenis === 'NOTULEN';
  const lastColHdr = docRow.jenis === 'UNDANGAN' ? 'Status Undangan' : isDaftarHadir ? 'Tanda Tangan' : 'Paraf / Ket.';
  const cols = [28, 176, 132, 90, 90];
  const headers = ['No', 'Nama Lengkap', 'Jabatan / Unsur', 'Keterangan', lastColHdr];
  const drawTblHdr = (yy: number) => {
    doc.rect(left, yy, width, 22).fillAndStroke('#14532D', '#14532D');
    let cx = left;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    headers.forEach((h, i) => {
      doc.text(h, cx + 4, yy + 7, { width: cols[i] - 8, align: i === 0 ? 'center' : 'left' });
      cx += cols[i];
    });
    return yy + 22;
  };
  y = drawTblHdr(y);

  const list = peserta.length > 0 ? peserta : [{ nama: '....................................', jabatan: 'Peserta', keterangan: 'Hadir' }];
  list.forEach((p, idx) => {
    doc.font('Helvetica').fontSize(8.2);
    const hNama = doc.heightOfString(String(p.nama || ''), { width: cols[1] - 8 });
    const hJab = doc.heightOfString(String(p.jabatan || ''), { width: cols[2] - 8 });
    const rowH = Math.max(24, Math.max(hNama, hJab) + 10);
    if (y + rowH > doc.page.height - 120) {
      doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
      y = drawTblHdr(48);
    }
    doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
    doc.fillColor('#0F172A').font('Helvetica').fontSize(8.2);
    const lastVal = docRow.jenis === 'UNDANGAN' ? 'Diundang' : `${idx + 1}. ..............`;
    const vals = [String(idx + 1), p.nama, p.jabatan, p.keterangan || 'Hadir', lastVal];
    let x = left;
    vals.forEach((v, i) => {
      doc.text(v, x + 4, y + 7, { width: cols[i] - 8, align: i === 0 ? 'center' : 'left' });
      x += cols[i];
    });
    y += rowH;
  });

  y += 28;
  if (y + 100 > doc.page.height - 40) {
    doc.addPage({ size: F4_LPJ_PORTRAIT, margin: 48 });
    y = 48;
  }
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9.5).text(`${profil?.kabupaten || 'Lembaga'}, ${fmtTgl(docRow.tanggal)}`, left + width - 210, y, { width: 210, align: 'center' });
  doc.text(`Kepala ${profil?.nama_madrasah || 'Lembaga'}`, left + width - 210, y + 14, { width: 210, align: 'center' });
  doc.font('Helvetica-Bold').text(profil?.nama_kepala || '..............................', left + width - 210, y + 74, { width: 210, align: 'center', underline: true });
}

export async function generateLampiranKegiatanPdf(db: Database.Database, id: number): Promise<Buffer> {
  const docRow = db
    .prepare(
      `SELECT lk.*, t.nomor_transaksi
       FROM lampiran_kegiatan lk
       LEFT JOIN transaksi t ON t.id = lk.transaksi_id
       WHERE lk.id = ?`
    )
    .get(id) as any;
  if (!docRow) throw new Error('Dokumen lampiran kegiatan tidak ditemukan.');
  if (docRow.jenis === 'PAKET_RAPAT') {
    return generatePaketRapatPdf(db, id);
  }
  if (docRow.jenis === 'SURAT_TUGAS') {
    return generateSuratTugasPdf(db, id);
  }
  if (docRow.jenis === 'BERITA_ACARA') {
    return generateBastPdf(db, id);
  }

  const isMeetingSingle = MEETING_KINDS.has(String(docRow.jenis || ''));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_LPJ_PORTRAIT, margin: isMeetingSingle ? 0 : 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    renderLampiranKegiatanPagesOnPdfDoc(db, doc, docRow, false);
    doc.end();
  });
}

function makeSimpleWordTable(headers: string[], rows: string[][], rightCols: number[] = []): Table {
  const bdr = { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' };
  const borders = { top: bdr, bottom: bdr, left: bdr, right: bdr };
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map(
          (h, i) =>
            new TableCell({
              borders,
              shading: { fill: '14532D' },
              children: [
                new Paragraph({
                  alignment: rightCols.includes(i) ? AlignmentType.RIGHT : AlignmentType.CENTER,
                  children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 18, font: 'Times New Roman' })],
                }),
              ],
            })
        ),
      }),
      ...(rows.length > 0
        ? rows.map(
            (r, rIdx) =>
              new TableRow({
                children: r.map(
                  (c, i) =>
                    new TableCell({
                      borders,
                      shading: rIdx % 2 === 1 ? { fill: 'F8FAFC' } : undefined,
                      children: [
                        new Paragraph({
                          alignment: rightCols.includes(i) ? AlignmentType.RIGHT : AlignmentType.LEFT,
                          children: [new TextRun({ text: c, size: 18, font: 'Times New Roman' })],
                        }),
                      ],
                    })
                ),
              })
          )
        : [
            new TableRow({
              children: [
                new TableCell({
                  columnSpan: headers.length,
                  borders,
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: 'Belum ada data.', size: 18, font: 'Times New Roman' })],
                    }),
                  ],
                }),
              ],
            }),
          ]),
    ],
  });
}

export function buildHonorUstadzWordNodes(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Array<Paragraph | Table> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const jKode = (jRow?.kode || '').toUpperCase();
  const isPkbm = jKode === 'PKBM';
  const isSmk = jKode === 'SMK';
  const isFormalMadrasah = jKode === 'MTS' || jKode === 'MA';
  const rows = db.prepare('SELECT * FROM ustadz WHERE aktif = 1 AND jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jenjangId, tahun) as any[];
  const sum = rows.reduce((s, r) => s + Number(r.honor_bulanan || 0), 0);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: isPkbm
            ? `LAMPIRAN DAFTAR PENERIMAAN HONORARIUM TUTOR / PENDIDIK PKBM (TA ${tahun})`
            : isSmk
              ? `LAMPIRAN DAFTAR PENERIMAAN HONORARIUM GURU & TENDIK SEKOLAH (TA ${tahun})`
              : isFormalMadrasah
                ? `LAMPIRAN DAFTAR PENERIMAAN HONORARIUM GURU & TENDIK MADRASAH (TA ${tahun})`
                : `LAMPIRAN DAFTAR PENERIMAAN HONORARIUM USTADZ / GURU DINIYAH (TA ${tahun})`,
          bold: true,
          size: 22,
          font: 'Times New Roman',
          color: '14532D',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [new TextRun({ text: `Periode: ${stage.label} | Jumlah Pendidik Aktif: ${rows.length} Orang | Total/Bulan: ${fmtRp(sum)}`, italics: true, size: 19, font: 'Times New Roman' })],
    }),
    makeSimpleWordTable(
      ['No', isPkbm ? 'Nama Tutor' : (isSmk || isFormalMadrasah) ? 'Nama Guru / Tendik' : 'Nama Ustadz', 'Jabatan', 'Honor Bulanan', 'Tanda Tangan'],
      [
        ...rows.map((r, i) => [String(i + 1), r.nama, r.jabatan, fmtRp(r.honor_bulanan), `${i + 1}. ............`]),
        ['', 'JUMLAH PER BULAN', '', fmtRp(sum), ''],
      ],
      [3]
    ),
  ];
}

export function buildBaKasWordNodes(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Array<Paragraph | Table> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const allRows = db.prepare('SELECT * FROM berita_acara_kas WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC').all(jenjangId, tahun) as any[];
  const rows = stage.tahap === 'TAHUNAN' ? allRows : allRows.filter((r) => stage.matchesDate(r.tanggal));
  if (rows.length === 0) {
    return [
      new Paragraph({
        children: [
          new TextRun({
            text: `Belum ada Berita Acara Pemeriksaan Kas pada periode ${stage.label}.`,
            italics: true,
            size: 20,
            font: 'Times New Roman',
          }),
        ],
      }),
    ];
  }
  const nodes: Array<Paragraph | Table> = [];
  rows.forEach((ba, idx) => {
    nodes.push(
      new Paragraph({
        pageBreakBefore: idx > 0,
        alignment: AlignmentType.CENTER,
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: `BERITA ACARA PEMERIKSAAN KAS (${ba.nomor_ba} · ${ba.periode_bulan})`,
            bold: true,
            size: 22,
            font: 'Times New Roman',
            color: '14532D',
          }),
        ],
      }),
      makeSimpleWordTable(
        ['Uraian Pemeriksaan Kas', 'Jumlah (Rp)'],
        [
          ['1. Saldo Buku Kas Umum (BKU)', fmtRp(ba.saldo_bku)],
          ['2. Saldo Buku Pembantu Kas Tunai', fmtRp(ba.saldo_kas_buku)],
          ['3. Saldo Buku Pembantu Bank', fmtRp(ba.saldo_bank_buku)],
          ['4. Kas Fisik Uang Kertas + Logam', fmtRp(Number(ba.kas_fisik_kertas) + Number(ba.kas_fisik_logam))],
          ['5. Saldo Rekening Koran Bank', fmtRp(ba.saldo_bank_rekening)],
          ['6. Selisih Pembukuan vs Fisik', fmtRp(ba.selisih)],
        ],
        [1]
      ),
      new Paragraph({
        spacing: { before: 100, after: 160 },
        children: [new TextRun({ text: `Catatan: ${ba.catatan || 'Pembukuan sesuai fisik kas dan bank.'}`, size: 19, font: 'Times New Roman' })],
      })
    );
  });
  return nodes;
}

export function buildInventarisWordNodes(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Array<Paragraph | Table> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const allRows = db.prepare('SELECT * FROM inventaris WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal_perolehan ASC, id ASC').all(jenjangId, tahun) as any[];
  const rows = stage.tahap === 'TAHUNAN' ? allRows : allRows.filter((r) => stage.matchesDate(r.tanggal_perolehan));
  const total = rows.reduce((s, r) => s + Number(r.total_nilai || 0), 0);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [new TextRun({ text: `KARTU INVENTARIS BARANG / ASET (KIB TA ${tahun})`, bold: true, size: 22, font: 'Times New Roman', color: '14532D' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [new TextRun({ text: `Periode: ${stage.label} | Jumlah Item: ${rows.length} | Total Nilai Aset: ${fmtRp(total)}`, italics: true, size: 19, font: 'Times New Roman' })],
    }),
    makeSimpleWordTable(
      ['No', 'Kode', 'Nama Barang', 'Kategori', 'Qty', 'Harga', 'Total', 'Kondisi'],
      [
        ...rows.map((r, i) => [
          String(i + 1),
          r.kode_barang,
          r.nama_barang,
          r.kategori,
          `${r.jumlah} ${r.satuan}`,
          fmtRp(r.harga_satuan),
          fmtRp(r.total_nilai),
          r.kondisi,
        ]),
        ['', '', 'TOTAL NILAI ASET', '', '', '', fmtRp(total), ''],
      ],
      [4, 5, 6]
    ),
  ];
}

export function buildLampiranKegiatanSingleWordNodes(r: any, db?: Database.Database): Array<Paragraph | Table> {
  if (db && r?.jenis === 'PAKET_RAPAT') {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(r?.jenjang_id || 1)) as any) || {};
    return buildPaketRapatWordNodes(parsePaketRapatDetail(db, r), profil);
  }
  if (db && r?.jenis === 'MERGED_RAPAT' && Array.isArray(r?._merged_rows)) {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(r?.jenjang_id || 1)) as any) || {};
    return buildPaketRapatDetailWordNodes(buildMergedPaketRapatDetail(db, r._merged_rows), profil, ['UNDANGAN', 'DAFTAR_HADIR', 'NOTULEN']);
  }
  if (db && MEETING_KINDS.has(String(r?.jenis || ''))) {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(r?.jenjang_id || 1)) as any) || {};
    return buildPaketRapatDetailWordNodes(parsePaketRapatDetail(db, r), profil, [r.jenis as PaketRapatPageKind]);
  }
  if (db && r?.jenis === 'SURAT_TUGAS') {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(r?.jenjang_id || 1)) as any) || {};
    return buildSuratTugasWordNodes(parseSuratTugasDetail(db, r), profil);
  }
  if (db && r?.jenis === 'BERITA_ACARA') {
    const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(Number(r?.jenjang_id || 1)) as any) || {};
    return buildBastWordNodes(parseBastDetail(db, r), profil);
  }
  let peserta: Array<{ nama: string; jabatan: string; keterangan?: string }> = [];
  try {
    peserta = JSON.parse(r.peserta_json || '[]');
  } catch {
    peserta = [];
  }
  const titleMap: Record<string, string> = {
    UNDANGAN: 'SURAT UNDANGAN RAPAT / KEGIATAN',
    NOTULEN: 'NOTULEN RAPAT / HASIL KEGIATAN',
    DAFTAR_HADIR: 'DAFTAR HADIR KEGIATAN / RAPAT',
    SURAT_TUGAS: 'SURAT TUGAS / SPPD',
    BERITA_ACARA: 'BERITA ACARA KEGIATAN',
  };
  const label = titleMap[r.jenis] || String(r.jenis || '').replace(/_/g, ' ');
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 80 },
      children: [new TextRun({ text: `${label}: ${r.judul}`, bold: true, size: 21, font: 'Times New Roman', color: '14532D' })],
    }),
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: `Nomor: ${r.nomor_dokumen || '-'} | Tanggal: ${fmtTgl(r.tanggal)}${r.waktu ? ` | Waktu: ${r.waktu}` : ''} | Tempat: ${r.tempat || '-'}${r.nomor_transaksi ? ` | Ref. BKU: ${r.nomor_transaksi}` : ''}\n${r.agenda_uraian || ''}`,
          size: 18,
          font: 'Times New Roman',
        }),
      ],
    }),
    makeSimpleWordTable(
      ['No', 'Nama Lengkap', 'Jabatan / Unsur', 'Keterangan', r.jenis === 'UNDANGAN' ? 'Status' : 'Paraf'],
      peserta.map((p, i) => [
        String(i + 1),
        p.nama,
        p.jabatan,
        p.keterangan || 'Hadir',
        r.jenis === 'UNDANGAN' ? 'Diundang' : `${i + 1}. ......`,
      ])
    ),
  ];
}

export function buildLampiranKegiatanWordNodes(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Array<Paragraph | Table> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const allRows = db
    .prepare(
      `SELECT lk.*, t.nomor_transaksi
       FROM lampiran_kegiatan lk
       LEFT JOIN transaksi t ON t.id = lk.transaksi_id
       WHERE lk.jenjang_id = ? AND lk.tahun = ?
       ORDER BY lk.tanggal ASC, lk.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const rows = stage.tahap === 'TAHUNAN' ? allRows : allRows.filter((r) => stage.matchesDate(r.tanggal));
  if (rows.length === 0) {
    return [
      new Paragraph({
        children: [
          new TextRun({
            text: `Belum ada lampiran kegiatan (Undangan / Notulen / Daftar Hadir / Surat Tugas / Berita Acara) pada periode ${stage.label}.`,
            italics: true,
            size: 20,
            font: 'Times New Roman',
          }),
        ],
      }),
    ];
  }
  const groupedRows = groupLampiranRowsForExport(rows);
  const nodes: Array<Paragraph | Table> = [];
  groupedRows.forEach((r, idx) => {
    if (idx > 0) {
      nodes.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    }
    nodes.push(...buildLampiranKegiatanSingleWordNodes(r, db));
  });
  return nodes;
}


