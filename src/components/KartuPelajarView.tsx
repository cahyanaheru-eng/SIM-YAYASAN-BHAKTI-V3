import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Edit3,
  ImagePlus,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  apiFetch,
  apiFetchBlob,
  downloadAuthFile,
  uploadFile,
  withJenjang,
} from '../lib/api';
import type { AuthUser, JenjangInfo, KartuPelajarConfig, SantriKelasRow, SiswaRow } from '../types';
import {
  clearKartuImageCache,
  formatAlamatClient,
  formatTtlClient,
  KartuPelajarBackSvg,
  KartuPelajarFrontSvg,
} from './KartuPelajarCardSvg';
import { ConfirmDialog, ProtectedImage } from './ProtectedMedia';

interface KartuPelajarViewProps {
  user: AuthUser;
  activeJenjang?: JenjangInfo;
  activeTahun: number;
  jenjangList: JenjangInfo[];
  onSwitchJenjang?: (jenjangId: number) => void;
  onChanged?: () => void;
}

const SAMPLE_STUDENT: SiswaRow = {
  id: 0,
  tahun: 2026,
  kelas_id: null,
  nis: '20260001',
  nisn: '0053774425',
  nik: '',
  no_kk: '',
  nama: 'Inma Uttaslimah',
  jenis_kelamin: 'P',
  tempat_lahir: 'Tulungagung',
  tanggal_lahir: '2005-04-10',
  agama: 'Islam',
  anak_ke: 1,
  jumlah_saudara: 1,
  alamat: 'Ds. Campurdarat, Kec. Campurdarat',
  rt_rw: '',
  dusun: '',
  desa: 'Campurdarat',
  kecamatan: 'Campurdarat',
  kabupaten: 'Tulungagung',
  kode_pos: '',
  no_hp: '',
  nama_ayah: '',
  nik_ayah: '',
  pekerjaan_ayah: '',
  nama_ibu: '',
  nik_ibu: '',
  pekerjaan_ibu: '',
  nama_wali: '',
  no_hp_wali: '',
  status: 'AKTIF',
  foto_path: '',
};

const EMPTY_STUDENT_FORM = {
  nama: '',
  nisn: '',
  nis: '',
  kelas_id: '',
  jenis_kelamin: 'L',
  tempat_lahir: '',
  tanggal_lahir: '',
  alamat: '',
  desa: '',
  kecamatan: '',
  kabupaten: 'Tulungagung',
  status: 'AKTIF',
  foto_path: '',
};

export default function KartuPelajarView({
  user,
  activeJenjang,
  activeTahun,
  jenjangList,
  onSwitchJenjang,
  onChanged,
}: KartuPelajarViewProps) {
  const canEdit =
    user.role === 'SUPER_ADMIN_YAYASAN' ||
    user.role === 'ADMIN' ||
    user.role === 'KEPALA_MADRASAH' ||
    user.role === 'SEKRETARIS';
  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';

  const [config, setConfig] = useState<KartuPelajarConfig | null>(null);
  const [configDraft, setConfigDraft] = useState<KartuPelajarConfig | null>(null);
  const [students, setStudents] = useState<SiswaRow[]>([]);
  const [classes, setClasses] = useState<SantriKelasRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Filters & Selection
  const [search, setSearch] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [filterStatus, setFilterStatus] = useState('AKTIF');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [previewStudentId, setPreviewStudentId] = useState<number | null>(null);

  // Settings Drawer
  const [showSettings, setShowSettings] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [uploadingField, setUploadingField] = useState('');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  // Student Add / Edit Modal
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<SiswaRow | null>(null);
  const [studentForm, setStudentForm] = useState({ ...EMPTY_STUDENT_FORM });
  const [savingStudent, setSavingStudent] = useState(false);
  const [uploadingPhotoRowId, setUploadingPhotoRowId] = useState<number | null>(null);
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<SiswaRow | null>(null);

  // Print & PDF Export
  const [layoutMode, setLayoutMode] = useState<'paired' | 'duplex' | 'front_only'>('paired');
  const [showCutBorder, setShowCutBorder] = useState(true);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [pdfModalTitle, setPdfModalTitle] = useState('');
  const [pdfObjectUrl, setPdfObjectUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState('Kartu_Pelajar.pdf');
  const [pdfLoading, setPdfLoading] = useState(false);
  const pdfIframeRef = useRef<HTMLIFrameElement | null>(null);

  const rowPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const rowPhotoTargetIdRef = useRef<number | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setErr('');
    try {
      const [cfg, siswaList, kelasList] = await Promise.all([
        apiFetch<KartuPelajarConfig>(withJenjang('/api/kartu-pelajar/config')),
        apiFetch<SiswaRow[]>(
          withJenjang(
            `/api/siswa?status=${encodeURIComponent(filterStatus)}${
              filterKelas ? `&kelasId=${encodeURIComponent(filterKelas)}` : ''
            }`
          )
        ),
        apiFetch<SantriKelasRow[]>(withJenjang('/api/santri')).catch(() => []),
      ]);
      setConfig(cfg);
      setConfigDraft(cfg);
      setStudents(Array.isArray(siswaList) ? siswaList : []);
      setClasses(Array.isArray(kelasList) ? kelasList : []);
      setPreviewStudentId((prev) => {
        if (prev && siswaList.some((s) => s.id === prev)) return prev;
        return siswaList[0]?.id ?? null;
      });
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat data generator kartu pelajar.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [activeJenjang?.id, activeTahun, filterKelas, filterStatus]);

  useEffect(() => {
    return () => {
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
    };
  }, [pdfObjectUrl]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) =>
      [s.nama, s.nisn, s.nis, s.nama_kelas, s.alamat, s.desa, s.kecamatan, s.kabupaten].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [students, search]);

  const activePreviewStudent: SiswaRow = useMemo(() => {
    return (
      filteredStudents.find((s) => s.id === previewStudentId) ||
      students.find((s) => s.id === previewStudentId) ||
      filteredStudents[0] ||
      students[0] ||
      SAMPLE_STUDENT
    );
  }, [filteredStudents, students, previewStudentId]);

  const isShowingSample = students.length === 0;
  const activeConfig = configDraft || config;

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSelectAllFiltered = () => {
    const ids = filteredStudents.map((s) => s.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const handleSelectWithPhoto = () => {
    const ids = filteredStudents.filter((s) => Boolean(s.foto_path)).map((s) => s.id);
    setSelectedIds(ids);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configDraft) return;
    setSavingConfig(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; config: KartuPelajarConfig }>(
        withJenjang('/api/kartu-pelajar/config'),
        {
          method: 'PUT',
          body: JSON.stringify(configDraft),
        }
      );
      setConfig(res.config);
      setConfigDraft(res.config);
      setMsg(`Desain Kartu Pelajar untuk ${res.config.nama_sekolah} berhasil disimpan.`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal menyimpan konfigurasi kartu pelajar.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleResetConfig = async () => {
    setConfirmResetOpen(false);
    setSavingConfig(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; config: KartuPelajarConfig }>(
        withJenjang('/api/kartu-pelajar/config/reset'),
        { method: 'POST' }
      );
      setConfig(res.config);
      setConfigDraft(res.config);
      setMsg('Desain Kartu Pelajar dikembalikan ke standar referensi hijau sekolah.');
    } catch (e: any) {
      setErr(e?.message || 'Gagal mereset konfigurasi kartu.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleUploadConfigAsset = async (
    field: 'logo_kartu_path' | 'stempel_kartu_path' | 'ttd_kartu_path',
    file?: File
  ) => {
    if (!file || !configDraft) return;
    setUploadingField(field);
    setErr('');
    try {
      const uploaded = await uploadFile(file, 'kartu_pelajar');
      clearKartuImageCache(`/storage/${uploaded.lokasi_file}`);
      const nextDraft: KartuPelajarConfig = {
        ...configDraft,
        [field]: uploaded.lokasi_file,
        ...(field === 'logo_kartu_path' ? { mode_logo_belakang: 'LOGO_SEKOLAH' as const } : {}),
      };
      const res = await apiFetch<{ ok: boolean; config: KartuPelajarConfig }>(
        withJenjang('/api/kartu-pelajar/config'),
        {
          method: 'PUT',
          body: JSON.stringify(nextDraft),
        }
      );
      setConfig(res.config);
      setConfigDraft(res.config);
      setMsg(`Berhasil mengunggah & menerapkan ${uploaded.nama_file}.`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah berkas desain kartu.');
    } finally {
      setUploadingField('');
    }
  };

  const handleQuickPhotoUploadForStudent = async (studentId: number, file?: File) => {
    if (!file) return;
    const target = students.find((s) => s.id === studentId);
    if (!target) return;
    setUploadingPhotoRowId(studentId);
    setErr('');
    setMsg('');
    try {
      const up = await uploadFile(file, 'siswa_doc');
      clearKartuImageCache(`/storage/${up.lokasi_file}`);
      await apiFetch(`/api/siswa/${target.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...target,
          foto_path: up.lokasi_file,
        }),
      });
      setMsg(`Pas foto untuk ${target.nama} berhasil diperbarui.`);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah pas foto siswa.');
    } finally {
      setUploadingPhotoRowId(null);
    }
  };

  const openAddStudentModal = () => {
    const defaultKab =
      config?.alamat_baris?.split('–').pop()?.trim() || 'Tulungagung';
    setEditingStudent(null);
    setStudentForm({
      ...EMPTY_STUDENT_FORM,
      kelas_id: filterKelas || (classes[0]?.id ? String(classes[0].id) : ''),
      kabupaten: defaultKab,
    });
    setStudentModalOpen(true);
  };

  const openEditStudentModal = (s: SiswaRow) => {
    setEditingStudent(s);
    setStudentForm({
      nama: s.nama || '',
      nisn: s.nisn || '',
      nis: s.nis || '',
      kelas_id: s.kelas_id ? String(s.kelas_id) : '',
      jenis_kelamin: s.jenis_kelamin === 'P' ? 'P' : 'L',
      tempat_lahir: s.tempat_lahir || '',
      tanggal_lahir: s.tanggal_lahir || '',
      alamat: s.alamat || '',
      desa: s.desa || '',
      kecamatan: s.kecamatan || '',
      kabupaten: s.kabupaten || 'Tulungagung',
      status: s.status || 'AKTIF',
      foto_path: s.foto_path || '',
    });
    setStudentModalOpen(true);
  };

  const handleUploadModalStudentPhoto = async (file?: File) => {
    if (!file) return;
    setUploadingField('modal_foto');
    setErr('');
    try {
      const up = await uploadFile(file, 'siswa_doc');
      clearKartuImageCache(`/storage/${up.lokasi_file}`);
      setStudentForm((f) => ({ ...f, foto_path: up.lokasi_file }));
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah foto siswa.');
    } finally {
      setUploadingField('');
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStudent(true);
    setErr('');
    setMsg('');
    try {
      if (editingStudent) {
        await apiFetch(`/api/siswa/${editingStudent.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...editingStudent,
            ...studentForm,
            kelas_id: studentForm.kelas_id ? Number(studentForm.kelas_id) : null,
          }),
        });
        setMsg(`Data kartu pelajar ${studentForm.nama} berhasil diperbarui.`);
      } else {
        const created = await apiFetch<{ id: number }>(withJenjang('/api/siswa'), {
          method: 'POST',
          body: JSON.stringify({
            ...studentForm,
            tahun: activeTahun,
            kelas_id: studentForm.kelas_id ? Number(studentForm.kelas_id) : null,
          }),
        });
        if (created?.id) setPreviewStudentId(created.id);
        setMsg(`Siswa baru ${studentForm.nama} berhasil ditambahkan.`);
      }
      setStudentModalOpen(false);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menyimpan data siswa.');
    } finally {
      setSavingStudent(false);
    }
  };

  const handleDeleteStudent = async () => {
    if (!confirmDeleteStudent) return;
    const target = confirmDeleteStudent;
    setConfirmDeleteStudent(null);
    setErr('');
    try {
      await apiFetch(`/api/siswa/${target.id}`, { method: 'DELETE' });
      setSelectedIds((prev) => prev.filter((id) => id !== target.id));
      setMsg(`Siswa ${target.nama} berhasil dihapus.`);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menghapus data siswa.');
    }
  };

  const openPdfPreview = async (targetIds: number[], downloadDirectly = false) => {
    if (targetIds.length === 0) {
      setErr('Pilih minimal satu siswa terlebih dahulu untuk dicetak.');
      return;
    }
    setErr('');
    const payload = {
      ids: targetIds,
      layout: targetIds.length === 1 ? 'paired' : layoutMode,
      cutBorder: showCutBorder ? '1' : '0',
      tahun: activeTahun,
      download: downloadDirectly ? '1' : '0',
    };
    const fname =
      targetIds.length === 1
        ? `Kartu_Pelajar_${activeJenjang?.kode || 'UNIT'}_${targetIds[0]}_${activeTahun}.pdf`
        : `Kartu_Pelajar_Massal_${activeJenjang?.kode || 'UNIT'}_${targetIds.length}Siswa_${activeTahun}.pdf`;

    if (downloadDirectly) {
      try {
        await downloadAuthFile(withJenjang('/api/kartu-pelajar/pdf'), fname, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } catch (e: any) {
        setErr(e?.message || 'Gagal mengunduh PDF Kartu Pelajar.');
      }
      return;
    }

    setPdfLoading(true);
    setPdfModalTitle(
      targetIds.length === 1
        ? `Pratinjau Cetak Kartu Pelajar — ${students.find((s) => s.id === targetIds[0])?.nama || 'Siswa'}`
        : `Pratinjau Cetak Massal — ${targetIds.length} Kartu Pelajar (${activeJenjang?.nama_singkat || 'Sekolah'})`
    );
    setPdfFilename(fname);
    setPdfModalOpen(true);
    try {
      const { blob } = await apiFetchBlob(withJenjang('/api/kartu-pelajar/pdf'), {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const url = URL.createObjectURL(blob);
      setPdfObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e: any) {
      setPdfModalOpen(false);
      setErr(e?.message || 'Gagal menyiapkan pratinjau PDF Kartu Pelajar.');
    } finally {
      setPdfLoading(false);
    }
  };

  const batchTargetIds =
    selectedIds.length > 0 ? selectedIds : filteredStudents.map((s) => s.id);
  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedIds.includes(s.id));

  return (
    <div className="space-y-6">
      {/* Hidden shared input for quick row photo upload */}
      <input
        ref={rowPhotoInputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = rowPhotoTargetIdRef.current;
          e.target.value = '';
          if (file && targetId) {
            handleQuickPhotoUploadForStudent(targetId, file);
          }
        }}
      />

      {/* Page Header & School Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Generator Kartu Pelajar Siswa
          </h1>
          <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">
              {activeJenjang?.nama || 'Sekolah Aktif'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Tahun Ajaran {activeTahun}/{activeTahun + 1}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{students.length} siswa termuat</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isYayasan && onSwitchJenjang && jenjangList.length > 0 && (
            <select
              value={activeJenjang?.id || 1}
              onChange={(e) => {
                setSelectedIds([]);
                onSwitchJenjang(Number(e.target.value));
              }}
              aria-label="Pilih Sekolah / Unit Lembaga"
              className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-900 cursor-pointer"
            >
              {jenjangList.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.nama_singkat} ({j.kode})
                </option>
              ))}
            </select>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showSettings
                  ? 'bg-emerald-900 text-white border-emerald-900'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              Desain &amp; Identitas Kartu
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={openAddStudentModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Tambah Siswa
            </button>
          )}

          <button
            type="button"
            disabled={batchTargetIds.length === 0}
            onClick={() => openPdfPreview(batchTargetIds, false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#3B449B] hover:bg-[#2F3782] disabled:opacity-50 text-white whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            {selectedIds.length > 0
              ? `Cetak ${selectedIds.length} Terpilih`
              : `Cetak Massal (${filteredStudents.length})`}
          </button>
        </div>
      </div>

      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{err}</span>
          <button type="button" onClick={() => setErr('')} className="text-red-500 hover:text-red-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span>{msg}</span>
          <button type="button" onClick={() => setMsg('')} className="text-emerald-700 hover:text-emerald-950">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Collapsible School Card Template & Assets Configuration */}
      {showSettings && activeConfig && canEdit && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Pengaturan Identitas, Warna &amp; Aset Kartu — {activeJenjang?.nama_singkat}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Setiap sekolah menyimpan kop header, pejabat penandatangan, logo belakang, stempel, dan tanda tangan sendiri.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                disabled={savingConfig}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Bawaan Referensi
              </button>
              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingConfig ? 'Menyimpan...' : 'Simpan Desain Sekolah'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Header Baris 1 (Instansi / Kementerian / Yayasan)
              </label>
              <input
                type="text"
                value={activeConfig.instansi_atas}
                onChange={(e) =>
                  setConfigDraft((d) => (d ? { ...d, instansi_atas: e.target.value } : d))
                }
                placeholder="KEMENTERIAN AGAMA KABUPATEN TULUNGAGUNG"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Header Baris 2 (Nama Sekolah / Madrasah)
              </label>
              <input
                type="text"
                value={activeConfig.nama_sekolah}
                onChange={(e) =>
                  setConfigDraft((d) => (d ? { ...d, nama_sekolah: e.target.value } : d))
                }
                placeholder="MADRASAH ALIYAH UNGGULAN"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Header Baris 3 (Alamat Singkat Sekolah)
              </label>
              <input
                type="text"
                value={activeConfig.alamat_baris}
                onChange={(e) =>
                  setConfigDraft((d) => (d ? { ...d, alamat_baris: e.target.value } : d))
                }
                placeholder="Suruhan Lor – Bandung – Tulungagung"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jabatan Penandatangan
              </label>
              <input
                type="text"
                value={activeConfig.label_kepala}
                onChange={(e) =>
                  setConfigDraft((d) => (d ? { ...d, label_kepala: e.target.value } : d))
                }
                placeholder="Kepala Madrasah"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Kepala Sekolah / Madrasah
              </label>
              <input
                type="text"
                value={activeConfig.nama_kepala}
                onChange={(e) =>
                  setConfigDraft((d) => (d ? { ...d, nama_kepala: e.target.value } : d))
                }
                placeholder="Eris Siswanto, S.Pd."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Label Nomor Induk
                </label>
                <select
                  value={activeConfig.nomor_induk_mode}
                  onChange={(e) =>
                    setConfigDraft((d) =>
                      d ? { ...d, nomor_induk_mode: e.target.value as any } : d
                    )
                  }
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="AUTO_NISN_NIS">Otomatis (NISN / NIS)</option>
                  <option value="NISN">Selalu NISN</option>
                  <option value="NIS">Selalu NIS</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Logo Sisi Belakang
                </label>
                <select
                  value={activeConfig.mode_logo_belakang}
                  onChange={(e) =>
                    setConfigDraft((d) => {
                      if (!d) return d;
                      const mode = e.target.value as KartuPelajarConfig['mode_logo_belakang'];
                      const eff =
                        mode === 'KEMENAG'
                          ? ''
                          : mode === 'LOGO_SEKOLAH'
                            ? d.logo_kartu_path || d.profil_logo_path
                            : d.logo_kartu_path ||
                              (['MA', 'MTS', 'MI', 'ULA', 'WST'].includes(d.jenjang_kode.toUpperCase())
                                ? ''
                                : d.profil_logo_path);
                      return { ...d, mode_logo_belakang: mode, effective_logo_path: eff };
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="AUTO">Otomatis Sesuai Jenjang</option>
                  <option value="KEMENAG">Lambang Kemenag</option>
                  <option value="LOGO_SEKOLAH">Logo Sekolah Unggahan</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-slate-100 items-center">
            <div className="flex items-center gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Hijau Utama
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={activeConfig.warna_utama}
                    onChange={(e) =>
                      setConfigDraft((d) => (d ? { ...d, warna_utama: e.target.value } : d))
                    }
                    className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono text-slate-600">{activeConfig.warna_utama}</span>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Hijau Aksen
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={activeConfig.warna_aksen}
                    onChange={(e) =>
                      setConfigDraft((d) => (d ? { ...d, warna_aksen: e.target.value } : d))
                    }
                    className="w-8 h-8 rounded border border-slate-300 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono text-slate-600">{activeConfig.warna_aksen}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-slate-700">Logo Belakang Khusus Kartu</span>
              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploadingField === 'logo_kartu_path' ? 'Mengunggah...' : 'Unggah Logo Sekolah'}
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => handleUploadConfigAsset('logo_kartu_path', e.target.files?.[0])}
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">Stempel Sekolah</span>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeConfig.tampilkan_stempel}
                    onChange={(e) =>
                      setConfigDraft((d) =>
                        d ? { ...d, tampilkan_stempel: e.target.checked } : d
                      )
                    }
                  />
                  Tampil
                </label>
              </div>
              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploadingField === 'stempel_kartu_path' ? 'Mengunggah...' : 'Unggah Scan Stempel'}
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => handleUploadConfigAsset('stempel_kartu_path', e.target.files?.[0])}
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">Scan TTD Kepala</span>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeConfig.tampilkan_ttd}
                    onChange={(e) =>
                      setConfigDraft((d) => (d ? { ...d, tampilkan_ttd: e.target.checked } : d))
                    }
                  />
                  Tampil
                </label>
              </div>
              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploadingField === 'ttd_kartu_path' ? 'Mengunggah...' : 'Unggah Scan TTD'}
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => handleUploadConfigAsset('ttd_kartu_path', e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        </form>
      )}

      {/* Live Preview Showcase: Front & Back Side-by-Side Matching Reference */}
      {activeConfig && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Pratinjau Kartu Pelajar (Depan &amp; Belakang · Standar CR80 85,6 × 54 mm)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isShowingSample
                  ? 'Menampilkan contoh data referensi karena belum ada data siswa di sekolah & tahun ajaran ini.'
                  : `${activePreviewStudent.nama} · ${
                      activePreviewStudent.nama_kelas || 'Tanpa Kelas'
                    } · ${activePreviewStudent.nisn || activePreviewStudent.nis || '-'}`}
              </p>
            </div>

            {!isShowingSample && (
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                    <Camera className="w-3.5 h-3.5 text-emerald-700" />
                    {uploadingPhotoRowId === activePreviewStudent.id
                      ? 'Mengunggah...'
                      : activePreviewStudent.foto_path
                        ? 'Ganti Pas Foto'
                        : 'Unggah Pas Foto'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) handleQuickPhotoUploadForStudent(activePreviewStudent.id, f);
                      }}
                    />
                  </label>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEditStudentModal(activePreviewStudent)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit Data Siswa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPdfPreview([activePreviewStudent.id], false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Kartu Ini
                </button>
                <button
                  type="button"
                  onClick={() => openPdfPreview([activePreviewStudent.id], true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-emerald-800 text-emerald-900 hover:bg-emerald-50 rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh PDF Individual
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 bg-slate-50 p-4 sm:p-5 rounded-lg border border-slate-200">
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-slate-600 flex items-center justify-between">
                <span>Sisi Depan Kartu</span>
                <span className="font-mono text-slate-400">85.6 × 54.0 mm</span>
              </div>
              <div className="bg-white shadow-sm">
                <KartuPelajarFrontSvg student={activePreviewStudent} config={activeConfig} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-slate-600 flex items-center justify-between">
                <span>Sisi Belakang Kartu</span>
                <span className="font-mono text-slate-400">85.6 × 54.0 mm</span>
              </div>
              <div className="bg-white shadow-sm">
                <KartuPelajarBackSvg config={activeConfig} />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Batch Print Toolbar & Student Data Management Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Filter & Batch Print Controls */}
        <div className="p-4 border-b border-slate-200 space-y-3 bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[210px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama, NISN, NIS, atau alamat..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <select
                value={filterKelas}
                onChange={(e) => setFilterKelas(e.target.value)}
                aria-label="Filter Kelas"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium"
              >
                <option value="">Semua Kelas / Rombel</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nama_kelas} ({c.tingkat})
                  </option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                aria-label="Filter Status Siswa"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium"
              >
                <option value="AKTIF">Status: Aktif</option>
                <option value="LULUS">Status: Lulus</option>
                <option value="PINDAH">Status: Pindah</option>
                <option value="SEMUA">Semua Status</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50 whitespace-nowrap"
              >
                {allFilteredSelected ? 'Batal Pilih Semua' : 'Pilih Semua'}
              </button>
              <button
                type="button"
                onClick={handleSelectWithPhoto}
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50 whitespace-nowrap"
              >
                Pilih Berfoto
              </button>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Reset Pilihan ({selectedIds.length})
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/80 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-700">Tata Letak Cetak F4:</span>
                <select
                  value={layoutMode}
                  onChange={(e) => setLayoutMode(e.target.value as any)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white font-medium"
                >
                  <option value="paired">Depan &amp; Belakang Berdampingan (4 Pasang/Hal)</option>
                  <option value="duplex">Bolak-Balik Duplex F4 (8 Kartu/Hal)</option>
                  <option value="front_only">Sisi Depan Saja (8 Kartu/Hal)</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCutBorder}
                  onChange={(e) => setShowCutBorder(e.target.checked)}
                />
                <span>Garis tepi potong</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={batchTargetIds.length === 0}
                onClick={() => openPdfPreview(batchTargetIds, false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#3B449B] hover:bg-[#2F3782] disabled:opacity-50 text-white whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Pratinjau Cetak Massal ({batchTargetIds.length})
              </button>
              <button
                type="button"
                disabled={batchTargetIds.length === 0}
                onClick={() => openPdfPreview(batchTargetIds, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-800 text-emerald-900 bg-white hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh PDF ({batchTargetIds.length})
              </button>
            </div>
          </div>
        </div>

        {/* Table of Students */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="w-10 px-4 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={handleSelectAllFiltered}
                    aria-label="Pilih semua siswa pada daftar"
                  />
                </th>
                <th className="px-3 py-3 text-left font-semibold">Pas Foto</th>
                <th className="px-3 py-3 text-left font-semibold">NISN / NIS</th>
                <th className="px-3 py-3 text-left font-semibold">Nama &amp; TTL</th>
                <th className="px-3 py-3 text-left font-semibold">Kelas</th>
                <th className="px-3 py-3 text-left font-semibold">Alamat Kartu</th>
                <th className="px-3 py-3 text-left font-semibold">Kesiapan</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-xs text-slate-500">
                    Memuat daftar siswa sekolah...
                  </td>
                </tr>
              ) : filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center space-y-2">
                    <div className="text-xs text-slate-500">
                      Belum ada data siswa yang cocok pada filter ini untuk {activeJenjang?.nama_singkat} TA{' '}
                      {activeTahun}.
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={openAddStudentModal}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#3B449B] text-white hover:bg-[#2F3782]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tambah Data Siswa Pertama
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredStudents.map((s) => {
                  const isPreview = s.id === activePreviewStudent.id && !isShowingSample;
                  const isChecked = selectedIds.includes(s.id);
                  return (
                    <tr
                      key={s.id}
                      onClick={() => setPreviewStudentId(s.id)}
                      className={`cursor-pointer transition-colors ${
                        isPreview ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td
                        className="px-4 py-2.5 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(s.id)}
                          aria-label={`Pilih ${s.nama}`}
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="w-9 h-12 rounded border border-slate-200 overflow-hidden bg-red-600 shrink-0">
                          {s.foto_path ? (
                            <ProtectedImage
                              src={`/storage/${s.foto_path}`}
                              alt={s.nama}
                              className="w-full h-full object-cover"
                              fallback={
                                <div className="w-full h-full flex items-center justify-center text-[9px] font-bold text-white">
                                  FOTO
                                </div>
                              }
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[9px] font-bold text-white/90 text-center leading-tight px-0.5">
                              No Foto
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">{s.nisn || '-'}</div>
                        <div className="text-[11px] text-slate-500">NIS: {s.nis || '-'}</div>
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        <div className="font-semibold text-slate-900">{s.nama}</div>
                        <div className="text-slate-500">
                          {s.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki'} ·{' '}
                          {formatTtlClient(s.tempat_lahir, s.tanggal_lahir)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-medium text-slate-700">
                        {s.nama_kelas || '-'}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[240px] truncate">
                        {formatAlamatClient(s)}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {s.foto_path ? (
                          <span className="font-semibold text-emerald-800">Siap Cetak</span>
                        ) : (
                          <span className="font-medium text-amber-700">Foto Belum Ada</span>
                        )}
                      </td>
                      <td
                        className="px-4 py-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                rowPhotoTargetIdRef.current = s.id;
                                rowPhotoInputRef.current?.click();
                              }}
                              disabled={uploadingPhotoRowId === s.id}
                              className="p-1.5 text-slate-600 hover:text-emerald-800 hover:bg-emerald-50 rounded"
                              title="Unggah / Ganti Pas Foto"
                            >
                              {uploadingPhotoRowId === s.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <ImagePlus className="w-4 h-4" />
                              )}
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditStudentModal(s)}
                              className="p-1.5 text-slate-600 hover:text-[#3B449B] hover:bg-indigo-50 rounded"
                              title="Ubah Data Kartu Siswa"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openPdfPreview([s.id], false)}
                            className="p-1.5 text-emerald-800 hover:bg-emerald-50 rounded"
                            title="Pratinjau & Cetak 1 Kartu"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openPdfPreview([s.id], true)}
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                            title="Unduh PDF 1 Kartu"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStudent(s)}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                              title="Hapus Data Siswa"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Student Modal */}
      {studentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSaveStudent}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {editingStudent ? `Edit Data Kartu Pelajar — ${editingStudent.nama}` : 'Tambah Siswa Baru untuk Kartu Pelajar'}
              </h3>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex items-center gap-4 pb-3 border-b border-slate-100">
                <div className="w-16 h-20 rounded border border-slate-300 bg-red-600 overflow-hidden shrink-0">
                  {studentForm.foto_path ? (
                    <ProtectedImage
                      src={`/storage/${studentForm.foto_path}`}
                      alt="Pas Foto Siswa"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-white text-center px-1">
                      Pas Foto
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-800">Pas Foto Resmi Siswa (Rasio 3×4)</div>
                  <p className="text-[11px] text-slate-500">
                    Disarankan foto berlatar belakang merah format JPG/PNG agar persis dengan desain kartu referensi.
                  </p>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingField === 'modal_foto' ? 'Mengunggah...' : 'Unggah / Ganti Foto'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handleUploadModalStudentPhoto(e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap Siswa</label>
                  <input
                    type="text"
                    value={studentForm.nama}
                    onChange={(e) => setStudentForm((f) => ({ ...f, nama: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NISN</label>
                  <input
                    type="text"
                    value={studentForm.nisn}
                    onChange={(e) => setStudentForm((f) => ({ ...f, nisn: e.target.value }))}
                    placeholder="0053774425"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    NIS Sekolah (kosongkan untuk otomatis)
                  </label>
                  <input
                    type="text"
                    value={studentForm.nis}
                    onChange={(e) => setStudentForm((f) => ({ ...f, nis: e.target.value }))}
                    placeholder="AUTO"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                  <input
                    type="text"
                    value={studentForm.tempat_lahir}
                    onChange={(e) => setStudentForm((f) => ({ ...f, tempat_lahir: e.target.value }))}
                    placeholder="Tulungagung"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                  <input
                    type="date"
                    value={studentForm.tanggal_lahir}
                    onChange={(e) => setStudentForm((f) => ({ ...f, tanggal_lahir: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                  <select
                    value={studentForm.jenis_kelamin}
                    onChange={(e) => setStudentForm((f) => ({ ...f, jenis_kelamin: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="L">Laki-laki</option>
                    <option value="P">Perempuan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas / Rombel</label>
                  <select
                    value={studentForm.kelas_id}
                    onChange={(e) => setStudentForm((f) => ({ ...f, kelas_id: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Tanpa Kelas --</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nama_kelas} ({c.tingkat})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Jalan / Dusun</label>
                  <input
                    type="text"
                    value={studentForm.alamat}
                    onChange={(e) => setStudentForm((f) => ({ ...f, alamat: e.target.value }))}
                    placeholder="Ds. Campurdarat"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Desa / Kelurahan</label>
                  <input
                    type="text"
                    value={studentForm.desa}
                    onChange={(e) => setStudentForm((f) => ({ ...f, desa: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kecamatan</label>
                  <input
                    type="text"
                    value={studentForm.kecamatan}
                    onChange={(e) => setStudentForm((f) => ({ ...f, kecamatan: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kabupaten / Kota</label>
                  <input
                    type="text"
                    value={studentForm.kabupaten}
                    onChange={(e) => setStudentForm((f) => ({ ...f, kabupaten: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status Siswa</label>
                  <select
                    value={studentForm.status}
                    onChange={(e) => setStudentForm((f) => ({ ...f, status: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="AKTIF">AKTIF</option>
                    <option value="LULUS">LULUS</option>
                    <option value="PINDAH">PINDAH</option>
                    <option value="NONAKTIF">NONAKTIF</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingStudent}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#3B449B] hover:bg-[#2F3782] text-white disabled:opacity-50"
              >
                {savingStudent ? 'Menyimpan...' : 'Simpan Data Siswa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PDF Print Preview Modal */}
      {pdfModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-300 rounded-lg shadow-2xl w-full max-w-5xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-3 bg-[#3B449B] text-white flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-bold truncate">{pdfModalTitle}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pdfObjectUrl}
                  onClick={() => pdfIframeRef.current?.contentWindow?.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-[#3B449B] text-xs font-bold rounded hover:bg-indigo-50 disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Sekarang
                </button>
                <a
                  href={pdfObjectUrl || '#'}
                  download={pdfFilename}
                  onClick={(e) => {
                    if (!pdfObjectUrl) e.preventDefault();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh PDF
                </a>
                <button
                  type="button"
                  onClick={() => setPdfModalOpen(false)}
                  className="p-1.5 text-indigo-100 hover:text-white rounded hover:bg-white/15"
                  aria-label="Tutup Pratinjau PDF"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {pdfLoading || !pdfObjectUrl ? (
              <div className="h-[74vh] flex flex-col items-center justify-center bg-slate-100 text-slate-600 gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-[#3B449B]" />
                <span className="text-xs font-medium">Menyusun dokumen PDF Kartu Pelajar resolusi cetak...</span>
              </div>
            ) : (
              <iframe
                ref={pdfIframeRef}
                src={pdfObjectUrl}
                title={pdfModalTitle}
                className="w-full h-[76vh] bg-slate-100"
              />
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset Desain Kartu Pelajar"
        message={`Kembalikan warna, teks kop, dan pengaturan kartu pelajar ${activeJenjang?.nama_singkat} ke bawaan standar referensi hijau?`}
        confirmLabel="Ya, Reset"
        danger={false}
        onConfirm={handleResetConfig}
        onCancel={() => setConfirmResetOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteStudent)}
        title="Hapus Data Siswa"
        message={`Hapus permanen data siswa "${confirmDeleteStudent?.nama || ''}" dari daftar sekolah ini?`}
        confirmLabel="Ya, Hapus"
        danger={true}
        onConfirm={handleDeleteStudent}
        onCancel={() => setConfirmDeleteStudent(null)}
      />
    </div>
  );
}
