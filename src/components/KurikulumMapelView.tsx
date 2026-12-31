import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  Edit3,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile } from '../lib/api';
import type {
  AuthUser,
  JenisMapel,
  JenjangInfo,
  MapelPresetItem,
  MataPelajaranRow,
  UnitCurriculumOption,
} from '../types';

interface Props {
  user?: AuthUser | null;
  activeJenjang?: JenjangInfo | null;
  activeTahun: number;
  embedded?: boolean;
  onChanged?: () => void;
}

const JENIS_META: Record<JenisMapel, { label: string; textClass: string; bgClass: string }> = {
  WAJIB: { label: 'Wajib', textClass: 'text-emerald-700', bgClass: 'bg-emerald-50 border-emerald-200' },
  PILIHAN: { label: 'Pilihan', textClass: 'text-indigo-700', bgClass: 'bg-indigo-50 border-indigo-200' },
  MULOK: { label: 'Muatan Lokal', textClass: 'text-amber-700', bgClass: 'bg-amber-50 border-amber-200' },
  KOKURIKULER: { label: 'Kokurikuler', textClass: 'text-sky-700', bgClass: 'bg-sky-50 border-sky-200' },
};

const CAN_WRITE_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

interface PresetsPayload {
  jenjangKode: string;
  defaultKurikulum: string;
  unitCurriculums: UnitCurriculumOption[];
  curriculums: string[];
  catalog: Record<string, MapelPresetItem[]>;
}

interface GuruOption {
  id: number;
  nama: string;
  jabatan?: string;
}

const emptyForm = {
  kode_mapel: '',
  nama_mapel: '',
  jenis_mapel: 'WAJIB' as JenisMapel,
  kelompok: 'Wajib Umum',
  kkm: 75,
  jam_per_minggu: 2,
  guru_id: '' as string | number,
  keterangan: '',
  aktif: 1,
};

export default function KurikulumMapelView({ user, activeJenjang, activeTahun, embedded = false, onChanged }: Props) {
  const canWrite = Boolean(user && CAN_WRITE_ROLES.has(user.role));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [presets, setPresets] = useState<PresetsPayload | null>(null);
  const [selectedKurikulum, setSelectedKurikulum] = useState('');
  const [rows, setRows] = useState<MataPelajaranRow[]>([]);
  const [gurus, setGurus] = useState<GuruOption[]>([]);

  const [jenisFilter, setJenisFilter] = useState<'ALL' | JenisMapel>('ALL');
  const [search, setSearch] = useState('');
  const [showPresetPanel, setShowPresetPanel] = useState(false);
  const [checkedPresetCodes, setCheckedPresetCodes] = useState<Set<string>>(new Set());
  const [applyingPreset, setApplyingPreset] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MataPelajaranRow | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = useCallback(async (keepKurikulum = true) => {
    setLoading(true);
    setError('');
    try {
      const jk = activeJenjang?.kode || '';
      const [presetRes, mapelRes, guruRes] = await Promise.all([
        apiFetch<PresetsPayload>(`/api/mapel/presets${jk ? `?jenjangKode=${encodeURIComponent(jk)}` : ''}`),
        apiFetch<MataPelajaranRow[]>(`/api/mapel?tahun=${activeTahun}`),
        apiFetch<GuruOption[]>(`/api/ustadz?tahun=${activeTahun}`).catch(() => [] as GuruOption[]),
      ]);
      setPresets(presetRes);
      setRows(Array.isArray(mapelRes) ? mapelRes : []);
      setGurus(Array.isArray(guruRes) ? guruRes : []);

      setSelectedKurikulum((prev) => {
        if (keepKurikulum && prev && presetRes.curriculums.includes(prev)) return prev;
        // Prefer curriculum already present in DB for this unit
        const existingKur = Array.isArray(mapelRes) && mapelRes.length > 0 ? mapelRes[0].kurikulum : '';
        if (existingKur && presetRes.curriculums.includes(existingKur)) return existingKur;
        return presetRes.defaultKurikulum || presetRes.curriculums[0] || 'Kurikulum Merdeka';
      });
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data kurikulum dan mata pelajaran.');
    } finally {
      setLoading(false);
    }
  }, [activeJenjang?.kode, activeTahun]);

  useEffect(() => {
    loadData(false);
  }, [loadData, activeJenjang?.id]);

  // Curriculum options specifically prioritized for this school unit
  const unitOptions = useMemo(() => presets?.unitCurriculums || [], [presets]);
  const selectedPresetItems = useMemo(() => {
    if (!presets || !selectedKurikulum) return [];
    const fromUnit = unitOptions.find((u) => u.nama === selectedKurikulum);
    if (fromUnit) return fromUnit.items;
    return presets.catalog[selectedKurikulum] || [];
  }, [presets, selectedKurikulum, unitOptions]);

  const savedForKurikulum = useMemo(() => {
    if (!selectedKurikulum) return rows;
    return rows.filter((r) => r.kurikulum === selectedKurikulum);
  }, [rows, selectedKurikulum]);

  const savedNameSet = useMemo(
    () => new Set(savedForKurikulum.map((r) => r.nama_mapel.trim().toLowerCase())),
    [savedForKurikulum]
  );

  const missingPresets = useMemo(
    () => selectedPresetItems.filter((p) => !savedNameSet.has(p.nama_mapel.trim().toLowerCase())),
    [selectedPresetItems, savedNameSet]
  );

  useEffect(() => {
    setCheckedPresetCodes(new Set(missingPresets.map((p) => p.kode_mapel)));
  }, [selectedKurikulum, missingPresets.length]);

  const summary = useMemo(() => {
    let total = 0;
    let totalJp = 0;
    let wajibCount = 0;
    let wajibJp = 0;
    let pilihanCount = 0;
    let pilihanJp = 0;
    let mulokCount = 0;
    let mulokJp = 0;
    let kokuCount = 0;
    let kokuJp = 0;
    for (const r of savedForKurikulum) {
      if (r.aktif === 0) continue;
      const jp = Number(r.jam_per_minggu || 0);
      total++;
      totalJp += jp;
      const j = (r.jenis_mapel || 'WAJIB') as JenisMapel;
      if (j === 'WAJIB') {
        wajibCount++;
        wajibJp += jp;
      } else if (j === 'PILIHAN') {
        pilihanCount++;
        pilihanJp += jp;
      } else if (j === 'MULOK') {
        mulokCount++;
        mulokJp += jp;
      } else {
        kokuCount++;
        kokuJp += jp;
      }
    }
    return { total, totalJp, wajibCount, wajibJp, pilihanCount, pilihanJp, mulokCount, mulokJp, kokuCount, kokuJp };
  }, [savedForKurikulum]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return savedForKurikulum.filter((r) => {
      if (jenisFilter !== 'ALL' && (r.jenis_mapel || 'WAJIB') !== jenisFilter) return false;
      if (!q) return true;
      return (
        r.nama_mapel.toLowerCase().includes(q) ||
        r.kode_mapel.toLowerCase().includes(q) ||
        (r.kelompok || '').toLowerCase().includes(q) ||
        (r.guru_pengampu || '').toLowerCase().includes(q)
      );
    });
  }, [savedForKurikulum, jenisFilter, search]);

  const handleApplyPreset = async (codes?: string[]) => {
    if (!selectedKurikulum) return;
    setApplyingPreset(true);
    setError('');
    try {
      const res = await apiFetch<{ added: number }>('/api/mapel/apply-preset', {
        method: 'POST',
        body: JSON.stringify({
          kurikulum: selectedKurikulum,
          tahun: activeTahun,
          selected_codes: codes && codes.length > 0 ? codes : undefined,
        }),
      });
      await loadData(true);
      onChanged?.();
      setShowPresetPanel(false);
      notify(
        res.added > 0
          ? `Berhasil menambahkan ${res.added} mata pelajaran dari ${selectedKurikulum}.`
          : 'Semua mata pelajaran terpilih sudah tersedia.'
      );
    } catch (e: any) {
      setError(e?.message || 'Gagal menerapkan preset kurikulum.');
    } finally {
      setApplyingPreset(false);
    }
  };

  const openAdd = (defaultJenis: JenisMapel = 'WAJIB') => {
    setEditId(null);
    setForm({
      ...emptyForm,
      jenis_mapel: defaultJenis,
      kelompok: defaultJenis === 'WAJIB' ? 'Wajib Umum' : defaultJenis === 'PILIHAN' ? 'Pilihan / Peminatan' : JENIS_META[defaultJenis].label,
    });
    setModalOpen(true);
  };

  const openEdit = (row: MataPelajaranRow) => {
    setEditId(row.id);
    setForm({
      kode_mapel: row.kode_mapel,
      nama_mapel: row.nama_mapel,
      jenis_mapel: (row.jenis_mapel || 'WAJIB') as JenisMapel,
      kelompok: row.kelompok || 'Wajib Umum',
      kkm: row.kkm ?? 75,
      jam_per_minggu: row.jam_per_minggu ?? 2,
      guru_id: row.guru_id ?? '',
      keterangan: row.keterangan || '',
      aktif: row.aktif === 0 ? 0 : 1,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nama_mapel.trim()) {
      setError('Nama mata pelajaran wajib diisi.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        kurikulum: selectedKurikulum,
        tahun: activeTahun,
        guru_id: form.guru_id ? Number(form.guru_id) : null,
      };
      if (editId) {
        await apiFetch(`/api/mapel/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('Mata pelajaran berhasil diperbarui.');
      } else {
        await apiFetch('/api/mapel', { method: 'POST', body: JSON.stringify(payload) });
        notify('Mata pelajaran baru berhasil ditambahkan.');
      }
      setModalOpen(false);
      await loadData(true);
      onChanged?.();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan mata pelajaran.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/mapel/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadData(true);
      onChanged?.();
      notify('Mata pelajaran berhasil dihapus.');
    } catch (e: any) {
      setError(e?.message || 'Gagal menghapus mata pelajaran.');
    }
  };

  const handleExportExcel = () => {
    downloadAuthFile(
      `/api/mapel/export/excel?tahun=${activeTahun}&kurikulum=${encodeURIComponent(selectedKurikulum)}`,
      `Kurikulum_Mapel_${activeJenjang?.kode || 'UNIT'}_${activeTahun}.xlsx`
    ).catch((e: any) => setError(e?.message || 'Gagal mengunduh file Excel.'));
  };

  const selectedUnitOption = unitOptions.find((u) => u.nama === selectedKurikulum);

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-5 max-w-7xl mx-auto'}>
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">Kurikulum &amp; Mata Pelajaran</h1>
            <p className="text-sm text-slate-600">
              {activeJenjang?.nama || 'Sekolah'} · Tahun Ajaran {activeTahun}/{activeTahun + 1} · Pilih kurikulum untuk mengelola mapel wajib dan pilihan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export Excel
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={() => openAdd(jenisFilter === 'ALL' ? 'WAJIB' : jenisFilter)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Tambah Mapel
              </button>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-rose-600 hover:text-rose-900" aria-label="Tutup pesan error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Dropdown Kurikulum Sekolah */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex-1 max-w-2xl">
            <label htmlFor="kurikulum-dropdown" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Kurikulum {activeJenjang?.nama_singkat || 'Sekolah'}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Layers className="w-4 h-4 text-teal-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="kurikulum-dropdown"
                  value={selectedKurikulum}
                  onChange={(e) => setSelectedKurikulum(e.target.value)}
                  className="w-full pl-9 pr-4 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600"
                >
                  {(() => {
                    const otherCurriculums = presets
                      ? presets.curriculums.filter((name) => !unitOptions.some((u) => u.nama === name))
                      : [];
                    if (otherCurriculums.length === 0) {
                      return unitOptions.map((opt) => (
                        <option key={opt.kode} value={opt.nama}>
                          {opt.nama}
                        </option>
                      ));
                    }
                    return (
                      <>
                        {unitOptions.length > 0 && (
                          <optgroup label={`Rekomendasi ${activeJenjang?.nama_singkat || 'Unit Ini'}`}>
                            {unitOptions.map((opt) => (
                              <option key={opt.kode} value={opt.nama}>
                                {opt.nama}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="Pilihan Kurikulum Lainnya">
                          {otherCurriculums.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </optgroup>
                      </>
                    );
                  })()}
                </select>
              </div>
              {canWrite && selectedPresetItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowPresetPanel((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" />
                  {missingPresets.length > 0
                    ? `Katalog Mapel (${missingPresets.length} belum aktif)`
                    : 'Lihat Katalog Standar'}
                </button>
              )}
            </div>
            {selectedUnitOption?.deskripsi && (
              <p className="text-xs text-slate-500 mt-1.5">{selectedUnitOption.deskripsi}</p>
            )}
          </div>

          {embedded && canWrite && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>
              <button
                type="button"
                onClick={() => openAdd('WAJIB')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Mapel
              </button>
            </div>
          )}
        </div>

        {/* Clean 4-column unboxed summary strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
          <div className="px-3 py-2 bg-slate-50 rounded-lg">
            <div className="text-xs text-slate-500">Total Mapel Aktif</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {summary.total} <span className="text-xs font-medium text-slate-500">· {summary.totalJp} JP/mgg</span>
            </div>
          </div>
          <div className="px-3 py-2 bg-emerald-50/70 rounded-lg">
            <div className="text-xs text-emerald-700 font-medium">Mata Pelajaran Wajib</div>
            <div className="text-lg font-bold text-emerald-900 tabular-nums mt-0.5">
              {summary.wajibCount} <span className="text-xs font-medium text-emerald-700">· {summary.wajibJp} JP</span>
            </div>
          </div>
          <div className="px-3 py-2 bg-indigo-50/70 rounded-lg">
            <div className="text-xs text-indigo-700 font-medium">Mata Pelajaran Pilihan</div>
            <div className="text-lg font-bold text-indigo-900 tabular-nums mt-0.5">
              {summary.pilihanCount} <span className="text-xs font-medium text-indigo-700">· {summary.pilihanJp} JP</span>
            </div>
          </div>
          <div className="px-3 py-2 bg-amber-50/70 rounded-lg">
            <div className="text-xs text-amber-800 font-medium">Mulok &amp; Kokurikuler</div>
            <div className="text-lg font-bold text-amber-900 tabular-nums mt-0.5">
              {summary.mulokCount + summary.kokuCount}{' '}
              <span className="text-xs font-medium text-amber-700">· {summary.mulokJp + summary.kokuJp} JP</span>
            </div>
          </div>
        </div>

        {/* Preset checklist panel */}
        {showPresetPanel && selectedPresetItems.length > 0 && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Katalog Mata Pelajaran — {selectedKurikulum}</h3>
                <p className="text-xs text-slate-500">Centang mata pelajaran wajib atau pilihan yang ingin diaktifkan di sekolah ini.</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={applyingPreset || checkedPresetCodes.size === 0}
                  onClick={() => handleApplyPreset(Array.from(checkedPresetCodes))}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {applyingPreset ? 'Menerapkan...' : `Terapkan Terpilih (${checkedPresetCodes.size})`}
                </button>
                <button
                  type="button"
                  disabled={applyingPreset || missingPresets.length === 0}
                  onClick={() => handleApplyPreset()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-white border border-teal-300 rounded-lg hover:bg-teal-50 disabled:opacity-50 whitespace-nowrap"
                >
                  Terapkan Semua
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
              {selectedPresetItems.map((item) => {
                const alreadySaved = savedNameSet.has(item.nama_mapel.trim().toLowerCase());
                const jenis = (item.jenis_mapel || 'WAJIB') as JenisMapel;
                const meta = JENIS_META[jenis];
                const isChecked = checkedPresetCodes.has(item.kode_mapel);
                return (
                  <label
                    key={item.kode_mapel}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs transition-colors ${
                      alreadySaved
                        ? 'bg-slate-50 border-slate-200 text-slate-500 cursor-default'
                        : isChecked
                          ? 'bg-teal-50/60 border-teal-300 text-slate-900 cursor-pointer'
                          : 'bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={alreadySaved}
                      checked={alreadySaved || isChecked}
                      onChange={(e) => {
                        setCheckedPresetCodes((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(item.kode_mapel);
                          else next.delete(item.kode_mapel);
                          return next;
                        });
                      }}
                      className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold flex items-center justify-between gap-2">
                        <span className="truncate">{item.nama_mapel}</span>
                        <span className="font-mono text-[11px] tabular-nums shrink-0">{item.jam_per_minggu} JP</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                        <span className={`font-semibold ${meta.textClass}`}>{meta.label}</span>
                        <span>·</span>
                        <span className="font-mono">{item.kode_mapel}</span>
                        <span>·</span>
                        <span className="truncate">{alreadySaved ? 'Sudah aktif' : item.kelompok}</span>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Filter Tabs + Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['ALL', `Semua (${summary.total})`],
                ['WAJIB', `Wajib (${summary.wajibCount})`],
                ['PILIHAN', `Pilihan (${summary.pilihanCount})`],
                ['MULOK', `Mulok (${summary.mulokCount})`],
                ['KOKURIKULER', `Kokurikuler (${summary.kokuCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setJenisFilter(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  jenisFilter === key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari mapel, kode, atau guru..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3 text-left w-12">No</th>
                <th className="px-4 py-3 text-left w-24">Kode</th>
                <th className="px-4 py-3 text-left min-w-[200px]">Mata Pelajaran</th>
                <th className="px-4 py-3 text-left w-32">Jenis</th>
                <th className="px-4 py-3 text-left">Kelompok</th>
                <th className="px-4 py-3 text-right w-24">JP/Mgg</th>
                <th className="px-4 py-3 text-right w-20">KKM</th>
                <th className="px-4 py-3 text-left min-w-[160px]">Guru Pengampu</th>
                {canWrite && <th className="px-4 py-3 text-right w-24">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={canWrite ? 9 : 8} className="px-4 py-10 text-center text-sm text-slate-500">
                    Memuat daftar mata pelajaran...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={canWrite ? 9 : 8} className="px-4 py-12 text-center">
                    <BookOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <div className="text-sm font-semibold text-slate-700">Belum ada mata pelajaran pada filter ini</div>
                    <p className="text-xs text-slate-500 mt-1">
                      Pilih katalog standar di atas atau tambahkan mata pelajaran secara manual.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const jenis = (row.jenis_mapel || 'WAJIB') as JenisMapel;
                  const meta = JENIS_META[jenis] || JENIS_META.WAJIB;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 text-xs text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="px-4 py-3 text-xs font-mono font-bold text-slate-700">{row.kode_mapel}</td>
                      <td className="px-4 py-3">
                        <div className="text-sm font-semibold text-slate-900">{row.nama_mapel}</div>
                        {row.aktif === 0 && <div className="text-[11px] text-rose-600">Nonaktif</div>}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">
                        <span className={meta.textClass}>{meta.label}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{row.kelompok || '-'}</td>
                      <td className="px-4 py-3 text-xs font-mono font-bold text-slate-900 text-right tabular-nums">
                        {row.jam_per_minggu}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-600 text-right tabular-nums">{row.kkm}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{row.guru_pengampu || <span className="text-slate-400">Belum diatur</span>}</td>
                      {canWrite && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(row)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                              aria-label={`Edit ${row.nama_mapel}`}
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(row)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors"
                              aria-label={`Hapus ${row.nama_mapel}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editId ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Tutup modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-lg">
                Kurikulum: <span className="font-semibold text-slate-800">{selectedKurikulum}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Mapel</label>
                  <input
                    type="text"
                    required
                    value={form.kode_mapel}
                    onChange={(e) => setForm({ ...form, kode_mapel: e.target.value.toUpperCase() })}
                    placeholder="MTK"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Mata Pelajaran</label>
                  <input
                    type="text"
                    required
                    value={form.nama_mapel}
                    onChange={(e) => setForm({ ...form, nama_mapel: e.target.value })}
                    placeholder="Contoh: Matematika"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Mata Pelajaran</label>
                  <select
                    value={form.jenis_mapel}
                    onChange={(e) => setForm({ ...form, jenis_mapel: e.target.value as JenisMapel })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  >
                    <option value="WAJIB">Wajib</option>
                    <option value="PILIHAN">Pilihan</option>
                    <option value="MULOK">Muatan Lokal</option>
                    <option value="KOKURIKULER">Kokurikuler</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kelompok</label>
                  <input
                    type="text"
                    value={form.kelompok}
                    onChange={(e) => setForm({ ...form, kelompok: e.target.value })}
                    placeholder="PAI Kemenag / Umum Wajib / Kejuruan"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">JP / Minggu</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={form.jam_per_minggu}
                    onChange={(e) => setForm({ ...form, jam_per_minggu: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">KKM</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.kkm}
                    onChange={(e) => setForm({ ...form, kkm: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={form.aktif}
                    onChange={(e) => setForm({ ...form, aktif: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  >
                    <option value={1}>Aktif</option>
                    <option value={0}>Nonaktif</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Guru Pengampu Default (Opsional)</label>
                <select
                  value={form.guru_id}
                  onChange={(e) => setForm({ ...form, guru_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                >
                  <option value="">— Belum ditentukan —</option>
                  {gurus.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nama} {g.jabatan ? `(${g.jabatan})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Mapel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Hapus Mata Pelajaran</h3>
            <p className="text-sm text-slate-600">
              Yakin ingin menghapus <span className="font-semibold text-slate-900">{deleteTarget.nama_mapel}</span>? Slot jadwal yang menggunakan mata pelajaran ini akan dikosongkan referensinya.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
