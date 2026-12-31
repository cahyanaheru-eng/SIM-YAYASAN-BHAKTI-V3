import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  Home,
  Layers,
  Plus,
  Printer,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile } from '../lib/api';
import type {
  AuthUser,
  HariKode,
  JadwalMengajarResponse,
  JadwalSlotRow,
  JenisGuru,
  JenisMapel,
  PenempatanGuru,
  PengampuRombelRow,
  SemesterKode,
  SlotTipe,
  TipeGuru,
} from '../types';

interface Props {
  rombelId: number;
  user?: AuthUser | null;
  activeTahun: number;
  activeSemester?: SemesterKode;
  onBack: () => void;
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

const JENIS_MAPEL_LABELS: Record<JenisMapel, string> = {
  WAJIB: 'Wajib',
  PILIHAN: 'Pilihan',
  MULOK: 'Mulok',
  KOKURIKULER: 'Kokurikuler',
};

const JENIS_GURU_LABELS: Record<JenisGuru, string> = {
  GURU_MAPEL: 'Guru Mapel',
  GURU_KELAS: 'Guru Kelas',
  GURU_BK: 'Guru BK',
  PEMBINA: 'Pembina',
  USTADZ: 'Ustadz',
};

const CAN_WRITE_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

export function JadwalMengajarView({
  rombelId,
  user,
  activeTahun,
  activeSemester = 'GANJIL',
  onBack,
}: Props) {
  const canWrite = Boolean(user && CAN_WRITE_ROLES.has(user.role));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [data, setData] = useState<JadwalMengajarResponse | null>(null);

  const [viewMode, setViewMode] = useState<'MATRIX' | 'PENGAMPU'>('MATRIX');
  const [exportOpen, setExportOpen] = useState(false);
  const [regulasiOpen, setRegulasiOpen] = useState(false);

  // Slot edit / add modal (click '+' or click filled slot card)
  const [slotModal, setSlotModal] = useState<{
    hari: HariKode;
    jam_ke: number;
    existingId?: number;
    slot_tipe: SlotTipe;
    label_kegiatan: string;
    mapel_id: string;
    guru_id: string;
    catatan: string;
  } | null>(null);
  const [slotSaving, setSlotSaving] = useState(false);
  const [slotError, setSlotError] = useState('');

  // Pengampu modals
  const [addPengampuOpen, setAddPengampuOpen] = useState(false);
  const [pengampuForm, setPengampuForm] = useState({
    mapel_id: '',
    guru_id: '',
    jenis_guru: 'GURU_MAPEL' as JenisGuru,
    penempatan: 'SATMINKAL' as PenempatanGuru,
    tipe: 'UTAMA' as TipeGuru,
  });
  const [deletePengampuTarget, setDeletePengampuTarget] = useState<PengampuRombelRow | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<JadwalMengajarResponse>(
        `/api/rombel/${rombelId}/jadwal-mengajar?tahun=${activeTahun}&semester=${activeSemester}`
      );
      setData(res);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat jadwal mengajar rombel.');
    } finally {
      setLoading(false);
    }
  }, [rombelId, activeTahun, activeSemester]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Quick maps for matrix lookup & regulasi compliance coloring
  const slotMap = useMemo(() => {
    const m = new Map<string, JadwalSlotRow>();
    for (const s of data?.slots || []) {
      m.set(`${s.hari}:${s.jam_ke}`, s);
    }
    return m;
  }, [data?.slots]);

  const regulasiByMapel = useMemo(() => {
    const m = new Map<
      number,
      { memenuhi: boolean; target_jp: number; terjadwal_jp: number; kurang_jp: number; lebih_jp?: number; luar_target?: boolean }
    >();
    for (const r of data?.regulasi?.perMapel || []) {
      m.set(r.mapel_id, r);
    }
    return m;
  }, [data?.regulasi]);

  const activeDays = useMemo(() => {
    const libur = new Set(data?.modelJadwal?.hari_libur || ['MINGGU']);
    return HARI_ORDER.filter((h) => !libur.has(h));
  }, [data?.modelJadwal?.hari_libur]);

  // Live conflict check for currently open slot modal
  const liveModalConflict = useMemo(() => {
    if (!slotModal || !data || slotModal.slot_tipe !== 'PELAJARAN' || !slotModal.guru_id) return null;
    const gid = Number(slotModal.guru_id);
    const guru = data.guruOptions.find((g) => g.id === gid);
    const found = data.otherRombelSlots.find((ext) => {
      if (ext.hari !== slotModal.hari || ext.jam_ke !== slotModal.jam_ke) return false;
      if (ext.guru_id === gid) return true;
      if (guru?.orang_id && ext.guru_orang_id && guru.orang_id === ext.guru_orang_id) return true;
      return false;
    });
    if (!found) return null;
    const crossUnit = found.jenjang_id !== data.header.jenjang_id;
    const unitInfo = crossUnit && found.jenjang_nama_singkat ? ` (${found.jenjang_nama_singkat})` : '';
    return `Bentrok: ${guru?.nama || 'Guru'} sudah mengajar di ${found.rombel_label}${unitInfo}${found.mapel_nama ? ` — ${found.mapel_nama}` : ''} pada ${HARI_LABELS[slotModal.hari]} Jam ke-${slotModal.jam_ke}.`;
  }, [slotModal, data]);

  // Check if any existing slot conflicts
  const conflictKeySet = useMemo(() => {
    const s = new Set<string>();
    if (!data) return s;
    for (const slot of data.slots) {
      if (slot.slot_tipe !== 'PELAJARAN' || !slot.guru_id) continue;
      const hit = data.otherRombelSlots.some((ext) => {
        if (ext.hari !== slot.hari || ext.jam_ke !== slot.jam_ke) return false;
        if (ext.guru_id === slot.guru_id) return true;
        if (slot.guru_orang_id && ext.guru_orang_id && slot.guru_orang_id === ext.guru_orang_id) return true;
        return false;
      });
      if (hit) s.add(`${slot.hari}:${slot.jam_ke}`);
    }
    return s;
  }, [data]);

  const openEmptySlot = (hari: HariKode, jamKe: number) => {
    if (!canWrite) return;
    setSlotError('');
    setSlotModal({
      hari,
      jam_ke: jamKe,
      slot_tipe: 'PELAJARAN',
      label_kegiatan: '',
      mapel_id: '',
      guru_id: '',
      catatan: '',
    });
  };

  const openFilledSlot = (slot: JadwalSlotRow) => {
    setSlotError('');
    setSlotModal({
      hari: slot.hari,
      jam_ke: slot.jam_ke,
      existingId: slot.id,
      slot_tipe: slot.slot_tipe || 'PELAJARAN',
      label_kegiatan: slot.label_kegiatan || '',
      mapel_id: slot.mapel_id ? String(slot.mapel_id) : '',
      guru_id: slot.guru_id ? String(slot.guru_id) : '',
      catatan: slot.catatan || '',
    });
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slotModal || !canWrite) return;
    if (liveModalConflict) {
      setSlotError(liveModalConflict);
      return;
    }
    setSlotSaving(true);
    setSlotError('');
    try {
      const updated = await apiFetch<JadwalMengajarResponse>(
        `/api/rombel/${rombelId}/jadwal-mengajar/slot?tahun=${activeTahun}&semester=${activeSemester}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            hari: slotModal.hari,
            jam_ke: slotModal.jam_ke,
            slot_tipe: slotModal.slot_tipe,
            label_kegiatan: slotModal.label_kegiatan,
            mapel_id: slotModal.mapel_id ? Number(slotModal.mapel_id) : null,
            guru_id: slotModal.guru_id ? Number(slotModal.guru_id) : null,
            catatan: slotModal.catatan,
          }),
        }
      );
      setData(updated);
      setSlotModal(null);
      notify(`Slot ${HARI_LABELS[slotModal.hari]} Jam ke-${slotModal.jam_ke} berhasil disimpan.`);
    } catch (e: any) {
      setSlotError(e?.message || 'Gagal menyimpan slot jadwal.');
    } finally {
      setSlotSaving(false);
    }
  };

  const handleClearSlot = async () => {
    if (!slotModal || !canWrite) return;
    if (!slotModal.existingId) {
      setSlotModal(null);
      return;
    }
    setSlotSaving(true);
    try {
      const updated = await apiFetch<JadwalMengajarResponse>(
        `/api/rombel/${rombelId}/jadwal-mengajar/slots/${slotModal.existingId}?tahun=${activeTahun}&semester=${activeSemester}`,
        { method: 'DELETE' }
      );
      setData(updated);
      setSlotModal(null);
      notify('Slot jadwal berhasil dikosongkan.');
    } catch (e: any) {
      setSlotError(e?.message || 'Gagal menghapus slot.');
    } finally {
      setSlotSaving(false);
    }
  };

  // Duplicate check for Tambah Guru Pengampu modal
  const isDuplicatePengampu = useMemo(() => {
    if (!data || !pengampuForm.guru_id || !pengampuForm.mapel_id) return false;
    return data.pengampu.some(
      (p) => p.guru_id === Number(pengampuForm.guru_id) && p.mapel_id === Number(pengampuForm.mapel_id)
    );
  }, [data, pengampuForm.guru_id, pengampuForm.mapel_id]);

  const handleAddPengampu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pengampuForm.guru_id || !pengampuForm.mapel_id || isDuplicatePengampu) return;
    try {
      const updated = await apiFetch<JadwalMengajarResponse>(
        `/api/rombel/${rombelId}/jadwal-mengajar/pengampu?tahun=${activeTahun}&semester=${activeSemester}`,
        {
          method: 'POST',
          body: JSON.stringify({
            mapel_id: Number(pengampuForm.mapel_id),
            guru_id: Number(pengampuForm.guru_id),
            jenis_guru: pengampuForm.jenis_guru,
            penempatan: pengampuForm.penempatan,
            tipe: pengampuForm.tipe,
          }),
        }
      );
      setData(updated);
      setAddPengampuOpen(false);
      setPengampuForm({ mapel_id: '', guru_id: '', jenis_guru: 'GURU_MAPEL', penempatan: 'SATMINKAL', tipe: 'UTAMA' });
      notify('Guru pengampu berhasil ditambahkan.');
    } catch (e: any) {
      setError(e?.message || 'Gagal menambahkan guru pengampu.');
    }
  };

  const handleDeletePengampu = async () => {
    if (!deletePengampuTarget) return;
    try {
      const updated = await apiFetch<JadwalMengajarResponse>(
        `/api/rombel/${rombelId}/jadwal-mengajar/pengampu/${deletePengampuTarget.id}?tahun=${activeTahun}&semester=${activeSemester}`,
        { method: 'DELETE' }
      );
      setData(updated);
      setDeletePengampuTarget(null);
      notify('Guru pengampu berhasil dihapus.');
    } catch (e: any) {
      setError(e?.message || 'Gagal menghapus guru pengampu.');
    }
  };

  const handleExport = (type: 'excel' | 'csv' | 'pdf') => {
    setExportOpen(false);
    const name = (data?.header?.nama_kelas || 'Kelas').replace(/\s+/g, '_');
    const ext = type === 'excel' ? 'xlsx' : type;
    downloadAuthFile(
      `/api/rombel/${rombelId}/jadwal-mengajar/export/${type}?tahun=${activeTahun}&semester=${activeSemester}`,
      `Jadwal_${name}_${activeTahun}.${ext}`
    ).catch((e: any) => setError(e?.message || `Gagal export ${type.toUpperCase()}.`));
  };

  if (loading && !data) {
    return (
      <div className="max-w-7xl mx-auto p-6 bg-white border border-slate-200 rounded-xl text-center text-sm text-slate-500">
        Memuat matriks jadwal kelas...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-white border border-rose-200 rounded-xl space-y-3">
        <div className="text-sm font-semibold text-rose-700">{error || 'Data jadwal tidak tersedia.'}</div>
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
          <ArrowLeft className="w-4 h-4" />
          Kembali
        </button>
      </div>
    );
  }

  const { header, modelJadwal, regulasi } = data;
  const jamTimes = modelJadwal.generated_jam_times || [];
  const overLimitTeachers = regulasi.teacherLoads.filter((t) => t.over_limit);

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Breadcrumb — matches EMIS GTK reference */}
      <nav aria-label="Breadcrumb" className="print:hidden bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 hover:text-teal-700 font-medium">
          <Home className="w-3.5 h-3.5" />
          Beranda
        </button>
        <span className="text-slate-300">/</span>
        <button type="button" onClick={onBack} className="hover:text-teal-700 font-medium">
          Jadwal Mengajar
        </button>
        <span className="text-slate-300">/</span>
        <span>Jadwal Per Kelas</span>
        <span className="text-slate-300">/</span>
        <span className="font-bold text-teal-800">{header.nama_kelas}</span>
      </nav>

      {/* Main Header — mirrors EMIS GTK Jadwal Kelas PDF */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-2">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              {/^kelas\s+/i.test(header.nama_kelas) ? `Jadwal ${header.nama_kelas}` : `Jadwal Kelas ${header.nama_kelas}`}
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Klik slot kosong [+] untuk mengisi jadwal, klik slot terisi untuk melihat detail
            </p>
          </div>

          {/* Info Metadata (clean unboxed with subtle tint, matching PDF) */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-50 border border-sky-200 text-sky-900 font-medium">
              <CalendarDays className="w-3.5 h-3.5 text-sky-700" />
              <span>Model: <strong className="font-semibold">{modelJadwal.nama_model}</strong></span>
              <span className="text-sky-700 tabular-nums">(Max {modelJadwal.max_jam_tertinggi} jam/hari)</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium">
              <Layers className="w-3.5 h-3.5 text-emerald-700" />
              <span>Kurikulum: <strong className="font-semibold">{header.kurikulum}</strong></span>
            </span>
            <span className="text-slate-500 font-mono tabular-nums px-1">
              Masuk {modelJadwal.jam_mulai_pertama} · {modelJadwal.durasi_jp_menit} mnt/JP
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="print:hidden flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setRegulasiOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-50 transition-colors whitespace-nowrap"
          >
            <ClipboardList className="w-4 h-4" />
            Detail Regulasi
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            {exportOpen && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-44 bg-white border border-slate-200 rounded-lg shadow-lg z-30 py-1 text-xs font-medium text-slate-700">
                <button type="button" onClick={() => handleExport('excel')} className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-emerald-700" /> Excel (.xlsx)
                </button>
                <button type="button" onClick={() => handleExport('csv')} className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-sky-700" /> CSV (.csv)
                </button>
                <button type="button" onClick={() => handleExport('pdf')} className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-rose-700" /> PDF (.pdf)
                </button>
                <button
                  type="button"
                  onClick={() => { setExportOpen(false); window.print(); }}
                  className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 border-t border-slate-100 mt-1 pt-2"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-600" /> Cetak Halaman
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-800 rounded-lg hover:bg-slate-900 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali
          </button>
        </div>
      </div>

      {toast && (
        <div className="print:hidden px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="print:hidden px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}><X className="w-4 h-4" /></button>
        </div>
      )}
      {(conflictKeySet.size > 0 || overLimitTeachers.length > 0) && (
        <div className="print:hidden px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          {conflictKeySet.size > 0 && (
            <span className="font-semibold text-rose-700">{conflictKeySet.size} slot terdeteksi bentrok jadwal guru.</span>
          )}
          {overLimitTeachers.length > 0 && (
            <span>
              {overLimitTeachers.length} guru melebihi batas beban {modelJadwal.max_jp_guru_minggu} JP/minggu.
            </span>
          )}
        </div>
      )}

      {/* Kesesuaian Regulasi Progress Card — matches EMIS GTK PDF */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2 className="text-sm font-bold text-slate-900">Kesesuaian Regulasi</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            Wali Kelas: <span className="font-semibold text-slate-700">{header.wali_kelas}</span> · {header.jumlah_siswa}/{header.kapasitas} siswa
          </span>
        </div>
        <div className="text-xs text-slate-600 tabular-nums">
          Target <span className="font-mono font-semibold text-slate-900">{regulasi.target_jp}</span> JP · Terjadwal{' '}
          <span className="font-mono font-semibold text-slate-900">{regulasi.terjadwal_jp}</span> JP · Kurang{' '}
          <span className="font-mono font-semibold text-slate-900">{regulasi.kurang_jp}</span> JP
          {(regulasi.lebih_jp || 0) > 0 && (
            <>
              {' '}· Lebih <span className="font-mono font-semibold text-sky-700">{regulasi.lebih_jp}</span> JP
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <div className="flex-1 min-w-[180px] max-w-sm h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                regulasi.status === 'LENGKAP' ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
              style={{ width: `${regulasi.percent}%` }}
            />
          </div>
          <span className="text-sm font-bold text-slate-900 tabular-nums">{regulasi.percent}%</span>
          <span
            className={`text-xs font-semibold px-2.5 py-0.5 rounded-md border ${
              regulasi.status === 'LENGKAP'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {regulasi.status === 'LENGKAP' ? 'Lengkap' : 'Belum Lengkap'}
          </span>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('MATRIX')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'MATRIX' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            Matriks Mingguan
          </button>
          <button
            type="button"
            onClick={() => setViewMode('PENGAMPU')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              viewMode === 'PENGAMPU' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Daftar Guru Pengampu ({data.pengampu.length})
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: EMIS GTK WEEKLY MATRIX ==================== */}
      {viewMode === 'MATRIX' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                  <th className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-3 py-3.5 text-center w-28 min-w-[110px]">
                    JAM
                  </th>
                  {activeDays.map((hari) => (
                    <th
                      key={hari}
                      className="px-2 py-3.5 text-center min-w-[148px] border-r border-slate-200 last:border-r-0 tracking-wide"
                    >
                      {HARI_LABELS[hari].toUpperCase()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jamTimes.map((jt) => (
                  <React.Fragment key={jt.jam_ke}>
                    <tr className="border-b border-slate-200 last:border-b-0">
                      <td className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-2 py-4 text-center align-middle">
                        <div className="text-xs font-bold text-slate-900">Jam {jt.jam_ke}</div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5 whitespace-nowrap">
                          {jt.mulai}–{jt.selesai}
                        </div>
                      </td>
                      {activeDays.map((hari) => {
                        const maxH = modelJadwal.max_jam_per_hari?.[hari] ?? modelJadwal.max_jam_default;
                        if (jt.jam_ke > maxH) {
                          return (
                            <td
                              key={hari}
                              className="px-2 py-3 bg-slate-50/70 text-center text-xs text-slate-400 border-r border-slate-200 last:border-r-0"
                            >
                              —
                            </td>
                          );
                        }

                        const key = `${hari}:${jt.jam_ke}`;
                        const slot = slotMap.get(key);

                        if (!slot) {
                          return (
                            <td key={hari} className="p-2 border-r border-slate-200 last:border-r-0 align-middle text-center">
                              <button
                                type="button"
                                disabled={!canWrite}
                                onClick={() => openEmptySlot(hari, jt.jam_ke)}
                                aria-label={`Tambah jadwal ${HARI_LABELS[hari]} Jam ${jt.jam_ke}`}
                                className="mx-auto w-9 h-9 rounded-full bg-slate-200/80 text-slate-500 flex items-center justify-center hover:bg-teal-100 hover:text-teal-700 disabled:opacity-50 transition-colors"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </td>
                          );
                        }

                        const isConflict = conflictKeySet.has(key);
                        const isNonLesson = slot.slot_tipe !== 'PELAJARAN';
                        const reg = slot.mapel_id ? regulasiByMapel.get(slot.mapel_id) : undefined;
                        const isLuarTarget = !isNonLesson && Boolean(reg?.luar_target);
                        const isKurang = !isNonLesson && reg && !reg.memenuhi;

                        let cardClasses = 'bg-emerald-50/80 border-emerald-400 hover:bg-emerald-50 text-emerald-950';
                        if (isConflict) {
                          cardClasses = 'bg-rose-50 border-rose-500 hover:bg-rose-100/70 text-rose-950';
                        } else if (isNonLesson) {
                          cardClasses = 'bg-sky-50/80 border-sky-300 hover:bg-sky-50 text-sky-950';
                        } else if (isLuarTarget) {
                          cardClasses = 'bg-sky-50/70 border-sky-300 hover:bg-sky-50 text-sky-950';
                        } else if (isKurang) {
                          cardClasses = 'bg-amber-50/80 border-amber-400 hover:bg-amber-50 text-amber-950';
                        }

                        const jenis = (slot.mapel_jenis || 'WAJIB') as JenisMapel;
                        const jenisTextClass =
                          jenis === 'MULOK'
                            ? 'text-amber-700'
                            : jenis === 'PILIHAN'
                              ? 'text-indigo-700'
                              : jenis === 'KOKURIKULER'
                                ? 'text-sky-700'
                                : 'text-emerald-700';

                        return (
                          <td key={hari} className="p-1.5 border-r border-slate-200 last:border-r-0 align-top">
                            <button
                              type="button"
                              onClick={() => openFilledSlot(slot)}
                              className={`w-full text-left p-2.5 rounded-lg border transition-colors min-h-[84px] flex flex-col justify-between ${cardClasses}`}
                            >
                              <div>
                                <div className="text-[10px] font-mono text-slate-600 tabular-nums leading-tight">
                                  {jt.mulai}–{jt.selesai}
                                </div>
                                <div className="text-xs font-bold leading-snug line-clamp-2 mt-1">
                                  {isNonLesson
                                    ? slot.label_kegiatan || SLOT_TIPE_LABELS[slot.slot_tipe]
                                    : slot.mapel_nama || '-'}
                                </div>
                              </div>
                              <div className="mt-1.5 space-y-0.5">
                                {!isNonLesson && (
                                  <div className={`text-[10px] font-bold ${jenisTextClass}`}>
                                    {JENIS_MAPEL_LABELS[jenis]}
                                  </div>
                                )}
                                <div className="text-[11px] text-slate-600 truncate">
                                  {isNonLesson ? SLOT_TIPE_LABELS[slot.slot_tipe] : slot.guru_nama || 'Belum ada PTK'}
                                </div>
                                {isConflict && (
                                  <div className="text-[10px] font-bold text-rose-700 flex items-center gap-0.5">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    Bentrok
                                  </div>
                                )}
                              </div>
                            </button>
                          </td>
                        );
                      })}
                    </tr>

                    {jt.jeda_setelah && (
                      <tr className="bg-amber-50/70 border-b border-amber-200">
                        <td className="sticky left-0 z-10 bg-amber-50 border-r border-amber-200 px-2 py-1.5 text-center text-[11px] font-mono text-amber-800 tabular-nums">
                          {jt.jeda_setelah.mulai}–{jt.jeda_setelah.selesai}
                        </td>
                        <td colSpan={activeDays.length} className="px-3 py-1.5 text-center text-xs font-semibold text-amber-900">
                          {jt.jeda_setelah.label} ({jt.jeda_setelah.durasi_menit} menit)
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* Legenda — faithful to EMIS GTK PDF */}
          <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-700">
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-3.5 rounded border border-slate-400 bg-white inline-block" />
              Slot terisi
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-600 inline-flex items-center justify-center">
                <Plus className="w-3 h-3" />
              </span>
              Slot kosong
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-3.5 rounded border border-emerald-400 bg-emerald-50 inline-block" />
              Mapel memenuhi regulasi
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-3.5 rounded border border-amber-400 bg-amber-50 inline-block" />
              Mapel regulasi belum cukup JP
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-3.5 rounded border border-rose-500 bg-rose-50 inline-block" />
              Bentrok jadwal guru
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-5 h-3.5 rounded border border-sky-300 bg-sky-50 inline-block" />
              Kegiatan non-pelajaran
            </span>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: DAFTAR GURU PENGAMPU & JTM ==================== */}
      {viewMode === 'PENGAMPU' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Daftar Guru Pengampu di Rombel</h2>
              <p className="text-xs text-slate-500">JTM Rombel terhitung otomatis dari slot pelajaran pada matriks mingguan.</p>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => setAddPengampuOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                + Tambah Guru
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold">
                  <th className="px-4 py-3 text-left w-12">NO</th>
                  <th className="px-4 py-3 text-left">MATA PELAJARAN</th>
                  <th className="px-4 py-3 text-left">NAMA GURU</th>
                  <th className="px-4 py-3 text-left">JENIS GURU</th>
                  <th className="px-4 py-3 text-left">PENEMPATAN</th>
                  <th className="px-4 py-3 text-left">TIPE</th>
                  <th className="px-4 py-3 text-right">JTM ROMBEL</th>
                  {canWrite && <th className="px-4 py-3 text-center w-20">AKSI</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.pengampu.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 8 : 7} className="px-4 py-10 text-center text-slate-500">
                      Belum ada guru pengampu di rombel ini.
                    </td>
                  </tr>
                ) : (
                  data.pengampu.map((p, idx) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {p.mapel_nama}
                        {p.mapel_kode && <span className="ml-1.5 text-[11px] font-mono text-slate-400">({p.mapel_kode})</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{p.guru_nama}</td>
                      <td className="px-4 py-3 text-slate-600">{JENIS_GURU_LABELS[p.jenis_guru] || p.jenis_guru}</td>
                      <td className="px-4 py-3 text-slate-600">{p.penempatan === 'NON_SATMINKAL' ? 'Non-Satminkal' : 'Satminkal'}</td>
                      <td className="px-4 py-3 text-slate-600">{p.tipe === 'TAMBAHAN' ? 'Tambahan' : 'Utama'}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 tabular-nums">{p.jtm_rombel}</td>
                      {canWrite && (
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => setDeletePengampuTarget(p)}
                            className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md"
                            aria-label={`Hapus pengampu ${p.guru_nama}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ISI / EDIT SLOT ==================== */}
      {slotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {slotModal.existingId ? 'Detail & Edit Slot' : 'Isi Slot Jadwal'}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {HARI_LABELS[slotModal.hari]} · Jam ke-{slotModal.jam_ke}{' '}
                  {jamTimes.find((t) => t.jam_ke === slotModal.jam_ke)
                    ? `(${jamTimes.find((t) => t.jam_ke === slotModal.jam_ke)!.mulai}–${jamTimes.find((t) => t.jam_ke === slotModal.jam_ke)!.selesai})`
                    : ''}
                </p>
              </div>
              <button type="button" onClick={() => setSlotModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSlot} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Slot</label>
                <select
                  disabled={!canWrite}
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
                      disabled={!canWrite}
                      value={slotModal.mapel_id}
                      onChange={(e) => {
                        const mid = e.target.value;
                        const matchingPengampu = data.pengampu.find((p) => String(p.mapel_id) === mid);
                        const mp = data.mapelOptions.find((m) => String(m.id) === mid);
                        setSlotModal({
                          ...slotModal,
                          mapel_id: mid,
                          guru_id: matchingPengampu
                            ? String(matchingPengampu.guru_id)
                            : mp?.guru_id
                              ? String(mp.guru_id)
                              : '',
                        });
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    >
                      <option value="">— Pilih Mata Pelajaran —</option>
                      {data.mapelOptions.map((m) => {
                        const reg = regulasiByMapel.get(m.id);
                        return (
                          <option key={m.id} value={m.id}>
                            {m.nama_mapel} ({JENIS_MAPEL_LABELS[(m.jenis_mapel || 'WAJIB') as JenisMapel]})
                            {reg ? ` — ${reg.terjadwal_jp}/${reg.target_jp} JP` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">PTK / Guru Pengajar</label>
                    <select
                      disabled={!canWrite}
                      value={slotModal.guru_id}
                      onChange={(e) => setSlotModal({ ...slotModal, guru_id: e.target.value })}
                      className={`w-full px-3 py-2 text-sm border rounded-lg ${
                        liveModalConflict ? 'border-rose-500 bg-rose-50/40' : 'border-slate-300'
                      }`}
                    >
                      <option value="">— Pilih Guru —</option>
                      {data.guruOptions.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Label Kegiatan</label>
                  <input
                    type="text"
                    disabled={!canWrite}
                    value={slotModal.label_kegiatan}
                    onChange={(e) => setSlotModal({ ...slotModal, label_kegiatan: e.target.value })}
                    placeholder={SLOT_TIPE_LABELS[slotModal.slot_tipe]}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan (Opsional)</label>
                <input
                  type="text"
                  disabled={!canWrite}
                  value={slotModal.catatan}
                  onChange={(e) => setSlotModal({ ...slotModal, catatan: e.target.value })}
                  placeholder="Contoh: Ruang Lab Komputer"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {(liveModalConflict || slotError) && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{liveModalConflict || slotError}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                {canWrite && slotModal.existingId ? (
                  <button
                    type="button"
                    disabled={slotSaving}
                    onClick={handleClearSlot}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-800"
                  >
                    Hapus Slot
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSlotModal(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
                  >
                    {canWrite ? 'Batal' : 'Tutup'}
                  </button>
                  {canWrite && (
                    <button
                      type="submit"
                      disabled={slotSaving || Boolean(liveModalConflict)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
                    >
                      {slotSaving ? 'Menyimpan...' : 'Simpan Slot'}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: DETAIL REGULASI ==================== */}
      {regulasiOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl shadow-xl overflow-hidden max-h-[88vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Detail Kesesuaian Regulasi — {header.nama_kelas}</h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  Target {regulasi.target_jp} JP · Terjadwal {regulasi.terjadwal_jp} JP · Kurang {regulasi.kurang_jp} JP
                  {(regulasi.lebih_jp || 0) > 0 ? ` · Lebih ${regulasi.lebih_jp} JP` : ''} ({regulasi.percent}%)
                </p>
              </div>
              <button type="button" onClick={() => setRegulasiOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-5">
              <div>
                <h4 className="text-xs font-bold text-slate-800 mb-2">Perbandingan Target JP vs Terjadwal per Mata Pelajaran</h4>
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="px-3 py-2 text-left">Kode</th>
                        <th className="px-3 py-2 text-left">Mata Pelajaran</th>
                        <th className="px-3 py-2 text-left">Jenis</th>
                        <th className="px-3 py-2 text-right">Target</th>
                        <th className="px-3 py-2 text-right">Terjadwal</th>
                        <th className="px-3 py-2 text-right">Kurang</th>
                        <th className="px-3 py-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {regulasi.perMapel.map((rm) => {
                        const isLuar = Boolean(rm.luar_target);
                        const isLebih = !isLuar && (rm.lebih_jp || 0) > 0;
                        return (
                          <tr key={rm.mapel_id} className={isLuar ? 'bg-sky-50/40' : ''}>
                            <td className="px-3 py-2 font-mono font-bold text-slate-700">{rm.kode_mapel}</td>
                            <td className="px-3 py-2 font-medium text-slate-900">{rm.nama_mapel}</td>
                            <td className="px-3 py-2 text-slate-600">{JENIS_MAPEL_LABELS[rm.jenis_mapel]}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{isLuar ? '-' : rm.target_jp}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{rm.terjadwal_jp}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{rm.kurang_jp}</td>
                            <td className="px-3 py-2 text-center">
                              <span
                                className={`font-semibold ${
                                  isLuar
                                    ? 'text-sky-700'
                                    : !rm.memenuhi
                                      ? 'text-amber-700'
                                      : isLebih
                                        ? 'text-sky-700'
                                        : 'text-emerald-700'
                                }`}
                              >
                                {isLuar ? 'Luar Target' : !rm.memenuhi ? 'Kurang' : isLebih ? `Lebih +${rm.lebih_jp}` : 'Lengkap'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {regulasi.teacherLoads.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-slate-800 mb-2">
                    Beban Jam Mengajar Guru (Seluruh Rombel · Batas {modelJadwal.max_jp_guru_minggu} JP/mgg)
                  </h4>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="px-3 py-2 text-left">Nama Guru</th>
                          <th className="px-3 py-2 text-right">Total JP</th>
                          <th className="px-3 py-2 text-center">Status Beban</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {regulasi.teacherLoads.map((tl) => (
                          <tr key={tl.guru_id}>
                            <td className="px-3 py-2 font-medium text-slate-900">{tl.guru_nama}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">{tl.total_jp} JP</td>
                            <td className="px-3 py-2 text-center">
                              <span className={`font-semibold ${tl.over_limit ? 'text-rose-700' : 'text-emerald-700'}`}>
                                {tl.over_limit ? 'Melebihi Batas' : 'Normal'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TAMBAH GURU PENGAMPU ==================== */}
      {addPengampuOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Tambah Guru Pengampu</h3>
              <button type="button" onClick={() => setAddPengampuOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddPengampu} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
                <select
                  required
                  value={pengampuForm.mapel_id}
                  onChange={(e) => setPengampuForm({ ...pengampuForm, mapel_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="">— Pilih Mata Pelajaran —</option>
                  {data.mapelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nama_mapel} ({m.kode_mapel})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Guru / Ustadz</label>
                <select
                  required
                  value={pengampuForm.guru_id}
                  onChange={(e) => setPengampuForm({ ...pengampuForm, guru_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="">— Pilih Guru —</option>
                  {data.guruOptions.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Jenis Guru</label>
                  <select
                    value={pengampuForm.jenis_guru}
                    onChange={(e) => setPengampuForm({ ...pengampuForm, jenis_guru: e.target.value as JenisGuru })}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {Object.entries(JENIS_GURU_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Penempatan</label>
                  <select
                    value={pengampuForm.penempatan}
                    onChange={(e) => setPengampuForm({ ...pengampuForm, penempatan: e.target.value as PenempatanGuru })}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="SATMINKAL">Satminkal</option>
                    <option value="NON_SATMINKAL">Non-Satminkal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Tipe</label>
                  <select
                    value={pengampuForm.tipe}
                    onChange={(e) => setPengampuForm({ ...pengampuForm, tipe: e.target.value as TipeGuru })}
                    className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="UTAMA">Utama</option>
                    <option value="TAMBAHAN">Tambahan</option>
                  </select>
                </div>
              </div>
              {isDuplicatePengampu && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  Kombinasi guru dan mata pelajaran ini sudah terdaftar di rombel ini.
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setAddPengampuOpen(false)} className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isDuplicatePengampu}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                >
                  Simpan Guru
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: HAPUS GURU PENGAMPU ==================== */}
      {deletePengampuTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md shadow-xl p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Konfirmasi Hapus Guru Pengampu</h3>
            <p className="text-sm text-slate-600">
              Hapus <span className="font-semibold text-slate-900">{deletePengampuTarget.guru_nama}</span> untuk mata pelajaran{' '}
              <span className="font-semibold text-slate-900">{deletePengampuTarget.mapel_nama}</span> dari rombel ini?
            </p>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setDeletePengampuTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
                Batal
              </button>
              <button type="button" onClick={handleDeletePengampu} className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700">
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default JadwalMengajarView;
