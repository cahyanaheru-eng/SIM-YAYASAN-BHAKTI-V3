import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarCog,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile } from '../lib/api';
import type {
  ApplyMode,
  AuthUser,
  HariKode,
  JenjangInfo,
  MataPelajaranRow,
  ModelJadwalRecord,
  ModelJadwalSlotRow,
  SemesterKode,
  SlotTipe,
  TemplateApplyPreviewResponse,
} from '../types';

interface Props {
  user?: AuthUser | null;
  activeJenjang?: JenjangInfo | null;
  activeTahun: number;
  activeSemester?: SemesterKode;
  onOpenRombelJadwal?: (rombelId: number) => void;
}

interface RombelLite {
  id: number;
  tingkat: string;
  nama_kelas: string;
  kurikulum: string;
  wali_kelas: string;
  assigned_model_id: number | null;
  label: string;
}

interface GuruLite {
  id: number;
  nama: string;
  jabatan?: string;
}

const HARI_ORDER: HariKode[] = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU'];
const HARI_LABELS: Record<HariKode, string> = {
  SENIN: 'Senin',
  SELASA: 'Selasa',
  RABU: 'Rabu',
  KAMIS: 'Kamis',
  JUMAT: 'Jumat',
  SABTU: 'Sabtu',
  MINGGU: 'Minggu',
};

const SLOT_TIPE_LABELS: Record<SlotTipe, string> = {
  PELAJARAN: 'Mata Pelajaran',
  UPACARA: 'Upacara Bendera',
  ISTIRAHAT: 'Istirahat',
  LITERASI: 'Literasi / Pembiasaan',
  SHALAT: 'Shalat Berjamaah',
  KEGIATAN: 'Kegiatan Khusus',
};

const CAN_WRITE_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

export default function ModelJadwalView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester = 'GANJIL',
  onOpenRombelJadwal,
}: Props) {
  const canWrite = Boolean(user && CAN_WRITE_ROLES.has(user.role));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [models, setModels] = useState<ModelJadwalRecord[]>([]);
  const [rombels, setRombels] = useState<RombelLite[]>([]);
  const [curriculums, setCurriculums] = useState<string[]>([]);

  // Detail / Editor state
  const [editingModelId, setEditingModelId] = useState<number | null>(null);
  const [editorModel, setEditorModel] = useState<ModelJadwalRecord | null>(null);
  const [editorSlots, setEditorSlots] = useState<ModelJadwalSlotRow[]>([]);
  const [mapelOptions, setMapelOptions] = useState<MataPelajaranRow[]>([]);
  const [guruOptions, setGuruOptions] = useState<GuruLite[]>([]);
  const [slotsDirty, setSlotsDirty] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [savingSlots, setSavingSlots] = useState(false);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    nama_model: '',
    kurikulum: '',
    deskripsi: '',
    jam_mulai_pertama: '06:45',
    durasi_jp_menit: 40,
    max_jam_default: 10,
    max_jp_guru_minggu: 40,
  });

  // Slot edit modal inside editor
  const [slotModal, setSlotModal] = useState<{
    hari: HariKode;
    jam_ke: number;
    slot_tipe: SlotTipe;
    label_kegiatan: string;
    mapel_id: string;
    guru_id: string;
  } | null>(null);

  // Assign modal (bulk multi-rombel + dry-run conflict preview)
  const [assignModel, setAssignModel] = useState<ModelJadwalRecord | null>(null);
  const [selectedRombelIds, setSelectedRombelIds] = useState<number[]>([]);
  const [applyMode, setApplyMode] = useState<ApplyMode>('FILL_EMPTY');
  const [skipConflicts, setSkipConflicts] = useState(true);
  const [previewData, setPreviewData] = useState<TemplateApplyPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ModelJadwalRecord | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const jk = activeJenjang?.kode || '';
      const [res, presetRes] = await Promise.all([
        apiFetch<{ models: ModelJadwalRecord[]; rombels: RombelLite[] }>(
          `/api/model-jadwal?tahun=${activeTahun}&semester=${activeSemester}`
        ),
        apiFetch<{ curriculums: string[]; defaultKurikulum: string }>(
          `/api/mapel/presets${jk ? `?jenjangKode=${encodeURIComponent(jk)}` : ''}`
        ).catch(() => ({ curriculums: ['Kurikulum Merdeka'], defaultKurikulum: 'Kurikulum Merdeka' })),
      ]);
      setModels(res.models || []);
      setRombels(res.rombels || []);
      setCurriculums(presetRes.curriculums || []);
      setCreateForm((prev) => ({
        ...prev,
        kurikulum: prev.kurikulum || presetRes.defaultKurikulum || '',
      }));
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat daftar model jadwal.');
    } finally {
      setLoading(false);
    }
  }, [activeJenjang?.kode, activeTahun, activeSemester]);

  useEffect(() => {
    setEditingModelId(null);
    loadList();
  }, [loadList, activeJenjang?.id]);

  const openEditor = async (id: number) => {
    setError('');
    try {
      const res = await apiFetch<{
        model: ModelJadwalRecord;
        slots: ModelJadwalSlotRow[];
        mapelOptions: MataPelajaranRow[];
        guruOptions: GuruLite[];
        rombels: RombelLite[];
      }>(`/api/model-jadwal/${id}`);
      setEditingModelId(id);
      setEditorModel(res.model);
      setEditorSlots(res.slots || []);
      setMapelOptions(res.mapelOptions || []);
      setGuruOptions(res.guruOptions || []);
      setRombels(res.rombels || []);
      setSlotsDirty(false);
    } catch (e: any) {
      setError(e?.message || 'Gagal membuka editor model jadwal.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.nama_model.trim()) return;
    setError('');
    try {
      const res = await apiFetch<{ id: number }>(`/api/model-jadwal?tahun=${activeTahun}&semester=${activeSemester}`, {
        method: 'POST',
        body: JSON.stringify({
          ...createForm,
          hari_libur: ['MINGGU'],
          max_jam_per_hari: {
            SENIN: createForm.max_jam_default,
            SELASA: createForm.max_jam_default,
            RABU: createForm.max_jam_default,
            KAMIS: createForm.max_jam_default,
            JUMAT: Math.min(createForm.max_jam_default, 6),
            SABTU: Math.min(createForm.max_jam_default, 8),
            MINGGU: 0,
          },
        }),
      });
      setCreateOpen(false);
      setCreateForm((p) => ({ ...p, nama_model: '', deskripsi: '' }));
      notify('Model jadwal baru berhasil dibuat.');
      await loadList();
      await openEditor(res.id);
    } catch (e: any) {
      setError(e?.message || 'Gagal membuat model jadwal.');
    }
  };

  const handleDuplicate = async (m: ModelJadwalRecord) => {
    try {
      await apiFetch(`/api/model-jadwal/${m.id}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ nama_model: `${m.nama_model} (Salinan)` }),
      });
      notify(`Model "${m.nama_model}" berhasil diduplikasi.`);
      await loadList();
    } catch (e: any) {
      setError(e?.message || 'Gagal menduplikasi model jadwal.');
    }
  };

  const handleDeleteModel = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/model-jadwal/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      notify('Model jadwal berhasil dihapus.');
      await loadList();
    } catch (e: any) {
      setError(e?.message || 'Gagal menghapus model jadwal.');
    }
  };

  const handleSaveEditorMeta = async () => {
    if (!editorModel) return;
    setSavingMeta(true);
    setError('');
    try {
      const res = await apiFetch<{ model: ModelJadwalRecord }>(`/api/model-jadwal/${editorModel.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nama_model: editorModel.nama_model,
          kurikulum: editorModel.kurikulum,
          deskripsi: editorModel.deskripsi,
          jam_mulai_pertama: editorModel.jam_mulai_pertama,
          durasi_jp_menit: editorModel.durasi_jp_menit,
          max_jam_default: editorModel.max_jam_default,
          max_jp_guru_minggu: editorModel.max_jp_guru_minggu,
          hari_libur: editorModel.hari_libur,
          max_jam_per_hari: editorModel.max_jam_per_hari,
          jeda: editorModel.jeda,
        }),
      });
      setEditorModel(res.model);
      notify('Pengaturan model jadwal berhasil disimpan.');
      await loadList();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan pengaturan model jadwal.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveEditorSlots = async () => {
    if (!editorModel) return;
    setSavingSlots(true);
    setError('');
    try {
      await apiFetch(`/api/model-jadwal/${editorModel.id}/slots`, {
        method: 'PUT',
        body: JSON.stringify({ slots: editorSlots }),
      });
      setSlotsDirty(false);
      notify('Slot jadwal default berhasil disimpan.');
      await loadList();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan slot default.');
    } finally {
      setSavingSlots(false);
    }
  };

  const openAssignModal = (m: ModelJadwalRecord) => {
    setAssignModel(m);
    setSelectedRombelIds(rombels.map((r) => r.id));
    setApplyMode('FILL_EMPTY');
    setSkipConflicts(true);
    setPreviewData(null);
  };

  const runPreview = async () => {
    if (!assignModel || selectedRombelIds.length === 0) return;
    setPreviewLoading(true);
    setError('');
    try {
      const res = await apiFetch<TemplateApplyPreviewResponse>(`/api/model-jadwal/${assignModel.id}/preview-apply`, {
        method: 'POST',
        body: JSON.stringify({ rombel_ids: selectedRombelIds, mode: applyMode }),
      });
      setPreviewData(res);
    } catch (e: any) {
      setError(e?.message || 'Gagal menjalankan pratinjau konflik.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const executeApply = async () => {
    if (!assignModel || selectedRombelIds.length === 0) return;
    setApplying(true);
    setError('');
    try {
      const res = await apiFetch<{ appliedTotal: number; rombelCount: number }>(`/api/model-jadwal/${assignModel.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({
          rombel_ids: selectedRombelIds,
          mode: applyMode,
          skip_conflicts: skipConflicts,
        }),
      });
      setAssignModel(null);
      setPreviewData(null);
      notify(`Model diterapkan ke ${res.rombelCount} rombel (${res.appliedTotal} slot jadwal).`);
      await loadList();
    } catch (e: any) {
      setError(e?.message || 'Gagal menerapkan model jadwal.');
    } finally {
      setApplying(false);
    }
  };

  const slotMap = useMemo(() => {
    const m = new Map<string, ModelJadwalSlotRow>();
    for (const s of editorSlots) m.set(`${s.hari}:${s.jam_ke}`, s);
    return m;
  }, [editorSlots]);

  const applySlotModalEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!slotModal) return;
    const key = `${slotModal.hari}:${slotModal.jam_ke}`;
    setEditorSlots((prev) => {
      const filtered = prev.filter((s) => `${s.hari}:${s.jam_ke}` !== key);
      if (slotModal.slot_tipe === 'PELAJARAN') {
        const mid = slotModal.mapel_id ? Number(slotModal.mapel_id) : null;
        const gid = slotModal.guru_id ? Number(slotModal.guru_id) : null;
        if (!mid && !gid) return filtered;
        const mp = mapelOptions.find((x) => x.id === mid);
        const g = guruOptions.find((x) => x.id === gid);
        return [
          ...filtered,
          {
            hari: slotModal.hari,
            jam_ke: slotModal.jam_ke,
            slot_tipe: 'PELAJARAN',
            mapel_id: mid,
            guru_id: gid,
            mapel_nama: mp?.nama_mapel || '',
            mapel_kode: mp?.kode_mapel || '',
            mapel_jenis: mp?.jenis_mapel || 'WAJIB',
            guru_nama: g?.nama || '',
          },
        ];
      }
      return [
        ...filtered,
        {
          hari: slotModal.hari,
          jam_ke: slotModal.jam_ke,
          slot_tipe: slotModal.slot_tipe,
          label_kegiatan: slotModal.label_kegiatan.trim() || SLOT_TIPE_LABELS[slotModal.slot_tipe],
          mapel_id: null,
          guru_id: null,
        },
      ];
    });
    setSlotsDirty(true);
    setSlotModal(null);
  };

  const clearSlotModal = () => {
    if (!slotModal) return;
    const key = `${slotModal.hari}:${slotModal.jam_ke}`;
    setEditorSlots((prev) => prev.filter((s) => `${s.hari}:${s.jam_ke}` !== key));
    setSlotsDirty(true);
    setSlotModal(null);
  };

  const assignModalNode = assignModel ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-2xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900">Assign Model ke Rombel</h3>
            <p className="text-xs text-slate-500">{assignModel.nama_model} ({assignModel.slot_count} slot default)</p>
          </div>
          <button type="button" onClick={() => setAssignModel(null)} className="text-slate-400 hover:text-slate-700" aria-label="Tutup modal assign">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4">
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2">Mode Penerapan Jadwal</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className={`p-3 rounded-lg border text-xs cursor-pointer ${applyMode === 'FILL_EMPTY' ? 'bg-teal-50 border-teal-400' : 'border-slate-200'}`}>
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <input type="radio" checked={applyMode === 'FILL_EMPTY'} onChange={() => { setApplyMode('FILL_EMPTY'); setPreviewData(null); }} />
                  Hanya isi slot kosong
                </div>
                <div className="text-slate-500 mt-0.5 pl-5">Jadwal yang sudah ada tidak diubah.</div>
              </label>
              <label className={`p-3 rounded-lg border text-xs cursor-pointer ${applyMode === 'OVERWRITE' ? 'bg-amber-50 border-amber-400' : 'border-slate-200'}`}>
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <input type="radio" checked={applyMode === 'OVERWRITE'} onChange={() => { setApplyMode('OVERWRITE'); setPreviewData(null); }} />
                  Timpa seluruh jadwal
                </div>
                <div className="text-slate-500 mt-0.5 pl-5">Mengganti slot sesuai template ini.</div>
              </label>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-700">Pilih Rombongan Belajar ({selectedRombelIds.length}/{rombels.length})</span>
              <button
                type="button"
                onClick={() =>
                  setSelectedRombelIds(selectedRombelIds.length === rombels.length ? [] : rombels.map((r) => r.id))
                }
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                {selectedRombelIds.length === rombels.length ? 'Batalkan semua' : 'Pilih semua'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
              {rombels.map((r) => {
                const checked = selectedRombelIds.includes(r.id);
                return (
                  <label key={r.id} className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs cursor-pointer ${checked ? 'bg-slate-50 border-teal-300' : 'border-slate-200'}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setPreviewData(null);
                        setSelectedRombelIds((prev) =>
                          e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id)
                        );
                      }}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{r.label}</div>
                      <div className="text-[11px] text-slate-500 truncate">{r.wali_kelas || r.kurikulum}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={skipConflicts} onChange={(e) => setSkipConflicts(e.target.checked)} />
            <span>Lewati otomatis slot yang bentrok lintas rombel/unit saat diterapkan</span>
          </label>

          {previewData && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Hasil Pratinjau (Dry-Run)</span>
                <span className={`text-xs font-bold ${previewData.totalConflicts > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {previewData.totalConflicts > 0 ? `${previewData.totalConflicts} konflik terdeteksi` : 'Bebas konflik'}
                </span>
              </div>
              <div className="space-y-1.5 text-xs">
                {previewData.rombelPreviews.map((rp) => (
                  <div key={rp.rombel_id} className="bg-white border border-slate-200 rounded-lg p-2.5">
                    <div className="flex items-center justify-between font-semibold text-slate-900">
                      <span>{rp.rombel_label}</span>
                      <span className="tabular-nums text-teal-700">{rp.will_apply_count} slot siap dipasang</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Dilewati (sudah terisi): {rp.skipped_existing_count} · Melewati batas/libur: {rp.skipped_limit_count} · Bentrok: {rp.conflicts.length}
                    </div>
                    {rp.conflicts.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        {rp.conflicts.slice(0, 4).map((c, idx) => (
                          <div key={idx} className="text-[11px] text-rose-700 flex items-start gap-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{c.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {previewData.teacherOverloads.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-900">
                  <div className="font-bold">Peringatan Beban Mengajar Guru</div>
                  {previewData.teacherOverloads.map((t) => (
                    <div key={t.guru_id} className="text-[11px] mt-0.5">
                      {t.guru_nama}: {t.total_jp} JP/minggu (batas {t.max_jp} JP)
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 shrink-0 bg-slate-50">
          <button
            type="button"
            onClick={() => setAssignModel(null)}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={previewLoading || selectedRombelIds.length === 0}
            onClick={runPreview}
            className="px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50"
          >
            {previewLoading ? 'Memeriksa...' : 'Pratinjau Konflik'}
          </button>
          <button
            type="button"
            disabled={applying || selectedRombelIds.length === 0}
            onClick={executeApply}
            className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
          >
            {applying ? 'Menerapkan...' : `Terapkan ke ${selectedRombelIds.length} Rombel`}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // ==================== TEMPLATE EDITOR VIEW ====================
  if (editingModelId && editorModel) {
    const activeDays = HARI_ORDER.filter((h) => !editorModel.hari_libur.includes(h));
    return (
      <div className="space-y-5 max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => setEditingModelId(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900 mb-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Daftar Model Jadwal
            </button>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">{editorModel.nama_model}</h1>
            <p className="text-xs text-slate-500">
              Jam masuk {editorModel.jam_mulai_pertama} · {editorModel.durasi_jp_menit} menit/JP · Maks. {editorModel.max_jam_tertinggi} jam/hari
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                downloadAuthFile(
                  `/api/model-jadwal/${editorModel.id}/export/excel`,
                  `Model_Jadwal_${editorModel.nama_model.replace(/\s+/g, '_')}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export
            </button>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => openAssignModal(editorModel)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap"
                >
                  <Send className="w-4 h-4" />
                  Assign ke Rombel
                </button>
                <button
                  type="button"
                  disabled={savingMeta}
                  onClick={handleSaveEditorMeta}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingMeta ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </button>
              </>
            )}
          </div>
        </div>

        {toast && (
          <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
            <Check className="w-4 h-4" />
            <span>{toast}</span>
          </div>
        )}
        {error && (
          <div className="px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium">
            {error}
          </div>
        )}

        {/* Pengaturan Dasar Template */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <h2 className="text-sm font-bold text-slate-900">Pengaturan Waktu, Hari Libur &amp; Batas Jam</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Model Jadwal</label>
              <input
                type="text"
                value={editorModel.nama_model}
                onChange={(e) => setEditorModel({ ...editorModel, nama_model: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kurikulum Terkait</label>
              <select
                value={editorModel.kurikulum}
                onChange={(e) => setEditorModel({ ...editorModel, kurikulum: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              >
                <option value="">— Semua Kurikulum —</option>
                {curriculums.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Batas Beban Guru (JP/Mgg)</label>
              <input
                type="number"
                min={1}
                max={80}
                value={editorModel.max_jp_guru_minggu}
                onChange={(e) => setEditorModel({ ...editorModel, max_jp_guru_minggu: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jam Masuk Kelas Pertama</label>
              <input
                type="time"
                value={editorModel.jam_mulai_pertama}
                onChange={(e) => setEditorModel({ ...editorModel, jam_mulai_pertama: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Durasi per Jam Pelajaran (Menit)</label>
              <input
                type="number"
                min={15}
                max={120}
                value={editorModel.durasi_jp_menit}
                onChange={(e) => setEditorModel({ ...editorModel, durasi_jp_menit: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Default Max Jam / Hari</label>
              <input
                type="number"
                min={1}
                max={16}
                value={editorModel.max_jam_default}
                onChange={(e) => setEditorModel({ ...editorModel, max_jam_default: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
          </div>

          {/* Hari Libur & Max Jam Per Hari */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2">Hari Libur &amp; Jumlah Jam Maksimal per Hari</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {HARI_ORDER.map((hari) => {
                const isLibur = editorModel.hari_libur.includes(hari);
                return (
                  <div
                    key={hari}
                    className={`p-2.5 rounded-lg border text-xs space-y-2 ${
                      isLibur ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    <label className="flex items-center justify-between gap-1 font-semibold cursor-pointer">
                      <span>{HARI_LABELS[hari]}</span>
                      <input
                        type="checkbox"
                        checked={isLibur}
                        onChange={(e) => {
                          const nextLibur = e.target.checked
                            ? Array.from(new Set([...editorModel.hari_libur, hari]))
                            : editorModel.hari_libur.filter((x) => x !== hari);
                          const nextMax = { ...editorModel.max_jam_per_hari };
                          if (e.target.checked) nextMax[hari] = 0;
                          else if (!nextMax[hari]) nextMax[hari] = editorModel.max_jam_default || 10;
                          setEditorModel({ ...editorModel, hari_libur: nextLibur, max_jam_per_hari: nextMax });
                        }}
                        className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                      />
                    </label>
                    {isLibur ? (
                      <div className="text-[11px] font-semibold text-rose-600">Libur</div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-500">Max:</span>
                        <input
                          type="number"
                          min={1}
                          max={16}
                          value={editorModel.max_jam_per_hari[hari] ?? editorModel.max_jam_default}
                          onChange={(e) =>
                            setEditorModel({
                              ...editorModel,
                              max_jam_per_hari: {
                                ...editorModel.max_jam_per_hari,
                                [hari]: Math.max(1, Math.min(16, Number(e.target.value))),
                              },
                            })
                          }
                          className="w-12 px-1.5 py-0.5 text-xs font-mono tabular-nums border border-slate-300 rounded text-center"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5">Centang kotak di samping nama hari untuk menandainya sebagai hari libur. Klik &ldquo;Simpan Pengaturan&rdquo; untuk memperbarui rentang waktu tabel di bawah.</p>
          </div>

          {/* Optional Jeda / Istirahat */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700">Jeda / Istirahat Otomatis (Opsional)</div>
              {canWrite && (
                <button
                  type="button"
                  onClick={() =>
                    setEditorModel({
                      ...editorModel,
                      jeda: [...(editorModel.jeda || []), { after_jam: 4, durasi_menit: 15, label: 'Istirahat 1' }],
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Istirahat
                </button>
              )}
            </div>
            {(editorModel.jeda || []).length === 0 ? (
              <p className="text-xs text-slate-500">Tanpa jeda tambahan — jam pelajaran berurutan setiap {editorModel.durasi_jp_menit} menit mulai {editorModel.jam_mulai_pertama}.</p>
            ) : (
              <div className="space-y-2">
                {editorModel.jeda.map((j, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2 text-xs bg-slate-50 p-2 rounded-lg">
                    <span className="text-slate-600">Setelah Jam ke-</span>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={j.after_jam}
                      onChange={(e) => {
                        const next = [...editorModel.jeda];
                        next[idx] = { ...next[idx], after_jam: Number(e.target.value) };
                        setEditorModel({ ...editorModel, jeda: next });
                      }}
                      className="w-14 px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                    />
                    <input
                      type="text"
                      value={j.label}
                      onChange={(e) => {
                        const next = [...editorModel.jeda];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setEditorModel({ ...editorModel, jeda: next });
                      }}
                      className="px-2 py-1 bg-white border border-slate-300 rounded w-36"
                      placeholder="Label istirahat"
                    />
                    <input
                      type="number"
                      min={5}
                      max={90}
                      value={j.durasi_menit}
                      onChange={(e) => {
                        const next = [...editorModel.jeda];
                        next[idx] = { ...next[idx], durasi_menit: Number(e.target.value) };
                        setEditorModel({ ...editorModel, jeda: next });
                      }}
                      className="w-16 px-2 py-1 font-mono bg-white border border-slate-300 rounded"
                    />
                    <span className="text-slate-500">menit</span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditorModel({
                          ...editorModel,
                          jeda: editorModel.jeda.filter((_, i) => i !== idx),
                        })
                      }
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                      aria-label="Hapus jeda"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Default Slot Grid */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Slot Jadwal Default Template</h2>
              <p className="text-xs text-slate-500">Klik slot [+] untuk mengisi PTK &amp; mata pelajaran atau kegiatan rutin (Upacara, Istirahat, Literasi).</p>
            </div>
            {canWrite && (
              <button
                type="button"
                disabled={savingSlots || !slotsDirty}
                onClick={handleSaveEditorSlots}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Check className="w-4 h-4" />
                {savingSlots ? 'Menyimpan...' : slotsDirty ? 'Simpan Slot Default' : 'Slot Tersimpan'}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                  <th className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-3 py-3 text-center w-28 min-w-[112px]">
                    JAM
                  </th>
                  {activeDays.map((h) => (
                    <th key={h} className="px-2 py-3 text-center min-w-[144px] border-r border-slate-200 last:border-r-0">
                      {HARI_LABELS[h].toUpperCase()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {editorModel.generated_jam_times.map((jt) => (
                  <React.Fragment key={jt.jam_ke}>
                    <tr className="border-b border-slate-200 last:border-b-0">
                      <td className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-2 py-3 text-center align-middle">
                        <div className="text-xs font-bold text-slate-900">Jam {jt.jam_ke}</div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                          {jt.mulai}–{jt.selesai}
                        </div>
                      </td>
                      {activeDays.map((hari) => {
                        const maxH = editorModel.max_jam_per_hari[hari] ?? editorModel.max_jam_default;
                        if (jt.jam_ke > maxH) {
                          return (
                            <td key={hari} className="px-2 py-2 bg-slate-50/70 text-center text-xs text-slate-400 border-r border-slate-200 last:border-r-0">
                              —
                            </td>
                          );
                        }
                        const slot = slotMap.get(`${hari}:${jt.jam_ke}`);
                        return (
                          <td key={hari} className="p-1.5 border-r border-slate-200 last:border-r-0 align-top">
                            {slot ? (
                              <button
                                type="button"
                                onClick={() =>
                                  canWrite &&
                                  setSlotModal({
                                    hari,
                                    jam_ke: jt.jam_ke,
                                    slot_tipe: slot.slot_tipe,
                                    label_kegiatan: slot.label_kegiatan || '',
                                    mapel_id: slot.mapel_id ? String(slot.mapel_id) : '',
                                    guru_id: slot.guru_id ? String(slot.guru_id) : '',
                                  })
                                }
                                className={`w-full text-left p-2 rounded-lg border transition-colors min-h-[68px] ${
                                  slot.slot_tipe === 'PELAJARAN'
                                    ? 'bg-emerald-50/70 border-emerald-300 hover:bg-emerald-50'
                                    : 'bg-sky-50/80 border-sky-300 hover:bg-sky-50'
                                }`}
                              >
                                <div className="text-[10px] font-mono text-slate-500 tabular-nums">{jt.mulai}–{jt.selesai}</div>
                                <div className="text-xs font-bold text-slate-900 line-clamp-1 mt-0.5">
                                  {slot.slot_tipe === 'PELAJARAN'
                                    ? slot.mapel_nama || 'Pilih Mapel'
                                    : slot.label_kegiatan || SLOT_TIPE_LABELS[slot.slot_tipe]}
                                </div>
                                {slot.slot_tipe === 'PELAJARAN' && (
                                  <div className="text-[11px] text-slate-600 truncate mt-0.5">
                                    {slot.guru_nama || 'Tanpa PTK'}
                                  </div>
                                )}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!canWrite}
                                onClick={() =>
                                  setSlotModal({
                                    hari,
                                    jam_ke: jt.jam_ke,
                                    slot_tipe: 'PELAJARAN',
                                    label_kegiatan: '',
                                    mapel_id: '',
                                    guru_id: '',
                                  })
                                }
                                aria-label={`Isi template ${HARI_LABELS[hari]} Jam ${jt.jam_ke}`}
                                className="w-full min-h-[68px] flex items-center justify-center rounded-lg hover:bg-slate-50 transition-colors"
                              >
                                <span className="w-7 h-7 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center hover:bg-teal-100 hover:text-teal-700 transition-colors">
                                  <Plus className="w-4 h-4" />
                                </span>
                              </button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                    {jt.jeda_setelah && (
                      <tr className="bg-amber-50/60 border-b border-amber-200">
                        <td className="sticky left-0 z-10 bg-amber-50 border-r border-amber-200 px-2 py-1.5 text-center text-[11px] font-mono text-amber-800 tabular-nums">
                          {jt.jeda_setelah.mulai}–{jt.jeda_setelah.selesai}
                        </td>
                        <td colSpan={activeDays.length} className="px-3 py-1.5 text-center text-xs font-semibold text-amber-800">
                          {jt.jeda_setelah.label} ({jt.jeda_setelah.durasi_menit} menit)
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Slot Modal */}
        {slotModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Slot Default · {HARI_LABELS[slotModal.hari]} Jam {slotModal.jam_ke}
                </h3>
                <button type="button" onClick={() => setSlotModal(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={applySlotModalEdit} className="p-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Slot</label>
                  <select
                    value={slotModal.slot_tipe}
                    onChange={(e) => setSlotModal({ ...slotModal, slot_tipe: e.target.value as SlotTipe })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  >
                    {Object.entries(SLOT_TIPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                {slotModal.slot_tipe === 'PELAJARAN' ? (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
                      <select
                        value={slotModal.mapel_id}
                        onChange={(e) => {
                          const mid = e.target.value;
                          const mp = mapelOptions.find((x) => String(x.id) === mid);
                          setSlotModal({
                            ...slotModal,
                            mapel_id: mid,
                            guru_id: mp?.guru_id ? String(mp.guru_id) : '',
                          });
                        }}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      >
                        <option value="">— Pilih Mata Pelajaran —</option>
                        {mapelOptions.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nama_mapel} ({m.kode_mapel})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">PTK / Guru</label>
                      <select
                        value={slotModal.guru_id}
                        onChange={(e) => setSlotModal({ ...slotModal, guru_id: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      >
                        <option value="">— Pilih PTK / Guru —</option>
                        {guruOptions.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.nama}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kegiatan</label>
                    <input
                      type="text"
                      value={slotModal.label_kegiatan}
                      onChange={(e) => setSlotModal({ ...slotModal, label_kegiatan: e.target.value })}
                      placeholder={SLOT_TIPE_LABELS[slotModal.slot_tipe]}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={clearSlotModal}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-800"
                  >
                    Kosongkan Slot
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSlotModal(null)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                    >
                      Pasang
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {assignModalNode}
      </div>
    );
  }

  // ==================== MODEL LIST VIEW ====================
  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Pengaturan Jadwal (Model Jadwal)</h1>
          <p className="text-sm text-slate-600">
            {activeJenjang?.nama || 'Sekolah'} · TA {activeTahun}/{activeTahun + 1} ({activeSemester}) · Template jam masuk 06:45 (40 menit/JP), hari libur, dan penerapan massal ke rombel.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Buat Model Jadwal
          </button>
        )}
      </div>

      {toast && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-rose-600 hover:text-rose-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Memuat template model jadwal...
        </div>
      ) : models.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <CalendarCog className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <div className="text-sm font-semibold text-slate-700">Belum ada Model Jadwal</div>
          <p className="text-xs text-slate-500 mt-1">Buat template jadwal pertama untuk mengatur jam masuk, hari libur, dan slot default.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {models.map((m) => (
            <div key={m.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{m.nama_model}</h2>
                    <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>{m.kurikulum || 'Semua Kurikulum'}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">Masuk {m.jam_mulai_pertama}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{m.durasi_jp_menit} mnt/JP</span>
                    </div>
                  </div>
                  {m.is_default && (
                    <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md shrink-0">
                      Default
                    </span>
                  )}
                </div>

                {m.deskripsi && <p className="text-xs text-slate-600">{m.deskripsi}</p>}

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <div className="text-slate-500">Slot Default</div>
                    <div className="font-bold text-slate-900 tabular-nums">{m.slot_count} slot</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Rombel Terpasang</div>
                    <div className="font-bold text-slate-900 tabular-nums">{m.assigned_rombel_count} rombel</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Hari Libur</div>
                    <div className="font-bold text-slate-900 truncate">
                      {m.hari_libur.length > 0 ? m.hari_libur.map((h) => HARI_LABELS[h]).join(', ') : 'Tidak ada'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => openEditor(m.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Atur Template &amp; Slot
                </button>
                {canWrite && (
                  <>
                    <button
                      type="button"
                      onClick={() => openAssignModal(m)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Assign ke Rombel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicate(m)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                      aria-label={`Duplikasi ${m.nama_model}`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Duplikasi
                    </button>
                    {!m.is_default && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(m)}
                        className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg ml-auto"
                        aria-label={`Hapus ${m.nama_model}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Quick List Rombel */}
      {rombels.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Status Model Jadwal per Rombel</h2>
            <span className="text-xs text-slate-500 tabular-nums">{rombels.length} rombel aktif</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2.5 text-left">Rombel</th>
                  <th className="px-4 py-2.5 text-left">Kurikulum</th>
                  <th className="px-4 py-2.5 text-left">Wali Kelas</th>
                  <th className="px-4 py-2.5 text-left">Model Terpasang</th>
                  {onOpenRombelJadwal && <th className="px-4 py-2.5 text-right">Jadwal</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rombels.map((r) => {
                  const explicitModel = models.find((m) => m.id === r.assigned_model_id);
                  const fallbackModel = models.find((m) => m.is_default);
                  const assigned = explicitModel || fallbackModel;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{r.label}</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.kurikulum || '-'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.wali_kelas || '-'}</td>
                      <td className="px-4 py-2.5">
                        {assigned ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={explicitModel ? 'font-medium text-teal-800' : 'text-slate-600'}>
                              {assigned.nama_model}
                            </span>
                            {!explicitModel && (
                              <span className="text-[11px] font-medium text-slate-500">(Default)</span>
                            )}
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      {onOpenRombelJadwal && (
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenRombelJadwal(r.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-teal-700 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            Buka Matriks
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Buat Model Jadwal Baru</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Model</label>
                <input
                  type="text"
                  required
                  value={createForm.nama_model}
                  onChange={(e) => setCreateForm({ ...createForm, nama_model: e.target.value })}
                  placeholder="Contoh: Jadwal Reguler 2026-2027"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kurikulum</label>
                <select
                  value={createForm.kurikulum}
                  onChange={(e) => setCreateForm({ ...createForm, kurikulum: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="">— Semua Kurikulum —</option>
                  {curriculums.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jam Masuk</label>
                  <input
                    type="time"
                    value={createForm.jam_mulai_pertama}
                    onChange={(e) => setCreateForm({ ...createForm, jam_mulai_pertama: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Menit per JP</label>
                  <input
                    type="number"
                    min={15}
                    max={120}
                    value={createForm.durasi_jp_menit}
                    onChange={(e) => setCreateForm({ ...createForm, durasi_jp_menit: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Max Jam / Hari</label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={createForm.max_jam_default}
                    onChange={(e) => setCreateForm({ ...createForm, max_jam_default: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Max JP Guru / Mgg</label>
                  <input
                    type="number"
                    min={1}
                    max={80}
                    value={createForm.max_jp_guru_minggu}
                    onChange={(e) => setCreateForm({ ...createForm, max_jp_guru_minggu: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800">
                  Buat Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Massal Modal + Dry-Run Conflict Preview */}
      {assignModalNode}

      {/* Delete Confirm */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Hapus Model Jadwal</h3>
            <p className="text-sm text-slate-600">
              Yakin ingin menghapus template <span className="font-semibold text-slate-900">{deleteTarget.nama_model}</span>?
            </p>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
                Batal
              </button>
              <button type="button" onClick={handleDeleteModel} className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700">
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
