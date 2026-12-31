import type express from 'express';
import type Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDb, getTahunFromReq } from './db.ts';
import { requireAuth, resolveAuthorizedJenjangId } from './auth.ts';
import { formatServerRombelLabel } from './yayasanSync.ts';

const F4_PDF_WIDTH_PT = 609.45; // 215 mm
const F4_PDF_HEIGHT_PT = 935.43; // 330 mm
const BLANK_COL_COUNT = 5;

export interface NilaiHarianSiswaRow {
  id: number;
  nis: string;
  nisn: string;
  nama: string;
  jenis_kelamin: string;
  status: string;
}

export interface NilaiHarianKelasSheet {
  kelas_id: number;
  tingkat: string;
  nama_kelas: string;
  label: string;
  wali_kelas: string;
  siswa: NilaiHarianSiswaRow[];
}

export interface NilaiHarianMeta {
  jenjang_id: number;
  kode: string;
  nama_lembaga: string;
  nama_yayasan: string;
  alamat: string;
  nama_kepala: string;
  nip_kepala: string;
  tahun: number;
  semester: string;
  mapel: string;
  guru: string;
  extra_rows: number;
  blank_cols: number;
  include_all_status: boolean;
}

function safeText(v: unknown, maxLen = 160): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function sanitizeExcelCell(v: unknown): string | number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

function safeFilenameToken(raw: string): string {
  return String(raw || 'UNIT')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'UNIT';
}

function uniqueSheetName(baseRaw: string, used: Set<string>): string {
  const cleaned = String(baseRaw || 'Kelas')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = (cleaned || 'Kelas').slice(0, 27);
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    n++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function loadDaftarNilaiHarianData(
  db: Database.Database,
  jenjangId: number,
  options: {
    tahun: number;
    semester?: string;
    kelasId?: number | null;
    allClasses?: boolean;
    mapel?: string;
    guru?: string;
    extraRows?: number;
    includeAllStatus?: boolean;
  }
): { meta: NilaiHarianMeta; sheets: NilaiHarianKelasSheet[]; allKelas: Array<{ id: number; label: string; tingkat: string; nama_kelas: string; wali_kelas: string; jumlah_siswa: number }>; guruOptions: Array<{ id: number; nama: string; jabatan: string; mapel_diampu: string }> } {
  const jRow = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ?')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  const kode = String(jRow?.kode || `J${jenjangId}`).toUpperCase();

  const prof = db
    .prepare(
      `SELECT nama_madrasah, nama_yayasan, alamat, nama_kepala
       FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1`
    )
    .get(jenjangId) as { nama_madrasah?: string; nama_yayasan?: string; alamat?: string; nama_kepala?: string } | undefined;

  const extraRows = Math.max(0, Math.min(20, Number.isFinite(options.extraRows) ? Math.floor(Number(options.extraRows)) : 0));
  const includeAllStatus = Boolean(options.includeAllStatus);
  const semester = String(options.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';

  const statusClause = includeAllStatus ? '' : "AND s.status = 'AKTIF'";
  const kelasRows = db
    .prepare(
      `SELECT k.id, k.tingkat, k.nama_kelas, COALESCE(k.wali_kelas, '') as wali_kelas,
              (SELECT COUNT(*) FROM siswa s WHERE s.jenjang_id = k.jenjang_id AND s.kelas_id = k.id AND s.tahun = ? ${statusClause}) as jumlah_siswa
       FROM santri_kelas k
       WHERE k.jenjang_id = ? AND k.tahun = ? AND COALESCE(k.aktif, 1) = 1
       ORDER BY k.tingkat_urutan ASC, k.tingkat ASC, k.nama_kelas ASC, k.id ASC`
    )
    .all(options.tahun, jenjangId, options.tahun) as Array<{
      id: number;
      tingkat: string;
      nama_kelas: string;
      wali_kelas: string;
      jumlah_siswa: number;
    }>;

  const allKelas = kelasRows.map((k) => ({
    id: k.id,
    tingkat: k.tingkat || '',
    nama_kelas: k.nama_kelas || '',
    label: formatServerRombelLabel(k.tingkat, k.nama_kelas, kode) || k.nama_kelas || `Kelas ${k.id}`,
    wali_kelas: k.wali_kelas || '',
    jumlah_siswa: Number(k.jumlah_siswa || 0),
  }));

  const guruOptions = db
    .prepare(
      `SELECT id, nama, COALESCE(jabatan, '') as jabatan, COALESCE(mapel_diampu, '') as mapel_diampu
       FROM ustadz
       WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1
       ORDER BY nama ASC`
    )
    .all(jenjangId, options.tahun) as Array<{ id: number; nama: string; jabatan: string; mapel_diampu: string }>;

  let targetKelas = allKelas;
  if (!options.allClasses) {
    if (options.kelasId && options.kelasId > 0) {
      targetKelas = allKelas.filter((k) => k.id === options.kelasId);
    } else if (allKelas.length > 0) {
      targetKelas = [allKelas[0]];
    } else {
      targetKelas = [];
    }
  }

  const stmtSiswa = db.prepare(
    `SELECT s.id, COALESCE(s.nis, '') as nis, COALESCE(s.nisn, '') as nisn, s.nama,
            COALESCE(s.jenis_kelamin, 'L') as jenis_kelamin, COALESCE(s.status, 'AKTIF') as status
     FROM siswa s
     WHERE s.jenjang_id = ? AND s.tahun = ? AND s.kelas_id = ? ${statusClause}
     ORDER BY s.nama ASC, s.id ASC`
  );

  const sheets: NilaiHarianKelasSheet[] = targetKelas.map((k) => ({
    kelas_id: k.id,
    tingkat: k.tingkat,
    nama_kelas: k.nama_kelas,
    label: k.label,
    wali_kelas: k.wali_kelas,
    siswa: stmtSiswa.all(jenjangId, options.tahun, k.id) as NilaiHarianSiswaRow[],
  }));

  const meta: NilaiHarianMeta = {
    jenjang_id: jenjangId,
    kode,
    nama_lembaga: prof?.nama_madrasah || jRow?.nama || kode,
    nama_yayasan: prof?.nama_yayasan || 'Yayasan Bhakti',
    alamat: prof?.alamat || '',
    nama_kepala: prof?.nama_kepala || '',
    nip_kepala: '',
    tahun: options.tahun,
    semester,
    mapel: safeText(options.mapel, 120),
    guru: safeText(options.guru, 120),
    extra_rows: extraRows,
    blank_cols: BLANK_COL_COUNT,
    include_all_status: includeAllStatus,
  };

  return { meta, sheets, allKelas, guruOptions };
}

export async function buildDaftarNilaiHarianExcelBuffer(
  meta: NilaiHarianMeta,
  sheets: NilaiHarianKelasSheet[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIM Yayasan Bhakti';
  wb.created = new Date();

  const usedNames = new Set<string>();
  const effectiveSheets =
    sheets.length > 0
      ? sheets
      : [{ kelas_id: 0, tingkat: '', nama_kelas: 'Belum Ada Kelas', label: 'Belum Ada Kelas', wali_kelas: '', siswa: [] }];

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF334155' } },
    left: { style: 'thin', color: { argb: 'FF334155' } },
    bottom: { style: 'thin', color: { argb: 'FF334155' } },
    right: { style: 'thin', color: { argb: 'FF334155' } },
  };

  for (const ks of effectiveSheets) {
    const tabName = uniqueSheetName(ks.nama_kelas || ks.label, usedNames);
    const sh = wb.addWorksheet(tabName, {
      pageSetup: {
        paperSize: 14 as ExcelJS.PaperSize, // Folio / F4 approximate (8.5x13 in)
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
      },
      views: [{ showGridLines: true }],
    });

    // Columns: A=No, B=NIS, C=Nama, D..H = 5 blank columns under Keterangan
    sh.columns = [
      { width: 6 },
      { width: 22 },
      { width: 32 },
      { width: 11 },
      { width: 11 },
      { width: 11 },
      { width: 11 },
      { width: 11 },
    ];

    // Title block
    sh.mergeCells('A1:H1');
    const r1 = sh.getCell('A1');
    r1.value = sanitizeExcelCell(meta.nama_lembaga.toUpperCase());
    r1.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FF1E293B' } };
    r1.alignment = { horizontal: 'center', vertical: 'middle' };
    sh.getRow(1).height = 20;

    sh.mergeCells('A2:H2');
    const r2 = sh.getCell('A2');
    r2.value = 'DAFTAR SISWA & FORMAT NILAI HARIAN';
    r2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF3B449B' } };
    r2.alignment = { horizontal: 'center', vertical: 'middle' };
    sh.getRow(2).height = 17;

    if (meta.alamat) {
      sh.mergeCells('A3:H3');
      const r3 = sh.getCell('A3');
      r3.value = sanitizeExcelCell(meta.alamat);
      r3.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
      r3.alignment = { horizontal: 'center', vertical: 'middle' };
      sh.getRow(3).height = 14;
    }

    // Metadata grid
    sh.getRow(4).height = 6;
    const taLabel = `${meta.tahun}/${meta.tahun + 1} (${meta.semester})`;
    const infoRows: Array<[string, string, string, string]> = [
      ['Kelas / Rombel', `: ${ks.label}`, 'Tahun Ajaran', `: ${taLabel}`],
      ['Wali Kelas', `: ${ks.wali_kelas || '..............................'}`, 'Mata Pelajaran', `: ${meta.mapel || '..............................'}`],
      ['Jumlah Siswa', `: ${ks.siswa.length} siswa`, 'Guru Pengampu', `: ${meta.guru || '..............................'}`],
    ];
    infoRows.forEach((vals, idx) => {
      const rowNum = 5 + idx;
      sh.mergeCells(`A${rowNum}:B${rowNum}`);
      sh.mergeCells(`D${rowNum}:E${rowNum}`);
      sh.mergeCells(`F${rowNum}:H${rowNum}`);
      sh.getCell(`A${rowNum}`).value = vals[0];
      sh.getCell(`A${rowNum}`).font = { name: 'Calibri', size: 10, bold: true };
      sh.getCell(`C${rowNum}`).value = sanitizeExcelCell(vals[1]);
      sh.getCell(`C${rowNum}`).font = { name: 'Calibri', size: 10 };
      sh.getCell(`D${rowNum}`).value = vals[2];
      sh.getCell(`D${rowNum}`).font = { name: 'Calibri', size: 10, bold: true };
      sh.getCell(`F${rowNum}`).value = sanitizeExcelCell(vals[3]);
      sh.getCell(`F${rowNum}`).font = { name: 'Calibri', size: 10 };
      sh.getRow(rowNum).height = 16;
    });

    sh.getRow(8).height = 8;

    // Table header (Row 9 & Row 10): No | NIS | Nama | Keterangan (5 blank columns D..H)
    sh.mergeCells('A9:A10');
    sh.mergeCells('B9:B10');
    sh.mergeCells('C9:C10');
    sh.mergeCells('D9:H9');

    sh.getCell('A9').value = 'No';
    sh.getCell('B9').value = 'NIS';
    sh.getCell('C9').value = 'Nama';
    sh.getCell('D9').value = 'Keterangan';

    for (let r = 9; r <= 10; r++) {
      const row = sh.getRow(r);
      row.height = r === 9 ? 20 : 20;
      for (let c = 1; c <= 8; c++) {
        const cell = row.getCell(c);
        cell.border = thinBorder;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r === 9 ? 'FFE2E8F0' : 'FFF8FAFC' } };
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      }
    }

    // Data rows + optional blank extra rows
    let curRow = 11;
    const totalRows = ks.siswa.length + meta.extra_rows;
    for (let i = 0; i < totalRows; i++) {
      const s = ks.siswa[i];
      const row = sh.getRow(curRow);
      row.height = 20;

      const cNo = row.getCell(1);
      cNo.value = s ? i + 1 : '';
      cNo.alignment = { horizontal: 'center', vertical: 'middle' };
      cNo.font = { name: 'Calibri', size: 10 };
      cNo.border = thinBorder;

      const cNis = row.getCell(2);
      cNis.value = s ? sanitizeExcelCell(s.nis || '-') : '';
      cNis.numFmt = '@';
      cNis.alignment = { horizontal: 'center', vertical: 'middle' };
      cNis.font = { name: 'Calibri', size: 9.5 };
      cNis.border = thinBorder;

      const cNama = row.getCell(3);
      cNama.value = s ? sanitizeExcelCell(s.nama) : '';
      cNama.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      cNama.font = { name: 'Calibri', size: 10 };
      cNama.border = thinBorder;

      for (let c = 4; c <= 8; c++) {
        const cell = row.getCell(c);
        cell.value = '';
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.font = { name: 'Calibri', size: 10 };
        cell.border = thinBorder;
      }

      if (i % 2 === 1 && s) {
        for (let c = 1; c <= 3; c++) {
          row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }
      }
      curRow++;
    }

    if (totalRows === 0) {
      sh.mergeCells(`A${curRow}:H${curRow}`);
      const emptyCell = sh.getCell(`A${curRow}`);
      emptyCell.value = 'Belum ada siswa aktif pada kelas ini.';
      emptyCell.alignment = { horizontal: 'center', vertical: 'middle' };
      emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF64748B' } };
      for (let c = 1; c <= 8; c++) sh.getCell(curRow, c).border = thinBorder;
      sh.getRow(curRow).height = 24;
      curRow++;
    }

    // Signature block
    const sigStart = curRow + 2;
    sh.mergeCells(`A${sigStart}:C${sigStart}`);
    sh.getCell(`A${sigStart}`).value = 'Mengetahui,';
    sh.getCell(`A${sigStart}`).alignment = { horizontal: 'center' };
    sh.getCell(`A${sigStart}`).font = { name: 'Calibri', size: 10 };

    sh.mergeCells(`E${sigStart}:H${sigStart}`);
    sh.getCell(`E${sigStart}`).value = `..................., ${meta.tahun}`;
    sh.getCell(`E${sigStart}`).alignment = { horizontal: 'center' };
    sh.getCell(`E${sigStart}`).font = { name: 'Calibri', size: 10 };

    sh.mergeCells(`A${sigStart + 1}:C${sigStart + 1}`);
    sh.getCell(`A${sigStart + 1}`).value = 'Kepala Madrasah / Sekolah';
    sh.getCell(`A${sigStart + 1}`).alignment = { horizontal: 'center' };
    sh.getCell(`A${sigStart + 1}`).font = { name: 'Calibri', size: 10, bold: true };

    sh.mergeCells(`E${sigStart + 1}:H${sigStart + 1}`);
    sh.getCell(`E${sigStart + 1}`).value = 'Guru Pengampu';
    sh.getCell(`E${sigStart + 1}`).alignment = { horizontal: 'center' };
    sh.getCell(`E${sigStart + 1}`).font = { name: 'Calibri', size: 10, bold: true };

    sh.mergeCells(`A${sigStart + 5}:C${sigStart + 5}`);
    sh.getCell(`A${sigStart + 5}`).value = meta.nama_kepala || '( .................................... )';
    sh.getCell(`A${sigStart + 5}`).alignment = { horizontal: 'center' };
    sh.getCell(`A${sigStart + 5}`).font = { name: 'Calibri', size: 10, bold: true, underline: true };

    sh.mergeCells(`E${sigStart + 5}:H${sigStart + 5}`);
    sh.getCell(`E${sigStart + 5}`).value = meta.guru || '( .................................... )';
    sh.getCell(`E${sigStart + 5}`).alignment = { horizontal: 'center' };
    sh.getCell(`E${sigStart + 5}`).font = { name: 'Calibri', size: 10, bold: true, underline: true };
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildDaftarNilaiHarianPdfBuffer(
  meta: NilaiHarianMeta,
  sheets: NilaiHarianKelasSheet[]
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [F4_PDF_WIDTH_PT, F4_PDF_HEIGHT_PT],
      margins: { top: 34, bottom: 34, left: 32, right: 32 },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 32;
    const width = F4_PDF_WIDTH_PT - 64; // 545.45pt
    const right = left + width;

    // Column widths sum to 545.45pt
    const colNoW = 28;
    const colNisW = 112;
    const colNamaW = 175.45;
    const colBlankW = 46; // 5 * 46 = 230pt
    const colBlankStartX = left + colNoW + colNisW + colNamaW;
    const rowH = 19;
    const headerTopH = 19;
    const headerSubH = 19;

    const effectiveSheets =
      sheets.length > 0
        ? sheets
        : [{ kelas_id: 0, tingkat: '', nama_kelas: 'Belum Ada Kelas', label: 'Belum Ada Kelas', wali_kelas: '', siswa: [] }];

    const drawTableHeader = (y: number) => {
      const totalHdrH = headerTopH + headerSubH;
      // Outer header background
      doc.rect(left, y, colNoW + colNisW + colNamaW, totalHdrH).fillAndStroke('#E2E8F0', '#334155');
      doc.rect(colBlankStartX, y, colBlankW * BLANK_COL_COUNT, headerTopH).fillAndStroke('#E2E8F0', '#334155');
      doc.rect(colBlankStartX, y + headerTopH, colBlankW * BLANK_COL_COUNT, headerSubH).fillAndStroke('#F8FAFC', '#334155');

      // Vertical dividers
      doc.moveTo(left + colNoW, y).lineTo(left + colNoW, y + totalHdrH).lineWidth(0.6).strokeColor('#334155').stroke();
      doc.moveTo(left + colNoW + colNisW, y).lineTo(left + colNoW + colNisW, y + totalHdrH).stroke();
      for (let i = 1; i < BLANK_COL_COUNT; i++) {
        const bx = colBlankStartX + i * colBlankW;
        doc.moveTo(bx, y + headerTopH).lineTo(bx, y + totalHdrH).stroke();
      }

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A');
      doc.text('No', left, y + 14, { width: colNoW, align: 'center' });
      doc.text('NIS', left + colNoW, y + 14, { width: colNisW, align: 'center' });
      doc.text('Nama', left + colNoW + colNisW, y + 14, { width: colNamaW, align: 'center' });
      doc.text('Keterangan', colBlankStartX, y + 5, { width: colBlankW * BLANK_COL_COUNT, align: 'center' });

      return y + totalHdrH;
    };

    const drawPageTitleAndMeta = (ks: NilaiHarianKelasSheet) => {
      let y = 34;
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#0F172A').text(meta.nama_lembaga.toUpperCase(), left, y, { width, align: 'center' });
      y += 16;
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#3B449B').text('DAFTAR SISWA & FORMAT NILAI HARIAN', left, y, { width, align: 'center' });
      y += 14;
      if (meta.alamat) {
        doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(meta.alamat, left, y, { width, align: 'center' });
        y += 11;
      }
      doc.moveTo(left, y).lineTo(right, y).lineWidth(1.2).strokeColor('#0F172A').stroke();
      y += 8;

      const taLabel = `${meta.tahun}/${meta.tahun + 1} (${meta.semester})`;
      doc.fontSize(8.5).fillColor('#0F172A');
      const halfX = left + 295;
      const drawMetaPair = (label: string, val: string, x: number, yy: number, labelW: number, valW: number) => {
        doc.font('Helvetica-Bold').text(label, x, yy, { width: labelW });
        doc.font('Helvetica').text(`: ${val}`, x + labelW, yy, { width: valW });
      };

      drawMetaPair('Kelas / Rombel', ks.label, left, y, 76, 210);
      drawMetaPair('Tahun Ajaran', taLabel, halfX, y, 72, 175);
      y += 13;
      drawMetaPair('Wali Kelas', ks.wali_kelas || '..............................', left, y, 76, 210);
      drawMetaPair('Mata Pelajaran', meta.mapel || '..............................', halfX, y, 72, 175);
      y += 13;
      drawMetaPair('Jumlah Siswa', `${ks.siswa.length} siswa`, left, y, 76, 210);
      drawMetaPair('Guru Pengampu', meta.guru || '..............................', halfX, y, 72, 175);
      y += 18;
      return y;
    };

    effectiveSheets.forEach((ks, sIdx) => {
      if (sIdx > 0) doc.addPage();
      let y = drawPageTitleAndMeta(ks);
      y = drawTableHeader(y);

      const totalRows = ks.siswa.length + meta.extra_rows;
      if (totalRows === 0) {
        doc.rect(left, y, width, 24).lineWidth(0.5).strokeColor('#334155').stroke();
        doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#64748B').text('Belum ada siswa aktif pada kelas ini.', left, y + 7, { width, align: 'center' });
        y += 24;
      } else {
        for (let i = 0; i < totalRows; i++) {
          if (y + rowH > F4_PDF_HEIGHT_PT - 110) {
            doc.addPage();
            doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155').text(
              `Lanjutan Daftar Nilai Harian — ${ks.label} (${meta.tahun}/${meta.tahun + 1})`,
              left,
              32,
              { width, align: 'left' }
            );
            y = drawTableHeader(48);
          }

          const s = ks.siswa[i];
          if (s && i % 2 === 1) {
            doc.rect(left, y, colNoW + colNisW + colNamaW, rowH).fill('#F8FAFC');
          }
          doc.rect(left, y, width, rowH).lineWidth(0.5).strokeColor('#334155').stroke();
          doc.moveTo(left + colNoW, y).lineTo(left + colNoW, y + rowH).stroke();
          doc.moveTo(left + colNoW + colNisW, y).lineTo(left + colNoW + colNisW, y + rowH).stroke();
          for (let b = 0; b < BLANK_COL_COUNT; b++) {
            const bx = colBlankStartX + b * colBlankW;
            doc.moveTo(bx, y).lineTo(bx, y + rowH).stroke();
          }

          if (s) {
            doc.font('Helvetica').fontSize(8).fillColor('#0F172A');
            doc.text(String(i + 1), left, y + 5.5, { width: colNoW, align: 'center' });
            doc.font('Helvetica').fontSize(7.3).text(s.nis || '-', left + colNoW + 2, y + 6, {
              width: colNisW - 4,
              align: 'center',
              ellipsis: true,
            });
            doc.font('Helvetica').fontSize(8).text(s.nama || '-', left + colNoW + colNisW + 4, y + 5.5, {
              width: colNamaW - 8,
              align: 'left',
              ellipsis: true,
            });
          }

          y += rowH;
        }
      }

      // Signature block
      if (y + 82 > F4_PDF_HEIGHT_PT - 34) {
        doc.addPage();
        y = 48;
      } else {
        y += 22;
      }

      const sigLeftX = left + 20;
      const sigRightX = right - 205;
      const sigW = 185;
      doc.font('Helvetica').fontSize(8.5).fillColor('#0F172A');
      doc.text('Mengetahui,', sigLeftX, y, { width: sigW, align: 'center' });
      doc.text(`..................., ${meta.tahun}`, sigRightX, y, { width: sigW, align: 'center' });
      y += 12;
      doc.font('Helvetica-Bold').text('Kepala Madrasah / Sekolah', sigLeftX, y, { width: sigW, align: 'center' });
      doc.font('Helvetica-Bold').text('Guru Pengampu', sigRightX, y, { width: sigW, align: 'center' });
      y += 42;
      doc.font('Helvetica-Bold').text(meta.nama_kepala || '( .................................... )', sigLeftX, y, {
        width: sigW,
        align: 'center',
        underline: Boolean(meta.nama_kepala),
      });
      doc.font('Helvetica-Bold').text(meta.guru || '( .................................... )', sigRightX, y, {
        width: sigW,
        align: 'center',
        underline: Boolean(meta.guru),
      });
    });

    doc.end();
  });
}

export function registerDaftarNilaiHarianRoutes(app: express.Express) {
  app.get('/api/akademik/daftar-nilai-harian', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = Number(req.query.tahun || getTahunFromReq(req));
    const kelasId = req.query.kelas_id ? Number(req.query.kelas_id) : null;
    const allClasses = String(req.query.all_classes || '') === '1';
    const data = loadDaftarNilaiHarianData(db, jenjangId, {
      tahun,
      semester: String(req.query.semester || 'GANJIL'),
      kelasId,
      allClasses,
      mapel: String(req.query.mapel || ''),
      guru: String(req.query.guru || ''),
      extraRows: Number(req.query.extra_rows || 0),
      includeAllStatus: String(req.query.include_all_status || '') === '1',
    });
    res.json(data);
  });

  app.get('/api/akademik/daftar-nilai-harian/excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun || getTahunFromReq(req));
      const allClasses = String(req.query.all_classes || '') === '1';
      const kelasId = req.query.kelas_id ? Number(req.query.kelas_id) : null;
      const { meta, sheets } = loadDaftarNilaiHarianData(db, jenjangId, {
        tahun,
        semester: String(req.query.semester || 'GANJIL'),
        kelasId,
        allClasses,
        mapel: String(req.query.mapel || ''),
        guru: String(req.query.guru || ''),
        extraRows: Number(req.query.extra_rows || 0),
        includeAllStatus: String(req.query.include_all_status || '') === '1',
      });
      const buf = await buildDaftarNilaiHarianExcelBuffer(meta, sheets);
      const labelPart = allClasses
        ? 'Semua_Kelas'
        : safeFilenameToken(sheets[0]?.nama_kelas || 'Kelas');
      const filename = `Daftar_Nilai_Harian_${safeFilenameToken(meta.kode)}_${labelPart}_${tahun}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat file Excel daftar nilai harian.' });
    }
  });

  app.get('/api/akademik/daftar-nilai-harian/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun || getTahunFromReq(req));
      const allClasses = String(req.query.all_classes || '') === '1';
      const kelasId = req.query.kelas_id ? Number(req.query.kelas_id) : null;
      const { meta, sheets } = loadDaftarNilaiHarianData(db, jenjangId, {
        tahun,
        semester: String(req.query.semester || 'GANJIL'),
        kelasId,
        allClasses,
        mapel: String(req.query.mapel || ''),
        guru: String(req.query.guru || ''),
        extraRows: Number(req.query.extra_rows || 0),
        includeAllStatus: String(req.query.include_all_status || '') === '1',
      });
      const buf = await buildDaftarNilaiHarianPdfBuffer(meta, sheets);
      const labelPart = allClasses
        ? 'Semua_Kelas'
        : safeFilenameToken(sheets[0]?.nama_kelas || 'Kelas');
      const filename = `Daftar_Nilai_Harian_${safeFilenameToken(meta.kode)}_${labelPart}_${tahun}_F4.pdf`;
      const inline = String(req.query.inline || '') === '1';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${filename}"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Gagal membuat file PDF daftar nilai harian.' });
    }
  });
}
