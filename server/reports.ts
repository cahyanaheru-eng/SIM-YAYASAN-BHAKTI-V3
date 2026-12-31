import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  convertMillimetersToTwip,
} from 'docx';
import { PDFDocument as PdfLibDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { STORAGE_DIR } from './db.ts';
import { formatBkuUraian } from './bkuUraianFormat.ts';
import { drawUploadedKopPdf } from './kopHelper.ts';
import {
  F4_LPJ_PORTRAIT,
  buildLpjMasterData,
  buildLpjWordSections,
  renderLpjMasterPagesOnPdfDoc,
} from './lpjTemplate.ts';
import {
  EDITABLE_SECTION_META,
  buildBaKasWordNodes,
  buildHonorUstadzWordNodes,
  buildInventarisWordNodes,
  buildLampiranKegiatanSingleWordNodes,
  buildLampiranKegiatanWordNodes,
  buildTandaTerimaHonorForTrxWordNodes,
  getCustomDraftMap,
  groupLampiranRowsForExport,
  renderBaKasPagesOnPdfDoc,
  renderDraftBlocksOnPdfDoc,
  renderDraftBlocksToWordNodes,
  renderHonorUstadzPagesOnPdfDoc,
  renderInventarisPagesOnPdfDoc,
  renderLampiranKegiatanPagesOnPdfDoc,
  renderTandaTerimaHonorForTrxOnPdfDoc,
} from './lpjDrafts.ts';
import { buildArkasWordNodes, renderArkasSectionOnPdfDoc } from './arkas2026.ts';
import {
  buildSkLembagaWordNodes,
  buildSkUstadzWordNodes,
  getAllSkLembaga,
  getAllSkUstadz,
  renderSkLembagaOnPdfDoc,
  renderSkUstadzOnPdfDoc,
} from './skUstadz.ts';
import {
  evaluateTransaksiSpjRules,
  getLampiranForTransaksi,
  isHonorTransaction,
  matchSkUstadzForRecipients,
  resolveHonorRecipientsForTrx,
} from './spjRules.ts';
import {
  getTahapInfo,
  isMadinUlaOrWustha,
  matchesPencairanStage,
  normalizeReportTahap,
  shouldZeroPriorStage,
  type ReportStageInfo,
  type ReportTahap,
} from './reportStage.ts';

export function mapStageKasBankRows(
  allRows: any[],
  stage: ReportStageInfo,
  mode: 'TAHUNAN' | 'BULANAN' | 'HARIAN' = 'TAHUNAN',
  bulan = '',
  tanggal = '',
  isolateStage2 = false
): any[] {
  const stage2StartIso = `${stage.tahun}-07-01`;

  if (mode === 'HARIAN' && /^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    const matched = allRows.filter((r) => String(r.tanggal) === tanggal);
    if (isolateStage2 && tanggal >= stage2StartIso) {
      let runningSaldo = allRows
        .filter((r) => String(r.tanggal) >= stage2StartIso && String(r.tanggal) < tanggal)
        .reduce((s, r) => s + Number(r.penerimaan || 0) - Number(r.pengeluaran || 0), 0);
      return matched.map((r) => {
        runningSaldo += Number(r.penerimaan || 0) - Number(r.pengeluaran || 0);
        return { ...r, saldo: runningSaldo };
      });
    }
    return matched;
  }
  if (mode === 'BULANAN' && /^\d{4}-\d{2}$/.test(bulan)) {
    const matched = allRows.filter((r) => String(r.tanggal).startsWith(bulan));
    const startIso = `${bulan}-01`;
    if (isolateStage2 && startIso >= stage2StartIso) {
      let runningSaldo = allRows
        .filter((r) => String(r.tanggal) >= stage2StartIso && String(r.tanggal) < startIso)
        .reduce((s, r) => s + Number(r.penerimaan || 0) - Number(r.pengeluaran || 0), 0);
      return matched.map((r) => {
        runningSaldo += Number(r.penerimaan || 0) - Number(r.pengeluaran || 0);
        return { ...r, saldo: runningSaldo };
      });
    }
    return matched;
  }
  if (stage.tahap === 'TAHUNAN') {
    return allRows;
  }
  const priorRows =
    stage.tahap === 'TAHAP_2' && !isolateStage2
      ? allRows.filter((r) => String(r.tanggal) < stage.startIso)
      : [];
  const saldoLalu = priorRows.reduce(
    (s, r) => s + Number(r.penerimaan || 0) - Number(r.pengeluaran || 0),
    0
  );
  let runningSaldo = saldoLalu;
  const periodMapped = allRows
    .filter((r) => stage.matchesDate(r.tanggal))
    .map((r) => {
      runningSaldo += Number(r.penerimaan || 0) - Number(r.pengeluaran || 0);
      return { ...r, saldo: runningSaldo };
    });

  if (stage.tahap === 'TAHAP_2' && !isolateStage2) {
    return [
      {
        id: 0,
        tanggal: stage.startIso,
        nomor_bukti: '-',
        uraian: stage.openingLabel,
        penerimaan: saldoLalu >= 0 ? saldoLalu : 0,
        pengeluaran: saldoLalu < 0 ? Math.abs(saldoLalu) : 0,
        saldo: saldoLalu,
      },
      ...periodMapped,
    ];
  }
  return periodMapped;
}

export function mapStagePajakRows(
  pajakRows: any[],
  stage: ReportStageInfo,
  mode: 'TAHUNAN' | 'BULANAN' | 'HARIAN' = 'TAHUNAN',
  bulan = '',
  tanggal = '',
  isolateStage2 = false
): { mappedLedger: any[]; filteredRaw: any[] } {
  const stage2StartIso = `${stage.tahun}-07-01`;
  let filteredRaw = pajakRows;
  let priorSaldo = 0;

  if (mode === 'HARIAN' && /^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    if (isolateStage2 && tanggal >= stage2StartIso) {
      priorSaldo = pajakRows
        .filter((p) => String(p.tanggal) >= stage2StartIso && String(p.tanggal) < tanggal)
        .reduce((s, p) => {
          const setor = p.status_pembayaran === 'SUDAH_SETOR' ? Number(p.jumlah_pajak || 0) : 0;
          return s + Number(p.jumlah_pajak || 0) - setor;
        }, 0);
    }
    filteredRaw = pajakRows.filter((p) => String(p.tanggal) === tanggal);
  } else if (mode === 'BULANAN' && /^\d{4}-\d{2}$/.test(bulan)) {
    const startIso = `${bulan}-01`;
    if (isolateStage2 && startIso >= stage2StartIso) {
      priorSaldo = pajakRows
        .filter((p) => String(p.tanggal) >= stage2StartIso && String(p.tanggal) < startIso)
        .reduce((s, p) => {
          const setor = p.status_pembayaran === 'SUDAH_SETOR' ? Number(p.jumlah_pajak || 0) : 0;
          return s + Number(p.jumlah_pajak || 0) - setor;
        }, 0);
    }
    filteredRaw = pajakRows.filter((p) => String(p.tanggal).startsWith(bulan));
  } else if (stage.tahap !== 'TAHUNAN') {
    if (stage.tahap === 'TAHAP_2' && !isolateStage2) {
      priorSaldo = pajakRows
        .filter((p) => String(p.tanggal) < stage.startIso)
        .reduce((s, p) => {
          const setor = p.status_pembayaran === 'SUDAH_SETOR' ? Number(p.jumlah_pajak || 0) : 0;
          return s + Number(p.jumlah_pajak || 0) - setor;
        }, 0);
    }
    filteredRaw = pajakRows.filter((p) => stage.matchesDate(p.tanggal));
  }

  let running = priorSaldo;
  const mappedPeriod = filteredRaw.map((p) => {
    const pungut = Number(p.jumlah_pajak || 0);
    const setor = p.status_pembayaran === 'SUDAH_SETOR' ? pungut : 0;
    running += pungut - setor;
    return {
      id: p.id,
      tanggal: p.tanggal,
      nomor_bukti: p.nomor_bukti_setor || p.nomor_transaksi,
      uraian: `${p.jenis_pajak} (${p.tarif}%) - ${p.uraian}`,
      penerimaan: pungut,
      pengeluaran: setor,
      saldo: running,
      status_pembayaran: p.status_pembayaran,
    };
  });

  if (mode === 'TAHUNAN' && stage.tahap === 'TAHAP_2' && !isolateStage2 && priorSaldo !== 0) {
    return {
      filteredRaw,
      mappedLedger: [
        {
          id: 0,
          tanggal: stage.startIso,
          nomor_bukti: '-',
          uraian: stage.openingLabel,
          penerimaan: priorSaldo >= 0 ? priorSaldo : 0,
          pengeluaran: priorSaldo < 0 ? Math.abs(priorSaldo) : 0,
          saldo: priorSaldo,
          status_pembayaran: '-',
        },
        ...mappedPeriod,
      ],
    };
  }

  return { filteredRaw, mappedLedger: mappedPeriod };
}

function isPkbmProfil(profil: any): boolean {
  return String(profil?.nama_madrasah || '').toUpperCase().includes('PKBM');
}

function isSmkProfil(profil: any): boolean {
  return String(profil?.nama_madrasah || '').toUpperCase().includes('SMK');
}

function isPonpesProfil(profil: any): boolean {
  return String(profil?.nama_madrasah || '').toUpperCase().includes('PONDOK PESANTREN') ||
    String(profil?.nama_madrasah || '').toUpperCase().includes('PONPES');
}

function getKepalaLabel(profil: any, kode?: string): string {
  const k = (kode || '').toUpperCase();
  if (k === 'PKBM' || isPkbmProfil(profil)) return 'Kepala PKBM';
  if (k === 'SMK' || isSmkProfil(profil)) return 'Kepala Sekolah';
  if (k === 'PONPES' || isPonpesProfil(profil)) return 'Pimpinan Pondok Pesantren';
  return 'Kepala Madrasah';
}

const F4_PORTRAIT: [number, number] = F4_LPJ_PORTRAIT;
const F4_LANDSCAPE: [number, number] = [935.52, 612.12];

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export function fmtRp(n: number | null | undefined): string {
  const v = Math.round(Number(n || 0));
  const abs = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return v < 0 ? `-Rp${abs}` : `Rp${abs}`;
}

export function fmtRpKwitansi(n: number | null | undefined): string {
  const v = Math.round(Math.abs(Number(n || 0)));
  const abs = v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp. ${abs}.-`;
}

export function fmtTgl(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return String(iso);
}

export function fmtTglSlash(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(iso);
}

export function fmtAcc(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (Math.abs(v) < 0.005) return '-';
  const abs = Math.abs(v).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${abs})` : abs;
}

export interface BkuSideRow {
  tanggal: string;
  uraian: string;
  no_bukti: string;
  jumlah: number;
}

export interface BkuSheetData {
  profil: any;
  mode: 'TAHUNAN' | 'BULANAN' | 'HARIAN';
  tahap?: ReportTahap;
  periodeLabel: string;
  closingDateIso: string;
  saldoLalu: number;
  penerimaanRows: BkuSideRow[];
  pengeluaranRows: BkuSideRow[];
  jumlahPenerimaan: number;
  jumlahPengeluaran: number;
  saldoAkhir: number;
  jumlahPenutupan: number;
  catatanPemeriksaan: string[];
}

export function buildBkuSheetData(
  db: Database.Database,
  mode: 'TAHUNAN' | 'BULANAN' | 'HARIAN' = 'TAHUNAN',
  bulan = '',
  tanggal = '',
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): BkuSheetData {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
  const stage2StartIso = `${tahun}-07-01`;
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const allRows = db
    .prepare(
      `SELECT bk.*, t.jenis_transaksi, t.nama_penerima, t.uraian as trx_uraian
       FROM buku_kas bk
       LEFT JOIN transaksi t ON t.id = bk.transaksi_id
       WHERE bk.jenis_buku = 'BKU' AND bk.jenjang_id = ? AND bk.tahun = ?
       ORDER BY bk.tanggal ASC, bk.id ASC`
    )
    .all(jenjangId, tahun) as any[];

  const detailItemsByTrx = new Map<number, string[]>();
  const detailRows = db
    .prepare(
      `SELECT dt.transaksi_id, dt.nama_barang
       FROM detail_transaksi dt
       JOIN transaksi t ON t.id = dt.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY dt.id ASC`
    )
    .all(jenjangId, tahun) as Array<{ transaksi_id: number; nama_barang: string }>;
  for (const dr of detailRows) {
    const list = detailItemsByTrx.get(dr.transaksi_id) || [];
    if (dr.nama_barang) list.push(dr.nama_barang);
    detailItemsByTrx.set(dr.transaksi_id, list);
  }

  let priorRows: any[] = [];
  let periodRows: any[] = [];
  let periodeLabel = stage.tahap === 'TAHUNAN' ? `Januari - Desember ${tahun} (Tahunan)` : stage.label;
  let openingDate = stage.openingDate;
  let openingLabel = stage.openingLabel;
  let closingDateIso = stage.closingDateIso;
  let omitOpeningRow = false;

  if (mode === 'BULANAN' && /^\d{4}-\d{2}$/.test(bulan)) {
    const [yrStr, moStr] = bulan.split('-');
    const yr = parseInt(yrStr, 10);
    const mo = parseInt(moStr, 10);
    const startIso = `${bulan}-01`;
    const lastDay = new Date(yr, mo, 0).getDate();
    closingDateIso = `${bulan}-${String(lastDay).padStart(2, '0')}`;
    periodeLabel = `${BULAN_ID[mo - 1] || moStr} ${yrStr}`;
    openingDate = `01/${moStr}/${yrStr}`;
    openingLabel = 'Saldo Bulan lalu';
    if (tahap1Closed && startIso >= stage2StartIso) {
      priorRows = allRows.filter((r) => String(r.tanggal) >= stage2StartIso && String(r.tanggal) < startIso);
      if (startIso === stage2StartIso) {
        omitOpeningRow = true;
      }
    } else {
      priorRows = allRows.filter((r) => String(r.tanggal) < startIso);
    }
    periodRows = allRows.filter((r) => String(r.tanggal).startsWith(bulan));
  } else if (mode === 'HARIAN' && /^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    periodeLabel = fmtTglPanjang(tanggal);
    openingDate = fmtTglSlash(tanggal);
    openingLabel = 'Saldo Sebelumnya';
    closingDateIso = tanggal;
    if (tahap1Closed && tanggal >= stage2StartIso) {
      priorRows = allRows.filter((r) => String(r.tanggal) >= stage2StartIso && String(r.tanggal) < tanggal);
      if (tanggal === stage2StartIso) {
        omitOpeningRow = true;
      }
    } else {
      priorRows = allRows.filter((r) => String(r.tanggal) < tanggal);
    }
    periodRows = allRows.filter((r) => String(r.tanggal) === tanggal);
  } else if (stage.tahap !== 'TAHUNAN') {
    if (stage.tahap === 'TAHAP_2' && tahap1Closed) {
      priorRows = [];
      omitOpeningRow = true;
    } else {
      priorRows = stage.tahap === 'TAHAP_2' ? allRows.filter((r) => String(r.tanggal) < stage.startIso) : [];
    }
    periodRows = allRows.filter((r) => stage.matchesDate(r.tanggal));
    if (periodRows.length > 0) {
      closingDateIso = String(periodRows[periodRows.length - 1].tanggal);
    }
  } else {
    periodRows = allRows;
    if (allRows.length > 0) {
      closingDateIso = String(allRows[allRows.length - 1].tanggal);
    }
  }

  const saldoLalu = priorRows.reduce((s, r) => s + Number(r.penerimaan || 0) - Number(r.pengeluaran || 0), 0);

  const penerimaanRows: BkuSideRow[] = omitOpeningRow
    ? []
    : [{ tanggal: openingDate, uraian: openingLabel, no_bukti: '-', jumlah: saldoLalu }];
  const pengeluaranRows: BkuSideRow[] = [];

  for (const r of periodRows) {
    const masuk = Number(r.penerimaan || 0);
    const keluar = Number(r.pengeluaran || 0);
    if (masuk > 0) {
      penerimaanRows.push({
        tanggal: fmtTglSlash(r.tanggal),
        uraian: r.uraian || '-',
        no_bukti: r.nomor_bukti || '-',
        jumlah: masuk,
      });
    }
    if (keluar > 0) {
      const formattedKeluarUraian =
        r.transaksi_id && r.jenis_transaksi === 'PENGELUARAN'
          ? formatBkuUraian({
              itemNames: detailItemsByTrx.get(Number(r.transaksi_id)),
              fallbackUraian: r.trx_uraian || r.uraian,
              namaRekanan: r.nama_penerima,
              tanggal: r.tanggal,
            })
          : r.uraian || '-';
      pengeluaranRows.push({
        tanggal: fmtTglSlash(r.tanggal),
        uraian: formattedKeluarUraian,
        no_bukti: r.nomor_bukti || '-',
        jumlah: keluar,
      });
    }
  }

  const totalMasukPeriod = periodRows.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
  const jumlahPenerimaan = saldoLalu + totalMasukPeriod;
  const jumlahPengeluaran = periodRows.reduce((s, r) => s + Number(r.pengeluaran || 0), 0);
  const saldoAkhir = jumlahPenerimaan - jumlahPengeluaran;
  const jumlahPenutupan = saldoAkhir < 0 && jumlahPenerimaan === 0 ? saldoAkhir : jumlahPenerimaan;

  // Build CATATAN PEMERIKSAAN DATA from live DB state
  let trxPeriod = db
    .prepare("SELECT * FROM transaksi WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC")
    .all(jenjangId, tahun) as any[];
  if (mode === 'BULANAN' && /^\d{4}-\d{2}$/.test(bulan)) {
    trxPeriod = trxPeriod.filter((t) => String(t.tanggal).startsWith(bulan));
  } else if (mode === 'HARIAN' && /^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    trxPeriod = trxPeriod.filter((t) => String(t.tanggal) === tanggal);
  } else if (stage.tahap !== 'TAHUNAN') {
    trxPeriod = trxPeriod.filter((t) => stage.matchesDate(t.tanggal));
  }
  const missingProofCount = trxPeriod.filter((t) => {
    const cnt = (db.prepare('SELECT COUNT(*) as c FROM dokumen_pendukung WHERE transaksi_id = ?').get(t.id) as { c: number }).c;
    return cnt === 0;
  }).length;
  const unapprovedCount = trxPeriod.filter((t) => t.status_persetujuan !== 'DISETUJUI').length;

  const catatanPemeriksaan: string[] = [];
  if (jumlahPenerimaan === 0) {
    catatanPemeriksaan.push(
      `1. Nominal penerimaan / saldo awal periode ${periodeLabel} belum tercatat (nihil); kolom jumlah penerimaan bernilai 0.`
    );
  } else {
    catatanPemeriksaan.push(
      omitOpeningRow
        ? `1. Total penerimaan dana periode ${periodeLabel} (khusus dana & transaksi Tahap II) tercatat sebesar ${fmtRp(jumlahPenerimaan)}.`
        : `1. Total penerimaan beserta saldo awal periode ${periodeLabel} tercatat sebesar ${fmtRp(jumlahPenerimaan)}.`
    );
  }

  if (missingProofCount > 0 || unapprovedCount > 0) {
    catatanPemeriksaan.push(
      `2. Pemeriksaan transaksi periode ini: ${missingProofCount} transaksi belum mengunggah bukti dokumen asli dan ${unapprovedCount} transaksi masih menunggu persetujuan.`
    );
  } else if (trxPeriod.length > 0) {
    catatanPemeriksaan.push(
      `2. Seluruh ${trxPeriod.length} transaksi pada periode ${periodeLabel} telah memiliki tanggal, nomor bukti, lampiran dokumen, dan status persetujuan lengkap.`
    );
  } else {
    catatanPemeriksaan.push(`2. Belum ada transaksi pengeluaran atau penerimaan yang dicatat pada periode ${periodeLabel}.`);
  }

  const mutasiContraTotal = periodRows
    .filter((r) => !r.transaksi_id && !r.pencairan_id && Number(r.penerimaan || 0) > 0)
    .reduce((s, r) => s + Number(r.penerimaan || 0), 0);

  if (saldoAkhir < 0) {
    catatanPemeriksaan.push(
      `3. Jumlah pengeluaran sesuai rincian adalah ${fmtRp(jumlahPengeluaran)}. Saldo akhir bernilai ${fmtRp(saldoAkhir)} karena penerimaan belum mencukupi.${
        mutasiContraTotal > 0
          ? ` (Termasuk pemindahbukuan internal Kas/Bank sebesar ${fmtRp(mutasiContraTotal)} yang tercatat seimbang di sisi masuk & keluar.)`
          : ''
      }`
    );
  } else {
    catatanPemeriksaan.push(
      `3. Jumlah pengeluaran sesuai rincian adalah ${fmtRp(jumlahPengeluaran)} dengan saldo akhir kas sebesar ${fmtRp(saldoAkhir)}.${
        mutasiContraTotal > 0
          ? ` (Termasuk pemindahbukuan internal Kas/Bank sebesar ${fmtRp(mutasiContraTotal)} yang tercatat seimbang di sisi masuk & keluar agar tidak menggandakan saldo.)`
          : ''
      }`
    );
  }

  return {
    profil,
    mode,
    tahap: stage.tahap,
    periodeLabel,
    closingDateIso,
    saldoLalu,
    penerimaanRows,
    pengeluaranRows,
    jumlahPenerimaan,
    jumlahPengeluaran,
    saldoAkhir,
    jumlahPenutupan,
    catatanPemeriksaan,
  };
}

export function fmtTglPanjang(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  const d = parseInt(m[3], 10);
  const b = BULAN_ID[parseInt(m[2], 10) - 1] || m[2];
  return `${d} ${b} ${m[1]}`;
}

function getPaperSize(ukuran: string): [number, number] {
  if (ukuran === 'THERMAL_58') return [164.41, 650]; // 58mm
  if (ukuran === 'THERMAL_80') return [226.77, 700]; // 80mm
  return F4_PORTRAIT; // Seluruh dokumen lembaran wajib F4 (215mm x 330mm)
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
  return path.extname(filePath).toLowerCase() === '.png' ? 'png' : 'jpg';
}

function getImageDimensions(buf: Buffer, ext: string): { width: number; height: number } | null {
  try {
    if (ext === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        if (marker === 0xd8 || marker === 0xd9) {
          i += 2;
          continue;
        }
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    // ignore parse error
  }
  return null;
}

function drawKopMadrasah(doc: PDFKit.PDFDocument, profil: any, yStart = 36, monochrome = false) {
  const pageWidth = doc.page.width;
  const left = 42;
  const right = pageWidth - 42;
  const uploadedY = drawUploadedKopPdf(doc, profil?.kop_surat_path, left, right, yStart, 88);
  if (uploadedY !== null) {
    return uploadedY;
  }
  const logoFile = resolveLocalFile(profil?.logo_path);
  const accentColor = monochrome ? '#0F172A' : '#14532D';

  if (logoFile && isImageFile(logoFile)) {
    try {
      doc.image(logoFile, left, yStart, { fit: [54, 54] });
    } catch {
      // ignore invalid image
    }
  }

  const textLeft = logoFile ? left + 64 : left;
  const textWidth = right - textLeft;

  doc
    .fillColor(accentColor)
    .font('Helvetica-Bold')
    .fontSize(13)
    .text((profil?.nama_madrasah || 'MADRASAH DINIYAH MIFTAHUL ULUM').toUpperCase(), textLeft, yStart + 2, {
      width: textWidth,
      align: 'center',
    });

  const lokasiParts = [
    profil?.alamat,
    profil?.desa ? `Desa ${profil.desa}` : '',
    profil?.kecamatan ? `Kec. ${profil.kecamatan}` : '',
    profil?.kabupaten ? `Kab. ${profil.kabupaten}` : '',
    profil?.provinsi,
  ].filter(Boolean);

  doc
    .fillColor('#334155')
    .font('Helvetica')
    .fontSize(8.5)
    .text(
      lokasiParts.length
        ? lokasiParts.join(', ')
        : isPkbmProfil(profil)
          ? 'Alamat belum diatur pada menu Profil PKBM'
          : isSmkProfil(profil)
            ? 'Alamat belum diatur pada menu Profil Sekolah'
            : 'Alamat belum diatur pada menu Profil Madrasah',
      textLeft,
      yStart + 20,
      {
        width: textWidth,
        align: 'center',
      }
    );

  if (profil?.nomor_identitas) {
    doc
      .fontSize(8.5)
      .text(`NSM / NPSN / Nomor Statistik: ${profil.nomor_identitas}`, textLeft, yStart + 33, {
        width: textWidth,
        align: 'center',
      });
  }

  const lineY = yStart + 58;
  doc.moveTo(left, lineY).lineTo(right, lineY).lineWidth(2).strokeColor(accentColor).stroke();
  doc.moveTo(left, lineY + 3).lineTo(right, lineY + 3).lineWidth(0.75).strokeColor(accentColor).stroke();
  return lineY + 14;
}

function drawSignatures(
  doc: PDFKit.PDFDocument,
  profil: any,
  tanggalIso: string,
  yPos: number,
  extraRightRole?: { label: string; name: string }
) {
  const left = 42;
  const right = doc.page.width - 42;
  const usable = right - left;
  const colW = usable / 3;
  const kota = profil?.kabupaten || profil?.kecamatan || 'Madrasah';
  const stempelFile = resolveLocalFile(profil?.stempel_path);

  if (yPos > doc.page.height - 150) {
    doc.addPage();
    yPos = 50;
  }

  const isPkbm = isPkbmProfil(profil);
  const isSmk = isSmkProfil(profil);
  const kepalaLabel = getKepalaLabel(profil);
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9);

  // Col 1: Mengetahui Kepala Lembaga
  doc.text('Mengetahui,', left, yPos, { width: colW, align: 'center' });
  doc.text(`${kepalaLabel},`, left, yPos + 12, { width: colW, align: 'center' });

  if (stempelFile && isImageFile(stempelFile)) {
    try {
      doc.image(stempelFile, left + colW / 2 - 42, yPos + 24, { fit: [60, 60] });
    } catch {
      // ignore
    }
  } else {
    doc
      .fontSize(7)
      .fillColor('#94A3B8')
      .text('[ Ruang Stempel ]', left, yPos + 45, { width: colW, align: 'center' });
  }

  doc
    .fillColor('#0F172A')
    .font('Helvetica-Bold')
    .fontSize(9)
    .text(profil?.nama_kepala || '( .............................. )', left, yPos + 76, {
      width: colW,
      align: 'center',
    });

  // Col 2: Bendahara
  doc.font('Helvetica').fontSize(9).text('Lunas Dibayar,', left + colW, yPos, { width: colW, align: 'center' });
  doc.text((isPkbm || isSmk) ? 'Bendahara BOSP,' : 'Bendahara BOS,', left + colW, yPos + 12, { width: colW, align: 'center' });
  doc
    .font('Helvetica-Bold')
    .text(profil?.nama_bendahara || '( .............................. )', left + colW, yPos + 76, {
      width: colW,
      align: 'center',
    });

  // Col 3: Penerima / Komite
  const rLabel = extraRightRole?.label || 'Yang Menerima,';
  const rName = extraRightRole?.name || '( .............................. )';
  doc
    .font('Helvetica')
    .text(`${kota}, ${fmtTglPanjang(tanggalIso)}`, left + colW * 2, yPos, { width: colW, align: 'center' });
  doc.text(rLabel, left + colW * 2, yPos + 12, { width: colW, align: 'center' });
  doc.font('Helvetica-Bold').text(rName, left + colW * 2, yPos + 76, { width: colW, align: 'center' });

  return yPos + 96;
}

function drawSlantedBlueStripeBox(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  skew = 7
) {
  doc.save();
  doc
    .moveTo(x + skew, y)
    .lineTo(x + w + skew, y)
    .lineTo(x + w, y + h)
    .lineTo(x, y + h)
    .closePath();
  doc.clip();
  doc.lineWidth(0.75).strokeColor('#2563EB');
  for (let ly = y + 1.5; ly <= y + h - 0.5; ly += 2.3) {
    doc.moveTo(x - 2, ly).lineTo(x + w + skew + 2, ly).stroke();
  }
  doc.restore();
  doc
    .lineWidth(0.8)
    .strokeColor('#2563EB')
    .moveTo(x + skew, y)
    .lineTo(x + w + skew, y)
    .moveTo(x, y + h)
    .lineTo(x + w, y + h)
    .stroke();
}

function renderKwitansiOnPdfDoc(
  doc: PDFKit.PDFDocument,
  row: any,
  profil: any,
  margin = 34,
  startY = 30
): number {
  const outerW = doc.page.width - margin * 2;
  const innerMargin = 7;
  const boxX = margin + innerMargin;
  const boxW = outerW - innerMargin * 2;

  const lblX = boxX + 12;
  const colX = boxX + 126;
  const valX = boxX + 136;
  const valW = boxW - 156;

  // Hitung tinggi uraian agar box body muat rapi
  const rawUraian = String(row.untuk_pembayaran || '');
  const hasNota = Number(row.has_nota || 0) > 0;
  const showNotaLine = hasNota && !rawUraian.toLowerCase().includes('nota');

  doc.font('Helvetica').fontSize(9.5);
  const uraianH = Math.max(16, doc.heightOfString(rawUraian, { width: valW - 6, lineGap: 3 }));
  const row3H = uraianH + (showNotaLine ? 22 : 12);

  doc.font('Helvetica-Oblique').fontSize(9.5);
  const terbilangH = Math.max(19, doc.heightOfString(`: ${row.jumlah_terbilang}`, { width: valW - 16 }) + 6);

  const hdrBoxH = 44;
  const gapBoxes = 6;
  const bodyBoxH = 14 + 26 + (terbilangH + 10) + row3H + 34 + 92;
  const outerH = innerMargin * 2 + hdrBoxH + gapBoxes + bodyBoxH;

  // 1. Bingkai luar garis putus-titik (- . - .) TANPA KOP LEMBAGA
  doc
    .save()
    .rect(margin, startY, outerW, outerH)
    .lineWidth(0.9)
    .strokeColor('#1E293B')
    .dash(6, { space: 2.5 })
    .stroke()
    .undash()
    .restore();

  // 2. Header Box: KWITANSI + No. + Kode :
  const hdrY = startY + innerMargin;
  doc.rect(boxX, hdrY, boxW, hdrBoxH).lineWidth(0.85).strokeColor('#1E293B').stroke();

  doc
    .fillColor('#0F172A')
    .font('Times-Bold')
    .fontSize(22)
    .text('KWITANSI', boxX, hdrY + 11, { width: boxW, align: 'center', characterSpacing: 1.5 });

  const rightMetaX = boxX + boxW - 145;
  doc
    .fillColor('#0F172A')
    .font('Times-Italic')
    .fontSize(10)
    .text(`No. ${row.nomor_kwitansi || '-'}`, rightMetaX, hdrY + 8, { width: 135 })
    .text(`Kode : ${row.kode_rekening || ''}`, rightMetaX, hdrY + 23, { width: 135 });

  // 3. Body Box
  const bodyY = hdrY + hdrBoxH + gapBoxes;
  doc.rect(boxX, bodyY, boxW, bodyBoxH).lineWidth(0.85).strokeColor('#1E293B').stroke();

  let y = bodyY + 14;

  // Row 1: Telah diterima dari
  doc.fillColor('#0F172A').font('Helvetica-BoldOblique').fontSize(9.5).text('Telah diterima dari', lblX, y);
  doc.font('Helvetica').fontSize(9.5).text(`:  ${row.diterima_dari || '-'}`, colX, y, { width: valW + 8 });
  doc
    .moveTo(colX, y + 14)
    .lineTo(colX + valW - 10, y + 14)
    .lineWidth(0.75)
    .strokeColor('#0F172A')
    .stroke();
  y += 26;

  // Row 2: Uang sejumlah (parallelogram garis biru horizontal)
  doc.fillColor('#0F172A').font('Helvetica-BoldOblique').fontSize(9.5).text('Uang sejumlah', lblX, y + 2);
  drawSlantedBlueStripeBox(doc, colX - 4, y - 2, valW - 4, terbilangH, 7);
  doc
    .fillColor('#0F172A')
    .font('Helvetica-Oblique')
    .fontSize(9.5)
    .text(`:  ${row.jumlah_terbilang || ''}`, colX + 4, y + 3, { width: valW - 16 });
  y += terbilangH + 10;

  // Row 3: Untuk pembayaran
  doc.fillColor('#0F172A').font('Helvetica-BoldOblique').fontSize(9.5).text('Untuk pembayaran', lblX, y);
  doc.font('Helvetica').fontSize(9.5).text(':', colX, y);
  doc.text(rawUraian, valX, y, { width: valW - 6, lineGap: 3 });
  if (showNotaLine) {
    doc.text('Nota Terlampir', valX, y + uraianH + 4, { width: valW - 6 });
  }
  y += row3H;

  // Row 4: Nominal (parallelogram lebih pendek garis biru horizontal)
  doc.fillColor('#0F172A').font('Helvetica-BoldOblique').fontSize(9.5).text('Nominal', lblX, y + 3);
  drawSlantedBlueStripeBox(doc, colX - 4, y - 1, 138, 20, 7);
  doc
    .fillColor('#0F172A')
    .font('Helvetica-BoldOblique')
    .fontSize(10)
    .text(`:  ${fmtRpKwitansi(row.jumlah_angka)}`, colX + 4, y + 4, { width: 132 });
  y += 34;

  // Row 5: Tanda Tangan 3 Kolom (Kepala Madin, Bendahara BOS, Penerima)
  const kota = profil?.kabupaten || profil?.kecamatan || 'Madrasah';
  const tglSlash = fmtTglSlash(row.tanggal);
  const sigColW = (boxW - 24) / 3;
  const sX1 = boxX + 12;
  const sX2 = sX1 + sigColW;
  const sX3 = sX2 + sigColW;

  const isPkbm = isPkbmProfil(profil);
  const isSmk = isSmkProfil(profil);
  doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
  doc.text('Menyetujui,', sX1, y, { width: sigColW, align: 'center' });
  doc.text(isPkbm ? 'Kepala PKBM,' : isSmk ? 'Kepala Sekolah,' : 'Kepala Madin,', sX1, y + 12, { width: sigColW, align: 'center' });

  doc.text(`${kota}, ${tglSlash}`, sX2, y, { width: sigColW, align: 'center' });
  doc.text((isPkbm || isSmk) ? 'Bendahara BOSP,' : 'Bendahara BOS,', sX2, y + 12, { width: sigColW, align: 'center' });

  doc.text(`${kota}, ${tglSlash}`, sX3, y, { width: sigColW, align: 'center' });
  doc.text('Penerima', sX3, y + 12, { width: sigColW, align: 'center' });

  const nameY = y + 66;
  doc.font('Helvetica-Bold').fontSize(9);
  doc.text((profil?.nama_kepala || '..............................').toUpperCase(), sX1, nameY, {
    width: sigColW,
    align: 'center',
    underline: true,
  });
  doc.text((profil?.nama_bendahara || '..............................').toUpperCase(), sX2, nameY, {
    width: sigColW,
    align: 'center',
    underline: true,
  });
  doc.text(row.nama_penerima ? String(row.nama_penerima).toUpperCase() : '____________________', sX3, nameY, {
    width: sigColW,
    align: 'center',
    underline: Boolean(row.nama_penerima),
  });

  return startY + outerH;
}

export async function generateKwitansiPdf(db: Database.Database, kwitansiId: number): Promise<Buffer> {
  const row = db
    .prepare(
      `SELECT k.*, t.nomor_transaksi, t.uraian as trx_uraian, t.metode_pembayaran, t.jenjang_id,
              COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') as kode_rekening,
              (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) as has_nota
       FROM kwitansi k
       JOIN transaksi t ON t.id = k.transaksi_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
       WHERE k.id = ?`
    )
    .get(kwitansiId) as any;
  if (!row) throw new Error('Kwitansi tidak ditemukan');
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(row.jenjang_id || 1) as any;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: getPaperSize(row.ukuran_kertas || 'F4'), margin: 34 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    renderKwitansiOnPdfDoc(doc, row, profil, 34, 34);
    doc.end();
  });
}

export async function generateNotaPdf(db: Database.Database, notaId: number): Promise<Buffer> {
  const row = db
    .prepare(
      `SELECT n.*, t.nomor_transaksi, t.jenjang_id
       FROM nota n
       JOIN transaksi t ON t.id = n.transaksi_id
       WHERE n.id = ?`
    )
    .get(notaId) as any;
  if (!row) throw new Error('Nota tidak ditemukan');
  const items = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(row.transaksi_id) as any[];
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(row.jenjang_id || 1) as any;

  const isThermal = row.ukuran_kertas === 'THERMAL_58' || row.ukuran_kertas === 'THERMAL_80';

  return new Promise((resolve, reject) => {
    const size = getPaperSize(row.ukuran_kertas || 'F4');
    const margin = isThermal ? 10 : 42;
    const doc = new PDFDocument({ size, margin });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - margin * 2;
    let y = margin;

    if (isThermal) {
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(row.nama_toko, margin, y, { width, align: 'center' });
      y += 12;
      if (row.alamat_toko) {
        doc.font('Helvetica').fontSize(7).text(row.alamat_toko, margin, y, { width, align: 'center' });
        y += 14;
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(6.5)
        .fillColor('#B45309')
        .text('[SALINAN TRANSAKSI INTERNAL APLIKASI]', margin, y, { width, align: 'center' });
      y += 12;
      doc.moveTo(margin, y).lineTo(margin + width, y).dash(2, { space: 2 }).strokeColor('#64748B').stroke().undash();
      y += 6;
      doc.fillColor('#0F172A').font('Helvetica').fontSize(7);
      doc.text(`No. Nota : ${row.nomor_nota}`, margin, y);
      y += 10;
      doc.text(`Tanggal  : ${fmtTgl(row.tanggal)}`, margin, y);
      y += 10;
      doc.text(`Pembeli  : ${row.nama_pembeli}`, margin, y);
      y += 12;
      doc.moveTo(margin, y).lineTo(margin + width, y).dash(2, { space: 2 }).stroke().undash();
      y += 6;

      for (const it of items) {
        doc.font('Helvetica-Bold').fontSize(7).text(it.nama_barang, margin, y, { width });
        y += 10;
        doc
          .font('Helvetica')
          .text(`${it.volume} ${it.satuan} x ${fmtRp(it.harga_satuan)}`, margin, y)
          .text(fmtRp(it.subtotal), margin, y, { width, align: 'right' });
        y += 11;
      }
      doc.moveTo(margin, y).lineTo(margin + width, y).dash(2, { space: 2 }).stroke().undash();
      y += 6;
      doc.font('Helvetica').text('Subtotal', margin, y).text(fmtRp(row.subtotal), margin, y, { width, align: 'right' });
      y += 10;
      if (row.diskon > 0) {
        doc.text('Diskon', margin, y).text(`-${fmtRp(row.diskon)}`, margin, y, { width, align: 'right' });
        y += 10;
      }
      if (row.pajak > 0) {
        doc.text('Pajak', margin, y).text(fmtRp(row.pajak), margin, y, { width, align: 'right' });
        y += 10;
      }
      doc.font('Helvetica-Bold').fontSize(8).text('TOTAL', margin, y).text(fmtRp(row.total), margin, y, { width, align: 'right' });
      y += 18;
      doc.font('Helvetica').fontSize(6.5).fillColor('#64748B').text(
        `Arsip ${profil?.nama_madrasah || (isPkbmProfil(profil) ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')} (${row.nomor_transaksi}). Lampirkan nota asli pemasok.`,
        margin,
        y,
        { width, align: 'center' }
      );
      doc.end();
      return;
    }

    // F4 Nota (Tanpa warna hijau)
    y = drawKopMadrasah(doc, profil, 36, true);
    doc
      .fillColor('#334155')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text('SALINAN RINCIAN TRANSAKSI INTERNAL APLIKASI (BUKAN PENGGANTI NOTA ASLI PEMASOK)', margin, y, {
        width,
        align: 'center',
      });
    y += 16;

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(13).text('RINCIAN NOTA PEMBELIAN', margin, y, { width, align: 'center' });
    y += 22;

    doc.fillColor('#0F172A').font('Helvetica').fontSize(9.5);
    doc.text(`Pemasok / Toko : ${row.nama_toko}`, margin, y);
    doc.text(`Nomor Nota     : ${row.nomor_nota}`, margin + width / 2, y);
    y += 14;
    doc.text(`Alamat Toko    : ${row.alamat_toko || '-'}`, margin, y);
    doc.text(`Tanggal        : ${fmtTgl(row.tanggal)}`, margin + width / 2, y);
    y += 14;
    doc.text(`Pembeli        : ${row.nama_pembeli}`, margin, y);
    doc.text(`Ref. Transaksi : ${row.nomor_transaksi}`, margin + width / 2, y);
    y += 22;

    // Table header (monokrom netral, tanpa hijau)
    const cols = [28, 175, 45, 52, 72, 65, 74];
    const headers = ['No', 'Nama Barang / Jasa', 'Vol', 'Satuan', 'Harga Satuan', 'Diskon', 'Subtotal'];
    doc.rect(margin, y, width, 22).fillAndStroke('#E2E8F0', '#334155');
    let cx = margin;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5);
    headers.forEach((h, idx) => {
      doc.text(h, cx + 4, y + 7, { width: cols[idx] - 8, align: idx >= 4 || idx === 2 ? 'right' : 'left' });
      cx += cols[idx];
    });
    y += 22;

    doc.font('Helvetica').fontSize(8.5);
    items.forEach((it, i) => {
      if (y > doc.page.height - 140) {
        doc.addPage();
        y = 42;
      }
      const bg = i % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      doc.rect(margin, y, width, 20).fillAndStroke(bg, '#CBD5E1');
      doc.fillColor('#0F172A');
      let x = margin;
      const vals = [
        String(i + 1),
        it.nama_barang,
        String(it.volume),
        it.satuan,
        fmtRp(it.harga_satuan),
        fmtRp(it.diskon),
        fmtRp(it.subtotal),
      ];
      vals.forEach((v, idx) => {
        doc.text(v, x + 4, y + 6, { width: cols[idx] - 8, align: idx >= 4 || idx === 2 ? 'right' : 'left' });
        x += cols[idx];
      });
      y += 20;
    });

    y += 12;
    const sumX = margin + width - 210;
    doc.font('Helvetica').fontSize(9.5);
    doc.text('Subtotal', sumX, y).text(fmtRp(row.subtotal), sumX + 90, y, { width: 120, align: 'right' });
    y += 15;
    doc.text('Diskon', sumX, y).text(fmtRp(row.diskon), sumX + 90, y, { width: 120, align: 'right' });
    y += 15;
    doc.text('Pajak', sumX, y).text(fmtRp(row.pajak), sumX + 90, y, { width: 120, align: 'right' });
    y += 16;
    doc.rect(sumX - 4, y - 3, 214, 22).fillAndStroke('#F1F5F9', '#334155');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10.5);
    doc.text('TOTAL', sumX, y + 2).text(fmtRp(row.total), sumX + 90, y + 2, { width: 120, align: 'right' });

    y += 42;
    doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
    doc.text('Penjual / Toko,', margin + 20, y, { width: 160, align: 'center' });
    doc.text('Pembeli / Bendahara,', margin + width - 180, y, { width: 160, align: 'center' });
    y += 50;
    doc.font('Helvetica-Bold');
    doc.text(row.nama_toko, margin + 20, y, { width: 160, align: 'center' });
    doc.text(row.nama_pembeli, margin + width - 180, y, { width: 160, align: 'center' });

    doc.end();
  });
}

function renderBkuTAccountOnPdfDoc(
  doc: PDFKit.PDFDocument,
  sheet: BkuSheetData,
  pageSize: [number, number] = F4_LANDSCAPE,
  margin = 28
) {
  const left = margin;
  const pageW = doc.page.width;
  const width = pageW - margin * 2;
  let y = 26;

  // Top title bar
  doc.rect(left, y, width, 24).fill('#E2E8F0');
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(13).text('BUKU KAS UMUM', left, y + 6, { width, align: 'center' });
  y += 32;

  // Metadata block (5 lines)
  const p = sheet.profil || {};
  const alamatFull = [p.alamat, p.desa ? `Desa ${p.desa}` : ''].filter(Boolean).join(', ') || '-';
  const metaRows: Array<[string, string]> = [
    [isPkbmProfil(p) ? 'Nama Lembaga' : 'Nama Sekolah', p.nama_madrasah || (isPkbmProfil(p) ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')],
    ['Alamat', alamatFull],
    ['Kecamatan', p.kecamatan || '-'],
    ['Kabupaten', p.kabupaten || '-'],
    ['Bulan', sheet.periodeLabel],
  ];
  metaRows.forEach(([lbl, val]) => {
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(lbl, left, y, { width: 85 });
    doc.font('Helvetica').text(val, left + 90, y, { width: 420 });
    y += 13;
  });
  y += 8;

  const halfW = width / 2;
  const cTgl = 58;
  const cBukti = 64;
  const cJml = 88;
  const cUr = halfW - cTgl - cBukti - cJml;
  const colWidths = [cTgl, cUr, cBukti, cJml, cTgl, cUr, cBukti, cJml];
  const headers = ['Tanggal', 'Uraian', 'No. Bukti', 'Jumlah (Rp)', 'Tanggal', 'Uraian', 'No. Bukti', 'Jumlah (Rp)'];

  const drawTHeader = (yy: number) => {
    doc.rect(left, yy, halfW, 18).fillAndStroke('#F1F5F9', '#64748B');
    doc.rect(left + halfW, yy, halfW, 18).fillAndStroke('#F1F5F9', '#64748B');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9);
    doc.text('PENERIMAAN', left, yy + 5, { width: halfW, align: 'center' });
    doc.text('PENGELUARAN', left + halfW, yy + 5, { width: halfW, align: 'center' });
    yy += 18;

    let cx = left;
    doc.rect(left, yy, width, 18).fillAndStroke('#D1D5DB', '#64748B');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
    headers.forEach((h, idx) => {
      doc.rect(cx, yy, colWidths[idx], 18).strokeColor('#64748B').lineWidth(0.6).stroke();
      doc.text(h, cx + 3, yy + 5, { width: colWidths[idx] - 6, align: 'center' });
      cx += colWidths[idx];
    });
    return yy + 18;
  };

  y = drawTHeader(y);
  const maxRows = Math.max(sheet.penerimaanRows.length, sheet.pengeluaranRows.length, 4);

  for (let i = 0; i < maxRows; i++) {
    const lRow = sheet.penerimaanRows[i];
    const rRow = sheet.pengeluaranRows[i];

    doc.font('Helvetica').fontSize(7.5);
    const hLeft = lRow ? doc.heightOfString(lRow.uraian, { width: cUr - 6 }) + 8 : 18;
    const hRight = rRow ? doc.heightOfString(rRow.uraian, { width: cUr - 6 }) + 8 : 18;
    const rowH = Math.max(18, hLeft, hRight);

    if (y + rowH > doc.page.height - 95) {
      doc.addPage({ size: pageSize, margin });
      y = drawTHeader(28);
    }

    const bg = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
    doc.rect(left, y, width, rowH).fill(bg);

    let cx = left;
    const cells = [
      lRow ? lRow.tanggal : '',
      lRow ? lRow.uraian : '',
      lRow ? lRow.no_bukti : '',
      lRow ? fmtAcc(lRow.jumlah) : '',
      rRow ? rRow.tanggal : '',
      rRow ? rRow.uraian : '',
      rRow ? rRow.no_bukti : '',
      rRow ? fmtAcc(rRow.jumlah) : '',
    ];

    cells.forEach((txt, idx) => {
      doc.rect(cx, y, colWidths[idx], rowH).strokeColor('#CBD5E1').lineWidth(0.5).stroke();
      if (txt) {
        const isAmt = idx === 3 || idx === 7;
        const isNeg = isAmt && txt.startsWith('(');
        doc.fillColor(isNeg ? '#DC2626' : '#0F172A').font('Helvetica').fontSize(7.5);
        doc.text(txt, cx + 3, y + 4, {
          width: colWidths[idx] - 6,
          align: isAmt ? 'right' : 'left',
        });
      }
      cx += colWidths[idx];
    });
    y += rowH;
  }

  if (y + 165 > doc.page.height - 28) {
    doc.addPage({ size: pageSize, margin });
    y = 32;
  }

  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1.5).strokeColor('#1E3A8A').stroke();

  const sumSpecs = [
    { lLabel: 'JUMLAH PENERIMAAN', lVal: sheet.jumlahPenerimaan, rLabel: 'JUMLAH PENGELUARAN', rVal: sheet.jumlahPengeluaran, redIfNeg: false },
    { lLabel: 'SALDO AKHIR', lVal: sheet.saldoAkhir, rLabel: 'SALDO AKHIR', rVal: sheet.saldoAkhir, redIfNeg: true },
    { lLabel: 'JUMLAH PENUTUPAN', lVal: sheet.jumlahPenutupan, rLabel: 'JUMLAH PENUTUPAN', rVal: sheet.jumlahPenutupan, redIfNeg: true },
  ];

  const labelSpanW = cTgl + cUr + cBukti;
  sumSpecs.forEach((sp) => {
    doc.rect(left, y, labelSpanW, 17).fillAndStroke('#FFFFFF', '#94A3B8');
    doc.rect(left + labelSpanW, y, cJml, 17).fillAndStroke('#FFFFFF', '#94A3B8');
    doc.rect(left + halfW, y, labelSpanW, 17).fillAndStroke('#FFFFFF', '#94A3B8');
    doc.rect(left + halfW + labelSpanW, y, cJml, 17).fillAndStroke('#FFFFFF', '#94A3B8');

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
    doc.text(sp.lLabel, left + 4, y + 5, { width: labelSpanW - 8 });
    doc.text(sp.rLabel, left + halfW + 4, y + 5, { width: labelSpanW - 8 });

    const lStr = fmtAcc(sp.lVal);
    const rStr = fmtAcc(sp.rVal);
    doc.fillColor(sp.redIfNeg && sp.lVal < 0 ? '#DC2626' : '#0F172A').text(lStr, left + labelSpanW + 3, y + 5, { width: cJml - 6, align: 'right' });
    doc.fillColor(sp.redIfNeg && sp.rVal < 0 ? '#DC2626' : '#0F172A').text(rStr, left + halfW + labelSpanW + 3, y + 5, { width: cJml - 6, align: 'right' });
    y += 17;
  });

  doc.rect(left, y, width, 10).fill('#D1D5DB');
  y += 14;
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text('CATATAN PEMERIKSAAN DATA', left + 2, y);
  y += 14;
  sheet.catatanPemeriksaan.forEach((note, idx) => {
    doc.font(idx === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor('#0F172A').text(note, left + 2, y, { width: width - 4 });
    y += 13;
  });

  y += 14;
  if (y + 82 > doc.page.height - 28) {
    doc.addPage({ size: pageSize, margin });
    y = 40;
  }

  const kota = p.kabupaten || p.kecamatan || 'Madrasah';
  const stempelFile = resolveLocalFile(p.stempel_path);
  const colSigW = width / 2;

  const isPkbm = isPkbmProfil(p);
  const isSmk = isSmkProfil(p);
  doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5);
  doc.text('Mengetahui,', left, y, { width: colSigW, align: 'center' });
  doc.text(isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah', left, y + 12, { width: colSigW, align: 'center' });

  if (stempelFile && isImageFile(stempelFile)) {
    try {
      doc.image(stempelFile, left + colSigW / 2 - 42, y + 20, { fit: [52, 52] });
    } catch {
      // ignore
    }
  }

  doc.text(`${kota}, ${fmtTglPanjang(sheet.closingDateIso)}`, left + colSigW, y, { width: colSigW, align: 'center' });
  doc.text('Bendahara', left + colSigW, y + 12, { width: colSigW, align: 'center' });

  doc.font('Helvetica-Bold').fontSize(8.5);
  doc.text(p.nama_kepala || '( .............................. )', left, y + 66, { width: colSigW, align: 'center' });
  doc.text(p.nama_bendahara || '( .............................. )', left + colSigW, y + 66, { width: colSigW, align: 'center' });
}

export async function generateBukuKasPdf(
  db: Database.Database,
  jenisBuku: 'BKU' | 'KAS' | 'BANK' | 'PAJAK',
  judul: string,
  periode?: string,
  mode: 'TAHUNAN' | 'BULANAN' | 'HARIAN' = 'TAHUNAN',
  bulan = '',
  tanggal = '',
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;

  if (jenisBuku === 'BKU') {
    const sheet = buildBkuSheetData(db, mode, bulan, tanggal, jenjangId, tahun, stage.tahap);
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: F4_LANDSCAPE, margin: 28, bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      renderBkuTAccountOnPdfDoc(doc, sheet, F4_LANDSCAPE, 28);
      doc.end();
    });
  }

  const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
  let rows: any[] = [];
  if (jenisBuku === 'PAJAK') {
    const pajakRows = db
      .prepare(
        `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
         FROM pajak p
         JOIN transaksi t ON t.id = p.transaksi_id
         WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
         ORDER BY t.tanggal ASC, p.id ASC`
      )
      .all(jenjangId, tahun) as any[];
    rows = mapStagePajakRows(pajakRows, stage, mode, bulan, tanggal, tahap1Closed).mappedLedger;
  } else {
    const rawRows = db
      .prepare('SELECT * FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC')
      .all(jenisBuku, jenjangId, tahun) as any[];
    rows = mapStageKasBankRows(rawRows, stage, mode, bulan, tanggal, tahap1Closed);
  }

  const effectivePeriode =
    periode ||
    (mode === 'HARIAN' && tanggal
      ? `Tanggal ${fmtTgl(tanggal)}`
      : mode === 'BULANAN' && bulan
      ? `Bulan ${bulan}`
      : stage.label);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: F4_PORTRAIT, margin: 40, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let y = drawKopMadrasah(doc, profil, 34);
    const left = 40;
    const width = doc.page.width - 80;

    doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(12).text(judul.toUpperCase(), left, y, { width, align: 'center' });
    y += 16;
    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(9)
      .text(`Tahun Anggaran ${tahun}${effectivePeriode ? `  |  Periode: ${effectivePeriode}` : ''}`, left, y, { width, align: 'center' });
    y += 20;

    const cols = [26, 62, 78, 155, 65, 65, 64]; // total 515
    const headers = ['No', 'Tanggal', 'No. Bukti', 'Uraian', jenisBuku === 'PAJAK' ? 'Pungut' : 'Penerimaan', jenisBuku === 'PAJAK' ? 'Setor' : 'Pengeluaran', 'Saldo'];

    const drawHeader = (yy: number) => {
      doc.rect(left, yy, width, 22).fill('#14532D');
      let cx = left;
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
      headers.forEach((h, i) => {
        doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i >= 4 ? 'right' : 'left' });
        cx += cols[i];
      });
      return yy + 22;
    };

    y = drawHeader(y);
    let totIn = 0;
    let totOut = 0;

    rows.forEach((r, idx) => {
      if (y > doc.page.height - 90) {
        doc.addPage();
        y = drawHeader(40);
      }
      totIn += Number(r.penerimaan || 0);
      totOut += Number(r.pengeluaran || 0);
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      doc.rect(left, y, width, 20).fillAndStroke(bg, '#E2E8F0');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(7.5);
      let x = left;
      const cells = [
        String(idx + 1),
        fmtTgl(r.tanggal),
        String(r.nomor_bukti || '-').slice(0, 16),
        String(r.uraian || '-').slice(0, 38),
        fmtRp(r.penerimaan),
        fmtRp(r.pengeluaran),
        fmtRp(r.saldo),
      ];
      cells.forEach((c, i) => {
        doc.text(c, x + 3, y + 6, { width: cols[i] - 6, align: i >= 4 ? 'right' : 'left' });
        x += cols[i];
      });
      y += 20;
    });

    // Total Row
    const lastSaldo = rows.length ? rows[rows.length - 1].saldo : 0;
    doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
    doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8);
    doc.text('JUMLAH TOTAL', left + 6, y + 7, { width: cols[0] + cols[1] + cols[2] + cols[3] - 12 });
    const xIn = left + cols[0] + cols[1] + cols[2] + cols[3];
    doc.text(fmtRp(totIn), xIn + 3, y + 7, { width: cols[4] - 6, align: 'right' });
    doc.text(fmtRp(totOut), xIn + cols[4] + 3, y + 7, { width: cols[5] - 6, align: 'right' });
    doc.text(fmtRp(lastSaldo), xIn + cols[4] + cols[5] + 3, y + 7, { width: cols[6] - 6, align: 'right' });

    y += 32;
    const signDate = stage.tahap === 'TAHUNAN' ? new Date().toISOString().slice(0, 10) : stage.closingDateIso;
    drawSignatures(doc, profil, signDate, y);

    doc.end();
  });
}

export interface SpjCompletenessItem {
  transaksi_id: number;
  nomor_transaksi: string;
  tanggal: string;
  uraian: string;
  jumlah: number;
  kekurangan: string[];
}

export function checkSpjCompleteness(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const isPkbm = jRow?.kode === 'PKBM';
  const isSmk = jRow?.kode === 'SMK';
  const missingProfil: string[] = [];
  if (!profil?.nama_kepala) missingProfil.push(isPkbm ? 'Nama Kepala PKBM belum diisi' : isSmk ? 'Nama Kepala Sekolah belum diisi' : 'Nama Kepala Madrasah belum diisi');
  if (!profil?.nama_bendahara) missingProfil.push('Nama Bendahara belum diisi');
  if (!profil?.alamat) missingProfil.push(isPkbm ? 'Alamat PKBM belum diisi' : isSmk ? 'Alamat Sekolah belum diisi' : 'Alamat Madrasah belum diisi');
  if (!profil?.nomor_rekening) missingProfil.push('Nomor Rekening Bank belum diisi');

  const allTrxs = db
    .prepare(
      `SELECT t.*, k.nama_kategori,
              COALESCE(NULLIF(TRIM(t.nama_kegiatan), ''), a.nama_kegiatan, '') as nama_kegiatan
       FROM transaksi t
       LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, t.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const trxs = stage.tahap === 'TAHUNAN' ? allTrxs : allTrxs.filter((t) => stage.matchesDate(t.tanggal));

  const issues: SpjCompletenessItem[] = [];
  for (const t of trxs) {
    const kekurangan: string[] = [];
    const docs = db.prepare('SELECT COUNT(*) as c FROM dokumen_pendukung WHERE transaksi_id = ?').get(t.id) as { c: number };
    const kwt = db.prepare('SELECT COUNT(*) as c FROM kwitansi WHERE transaksi_id = ?').get(t.id) as { c: number };
    if (docs.c === 0) kekurangan.push('Belum ada bukti dokumen/nota asli diunggah');
    if (t.jenis_transaksi === 'PENGELUARAN' && kwt.c === 0) kekurangan.push('Kwitansi belum diterbitkan');
    if (t.status_persetujuan !== 'DISETUJUI') kekurangan.push(`Status persetujuan: ${t.status_persetujuan}`);
    if (t.jenis_transaksi === 'PENGELUARAN') {
      const spjEval = evaluateTransaksiSpjRules(db, t);
      kekurangan.push(...spjEval.rule1Issues, ...spjEval.rule2Issues);
    }
    if (kekurangan.length > 0) {
      issues.push({
        transaksi_id: t.id,
        nomor_transaksi: t.nomor_transaksi,
        tanggal: t.tanggal,
        uraian: t.uraian,
        jumlah: t.total_dibayar || t.jumlah,
        kekurangan,
      });
    }
  }

  return {
    lengkap: missingProfil.length === 0 && issues.length === 0 && trxs.length > 0,
    missingProfil,
    issues,
    totalTransaksi: trxs.length,
    tahap: stage.tahap,
    tahapLabel: stage.label,
  };
}

export async function generateSpjLengkapPdf(
  db: Database.Database,
  options: {
    sections?: string[];
    includeSptjm?: boolean;
    groupBy?: 'BULAN' | 'KATEGORI';
    jenjangId?: number;
    tahun?: number;
    tahap?: ReportTahap | string;
  }
): Promise<{ buffer: Buffer; completeness: ReturnType<typeof checkSpjCompleteness> }> {
  const jenjangId = options.jenjangId || 1;
  const tahun = options.tahun || 2026;
  const stage = getTahapInfo(normalizeReportTahap(options.tahap), tahun);
  const completeness = checkSpjCompleteness(db, jenjangId, tahun, stage.tahap);
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
  const pagus = db.prepare('SELECT * FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').all(tahun, jenjangId) as any[];
  const allPencairans = db.prepare("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan ASC").all(jenjangId, tahun) as any[];
  const pencairans = stage.tahap === 'TAHUNAN' ? allPencairans : allPencairans.filter((p) => matchesPencairanStage(p, stage));
  const alokasis = db
    .prepare(
      `SELECT a.*, k.kode_kategori, k.nama_kategori,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND t.tanggal >= ? AND t.tanggal <= ?), 0) as realisasi
       FROM alokasi_anggaran a
       JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?
       ORDER BY k.kode_kategori ASC, a.kode_anggaran ASC`
    )
    .all(jenjangId, tahun, stage.startIso, stage.endIso, jenjangId, tahun) as any[];
  const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
  const rawKasRows = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const rawBankRows = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const kasRows = mapStageKasBankRows(rawKasRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const bankRows = mapStageKasBankRows(rawBankRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const rawPajakRows = db
    .prepare(
      `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
       FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ORDER BY t.tanggal ASC`
    )
    .all(jenjangId, tahun) as any[];
  const mappedPajakData = mapStagePajakRows(rawPajakRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const allTrxs = db
    .prepare(
      `SELECT t.*, k.nama_kategori,
              COALESCE(NULLIF(TRIM(t.nama_kegiatan), ''), a.nama_kegiatan, '') as nama_kegiatan
       FROM transaksi t
       LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, t.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const trxs = stage.tahap === 'TAHUNAN' ? allTrxs : allTrxs.filter((t) => stage.matchesDate(t.tanggal));
  const allKwitansis = db
    .prepare(
      `SELECT k.*, t.nomor_transaksi, t.metode_pembayaran, t.tanggal as trx_tanggal,
              COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') as kode_rekening,
              (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) as has_nota
       FROM kwitansi k
       JOIN transaksi t ON t.id = k.transaksi_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, k.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const kwitansis = stage.tahap === 'TAHUNAN' ? allKwitansis : allKwitansis.filter((k) => stage.matchesDate(k.trx_tanggal || k.tanggal));
  const allNotas = db
    .prepare(
      `SELECT n.*, t.nomor_transaksi, t.tanggal as trx_tanggal
       FROM nota n
       JOIN transaksi t ON t.id = n.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, n.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const notas = stage.tahap === 'TAHUNAN' ? allNotas : allNotas.filter((n) => stage.matchesDate(n.trx_tanggal || n.tanggal));
  const allDoks = db
    .prepare(
      `SELECT d.*, t.nomor_transaksi, t.tanggal, t.uraian
       FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, d.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const doks = stage.tahap === 'TAHUNAN' ? allDoks : allDoks.filter((d) => stage.matchesDate(d.tanggal));

  const jRow = db.prepare('SELECT kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string; nama: string } | undefined;
  const isPkbm = jRow?.kode === 'PKBM';
  const allBaKasRows = db.prepare('SELECT * FROM berita_acara_kas WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC').all(jenjangId, tahun) as any[];
  const baKasRows = stage.tahap === 'TAHUNAN' ? allBaKasRows : allBaKasRows.filter((b) => stage.matchesDate(b.tanggal));
  const allLampiranKegRows = db.prepare('SELECT * FROM lampiran_kegiatan WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC').all(jenjangId, tahun) as any[];
  const lampiranKegRows = stage.tahap === 'TAHUNAN' ? allLampiranKegRows : allLampiranKegRows.filter((l) => stage.matchesDate(l.tanggal));

  const LPJ_MASTER_SECTIONS = [
    'COVER_LPJ',
    'SURAT_PENGANTAR',
    'SURAT_LAPORAN',
    'BAB_I',
    'BAB_II',
    'BAB_III',
    'PERNYATAAN',
    'SCAN_PENGAMBILAN',
  ];
  const APPENDIX_SECTIONS = [
    'IDENTITAS', 'SPTJM', 'ARKAS_RKAS', 'PENERIMAAN', 'ALOKASI', 'REALISASI',
    'BKU', 'KAS', 'BANK', 'PAJAK', 'TRANSAKSI', 'KWITANSI', 'DOKUMEN', 'NOTA',
    'HONOR_USTADZ', 'BA_KAS', 'INVENTARIS', 'LAMPIRAN_KEGIATAN',
    'PENGESAHAN', 'SK_USTADZ', 'SK_LEMBAGA',
  ];

  const selected = new Set(
    options.sections && options.sections.length
      ? options.sections
      : [...LPJ_MASTER_SECTIONS, ...APPENDIX_SECTIONS]
  );
  if (isMadinUlaOrWustha(db, jenjangId)) {
    selected.delete('ARKAS_RKAS');
  }

  const hasLpjMaster = LPJ_MASTER_SECTIONS.some((id) => selected.has(id));
  const hasAppendixSections = APPENDIX_SECTIONS.some((id) => selected.has(id));
  const customDrafts = getCustomDraftMap(db, jenjangId, tahun, stage.tahap);
  const lpjData =
    hasLpjMaster || customDrafts.has('SPTJM') || selected.has('SPTJM') || selected.has('SK_USTADZ') || selected.has('SK_LEMBAGA') || selected.has('ARKAS_RKAS') || selected.has('PENERIMAAN') || selected.has('PENGESAHAN')
      ? buildLpjMasterData(db, jenjangId, tahun, stage.tahap)
      : null;

  const customPdfHandler = (sectionKey: string, targetDoc: PDFKit.PDFDocument, data: any): boolean => {
    const draft = customDrafts.get(sectionKey);
    if (!draft) return false;
    const meta = EDITABLE_SECTION_META.find((m) => m.key === sectionKey);
    if (!meta) return false;
    renderDraftBlocksOnPdfDoc(targetDoc, draft.blocks, data, meta);
    return true;
  };

  const dokPriority = (jenis: string) => {
    if (jenis === 'NOTA_ASLI') return 1;
    if (jenis === 'BUKTI_TRANSFER') return 2;
    if (jenis === 'FOTO_KEGIATAN' || jenis === 'DOKUMENTASI_KEGIATAN') return 3;
    if (jenis === 'FOTO_BARANG') return 4;
    return 5;
  };
  const doksByTransaksi = new Map<number, any[]>();
  for (const d of doks) {
    const tid = Number(d.transaksi_id);
    const arr = doksByTransaksi.get(tid) || [];
    arr.push(d);
    doksByTransaksi.set(tid, arr);
  }
  for (const arr of doksByTransaksi.values()) {
    arr.sort((a, b) => dokPriority(String(a.jenis_dokumen || '')) - dokPriority(String(b.jenis_dokumen || '')) || Number(a.id) - Number(b.id));
  }
  const kwitansisByTrx = new Map<number, any[]>();
  for (const k of kwitansis) {
    const tid = Number(k.transaksi_id);
    const arr = kwitansisByTrx.get(tid) || [];
    arr.push(k);
    kwitansisByTrx.set(tid, arr);
  }
  const notasByTrx = new Map<number, any[]>();
  for (const n of notas) {
    const tid = Number(n.transaksi_id);
    const arr = notasByTrx.get(tid) || [];
    arr.push(n);
    notasByTrx.set(tid, arr);
  }
  const allSkUstadz = selected.has('SK_USTADZ') && lpjData ? getAllSkUstadz(db, jenjangId, tahun) : [];
  const pdfAttachmentMerges: Array<{ placeholderPageIndex: number; filePath: string; dok: any }> = [];

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    // Seluruh dokumen menggunakan kertas F4 (215.9mm x 330mm), BKU F4 Landscape, lainnya F4 Portrait
    const doc = new PDFDocument({ size: F4_PORTRAIT, margin: 42, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 42;
    const width = F4_PORTRAIT[0] - 84;
    const tocEntries: Array<{ title: string; pageIndex: number }> = [];
    const currentPageIndex = () => doc.bufferedPageRange().count - 1;
    let lpjPageCount = 0;
    let tocPageIndex = -1;

    if (hasLpjMaster && lpjData) {
      renderLpjMasterPagesOnPdfDoc(doc, lpjData, selected, tocEntries, currentPageIndex, customPdfHandler);
      lpjPageCount = doc.bufferedPageRange().count;
    } else {
      // 1. COVER SPJ LEGACY (F4 Portrait, bila section Master LPJ tidak dipilih)
      doc.rect(28, 28, doc.page.width - 56, doc.page.height - 56).lineWidth(2).strokeColor('#14532D').stroke();
      doc.rect(34, 34, doc.page.width - 68, doc.page.height - 68).lineWidth(0.75).strokeColor('#14532D').stroke();

      const logoFile = resolveLocalFile(profil?.logo_path);
      if (logoFile && isImageFile(logoFile)) {
        try {
          doc.image(logoFile, doc.page.width / 2 - 45, 95, { fit: [90, 90] });
        } catch {
          // ignore
        }
      }

      doc
        .fillColor('#14532D')
        .font('Helvetica-Bold')
        .fontSize(20)
        .text('SURAT PERTANGGUNGJAWABAN (SPJ)', left, 230, { width, align: 'center' });
      doc
        .fillColor('#0F172A')
        .fontSize(15)
        .text('DANA BANTUAN OPERASIONAL SEKOLAH (BOS)', left, 262, { width, align: 'center' });
      doc.fontSize(15).text('MADRASAH DINIYAH', left, 284, { width, align: 'center' });

      doc.rect(left + 60, 332, width - 120, 44).fill('#14532D');
      doc
        .fillColor('#FFFFFF')
        .fontSize(stage.tahap === 'TAHUNAN' ? 16 : 13.5)
        .text(
          stage.tahap === 'TAHUNAN'
            ? `TAHUN ANGGARAN ${tahun}`
            : `TAHUN ANGGARAN ${tahun} — ${stage.shortLabel.toUpperCase()}`,
          left + 60,
          346,
          { width: width - 120, align: 'center' }
        );

      if (!completeness.lengkap) {
        doc.rect(left + 40, 410, width - 80, 44).fillAndStroke('#FEF3C7', '#D97706');
        doc
          .fillColor('#92400E')
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .text(
            'STATUS KELENGKAPAN: BELUM LENGKAP — MASIH TERDAPAT KEKURANGAN BUKTI / PERSETUJUAN (LIHAT DAFTAR KEKURANGAN)',
            left + 50,
            422,
            { width: width - 100, align: 'center' }
          );
      }

      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(14)
        .text((profil?.nama_madrasah || (isPkbm ? 'PKBM MIFTAHUL ULUM' : 'MADRASAH DINIYAH MIFTAHUL ULUM')).toUpperCase(), left, 610, { width, align: 'center' });
      doc
        .fillColor('#475569')
        .font('Helvetica')
        .fontSize(10.5)
        .text(
          [profil?.alamat, profil?.kecamatan ? `Kec. ${profil.kecamatan}` : '', profil?.kabupaten ? `Kab. ${profil.kabupaten}` : '', profil?.provinsi]
            .filter(Boolean)
            .join(', ') || (isPkbm ? 'Alamat belum dilengkapi di Profil PKBM' : 'Alamat belum dilengkapi di Profil Madrasah'),
          left,
          634,
          { width, align: 'center' }
        );
      doc
        .fontSize(9.5)
        .text(`Dicetak pada: ${fmtTglPanjang(new Date().toISOString().slice(0, 10))}  |  Format Kertas: F4 (215.9mm x 330mm)`, left, 800, { width, align: 'center' });

      // 2. DAFTAR ISI PLACEHOLDER PAGE (F4 Portrait)
      doc.addPage({ size: F4_PORTRAIT, margin: 42 });
      tocPageIndex = currentPageIndex();
    }

    const startSection = (title: string) => {
      doc.addPage({ size: F4_PORTRAIT, margin: 42 });
      tocEntries.push({ title, pageIndex: currentPageIndex() });
      let y = drawKopMadrasah(doc, profil, 34);
      doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(12).text(title.toUpperCase(), left, y, { width });
      y += 20;
      return y;
    };

    // 3. IDENTITAS LEMBAGA
    if (selected.has('IDENTITAS')) {
      const isSmk = isSmkProfil(profil);
      let y = startSection(isPkbm ? `1. Identitas PKBM & Pengelola BOSP/ARKAS ${tahun}` : isSmk ? `1. Identitas Sekolah & Pengelola BOS/BOSP ${tahun}` : `1. Identitas Lembaga & Pengelola BOS ${tahun}`);
      const pairs = [
        [isPkbm ? 'Nama Lembaga PKBM' : isSmk ? 'Nama Sekolah' : 'Nama Madrasah', profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')],
        [(isPkbm || isSmk) ? 'NPSN / Nomor Identitas' : 'Nomor Statistik / Identitas', profil?.nomor_identitas || '-'],
        ['Alamat Lengkap', profil?.alamat || '-'],
        ['Desa / Kelurahan', profil?.desa || '-'],
        ['Kecamatan', profil?.kecamatan || '-'],
        ['Kabupaten / Kota', profil?.kabupaten || '-'],
        ['Provinsi', profil?.provinsi || '-'],
        [isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah', profil?.nama_kepala || '-'],
        [(isPkbm || isSmk) ? 'Bendahara BOSP / ARKAS' : 'Bendahara BOS', profil?.nama_bendahara || '-'],
        ['Sekretaris', profil?.nama_sekretaris || '-'],
        [isPkbm ? 'Komite / Pembina' : isSmk ? 'Komite Sekolah' : 'Komite Madrasah', profil?.nama_komite || '-'],
        ['Bank Penampung', profil?.nama_bank || '-'],
        ['Nomor Rekening', profil?.nomor_rekening || '-'],
      ];
      pairs.forEach(([k, v], i) => {
        doc.rect(left, y, width, 22).fillAndStroke(i % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#E2E8F0');
        doc.fillColor('#334155').font('Helvetica-Bold').fontSize(9).text(k, left + 8, y + 6, { width: 170 });
        doc.fillColor('#0F172A').font('Helvetica').text(`:  ${v}`, left + 180, y + 6, { width: width - 190 });
        y += 22;
      });
    }

    // Helper editorial untuk Halaman 11+ (TIDAK menyentuh Hal. 1-10)
    const startEditorialSection = (title: string, subtitle: string, accent = '#14532D') => {
      doc.addPage({ size: F4_PORTRAIT, margin: 42 });
      tocEntries.push({ title, pageIndex: currentPageIndex() });
      let y = drawKopMadrasah(doc, profil, 34);
      doc.rect(left, y, 4, 28).fill(accent);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.5).text(title.toUpperCase(), left + 12, y + 1, { width: width - 12 });
      doc.fillColor('#475569').font('Helvetica').fontSize(8.2).text(subtitle, left + 12, y + 16, { width: width - 12 });
      return y + 36;
    };

    const drawReportsKpiStrip = (
      yStart: number,
      cards: Array<{ label: string; value: string; accent?: string }>
    ): number => {
      const gap = 8;
      const cardW = (width - gap * (cards.length - 1)) / cards.length;
      const cardH = 38;
      cards.forEach((c, idx) => {
        const x = left + idx * (cardW + gap);
        doc.rect(x, yStart, cardW, cardH).fillAndStroke('#F8FAFC', '#CBD5E1');
        doc.rect(x, yStart, cardW, 3).fill(c.accent || '#14532D');
        doc.fillColor('#64748B').font('Helvetica').fontSize(6.8).text(c.label.toUpperCase(), x + 7, yStart + 7, { width: cardW - 14 });
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(c.value, x + 7, yStart + 19, { width: cardW - 14 });
      });
      return yStart + cardH + 12;
    };

    // 4. SPTJM (Hal. 11+)
    if (selected.has('SPTJM') && options.includeSptjm !== false) {
      if (customDrafts.has('SPTJM') && lpjData) {
        doc.addPage({ size: F4_PORTRAIT, margin: 42 });
        tocEntries.push({ title: '2. Surat Pernyataan Tanggung Jawab Mutlak (SPTJM)', pageIndex: currentPageIndex() });
        customPdfHandler('SPTJM', doc, lpjData);
      } else {
        const isSmk = isSmkProfil(profil);
        let y = startEditorialSection(
          `2. Surat Pernyataan Tanggung Jawab Mutlak (SPTJM) — ${stage.shortLabel}`,
          `${profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')} · Periode ${stage.periodeLong}`
        );
        const saldoAwal = lpjData?.saldoAwalTahap || 0;
        const totalCair = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
        const totalDanaKelola = saldoAwal + totalCair;
        const totalReal = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah), 0);
        const sisaStage = totalDanaKelola - totalReal;
        y = drawReportsKpiStrip(y, [
          { label: 'Total Dana Dikelola', value: fmtRp(totalDanaKelola), accent: '#14532D' },
          { label: 'Total Realisasi Belanja', value: fmtRp(totalReal), accent: '#0369A1' },
          { label: 'Sisa Dana Periode', value: fmtRp(sisaStage), accent: sisaStage < 0 ? '#B91C1C' : '#15803D' },
        ]);

        doc.rect(left, y, width, 54).fillAndStroke('#F8FAFC', '#CBD5E1');
        doc.fillColor('#0F172A').font('Helvetica').fontSize(9.5).text('Yang bertanda tangan di bawah ini:', left + 12, y + 8);
        doc.font('Helvetica-Bold').text('Nama', left + 18, y + 23, { width: 70 });
        doc.font('Helvetica').text(`:  ${profil?.nama_kepala || '..............................'}`, left + 92, y + 23);
        doc.font('Helvetica-Bold').text('Jabatan', left + 18, y + 37, { width: 70 });
        doc.font('Helvetica').text(`:  ${getKepalaLabel(profil)} ${profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')}`, left + 92, y + 37);
        y += 66;

        const periodeTxt = `${stage.periodeLong}`;
        const danaTxt = saldoAwal > 0 ? `${fmtRp(totalDanaKelola)} (termasuk saldo lanjutan Tahap I sebesar ${fmtRp(saldoAwal)})` : fmtRp(totalDanaKelola);
        const stmt = isPkbm
          ? `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOP Kesetaraan / BOSP ARKAS ${periodeTxt} mengacu Permendikdasmen Nomor 8 Tahun 2026 sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`
          : isSmk
            ? `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS / BOSP SMK ARKAS ${periodeTxt} sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`
            : `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS Madrasah ${periodeTxt} sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`;
        doc.font('Helvetica').fontSize(10);
        const stmtH = doc.heightOfString(stmt, { width: width - 24, align: 'justify', lineGap: 4 });
        doc.rect(left, y, width, stmtH + 24).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#0F172A').text(stmt, left + 12, y + 12, { width: width - 24, align: 'justify', lineGap: 4 });
        y += stmtH + 42;
        drawSignatures(doc, profil, lpjData?.tanggalIso || stage.closingDateIso, y, {
          label: isPkbm ? 'Ketua Komite PKBM,' : isSmk ? 'Komite Sekolah,' : 'Komite Madrasah,',
          name: profil?.nama_komite || '( .............................. )',
        });
      }
    }

    // 4b. KERTAS KERJA ARKAS 2026 (Permendikdasmen No. 8 Tahun 2026)
    if (selected.has('ARKAS_RKAS')) {
      const arkasStartIdx = doc.bufferedPageRange().count;
      renderArkasSectionOnPdfDoc(db, doc, jenjangId, false, tahun, stage.tahap);
      tocEntries.push({
        title: `2b. Kertas Kerja RKAS & 12 Tahapan ARKAS ${tahun} (${stage.shortLabel})`,
        pageIndex: arkasStartIdx,
      });
    }

    // 5. PENERIMAAN DANA
    if (selected.has('PENERIMAAN')) {
      let y = startEditorialSection(
        isPkbm ? `3. Rincian Pagu & Penerimaan Dana BOSP (${stage.shortLabel})` : `3. Rincian Pagu & Penerimaan / Pencairan Dana BOS (${stage.shortLabel})`,
        `Tahun Anggaran ${tahun} · Periode: ${stage.periodeLong}`
      );
      const totalPagu = pagus.reduce((s, p) => s + Number(p.pagu || 0), 0);
      const totalCairStage = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
      const totalCairAll = allPencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
      y = drawReportsKpiStrip(y, [
        { label: `Pagu Tahun ${tahun}`, value: fmtRp(totalPagu), accent: '#0F172A' },
        { label: `Pencairan ${stage.shortLabel}`, value: fmtRp(totalCairStage), accent: '#14532D' },
        ...(stage.tahap !== 'TAHUNAN'
          ? [{ label: `Total Cair Tahun ${tahun}`, value: fmtRp(totalCairAll), accent: '#15803D' }]
          : []),
        { label: 'Sisa Pagu Belum Cair', value: fmtRp(totalPagu - totalCairAll), accent: '#0369A1' },
      ]);

      const cols = [26, 85, 95, 70, 120, 115];
      const hdrs = ['No', 'Tahap', 'Nomor SP2D/Bukti', 'Tanggal', 'Bank / Rekening', 'Jumlah'];
      const drawPenerimaanHdr = (yy: number) => {
        doc.rect(left, yy, width, 22).fill('#14532D');
        let cx = left;
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
        hdrs.forEach((h, i) => {
          doc.text(h, cx + 4, yy + 7, { width: cols[i] - 8, align: i === 5 ? 'right' : 'left' });
          cx += cols[i];
        });
        return yy + 22;
      };
      y = drawPenerimaanHdr(y);

      if (pencairans.length === 0) {
        doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Belum ada pencairan dana diterima pada periode ini.', left + 6, y + 7, { width: width - 12, align: 'center' });
        y += 24;
      } else {
        pencairans.forEach((p, idx) => {
          doc.font('Helvetica').fontSize(8);
          const hSp2d = doc.heightOfString(String(p.nomor_sp2d || '-'), { width: cols[2] - 8 });
          const hBank = doc.heightOfString(String(p.bank_tujuan || '-'), { width: cols[4] - 8 });
          const rowH = Math.max(20, Math.max(hSp2d, hBank) + 8);
          if (y + rowH > doc.page.height - 64) {
            doc.addPage({ size: F4_PORTRAIT, margin: 42 });
            y = drawPenerimaanHdr(42);
          }
          doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
          doc.fillColor('#0F172A').font('Helvetica').fontSize(8);
          let x = left;
          const vals = [String(idx + 1), p.tahap, p.nomor_sp2d || '-', fmtTgl(p.tanggal_pencairan), `${p.bank_tujuan || '-'}`, fmtRp(p.jumlah)];
          vals.forEach((v, i) => {
            doc.text(v, x + 4, y + 6, { width: cols[i] - 8, align: i === 5 ? 'right' : 'left' });
            x += cols[i];
          });
          y += rowH;
        });
        doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
        doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8.5);
        doc.text('TOTAL DANA DITERIMA', left + 6, y + 7, { width: width - cols[5] - 12 });
        doc.text(fmtRp(totalCairStage), left + width - cols[5] + 4, y + 7, { width: cols[5] - 8, align: 'right' });
      }
    }

    // 6. ALOKASI & REALISASI
    if (selected.has('ALOKASI') || selected.has('REALISASI')) {
      let y = startEditorialSection(
        `4. Rencana Alokasi & Realisasi Anggaran (${stage.shortLabel})`,
        `Perbandingan Pagu Pos Anggaran dan Serapan Belanja · Periode ${stage.periodeLong}`
      );
      const totAng = alokasis.reduce((s, a) => s + Number(a.jumlah_anggaran || 0), 0);
      const totReal = alokasis.reduce((s, a) => s + Number(a.realisasi || 0), 0);
      const totSisa = totAng - totReal;
      const totPct = totAng > 0 ? ((totReal / totAng) * 100).toFixed(1) : '0.0';
      y = drawReportsKpiStrip(y, [
        { label: 'Total Alokasi Anggaran', value: fmtRp(totAng), accent: '#0F172A' },
        { label: `Realisasi (${stage.shortLabel})`, value: fmtRp(totReal), accent: '#14532D' },
        { label: 'Sisa Anggaran & Serapan', value: `${fmtRp(totSisa)} (${totPct}%)`, accent: '#0369A1' },
      ]);

      const cols = [24, 62, 150, 82, 82, 72, 39];
      const hdrs = ['No', 'Kode', 'Kegiatan / Komponen', 'Anggaran', 'Realisasi', 'Sisa', '%'];
      const drawAlokasiHdr = (yy: number) => {
        doc.rect(left, yy, width, 22).fill('#14532D');
        let cx = left;
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
        hdrs.forEach((h, i) => {
          doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i >= 3 ? 'right' : 'left' });
          cx += cols[i];
        });
        return yy + 22;
      };
      y = drawAlokasiHdr(y);

      if (alokasis.length === 0) {
        doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Belum ada pos alokasi anggaran pada tahun ini.', left + 6, y + 7, { width: width - 12, align: 'center' });
      } else {
        alokasis.forEach((a, idx) => {
          doc.font('Helvetica').fontSize(7.5);
          const kegStr = String(a.nama_kegiatan || '-');
          const kodeStr = String(a.kode_anggaran || '-');
          const hKeg = doc.heightOfString(kegStr, { width: cols[2] - 6, lineGap: 1.5 });
          const hKode = doc.heightOfString(kodeStr, { width: cols[1] - 6 });
          const rowH = Math.max(20, Math.max(hKeg, hKode) + 8);
          if (y + rowH > doc.page.height - 68) {
            doc.addPage({ size: F4_PORTRAIT, margin: 42 });
            y = drawAlokasiHdr(42);
          }
          const sisa = Number(a.jumlah_anggaran) - Number(a.realisasi);
          const pct = a.jumlah_anggaran > 0 ? ((a.realisasi / a.jumlah_anggaran) * 100).toFixed(1) : '0.0';
          doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
          doc.fillColor('#0F172A').font('Helvetica').fontSize(7.5);
          let x = left;
          const vals = [String(idx + 1), kodeStr, kegStr, fmtRp(a.jumlah_anggaran), fmtRp(a.realisasi), fmtRp(sisa), `${pct}%`];
          vals.forEach((v, i) => {
            doc.text(v, x + 3, y + 5, { width: cols[i] - 6, align: i >= 3 ? 'right' : 'left', lineGap: 1.5 });
            x += cols[i];
          });
          y += rowH;
        });
        if (y + 24 > doc.page.height - 54) {
          doc.addPage({ size: F4_PORTRAIT, margin: 42 });
          y = drawAlokasiHdr(42);
        }
        doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
        doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8);
        const spanW = cols[0] + cols[1] + cols[2];
        doc.text('TOTAL ALOKASI & REALISASI', left + 6, y + 7, { width: spanW - 12 });
        let tx = left + spanW;
        [fmtRp(totAng), fmtRp(totReal), fmtRp(totSisa), `${totPct}%`].forEach((v, idx2) => {
          doc.text(v, tx + 3, y + 7, { width: cols[3 + idx2] - 6, align: 'right' });
          tx += cols[3 + idx2];
        });
      }
    }

    // Helper editorial untuk buku pembantu (KAS, BANK, PAJAK)
    const renderLedgerSection = (title: string, rows: any[], isTax = false) => {
      let y = startEditorialSection(
        title,
        `${profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')} · Periode ${stage.periodeLong}`
      );
      const totIn = rows.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
      const totOut = rows.reduce((s, r) => s + Number(r.pengeluaran || 0), 0);
      const lastSaldo = rows.length ? Number(rows[rows.length - 1].saldo || 0) : 0;
      y = drawReportsKpiStrip(y, [
        { label: isTax ? 'Total Pungutan Pajak' : 'Total Penerimaan / Masuk', value: fmtRp(totIn), accent: '#14532D' },
        { label: isTax ? 'Total Setor Pajak (NTPN)' : 'Total Pengeluaran / Keluar', value: fmtRp(totOut), accent: '#0369A1' },
        { label: isTax ? 'Sisa Pajak Belum Setor' : 'Saldo Akhir Buku', value: fmtRp(lastSaldo), accent: lastSaldo > 0 && isTax ? '#B45309' : '#0F172A' },
      ]);

      const cols = [24, 60, 78, 154, 65, 65, 65];
      const hdrs = ['No', 'Tanggal', 'No. Bukti', 'Uraian', isTax ? 'Pungut' : 'Masuk', isTax ? 'Setor' : 'Keluar', 'Saldo'];
      const drawLedgerHdr = (yy: number) => {
        doc.rect(left, yy, width, 22).fill('#14532D');
        let cx = left;
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
        hdrs.forEach((h, i) => {
          doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i >= 4 ? 'right' : 'left' });
          cx += cols[i];
        });
        return yy + 22;
      };
      y = drawLedgerHdr(y);

      if (rows.length === 0) {
        doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Belum ada catatan pada buku ini.', left + 6, y + 7, { width: width - 12, align: 'center' });
        return;
      }

      rows.forEach((r, idx) => {
        doc.font('Helvetica').fontSize(7.2);
        const noBuktiStr = String(r.nomor_bukti || '-');
        const uraianStr = String(r.uraian || '-');
        const hBukti = doc.heightOfString(noBuktiStr, { width: cols[2] - 6 });
        const hUraian = doc.heightOfString(uraianStr, { width: cols[3] - 6, lineGap: 1.4 });
        const rowH = Math.max(19, Math.max(hBukti, hUraian) + 8);
        if (y + rowH > doc.page.height - 68) {
          doc.addPage({ size: F4_PORTRAIT, margin: 42 });
          y = drawLedgerHdr(42);
        }
        doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
        doc.fillColor('#0F172A').font('Helvetica').fontSize(7.2);
        let x = left;
        const vals = [
          String(idx + 1),
          fmtTgl(r.tanggal),
          noBuktiStr,
          uraianStr,
          fmtRp(r.penerimaan),
          fmtRp(r.pengeluaran),
          fmtRp(r.saldo),
        ];
        vals.forEach((v, i) => {
          doc.text(v, x + 3, y + 5, { width: cols[i] - 6, align: i >= 4 ? 'right' : 'left', lineGap: 1.4 });
          x += cols[i];
        });
        y += rowH;
      });

      if (y + 24 > doc.page.height - 54) {
        doc.addPage({ size: F4_PORTRAIT, margin: 42 });
        y = drawLedgerHdr(42);
      }
      doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
      doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(7.5);
      const spanW = cols[0] + cols[1] + cols[2] + cols[3];
      doc.text('JUMLAH TOTAL', left + 6, y + 7, { width: spanW - 12 });
      let tx = left + spanW;
      doc.text(fmtRp(totIn), tx + 3, y + 7, { width: cols[4] - 6, align: 'right' });
      tx += cols[4];
      doc.text(fmtRp(totOut), tx + 3, y + 7, { width: cols[5] - 6, align: 'right' });
      tx += cols[5];
      doc.text(fmtRp(lastSaldo), tx + 3, y + 7, { width: cols[6] - 6, align: 'right' });
    };

    if (selected.has('BKU')) {
      const bkuSheet = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, stage.tahap);
      doc.addPage({ size: F4_LANDSCAPE, margin: 28 });
      tocEntries.push({ title: `5. Buku Kas Umum (BKU) — ${stage.shortLabel} (F4 Landscape)`, pageIndex: currentPageIndex() });
      renderBkuTAccountOnPdfDoc(doc, bkuSheet, F4_LANDSCAPE, 28);
    }
    if (selected.has('KAS')) renderLedgerSection(`6. Buku Pembantu Kas Tunai (${stage.shortLabel})`, kasRows);
    if (selected.has('BANK')) renderLedgerSection(`7. Buku Pembantu Bank (${stage.shortLabel})`, bankRows);
    if (selected.has('PAJAK')) {
      renderLedgerSection(`8. Buku Pembantu Pajak (${stage.shortLabel})`, mappedPajakData.mappedLedger, true);
    }

    // TRANSAKSI REKAP
    if (selected.has('TRANSAKSI')) {
      let y = startEditorialSection(
        `9. Rekapitulasi Transaksi Keuangan (${stage.shortLabel})`,
        `Periode: ${stage.periodeLong} · Urutan Kronologis BKU`
      );
      const totMasukTrx = trxs.filter((t) => t.jenis_transaksi === 'PENERIMAAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
      const totKeluarTrx = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
      y = drawReportsKpiStrip(y, [
        { label: 'Total Transaksi Aktif', value: `${trxs.length} Transaksi`, accent: '#0F172A' },
        { label: 'Total Pengeluaran', value: fmtRp(totKeluarTrx), accent: '#14532D' },
        { label: 'Total Penerimaan Lain', value: fmtRp(totMasukTrx), accent: '#0369A1' },
      ]);

      const cols = [22, 60, 74, 150, 82, 50, 73];
      const hdrs = ['No', 'Tanggal', 'Nomor', 'Uraian', 'Kategori', 'Metode', 'Jumlah'];
      const drawTrxHdr = (yy: number) => {
        doc.rect(left, yy, width, 22).fill('#14532D');
        let cx = left;
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5);
        hdrs.forEach((h, i) => {
          doc.text(h, cx + 3, yy + 7, { width: cols[i] - 6, align: i === 6 ? 'right' : 'left' });
          cx += cols[i];
        });
        return yy + 22;
      };
      y = drawTrxHdr(y);

      if (trxs.length === 0) {
        doc.rect(left, y, width, 24).fillAndStroke('#FFFFFF', '#CBD5E1');
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8.5).text('Belum ada transaksi pada periode ini.', left + 6, y + 7, { width: width - 12, align: 'center' });
      } else {
        trxs.forEach((t, idx) => {
          doc.font('Helvetica').fontSize(7.2);
          const urStr = String(t.uraian || '-');
          const katStr = String(t.nama_kategori || t.jenis_transaksi || '-');
          const hUr = doc.heightOfString(urStr, { width: cols[3] - 6, lineGap: 1.4 });
          const hKat = doc.heightOfString(katStr, { width: cols[4] - 6, lineGap: 1.4 });
          const rowH = Math.max(20, Math.max(hUr, hKat) + 8);
          if (y + rowH > doc.page.height - 68) {
            doc.addPage({ size: F4_PORTRAIT, margin: 42 });
            y = drawTrxHdr(42);
          }
          doc.rect(left, y, width, rowH).fillAndStroke(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC', '#CBD5E1');
          doc.fillColor('#0F172A').font('Helvetica').fontSize(7.2);
          let x = left;
          const vals = [
            String(idx + 1),
            fmtTgl(t.tanggal),
            String(t.nomor_transaksi || '-'),
            urStr,
            katStr,
            String(t.metode_pembayaran || '-'),
            fmtRp(t.total_dibayar || t.jumlah),
          ];
          vals.forEach((v, i) => {
            doc.text(v, x + 3, y + 5, { width: cols[i] - 6, align: i === 6 ? 'right' : 'left', lineGap: 1.4 });
            x += cols[i];
          });
          y += rowH;
        });
        if (y + 24 > doc.page.height - 54) {
          doc.addPage({ size: F4_PORTRAIT, margin: 42 });
          y = drawTrxHdr(42);
        }
        doc.rect(left, y, width, 22).fillAndStroke('#DCFCE7', '#86EFAC');
        doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(8);
        doc.text(`TOTAL PENGELUARAN PERIODE (${stage.shortLabel})`, left + 6, y + 7, { width: width - cols[6] - 12 });
        doc.text(fmtRp(totKeluarTrx), left + width - cols[6] + 3, y + 7, { width: cols[6] - 6, align: 'right' });
      }
    }

    // HELPER: RENDER DOKUMEN PENDUKUNG PADA HALAMAN F4 PORTRAIT DENGAN FORMAT SAMA SEPERTI KWITANSI
    let dokumenTocAdded = false;
    const renderDokumenPageLikeKwitansi = (d: any) => {
      doc.addPage({ size: F4_PORTRAIT, margin: 34 });
      if (!dokumenTocAdded) {
        tocEntries.push({ title: '11. Lampiran Dokumen Pendukung & Foto (Format F4 Portrait)', pageIndex: currentPageIndex() });
        dokumenTocAdded = true;
      }
      const m = 34;
      const outerW = doc.page.width - m * 2;
      const outerH = doc.page.height - m * 2;
      const innerM = 7;
      const boxX = m + innerM;
      const boxW = outerW - innerM * 2;

      doc
        .save()
        .rect(m, m, outerW, outerH)
        .lineWidth(0.9)
        .strokeColor('#1E293B')
        .dash(6, { space: 2.5 })
        .stroke()
        .undash()
        .restore();

      const hdrY = m + innerM;
      const hdrH = 48;
      doc.rect(boxX, hdrY, boxW, hdrH).lineWidth(0.85).strokeColor('#1E293B').stroke();

      const jenisLbl = String(d.jenis_dokumen || 'DOKUMEN PENDUKUNG').replace(/_/g, ' ');
      doc
        .fillColor('#0F172A')
        .font('Times-Bold')
        .fontSize(13)
        .text('DOKUMEN PENDUKUNG', boxX + 10, hdrY + 6, { width: boxW - 170 });
      doc
        .fillColor('#334155')
        .font('Helvetica')
        .fontSize(8)
        .text(
          `${jenisLbl}${d.uraian ? ` — ${String(d.uraian)}` : ''}`,
          boxX + 10,
          hdrY + 23,
          { width: boxW - 170, height: 22, ellipsis: true }
        );

      const metaX = boxX + boxW - 155;
      doc
        .fillColor('#0F172A')
        .font('Times-Italic')
        .fontSize(9.5)
        .text(`Tgl. ${fmtTgl(d.tanggal)}`, metaX, hdrY + 8, { width: 145, align: 'right' })
        .text(`Ref: ${d.nomor_transaksi || '-'}`, metaX, hdrY + 24, { width: 145, align: 'right' });

      const bodyY = hdrY + hdrH + 6;
      const bodyH = outerH - innerM * 2 - hdrH - 6;
      doc.rect(boxX, bodyY, boxW, bodyH).lineWidth(0.85).strokeColor('#1E293B').stroke();

      const contentX = boxX + 10;
      const contentY = bodyY + 10;
      const contentW = boxW - 20;
      const contentH = bodyH - 20;

      const fp = resolveLocalFile(d.lokasi_file);
      if (fp && isImageFile(fp)) {
        try {
          doc.image(fp, contentX, contentY, { fit: [contentW, contentH], align: 'center', valign: 'center' });
        } catch {
          doc
            .fillColor('#334155')
            .font('Helvetica-Oblique')
            .fontSize(9.5)
            .text(`File gambar tidak dapat dimuat: ${d.nama_file || '-'}`, contentX, contentY + 20, { width: contentW, align: 'center' });
        }
      } else if (fp && path.extname(fp).toLowerCase() === '.pdf') {
        pdfAttachmentMerges.push({
          placeholderPageIndex: currentPageIndex(),
          filePath: fp,
          dok: d,
        });
        doc
          .fillColor('#334155')
          .font('Helvetica')
          .fontSize(10)
          .text(`Dokumen PDF Terlampir: ${d.nama_file || '-'}`, contentX, contentY + 30, { width: contentW, align: 'center' });
      } else {
        doc
          .fillColor('#334155')
          .font('Helvetica')
          .fontSize(10)
          .text(
            `Lampiran Dokumen: ${d.nama_file || '-'}${d.keterangan ? `\nKeterangan: ${d.keterangan}` : ''}`,
            contentX,
            contentY + 30,
            { width: contentW, align: 'center' }
          );
      }
    };

    // HELPER: RENDER NOTA PEMBELIAN (F4 PORTRAIT - MONOKROM NETRAL DENGAN DYNAMIC ROW HEIGHT)
    let notaTocAdded = false;
    const renderNotaPage = (n: any) => {
      doc.addPage({ size: F4_PORTRAIT, margin: 42 });
      if (!notaTocAdded) {
        tocEntries.push({ title: '12. Lampiran Semua Nota Pembelian (F4 Portrait)', pageIndex: currentPageIndex() });
        notaTocAdded = true;
      }
      let y = drawKopMadrasah(doc, profil, 34, true);
      doc
        .fillColor('#334155')
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text('SALINAN RINCIAN TRANSAKSI INTERNAL APLIKASI (BUKAN PENGGANTI NOTA ASLI PEMASOK)', left, y, {
          width,
          align: 'center',
        });
      y += 16;
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(13).text('RINCIAN NOTA PEMBELIAN', left, y, { width, align: 'center' });
      y += 20;

      doc.rect(left, y, width, 48).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
      doc.text(`Pemasok / Toko : ${n.nama_toko}`, left + 8, y + 6, { width: width / 2 - 12 });
      doc.text(`Nomor Nota     : ${n.nomor_nota}`, left + width / 2 + 4, y + 6, { width: width / 2 - 12 });
      doc.text(`Alamat Toko    : ${n.alamat_toko || '-'}`, left + 8, y + 20, { width: width / 2 - 12 });
      doc.text(`Tanggal        : ${fmtTgl(n.tanggal)}`, left + width / 2 + 4, y + 20, { width: width / 2 - 12 });
      doc.text(`Pembeli        : ${n.nama_pembeli}`, left + 8, y + 34, { width: width / 2 - 12 });
      doc.text(`Ref. Transaksi : ${n.nomor_transaksi}`, left + width / 2 + 4, y + 34, { width: width / 2 - 12 });
      y += 58;

      const notaItems = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(n.transaksi_id) as any[];
      const cols = [26, 178, 42, 52, 72, 62, width - 432];
      const hdrs = ['No', 'Nama Barang / Jasa', 'Vol', 'Satuan', 'Harga Satuan', 'Diskon', 'Subtotal'];
      const drawNotaHdr = (yy: number) => {
        doc.rect(left, yy, width, 22).fillAndStroke('#E2E8F0', '#334155');
        let cx = left;
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
        hdrs.forEach((h, hIdx) => {
          doc.text(h, cx + 4, yy + 7, { width: cols[hIdx] - 8, align: hIdx >= 4 || hIdx === 2 ? 'right' : 'left' });
          cx += cols[hIdx];
        });
        return yy + 22;
      };
      y = drawNotaHdr(y);

      notaItems.forEach((it, itemIdx) => {
        doc.font('Helvetica').fontSize(8.2);
        const hNama = doc.heightOfString(String(it.nama_barang || '-'), { width: cols[1] - 8 });
        const rowH = Math.max(20, hNama + 8);
        if (y + rowH > doc.page.height - 150) {
          doc.addPage({ size: F4_PORTRAIT, margin: 42 });
          y = drawNotaHdr(42);
        }
        const bg = itemIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        doc.rect(left, y, width, rowH).fillAndStroke(bg, '#CBD5E1');
        doc.fillColor('#0F172A').font('Helvetica').fontSize(8.2);
        let x = left;
        const vals = [
          String(itemIdx + 1),
          String(it.nama_barang || '-'),
          String(it.volume),
          String(it.satuan || '-'),
          fmtRp(it.harga_satuan),
          fmtRp(it.diskon),
          fmtRp(it.subtotal),
        ];
        vals.forEach((v, cIdx) => {
          doc.text(v, x + 4, y + 6, { width: cols[cIdx] - 8, align: cIdx >= 4 || cIdx === 2 ? 'right' : 'left' });
          x += cols[cIdx];
        });
        y += rowH;
      });

      y += 12;
      const sumX = left + width - 210;
      doc.font('Helvetica').fontSize(9.5);
      doc.text('Subtotal', sumX, y).text(fmtRp(n.subtotal), sumX + 90, y, { width: 120, align: 'right' });
      y += 15;
      doc.text('Diskon', sumX, y).text(fmtRp(n.diskon), sumX + 90, y, { width: 120, align: 'right' });
      y += 15;
      doc.text('Pajak', sumX, y).text(fmtRp(n.pajak), sumX + 90, y, { width: 120, align: 'right' });
      y += 16;
      doc.rect(sumX - 4, y - 3, 214, 22).fillAndStroke('#F1F5F9', '#334155');
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10.5);
      doc.text('TOTAL', sumX, y + 2).text(fmtRp(n.total), sumX + 90, y + 2, { width: 120, align: 'right' });

      y += 42;
      if (y > doc.page.height - 95) {
        doc.addPage({ size: F4_PORTRAIT, margin: 42 });
        y = 48;
      }
      doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
      doc.text('Penjual / Toko,', left + 20, y, { width: 160, align: 'center' });
      doc.text('Pembeli / Bendahara,', left + width - 180, y, { width: 160, align: 'center' });
      y += 50;
      doc.font('Helvetica-Bold');
      doc.text(n.nama_toko, left + 20, y, { width: 160, align: 'center' });
      doc.text(n.nama_pembeli, left + width - 180, y, { width: 160, align: 'center' });
    };

    // SEQUENTIAL PAKET PER-TRANSAKSI (KRONOLOGIS BKU):
    // Kwitansi -> Nota -> Dokumen Pendukung (Nota Asli / Bukti Transfer / Foto Kegiatan / Foto Barang)
    // -> Lampiran Kegiatan terkait (Undangan -> Notulen -> Daftar Hadir -> Surat Tugas -> Berita Acara)
    // -> Daftar Penerimaan Honor/Transport per transaksi + SK Ustadz KHUSUS penerima transaksi honor tersebut
    const renderedKwitansiIds = new Set<number>();
    const renderedNotaIds = new Set<number>();
    const renderedDokIds = new Set<number>();
    const renderedLampiranIds = new Set<number>();
    const renderedSkUstadzIds = new Set<number>();
    let kwitansiTocAdded = false;
    let honorTocAdded = false;
    let lampiranTocAdded = false;
    let skUstadzTocAdded = false;
    let honorTrxCount = 0;

    const wantsAnyPacketSection =
      selected.has('KWITANSI') ||
      selected.has('NOTA') ||
      selected.has('DOKUMEN') ||
      selected.has('LAMPIRAN_KEGIATAN') ||
      selected.has('HONOR_USTADZ') ||
      selected.has('SK_USTADZ');

    if (wantsAnyPacketSection) {
      for (const t of trxs) {
        const tid = Number(t.id);

        if (selected.has('KWITANSI')) {
          const trxKwts = kwitansisByTrx.get(tid) || [];
          for (const k of trxKwts) {
            renderedKwitansiIds.add(Number(k.id));
            doc.addPage({ size: F4_PORTRAIT, margin: 34 });
            if (!kwitansiTocAdded) {
              tocEntries.push({ title: '10. Lampiran Paket Bukti SPJ Kronologis (Kwitansi, Nota, Foto, Honor & SK)', pageIndex: currentPageIndex() });
              kwitansiTocAdded = true;
            }
            renderKwitansiOnPdfDoc(doc, k, profil, 34, 34);
          }
        }

        if (selected.has('NOTA')) {
          const trxNotas = notasByTrx.get(tid) || [];
          for (const n of trxNotas) {
            renderedNotaIds.add(Number(n.id));
            renderNotaPage(n);
          }
        }

        if (selected.has('DOKUMEN')) {
          const trxDoks = doksByTransaksi.get(tid) || [];
          for (const d of trxDoks) {
            renderedDokIds.add(Number(d.id));
            renderDokumenPageLikeKwitansi(d);
          }
        }

        if (selected.has('LAMPIRAN_KEGIATAN')) {
          const linkedLks = getLampiranForTransaksi(db, t).filter(
            (lk) => stage.matchesDate(lk.tanggal) || stage.tahap === 'TAHUNAN'
          );
          for (const lk of linkedLks) {
            renderedLampiranIds.add(Number(lk.id));
          }
          for (const grpLk of groupLampiranRowsForExport(linkedLks)) {
            const lkIdx = doc.bufferedPageRange().count;
            renderLampiranKegiatanPagesOnPdfDoc(db, doc, grpLk, true);
            if (!lampiranTocAdded) {
              tocEntries.push({
                title: '16. Lampiran Kegiatan (Undangan, Notulen, Daftar Hadir, Surat Tugas & Berita Acara)',
                pageIndex: lkIdx,
              });
              lampiranTocAdded = true;
            }
          }
        }

        if (isHonorTransaction(t)) {
          honorTrxCount++;
          const recipients = resolveHonorRecipientsForTrx(db, t);
          if (selected.has('HONOR_USTADZ')) {
            const honorIdx = doc.bufferedPageRange().count;
            renderTandaTerimaHonorForTrxOnPdfDoc(db, doc, t, recipients, true);
            if (!honorTocAdded) {
              tocEntries.push({
                title: isPkbm ? '13. Daftar Penerimaan Honorarium Tutor PKBM' : '13. Daftar Penerimaan Honorarium Ustadz / Guru',
                pageIndex: honorIdx,
              });
              honorTocAdded = true;
            }
          }
          if (selected.has('SK_USTADZ') && lpjData) {
            const matchedSks = matchSkUstadzForRecipients(allSkUstadz, recipients);
            for (const sk of matchedSks) {
              if (renderedSkUstadzIds.has(Number(sk.ustadz_id))) continue;
              renderedSkUstadzIds.add(Number(sk.ustadz_id));
              const skPageIdx = doc.bufferedPageRange().count;
              doc.addPage({ size: F4_PORTRAIT, margin: 48 });
              if (!skUstadzTocAdded) {
                tocEntries.push({
                  title: isPkbm ? '17. Lampiran SK Pengangkatan Tutor Penerima Honor (Yayasan)' : '17. Lampiran SK Pengangkatan Guru / Ustadz Penerima Honor (Yayasan)',
                  pageIndex: skPageIdx,
                });
                skUstadzTocAdded = true;
              }
              renderSkUstadzOnPdfDoc(doc, sk, lpjData);
            }
          }
        }
      }
    }

    // Sisa item belum tertaut langsung ke transaksi tertentu (tetap urut tanggal)
    if (selected.has('KWITANSI')) {
      const remKwts = kwitansis.filter((k) => !renderedKwitansiIds.has(Number(k.id)));
      for (const k of remKwts) {
        renderedKwitansiIds.add(Number(k.id));
        doc.addPage({ size: F4_PORTRAIT, margin: 34 });
        if (!kwitansiTocAdded) {
          tocEntries.push({ title: '10. Lampiran Semua Kwitansi Pembayaran (F4 Portrait)', pageIndex: currentPageIndex() });
          kwitansiTocAdded = true;
        }
        renderKwitansiOnPdfDoc(doc, k, profil, 34, 34);
      }
      if (kwitansis.length === 0) {
        const y = startEditorialSection('10. Lampiran Semua Kwitansi Pembayaran (F4 Portrait)', `Periode: ${stage.periodeLong}`);
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(9.5).text('Belum ada kwitansi yang diterbitkan.', left, y);
      }
    }

    if (selected.has('DOKUMEN')) {
      const remainingDoks = doks.filter((d) => !renderedDokIds.has(Number(d.id)));
      for (const d of remainingDoks) {
        renderedDokIds.add(Number(d.id));
        renderDokumenPageLikeKwitansi(d);
      }
      if (renderedDokIds.size === 0) {
        doc.addPage({ size: F4_PORTRAIT, margin: 34 });
        if (!dokumenTocAdded) {
          tocEntries.push({ title: '11. Lampiran Dokumen Pendukung & Foto (Format F4 Portrait)', pageIndex: currentPageIndex() });
          dokumenTocAdded = true;
        }
        doc
          .fillColor('#334155')
          .font('Helvetica-Oblique')
          .fontSize(9.5)
          .text('Belum ada dokumen bukti pendukung yang diunggah.', 34, 48);
      }
    }

    if (selected.has('NOTA')) {
      const remainingNotas = notas.filter((n) => !renderedNotaIds.has(Number(n.id)));
      for (const n of remainingNotas) {
        renderedNotaIds.add(Number(n.id));
        renderNotaPage(n);
      }
      if (notas.length === 0) {
        doc.addPage({ size: F4_PORTRAIT, margin: 42 });
        if (!notaTocAdded) {
          tocEntries.push({ title: '12. Lampiran Semua Nota Pembelian (F4 Portrait)', pageIndex: currentPageIndex() });
          notaTocAdded = true;
        }
        let y = drawKopMadrasah(doc, profil, 34, true);
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text('LAMPIRAN SEMUA NOTA PEMBELIAN (F4 PORTRAIT)', left, y, { width });
        doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(9.5).text('Belum ada salinan nota pembelian.', left, y + 22);
      }
    }

    if (selected.has('LAMPIRAN_KEGIATAN')) {
      const remLampiran = lampiranKegRows.filter((lk) => !renderedLampiranIds.has(Number(lk.id)));
      for (const lk of remLampiran) {
        renderedLampiranIds.add(Number(lk.id));
      }
      for (const grpLk of groupLampiranRowsForExport(remLampiran)) {
        const lkStartIdx = doc.bufferedPageRange().count;
        renderLampiranKegiatanPagesOnPdfDoc(db, doc, grpLk, true);
        if (!lampiranTocAdded) {
          tocEntries.push({
            title: '16. Lampiran Kegiatan (Undangan, Notulen, Daftar Hadir, Surat Tugas & Berita Acara)',
            pageIndex: lkStartIdx,
          });
          lampiranTocAdded = true;
        }
      }
    }

    // Fallback daftar honor & SK bila tidak ada transaksi honor yang tercatat
    if (selected.has('HONOR_USTADZ') && honorTrxCount === 0) {
      const honorStartIdx = doc.bufferedPageRange().count;
      renderHonorUstadzPagesOnPdfDoc(db, doc, stage.label, jenjangId, true, tahun);
      if (!honorTocAdded) {
        tocEntries.push({
          title: isPkbm ? '13. Daftar Penerimaan Honorarium Tutor PKBM' : '13. Daftar Penerimaan Honorarium Ustadz / Guru',
          pageIndex: honorStartIdx,
        });
        honorTocAdded = true;
      }
    }

    if (selected.has('SK_USTADZ') && lpjData && honorTrxCount === 0) {
      allSkUstadz.forEach((sk, idx) => {
        const skPageIdx = doc.bufferedPageRange().count;
        doc.addPage({ size: F4_PORTRAIT, margin: 48 });
        if (idx === 0 && !skUstadzTocAdded) {
          tocEntries.push({
            title: isPkbm ? '17. Lampiran SK Pengangkatan Tutor (Yayasan)' : '17. Lampiran SK Pengangkatan Guru / Ustadz (Yayasan)',
            pageIndex: skPageIdx,
          });
          skUstadzTocAdded = true;
        }
        renderSkUstadzOnPdfDoc(doc, sk, lpjData);
      });
    }

    // DAFTAR KEKURANGAN KELENGKAPAN SPJ (if incomplete and appendix/completeness pack requested)
    if (!completeness.lengkap && (hasAppendixSections || !hasLpjMaster)) {
      let y = startEditorialSection(
        '13. Daftar Kekurangan Kelengkapan SPJ',
        `Hasil Pemeriksaan Otomatis Kelengkapan Berkas SPJ (${stage.label})`,
        '#B91C1C'
      );
      y = drawReportsKpiStrip(y, [
        { label: 'Total Transaksi Diperiksa', value: `${completeness.totalTransaksi} Transaksi`, accent: '#0F172A' },
        { label: 'Transaksi Belum Lengkap', value: `${completeness.issues.length} Transaksi`, accent: '#B91C1C' },
        { label: 'Isian Profil Kurang', value: `${completeness.missingProfil.length} Field`, accent: '#B45309' },
      ]);
      doc.fillColor('#991B1B').font('Helvetica-Bold').fontSize(9).text(
        'Berdasarkan pemeriksaan otomatis sistem (termasuk Rule *1 Konsumsi/Rapat & Rule *2 Honor/Transport), lengkapi berkas berikut:',
        left,
        y,
        { width }
      );
      y += 26;
      if (completeness.missingProfil.length > 0) {
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Kelengkapan Profil Lembaga:', left, y);
        y += 14;
        doc.font('Helvetica').fontSize(8.5);
        for (const m of completeness.missingProfil) {
          doc.text(`• ${m}`, left + 10, y, { width: width - 16 });
          y += 14;
        }
        y += 8;
      }
      if (completeness.issues.length > 0) {
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text('Rincian Kekurangan per Transaksi:', left, y);
        y += 16;
        doc.font('Helvetica').fontSize(8.2);
        for (const iss of completeness.issues) {
          const lineTxt = `• ${iss.nomor_transaksi} (${fmtTgl(iss.tanggal)}) — ${iss.uraian}: ${iss.kekurangan.join('; ')}`;
          const hTxt = doc.heightOfString(lineTxt, { width: width - 20, lineGap: 1.5 });
          if (y + hTxt + 10 > doc.page.height - 54) {
            doc.addPage({ size: F4_PORTRAIT, margin: 42 });
            y = 42;
          }
          doc.rect(left, y, width, hTxt + 8).fillAndStroke('#FEF2F2', '#FECACA');
          doc.fillColor('#7F1D1D').text(lineTxt, left + 8, y + 4, { width: width - 16, lineGap: 1.5 });
          y += hTxt + 12;
        }
      }
    }

    if (selected.has('BA_KAS') && baKasRows.length > 0) {
      baKasRows.forEach((ba, idx) => {
        const baStartIdx = doc.bufferedPageRange().count;
        renderBaKasPagesOnPdfDoc(db, doc, ba, true);
        if (idx === 0) {
          tocEntries.push({
            title: '14. Berita Acara Pemeriksaan Kas & Rekonsiliasi Saldo',
            pageIndex: baStartIdx,
          });
        }
      });
    }

    if (selected.has('INVENTARIS')) {
      const invStartIdx = doc.bufferedPageRange().count;
      renderInventarisPagesOnPdfDoc(db, doc, jenjangId, true, tahun, stage.tahap);
      tocEntries.push({
        title: `15. Kartu Inventaris Barang / Aset (KIB TA ${tahun} — ${stage.shortLabel})`,
        pageIndex: invStartIdx,
      });
    }

    // LEMBAR PENGESAHAN
    if (selected.has('PENGESAHAN')) {
      let y = startEditorialSection(
        isPkbm
          ? `Lembar Pengesahan SPJ BOSP / ARKAS (${stage.shortLabel})`
          : `Lembar Pengesahan SPJ BOS (${stage.shortLabel})`,
        `${profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')} · Periode ${stage.periodeLong}`
      );
      const pengText = isPkbm
        ? `Laporan Pertanggungjawaban (SPJ) Dana BOP Kesetaraan / BOSP ARKAS ${profil?.nama_madrasah || 'PKBM Miftahul Ulum'} periode ${stage.periodeLong} ini disusun sesuai Permendikdasmen Nomor 8 Tahun 2026 dan pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi.`
        : `Laporan Pertanggungjawaban (SPJ) Dana BOS ${profil?.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum'} periode ${stage.periodeLong} ini disusun sesuai pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi.`;
      doc.font('Helvetica').fontSize(10);
      const pengH = doc.heightOfString(pengText, { width: width - 28, align: 'justify', lineGap: 4 });
      doc.rect(left, y, width, pengH + 28).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.rect(left, y, 4, pengH + 28).fill('#14532D');
      doc.fillColor('#0F172A').text(pengText, left + 16, y + 14, { width: width - 28, align: 'justify', lineGap: 4 });
      y += pengH + 46;
      drawSignatures(doc, profil, lpjData?.tanggalIso || stage.closingDateIso, y, {
        label: isPkbm ? 'Ketua Komite PKBM,' : isSmkProfil(profil) ? 'Ketua Komite Sekolah,' : 'Ketua Komite Madrasah,',
        name: profil?.nama_komite || '( .............................. )',
      });
    }

    // LAMPIRAN SK LEMBAGA: SK BENDAHARA & SK OPERATOR DAPODIK / EMIS (KEPALA LEMBAGA)
    if (selected.has('SK_LEMBAGA') && lpjData) {
      const skLembagaList = getAllSkLembaga(db, jenjangId, tahun);
      skLembagaList.forEach((sk, idx) => {
        const sklPageIdx = doc.bufferedPageRange().count;
        doc.addPage({ size: F4_PORTRAIT, margin: 48 });
        if (idx === 0) {
          tocEntries.push({
            title: isPkbm ? '18. Lampiran SK Bendahara & Operator Dapodik (PKBM)' : '18. Lampiran SK Bendahara & Operator EMIS (Madrasah)',
            pageIndex: sklPageIdx,
          });
        }
        renderSkLembagaOnPdfDoc(doc, sk, lpjData);
      });
    }

    // FILL DAFTAR ISI ON PAGE 2 (only in legacy mode without LPJ Master)
    if (tocPageIndex >= 0) {
      doc.switchToPage(tocPageIndex);
      let ty = drawKopMadrasah(doc, profil, 34);
      doc.fillColor('#14532D').font('Helvetica-Bold').fontSize(13).text(`DAFTAR ISI PAKET SPJ ${stage.label.toUpperCase()}`, left, ty, { width, align: 'center' });
      ty += 28;
      tocEntries.forEach((item) => {
        doc.fillColor('#0F172A').font('Helvetica').fontSize(10).text(item.title, left, ty, { width: width - 60 });
        doc.font('Helvetica-Bold').text(`Hal. ${item.pageIndex + 1}`, left + width - 55, ty, { width: 55, align: 'right' });
        doc.moveTo(left, ty + 15).lineTo(left + width, ty + 15).lineWidth(0.4).strokeColor('#CBD5E1').stroke();
        ty += 22;
      });
    }

    doc.end();
  });

  if (pdfAttachmentMerges.length === 0) {
    return { buffer, completeness };
  }

  // Sisipkan halaman file PDF Dokumen Pendukung tepat di posisinya (F4 Portrait margin 34, format Kwitansi)
  try {
    const outPdf = await PdfLibDocument.load(buffer);
    const helvBold = await outPdf.embedFont(StandardFonts.HelveticaBold);
    const helv = await outPdf.embedFont(StandardFonts.Helvetica);

    const sortedMerges = [...pdfAttachmentMerges].sort((a, b) => b.placeholderPageIndex - a.placeholderPageIndex);
    for (const item of sortedMerges) {
      try {
        const attachBytes = fs.readFileSync(item.filePath);
        const attachDoc = await PdfLibDocument.load(attachBytes, { ignoreEncryption: true });
        const srcPages = attachDoc.getPages();
        if (srcPages.length === 0) continue;

        const m = 34;
        const pageW = F4_PORTRAIT[0];
        const pageH = F4_PORTRAIT[1];
        const outerW = pageW - m * 2;
        const outerH = pageH - m * 2;
        const innerM = 7;
        const boxX = m + innerM;
        const boxW = outerW - innerM * 2;
        const hdrH = 44;
        const hdrTopY = pageH - m - innerM;
        const hdrBotY = hdrTopY - hdrH;
        const bodyBotY = m + innerM;
        const bodyH = hdrBotY - 6 - bodyBotY;

        for (let pIdx = 0; pIdx < srcPages.length; pIdx++) {
          const [embedded] = await outPdf.embedPages([srcPages[pIdx]]);
          const newPage = outPdf.insertPage(item.placeholderPageIndex + 1 + pIdx, [pageW, pageH]);

          // Bingkai luar & kotak header + body seperti Kwitansi
          newPage.drawRectangle({
            x: m,
            y: m,
            width: outerW,
            height: outerH,
            borderColor: rgb(0.118, 0.161, 0.231),
            borderWidth: 0.9,
            borderDashArray: [6, 2.5],
          });
          newPage.drawRectangle({
            x: boxX,
            y: hdrBotY,
            width: boxW,
            height: hdrH,
            borderColor: rgb(0.118, 0.161, 0.231),
            borderWidth: 0.85,
          });
          newPage.drawRectangle({
            x: boxX,
            y: bodyBotY,
            width: boxW,
            height: bodyH,
            borderColor: rgb(0.118, 0.161, 0.231),
            borderWidth: 0.85,
          });

          const jenisLbl = String(item.dok.jenis_dokumen || 'DOKUMEN PENDUKUNG').replace(/_/g, ' ');
          const pgSuffix = srcPages.length > 1 ? ` (Hal. ${pIdx + 1}/${srcPages.length})` : '';
          newPage.drawText(`DOKUMEN PENDUKUNG${pgSuffix}`, {
            x: boxX + 10,
            y: hdrTopY - 17,
            size: 12,
            font: helvBold,
            color: rgb(0.059, 0.09, 0.165),
          });
          newPage.drawText(`${jenisLbl} | Tgl. ${fmtTgl(item.dok.tanggal)} | Ref: ${item.dok.nomor_transaksi || '-'}`, {
            x: boxX + 10,
            y: hdrTopY - 33,
            size: 8.5,
            font: helv,
            color: rgb(0.2, 0.255, 0.333),
          });

          const availW = boxW - 16;
          const availH = bodyH - 16;
          const scale = Math.min(availW / embedded.width, availH / embedded.height);
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;
          const drawX = boxX + 8 + (availW - drawW) / 2;
          const drawY = bodyBotY + 8 + (availH - drawH) / 2;
          newPage.drawPage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
        }
        outPdf.removePage(item.placeholderPageIndex);
      } catch {
        // pertahankan halaman fallback bila PDF lampiran tidak valid
      }
    }

    const mergedBytes = await outPdf.save();
    return { buffer: Buffer.from(mergedBytes), completeness };
  } catch {
    return { buffer, completeness };
  }
}

export async function generateRekapExcel(
  db: Database.Database,
  jenjangId = 1,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  const stage = getTahapInfo(normalizeReportTahap(tahapInput), tahun);
  const wb = new ExcelJS.Workbook();
  const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
  const isPkbm = isPkbmProfil(profil);
  wb.creator = isPkbm
    ? `SPJ BOSP ARKAS PKBM Miftahul Ulum ${tahun} (${stage.shortLabel})`
    : `SPJ BOS Madrasah Diniyah Miftahul Ulum ${tahun} (${stage.shortLabel})`;
  const pagus = db.prepare('SELECT * FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').all(tahun, jenjangId) as any[];
  const allPencairans = db.prepare("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan ASC").all(jenjangId, tahun) as any[];
  const pencairans = stage.tahap === 'TAHUNAN' ? allPencairans : allPencairans.filter((p) => matchesPencairanStage(p, stage));
  const alokasis = db
    .prepare(
      `SELECT a.*, k.kode_kategori, k.nama_kategori,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND t.tanggal >= ? AND t.tanggal <= ?), 0) as realisasi
       FROM alokasi_anggaran a JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?`
    )
    .all(jenjangId, tahun, stage.startIso, stage.endIso, jenjangId, tahun) as any[];
  const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
  const rawKas = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const rawBank = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const kas = mapStageKasBankRows(rawKas, stage, 'TAHUNAN', '', '', tahap1Closed);
  const bank = mapStageKasBankRows(rawBank, stage, 'TAHUNAN', '', '', tahap1Closed);
  const allTrxs = db
    .prepare(
      `SELECT t.*, k.nama_kategori FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ORDER BY t.tanggal ASC`
    )
    .all(jenjangId, tahun) as any[];
  const trxs = stage.tahap === 'TAHUNAN' ? allTrxs : allTrxs.filter((t) => stage.matchesDate(t.tanggal));
  const allPajaks = db
    .prepare(
      `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?`
    )
    .all(jenjangId, tahun) as any[];
  const pajaks = stage.tahap === 'TAHUNAN' ? allPajaks : allPajaks.filter((p) => stage.matchesDate(p.tanggal));

  const bkuSheet = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, stage.tahap);

  const styleHeader = (sheet: ExcelJS.Worksheet, rowNum = 1) => {
    const row = sheet.getRow(rowNum);
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14532D' } };
    row.alignment = { vertical: 'middle' };
    row.height = 24;
  };

  // Sheet 1: Identitas & Ringkasan
  const isSmk = isSmkProfil(profil);
  const s1 = wb.addWorksheet(`Ringkasan SPJ ${tahun}`);
  s1.addRow([
    isPkbm
      ? `LAPORAN PERTANGGUNGJAWABAN BOSP / ARKAS PKBM — ${stage.label.toUpperCase()}`
      : isSmk
        ? `LAPORAN PERTANGGUNGJAWABAN BOS / BOSP SMK — ${stage.label.toUpperCase()}`
        : `LAPORAN PERTANGGUNGJAWABAN BOS MADRASAH — ${stage.label.toUpperCase()}`,
  ]);
  s1.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF14532D' } };
  s1.addRow([isPkbm ? 'Nama Lembaga PKBM' : isSmk ? 'Nama Sekolah' : 'Nama Madrasah', profil?.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')]);
  s1.addRow([(isPkbm || isSmk) ? 'NPSN / Nomor Identitas' : 'Nomor Identitas', profil?.nomor_identitas || '-']);
  s1.addRow(['Alamat', profil?.alamat || '-']);
  s1.addRow([isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah', profil?.nama_kepala || '-']);
  s1.addRow(['Bendahara', profil?.nama_bendahara || '-']);
  s1.addRow(['Bank / No. Rekening', `${profil?.nama_bank || '-'} / ${profil?.nomor_rekening || '-'}`]);
  s1.addRow(['Tahap / Periode Pelaporan', stage.label]);
  const totalPagu = pagus.reduce((s, p) => s + Number(p.pagu || 0), 0);
  const totalCair = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
  const saldoAwalTahap = !tahap1Closed && stage.tahap === 'TAHAP_2' ? bkuSheet.saldoLalu : 0;
  const totalOut = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah), 0);
  s1.addRow([]);
  s1.addRow([isPkbm ? `Total Pagu BOSP / ARKAS ${tahun}` : `Total Pagu BOS ${tahun}`, totalPagu]);
  if (!tahap1Closed && stage.tahap === 'TAHAP_2') {
    s1.addRow(['Saldo Awal Lanjutan Tahap I', saldoAwalTahap]);
  }
  s1.addRow([`Dana Diterima (${stage.shortLabel})`, totalCair]);
  s1.addRow([`Total Realisasi Belanja (${stage.shortLabel})`, totalOut]);
  s1.addRow(['Sisa Saldo Akhir Tahap', saldoAwalTahap + totalCair - totalOut]);
  s1.getColumn(1).width = 30;
  s1.getColumn(2).width = 45;

  // Sheet 2: Pagu & Alokasi
  const s2 = wb.addWorksheet('Alokasi & Realisasi');
  s2.addRow(['Kode Anggaran', 'Kategori', 'Nama Kegiatan', 'Jumlah Anggaran', `Realisasi (${stage.shortLabel})`, 'Sisa', 'Serapan (%)']);
  styleHeader(s2);
  alokasis.forEach((a) => {
    const pct = a.jumlah_anggaran > 0 ? Number(((a.realisasi / a.jumlah_anggaran) * 100).toFixed(2)) : 0;
    s2.addRow([a.kode_anggaran, a.nama_kategori, a.nama_kegiatan, a.jumlah_anggaran, a.realisasi, a.jumlah_anggaran - a.realisasi, pct]);
  });
  s2.columns.forEach((c) => { c.width = 22; });

  // Sheet Buku Kas Umum (T-Account format matching screenshot)
  const sbku = wb.addWorksheet('Buku Kas Umum');
  sbku.mergeCells('A1:H1');
  sbku.getCell('A1').value = 'BUKU KAS UMUM';
  sbku.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
  sbku.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  sbku.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  sbku.getRow(1).height = 26;

  const pMeta = bkuSheet.profil || {};
  const metaBku = [
    [isPkbm ? 'Nama Lembaga' : 'Nama Sekolah', pMeta.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')],
    ['Alamat', [pMeta.alamat, pMeta.desa ? `Desa ${pMeta.desa}` : ''].filter(Boolean).join(', ') || '-'],
    ['Kecamatan', pMeta.kecamatan || '-'],
    ['Kabupaten', pMeta.kabupaten || '-'],
    ['Bulan', bkuSheet.periodeLabel],
  ];
  metaBku.forEach(([k, v], i) => {
    const r = sbku.getRow(3 + i);
    r.getCell(1).value = k;
    r.getCell(1).font = { bold: true, size: 10 };
    r.getCell(2).value = v;
    r.getCell(2).font = { size: 10 };
  });

  const grpRow = 9;
  sbku.mergeCells(`A${grpRow}:D${grpRow}`);
  sbku.mergeCells(`E${grpRow}:H${grpRow}`);
  sbku.getCell(`A${grpRow}`).value = 'PENERIMAAN';
  sbku.getCell(`E${grpRow}`).value = 'PENGELUARAN';
  [1, 5].forEach((c) => {
    const cell = sbku.getRow(grpRow).getCell(c);
    cell.font = { bold: true, size: 11 };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  });
  for (let c = 1; c <= 8; c++) {
    sbku.getRow(grpRow).getCell(c).border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  }

  const hdrRowIdx = 10;
  const hdrRow = sbku.getRow(hdrRowIdx);
  hdrRow.values = ['Tanggal', 'Uraian', 'No. Bukti', 'Jumlah (Rp)', 'Tanggal', 'Uraian', 'No. Bukti', 'Jumlah (Rp)'];
  hdrRow.height = 22;
  for (let c = 1; c <= 8; c++) {
    const cell = hdrRow.getCell(c);
    cell.font = { bold: true, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1D5DB' } };
    cell.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  }

  const accFmt = '#,##0.00;[Red](#,##0.00);"-"';
  const maxBkuRows = Math.max(bkuSheet.penerimaanRows.length, bkuSheet.pengeluaranRows.length, 4);
  for (let i = 0; i < maxBkuRows; i++) {
    const l = bkuSheet.penerimaanRows[i];
    const r = bkuSheet.pengeluaranRows[i];
    const er = sbku.getRow(11 + i);
    er.values = [
      l ? l.tanggal : '',
      l ? l.uraian : '',
      l ? l.no_bukti : '',
      l ? l.jumlah : null,
      r ? r.tanggal : '',
      r ? r.uraian : '',
      r ? r.no_bukti : '',
      r ? r.jumlah : null,
    ];
    er.getCell(4).numFmt = accFmt;
    er.getCell(8).numFmt = accFmt;
    er.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    er.getCell(6).alignment = { wrapText: true, vertical: 'top' };
    for (let c = 1; c <= 8; c++) {
      er.getCell(c).border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
    }
  }

  let curBkuRow = 11 + maxBkuRows;
  const sumDefs: Array<[string, number, string, number]> = [
    ['JUMLAH PENERIMAAN', bkuSheet.jumlahPenerimaan, 'JUMLAH PENGELUARAN', bkuSheet.jumlahPengeluaran],
    ['SALDO AKHIR', bkuSheet.saldoAkhir, 'SALDO AKHIR', bkuSheet.saldoAkhir],
    ['JUMLAH PENUTUPAN', bkuSheet.jumlahPenutupan, 'JUMLAH PENUTUPAN', bkuSheet.jumlahPenutupan],
  ];
  sumDefs.forEach(([ll, lv, rl, rv]) => {
    sbku.mergeCells(`A${curBkuRow}:C${curBkuRow}`);
    sbku.mergeCells(`E${curBkuRow}:G${curBkuRow}`);
    const rr = sbku.getRow(curBkuRow);
    rr.getCell(1).value = ll;
    rr.getCell(4).value = lv;
    rr.getCell(5).value = rl;
    rr.getCell(8).value = rv;
    rr.font = { bold: true, size: 10 };
    rr.getCell(4).numFmt = accFmt;
    rr.getCell(8).numFmt = accFmt;
    for (let c = 1; c <= 8; c++) {
      rr.getCell(c).border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    }
    curBkuRow++;
  });

  curBkuRow += 1;
  sbku.getRow(curBkuRow).getCell(1).value = 'CATATAN PEMERIKSAAN DATA';
  sbku.getRow(curBkuRow).getCell(1).font = { bold: true, size: 10 };
  bkuSheet.catatanPemeriksaan.forEach((n, idx) => {
    curBkuRow++;
    sbku.getRow(curBkuRow).getCell(1).value = n;
    sbku.getRow(curBkuRow).getCell(1).font = { bold: idx === 0, size: 9.5 };
  });

  curBkuRow += 2;
  const sigStart = curBkuRow;
  sbku.mergeCells(`A${sigStart}:D${sigStart}`);
  sbku.mergeCells(`E${sigStart}:H${sigStart}`);
  sbku.getCell(`A${sigStart}`).value = 'Mengetahui,';
  sbku.getCell(`E${sigStart}`).value = `${pMeta.kabupaten || pMeta.kecamatan || 'Madrasah'}, ${fmtTglPanjang(bkuSheet.closingDateIso)}`;
  sbku.getCell(`A${sigStart}`).alignment = { horizontal: 'center' };
  sbku.getCell(`E${sigStart}`).alignment = { horizontal: 'center' };

  sbku.mergeCells(`A${sigStart + 1}:D${sigStart + 1}`);
  sbku.mergeCells(`E${sigStart + 1}:H${sigStart + 1}`);
  sbku.getCell(`A${sigStart + 1}`).value = isPkbm ? 'Kepala PKBM' : isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah';
  sbku.getCell(`E${sigStart + 1}`).value = 'Bendahara';
  sbku.getCell(`A${sigStart + 1}`).alignment = { horizontal: 'center' };
  sbku.getCell(`E${sigStart + 1}`).alignment = { horizontal: 'center' };

  sbku.mergeCells(`A${sigStart + 5}:D${sigStart + 5}`);
  sbku.mergeCells(`E${sigStart + 5}:H${sigStart + 5}`);
  sbku.getCell(`A${sigStart + 5}`).value = pMeta.nama_kepala || '( .............................. )';
  sbku.getCell(`E${sigStart + 5}`).value = pMeta.nama_bendahara || '( .............................. )';
  sbku.getCell(`A${sigStart + 5}`).font = { bold: true };
  sbku.getCell(`E${sigStart + 5}`).font = { bold: true };
  sbku.getCell(`A${sigStart + 5}`).alignment = { horizontal: 'center' };
  sbku.getCell(`E${sigStart + 5}`).alignment = { horizontal: 'center' };

  sbku.columns = [
    { width: 13 }, { width: 42 }, { width: 14 }, { width: 18 },
    { width: 13 }, { width: 42 }, { width: 14 }, { width: 18 },
  ];

  // Helper for other ledger sheets
  const addLedgerSheet = (name: string, rows: any[]) => {
    const sh = wb.addWorksheet(name);
    sh.addRow(['No', 'Tanggal', 'Nomor Bukti', 'Uraian', 'Penerimaan', 'Pengeluaran', 'Saldo']);
    styleHeader(sh);
    rows.forEach((r, i) => {
      sh.addRow([i + 1, fmtTgl(r.tanggal), r.nomor_bukti, r.uraian, r.penerimaan, r.pengeluaran, r.saldo]);
    });
    sh.columns = [{ width: 6 }, { width: 14 }, { width: 20 }, { width: 42 }, { width: 16 }, { width: 16 }, { width: 16 }];
  };

  addLedgerSheet('Buku Pembantu Kas', kas);
  addLedgerSheet('Buku Pembantu Bank', bank);

  // Sheet Pajak
  const sp = wb.addWorksheet('Buku Pembantu Pajak');
  sp.addRow(['No', 'Tanggal', 'No. Transaksi', 'Jenis Pajak', 'Dasar Pengenaan', 'Tarif (%)', 'Jumlah Pajak', 'Status', 'No. Bukti Setor']);
  styleHeader(sp);
  pajaks.forEach((p, i) => {
    sp.addRow([i + 1, fmtTgl(p.tanggal), p.nomor_transaksi, p.jenis_pajak, p.dasar_pengenaan, p.tarif, p.jumlah_pajak, p.status_pembayaran, p.nomor_bukti_setor || '-']);
  });
  sp.columns.forEach((c) => { c.width = 18; });

  // Sheet Transaksi
  const st = wb.addWorksheet('Daftar Transaksi');
  st.addRow(['No', 'Nomor Transaksi', 'Tanggal', 'Jenis', 'Kategori', 'Kegiatan', 'Uraian', 'Penerima/Toko', 'Metode', 'Jumlah', 'Pajak', 'Total Dibayar', 'Status Persetujuan']);
  styleHeader(st);
  trxs.forEach((t, i) => {
    st.addRow([
      i + 1,
      t.nomor_transaksi,
      fmtTgl(t.tanggal),
      t.jenis_transaksi,
      t.nama_kategori || '-',
      t.nama_kegiatan || '-',
      t.uraian,
      t.nama_penerima,
      t.metode_pembayaran,
      t.jumlah,
      t.pajak,
      t.total_dibayar,
      t.status_persetujuan,
    ]);
  });
  st.columns.forEach((c) => { c.width = 20; });

  const outBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(outBuf);
}

// ==================== EKSPOR MS WORD (.DOCX) F4 EDITABLE ====================
export async function generateSpjWordDocx(
  db: Database.Database,
  options: {
    sections?: string[];
    includeSptjm?: boolean;
    jenjangId?: number;
    tahun?: number;
    tahap?: ReportTahap | string;
  } = {}
): Promise<Buffer> {
  const jenjangId = options.jenjangId || 1;
  const tahun = options.tahun || 2026;
  const stage = getTahapInfo(normalizeReportTahap(options.tahap), tahun);
  const completeness = checkSpjCompleteness(db, jenjangId, tahun, stage.tahap);
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const pagus = db.prepare('SELECT * FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').all(tahun, jenjangId) as any[];
  const allPencairans = db.prepare("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan ASC").all(jenjangId, tahun) as any[];
  const pencairans = stage.tahap === 'TAHUNAN' ? allPencairans : allPencairans.filter((p) => matchesPencairanStage(p, stage));
  const t1StartIso = `${tahun}-01-01`;
  const t1EndIso = `${tahun}-06-30`;
  const t2StartIso = `${tahun}-07-01`;
  const t2EndIso = `${tahun}-12-31`;
  const alokasis = db
    .prepare(
      `SELECT a.*, k.kode_kategori, k.nama_kategori,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND t.tanggal >= ? AND t.tanggal <= ?), 0) as realisasi,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND t.tanggal >= ? AND t.tanggal <= ?), 0) as realisasi_t1,
              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND t.tanggal >= ? AND t.tanggal <= ?), 0) as realisasi_t2
       FROM alokasi_anggaran a
       JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?
       ORDER BY k.kode_kategori ASC, a.kode_anggaran ASC`
    )
    .all(jenjangId, tahun, stage.startIso, stage.endIso, jenjangId, tahun, t1StartIso, t1EndIso, jenjangId, tahun, t2StartIso, t2EndIso, jenjangId, tahun) as any[];
  const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
  const rawKasRows = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const rawBankRows = db.prepare("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC").all(jenjangId, tahun) as any[];
  const kasRows = mapStageKasBankRows(rawKasRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const bankRows = mapStageKasBankRows(rawBankRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const rawPajakRows = db
    .prepare(
      `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
       FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ORDER BY t.tanggal ASC`
    )
    .all(jenjangId, tahun) as any[];
  const mappedPajakData = mapStagePajakRows(rawPajakRows, stage, 'TAHUNAN', '', '', tahap1Closed);
  const allTrxs = db
    .prepare(
      `SELECT t.*, k.nama_kategori,
              COALESCE(NULLIF(TRIM(t.nama_kegiatan), ''), a.nama_kegiatan, '') as nama_kegiatan
       FROM transaksi t
       LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, t.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const trxs = stage.tahap === 'TAHUNAN' ? allTrxs : allTrxs.filter((t) => stage.matchesDate(t.tanggal));
  const allKwitansis = db
    .prepare(
      `SELECT k.*, t.nomor_transaksi, t.metode_pembayaran, t.tanggal as trx_tanggal,
              COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') as kode_rekening,
              (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) as has_nota
       FROM kwitansi k
       JOIN transaksi t ON t.id = k.transaksi_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ORDER BY t.tanggal ASC, k.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const kwitansis = stage.tahap === 'TAHUNAN' ? allKwitansis : allKwitansis.filter((k) => stage.matchesDate(k.trx_tanggal || k.tanggal));
  const allNotas = db
    .prepare(
      `SELECT n.*, t.nomor_transaksi, t.tanggal as trx_tanggal
       FROM nota n JOIN transaksi t ON t.id = n.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ORDER BY t.tanggal ASC, n.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const notas = stage.tahap === 'TAHUNAN' ? allNotas : allNotas.filter((n) => stage.matchesDate(n.trx_tanggal || n.tanggal));
  const allDoks = db
    .prepare(
      `SELECT d.*, t.nomor_transaksi, t.tanggal, t.uraian
       FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id
       WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
       ORDER BY t.tanggal ASC, d.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const doks = stage.tahap === 'TAHUNAN' ? allDoks : allDoks.filter((d) => stage.matchesDate(d.tanggal));
  const dokPriorityWord = (jenis: string) => {
    if (jenis === 'NOTA_ASLI') return 1;
    if (jenis === 'BUKTI_TRANSFER') return 2;
    if (jenis === 'FOTO_KEGIATAN' || jenis === 'DOKUMENTASI_KEGIATAN') return 3;
    if (jenis === 'FOTO_BARANG') return 4;
    return 5;
  };
  const doksByTransaksi = new Map<number, any[]>();
  for (const d of doks) {
    const tid = Number(d.transaksi_id);
    const arr = doksByTransaksi.get(tid) || [];
    arr.push(d);
    doksByTransaksi.set(tid, arr);
  }
  for (const arr of doksByTransaksi.values()) {
    arr.sort((a, b) => dokPriorityWord(String(a.jenis_dokumen || '')) - dokPriorityWord(String(b.jenis_dokumen || '')) || Number(a.id) - Number(b.id));
  }
  const kwitansisByTrxWord = new Map<number, any[]>();
  for (const k of kwitansis) {
    const tid = Number(k.transaksi_id);
    const arr = kwitansisByTrxWord.get(tid) || [];
    arr.push(k);
    kwitansisByTrxWord.set(tid, arr);
  }
  const notasByTrxWord = new Map<number, any[]>();
  for (const n of notas) {
    const tid = Number(n.transaksi_id);
    const arr = notasByTrxWord.get(tid) || [];
    arr.push(n);
    notasByTrxWord.set(tid, arr);
  }
  const allLampiranKegRowsWord = db
    .prepare(
      `SELECT lk.*, t.nomor_transaksi
       FROM lampiran_kegiatan lk
       LEFT JOIN transaksi t ON t.id = lk.transaksi_id
       WHERE lk.jenjang_id = ? AND lk.tahun = ?
       ORDER BY lk.tanggal ASC, lk.id ASC`
    )
    .all(jenjangId, tahun) as any[];
  const lampiranKegRowsWord = stage.tahap === 'TAHUNAN' ? allLampiranKegRowsWord : allLampiranKegRowsWord.filter((l) => stage.matchesDate(l.tanggal));

  const jRow = db.prepare('SELECT kode, nama FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string; nama: string } | undefined;
  const isPkbm = jRow?.kode === 'PKBM';

  const LPJ_MASTER_SECTIONS = [
    'COVER_LPJ',
    'SURAT_PENGANTAR',
    'SURAT_LAPORAN',
    'BAB_I',
    'BAB_II',
    'BAB_III',
    'PERNYATAAN',
    'SCAN_PENGAMBILAN',
  ];
  const APPENDIX_SECTIONS = [
    'IDENTITAS', 'SPTJM', 'ARKAS_RKAS', 'PENERIMAAN', 'ALOKASI', 'REALISASI',
    'BKU', 'KAS', 'BANK', 'PAJAK', 'TRANSAKSI', 'KWITANSI', 'DOKUMEN', 'NOTA',
    'HONOR_USTADZ', 'BA_KAS', 'INVENTARIS', 'LAMPIRAN_KEGIATAN',
    'PENGESAHAN', 'SK_USTADZ', 'SK_LEMBAGA',
  ];

  const selected = new Set(
    options.sections && options.sections.length
      ? options.sections
      : [...LPJ_MASTER_SECTIONS, ...APPENDIX_SECTIONS]
  );
  if (isMadinUlaOrWustha(db, jenjangId)) {
    selected.delete('ARKAS_RKAS');
  }

  const hasLpjMaster = LPJ_MASTER_SECTIONS.some((id) => selected.has(id));
  const hasAppendixSections = APPENDIX_SECTIONS.some((id) => selected.has(id));

  const f4W = convertMillimetersToTwip(215.9);
  const f4H = convertMillimetersToTwip(330);
  const marginNormal = convertMillimetersToTwip(15);
  const marginWide = convertMillimetersToTwip(10);

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  };
  const darkBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
    left: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
    right: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
  };

  const pText = (text: string, opts: { bold?: boolean; italics?: boolean; size?: number; color?: string; font?: string; align?: any; spaceBefore?: number; spaceAfter?: number; pageBreakBefore?: boolean } = {}) =>
    new Paragraph({
      alignment: opts.align,
      pageBreakBefore: opts.pageBreakBefore,
      spacing: { before: opts.spaceBefore ?? 40, after: opts.spaceAfter ?? 60 },
      children: [
        new TextRun({
          text,
          bold: opts.bold,
          italics: opts.italics,
          size: opts.size ?? 20, // 10pt
          color: opts.color ?? '0F172A',
          font: opts.font ?? 'Calibri',
        }),
      ],
    });

  const makeCell = (text: string, opts: { bold?: boolean; size?: number; align?: any; fill?: string; color?: string; columnSpan?: number; borders?: any; widthPct?: number; widthDxa?: number } = {}) =>
    new TableCell({
      columnSpan: opts.columnSpan,
      borders: opts.borders ?? cellBorder,
      shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill } : undefined,
      width: opts.widthDxa
        ? { size: opts.widthDxa, type: WidthType.DXA }
        : opts.widthPct
          ? { size: opts.widthPct, type: WidthType.PERCENTAGE }
          : undefined,
      children: [
        new Paragraph({
          alignment: opts.align ?? AlignmentType.LEFT,
          spacing: { before: 40, after: 40 },
          children: [
            new TextRun({
              text,
              bold: opts.bold,
              size: opts.size ?? 18, // 9pt
              color: opts.color ?? '0F172A',
              font: 'Calibri',
            }),
          ],
        }),
      ],
    });

  const makeTable = (
    headers: string[],
    rows: string[][],
    rightCols: number[] = [],
    headerFill = '14532D',
    headerColor = 'FFFFFF'
  ) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          tableHeader: true,
          children: headers.map((h, i) =>
            makeCell(h, {
              bold: true,
              fill: headerFill,
              color: headerColor,
              align: rightCols.includes(i) ? AlignmentType.RIGHT : AlignmentType.LEFT,
            })
          ),
        }),
        ...(rows.length
          ? rows.map(
              (r, rIdx) =>
                new TableRow({
                  children: r.map((c, i) =>
                    makeCell(c, {
                      fill: rIdx % 2 === 1 ? 'F8FAFC' : undefined,
                      align: rightCols.includes(i) ? AlignmentType.RIGHT : AlignmentType.LEFT,
                    })
                  ),
                })
            )
          : [
              new TableRow({
                children: [makeCell('Belum ada data.', { columnSpan: headers.length, align: AlignmentType.CENTER, color: '64748B' })],
              }),
            ]),
      ],
    });

  const portraitProps = {
    page: {
      size: { width: f4W, height: f4H, orientation: PageOrientation.PORTRAIT },
      margin: { top: marginNormal, bottom: marginNormal, left: marginNormal, right: marginNormal },
    },
  };

  const landscapeProps = {
    page: {
      size: { width: f4W, height: f4H, orientation: PageOrientation.LANDSCAPE },
      margin: { top: marginWide, bottom: marginWide, left: marginWide, right: marginWide },
    },
  };

  const docSections: any[] = [];
  const customDrafts = getCustomDraftMap(db, jenjangId, tahun, stage.tahap);
  const lpjDataForWord =
    hasLpjMaster || customDrafts.has('SPTJM') || selected.has('SPTJM') || selected.has('SK_USTADZ') || selected.has('SK_LEMBAGA') || selected.has('PENERIMAAN') || selected.has('PENGESAHAN')
      ? buildLpjMasterData(db, jenjangId, tahun, stage.tahap)
      : null;

  const customWordHandler = (sectionKey: string, data: any): any[] | null => {
    const draft = customDrafts.get(sectionKey);
    if (!draft) return null;
    const meta = EDITABLE_SECTION_META.find((m) => m.key === sectionKey);
    if (!meta) return null;
    return renderDraftBlocksToWordNodes(draft.blocks, data, meta);
  };

  // ==================== SECTION 0 (MASTER TEMPLATE LPJ.PDF HAL. 1 - 9) ====================
  if (hasLpjMaster && lpjDataForWord) {
    docSections.push(...buildLpjWordSections(lpjDataForWord, selected, customWordHandler));
  }

  // ==================== SECTION 1 (F4 PORTRAIT): IDENTITAS + SPTJM + ANGGARAN ====================
  const sec1Children: any[] = [];
  if (!hasLpjMaster) {
    sec1Children.push(
      pText('SURAT PERTANGGUNGJAWABAN (SPJ)', { bold: true, size: 36, color: '14532D', align: AlignmentType.CENTER, spaceBefore: 1200 }),
      pText(
        isPkbm
          ? 'DANA BANTUAN OPERASIONAL PENYELENGGARAAN (BOSP) KESETARAAN'
          : 'DANA BANTUAN OPERASIONAL SEKOLAH (BOS) MADRASAH DINIYAH',
        { bold: true, size: 26, align: AlignmentType.CENTER }
      ),
      pText(stage.tahap === 'TAHUNAN' ? `TAHUN ANGGARAN ${tahun}` : `TAHUN ANGGARAN ${tahun} — ${stage.shortLabel.toUpperCase()}`, { bold: true, size: 28, color: '14532D', align: AlignmentType.CENTER, spaceAfter: 600 }),
      pText((profil.nama_madrasah || (isPkbm ? 'PKBM MIFTAHUL ULUM' : 'MADRASAH DINIYAH MIFTAHUL ULUM')).toUpperCase(), { bold: true, size: 26, align: AlignmentType.CENTER }),
      pText(
        [profil.alamat, profil.kecamatan ? `Kec. ${profil.kecamatan}` : '', profil.kabupaten ? `Kab. ${profil.kabupaten}` : '', profil.provinsi]
          .filter(Boolean)
          .join(', ') || (isPkbm ? 'Alamat belum diatur pada Profil PKBM' : 'Alamat belum diatur pada Profil Madrasah'),
        { size: 20, color: '475569', align: AlignmentType.CENTER, spaceAfter: 400 }
      ),
      pText(`Dicetak pada: ${fmtTglPanjang(new Date().toISOString().slice(0, 10))} | Periode: ${stage.label} | Ukuran Kertas: F4`, {
        size: 18,
        color: '64748B',
        align: AlignmentType.CENTER,
      })
    );
  }

  if (selected.has('IDENTITAS')) {
    sec1Children.push(
      new Paragraph({
        text: isPkbm ? `1. IDENTITAS PKBM & PENGELOLA BOSP / ARKAS ${tahun}` : `1. IDENTITAS LEMBAGA & PENGELOLA BOS ${tahun}`,
        heading: HeadingLevel.HEADING_2,
        pageBreakBefore: sec1Children.length > 0,
      }),
      makeTable(
        ['Keterangan', 'Isian Data'],
        [
          [isPkbm ? 'Nama Lembaga PKBM' : isSmkProfil(profil) ? 'Nama Sekolah' : 'Nama Madrasah', profil.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')],
          [(isPkbm || isSmkProfil(profil)) ? 'NPSN / Nomor Identitas' : 'Nomor Identitas / NSM', profil.nomor_identitas || '-'],
          ['Alamat Lengkap', profil.alamat || '-'],
          ['Desa / Kelurahan', profil.desa || '-'],
          ['Kecamatan', profil.kecamatan || '-'],
          ['Kabupaten / Kota', profil.kabupaten || '-'],
          ['Provinsi', profil.provinsi || '-'],
          [getKepalaLabel(profil), profil.nama_kepala || '-'],
          [(isPkbm || isSmkProfil(profil)) ? 'Bendahara BOSP / ARKAS' : 'Bendahara BOS', profil.nama_bendahara || '-'],
          ['Sekretaris', profil.nama_sekretaris || '-'],
          [isPkbm ? 'Komite PKBM' : isSmkProfil(profil) ? 'Komite Sekolah' : 'Komite Madrasah', profil.nama_komite || '-'],
          ['Bank / Nomor Rekening', `${profil.nama_bank || '-'} / ${profil.nomor_rekening || '-'}`],
          ['Periode Pelaporan', stage.label],
        ]
      )
    );
  }

  const makeWordKpiStrip = (cards: Array<[string, string]>) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: cards.map(([lbl, val]) =>
            new TableCell({
              borders: cellBorder,
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC' },
              width: { size: Math.floor(100 / cards.length), type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  spacing: { before: 40, after: 20 },
                  children: [new TextRun({ text: lbl.toUpperCase(), bold: true, size: 14, color: '64748B', font: 'Calibri' })],
                }),
                new Paragraph({
                  spacing: { before: 0, after: 40 },
                  children: [new TextRun({ text: val, bold: true, size: 19, color: '14532D', font: 'Calibri' })],
                }),
              ],
            })
          ),
        }),
      ],
    });

  if (selected.has('SPTJM') && options.includeSptjm !== false) {
    const customSptjmNodes = lpjDataForWord ? customWordHandler('SPTJM', lpjDataForWord) : null;
    if (customSptjmNodes) {
      if (sec1Children.length > 0) {
        sec1Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
      }
      sec1Children.push(...customSptjmNodes);
    } else {
      const saldoAwal = lpjDataForWord?.saldoAwalTahap || 0;
      const totalCair = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
      const totalDanaKelola = saldoAwal + totalCair;
      const totalReal = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah), 0);
      const sisaStage = totalDanaKelola - totalReal;
      const danaTxt = saldoAwal > 0 ? `${fmtRp(totalDanaKelola)} (saldo lanjutan Tahap I sebesar ${fmtRp(saldoAwal)} + penerimaan ${stage.shortLabel} sebesar ${fmtRp(totalCair)})` : fmtRp(totalDanaKelola);
      sec1Children.push(
        new Paragraph({ text: `2. SURAT PERNYATAAN TANGGUNG JAWAB MUTLAK (SPTJM) — ${stage.shortLabel.toUpperCase()}`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec1Children.length > 0 }),
        makeWordKpiStrip([
          ...(saldoAwal > 0 ? ([['Saldo Lanjutan Tahap I', fmtRp(saldoAwal)]] as Array<[string, string]>) : []),
          [`Penerimaan ${stage.shortLabel}`, fmtRp(totalCair)],
          ['Total Realisasi Belanja', fmtRp(totalReal)],
          ['Sisa Dana Periode', fmtRp(sisaStage)],
        ]),
        pText('', { spaceAfter: 40 }),
        pText('Yang bertanda tangan di bawah ini:'),
        pText(`Nama    : ${profil.nama_kepala || '..............................'}`, { bold: true }),
        pText(`Jabatan : ${getKepalaLabel(profil)} ${profil.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')}`),
        pText(
          isPkbm
            ? `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOP Kesetaraan / BOSP ARKAS ${stage.periodeLong} mengacu Permendikdasmen Nomor 8 Tahun 2026 sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`
            : isSmkProfil(profil)
              ? `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS / BOSP SMK ARKAS ${stage.periodeLong} sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`
              : `Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS Madrasah ${stage.periodeLong} sebesar ${danaTxt} dengan total realisasi penggunaan sebesar ${fmtRp(totalReal)} dan sisa dana sebesar ${fmtRp(sisaStage)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah sesuai ketentuan peraturan perundang-undangan.`,
          { spaceBefore: 160, spaceAfter: 240 }
        )
      );
    }
  }

  if (selected.has('ARKAS_RKAS')) {
    if (sec1Children.length > 0) {
      sec1Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    }
    sec1Children.push(...buildArkasWordNodes(db, jenjangId, tahun, stage.tahap));
  }

  if (selected.has('PENERIMAAN')) {
    const totalPagu = pagus.reduce((s, p) => s + Number(p.pagu || 0), 0);
    const totalCairStage = pencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
    const totalCairAll = allPencairans.reduce((s, p) => s + Number(p.jumlah || 0), 0);
    const earlyDisbursed =
      stage.tahap === 'TAHAP_2'
        ? pencairans.filter((p) => String(p.tanggal_pencairan || '').slice(0, 10) < stage.startIso)
        : [];
    sec1Children.push(
      new Paragraph({
        text: isPkbm ? `3. RINCIAN PAGU & PENERIMAAN DANA BOSP (${stage.shortLabel.toUpperCase()})` : `3. RINCIAN PAGU & PENERIMAAN DANA BOS (${stage.shortLabel.toUpperCase()})`,
        heading: HeadingLevel.HEADING_2,
        pageBreakBefore: sec1Children.length > 0,
      }),
      makeWordKpiStrip([
        [`Pagu Tahun ${tahun}`, fmtRp(totalPagu)],
        [`Pencairan ${stage.shortLabel}`, fmtRp(totalCairStage)],
        ...(stage.tahap !== 'TAHUNAN' ? ([['Total Cair Tahunan', fmtRp(totalCairAll)]] as Array<[string, string]>) : []),
        ['Sisa Pagu Belum Cair', fmtRp(totalPagu - totalCairAll)],
      ]),
      ...(earlyDisbursed.length > 0
        ? [
            pText(
              `Catatan: Pencairan ${earlyDisbursed.map((p) => `${p.nomor_sp2d} (${fmtRp(p.jumlah)})`).join(', ')} tercatat dengan label Tahap II namun tanggal pencairan bank sebelum 01/07/${tahun}, sehingga tetap dikelompokkan sebagai penerimaan Tahap II.`,
              { italics: true, size: 17, color: '475569', spaceBefore: 40, spaceAfter: 40 }
            ),
          ]
        : []),
      pText('', { spaceAfter: 40 }),
      makeTable(
        ['No', 'Tahap', 'Nomor SP2D / Bukti', 'Tanggal', 'Bank Tujuan', 'Jumlah'],
        [
          ...pencairans.map((p, i) => [String(i + 1), p.tahap, p.nomor_sp2d, fmtTgl(p.tanggal_pencairan), p.bank_tujuan || '-', fmtRp(p.jumlah)]),
          ['', `TOTAL DANA DITERIMA (${stage.shortLabel.toUpperCase()})`, '', '', '', fmtRp(totalCairStage)],
        ],
        [5]
      )
    );
  }

  if (selected.has('ALOKASI') || selected.has('REALISASI')) {
    const totAng = alokasis.reduce((s, a) => s + Number(a.jumlah_anggaran || 0), 0);
    const totReal = alokasis.reduce((s, a) => s + Number(a.realisasi || 0), 0);
    const totRealT1 = alokasis.reduce((s, a) => s + Number(a.realisasi_t1 || 0), 0);
    const totRealT2 = alokasis.reduce((s, a) => s + Number(a.realisasi_t2 || 0), 0);
    const totRealKum = totRealT1 + totRealT2;
    const totSisaKum = totAng - totRealKum;
    const totSisaStage = totAng - totReal;
    const totPct = totAng > 0 ? ((totReal / totAng) * 100).toFixed(1) : '0.0';
    const totPctKum = totAng > 0 ? ((totRealKum / totAng) * 100).toFixed(1) : '0.0';

    if (stage.tahap === 'TAHAP_2') {
      sec1Children.push(
        new Paragraph({ text: `4. RENCANA ALOKASI & REALISASI ANGGARAN (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec1Children.length > 0 }),
        makeWordKpiStrip([
          ['Anggaran Tahunan', fmtRp(totAng)],
          ['Realisasi Tahap I (Jan-Jun)', fmtRp(totRealT1)],
          ['Realisasi Tahap II (Jul-Des)', fmtRp(totRealT2)],
          ['Sisa Tahunan & Serapan', `${fmtRp(totSisaKum)} (${totPctKum}%)`],
        ]),
        pText(
          'Keterangan: Realisasi Tahap I dan Tahap II dipisahkan agar belanja Tahap I tidak tercampur dalam laporan Tahap II. Sisa Tahunan dihitung dari Anggaran Tahunan dikurangi total kumulatif Tahap I + Tahap II.',
          { italics: true, size: 17, color: '475569', spaceBefore: 30, spaceAfter: 40 }
        ),
        makeTable(
          ['No', 'Kode', 'Kegiatan / Komponen', 'Anggaran Tahunan', 'Real. Tahap I', 'Real. Tahap II', 'Sisa Tahunan', '% Kum.'],
          [
            ...alokasis.map((a, i) => {
              const ang = Number(a.jumlah_anggaran || 0);
              const r1 = Number(a.realisasi_t1 || 0);
              const r2 = Number(a.realisasi_t2 || 0);
              const sisa = ang - (r1 + r2);
              const pct = ang > 0 ? (((r1 + r2) / ang) * 100).toFixed(1) : '0.0';
              return [String(i + 1), a.kode_anggaran, a.nama_kegiatan, fmtRp(ang), fmtRp(r1), fmtRp(r2), fmtRp(sisa), `${pct}%`];
            }),
            ['', '', 'TOTAL ALOKASI & REALISASI', fmtRp(totAng), fmtRp(totRealT1), fmtRp(totRealT2), fmtRp(totSisaKum), `${totPctKum}%`],
          ],
          [3, 4, 5, 6, 7]
        )
      );
    } else {
      sec1Children.push(
        new Paragraph({ text: `4. RENCANA ALOKASI & REALISASI ANGGARAN (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec1Children.length > 0 }),
        makeWordKpiStrip([
          ['Total Alokasi Anggaran', fmtRp(totAng)],
          [`Realisasi (${stage.shortLabel})`, fmtRp(totReal)],
          ['Sisa & Serapan', `${fmtRp(totSisaStage)} (${totPct}%)`],
        ]),
        pText('', { spaceAfter: 40 }),
        makeTable(
          ['No', 'Kode', 'Kegiatan / Komponen', 'Anggaran', 'Realisasi', 'Sisa', '%'],
          [
            ...alokasis.map((a, i) => {
              const sisa = Number(a.jumlah_anggaran) - Number(a.realisasi);
              const pct = a.jumlah_anggaran > 0 ? ((a.realisasi / a.jumlah_anggaran) * 100).toFixed(1) : '0.0';
              return [String(i + 1), a.kode_anggaran, a.nama_kegiatan, fmtRp(a.jumlah_anggaran), fmtRp(a.realisasi), fmtRp(sisa), `${pct}%`];
            }),
            ['', '', 'TOTAL ALOKASI & REALISASI', fmtRp(totAng), fmtRp(totReal), fmtRp(totSisaStage), `${totPct}%`],
          ],
          [3, 4, 5, 6]
        )
      );
    }
  }

  if (sec1Children.length > 0) {
    docSections.push({
      properties: portraitProps,
      children: sec1Children,
    });
  }

  // ==================== SECTION 2 (F4 LANDSCAPE): BUKU KAS UMUM (T-ACCOUNT) ====================
  if (selected.has('BKU')) {
    const bku = buildBkuSheetData(db, 'TAHUNAN', '', '', jenjangId, tahun, stage.tahap);
    const pm = bku.profil || {};
    const alamatFull = [pm.alamat, pm.desa ? `Desa ${pm.desa}` : ''].filter(Boolean).join(', ') || '-';
    const maxR = Math.max(bku.penerimaanRows.length, bku.pengeluaranRows.length, 4);
    const kota = pm.kabupaten || pm.kecamatan || 'Madrasah';

    // Exact DXA column widths for F4 Landscape (330mm - 2*10mm margin = 310mm) so Word never crushes PENGELUARAN
    const bkuTotalDxa = f4H - marginWide * 2;
    const bkuHalfLeft = Math.floor(bkuTotalDxa / 2);
    const bkuHalfRight = bkuTotalDxa - bkuHalfLeft;
    const makeHalfCols = (halfDxa: number): [number, number, number, number] => {
      const cTgl = convertMillimetersToTwip(21);
      const cBukti = convertMillimetersToTwip(32);
      const cJml = convertMillimetersToTwip(30);
      const cUraian = halfDxa - cTgl - cBukti - cJml;
      return [cTgl, cUraian, cBukti, cJml];
    };
    const [l0, l1, l2, l3] = makeHalfCols(bkuHalfLeft);
    const [r0, r1, r2, r3] = makeHalfCols(bkuHalfRight);
    const bkuColWidths = [l0, l1, l2, l3, r0, r1, r2, r3];
    const bkuLeftSum3 = l0 + l1 + l2;
    const bkuRightSum3 = r0 + r1 + r2;

    const bkuTableRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          makeCell('PENERIMAAN', { bold: true, align: AlignmentType.CENTER, fill: 'F1F5F9', columnSpan: 4, borders: darkBorder, widthDxa: bkuHalfLeft }),
          makeCell('PENGELUARAN', { bold: true, align: AlignmentType.CENTER, fill: 'F1F5F9', columnSpan: 4, borders: darkBorder, widthDxa: bkuHalfRight }),
        ],
      }),
      new TableRow({
        tableHeader: true,
        children: [
          makeCell('Tanggal', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: l0 }),
          makeCell('Uraian', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: l1 }),
          makeCell('No. Bukti', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: l2 }),
          makeCell('Jumlah (Rp)', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: l3 }),
          makeCell('Tanggal', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: r0 }),
          makeCell('Uraian', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: r1 }),
          makeCell('No. Bukti', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: r2 }),
          makeCell('Jumlah (Rp)', { bold: true, align: AlignmentType.CENTER, fill: 'D1D5DB', borders: darkBorder, widthDxa: r3 }),
        ],
      }),
    ];

    for (let i = 0; i < maxR; i++) {
      const l = bku.penerimaanRows[i];
      const r = bku.pengeluaranRows[i];
      const bg = i % 2 === 1 ? 'F8FAFC' : undefined;
      bkuTableRows.push(
        new TableRow({
          children: [
            makeCell(l ? l.tanggal : '', { fill: bg, size: 17, widthDxa: l0 }),
            makeCell(l ? l.uraian : '', { fill: bg, size: 17, widthDxa: l1 }),
            makeCell(l ? l.no_bukti : '', { fill: bg, size: 16, widthDxa: l2 }),
            makeCell(l ? fmtAcc(l.jumlah) : '', {
              fill: bg,
              size: 17,
              widthDxa: l3,
              align: AlignmentType.RIGHT,
              color: l && l.jumlah < 0 ? 'DC2626' : '0F172A',
              bold: Boolean(l && l.jumlah < 0),
            }),
            makeCell(r ? r.tanggal : '', { fill: bg, size: 17, widthDxa: r0 }),
            makeCell(r ? r.uraian : '', { fill: bg, size: 17, widthDxa: r1 }),
            makeCell(r ? r.no_bukti : '', { fill: bg, size: 16, widthDxa: r2 }),
            makeCell(r ? fmtAcc(r.jumlah) : '', {
              fill: bg,
              size: 17,
              widthDxa: r3,
              align: AlignmentType.RIGHT,
              color: r && r.jumlah < 0 ? 'DC2626' : '0F172A',
              bold: Boolean(r && r.jumlah < 0),
            }),
          ],
        })
      );
    }

    const sumDefs: Array<[string, number, string, number, boolean]> = [
      ['JUMLAH PENERIMAAN', bku.jumlahPenerimaan, 'JUMLAH PENGELUARAN', bku.jumlahPengeluaran, false],
      ['SALDO AKHIR', bku.saldoAkhir, 'SALDO AKHIR', bku.saldoAkhir, true],
      ['JUMLAH PENUTUPAN', bku.jumlahPenutupan, 'JUMLAH PENUTUPAN', bku.jumlahPenutupan, true],
    ];
    sumDefs.forEach(([ll, lv, rl, rv, redNeg]) => {
      bkuTableRows.push(
        new TableRow({
          children: [
            makeCell(ll, { bold: true, columnSpan: 3, borders: darkBorder, widthDxa: bkuLeftSum3 }),
            makeCell(fmtAcc(lv), { bold: true, align: AlignmentType.RIGHT, borders: darkBorder, widthDxa: l3, color: redNeg && lv < 0 ? 'DC2626' : '0F172A' }),
            makeCell(rl, { bold: true, columnSpan: 3, borders: darkBorder, widthDxa: bkuRightSum3 }),
            makeCell(fmtAcc(rv), { bold: true, align: AlignmentType.RIGHT, borders: darkBorder, widthDxa: r3, color: redNeg && rv < 0 ? 'DC2626' : '0F172A' }),
          ],
        })
      );
    });

    const bkuSigTable = new Table({
      width: { size: bkuTotalDxa, type: WidthType.DXA },
      columnWidths: [bkuHalfLeft, bkuHalfRight],
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: bkuHalfLeft, type: WidthType.DXA },
              borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
              children: [
                pText('Mengetahui,', { align: AlignmentType.CENTER, spaceAfter: 0 }),
                pText(getKepalaLabel(pm), { align: AlignmentType.CENTER, spaceAfter: 500 }),
                pText(pm.nama_kepala || '( .............................. )', { bold: true, align: AlignmentType.CENTER }),
              ],
            }),
            new TableCell({
              width: { size: bkuHalfRight, type: WidthType.DXA },
              borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
              children: [
                pText(`${kota}, ${fmtTglPanjang(bku.closingDateIso)}`, { align: AlignmentType.CENTER, spaceAfter: 0 }),
                pText('Bendahara', { align: AlignmentType.CENTER, spaceAfter: 500 }),
                pText(pm.nama_bendahara || '( .............................. )', { bold: true, align: AlignmentType.CENTER }),
              ],
            }),
          ],
        }),
      ],
    });

    docSections.push({
      properties: landscapeProps,
      children: [
        pText('BUKU KAS UMUM', { bold: true, size: 28, align: AlignmentType.CENTER, spaceAfter: 120 }),
        pText(`${isPkbm ? 'Nama Lembaga' : 'Nama Sekolah'} : ${pm.nama_madrasah || (isPkbm ? 'PKBM Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum')}`, { size: 18, spaceAfter: 20 }),
        pText(`Alamat       : ${alamatFull}`, { size: 18, spaceAfter: 20 }),
        pText(`Kecamatan    : ${pm.kecamatan || '-'}`, { size: 18, spaceAfter: 20 }),
        pText(`Kabupaten    : ${pm.kabupaten || '-'}`, { size: 18, spaceAfter: 20 }),
        pText(`Bulan        : ${bku.periodeLabel}`, { size: 18, spaceAfter: 120 }),
        new Table({
          width: { size: bkuTotalDxa, type: WidthType.DXA },
          columnWidths: bkuColWidths,
          layout: TableLayoutType.FIXED,
          rows: bkuTableRows,
        }),
        pText('CATATAN PEMERIKSAAN DATA', { bold: true, size: 18, spaceBefore: 160, spaceAfter: 40 }),
        ...bku.catatanPemeriksaan.map((note, idx) => pText(note, { bold: idx === 0, size: 17, spaceAfter: 30 })),
        pText('', { spaceAfter: 100 }),
        bkuSigTable,
      ],
    });
  }

  // ==================== SECTION 3 (F4 PORTRAIT): PEMBANTU + TRANSAKSI + SEQUENTIAL PAKET SPJ + PENGESAHAN ====================
  const sec3Children: any[] = [];
  if (selected.has('KAS')) {
    const totIn = kasRows.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
    const totOut = kasRows.reduce((s, r) => s + Number(r.pengeluaran || 0), 0);
    const lastSaldo = kasRows.length ? Number(kasRows[kasRows.length - 1].saldo || 0) : 0;
    sec3Children.push(
      new Paragraph({ text: `6. BUKU PEMBANTU KAS TUNAI (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2 }),
      makeWordKpiStrip([
        ['Total Penerimaan', fmtRp(totIn)],
        ['Total Pengeluaran', fmtRp(totOut)],
        ['Saldo Akhir Kas Tunai', fmtRp(lastSaldo)],
      ]),
      pText('', { spaceAfter: 40 }),
      makeTable(
        ['No', 'Tanggal', 'No. Bukti', 'Uraian', 'Penerimaan', 'Pengeluaran', 'Saldo'],
        kasRows.map((r, i) => [String(i + 1), fmtTgl(r.tanggal), r.nomor_bukti, r.uraian, fmtRp(r.penerimaan), fmtRp(r.pengeluaran), fmtRp(r.saldo)]),
        [4, 5, 6]
      )
    );
  }

  if (selected.has('BANK')) {
    const totIn = bankRows.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
    const totOut = bankRows.reduce((s, r) => s + Number(r.pengeluaran || 0), 0);
    const lastSaldo = bankRows.length ? Number(bankRows[bankRows.length - 1].saldo || 0) : 0;
    sec3Children.push(
      new Paragraph({ text: `7. BUKU PEMBANTU BANK (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec3Children.length > 0 }),
      makeWordKpiStrip([
        ['Total Masuk Bank', fmtRp(totIn)],
        ['Total Keluar Bank', fmtRp(totOut)],
        ['Saldo Akhir Bank', fmtRp(lastSaldo)],
      ]),
      pText('', { spaceAfter: 40 }),
      makeTable(
        ['No', 'Tanggal', 'No. Bukti', 'Uraian', 'Penerimaan', 'Pengeluaran', 'Saldo'],
        bankRows.map((r, i) => [String(i + 1), fmtTgl(r.tanggal), r.nomor_bukti, r.uraian, fmtRp(r.penerimaan), fmtRp(r.pengeluaran), fmtRp(r.saldo)]),
        [4, 5, 6]
      )
    );
  }

  if (selected.has('PAJAK')) {
    const totIn = mappedPajakData.mappedLedger.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
    const totOut = mappedPajakData.mappedLedger.reduce((s, r) => s + Number(r.pengeluaran || 0), 0);
    const lastSaldo = mappedPajakData.mappedLedger.length ? Number(mappedPajakData.mappedLedger[mappedPajakData.mappedLedger.length - 1].saldo || 0) : 0;
    const pData = mappedPajakData.mappedLedger.map((p, i) => [
      String(i + 1),
      fmtTgl(p.tanggal),
      p.nomor_bukti,
      p.uraian,
      fmtRp(p.penerimaan),
      fmtRp(p.pengeluaran),
      fmtRp(p.saldo),
    ]);
    sec3Children.push(
      new Paragraph({ text: `8. BUKU PEMBANTU PAJAK (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec3Children.length > 0 }),
      makeWordKpiStrip([
        ['Total Pungutan Pajak', fmtRp(totIn)],
        ['Total Setor Pajak', fmtRp(totOut)],
        ['Saldo Pajak Terutang', fmtRp(lastSaldo)],
      ]),
      pText('', { spaceAfter: 40 }),
      makeTable(['No', 'Tanggal', 'No. Bukti', 'Uraian', 'Pungut', 'Setor', 'Saldo'], pData, [4, 5, 6])
    );
  }

  if (selected.has('TRANSAKSI')) {
    const totKeluar = trxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
    const totMasuk = trxs.filter((t) => t.jenis_transaksi === 'PENERIMAAN').reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
    sec3Children.push(
      new Paragraph({ text: `9. REKAPITULASI TRANSAKSI KEUANGAN (${stage.shortLabel.toUpperCase()})`, heading: HeadingLevel.HEADING_2, pageBreakBefore: sec3Children.length > 0 }),
      makeWordKpiStrip([
        ['Total Transaksi', `${trxs.length} Transaksi`],
        ['Total Pengeluaran', fmtRp(totKeluar)],
        ['Total Penerimaan Lain', fmtRp(totMasuk)],
      ]),
      pText('', { spaceAfter: 40 }),
      makeTable(
        ['No', 'Tanggal', 'Nomor', 'Uraian', 'Kategori', 'Metode', 'Jumlah'],
        trxs.map((t, i) => [String(i + 1), fmtTgl(t.tanggal), t.nomor_transaksi, t.uraian, t.nama_kategori || t.jenis_transaksi, t.metode_pembayaran, fmtRp(t.total_dibayar || t.jumlah)]),
        [6]
      )
    );
  }

  const kwitansiBoxBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    left: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    right: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  };
  const pushWordDokumenPage = (d: any) => {
    const jenisLbl = String(d.jenis_dokumen || 'DOKUMEN PENDUKUNG').replace(/_/g, ' ');
    const fp = resolveLocalFile(d.lokasi_file);
    let bodyPara: Paragraph;
    if (fp && isImageFile(fp)) {
      try {
        const imgBuf = fs.readFileSync(fp);
        const ext = path.extname(fp).toLowerCase();
        const dims = getImageDimensions(imgBuf, ext) || { width: 800, height: 600 };
        const maxW = 540;
        const maxH = 740;
        const ratio = Math.min(maxW / dims.width, maxH / dims.height);
        const wPx = Math.max(100, Math.round(dims.width * ratio));
        const hPx = Math.max(100, Math.round(dims.height * ratio));
        bodyPara = new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 120 },
          children: [
            new ImageRun({
              type: getImageType(fp),
              data: imgBuf,
              transformation: { width: wPx, height: hPx },
            }),
          ],
        });
      } catch {
        bodyPara = pText(`Gagal memuat file gambar: ${d.nama_file || '-'}`, { italics: true, color: '334155', align: AlignmentType.CENTER });
      }
    } else {
      bodyPara = pText(
        `Lampiran File Dokumen: ${d.nama_file || '-'}${d.keterangan ? ` (${d.keterangan})` : ''}`,
        { color: '334155', align: AlignmentType.CENTER, spaceBefore: 240, spaceAfter: 240 }
      );
    }

    sec3Children.push(
      new Paragraph({
        pageBreakBefore: sec3Children.length > 0,
        spacing: { before: 0, after: 40 },
        children: [],
      }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: kwitansiBoxBorder,
                width: { size: 65, type: WidthType.PERCENTAGE },
                children: [
                  pText('DOKUMEN PENDUKUNG', { bold: true, size: 24, font: 'Times New Roman', spaceAfter: 20 }),
                  pText(`${jenisLbl}${d.uraian ? ` — ${d.uraian}` : ''}`, { size: 18, color: '334155', spaceAfter: 20 }),
                ],
              }),
              new TableCell({
                borders: kwitansiBoxBorder,
                width: { size: 35, type: WidthType.PERCENTAGE },
                children: [
                  pText(`Tgl. ${fmtTgl(d.tanggal)}`, { italics: true, size: 19, align: AlignmentType.RIGHT, spaceAfter: 20 }),
                  pText(`Ref: ${d.nomor_transaksi || '-'}`, { italics: true, size: 19, align: AlignmentType.RIGHT, spaceAfter: 20 }),
                ],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 0, after: 60 }, children: [] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: kwitansiBoxBorder,
                children: [bodyPara],
              }),
            ],
          }),
        ],
      })
    );
  };

  const boxBorder = {
    top: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    left: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
    right: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  };
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };
  const underlineBottomBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: '0F172A' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const pushWordKwitansiPage = (k: any) => {
    const kota = profil.kabupaten || profil.kecamatan || 'Madrasah';
    const tglSlash = fmtTglSlash(k.tanggal);
    const rawUraian = String(k.untuk_pembayaran || '');
    const hasNota = Number(k.has_nota || 0) > 0;
    const showNotaLine = hasNota && !rawUraian.toLowerCase().includes('nota');

    sec3Children.push(
      new Paragraph({
        pageBreakBefore: sec3Children.length > 0,
        spacing: { before: 0, after: 40 },
        children: [],
      }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: { ...boxBorder, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
                width: { size: 22, type: WidthType.PERCENTAGE },
                children: [new Paragraph({ children: [] })],
              }),
              new TableCell({
                borders: { ...boxBorder, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 80, after: 80 },
                    children: [new TextRun({ text: 'KWITANSI', bold: true, size: 42, font: 'Times New Roman', color: '0F172A' })],
                  }),
                ],
              }),
              new TableCell({
                borders: { ...boxBorder, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
                width: { size: 28, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    spacing: { before: 40, after: 20 },
                    children: [new TextRun({ text: `No. ${k.nomor_kwitansi || '-'}`, italics: true, size: 20, font: 'Calibri' })],
                  }),
                  new Paragraph({
                    spacing: { before: 0, after: 40 },
                    children: [new TextRun({ text: `Kode : ${k.kode_rekening || ''}`, italics: true, size: 20, font: 'Calibri' })],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { before: 0, after: 60 }, children: [] }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: { ...boxBorder, bottom: noBorder.bottom, right: noBorder.right },
                width: { size: 26, type: WidthType.PERCENTAGE },
                children: [pText('Telah diterima dari', { bold: true, italics: true, size: 20 })],
              }),
              new TableCell({
                borders: { top: boxBorder.top, right: boxBorder.right, left: noBorder.left, bottom: underlineBottomBorder.bottom },
                width: { size: 74, type: WidthType.PERCENTAGE },
                children: [pText(`:  ${k.diterima_dari || '-'}`, { size: 20 })],
              }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({
                borders: { left: boxBorder.left, top: noBorder.top, right: noBorder.right, bottom: noBorder.bottom },
                children: [pText('Uang sejumlah', { bold: true, italics: true, size: 20, spaceBefore: 80 })],
              }),
              new TableCell({
                borders: { top: noBorder.top, left: noBorder.left, bottom: noBorder.bottom, right: boxBorder.right },
                shading: { type: ShadingType.HORIZONTAL_STRIPE, color: '2563EB', fill: 'FFFFFF' },
                children: [pText(`:  ${k.jumlah_terbilang || ''}`, { italics: true, size: 20, spaceBefore: 80, spaceAfter: 80 })],
              }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({
                borders: { left: boxBorder.left, top: noBorder.top, right: noBorder.right, bottom: noBorder.bottom },
                children: [pText('Untuk pembayaran', { bold: true, italics: true, size: 20, spaceBefore: 80 })],
              }),
              new TableCell({
                borders: { left: noBorder.left, top: noBorder.top, bottom: noBorder.bottom, right: boxBorder.right },
                children: [
                  pText(`:  ${rawUraian}`, { size: 20, spaceBefore: 80, spaceAfter: showNotaLine ? 20 : 100 }),
                  ...(showNotaLine ? [pText('   Nota Terlampir', { size: 20, spaceAfter: 100 })] : []),
                ],
              }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({
                borders: { left: boxBorder.left, top: noBorder.top, right: noBorder.right, bottom: noBorder.bottom },
                children: [pText('Nominal', { bold: true, italics: true, size: 20, spaceBefore: 80 })],
              }),
              new TableCell({
                borders: { left: noBorder.left, top: noBorder.top, bottom: noBorder.bottom, right: boxBorder.right },
                shading: { type: ShadingType.HORIZONTAL_STRIPE, color: '2563EB', fill: 'FFFFFF' },
                children: [pText(`:  ${fmtRpKwitansi(k.jumlah_angka)}`, { bold: true, italics: true, size: 20, spaceBefore: 80, spaceAfter: 80 })],
              }),
            ],
          }),
          new TableRow({
            children: [
              new TableCell({
                columnSpan: 2,
                borders: { top: noBorder.top, left: boxBorder.left, right: boxBorder.right, bottom: boxBorder.bottom },
                children: [
                  new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    rows: [
                      new TableRow({
                        children: [
                          new TableCell({
                            borders: noBorder,
                            children: [
                              pText('Menyetujui,', { align: AlignmentType.CENTER, size: 18, spaceAfter: 0, spaceBefore: 140 }),
                              pText(isPkbm ? 'Kepala PKBM,' : isSmkProfil(profil) ? 'Kepala Sekolah,' : 'Kepala Madin,', { align: AlignmentType.CENTER, size: 18, spaceAfter: 520 }),
                              new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                  new TextRun({
                                    text: (profil.nama_kepala || '..............................').toUpperCase(),
                                    bold: true,
                                    underline: {},
                                    size: 18,
                                    font: 'Calibri',
                                  }),
                                ],
                              }),
                            ],
                          }),
                          new TableCell({
                            borders: noBorder,
                            children: [
                              pText(`${kota}, ${tglSlash}`, { align: AlignmentType.CENTER, size: 18, spaceAfter: 0, spaceBefore: 140 }),
                              pText((isPkbm || isSmkProfil(profil)) ? 'Bendahara BOSP,' : 'Bendahara BOS,', { align: AlignmentType.CENTER, size: 18, spaceAfter: 520 }),
                              new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                  new TextRun({
                                    text: (profil.nama_bendahara || '..............................').toUpperCase(),
                                    bold: true,
                                    underline: {},
                                    size: 18,
                                    font: 'Calibri',
                                  }),
                                ],
                              }),
                            ],
                          }),
                          new TableCell({
                            borders: noBorder,
                            children: [
                              pText(`${kota}, ${tglSlash}`, { align: AlignmentType.CENTER, size: 18, spaceAfter: 0, spaceBefore: 140 }),
                              pText('Penerima', { align: AlignmentType.CENTER, size: 18, spaceAfter: 520 }),
                              new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                  new TextRun({
                                    text: k.nama_penerima ? String(k.nama_penerima).toUpperCase() : '____________________',
                                    bold: true,
                                    underline: {},
                                    size: 18,
                                    font: 'Calibri',
                                  }),
                                ],
                              }),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
  };

  const pushWordNotaPage = (n: any) => {
    const notaItems = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(n.transaksi_id) as any[];
    sec3Children.push(
      pText(`NOTA ${n.nomor_nota}`, {
        bold: true,
        size: 24,
        color: '0F172A',
        pageBreakBefore: sec3Children.length > 0,
      }),
      pText('RINCIAN NOTA PEMBELIAN (SALINAN INTERNAL APLIKASI)', { bold: true, size: 22, color: '0F172A', align: AlignmentType.CENTER }),
      pText(`Toko / Pemasok: ${n.nama_toko}  |  Nomor Nota: ${n.nomor_nota}  |  Tanggal: ${fmtTgl(n.tanggal)}`, { size: 18 }),
      pText(`Pembeli: ${n.nama_pembeli}  |  Ref. Transaksi: ${n.nomor_transaksi}`, { size: 18 }),
      makeTable(
        ['No', 'Nama Barang / Jasa', 'Vol', 'Satuan', 'Harga Satuan', 'Diskon', 'Subtotal'],
        notaItems.map((it, ii) => [String(ii + 1), it.nama_barang, String(it.volume), it.satuan, fmtRp(it.harga_satuan), fmtRp(it.diskon), fmtRp(it.subtotal)]),
        [2, 4, 5, 6],
        'E2E8F0',
        '0F172A'
      ),
      pText(`Subtotal: ${fmtRp(n.subtotal)}   |   Diskon: ${fmtRp(n.diskon)}   |   Pajak: ${fmtRp(n.pajak)}   |   TOTAL: ${fmtRp(n.total)}`, {
        bold: true,
        align: AlignmentType.RIGHT,
        spaceBefore: 120,
      }),
      pText(`Penjual / Toko: ${n.nama_toko}      |      Pembeli / Bendahara: ${n.nama_pembeli}`, {
        spaceBefore: 240,
        align: AlignmentType.CENTER,
        size: 18,
      })
    );
  };

  // SEQUENTIAL PAKET PER-TRANSAKSI (KRONOLOGIS BKU) UNTUK WORD
  const allSkUstadzWord = selected.has('SK_USTADZ') && lpjDataForWord ? getAllSkUstadz(db, jenjangId, tahun) : [];
  const wordRenderedKwtIds = new Set<number>();
  const wordRenderedNotaIds = new Set<number>();
  const wordRenderedDokIds = new Set<number>();
  const wordRenderedLampiranIds = new Set<number>();
  const wordRenderedSkIds = new Set<number>();
  let wordHonorTrxCount = 0;

  const wantsAnyPacketWord =
    selected.has('KWITANSI') ||
    selected.has('NOTA') ||
    selected.has('DOKUMEN') ||
    selected.has('LAMPIRAN_KEGIATAN') ||
    selected.has('HONOR_USTADZ') ||
    selected.has('SK_USTADZ');

  if (wantsAnyPacketWord) {
    for (const t of trxs) {
      const tid = Number(t.id);

      if (selected.has('KWITANSI')) {
        for (const k of kwitansisByTrxWord.get(tid) || []) {
          wordRenderedKwtIds.add(Number(k.id));
          pushWordKwitansiPage(k);
        }
      }

      if (selected.has('NOTA')) {
        for (const n of notasByTrxWord.get(tid) || []) {
          wordRenderedNotaIds.add(Number(n.id));
          pushWordNotaPage(n);
        }
      }

      if (selected.has('DOKUMEN')) {
        for (const d of doksByTransaksi.get(tid) || []) {
          wordRenderedDokIds.add(Number(d.id));
          pushWordDokumenPage(d);
        }
      }

      if (selected.has('LAMPIRAN_KEGIATAN')) {
        const linkedLks = getLampiranForTransaksi(db, t).filter(
          (lk) => stage.matchesDate(lk.tanggal) || stage.tahap === 'TAHUNAN'
        );
        for (const lk of linkedLks) {
          wordRenderedLampiranIds.add(Number(lk.id));
        }
        for (const grpLk of groupLampiranRowsForExport(linkedLks)) {
          if (sec3Children.length > 0) {
            sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
          }
          sec3Children.push(...buildLampiranKegiatanSingleWordNodes(grpLk, db));
        }
      }

      if (isHonorTransaction(t)) {
        wordHonorTrxCount++;
        const recipients = resolveHonorRecipientsForTrx(db, t);
        if (selected.has('HONOR_USTADZ')) {
          if (sec3Children.length > 0) {
            sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
          }
          sec3Children.push(...buildTandaTerimaHonorForTrxWordNodes(db, t, recipients));
        }
        if (selected.has('SK_USTADZ') && lpjDataForWord) {
          const matchedSks = matchSkUstadzForRecipients(allSkUstadzWord, recipients);
          for (const sk of matchedSks) {
            if (wordRenderedSkIds.has(Number(sk.ustadz_id))) continue;
            wordRenderedSkIds.add(Number(sk.ustadz_id));
            if (sec3Children.length > 0) {
              sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
            }
            sec3Children.push(...buildSkUstadzWordNodes(sk, lpjDataForWord));
          }
        }
      }
    }
  }

  // Sisa item belum tertaut langsung ke transaksi
  if (selected.has('KWITANSI')) {
    const remKwts = kwitansis.filter((k) => !wordRenderedKwtIds.has(Number(k.id)));
    for (const k of remKwts) {
      wordRenderedKwtIds.add(Number(k.id));
      pushWordKwitansiPage(k);
    }
    if (kwitansis.length === 0) {
      sec3Children.push(
        new Paragraph({ text: '10. LAMPIRAN SEMUA KWITANSI PEMBAYARAN (PORTRAIT)', heading: HeadingLevel.HEADING_2, pageBreakBefore: sec3Children.length > 0 }),
        pText('Belum ada kwitansi yang diterbitkan.', { italics: true, color: '64748B' })
      );
    }
  }

  if (selected.has('DOKUMEN')) {
    const remainingDoks = doks.filter((d) => !wordRenderedDokIds.has(Number(d.id)));
    for (const d of remainingDoks) {
      wordRenderedDokIds.add(Number(d.id));
      pushWordDokumenPage(d);
    }
    if (wordRenderedDokIds.size === 0) {
      sec3Children.push(
        pText('Belum ada dokumen bukti pendukung yang diunggah.', { italics: true, color: '64748B', pageBreakBefore: sec3Children.length > 0 })
      );
    }
  }

  if (selected.has('NOTA')) {
    const remainingNotas = notas.filter((n) => !wordRenderedNotaIds.has(Number(n.id)));
    for (const n of remainingNotas) {
      wordRenderedNotaIds.add(Number(n.id));
      pushWordNotaPage(n);
    }
    if (notas.length === 0) {
      sec3Children.push(
        pText('12. LAMPIRAN SEMUA NOTA PEMBELIAN (PORTRAIT)', { bold: true, size: 24, color: '0F172A', pageBreakBefore: sec3Children.length > 0 }),
        pText('Belum ada salinan nota pembelian.', { italics: true, color: '64748B' })
      );
    }
  }

  if (selected.has('LAMPIRAN_KEGIATAN')) {
    const remLampiranWord = lampiranKegRowsWord.filter((lk) => !wordRenderedLampiranIds.has(Number(lk.id)));
    for (const lk of remLampiranWord) {
      wordRenderedLampiranIds.add(Number(lk.id));
    }
    for (const grpLk of groupLampiranRowsForExport(remLampiranWord)) {
      if (sec3Children.length > 0) {
        sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
      }
      sec3Children.push(...buildLampiranKegiatanSingleWordNodes(grpLk, db));
    }
  }

  if (selected.has('HONOR_USTADZ') && wordHonorTrxCount === 0) {
    if (sec3Children.length > 0) {
      sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    }
    sec3Children.push(...buildHonorUstadzWordNodes(db, jenjangId, tahun, stage.tahap));
  }

  if (selected.has('SK_USTADZ') && lpjDataForWord && wordHonorTrxCount === 0) {
    for (const sk of allSkUstadzWord) {
      if (sec3Children.length > 0) {
        sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
      }
      sec3Children.push(...buildSkUstadzWordNodes(sk, lpjDataForWord));
    }
  }

  if (!completeness.lengkap && (hasAppendixSections || !hasLpjMaster)) {
    sec3Children.push(
      new Paragraph({ text: 'DAFTAR KEKURANGAN KELENGKAPAN SPJ', heading: HeadingLevel.HEADING_2, pageBreakBefore: sec3Children.length > 0 }),
      makeWordKpiStrip([
        ['Total Transaksi', `${completeness.totalTransaksi}`],
        ['Transaksi Belum Lengkap', `${completeness.issues.length}`],
        ['Profil Kurang', `${completeness.missingProfil.length}`],
      ]),
      pText('', { spaceAfter: 40 }),
      ...completeness.missingProfil.map((m) => pText(`• Profil: ${m}`, { color: 'B91C1C' })),
      ...completeness.issues.map((iss) => pText(`• ${iss.nomor_transaksi} (${fmtTgl(iss.tanggal)}) - ${iss.uraian}: ${iss.kekurangan.join('; ')}`, { color: 'B91C1C' }))
    );
  }

  if (selected.has('BA_KAS')) {
    if (sec3Children.length > 0) {
      sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    }
    sec3Children.push(...buildBaKasWordNodes(db, jenjangId, tahun, stage.tahap));
  }

  if (selected.has('INVENTARIS')) {
    if (sec3Children.length > 0) {
      sec3Children.push(new Paragraph({ pageBreakBefore: true, children: [] }));
    }
    sec3Children.push(...buildInventarisWordNodes(db, jenjangId, tahun, stage.tahap));
  }

  if (selected.has('PENGESAHAN')) {
    const isSmk = isSmkProfil(profil);
    const kota = profil.kabupaten || profil.kecamatan || (isPkbm ? 'PKBM' : isSmk ? 'Sekolah' : 'Madrasah');
    const signDateStr = lpjDataForWord?.tanggalPanjang || fmtTglPanjang(stage.closingDateIso);
    sec3Children.push(
      new Paragraph({
        text: (isPkbm || isSmk) ? `LEMBAR PENGESAHAN SPJ BOSP / ARKAS (${stage.shortLabel.toUpperCase()})` : `LEMBAR PENGESAHAN SPJ BOS (${stage.shortLabel.toUpperCase()})`,
        heading: HeadingLevel.HEADING_2,
        pageBreakBefore: sec3Children.length > 0,
      }),
      pText(
        isPkbm
          ? `Laporan Pertanggungjawaban (SPJ) Dana BOP Kesetaraan / BOSP ARKAS ${profil.nama_madrasah || 'PKBM Miftahul Ulum'} periode ${stage.periodeLong} ini disusun sesuai Permendikdasmen Nomor 8 Tahun 2026 dan pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi.`
          : isSmk
            ? `Laporan Pertanggungjawaban (SPJ) Dana BOS / BOSP SMK ${profil.nama_madrasah || 'SMK Miftahul Ulum'} periode ${stage.periodeLong} ini disusun sesuai ketentuan pengelolaan BOSP/ARKAS dan pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi.`
            : `Laporan Pertanggungjawaban (SPJ) Dana BOS ${profil.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum'} periode ${stage.periodeLong} ini disusun sesuai pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi.`,
        { spaceAfter: 240 }
      ),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              makeCell(`Mengetahui,\n${getKepalaLabel(profil)}\n\n\n\n${profil.nama_kepala || '( .................. )'}`, { align: AlignmentType.CENTER }),
              makeCell(`Lunas Dibayar,\n${(isPkbm || isSmk) ? 'Bendahara BOSP' : 'Bendahara BOS'}\n\n\n\n${profil.nama_bendahara || '( .................. )'}`, { align: AlignmentType.CENTER }),
              makeCell(`${kota}, ${signDateStr}\n${isPkbm ? 'Ketua Komite PKBM' : isSmk ? 'Ketua Komite Sekolah' : 'Ketua Komite Madrasah'}\n\n\n\n${profil.nama_komite || '( .................. )'}`, { align: AlignmentType.CENTER }),
            ],
          }),
        ],
      })
    );
  }

  if (sec3Children.length > 0) {
    docSections.push({
      properties: portraitProps,
      children: sec3Children,
    });
  }

  if (selected.has('SK_LEMBAGA') && lpjDataForWord) {
    const skLembagaList = getAllSkLembaga(db, jenjangId, tahun);
    for (const sk of skLembagaList) {
      docSections.push({
        properties: portraitProps,
        children: buildSkLembagaWordNodes(sk, lpjDataForWord),
      });
    }
  }

  const wordDoc = new Document({
    creator: isPkbm ? `SPJ BOSP ARKAS PKBM Miftahul Ulum ${tahun}` : `SPJ BOS Madrasah Diniyah Miftahul Ulum ${tahun}`,
    title: `${profil.nama_madrasah || 'Miftahul Ulum'} - SPJ Lengkap ${stage.label} (F4)`,
    sections: docSections,
  });

  return Buffer.from(await Packer.toBuffer(wordDoc));
}
