import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GraduationCap,
  History,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchBlob, downloadAuthFile, uploadExcelFile, uploadFile, withJenjang } from '../lib/api';
import type { AuthUser, JenjangInfo, MenuKey } from '../types';
import { getUnitTerms, formatRombelLabel } from '../lib/unitTerms';

type InputCepatMode = 'guru' | 'siswa' | 'excel' | 'cari';
type PreviewStatusFilter = 'SEMUA' | 'BARU' | 'DIPERBARUI' | 'DILEWATI' | 'BERMASALAH';

interface InputCepatViewProps {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: 'GANJIL' | 'GENAP';
  jenjangList: JenjangInfo[];
  onSwitchJenjang?: (jenjangId: number) => void;
  onNavigate: (menu: MenuKey) => void;
  onChanged: () => void;
}

interface InitPayload {
  jenjangId: number;
  tahun: number;
  semester: 'GANJIL' | 'GENAP';
  jenjang: {
    id: number;
    kode: string;
    nama: string;
    nama_singkat: string;
    identitasLabel: 'NSM' | 'NPSN';
    cleanIdentitas: string;
    hasIdentitas: boolean;
    tahunDigits?: 2 | 4;
    useTwoDigitYear?: boolean;
  };
  nextNig: string;
  nextNis: string;
  kelasList: Array<{
    id: number;
    tingkat: string;
    nama_kelas: string;
    kurikulum: string;
    wali_kelas: string;
    kapasitas: number;
    tingkat_akhir: number;
  }>;
  accessibleJenjangs: Array<{ id: number; kode: string; nama: string; nama_singkat: string }>;
  recentUstadz: Array<{
    id: number;
    orang_id: number | null;
    nomor_induk_guru: string;
    nama: string;
    nik: string;
    nuptk: string;
    jabatan: string;
    mapel_diampu: string;
    status_kepegawaian: string;
    honor_bulanan: number;
    no_rekening: string;
    nama_bank: string;
    no_hp: string;
    aktif: number;
    tmt_pengangkatan: string;
    jumlah_lembaga: number;
  }>;
  recentSiswa: Array<{
    id: number;
    orang_id: number | null;
    nis: string;
    nisn: string;
    nik: string;
    nama: string;
    jenis_kelamin: string;
    kelas_id: number | null;
    nama_kelas?: string;
    tingkat_kelas?: string;
    status: string;
    no_hp: string;
    nama_ayah: string;
    nama_ibu: string;
    lembaga_lain?: string | null;
  }>;
}

interface SearchPersonItem {
  id: number;
  kode_yayasan: string;
  nik: string;
  nisn: string;
  nuptk: string;
  nama_lengkap: string;
  jenis_kelamin: 'L' | 'P';
  tempat_lahir: string;
  tanggal_lahir: string;
  no_hp: string;
  email: string;
  alamat: string;
  status_aktif: number;
  alreadyInActiveUnitAsGuru: boolean;
  alreadyInActiveUnitAsSiswa: boolean;
  placements: Array<{
    jenjang_id: number;
    jenjang_kode: string;
    jenjang_nama: string;
    peran_kategori: string;
    jabatan_atau_kelas: string;
    nomor_induk_unit: string;
    status_keanggotaan: string;
    tahun_mulai: number;
  }>;
}

interface DuplicateCheckResult {
  validationErrors: string[];
  sameUnitDuplicate: { id: number; nama: string; nomor_induk_guru?: string; nis?: string; jabatan?: string; nama_kelas?: string } | null;
  centralMatch: (SearchPersonItem & { matchedBy: string }) | null;
  conflict: boolean;
  conflictReason: string | null;
}

interface ExcelPreviewResult {
  jenis: 'guru' | 'siswa';
  jenjangId: number;
  jenjangKode: string;
  jenjangNama: string;
  tahun: number;
  fileName: string;
  summary: {
    totalBaris: number;
    baru: number;
    diperbarui: number;
    dilewati: number;
    bermasalah: number;
  };
  rows: Array<{
    sheet: string;
    baris: number;
    status: 'BARU' | 'DIPERBARUI' | 'DILEWATI' | 'BERMASALAH';
    alasan: string;
    nama: string;
    identitas: string;
    detail: string;
  }>;
  errors: Array<{
    sheet: string;
    baris: number;
    nama: string;
    identitas: string;
    status: string;
    pesan: string;
  }>;
}

function formatRupiah(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export default function InputCepatView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  jenjangList,
  onSwitchJenjang,
  onNavigate,
  onChanged,
}: InputCepatViewProps) {
  const terms = getUnitTerms(activeJenjang?.kode);
  const [mode, setMode] = useState<InputCepatMode>('guru');
  const [loading, setLoading] = useState(true);
  const [initData, setInitData] = useState<InitPayload | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // ==================== GURU FORM STATE ====================
  const [guruLinkedOrangId, setGuruLinkedOrangId] = useState<number | null>(null);
  const [guruLinkedLabel, setGuruLinkedLabel] = useState<string>('');
  const [guruForm, setGuruForm] = useState({
    nama: '',
    nik: '',
    nuptk: '',
    nip: '',
    jenis_kelamin: 'L',
    tempat_lahir: '',
    tanggal_lahir: '',
    no_hp: '',
    email: '',
    alamat: '',
    nomor_induk_guru: 'AUTO',
    jabatan: terms.jabatanPendidikDefault,
    mapel_diampu: '',
    tugas_tambahan: '',
    aktif: 1,
    pendidikan_terakhir: 'S-1',
    jurusan: '',
    tahun_lulus: '',
    status_kepegawaian: 'GTY / Honor Yayasan',
    jenis_ptk: terms.isPkbm ? 'Tutor Kesetaraan' : 'Guru Mapel',
    status_penugasan: 'Satminkal',
    tmt_pengangkatan: '',
    honor_bulanan: 0,
    nama_bank: '',
    no_rekening: '',
    status_npwp: 'NON_NPWP' as 'NPWP' | 'NON_NPWP',
    npwp: '',
    scan_ktp_path: '',
    scan_kk_path: '',
    scan_ijazah_s1_path: '',
    scan_rekening_path: '',
  });
  const [guruDupCheck, setGuruDupCheck] = useState<DuplicateCheckResult | null>(null);
  const [guruSubmitting, setGuruSubmitting] = useState(false);
  const [guruListSearch, setGuruListSearch] = useState('');
  const [guruStatusFilter, setGuruStatusFilter] = useState<'SEMUA' | 'AKTIF' | 'NONAKTIF'>('SEMUA');

  // Guru Riwayat Modal + Cross-Unit Assignment Modal
  const [riwayatModal, setRiwayatModal] = useState<{
    open: boolean;
    loading: boolean;
    ustadz: any;
    riwayat: any[];
    penempatan: any[];
  }>({ open: false, loading: false, ustadz: null, riwayat: [], penempatan: [] });
  const [lintasModal, setLintasModal] = useState<{
    open: boolean;
    guru: InitPayload['recentUstadz'][number] | null;
    targetJenjangId: number;
    jabatan: string;
    mapel_diampu: string;
    honor_bulanan: number;
    busy: boolean;
  }>({ open: false, guru: null, targetJenjangId: 0, jabatan: '', mapel_diampu: '', honor_bulanan: 0, busy: false });

  // ==================== SISWA FORM STATE ====================
  const [siswaLinkedOrangId, setSiswaLinkedOrangId] = useState<number | null>(null);
  const [siswaLinkedLabel, setSiswaLinkedLabel] = useState<string>('');
  const [siswaForm, setSiswaForm] = useState({
    nama: '',
    nik: '',
    nisn: '',
    no_kk: '',
    jenis_kelamin: 'L',
    tempat_lahir: '',
    tanggal_lahir: '',
    kelas_id: '',
    nis: 'AUTO',
    tahun_masuk: String(activeTahun),
    jenis_pendaftaran: 'BARU' as 'BARU' | 'PINDAHAN',
    asal_sekolah: '',
    status: 'AKTIF' as 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF',
    kategori_santri: 'REGULER' as 'REGULER' | 'MUTAKHARRIJIN',
    nama_ayah: '',
    nama_ibu: '',
    nama_wali: '',
    no_hp_wali: '',
    no_hp: '',
    alamat: '',
    desa: '',
    kecamatan: '',
    kabupaten: '',
    scan_kk_path: '',
    scan_akta_path: '',
    scan_ijazah_sd_path: '',
  });
  const [siswaDupCheck, setSiswaDupCheck] = useState<DuplicateCheckResult | null>(null);
  const [siswaSubmitting, setSiswaSubmitting] = useState(false);
  const [previewNis, setPreviewNis] = useState<string>('');

  // ==================== CROSS-UNIT SYNC STATE ====================
  const [extraJenjangIds, setExtraJenjangIds] = useState<number[]>([]);
  const [linkTargets, setLinkTargets] = useState<
    Array<{
      id: number;
      kode: string;
      nama_singkat: string;
      peran_kategori: 'SANTRI' | 'SISWA';
      kelasList: Array<{ id: number; tingkat: string; nama_kelas: string }>;
    }>
  >([]);
  const [selectedLinkTargetIds, setSelectedLinkTargetIds] = useState<number[]>([]);
  const [targetKelasMap, setTargetKelasMap] = useState<Record<string, string>>({});
  const [excelAutoLink, setExcelAutoLink] = useState(true);

  // ==================== EXCEL IMPORT STATE ====================
  const [excelJenis, setExcelJenis] = useState<'guru' | 'siswa'>('siswa');
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [excelPreview, setExcelPreview] = useState<ExcelPreviewResult | null>(null);
  const [excelStatusFilter, setExcelStatusFilter] = useState<PreviewStatusFilter>('SEMUA');
  const [excelSkipErrors, setExcelSkipErrors] = useState(true);
  const [excelBusy, setExcelBusy] = useState(false);

  // ==================== CARI DATA LAMA STATE ====================
  const [cariQuery, setCariQuery] = useState('');
  const [cariFilter, setCariFilter] = useState<'SEMUA' | 'GURU' | 'SISWA_SANTRI' | 'PONPES'>('SEMUA');
  const [cariLoading, setCariLoading] = useState(false);
  const [cariResults, setCariResults] = useState<SearchPersonItem[]>([]);

  const [uploadingField, setUploadingField] = useState<string | null>(null);

  const canImportExcel = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'].includes(user.role);

  const loadInit = useCallback(async () => {
    setLoading(true);
    try {
      const [data, lt] = await Promise.all([
        apiFetch<InitPayload>(withJenjang('/api/input-cepat/init')),
        apiFetch<{
          targets: Array<{
            id: number;
            kode: string;
            nama_singkat: string;
            peran_kategori: 'SANTRI' | 'SISWA';
            kelasList: Array<{ id: number; tingkat: string; nama_kelas: string }>;
          }>;
        }>(withJenjang('/api/input-cepat/link-targets')).catch(() => ({ targets: [] })),
      ]);
      setInitData(data);
      const targets = lt.targets || [];
      setLinkTargets(targets);
      setSelectedLinkTargetIds(targets.map((t) => t.id));
      setTargetKelasMap({});
      setExtraJenjangIds([]);
      setSiswaForm((prev) => ({
        ...prev,
        tahun_masuk: prev.tahun_masuk || String(data.tahun),
        kelas_id: prev.kelas_id || (data.kelasList[0] ? String(data.kelasList[0].id) : ''),
      }));
    } catch (e: any) {
      setBanner({ type: 'error', text: e?.message || 'Gagal memuat data Input Cepat.' });
    } finally {
      setLoading(false);
    }
  }, [activeJenjang.id, activeTahun, activeSemester]);

  useEffect(() => {
    loadInit();
  }, [loadInit]);

  useEffect(() => {
    const yr = Number(String(siswaForm.tahun_masuk || '').replace(/\D/g, '').slice(0, 4));
    if (!Number.isInteger(yr) || yr < 1990 || yr > 2099) {
      setPreviewNis('');
      return;
    }
    let cancelled = false;
    apiFetch<{ nextNis: string }>(withJenjang(`/api/siswa/next-nis?tahunMasuk=${yr}`))
      .then((res) => {
        if (!cancelled) setPreviewNis(res.nextNis || '');
      })
      .catch(() => {
        if (!cancelled) setPreviewNis('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeJenjang.id, siswaForm.tahun_masuk]);

  // Live search for "Cari dan Gunakan Data Lama"
  const runSearchOrang = useCallback(async (qText: string, filterVal: string) => {
    setCariLoading(true);
    try {
      const qs = new URLSearchParams({ q: qText, filter: filterVal });
      const res = await apiFetch<{ items: SearchPersonItem[] }>(withJenjang(`/api/input-cepat/cari-orang?${qs.toString()}`));
      setCariResults(res.items || []);
    } catch {
      setCariResults([]);
    } finally {
      setCariLoading(false);
    }
  }, [activeJenjang.id]);

  useEffect(() => {
    if (mode !== 'cari') return;
    const t = setTimeout(() => {
      runSearchOrang(cariQuery, cariFilter);
    }, 220);
    return () => clearTimeout(t);
  }, [mode, cariQuery, cariFilter, runSearchOrang]);

  // Live duplicate check for Guru form
  useEffect(() => {
    const hasInput = guruForm.nama.trim().length >= 3 || guruForm.nik.trim().length >= 6 || guruForm.nuptk.trim().length >= 6;
    if (mode !== 'guru' || !hasInput) {
      setGuruDupCheck(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch<DuplicateCheckResult>(withJenjang('/api/input-cepat/cek-duplikat'), {
          method: 'POST',
          body: JSON.stringify({
            jenis: 'guru',
            existing_orang_id: guruLinkedOrangId,
            nama: guruForm.nama,
            nik: guruForm.nik,
            nuptk: guruForm.nuptk,
            tanggal_lahir: guruForm.tanggal_lahir,
          }),
        });
        setGuruDupCheck(res);
      } catch {
        // ignore background check error
      }
    }, 300);
    return () => clearTimeout(t);
  }, [mode, guruForm.nama, guruForm.nik, guruForm.nuptk, guruForm.tanggal_lahir, guruLinkedOrangId, activeJenjang.id, activeTahun]);

  // Live duplicate check for Siswa form
  useEffect(() => {
    const hasInput = siswaForm.nama.trim().length >= 3 || siswaForm.nik.trim().length >= 6 || siswaForm.nisn.trim().length >= 6;
    if (mode !== 'siswa' || !hasInput) {
      setSiswaDupCheck(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch<DuplicateCheckResult>(withJenjang('/api/input-cepat/cek-duplikat'), {
          method: 'POST',
          body: JSON.stringify({
            jenis: 'siswa',
            existing_orang_id: siswaLinkedOrangId,
            nama: siswaForm.nama,
            nik: siswaForm.nik,
            nisn: siswaForm.nisn,
            tanggal_lahir: siswaForm.tanggal_lahir,
          }),
        });
        setSiswaDupCheck(res);
      } catch {
        // ignore background check error
      }
    }, 300);
    return () => clearTimeout(t);
  }, [mode, siswaForm.nama, siswaForm.nik, siswaForm.nisn, siswaForm.tanggal_lahir, siswaLinkedOrangId, activeJenjang.id, activeTahun]);

  const handleUploadDoc = async (
    target: 'guru' | 'siswa',
    field: string,
    file: File | undefined
  ) => {
    if (!file) return;
    setUploadingField(`${target}_${field}`);
    try {
      const folder = target === 'guru' ? 'ustadz_doc' : 'siswa_doc';
      const uploaded = await uploadFile(file, folder);
      if (target === 'guru') {
        setGuruForm((p) => ({ ...p, [field]: uploaded.lokasi_file }));
      } else {
        setSiswaForm((p) => ({ ...p, [field]: uploaded.lokasi_file }));
      }
      setBanner({ type: 'success', text: `Dokumen "${uploaded.nama_file}" berhasil diunggah dan dilindungi.` });
    } catch (e: any) {
      setBanner({ type: 'error', text: e?.message || 'Gagal mengunggah dokumen pendukung.' });
    } finally {
      setUploadingField(null);
    }
  };

  const applyExistingPersonToGuru = (p: SearchPersonItem) => {
    setGuruLinkedOrangId(p.id);
    setGuruLinkedLabel(`${p.kode_yayasan} — ${p.nama_lengkap}`);
    setGuruForm((prev) => ({
      ...prev,
      nama: p.nama_lengkap || prev.nama,
      nik: p.nik || prev.nik,
      nuptk: p.nuptk || prev.nuptk,
      jenis_kelamin: p.jenis_kelamin === 'P' ? 'P' : 'L',
      tempat_lahir: p.tempat_lahir || prev.tempat_lahir,
      tanggal_lahir: p.tanggal_lahir || prev.tanggal_lahir,
      no_hp: p.no_hp || prev.no_hp,
      email: p.email || prev.email,
      alamat: p.alamat || prev.alamat,
    }));
    setMode('guru');
    setBanner({
      type: 'success',
      text: `Data Induk "${p.nama_lengkap}" (${p.kode_yayasan}) dimuat. Lengkapi penugasan lembaga lalu klik Simpan.`,
    });
  };

  const applyExistingPersonToSiswa = (p: SearchPersonItem) => {
    setSiswaLinkedOrangId(p.id);
    setSiswaLinkedLabel(`${p.kode_yayasan} — ${p.nama_lengkap}`);
    setSiswaForm((prev) => ({
      ...prev,
      nama: p.nama_lengkap || prev.nama,
      nik: p.nik || prev.nik,
      nisn: p.nisn || prev.nisn,
      jenis_kelamin: p.jenis_kelamin === 'P' ? 'P' : 'L',
      tempat_lahir: p.tempat_lahir || prev.tempat_lahir,
      tanggal_lahir: p.tanggal_lahir || prev.tanggal_lahir,
      no_hp: p.no_hp || prev.no_hp,
      alamat: p.alamat || prev.alamat,
    }));
    setMode('siswa');
    setBanner({
      type: 'success',
      text: `Profil "${p.nama_lengkap}" (${p.kode_yayasan}) terhubung tanpa duplikasi Data Induk. Pilih kelas lalu klik Simpan.`,
    });
  };

  const resetGuruForm = () => {
    setGuruLinkedOrangId(null);
    setGuruLinkedLabel('');
    setGuruDupCheck(null);
    setExtraJenjangIds([]);
    setGuruForm({
      nama: '',
      nik: '',
      nuptk: '',
      nip: '',
      jenis_kelamin: 'L',
      tempat_lahir: '',
      tanggal_lahir: '',
      no_hp: '',
      email: '',
      alamat: '',
      nomor_induk_guru: 'AUTO',
      jabatan: terms.jabatanPendidikDefault,
      mapel_diampu: '',
      tugas_tambahan: '',
      aktif: 1,
      pendidikan_terakhir: 'S-1',
      jurusan: '',
      tahun_lulus: '',
      status_kepegawaian: 'GTY / Honor Yayasan',
      jenis_ptk: terms.isPkbm ? 'Tutor Kesetaraan' : 'Guru Mapel',
      status_penugasan: 'Satminkal',
      tmt_pengangkatan: '',
      honor_bulanan: 0,
      nama_bank: '',
      no_rekening: '',
      status_npwp: 'NON_NPWP',
      npwp: '',
      scan_ktp_path: '',
      scan_kk_path: '',
      scan_ijazah_s1_path: '',
      scan_rekening_path: '',
    });
  };

  const handleSubmitGuru = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guruForm.nama.trim()) {
      setBanner({ type: 'error', text: `Nama lengkap ${terms.pendidik.toLowerCase()} wajib diisi.` });
      return;
    }
    setGuruSubmitting(true);
    setBanner(null);
    try {
      const res = await apiFetch<{
        id: number;
        nomor_induk_guru: string;
        orang_id: number;
        linkedAssignments?: Array<{ kode: string; nomor_induk_guru: string; action: string }>;
      }>(
        withJenjang('/api/input-cepat/guru'),
        {
          method: 'POST',
          body: JSON.stringify({
            ...guruForm,
            existing_orang_id: guruLinkedOrangId,
            extra_jenjang_ids: extraJenjangIds,
          }),
        }
      );
      const createdExtra = (res.linkedAssignments || []).filter((l) => l.action === 'CREATED');
      const extraText =
        createdExtra.length > 0
          ? ` + penugasan lintas unit (${createdExtra.map((l) => `${l.kode}: ${l.nomor_induk_guru}`).join(', ')})`
          : '';
      setBanner({
        type: 'success',
        text: `${terms.pendidik} "${guruForm.nama}" berhasil disimpan dengan Nomor Induk Guru ${res.nomor_induk_guru} dan SK otomatis${extraText}.`,
      });
      resetGuruForm();
      await loadInit();
      onChanged();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal menyimpan data guru.' });
    } finally {
      setGuruSubmitting(false);
    }
  };

  const resetSiswaForm = () => {
    setSiswaLinkedOrangId(null);
    setSiswaLinkedLabel('');
    setSiswaDupCheck(null);
    setSiswaForm((prev) => ({
      nama: '',
      nik: '',
      nisn: '',
      no_kk: '',
      jenis_kelamin: 'L',
      tempat_lahir: '',
      tanggal_lahir: '',
      kelas_id: prev.kelas_id,
      nis: 'AUTO',
      tahun_masuk: String(activeTahun),
      jenis_pendaftaran: 'BARU',
      asal_sekolah: '',
      status: 'AKTIF',
      kategori_santri: 'REGULER',
      nama_ayah: '',
      nama_ibu: '',
      nama_wali: '',
      no_hp_wali: '',
      no_hp: '',
      alamat: '',
      desa: '',
      kecamatan: '',
      kabupaten: '',
      scan_kk_path: '',
      scan_akta_path: '',
      scan_ijazah_sd_path: '',
    }));
  };

  const handleSubmitSiswa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siswaForm.nama.trim()) {
      setBanner({ type: 'error', text: 'Nama lengkap siswa/santri wajib diisi.' });
      return;
    }
    setSiswaSubmitting(true);
    setBanner(null);
    try {
      const parsedKelasMap: Record<string, number> = {};
      for (const [k, v] of Object.entries(targetKelasMap)) {
        if (v && Number(v) > 0) parsedKelasMap[k] = Number(v);
      }
      const res = await apiFetch<{
        id: number;
        nis: string;
        orang_id: number;
        linkedEnrollments?: Array<{ kode: string; nis: string; action: string }>;
        mutakharrijinOutcome?: { wst_kelas_label?: string; ponpes_kamar_label?: string } | null;
      }>(withJenjang('/api/input-cepat/siswa'), {
        method: 'POST',
        body: JSON.stringify({
          ...siswaForm,
          kelas_id: siswaForm.kelas_id ? Number(siswaForm.kelas_id) : null,
          tahun_masuk: Number(siswaForm.tahun_masuk || activeTahun),
          existing_orang_id: siswaLinkedOrangId,
          auto_link_jenjang_ids: selectedLinkTargetIds,
          target_kelas_map: parsedKelasMap,
        }),
      });
      const linkedItems = res.linkedEnrollments || [];
      const linkSummary =
        linkedItems.length > 0
          ? ` Otomatis terdaftar di: ${linkedItems.map((l) => `${l.kode} (NIS ${l.nis})`).join(', ')}.`
          : '';
      const mutSummary = res.mutakharrijinOutcome
        ? ` Tercatat sebagai Santri Mutakharrijīn & otomatis masuk MDT Wustha (${res.mutakharrijinOutcome.wst_kelas_label || 'Kelas Alfiyah'}).`
        : '';
      setBanner({
        type: 'success',
        text: `${terms.siswa} "${siswaForm.nama}" berhasil disimpan (NIS ${res.nis}) dan riwayat ${terms.isPonpes ? 'kamar' : 'kelas'} tercatat.${linkSummary}${mutSummary}`,
      });
      resetSiswaForm();
      await loadInit();
      onChanged();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal menyimpan data siswa/santri.' });
    } finally {
      setSiswaSubmitting(false);
    }
  };

  const handleToggleGuruStatus = async (guru: InitPayload['recentUstadz'][number]) => {
    const nextAktif = guru.aktif ? 0 : 1;
    try {
      await apiFetch(withJenjang(`/api/input-cepat/guru/${guru.id}/status`), {
        method: 'PATCH',
        body: JSON.stringify({
          aktif: nextAktif,
          catatan: nextAktif ? 'Diaktifkan melalui Input Cepat' : 'Dinonaktifkan melalui Input Cepat',
        }),
      });
      setBanner({
        type: 'success',
        text: `Status "${guru.nama}" diubah menjadi ${nextAktif ? 'Aktif' : 'Nonaktif'} dan tercatat di riwayat.`,
      });
      await loadInit();
      onChanged();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal memperbarui status guru.' });
    }
  };

  const handleOpenRiwayatGuru = async (guruId: number) => {
    setRiwayatModal({ open: true, loading: true, ustadz: null, riwayat: [], penempatan: [] });
    try {
      const data = await apiFetch<{ ustadz: any; riwayat: any[]; penempatanLintasLembaga: any[] }>(
        withJenjang(`/api/input-cepat/guru/${guruId}/riwayat`)
      );
      setRiwayatModal({
        open: true,
        loading: false,
        ustadz: data.ustadz,
        riwayat: data.riwayat || [],
        penempatan: data.penempatanLintasLembaga || [],
      });
    } catch (err: any) {
      setRiwayatModal({ open: false, loading: false, ustadz: null, riwayat: [], penempatan: [] });
      setBanner({ type: 'error', text: err?.message || 'Gagal memuat riwayat penugasan guru.' });
    }
  };

  const handleOpenLintasModal = (guru: InitPayload['recentUstadz'][number]) => {
    const choices = (initData?.accessibleJenjangs || jenjangList).filter((j) => j.id !== activeJenjang.id);
    setLintasModal({
      open: true,
      guru,
      targetJenjangId: choices[0]?.id || 0,
      jabatan: guru.jabatan || 'Guru Mapel',
      mapel_diampu: guru.mapel_diampu || '',
      honor_bulanan: Number(guru.honor_bulanan || 0),
      busy: false,
    });
  };

  const handleSubmitLintas = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lintasModal.guru || !lintasModal.targetJenjangId) return;
    setLintasModal((p) => ({ ...p, busy: true }));
    try {
      const res = await apiFetch<{ id: number; nomor_induk_guru: string }>(
        withJenjang(`/api/input-cepat/guru/${lintasModal.guru.id}/tugaskan-lintas`),
        {
          method: 'POST',
          body: JSON.stringify({
            target_jenjang_id: lintasModal.targetJenjangId,
            jabatan: lintasModal.jabatan,
            mapel_diampu: lintasModal.mapel_diampu,
            honor_bulanan: lintasModal.honor_bulanan,
            tahun: activeTahun,
          }),
        }
      );
      setBanner({
        type: 'success',
        text: `Berhasil menugaskan "${lintasModal.guru.nama}" ke lembaga baru (NIG ${res.nomor_induk_guru}) tanpa duplikasi profil induk.`,
      });
      setLintasModal({ open: false, guru: null, targetJenjangId: 0, jabatan: '', mapel_diampu: '', honor_bulanan: 0, busy: false });
      await loadInit();
      onChanged();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal menugaskan guru lintas lembaga.' });
      setLintasModal((p) => ({ ...p, busy: false }));
    }
  };

  const handleDownloadTemplate = async () => {
    const url =
      excelJenis === 'guru'
        ? withJenjang('/api/ustadz/excel-template')
        : withJenjang('/api/siswa/excel-template');
    const fname = `Template_${excelJenis === 'guru' ? 'Guru' : 'Siswa'}_${activeJenjang.kode}_${activeTahun}.xlsx`;
    try {
      await downloadAuthFile(url, fname);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal mengunduh template Excel.' });
    }
  };

  const handlePreviewExcel = async () => {
    if (!excelFile) {
      setBanner({ type: 'error', text: 'Pilih file Excel (.xlsx) terlebih dahulu.' });
      return;
    }
    setExcelBusy(true);
    setBanner(null);
    try {
      const url = withJenjang(`/api/input-cepat/excel/preview?jenis=${excelJenis}`);
      const preview = await uploadExcelFile<ExcelPreviewResult>(url, excelFile);
      setExcelPreview(preview);
      setExcelStatusFilter('SEMUA');
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal memvalidasi file Excel.' });
    } finally {
      setExcelBusy(false);
    }
  };

  const handleCommitExcel = async () => {
    if (!excelFile || !excelPreview) return;
    setExcelBusy(true);
    setBanner(null);
    try {
      const url = withJenjang(
        `/api/input-cepat/excel/commit?jenis=${excelJenis}&skipErrors=${excelSkipErrors ? '1' : '0'}&autoLink=${
          excelJenis === 'siswa' && excelAutoLink ? '1' : '0'
        }`
      );
      const res = await uploadExcelFile<{
        imported: number;
        updated: number;
        skipped: number;
        problemCount: number;
        autoLinkedCount?: number;
        createdClasses?: string[];
      }>(url, excelFile);
      const autoLinkNote =
        res.autoLinkedCount && res.autoLinkedCount > 0
          ? `, ${res.autoLinkedCount} otomatis didaftarkan lintas lembaga (Madin/Ponpes)`
          : '';
      setBanner({
        type: 'success',
        text: `Impor Excel selesai: ${res.imported} data baru disimpan, ${res.updated} diperbarui, ${res.skipped} dilewati${
          res.problemCount ? `, ${res.problemCount} bermasalah dilewati` : ''
        }${autoLinkNote}.`,
      });
      setExcelPreview(null);
      setExcelFile(null);
      await loadInit();
      onChanged();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal menyimpan data impor Excel.' });
    } finally {
      setExcelBusy(false);
    }
  };

  const handleDownloadErrorReport = async (format: 'xlsx' | 'csv') => {
    if (!excelPreview || excelPreview.errors.length === 0) return;
    try {
      const { blob, filename } = await apiFetchBlob('/api/input-cepat/excel/error-report', {
        method: 'POST',
        body: JSON.stringify({
          format,
          jenis: excelPreview.jenis,
          errors: excelPreview.errors,
        }),
      });
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename || `Laporan_Kesalahan_Impor_${excelPreview.jenis}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Gagal mengunduh laporan kesalahan.' });
    }
  };

  const filteredUstadz = useMemo(() => {
    const rows = initData?.recentUstadz || [];
    const q = guruListSearch.trim().toLowerCase();
    return rows.filter((r) => {
      if (guruStatusFilter === 'AKTIF' && !r.aktif) return false;
      if (guruStatusFilter === 'NONAKTIF' && r.aktif) return false;
      if (!q) return true;
      return [r.nama, r.nomor_induk_guru, r.nik, r.nuptk, r.jabatan, r.mapel_diampu].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
  }, [initData?.recentUstadz, guruListSearch, guruStatusFilter]);

  const filteredPreviewRows = useMemo(() => {
    if (!excelPreview) return [];
    if (excelStatusFilter === 'SEMUA') return excelPreview.rows;
    return excelPreview.rows.filter((r) => r.status === excelStatusFilter);
  }, [excelPreview, excelStatusFilter]);

  const otherJenjangOptions = useMemo(() => {
    const list = initData?.accessibleJenjangs || jenjangList;
    return list.filter((j) => j.id !== activeJenjang.id);
  }, [initData?.accessibleJenjangs, jenjangList, activeJenjang.id]);

  return (
    <div className="space-y-5">
      {/* Header & Lembaga Switcher (when multi-unit) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {terms.isPkbm ? 'Input Cepat Tutor & Siswa' : 'Input Cepat Guru & Siswa/Santri'}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Lembaga aktif:{' '}
            <span className="font-semibold text-[#3B449B]">{activeJenjang.nama_singkat || activeJenjang.nama}</span> · Tahun{' '}
            <span className="font-semibold tabular-nums">
              {activeTahun}/{activeTahun + 1}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user.role === 'SUPER_ADMIN_YAYASAN' && onSwitchJenjang && (
            <div className="flex items-center gap-2">
              <label htmlFor="ic-jenjang-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
                Lembaga:
              </label>
              <select
                id="ic-jenjang-select"
                value={activeJenjang.id}
                onChange={(e) => onSwitchJenjang(Number(e.target.value))}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 text-slate-800"
              >
                {jenjangList.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.nama_singkat} ({j.kode})
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            onClick={loadInit}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {/* 4 Operator Mode Choices */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" role="tablist" aria-label="Pilihan Input Cepat">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'guru'}
          onClick={() => setMode('guru')}
          className={`flex items-center gap-3 p-4 rounded-xl border text-left transition-colors ${
            mode === 'guru'
              ? 'bg-[#3B449B] text-white border-[#3B449B] shadow-sm'
              : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
          }`}
        >
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${mode === 'guru' ? 'bg-white/15' : 'bg-indigo-50 text-[#3B449B]'}`}>
            <UserPlus className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold whitespace-nowrap">
              {terms.isPkbm ? 'Tambah Tutor' : 'Tambah Guru'}
            </div>
            <div className={`text-[11px] leading-snug ${mode === 'guru' ? 'text-indigo-100' : 'text-slate-500'}`}>
              NIG otomatis & riwayat honor
            </div>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'siswa'}
          onClick={() => setMode('siswa')}
          className={`flex items-center gap-3 p-4 rounded-xl border text-left transition-colors ${
            mode === 'siswa'
              ? 'bg-[#3B449B] text-white border-[#3B449B] shadow-sm'
              : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
          }`}
        >
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${mode === 'siswa' ? 'bg-white/15' : 'bg-emerald-50 text-emerald-700'}`}>
            <GraduationCap className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold whitespace-nowrap">
              {terms.isPkbm ? 'Tambah Siswa' : 'Tambah Siswa/Santri'}
            </div>
            <div className={`text-[11px] leading-snug ${mode === 'siswa' ? 'text-indigo-100' : 'text-slate-500'}`}>
              NIS otomatis & kelas/mutasi
            </div>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'excel'}
          onClick={() => setMode('excel')}
          className={`flex items-center gap-3 p-4 rounded-xl border text-left transition-colors ${
            mode === 'excel'
              ? 'bg-[#3B449B] text-white border-[#3B449B] shadow-sm'
              : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
          }`}
        >
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${mode === 'excel' ? 'bg-white/15' : 'bg-amber-50 text-amber-700'}`}>
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold whitespace-nowrap">Impor Excel</div>
            <div className={`text-[11px] leading-snug ${mode === 'excel' ? 'text-indigo-100' : 'text-slate-500'}`}>
              Validasi & pratinjau Excel
            </div>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'cari'}
          onClick={() => setMode('cari')}
          className={`flex items-center gap-3 p-4 rounded-xl border text-left transition-colors ${
            mode === 'cari'
              ? 'bg-[#3B449B] text-white border-[#3B449B] shadow-sm'
              : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
          }`}
        >
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${mode === 'cari' ? 'bg-white/15' : 'bg-sky-50 text-sky-700'}`}>
            <Search className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold whitespace-nowrap">Cari & Gunakan Data Lama</div>
            <div className={`text-[11px] leading-snug ${mode === 'cari' ? 'text-indigo-100' : 'text-slate-500'}`}>
              Profil Data Induk Yayasan
            </div>
          </div>
        </button>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            aria-label="Tutup pemberitahuan"
            onClick={() => setBanner(null)}
            className="p-0.5 text-slate-500 hover:text-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== MODE 1: TAMBAH GURU ==================== */}
      {mode === 'guru' && (
        <div className="space-y-5">
          <form onSubmit={handleSubmitGuru} className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Formulir Tambah {terms.isPkbm ? 'Tutor' : 'Guru / Ustadz'}
                </h3>
                <p className="text-xs text-slate-500">Hanya Nama Lengkap & Jabatan yang wajib diisi. Dokumen bisa dilengkapi nanti.</p>
              </div>
              {guruLinkedOrangId && (
                <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-200 text-[#3B449B] px-3 py-1.5 rounded-lg text-xs font-semibold">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Terhubung Data Induk: {guruLinkedLabel}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setGuruLinkedOrangId(null);
                      setGuruLinkedLabel('');
                    }}
                    className="underline ml-1"
                  >
                    Lepas
                  </button>
                </div>
              )}
            </div>

            {/* Duplicate & Validation Warning */}
            {guruDupCheck &&
              (guruDupCheck.validationErrors.length > 0 ||
                guruDupCheck.sameUnitDuplicate ||
                guruDupCheck.conflict ||
                (guruDupCheck.centralMatch && !guruLinkedOrangId)) && (
                <div className="mx-5 mt-4 p-3.5 rounded-lg border bg-amber-50 border-amber-200 text-amber-950 text-xs space-y-1.5">
                  {guruDupCheck.validationErrors.map((msg, i) => (
                    <div key={i} className="flex items-center gap-2 text-red-700 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{msg}</span>
                    </div>
                  ))}
                  {guruDupCheck.conflictReason && (
                    <div className="flex items-center gap-2 text-red-700 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{guruDupCheck.conflictReason}</span>
                    </div>
                  )}
                  {guruDupCheck.sameUnitDuplicate && (
                    <div className="flex items-center gap-2 text-red-800 font-bold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>
                        Sudah terdaftar di lembaga ini: {guruDupCheck.sameUnitDuplicate.nama} (
                        {guruDupCheck.sameUnitDuplicate.nomor_induk_guru || 'NIG terdaftar'}). Hindari membuat data ganda.
                      </span>
                    </div>
                  )}
                  {guruDupCheck.centralMatch && !guruDupCheck.sameUnitDuplicate && !guruLinkedOrangId && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div>
                        <span className="font-bold">Terdeteksi di Data Induk Yayasan:</span>{' '}
                        {guruDupCheck.centralMatch.nama_lengkap} ({guruDupCheck.centralMatch.kode_yayasan}) — tercatat di{' '}
                        {guruDupCheck.centralMatch.placements.map((p) => p.jenjang_nama).join(', ') || 'Yayasan'}.
                      </div>
                      <button
                        type="button"
                        onClick={() => applyExistingPersonToGuru(guruDupCheck.centralMatch!)}
                        className="px-3 py-1.5 rounded-lg bg-[#3B449B] text-white font-semibold hover:bg-[#2E3680] whitespace-nowrap shrink-0"
                      >
                        Gunakan Profil Data Induk Ini
                      </button>
                    </div>
                  )}
                </div>
              )}

            <div className="p-5 space-y-6">
              {/* Section 1: Identitas Utama */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  1. Identitas Utama
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="md:col-span-2">
                    <label htmlFor="g-nama" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Lengkap & Gelar <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="g-nama"
                      type="text"
                      required
                      value={guruForm.nama}
                      onChange={(e) => setGuruForm((p) => ({ ...p, nama: e.target.value }))}
                      placeholder={terms.isPkbm ? 'Contoh: Ahmad Fauzan, S.Pd' : 'Contoh: Ust. Ahmad Fauzi, S.Pd.I'}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#3B449B]"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-jk" className="block text-xs font-semibold text-slate-700 mb-1">
                      Jenis Kelamin
                    </label>
                    <select
                      id="g-jk"
                      value={guruForm.jenis_kelamin}
                      onChange={(e) => setGuruForm((p) => ({ ...p, jenis_kelamin: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="L">Laki-laki</option>
                      <option value="P">Perempuan</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="g-nik" className="block text-xs font-semibold text-slate-700 mb-1">
                      NIK (16 Digit)
                    </label>
                    <input
                      id="g-nik"
                      type="text"
                      inputMode="numeric"
                      value={guruForm.nik}
                      onChange={(e) => setGuruForm((p) => ({ ...p, nik: e.target.value }))}
                      placeholder="3513xxxxxxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-nuptk" className="block text-xs font-semibold text-slate-700 mb-1">
                      NUPTK (16 Digit — Opsional)
                    </label>
                    <input
                      id="g-nuptk"
                      type="text"
                      inputMode="numeric"
                      value={guruForm.nuptk}
                      onChange={(e) => setGuruForm((p) => ({ ...p, nuptk: e.target.value }))}
                      placeholder="16 digit jika ada"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-hp" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor HP / WhatsApp
                    </label>
                    <input
                      id="g-hp"
                      type="text"
                      value={guruForm.no_hp}
                      onChange={(e) => setGuruForm((p) => ({ ...p, no_hp: e.target.value }))}
                      placeholder="08xxxxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-tmplahir" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tempat Lahir
                    </label>
                    <input
                      id="g-tmplahir"
                      type="text"
                      value={guruForm.tempat_lahir}
                      onChange={(e) => setGuruForm((p) => ({ ...p, tempat_lahir: e.target.value }))}
                      placeholder="Probolinggo"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-tgllahir" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Lahir
                    </label>
                    <input
                      id="g-tgllahir"
                      type="date"
                      value={guruForm.tanggal_lahir}
                      onChange={(e) => setGuruForm((p) => ({ ...p, tanggal_lahir: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-alamat" className="block text-xs font-semibold text-slate-700 mb-1">
                      Alamat Singkat
                    </label>
                    <input
                      id="g-alamat"
                      type="text"
                      value={guruForm.alamat}
                      onChange={(e) => setGuruForm((p) => ({ ...p, alamat: e.target.value }))}
                      placeholder="Dusun / Desa / Kecamatan"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 2: Penugasan Lembaga & Jabatan */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  2. Penugasan Lembaga & Jabatan
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="g-nig" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor Induk Guru (Otomatis)
                    </label>
                    <input
                      id="g-nig"
                      type="text"
                      value={guruForm.nomor_induk_guru === 'AUTO' ? initData?.nextNig || 'Otomatis' : guruForm.nomor_induk_guru}
                      onChange={(e) => setGuruForm((p) => ({ ...p, nomor_induk_guru: e.target.value || 'AUTO' }))}
                      className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg tabular-nums text-[#3B449B]"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-jabatan" className="block text-xs font-semibold text-slate-700 mb-1">
                      Jabatan / Tugas Utama <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="g-jabatan"
                      type="text"
                      required
                      value={guruForm.jabatan}
                      onChange={(e) => setGuruForm((p) => ({ ...p, jabatan: e.target.value }))}
                      placeholder={terms.isPkbm ? 'Tutor Kesetaraan / Wali Rombel' : 'Guru Mapel / Ustadz / Wali Kelas'}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-mapel" className="block text-xs font-semibold text-slate-700 mb-1">
                      Mata Pelajaran Diampu
                    </label>
                    <input
                      id="g-mapel"
                      type="text"
                      value={guruForm.mapel_diampu}
                      onChange={(e) => setGuruForm((p) => ({ ...p, mapel_diampu: e.target.value }))}
                      placeholder="Fiqih, Matematika, dsb"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-aktif" className="block text-xs font-semibold text-slate-700 mb-1">
                      Status Keaktifan
                    </label>
                    <select
                      id="g-aktif"
                      value={String(guruForm.aktif)}
                      onChange={(e) => setGuruForm((p) => ({ ...p, aktif: Number(e.target.value) }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="1">Aktif Mengajar</option>
                      <option value="0">Nonaktif</option>
                    </select>
                  </div>
                </div>
              </fieldset>

              {/* Section 3: Pendidikan & Kepegawaian */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  3. Pendidikan & Administrasi Kepegawaian
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="g-pend" className="block text-xs font-semibold text-slate-700 mb-1">
                      Pendidikan Terakhir
                    </label>
                    <select
                      id="g-pend"
                      value={guruForm.pendidikan_terakhir}
                      onChange={(e) => setGuruForm((p) => ({ ...p, pendidikan_terakhir: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="SMA / MA / Pesantren">SMA / MA / Pesantren</option>
                      <option value="D-3">D-3</option>
                      <option value="S-1">S-1</option>
                      <option value="S-2">S-2</option>
                      <option value="S-3">S-3</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="g-jurusan" className="block text-xs font-semibold text-slate-700 mb-1">
                      Jurusan / Prodi
                    </label>
                    <input
                      id="g-jurusan"
                      type="text"
                      value={guruForm.jurusan}
                      onChange={(e) => setGuruForm((p) => ({ ...p, jurusan: e.target.value }))}
                      placeholder="Pendidikan Agama Islam"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-peg" className="block text-xs font-semibold text-slate-700 mb-1">
                      Status Kepegawaian
                    </label>
                    <select
                      id="g-peg"
                      value={guruForm.status_kepegawaian}
                      onChange={(e) => setGuruForm((p) => ({ ...p, status_kepegawaian: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="GTY / Honor Yayasan">GTY / Honor Yayasan</option>
                      <option value="GTT / Honorer">GTT / Honorer</option>
                      <option value="PNS / ASN">PNS / ASN</option>
                      <option value="Pengabdian">Pengabdian</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="g-tmt" className="block text-xs font-semibold text-slate-700 mb-1">
                      TMT Mulai Tugas
                    </label>
                    <input
                      id="g-tmt"
                      type="date"
                      value={guruForm.tmt_pengangkatan}
                      onChange={(e) => setGuruForm((p) => ({ ...p, tmt_pengangkatan: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 4: Honorarium & Rekening */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  4. Honorarium & Rekening
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="g-honor" className="block text-xs font-semibold text-slate-700 mb-1">
                      Honor Bulanan (Rp)
                    </label>
                    <input
                      id="g-honor"
                      type="number"
                      min={0}
                      value={guruForm.honor_bulanan}
                      onChange={(e) => setGuruForm((p) => ({ ...p, honor_bulanan: Math.max(0, Number(e.target.value || 0)) }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-bank" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Bank
                    </label>
                    <input
                      id="g-bank"
                      type="text"
                      value={guruForm.nama_bank}
                      onChange={(e) => setGuruForm((p) => ({ ...p, nama_bank: e.target.value }))}
                      placeholder="Bank Jatim / BRI / BSI"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-rek" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor Rekening
                    </label>
                    <input
                      id="g-rek"
                      type="text"
                      value={guruForm.no_rekening}
                      onChange={(e) => setGuruForm((p) => ({ ...p, no_rekening: e.target.value }))}
                      placeholder="Nomor rekening penerima"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="g-npwp" className="block text-xs font-semibold text-slate-700 mb-1">
                      NPWP (Opsional)
                    </label>
                    <input
                      id="g-npwp"
                      type="text"
                      value={guruForm.npwp}
                      onChange={(e) =>
                        setGuruForm((p) => ({
                          ...p,
                          npwp: e.target.value,
                          status_npwp: e.target.value.trim() ? 'NPWP' : 'NON_NPWP',
                        }))
                      }
                      placeholder="Kosongkan jika Non-NPWP"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 5: Dokumen Pendukung (Opsional) */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full flex items-center justify-between">
                  <span>5. Dokumen Pendukung (Opsional — Dapat Dilengkapi Kemudian)</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { key: 'scan_ktp_path', label: 'Scan KTP' },
                    { key: 'scan_kk_path', label: 'Scan Kartu Keluarga' },
                    { key: 'scan_ijazah_s1_path', label: 'Scan Ijazah Terakhir' },
                    { key: 'scan_rekening_path', label: 'Scan Buku Rekening' },
                  ].map((doc) => {
                    const val = (guruForm as any)[doc.key] as string;
                    const busy = uploadingField === `guru_${doc.key}`;
                    return (
                      <div key={doc.key} className="border border-slate-200 rounded-lg p-3 bg-slate-50/60">
                        <div className="text-xs font-semibold text-slate-700 mb-1.5">{doc.label}</div>
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 rounded-md cursor-pointer hover:bg-slate-100">
                          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                          <span>{val ? 'Ganti File' : 'Pilih File'}</span>
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.pdf"
                            className="hidden"
                            onChange={(e) => handleUploadDoc('guru', doc.key, e.target.files?.[0])}
                          />
                        </label>
                        {val && <div className="text-[11px] text-emerald-700 font-medium mt-1.5 truncate">Berkas terunggah</div>}
                      </div>
                    );
                  })}
                </div>
              </fieldset>

              {/* Penugasan Lintas Lembaga Tambahan (Opsional) */}
              {jenjangList.filter(
                (j) =>
                  j.id !== activeJenjang.id &&
                  (user.role === 'SUPER_ADMIN_YAYASAN' ||
                    (Array.isArray(user.allowed_jenjang_ids) ? user.allowed_jenjang_ids : [user.jenjang_id]).includes(j.id))
              ).length > 0 && (
                <fieldset className="space-y-2.5 border border-indigo-200 bg-indigo-50/40 rounded-lg p-3.5">
                  <legend className="text-xs font-bold text-[#3B449B] px-1">
                    Penugasan Lintas Lembaga Tambahan (Opsional)
                  </legend>
                  <p className="text-[11px] text-slate-600">
                    Centang jika guru/ustadz ini juga mengajar di lembaga lain. Profil tetap 1 Data Induk, dengan Nomor Induk Guru &amp; SK terpisah di unit tambahan (honor dimulai Rp 0 agar tidak terjadi hitung ganda).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {jenjangList
                      .filter(
                        (j) =>
                          j.id !== activeJenjang.id &&
                          (user.role === 'SUPER_ADMIN_YAYASAN' ||
                            (Array.isArray(user.allowed_jenjang_ids) ? user.allowed_jenjang_ids : [user.jenjang_id]).includes(j.id))
                      )
                      .map((j) => {
                        const checked = extraJenjangIds.includes(j.id);
                        return (
                          <label
                            key={j.id}
                            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors ${
                              checked
                                ? 'bg-[#3B449B] text-white border-[#3B449B]'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={checked}
                              onChange={() =>
                                setExtraJenjangIds((prev) =>
                                  prev.includes(j.id) ? prev.filter((id) => id !== j.id) : [...prev, j.id]
                                )
                              }
                            />
                            <span>{j.nama_singkat}</span>
                          </label>
                        );
                      })}
                  </div>
                </fieldset>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Dokumen pribadi hanya dapat dibuka oleh operator resmi lembaga terkait.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetGuruForm}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Bersihkan Formulir
                </button>
                <button
                  type="submit"
                  disabled={guruSubmitting || Boolean(guruDupCheck?.sameUnitDuplicate)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2E3680] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {guruSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                  Simpan Guru Baru
                </button>
              </div>
            </div>
          </form>

          {/* Guru List & Cross-Unit / History / Status Controls */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Daftar Guru & Penugasan ({activeJenjang.nama_singkat})
                </h3>
                <p className="text-xs text-slate-500">
                  Kelola status aktif/nonaktif, cek riwayat penugasan & honor, atau tugaskan lintas lembaga.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={guruListSearch}
                  onChange={(e) => setGuruListSearch(e.target.value)}
                  placeholder="Cari nama, NIG, atau mapel..."
                  aria-label="Cari guru di daftar"
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
                />
                <select
                  aria-label="Filter status guru"
                  value={guruStatusFilter}
                  onChange={(e) => setGuruStatusFilter(e.target.value as any)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="SEMUA">Semua Status</option>
                  <option value="AKTIF">Aktif</option>
                  <option value="NONAKTIF">Nonaktif</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">NIG</th>
                    <th className="px-4 py-2.5 font-semibold">Nama {terms.isPkbm ? 'Tutor' : 'Guru / Ustadz'}</th>
                    <th className="px-4 py-2.5 font-semibold">Jabatan & Mapel</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Honor / Bln</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Aksi Cepat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUstadz.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        Belum ada data guru yang sesuai filter di lembaga ini.
                      </td>
                    </tr>
                  ) : (
                    filteredUstadz.map((g) => (
                      <tr key={g.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-semibold text-[#3B449B] tabular-nums whitespace-nowrap">
                          {g.nomor_induk_guru || '-'}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{g.nama}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {g.nik ? `NIK ${g.nik}` : 'Tanpa NIK'}
                            {g.jumlah_lembaga > 1 ? ` · Mengajar di ${g.jumlah_lembaga} lembaga` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="text-slate-800">{g.jabatan}</div>
                          {g.mapel_diampu && g.mapel_diampu.trim().toLowerCase() !== String(g.jabatan || '').trim().toLowerCase() && (
                            <div className="text-[11px] text-slate-500">{g.mapel_diampu}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-800 whitespace-nowrap">
                          {formatRupiah(g.honor_bulanan)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              g.aktif ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {g.aktif ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenRiwayatGuru(g.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-slate-300 rounded-md bg-white hover:bg-slate-100 text-slate-700"
                            >
                              <History className="w-3 h-3" />
                              Riwayat
                            </button>
                            {otherJenjangOptions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleOpenLintasModal(g)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-indigo-200 rounded-md bg-indigo-50 hover:bg-indigo-100 text-[#3B449B]"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                Tugaskan Lintas
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleGuruStatus(g)}
                              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border ${
                                g.aktif
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              }`}
                            >
                              {g.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODE 2: TAMBAH SISWA/SANTRI ==================== */}
      {mode === 'siswa' && (
        <div className="space-y-5">
          <form onSubmit={handleSubmitSiswa} className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Formulir Tambah {terms.isPkbm ? 'Siswa' : 'Siswa / Santri'}
                </h3>
                <p className="text-xs text-slate-500">
                  {terms.isPkbm
                    ? `NIS dibuat otomatis sesuai aturan ${activeJenjang.kode}. Siswa yang sudah terdaftar di Data Induk Yayasan bisa langsung dihubungkan tanpa profil ganda.`
                    : `NIS dibuat otomatis sesuai aturan ${activeJenjang.kode}. Santri Pondok bisa langsung dihubungkan tanpa profil ganda.`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {siswaLinkedOrangId && (
                  <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1.5 rounded-lg text-xs font-semibold">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Profil Data Induk: {siswaLinkedLabel}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSiswaLinkedOrangId(null);
                        setSiswaLinkedLabel('');
                      }}
                      className="underline ml-1"
                    >
                      Lepas
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('akademik_kenaikan')}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Kenaikan Kelas Massal
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('akademik_alumni')}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Mutasi & Riwayat Kelas
                </button>
              </div>
            </div>

            {siswaDupCheck &&
              (siswaDupCheck.validationErrors.length > 0 ||
                siswaDupCheck.sameUnitDuplicate ||
                siswaDupCheck.conflict ||
                (siswaDupCheck.centralMatch && !siswaLinkedOrangId)) && (
                <div className="mx-5 mt-4 p-3.5 rounded-lg border bg-amber-50 border-amber-200 text-amber-950 text-xs space-y-1.5">
                  {siswaDupCheck.validationErrors.map((msg, i) => (
                    <div key={i} className="flex items-center gap-2 text-red-700 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{msg}</span>
                    </div>
                  ))}
                  {siswaDupCheck.conflictReason && (
                    <div className="flex items-center gap-2 text-red-700 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{siswaDupCheck.conflictReason}</span>
                    </div>
                  )}
                  {siswaDupCheck.sameUnitDuplicate && (
                    <div className="flex items-center gap-2 text-red-800 font-bold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>
                        Siswa sudah terdaftar di lembaga ini: {siswaDupCheck.sameUnitDuplicate.nama} (NIS{' '}
                        {siswaDupCheck.sameUnitDuplicate.nis || '-'}).
                      </span>
                    </div>
                  )}
                  {siswaDupCheck.centralMatch && !siswaDupCheck.sameUnitDuplicate && !siswaLinkedOrangId && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div>
                        <span className="font-bold">Ditemukan di Data Induk Yayasan:</span>{' '}
                        {siswaDupCheck.centralMatch.nama_lengkap} ({siswaDupCheck.centralMatch.kode_yayasan}) — aktif di{' '}
                        {siswaDupCheck.centralMatch.placements.map((p) => `${p.jenjang_nama} (${p.peran_kategori})`).join(', ') || 'Yayasan'}.
                      </div>
                      <button
                        type="button"
                        onClick={() => applyExistingPersonToSiswa(siswaDupCheck.centralMatch!)}
                        className="px-3 py-1.5 rounded-lg bg-[#3B449B] text-white font-semibold hover:bg-[#2E3680] whitespace-nowrap shrink-0"
                      >
                        Hubungkan Profil Tanpa Duplikasi
                      </button>
                    </div>
                  )}
                </div>
              )}

            <div className="p-5 space-y-6">
              {/* Section 1: Identitas Siswa */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  1. Identitas Siswa / Santri
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="md:col-span-2">
                    <label htmlFor="s-nama" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Lengkap Siswa / Santri <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="s-nama"
                      type="text"
                      required
                      value={siswaForm.nama}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nama: e.target.value }))}
                      placeholder="Contoh: Muhammad Fahmi Muzaky"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#3B449B]"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-jk" className="block text-xs font-semibold text-slate-700 mb-1">
                      Jenis Kelamin
                    </label>
                    <select
                      id="s-jk"
                      value={siswaForm.jenis_kelamin}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, jenis_kelamin: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="L">Laki-laki (Putra)</option>
                      <option value="P">Perempuan (Putri)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="s-nik" className="block text-xs font-semibold text-slate-700 mb-1">
                      NIK Siswa (16 Digit — Opsional)
                    </label>
                    <input
                      id="s-nik"
                      type="text"
                      inputMode="numeric"
                      value={siswaForm.nik}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nik: e.target.value }))}
                      placeholder="3513xxxxxxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-nisn" className="block text-xs font-semibold text-slate-700 mb-1">
                      NISN (10 Digit — Opsional)
                    </label>
                    <input
                      id="s-nisn"
                      type="text"
                      inputMode="numeric"
                      value={siswaForm.nisn}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nisn: e.target.value }))}
                      placeholder="01xxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-kk" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor KK (Opsional)
                    </label>
                    <input
                      id="s-kk"
                      type="text"
                      inputMode="numeric"
                      value={siswaForm.no_kk}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, no_kk: e.target.value }))}
                      placeholder="Nomor Kartu Keluarga"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-tmplahir" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tempat Lahir
                    </label>
                    <input
                      id="s-tmplahir"
                      type="text"
                      value={siswaForm.tempat_lahir}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, tempat_lahir: e.target.value }))}
                      placeholder="Probolinggo"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-tgllahir" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Lahir
                    </label>
                    <input
                      id="s-tgllahir"
                      type="date"
                      value={siswaForm.tanggal_lahir}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, tanggal_lahir: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 2: Lembaga, Tahun Pelajaran & Kelas */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  2. Lembaga, Tahun Pelajaran & Kelas
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
                  <div>
                    <label htmlFor="s-tahun-masuk" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tahun Masuk (NIS)
                    </label>
                    <input
                      id="s-tahun-masuk"
                      type="number"
                      min={1990}
                      max={2099}
                      value={siswaForm.tahun_masuk}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, tahun_masuk: e.target.value }))}
                      className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-nis" className="block text-xs font-semibold text-slate-700 mb-1">
                      NIS Otomatis ({activeJenjang.kode})
                    </label>
                    <input
                      id="s-nis"
                      type="text"
                      value={siswaForm.nis === 'AUTO' ? previewNis || initData?.nextNis || 'Otomatis' : siswaForm.nis}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nis: e.target.value || 'AUTO' }))}
                      className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg tabular-nums text-[#3B449B]"
                    />
                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                      Format: {initData?.jenjang?.identitasLabel || 'NSM/NPSN'} +{' '}
                      {initData?.jenjang?.useTwoDigitYear
                        ? String(siswaForm.tahun_masuk || activeTahun).slice(-2)
                        : siswaForm.tahun_masuk || activeTahun}{' '}
                      + 0001
                      {initData?.jenjang?.useTwoDigitYear ? ' (termasuk pindahan)' : ''}
                    </p>
                  </div>
                  <div>
                    <label htmlFor="s-kelas" className="block text-xs font-semibold text-slate-700 mb-1">
                      {terms.isPonpes ? 'Pondok & Kamar' : 'Kelas / Rombel'}
                    </label>
                    <select
                      id="s-kelas"
                      value={siswaForm.kelas_id}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, kelas_id: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">{terms.isPonpes ? '-- Tanpa Kamar --' : '-- Tanpa Rombel --'}</option>
                      {(initData?.kelasList || []).map((k) => (
                        <option key={k.id} value={k.id}>
                          {formatRombelLabel(k.tingkat, k.nama_kelas, activeJenjang.kode)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {terms.isPonpes && (
                    <div>
                      <label htmlFor="s-kategori" className="block text-xs font-semibold text-slate-700 mb-1">
                        Kategori Santri
                      </label>
                      <select
                        id="s-kategori"
                        value={siswaForm.kategori_santri}
                        onChange={(e) =>
                          setSiswaForm((p) => ({
                            ...p,
                            kategori_santri: e.target.value as 'REGULER' | 'MUTAKHARRIJIN',
                          }))
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="REGULER">Santri Reguler</option>
                        <option value="MUTAKHARRIJIN">Santri Mutakharrijīn — Pengabdian &amp; Alfiyah Wustha</option>
                      </select>
                    </div>
                  )}
                  <div>
                    <label htmlFor="s-jenisdaftar" className="block text-xs font-semibold text-slate-700 mb-1">
                      Jenis Pendaftaran
                    </label>
                    <select
                      id="s-jenisdaftar"
                      value={siswaForm.jenis_pendaftaran}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, jenis_pendaftaran: e.target.value as any }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="BARU">Siswa / Santri Baru</option>
                      <option value="PINDAHAN">Mutasi / Pindahan Masuk</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="s-status" className="block text-xs font-semibold text-slate-700 mb-1">
                      Status {terms.siswa}
                    </label>
                    <select
                      id="s-status"
                      value={siswaForm.status}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, status: e.target.value as any }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="AKTIF">Aktif</option>
                      <option value="LULUS">Lulus</option>
                      <option value="PINDAH">Pindah / Mutasi Keluar</option>
                      <option value="NONAKTIF">Nonaktif</option>
                    </select>
                  </div>
                  {siswaForm.jenis_pendaftaran === 'PINDAHAN' && (
                    <div className="md:col-span-2">
                      <label htmlFor="s-asalsekolah" className="block text-xs font-semibold text-slate-700 mb-1">
                        Asal Sekolah / Pesantren Sebelumnya
                      </label>
                      <input
                        id="s-asalsekolah"
                        type="text"
                        value={siswaForm.asal_sekolah}
                        onChange={(e) => setSiswaForm((p) => ({ ...p, asal_sekolah: e.target.value }))}
                        placeholder="Nama sekolah/pondok asal"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  )}
                </div>
              </fieldset>

              {/* Section 3: Data Orang Tua / Wali */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  3. Data Orang Tua / Wali
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="s-ayah" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Ayah Kandung
                    </label>
                    <input
                      id="s-ayah"
                      type="text"
                      value={siswaForm.nama_ayah}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nama_ayah: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-ibu" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Ibu Kandung
                    </label>
                    <input
                      id="s-ibu"
                      type="text"
                      value={siswaForm.nama_ibu}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nama_ibu: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-wali" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Wali (Jika Ada)
                    </label>
                    <input
                      id="s-wali"
                      type="text"
                      value={siswaForm.nama_wali}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, nama_wali: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-hpwali" className="block text-xs font-semibold text-slate-700 mb-1">
                      No. HP Wali / Orang Tua
                    </label>
                    <input
                      id="s-hpwali"
                      type="text"
                      value={siswaForm.no_hp_wali}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, no_hp_wali: e.target.value }))}
                      placeholder="08xxxxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 4: Alamat & Kontak */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  4. Alamat & Kontak
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                  <div className="md:col-span-2">
                    <label htmlFor="s-alamat" className="block text-xs font-semibold text-slate-700 mb-1">
                      Alamat Lengkap (Dusun / Jalan / RT RW)
                    </label>
                    <input
                      id="s-alamat"
                      type="text"
                      value={siswaForm.alamat}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, alamat: e.target.value }))}
                      placeholder="Dsn. Krajan RT 02 RW 01"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-desa" className="block text-xs font-semibold text-slate-700 mb-1">
                      Desa / Kelurahan
                    </label>
                    <input
                      id="s-desa"
                      type="text"
                      value={siswaForm.desa}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, desa: e.target.value }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="s-hp" className="block text-xs font-semibold text-slate-700 mb-1">
                      No. HP Kontak Utama
                    </label>
                    <input
                      id="s-hp"
                      type="text"
                      value={siswaForm.no_hp}
                      onChange={(e) => setSiswaForm((p) => ({ ...p, no_hp: e.target.value }))}
                      placeholder="08xxxxxxxxxx"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 5: Dokumen Pendukung (Opsional) */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-1.5 w-full">
                  5. Dokumen Pendukung (Opsional — Dapat Dilengkapi Kemudian)
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { key: 'scan_kk_path', label: 'Scan Kartu Keluarga' },
                    { key: 'scan_akta_path', label: 'Scan Akta Kelahiran' },
                    { key: 'scan_ijazah_sd_path', label: 'Scan Ijazah / SKL Asal' },
                  ].map((doc) => {
                    const val = (siswaForm as any)[doc.key] as string;
                    const busy = uploadingField === `siswa_${doc.key}`;
                    return (
                      <div key={doc.key} className="border border-slate-200 rounded-lg p-3 bg-slate-50/60">
                        <div className="text-xs font-semibold text-slate-700 mb-1.5">{doc.label}</div>
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-300 rounded-md cursor-pointer hover:bg-slate-100">
                          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                          <span>{val ? 'Ganti File' : 'Pilih File'}</span>
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.pdf"
                            className="hidden"
                            onChange={(e) => handleUploadDoc('siswa', doc.key, e.target.files?.[0])}
                          />
                        </label>
                        {val && <div className="text-[11px] text-emerald-700 font-medium mt-1.5 truncate">Berkas terunggah</div>}
                      </div>
                    );
                  })}
                </div>
              </fieldset>

              {/* Pendaftaran Otomatis Lintas Lembaga (Aktif Bawaan) */}
              {linkTargets.length > 0 && (
                <fieldset className="space-y-3 border border-emerald-200 bg-emerald-50/40 rounded-lg p-3.5">
                  <legend className="text-xs font-bold text-emerald-900 px-1">
                    Pendaftaran Otomatis Lintas Lembaga (Aktif Bawaan)
                  </legend>
                  <p className="text-[11px] text-slate-600">
                    Sekali simpan di <strong>{activeJenjang.nama_singkat}</strong>, siswa otomatis terhubung ke 1 Data Induk dan tercatat pada unit wajib berikut. Hapus centang hanya untuk pengecualian khusus.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {linkTargets.map((t) => {
                      const checked = selectedLinkTargetIds.includes(t.id);
                      return (
                        <div
                          key={t.id}
                          className={`rounded-lg border p-3 transition-colors ${
                            checked ? 'bg-white border-emerald-300' : 'bg-slate-50 border-slate-200 opacity-75'
                          }`}
                        >
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedLinkTargetIds((prev) =>
                                  prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                                )
                              }
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900">{t.nama_singkat}</div>
                              <div className="text-[11px] text-slate-500">
                                Terdaftar sebagai {t.peran_kategori === 'SANTRI' ? 'Santri' : 'Siswa'} · NIS dibuat otomatis
                              </div>
                            </div>
                          </label>
                          {checked && (
                            <div className="mt-2.5 pl-6">
                              {t.kelasList.length > 0 ? (
                                <select
                                  aria-label={`Pilih kelas tujuan ${t.nama_singkat}`}
                                  value={targetKelasMap[String(t.id)] || ''}
                                  onChange={(e) =>
                                    setTargetKelasMap((prev) => ({ ...prev, [String(t.id)]: e.target.value }))
                                  }
                                  className="w-full px-2.5 py-1.5 text-[11px] border border-slate-300 rounded-md bg-white"
                                >
                                  <option value="">-- Tanpa Kelas / Atur Nanti --</option>
                                  {t.kelasList.map((k) => (
                                    <option key={k.id} value={String(k.id)}>
                                      {k.nama_kelas}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                                  Unit ini belum memiliki kelas/kamar — santri tetap otomatis terdaftar (tanpa kelas).
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Riwayat kelas tahunan otomatis dicatat dan profil Data Induk terjaga tanpa duplikasi.</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetSiswaForm}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Bersihkan Formulir
                </button>
                <button
                  type="submit"
                  disabled={siswaSubmitting || Boolean(siswaDupCheck?.sameUnitDuplicate)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2E3680] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {siswaSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
                  Simpan {terms.isPkbm ? 'Siswa' : 'Siswa/Santri'}
                </button>
              </div>
            </div>
          </form>

          {/* Recent Students Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                {terms.isPkbm ? 'Siswa' : 'Siswa / Santri'} Terbaru ({activeJenjang.nama_singkat})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">NIS</th>
                    <th className="px-4 py-2.5 font-semibold">Nama Lengkap</th>
                    <th className="px-4 py-2.5 font-semibold">NISN / NIK</th>
                    <th className="px-4 py-2.5 font-semibold">Kelas</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(initData?.recentSiswa || []).slice(0, 15).map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-[#3B449B] tabular-nums whitespace-nowrap">{s.nis}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{s.nama}</div>
                        {s.lembaga_lain && (
                          <div className="text-[11px] text-indigo-700 font-medium">Terhubung juga di: {s.lembaga_lain}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 tabular-nums">
                        {s.nisn || '-'} / {s.nik || '-'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-800">{s.nama_kelas || 'Tanpa Rombel'}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            s.status === 'AKTIF'
                              ? 'bg-emerald-100 text-emerald-800'
                              : s.status === 'LULUS'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {(initData?.recentSiswa || []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        Belum ada siswa/santri tercatat di lembaga ini pada tahun ajaran aktif.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODE 3: IMPOR EXCEL ==================== */}
      {mode === 'excel' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-5">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Impor Massal Excel dengan Pratinjau</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Periksa data baru, pembaruan, data duplikat, dan kesalahan format sebelum data disimpan ke database.
                </p>
              </div>
              {!canImportExcel && (
                <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg">
                  Hak impor Excel hanya untuk Operator, Sekretaris, Admin Lembaga, atau Yayasan.
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label htmlFor="ex-jenis" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  1. Pilih Jenis Data
                </label>
                <select
                  id="ex-jenis"
                  value={excelJenis}
                  onChange={(e) => {
                    setExcelJenis(e.target.value as 'guru' | 'siswa');
                    setExcelPreview(null);
                  }}
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  <option value="siswa">Data {terms.isPkbm ? 'Siswa' : 'Siswa / Santri'} ({activeJenjang.kode})</option>
                  <option value="guru">Data {terms.isPkbm ? 'Tutor' : 'Guru / Ustadz'} ({activeJenjang.kode})</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  2. Template Resmi Lembaga
                </label>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#3B449B] bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Unduh Template {excelJenis === 'guru' ? 'Guru' : 'Siswa'} ({activeJenjang.kode})
                </button>
              </div>

              <div>
                <label htmlFor="ex-file" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  3. Pilih File Excel (.xlsx)
                </label>
                <label
                  htmlFor="ex-file"
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4 text-[#3B449B]" />
                  <span>{excelFile ? 'Ganti File Excel (.xlsx)' : 'Pilih File Excel (.xlsx)'}</span>
                </label>
                <input
                  id="ex-file"
                  type="file"
                  accept=".xlsx"
                  onChange={(e) => {
                    setExcelFile(e.target.files?.[0] || null);
                    setExcelPreview(null);
                  }}
                  className="sr-only"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-500">
                File terpilih: <span className="font-semibold text-slate-800">{excelFile ? excelFile.name : 'Belum ada file dipilih'}</span>
              </div>
              <button
                type="button"
                disabled={!canImportExcel || !excelFile || excelBusy}
                onClick={handlePreviewExcel}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2E3680] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {excelBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
                Periksa & Tampilkan Pratinjau
              </button>
            </div>
          </div>

          {/* Preview Results & Confirmation */}
          {excelPreview && (
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
              <div className="p-5 border-b border-slate-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Hasil Pratinjau: {excelPreview.fileName}
                    </h4>
                    <p className="text-xs text-slate-500">
                      Belum ada data yang disimpan. Silakan tinjau ringkasan di bawah lalu tekan Konfirmasi & Simpan.
                    </p>
                  </div>
                  {excelPreview.errors.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadErrorReport('xlsx')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh Laporan Kesalahan (.xlsx)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadErrorReport('csv')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                      >
                        CSV
                      </button>
                    </div>
                  )}
                </div>

                {/* 4 Summary Counters */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70">
                    <div className="text-[11px] font-semibold text-emerald-800">Data Baru</div>
                    <div className="text-xl font-bold text-emerald-900 tabular-nums mt-0.5">{excelPreview.summary.baru}</div>
                  </div>
                  <div className="p-3.5 rounded-lg border border-indigo-200 bg-indigo-50/70">
                    <div className="text-[11px] font-semibold text-[#3B449B]">Diperbarui</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{excelPreview.summary.diperbarui}</div>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
                    <div className="text-[11px] font-semibold text-slate-600">Dilewati (Data Sama)</div>
                    <div className="text-xl font-bold text-slate-800 tabular-nums mt-0.5">{excelPreview.summary.dilewati}</div>
                  </div>
                  <div className="p-3.5 rounded-lg border border-red-200 bg-red-50/70">
                    <div className="text-[11px] font-semibold text-red-800">Bermasalah</div>
                    <div className="text-xl font-bold text-red-900 tabular-nums mt-0.5">{excelPreview.summary.bermasalah}</div>
                  </div>
                </div>

                {/* Filter Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {(['SEMUA', 'BARU', 'DIPERBARUI', 'DILEWATI', 'BERMASALAH'] as PreviewStatusFilter[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setExcelStatusFilter(st)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold border ${
                        excelStatusFilter === st
                          ? 'bg-[#3B449B] text-white border-[#3B449B]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {st === 'SEMUA'
                        ? `Semua (${excelPreview.summary.totalBaris})`
                        : st === 'BARU'
                          ? `Baru (${excelPreview.summary.baru})`
                          : st === 'DIPERBARUI'
                            ? `Diperbarui (${excelPreview.summary.diperbarui})`
                            : st === 'DILEWATI'
                              ? `Dilewati (${excelPreview.summary.dilewati})`
                              : `Bermasalah (${excelPreview.summary.bermasalah})`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Baris</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Nama</th>
                      <th className="px-4 py-2.5 font-semibold">Identitas</th>
                      <th className="px-4 py-2.5 font-semibold">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPreviewRows.slice(0, 200).map((row, idx) => (
                      <tr key={`${row.sheet}-${row.baris}-${idx}`} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2 tabular-nums text-slate-500 whitespace-nowrap">
                          {row.sheet} #{row.baris}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              row.status === 'BARU'
                                ? 'bg-emerald-100 text-emerald-800'
                                : row.status === 'DIPERBARUI'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : row.status === 'BERMASALAH'
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 font-semibold text-slate-900">{row.nama}</td>
                        <td className="px-4 py-2 text-slate-600 tabular-nums">{row.identitas}</td>
                        <td className="px-4 py-2 text-slate-700">{row.alasan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={excelSkipErrors}
                      onChange={(e) => setExcelSkipErrors(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Lewati baris bermasalah dan simpan baris yang valid saja (transaksi aman)</span>
                  </label>
                  {excelPreview.jenis === 'siswa' && linkTargets.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-emerald-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={excelAutoLink}
                        onChange={(e) => setExcelAutoLink(e.target.checked)}
                        className="rounded border-emerald-400"
                      />
                      <span>
                        Daftarkan otomatis siswa baru ke: <strong>{linkTargets.map((t) => t.nama_singkat).join(' + ')}</strong>
                      </span>
                    </label>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setExcelPreview(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={
                      excelBusy ||
                      (excelPreview.summary.baru + excelPreview.summary.diperbarui === 0 &&
                        excelPreview.summary.dilewati === 0) ||
                      (!excelSkipErrors && excelPreview.summary.bermasalah > 0)
                    }
                    onClick={handleCommitExcel}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {excelBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    Konfirmasi & Simpan Data
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODE 4: CARI DAN GUNAKAN DATA LAMA ==================== */}
      {mode === 'cari' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-200 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Cari & Gunakan Data Lama (Data Induk Yayasan)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Temukan guru, santri Pondok, atau alumni dari seluruh unit agar profil tidak ganda saat didaftarkan ke lembaga ini.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={cariQuery}
                  onChange={(e) => setCariQuery(e.target.value)}
                  placeholder="Ketik Nama, NIK, NISN, NUPTK, atau Kode Yayasan..."
                  aria-label="Cari profil orang di Data Induk Yayasan"
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#3B449B]"
                />
              </div>
              <select
                aria-label="Filter kategori peran data lama"
                value={cariFilter}
                onChange={(e) => setCariFilter(e.target.value as any)}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                <option value="SEMUA">Semua Peran Yayasan</option>
                <option value="PONPES">Santri Pondok Pesantren</option>
                <option value="SISWA_SANTRI">Semua Siswa / Santri</option>
                <option value="GURU">Guru / Ustadz / Pegawai</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {cariLoading ? (
              <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#3B449B]" />
                <span>Mencari data induk yayasan...</span>
              </div>
            ) : cariResults.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Tidak ada profil Data Induk yang cocok dengan kata kunci pencarian.
              </div>
            ) : (
              cariResults.map((p) => (
                <div key={p.id} className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-[#3B449B] tabular-nums">{p.kode_yayasan}</span>
                      <span className="text-sm font-bold text-slate-900">{p.nama_lengkap}</span>
                      <span className="text-[11px] text-slate-500">({p.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki'})</span>
                    </div>
                    <div className="text-xs text-slate-600 tabular-nums">
                      {p.nik ? `NIK: ${p.nik}` : 'NIK kosong'}
                      {p.nisn ? ` · NISN: ${p.nisn}` : ''}
                      {p.nuptk ? ` · NUPTK: ${p.nuptk}` : ''}
                      {p.tanggal_lahir ? ` · Lahir: ${p.tanggal_lahir}` : ''}
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {p.placements.map((pl, idx) => {
                        const peranLabel =
                          pl.peran_kategori === 'USTADZ_GURU'
                            ? 'Guru/Ustadz'
                            : pl.peran_kategori === 'SANTRI'
                              ? 'Santri'
                              : pl.peran_kategori === 'SISWA'
                                ? 'Siswa'
                                : pl.peran_kategori === 'PEGAWAI'
                                  ? 'Pegawai'
                                  : pl.peran_kategori === 'PENGURUS'
                                    ? 'Pengurus'
                                    : pl.peran_kategori;
                        return (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200"
                          >
                            {pl.jenjang_nama}: {peranLabel}
                            {pl.jabatan_atau_kelas ? ` (${pl.jabatan_atau_kelas})` : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={p.alreadyInActiveUnitAsGuru}
                      onClick={() => applyExistingPersonToGuru(p)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-200 bg-indigo-50 text-[#3B449B] hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Users className="w-3.5 h-3.5" />
                      {p.alreadyInActiveUnitAsGuru
                        ? `Sudah Guru di ${activeJenjang.kode}`
                        : `Jadikan Guru di ${activeJenjang.kode}`}
                    </button>
                    <button
                      type="button"
                      disabled={p.alreadyInActiveUnitAsSiswa}
                      onClick={() => applyExistingPersonToSiswa(p)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <GraduationCap className="w-3.5 h-3.5" />
                      {p.alreadyInActiveUnitAsSiswa
                        ? `Sudah Siswa di ${activeJenjang.kode}`
                        : `Daftarkan Siswa di ${activeJenjang.kode}`}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL: RIWAYAT PENUGASAN & HONOR GURU ==================== */}
      {riwayatModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Riwayat Penugasan & Honorarium
                </h3>
                <p className="text-xs text-slate-500">
                  {riwayatModal.ustadz?.nama} ({riwayatModal.ustadz?.nomor_induk_guru || '-'})
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup riwayat guru"
                onClick={() => setRiwayatModal({ open: false, loading: false, ustadz: null, riwayat: [], penempatan: [] })}
                className="p-1 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-4 text-xs">
              {riwayatModal.loading ? (
                <div className="py-8 text-center text-slate-500">Memuat riwayat...</div>
              ) : (
                <>
                  {riwayatModal.penempatan.length > 0 && (
                    <div>
                      <div className="font-bold text-slate-800 mb-2">Penempatan Lintas Lembaga (Data Induk)</div>
                      <div className="flex flex-wrap gap-2">
                        {riwayatModal.penempatan.map((pl: any, idx: number) => (
                          <span
                            key={idx}
                            className="px-2.5 py-1 rounded-md bg-indigo-50 border border-indigo-200 text-[#3B449B] font-semibold"
                          >
                            {pl.jenjang_nama} · {pl.jabatan_atau_kelas || pl.peran_kategori} ({pl.status_keanggotaan})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="font-bold text-slate-800 mb-2">Catatan Perubahan Jabatan & Honor</div>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {riwayatModal.riwayat.map((r: any) => (
                        <div key={r.id} className="p-3 flex items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-slate-900">
                              {r.jabatan} ({r.jenjang_nama} · {r.tahun})
                            </div>
                            <div className="text-[11px] text-slate-500">{r.catatan}</div>
                          </div>
                          <div className="text-right tabular-nums shrink-0">
                            <div className="font-bold text-slate-900">{formatRupiah(r.honor_bulanan)}</div>
                            <div className="text-[11px] text-slate-500">
                              {r.status_aktif ? 'Aktif' : 'Nonaktif'} · {String(r.created_at || '').slice(0, 10)}
                            </div>
                          </div>
                        </div>
                      ))}
                      {riwayatModal.riwayat.length === 0 && (
                        <div className="p-4 text-center text-slate-500">Belum ada catatan riwayat penugasan.</div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={!riwayatModal.ustadz}
                onClick={() => {
                  const u = riwayatModal.ustadz;
                  if (!u) return;
                  const esc = (v: unknown) =>
                    String(v ?? '-')
                      .replace(/&/g, '&amp;')
                      .replace(/</g, '&lt;')
                      .replace(/>/g, '&gt;')
                      .replace(/"/g, '&quot;')
                      .replace(/'/g, '&#39;');
                  const rowsHtml = (riwayatModal.riwayat || [])
                    .map(
                      (r: any) =>
                        `<tr><td>${esc(r.tahun)}</td><td>${esc(r.jenjang_nama)}</td><td>${esc(r.jabatan)}</td><td style="text-align:right">${esc(formatRupiah(Number(r.honor_bulanan || 0)))}</td><td>${r.status_aktif ? 'Aktif' : 'Nonaktif'}</td></tr>`
                    )
                    .join('');
                  const lintasHtml = (riwayatModal.penempatan || [])
                    .map((pl: any) => `<li>${esc(pl.jenjang_nama)} — ${esc(pl.jabatan_atau_kelas || pl.peran_kategori)} (${esc(pl.status_keanggotaan)})</li>`)
                    .join('');
                  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"/><title>Biodata ${esc(u.nama)}</title><style>body{font-family:Arial,sans-serif;font-size:12px;color:#0f172a;padding:28px;line-height:1.45}h1{font-size:16px;margin:0}h2{font-size:12px;margin:18px 0 6px;border-bottom:1px solid #cbd5e1;padding-bottom:3px;text-transform:uppercase}.sub{color:#475569;font-size:11px;margin-top:2px}table{width:100%;border-collapse:collapse;margin-top:6px}td,th{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f1f5f9}.meta td:first-child{width:200px;font-weight:bold;background:#f8fafc}</style></head><body><h1>BIODATA PENDIDIK / ${esc(terms.pendidik.toUpperCase())}</h1><div class="sub">${esc(activeJenjang.nama)} · Dicetak ${esc(new Date().toLocaleDateString('id-ID'))}</div><h2>Identitas Utama</h2><table class="meta"><tr><td>Nomor Induk Guru (NIG)</td><td>${esc(u.nomor_induk_guru)}</td></tr><tr><td>Nama Lengkap</td><td>${esc(u.nama)}</td></tr><tr><td>NIK</td><td>${esc(u.nik)}</td></tr><tr><td>NUPTK</td><td>${esc(u.nuptk)}</td></tr><tr><td>Jabatan / Mapel Diampu</td><td>${esc(u.jabatan)}${u.mapel_diampu ? ' / ' + esc(u.mapel_diampu) : ''}</td></tr><tr><td>Honor Bulanan</td><td>${esc(formatRupiah(Number(u.honor_bulanan || 0)))}</td></tr><tr><td>Status NPWP / NPWP</td><td>${esc(u.status_npwp)}${u.npwp ? ' · ' + esc(u.npwp) : ''}</td></tr><tr><td>Rekening Bank</td><td>${esc(u.nama_bank)} ${esc(u.no_rekening)}</td></tr><tr><td>Status Keaktifan</td><td>${u.aktif ? 'Aktif' : 'Nonaktif'}</td></tr></table>${lintasHtml ? `<h2>Penempatan Lintas Lembaga</h2><ul>${lintasHtml}</ul>` : ''}<h2>Riwayat Perubahan & Penugasan</h2><table><thead><tr><th>Tahun</th><th>Lembaga</th><th>Jabatan</th><th style="text-align:right">Honor</th><th>Status</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="5" style="text-align:center">Belum ada riwayat tercatat</td></tr>'}</tbody></table></body></html>`;
                  const iframe = document.createElement('iframe');
                  iframe.style.position = 'fixed';
                  iframe.style.right = '0';
                  iframe.style.bottom = '0';
                  iframe.style.width = '0';
                  iframe.style.height = '0';
                  iframe.style.border = '0';
                  document.body.appendChild(iframe);
                  const doc = iframe.contentWindow?.document;
                  if (doc) {
                    doc.open();
                    doc.write(html);
                    doc.close();
                    iframe.contentWindow?.focus();
                    setTimeout(() => {
                      iframe.contentWindow?.print();
                      setTimeout(() => iframe.remove(), 1500);
                    }, 200);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3B449B] hover:bg-[#2F3782] rounded-lg disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                Cetak Biodata
              </button>
              <button
                type="button"
                onClick={() => setRiwayatModal({ open: false, loading: false, ustadz: null, riwayat: [], penempatan: [] })}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TUGASKAN GURU LINTAS LEMBAGA ==================== */}
      {lintasModal.open && lintasModal.guru && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleSubmitLintas} className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Tugaskan Guru Lintas Lembaga</h3>
              <button
                type="button"
                aria-label="Tutup modal lintas lembaga"
                onClick={() => setLintasModal((p) => ({ ...p, open: false }))}
                className="p-1 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Guru: <strong className="text-slate-900">{lintasModal.guru.nama}</strong>. Penugasan baru akan dibuat tanpa menghapus data historis di lembaga asal.
              </p>
              <div>
                <label htmlFor="lintas-jenjang" className="block font-semibold text-slate-700 mb-1">
                  Lembaga Tujuan
                </label>
                <select
                  id="lintas-jenjang"
                  value={lintasModal.targetJenjangId}
                  onChange={(e) => setLintasModal((p) => ({ ...p, targetJenjangId: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {otherJenjangOptions.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nama_singkat} ({j.kode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lintas-jabatan" className="block font-semibold text-slate-700 mb-1">
                  Jabatan di Lembaga Tujuan
                </label>
                <input
                  id="lintas-jabatan"
                  type="text"
                  required
                  value={lintasModal.jabatan}
                  onChange={(e) => setLintasModal((p) => ({ ...p, jabatan: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="lintas-mapel" className="block font-semibold text-slate-700 mb-1">
                  Mata Pelajaran Diampu
                </label>
                <input
                  id="lintas-mapel"
                  type="text"
                  value={lintasModal.mapel_diampu}
                  onChange={(e) => setLintasModal((p) => ({ ...p, mapel_diampu: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="lintas-honor" className="block font-semibold text-slate-700 mb-1">
                  Honor Bulanan di Lembaga Tujuan (Rp)
                </label>
                <input
                  id="lintas-honor"
                  type="number"
                  min={0}
                  value={lintasModal.honor_bulanan}
                  onChange={(e) => setLintasModal((p) => ({ ...p, honor_bulanan: Math.max(0, Number(e.target.value || 0)) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLintasModal((p) => ({ ...p, open: false }))}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={lintasModal.busy || !lintasModal.targetJenjangId}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2E3680] rounded-lg disabled:opacity-50"
              >
                {lintasModal.busy ? 'Menyimpan...' : 'Simpan Penugasan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
