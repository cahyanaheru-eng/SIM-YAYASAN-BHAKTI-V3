import type express from 'express';
import type Database from 'better-sqlite3';
import { getDb, getTahunFromReq, logAudit, syncKelasStudentCounts } from './db.ts';
import { requireAuth, requireRole, resolveAuthorizedJenjangId } from './auth.ts';
import { ensureSemestersForYear } from './akademik.ts';
import { isMadinUlaOrWustha } from './reportStage.ts';
import { ensureArkasDefaultsForJenjang } from './arkas2026.ts';
import { getOrInitRkbNphd, saveRkbNphd, syncRkbToAlokasiAndPagu } from './rkbNphd.ts';
import { ensureAllSkLembaga, getSkUstadzMassalStatus, issueSkMassal, type SkMassalOptions } from './skUstadz.ts';

export interface TahunAjaranWizardUnitPreview {
  jenjang_id: number;
  kode: string;
  nama: string;
  nama_singkat: string;
  is_madin: boolean;
  source: {
    rombel: number;
    mapel: number;
    iuran_jenis: number;
    pagu_count: number;
    pagu_total: number;
    alokasi_count: number;
    alokasi_total: number;
    rk_count: number;
    ustadz_total: number;
    ustadz_aktif: number;
    siswa_aktif: number;
  };
  target: {
    rombel: number;
    mapel: number;
    iuran_jenis: number;
    pagu_count: number;
    pagu_total: number;
    alokasi_count: number;
    alokasi_total: number;
    rk_count: number;
    ustadz_total: number;
    ustadz_without_sk: number;
    siswa_aktif: number;
  };
}

export interface TahunAjaranWizardPreview {
  from_tahun: number;
  to_tahun: number;
  target_exists: boolean;
  target_tahun_ajaran: string;
  target_semesters: Array<{ id: number; semester: string; nama_semester: string; status: string; is_aktif: number }>;
  units: TahunAjaranWizardUnitPreview[];
}

export interface TahunAjaranWizardOptions {
  copy_rombel?: boolean;
  copy_mapel?: boolean;
  copy_tarif_iuran?: boolean;
  copy_draft_anggaran?: boolean;
  copy_ustadz?: boolean;
  copy_siswa?: boolean;
  issue_sk_massal?: boolean;
}

export interface TahunAjaranWizardPayload {
  from_tahun: number;
  to_tahun: number;
  tahun_ajaran?: string;
  semester?: 'GANJIL' | 'GENAP';
  is_default?: boolean;
  keterangan?: string;
  scope?: 'ACTIVE_UNIT' | 'ALL_UNITS';
  jenjang_id?: number;
  options?: TahunAjaranWizardOptions;
  sk_options?: SkMassalOptions;
}

export interface TahunAjaranWizardUnitResult {
  jenjang_id: number;
  kode: string;
  nama_singkat: string;
  copied_rombel: number;
  copied_mapel: number;
  copied_iuran_jenis: number;
  copied_pagu: number;
  copied_alokasi: number;
  copied_rk_draft: number;
  copied_ustadz: number;
  copied_siswa: number;
  issued_sk_created: number;
  issued_sk_updated: number;
  issued_sk_lembaga: number;
}

function getTargetJenjangIds(
  db: Database.Database,
  jenjangId: number,
  scope: 'ACTIVE_UNIT' | 'ALL_UNITS',
  actorRole: string
): Array<{ id: number; kode: string; nama: string; nama_singkat: string }> {
  if (scope === 'ALL_UNITS' && actorRole === 'SUPER_ADMIN_YAYASAN') {
    return db
      .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE aktif = 1 ORDER BY id ASC')
      .all() as Array<{ id: number; kode: string; nama: string; nama_singkat: string }>;
  }
  const single = db
    .prepare('SELECT id, kode, nama, nama_singkat FROM jenjang WHERE id = ? LIMIT 1')
    .get(jenjangId) as { id: number; kode: string; nama: string; nama_singkat: string } | undefined;
  return single ? [single] : [];
}

export function getTahunAjaranWizardPreview(
  db: Database.Database,
  jenjangId: number,
  fromTahun: number,
  toTahun: number,
  scope: 'ACTIVE_UNIT' | 'ALL_UNITS' = 'ACTIVE_UNIT',
  actorRole = 'ADMIN'
): TahunAjaranWizardPreview {
  const unitsMeta = getTargetJenjangIds(db, jenjangId, scope, actorRole);
  const taRow = db
    .prepare('SELECT tahun, tahun_ajaran FROM tahun_anggaran WHERE tahun = ?')
    .get(toTahun) as { tahun: number; tahun_ajaran: string } | undefined;
  const semesters = db
    .prepare('SELECT id, semester, nama_semester, status, is_aktif FROM semester_akademik WHERE tahun = ? ORDER BY semester ASC')
    .all(toTahun) as Array<{ id: number; semester: string; nama_semester: string; status: string; is_aktif: number }>;

  const units: TahunAjaranWizardUnitPreview[] = unitsMeta.map((u) => {
    const isMadin = isMadinUlaOrWustha(db, u.id);
    const count = (sql: string, ...p: any[]) => Number((db.prepare(sql).get(...p) as { c?: number })?.c || 0);
    const sum = (sql: string, ...p: any[]) => Number((db.prepare(sql).get(...p) as { s?: number })?.s || 0);

    const srcRk = isMadin
      ? count('SELECT COUNT(*) as c FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun)
      : count('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun);
    const tgtRk = isMadin
      ? count('SELECT COUNT(*) as c FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun)
      : count('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun);

    const tgtMissingSk = count(
      `SELECT COUNT(*) as c
       FROM ustadz u
       LEFT JOIN sk_ustadz s ON s.ustadz_id = u.id
       WHERE u.jenjang_id = ? AND u.tahun = ? AND u.aktif = 1 AND s.id IS NULL`,
      u.id,
      toTahun
    );

    return {
      jenjang_id: u.id,
      kode: u.kode,
      nama: u.nama,
      nama_singkat: u.nama_singkat || u.kode,
      is_madin: isMadin,
      source: {
        rombel: count('SELECT COUNT(*) as c FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        mapel: count('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        iuran_jenis: count('SELECT COUNT(*) as c FROM iuran_jenis WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        pagu_count: count('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        pagu_total: sum('SELECT COALESCE(SUM(pagu), 0) as s FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        alokasi_count: count('SELECT COUNT(*) as c FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        alokasi_total: sum('SELECT COALESCE(SUM(jumlah_anggaran), 0) as s FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        rk_count: srcRk,
        ustadz_total: count('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = ? AND tahun = ?', u.id, fromTahun),
        ustadz_aktif: count('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = ? AND tahun = ? AND aktif = 1', u.id, fromTahun),
        siswa_aktif: count("SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF'", u.id, fromTahun),
      },
      target: {
        rombel: count('SELECT COUNT(*) as c FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        mapel: count('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        iuran_jenis: count('SELECT COUNT(*) as c FROM iuran_jenis WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        pagu_count: count('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        pagu_total: sum('SELECT COALESCE(SUM(pagu), 0) as s FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        alokasi_count: count('SELECT COUNT(*) as c FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        alokasi_total: sum('SELECT COALESCE(SUM(jumlah_anggaran), 0) as s FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        rk_count: tgtRk,
        ustadz_total: count('SELECT COUNT(*) as c FROM ustadz WHERE jenjang_id = ? AND tahun = ?', u.id, toTahun),
        ustadz_without_sk: tgtMissingSk,
        siswa_aktif: count("SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF'", u.id, toTahun),
      },
    };
  });

  return {
    from_tahun: fromTahun,
    to_tahun: toTahun,
    target_exists: Boolean(taRow),
    target_tahun_ajaran: taRow?.tahun_ajaran || `${toTahun}/${toTahun + 1}`,
    target_semesters: semesters,
    units,
  };
}

export function executeTahunAjaranWizard(
  db: Database.Database,
  actor: { id: number; role: string; jenjang_id: number | null },
  jenjangId: number,
  payload: TahunAjaranWizardPayload
): {
  tahun_anggaran: any;
  semester: string;
  results: TahunAjaranWizardUnitResult[];
} {
  const fromTahun = Number(payload.from_tahun);
  const toTahun = Number(payload.to_tahun);
  if (!Number.isInteger(fromTahun) || !Number.isInteger(toTahun) || toTahun < 2020 || toTahun > 2099 || fromTahun === toTahun) {
    throw new Error('Tahun sumber dan tahun tujuan harus valid (2020-2099) dan tidak boleh sama.');
  }

  const labelAjaran = String(payload.tahun_ajaran || `${toTahun}/${toTahun + 1}`).trim();
  const semesterChoice: 'GANJIL' | 'GENAP' = payload.semester === 'GENAP' ? 'GENAP' : 'GANJIL';
  const scope: 'ACTIVE_UNIT' | 'ALL_UNITS' =
    payload.scope === 'ALL_UNITS' && actor.role === 'SUPER_ADMIN_YAYASAN' ? 'ALL_UNITS' : 'ACTIVE_UNIT';
  const opts: Required<TahunAjaranWizardOptions> = {
    copy_rombel: payload.options?.copy_rombel !== false,
    copy_mapel: payload.options?.copy_mapel !== false,
    copy_tarif_iuran: payload.options?.copy_tarif_iuran !== false,
    copy_draft_anggaran: Boolean(payload.options?.copy_draft_anggaran),
    copy_ustadz: payload.options?.copy_ustadz !== false,
    copy_siswa: Boolean(payload.options?.copy_siswa),
    issue_sk_massal: Boolean(payload.options?.issue_sk_massal),
  };

  const unitsMeta = getTargetJenjangIds(db, jenjangId, scope, actor.role);
  if (unitsMeta.length === 0) {
    throw new Error('Lembaga tujuan tidak ditemukan.');
  }

  const results: TahunAjaranWizardUnitResult[] = [];

  db.transaction(() => {
    // 1. Ensure tahun_anggaran and semester_akademik
    const existingTa = db.prepare('SELECT * FROM tahun_anggaran WHERE tahun = ?').get(toTahun) as any;
    if (payload.is_default) {
      db.prepare('UPDATE tahun_anggaran SET is_default = 0').run();
    }
    if (!existingTa) {
      db.prepare(
        'INSERT INTO tahun_anggaran (tahun, tahun_ajaran, keterangan, status, is_default) VALUES (?, ?, ?, ?, ?)'
      ).run(
        toTahun,
        labelAjaran,
        String(payload.keterangan || `Tahun Ajaran ${labelAjaran}`).trim(),
        'AKTIF',
        payload.is_default ? 1 : 0
      );
    } else {
      db.prepare(
        `UPDATE tahun_anggaran
         SET tahun_ajaran = ?, status = 'AKTIF', is_default = CASE WHEN ? = 1 THEN 1 ELSE is_default END
         WHERE tahun = ?`
      ).run(labelAjaran, payload.is_default ? 1 : 0, toTahun);
    }

    ensureSemestersForYear(db, toTahun, labelAjaran);
    if (payload.is_default || semesterChoice === 'GENAP') {
      db.prepare('UPDATE semester_akademik SET is_aktif = 0 WHERE tahun = ?').run(toTahun);
      db.prepare("UPDATE semester_akademik SET is_aktif = 1, status = 'AKTIF' WHERE tahun = ? AND semester = ?").run(
        toTahun,
        semesterChoice
      );
    }

    for (const unit of unitsMeta) {
      const jId = unit.id;
      const isMadin = isMadinUlaOrWustha(db, jId);
      const unitRes: TahunAjaranWizardUnitResult = {
        jenjang_id: jId,
        kode: unit.kode,
        nama_singkat: unit.nama_singkat || unit.kode,
        copied_rombel: 0,
        copied_mapel: 0,
        copied_iuran_jenis: 0,
        copied_pagu: 0,
        copied_alokasi: 0,
        copied_rk_draft: 0,
        copied_ustadz: 0,
        copied_siswa: 0,
        issued_sk_created: 0,
        issued_sk_updated: 0,
        issued_sk_lembaga: 0,
      };

      // A. Guru / Ustadz (copied before rombel wali_kelas mapping so optional wali name stays clean)
      if (opts.copy_ustadz) {
        const srcUstadz = db.prepare('SELECT * FROM ustadz WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
        const existingUstadzNames = new Set(
          (db.prepare('SELECT LOWER(nama) as n FROM ustadz WHERE jenjang_id = ? AND tahun = ?').all(jId, toTahun) as Array<{ n: string }>).map(
            (r) => r.n
          )
        );
        const insU = db.prepare(
          `INSERT INTO ustadz (
            jenjang_id, tahun, nama, nik, nuptk, npk, nip, jenis_kelamin, tempat_lahir, tanggal_lahir, nama_ibu_kandung,
            alamat, rt_rw, desa, kecamatan, kabupaten, email, email_madrasah, password_awal, no_hp, status_kepegawaian, jenis_ptk,
            status_penugasan, status_sertifikasi,
            pendidikan_terakhir, jurusan, tahun_lulus, tmt_pengangkatan, tugas_tambahan, mapel_diampu,
            jabatan, status_npwp, npwp, honor_bulanan, no_rekening, nama_bank, aktif,
            foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path,
            scan_ijazah_sma_path, scan_ijazah_s1_path, scan_ijazah_s2_path, scan_npwp_path, scan_rekening_path
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const u of srcUstadz) {
          if (existingUstadzNames.has(String(u.nama || '').toLowerCase())) continue;
          insU.run(
            jId,
            toTahun,
            u.nama,
            u.nik || '',
            u.nuptk || '',
            u.npk || '',
            u.nip || '',
            u.jenis_kelamin || 'L',
            u.tempat_lahir || '',
            u.tanggal_lahir || '',
            u.nama_ibu_kandung || '',
            u.alamat || '',
            u.rt_rw || '',
            u.desa || '',
            u.kecamatan || '',
            u.kabupaten || '',
            u.email || '',
            u.email_madrasah || '',
            u.password_awal || '',
            u.no_hp || '',
            u.status_kepegawaian || 'Non PNS',
            u.jenis_ptk || 'Guru Mapel',
            u.status_penugasan || 'Satminkal',
            u.status_sertifikasi || 'Belum Sertifikasi',
            u.pendidikan_terakhir || 'S-1',
            u.jurusan || '',
            u.tahun_lulus || '',
            u.tmt_pengangkatan || '',
            u.tugas_tambahan || '',
            u.mapel_diampu || '',
            u.jabatan,
            u.status_npwp,
            u.npwp || '',
            u.honor_bulanan || 0,
            u.no_rekening || '',
            u.nama_bank || '',
            u.aktif ?? 1,
            u.foto_path || '',
            u.scan_ktp_path || '',
            u.scan_kk_path || '',
            u.scan_akta_path || '',
            u.scan_ijazah_sd_path || '',
            u.scan_ijazah_smp_path || '',
            u.scan_ijazah_sma_path || '',
            u.scan_ijazah_s1_path || '',
            u.scan_ijazah_s2_path || '',
            u.scan_npwp_path || '',
            u.scan_rekening_path || ''
          );
          existingUstadzNames.add(String(u.nama || '').toLowerCase());
          unitRes.copied_ustadz++;
        }
      }

      // B. Struktur Rombel / Kelas
      const oldToNewKelas = new Map<number, number>();
      const srcKelasAll = db.prepare('SELECT * FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
      const existingKelasRows = db
        .prepare('SELECT id, LOWER(nama_kelas) as n FROM santri_kelas WHERE jenjang_id = ? AND tahun = ?')
        .all(jId, toTahun) as Array<{ id: number; n: string }>;
      const existingKelasMap = new Map(existingKelasRows.map((r) => [r.n, r.id]));

      for (const s of srcKelasAll) {
        const key = String(s.nama_kelas || '').toLowerCase();
        const exId = existingKelasMap.get(key);
        if (exId) {
          oldToNewKelas.set(s.id, exId);
          continue;
        }
        if (opts.copy_rombel) {
          const insK = db
            .prepare(
              `INSERT INTO santri_kelas (
                jenjang_id, tahun, tingkat, nama_kelas, alias, jurusan, ruangan, kapasitas,
                tingkat_urutan, tingkat_akhir, kurikulum, wali_kelas, jumlah_putra, jumlah_putri, keterangan, aktif
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
            )
            .run(
              jId,
              toTahun,
              s.tingkat,
              s.nama_kelas,
              s.alias || '',
              s.jurusan || '',
              s.ruangan || '',
              Number(s.kapasitas ?? 36),
              Number(s.tingkat_urutan ?? 0),
              Number(s.tingkat_akhir ?? 0),
              s.kurikulum || 'Kurikulum Merdeka',
              s.wali_kelas || '',
              s.keterangan || '',
              s.aktif ?? 1
            );
          const newId = Number(insK.lastInsertRowid);
          oldToNewKelas.set(s.id, newId);
          existingKelasMap.set(key, newId);
          unitRes.copied_rombel++;
        }
      }

      // C. Mata Pelajaran
      if (opts.copy_mapel) {
        const srcMapel = db.prepare('SELECT * FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
        const existingMapelKeys = new Set(
          (
            db.prepare("SELECT LOWER(kurikulum || '::' || kode_mapel) as k FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ?").all(jId, toTahun) as Array<{
              k: string;
            }>
          ).map((r) => r.k)
        );
        const insM = db.prepare(
          `INSERT INTO mata_pelajaran (jenjang_id, tahun, kurikulum, kode_mapel, nama_mapel, kelompok, kkm, jam_per_minggu, guru_pengampu, aktif)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const m of srcMapel) {
          const key = `${String(m.kurikulum || '').toLowerCase()}::${String(m.kode_mapel || '').toLowerCase()}`;
          if (existingMapelKeys.has(key)) continue;
          insM.run(
            jId,
            toTahun,
            m.kurikulum,
            m.kode_mapel,
            m.nama_mapel,
            m.kelompok || 'Wajib',
            m.kkm ?? 75,
            m.jam_per_minggu ?? 2,
            m.guru_pengampu || '',
            m.aktif ?? 1
          );
          existingMapelKeys.add(key);
          unitRes.copied_mapel++;
        }
      }

      // D. Tarif & Jenis Iuran Non-BOS
      if (opts.copy_tarif_iuran) {
        const srcIuran = db.prepare('SELECT * FROM iuran_jenis WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
        const existingCodes = new Set(
          (
            db.prepare('SELECT UPPER(kode) as c FROM iuran_jenis WHERE jenjang_id = ? AND tahun = ?').all(jId, toTahun) as Array<{ c: string }>
          ).map((r) => r.c)
        );
        const insIuran = db.prepare(
          `INSERT INTO iuran_jenis (
            jenjang_id, tahun, kode, nama, kategori, nominal_default, tingkat_target, jatuh_tempo_hari, wajib, keterangan, aktif
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const ij of srcIuran) {
          const codeKey = String(ij.kode || '').trim().toUpperCase();
          if (!codeKey || existingCodes.has(codeKey)) continue;
          insIuran.run(
            jId,
            toTahun,
            String(ij.kode).trim(),
            String(ij.nama).trim(),
            ij.kategori || 'BULANAN',
            Number(ij.nominal_default || 0),
            ij.tingkat_target || '',
            Number(ij.jatuh_tempo_hari || 10),
            ij.wajib ?? 1,
            ij.keterangan || '',
            ij.aktif ?? 1
          );
          existingCodes.add(codeKey);
          unitRes.copied_iuran_jenis++;
        }
      }

      // E. Draf Anggaran (Pagu + Alokasi + RKB/ARKAS Draft)
      if (opts.copy_draft_anggaran) {
        const targetPaguCount = Number(
          (db.prepare('SELECT COUNT(*) as c FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?').get(jId, toTahun) as { c: number }).c
        );
        if (targetPaguCount === 0) {
          const srcPagu = db.prepare('SELECT * FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
          const insPagu = db.prepare(
            `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          );
          for (const p of srcPagu) {
            insPagu.run(
              jId,
              toTahun,
              p.sumber_dana,
              Number(p.pagu || 0),
              `${toTahun}-01-05`,
              p.nomor_sk || '',
              `Salinan Draf Pagu dari TA ${fromTahun}`
            );
            unitRes.copied_pagu++;
          }
        }

        const oldToNewAlokasi = new Map<number, number>();
        const srcAlok = db.prepare('SELECT * FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
        const existingAlokRows = db
          .prepare('SELECT id, kode_anggaran FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?')
          .all(jId, toTahun) as Array<{ id: number; kode_anggaran: string }>;
        const existingAlokByKode = new Map(existingAlokRows.map((a) => [String(a.kode_anggaran || '').trim(), a.id]));

        const insAlok = db.prepare(
          `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const a of srcAlok) {
          const kAng = String(a.kode_anggaran || '').trim();
          const exId = existingAlokByKode.get(kAng);
          if (exId) {
            oldToNewAlokasi.set(a.id, exId);
            continue;
          }
          const ins = insAlok.run(
            jId,
            toTahun,
            a.kategori_id,
            kAng,
            a.nama_kegiatan,
            a.uraian || '',
            Number(a.jumlah_anggaran || 0)
          );
          const newAlokId = Number(ins.lastInsertRowid);
          oldToNewAlokasi.set(a.id, newAlokId);
          existingAlokByKode.set(kAng, newAlokId);
          unitRes.copied_alokasi++;
        }

        if (isMadin) {
          const hasTargetRkb = db
            .prepare("SELECT id FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHUNAN' LIMIT 1")
            .get(jId, toTahun);
          const hasSourceRkb = db
            .prepare("SELECT id FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHUNAN' LIMIT 1")
            .get(jId, fromTahun);
          if (!hasTargetRkb && hasSourceRkb) {
            const srcRkb = getOrInitRkbNphd(db, jId, fromTahun, 'TAHUNAN');
            saveRkbNphd(db, jId, toTahun, 'TAHUNAN', {
              nomor_dinas: `900 / 7677 / 25.02 / ${toTahun}`,
              nomor_lembaga: srcRkb.nomor_lembaga.replace(String(fromTahun), String(toTahun)),
              tanggal_naskah: `20 Oktober ${toTahun}`,
              sumber_dana: srcRkb.sumber_dana,
              items: srcRkb.items.map((it) => ({
                no: it.no,
                kode_kategori: it.kode_kategori,
                uraian: it.uraian,
                jumlah: Number(it.jumlah || 0),
                keterangan: it.keterangan || '',
              })),
              ustadz_bulan: srcRkb.ustadz_bulan,
              ustadz_nominal: srcRkb.ustadz_nominal,
              ustadz_jumlah: srcRkb.ustadz_jumlah,
              ustadz_manual_text: srcRkb.ustadz_manual_text,
              pihak_kedua_jabatan: srcRkb.pihak_kedua_jabatan,
              pihak_kedua_lembaga: srcRkb.pihak_kedua_lembaga,
              pihak_kedua_nama: srcRkb.pihak_kedua_nama,
              pihak_kesatu_jabatan: srcRkb.pihak_kesatu_jabatan,
              pihak_kesatu_instansi: srcRkb.pihak_kesatu_instansi,
              pihak_kesatu_nama: srcRkb.pihak_kesatu_nama,
              pihak_kesatu_pangkat: srcRkb.pihak_kesatu_pangkat,
              pihak_kesatu_nip: srcRkb.pihak_kesatu_nip,
            });
            syncRkbToAlokasiAndPagu(db, jId, toTahun, 'TAHUNAN');
            unitRes.copied_rk_draft++;
          }
        } else {
          // Non-Madin ARKAS RKAS draft copy (never overrides Step 2 carryoverBlocked isolation!)
          ensureArkasDefaultsForJenjang(db, jId, toTahun);
          const tgtKkCount = Number(
            (db.prepare('SELECT COUNT(*) as c FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ?').get(jId, toTahun) as { c: number }).c
          );
          if (tgtKkCount === 0) {
            const srcRkts = db.prepare('SELECT * FROM arkas_rapor_rkt WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
            const oldToNewRkt = new Map<number, number>();
            const existingRkts = db
              .prepare('SELECT id, kode_indikator FROM arkas_rapor_rkt WHERE jenjang_id = ? AND tahun = ?')
              .all(jId, toTahun) as Array<{ id: number; kode_indikator: string }>;
            const rktByKode = new Map(existingRkts.map((r) => [String(r.kode_indikator || '').trim(), r.id]));
            for (const r of srcRkts) {
              const exRktId = rktByKode.get(String(r.kode_indikator || '').trim());
              if (exRktId) {
                oldToNewRkt.set(r.id, exRktId);
              } else {
                const insR = db
                  .prepare(
                    `INSERT INTO arkas_rapor_rkt (
                      jenjang_id, tahun, kode_indikator, dimensi_rapor, akar_masalah, rekomendasi_pbd,
                      program_rkt, kegiatan_rkt, prioritas, status_sinkron
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                  )
                  .run(
                    jId,
                    toTahun,
                    r.kode_indikator,
                    r.dimensi_rapor,
                    r.akar_masalah || '',
                    r.rekomendasi_pbd || '',
                    r.program_rkt,
                    r.kegiatan_rkt,
                    r.prioritas || 'TINGGI',
                    'TERSINKRON'
                  );
                const newRId = Number(insR.lastInsertRowid);
                oldToNewRkt.set(r.id, newRId);
                rktByKode.set(String(r.kode_indikator || '').trim(), newRId);
              }
            }

            const srcKks = db.prepare('SELECT * FROM arkas_kertas_kerja WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC').all(jId, fromTahun) as any[];
            const insKk = db.prepare(
              `INSERT INTO arkas_kertas_kerja (
                jenjang_id, tahun, rkt_id, kategori_id, alokasi_id, sumber_dana,
                kode_kegiatan_snp, nama_kegiatan, kode_rekening, nama_rekening, uraian_belanja,
                volume, satuan, harga_satuan, total_anggaran, is_honor, triwulan_1, triwulan_2, triwulan_3, triwulan_4, catatan
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const kk of srcKks) {
              const newRktId = kk.rkt_id ? (oldToNewRkt.get(kk.rkt_id) ?? null) : null;
              let newAlokId = kk.alokasi_id ? (oldToNewAlokasi.get(kk.alokasi_id) ?? null) : null;
              if (!newAlokId) {
                const genKode = `${unit.kode}-${String(kk.kode_kegiatan_snp || '00').trim()}-DRF-${kk.id}`;
                const existing = existingAlokByKode.get(genKode);
                if (existing) {
                  newAlokId = existing;
                } else {
                  const resAlok = insAlok.run(
                    jId,
                    toTahun,
                    kk.kategori_id,
                    genKode,
                    kk.nama_kegiatan,
                    kk.uraian_belanja || '',
                    Number(kk.total_anggaran || 0)
                  );
                  newAlokId = Number(resAlok.lastInsertRowid);
                  existingAlokByKode.set(genKode, newAlokId);
                  unitRes.copied_alokasi++;
                }
              }
              insKk.run(
                jId,
                toTahun,
                newRktId,
                kk.kategori_id,
                newAlokId,
                String(kk.sumber_dana || `BOSP Reguler ${toTahun}`).replace(String(fromTahun), String(toTahun)),
                kk.kode_kegiatan_snp,
                kk.nama_kegiatan,
                kk.kode_rekening,
                kk.nama_rekening || '',
                kk.uraian_belanja,
                Number(kk.volume || 1),
                kk.satuan || 'Unit',
                Number(kk.harga_satuan || 0),
                Number(kk.total_anggaran || 0),
                Number(kk.is_honor || 0),
                Number(kk.triwulan_1 || 0),
                Number(kk.triwulan_2 || 0),
                Number(kk.triwulan_3 || 0),
                Number(kk.triwulan_4 || 0),
                `Salinan Draf TA ${fromTahun} -> TA ${toTahun}`
              );
              unitRes.copied_rk_draft++;
            }
          }
        }
      }

      // F. Siswa Aktif (only when target has 0 or skipping duplicates by LOWER(nama))
      if (opts.copy_siswa) {
        const targetSiswaCount = Number(
          (db.prepare('SELECT COUNT(*) as c FROM siswa WHERE jenjang_id = ? AND tahun = ?').get(jId, toTahun) as { c: number }).c
        );
        if (targetSiswaCount === 0) {
          const srcSiswa = db
            .prepare("SELECT * FROM siswa WHERE jenjang_id = ? AND tahun = ? AND status = 'AKTIF' ORDER BY id ASC")
            .all(jId, fromTahun) as any[];
          const insSiswa = db.prepare(
            `INSERT INTO siswa (
              jenjang_id, tahun, kelas_id, nis, nisn, nik, no_kk, nama, jenis_kelamin, tempat_lahir, tanggal_lahir,
              agama, anak_ke, jumlah_saudara, alamat, rt_rw, dusun, desa, kecamatan, kabupaten, kode_pos, no_hp,
              nama_ayah, nik_ayah, pekerjaan_ayah, nama_ibu, nik_ibu, pekerjaan_ibu, nama_wali, no_hp_wali,
              kebutuhan_khusus, disabilitas, nomor_kip_pip, status,
              foto_path, scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const sw of srcSiswa) {
            const mappedKelasId = sw.kelas_id ? (oldToNewKelas.get(sw.kelas_id) ?? null) : null;
            insSiswa.run(
              jId,
              toTahun,
              mappedKelasId,
              sw.nis || '',
              sw.nisn || '',
              sw.nik || '',
              sw.no_kk || '',
              sw.nama,
              sw.jenis_kelamin || 'L',
              sw.tempat_lahir || '',
              sw.tanggal_lahir || '',
              sw.agama || 'Islam',
              sw.anak_ke ?? 1,
              sw.jumlah_saudara ?? 1,
              sw.alamat || '',
              sw.rt_rw || '',
              sw.dusun || '',
              sw.desa || '',
              sw.kecamatan || '',
              sw.kabupaten || '',
              sw.kode_pos || '',
              sw.no_hp || '',
              sw.nama_ayah || '',
              sw.nik_ayah || '',
              sw.pekerjaan_ayah || '',
              sw.nama_ibu || '',
              sw.nik_ibu || '',
              sw.pekerjaan_ibu || '',
              sw.nama_wali || '',
              sw.no_hp_wali || '',
              sw.kebutuhan_khusus || 'Tidak Ada',
              sw.disabilitas || 'Tidak Ada',
              sw.nomor_kip_pip || '',
              sw.status || 'AKTIF',
              sw.foto_path || '',
              sw.scan_ktp_path || '',
              sw.scan_kk_path || '',
              sw.scan_akta_path || '',
              sw.scan_ijazah_sd_path || '',
              sw.scan_ijazah_smp_path || '',
              sw.scan_ijazah_sma_path || ''
            );
            unitRes.copied_siswa++;
          }
        }
        for (const newKelasId of oldToNewKelas.values()) {
          syncKelasStudentCounts(db, newKelasId);
        }
      }

      // G. SK Massal (only if requested; otherwise let administrator issue SK later in Manajemen SK)
      if (opts.issue_sk_massal) {
        const skRes = issueSkMassal(db, jId, toTahun, {
          mode: 'MISSING_ONLY',
          ...(payload.sk_options || {}),
        });
        unitRes.issued_sk_created = skRes.created;
        unitRes.issued_sk_updated = skRes.updated;
        unitRes.issued_sk_lembaga = skRes.lembaga_created;
      } else {
        const lembagaRes = ensureAllSkLembaga(db, jId, toTahun);
        unitRes.issued_sk_lembaga = lembagaRes.created;
      }

      results.push(unitRes);
    }
  })();

  const taRow = db.prepare('SELECT * FROM tahun_anggaran WHERE tahun = ?').get(toTahun);
  logAudit(
    db,
    actor.id,
    'WIZARD_TAHUN_AJARAN_BARU',
    'tahun_anggaran',
    (taRow as any)?.id ?? null,
    `Wizard Tahun Ajaran ${fromTahun} -> ${toTahun} (${semesterChoice}, scope=${scope}) untuk ${results.length} unit`,
    scope === 'ALL_UNITS' ? actor.jenjang_id : jenjangId
  );

  return {
    tahun_anggaran: taRow,
    semester: semesterChoice,
    results,
  };
}

export function registerTahunAjaranWizardRoutes(app: express.Express) {
  app.get('/api/tahun-ajaran/wizard-preview', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS', 'BENDAHARA'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const currentTahun = getTahunFromReq(req);
    const fromTahun = Number(req.query.from_tahun || currentTahun);
    const toTahun = Number(req.query.to_tahun || currentTahun + 1);
    if (!Number.isInteger(fromTahun) || !Number.isInteger(toTahun) || fromTahun < 2020 || toTahun < 2020 || toTahun > 2099) {
      return res.status(400).json({ error: 'Parameter from_tahun dan to_tahun tidak valid.' });
    }
    const scope = String(req.query.scope || '').toUpperCase() === 'ALL_UNITS' ? 'ALL_UNITS' : 'ACTIVE_UNIT';
    res.json(getTahunAjaranWizardPreview(db, jenjangId, fromTahun, toTahun, scope, actor.role));
  });

  app.post('/api/tahun-ajaran/wizard-setup', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const b = req.body || {};
    if (b.scope === 'ALL_UNITS' && actor.role !== 'SUPER_ADMIN_YAYASAN') {
      return res.status(403).json({ error: 'Setup serentak seluruh lembaga hanya diizinkan untuk Super Admin Yayasan.' });
    }
    try {
      const outcome = executeTahunAjaranWizard(db, actor, jenjangId, b);
      res.json({ ok: true, ...outcome });
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menjalankan Wizard Tahun Ajaran Baru.' });
    }
  });
}
