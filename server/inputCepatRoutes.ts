import type express from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import path from 'path';
import {
  createNigAllocator,
  getDb,
  getTahunFromReq,
  logAudit,
  recordUstadzRiwayat,
  syncKelasStudentCounts,
  upsertCentralPersonForUnit,
} from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
} from './auth.ts';
import { getSemesterFromReq, syncSingleSiswaRiwayat } from './akademik.ts';
import { ensureSkForUstadz } from './skUstadz.ts';
import {
  cellNum,
  cellText,
  cleanDashEmpty,
  cleanExcelCodeCell,
  createNisAllocator,
  detectSiswaSheetHeader,
  detectUstadzSheetHeader,
  findHeaderCol,
  formatEmisTingkatRombel,
  getDefaultKurikulumForKode,
  getDivisiIdentitasInfo,
  inferTingkatFromNamaKelas,
  isGenericSheetTitle,
  isNonStudentGuideSheet,
  normalizeTahunMasuk,
  normalizeTanggalString,
  parseAktifUstadzCell,
  parseJenisKelaminCell,
  parseStatusSiswaCell,
  parseTingkatRombelCell,
  splitCombinedTtl,
} from './extraRoutes.ts';
import {
  buildCsvErrorReport,
  cleanIdentityCode,
  isNonEmptyIdentity,
  matchCentralPersonCandidate,
  normalizeDateInput,
  summarizePreviewStatuses,
  validateNik,
  validateNisn,
  validateNuptk,
  type ImportRowStatus,
  type PersonCandidateRecord,
} from './inputCepatLogic.ts';
import {
  createCrossUnitGuruAssignments,
  detectDuplicateGuruGroups,
  ensureLinkedStudentEnrollments,
  getLinkedEnrollmentTargetsForJenjang,
  mergeDuplicateGuruRecords,
  registerSantriMutakharrijin,
  resolveRequestedLinkedTargetIds,
} from './yayasanSync.ts';

const inputCepatExcelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext === '.xlsx') {
      cb(null, true);
    } else {
      cb(new Error('Hanya file Excel (.xlsx) yang diizinkan untuk impor data.'));
    }
  },
});

export interface PreviewRowItem {
  sheet: string;
  baris: number;
  status: ImportRowStatus;
  alasan: string;
  nama: string;
  identitas: string;
  detail: string;
  existingId?: number | null;
  matchedOrangId?: number | null;
}

export interface PreviewErrorItem {
  sheet: string;
  baris: number;
  nama: string;
  identitas: string;
  status: ImportRowStatus;
  pesan: string;
}

interface ParsedGuruExcelRow {
  sheet: string;
  baris: number;
  nama: string;
  jk: 'L' | 'P';
  tempatLahir: string;
  tglLahir: string;
  nik: string;
  nuptk: string;
  npk: string;
  nip: string;
  ibuKandung: string;
  jabatan: string;
  tugasTambahan: string;
  mapel: string;
  statusPeg: string;
  jenisPtk: string;
  statusPenugasan: string;
  statusSertifikasi: string;
  pendTerakhir: string;
  jurusan: string;
  tahunLulus: string;
  tmt: string;
  statusNpwp: 'NPWP' | 'NON_NPWP';
  npwp: string;
  honor: number;
  noRek: string;
  bank: string;
  noHp: string;
  email: string;
  emailMadrasah: string;
  passwordAwal: string;
  alamat: string;
  aktif: number;
  colFlags: {
    colNik: boolean;
    colNuptk: boolean;
    colNpk: boolean;
    colNip: boolean;
    colJabatan: boolean;
    colTugasTambahan: boolean;
    colMapel: boolean;
    colStatusPeg: boolean;
    colJenisPtk: boolean;
    colStatusPenugasan: boolean;
    colStatusSertifikasi: boolean;
    colPend: boolean;
    colJurusan: boolean;
    colTahunLulus: boolean;
    colTmt: boolean;
    colStatusNpwp: boolean;
    colNpwp: boolean;
    colHonor: boolean;
    colRek: boolean;
    colBank: boolean;
    colHp: boolean;
    colEmail: boolean;
    colEmailMadrasah: boolean;
    colPasswordAwal: boolean;
    colAlamat: boolean;
    colAktif: boolean;
    colJk: boolean;
    colTtl: boolean;
    colIbu: boolean;
  };
  status: ImportRowStatus;
  alasan: string;
  existingId?: number | null;
  matchedOrangId?: number | null;
}

interface ParsedSiswaExcelRow {
  sheet: string;
  baris: number;
  rawNis: string;
  isAutoNisFlag: boolean;
  tahunMasuk: number;
  nisn: string;
  nik: string;
  noKk: string;
  nama: string;
  jk: 'L' | 'P';
  tempatLahir: string;
  tglLahir: string;
  rawKelas: string;
  tingkatKelas: string;
  namaKelas: string;
  hasEffectiveKelas: boolean;
  ayah: string;
  ibu: string;
  wali: string;
  noHp: string;
  alamat: string;
  desa: string;
  kecamatan: string;
  kabupaten: string;
  kebutuhanKhusus: string;
  disabilitas: string;
  nomorKipPip: string;
  studentStatus: 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF';
  colFlags: {
    colNis: boolean;
    colNisn: boolean;
    colNik: boolean;
    colKk: boolean;
    colJk: boolean;
    colTtl: boolean;
    colAyah: boolean;
    colIbu: boolean;
    colWali: boolean;
    colHp: boolean;
    colAlamat: boolean;
    colDesa: boolean;
    colKec: boolean;
    colKab: boolean;
    colKeb: boolean;
    colDis: boolean;
    colKip: boolean;
    colStatus: boolean;
  };
  status: ImportRowStatus;
  alasan: string;
  existingId?: number | null;
  matchedOrangId?: number | null;
}

function getAllPeopleCandidates(db: ReturnType<typeof getDb>): PersonCandidateRecord[] {
  return db
    .prepare('SELECT id, kode_yayasan, nik, nisn, nuptk, nama_lengkap, jenis_kelamin, tanggal_lahir FROM orang_induk')
    .all() as PersonCandidateRecord[];
}

export function previewAndPrepareGuruWorkbook(
  db: ReturnType<typeof getDb>,
  jenjangId: number,
  tahun: number,
  wb: ExcelJS.Workbook
): {
  parsedRows: ParsedGuruExcelRow[];
  previewRows: PreviewRowItem[];
  errors: PreviewErrorItem[];
  summary: ReturnType<typeof summarizePreviewStatuses>;
} {
  if (!wb.worksheets || wb.worksheets.length === 0) {
    throw new Error('File Excel kosong atau tidak memiliki sheet.');
  }
  const totalSheetRows = wb.worksheets.reduce((sum, s) => sum + (s?.rowCount || 0), 0);
  if (totalSheetRows > 15000) {
    throw new Error('Maksimal 15.000 baris total dalam satu file unggahan.');
  }
  const candidateSheets = wb.worksheets.filter(
    (s) => s && s.rowCount > 0 && (wb.worksheets.length === 1 || !isNonStudentGuideSheet(s.name))
  );
  if (candidateSheets.length === 0) {
    throw new Error('Tidak ditemukan sheet data guru/ustadz yang valid di dalam file Excel.');
  }

  const getStr = (row: ExcelJS.Row, col?: number) => (col ? cellText(row.getCell(col).value) : '');
  const curRows = db.prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ?').all(jenjangId, tahun) as any[];
  const existingById = new Map<number, any>();
  const existingByNik = new Map<string, number>();
  const existingByNuptk = new Map<string, number>();
  const existingByNpk = new Map<string, number>();
  const existingByNama = new Map<string, number[]>();

  for (const r of curRows) {
    existingById.set(r.id, r);
    const rNik = isNonEmptyIdentity(r.nik, 10) ? cleanIdentityCode(r.nik) : '';
    const rNuptk = isNonEmptyIdentity(r.nuptk, 12) ? cleanIdentityCode(r.nuptk) : '';
    const rNpk = isNonEmptyIdentity(r.npk, 6) ? cleanIdentityCode(r.npk) : '';
    if (rNik) existingByNik.set(rNik, r.id);
    if (rNuptk) existingByNuptk.set(rNuptk, r.id);
    if (rNpk) existingByNpk.set(rNpk, r.id);
    if (r.nama) {
      const k = String(r.nama).trim().toLowerCase();
      const arr = existingByNama.get(k) || [];
      arr.push(r.id);
      existingByNama.set(k, arr);
    }
  }

  const allPeople = getAllPeopleCandidates(db);
  const seenNikInFile = new Map<string, string>();
  const seenNuptkInFile = new Map<string, string>();
  const seenNameInFile = new Map<string, string>();

  const parsedRows: ParsedGuruExcelRow[] = [];
  let validSheetsFound = 0;

  for (const sh of candidateSheets) {
    const { headerRowNum, hdrMap, hasHeaders } = detectUstadzSheetHeader(sh);
    const colNama = findHeaderCol(
      hdrMap,
      ['Nama Lengkap & Gelar', 'Nama Lengkap', 'Nama Guru', 'Nama Ustadz', 'Nama GTK', 'Nama PTK', 'Nama'],
      hasHeaders ? undefined : 2
    );
    if (!colNama) continue;
    validSheetsFound++;

    const colJk = findHeaderCol(hdrMap, ['Jenis Kelamin (L/P)', 'Jenis Kelamin', 'L/P', 'JK'], hasHeaders ? undefined : 3);
    const colTempatLahir = findHeaderCol(hdrMap, ['Tempat Lahir', 'Kota Lahir'], hasHeaders ? undefined : 4);
    const colTglLahir = findHeaderCol(hdrMap, ['Tanggal Lahir (YYYY-MM-DD)', 'Tanggal Lahir', 'Tgl Lahir'], hasHeaders ? undefined : 5);
    const colTtlCombined = findHeaderCol(hdrMap, ['Tempat, Tanggal Lahir', 'Tempat Tanggal Lahir', 'TTL']);
    const colNik = findHeaderCol(hdrMap, ['NIK', 'No. KTP', 'No KTP'], hasHeaders ? undefined : 6);
    const colNuptk = findHeaderCol(hdrMap, ['NUPTK'], hasHeaders ? undefined : 7);
    const colNpk = findHeaderCol(hdrMap, ['NPK / PegID', 'NPK PegID', 'NPK', 'PegID', 'Peg ID', 'ID Pegawai']);
    const colNip = findHeaderCol(hdrMap, ['NIP'], hasHeaders ? undefined : 8);
    const colIbu = findHeaderCol(hdrMap, ['Nama Ibu Kandung', 'Nama Ibu'], hasHeaders ? undefined : 9);
    const colJabatan = findHeaderCol(hdrMap, ['Tugas', 'Tugas Utama', 'Jabatan / Tugas Mengajar', 'Jabatan'], hasHeaders ? undefined : 10);
    const colTugasTambahan = findHeaderCol(hdrMap, ['Tugas Tambahan']);
    const colMapel = findHeaderCol(hdrMap, ['Mata Pelajaran', 'Mapel Diampu', 'Mapel'], hasHeaders ? undefined : 11);
    const colStatusPeg = findHeaderCol(hdrMap, ['Status Kepegawaian', 'Kepegawaian'], hasHeaders ? undefined : 12);
    const colJenisPtk = findHeaderCol(hdrMap, ['Jenis PTK', 'Kategori PTK', 'PTK'], hasHeaders ? undefined : 13);
    const colStatusPenugasan = findHeaderCol(hdrMap, ['Penempatan', 'Status Penugasan', 'Satminkal', 'Penugasan']);
    const colStatusSertifikasi = findHeaderCol(hdrMap, ['Status Sertifikasi', 'Sertifikasi']);
    const colPend = findHeaderCol(hdrMap, ['Pendidikan Terakhir', 'Pendidikan', 'Ijazah Terakhir'], hasHeaders ? undefined : 14);
    const colJurusan = findHeaderCol(hdrMap, ['Jurusan', 'Program Studi', 'Prodi'], hasHeaders ? undefined : 15);
    const colTahunLulus = findHeaderCol(hdrMap, ['Tahun Lulus'], hasHeaders ? undefined : 16);
    const colTmt = findHeaderCol(hdrMap, ['TMT Pengangkatan', 'TMT Awal', 'TMT'], hasHeaders ? undefined : 17);
    const colStatusNpwp = findHeaderCol(hdrMap, ['Status NPWP'], hasHeaders ? undefined : 18);
    const colNpwp = findHeaderCol(hdrMap, ['NPWP'], hasHeaders ? undefined : 19);
    const colHonor = findHeaderCol(hdrMap, ['Honor Bulanan (Rp)', 'Honor Bulanan', 'Honor'], hasHeaders ? undefined : 20);
    const colRek = findHeaderCol(hdrMap, ['No. Rekening', 'No Rekening', 'Rekening'], hasHeaders ? undefined : 21);
    const colBank = findHeaderCol(hdrMap, ['Nama Bank', 'Bank'], hasHeaders ? undefined : 22);
    const colHp = findHeaderCol(
      hdrMap,
      ['Nomor Handphone', 'No Handphone', 'No. Handphone', 'Handphone', 'No Telepon', 'No. Telepon', 'Nomor Telepon', 'No. HP', 'No HP', 'HP', 'Telepon'],
      hasHeaders ? undefined : 23
    );
    const colEmail = findHeaderCol(hdrMap, ['Email', 'E-mail'], hasHeaders ? undefined : 24);
    const colEmailMadrasah = findHeaderCol(hdrMap, ['Email Akun Madrasah Digital', 'Akun Madrasah Digital', 'Email Madrasah']);
    const colPasswordAwal = findHeaderCol(hdrMap, ['Password Awal', 'Password Madrasah Digital']);
    const colAlamat = findHeaderCol(hdrMap, ['Alamat Lengkap', 'Alamat'], hasHeaders ? undefined : 25);
    const colAktif = findHeaderCol(
      hdrMap,
      ['Aktif (1=Ya, 0=Tidak)', 'Status Keaktifan', 'Status', 'Aktif', 'Status Aktif'],
      hasHeaders ? undefined : 26
    );

    sh.eachRow((row, rowNum) => {
      if (rowNum <= headerRowNum) return;
      const rawNama = getStr(row, colNama);
      const nikRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNik)));
      const nuptkRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNuptk)));
      const npkRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNpk)));
      const nipRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNip)));
      const jabatan = cleanDashEmpty(getStr(row, colJabatan));

      if (!rawNama || rawNama === '-') {
        const hasAny = Boolean(nikRaw || nuptkRaw || npkRaw || jabatan);
        if (!hasAny) return;
        parsedRows.push({
          sheet: sh.name,
          baris: rowNum,
          nama: '(Tanpa Nama)',
          jk: 'L',
          tempatLahir: '',
          tglLahir: '',
          nik: nikRaw,
          nuptk: nuptkRaw,
          npk: npkRaw,
          nip: nipRaw,
          ibuKandung: '',
          jabatan,
          tugasTambahan: '',
          mapel: '',
          statusPeg: 'GTY / Honor Yayasan',
          jenisPtk: 'Guru Mapel',
          statusPenugasan: 'Satminkal',
          statusSertifikasi: 'Belum Sertifikasi',
          pendTerakhir: 'S-1',
          jurusan: '',
          tahunLulus: '',
          tmt: '',
          statusNpwp: 'NON_NPWP',
          npwp: '',
          honor: 0,
          noRek: '',
          bank: '',
          noHp: '',
          email: '',
          emailMadrasah: '',
          passwordAwal: '',
          alamat: '',
          aktif: 1,
          colFlags: {
            colNik: Boolean(colNik),
            colNuptk: Boolean(colNuptk),
            colNpk: Boolean(colNpk),
            colNip: Boolean(colNip),
            colJabatan: Boolean(colJabatan),
            colTugasTambahan: Boolean(colTugasTambahan),
            colMapel: Boolean(colMapel),
            colStatusPeg: Boolean(colStatusPeg),
            colJenisPtk: Boolean(colJenisPtk),
            colStatusPenugasan: Boolean(colStatusPenugasan),
            colStatusSertifikasi: Boolean(colStatusSertifikasi),
            colPend: Boolean(colPend),
            colJurusan: Boolean(colJurusan),
            colTahunLulus: Boolean(colTahunLulus),
            colTmt: Boolean(colTmt),
            colStatusNpwp: Boolean(colStatusNpwp),
            colNpwp: Boolean(colNpwp),
            colHonor: Boolean(colHonor),
            colRek: Boolean(colRek),
            colBank: Boolean(colBank),
            colHp: Boolean(colHp),
            colEmail: Boolean(colEmail),
            colEmailMadrasah: Boolean(colEmailMadrasah),
            colPasswordAwal: Boolean(colPasswordAwal),
            colAlamat: Boolean(colAlamat),
            colAktif: Boolean(colAktif),
            colJk: Boolean(colJk),
            colTtl: Boolean(colTempatLahir || colTglLahir || colTtlCombined),
            colIbu: Boolean(colIbu),
          },
          status: 'BERMASALAH',
          alasan: 'Nama Lengkap guru/ustadz wajib diisi.',
        });
        return;
      }

      const rowErrors: string[] = [];
      const nikCheck = validateNik(nikRaw);
      if (!nikCheck.valid && nikCheck.error) rowErrors.push(nikCheck.error);
      const nuptkCheck = validateNuptk(nuptkRaw);
      if (!nuptkCheck.valid && nuptkCheck.error) rowErrors.push(nuptkCheck.error);

      let tempatLahir = cleanDashEmpty(getStr(row, colTempatLahir));
      let rawTgl = cleanDashEmpty(getStr(row, colTglLahir));
      if (colTtlCombined && (!tempatLahir || !rawTgl)) {
        const split = splitCombinedTtl(getStr(row, colTtlCombined));
        if (!tempatLahir) tempatLahir = split.tempat;
        if (!rawTgl) rawTgl = split.tanggal;
      }
      const dateCheck = normalizeDateInput(rawTgl);
      if (!dateCheck.valid && dateCheck.error) rowErrors.push(dateCheck.error);

      const nikClean = isNonEmptyIdentity(nikCheck.cleaned, 10) ? nikCheck.cleaned : '';
      const nuptkClean = isNonEmptyIdentity(nuptkCheck.cleaned, 12) ? nuptkCheck.cleaned : '';
      const npkClean = isNonEmptyIdentity(npkRaw, 4) ? cleanIdentityCode(npkRaw) : '';

      // Intra-file duplicate checks (non-empty keys only)
      const locLabel = `${sh.name} Baris ${rowNum}`;
      if (nikClean) {
        const prevLoc = seenNikInFile.get(nikClean);
        if (prevLoc) rowErrors.push(`NIK ganda di dalam file (sudah muncul di ${prevLoc}).`);
        else seenNikInFile.set(nikClean, locLabel);
      }
      if (nuptkClean) {
        const prevLoc = seenNuptkInFile.get(nuptkClean);
        if (prevLoc) rowErrors.push(`NUPTK ganda di dalam file (sudah muncul di ${prevLoc}).`);
        else seenNuptkInFile.set(nuptkClean, locLabel);
      }
      if (!nikClean && !nuptkClean) {
        const nameKey = `${rawNama.toLowerCase()}||${dateCheck.normalized}`;
        const prevLoc = seenNameInFile.get(nameKey);
        if (prevLoc) rowErrors.push(`Nama & tanggal lahir ganda di dalam file (${prevLoc}).`);
        else seenNameInFile.set(nameKey, locLabel);
      }

      // Check central identity conflict
      const centralMatch = matchCentralPersonCandidate(
        {
          nama: rawNama,
          nik: nikClean,
          nuptk: nuptkClean,
          tanggalLahir: dateCheck.normalized,
          allowNameOnlyMatch: !nikClean && !nuptkClean,
        },
        allPeople
      );
      if (centralMatch.conflict && centralMatch.conflictReason) {
        rowErrors.push(centralMatch.conflictReason);
      }

      // Check unit match
      const byNikId = nikClean ? existingByNik.get(nikClean) : undefined;
      const byNuptkId = nuptkClean ? existingByNuptk.get(nuptkClean) : undefined;
      const byNpkId = npkClean ? existingByNpk.get(npkClean) : undefined;
      const unitIds = new Set<number>();
      if (byNikId) unitIds.add(byNikId);
      if (byNuptkId) unitIds.add(byNuptkId);
      if (byNpkId) unitIds.add(byNpkId);

      if (unitIds.size > 1) {
        rowErrors.push('Konflik di lembaga ini: NIK, NUPTK, atau NPK cocok dengan dua data guru berbeda.');
      }

      let existingId: number | undefined = byNikId || byNuptkId || byNpkId;
      if (!existingId && !nikClean && !nuptkClean) {
        const cands = existingByNama.get(rawNama.toLowerCase()) || [];
        if (cands.length === 1) {
          const prevRec = existingById.get(cands[0]);
          const prevTgl = normalizeDateInput(prevRec?.tanggal_lahir || '').normalized;
          if (!dateCheck.normalized || !prevTgl || dateCheck.normalized === prevTgl) {
            existingId = cands[0];
          }
        }
      }

      const jk = colJk ? parseJenisKelaminCell(getStr(row, colJk)) : 'L';
      const tugasTambahan = cleanDashEmpty(getStr(row, colTugasTambahan));
      const rawStatusNpwp = getStr(row, colStatusNpwp).toUpperCase();
      const statusNpwp: 'NPWP' | 'NON_NPWP' = rawStatusNpwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
      const npwp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNpwp)));
      const honor = Math.max(0, colHonor ? cellNum(row.getCell(colHonor).value) : 0);
      const noRek = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colRek)));
      const bank = cleanDashEmpty(getStr(row, colBank));
      const aktif = colAktif ? parseAktifUstadzCell(getStr(row, colAktif)) : 1;
      const ibuKandung = cleanDashEmpty(getStr(row, colIbu));
      const statusPeg = cleanDashEmpty(getStr(row, colStatusPeg));
      const jenisPtk = cleanDashEmpty(getStr(row, colJenisPtk));
      const statusPenugasan = cleanDashEmpty(getStr(row, colStatusPenugasan));
      const statusSertifikasi = cleanDashEmpty(getStr(row, colStatusSertifikasi));
      const pendTerakhir = cleanDashEmpty(getStr(row, colPend));
      const jurusan = cleanDashEmpty(getStr(row, colJurusan));
      const tahunLulus = cleanDashEmpty(getStr(row, colTahunLulus));
      const tmt = normalizeDateInput(cleanDashEmpty(getStr(row, colTmt))).normalized || normalizeTanggalString(cleanDashEmpty(getStr(row, colTmt)));
      const noHp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colHp)));
      const email = cleanDashEmpty(getStr(row, colEmail));
      const emailMadrasah = cleanDashEmpty(getStr(row, colEmailMadrasah));
      const passwordAwal = cleanDashEmpty(getStr(row, colPasswordAwal));
      const alamat = cleanDashEmpty(getStr(row, colAlamat));
      const mapel = cleanDashEmpty(getStr(row, colMapel));

      let rowStatus: ImportRowStatus = 'BARU';
      let alasan = centralMatch.matchedId
        ? `Data baru di lembaga ini (terhubung ke profil Data Induk ${centralMatch.matchedRecord?.kode_yayasan || ''})`
        : 'Guru/ustadz baru siap disimpan';

      if (rowErrors.length > 0) {
        rowStatus = 'BERMASALAH';
        alasan = rowErrors.join(' ');
      } else if (existingId) {
        const prev = existingById.get(existingId) || {};
        const hasDiff =
          (rawNama && rawNama !== String(prev.nama || '')) ||
          (nikClean && nikClean !== cleanIdentityCode(prev.nik || '')) ||
          (nuptkClean && nuptkClean !== cleanIdentityCode(prev.nuptk || '')) ||
          (jabatan && jabatan !== String(prev.jabatan || '')) ||
          (mapel && mapel !== String(prev.mapel_diampu || '')) ||
          (colHonor && honor !== Number(prev.honor_bulanan || 0)) ||
          (noRek && noRek !== cleanIdentityCode(prev.no_rekening || '')) ||
          (bank && bank !== String(prev.nama_bank || '')) ||
          (noHp && noHp !== cleanIdentityCode(prev.no_hp || '')) ||
          (alamat && alamat !== String(prev.alamat || '')) ||
          (colAktif && aktif !== Number(prev.aktif ?? 1));

        if (hasDiff) {
          rowStatus = 'DIPERBARUI';
          alasan = `Memperbarui data guru terdaftar (${prev.nomor_induk_guru || prev.nama})`;
        } else {
          rowStatus = 'DILEWATI';
          alasan = 'Data sama persis dengan data tersimpan — dilewati agar tidak duplikat.';
        }
      }

      parsedRows.push({
        sheet: sh.name,
        baris: rowNum,
        nama: rawNama,
        jk,
        tempatLahir,
        tglLahir: dateCheck.normalized,
        nik: nikCheck.cleaned,
        nuptk: nuptkCheck.cleaned,
        npk: npkRaw,
        nip: nipRaw,
        ibuKandung,
        jabatan: jabatan || 'Ustadz / Guru Diniyah',
        tugasTambahan,
        mapel,
        statusPeg: statusPeg || 'GTY / Honor Yayasan',
        jenisPtk: jenisPtk || jabatan || 'Guru Mapel',
        statusPenugasan: statusPenugasan || 'Satminkal',
        statusSertifikasi: statusSertifikasi || 'Belum Sertifikasi',
        pendTerakhir: pendTerakhir || 'S-1',
        jurusan,
        tahunLulus,
        tmt,
        statusNpwp,
        npwp,
        honor,
        noRek,
        bank,
        noHp,
        email,
        emailMadrasah,
        passwordAwal,
        alamat,
        aktif,
        colFlags: {
          colNik: Boolean(colNik),
          colNuptk: Boolean(colNuptk),
          colNpk: Boolean(colNpk),
          colNip: Boolean(colNip),
          colJabatan: Boolean(colJabatan),
          colTugasTambahan: Boolean(colTugasTambahan),
          colMapel: Boolean(colMapel),
          colStatusPeg: Boolean(colStatusPeg),
          colJenisPtk: Boolean(colJenisPtk),
          colStatusPenugasan: Boolean(colStatusPenugasan),
          colStatusSertifikasi: Boolean(colStatusSertifikasi),
          colPend: Boolean(colPend),
          colJurusan: Boolean(colJurusan),
          colTahunLulus: Boolean(colTahunLulus),
          colTmt: Boolean(colTmt),
          colStatusNpwp: Boolean(colStatusNpwp),
          colNpwp: Boolean(colNpwp),
          colHonor: Boolean(colHonor),
          colRek: Boolean(colRek),
          colBank: Boolean(colBank),
          colHp: Boolean(colHp),
          colEmail: Boolean(colEmail),
          colEmailMadrasah: Boolean(colEmailMadrasah),
          colPasswordAwal: Boolean(colPasswordAwal),
          colAlamat: Boolean(colAlamat),
          colAktif: Boolean(colAktif),
          colJk: Boolean(colJk),
          colTtl: Boolean(colTempatLahir || colTglLahir || colTtlCombined),
          colIbu: Boolean(colIbu),
        },
        status: rowStatus,
        alasan,
        existingId: existingId ?? null,
        matchedOrangId: centralMatch.matchedId ?? null,
      });
    });
  }

  if (validSheetsFound === 0) {
    throw new Error('Kolom "Nama Lengkap" atau "Nama Lengkap & Gelar" tidak ditemukan pada baris header file Excel.');
  }

  const previewRows: PreviewRowItem[] = parsedRows.map((r) => ({
    sheet: r.sheet,
    baris: r.baris,
    status: r.status,
    alasan: r.alasan,
    nama: r.nama,
    identitas: [r.nik ? `NIK ${r.nik}` : '', r.nuptk ? `NUPTK ${r.nuptk}` : ''].filter(Boolean).join(' · ') || '-',
    detail: `${r.jabatan}${r.honor > 0 ? ` · Rp ${r.honor.toLocaleString('id-ID')}` : ''}`,
    existingId: r.existingId,
    matchedOrangId: r.matchedOrangId,
  }));

  const errors: PreviewErrorItem[] = parsedRows
    .filter((r) => r.status === 'BERMASALAH')
    .map((r) => ({
      sheet: r.sheet,
      baris: r.baris,
      nama: r.nama,
      identitas: r.nik || r.nuptk || r.npk || '-',
      status: r.status,
      pesan: r.alasan,
    }));

  const summary = summarizePreviewStatuses(parsedRows.map((r) => r.status));
  return { parsedRows, previewRows, errors, summary };
}

export function previewAndPrepareSiswaWorkbook(
  db: ReturnType<typeof getDb>,
  jenjangId: number,
  tahun: number,
  wb: ExcelJS.Workbook
): {
  parsedRows: ParsedSiswaExcelRow[];
  previewRows: PreviewRowItem[];
  errors: PreviewErrorItem[];
  summary: ReturnType<typeof summarizePreviewStatuses>;
} {
  if (!wb.worksheets || wb.worksheets.length === 0) {
    throw new Error('File Excel kosong atau tidak memiliki sheet.');
  }
  const totalSheetRows = wb.worksheets.reduce((sum, s) => sum + (s?.rowCount || 0), 0);
  if (totalSheetRows > 15000) {
    throw new Error('Maksimal 15.000 baris total dalam satu file unggahan.');
  }
  const candidateSheets = wb.worksheets.filter(
    (s) => s && s.rowCount > 0 && (wb.worksheets.length === 1 || !isNonStudentGuideSheet(s.name))
  );
  if (candidateSheets.length === 0) {
    throw new Error('Tidak ditemukan sheet data siswa yang valid di dalam file Excel.');
  }

  const getStr = (row: ExcelJS.Row, col?: number) => (col ? cellText(row.getCell(col).value) : '');
  const idInfo = getDivisiIdentitasInfo(db, jenjangId);
  const jenjangKode = idInfo.kode;

  const kelasRows = db
    .prepare('SELECT id, LOWER(nama_kelas) as nk FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as Array<{ id: number; nk: string }>;
  const kelasMap = new Map(kelasRows.map((k) => [k.nk.trim(), k.id]));

  const curSiswa = db
    .prepare(
      `SELECT s.*, k.nama_kelas as current_nama_kelas
       FROM siswa s LEFT JOIN santri_kelas k ON k.id = s.kelas_id
       WHERE s.jenjang_id = ? AND s.tahun = ?`
    )
    .all(jenjangId, tahun) as any[];
  const existingById = new Map<number, any>();
  const existingByNis = new Map<string, number>();
  const existingByNisn = new Map<string, number>();
  const existingByNik = new Map<string, number>();
  const existingByNama = new Map<string, number[]>();

  for (const s of curSiswa) {
    existingById.set(s.id, s);
    const nisVal = isNonEmptyIdentity(s.nis, 4) ? cleanIdentityCode(s.nis) : '';
    const nisnVal = isNonEmptyIdentity(s.nisn, 8) ? cleanIdentityCode(s.nisn) : '';
    const nikVal = isNonEmptyIdentity(s.nik, 10) ? cleanIdentityCode(s.nik) : '';
    if (nisVal) existingByNis.set(nisVal.toUpperCase(), s.id);
    if (nisnVal) existingByNisn.set(nisnVal, s.id);
    if (nikVal) existingByNik.set(nikVal, s.id);
    if (s.nama) {
      const k = String(s.nama).trim().toLowerCase();
      const arr = existingByNama.get(k) || [];
      arr.push(s.id);
      existingByNama.set(k, arr);
    }
  }

  const allPeople = getAllPeopleCandidates(db);
  const seenNisInFile = new Map<string, string>();
  const seenNisnInFile = new Map<string, string>();
  const seenNikInFile = new Map<string, string>();
  const seenNameInFile = new Map<string, string>();

  const parsedRows: ParsedSiswaExcelRow[] = [];
  let validSheetsFound = 0;

  for (const sh of candidateSheets) {
    const { headerRowNum, hdrMap, hasHeaders } = detectSiswaSheetHeader(sh);
    const colNama = findHeaderCol(
      hdrMap,
      ['Nama Lengkap Siswa', 'Nama Lengkap', 'Nama Siswa', 'Nama'],
      hasHeaders ? undefined : 7
    );
    if (!colNama) continue;
    validSheetsFound++;

    const colNis = findHeaderCol(
      hdrMap,
      ['NIS (Kosongkan = Otomatis)', 'NIS Kosongkan Otomatis', 'NIS', 'Nomor Induk Siswa'],
      hasHeaders ? undefined : 2
    );
    const colTahunMasuk = findHeaderCol(hdrMap, ['Tahun Masuk', 'Angkatan', 'Tahun Ajaran Masuk']);
    const colNisn = findHeaderCol(hdrMap, ['NISN'], hasHeaders ? undefined : 4);
    const colNik = findHeaderCol(hdrMap, ['NIK', 'NIK Siswa'], hasHeaders ? undefined : 5);
    const colKk = findHeaderCol(hdrMap, ['No. KK', 'No KK', 'KK', 'Nomor KK'], hasHeaders ? undefined : 6);
    const colJk = findHeaderCol(hdrMap, ['L/P', 'Jenis Kelamin (L/P)', 'Jenis Kelamin', 'JK'], hasHeaders ? undefined : 8);
    const colTempatLahir = findHeaderCol(hdrMap, ['Tempat Lahir', 'Kota Lahir'], hasHeaders ? undefined : 9);
    const colTglLahir = findHeaderCol(hdrMap, ['Tanggal Lahir (YYYY-MM-DD)', 'Tanggal Lahir', 'Tgl Lahir'], hasHeaders ? undefined : 10);
    const colTtlCombined = findHeaderCol(hdrMap, ['Tempat, Tanggal Lahir', 'Tempat Tanggal Lahir', 'TTL']);
    const colKelas = findHeaderCol(
      hdrMap,
      ['Tingkat - Rombel', 'Tingkat Rombel', 'Nama Kelas / Rombel', 'Nama Kelas', 'Kelas / Rombel', 'Kelas', 'Rombel'],
      hasHeaders ? undefined : 11
    );
    const colAyah = findHeaderCol(hdrMap, ['Nama Ayah Kandung', 'Nama Ayah', 'Ayah'], hasHeaders ? undefined : 12);
    const colIbu = findHeaderCol(hdrMap, ['Nama Ibu Kandung', 'Nama Ibu', 'Ibu'], hasHeaders ? undefined : 13);
    const colWali = findHeaderCol(hdrMap, ['Nama Wali', 'Wali']);
    const colHp = findHeaderCol(
      hdrMap,
      ['No Telepon', 'No. Telepon', 'Nomor Telepon', 'No. HP', 'No HP', 'HP', 'Telepon'],
      hasHeaders ? undefined : 14
    );
    const colAlamat = findHeaderCol(hdrMap, ['Alamat Lengkap', 'Alamat'], hasHeaders ? undefined : 15);
    const colDesa = findHeaderCol(hdrMap, ['Desa', 'Kelurahan'], hasHeaders ? undefined : 16);
    const colKec = findHeaderCol(hdrMap, ['Kecamatan'], hasHeaders ? undefined : 17);
    const colKab = findHeaderCol(hdrMap, ['Kabupaten', 'Kota'], hasHeaders ? undefined : 18);
    const colKeb = findHeaderCol(hdrMap, ['Kebutuhan Khusus']);
    const colDis = findHeaderCol(hdrMap, ['Disabilitas']);
    const colKip = findHeaderCol(hdrMap, ['Nomor KIP/PIP', 'Nomor KIP PIP', 'No KIP/PIP', 'No KIP', 'KIP/PIP', 'KIP', 'PIP']);
    const colStatus = findHeaderCol(hdrMap, ['Status', 'Status Keaktifan'], hasHeaders ? undefined : 19);

    const sheetFallbackKelas = !isGenericSheetTitle(sh.name) ? sh.name.trim() : '';

    sh.eachRow((row, rowNum) => {
      if (rowNum <= headerRowNum) return;
      const rawNis = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNis)));
      const isAutoNisFlag = !rawNis || rawNis.toUpperCase() === 'AUTO';
      const nisnRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNisn)));
      const nikRaw = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colNik)));
      const rawNama = getStr(row, colNama);

      if (!rawNama || rawNama === '-') {
        if (!rawNis && !nisnRaw && !nikRaw) return;
        parsedRows.push({
          sheet: sh.name,
          baris: rowNum,
          rawNis,
          isAutoNisFlag,
          tahunMasuk: tahun,
          nisn: nisnRaw,
          nik: nikRaw,
          noKk: '',
          nama: '(Tanpa Nama)',
          jk: 'L',
          tempatLahir: '',
          tglLahir: '',
          rawKelas: '',
          tingkatKelas: '',
          namaKelas: '',
          hasEffectiveKelas: false,
          ayah: '',
          ibu: '',
          wali: '',
          noHp: '',
          alamat: '',
          desa: '',
          kecamatan: '',
          kabupaten: '',
          kebutuhanKhusus: 'Tidak Ada',
          disabilitas: 'Tidak Ada',
          nomorKipPip: '',
          studentStatus: 'AKTIF',
          colFlags: {
            colNis: Boolean(colNis),
            colNisn: Boolean(colNisn),
            colNik: Boolean(colNik),
            colKk: Boolean(colKk),
            colJk: Boolean(colJk),
            colTtl: Boolean(colTempatLahir || colTglLahir || colTtlCombined),
            colAyah: Boolean(colAyah),
            colIbu: Boolean(colIbu),
            colWali: Boolean(colWali),
            colHp: Boolean(colHp),
            colAlamat: Boolean(colAlamat),
            colDesa: Boolean(colDesa),
            colKec: Boolean(colKec),
            colKab: Boolean(colKab),
            colKeb: Boolean(colKeb),
            colDis: Boolean(colDis),
            colKip: Boolean(colKip),
            colStatus: Boolean(colStatus),
          },
          status: 'BERMASALAH',
          alasan: 'Nama Lengkap Siswa wajib diisi.',
        });
        return;
      }

      const rowErrors: string[] = [];
      const nikCheck = validateNik(nikRaw);
      if (!nikCheck.valid && nikCheck.error) rowErrors.push(nikCheck.error);
      const nisnCheck = validateNisn(nisnRaw);
      if (!nisnCheck.valid && nisnCheck.error) rowErrors.push(nisnCheck.error);

      let tempatLahir = getStr(row, colTempatLahir);
      let rawTgl = getStr(row, colTglLahir);
      if (colTtlCombined && (!tempatLahir || !rawTgl)) {
        const split = splitCombinedTtl(getStr(row, colTtlCombined));
        if (!tempatLahir) tempatLahir = split.tempat;
        if (!rawTgl) rawTgl = split.tanggal;
      }
      const dateCheck = normalizeDateInput(rawTgl);
      if (!dateCheck.valid && dateCheck.error) rowErrors.push(dateCheck.error);

      const nikClean = isNonEmptyIdentity(nikCheck.cleaned, 10) ? nikCheck.cleaned : '';
      const nisnClean = isNonEmptyIdentity(nisnCheck.cleaned, 8) ? nisnCheck.cleaned : '';
      const nisClean = !isAutoNisFlag && isNonEmptyIdentity(rawNis, 4) ? rawNis : '';

      const locLabel = `${sh.name} Baris ${rowNum}`;
      if (nisClean) {
        const prevLoc = seenNisInFile.get(nisClean.toUpperCase());
        if (prevLoc) rowErrors.push(`NIS ganda di dalam file (${prevLoc}).`);
        else seenNisInFile.set(nisClean.toUpperCase(), locLabel);
      }
      if (nisnClean) {
        const prevLoc = seenNisnInFile.get(nisnClean);
        if (prevLoc) rowErrors.push(`NISN ganda di dalam file (${prevLoc}).`);
        else seenNisnInFile.set(nisnClean, locLabel);
      }
      if (nikClean) {
        const prevLoc = seenNikInFile.get(nikClean);
        if (prevLoc) rowErrors.push(`NIK ganda di dalam file (${prevLoc}).`);
        else seenNikInFile.set(nikClean, locLabel);
      }
      if (!nisClean && !nisnClean && !nikClean) {
        const nameKey = `${rawNama.toLowerCase()}||${dateCheck.normalized}`;
        const prevLoc = seenNameInFile.get(nameKey);
        if (prevLoc) rowErrors.push(`Nama & tanggal lahir ganda di dalam file (${prevLoc}).`);
        else seenNameInFile.set(nameKey, locLabel);
      }

      const centralMatch = matchCentralPersonCandidate(
        {
          nama: rawNama,
          nik: nikClean,
          nisn: nisnClean,
          tanggalLahir: dateCheck.normalized,
          allowNameOnlyMatch: !nikClean && !nisnClean,
        },
        allPeople
      );
      if (centralMatch.conflict && centralMatch.conflictReason) {
        rowErrors.push(centralMatch.conflictReason);
      }

      const byNisId = nisClean ? existingByNis.get(nisClean.toUpperCase()) : undefined;
      const byNisnId = nisnClean ? existingByNisn.get(nisnClean) : undefined;
      const byNikId = nikClean ? existingByNik.get(nikClean) : undefined;
      const unitIds = new Set<number>();
      if (byNisId) unitIds.add(byNisId);
      if (byNisnId) unitIds.add(byNisnId);
      if (byNikId) unitIds.add(byNikId);
      if (unitIds.size > 1) {
        rowErrors.push('Konflik di lembaga ini: NIS, NISN, atau NIK merujuk pada dua siswa berbeda.');
      }

      let existingId: number | undefined = byNisId || byNisnId || byNikId;
      if (!existingId && !nisClean && !nisnClean && !nikClean) {
        const cands = existingByNama.get(rawNama.toLowerCase()) || [];
        if (cands.length === 1) {
          const prevRec = existingById.get(cands[0]);
          const prevTgl = normalizeDateInput(prevRec?.tanggal_lahir || '').normalized;
          if (!dateCheck.normalized || !prevTgl || dateCheck.normalized === prevTgl) {
            existingId = cands[0];
          }
        }
      }

      const rowTahunMasuk = normalizeTahunMasuk(getStr(row, colTahunMasuk), tahun);
      const jk = colJk ? parseJenisKelaminCell(getStr(row, colJk)) : 'L';
      const rawKelasCell = getStr(row, colKelas);
      const rawKelas = rawKelasCell || sheetFallbackKelas;
      const parsedKelas = parseTingkatRombelCell(rawKelas, jenjangKode);
      const hasEffectiveKelas = Boolean(colKelas || sheetFallbackKelas);
      const ayah = cleanDashEmpty(getStr(row, colAyah));
      const ibu = cleanDashEmpty(getStr(row, colIbu));
      const wali = cleanDashEmpty(getStr(row, colWali));
      const noHp = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colHp)));
      const alamat = getStr(row, colAlamat);
      const desa = getStr(row, colDesa);
      const kecamatan = getStr(row, colKec);
      const kabupaten = getStr(row, colKab);
      const kebutuhanKhusus = getStr(row, colKeb) || 'Tidak Ada';
      const disabilitas = getStr(row, colDis) || 'Tidak Ada';
      const nomorKipPip = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colKip)));
      const studentStatus = parseStatusSiswaCell(getStr(row, colStatus));
      const noKk = cleanDashEmpty(cleanExcelCodeCell(getStr(row, colKk)));

      let rowStatus: ImportRowStatus = 'BARU';
      let alasan = centralMatch.matchedId
        ? `Siswa/santri baru di lembaga ini (terhubung profil Data Induk ${centralMatch.matchedRecord?.kode_yayasan || ''})`
        : 'Siswa/santri baru siap disimpan (NIS otomatis)';

      if (rowErrors.length > 0) {
        rowStatus = 'BERMASALAH';
        alasan = rowErrors.join(' ');
      } else if (existingId) {
        const prev = existingById.get(existingId) || {};
        const prevKelasId = prev.kelas_id ?? null;
        const targetKelasId = parsedKelas.namaKelas
          ? kelasMap.get(parsedKelas.namaKelas.toLowerCase()) ??
            (rawKelas ? kelasMap.get(rawKelas.toLowerCase()) ?? null : null)
          : null;
        const kelasChanged =
          hasEffectiveKelas &&
          parsedKelas.namaKelas &&
          (targetKelasId === null ? true : targetKelasId !== prevKelasId);

        const hasDiff =
          (rawNama && rawNama !== String(prev.nama || '')) ||
          (nisnClean && nisnClean !== cleanIdentityCode(prev.nisn || '')) ||
          (nikClean && nikClean !== cleanIdentityCode(prev.nik || '')) ||
          Boolean(kelasChanged) ||
          (ayah && ayah !== String(prev.nama_ayah || '')) ||
          (ibu && ibu !== String(prev.nama_ibu || '')) ||
          (wali && wali !== String(prev.nama_wali || '')) ||
          (noHp && noHp !== cleanIdentityCode(prev.no_hp || '')) ||
          (alamat && alamat !== String(prev.alamat || '')) ||
          (colStatus && studentStatus !== String(prev.status || 'AKTIF'));

        if (hasDiff) {
          rowStatus = 'DIPERBARUI';
          alasan = `Memperbarui data siswa terdaftar (NIS ${prev.nis || '-'})`;
        } else {
          rowStatus = 'DILEWATI';
          alasan = 'Data sama persis dengan data tersimpan — dilewati agar tidak duplikat.';
        }
      }

      parsedRows.push({
        sheet: sh.name,
        baris: rowNum,
        rawNis,
        isAutoNisFlag,
        tahunMasuk: rowTahunMasuk,
        nisn: nisnCheck.cleaned,
        nik: nikCheck.cleaned,
        noKk,
        nama: rawNama,
        jk,
        tempatLahir,
        tglLahir: dateCheck.normalized,
        rawKelas,
        tingkatKelas: parsedKelas.tingkat,
        namaKelas: parsedKelas.namaKelas,
        hasEffectiveKelas,
        ayah,
        ibu,
        wali,
        noHp,
        alamat,
        desa,
        kecamatan,
        kabupaten,
        kebutuhanKhusus,
        disabilitas,
        nomorKipPip,
        studentStatus,
        colFlags: {
          colNis: Boolean(colNis),
          colNisn: Boolean(colNisn),
          colNik: Boolean(colNik),
          colKk: Boolean(colKk),
          colJk: Boolean(colJk),
          colTtl: Boolean(colTempatLahir || colTglLahir || colTtlCombined),
          colAyah: Boolean(colAyah),
          colIbu: Boolean(colIbu),
          colWali: Boolean(colWali),
          colHp: Boolean(colHp),
          colAlamat: Boolean(colAlamat),
          colDesa: Boolean(colDesa),
          colKec: Boolean(colKec),
          colKab: Boolean(colKab),
          colKeb: Boolean(colKeb),
          colDis: Boolean(colDis),
          colKip: Boolean(colKip),
          colStatus: Boolean(colStatus),
        },
        status: rowStatus,
        alasan,
        existingId: existingId ?? null,
        matchedOrangId: centralMatch.matchedId ?? null,
      });
    });
  }

  if (validSheetsFound === 0) {
    throw new Error('Kolom "Nama Lengkap" atau "Nama Lengkap Siswa" tidak ditemukan pada baris header file Excel.');
  }

  const previewRows: PreviewRowItem[] = parsedRows.map((r) => ({
    sheet: r.sheet,
    baris: r.baris,
    status: r.status,
    alasan: r.alasan,
    nama: r.nama,
    identitas: [r.nisn ? `NISN ${r.nisn}` : '', r.nik ? `NIK ${r.nik}` : ''].filter(Boolean).join(' · ') || '-',
    detail: [r.namaKelas || 'Tanpa Rombel', r.studentStatus].join(' · '),
    existingId: r.existingId,
    matchedOrangId: r.matchedOrangId,
  }));

  const errors: PreviewErrorItem[] = parsedRows
    .filter((r) => r.status === 'BERMASALAH')
    .map((r) => ({
      sheet: r.sheet,
      baris: r.baris,
      nama: r.nama,
      identitas: r.nisn || r.nik || r.rawNis || '-',
      status: r.status,
      pesan: r.alasan,
    }));

  const summary = summarizePreviewStatuses(parsedRows.map((r) => r.status));
  return { parsedRows, previewRows, errors, summary };
}

export function commitPreparedGuruRows(
  db: ReturnType<typeof getDb>,
  actorId: number,
  jenjangId: number,
  tahun: number,
  parsedRows: ParsedGuruExcelRow[]
) {
  const nigAllocator = createNigAllocator(db, jenjangId, tahun);
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let problemCount = 0;
  const newIds: number[] = [];

  const ins = db.prepare(
    `INSERT INTO ustadz (
      jenjang_id, tahun, nama, nik, nuptk, npk, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
      nip, jenis_kelamin, tempat_lahir, tanggal_lahir, nama_ibu_kandung, status_kepegawaian, jenis_ptk,
      status_penugasan, status_sertifikasi, pendidikan_terakhir,
      jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, no_hp, email, email_madrasah, password_awal, alamat, mapel_diampu,
      nomor_induk_guru
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const upd = db.prepare(
    `UPDATE ustadz SET
      nama = ?, nik = ?, nuptk = ?, npk = ?, jabatan = ?, status_npwp = ?, npwp = ?, honor_bulanan = ?, no_rekening = ?, nama_bank = ?, aktif = ?,
      nip = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?, nama_ibu_kandung = ?, status_kepegawaian = ?, jenis_ptk = ?,
      status_penugasan = ?, status_sertifikasi = ?, pendidikan_terakhir = ?, jurusan = ?, tahun_lulus = ?, tmt_pengangkatan = ?,
      tugas_tambahan = ?, no_hp = ?, email = ?, email_madrasah = ?, password_awal = ?, alamat = ?, mapel_diampu = ?
     WHERE id = ?`
  );

  db.transaction(() => {
    for (const r of parsedRows) {
      if (r.status === 'BERMASALAH') {
        problemCount++;
        continue;
      }
      if (r.status === 'DILEWATI') {
        skipped++;
        continue;
      }

      if (r.status === 'DIPERBARUI' && r.existingId) {
        const prev = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(r.existingId) as any;
        if (!prev) {
          skipped++;
          continue;
        }
        const f = r.colFlags;
        const mNik = f.colNik ? r.nik || String(prev.nik || '') : String(prev.nik || '');
        const mNuptk = f.colNuptk ? r.nuptk || String(prev.nuptk || '') : String(prev.nuptk || '');
        const mNpk = f.colNpk ? r.npk || String(prev.npk || '') : String(prev.npk || '');
        const mJabatan = f.colJabatan ? r.jabatan || String(prev.jabatan || 'Ustadz / Guru Diniyah') : String(prev.jabatan || 'Ustadz / Guru Diniyah');
        const mStatusNpwp = f.colStatusNpwp ? r.statusNpwp : prev.status_npwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
        const mNpwp = f.colNpwp ? r.npwp || String(prev.npwp || '') : String(prev.npwp || '');
        const mHonor = f.colHonor ? r.honor : Number(prev.honor_bulanan || 0);
        const mRek = f.colRek ? r.noRek || String(prev.no_rekening || '') : String(prev.no_rekening || '');
        const mBank = f.colBank ? r.bank || String(prev.nama_bank || '') : String(prev.nama_bank || '');
        const mAktif = f.colAktif ? r.aktif : Number(prev.aktif ?? 1);
        const mNip = f.colNip ? r.nip || String(prev.nip || '') : String(prev.nip || '');
        const mJk = f.colJk ? r.jk : prev.jenis_kelamin === 'P' ? 'P' : 'L';
        const mTempat = f.colTtl ? r.tempatLahir || String(prev.tempat_lahir || '') : String(prev.tempat_lahir || '');
        const mTgl = f.colTtl ? r.tglLahir || String(prev.tanggal_lahir || '') : String(prev.tanggal_lahir || '');
        const mIbu = f.colIbu ? r.ibuKandung || String(prev.nama_ibu_kandung || '') : String(prev.nama_ibu_kandung || '');
        const mPeg = f.colStatusPeg ? r.statusPeg || String(prev.status_kepegawaian || 'Non PNS') : String(prev.status_kepegawaian || 'Non PNS');
        const mPtk = f.colJenisPtk ? r.jenisPtk || String(prev.jenis_ptk || mJabatan) : String(prev.jenis_ptk || mJabatan);
        const mPen = f.colStatusPenugasan ? r.statusPenugasan || String(prev.status_penugasan || 'Satminkal') : String(prev.status_penugasan || 'Satminkal');
        const mSert = f.colStatusSertifikasi ? r.statusSertifikasi || String(prev.status_sertifikasi || 'Belum Sertifikasi') : String(prev.status_sertifikasi || 'Belum Sertifikasi');
        const mPend = f.colPend ? r.pendTerakhir || String(prev.pendidikan_terakhir || 'S-1') : String(prev.pendidikan_terakhir || 'S-1');
        const mJur = f.colJurusan ? r.jurusan || String(prev.jurusan || '') : String(prev.jurusan || '');
        const mLulus = f.colTahunLulus ? r.tahunLulus || String(prev.tahun_lulus || '') : String(prev.tahun_lulus || '');
        const mTmt = f.colTmt ? r.tmt || String(prev.tmt_pengangkatan || '') : String(prev.tmt_pengangkatan || '');
        const mTugas = f.colTugasTambahan ? r.tugasTambahan || String(prev.tugas_tambahan || '') : String(prev.tugas_tambahan || '');
        const mHp = f.colHp ? r.noHp || String(prev.no_hp || '') : String(prev.no_hp || '');
        const mEmail = f.colEmail ? r.email || String(prev.email || '') : String(prev.email || '');
        const mEmailM = f.colEmailMadrasah ? r.emailMadrasah || String(prev.email_madrasah || '') : String(prev.email_madrasah || '');
        const mPass = f.colPasswordAwal ? r.passwordAwal || String(prev.password_awal || '') : String(prev.password_awal || '');
        const mAlamat = f.colAlamat ? r.alamat || String(prev.alamat || '') : String(prev.alamat || '');
        const mMapel = f.colMapel ? r.mapel || String(prev.mapel_diampu || mJabatan) : String(prev.mapel_diampu || mJabatan);

        upd.run(
          r.nama,
          mNik,
          mNuptk,
          mNpk,
          mJabatan,
          mStatusNpwp,
          mNpwp,
          mHonor,
          mRek,
          mBank,
          mAktif,
          mNip,
          mJk,
          mTempat,
          mTgl,
          mIbu,
          mPeg,
          mPtk,
          mPen,
          mSert,
          mPend,
          mJur,
          mLulus,
          mTmt,
          mTugas,
          mHp,
          mEmail,
          mEmailM,
          mPass,
          mAlamat,
          mMapel,
          r.existingId
        );

        const oid = upsertCentralPersonForUnit(db, {
          existingOrangId: prev.orang_id ?? r.matchedOrangId ?? null,
          jenjangId,
          peranKategori: 'USTADZ_GURU',
          nama: r.nama,
          nik: mNik,
          nuptk: mNuptk,
          jenisKelamin: mJk,
          tempatLahir: mTempat,
          tanggalLahir: mTgl,
          noHp: mHp,
          email: mEmail,
          alamat: mAlamat,
          jabatanAtauKelas: mJabatan,
          nomorIndukUnit: prev.nomor_induk_guru || mNuptk || mNik,
          ustadzId: r.existingId,
          tahunMulai: tahun,
          statusKeanggotaan: mAktif ? 'AKTIF' : 'NONAKTIF',
        });
        if (prev.orang_id !== oid) {
          db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(oid, r.existingId);
        }
        if (prev.jabatan !== mJabatan || Number(prev.honor_bulanan || 0) !== mHonor || Number(prev.aktif ?? 1) !== mAktif) {
          recordUstadzRiwayat(db, r.existingId, 'Pembaruan melalui Impor Excel');
        }
        updated++;
      } else {
        const finalNig = nigAllocator.next();
        const info = ins.run(
          jenjangId,
          tahun,
          r.nama,
          r.nik,
          r.nuptk,
          r.npk,
          r.jabatan,
          r.statusNpwp,
          r.npwp,
          r.honor,
          r.noRek,
          r.bank,
          r.aktif,
          r.nip,
          r.jk,
          r.tempatLahir,
          r.tglLahir,
          r.ibuKandung,
          r.statusPeg,
          r.jenisPtk,
          r.statusPenugasan,
          r.statusSertifikasi,
          r.pendTerakhir,
          r.jurusan,
          r.tahunLulus,
          r.tmt,
          r.tugasTambahan,
          r.noHp,
          r.email,
          r.emailMadrasah,
          r.passwordAwal,
          r.alamat,
          r.mapel || r.jabatan,
          finalNig
        );
        const nid = Number(info.lastInsertRowid);
        const oid = upsertCentralPersonForUnit(db, {
          existingOrangId: r.matchedOrangId ?? null,
          jenjangId,
          peranKategori: 'USTADZ_GURU',
          nama: r.nama,
          nik: r.nik,
          nuptk: r.nuptk || r.npk,
          jenisKelamin: r.jk,
          tempatLahir: r.tempatLahir,
          tanggalLahir: r.tglLahir,
          noHp: r.noHp,
          email: r.email,
          alamat: r.alamat,
          jabatanAtauKelas: r.jabatan,
          nomorIndukUnit: finalNig,
          ustadzId: nid,
          tahunMulai: tahun,
          statusKeanggotaan: r.aktif ? 'AKTIF' : 'NONAKTIF',
        });
        db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(oid, nid);
        recordUstadzRiwayat(db, nid, 'Penugasan awal (Impor Excel Input Cepat)');
        newIds.push(nid);
        imported++;
      }
    }

    for (const nid of newIds) {
      ensureSkForUstadz(db, nid, tahun);
    }
  })();

  logAudit(
    db,
    actorId,
    'IMPOR_CEPAT_GURU',
    'ustadz',
    null,
    `Impor Excel Guru Input Cepat (jenjang ${jenjangId}, TA ${tahun}): ${imported} baru, ${updated} diperbarui, ${skipped} dilewati, ${problemCount} bermasalah`,
    jenjangId
  );

  return { imported, updated, skipped, problemCount };
}

export function commitPreparedSiswaRows(
  db: ReturnType<typeof getDb>,
  actorId: number,
  jenjangId: number,
  tahun: number,
  semester: 'GANJIL' | 'GENAP',
  parsedRows: ParsedSiswaExcelRow[],
  options?: { autoLink?: boolean; actorName?: string }
) {
  const autoLinkEnabled = options?.autoLink !== false;
  const defaultTargetIds = autoLinkEnabled
    ? getLinkedEnrollmentTargetsForJenjang(db, jenjangId).map((t) => t.id)
    : [];
  const nisAllocator = createNisAllocator(db, jenjangId, tahun);
  const jenjangKode = nisAllocator.info.kode;
  const defaultKurikulum = getDefaultKurikulumForKode(jenjangKode);
  const peranSiswa: 'SANTRI' | 'SISWA' = ['ULA', 'WST', 'PONPES'].includes(String(jenjangKode || '').toUpperCase())
    ? 'SANTRI'
    : 'SISWA';

  const kelasRows = db
    .prepare('SELECT id, LOWER(nama_kelas) as nk FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as Array<{ id: number; nk: string }>;
  const kelasMap = new Map(kelasRows.map((k) => [k.nk.trim(), k.id]));

  const insKelas = db.prepare(
    `INSERT INTO santri_kelas (jenjang_id, tahun, tingkat, nama_kelas, kurikulum, wali_kelas, jumlah_putra, jumlah_putri, keterangan, aktif)
     VALUES (?, ?, ?, ?, ?, '', 0, 0, 'Dibuat otomatis saat impor Excel Input Cepat', 1)`
  );
  const ins = db.prepare(
    `INSERT INTO siswa (
      jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
      nama_ayah, nama_ibu, nama_wali, no_hp, alamat, desa, kecamatan, kabupaten,
      kebutuhan_khusus, disabilitas, nomor_kip_pip, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const upd = db.prepare(
    `UPDATE siswa SET
      kelas_id = ?, nis = ?, nisn = ?, nik = ?, no_kk = ?, nama = ?, jenis_kelamin = ?, tempat_lahir = ?, tanggal_lahir = ?,
      nama_ayah = ?, nama_ibu = ?, nama_wali = ?, no_hp = ?, alamat = ?, desa = ?, kecamatan = ?, kabupaten = ?,
      kebutuhan_khusus = ?, disabilitas = ?, nomor_kip_pip = ?, status = ?,
      updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let problemCount = 0;
  let autoLinkedCount = 0;
  const createdClassesSet = new Set<string>();
  const touchedKelas = new Set<number>();
  const touchedSiswaIds = new Set<number>();

  db.transaction(() => {
    for (const r of parsedRows) {
      if (r.status === 'BERMASALAH') {
        problemCount++;
        continue;
      }
      if (r.status === 'DILEWATI') {
        skipped++;
        continue;
      }

      let kelasId: number | null = r.namaKelas
        ? kelasMap.get(r.namaKelas.toLowerCase()) ?? (r.rawKelas ? kelasMap.get(r.rawKelas.toLowerCase()) ?? null : null)
        : null;
      if (r.namaKelas && !kelasId) {
        const tingkat = r.tingkatKelas || inferTingkatFromNamaKelas(r.namaKelas, jenjangKode);
        const kInfo = insKelas.run(jenjangId, tahun, tingkat, r.namaKelas, defaultKurikulum);
        kelasId = Number(kInfo.lastInsertRowid);
        kelasMap.set(r.namaKelas.toLowerCase(), kelasId);
        createdClassesSet.add(formatEmisTingkatRombel(tingkat, r.namaKelas, jenjangKode));
      }

      if (r.status === 'DIPERBARUI' && r.existingId) {
        const prev = db.prepare('SELECT * FROM siswa WHERE id = ?').get(r.existingId) as any;
        if (!prev) {
          skipped++;
          continue;
        }
        const f = r.colFlags;
        const prevNis = String(prev.nis || '').trim();
        const finalNis = !r.isAutoNisFlag ? r.rawNis : prevNis || nisAllocator.next(r.tahunMasuk);
        const mKelasId = r.hasEffectiveKelas ? kelasId ?? prev.kelas_id ?? null : prev.kelas_id ?? null;
        const mNisn = f.colNisn ? r.nisn || String(prev.nisn || '') : String(prev.nisn || '');
        const mNik = f.colNik ? r.nik || String(prev.nik || '') : String(prev.nik || '');
        const mKk = f.colKk ? r.noKk || String(prev.no_kk || '') : String(prev.no_kk || '');
        const mJk = f.colJk ? r.jk : String(prev.jenis_kelamin || 'L');
        const mTempat = f.colTtl ? r.tempatLahir || String(prev.tempat_lahir || '') : String(prev.tempat_lahir || '');
        const mTgl = f.colTtl ? r.tglLahir || String(prev.tanggal_lahir || '') : String(prev.tanggal_lahir || '');
        const mAyah = f.colAyah ? r.ayah || String(prev.nama_ayah || '') : String(prev.nama_ayah || '');
        const mIbu = f.colIbu ? r.ibu || String(prev.nama_ibu || '') : String(prev.nama_ibu || '');
        const mWali = f.colWali ? r.wali || String(prev.nama_wali || '') : String(prev.nama_wali || '');
        const mHp = f.colHp ? r.noHp || String(prev.no_hp || '') : String(prev.no_hp || '');
        const mAlamat = f.colAlamat ? r.alamat || String(prev.alamat || '') : String(prev.alamat || '');
        const mDesa = f.colDesa ? r.desa || String(prev.desa || '') : String(prev.desa || '');
        const mKec = f.colKec ? r.kecamatan || String(prev.kecamatan || '') : String(prev.kecamatan || '');
        const mKab = f.colKab ? r.kabupaten || String(prev.kabupaten || '') : String(prev.kabupaten || '');
        const mKeb = f.colKeb ? r.kebutuhanKhusus : String(prev.kebutuhan_khusus || 'Tidak Ada');
        const mDis = f.colDis ? r.disabilitas : String(prev.disabilitas || 'Tidak Ada');
        const mKip = f.colKip ? r.nomorKipPip || String(prev.nomor_kip_pip || '') : String(prev.nomor_kip_pip || '');
        const mStatus = f.colStatus ? r.studentStatus : String(prev.status || 'AKTIF');

        upd.run(
          mKelasId,
          finalNis,
          mNisn,
          mNik,
          mKk,
          r.nama,
          mJk,
          mTempat,
          mTgl,
          mAyah,
          mIbu,
          mWali,
          mHp,
          mAlamat,
          mDesa,
          mKec,
          mKab,
          mKeb,
          mDis,
          mKip,
          mStatus,
          r.existingId
        );

        const oid = upsertCentralPersonForUnit(db, {
          existingOrangId: prev.orang_id ?? r.matchedOrangId ?? null,
          jenjangId,
          peranKategori: peranSiswa,
          nama: r.nama,
          nik: mNik,
          nisn: mNisn,
          jenisKelamin: mJk,
          tempatLahir: mTempat,
          tanggalLahir: mTgl,
          noHp: mHp,
          alamat: [mAlamat, mDesa, mKec, mKab].filter(Boolean).join(', '),
          jabatanAtauKelas: r.namaKelas || 'Peserta Didik / Santri',
          nomorIndukUnit: finalNis || mNisn,
          siswaId: r.existingId,
          tahunMulai: tahun,
          statusKeanggotaan: mStatus as any,
        });
        if (prev.orang_id !== oid) {
          db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(oid, r.existingId);
        }
        if (prev.kelas_id && prev.kelas_id !== mKelasId) touchedKelas.add(Number(prev.kelas_id));
        if (mKelasId) touchedKelas.add(mKelasId);
        touchedSiswaIds.add(r.existingId);
        updated++;
      } else {
        const finalNis = r.isAutoNisFlag ? nisAllocator.next(r.tahunMasuk) : r.rawNis;
        const info = ins.run(
          jenjangId,
          tahun,
          kelasId,
          finalNis,
          r.nisn,
          r.nik,
          r.noKk,
          r.nama,
          r.jk,
          r.tempatLahir,
          r.tglLahir,
          r.ayah,
          r.ibu,
          r.wali,
          r.noHp,
          r.alamat,
          r.desa,
          r.kecamatan,
          r.kabupaten,
          r.kebutuhanKhusus,
          r.disabilitas,
          r.nomorKipPip,
          r.studentStatus
        );
        const nid = Number(info.lastInsertRowid);
        const oid = upsertCentralPersonForUnit(db, {
          existingOrangId: r.matchedOrangId ?? null,
          jenjangId,
          peranKategori: peranSiswa,
          nama: r.nama,
          nik: r.nik,
          nisn: r.nisn,
          jenisKelamin: r.jk,
          tempatLahir: r.tempatLahir,
          tanggalLahir: r.tglLahir,
          noHp: r.noHp,
          alamat: [r.alamat, r.desa, r.kecamatan, r.kabupaten].filter(Boolean).join(', '),
          jabatanAtauKelas: r.namaKelas || 'Peserta Didik / Santri',
          nomorIndukUnit: finalNis || r.nisn,
          siswaId: nid,
          tahunMulai: tahun,
          statusKeanggotaan: r.studentStatus,
        });
        db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(oid, nid);
        if (kelasId) touchedKelas.add(kelasId);
        touchedSiswaIds.add(nid);
        imported++;

        if (autoLinkEnabled && defaultTargetIds.length > 0) {
          const linked = ensureLinkedStudentEnrollments(db, {
            sourceSiswaId: nid,
            sourceJenjangId: jenjangId,
            orangId: oid,
            tahun,
            semester,
            tahunMasuk: r.tahunMasuk,
            targetJenjangIds: defaultTargetIds,
            actorId,
            actorName: options?.actorName || '',
          });
          autoLinkedCount += linked.filter((l) => l.action === 'CREATED').length;
        }
      }
    }

    for (const kid of touchedKelas) syncKelasStudentCounts(db, kid);
    for (const sid of touchedSiswaIds) syncSingleSiswaRiwayat(db, sid, semester);
  })();

  logAudit(
    db,
    actorId,
    'IMPOR_CEPAT_SISWA',
    'siswa',
    null,
    `Impor Excel Siswa Input Cepat (jenjang ${jenjangId}, TA ${tahun}): ${imported} baru, ${updated} diperbarui, ${skipped} dilewati, ${problemCount} bermasalah${
      autoLinkedCount > 0 ? `, ${autoLinkedCount} otomatis terdaftar lintas lembaga` : ''
    }`,
    jenjangId
  );

  return {
    imported,
    updated,
    skipped,
    problemCount,
    autoLinkedCount,
    createdClasses: Array.from(createdClassesSet),
  };
}

export function registerInputCepatRoutes(app: express.Express) {
  const OPERATOR_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'] as const;
  const IMPORT_ROLES = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'] as const;

  // 0. Cross-unit auto-enrollment link targets & classes for active unit
  app.get('/api/input-cepat/link-targets', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);

    const targets = getLinkedEnrollmentTargetsForJenjang(db, jenjangId).map((t) => {
      const kelasList = db
        .prepare(
          `SELECT id, tingkat, nama_kelas
           FROM santri_kelas
           WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1
           ORDER BY tingkat ASC, nama_kelas ASC`
        )
        .all(t.id, tahun) as Array<{ id: number; tingkat: string; nama_kelas: string }>;
      return { ...t, kelasList };
    });

    res.json({ jenjangId, tahun, targets });
  });

  // 1. Bootstrap Input Cepat context for active unit & year
  app.get('/api/input-cepat/init', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);

    const idInfo = getDivisiIdentitasInfo(db, jenjangId);
    const nextNig = createNigAllocator(db, jenjangId, tahun).peek();
    const nextNis = createNisAllocator(db, jenjangId, tahun).peek(tahun);

    const kelasList = db
      .prepare(
        `SELECT id, tingkat, nama_kelas, kurikulum, wali_kelas, kapasitas, COALESCE(tingkat_akhir, 0) as tingkat_akhir
         FROM santri_kelas
         WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1
         ORDER BY tingkat_urutan ASC, tingkat ASC, nama_kelas ASC`
      )
      .all(jenjangId, tahun);

    const accessibleJenjangs =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? db.prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all()
        : db
            .prepare(
              `SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id IN (${actor.allowed_jenjang_ids
                .map(() => '?')
                .join(', ')}) ORDER BY id ASC`
            )
            .all(...actor.allowed_jenjang_ids);

    const recentUstadz = db
      .prepare(
        `SELECT u.id, u.orang_id, u.nomor_induk_guru, u.nama, u.nik, u.nuptk, u.jabatan, u.mapel_diampu,
                u.status_kepegawaian, u.honor_bulanan, u.no_rekening, u.nama_bank, u.no_hp, u.aktif, u.tmt_pengangkatan,
                (SELECT COUNT(DISTINCT p.jenjang_id) FROM orang_peran_unit p WHERE p.orang_id = u.orang_id AND p.status_keanggotaan = 'AKTIF') as jumlah_lembaga
         FROM ustadz u
         WHERE u.jenjang_id = ? AND u.tahun = ?
         ORDER BY u.aktif DESC, u.id DESC`
      )
      .all(jenjangId, tahun);

    const recentSiswa = db
      .prepare(
        `SELECT s.id, s.orang_id, s.nis, s.nisn, s.nik, s.nama, s.jenis_kelamin, s.kelas_id, s.status, s.no_hp, s.nama_ayah, s.nama_ibu,
                k.nama_kelas, k.tingkat as tingkat_kelas,
                (SELECT GROUP_CONCAT(j2.nama_singkat || ' (' || p2.peran_kategori || ')', ', ')
                 FROM orang_peran_unit p2
                 JOIN jenjang j2 ON j2.id = p2.jenjang_id
                 WHERE p2.orang_id = s.orang_id AND p2.jenjang_id != s.jenjang_id AND p2.status_keanggotaan = 'AKTIF') as lembaga_lain
         FROM siswa s
         LEFT JOIN santri_kelas k ON k.id = s.kelas_id
         WHERE s.jenjang_id = ? AND s.tahun = ?
         ORDER BY s.id DESC
         LIMIT 120`
      )
      .all(jenjangId, tahun);

    res.json({
      jenjangId,
      tahun,
      semester,
      jenjang: {
        id: jenjangId,
        kode: idInfo.kode,
        nama: idInfo.nama,
        nama_singkat: idInfo.namaSingkat,
        identitasLabel: idInfo.identitasLabel,
        cleanIdentitas: idInfo.cleanIdentitas,
        hasIdentitas: idInfo.hasIdentitas,
        tahunDigits: idInfo.tahunDigits,
        useTwoDigitYear: idInfo.useTwoDigitYear,
      },
      nextNig,
      nextNis,
      kelasList,
      accessibleJenjangs,
      recentUstadz,
      recentSiswa,
    });
  });

  // 2. Search existing master people ("Cari dan Gunakan Data Lama")
  app.get('/api/input-cepat/cari-orang', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const filter = String(req.query.filter || 'SEMUA').toUpperCase();

    const rows = db
      .prepare(
        `SELECT o.id, o.kode_yayasan, o.nik, o.nisn, o.nuptk, o.nama_lengkap, o.jenis_kelamin,
                o.tempat_lahir, o.tanggal_lahir, o.no_hp, o.email, o.alamat, o.status_aktif
         FROM orang_induk o
         ORDER BY o.nama_lengkap ASC`
      )
      .all() as any[];

    const peranRows = db
      .prepare(
        `SELECT p.orang_id, p.jenjang_id, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama,
                p.peran_kategori, p.jabatan_atau_kelas, p.nomor_induk_unit, p.status_keanggotaan, p.tahun_mulai
         FROM orang_peran_unit p
         JOIN jenjang j ON j.id = p.jenjang_id
         ORDER BY p.tahun_mulai DESC, p.id DESC`
      )
      .all() as any[];

    const peranByOrang = new Map<number, any[]>();
    for (const p of peranRows) {
      const list = peranByOrang.get(p.orang_id) || [];
      list.push(p);
      peranByOrang.set(p.orang_id, list);
    }

    const filtered = rows
      .filter((r) => {
        const placements = peranByOrang.get(r.id) || [];
        if (filter === 'GURU') {
          if (!placements.some((p) => p.peran_kategori === 'USTADZ_GURU' || p.peran_kategori === 'PEGAWAI')) return false;
        } else if (filter === 'SISWA_SANTRI') {
          if (!placements.some((p) => p.peran_kategori === 'SANTRI' || p.peran_kategori === 'SISWA')) return false;
        } else if (filter === 'PONPES') {
          if (!placements.some((p) => p.jenjang_kode === 'PONPES' || p.peran_kategori === 'SANTRI')) return false;
        }

        if (!q) return true;
        return [r.nama_lengkap, r.kode_yayasan, r.nik, r.nisn, r.nuptk, r.no_hp].some((v) =>
          String(v || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 40)
      .map((r) => {
        const placements = peranByOrang.get(r.id) || [];
        const alreadyInActiveUnitAsGuru = placements.some(
          (p) => p.jenjang_id === jenjangId && (p.peran_kategori === 'USTADZ_GURU' || p.peran_kategori === 'PEGAWAI')
        );
        const alreadyInActiveUnitAsSiswa = placements.some(
          (p) => p.jenjang_id === jenjangId && (p.peran_kategori === 'SANTRI' || p.peran_kategori === 'SISWA')
        );
        return {
          ...r,
          placements,
          alreadyInActiveUnitAsGuru,
          alreadyInActiveUnitAsSiswa,
        };
      });

    res.json({ items: filtered });
  });

  // 3. Live duplicate & format checker for Guru & Siswa forms
  app.post('/api/input-cepat/cek-duplikat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    const jenis: 'guru' | 'siswa' = b.jenis === 'siswa' ? 'siswa' : 'guru';

    const validationErrors: string[] = [];
    const nikRes = validateNik(b.nik || '');
    if (!nikRes.valid && nikRes.error) validationErrors.push(nikRes.error);
    if (jenis === 'siswa') {
      const nisnRes = validateNisn(b.nisn || '');
      if (!nisnRes.valid && nisnRes.error) validationErrors.push(nisnRes.error);
    } else {
      const nuptkRes = validateNuptk(b.nuptk || '');
      if (!nuptkRes.valid && nuptkRes.error) validationErrors.push(nuptkRes.error);
    }
    const tglRes = normalizeDateInput(b.tanggal_lahir || '');
    if (!tglRes.valid && tglRes.error) validationErrors.push(tglRes.error);

    const nikClean = isNonEmptyIdentity(nikRes.cleaned, 10) ? nikRes.cleaned : '';
    const nisnClean = isNonEmptyIdentity(b.nisn || '', 8) ? cleanIdentityCode(b.nisn) : '';
    const nuptkClean = isNonEmptyIdentity(b.nuptk || '', 12) ? cleanIdentityCode(b.nuptk) : '';
    const namaClean = String(b.nama || '').trim();
    const existingOrangId = b.existing_orang_id ? Number(b.existing_orang_id) : null;

    let sameUnitDuplicate: any = null;
    if (jenis === 'guru') {
      const unitRows = db
        .prepare('SELECT id, orang_id, nomor_induk_guru, nama, nik, nuptk, jabatan, aktif FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
        .all(jenjangId, tahun) as any[];
      sameUnitDuplicate =
        unitRows.find(
          (u) =>
            (existingOrangId && u.orang_id === existingOrangId) ||
            (nikClean && cleanIdentityCode(u.nik) === nikClean) ||
            (nuptkClean && cleanIdentityCode(u.nuptk) === nuptkClean)
        ) || null;
    } else {
      const unitRows = db
        .prepare(
          `SELECT s.id, s.orang_id, s.nis, s.nisn, s.nik, s.nama, s.status, k.nama_kelas
           FROM siswa s LEFT JOIN santri_kelas k ON k.id = s.kelas_id
           WHERE s.jenjang_id = ? AND s.tahun = ?`
        )
        .all(jenjangId, tahun) as any[];
      sameUnitDuplicate =
        unitRows.find(
          (s) =>
            (existingOrangId && s.orang_id === existingOrangId) ||
            (nikClean && cleanIdentityCode(s.nik) === nikClean) ||
            (nisnClean && cleanIdentityCode(s.nisn) === nisnClean)
        ) || null;
    }

    const allPeople = getAllPeopleCandidates(db);
    const centralMatchOutcome = matchCentralPersonCandidate(
      {
        existingOrangId,
        nama: namaClean,
        nik: nikClean,
        nisn: nisnClean,
        nuptk: nuptkClean,
        tanggalLahir: tglRes.normalized,
        allowNameOnlyMatch: !nikClean && !nisnClean && !nuptkClean && namaClean.length >= 3,
      },
      allPeople
    );

    let centralMatch: any = null;
    if (centralMatchOutcome.matchedId) {
      const orangRow = db
        .prepare(
          `SELECT id, kode_yayasan, nik, nisn, nuptk, nama_lengkap, jenis_kelamin, tempat_lahir, tanggal_lahir, no_hp, email, alamat
           FROM orang_induk WHERE id = ?`
        )
        .get(centralMatchOutcome.matchedId) as any;
      if (orangRow) {
        const placements = db
          .prepare(
            `SELECT p.jenjang_id, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama, p.peran_kategori, p.jabatan_atau_kelas, p.status_keanggotaan
             FROM orang_peran_unit p JOIN jenjang j ON j.id = p.jenjang_id
             WHERE p.orang_id = ?`
          )
          .all(orangRow.id);
        centralMatch = {
          ...orangRow,
          matchedBy: centralMatchOutcome.matchedBy,
          placements,
        };
      }
    }

    res.json({
      validationErrors,
      sameUnitDuplicate,
      centralMatch,
      conflict: centralMatchOutcome.conflict,
      conflictReason: centralMatchOutcome.conflictReason || null,
    });
  });

  // 4. Quick Add Guru/Ustadz (atomic, auto NIG, central person link, SK, history)
  app.post('/api/input-cepat/guru', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...OPERATOR_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};

    const nama = String(b.nama || '').trim();
    if (!nama) {
      return res.status(400).json({ error: 'Nama lengkap guru/ustadz wajib diisi.' });
    }

    const nikRes = validateNik(b.nik || '');
    if (!nikRes.valid) return res.status(400).json({ error: nikRes.error });
    const nuptkRes = validateNuptk(b.nuptk || '');
    if (!nuptkRes.valid) return res.status(400).json({ error: nuptkRes.error });
    const tglRes = normalizeDateInput(b.tanggal_lahir || '');
    if (!tglRes.valid) return res.status(400).json({ error: tglRes.error });

    const nikClean = nikRes.cleaned;
    const nuptkClean = nuptkRes.cleaned;
    const existingOrangId = b.existing_orang_id ? Number(b.existing_orang_id) : null;

    // Prevent accidental duplicate in same institution & year
    const unitRows = db
      .prepare('SELECT id, orang_id, nomor_induk_guru, nama, nik, nuptk FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, tahun) as any[];
    const dup = unitRows.find(
      (u) =>
        (existingOrangId && u.orang_id === existingOrangId) ||
        (isNonEmptyIdentity(nikClean, 10) && cleanIdentityCode(u.nik) === nikClean) ||
        (isNonEmptyIdentity(nuptkClean, 12) && cleanIdentityCode(u.nuptk) === nuptkClean)
    );
    if (dup) {
      return res.status(409).json({
        error: `Guru atas nama "${dup.nama}" (${dup.nomor_induk_guru || 'terdaftar'}) sudah tercatat di lembaga dan tahun ajaran ini.`,
        duplicate: dup,
      });
    }

    const allPeople = getAllPeopleCandidates(db);
    const centralCheck = matchCentralPersonCandidate(
      {
        existingOrangId,
        nama,
        nik: nikClean,
        nuptk: nuptkClean,
        tanggalLahir: tglRes.normalized,
        allowNameOnlyMatch: !nikClean && !nuptkClean,
      },
      allPeople
    );
    if (centralCheck.conflict) {
      return res.status(409).json({ error: centralCheck.conflictReason || 'Konflik identitas pada Data Induk.' });
    }

    const honor = Math.max(0, Number(b.honor_bulanan || 0));
    const jk = b.jenis_kelamin === 'P' ? 'P' : 'L';
    const statusNpwp: 'NPWP' | 'NON_NPWP' = b.status_npwp === 'NPWP' ? 'NPWP' : 'NON_NPWP';
    const aktif = b.aktif === 0 || b.aktif === false ? 0 : 1;
    const jabatan = String(b.jabatan || 'Guru Mapel / Ustadz').trim();
    const mapel = String(b.mapel_diampu || jabatan).trim();
    const rawNig = String(b.nomor_induk_guru || '').trim();

    let createdId = 0;
    let finalNig = '';
    let finalOrangId = 0;
    let skId = 0;
    const extraJenjangIds = Array.isArray(b.extra_jenjang_ids)
      ? b.extra_jenjang_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n !== jenjangId)
      : [];
    const allowedUnitIds: number[] | null =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? null
        : (Array.isArray(actor.allowed_jenjang_ids) ? actor.allowed_jenjang_ids : [actor.jenjang_id]).filter(
            (n): n is number => typeof n === 'number' && n > 0
          );
    let linkedAssignments: ReturnType<typeof createCrossUnitGuruAssignments> = [];

    db.transaction(() => {
      finalNig = !rawNig || rawNig.toUpperCase() === 'AUTO' ? createNigAllocator(db, jenjangId, tahun).next() : rawNig;
      const info = db
        .prepare(
          `INSERT INTO ustadz (
            jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir,
            nama_ibu_kandung, alamat, rt_rw, desa, kecamatan, kabupaten, email, no_hp,
            status_kepegawaian, jenis_ptk, status_penugasan, status_sertifikasi,
            pendidikan_terakhir, jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, mapel_diampu,
            jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
            foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_s1_path, scan_npwp_path, scan_rekening_path,
            nomor_induk_guru
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?,
            ?
          )`
        )
        .run(
          jenjangId,
          tahun,
          nama,
          nikClean,
          nuptkClean,
          cleanExcelCodeCell(b.npk || ''),
          cleanExcelCodeCell(b.nip || ''),
          jk,
          String(b.tempat_lahir || '').trim(),
          tglRes.normalized,
          String(b.nama_ibu_kandung || '').trim(),
          String(b.alamat || '').trim(),
          String(b.rt_rw || '').trim(),
          String(b.desa || '').trim(),
          String(b.kecamatan || '').trim(),
          String(b.kabupaten || '').trim(),
          String(b.email || '').trim(),
          cleanExcelCodeCell(b.no_hp || ''),
          String(b.status_kepegawaian || 'GTY / Honor Yayasan').trim(),
          String(b.jenis_ptk || 'Guru Mapel').trim(),
          String(b.status_penugasan || 'Satminkal').trim(),
          String(b.status_sertifikasi || 'Belum Sertifikasi').trim(),
          String(b.pendidikan_terakhir || 'S-1').trim(),
          String(b.jurusan || '').trim(),
          String(b.tahun_lulus || '').trim(),
          normalizeDateInput(b.tmt_pengangkatan || '').normalized || String(b.tmt_pengangkatan || '').trim(),
          String(b.tugas_tambahan || '').trim(),
          mapel,
          jabatan,
          statusNpwp,
          cleanExcelCodeCell(b.npwp || ''),
          honor,
          cleanExcelCodeCell(b.no_rekening || ''),
          String(b.nama_bank || '').trim(),
          aktif,
          String(b.foto_path || '').trim(),
          String(b.scan_ktp_path || '').trim(),
          String(b.scan_kk_path || '').trim(),
          String(b.scan_akta_path || '').trim(),
          String(b.scan_ijazah_s1_path || '').trim(),
          String(b.scan_npwp_path || '').trim(),
          String(b.scan_rekening_path || '').trim(),
          finalNig
        );
      createdId = Number(info.lastInsertRowid);

      const jabLow = jabatan.toLowerCase();
      const peranKat: 'PEGAWAI' | 'USTADZ_GURU' =
        /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(jabLow) &&
        !/guru|ustadz|tutor/.test(jabLow)
          ? 'PEGAWAI'
          : 'USTADZ_GURU';

      finalOrangId = upsertCentralPersonForUnit(db, {
        existingOrangId: existingOrangId ?? centralCheck.matchedId ?? null,
        jenjangId,
        peranKategori: peranKat,
        nama,
        nik: nikClean,
        nuptk: nuptkClean || cleanExcelCodeCell(b.npk || ''),
        jenisKelamin: jk,
        tempatLahir: String(b.tempat_lahir || '').trim(),
        tanggalLahir: tglRes.normalized,
        noHp: cleanExcelCodeCell(b.no_hp || ''),
        email: String(b.email || '').trim(),
        alamat: String(b.alamat || '').trim(),
        fotoPath: String(b.foto_path || '').trim(),
        jabatanAtauKelas: jabatan,
        nomorIndukUnit: finalNig,
        ustadzId: createdId,
        tahunMulai: tahun,
        statusKeanggotaan: aktif ? 'AKTIF' : 'NONAKTIF',
      });
      db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(finalOrangId, createdId);
      recordUstadzRiwayat(db, createdId, 'Penugasan baru melalui Input Cepat');
      skId = ensureSkForUstadz(db, createdId, tahun);
      if (extraJenjangIds.length > 0) {
        linkedAssignments = createCrossUnitGuruAssignments(db, {
          sourceUstadzId: createdId,
          sourceJenjangId: jenjangId,
          orangId: finalOrangId,
          tahun,
          extraJenjangIds,
          allowedJenjangIds: allowedUnitIds,
        });
      }
    })();

    logAudit(
      db,
      actor.id,
      'INPUT_CEPAT_GURU',
      'ustadz',
      createdId,
      `Tambah guru Input Cepat (${finalNig}) di jenjang ${jenjangId}: ${nama}${
        linkedAssignments.length > 0 ? ` + ${linkedAssignments.filter((l) => l.action === 'CREATED').length} penugasan lintas unit` : ''
      }`,
      jenjangId
    );

    res.json({
      id: createdId,
      nomor_induk_guru: finalNig,
      orang_id: finalOrangId,
      skId,
      linkedAssignments,
      nextNig: createNigAllocator(db, jenjangId, tahun).peek(),
    });
  });

  // 5. Teacher assignment & honorarium history + cross-unit assignment + active toggle
  app.get('/api/input-cepat/guru/:id/riwayat', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const ust = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(id) as any;
    if (!ust) return res.status(404).json({ error: 'Data guru/ustadz tidak ditemukan.' });
    if (!assertRecordJenjang(actor, ust.jenjang_id, res)) return;

    const riwayat = db
      .prepare(
        `SELECT r.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama
         FROM ustadz_riwayat_penugasan r
         JOIN jenjang j ON j.id = r.jenjang_id
         WHERE r.ustadz_id = ?
         ORDER BY r.id DESC`
      )
      .all(id);

    const penempatanLintasLembaga = ust.orang_id
      ? db
          .prepare(
            `SELECT p.jenjang_id, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama,
                    p.peran_kategori, p.jabatan_atau_kelas, p.nomor_induk_unit, p.status_keanggotaan, p.tahun_mulai
             FROM orang_peran_unit p
             JOIN jenjang j ON j.id = p.jenjang_id
             WHERE p.orang_id = ?
             ORDER BY p.tahun_mulai DESC, p.jenjang_id ASC`
          )
          .all(ust.orang_id)
      : [];

    res.json({
      ustadz: {
        id: ust.id,
        orang_id: ust.orang_id,
        nomor_induk_guru: ust.nomor_induk_guru,
        nama: ust.nama,
        jabatan: ust.jabatan,
        honor_bulanan: ust.honor_bulanan,
        aktif: ust.aktif,
      },
      riwayat,
      penempatanLintasLembaga,
    });
  });

  app.patch('/api/input-cepat/guru/:id/status', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...OPERATOR_ROLES], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data guru/ustadz tidak ditemukan.' });
    if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;

    const b = req.body || {};
    const nextAktif = b.aktif === 0 || b.aktif === false ? 0 : 1;
    const nextHonor = b.honor_bulanan !== undefined ? Math.max(0, Number(b.honor_bulanan)) : Number(prev.honor_bulanan || 0);
    const nextJabatan = b.jabatan ? String(b.jabatan).trim() : String(prev.jabatan || '');
    const catatan = String(b.catatan || (nextAktif ? 'Diaktifkan kembali' : 'Dinonaktifkan')).trim();

    db.transaction(() => {
      db.prepare('UPDATE ustadz SET aktif = ?, honor_bulanan = ?, jabatan = ? WHERE id = ?').run(
        nextAktif,
        nextHonor,
        nextJabatan,
        id
      );
      if (prev.orang_id) {
        db.prepare(
          `UPDATE orang_peran_unit
           SET status_keanggotaan = ?, jabatan_atau_kelas = ?, updated_at = datetime('now', 'localtime')
           WHERE orang_id = ? AND jenjang_id = ? AND ustadz_id = ?`
        ).run(nextAktif ? 'AKTIF' : 'NONAKTIF', nextJabatan, prev.orang_id, prev.jenjang_id, id);
      }
      recordUstadzRiwayat(db, id, catatan);
    })();

    logAudit(db, actor.id, 'UBAH_STATUS_GURU', 'ustadz', id, `Status guru ID ${id}: ${nextAktif ? 'AKTIF' : 'NONAKTIF'} (${catatan})`, prev.jenjang_id);
    res.json({ ok: true, aktif: nextAktif, honor_bulanan: nextHonor, jabatan: nextJabatan });
  });

  app.post('/api/input-cepat/guru/:id/tugaskan-lintas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...OPERATOR_ROLES], res)) return;
    const db = getDb();
    const sourceId = Number(req.params.id);
    const src = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(sourceId) as any;
    if (!src) return res.status(404).json({ error: 'Data guru asal tidak ditemukan.' });
    if (!assertRecordJenjang(actor, src.jenjang_id, res)) return;

    const b = req.body || {};
    const targetJenjangId = Number(b.target_jenjang_id || 0);
    if (!targetJenjangId || !Number.isInteger(targetJenjangId)) {
      return res.status(400).json({ error: 'Pilih lembaga tujuan penugasan.' });
    }
    if (actor.role !== 'SUPER_ADMIN_YAYASAN' && !actor.allowed_jenjang_ids.includes(targetJenjangId)) {
      return res.status(403).json({ error: 'Anda tidak memiliki hak akses ke lembaga tujuan tersebut.' });
    }
    if (targetJenjangId === src.jenjang_id) {
      return res.status(400).json({ error: 'Lembaga tujuan harus berbeda dengan lembaga asal.' });
    }

    const tahun = Number(b.tahun || src.tahun || 2026);
    const existingTarget = db
      .prepare("SELECT id, nomor_induk_guru FROM ustadz WHERE jenjang_id = ? AND tahun = ? AND (orang_id = ? OR (nik != '' AND nik = ?)) LIMIT 1")
      .get(targetJenjangId, tahun, src.orang_id || -1, src.nik || '__NONE__') as any;
    if (existingTarget) {
      return res.status(409).json({
        error: `Guru tersebut sudah memiliki penugasan di lembaga tujuan (${existingTarget.nomor_induk_guru || 'terdaftar'}).`,
      });
    }

    const jabatanBaru = String(b.jabatan || src.jabatan || 'Guru Mapel').trim();
    const mapelBaru = String(b.mapel_diampu || src.mapel_diampu || jabatanBaru).trim();
    const honorBaru = Math.max(0, Number(b.honor_bulanan ?? src.honor_bulanan ?? 0));

    let newUstadzId = 0;
    let newNig = '';

    db.transaction(() => {
      newNig = createNigAllocator(db, targetJenjangId, tahun).next();
      const info = db
        .prepare(
          `INSERT INTO ustadz (
            orang_id, jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir,
            nama_ibu_kandung, alamat, email, no_hp, status_kepegawaian, jenis_ptk, status_penugasan,
            status_sertifikasi, pendidikan_terakhir, jurusan, tahun_lulus, tmt_pengangkatan,
            tugas_tambahan, mapel_diampu, jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif, nomor_induk_guru
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          src.orang_id ?? null,
          targetJenjangId,
          tahun,
          src.nama,
          src.nik || '',
          src.nuptk || '',
          src.npk || '',
          src.nip || '',
          src.jenis_kelamin || 'L',
          src.tempat_lahir || '',
          src.tanggal_lahir || '',
          src.nama_ibu_kandung || '',
          src.alamat || '',
          src.email || '',
          src.no_hp || '',
          src.status_kepegawaian || 'GTY / Honor Yayasan',
          src.jenis_ptk || 'Guru Mapel',
          'Non-Satminkal / Lintas Unit',
          src.status_sertifikasi || 'Belum Sertifikasi',
          src.pendidikan_terakhir || 'S-1',
          src.jurusan || '',
          src.tahun_lulus || '',
          src.tmt_pengangkatan || '',
          String(b.tugas_tambahan || '').trim(),
          mapelBaru,
          jabatanBaru,
          src.status_npwp || 'NON_NPWP',
          src.npwp || '',
          honorBaru,
          src.no_rekening || '',
          src.nama_bank || '',
          newNig
        );
      newUstadzId = Number(info.lastInsertRowid);
      const oid = upsertCentralPersonForUnit(db, {
        existingOrangId: src.orang_id ?? null,
        jenjangId: targetJenjangId,
        peranKategori: 'USTADZ_GURU',
        nama: src.nama,
        nik: src.nik || '',
        nuptk: src.nuptk || '',
        jenisKelamin: src.jenis_kelamin || 'L',
        tempatLahir: src.tempat_lahir || '',
        tanggalLahir: src.tanggal_lahir || '',
        noHp: src.no_hp || '',
        email: src.email || '',
        alamat: src.alamat || '',
        jabatanAtauKelas: jabatanBaru,
        nomorIndukUnit: newNig,
        ustadzId: newUstadzId,
        tahunMulai: tahun,
        statusKeanggotaan: 'AKTIF',
      });
      if (!src.orang_id) {
        db.prepare('UPDATE ustadz SET orang_id = ? WHERE id IN (?, ?)').run(oid, sourceId, newUstadzId);
      } else {
        db.prepare('UPDATE ustadz SET orang_id = ? WHERE id = ?').run(oid, newUstadzId);
      }
      recordUstadzRiwayat(db, newUstadzId, `Penugasan lintas lembaga dari unit asal (${src.nomor_induk_guru || src.nama})`);
      ensureSkForUstadz(db, newUstadzId, tahun);
    })();

    logAudit(db, actor.id, 'TUGAS_LINTAS_LEMBAGA', 'ustadz', newUstadzId, `Penugasan lintas lembaga ${src.nama} ke jenjang ${targetJenjangId} (${newNig})`, targetJenjangId);
    res.json({ id: newUstadzId, nomor_induk_guru: newNig, jenjang_id: targetJenjangId });
  });

  // 6. Quick Add Siswa / Santri (with auto NIS, Pondokan/Sekolah linking without duplicating orang_induk)
  app.post('/api/input-cepat/siswa', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...OPERATOR_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const semester = getSemesterFromReq(req, db, tahun);
    const b = req.body || {};

    const nama = String(b.nama || '').trim();
    if (!nama) {
      return res.status(400).json({ error: 'Nama lengkap siswa/santri wajib diisi.' });
    }

    const nikRes = validateNik(b.nik || '');
    if (!nikRes.valid) return res.status(400).json({ error: nikRes.error });
    const nisnRes = validateNisn(b.nisn || '');
    if (!nisnRes.valid) return res.status(400).json({ error: nisnRes.error });
    const tglRes = normalizeDateInput(b.tanggal_lahir || '');
    if (!tglRes.valid) return res.status(400).json({ error: tglRes.error });

    const nikClean = nikRes.cleaned;
    const nisnClean = nisnRes.cleaned;
    const existingOrangId = b.existing_orang_id ? Number(b.existing_orang_id) : null;

    const kelasId = b.kelas_id ? Number(b.kelas_id) : null;
    if (kelasId) {
      const kRow = db.prepare('SELECT jenjang_id FROM santri_kelas WHERE id = ?').get(kelasId) as { jenjang_id: number } | undefined;
      if (!kRow || kRow.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Kelas yang dipilih tidak sesuai dengan lembaga aktif.' });
      }
    }

    const unitRows = db
      .prepare('SELECT id, orang_id, nis, nisn, nik, nama FROM siswa WHERE jenjang_id = ? AND tahun = ?')
      .all(jenjangId, tahun) as any[];
    const dup = unitRows.find(
      (s) =>
        (existingOrangId && s.orang_id === existingOrangId) ||
        (isNonEmptyIdentity(nikClean, 10) && cleanIdentityCode(s.nik) === nikClean) ||
        (isNonEmptyIdentity(nisnClean, 8) && cleanIdentityCode(s.nisn) === nisnClean)
    );
    if (dup) {
      return res.status(409).json({
        error: `Siswa atas nama "${dup.nama}" (NIS ${dup.nis || '-'}) sudah terdaftar di lembaga dan tahun ajaran ini.`,
        duplicate: dup,
      });
    }

    const allPeople = getAllPeopleCandidates(db);
    const centralCheck = matchCentralPersonCandidate(
      {
        existingOrangId,
        nama,
        nik: nikClean,
        nisn: nisnClean,
        tanggalLahir: tglRes.normalized,
        allowNameOnlyMatch: !nikClean && !nisnClean,
      },
      allPeople
    );
    if (centralCheck.conflict) {
      return res.status(409).json({ error: centralCheck.conflictReason || 'Konflik identitas pada Data Induk.' });
    }

    const jk = b.jenis_kelamin === 'P' ? 'P' : 'L';
    const studentStatus = ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(b.status) ? b.status : 'AKTIF';
    const kategoriSantri = String(b.kategori_santri || 'REGULER').toUpperCase() === 'MUTAKHARRIJIN' ? 'MUTAKHARRIJIN' : 'REGULER';
    const studentTahun = Number(b.tahun || tahun);
    const tahunMasuk = normalizeTahunMasuk(b.tahun_masuk, studentTahun);
    const rawNis = String(b.nis || '').trim();
    const jenisPendaftaran = b.jenis_pendaftaran === 'PINDAHAN' ? 'PINDAHAN' : 'BARU';

    let createdId = 0;
    let finalNis = '';
    let finalOrangId = 0;
    const autoLinkTargetIds = resolveRequestedLinkedTargetIds(db, jenjangId, b.auto_link_jenjang_ids);
    const targetKelasMap = b.target_kelas_map && typeof b.target_kelas_map === 'object' ? b.target_kelas_map : undefined;
    let linkedEnrollments: ReturnType<typeof ensureLinkedStudentEnrollments> = [];
    let mutakharrijinOutcome: ReturnType<typeof registerSantriMutakharrijin> | null = null;

    db.transaction(() => {
      finalNis = !rawNis || rawNis.toUpperCase() === 'AUTO' ? createNisAllocator(db, jenjangId, tahunMasuk).next(tahunMasuk) : rawNis;
      const info = db
        .prepare(
          `INSERT INTO siswa (
            jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
            agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
            nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali,
            kebutuhan_khusus, disabilitas, nomor_kip_pip, status,
            foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?
          )`
        )
        .run(
          jenjangId,
          studentTahun,
          kelasId,
          finalNis,
          nisnClean,
          nikClean,
          cleanExcelCodeCell(b.no_kk || ''),
          nama,
          jk,
          String(b.tempat_lahir || '').trim(),
          tglRes.normalized,
          String(b.agama || 'Islam').trim(),
          Number(b.anak_ke || 1),
          Number(b.jumlah_saudara || 1),
          String(b.alamat || '').trim(),
          String(b.rt_rw || '').trim(),
          String(b.dusun || '').trim(),
          String(b.desa || '').trim(),
          String(b.kecamatan || '').trim(),
          String(b.kabupaten || '').trim(),
          String(b.kode_pos || '').trim(),
          cleanExcelCodeCell(b.no_hp || ''),
          String(b.nama_ayah || '').trim(),
          cleanExcelCodeCell(b.nik_ayah || ''),
          String(b.pekerjaan_ayah || '').trim(),
          String(b.nama_ibu || '').trim(),
          cleanExcelCodeCell(b.nik_ibu || ''),
          String(b.pekerjaan_ibu || '').trim(),
          String(b.nama_wali || '').trim(),
          cleanExcelCodeCell(b.no_hp_wali || ''),
          String(b.kebutuhan_khusus || 'Tidak Ada').trim(),
          String(b.disabilitas || 'Tidak Ada').trim(),
          cleanExcelCodeCell(b.nomor_kip_pip || ''),
          studentStatus,
          String(b.foto_path || '').trim(),
          String(b.scan_ktp_path || '').trim(),
          String(b.scan_kk_path || '').trim(),
          String(b.scan_akta_path || '').trim(),
          String(b.scan_ijazah_sd_path || '').trim(),
          String(b.scan_ijazah_smp_path || '').trim(),
          String(b.scan_ijazah_sma_path || '').trim()
        );
      createdId = Number(info.lastInsertRowid);
      if (kategoriSantri === 'MUTAKHARRIJIN') {
        db.prepare("UPDATE siswa SET kategori_santri = 'MUTAKHARRIJIN' WHERE id = ?").run(createdId);
      }
      if (kelasId) syncKelasStudentCounts(db, kelasId);

      const jRowS = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const kelasNama = kelasId
        ? (db.prepare('SELECT nama_kelas FROM santri_kelas WHERE id = ?').get(kelasId) as { nama_kelas: string } | undefined)?.nama_kelas || ''
        : '';
      const peranSiswa: 'SANTRI' | 'SISWA' = ['ULA', 'WST', 'PONPES'].includes(String(jRowS?.kode || '').toUpperCase())
        ? 'SANTRI'
        : 'SISWA';

      finalOrangId = upsertCentralPersonForUnit(db, {
        existingOrangId: existingOrangId ?? centralCheck.matchedId ?? null,
        jenjangId,
        peranKategori: peranSiswa,
        nama,
        nik: nikClean,
        nisn: nisnClean,
        jenisKelamin: jk,
        tempatLahir: String(b.tempat_lahir || '').trim(),
        tanggalLahir: tglRes.normalized,
        noHp: cleanExcelCodeCell(b.no_hp || ''),
        alamat: [b.alamat, b.desa, b.kecamatan, b.kabupaten].filter(Boolean).join(', '),
        fotoPath: String(b.foto_path || '').trim(),
        jabatanAtauKelas: kelasNama || 'Peserta Didik / Santri',
        nomorIndukUnit: finalNis || nisnClean,
        siswaId: createdId,
        tahunMulai: studentTahun,
        statusKeanggotaan: studentStatus as any,
      });
      db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(finalOrangId, createdId);
      syncSingleSiswaRiwayat(db, createdId, semester);

      db.prepare(
        `INSERT INTO siswa_log_mutasi (
           jenjang_id, siswa_id, orang_id, aksi, ke_tahun, ke_semester, ke_kelas_nama,
           tanggal_efektif, keterangan, actor_id, actor_nama
         ) VALUES (?, ?, ?, 'DAFTAR_BARU', ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
      ).run(
        jenjangId,
        createdId,
        finalOrangId,
        studentTahun,
        semester,
        kelasNama || 'Peserta Didik',
        [
          jenisPendaftaran === 'PINDAHAN' ? 'Pendaftaran pindahan masuk melalui Input Cepat' : 'Pendaftaran peserta didik baru melalui Input Cepat',
          b.asal_sekolah ? `Asal: ${String(b.asal_sekolah).trim()}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        actor.id,
        actor.nama || actor.username || ''
      );

      if (autoLinkTargetIds.length > 0) {
        linkedEnrollments = ensureLinkedStudentEnrollments(db, {
          sourceSiswaId: createdId,
          sourceJenjangId: jenjangId,
          orangId: finalOrangId,
          tahun: studentTahun,
          semester,
          tahunMasuk,
          targetJenjangIds: autoLinkTargetIds,
          targetKelasMap,
          actorId: actor.id,
          actorName: actor.nama || actor.username || '',
        });
      }

      if (String(jRowS?.kode || '').toUpperCase() === 'PONPES' && kategoriSantri === 'MUTAKHARRIJIN') {
        mutakharrijinOutcome = registerSantriMutakharrijin(db, {
          sourceSiswaId: createdId,
          tahun: studentTahun,
          semester,
          ponpesKamarId: kelasId,
          catatan: 'Santri Mutakharrijīn terdaftar langsung melalui Input Cepat Pondok Pesantren',
          actorId: actor.id,
          actorName: actor.nama || actor.username || '',
        });
      }
    })();

    const mutOutcome = mutakharrijinOutcome as ReturnType<typeof registerSantriMutakharrijin> | null;

    logAudit(
      db,
      actor.id,
      'INPUT_CEPAT_SISWA',
      'siswa',
      createdId,
      `Tambah siswa Input Cepat (${finalNis}) di jenjang ${jenjangId}: ${nama}${
        mutOutcome ? ` · Santri Mutakharrijīn + WST ${mutOutcome.wst_kelas_label}` : ''
      }${
        linkedEnrollments.length > 0
          ? ` · Auto-terdaftar: ${linkedEnrollments.map((l) => `${l.kode}:${l.nis}`).join(', ')}`
          : ''
      }`,
      jenjangId
    );

    res.json({
      id: createdId,
      nis: finalNis,
      orang_id: finalOrangId,
      linkedEnrollments,
      mutakharrijinOutcome: mutOutcome,
      nextNis: createNisAllocator(db, jenjangId, tahun).peek(tahun),
    });
  });

  // 7. Excel Preview (ZERO DB writes!)
  app.post('/api/input-cepat/excel/preview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...IMPORT_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    inputCepatExcelUpload.single('file')(req, res, async (err: any) => {
      if (err) return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      if (!req.file?.buffer) return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      try {
        const db = getDb();
        const tahun = getTahunFromReq(req);
        const jenis = String(req.query.jenis || req.body?.jenis || 'siswa').toLowerCase() === 'guru' ? 'guru' : 'siswa';
        const jRow = db.prepare('SELECT kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(jenjangId) as any;

        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);

        const result =
          jenis === 'guru'
            ? previewAndPrepareGuruWorkbook(db, jenjangId, tahun, wb)
            : previewAndPrepareSiswaWorkbook(db, jenjangId, tahun, wb);

        res.json({
          jenis,
          jenjangId,
          jenjangKode: jRow?.kode || `J${jenjangId}`,
          jenjangNama: jRow?.nama_singkat || jRow?.nama || '',
          tahun,
          fileName: req.file.originalname,
          summary: result.summary,
          rows: result.previewRows,
          errors: result.errors,
        });
      } catch (e: any) {
        res.status(400).json({ error: `Gagal memvalidasi Excel: ${e.message}` });
      }
    });
  });

  // 8. Excel Commit (atomic transaction after confirmation)
  app.post('/api/input-cepat/excel/commit', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...IMPORT_ROLES], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    inputCepatExcelUpload.single('file')(req, res, async (err: any) => {
      if (err) return res.status(400).json({ error: err.message || 'File Excel tidak valid.' });
      if (!req.file?.buffer) return res.status(400).json({ error: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      try {
        const db = getDb();
        const tahun = getTahunFromReq(req);
        const semester = getSemesterFromReq(req, db, tahun);
        const jenis = String(req.query.jenis || req.body?.jenis || 'siswa').toLowerCase() === 'guru' ? 'guru' : 'siswa';
        const skipErrors = String(req.query.skipErrors ?? req.body?.skipErrors ?? '1') !== '0';

        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(req.file.buffer as any);

        if (jenis === 'guru') {
          const prep = previewAndPrepareGuruWorkbook(db, jenjangId, tahun, wb);
          if (!skipErrors && prep.summary.bermasalah > 0) {
            return res.status(400).json({
              error: `Terdapat ${prep.summary.bermasalah} baris bermasalah. Unduh laporan kesalahan atau centang lewati baris bermasalah.`,
              summary: prep.summary,
              errors: prep.errors,
            });
          }
          const committed = commitPreparedGuruRows(db, actor.id, jenjangId, tahun, prep.parsedRows);
          return res.json({
            jenis,
            summary: prep.summary,
            ...committed,
            errors: prep.errors,
          });
        }

        const prep = previewAndPrepareSiswaWorkbook(db, jenjangId, tahun, wb);
        if (!skipErrors && prep.summary.bermasalah > 0) {
          return res.status(400).json({
            error: `Terdapat ${prep.summary.bermasalah} baris bermasalah. Unduh laporan kesalahan atau centang lewati baris bermasalah.`,
            summary: prep.summary,
            errors: prep.errors,
          });
        }
        const autoLink = String(req.query.autoLink ?? req.body?.autoLink ?? '1') !== '0';
        const committed = commitPreparedSiswaRows(db, actor.id, jenjangId, tahun, semester, prep.parsedRows, {
          autoLink,
          actorName: actor.nama || actor.username || '',
        });
        return res.json({
          jenis,
          summary: prep.summary,
          ...committed,
          errors: prep.errors,
        });
      } catch (e: any) {
        res.status(400).json({ error: `Gagal menyimpan data Excel: ${e.message}` });
      }
    });
  });

  // 9. Downloadable Error Report (.xlsx or .csv)
  app.post('/api/input-cepat/excel/error-report', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, [...IMPORT_ROLES], res)) return;
    const b = req.body || {};
    const format = String(b.format || 'xlsx').toLowerCase() === 'csv' ? 'csv' : 'xlsx';
    const jenis = String(b.jenis || 'data').toLowerCase();
    const errors: PreviewErrorItem[] = Array.isArray(b.errors) ? b.errors : [];

    if (format === 'csv') {
      const csv = buildCsvErrorReport(errors);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="Laporan_Kesalahan_Impor_${jenis}.csv"`);
      return res.send(csv);
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Laporan Kesalahan Impor');
    ws.addRow(['No', 'Sheet', 'Baris Excel', 'Nama', 'Identitas (NIK/NISN/NUPTK/NIS)', 'Status', 'Keterangan Kesalahan']);
    const hdr = ws.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
    hdr.height = 24;

    errors.forEach((e, idx) => {
      ws.addRow([idx + 1, e.sheet || '-', e.baris || '-', e.nama || '-', e.identitas || '-', e.status || 'BERMASALAH', e.pesan || '-']);
    });
    ws.columns = [
      { width: 6 },
      { width: 20 },
      { width: 14 },
      { width: 30 },
      { width: 24 },
      { width: 16 },
      { width: 58 },
    ];

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Laporan_Kesalahan_Impor_${jenis}.xlsx"`);
    res.send(buf);
  });

  // 10. Super Admin Yayasan — Detect & Merge Duplicate Guru Records
  app.get('/api/guru/duplicates', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const groups = detectDuplicateGuruGroups(db);
    res.json({ groups, totalGroups: groups.length });
  });

  app.post('/api/guru/merge', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const primaryUstadzId = Number(b.primaryUstadzId);
    const duplicateUstadzIds = Array.isArray(b.duplicateUstadzIds) ? b.duplicateUstadzIds.map(Number) : [];
    if (!Number.isInteger(primaryUstadzId) || primaryUstadzId <= 0 || duplicateUstadzIds.length === 0) {
      return res.status(400).json({ error: 'Pilih guru utama dan minimal satu data guru duplikat.' });
    }
    try {
      const result = mergeDuplicateGuruRecords(db, {
        primaryUstadzId,
        duplicateUstadzIds,
        cleanName: typeof b.cleanName === 'string' ? b.cleanName : undefined,
        canonicalNik: typeof b.canonicalNik === 'string' ? b.canonicalNik : undefined,
        actorId: actor.id,
      });
      res.json(result);
    } catch (e: any) {
      res.status(400).json({ error: e?.message || 'Gagal menggabungkan data guru.' });
    }
  });
}
