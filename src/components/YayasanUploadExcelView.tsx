import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GraduationCap,
  History,
  Info,
  Layers,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, uploadExcelFile } from '../lib/api';
import type { AuthUser, JenjangInfo } from '../types';

interface DivisiOverview {
  id: number;
  kode: string;
  nama: string;
  nama_singkat: string;
  keterangan: string;
  siswa_aktif_count: number;
  siswa_total_count: number;
  kelas_count: number;
  ustadz_aktif_count: number;
  ustadz_total_count: number;
  kelas_list: Array<{ id: number; tingkat: string; nama_kelas: string }>;
  nomor_identitas?: string;
  identitas_label?: 'NSM' | 'NPSN';
  has_identitas?: boolean;
  tahun_digits?: 2 | 4;
  next_nis_preview?: string;
}

interface RecentUploadLog {
  id: number;
  jenjang_id: number | null;
  divisi_nama: string | null;
  divisi_kode: string | null;
  aktivitas: string;
  keterangan: string;
  waktu: string;
  operator_nama: string | null;
}

interface OverviewResponse {
  tahun: number;
  divisions: DivisiOverview[];
  recentLogs: RecentUploadLog[];
}

interface ImportResult {
  ok: boolean;
  jenis: 'siswa' | 'ustadz';
  divisi: { id: number; kode: string; nama: string; nama_singkat: string };
  tahun: number;
  imported: number;
  updated: number;
  skipped: number;
  createdClasses: string[];
  sheetsProcessed?: Array<{ name: string; imported: number; updated: number; skipped: number }>;
  errors: string[];
}

interface Props {
  user: AuthUser;
  jenjangList: JenjangInfo[];
  activeTahun: number;
  refreshSignal?: number;
  onChanged?: () => void;
  onOpenDivisiData?: (jenjangId: number, tab: 'siswa' | 'ustadz') => void;
}

export default function YayasanUploadExcelView({
  user,
  jenjangList,
  activeTahun,
  refreshSignal = 0,
  onChanged,
  onOpenDivisiData,
}: Props) {
  const isSuperAdmin = user.role === 'SUPER_ADMIN_YAYASAN';

  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewResponse>({
    tahun: activeTahun,
    divisions: [],
    recentLogs: [],
  });
  const [selectedDivisiId, setSelectedDivisiId] = useState<number>(() => jenjangList[0]?.id || 1);
  const [loadErr, setLoadErr] = useState('');

  // Siswa upload & NIS states
  const [siswaFile, setSiswaFile] = useState<File | null>(null);
  const [siswaDragOver, setSiswaDragOver] = useState(false);
  const [autoCreateClass, setAutoCreateClass] = useState(true);
  const [tahunMasukNis, setTahunMasukNis] = useState<number>(activeTahun);
  const [overwriteNis, setOverwriteNis] = useState(false);
  const [uploadingSiswa, setUploadingSiswa] = useState(false);
  const [siswaResult, setSiswaResult] = useState<ImportResult | null>(null);
  const [siswaErr, setSiswaErr] = useState('');
  const siswaInputRef = useRef<HTMLInputElement | null>(null);

  // Division NSM/NPSN & Batch NIS formatting states
  const [editingIdentitas, setEditingIdentitas] = useState(false);
  const [identitasDraft, setIdentitasDraft] = useState('');
  const [savingIdentitas, setSavingIdentitas] = useState(false);
  const [regeneratingNis, setRegeneratingNis] = useState(false);
  const [nisBannerMsg, setNisBannerMsg] = useState('');

  // Guru / Ustadz upload states
  const [ustadzFile, setUstadzFile] = useState<File | null>(null);
  const [ustadzDragOver, setUstadzDragOver] = useState(false);
  const [uploadingUstadz, setUploadingUstadz] = useState(false);
  const [ustadzResult, setUstadzResult] = useState<ImportResult | null>(null);
  const [ustadzErr, setUstadzErr] = useState('');
  const ustadzInputRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadErr('');
    try {
      const res = await apiFetch<OverviewResponse>(`/api/yayasan/excel-overview?tahun=${activeTahun}`);
      setOverview(res);
      if (res.divisions.length > 0 && !res.divisions.some((d) => d.id === selectedDivisiId)) {
        setSelectedDivisiId(res.divisions[0].id);
      }
    } catch (e: any) {
      setLoadErr(e?.message || 'Gagal memuat ringkasan divisi sekolah.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [activeTahun, refreshSignal, isSuperAdmin]);

  if (!isSuperAdmin) {
    return (
      <div className="max-w-2xl mx-auto mt-10 bg-white border border-red-200 rounded-xl p-6 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Akses Terbatas Khusus Admin Yayasan</h2>
        <p className="text-xs text-slate-600">
          Menu Upload Excel dan Template Siswa maupun Guru/Ustadz per divisi sekolah hanya dapat digunakan oleh Admin Yayasan.
        </p>
      </div>
    );
  }

  const divisions: DivisiOverview[] =
    overview.divisions.length > 0
      ? overview.divisions
      : jenjangList.map((j) => ({
          id: j.id,
          kode: j.kode,
          nama: j.nama,
          nama_singkat: j.nama_singkat,
          keterangan: j.keterangan,
          siswa_aktif_count: 0,
          siswa_total_count: 0,
          kelas_count: 0,
          ustadz_aktif_count: 0,
          ustadz_total_count: 0,
          kelas_list: [],
        }));

  const selectedDivisi = divisions.find((d) => d.id === selectedDivisiId) || divisions[0];

  const handleSelectDivisi = (divId: number) => {
    setSelectedDivisiId(divId);
    setSiswaErr('');
    setUstadzErr('');
    setNisBannerMsg('');
    setEditingIdentitas(false);
  };

  const handleSaveIdentitas = async () => {
    if (!selectedDivisi) return;
    setSavingIdentitas(true);
    setSiswaErr('');
    setNisBannerMsg('');
    try {
      const res = await apiFetch<{ ok: boolean; identitas_label: string; nomor_identitas: string; next_nis_preview: string }>(
        '/api/yayasan/divisi-identitas',
        {
          method: 'PATCH',
          body: JSON.stringify({
            jenjangId: selectedDivisi.id,
            nomor_identitas: identitasDraft,
          }),
        }
      );
      setEditingIdentitas(false);
      setNisBannerMsg(`${res.identitas_label} ${selectedDivisi.nama_singkat} disimpan: ${res.nomor_identitas}.`);
      await loadOverview();
      onChanged?.();
    } catch (e: any) {
      setSiswaErr(e?.message || 'Gagal menyimpan nomor NSM / NPSN divisi.');
    } finally {
      setSavingIdentitas(false);
    }
  };

  const handleRegenerateNisDivisi = async () => {
    if (!selectedDivisi) return;
    setRegeneratingNis(true);
    setSiswaErr('');
    setNisBannerMsg('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        updatedCount: number;
        identitasLabel: string;
        identitas: string;
        tahunMasuk: number;
        tahunDigits?: 2 | 4;
        yearSegment?: string;
        sampleFirstNis: string | null;
        sampleLastNis: string | null;
      }>('/api/yayasan/siswa/regenerate-nis', {
        method: 'POST',
        body: JSON.stringify({
          jenjangId: selectedDivisi.id,
          tahun: activeTahun,
          tahunMasuk: tahunMasukNis,
          onlyEmpty: false,
        }),
      });
      if (res.updatedCount === 0) {
        setNisBannerMsg(`Belum ada siswa di ${selectedDivisi.nama_singkat} TA ${activeTahun} untuk diformat NIS-nya.`);
      } else {
        setNisBannerMsg(
          `NIS ${res.updatedCount} siswa ${selectedDivisi.nama_singkat} diformat (${res.identitasLabel} ${res.identitas} + ${res.yearSegment || res.tahunMasuk}): ${res.sampleFirstNis} s/d ${res.sampleLastNis}.`
        );
      }
      await loadOverview();
      onChanged?.();
    } catch (e: any) {
      setSiswaErr(e?.message || 'Gagal memformat ulang NIS siswa.');
    } finally {
      setRegeneratingNis(false);
    }
  };

  const pickExcelFile = (target: 'siswa' | 'ustadz', file?: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      if (target === 'siswa') setSiswaErr('Hanya file Excel berformat .xlsx yang diizinkan.');
      else setUstadzErr('Hanya file Excel berformat .xlsx yang diizinkan.');
      return;
    }
    if (target === 'siswa') {
      setSiswaErr('');
      setSiswaFile(file);
    } else {
      setUstadzErr('');
      setUstadzFile(file);
    }
  };

  const handleUploadSiswa = async () => {
    if (!selectedDivisi || !siswaFile) return;
    setUploadingSiswa(true);
    setSiswaErr('');
    setSiswaResult(null);
    try {
      const qs = new URLSearchParams({
        jenjangId: String(selectedDivisi.id),
        jenis: 'siswa',
        tahun: String(activeTahun),
        tahunMasuk: String(tahunMasukNis),
        autoCreateClass: autoCreateClass ? '1' : '0',
        overwriteNis: overwriteNis ? '1' : '0',
      });
      const res = await uploadExcelFile<ImportResult>(`/api/yayasan/excel-import?${qs.toString()}`, siswaFile);
      setSiswaResult(res);
      setSiswaFile(null);
      if (siswaInputRef.current) siswaInputRef.current.value = '';
      await loadOverview();
      onChanged?.();
    } catch (e: any) {
      setSiswaErr(e?.message || 'Gagal mengimpor data siswa.');
    } finally {
      setUploadingSiswa(false);
    }
  };

  const handleUploadUstadz = async () => {
    if (!selectedDivisi || !ustadzFile) return;
    setUploadingUstadz(true);
    setUstadzErr('');
    setUstadzResult(null);
    try {
      const qs = new URLSearchParams({
        jenjangId: String(selectedDivisi.id),
        jenis: 'ustadz',
        tahun: String(activeTahun),
      });
      const res = await uploadExcelFile<ImportResult>(`/api/yayasan/excel-import?${qs.toString()}`, ustadzFile);
      setUstadzResult(res);
      setUstadzFile(null);
      if (ustadzInputRef.current) ustadzInputRef.current.value = '';
      await loadOverview();
      onChanged?.();
    } catch (e: any) {
      setUstadzErr(e?.message || 'Gagal mengimpor data guru / ustadz.');
    } finally {
      setUploadingUstadz(false);
    }
  };

  const totalSiswaSemuaDivisi = divisions.reduce((s, d) => s + d.siswa_aktif_count, 0);
  const totalUstadzSemuaDivisi = divisions.reduce((s, d) => s + d.ustadz_aktif_count, 0);
  const totalKelasSemuaDivisi = divisions.reduce((s, d) => s + d.kelas_count, 0);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">
              Upload Excel &amp; Template Siswa / Guru per Divisi Sekolah
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold bg-indigo-50 text-indigo-900 border border-indigo-200 rounded-md">
              <ShieldCheck className="w-3.5 h-3.5" />
              Khusus Admin Yayasan
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Unduh template Excel (.xlsx) resmi per divisi sekolah dan unggah data massal Siswa (Dapodik/EMIS) serta Guru / Ustadz untuk Tahun Ajaran {activeTahun}/{activeTahun + 1}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-3 px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs">
            <div>
              <span className="text-slate-500">Total Siswa:</span>{' '}
              <strong className="font-mono tabular-nums text-emerald-900">{totalSiswaSemuaDivisi}</strong>
            </div>
            <span className="text-slate-300">|</span>
            <div>
              <span className="text-slate-500">Total Guru/Ustadz:</span>{' '}
              <strong className="font-mono tabular-nums text-indigo-900">{totalUstadzSemuaDivisi}</strong>
            </div>
            <span className="text-slate-300">|</span>
            <div>
              <span className="text-slate-500">Rombel:</span>{' '}
              <strong className="font-mono tabular-nums text-slate-800">{totalKelasSemuaDivisi}</strong>
            </div>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {loadErr && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadErr}</span>
        </div>
      )}

      {/* Step 1: Pilih Divisi Sekolah */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#3B449B]" />
            <h2 className="text-sm font-bold text-slate-900">1. Pilih Divisi Sekolah Tujuan</h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-500">Pilih Cepat:</label>
            <select
              value={selectedDivisi?.id || ''}
              onChange={(e) => handleSelectDivisi(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-[#3B449B] focus:outline-none"
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  [{d.kode}] {d.nama_singkat} — {d.siswa_aktif_count} Siswa · {d.ustadz_aktif_count} Guru
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {divisions.map((div) => {
            const active = div.id === selectedDivisi?.id;
            return (
              <button
                key={div.id}
                type="button"
                onClick={() => handleSelectDivisi(div.id)}
                className={`text-left p-3 rounded-lg border transition-all ${
                  active
                    ? 'bg-indigo-50/90 border-[#3B449B] ring-1 ring-[#3B449B] shadow-xs'
                    : 'bg-slate-50/60 border-slate-200 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                      active ? 'bg-[#3B449B] text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {div.kode}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {div.kelas_count} Rombel
                  </span>
                </div>
                <div className="text-xs font-bold text-slate-900 mt-2 truncate" title={div.nama}>
                  {div.nama_singkat}
                </div>
                <div className="mt-2 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-600 font-mono tabular-nums">
                  <span>{div.siswa_aktif_count} Siswa</span>
                  <span>{div.ustadz_aktif_count} Guru</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Division Info Banner */}
      {selectedDivisi && (
        <div className="bg-slate-900 text-white rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 rounded text-[11px] font-mono font-bold">
                  {selectedDivisi.kode}
                </span>
                <h3 className="text-base font-bold">{selectedDivisi.nama}</h3>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                    selectedDivisi.has_identitas
                      ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/30'
                      : 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                  }`}
                >
                  {selectedDivisi.identitas_label || (selectedDivisi.kode === 'PKBM' || selectedDivisi.kode === 'SMK' ? 'NPSN' : 'NSM')}:{' '}
                  {selectedDivisi.has_identitas ? selectedDivisi.nomor_identitas : 'Belum diisi'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <span>TA {activeTahun}/{activeTahun + 1}</span>
                <span>•</span>
                <span>
                  Rombel aktif ({selectedDivisi.kelas_count}):{' '}
                  {selectedDivisi.kelas_list.length > 0
                    ? selectedDivisi.kelas_list
                        .slice(0, 6)
                        .map((k) => k.nama_kelas)
                        .join(', ') + (selectedDivisi.kelas_list.length > 6 ? `, +${selectedDivisi.kelas_list.length - 6} lainnya` : '')
                    : 'Belum ada rombel terdaftar (bisa dibuat otomatis saat impor siswa)'}
                </span>
              </div>
            </div>

            {onOpenDivisiData && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenDivisiData(selectedDivisi.id, 'siswa')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-lg text-xs font-semibold transition-colors"
                >
                  Lihat Siswa {selectedDivisi.nama_singkat} <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDivisiData(selectedDivisi.id, 'ustadz')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-lg text-xs font-semibold transition-colors"
                >
                  Lihat Guru/Ustadz <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-200">
              <span className="text-slate-400">Format NIS:</span>
              <span className="font-mono bg-white/10 px-2 py-0.5 rounded text-emerald-300">
                {selectedDivisi.identitas_label || (selectedDivisi.kode === 'PKBM' || selectedDivisi.kode === 'SMK' ? 'NPSN' : 'NSM')} +{' '}
                {['MTS', 'MA', 'PKBM', 'SMK'].includes(selectedDivisi.kode) ? 'YY (2 Digit Thn Masuk)' : 'Tahun Masuk'} + 0001
              </span>
              <span className="text-slate-400">Contoh berikutnya:</span>
              <strong className="font-mono text-white">
                {(() => {
                  const yrSeg = ['MTS', 'MA', 'PKBM', 'SMK'].includes(selectedDivisi.kode)
                    ? String(tahunMasukNis).slice(-2)
                    : String(tahunMasukNis);
                  return selectedDivisi.has_identitas
                    ? `${selectedDivisi.nomor_identitas}${yrSeg}0001`
                    : selectedDivisi.next_nis_preview || `${selectedDivisi.kode}${yrSeg}0001`;
                })()}
              </strong>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!editingIdentitas ? (
                <button
                  type="button"
                  onClick={() => {
                    setIdentitasDraft(selectedDivisi.nomor_identitas || '');
                    setEditingIdentitas(true);
                  }}
                  className="px-2.5 py-1 bg-white/10 hover:bg-white/20 border border-white/20 rounded text-[11px] font-semibold text-white"
                >
                  {selectedDivisi.has_identitas
                    ? `Ubah ${selectedDivisi.identitas_label}`
                    : `Isi ${selectedDivisi.identitas_label || (selectedDivisi.kode === 'PKBM' || selectedDivisi.kode === 'SMK' ? 'NPSN' : 'NSM')}`}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={identitasDraft}
                    onChange={(e) => setIdentitasDraft(e.target.value)}
                    placeholder={`Masukkan ${selectedDivisi.identitas_label || 'NSM/NPSN'}`}
                    className="px-2.5 py-1 text-xs font-mono text-slate-900 bg-white rounded border border-slate-300 w-44"
                  />
                  <button
                    type="button"
                    disabled={savingIdentitas}
                    onClick={handleSaveIdentitas}
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[11px] font-semibold disabled:opacity-50"
                  >
                    {savingIdentitas ? 'Menyimpan...' : 'Simpan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingIdentitas(false)}
                    className="px-2 py-1 bg-white/10 hover:bg-white/20 text-slate-200 rounded text-[11px]"
                  >
                    Batal
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={regeneratingNis || !selectedDivisi.has_identitas || selectedDivisi.siswa_total_count === 0}
                onClick={handleRegenerateNisDivisi}
                title={
                  !selectedDivisi.has_identitas
                    ? `Isi nomor ${selectedDivisi.identitas_label} divisi ini terlebih dahulu`
                    : `Perbarui NIS seluruh siswa ${selectedDivisi.nama_singkat} menjadi format ${selectedDivisi.identitas_label}+${['MTS', 'MA', 'PKBM', 'SMK'].includes(selectedDivisi.kode) ? String(tahunMasukNis).slice(-2) : tahunMasukNis}+0001..`
                }
                className="px-2.5 py-1 bg-emerald-600/90 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white rounded text-[11px] font-semibold transition-colors"
              >
                {regeneratingNis ? 'Memformat NIS...' : `Terapkan Format NIS (${selectedDivisi.siswa_total_count} Siswa)`}
              </button>
            </div>
          </div>

          {nisBannerMsg && (
            <div className="px-3 py-2 bg-emerald-500/20 border border-emerald-400/30 rounded-lg text-xs text-emerald-100">
              {nisBannerMsg}
            </div>
          )}
        </div>
      )}

      {/* Step 2: Dual Panels for Siswa & Guru/Ustadz */}
      {selectedDivisi && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* PANEL A: SISWA / SANTRI */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-800 shrink-0">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Upload Data Siswa / Santri ({selectedDivisi.nama_singkat})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Saat ini tercatat <strong className="text-slate-800">{selectedDivisi.siswa_aktif_count} siswa aktif</strong> di {selectedDivisi.kelas_count} rombel.
                    </p>
                  </div>
                </div>
              </div>

              {/* Template & Current Data Buttons */}
              {(() => {
                const isEmis4Unit = ['MTS', 'MA', 'ULA', 'WST'].includes(selectedDivisi.kode.toUpperCase());
                return (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                    <div className="text-xs font-semibold text-slate-800 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                        {isEmis4Unit
                          ? `Template EMIS 4.0 Siswa Divisi ${selectedDivisi.kode}`
                          : `Template Excel Siswa Divisi ${selectedDivisi.kode}`}
                      </span>
                      {isEmis4Unit && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-900 rounded">
                          Format EMIS 4.0 (18 Kolom)
                        </span>
                      )}
                    </div>
                    {isEmis4Unit ? (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Sesuai persis dengan format unduhan <strong>EMIS 4.0 Kemenag</strong> (18 kolom: <em>No, Nama Lengkap, NISN, NIK, Tempat Lahir, Tanggal Lahir, Tingkat - Rombel, Umur, Status, Jenis Kelamin, Alamat, No Telepon, Kebutuhan Khusus, Disabilitas, Nomor KIP/PIP, Nama Ayah Kandung, Nama Ibu Kandung, Nama Wali</em>). File download asli EMIS 4.0 bisa langsung di-upload; jika file Excel memiliki banyak sheet untuk kelas lain, seluruh sheet kelas otomatis ikut diunggah dan sistem membentuk <strong>NIS ({selectedDivisi.identitas_label || 'NSM'}+TahunMasuk+0001)</strong>.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Berisi 19 kolom Dapodik lengkap (<strong>NIS Otomatis</strong> format{' '}
                        <span className="font-mono">{selectedDivisi.identitas_label || 'NPSN'}+TahunMasuk+0001</span>, <strong>Tahun Masuk</strong>, <strong>Tempat &amp; Tanggal Lahir</strong>, NISN, NIK, No. KK, L/P, Kelas/Rombel, Orang Tua, Alamat) serta sheet <em>Panduan &amp; Daftar Kelas</em>.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSiswaErr('');
                          downloadAuthFile(
                            `/api/yayasan/excel-template?jenjangId=${selectedDivisi.id}&jenis=siswa&tahun=${activeTahun}`,
                            isEmis4Unit
                              ? `Template_Siswa_EMIS4_${selectedDivisi.kode}_${activeTahun}.xlsx`
                              : `Template_Siswa_${selectedDivisi.kode}_${activeTahun}.xlsx`
                          ).catch((e: any) => setSiswaErr(e?.message || 'Gagal mengunduh template Excel Siswa.'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {isEmis4Unit ? 'Unduh Template EMIS 4.0 (.xlsx)' : 'Unduh Template Siswa (.xlsx)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSiswaErr('');
                          downloadAuthFile(
                            `/api/yayasan/excel-export?jenjangId=${selectedDivisi.id}&jenis=siswa&tahun=${activeTahun}`,
                            isEmis4Unit
                              ? `Data_Siswa_EMIS4_${selectedDivisi.kode}_${activeTahun}.xlsx`
                              : `Data_Siswa_${selectedDivisi.kode}_${activeTahun}.xlsx`
                          ).catch((e: any) => setSiswaErr(e?.message || 'Gagal mengekspor data Excel Siswa.'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-800" />
                        {isEmis4Unit ? 'Unduh Data EMIS 4.0 Saat Ini' : 'Unduh Data Siswa Saat Ini'}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Upload Dropzone */}
              <div className="space-y-2.5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setSiswaDragOver(true);
                  }}
                  onDragLeave={() => setSiswaDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setSiswaDragOver(false);
                    pickExcelFile('siswa', e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => siswaInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
                    siswaDragOver
                      ? 'border-emerald-600 bg-emerald-50/70'
                      : 'border-slate-300 hover:border-emerald-700 hover:bg-slate-50/70'
                  }`}
                >
                  <Upload className="w-6 h-6 text-emerald-700 mx-auto mb-1.5" />
                  <div className="text-xs font-semibold text-slate-800">
                    Klik untuk memilih file Excel Siswa (.xlsx) atau seret file ke sini
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Target: <strong>{selectedDivisi.nama}</strong> · TA {activeTahun}/{activeTahun + 1} (Maks. 5 MB)
                  </div>
                  <input
                    ref={siswaInputRef}
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    onChange={(e) => pickExcelFile('siswa', e.target.files?.[0])}
                  />
                </div>

                {siswaFile && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span className="font-semibold text-emerald-950 truncate">{siswaFile.name}</span>
                      <span className="text-[11px] text-emerald-700 shrink-0">
                        ({(siswaFile.size / 1024).toFixed(1)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSiswaFile(null);
                        if (siswaInputRef.current) siswaInputRef.current.value = '';
                      }}
                      className="text-slate-500 hover:text-red-600 p-0.5"
                      title="Hapus file terpilih"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Default Tahun Masuk (NIS Otomatis)
                    </label>
                    <input
                      type="number"
                      min={1990}
                      max={2099}
                      value={tahunMasukNis}
                      onChange={(e) => setTahunMasukNis(Number(e.target.value) || activeTahun)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-col justify-center">
                    <span>Jika kolom NIS kosong / AUTO:</span>
                    <strong className="font-mono text-emerald-900">
                      {(selectedDivisi.has_identitas ? selectedDivisi.nomor_identitas : selectedDivisi.kode) || ''}
                      {['MTS', 'MA', 'PKBM', 'SMK'].includes(selectedDivisi.kode)
                        ? String(tahunMasukNis).slice(-2)
                        : String(tahunMasukNis)}
                      0001...
                    </strong>
                  </div>
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoCreateClass}
                    onChange={(e) => setAutoCreateClass(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  <span>
                    Buat rombel/kelas baru otomatis jika nama kelas di Excel belum ada di {selectedDivisi.nama_singkat}
                  </span>
                </label>

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={overwriteNis}
                    onChange={(e) => setOverwriteNis(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  <span>
                    Format ulang NIS semua baris Excel ke format resmi ({selectedDivisi.identitas_label || 'NSM/NPSN'}+
                    {['MTS', 'MA', 'PKBM', 'SMK'].includes(selectedDivisi.kode) ? 'YY' : 'TahunMasuk'}+0001)
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!siswaFile || uploadingSiswa}
                  onClick={handleUploadSiswa}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-900 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  {uploadingSiswa
                    ? `Mengimpor Data Siswa ke ${selectedDivisi.nama_singkat}...`
                    : `Upload & Impor Siswa ke ${selectedDivisi.nama_singkat}`}
                </button>
              </div>
            </div>

            {siswaErr && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{siswaErr}</span>
              </div>
            )}

            {siswaResult && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-emerald-950">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Impor Siswa ke {siswaResult.divisi.nama_singkat} Selesai</span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-center">
                  <div className="bg-white border border-emerald-200 rounded p-2">
                    <div className="text-[10px] text-slate-500">Baru</div>
                    <div className="text-sm font-bold text-emerald-800">{siswaResult.imported}</div>
                  </div>
                  <div className="bg-white border border-emerald-200 rounded p-2">
                    <div className="text-[10px] text-slate-500">Diperbarui</div>
                    <div className="text-sm font-bold text-blue-800">{siswaResult.updated}</div>
                  </div>
                  <div className="bg-white border border-emerald-200 rounded p-2">
                    <div className="text-[10px] text-slate-500">Dilewati</div>
                    <div className="text-sm font-bold text-amber-700">{siswaResult.skipped}</div>
                  </div>
                </div>
                {siswaResult.sheetsProcessed && siswaResult.sheetsProcessed.length > 0 && (
                  <div className="text-[11px] text-emerald-900">
                    <strong>Sheet diproses ({siswaResult.sheetsProcessed.length}):</strong>{' '}
                    {siswaResult.sheetsProcessed
                      .map((sh) => `${sh.name} (${sh.imported} baru${sh.updated > 0 ? `, ${sh.updated} ubah` : ''})`)
                      .join(' · ')}
                  </div>
                )}
                {siswaResult.createdClasses.length > 0 && (
                  <div className="text-[11px] text-emerald-900">
                    <strong>Rombel baru dibuat:</strong> {siswaResult.createdClasses.join(', ')}
                  </div>
                )}
                {siswaResult.errors.length > 0 && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 space-y-0.5">
                    <strong>Catatan Baris:</strong>
                    {siswaResult.errors.slice(0, 5).map((errLine, idx) => (
                      <div key={idx}>• {errLine}</div>
                    ))}
                    {siswaResult.errors.length > 5 && (
                      <div>...dan {siswaResult.errors.length - 5} catatan lainnya</div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* PANEL B: GURU / USTADZ */}
          {(() => {
            const isEmis4Unit = ['MTS', 'MA', 'ULA', 'WST'].includes(selectedDivisi.kode.toUpperCase());
            return (
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center text-[#3B449B] shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Upload Data Guru / Ustadz ({selectedDivisi.nama_singkat})
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Saat ini tercatat <strong className="text-slate-800">{selectedDivisi.ustadz_aktif_count} guru/ustadz aktif</strong> di divisi ini.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Template & Current Data Buttons */}
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                    <div className="text-xs font-semibold text-slate-800 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <FileSpreadsheet className="w-4 h-4 text-[#3B449B]" />
                        {isEmis4Unit
                          ? `Template EMIS 4.0 Guru / GTK Divisi ${selectedDivisi.kode}`
                          : `Template Excel Guru / Ustadz Divisi ${selectedDivisi.kode}`}
                      </span>
                      {isEmis4Unit && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-indigo-100 text-indigo-950 rounded">
                          Format EMIS 4.0 (15 Kolom)
                        </span>
                      )}
                    </div>
                    {isEmis4Unit ? (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Sesuai persis dengan format unduhan <strong>EMIS 4.0 Kemenag</strong> (15 kolom: <em>Nama Lengkap, NIK, NUPTK, Status Kepegawaian, NIP, Jenis Kelamin, Tempat Lahir, Tanggal Lahir, Nomor Handphone, Email, Email Akun Madrasah Digital, Password Awal, Tugas, Mata Pelajaran, Penempatan</em>). File asli EMIS 4.0 dapat langsung di-upload; seluruh sheet (Guru, Tendik, dll.) otomatis ikut diunggah dan guru baru dibuatkan SK Yayasan.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Berisi 26 kolom lengkap (termasuk <strong>Tempat Lahir &amp; Tanggal Lahir</strong>, L/P, NIK, NUPTK, NIP, Ibu Kandung, Jabatan, Mapel, Pendidikan, NPWP, Honor, Rekening, TMT) serta sheet <em>Panduan Pengisian</em>. Guru baru otomatis dibuatkan SK Yayasan.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setUstadzErr('');
                          downloadAuthFile(
                            `/api/yayasan/excel-template?jenjangId=${selectedDivisi.id}&jenis=ustadz&tahun=${activeTahun}`,
                            isEmis4Unit
                              ? `Template_Guru_EMIS4_${selectedDivisi.kode}_${activeTahun}.xlsx`
                              : `Template_Guru_Ustadz_${selectedDivisi.kode}_${activeTahun}.xlsx`
                          ).catch((e: any) => setUstadzErr(e?.message || 'Gagal mengunduh template Excel Guru/Ustadz.'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#3B449B] hover:bg-[#2F3780] text-white text-xs font-semibold rounded-lg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {isEmis4Unit ? 'Unduh Template EMIS 4.0 (.xlsx)' : 'Unduh Template Guru/Ustadz (.xlsx)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUstadzErr('');
                          downloadAuthFile(
                            `/api/yayasan/excel-export?jenjangId=${selectedDivisi.id}&jenis=ustadz&tahun=${activeTahun}`,
                            isEmis4Unit
                              ? `Data_Guru_EMIS4_${selectedDivisi.kode}_${activeTahun}.xlsx`
                              : `Data_Guru_Ustadz_${selectedDivisi.kode}_${activeTahun}.xlsx`
                          ).catch((e: any) => setUstadzErr(e?.message || 'Gagal mengekspor data Excel Guru/Ustadz.'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-[#3B449B]" />
                        {isEmis4Unit ? 'Unduh Data EMIS 4.0 Saat Ini' : 'Unduh Data Guru Saat Ini'}
                      </button>
                    </div>
                  </div>

                  {/* Upload Dropzone */}
                  <div className="space-y-2.5">
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setUstadzDragOver(true);
                      }}
                      onDragLeave={() => setUstadzDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setUstadzDragOver(false);
                        pickExcelFile('ustadz', e.dataTransfer.files?.[0]);
                      }}
                      onClick={() => ustadzInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
                        ustadzDragOver
                          ? 'border-[#3B449B] bg-indigo-50/70'
                          : 'border-slate-300 hover:border-[#3B449B] hover:bg-slate-50/70'
                      }`}
                    >
                      <Upload className="w-6 h-6 text-[#3B449B] mx-auto mb-1.5" />
                      <div className="text-xs font-semibold text-slate-800">
                        Klik untuk memilih file Excel Guru / Ustadz (.xlsx) atau seret file ke sini
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Target: <strong>{selectedDivisi.nama}</strong> · TA {activeTahun}/{activeTahun + 1} (Maks. 5 MB)
                      </div>
                      <input
                        ref={ustadzInputRef}
                        type="file"
                        accept=".xlsx"
                        className="hidden"
                        onChange={(e) => pickExcelFile('ustadz', e.target.files?.[0])}
                      />
                    </div>

                    {ustadzFile && (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-indigo-50 border border-indigo-200 rounded-lg text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <FileSpreadsheet className="w-4 h-4 text-[#3B449B] shrink-0" />
                          <span className="font-semibold text-indigo-950 truncate">{ustadzFile.name}</span>
                          <span className="text-[11px] text-indigo-700 shrink-0">
                            ({(ustadzFile.size / 1024).toFixed(1)} KB)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setUstadzFile(null);
                            if (ustadzInputRef.current) ustadzInputRef.current.value = '';
                          }}
                          className="text-slate-500 hover:text-red-600 p-0.5"
                          title="Hapus file terpilih"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                      <span>
                        Pencocokan otomatis berdasarkan NIK, NUPTK, NPK/PegID, atau Nama Lengkap di semua sheet data. Data honor &amp; rekening yang sudah tercatat tetap aman jika file EMIS 4.0 tidak menyertakan kolom honor.
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!ustadzFile || uploadingUstadz}
                      onClick={handleUploadUstadz}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#3B449B] hover:bg-[#2F3780] disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg transition-colors"
                    >
                      <Upload className="w-4 h-4" />
                      {uploadingUstadz
                        ? `Mengimpor Guru/Ustadz ke ${selectedDivisi.nama_singkat}...`
                        : `Upload & Impor Guru/Ustadz ke ${selectedDivisi.nama_singkat}`}
                    </button>
                  </div>
                </div>

                {ustadzErr && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{ustadzErr}</span>
                  </div>
                )}

                {ustadzResult && (
                  <div className="p-3.5 bg-indigo-50 border border-indigo-200 rounded-lg space-y-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-indigo-950">
                      <CheckCircle2 className="w-4 h-4 text-[#3B449B] shrink-0" />
                      <span>Impor Guru / Ustadz ke {ustadzResult.divisi.nama_singkat} Selesai</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-center">
                      <div className="bg-white border border-indigo-200 rounded p-2">
                        <div className="text-[10px] text-slate-500">Baru (+SK)</div>
                        <div className="text-sm font-bold text-emerald-800">{ustadzResult.imported}</div>
                      </div>
                      <div className="bg-white border border-indigo-200 rounded p-2">
                        <div className="text-[10px] text-slate-500">Diperbarui</div>
                        <div className="text-sm font-bold text-[#3B449B]">{ustadzResult.updated}</div>
                      </div>
                      <div className="bg-white border border-indigo-200 rounded p-2">
                        <div className="text-[10px] text-slate-500">Dilewati</div>
                        <div className="text-sm font-bold text-amber-700">{ustadzResult.skipped}</div>
                      </div>
                    </div>
                    {ustadzResult.sheetsProcessed && ustadzResult.sheetsProcessed.length > 0 && (
                      <div className="text-[11px] text-indigo-950">
                        <strong>Sheet diproses ({ustadzResult.sheetsProcessed.length}):</strong>{' '}
                        {ustadzResult.sheetsProcessed
                          .map((sh) => `${sh.name} (${sh.imported} baru${sh.updated > 0 ? `, ${sh.updated} ubah` : ''})`)
                          .join(' · ')}
                      </div>
                    )}
                    {ustadzResult.errors.length > 0 && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 space-y-0.5">
                        <strong>Catatan Baris:</strong>
                        {ustadzResult.errors.slice(0, 5).map((errLine, idx) => (
                          <div key={idx}>• {errLine}</div>
                        ))}
                        {ustadzResult.errors.length > 5 && (
                          <div>...dan {ustadzResult.errors.length - 5} catatan lainnya</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Riwayat Upload Terbaru */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h2 className="text-sm font-bold text-slate-900">Riwayat Upload Excel Terbaru (Semua Divisi)</h2>
          </div>
          <span className="text-[11px] text-slate-500">Tersinkron ke Data Induk Orang</span>
        </div>
        {overview.recentLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Belum ada riwayat unggahan Excel Siswa atau Guru/Ustadz.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Waktu</th>
                  <th className="py-2.5 px-4 font-semibold">Divisi</th>
                  <th className="py-2.5 px-4 font-semibold">Jenis Impor</th>
                  <th className="py-2.5 px-4 font-semibold">Ringkasan Hasil</th>
                  <th className="py-2.5 px-4 font-semibold">Admin Pengunggah</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.recentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">{log.waktu}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 text-slate-800 rounded font-medium">
                        <Layers className="w-3 h-3 text-slate-500" />
                        {log.divisi_nama || (log.jenjang_id ? `Divisi #${log.jenjang_id}` : '-')}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-slate-800">
                      {log.aktivitas === 'IMPOR_EXCEL_SISWA'
                        ? 'Siswa / Santri'
                        : log.aktivitas === 'IMPOR_EXCEL_USTADZ'
                          ? 'Guru / Ustadz'
                          : 'Rombel / Kelas'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{log.keterangan}</td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{log.operator_nama || 'Admin Yayasan'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
