import type Database from 'better-sqlite3';
import {
  createNigAllocator,
  logAudit,
  recordUstadzRiwayat,
  syncKelasStudentCounts,
  upsertCentralPersonForUnit,
} from './db.ts';
import { cleanIdentityCode, isNonEmptyIdentity } from './inputCepatLogic.ts';
import { syncSingleSiswaRiwayat } from './akademik.ts';
import { ensureSkForUstadz } from './skUstadz.ts';

const TWO_DIGIT_YEAR_NIS_CODES = new Set(['MTS', 'MA', 'PKBM', 'SMK']);

function allocateUnitNis(db: Database.Database, jenjangId: number, tahunMasuk: number): string {
  const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
  const kode = String(jRow?.kode || `J${jenjangId}`).toUpperCase();
  const prof = db
    .prepare('SELECT nomor_identitas FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nomor_identitas?: string } | undefined;
  const cleanIdent = String(prof?.nomor_identitas || '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const prefixBase = cleanIdent || kode;
  const useTwoDigitYear = TWO_DIGIT_YEAR_NIS_CODES.has(kode);
  const yearSeg = useTwoDigitYear ? String(tahunMasuk).slice(-2) : String(tahunMasuk);
  const yearPrefix = `${prefixBase}${yearSeg}`;

  const existingRows = db
    .prepare("SELECT nis FROM siswa WHERE jenjang_id = ? AND COALESCE(nis, '') != ''")
    .all(jenjangId) as Array<{ nis: string }>;
  const existingSet = new Set<string>();
  let maxSeq = 0;
  const escaped = prefixBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = useTwoDigitYear
    ? new RegExp(`^${escaped}(\\d{2})(\\d{4})$`, 'i')
    : new RegExp(`^${escaped}(\\d{4})(\\d{4,})$`, 'i');
  for (const r of existingRows) {
    const val = String(r.nis || '').trim();
    if (!val) continue;
    existingSet.add(val.toUpperCase());
    const m = val.match(pattern);
    if (m && m[1] === yearSeg) {
      const seq = Number(m[2]);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  let nextSeq = maxSeq + 1;
  while (existingSet.has(`${yearPrefix}${String(nextSeq).padStart(4, '0')}`.toUpperCase())) {
    nextSeq++;
  }
  return `${yearPrefix}${String(nextSeq).padStart(4, '0')}`;
}

export interface LinkedTargetUnit {
  id: number;
  kode: string;
  nama_singkat: string;
  peran_kategori: 'SANTRI' | 'SISWA';
}

export interface LinkedEnrollmentOutcome {
  jenjang_id: number;
  kode: string;
  nama_singkat: string;
  siswa_id: number;
  nis: string;
  kelas_id: number | null;
  action: 'CREATED' | 'LINKED_EXISTING';
}

export interface LinkedGuruAssignmentOutcome {
  jenjang_id: number;
  kode: string;
  nama_singkat: string;
  ustadz_id: number;
  nomor_induk_guru: string;
  action: 'CREATED' | 'SKIPPED_EXISTING';
}

// Authoritative foundation cross-enrollment matrix:
// - All school students are also Santri Pondok Pesantren (PONPES)
// - All MTs students are also Santri Madin Ula (ULA)
// - All MA and SMK students are also Santri Madin Wustha (WST)
const AUTO_ENROLL_MATRIX: Record<string, string[]> = {
  MTS: ['ULA', 'PONPES'],
  MA: ['WST', 'PONPES'],
  SMK: ['WST', 'PONPES'],
  PKBM: ['PONPES'],
  ULA: ['PONPES'],
  WST: ['PONPES'],
  PONPES: [],
};

export function getPeranForJenjangKode(kode: string): 'SANTRI' | 'SISWA' {
  return ['ULA', 'WST', 'PONPES'].includes(String(kode || '').toUpperCase()) ? 'SANTRI' : 'SISWA';
}

export function getDefaultLinkedTargetCodes(sourceKode: string): string[] {
  const key = String(sourceKode || '').trim().toUpperCase();
  return AUTO_ENROLL_MATRIX[key] ? [...AUTO_ENROLL_MATRIX[key]] : [];
}

export function getLinkedEnrollmentTargetsForJenjang(
  db: Database.Database,
  sourceJenjangId: number
): LinkedTargetUnit[] {
  const src = db.prepare('SELECT id, kode FROM jenjang WHERE id = ?').get(sourceJenjangId) as
    | { id: number; kode: string }
    | undefined;
  if (!src) return [];
  const targetCodes = getDefaultLinkedTargetCodes(src.kode);
  if (targetCodes.length === 0) return [];

  const ph = targetCodes.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT id, kode, nama_singkat FROM jenjang WHERE UPPER(kode) IN (${ph})`)
    .all(...targetCodes) as Array<{ id: number; kode: string; nama_singkat: string }>;
  const byCode = new Map(rows.map((r) => [r.kode.toUpperCase(), r]));
  const ordered: LinkedTargetUnit[] = [];
  for (const code of targetCodes) {
    const found = byCode.get(code.toUpperCase());
    if (found && found.id !== sourceJenjangId) {
      ordered.push({
        id: Number(found.id),
        kode: found.kode,
        nama_singkat: found.nama_singkat,
        peran_kategori: getPeranForJenjangKode(found.kode),
      });
    }
  }
  return ordered;
}

export function resolveRequestedLinkedTargetIds(
  db: Database.Database,
  sourceJenjangId: number,
  rawIds: unknown
): number[] {
  const defaults = getLinkedEnrollmentTargetsForJenjang(db, sourceJenjangId).map((t) => t.id);
  if (rawIds === undefined || rawIds === null) return defaults;
  if (!Array.isArray(rawIds)) return defaults;

  const requested = Array.from(
    new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0 && n !== sourceJenjangId))
  );
  if (requested.length === 0) return [];

  const ph = requested.map(() => '?').join(', ');
  const valid = db
    .prepare(`SELECT id FROM jenjang WHERE id IN (${ph})`)
    .all(...requested) as Array<{ id: number }>;
  return valid.map((r) => Number(r.id));
}

export function ensureLinkedStudentEnrollments(
  db: Database.Database,
  params: {
    sourceSiswaId: number;
    sourceJenjangId: number;
    orangId: number;
    tahun: number;
    semester: 'GANJIL' | 'GENAP';
    tahunMasuk: number;
    targetJenjangIds: number[];
    targetKelasMap?: Record<string, number | null | undefined>;
    actorId: number | null;
    actorName?: string;
  }
): LinkedEnrollmentOutcome[] {
  const uniqueTargets = Array.from(
    new Set(params.targetJenjangIds.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== params.sourceJenjangId))
  );
  if (uniqueTargets.length === 0) return [];

  const src = db.prepare('SELECT * FROM siswa WHERE id = ?').get(params.sourceSiswaId) as any;
  if (!src) return [];
  const srcJenjang = db.prepare('SELECT kode, nama_singkat FROM jenjang WHERE id = ?').get(params.sourceJenjangId) as
    | { kode: string; nama_singkat: string }
    | undefined;
  const srcKode = srcJenjang?.kode || `J${params.sourceJenjangId}`;

  const cleanNik = isNonEmptyIdentity(src.nik, 10) ? cleanIdentityCode(src.nik) : '';
  const cleanNisn = isNonEmptyIdentity(src.nisn, 8) ? cleanIdentityCode(src.nisn) : '';
  const outcomes: LinkedEnrollmentOutcome[] = [];

  for (const targetJenjangId of uniqueTargets) {
    const tJenjang = db
      .prepare('SELECT id, kode, nama_singkat FROM jenjang WHERE id = ?')
      .get(targetJenjangId) as { id: number; kode: string; nama_singkat: string } | undefined;
    if (!tJenjang) continue;

    // Check existing record in target unit & year by orang_id, NIK, or NISN
    const existingRows = db
      .prepare('SELECT id, orang_id, nis, nik, nisn, kelas_id FROM siswa WHERE jenjang_id = ? AND tahun = ?')
      .all(targetJenjangId, params.tahun) as any[];
    const existing = existingRows.find(
      (r) =>
        (params.orangId && Number(r.orang_id) === Number(params.orangId)) ||
        (cleanNik && isNonEmptyIdentity(r.nik, 10) && cleanIdentityCode(r.nik) === cleanNik) ||
        (cleanNisn && isNonEmptyIdentity(r.nisn, 8) && cleanIdentityCode(r.nisn) === cleanNisn)
    );

    const peranTarget = getPeranForJenjangKode(tJenjang.kode);

    if (existing) {
      if (Number(existing.orang_id || 0) !== params.orangId) {
        db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(params.orangId, existing.id);
      }
      const kelasNama = existing.kelas_id
        ? ((db.prepare('SELECT nama_kelas FROM santri_kelas WHERE id = ?').get(existing.kelas_id) as { nama_kelas: string } | undefined)
            ?.nama_kelas || '')
        : '';
      upsertCentralPersonForUnit(db, {
        existingOrangId: params.orangId,
        jenjangId: targetJenjangId,
        peranKategori: peranTarget,
        nama: src.nama,
        nik: cleanNik,
        nisn: cleanNisn,
        jenisKelamin: src.jenis_kelamin || 'L',
        tempatLahir: src.tempat_lahir || '',
        tanggalLahir: src.tanggal_lahir || '',
        noHp: src.no_hp || '',
        alamat: [src.alamat, src.desa, src.kecamatan, src.kabupaten].filter(Boolean).join(', '),
        fotoPath: src.foto_path || '',
        jabatanAtauKelas: kelasNama || (peranTarget === 'SANTRI' ? 'Santri' : 'Peserta Didik'),
        nomorIndukUnit: String(existing.nis || cleanNisn || ''),
        siswaId: Number(existing.id),
        tahunMulai: params.tahun,
        statusKeanggotaan: (src.status as any) || 'AKTIF',
      });
      outcomes.push({
        jenjang_id: targetJenjangId,
        kode: tJenjang.kode,
        nama_singkat: tJenjang.nama_singkat,
        siswa_id: Number(existing.id),
        nis: String(existing.nis || ''),
        kelas_id: existing.kelas_id ? Number(existing.kelas_id) : null,
        action: 'LINKED_EXISTING',
      });
      continue;
    }

    // Validate optional target class belongs to targetJenjangId
    let targetKelasId: number | null = null;
    const requestedKelas = params.targetKelasMap?.[String(targetJenjangId)];
    if (requestedKelas && Number.isInteger(Number(requestedKelas)) && Number(requestedKelas) > 0) {
      const kRow = db
        .prepare('SELECT id, jenjang_id FROM santri_kelas WHERE id = ?')
        .get(Number(requestedKelas)) as { id: number; jenjang_id: number } | undefined;
      if (kRow && Number(kRow.jenjang_id) === targetJenjangId) {
        targetKelasId = Number(kRow.id);
      }
    }

    const newNis = allocateUnitNis(db, targetJenjangId, params.tahunMasuk);
    const ins = db
      .prepare(
        `INSERT INTO siswa (
          jenjang_id, tahun, kelas_id, orang_id, nis, nisn, nik, no_kk, nama, jenis_kelamin,
          tempat_lahir, tanggal_lahir, agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa,
          kecamatan, kabupaten, kode_pos, no_hp, nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu,
          nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali, kebutuhan_khusus, disabilitas,
          nomor_kip_pip, status, foto_path, scan_ktp_path, scan_kk_path, scan_akta_path,
          scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?
        )`
      )
      .run(
        targetJenjangId,
        params.tahun,
        targetKelasId,
        params.orangId,
        newNis,
        src.nisn || '',
        src.nik || '',
        src.no_kk || '',
        src.nama,
        src.jenis_kelamin || 'L',
        src.tempat_lahir || '',
        src.tanggal_lahir || '',
        src.agama || 'Islam',
        Number(src.anak_ke || 1),
        Number(src.jumlah_saudara || 1),
        src.alamat || '',
        src.rt_rw || '',
        src.dusun || '',
        src.desa || '',
        src.kecamatan || '',
        src.kabupaten || '',
        src.kode_pos || '',
        src.no_hp || '',
        src.nama_ayah || '',
        src.nik_ayah || '',
        src.pekerjaan_ayah || '',
        src.nama_ibu || '',
        src.nik_ibu || '',
        src.pekerjaan_ibu || '',
        src.nama_wali || '',
        src.no_hp_wali || '',
        src.kebutuhan_khusus || 'Tidak Ada',
        src.disabilitas || 'Tidak Ada',
        src.nomor_kip_pip || '',
        src.status || 'AKTIF',
        src.foto_path || '',
        src.scan_ktp_path || '',
        src.scan_kk_path || '',
        src.scan_akta_path || '',
        src.scan_ijazah_sd_path || '',
        src.scan_ijazah_smp_path || '',
        src.scan_ijazah_sma_path || ''
      );
    const newSiswaId = Number(ins.lastInsertRowid);
    if (targetKelasId) syncKelasStudentCounts(db, targetKelasId);

    const kelasNama = targetKelasId
      ? ((db.prepare('SELECT nama_kelas FROM santri_kelas WHERE id = ?').get(targetKelasId) as { nama_kelas: string } | undefined)
          ?.nama_kelas || '')
      : '';
    upsertCentralPersonForUnit(db, {
      existingOrangId: params.orangId,
      jenjangId: targetJenjangId,
      peranKategori: peranTarget,
      nama: src.nama,
      nik: cleanNik,
      nisn: cleanNisn,
      jenisKelamin: src.jenis_kelamin || 'L',
      tempatLahir: src.tempat_lahir || '',
      tanggalLahir: src.tanggal_lahir || '',
      noHp: src.no_hp || '',
      alamat: [src.alamat, src.desa, src.kecamatan, src.kabupaten].filter(Boolean).join(', '),
      fotoPath: src.foto_path || '',
      jabatanAtauKelas: kelasNama || (peranTarget === 'SANTRI' ? 'Santri' : 'Peserta Didik'),
      nomorIndukUnit: newNis || cleanNisn,
      siswaId: newSiswaId,
      tahunMulai: params.tahun,
      statusKeanggotaan: (src.status as any) || 'AKTIF',
    });
    syncSingleSiswaRiwayat(db, newSiswaId, params.semester);

    db.prepare(
      `INSERT INTO siswa_log_mutasi (
         jenjang_id, siswa_id, orang_id, aksi, ke_tahun, ke_semester, ke_kelas_nama,
         tanggal_efektif, keterangan, actor_id, actor_nama
       ) VALUES (?, ?, ?, 'DAFTAR_BARU', ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
    ).run(
      targetJenjangId,
      newSiswaId,
      params.orangId,
      params.tahun,
      params.semester,
      kelasNama || (peranTarget === 'SANTRI' ? 'Santri' : 'Peserta Didik'),
      `Otomatis terdaftar dari ${srcKode} (${src.nis || '-'})`,
      params.actorId,
      params.actorName || ''
    );

    outcomes.push({
      jenjang_id: targetJenjangId,
      kode: tJenjang.kode,
      nama_singkat: tJenjang.nama_singkat,
      siswa_id: newSiswaId,
      nis: newNis,
      kelas_id: targetKelasId,
      action: 'CREATED',
    });
  }

  return outcomes;
}

export function createCrossUnitGuruAssignments(
  db: Database.Database,
  params: {
    sourceUstadzId: number;
    sourceJenjangId: number;
    orangId: number;
    tahun: number;
    extraJenjangIds: number[];
    allowedJenjangIds?: number[] | null;
  }
): LinkedGuruAssignmentOutcome[] {
  const uniqueTargets = Array.from(
    new Set(params.extraJenjangIds.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== params.sourceJenjangId))
  );
  if (uniqueTargets.length === 0) return [];

  const src = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(params.sourceUstadzId) as any;
  if (!src) return [];
  const srcJenjang = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(params.sourceJenjangId) as
    | { kode: string }
    | undefined;
  const srcKode = srcJenjang?.kode || `J${params.sourceJenjangId}`;

  const cleanNik = isNonEmptyIdentity(src.nik, 10) ? cleanIdentityCode(src.nik) : '';
  const cleanNuptk = isNonEmptyIdentity(src.nuptk, 12) ? cleanIdentityCode(src.nuptk) : '';
  const outcomes: LinkedGuruAssignmentOutcome[] = [];

  for (const targetJenjangId of uniqueTargets) {
    if (params.allowedJenjangIds && !params.allowedJenjangIds.includes(targetJenjangId)) continue;

    const tJenjang = db
      .prepare('SELECT id, kode, nama_singkat FROM jenjang WHERE id = ?')
      .get(targetJenjangId) as { id: number; kode: string; nama_singkat: string } | undefined;
    if (!tJenjang) continue;

    const existingRows = db
      .prepare('SELECT id, orang_id, nomor_induk_guru, nik, nuptk FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
      .all(targetJenjangId, params.tahun) as any[];
    const existing = existingRows.find(
      (r) =>
        (params.orangId && Number(r.orang_id) === Number(params.orangId)) ||
        (cleanNik && isNonEmptyIdentity(r.nik, 10) && cleanIdentityCode(r.nik) === cleanNik) ||
        (cleanNuptk && isNonEmptyIdentity(r.nuptk, 12) && cleanIdentityCode(r.nuptk) === cleanNuptk)
    );
    if (existing) {
      outcomes.push({
        jenjang_id: targetJenjangId,
        kode: tJenjang.kode,
        nama_singkat: tJenjang.nama_singkat,
        ustadz_id: Number(existing.id),
        nomor_induk_guru: String(existing.nomor_induk_guru || ''),
        action: 'SKIPPED_EXISTING',
      });
      continue;
    }

    const newNig = createNigAllocator(db, targetJenjangId, params.tahun).next();
    const info = db
      .prepare(
        `INSERT INTO ustadz (
          orang_id, jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir,
          nama_ibu_kandung, alamat, rt_rw, desa, kecamatan, kabupaten, email, no_hp,
          status_kepegawaian, jenis_ptk, status_penugasan, status_sertifikasi,
          pendidikan_terakhir, jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, mapel_diampu,
          jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
          foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_s1_path, scan_npwp_path, scan_rekening_path,
          nomor_induk_guru
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, 'Non-Satminkal / Lintas Unit', ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?
        )`
      )
      .run(
        params.orangId,
        targetJenjangId,
        params.tahun,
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
        src.rt_rw || '',
        src.desa || '',
        src.kecamatan || '',
        src.kabupaten || '',
        src.email || '',
        src.no_hp || '',
        src.status_kepegawaian || 'GTY / Honor Yayasan',
        src.jenis_ptk || 'Guru Mapel',
        src.status_sertifikasi || 'Belum Sertifikasi',
        src.pendidikan_terakhir || 'S-1',
        src.jurusan || '',
        src.tahun_lulus || '',
        src.tmt_pengangkatan || '',
        '',
        src.mapel_diampu || src.jabatan || '',
        src.jabatan || 'Guru Mapel / Ustadz',
        src.status_npwp || 'NON_NPWP',
        src.npwp || '',
        0, // Honor lintas unit dimulai 0 agar operator menetapkan nominal sesuai SK unit tujuan (anti double-pay!)
        src.no_rekening || '',
        src.nama_bank || '',
        Number(src.aktif ?? 1) ? 1 : 0,
        src.foto_path || '',
        src.scan_ktp_path || '',
        src.scan_kk_path || '',
        src.scan_akta_path || '',
        src.scan_ijazah_s1_path || '',
        src.scan_npwp_path || '',
        src.scan_rekening_path || '',
        newNig
      );
    const newUstadzId = Number(info.lastInsertRowid);
    const jabLow = String(src.jabatan || '').toLowerCase();
    const peranKat: 'PEGAWAI' | 'USTADZ_GURU' =
      /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(jabLow) &&
      !/guru|ustadz|tutor/.test(jabLow)
        ? 'PEGAWAI'
        : 'USTADZ_GURU';

    upsertCentralPersonForUnit(db, {
      existingOrangId: params.orangId,
      jenjangId: targetJenjangId,
      peranKategori: peranKat,
      nama: src.nama,
      nik: cleanNik,
      nuptk: cleanNuptk || String(src.npk || '').trim(),
      jenisKelamin: src.jenis_kelamin || 'L',
      tempatLahir: src.tempat_lahir || '',
      tanggalLahir: src.tanggal_lahir || '',
      noHp: src.no_hp || '',
      email: src.email || '',
      alamat: src.alamat || '',
      fotoPath: src.foto_path || '',
      jabatanAtauKelas: src.jabatan || 'Guru Mapel / Ustadz',
      nomorIndukUnit: newNig,
      ustadzId: newUstadzId,
      tahunMulai: params.tahun,
      statusKeanggotaan: Number(src.aktif ?? 1) ? 'AKTIF' : 'NONAKTIF',
    });
    recordUstadzRiwayat(db, newUstadzId, `Penugasan otomatis lintas unit dari ${srcKode} (${src.nomor_induk_guru || src.nama})`);
    ensureSkForUstadz(db, newUstadzId, params.tahun);

    outcomes.push({
      jenjang_id: targetJenjangId,
      kode: tJenjang.kode,
      nama_singkat: tJenjang.nama_singkat,
      ustadz_id: newUstadzId,
      nomor_induk_guru: newNig,
      action: 'CREATED',
    });
  }

  return outcomes;
}

/**
 * Propagates shared biodata changes to orang_induk and linked ustadz rows across units
 * WITHOUT touching unit-specific fields (jabatan, mapel, honor, status_penugasan, NIG, aktif).
 */
export function syncGuruBiodataAcrossUnits(db: Database.Database, sourceUstadzId: number): number {
  const src = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(sourceUstadzId) as any;
  if (!src || !src.orang_id) return 0;

  const setIfVal = (col: string) => `${col} = CASE WHEN ? != '' THEN ? ELSE ${col} END`;
  const vals: string[] = [
    src.nik || '',
    src.nuptk || '',
    src.tempat_lahir || '',
    src.tanggal_lahir || '',
    src.no_hp || '',
    src.email || '',
    src.alamat || '',
    src.rt_rw || '',
    src.desa || '',
    src.kecamatan || '',
    src.kabupaten || '',
    src.npwp || '',
    src.no_rekening || '',
    src.nama_bank || '',
    src.foto_path || '',
  ];
  const params: any[] = [];
  for (const v of vals) params.push(v, v);

  const upd = db
    .prepare(
      `UPDATE ustadz SET
        ${setIfVal('nik')},
        ${setIfVal('nuptk')},
        ${setIfVal('tempat_lahir')},
        ${setIfVal('tanggal_lahir')},
        ${setIfVal('no_hp')},
        ${setIfVal('email')},
        ${setIfVal('alamat')},
        ${setIfVal('rt_rw')},
        ${setIfVal('desa')},
        ${setIfVal('kecamatan')},
        ${setIfVal('kabupaten')},
        ${setIfVal('npwp')},
        ${setIfVal('no_rekening')},
        ${setIfVal('nama_bank')},
        ${setIfVal('foto_path')},
        status_npwp = CASE WHEN ? != '' THEN ? ELSE status_npwp END
       WHERE orang_id = ? AND id != ?`
    )
    .run(...params, src.npwp || '', src.status_npwp || 'NON_NPWP', src.orang_id, sourceUstadzId);

  return upd.changes;
}

/**
 * Propagates shared biodata changes across linked siswa/santri rows (same orang_id)
 * WITHOUT altering unit-specific NIS, kelas_id, or status unless requested explicitly.
 */
export function syncSiswaBiodataAcrossUnits(
  db: Database.Database,
  sourceSiswaId: number,
  options?: { syncStatus?: boolean }
): number {
  const src = db.prepare('SELECT * FROM siswa WHERE id = ?').get(sourceSiswaId) as any;
  if (!src || !src.orang_id) return 0;

  const setIfVal = (col: string) => `${col} = CASE WHEN ? != '' THEN ? ELSE ${col} END`;
  const vals: string[] = [
    src.nik || '',
    src.nisn || '',
    src.no_kk || '',
    src.tempat_lahir || '',
    src.tanggal_lahir || '',
    src.no_hp || '',
    src.alamat || '',
    src.rt_rw || '',
    src.dusun || '',
    src.desa || '',
    src.kecamatan || '',
    src.kabupaten || '',
    src.kode_pos || '',
    src.nama_ayah || '',
    src.nik_ayah || '',
    src.pekerjaan_ayah || '',
    src.nama_ibu || '',
    src.nik_ibu || '',
    src.pekerjaan_ibu || '',
    src.nama_wali || '',
    src.no_hp_wali || '',
    src.foto_path || '',
  ];
  const params: any[] = [];
  for (const v of vals) params.push(v, v);

  const statusClause = options?.syncStatus ? `, status = ?` : '';
  if (options?.syncStatus) params.push(src.status || 'AKTIF');

  const upd = db
    .prepare(
      `UPDATE siswa SET
        ${setIfVal('nik')},
        ${setIfVal('nisn')},
        ${setIfVal('no_kk')},
        ${setIfVal('tempat_lahir')},
        ${setIfVal('tanggal_lahir')},
        ${setIfVal('no_hp')},
        ${setIfVal('alamat')},
        ${setIfVal('rt_rw')},
        ${setIfVal('dusun')},
        ${setIfVal('desa')},
        ${setIfVal('kecamatan')},
        ${setIfVal('kabupaten')},
        ${setIfVal('kode_pos')},
        ${setIfVal('nama_ayah')},
        ${setIfVal('nik_ayah')},
        ${setIfVal('pekerjaan_ayah')},
        ${setIfVal('nama_ibu')},
        ${setIfVal('nik_ibu')},
        ${setIfVal('pekerjaan_ibu')},
        ${setIfVal('nama_wali')},
        ${setIfVal('no_hp_wali')},
        ${setIfVal('foto_path')}${statusClause},
        updated_at = datetime('now', 'localtime')
       WHERE orang_id = ? AND id != ?`
    )
    .run(...params, src.orang_id, sourceSiswaId);

  if (options?.syncStatus) {
    db.prepare(
      `UPDATE orang_peran_unit SET status_keanggotaan = ?, updated_at = datetime('now', 'localtime')
       WHERE orang_id = ? AND peran_kategori IN ('SANTRI', 'SISWA')`
    ).run(src.status || 'AKTIF', src.orang_id);
  }

  return upd.changes;
}

/**
 * Strips honorifics and unit suffixes like "(MTS)", "(MA)", "(SMK)", "Ustadz", "Ustadzah"
 * for duplicate-guru detection across units.
 */
export function normalizeGuruMatchName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\((mts|ma|smk|ula|wst|pkbm|ponpes|mdt|mi)\)/gi, ' ')
    .replace(/\b(ustadzah|ustadz|ust\.?|kh\.?|hj\.?|h\.?|drs\.?|dra\.?|ir\.?|prof\.?)\b/gi, ' ')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DuplicateGuruGroup {
  groupKey: string;
  suggestedName: string;
  reason: string;
  members: Array<{
    id: number;
    orang_id: number | null;
    jenjang_id: number;
    jenjang_kode: string;
    jenjang_nama: string;
    nama: string;
    nik: string;
    nuptk: string;
    jabatan: string;
    nomor_induk_guru: string;
    status_penugasan: string;
    honor_bulanan: number;
  }>;
}

export function detectDuplicateGuruGroups(db: Database.Database): DuplicateGuruGroup[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.orang_id, u.jenjang_id, j.kode AS jenjang_kode, j.nama_singkat AS jenjang_nama,
              u.nama, u.nik, u.nuptk, u.jabatan, u.nomor_induk_guru, u.status_penugasan, u.honor_bulanan
       FROM ustadz u
       JOIN jenjang j ON j.id = u.jenjang_id
       ORDER BY u.jenjang_id ASC, u.id ASC`
    )
    .all() as DuplicateGuruGroup['members'];

  const byName = new Map<string, DuplicateGuruGroup['members']>();
  for (const r of rows) {
    const key = normalizeGuruMatchName(r.nama);
    if (key.length < 4) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key)!.push(r);
  }

  const groups: DuplicateGuruGroup[] = [];
  for (const [key, members] of byName.entries()) {
    if (members.length < 2) continue;
    const distinctOrangIds = new Set(members.map((m) => m.orang_id).filter(Boolean));
    // Only flag groups that are NOT yet merged into 1 single orang_induk
    if (distinctOrangIds.size <= 1) continue;

    const cleanName = members[0].nama.replace(/\s*\((mts|ma|smk|ula|wst|pkbm|ponpes|mdt|mi)\)\s*$/i, '').trim();
    const distinctNiks = new Set(members.map((m) => cleanIdentityCode(m.nik)).filter((n) => n.length >= 10));
    const reason =
      distinctNiks.size > 1
        ? `Nama sama terdeteksi di ${members.length} unit dengan ${distinctNiks.size} NIK / Data Induk berbeda`
        : `Nama sama terdeteksi dengan ${distinctOrangIds.size} Data Induk berbeda`;
    groups.push({
      groupKey: key,
      suggestedName: cleanName,
      reason,
      members,
    });
  }

  return groups;
}

export function mergeDuplicateGuruRecords(
  db: Database.Database,
  params: {
    primaryUstadzId: number;
    duplicateUstadzIds: number[];
    cleanName?: string;
    canonicalNik?: string;
    actorId: number;
  }
): { ok: true; primaryOrangId: number; mergedCount: number; orphanedRemoved: number } {
  const dupIds = Array.from(
    new Set(params.duplicateUstadzIds.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== params.primaryUstadzId))
  );
  if (dupIds.length === 0) {
    throw new Error('Pilih minimal 1 data guru duplikat untuk digabungkan.');
  }

  const primary = db.prepare('SELECT * FROM ustadz WHERE id = ?').get(params.primaryUstadzId) as any;
  if (!primary) throw new Error('Data guru utama tidak ditemukan.');

  const allIds = [params.primaryUstadzId, ...dupIds];
  const ph = dupIds.map(() => '?').join(', ');
  const duplicates = db.prepare(`SELECT * FROM ustadz WHERE id IN (${ph})`).all(...dupIds) as any[];
  if (duplicates.length === 0) throw new Error('Data guru duplikat tidak ditemukan.');

  const finalName = String(params.cleanName || primary.nama || '').trim();
  const finalNik = isNonEmptyIdentity(params.canonicalNik || primary.nik || '', 10)
    ? cleanIdentityCode(params.canonicalNik || primary.nik)
    : '';

  let primaryOrangId = Number(primary.orang_id || 0);
  let orphanedRemoved = 0;

  db.transaction(() => {
    if (!primaryOrangId) {
      primaryOrangId = upsertCentralPersonForUnit(db, {
        jenjangId: Number(primary.jenjang_id),
        peranKategori: 'USTADZ_GURU',
        nama: finalName,
        nik: finalNik,
        nuptk: primary.nuptk || '',
        jenisKelamin: primary.jenis_kelamin || 'L',
        tempatLahir: primary.tempat_lahir || '',
        tanggalLahir: primary.tanggal_lahir || '',
        noHp: primary.no_hp || '',
        email: primary.email || '',
        alamat: primary.alamat || '',
        fotoPath: primary.foto_path || '',
        jabatanAtauKelas: primary.jabatan || '',
        nomorIndukUnit: primary.nomor_induk_guru || '',
        ustadzId: primary.id,
        tahunMulai: Number(primary.tahun || 2026),
        statusKeanggotaan: Number(primary.aktif ?? 1) ? 'AKTIF' : 'NONAKTIF',
      });
    }

    // Update canonical orang_induk name & NIK
    db.prepare(
      `UPDATE orang_induk SET
        nama_lengkap = ?,
        nik = CASE WHEN ? != '' THEN ? ELSE nik END,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(finalName, finalNik, finalNik, primaryOrangId);

    const oldOrangIds = new Set<number>();
    for (const d of duplicates) {
      if (d.orang_id && Number(d.orang_id) !== primaryOrangId) {
        oldOrangIds.add(Number(d.orang_id));
      }
    }

    // Update primary guru record
    db.prepare(
      `UPDATE ustadz SET
        orang_id = ?,
        nama = ?,
        nik = CASE WHEN ? != '' THEN ? ELSE nik END,
        status_penugasan = 'Satminkal'
       WHERE id = ?`
    ).run(primaryOrangId, finalName, finalNik, finalNik, primary.id);

    // Update duplicate guru records to share primaryOrangId and mark cross-unit if in a different unit
    for (const d of duplicates) {
      const nextStatusPenugasan =
        Number(d.jenjang_id) === Number(primary.jenjang_id) ? d.status_penugasan || 'Satminkal' : 'Non-Satminkal / Lintas Unit';
      db.prepare(
        `UPDATE ustadz SET
          orang_id = ?,
          nama = ?,
          nik = CASE WHEN ? != '' THEN ? ELSE nik END,
          status_penugasan = ?
         WHERE id = ?`
      ).run(primaryOrangId, finalName, finalNik, finalNik, nextStatusPenugasan, d.id);

      const jabLow = String(d.jabatan || '').toLowerCase();
      const peranKat: 'PEGAWAI' | 'USTADZ_GURU' =
        /bendahara|operator|sekretaris|tata usaha|tu\b|administrasi|pegawai|staff/.test(jabLow) &&
        !/guru|ustadz|tutor/.test(jabLow)
          ? 'PEGAWAI'
          : 'USTADZ_GURU';
      db.prepare(
        `INSERT INTO orang_peran_unit (
           orang_id, jenjang_id, peran_kategori, jabatan_atau_kelas, nomor_induk_unit,
           ustadz_id, tahun_mulai, status_keanggotaan
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(orang_id, jenjang_id, peran_kategori) DO UPDATE SET
           ustadz_id = COALESCE(excluded.ustadz_id, orang_peran_unit.ustadz_id),
           jabatan_atau_kelas = CASE WHEN excluded.jabatan_atau_kelas != '' THEN excluded.jabatan_atau_kelas ELSE orang_peran_unit.jabatan_atau_kelas END,
           updated_at = datetime('now', 'localtime')`
      ).run(
        primaryOrangId,
        Number(d.jenjang_id),
        peranKat,
        String(d.jabatan || ''),
        String(d.nomor_induk_guru || ''),
        Number(d.id),
        Number(d.tahun || 2026),
        Number(d.aktif ?? 1) ? 'AKTIF' : 'NONAKTIF'
      );
      db.prepare('UPDATE ustadz_riwayat_penugasan SET orang_id = ? WHERE ustadz_id = ?').run(primaryOrangId, d.id);
    }

    // Reassign any remaining links from old orphaned orang_induk rows
    for (const oldOid of oldOrangIds) {
      db.prepare('UPDATE yayasan_pengurus SET orang_id = ? WHERE orang_id = ?').run(primaryOrangId, oldOid);
      db.prepare('UPDATE ustadz_riwayat_penugasan SET orang_id = ? WHERE orang_id = ?').run(primaryOrangId, oldOid);
      db.prepare('DELETE FROM orang_peran_unit WHERE orang_id = ?').run(oldOid);

      const stillUsed =
        Number((db.prepare('SELECT COUNT(*) AS c FROM ustadz WHERE orang_id = ?').get(oldOid) as { c: number }).c) +
        Number((db.prepare('SELECT COUNT(*) AS c FROM siswa WHERE orang_id = ?').get(oldOid) as { c: number }).c) +
        Number((db.prepare('SELECT COUNT(*) AS c FROM yayasan_pengurus WHERE orang_id = ?').get(oldOid) as { c: number }).c);
      if (stillUsed === 0) {
        db.prepare('DELETE FROM orang_induk WHERE id = ?').run(oldOid);
        orphanedRemoved += 1;
      }
    }

    logAudit(
      db,
      params.actorId,
      'MERGE_DATA_GURU',
      'ustadz',
      primary.id,
      `Menggabungkan ${allIds.length} data guru (${allIds.join(', ')}) ke 1 Data Induk ID ${primaryOrangId}: ${finalName}`,
      Number(primary.jenjang_id)
    );
  })();

  return {
    ok: true,
    primaryOrangId,
    mergedCount: duplicates.length,
    orphanedRemoved,
  };
}

export function formatServerRombelLabel(tingkat: string, namaKelas: string, jenjangKode?: string): string {
  const t = String(tingkat || '').trim();
  const n = String(namaKelas || '').trim();
  if (String(jenjangKode || '').toUpperCase() === 'PONPES') {
    if (!t) return n;
    if (!n) return t;
    if (n.toLowerCase().startsWith(t.toLowerCase())) return n;
    return `${t} ${n}`;
  }
  return [t, n].filter(Boolean).join(' — ');
}

/**
 * Ensures the highest-level MDT Wustha class ("Kelas Alfiyah (Wustho Atas)") exists for a given year.
 * Reuses any existing WST class mentioning "Alfiyah" so no duplicates are created.
 */
export function ensureAlfiyahKelasForWst(
  db: Database.Database,
  tahun: number
): { id: number; jenjang_id: number; tingkat: string; nama_kelas: string; created: boolean } {
  const wst = db.prepare("SELECT id FROM jenjang WHERE UPPER(kode) = 'WST' LIMIT 1").get() as
    | { id: number }
    | undefined;
  if (!wst) {
    throw new Error('Unit MDT Wustha (WST) tidak ditemukan di database.');
  }
  const existing = db
    .prepare(
      `SELECT id, jenjang_id, tingkat, nama_kelas
       FROM santri_kelas
       WHERE jenjang_id = ? AND tahun = ?
         AND (LOWER(nama_kelas) LIKE '%alfiyah%' OR LOWER(tingkat) LIKE '%alfiyah%')
       ORDER BY tingkat_urutan DESC, id DESC
       LIMIT 1`
    )
    .get(wst.id, tahun) as { id: number; jenjang_id: number; tingkat: string; nama_kelas: string } | undefined;
  if (existing) {
    return { ...existing, created: false };
  }

  const maxRow = db
    .prepare('SELECT COALESCE(MAX(tingkat_urutan), 3) AS m FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
    .get(wst.id, tahun) as { m: number };
  const urutan = Math.max(4, Number(maxRow?.m || 3) + 1);
  const info = db
    .prepare(
      `INSERT INTO santri_kelas (
         jenjang_id, tahun, tingkat, nama_kelas, kurikulum, wali_kelas,
         tingkat_urutan, tingkat_akhir, jumlah_putra, jumlah_putri, keterangan, aktif
       ) VALUES (?, ?, 'Alfiyah', 'Kelas Alfiyah (Wustho Atas)', 'Kurikulum Diniyah / Salafiyah', '', ?, 1, 0, 0,
                 'Tingkat paling atas Madin Wustha untuk Santri Mutakharrijin / pengabdian pondok', 1)`
    )
    .run(wst.id, tahun, urutan);

  return {
    id: Number(info.lastInsertRowid),
    jenjang_id: Number(wst.id),
    tingkat: 'Alfiyah',
    nama_kelas: 'Kelas Alfiyah (Wustho Atas)',
    created: true,
  };
}

export interface MutakharrijinOutcome {
  orang_id: number;
  ponpes_siswa_id: number;
  ponpes_nis: string;
  ponpes_kamar_id: number | null;
  ponpes_kamar_label: string;
  wst_siswa_id: number;
  wst_nis: string;
  wst_kelas_id: number;
  wst_kelas_label: string;
  alfiyah_kelas_created: boolean;
}

/**
 * Registers or promotes a graduated student as "Santri Mutakharrijin" serving at PONPES
 * AND automatically keeps/enrolls them in the top-tier MDT Wustha class ("Alfiyah").
 * Does NOT overwrite formal school graduation status (LULUS remains intact).
 */
export function registerSantriMutakharrijin(
  db: Database.Database,
  params: {
    sourceSiswaId: number;
    tahun: number;
    semester: 'GANJIL' | 'GENAP';
    ponpesKamarId?: number | null;
    wstKelasId?: number | null;
    catatan?: string;
    actorId: number | null;
    actorName?: string;
  }
): MutakharrijinOutcome {
  const src = db.prepare('SELECT * FROM siswa WHERE id = ?').get(params.sourceSiswaId) as any;
  if (!src) throw new Error('Data santri/siswa sumber tidak ditemukan.');

  const ponpes = db.prepare("SELECT id, kode FROM jenjang WHERE UPPER(kode) = 'PONPES' LIMIT 1").get() as
    | { id: number; kode: string }
    | undefined;
  const wst = db.prepare("SELECT id, kode FROM jenjang WHERE UPPER(kode) = 'WST' LIMIT 1").get() as
    | { id: number; kode: string }
    | undefined;
  if (!ponpes || !wst) {
    throw new Error('Unit Pondok Pesantren (PONPES) atau MDT Wustha (WST) tidak ditemukan.');
  }

  // Ensure orang_id exists
  const srcJenjang = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(src.jenjang_id) as
    | { kode: string }
    | undefined;
  let orangId = Number(src.orang_id || 0);
  if (!orangId) {
    orangId = upsertCentralPersonForUnit(db, {
      jenjangId: Number(src.jenjang_id),
      peranKategori: getPeranForJenjangKode(srcJenjang?.kode || ''),
      nama: src.nama,
      nik: src.nik || '',
      nisn: src.nisn || '',
      jenisKelamin: src.jenis_kelamin === 'P' ? 'P' : 'L',
      tempatLahir: src.tempat_lahir || '',
      tanggalLahir: src.tanggal_lahir || '',
      noHp: src.no_hp || '',
      alamat: [src.alamat, src.desa, src.kecamatan, src.kabupaten].filter(Boolean).join(', '),
      fotoPath: src.foto_path || '',
      jabatanAtauKelas: 'Santri Mutakharrijīn',
      nomorIndukUnit: src.nis || src.nisn || '',
      siswaId: Number(src.id),
      tahunMulai: params.tahun,
      statusKeanggotaan: (src.status as any) || 'AKTIF',
    });
    db.prepare('UPDATE siswa SET orang_id = ? WHERE id = ?').run(orangId, src.id);
  }

  const cleanNik = isNonEmptyIdentity(src.nik, 10) ? cleanIdentityCode(src.nik) : '';
  const cleanNisn = isNonEmptyIdentity(src.nisn, 8) ? cleanIdentityCode(src.nisn) : '';

  const findExistingInUnit = (targetJenjangId: number) => {
    const rows = db
      .prepare('SELECT * FROM siswa WHERE jenjang_id = ? AND tahun = ?')
      .all(targetJenjangId, params.tahun) as any[];
    return rows.find(
      (r) =>
        Number(r.orang_id || 0) === orangId ||
        (cleanNik && isNonEmptyIdentity(r.nik, 10) && cleanIdentityCode(r.nik) === cleanNik) ||
        (cleanNisn && isNonEmptyIdentity(r.nisn, 8) && cleanIdentityCode(r.nisn) === cleanNisn)
    );
  };

  // Validate optional PONPES kamar
  let targetKamarId: number | null = null;
  let targetKamarLabel = 'Santri Mutakharrijīn';
  if (params.ponpesKamarId && Number.isInteger(Number(params.ponpesKamarId)) && Number(params.ponpesKamarId) > 0) {
    const kRow = db
      .prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?')
      .get(Number(params.ponpesKamarId)) as { id: number; jenjang_id: number; tingkat: string; nama_kelas: string } | undefined;
    if (!kRow || Number(kRow.jenjang_id) !== Number(ponpes.id)) {
      throw new Error('Kamar pondok tujuan tidak valid atau bukan milik Pondok Pesantren.');
    }
    targetKamarId = Number(kRow.id);
    targetKamarLabel = formatServerRombelLabel(kRow.tingkat, kRow.nama_kelas, 'PONPES');
  }

  // Resolve or auto-create Alfiyah class in WST
  let alfiyahCreated = false;
  let targetWstKelas: { id: number; tingkat: string; nama_kelas: string };
  if (params.wstKelasId && Number.isInteger(Number(params.wstKelasId)) && Number(params.wstKelasId) > 0) {
    const wk = db
      .prepare('SELECT id, jenjang_id, tingkat, nama_kelas FROM santri_kelas WHERE id = ?')
      .get(Number(params.wstKelasId)) as { id: number; jenjang_id: number; tingkat: string; nama_kelas: string } | undefined;
    if (!wk || Number(wk.jenjang_id) !== Number(wst.id)) {
      throw new Error('Kelas Wustha tujuan tidak valid.');
    }
    targetWstKelas = wk;
  } else {
    const ensured = ensureAlfiyahKelasForWst(db, params.tahun);
    targetWstKelas = ensured;
    alfiyahCreated = ensured.created;
  }
  const wstKelasLabel = formatServerRombelLabel(targetWstKelas.tingkat, targetWstKelas.nama_kelas, 'WST');

  const touchedKelasIds = new Set<number>();
  const upsertUnitSantri = (targetJenjangId: number, kelasId: number | null): { id: number; nis: string; created: boolean } => {
    const existing = findExistingInUnit(targetJenjangId);
    if (existing) {
      if (existing.kelas_id) touchedKelasIds.add(Number(existing.kelas_id));
      const nextKelasId = kelasId ?? (existing.kelas_id ? Number(existing.kelas_id) : null);
      if (nextKelasId) touchedKelasIds.add(nextKelasId);
      db.prepare(
        `UPDATE siswa SET
           orang_id = ?,
           kelas_id = ?,
           status = 'AKTIF',
           kategori_santri = 'MUTAKHARRIJIN',
           updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(orangId, nextKelasId, existing.id);
      return { id: Number(existing.id), nis: String(existing.nis || ''), created: false };
    }

    const newNis = allocateUnitNis(db, targetJenjangId, params.tahun);
    const ins = db
      .prepare(
        `INSERT INTO siswa (
          jenjang_id, tahun, kelas_id, orang_id, nis, nisn, nik, no_kk, nama, jenis_kelamin,
          tempat_lahir, tanggal_lahir, agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa,
          kecamatan, kabupaten, kode_pos, no_hp, nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu,
          nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali, kebutuhan_khusus, disabilitas,
          nomor_kip_pip, status, kategori_santri, foto_path, scan_ktp_path, scan_kk_path, scan_akta_path,
          scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, 'AKTIF', 'MUTAKHARRIJIN', ?, ?, ?, ?,
          ?, ?, ?
        )`
      )
      .run(
        targetJenjangId,
        params.tahun,
        kelasId,
        orangId,
        newNis,
        src.nisn || '',
        src.nik || '',
        src.no_kk || '',
        src.nama,
        src.jenis_kelamin === 'P' ? 'P' : 'L',
        src.tempat_lahir || '',
        src.tanggal_lahir || '',
        src.agama || 'Islam',
        Number(src.anak_ke || 1),
        Number(src.jumlah_saudara || 1),
        src.alamat || '',
        src.rt_rw || '',
        src.dusun || '',
        src.desa || '',
        src.kecamatan || '',
        src.kabupaten || '',
        src.kode_pos || '',
        src.no_hp || '',
        src.nama_ayah || '',
        src.nik_ayah || '',
        src.pekerjaan_ayah || '',
        src.nama_ibu || '',
        src.nik_ibu || '',
        src.pekerjaan_ibu || '',
        src.nama_wali || '',
        src.no_hp_wali || '',
        src.kebutuhan_khusus || 'Tidak Ada',
        src.disabilitas || 'Tidak Ada',
        src.nomor_kip_pip || '',
        src.foto_path || '',
        src.scan_ktp_path || '',
        src.scan_kk_path || '',
        src.scan_akta_path || '',
        src.scan_ijazah_sd_path || '',
        src.scan_ijazah_smp_path || '',
        src.scan_ijazah_sma_path || ''
      );
    if (kelasId) touchedKelasIds.add(kelasId);
    return { id: Number(ins.lastInsertRowid), nis: newNis, created: true };
  };

  // 1. Upsert in PONPES as AKTIF + MUTAKHARRIJIN
  const ponpesRes = upsertUnitSantri(Number(ponpes.id), targetKamarId);
  const ponpesRow = db.prepare('SELECT kelas_id FROM siswa WHERE id = ?').get(ponpesRes.id) as { kelas_id: number | null };
  if (ponpesRow?.kelas_id && !targetKamarId) {
    const k = db
      .prepare('SELECT tingkat, nama_kelas FROM santri_kelas WHERE id = ?')
      .get(ponpesRow.kelas_id) as { tingkat: string; nama_kelas: string } | undefined;
    if (k) targetKamarLabel = formatServerRombelLabel(k.tingkat, k.nama_kelas, 'PONPES');
    targetKamarId = Number(ponpesRow.kelas_id);
  }

  // 2. Upsert in WST (MDT Wustha) placed into Alfiyah (top-tier Wustha)
  const wstRes = upsertUnitSantri(Number(wst.id), Number(targetWstKelas.id));

  const noteText =
    String(params.catatan || '').trim() ||
    `Lulus ${srcJenjang?.kode || 'sekolah'} & mengabdi sebagai Santri Mutakharrijīn + Madin Wustha (${targetWstKelas.nama_kelas})`;

  // 3. Update central orang_peran_unit with sub_peran = 'SANTRI_MUTAKHARRIJIN'
  for (const entry of [
    {
      jenjangId: Number(ponpes.id),
      siswaId: ponpesRes.id,
      nis: ponpesRes.nis,
      label: `Mutakharrijīn · ${targetKamarLabel}`,
    },
    {
      jenjangId: Number(wst.id),
      siswaId: wstRes.id,
      nis: wstRes.nis,
      label: `${targetWstKelas.nama_kelas} (Mutakharrijīn)`,
    },
  ]) {
    upsertCentralPersonForUnit(db, {
      existingOrangId: orangId,
      jenjangId: entry.jenjangId,
      peranKategori: 'SANTRI',
      nama: src.nama,
      nik: cleanNik,
      nisn: cleanNisn,
      jenisKelamin: src.jenis_kelamin === 'P' ? 'P' : 'L',
      tempatLahir: src.tempat_lahir || '',
      tanggalLahir: src.tanggal_lahir || '',
      noHp: src.no_hp || '',
      alamat: [src.alamat, src.desa, src.kecamatan, src.kabupaten].filter(Boolean).join(', '),
      fotoPath: src.foto_path || '',
      jabatanAtauKelas: entry.label,
      nomorIndukUnit: entry.nis,
      siswaId: entry.siswaId,
      tahunMulai: params.tahun,
      statusKeanggotaan: 'AKTIF',
    });
    db.prepare(
      `UPDATE orang_peran_unit SET sub_peran = 'SANTRI_MUTAKHARRIJIN', status_keanggotaan = 'AKTIF', updated_at = datetime('now', 'localtime')
       WHERE orang_id = ? AND jenjang_id = ? AND peran_kategori = 'SANTRI'`
    ).run(orangId, entry.jenjangId);
    syncSingleSiswaRiwayat(db, entry.siswaId, params.semester);
    db.prepare(
      `INSERT INTO siswa_log_mutasi (
         jenjang_id, siswa_id, orang_id, aksi, ke_tahun, ke_semester, ke_kelas_nama,
         tanggal_efektif, keterangan, actor_id, actor_nama
       ) VALUES (?, ?, ?, 'PENEMPATAN_ROMBEL', ?, ?, ?, date('now', 'localtime'), ?, ?, ?)`
    ).run(
      entry.jenjangId,
      entry.siswaId,
      orangId,
      params.tahun,
      params.semester,
      entry.label,
      noteText,
      params.actorId,
      params.actorName || ''
    );
  }

  for (const kid of touchedKelasIds) syncKelasStudentCounts(db, kid);

  logAudit(
    db,
    params.actorId,
    'DAFTARKAN_MUTAKHARRIJIN',
    'siswa',
    ponpesRes.id,
    `${src.nama} ditetapkan sebagai Santri Mutakharrijīn (${targetKamarLabel}) & Madin Wustha (${wstKelasLabel})`,
    Number(ponpes.id)
  );

  return {
    orang_id: orangId,
    ponpes_siswa_id: ponpesRes.id,
    ponpes_nis: ponpesRes.nis,
    ponpes_kamar_id: targetKamarId,
    ponpes_kamar_label: targetKamarLabel,
    wst_siswa_id: wstRes.id,
    wst_nis: wstRes.nis,
    wst_kelas_id: Number(targetWstKelas.id),
    wst_kelas_label: wstKelasLabel,
    alfiyah_kelas_created: alfiyahCreated,
  };
}
