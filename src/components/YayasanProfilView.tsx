import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  Landmark,
  Link2,
  Plus,
  RefreshCw,
  Save,
  School,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { RowActionMenu, type RowActionItem } from './RowActionMenu';
import { apiFetch, downloadAuthFile, uploadYayasanFile } from '../lib/api';
import type {
  AuthUser,
  JenjangInfo,
  MenuKey,
  YayasanDetailResponse,
  YayasanDokumen,
  YayasanDokumenKategori,
  YayasanPengurus,
  YayasanProfil,
} from '../types';
import { ProtectedImage, ProtectedPdfFrame } from './ProtectedMedia';

interface Props {
  user: AuthUser;
  jenjangList: JenjangInfo[];
  refreshSignal: number;
  onChanged: () => void;
  onOpenLembaga?: (jenjangId: number, targetMenu?: MenuKey) => void;
}

type TabKey = 'identitas' | 'pengurus' | 'lembaga' | 'dokumen' | 'profil_program';

const DEFAULT_PROFIL: YayasanProfil = {
  nama_lengkap: '',
  singkatan: '',
  no_akta_pendirian: '',
  tanggal_akta_pendirian: '',
  nama_notaris: '',
  no_sk_kemenkumham: '',
  npwp_yayasan: '',
  nib: '',
  alamat_lengkap: '',
  desa_kelurahan: '',
  kecamatan: '',
  kabupaten_kota: '',
  provinsi: '',
  kode_pos: '',
  no_telepon_wa: '',
  email_resmi: '',
  website_medsos: '',
  tempat_penetapan_sk: '',
  nama_ketua_yayasan: '',
  kop_yayasan_path: '',
  logo_yayasan_path: '',
  stempel_yayasan_path: '',
  sejarah_pendirian: '',
  latar_belakang: '',
  visi: '',
  misi: '',
  tujuan: '',
  struktur_organisasi: '',
  bagan_struktur_path: '',
  program_kerja_tahunan: '',
  program_unggulan: '',
  kerja_sama_instansi: '',
  prestasi_yayasan: '',
};

const JABATAN_PRESETS = [
  'Ketua Pembina',
  'Anggota Pembina',
  'Ketua Pengurus',
  'Sekretaris',
  'Bendahara',
  'Ketua Pengawas',
];

const DOKUMEN_CHECKLIST: Array<{
  kategori: YayasanDokumenKategori;
  label: string;
  required: boolean;
  unitScoped: boolean;
  hint: string;
}> = [
  { kategori: 'AKTA_PENDIRIAN', label: 'Akta Pendirian Yayasan', required: true, unitScoped: false, hint: 'Salinan akta notaris pendirian yayasan' },
  { kategori: 'SK_KEMENKUMHAM', label: 'SK Pengesahan Badan Hukum Kemenkumham', required: true, unitScoped: false, hint: 'SK AHU Kemenkumham RI' },
  { kategori: 'AKTA_PERUBAHAN', label: 'Akta Perubahan (jika ada)', required: false, unitScoped: false, hint: 'Akta perubahan pengurus atau anggaran dasar' },
  { kategori: 'SK_KEPENGURUSAN', label: 'SK Kepengurusan Yayasan', required: true, unitScoped: false, hint: 'SK Pembina / Pengurus / Pengawas aktif' },
  { kategori: 'NPWP', label: 'NPWP Yayasan', required: true, unitScoped: false, hint: 'Kartu/Surat NPWP atas nama yayasan' },
  { kategori: 'NIB', label: 'NIB (Nomor Induk Berusaha)', required: false, unitScoped: false, hint: 'NIB OSS jika diperlukan' },
  { kategori: 'REKENING_BANK', label: 'Rekening Bank Atas Nama Yayasan', required: true, unitScoped: false, hint: 'Buku tabungan / referensi bank resmi yayasan' },
  { kategori: 'SERTIFIKAT_TANAH', label: 'Sertifikat Tanah / Bukti Hak Penggunaan', required: true, unitScoped: false, hint: 'SHM / Wakaf / Akta Hibah / Sewa pakai lahan' },
  { kategori: 'IZIN_OPERASIONAL', label: 'Dokumen Izin Operasional Lembaga Pendidikan', required: true, unitScoped: true, hint: 'Izin operasional tiap sekolah / madrasah dinaungi' },
  { kategori: 'AKREDITASI', label: 'Dokumen Akreditasi Sekolah / Lembaga', required: false, unitScoped: true, hint: 'Sertifikat akreditasi BAN-PDM / BAN-S/M per unit' },
  { kategori: 'STRUKTUR_ORGANISASI', label: 'Bagan / SK Struktur Organisasi', required: false, unitScoped: false, hint: 'Struktur organisasi yayasan & unit' },
  { kategori: 'LAINNYA', label: 'Dokumen Legalitas Pendukung Lainnya', required: false, unitScoped: false, hint: 'MoU, piagam, atau surat keterangan lainnya' },
];

const KATEGORI_LABEL_MAP: Record<string, string> = Object.fromEntries(
  DOKUMEN_CHECKLIST.map((d) => [d.kategori, d.label])
);

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function YayasanProfilView({
  user,
  jenjangList,
  refreshSignal,
  onChanged,
  onOpenLembaga,
}: Props) {
  const isSuperAdmin = user.role === 'SUPER_ADMIN_YAYASAN';
  const canUploadUnitDoc = isSuperAdmin || ['ADMIN', 'SEKRETARIS'].includes(user.role);

  const [tab, setTab] = useState<TabKey>('identitas');
  const [detail, setDetail] = useState<YayasanDetailResponse | null>(null);
  const [profilForm, setProfilForm] = useState<YayasanProfil>(DEFAULT_PROFIL);
  const [loading, setLoading] = useState(true);
  const [savingProfil, setSavingProfil] = useState(false);
  const [syncingUnits, setSyncingUnits] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Pengurus modal/form
  const [pengurusModalOpen, setPengurusModalOpen] = useState(false);
  const [editingPengurus, setEditingPengurus] = useState<YayasanPengurus | null>(null);
  const [pengurusForm, setPengurusForm] = useState({
    jabatan: 'Ketua Pengurus',
    nama: '',
    nik: '',
    alamat: '',
    no_hp: '',
    urutan: 3,
    aktif: 1,
  });
  const [busyPengurus, setBusyPengurus] = useState(false);

  // Dokumen modal & filter
  const [dokModalOpen, setDokModalOpen] = useState(false);
  const [editingDok, setEditingDok] = useState<YayasanDokumen | null>(null);
  const [dokFilterKategori, setDokFilterKategori] = useState<string>('SEMUA');
  const [dokFilterJenjang, setDokFilterJenjang] = useState<string>('');
  const [dokForm, setDokForm] = useState<{
    kategori_dokumen: YayasanDokumenKategori;
    jenjang_id: string;
    judul_dokumen: string;
    nomor_dokumen: string;
    tanggal_dokumen: string;
    tanggal_berlaku_sampai: string;
    nama_file: string;
    lokasi_file: string;
    ukuran_bytes: number;
    keterangan: string;
  }>({
    kategori_dokumen: 'AKTA_PENDIRIAN',
    jenjang_id: '',
    judul_dokumen: '',
    nomor_dokumen: '',
    tanggal_dokumen: '',
    tanggal_berlaku_sampai: '',
    nama_file: '',
    lokasi_file: '',
    ukuran_bytes: 0,
    keterangan: '',
  });
  const [uploadingDok, setUploadingDok] = useState(false);
  const [savingDok, setSavingDok] = useState(false);

  // Preview & confirm delete
  const [previewDok, setPreviewDok] = useState<YayasanDokumen | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'pengurus' | 'dokumen';
    id: number;
    label: string;
  } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<YayasanDetailResponse>('/api/yayasan/detail');
      setDetail(res);
      setProfilForm({ ...DEFAULT_PROFIL, ...(res.profil || {}) });
    } catch (e: any) {
      setMsg({ type: 'err', text: e.message || 'Gagal memuat detail data yayasan.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal]);

  const handleSaveProfil = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isSuperAdmin) return;
    setSavingProfil(true);
    setMsg(null);
    try {
      const updated = await apiFetch<YayasanProfil>('/api/yayasan/profil', {
        method: 'PUT',
        body: JSON.stringify(profilForm),
      });
      setProfilForm({ ...DEFAULT_PROFIL, ...updated });
      setMsg({
        type: 'ok',
        text: 'Data Yayasan berhasil disimpan dan otomatis tersinkron ke seluruh lembaga pendidikan yang dinaungi.',
      });
      await load();
      onChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal menyimpan profil yayasan.' });
    } finally {
      setSavingProfil(false);
    }
  };

  const handleSyncUnits = async () => {
    if (!isSuperAdmin) return;
    setSyncingUnits(true);
    setMsg(null);
    try {
      await apiFetch('/api/yayasan/sync-units', { method: 'POST' });
      setMsg({
        type: 'ok',
        text: 'Identitas Yayasan dan pengurus berhasil disinkronkan ke seluruh lembaga pendidikan & Data Induk Orang.',
      });
      await load();
      onChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal menyinkronkan data yayasan.' });
    } finally {
      setSyncingUnits(false);
    }
  };

  const handleUploadProfilAsset = async (
    field: 'kop_yayasan_path' | 'logo_yayasan_path' | 'stempel_yayasan_path' | 'bagan_struktur_path',
    file?: File
  ) => {
    if (!file || !isSuperAdmin) return;
    setMsg(null);
    try {
      const res = await uploadYayasanFile(file, { sub: 'aset' });
      setProfilForm((prev) => ({ ...prev, [field]: res.lokasi_file }));
      setMsg({
        type: 'ok',
        text: `File "${file.name}" berhasil diunggah. Klik tombol Simpan Data Yayasan untuk menerapkan ke semua lembaga.`,
      });
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal mengunggah berkas aset yayasan.' });
    }
  };

  // ==================== PENGURUS HANDLERS ====================
  const openAddPengurus = (presetJabatan?: string) => {
    setEditingPengurus(null);
    const jab = presetJabatan || 'Ketua Pengurus';
    const orderIdx = JABATAN_PRESETS.indexOf(jab);
    setPengurusForm({
      jabatan: jab,
      nama: '',
      nik: '',
      alamat: profilForm.alamat_lengkap || '',
      no_hp: '',
      urutan: orderIdx >= 0 ? orderIdx + 1 : 10,
      aktif: 1,
    });
    setPengurusModalOpen(true);
  };

  const openEditPengurus = (p: YayasanPengurus) => {
    setEditingPengurus(p);
    setPengurusForm({
      jabatan: p.jabatan,
      nama: p.nama,
      nik: p.nik || '',
      alamat: p.alamat || '',
      no_hp: p.no_hp || '',
      urutan: p.urutan || 10,
      aktif: p.aktif ? 1 : 0,
    });
    setPengurusModalOpen(true);
  };

  const handleSavePengurus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setBusyPengurus(true);
    setMsg(null);
    try {
      if (editingPengurus) {
        await apiFetch(`/api/yayasan/pengurus/${editingPengurus.id}`, {
          method: 'PUT',
          body: JSON.stringify(pengurusForm),
        });
        setMsg({ type: 'ok', text: `Data pengurus "${pengurusForm.nama}" (${pengurusForm.jabatan}) diperbarui.` });
      } else {
        await apiFetch('/api/yayasan/pengurus', {
          method: 'POST',
          body: JSON.stringify(pengurusForm),
        });
        setMsg({ type: 'ok', text: `Pengurus baru "${pengurusForm.nama}" (${pengurusForm.jabatan}) berhasil ditambahkan & dikorelasikan.` });
      }
      setPengurusModalOpen(false);
      await load();
      onChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal menyimpan data pengurus yayasan.' });
    } finally {
      setBusyPengurus(false);
    }
  };

  // ==================== DOKUMEN HANDLERS ====================
  const openUploadDokModal = (presetKat?: YayasanDokumenKategori, presetJenjangId?: number) => {
    const allowedDefaultJenjang =
      presetJenjangId ||
      (!isSuperAdmin ? user.jenjang_id || user.allowed_jenjang_ids?.[0] || '' : '');
    const kat: YayasanDokumenKategori = presetKat || (isSuperAdmin ? 'AKTA_PENDIRIAN' : 'IZIN_OPERASIONAL');
    const defLabel = KATEGORI_LABEL_MAP[kat] || 'Dokumen Legalitas';
    setEditingDok(null);
    setDokForm({
      kategori_dokumen: kat,
      jenjang_id: ['IZIN_OPERASIONAL', 'AKREDITASI'].includes(kat) ? String(allowedDefaultJenjang || '') : '',
      judul_dokumen: defLabel,
      nomor_dokumen: '',
      tanggal_dokumen: '',
      tanggal_berlaku_sampai: '',
      nama_file: '',
      lokasi_file: '',
      ukuran_bytes: 0,
      keterangan: '',
    });
    setDokModalOpen(true);
  };

  const openEditDokModal = (d: YayasanDokumen) => {
    setEditingDok(d);
    setDokForm({
      kategori_dokumen: d.kategori_dokumen,
      jenjang_id: d.jenjang_id ? String(d.jenjang_id) : '',
      judul_dokumen: d.judul_dokumen,
      nomor_dokumen: d.nomor_dokumen || '',
      tanggal_dokumen: d.tanggal_dokumen || '',
      tanggal_berlaku_sampai: d.tanggal_berlaku_sampai || '',
      nama_file: d.nama_file,
      lokasi_file: d.lokasi_file,
      ukuran_bytes: d.ukuran_bytes || 0,
      keterangan: d.keterangan || '',
    });
    setDokModalOpen(true);
  };

  const handleUploadDokFile = async (file?: File) => {
    if (!file) return;
    setUploadingDok(true);
    setMsg(null);
    try {
      const targetJenjang = dokForm.jenjang_id ? Number(dokForm.jenjang_id) : user.jenjang_id;
      const res = await uploadYayasanFile(file, {
        sub: dokForm.kategori_dokumen.toLowerCase(),
        kategori: dokForm.kategori_dokumen,
        jenjangId: targetJenjang,
      });
      setDokForm((prev) => ({
        ...prev,
        nama_file: res.nama_file,
        lokasi_file: res.lokasi_file,
        ukuran_bytes: res.ukuran_bytes,
      }));
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal mengunggah berkas dokumen.' });
    } finally {
      setUploadingDok(false);
    }
  };

  const handleSaveDok = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDok(true);
    setMsg(null);
    try {
      const payload = {
        ...dokForm,
        jenjang_id: dokForm.jenjang_id ? Number(dokForm.jenjang_id) : null,
      };
      if (editingDok) {
        await apiFetch(`/api/yayasan/dokumen/${editingDok.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Dokumen "${dokForm.judul_dokumen}" berhasil diperbarui.` });
      } else {
        await apiFetch('/api/yayasan/dokumen', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Dokumen "${dokForm.judul_dokumen}" berhasil diunggah dan diarsipkan.` });
      }
      setDokModalOpen(false);
      await load();
      onChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal menyimpan dokumen legalitas.' });
    } finally {
      setSavingDok(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setMsg(null);
    try {
      if (confirmDelete.type === 'pengurus') {
        await apiFetch(`/api/yayasan/pengurus/${confirmDelete.id}`, { method: 'DELETE' });
        setMsg({ type: 'ok', text: `Pengurus "${confirmDelete.label}" telah dihapus.` });
      } else {
        await apiFetch(`/api/yayasan/dokumen/${confirmDelete.id}`, { method: 'DELETE' });
        setMsg({ type: 'ok', text: `Dokumen "${confirmDelete.label}" telah dihapus.` });
      }
      setConfirmDelete(null);
      await load();
      onChanged();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message || 'Gagal menghapus data.' });
      setConfirmDelete(null);
    }
  };

  if (loading && !detail) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  const pengurusList = detail?.pengurus || [];
  const dokumenList = detail?.dokumen || [];
  const lembagaList = detail?.lembaga || [];
  const audit = detail?.auditKorelasi;

  const filteredDokumen = dokumenList.filter((d) => {
    if (dokFilterKategori !== 'SEMUA' && d.kategori_dokumen !== dokFilterKategori) return false;
    if (dokFilterJenjang && String(d.jenjang_id || '') !== dokFilterJenjang) return false;
    return true;
  });

  const accessibleUnits = isSuperAdmin
    ? jenjangList
    : jenjangList.filter((j) => (user.allowed_jenjang_ids || [user.jenjang_id]).includes(j.id));

  const tabs: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }> = [
    { key: 'identitas', label: 'Identitas Yayasan', icon: Landmark },
    { key: 'pengurus', label: 'Data Pengurus Yayasan', icon: Users, badge: String(pengurusList.filter((p) => p.aktif).length) },
    { key: 'lembaga', label: 'Lembaga Dinaungi', icon: School, badge: String(lembagaList.length) },
    { key: 'dokumen', label: 'Dokumen Legalitas', icon: FolderOpen, badge: String(dokumenList.length) },
    { key: 'profil_program', label: 'Profil & Program Yayasan', icon: BookOpen },
  ];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Detail Data, Pengurus &amp; Dokumen Legalitas Yayasan
            </h1>
            {profilForm.singkatan && (
              <span className="px-2 py-0.5 text-[11px] font-bold bg-[#3B449B]/10 text-[#3B449B] border border-[#3B449B]/25 rounded">
                {profilForm.singkatan}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pusat data induk yayasan yang otomatis berkorelasi dengan {lembagaList.length} sekolah/lembaga di bawah naungan tanpa input ulang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <button
              type="button"
              disabled={syncingUnits}
              onClick={handleSyncUnits}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#3B449B] bg-white border border-[#3B449B] rounded hover:bg-indigo-50 disabled:opacity-60"
            >
              <Link2 className={`w-3.5 h-3.5 ${syncingUnits ? 'animate-spin' : ''}`} />
              {syncingUnits ? 'Menyinkronkan...' : 'Sinkronkan ke Semua Lembaga'}
            </button>
          )}
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>
      </div>

      {/* Role Notice for non-Super-Admin */}
      {!isSuperAdmin && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-2.5 text-xs text-indigo-950 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#3B449B] shrink-0" />
          <span>
            Mode tampilan terkorelasi dari Yayasan Induk. Perubahan identitas induk yayasan dikelola oleh <strong>Super Admin Yayasan</strong>; Admin/Sekretaris unit dapat mengunggah dokumen <strong>Izin Operasional</strong> dan <strong>Akreditasi</strong> unitnya.
          </span>
        </div>
      )}

      {/* Feedback Banner */}
      {msg && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Correlation & Anti Double-Counting KPI Strip */}
      {audit && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Korelasi Sekolah Dinaungi</div>
            <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">
              {lembagaList.length - audit.unsyncedUnits}/{lembagaList.length} Unit Tersinkron
            </div>
            <div className="text-[11px] text-emerald-800 mt-0.5">
              {audit.unsyncedUnits === 0 ? 'Semua sekolah terhubung otomatis' : `${audit.unsyncedUnits} unit perlu sinkron ulang`}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Pengurus &amp; SDM Unik (Tanpa Duplikasi)</div>
            <div className="text-lg font-bold font-mono text-[#3B449B] mt-0.5">
              {audit.totalOrangUnik} Orang Unik
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {audit.totalPengurusAktif} pengurus · {audit.unikUstadzCount} PTK unik ({audit.penempatanUstadzCount} penugasan)
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Peserta Didik Terkonsolidasi</div>
            <div className="text-lg font-bold font-mono text-slate-900 mt-0.5">
              {audit.unikSantriCount > 0 ? audit.unikSantriCount : audit.penempatanSantriCount} Peserta Didik
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {audit.multiUnitCount} orang aktif lintas-unit (anti double counting)
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-[11px] font-medium text-slate-500">Kelengkapan Legalitas Yayasan</div>
            <div className="text-lg font-bold font-mono text-emerald-900 mt-0.5">
              {audit.coreDocsCompleted}/{audit.coreDocsTotal} Dokumen Inti
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Total {audit.totalDokumen} file arsip legalitas tersimpan
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-1.5 flex flex-wrap gap-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                active ? 'bg-[#3B449B] text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {t.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: IDENTITAS YAYASAN */}
      {tab === 'identitas' && (
        <form onSubmit={handleSaveProfil} className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div>
            <h2 className="text-sm font-bold text-slate-900">1. Identitas &amp; Legalitas Dasar Yayasan</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Isian ini otomatis dipakai pada Kop Surat Yayasan, SK Pengangkatan Guru/Ustadz, Sampul LPJ, dan Profil seluruh sekolah dinaungi.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap Yayasan *</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                required
                value={profilForm.nama_lengkap}
                onChange={(e) => setProfilForm({ ...profilForm, nama_lengkap: e.target.value })}
                placeholder='Contoh: YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”'
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Singkatan Nama Yayasan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.singkatan}
                onChange={(e) => setProfilForm({ ...profilForm, singkatan: e.target.value })}
                placeholder="Contoh: YPS BHAKTI"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Akta Pendirian</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.no_akta_pendirian}
                onChange={(e) => setProfilForm({ ...profilForm, no_akta_pendirian: e.target.value })}
                placeholder="Contoh: No. 4/2016"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Akta Pendirian</label>
              <input
                type="date"
                disabled={!isSuperAdmin}
                value={profilForm.tanggal_akta_pendirian}
                onChange={(e) => setProfilForm({ ...profilForm, tanggal_akta_pendirian: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Notaris</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.nama_notaris}
                onChange={(e) => setProfilForm({ ...profilForm, nama_notaris: e.target.value })}
                placeholder="Nama lengkap & gelar notaris"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor SK Kemenkumham</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.no_sk_kemenkumham}
                onChange={(e) => setProfilForm({ ...profilForm, no_sk_kemenkumham: e.target.value })}
                placeholder="AHU-0023927.AH.01.04.Tahun 2015"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">NPWP Yayasan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.npwp_yayasan}
                onChange={(e) => setProfilForm({ ...profilForm, npwp_yayasan: e.target.value })}
                placeholder="xx.xxx.xxx.x-xxx.xxx"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">NIB (Nomor Induk Berusaha), jika ada</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.nib}
                onChange={(e) => setProfilForm({ ...profilForm, nib: e.target.value })}
                placeholder="Opsional (13 digit NIB OSS)"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Lengkap Yayasan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.alamat_lengkap}
                onChange={(e) => setProfilForm({ ...profilForm, alamat_lengkap: e.target.value })}
                placeholder="Jalan / Dusun / RT RW / Nomor Kantor Sekretariat"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Desa / Kelurahan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.desa_kelurahan}
                onChange={(e) => setProfilForm({ ...profilForm, desa_kelurahan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kecamatan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.kecamatan}
                onChange={(e) => setProfilForm({ ...profilForm, kecamatan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kabupaten / Kota</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.kabupaten_kota}
                onChange={(e) => setProfilForm({ ...profilForm, kabupaten_kota: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Provinsi</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.provinsi}
                onChange={(e) => setProfilForm({ ...profilForm, provinsi: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Pos</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.kode_pos}
                onChange={(e) => setProfilForm({ ...profilForm, kode_pos: e.target.value })}
                placeholder="66274"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Telepon / WhatsApp</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.no_telepon_wa}
                onChange={(e) => setProfilForm({ ...profilForm, no_telepon_wa: e.target.value })}
                placeholder="08xxxxxxxxxx"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Resmi Yayasan</label>
              <input
                type="email"
                disabled={!isSuperAdmin}
                value={profilForm.email_resmi}
                onChange={(e) => setProfilForm({ ...profilForm, email_resmi: e.target.value })}
                placeholder="sekretariat@yayasan.or.id"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Website / Media Sosial</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.website_medsos}
                onChange={(e) => setProfilForm({ ...profilForm, website_medsos: e.target.value })}
                placeholder="https://... atau @yayasanbhakti"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Penetapan SK Yayasan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.tempat_penetapan_sk}
                onChange={(e) => setProfilForm({ ...profilForm, tempat_penetapan_sk: e.target.value })}
                placeholder="Bandung – Tulungagung"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ketua Pengurus / Penandatangan SK Yayasan</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={profilForm.nama_ketua_yayasan}
                onChange={(e) => setProfilForm({ ...profilForm, nama_ketua_yayasan: e.target.value })}
                placeholder="Otomatis tersinkron dengan Ketua Pengurus di tab Data Pengurus"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>
          </div>

          {/* Assets: Kop Surat Yayasan, Logo Yayasan, Stempel Yayasan */}
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">Kop Surat Resmi Yayasan (PNG/JPG)</label>
              <div className="flex items-center gap-3">
                <div className="w-24 h-16 rounded border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {profilForm.kop_yayasan_path ? (
                    <ProtectedImage
                      src={`/storage/${profilForm.kop_yayasan_path}`}
                      alt="Kop Yayasan"
                      className="w-full h-full object-contain"
                      fallback={<span className="text-[10px] text-slate-400">Belum ada</span>}
                    />
                  ) : (
                    <span className="text-[10px] text-slate-400">Belum ada</span>
                  )}
                </div>
                {isSuperAdmin && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Kop
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleUploadProfilAsset('kop_yayasan_path', e.target.files?.[0])}
                    />
                  </label>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">Logo Yayasan (PNG/JPG)</label>
              <div className="flex items-center gap-3">
                <div className="w-16 h-16 rounded border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {profilForm.logo_yayasan_path ? (
                    <ProtectedImage
                      src={`/storage/${profilForm.logo_yayasan_path}`}
                      alt="Logo Yayasan"
                      className="w-full h-full object-contain"
                      fallback={<span className="text-[10px] text-slate-400">Belum ada</span>}
                    />
                  ) : (
                    <span className="text-[10px] text-slate-400">Belum ada</span>
                  )}
                </div>
                {isSuperAdmin && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleUploadProfilAsset('logo_yayasan_path', e.target.files?.[0])}
                    />
                  </label>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">Stempel Yayasan (PNG Transparan)</label>
              <div className="flex items-center gap-3">
                <div className="w-16 h-16 rounded border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {profilForm.stempel_yayasan_path ? (
                    <ProtectedImage
                      src={`/storage/${profilForm.stempel_yayasan_path}`}
                      alt="Stempel Yayasan"
                      className="w-full h-full object-contain"
                      fallback={<span className="text-[10px] text-slate-400">Belum ada</span>}
                    />
                  ) : (
                    <span className="text-[10px] text-slate-400">Belum ada</span>
                  )}
                </div>
                {isSuperAdmin && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Stempel
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleUploadProfilAsset('stempel_yayasan_path', e.target.files?.[0])}
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          {isSuperAdmin && (
            <div className="pt-4 border-t border-slate-200 flex justify-end">
              <button
                type="submit"
                disabled={savingProfil}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {savingProfil ? 'Menyimpan...' : 'Simpan Identitas & Sinkronkan Semua Sekolah'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* TAB 2: DATA PENGURUS YAYASAN */}
      {tab === 'pengurus' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">2. Susunan Organ &amp; Data Pengurus Yayasan</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pembina, Pengurus, dan Pengawas Yayasan. Data pengurus otomatis dikorelasikan dengan Data Induk Orang agar tidak terjadi penghitungan ganda apabila merangkap tugas di sekolah.
                </p>
              </div>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => openAddPengurus()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Pengurus
                </button>
              )}
            </div>

            {/* Quick status strip of core board roles */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {JABATAN_PRESETS.map((jab) => {
                const matched = pengurusList.filter(
                  (p) => p.aktif === 1 && p.jabatan.toLowerCase().includes(jab.toLowerCase())
                );
                return (
                  <div
                    key={jab}
                    className={`border rounded-lg p-2.5 text-xs ${
                      matched.length > 0 ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/50'
                    }`}
                  >
                    <div className="font-bold text-slate-800 truncate">{jab}</div>
                    <div className="text-[11px] text-slate-600 truncate mt-0.5">
                      {matched.length > 0 ? matched.map((m) => m.nama).join(', ') : 'Belum diisi'}
                    </div>
                    {isSuperAdmin && matched.length === 0 && (
                      <button
                        type="button"
                        onClick={() => openAddPengurus(jab)}
                        className="mt-1.5 text-[11px] font-semibold text-[#3B449B] hover:underline"
                      >
                        + Isi {jab}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="w-full max-w-full overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full min-w-[780px] text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold">Jabatan</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Nama Lengkap</th>
                    <th className="px-3 py-2.5 text-left font-semibold">NIK</th>
                    <th className="px-3 py-2.5 text-left font-semibold min-w-[180px] max-w-[240px]">Alamat</th>
                    <th className="px-3 py-2.5 text-left font-semibold">No. HP</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Korelasi Induk</th>
                    {isSuperAdmin && (
                      <th className="sticky right-0 z-10 bg-slate-50 px-3 py-2.5 text-right font-semibold shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                        Aksi
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pengurusList.length === 0 ? (
                    <tr>
                      <td colSpan={isSuperAdmin ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                        Belum ada data pengurus yayasan.
                      </td>
                    </tr>
                  ) : (
                    pengurusList.map((p) => (
                      <tr key={p.id} className={`group hover:bg-slate-50 ${p.aktif ? '' : 'opacity-60'}`}>
                        <td className="px-3 py-2.5 font-semibold text-[#3B449B] whitespace-nowrap">
                          {p.jabatan}
                          {!p.aktif && <span className="ml-1.5 text-[10px] text-slate-500">(Nonaktif)</span>}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900 min-w-[140px]">{p.nama}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">{p.nik || '-'}</td>
                        <td className="px-3 py-2.5 text-slate-600 max-w-[240px]">
                          <div className="line-clamp-2 leading-snug" title={p.alamat || '-'}>
                            {p.alamat || '-'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{p.no_hp || '-'}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {p.kode_yayasan ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 rounded">
                              <Link2 className="w-3 h-3" />
                              {p.kode_yayasan}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Belum ditautkan</span>
                          )}
                        </td>
                        {isSuperAdmin && (
                          <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditPengurus(p)}
                                className="px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded hover:bg-slate-100 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" /> Ubah
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    type: 'pengurus',
                                    id: p.id,
                                    label: `${p.nama} (${p.jabatan})`,
                                  })
                                }
                                className="p-1 text-red-700 border border-red-200 rounded hover:bg-red-50"
                                title="Hapus pengurus"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LEMBAGA PENDIDIKAN YANG DINAUNGI */}
      {tab === 'lembaga' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                3. Data Lembaga Pendidikan yang Dinaungi ({lembagaList.length} Unit)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Seluruh unit sekolah/madrasah otomatis menarik Identitas Yayasan, Ketua Yayasan, dan Kop Surat Yayasan tanpa input ulang.
              </p>
            </div>
            {audit && (
              <div className="text-[11px] bg-slate-50 border border-slate-200 rounded px-3 py-1.5 text-slate-700">
                Anti Double-Counting: <strong>{audit.unikUstadzCount}</strong> PTK unik ({audit.penempatanUstadzCount} penugasan unit) ·{' '}
                <strong>{audit.multiUnitCount}</strong> orang aktif di lebih dari 1 lembaga
              </div>
            )}
          </div>

          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[860px] text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold w-[58px]">Kode</th>
                  <th className="px-3 py-2.5 text-left font-semibold min-w-[210px] max-w-[270px]">Nama Lembaga &amp; ID</th>
                  <th className="px-3 py-2.5 text-left font-semibold min-w-[160px] max-w-[200px]">Kepala &amp; Bendahara</th>
                  <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap w-[62px]">PTK</th>
                  <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap w-[72px]">Siswa</th>
                  <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Legalitas</th>
                  <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Status</th>
                  <th className="sticky right-0 z-10 bg-slate-50 px-3 py-2.5 text-right font-semibold whitespace-nowrap w-[132px] shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.2)]">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {lembagaList.map((l) => (
                  <tr key={l.jenjang_id} className="group hover:bg-slate-50 align-top">
                    <td className="px-3 py-2.5 font-mono font-bold text-[#3B449B] whitespace-nowrap">{l.kode}</td>
                    <td className="px-3 py-2.5 min-w-[210px] max-w-[270px]">
                      <div className="font-semibold text-slate-900 leading-snug">{l.nama_lengkap}</div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate" title={`ID: ${l.nomor_identitas || '-'}${l.tahun_berdiri ? ` · Berdiri ${l.tahun_berdiri}` : ''}`}>
                        ID: {l.nomor_identitas || '-'} {l.tahun_berdiri ? `· ${l.tahun_berdiri}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1" title={l.alamat || '-'}>
                        {l.alamat || '-'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 min-w-[160px] max-w-[200px]">
                      <div className="text-slate-900 font-medium leading-snug line-clamp-1" title={l.nama_kepala || 'Belum diatur'}>
                        {l.nama_kepala || 'Belum diatur'}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1" title={`Bendahara: ${l.nama_bendahara || '-'}`}>
                        Bendahara: {l.nama_bendahara || '-'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">{l.jumlah_ustadz}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">{l.jumlah_santri}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap space-y-1">
                      <div>
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                            l.has_izin_operasional
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {l.has_izin_operasional ? 'Izin: Ada' : 'Izin: Belum'}
                        </span>
                      </div>
                      <div>
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                            l.has_akreditasi
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {l.has_akreditasi ? 'Akred: Ada' : 'Akred: Belum'}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {l.sinkron_yayasan ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 rounded">
                          <CheckCircle2 className="w-3 h-3" /> Tersinkron
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                          Perlu Sinkron
                        </span>
                      )}
                    </td>
                    <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                      <div className="flex flex-col items-end gap-1.5">
                        {isSuperAdmin && onOpenLembaga && (
                          <button
                            type="button"
                            onClick={() => onOpenLembaga(l.jenjang_id, 'profil')}
                            className="w-full px-2.5 py-1 text-[11px] font-semibold bg-[#3B449B] text-white rounded hover:bg-[#2F3782]"
                          >
                            Buka Profil
                          </button>
                        )}
                        {canUploadUnitDoc && (
                          <button
                            type="button"
                            onClick={() => openUploadDokModal('IZIN_OPERASIONAL', l.jenjang_id)}
                            className="w-full px-2.5 py-1 text-[11px] font-semibold border border-[#3B449B] text-[#3B449B] bg-white rounded hover:bg-indigo-50"
                          >
                            + Dokumen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: DOKUMEN LEGALITAS YAYASAN & FORM UPLOAD */}
      {tab === 'dokumen' && (
        <div className="space-y-5">
          {/* Checklist of 10+ Legal Documents */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">4. Dokumen Legalitas Yayasan &amp; Lembaga</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unggah dan arsipkan seluruh dokumen resmi (Akta, Kemenkumham, SK Pengurus, NPWP, NIB, Rekening, Tanah, Izin Operasional, &amp; Akreditasi).
                </p>
              </div>
              {canUploadUnitDoc && (
                <button
                  type="button"
                  onClick={() => openUploadDokModal()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Unggah Dokumen Legalitas
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {DOKUMEN_CHECKLIST.map((item) => {
                const docs = dokumenList.filter((d) => d.kategori_dokumen === item.kategori);
                const hasAny = docs.length > 0;
                const canAddThis = isSuperAdmin || (canUploadUnitDoc && item.unitScoped);
                return (
                  <div
                    key={item.kategori}
                    className={`border rounded-lg p-3.5 flex flex-col justify-between gap-2.5 ${
                      hasAny
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : item.required
                          ? 'border-amber-200 bg-amber-50/40'
                          : 'border-slate-200 bg-slate-50/40'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-bold text-slate-900">{item.label}</div>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 ${
                            hasAny
                              ? 'bg-emerald-100 text-emerald-900'
                              : item.required
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {hasAny ? `${docs.length} File` : item.required ? 'Wajib' : 'Opsional'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1">{item.hint}</div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setDokFilterKategori(item.kategori)}
                        className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:underline"
                      >
                        {hasAny ? 'Filter Arsip' : 'Belum diunggah'}
                      </button>
                      {canAddThis && (
                        <button
                          type="button"
                          onClick={() => openUploadDokModal(item.kategori)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#3B449B] bg-white border border-[#3B449B]/40 rounded hover:bg-indigo-50"
                        >
                          <Upload className="w-3 h-3" />
                          Unggah
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Document Archive Table & Filter */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-[#3B449B]" />
                <h3 className="text-sm font-bold text-slate-900">
                  Arsip Dokumen Terunggah ({filteredDokumen.length})
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={dokFilterKategori}
                  onChange={(e) => setDokFilterKategori(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-medium"
                >
                  <option value="SEMUA">Semua Kategori Dokumen</option>
                  {DOKUMEN_CHECKLIST.map((c) => (
                    <option key={c.kategori} value={c.kategori}>
                      {c.label}
                    </option>
                  ))}
                </select>

                <select
                  value={dokFilterJenjang}
                  onChange={(e) => setDokFilterJenjang(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-medium"
                >
                  <option value="">Semua Lingkup (Yayasan &amp; Unit)</option>
                  {accessibleUnits.map((j) => (
                    <option key={j.id} value={String(j.id)}>
                      Unit: {j.nama_singkat} ({j.kode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="w-full max-w-full overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold min-w-[160px]">Kategori &amp; Unit</th>
                    <th className="px-3 py-2.5 text-left font-semibold min-w-[200px] max-w-[280px]">Judul &amp; Nomor Dokumen</th>
                    <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">Tanggal / Berlaku</th>
                    <th className="px-3 py-2.5 text-left font-semibold min-w-[140px] max-w-[190px]">Berkas</th>
                    <th className="sticky right-0 z-10 bg-slate-50 px-3 py-2.5 text-right font-semibold shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredDokumen.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                        Belum ada dokumen pada filter terpilih.
                      </td>
                    </tr>
                  ) : (
                    filteredDokumen.map((d) => {
                      const canManage =
                        isSuperAdmin ||
                        (canUploadUnitDoc &&
                          ['IZIN_OPERASIONAL', 'AKREDITASI'].includes(d.kategori_dokumen) &&
                          !!d.jenjang_id &&
                          (user.allowed_jenjang_ids || [user.jenjang_id]).includes(d.jenjang_id));
                      const dokMenu: RowActionItem[] = [
                        {
                          label: 'Unduh Berkas',
                          icon: <Download className="w-3.5 h-3.5" />,
                          onClick: () =>
                            downloadAuthFile(`/storage/${d.lokasi_file}`, d.nama_file || 'dokumen_yayasan').catch((e) =>
                              setMsg({ type: 'err', text: e.message || 'Gagal mengunduh berkas.' })
                            ),
                        },
                      ];
                      if (canManage) {
                        dokMenu.push(
                          {
                            label: 'Edit Metadata',
                            icon: <Edit3 className="w-3.5 h-3.5" />,
                            onClick: () => openEditDokModal(d),
                            dividerBefore: true,
                          },
                          {
                            label: 'Hapus Dokumen',
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            tone: 'danger',
                            onClick: () =>
                              setConfirmDelete({
                                type: 'dokumen',
                                id: d.id,
                                label: d.judul_dokumen,
                              }),
                          }
                        );
                      }
                      return (
                        <tr key={d.id} className="group hover:bg-slate-50 align-top">
                          <td className="px-3 py-2.5 min-w-[160px]">
                            <div className="font-semibold text-[#3B449B]">
                              {KATEGORI_LABEL_MAP[d.kategori_dokumen] || d.kategori_dokumen}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={d.jenjang_nama ? `Unit: ${d.jenjang_nama} (${d.jenjang_kode})` : 'Yayasan Induk'}>
                              {d.jenjang_nama ? `${d.jenjang_kode} · ${d.jenjang_nama}` : 'Yayasan Induk'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 min-w-[200px] max-w-[280px]">
                            <div className="font-semibold text-slate-900 line-clamp-2 leading-snug" title={d.judul_dokumen}>
                              {d.judul_dokumen}
                            </div>
                            {d.nomor_dokumen && (
                              <div className="text-[11px] font-mono text-slate-600 mt-0.5 truncate">No: {d.nomor_dokumen}</div>
                            )}
                            {d.keterangan && (
                              <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1" title={d.keterangan}>
                                {d.keterangan}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-mono text-[11px]">
                            <div>Terbit: {d.tanggal_dokumen || '-'}</div>
                            {d.tanggal_berlaku_sampai && (
                              <div className="text-slate-500">s.d. {d.tanggal_berlaku_sampai}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 min-w-[140px] max-w-[190px]">
                            <div className="font-medium text-slate-800 truncate" title={d.nama_file}>
                              {d.nama_file}
                            </div>
                            <div className="text-[11px] text-slate-500">{formatFileSize(d.ukuran_bytes)}</div>
                          </td>
                          <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setPreviewDok(d)}
                                className="px-2 py-1 text-[11px] font-semibold border border-slate-300 bg-white rounded hover:bg-slate-100 inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3" /> Lihat
                              </button>
                              <RowActionMenu items={dokMenu} />
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: PROFIL & PROGRAM YAYASAN */}
      {tab === 'profil_program' && (
        <form onSubmit={handleSaveProfil} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">5. Profil, Sejarah &amp; Program Kerja Yayasan</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dokumentasi lengkap profil kelembagaan, visi-misi, struktur organisasi, program kerja, kerja sama, dan prestasi yayasan beserta sekolah dinaungi.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sejarah Berdirinya Yayasan</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.sejarah_pendirian}
                onChange={(e) => setProfilForm({ ...profilForm, sejarah_pendirian: e.target.value })}
                placeholder="Ceritakan kronologi dan tokoh pendiri yayasan..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Latar Belakang Pendirian</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.latar_belakang}
                onChange={(e) => setProfilForm({ ...profilForm, latar_belakang: e.target.value })}
                placeholder="Latar belakang sosial, pendidikan, dan keagamaan pendirian yayasan..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Visi Yayasan</label>
              <textarea
                rows={3}
                disabled={!isSuperAdmin}
                value={profilForm.visi}
                onChange={(e) => setProfilForm({ ...profilForm, visi: e.target.value })}
                placeholder="Rumusan visi yayasan..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Misi Yayasan</label>
              <textarea
                rows={3}
                disabled={!isSuperAdmin}
                value={profilForm.misi}
                onChange={(e) => setProfilForm({ ...profilForm, misi: e.target.value })}
                placeholder="Daftar poin misi yayasan..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tujuan Yayasan</label>
              <textarea
                rows={3}
                disabled={!isSuperAdmin}
                value={profilForm.tujuan}
                onChange={(e) => setProfilForm({ ...profilForm, tujuan: e.target.value })}
                placeholder="Tujuan strategis di bidang pendidikan, sosial, dan dakwah..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Struktur Organisasi (Uraian)</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.struktur_organisasi}
                onChange={(e) => setProfilForm({ ...profilForm, struktur_organisasi: e.target.value })}
                placeholder="Uraian pembagian tugas Pembina, Pengurus, Pengawas, dan Kepala Unit..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Bagan Struktur Organisasi (Gambar / File)</label>
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2">
                {profilForm.bagan_struktur_path ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-emerald-900 truncate">
                      {profilForm.bagan_struktur_path.split('/').pop()}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthFile(`/storage/${profilForm.bagan_struktur_path}`, 'Bagan_Struktur_Yayasan').catch(
                          () => {}
                        )
                      }
                      className="text-xs font-semibold text-[#3B449B] hover:underline shrink-0"
                    >
                      Unduh Bagan
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Belum ada file bagan struktur organisasi yang diunggah.</div>
                )}
                {isSuperAdmin && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Bagan Struktur (.PNG/.JPG/.PDF)
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.pdf"
                      className="hidden"
                      onChange={(e) => handleUploadProfilAsset('bagan_struktur_path', e.target.files?.[0])}
                    />
                  </label>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Program Kerja Tahunan</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.program_kerja_tahunan}
                onChange={(e) => setProfilForm({ ...profilForm, program_kerja_tahunan: e.target.value })}
                placeholder="Rencana kerja tahunan yayasan & pengawasan unit..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Program Unggulan Pendidikan</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.program_unggulan}
                onChange={(e) => setProfilForm({ ...profilForm, program_unggulan: e.target.value })}
                placeholder="Program tahfidz, kitab kuning, vokasi SMK, paket kesetaraan PKBM, dll..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kerja Sama dengan Instansi Lain</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.kerja_sama_instansi}
                onChange={(e) => setProfilForm({ ...profilForm, kerja_sama_instansi: e.target.value })}
                placeholder="Kemenag, Dinas Pendidikan, Dunia Usaha/Industri (DUDI), Puskesmas, dll..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Prestasi Yayasan &amp; Lembaga Pendidikan</label>
              <textarea
                rows={4}
                disabled={!isSuperAdmin}
                value={profilForm.prestasi_yayasan}
                onChange={(e) => setProfilForm({ ...profilForm, prestasi_yayasan: e.target.value })}
                placeholder="Daftar penghargaan, kejuaraan santri/siswa, dan capaian lembaga..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#3B449B] focus:outline-none disabled:bg-slate-50"
              />
            </div>
          </div>

          {isSuperAdmin && (
            <div className="pt-4 border-t border-slate-200 flex justify-end">
              <button
                type="submit"
                disabled={savingProfil}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {savingProfil ? 'Menyimpan...' : 'Simpan Profil & Program Yayasan'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* MODAL TAMBAH / UBAH PENGURUS YAYASAN */}
      {pengurusModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePengurus}
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingPengurus ? 'Ubah Data Pengurus Yayasan' : 'Tambah Pengurus Yayasan'}
              </h3>
              <button type="button" onClick={() => setPengurusModalOpen(false)} className="text-white/80 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pilihan Jabatan Standar</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {JABATAN_PRESETS.map((j) => (
                    <button
                      key={j}
                      type="button"
                      onClick={() => setPengurusForm((prev) => ({ ...prev, jabatan: j }))}
                      className={`px-2 py-1 rounded border text-[11px] font-semibold ${
                        pengurusForm.jabatan === j
                          ? 'bg-[#3B449B] text-white border-[#3B449B]'
                          : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {j}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  value={pengurusForm.jabatan}
                  onChange={(e) => setPengurusForm({ ...pengurusForm, jabatan: e.target.value })}
                  placeholder="Nama Jabatan"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  value={pengurusForm.nama}
                  onChange={(e) => setPengurusForm({ ...pengurusForm, nama: e.target.value })}
                  placeholder="Nama lengkap beserta gelar"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NIK (16 Digit)</label>
                  <input
                    type="text"
                    value={pengurusForm.nik}
                    onChange={(e) => setPengurusForm({ ...pengurusForm, nik: e.target.value })}
                    placeholder="Untuk korelasi Data Induk Orang"
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">No. HP / WhatsApp</label>
                  <input
                    type="text"
                    value={pengurusForm.no_hp}
                    onChange={(e) => setPengurusForm({ ...pengurusForm, no_hp: e.target.value })}
                    placeholder="08xxxxxxxxxx"
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Alamat Lengkap</label>
                <textarea
                  rows={2}
                  value={pengurusForm.alamat}
                  onChange={(e) => setPengurusForm({ ...pengurusForm, alamat: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Urutan Tampil</label>
                  <input
                    type="number"
                    min={1}
                    value={pengurusForm.urutan}
                    onChange={(e) => setPengurusForm({ ...pengurusForm, urutan: Number(e.target.value || 10) })}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={pengurusForm.aktif}
                    onChange={(e) => setPengurusForm({ ...pengurusForm, aktif: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    <option value={1}>Aktif</option>
                    <option value={0}>Nonaktif</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPengurusModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded hover:bg-white"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyPengurus}
                className="px-4 py-2 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2F3782] rounded disabled:opacity-60"
              >
                {busyPengurus ? 'Menyimpan...' : 'Simpan Pengurus'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL UNGGAH / UBAH DOKUMEN LEGALITAS */}
      {dokModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveDok}
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingDok ? 'Perbarui Dokumen Legalitas' : 'Form Upload Dokumen Legalitas Yayasan'}
              </h3>
              <button type="button" onClick={() => setDokModalOpen(false)} className="text-white/80 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs overflow-y-auto">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kategori Dokumen Legalitas *</label>
                <select
                  value={dokForm.kategori_dokumen}
                  onChange={(e) => {
                    const nextKat = e.target.value as YayasanDokumenKategori;
                    setDokForm((prev) => ({
                      ...prev,
                      kategori_dokumen: nextKat,
                      judul_dokumen:
                        prev.judul_dokumen === KATEGORI_LABEL_MAP[prev.kategori_dokumen] || !prev.judul_dokumen
                          ? KATEGORI_LABEL_MAP[nextKat] || ''
                          : prev.judul_dokumen,
                    }));
                  }}
                  disabled={!isSuperAdmin && !editingDok ? false : false}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-semibold"
                >
                  {DOKUMEN_CHECKLIST.filter((c) => isSuperAdmin || c.unitScoped).map((c) => (
                    <option key={c.kategori} value={c.kategori}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              {['IZIN_OPERASIONAL', 'AKREDITASI', 'LAINNYA'].includes(dokForm.kategori_dokumen) && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Lembaga Pendidikan Terkait {['IZIN_OPERASIONAL', 'AKREDITASI'].includes(dokForm.kategori_dokumen) ? '*' : '(Opsional)'}
                  </label>
                  <select
                    required={['IZIN_OPERASIONAL', 'AKREDITASI'].includes(dokForm.kategori_dokumen)}
                    value={dokForm.jenjang_id}
                    onChange={(e) => setDokForm({ ...dokForm, jenjang_id: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                  >
                    {isSuperAdmin && <option value="">-- Umum / Yayasan Induk --</option>}
                    {accessibleUnits.map((j) => (
                      <option key={j.id} value={String(j.id)}>
                        {j.nama} ({j.kode})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Judul Dokumen *</label>
                <input
                  type="text"
                  required
                  value={dokForm.judul_dokumen}
                  onChange={(e) => setDokForm({ ...dokForm, judul_dokumen: e.target.value })}
                  placeholder="Contoh: Izin Operasional MTs Miftahul Huda"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor Dokumen</label>
                  <input
                    type="text"
                    value={dokForm.nomor_dokumen}
                    onChange={(e) => setDokForm({ ...dokForm, nomor_dokumen: e.target.value })}
                    placeholder="Nomor SK / Akta / NPWP"
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Dokumen</label>
                  <input
                    type="date"
                    value={dokForm.tanggal_dokumen}
                    onChange={(e) => setDokForm({ ...dokForm, tanggal_dokumen: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Berlaku Sampai (Opsional)</label>
                  <input
                    type="date"
                    value={dokForm.tanggal_berlaku_sampai}
                    onChange={(e) => setDokForm({ ...dokForm, tanggal_berlaku_sampai: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Unggah Berkas (PDF / JPG / PNG / DOCX / XLSX) *</label>
                <div className="border border-dashed border-slate-300 rounded-lg p-3.5 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    {dokForm.nama_file ? (
                      <div className="text-emerald-900 font-semibold truncate">
                        {dokForm.nama_file} ({formatFileSize(dokForm.ukuran_bytes)})
                      </div>
                    ) : (
                      <div className="text-slate-500">Belum ada file dipilih (maks. 25 MB)</div>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#3B449B] text-[#3B449B] font-semibold rounded cursor-pointer hover:bg-indigo-50 shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingDok ? 'Mengunggah...' : dokForm.nama_file ? 'Ganti File' : 'Pilih File'}
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx"
                      className="hidden"
                      onChange={(e) => handleUploadDokFile(e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan / Catatan</label>
                <textarea
                  rows={2}
                  value={dokForm.keterangan}
                  onChange={(e) => setDokForm({ ...dokForm, keterangan: e.target.value })}
                  placeholder="Catatan tambahan (misal: nilai akreditasi A, nama bank, luas tanah, dll.)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDokModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded hover:bg-white"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingDok || uploadingDok || !dokForm.lokasi_file}
                className="px-4 py-2 text-xs font-bold text-white bg-[#3B449B] hover:bg-[#2F3782] rounded disabled:opacity-50"
              >
                {savingDok ? 'Menyimpan...' : 'Simpan Dokumen'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL PREVIEW DOKUMEN */}
      {previewDok && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-lg shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-3 bg-[#3B449B] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{previewDok.judul_dokumen}</div>
                <div className="text-[11px] text-indigo-100 truncate">
                  {KATEGORI_LABEL_MAP[previewDok.kategori_dokumen] || previewDok.kategori_dokumen} · {previewDok.nama_file}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(`/storage/${previewDok.lokasi_file}`, previewDok.nama_file || 'dokumen').catch(
                      () => {}
                    )
                  }
                  className="px-3 py-1 bg-white text-[#3B449B] text-xs font-bold rounded hover:bg-indigo-50 inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh
                </button>
                <button type="button" onClick={() => setPreviewDok(null)} className="text-white/80 hover:text-white p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 flex-1 overflow-auto min-h-[420px] flex items-center justify-center">
              {/\.pdf$/i.test(previewDok.nama_file) ? (
                <ProtectedPdfFrame
                  src={`/storage/${previewDok.lokasi_file}`}
                  title={previewDok.judul_dokumen}
                  className="w-full h-[70vh] bg-white rounded border border-slate-200"
                />
              ) : /\.(png|jpe?g|webp)$/i.test(previewDok.nama_file) ? (
                <ProtectedImage
                  src={`/storage/${previewDok.lokasi_file}`}
                  alt={previewDok.judul_dokumen}
                  className="max-h-[70vh] w-auto object-contain rounded shadow-sm bg-white"
                  fallback={<div className="text-xs text-slate-500">Gagal memuat pratinjau gambar.</div>}
                />
              ) : (
                <div className="text-center space-y-2 p-8 bg-white rounded-lg border border-slate-200">
                  <FileText className="w-8 h-8 mx-auto text-[#3B449B]" />
                  <div className="text-xs font-semibold text-slate-800">{previewDok.nama_file}</div>
                  <p className="text-xs text-slate-500">
                    Pratinjau langsung tersedia untuk PDF dan gambar. Silakan klik tombol Unduh di kanan atas untuk membuka dokumen ini.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI HAPUS */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="text-sm font-bold text-slate-900">Konfirmasi Penghapusan</div>
            <p className="text-xs text-slate-600">
              Apakah Anda yakin ingin menghapus <strong>{confirmDelete.label}</strong>? Tindakan ini tidak dapat dibatalkan.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
