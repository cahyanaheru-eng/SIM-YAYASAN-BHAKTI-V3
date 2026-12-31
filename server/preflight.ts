import type Database from 'better-sqlite3';
import { logAudit } from './db.ts';
import { getTahapInfo, isMadinUlaOrWustha, normalizeReportTahap, type ReportTahap } from './reportStage.ts';
import { evaluateTransaksiSpjRules } from './spjRules.ts';
import { isTahap1Closed, isTahap2PencairanRow } from './tahapLifecycle.ts';

export type PreFlightStatus = 'PASS' | 'WARN' | 'FAIL';
export type PreFlightScope = 'SPJ' | 'AKADEMIK';

export interface PreFlightCheckItem {
  id: string;
  scope: PreFlightScope;
  title: string;
  status: PreFlightStatus;
  summary: string;
  actionMenu: string;
  actionLabel: string;
  inlineFixType?: 'PROFIL' | 'SISWA_IDENTITAS';
  details?: string[];
}

export interface PreFlightMissingProfilField {
  key: 'nama_kepala' | 'nama_bendahara' | 'nama_bank' | 'nomor_rekening' | 'nomor_identitas' | 'alamat';
  label: string;
  currentValue: string;
  placeholder: string;
}

export interface PreFlightSiswaMissingItem {
  id: number;
  nama: string;
  nama_kelas: string;
  nis: string;
  nisn: string;
  nik: string;
}

export interface AdminChecklistStep {
  id: string;
  title: string;
  subtitle: string;
  done: boolean;
  progressText: string;
  actionMenu: string;
  actionLabel: string;
}

export interface PreFlightReport {
  jenjangId: number;
  jenjangKode: string;
  jenjangNama: string;
  tahun: number;
  semester: 'GANJIL' | 'GENAP';
  tahap: ReportTahap;
  tahapLabel: string;
  onlyTahap2: boolean;
  isMadinNoArkas: boolean;
  summary: {
    spjReady: boolean;
    spjPassCount: number;
    spjTotalCount: number;
    akademikReady: boolean;
    akademikPassCount: number;
    akademikTotalCount: number;
    totalPass: number;
    totalChecks: number;
  };
  checks: PreFlightCheckItem[];
  missingProfilFields: PreFlightMissingProfilField[];
  siswaMissingIdentity: PreFlightSiswaMissingItem[];
  workspace: {
    bendahara: {
      rencana: {
        paguTotal: number;
        alokasiCount: number;
        alokasiTotal: number;
        danaDiterima: number;
        ready: boolean;
      };
      belanja: {
        transaksiCount: number;
        totalRealisasi: number;
        honorCount: number;
        ready: boolean;
      };
      kelengkapan: {
        totalPendingCount: number;
        belumBukti: number;
        belumKwitansi: number;
        belumNota: number;
        pajakBelumSetorCount: number;
        pajakBelumSetorNominal: number;
        belumDisetujui: number;
        ready: boolean;
      };
      tutupBuku: {
        baKasCount: number;
        tahap1Closed: boolean;
        spjReady: boolean;
        ready: boolean;
      };
    };
    admin: {
      completionPercent: number;
      completedCount: number;
      totalSteps: number;
      steps: AdminChecklistStep[];
    };
  };
}

export function getPreFlightAndWorkspaceSummary(
  db: Database.Database,
  jenjangId: number,
  tahun: number,
  semesterInput: string = 'GANJIL',
  tahapInput?: string
): PreFlightReport {
  const semester: 'GANJIL' | 'GENAP' = String(semesterInput).toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';
  const onlyTahap2 = isTahap1Closed(db, jenjangId, tahun);
  const resolvedTahap = tahapInput ? normalizeReportTahap(tahapInput) : onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN';
  const stage = getTahapInfo(resolvedTahap, tahun);
  const isMadinNoArkas = isMadinUlaOrWustha(db, jenjangId);

  const jRow = db.prepare('SELECT id, kode, nama_singkat, nama FROM jenjang WHERE id = ?').get(jenjangId) as
    | { id: number; kode: string; nama_singkat: string; nama: string }
    | undefined;
  const jenjangKode = String(jRow?.kode || `J${jenjangId}`);
  const jenjangNama = String(jRow?.nama_singkat || jRow?.nama || jenjangKode);
  const isPkbm = jenjangKode === 'PKBM';
  const isSmk = jenjangKode === 'SMK';
  const kepalaLabel = isPkbm ? 'Nama Kepala PKBM' : isSmk ? 'Nama Kepala Sekolah' : 'Nama Kepala Madrasah';

  // 1. Profil Madrasah / Lembaga (synced alamat fallback from yayasan_profil)
  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const yp = db
    .prepare('SELECT alamat_lengkap, desa_kelurahan, kecamatan, kabupaten_kota, provinsi, kode_pos FROM yayasan_profil ORDER BY id ASC LIMIT 1')
    .get() as any;
  const syncedAlamat =
    (yp?.alamat_lengkap || '').trim() ||
    [yp?.desa_kelurahan, yp?.kecamatan, yp?.kabupaten_kota, yp?.provinsi, yp?.kode_pos].filter(Boolean).join(', ');
  const effectiveAlamat = String(profil.alamat || syncedAlamat || '').trim();

  const missingProfilFields: PreFlightMissingProfilField[] = [];
  if (!String(profil.nama_kepala || '').trim()) {
    missingProfilFields.push({
      key: 'nama_kepala',
      label: kepalaLabel,
      currentValue: '',
      placeholder: 'Contoh: H. Ahmad Fauzi, M.Pd.',
    });
  }
  if (!String(profil.nama_bendahara || '').trim()) {
    missingProfilFields.push({
      key: 'nama_bendahara',
      label: 'Nama Bendahara',
      currentValue: '',
      placeholder: 'Contoh: Siti Aminah, S.Pd.',
    });
  }
  if (!String(profil.nama_bank || '').trim()) {
    missingProfilFields.push({
      key: 'nama_bank',
      label: 'Nama Bank Rekening Lembaga',
      currentValue: '',
      placeholder: 'Contoh: Bank Jatim / BSI',
    });
  }
  if (!String(profil.nomor_rekening || '').trim()) {
    missingProfilFields.push({
      key: 'nomor_rekening',
      label: 'Nomor Rekening Bank',
      currentValue: '',
      placeholder: 'Contoh: 0123456789',
    });
  }
  if (!String(profil.nomor_identitas || '').trim()) {
    missingProfilFields.push({
      key: 'nomor_identitas',
      label: 'NPSN / NSM / Nomor Statistik Lembaga',
      currentValue: '',
      placeholder: 'Contoh: 311235040001',
    });
  }
  if (!effectiveAlamat) {
    missingProfilFields.push({
      key: 'alamat',
      label: 'Alamat Lengkap Lembaga',
      currentValue: '',
      placeholder: 'Jalan, Desa, Kecamatan, Kabupaten',
    });
  }

  // 2. Finance & SPJ metrics for stage
  const paguRow = db
    .prepare('SELECT COALESCE(SUM(pagu), 0) as total FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ?')
    .get(jenjangId, tahun) as { total: number };
  const paguTotal = Number(paguRow?.total || 0);

  const alokasiRow = db
    .prepare('SELECT COUNT(*) as c, COALESCE(SUM(jumlah_anggaran), 0) as total FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ?')
    .get(jenjangId, tahun) as { c: number; total: number };
  const alokasiCount = Number(alokasiRow?.c || 0);
  const alokasiTotal = Number(alokasiRow?.total || 0);

  const pencairanRows = db
    .prepare("SELECT status, tahap, tanggal_pencairan, jumlah FROM pencairan_dana WHERE jenjang_id = ? AND tahun = ? AND status = 'DITERIMA'")
    .all(jenjangId, tahun) as any[];
  const filteredPencairan =
    stage.tahap === 'TAHUNAN'
      ? pencairanRows
      : stage.tahap === 'TAHAP_2'
        ? pencairanRows.filter((p) => isTahap2PencairanRow(p, tahun))
        : pencairanRows.filter((p) => !isTahap2PencairanRow(p, tahun));
  const totalPencairanDana = filteredPencairan.reduce((s, p) => s + Number(p.jumlah || 0), 0);

  const allTrxs = db
    .prepare(
      `SELECT t.*,
              k.nama_kategori,
              COALESCE(NULLIF(TRIM(t.nama_kegiatan), ''), a.nama_kegiatan, '') as nama_kegiatan,
              (SELECT COUNT(*) FROM dokumen_pendukung dp WHERE dp.transaksi_id = t.id) as doc_count,
              (SELECT COUNT(*) FROM kwitansi kw WHERE kw.transaksi_id = t.id) as kwt_count,
              (SELECT COUNT(*) FROM nota nt WHERE nt.transaksi_id = t.id) as nota_count,
              COALESCE((SELECT COUNT(*) FROM pajak p WHERE p.transaksi_id = t.id AND p.status_pembayaran != 'SUDAH_SETOR'), 0) as pajak_belum_setor_count,
              COALESCE((SELECT SUM(p.jumlah_pajak) FROM pajak p WHERE p.transaksi_id = t.id AND p.status_pembayaran != 'SUDAH_SETOR'), 0) as pajak_belum_setor_nominal
       FROM transaksi t
       LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
       LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
       WHERE t.jenjang_id = ? AND t.tahun = ? AND t.status != 'DIBATALKAN'
       ORDER BY t.tanggal ASC, t.id ASC`
    )
    .all(jenjangId, tahun) as any[];

  const stageTrxs = stage.tahap === 'TAHUNAN' ? allTrxs : allTrxs.filter((t) => stage.matchesDate(t.tanggal));
  const stagePengeluaran = stageTrxs.filter((t) => t.jenis_transaksi === 'PENGELUARAN');
  const stagePenerimaanLain = stageTrxs
    .filter((t) => t.jenis_transaksi === 'PENERIMAAN')
    .reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);

  const totalRealisasi = stagePengeluaran.reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
  const honorCount = stagePengeluaran.filter((t) => /honor/i.test(`${t.nama_kegiatan} ${t.uraian}`)).length;

  const trxBelumBukti = stageTrxs.filter((t) => Number(t.doc_count || 0) === 0 || t.status_bukti === 'BELUM_LENGKAP');
  const trxBelumKwitansi = stagePengeluaran.filter((t) => Number(t.kwt_count || 0) === 0);
  const trxBelumNota = stagePengeluaran.filter((t) => Number(t.nota_count || 0) === 0);
  const trxPajakBelumSetor = stagePengeluaran.filter((t) => Number(t.pajak_belum_setor_count || 0) > 0);
  const pajakBelumSetorNominal = trxPajakBelumSetor.reduce((s, t) => s + Number(t.pajak_belum_setor_nominal || 0), 0);
  const trxBelumDisetujui = stageTrxs.filter((t) => t.status_persetujuan !== 'DISETUJUI');

  const konsumsiTrxs: any[] = [];
  const konsumsiIncomplete: Array<{ trx: any; reasons: string[] }> = [];
  const honorTrxs: any[] = [];
  const honorIncomplete: Array<{ trx: any; reasons: string[] }> = [];

  for (const t of stagePengeluaran) {
    const evalRes = evaluateTransaksiSpjRules(db, t);
    if (evalRes.konsumsi) {
      konsumsiTrxs.push(t);
      if (evalRes.rule1Issues.length > 0) {
        konsumsiIncomplete.push({ trx: t, reasons: evalRes.rule1Issues });
      }
    }
    if (evalRes.honor) {
      honorTrxs.push(t);
      if (evalRes.rule2Issues.length > 0) {
        honorIncomplete.push({ trx: t, reasons: evalRes.rule2Issues });
      }
    }
  }

  const trxWithIncompleteDocs = new Set<number>([
    ...trxBelumBukti.map((t) => Number(t.id)),
    ...trxBelumKwitansi.map((t) => Number(t.id)),
    ...trxBelumNota.map((t) => Number(t.id)),
    ...trxPajakBelumSetor.map((t) => Number(t.id)),
    ...trxBelumDisetujui.map((t) => Number(t.id)),
    ...konsumsiIncomplete.map((k) => Number(k.trx.id)),
    ...honorIncomplete.map((h) => Number(h.trx.id)),
  ]);

  const baKasRows = db
    .prepare('SELECT id, tanggal FROM berita_acara_kas WHERE jenjang_id = ?')
    .all(jenjangId) as Array<{ id: number; tanggal: string }>;
  const baKasInTahun = baKasRows.filter((b) => String(b.tanggal || '').startsWith(String(tahun)));
  const baKasCount = baKasInTahun.length;

  // 3. Academic, Master, & Rapor checks
  const siswaRows = db
    .prepare(
      `SELECT s.id, s.nama, s.nis, s.nisn, s.nik, s.kelas_id, COALESCE(k.nama_kelas, '') as nama_kelas
       FROM siswa s
       LEFT JOIN santri_kelas k ON k.id = s.kelas_id
       WHERE s.jenjang_id = ? AND s.tahun = ? AND s.status = 'AKTIF'
       ORDER BY s.nama ASC`
    )
    .all(jenjangId, tahun) as Array<{
      id: number;
      nama: string;
      nis: string;
      nisn: string;
      nik: string;
      kelas_id: number | null;
      nama_kelas: string;
    }>;

  const siswaAktifCount = siswaRows.length;
  const siswaTanpaNik = siswaRows.filter((s) => !String(s.nik || '').trim());
  const siswaTanpaNisn = siswaRows.filter((s) => !String(s.nisn || '').trim());
  const siswaTanpaKelas = siswaRows.filter((s) => !s.kelas_id);
  const siswaMissingIdentityMap = new Map<number, PreFlightSiswaMissingItem>();
  for (const s of [...siswaTanpaNik, ...siswaTanpaNisn]) {
    if (!siswaMissingIdentityMap.has(s.id)) {
      siswaMissingIdentityMap.set(s.id, {
        id: s.id,
        nama: s.nama,
        nama_kelas: s.nama_kelas || 'Belum masuk rombel',
        nis: s.nis || '',
        nisn: s.nisn || '',
        nik: s.nik || '',
      });
    }
  }
  const siswaMissingIdentity = Array.from(siswaMissingIdentityMap.values()).slice(0, 15);

  const ustadzRows = db
    .prepare(
      `SELECT u.id, u.nama, u.nik, u.nuptk,
              (SELECT COUNT(*) FROM sk_ustadz sk WHERE sk.ustadz_id = u.id AND sk.tahun = ?) as sk_count
       FROM ustadz u
       WHERE u.jenjang_id = ? AND u.tahun = ? AND u.aktif = 1
       ORDER BY u.nama ASC`
    )
    .all(tahun, jenjangId, tahun) as Array<{ id: number; nama: string; nik: string; nuptk: string; sk_count: number }>;
  const ustadzAktifCount = ustadzRows.length;
  const ustadzTanpaSk = ustadzRows.filter((u) => Number(u.sk_count || 0) === 0);
  const ustadzTanpaNik = ustadzRows.filter((u) => !String(u.nik || '').trim());

  const rombelRows = db
    .prepare('SELECT id, nama_kelas, wali_kelas FROM santri_kelas WHERE jenjang_id = ? AND tahun = ? AND COALESCE(aktif, 1) = 1')
    .all(jenjangId, tahun) as Array<{ id: number; nama_kelas: string; wali_kelas: string }>;
  const rombelCount = rombelRows.length;
  const rombelTanpaWali = rombelRows.filter((r) => !String(r.wali_kelas || '').trim());

  const mapelCount = Number(
    (
      db
        .prepare('SELECT COUNT(*) as c FROM mata_pelajaran WHERE jenjang_id = ? AND tahun = ? AND aktif = 1')
        .get(jenjangId, tahun) as { c: number }
    )?.c || 0
  );

  const siswaDenganNilai = Number(
    (
      db
        .prepare(
          `SELECT COUNT(DISTINCT ns.siswa_id) as c
           FROM nilai_siswa ns
           JOIN siswa s ON s.id = ns.siswa_id
           WHERE ns.jenjang_id = ? AND ns.tahun = ? AND ns.semester = ? AND ns.nilai_akhir IS NOT NULL AND s.status = 'AKTIF'`
        )
        .get(jenjangId, tahun, semester) as { c: number }
    )?.c || 0
  );

  const raporCatatanCount = Number(
    (
      db
        .prepare(
          `SELECT COUNT(DISTINCT rc.siswa_id) as c
           FROM rapor_catatan rc
           JOIN siswa s ON s.id = rc.siswa_id
           WHERE rc.jenjang_id = ? AND rc.tahun = ? AND rc.semester = ? AND s.status = 'AKTIF'`
        )
        .get(jenjangId, tahun, semester) as { c: number }
    )?.c || 0
  );

  // Build unified Pre-Flight Check items
  const spjChecks: PreFlightCheckItem[] = [
    {
      id: 'spj_profil',
      scope: 'SPJ',
      title: 'Pejabat Penandatangan & Rekening Lembaga',
      status: missingProfilFields.length === 0 ? 'PASS' : 'FAIL',
      summary:
        missingProfilFields.length === 0
          ? `Lengkap (${profil.nama_kepala} · ${profil.nama_bendahara} · ${profil.nama_bank || 'Bank'})`
          : `${missingProfilFields.length} kolom profil wajib masih kosong`,
      actionMenu: 'profil',
      actionLabel: 'Buka Profil Madrasah',
      inlineFixType: missingProfilFields.length > 0 ? 'PROFIL' : undefined,
      details: missingProfilFields.map((f) => `${f.label} belum diisi`),
    },
    {
      id: 'spj_transaksi_ada',
      scope: 'SPJ',
      title: `Ketersediaan Transaksi (${stage.label})`,
      status: stageTrxs.length > 0 ? 'PASS' : 'WARN',
      summary:
        stageTrxs.length > 0
          ? `${stageTrxs.length} transaksi tercatat (${stagePengeluaran.length} pengeluaran)`
          : `Belum ada transaksi tercatat pada ${stage.label}`,
      actionMenu: 'pengeluaran',
      actionLabel: 'Input Transaksi',
    },
    {
      id: 'spj_bukti_dokumen',
      scope: 'SPJ',
      title: 'Bukti Nota / Dokumen Asli Transaksi',
      status: stageTrxs.length === 0 ? 'WARN' : trxBelumBukti.length === 0 ? 'PASS' : 'FAIL',
      summary:
        trxBelumBukti.length === 0
          ? 'Semua transaksi sudah memiliki bukti dokumen pendukung'
          : `${trxBelumBukti.length} transaksi belum ada unggahan bukti/foto nota`,
      actionMenu: 'dokumen',
      actionLabel: 'Unggah Dokumen Bukti',
      details: trxBelumBukti.slice(0, 5).map((t) => `${t.nomor_transaksi} (${t.uraian})`),
    },
    {
      id: 'spj_kwitansi_nota',
      scope: 'SPJ',
      title: 'Kwitansi & Salinan Nota Pengeluaran',
      status:
        stagePengeluaran.length === 0
          ? 'WARN'
          : trxBelumKwitansi.length === 0 && trxBelumNota.length === 0
            ? 'PASS'
            : 'FAIL',
      summary:
        trxBelumKwitansi.length === 0 && trxBelumNota.length === 0
          ? 'Semua pengeluaran memiliki Kwitansi & Nota internal'
          : `${trxBelumKwitansi.length} tanpa kwitansi · ${trxBelumNota.length} tanpa nota`,
      actionMenu: trxBelumKwitansi.length > 0 ? 'kwitansi' : 'nota',
      actionLabel: trxBelumKwitansi.length > 0 ? 'Lengkapi Kwitansi' : 'Lengkapi Nota',
      details: [...trxBelumKwitansi, ...trxBelumNota]
        .slice(0, 5)
        .map((t) => `${t.nomor_transaksi} (${t.uraian})`),
    },
    {
      id: 'spj_pajak_setor',
      scope: 'SPJ',
      title: 'Setoran Pajak & Kode NTPN',
      status: trxPajakBelumSetor.length === 0 ? 'PASS' : 'FAIL',
      summary:
        trxPajakBelumSetor.length === 0
          ? 'Tidak ada pajak terutang yang belum disetor'
          : `${trxPajakBelumSetor.length} transaksi pajak belum disetor (Total Rp${pajakBelumSetorNominal.toLocaleString('id-ID')})`,
      actionMenu: 'perpajakan',
      actionLabel: 'Catat Setor Pajak',
      details: trxPajakBelumSetor
        .slice(0, 5)
        .map((t) => `${t.nomor_transaksi} — Rp${Number(t.pajak_belum_setor_nominal || 0).toLocaleString('id-ID')}`),
    },
    {
      id: 'spj_persetujuan',
      scope: 'SPJ',
      title: 'Persetujuan Kepala Madrasah / Pimpinan',
      status: stageTrxs.length === 0 ? 'WARN' : trxBelumDisetujui.length === 0 ? 'PASS' : 'WARN',
      summary:
        trxBelumDisetujui.length === 0
          ? 'Semua transaksi telah disetujui'
          : `${trxBelumDisetujui.length} transaksi masih berstatus menunggu/belum disetujui`,
      actionMenu: 'persetujuan',
      actionLabel: 'Tinjau Persetujuan',
      details: trxBelumDisetujui.slice(0, 5).map((t) => `${t.nomor_transaksi} (${t.status_persetujuan})`),
    },
    {
      id: 'spj_ba_kas',
      scope: 'SPJ',
      title: 'Berita Acara Pemeriksaan Kas (Opname)',
      status: baKasCount > 0 ? 'PASS' : 'WARN',
      summary:
        baKasCount > 0
          ? `${baKasCount} Berita Acara Kas tercatat pada TA ${tahun}`
          : `Belum ada Berita Acara Pemeriksaan Kas untuk TA ${tahun}`,
      actionMenu: 'berita_acara_kas',
      actionLabel: 'Buat BA Kas',
    },
    {
      id: 'spj_konsumsi_rapat',
      scope: 'SPJ',
      title: 'Bukti Konsumsi / Rapat (*1: Undangan, Notulen, Daftar Hadir, Foto)',
      status: konsumsiTrxs.length === 0 || konsumsiIncomplete.length === 0 ? 'PASS' : 'WARN',
      summary:
        konsumsiTrxs.length === 0
          ? 'Tidak ada transaksi konsumsi/rapat pada periode ini'
          : konsumsiIncomplete.length === 0
            ? `Semua ${konsumsiTrxs.length} transaksi konsumsi/rapat lengkap sesuai tanggal BKU`
            : `${konsumsiIncomplete.length}/${konsumsiTrxs.length} transaksi konsumsi belum lengkap berkas rapat/foto`,
      actionMenu: 'lampiran_kegiatan',
      actionLabel: 'Lengkapi Paket Rapat',
      details: konsumsiIncomplete.slice(0, 5).map((k) => `${k.trx.nomor_transaksi}: ${k.reasons[0]}`),
    },
    {
      id: 'spj_honor_transport',
      scope: 'SPJ',
      title: 'Bukti Honor / Transport (*2: Daftar Hadir, Tanda Terima, SK Ustadz)',
      status: honorTrxs.length === 0 || honorIncomplete.length === 0 ? 'PASS' : 'WARN',
      summary:
        honorTrxs.length === 0
          ? 'Tidak ada transaksi honor/transport pada periode ini'
          : honorIncomplete.length === 0
            ? `Semua ${honorTrxs.length} transaksi honor/transport valid & sesuai SK penerima`
            : `${honorIncomplete.length}/${honorTrxs.length} transaksi honor belum lengkap daftar hadir/SK`,
      actionMenu: 'lampiran_kegiatan',
      actionLabel: 'Periksa Honor & SK',
      details: honorIncomplete.slice(0, 5).map((h) => `${h.trx.nomor_transaksi}: ${h.reasons[0]}`),
    },
  ];

  const akademikChecks: PreFlightCheckItem[] = [
    {
      id: 'akad_identitas_siswa',
      scope: 'AKADEMIK',
      title: 'Kelengkapan NIK & NISN Siswa Aktif',
      status:
        siswaAktifCount === 0
          ? 'WARN'
          : siswaTanpaNik.length === 0 && siswaTanpaNisn.length === 0
            ? 'PASS'
            : 'FAIL',
      summary:
        siswaAktifCount === 0
          ? `Belum ada siswa aktif terdaftar di TA ${tahun}`
          : siswaTanpaNik.length === 0 && siswaTanpaNisn.length === 0
            ? `Semua ${siswaAktifCount} siswa aktif memiliki NIK & NISN lengkap`
            : `${siswaTanpaNik.length} siswa tanpa NIK · ${siswaTanpaNisn.length} siswa tanpa NISN`,
      actionMenu: 'santri',
      actionLabel: 'Kelola Data Siswa',
      inlineFixType: siswaMissingIdentity.length > 0 ? 'SISWA_IDENTITAS' : undefined,
      details: siswaMissingIdentity.slice(0, 5).map((s) => `${s.nama} (${s.nama_kelas})`),
    },
    {
      id: 'akad_rombel_mapel',
      scope: 'AKADEMIK',
      title: 'Kelas/Rombel, Wali Kelas & Mata Pelajaran',
      status:
        rombelCount > 0 && mapelCount > 0 && rombelTanpaWali.length === 0 && siswaTanpaKelas.length === 0
          ? 'PASS'
          : rombelCount === 0 || mapelCount === 0
            ? 'FAIL'
            : 'WARN',
      summary:
        rombelCount === 0 || mapelCount === 0
          ? `${rombelCount} rombel · ${mapelCount} mapel (minimal 1 rombel & mapel diperlukan)`
          : `${rombelCount} rombel (${rombelTanpaWali.length} tanpa wali) · ${mapelCount} mapel · ${siswaTanpaKelas.length} siswa tanpa rombel`,
      actionMenu: rombelCount === 0 ? 'akademik_rombel' : 'profil',
      actionLabel: 'Atur Rombel & Mapel',
    },
    {
      id: 'akad_ustadz_sk',
      scope: 'AKADEMIK',
      title: 'Data Guru/Ustadz & SK Pengangkatan',
      status:
        ustadzAktifCount === 0
          ? 'WARN'
          : ustadzTanpaSk.length === 0 && ustadzTanpaNik.length === 0
            ? 'PASS'
            : 'WARN',
      summary:
        ustadzAktifCount === 0
          ? `Belum ada guru/ustadz aktif di TA ${tahun}`
          : `${ustadzAktifCount} guru aktif · ${ustadzTanpaSk.length} belum ada SK · ${ustadzTanpaNik.length} NIK kosong`,
      actionMenu: 'sk_ustadz',
      actionLabel: 'Kelola SK Pengangkatan',
    },
    {
      id: 'akad_nilai_rapor',
      scope: 'AKADEMIK',
      title: `Input Nilai & Catatan Rapor (Smt ${semester === 'GENAP' ? 'Genap' : 'Ganjil'})`,
      status:
        siswaAktifCount === 0
          ? 'WARN'
          : siswaDenganNilai >= siswaAktifCount && raporCatatanCount >= siswaAktifCount
            ? 'PASS'
            : siswaDenganNilai > 0
              ? 'WARN'
              : 'FAIL',
      summary:
        siswaAktifCount === 0
          ? 'Belum ada siswa aktif untuk dinilai'
          : `${siswaDenganNilai}/${siswaAktifCount} siswa memiliki nilai · ${raporCatatanCount}/${siswaAktifCount} ada catatan rapor`,
      actionMenu: 'nilai_input',
      actionLabel: 'Input Nilai Mapel',
    },
  ];

  const allChecks = [...spjChecks, ...akademikChecks];
  const spjPassCount = spjChecks.filter((c) => c.status === 'PASS').length;
  const akademikPassCount = akademikChecks.filter((c) => c.status === 'PASS').length;
  const spjReady = spjChecks.every((c) => c.status !== 'FAIL') && stageTrxs.length > 0;
  const akademikReady = akademikChecks.every((c) => c.status !== 'FAIL') && siswaAktifCount > 0;

  // Admin 5-step readiness checklist
  const adminSteps: AdminChecklistStep[] = [
    {
      id: 'step_profil',
      title: 'Identitas Profil & Pejabat',
      subtitle: 'Kepala lembaga, bendahara, alamat, dan rekening bank aktif',
      done: missingProfilFields.length === 0,
      progressText: missingProfilFields.length === 0 ? 'Lengkap' : `${missingProfilFields.length} kolom kosong`,
      actionMenu: 'profil',
      actionLabel: 'Lengkapi Profil',
    },
    {
      id: 'step_sk',
      title: 'SK Pengangkatan Guru/Ustadz',
      subtitle: 'Penerbitan SK pengangkatan pendidik untuk tahun anggaran berjalan',
      done: ustadzAktifCount > 0 && ustadzTanpaSk.length === 0,
      progressText: `${Math.max(0, ustadzAktifCount - ustadzTanpaSk.length)}/${ustadzAktifCount} guru ber-SK`,
      actionMenu: 'sk_ustadz',
      actionLabel: 'Terbitkan SK',
    },
    {
      id: 'step_rombel_mapel',
      title: 'Rombel & Mata Pelajaran',
      subtitle: 'Kelas aktif beserta wali kelas dan daftar mata pelajaran kurikulum',
      done: rombelCount > 0 && mapelCount > 0,
      progressText: `${rombelCount} rombel · ${mapelCount} mapel`,
      actionMenu: 'akademik_rombel',
      actionLabel: 'Atur Rombel',
    },
    {
      id: 'step_guru_siswa',
      title: 'Data Induk Guru & Siswa',
      subtitle: 'Penempatan guru/ustadz dan kelengkapan NIK/NISN siswa aktif',
      done: siswaAktifCount > 0 && ustadzAktifCount > 0 && siswaTanpaNik.length === 0 && siswaTanpaNisn.length === 0,
      progressText: `${siswaAktifCount} siswa · ${ustadzAktifCount} guru`,
      actionMenu: 'input_cepat',
      actionLabel: 'Input Cepat',
    },
    {
      id: 'step_akademik_rapor',
      title: `Siap Akademik & Rapor (${semester === 'GENAP' ? 'Genap' : 'Ganjil'})`,
      subtitle: 'Pengisian nilai mata pelajaran dan catatan wali kelas siap cetak',
      done: siswaAktifCount > 0 && siswaDenganNilai >= siswaAktifCount,
      progressText: `${siswaDenganNilai}/${siswaAktifCount} siswa ternilai`,
      actionMenu: 'nilai_rapor',
      actionLabel: 'Cek & Cetak Rapor',
    },
  ];
  const completedAdminSteps = adminSteps.filter((s) => s.done).length;
  const adminPercent = Math.round((completedAdminSteps / adminSteps.length) * 100);

  return {
    jenjangId,
    jenjangKode,
    jenjangNama,
    tahun,
    semester,
    tahap: stage.tahap,
    tahapLabel: stage.label,
    onlyTahap2,
    isMadinNoArkas,
    summary: {
      spjReady,
      spjPassCount,
      spjTotalCount: spjChecks.length,
      akademikReady,
      akademikPassCount,
      akademikTotalCount: akademikChecks.length,
      totalPass: spjPassCount + akademikPassCount,
      totalChecks: allChecks.length,
    },
    checks: allChecks,
    missingProfilFields,
    siswaMissingIdentity,
    workspace: {
      bendahara: {
        rencana: {
          paguTotal,
          alokasiCount,
          alokasiTotal,
          danaDiterima: totalPencairanDana + stagePenerimaanLain,
          ready: paguTotal > 0 && (totalPencairanDana + stagePenerimaanLain) > 0,
        },
        belanja: {
          transaksiCount: stagePengeluaran.length,
          totalRealisasi,
          honorCount,
          ready: stagePengeluaran.length > 0,
        },
        kelengkapan: {
          totalPendingCount: trxWithIncompleteDocs.size,
          belumBukti: trxBelumBukti.length,
          belumKwitansi: trxBelumKwitansi.length,
          belumNota: trxBelumNota.length,
          pajakBelumSetorCount: trxPajakBelumSetor.length,
          pajakBelumSetorNominal,
          belumDisetujui: trxBelumDisetujui.length,
          ready: stageTrxs.length > 0 && trxWithIncompleteDocs.size === 0,
        },
        tutupBuku: {
          baKasCount,
          tahap1Closed: onlyTahap2,
          spjReady,
          ready: baKasCount > 0 && spjReady,
        },
      },
      admin: {
        completionPercent: adminPercent,
        completedCount: completedAdminSteps,
        totalSteps: adminSteps.length,
        steps: adminSteps,
      },
    },
  };
}

export function quickFixProfilFields(
  db: Database.Database,
  actorId: number,
  jenjangId: number,
  updates: Partial<Record<'nama_kepala' | 'nama_bendahara' | 'nama_bank' | 'nomor_rekening' | 'nomor_identitas' | 'alamat', string>>
): { ok: boolean; updatedFields: string[]; error?: string } {
  const allowedKeys = [
    'nama_kepala',
    'nama_bendahara',
    'nama_bank',
    'nomor_rekening',
    'nomor_identitas',
    'alamat',
  ] as const;

  const setClauses: string[] = [];
  const params: any[] = [];
  const updatedFields: string[] = [];

  for (const key of allowedKeys) {
    if (updates[key] !== undefined) {
      const val = String(updates[key] ?? '').trim();
      setClauses.push(`${key} = ?`);
      params.push(val);
      updatedFields.push(key);
    }
  }

  if (setClauses.length === 0) {
    return { ok: false, updatedFields: [], error: 'Tidak ada kolom profil yang diubah.' };
  }

  const existing = db.prepare('SELECT id FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as { id: number } | undefined;
  if (!existing) {
    const jRow = db.prepare('SELECT nama FROM jenjang WHERE id = ?').get(jenjangId) as { nama: string } | undefined;
    db.prepare('INSERT INTO profil_madrasah (jenjang_id, nama_madrasah) VALUES (?, ?)').run(
      jenjangId,
      jRow?.nama || 'Lembaga Pendidikan'
    );
  }

  params.push(jenjangId);
  db.prepare(`UPDATE profil_madrasah SET ${setClauses.join(', ')}, updated_at = datetime('now', 'localtime') WHERE jenjang_id = ?`).run(
    ...params
  );

  const actorExists = Boolean(db.prepare('SELECT 1 FROM pengguna WHERE id = ? LIMIT 1').get(actorId));
  logAudit(
    db,
    actorExists ? actorId : null,
    'QUICK_FIX_PROFIL',
    'profil_madrasah',
    jenjangId,
    `Melengkapi cepat kolom profil (${updatedFields.join(', ')}) dari Pre-Flight Check`,
    jenjangId
  );

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore lock
  }

  return { ok: true, updatedFields };
}

export function quickFixSiswaIdentitas(
  db: Database.Database,
  actorId: number,
  jenjangId: number,
  entries: Array<{ siswa_id: number; nik?: string; nisn?: string; nis?: string }>
): { ok: boolean; status?: number; updatedCount: number; error?: string } {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, status: 400, updatedCount: 0, error: 'Tidak ada data siswa yang dikirim.' };
  }

  const validSiswaRows = db
    .prepare('SELECT id FROM siswa WHERE jenjang_id = ?')
    .all(jenjangId) as Array<{ id: number }>;
  const validSet = new Set(validSiswaRows.map((r) => Number(r.id)));

  for (const e of entries) {
    const sid = Number(e.siswa_id);
    if (!Number.isInteger(sid) || sid <= 0 || !validSet.has(sid)) {
      return {
        ok: false,
        status: 403,
        updatedCount: 0,
        error: `Siswa ID ${e.siswa_id} bukan milik unit lembaga aktif.`,
      };
    }
  }

  const tx = db.transaction(() => {
    let count = 0;
    for (const e of entries) {
      const sid = Number(e.siswa_id);
      const clauses: string[] = [];
      const params: any[] = [];
      if (e.nik !== undefined) {
        clauses.push('nik = ?');
        params.push(String(e.nik).trim());
      }
      if (e.nisn !== undefined) {
        clauses.push('nisn = ?');
        params.push(String(e.nisn).trim());
      }
      if (e.nis !== undefined) {
        clauses.push('nis = ?');
        params.push(String(e.nis).trim());
      }
      if (clauses.length > 0) {
        params.push(sid, jenjangId);
        db.prepare(`UPDATE siswa SET ${clauses.join(', ')}, updated_at = datetime('now', 'localtime') WHERE id = ? AND jenjang_id = ?`).run(
          ...params
        );
        count++;
      }
    }
    return count;
  });

  const updatedCount = tx();
  const actorExists = Boolean(db.prepare('SELECT 1 FROM pengguna WHERE id = ? LIMIT 1').get(actorId));
  logAudit(
    db,
    actorExists ? actorId : null,
    'QUICK_FIX_SISWA_IDENTITAS',
    'siswa',
    null,
    `Melengkapi cepat NIK/NISN ${updatedCount} siswa dari Pre-Flight Check`,
    jenjangId
  );

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore lock
  }

  return { ok: true, updatedCount };
}
