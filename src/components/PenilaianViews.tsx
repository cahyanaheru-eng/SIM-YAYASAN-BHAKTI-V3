import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpenCheck,
  CalendarCheck2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Download,
  Printer,
  X,
  Building2,
  FileSpreadsheet,
  Table2,
  Users,
  Check,
  Search,
} from 'lucide-react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
  type ChartOptions,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import { BULAN_INDONESIA, formatTanggalID } from '../lib/format';
import { ProtectedPdfFrame } from './ProtectedMedia';
import type {
  AuthUser,
  JenjangInfo,
  MataPelajaranRow,
  MenuKey,
  NilaiBobotRow,
  NilaiSiswaInputRow,
  PresensiHarianRow,
  PresensiRekapRow,
  PresensiStatus,
  SantriKelasRow,
  SemesterKode,
} from '../types';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const WRITE_PENILAIAN_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

export function canWritePenilaian(user: AuthUser | null | undefined): boolean {
  return Boolean(user && WRITE_PENILAIAN_ROLES.has(user.role));
}

export function PredikatBadge({ predikat }: { predikat: string }) {
  const p = String(predikat || '').toUpperCase();
  if (!p) return <span className="text-slate-400">-</span>;
  const map: Record<string, string> = {
    A: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    B: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    C: 'bg-amber-50 text-amber-800 border-amber-200',
    D: 'bg-rose-50 text-rose-800 border-rose-200',
  };
  return (
    <span className={`inline-flex items-center justify-center w-6 h-5 text-[11px] font-bold border rounded ${map[p] || 'bg-slate-100 text-slate-700 border-slate-300'}`}>
      {p}
    </span>
  );
}

export function RaporPdfModal({
  siswaId,
  siswaNama,
  nis,
  activeTahun,
  activeSemester,
  onClose,
}: {
  siswaId: number | null;
  siswaNama?: string;
  nis?: string;
  activeTahun: number;
  activeSemester: SemesterKode;
  onClose: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState('');

  if (!siswaId) return null;
  const pdfUrl = withJenjang(`/api/penilaian/rapor/${siswaId}/pdf`);
  const dlUrl = withJenjang(`/api/penilaian/rapor/${siswaId}/pdf?download=1`);

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      setErr('Gunakan tombol Unduh PDF jika dialog cetak tidak muncul otomatis.');
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    setErr('');
    try {
      const safeName = (siswaNama || `Siswa_${siswaId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeNis = (nis || String(siswaId)).replace(/[^a-zA-Z0-9_-]/g, '_');
      await downloadAuthFile(dlUrl, `Rapor_${safeName}_${safeNis}_${activeTahun}_${activeSemester}.pdf`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunduh PDF rapor.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="bg-white border border-slate-200 rounded-lg shadow-2xl w-full max-w-5xl flex flex-col max-h-[94vh] overflow-hidden">
        <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Award className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">Pratinjau Rapor Siswa (PDF F4)</div>
              <div className="text-[11px] text-indigo-100 truncate">
                {siswaNama || `Siswa #${siswaId}`} · TA {activeTahun}/{activeTahun + 1} ({activeSemester})
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-white text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? 'Mengunduh...' : 'Unduh PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup Rapor"
              className="p-1.5 rounded hover:bg-white/15 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        {err && (
          <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{err}</span>
          </div>
        )}
        <div className="flex-1 bg-slate-100 overflow-hidden">
          <ProtectedPdfFrame
            src={pdfUrl}
            title={`Rapor ${siswaNama || siswaId}`}
            iframeRef={iframeRef}
            className="w-full h-[76vh] min-h-[480px]"
          />
        </div>
      </div>
    </div>
  );
}

function previewNilaiAkhir(row: NilaiSiswaInputRow, bobot: NilaiBobotRow): number | null {
  const entries: Array<{ val: number; w: number }> = [];
  if (row.nilai_tugas !== null && bobot.bobot_tugas > 0) entries.push({ val: row.nilai_tugas, w: bobot.bobot_tugas });
  if (row.nilai_uh !== null && bobot.bobot_uh > 0) entries.push({ val: row.nilai_uh, w: bobot.bobot_uh });
  if (row.nilai_pts !== null && bobot.bobot_pts > 0) entries.push({ val: row.nilai_pts, w: bobot.bobot_pts });
  if (row.nilai_pas !== null && bobot.bobot_pas > 0) entries.push({ val: row.nilai_pas, w: bobot.bobot_pas });
  if (entries.length === 0) return null;
  const sw = entries.reduce((a, b) => a + b.w, 0);
  if (sw <= 0) return null;
  return Math.round((entries.reduce((a, b) => a + b.val * b.w, 0) / sw) * 10) / 10;
}

function previewPredikat(val: number | null, bobot: NilaiBobotRow): string {
  if (val === null) return '';
  if (val >= bobot.skala_a) return 'A';
  if (val >= bobot.skala_b) return 'B';
  if (val >= bobot.skala_c) return 'C';
  return 'D';
}

// ============================================================================
// 1. RINGKASAN PENILAIAN & PRESENSI (nilai_dashboard)
// ============================================================================
interface PenilaianRingkasanRes {
  tahun: number;
  semester: SemesterKode;
  bobot: NilaiBobotRow;
  kpi: {
    siswaCount: number;
    mapelCount: number;
    totalSlot: number;
    filledCount: number;
    progresPersen: number;
    rataRata: number;
    tuntasCount: number;
    belumTuntasCount: number;
    ketuntasanPersen: number;
    hadirPersen: number;
    totalHariPresensi: number;
    presensiH: number;
    presensiS: number;
    presensiI: number;
    presensiA: number;
    catatanCount: number;
  };
  predikat: { A: number; B: number; C: number; D: number };
  perRombel: Array<{
    id: number;
    label: string;
    siswa_count: number;
    nilai_filled: number;
    progresPersen: number;
    rataRata: number;
    tuntasPersen: number;
  }>;
}

interface YayasanNilaiRes {
  tahun: number;
  semester: SemesterKode;
  units: Array<{
    jenjang_id: number;
    kode: string;
    nama_singkat: string;
    siswa_count: number;
    mapel_count: number;
    nilai_filled: number;
    progres_persen: number;
    rata_rata: number;
    ketuntasan_persen: number;
    hadir_persen: number;
  }>;
}

export function PenilaianDashboardView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onNavigate,
  onOpenLembaga,
  refreshSignal,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onNavigate: (m: MenuKey) => void;
  onOpenLembaga?: (jenjangId: number, targetMenu?: MenuKey) => void;
  refreshSignal?: number;
}) {
  const [data, setData] = useState<PenilaianRingkasanRes | null>(null);
  const [yayasanData, setYayasanData] = useState<YayasanNilaiRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPreset, setBusyPreset] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';
  const editable = canWritePenilaian(user);

  const load = async () => {
    setLoading(true);
    try {
      const [uRes, yRes] = await Promise.all([
        apiFetch<PenilaianRingkasanRes>(withJenjang('/api/penilaian/ringkasan')),
        isYayasan
          ? apiFetch<YayasanNilaiRes>(`/api/penilaian/yayasan-ringkasan?tahun=${activeTahun}&semester=${activeSemester}`)
          : Promise.resolve(null),
      ]);
      setData(uRes);
      setYayasanData(yRes);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat ringkasan penilaian.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeJenjang.id, activeTahun, activeSemester, refreshSignal]);

  const handleQuickPresetMapel = async () => {
    setBusyPreset(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; created: number }>(withJenjang('/api/penilaian/mapel/quick-preset'), {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun }),
      });
      setMsg({ type: 'ok', text: `${res.created} mata pelajaran standar ${activeJenjang.nama_singkat} berhasil ditambahkan.` });
      await load();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menerapkan preset mata pelajaran.' });
    } finally {
      setBusyPreset(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadAuthFile(
        withJenjang('/api/penilaian/export-excel'),
        `Leger_Nilai_Presensi_${activeJenjang.kode}_${activeTahun}_${activeSemester}.xlsx`
      );
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mengekspor Excel leger & presensi.' });
    } finally {
      setExporting(false);
    }
  };

  const chartData = useMemo(() => {
    const list = data?.perRombel || [];
    return {
      labels: list.map((r) => r.label),
      datasets: [
        {
          label: 'Rata-Rata Nilai',
          data: list.map((r) => r.rataRata),
          backgroundColor: '#3B449B',
          borderRadius: 3,
        },
        {
          label: 'Ketuntasan KKM (%)',
          data: list.map((r) => r.tuntasPersen),
          backgroundColor: '#15803D',
          borderRadius: 3,
        },
      ],
    };
  }, [data]);

  const chartOptions = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } } },
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { font: { size: 10 } }, grid: { color: '#e2e8f0' } },
        x: { ticks: { font: { size: 10 } }, grid: { display: false } },
      },
    }),
    []
  );

  const kpi = data?.kpi;
  const predTotal = (data?.predikat.A || 0) + (data?.predikat.B || 0) + (data?.predikat.C || 0) + (data?.predikat.D || 0);
  const predItems = [
    { key: 'A', label: `A (Sangat Baik · ≥ ${data?.bobot.skala_a ?? 90})`, count: data?.predikat.A || 0, cls: 'bg-emerald-600' },
    { key: 'B', label: `B (Baik · ≥ ${data?.bobot.skala_b ?? 80})`, count: data?.predikat.B || 0, cls: 'bg-[#3B449B]' },
    { key: 'C', label: `C (Cukup · ≥ ${data?.bobot.skala_c ?? 70})`, count: data?.predikat.C || 0, cls: 'bg-amber-500' },
    { key: 'D', label: `D (Perlu Bimbingan · < ${data?.bobot.skala_c ?? 70})`, count: data?.predikat.D || 0, cls: 'bg-rose-600' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Ringkasan Penilaian, Presensi & Rapor</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Semester{' '}
            <span className="font-semibold text-[#3B449B]">{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('nilai_input')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            Input Nilai
          </button>
          <button
            type="button"
            onClick={() => onNavigate('nilai_presensi')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <CalendarCheck2 className="w-3.5 h-3.5" />
            Absensi Harian
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exporting ? 'Menyiapkan...' : 'Export Excel (3 Sheet)'}
          </button>
          <button
            type="button"
            onClick={load}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Muat Ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-md px-3.5 py-2.5 text-xs border flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!loading && kpi && kpi.mapelCount === 0 && editable && (
        <div className="bs-card p-4 bg-amber-50/70 border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-slate-900">
              Belum ada mata pelajaran aktif di {activeJenjang.nama_singkat} TA {activeTahun}/{activeTahun + 1}
            </div>
            <p className="text-xs text-slate-600">
              Tambahkan mata pelajaran standar unit dengan 1 klik agar guru/operator dapat langsung mengisi nilai dan mencetak rapor.
            </p>
          </div>
          <button
            type="button"
            onClick={handleQuickPresetMapel}
            disabled={busyPreset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {busyPreset ? 'Menambahkan...' : `Terapkan Preset Mapel ${activeJenjang.kode}`}
          </button>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bs-card p-4 border-l-4 border-l-[#3B449B]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500">
            <span>Progres Input Nilai</span>
            <BookOpenCheck className="w-4 h-4 text-[#3B449B]" />
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">{(kpi?.progresPersen || 0).toFixed(1)}%</div>
          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-2">
            <div className="h-full bg-[#3B449B]" style={{ width: `${Math.min(100, kpi?.progresPersen || 0)}%` }} />
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {kpi?.filledCount || 0} / {kpi?.totalSlot || 0} slot ({kpi?.siswaCount || 0} siswa × {kpi?.mapelCount || 0} mapel)
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-[#15803D]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500">
            <span>Rata-Rata & Ketuntasan</span>
            <Award className="w-4 h-4 text-[#15803D]" />
          </div>
          <div className="flex items-baseline justify-between mt-1">
            <div className="text-xl font-bold font-mono text-[#15803D]">{(kpi?.rataRata || 0).toFixed(1)}</div>
            <span className="text-xs font-bold font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              {(kpi?.ketuntasanPersen || 0).toFixed(1)}% Tuntas
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2">
            Tuntas KKM: <strong>{kpi?.tuntasCount || 0}</strong> · Remedial: <strong className="text-rose-700">{kpi?.belumTuntasCount || 0}</strong>
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-sky-600">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500">
            <span>Tingkat Kehadiran</span>
            <CalendarCheck2 className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl font-bold font-mono text-sky-800 mt-1">{(kpi?.hadirPersen || 0).toFixed(1)}%</div>
          <div className="text-[11px] text-slate-600 mt-2 flex flex-wrap gap-x-2">
            <span>H: <strong>{kpi?.presensiH || 0}</strong></span>
            <span className="text-sky-700">S: <strong>{kpi?.presensiS || 0}</strong></span>
            <span className="text-amber-700">I: <strong>{kpi?.presensiI || 0}</strong></span>
            <span className="text-rose-700">A: <strong>{kpi?.presensiA || 0}</strong></span>
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-amber-600">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase text-slate-500">
            <span>Kesiapan Rapor</span>
            <Table2 className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {kpi?.catatanCount || 0} <span className="text-xs font-normal text-slate-500">/ {kpi?.siswaCount || 0} siswa</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-2">
            Bobot aktif: Tgs {data?.bobot.bobot_tugas ?? 25}% · UH {data?.bobot.bobot_uh ?? 25}% · PTS {data?.bobot.bobot_pts ?? 20}% · PAS {data?.bobot.bobot_pas ?? 30}%
          </div>
        </div>
      </div>

      {/* Chart + Predicate Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bs-card lg:col-span-2 flex flex-col">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700">
              Rata-Rata Nilai & Ketuntasan per Rombel
            </span>
            <button
              type="button"
              onClick={() => onNavigate('nilai_leger')}
              className="text-[11px] font-semibold text-[#3B449B] hover:underline cursor-pointer"
            >
              Buka Leger Nilai →
            </button>
          </div>
          <div className="p-4 h-[260px]">
            <Bar data={chartData} options={chartOptions} />
          </div>
        </div>

        <div className="bs-card flex flex-col">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700">Distribusi Predikat</span>
            <span className="text-[11px] font-mono text-slate-500">{predTotal} nilai</span>
          </div>
          <div className="p-4 space-y-3 flex-1">
            {predItems.map((it) => {
              const pct = predTotal > 0 ? Math.round((it.count / predTotal) * 100) : 0;
              return (
                <div key={it.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">{it.label}</span>
                    <span className="font-mono font-bold text-slate-900">
                      {it.count} <span className="text-[10px] font-normal text-slate-500">({pct}%)</span>
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${it.cls}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
            <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> Hari presensi tercatat
              </span>
              <span className="font-mono font-bold text-slate-800">{kpi?.totalHariPresensi || 0} hari</span>
            </div>
          </div>
        </div>
      </div>

      {/* Yayasan 7-unit Consolidation */}
      {isYayasan && yayasanData && yayasanData.units.length > 0 && (
        <div className="bs-card overflow-hidden">
          <div className="bs-card-header bg-indigo-50/70 flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-[#3B449B] flex items-center gap-1.5">
              <Building2 className="w-4 h-4" />
              Konsolidasi Penilaian & Kehadiran 7 Unit Yayasan — TA {activeTahun}/{activeTahun + 1} ({activeSemester})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Unit Lembaga</th>
                  <th className="text-center">Siswa</th>
                  <th className="text-center">Mapel</th>
                  <th className="text-right">Progres Nilai</th>
                  <th className="text-right">Rata-Rata</th>
                  <th className="text-right">Tuntas KKM</th>
                  <th className="text-right">Kehadiran</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {yayasanData.units.map((u) => {
                  const isAct = u.jenjang_id === activeJenjang.id;
                  return (
                    <tr key={u.jenjang_id} className={isAct ? 'bg-indigo-50/40 font-medium' : ''}>
                      <td>
                        <span className="font-semibold text-slate-900">{u.nama_singkat}</span>
                        <span className="ml-1.5 text-[10px] font-mono text-slate-500">({u.kode})</span>
                      </td>
                      <td className="text-center font-mono">{u.siswa_count}</td>
                      <td className="text-center font-mono">{u.mapel_count}</td>
                      <td className="text-right font-mono">{u.progres_persen.toFixed(1)}%</td>
                      <td className="text-right font-mono font-bold text-[#3B449B]">{u.rata_rata.toFixed(1)}</td>
                      <td className="text-right font-mono text-[#15803D]">{u.ketuntasan_persen.toFixed(1)}%</td>
                      <td className="text-right font-mono text-sky-800">{u.hadir_persen.toFixed(1)}%</td>
                      <td className="text-center">
                        {onOpenLembaga && (
                          <button
                            type="button"
                            disabled={isAct}
                            onClick={() => onOpenLembaga(u.jenjang_id, 'nilai_dashboard')}
                            className="px-2 py-1 text-[11px] font-semibold rounded border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 disabled:opacity-50 cursor-pointer"
                          >
                            {isAct ? 'Aktif' : 'Buka Unit'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. INPUT NILAI MAPEL & BOBOT (nilai_input)
// ============================================================================
export function PenilaianInputView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onChanged?: () => void;
}) {
  const editable = canWritePenilaian(user);
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [mapelList, setMapelList] = useState<MataPelajaranRow[]>([]);
  const [kelasId, setKelasId] = useState('');
  const [mapelId, setMapelId] = useState('');
  const [bobot, setBobot] = useState<NilaiBobotRow>({
    bobot_tugas: 25,
    bobot_uh: 25,
    bobot_pts: 20,
    bobot_pas: 30,
    skala_a: 90,
    skala_b: 80,
    skala_c: 70,
  });
  const [rows, setRows] = useState<NilaiSiswaInputRow[]>([]);
  const [autoDesc, setAutoDesc] = useState(true);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [bobotModal, setBobotModal] = useState<NilaiBobotRow | null>(null);

  const loadRefs = async () => {
    try {
      const [kRows, mRows] = await Promise.all([
        apiFetch<SantriKelasRow[]>(withJenjang('/api/santri')),
        apiFetch<MataPelajaranRow[]>(withJenjang('/api/mapel')),
      ]);
      const activeK = kRows.filter((k) => k.aktif !== 0);
      const activeM = mRows.filter((m) => m.aktif !== 0);
      setKelasList(activeK);
      setMapelList(activeM);
      setKelasId(activeK[0] ? String(activeK[0].id) : '');
      setMapelId(activeM[0] ? String(activeM[0].id) : '');
    } catch {
      // handled below
    }
  };

  useEffect(() => {
    loadRefs();
  }, [activeJenjang.id, activeTahun]);

  const loadGrades = async () => {
    if (!kelasId || !mapelId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setDirty(false);
    try {
      const res = await apiFetch<{ bobot: NilaiBobotRow; rows: NilaiSiswaInputRow[] }>(
        withJenjang(`/api/penilaian/nilai?kelasId=${kelasId}&mapelId=${mapelId}`)
      );
      setBobot(res.bobot);
      setRows(res.rows || []);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat daftar nilai.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGrades();
  }, [kelasId, mapelId, activeSemester, activeTahun, activeJenjang.id]);

  const selectedMapel = useMemo(
    () => mapelList.find((m) => String(m.id) === String(mapelId)) || null,
    [mapelList, mapelId]
  );

  const updateCell = (siswaId: number, field: keyof NilaiSiswaInputRow, rawVal: string) => {
    setDirty(true);
    setRows((prev) =>
      prev.map((r) => {
        if (r.siswa_id !== siswaId) return r;
        if (field === 'deskripsi') return { ...r, deskripsi: rawVal };
        const parsed = rawVal.trim() === '' ? null : Math.max(0, Math.min(100, Number(rawVal)));
        const safe = parsed !== null && !Number.isFinite(parsed) ? null : parsed;
        const next = { ...r, [field]: safe };
        const na = previewNilaiAkhir(next, bobot);
        const pred = previewPredikat(na, bobot);
        return {
          ...next,
          nilai_akhir: na,
          predikat: pred,
          tuntas: na !== null && na >= r.kkm ? 1 : 0,
        };
      })
    );
  };

  const handleSaveBatch = async () => {
    if (!kelasId || !mapelId) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; saved: number; cleared: number }>(
        withJenjang('/api/penilaian/nilai/batch'),
        {
          method: 'POST',
          body: JSON.stringify({
            tahun: activeTahun,
            semester: activeSemester,
            kelas_id: Number(kelasId),
            mapel_id: Number(mapelId),
            auto_deskripsi: autoDesc,
            items: rows.map((r) => ({
              siswa_id: r.siswa_id,
              nilai_tugas: r.nilai_tugas,
              nilai_uh: r.nilai_uh,
              nilai_pts: r.nilai_pts,
              nilai_pas: r.nilai_pas,
              nilai_keterampilan: r.nilai_keterampilan,
              deskripsi: r.deskripsi,
            })),
          }),
        }
      );
      setMsg({
        type: 'ok',
        text: `Berhasil menyimpan ${res.saved} nilai ${selectedMapel?.nama_mapel || ''}${res.cleared ? ` (${res.cleared} dikosongkan)` : ''}.`,
      });
      setDirty(false);
      await loadGrades();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan nilai.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBobot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bobotModal) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; bobot: NilaiBobotRow }>(withJenjang('/api/penilaian/bobot'), {
        method: 'PUT',
        body: JSON.stringify({ ...bobotModal, tahun: activeTahun, semester: activeSemester }),
      });
      setBobot(res.bobot);
      setBobotModal(null);
      setMsg({ type: 'ok', text: 'Bobot penilaian & batas predikat berhasil diperbarui. Nilai akhir otomatis dihitung ulang.' });
      await loadGrades();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memperbarui bobot nilai.' });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickPresetMapel = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; created: number }>(withJenjang('/api/penilaian/mapel/quick-preset'), {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun }),
      });
      setMsg({ type: 'ok', text: `${res.created} mata pelajaran preset berhasil ditambahkan.` });
      await loadRefs();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menambahkan preset mapel.' });
    } finally {
      setSaving(false);
    }
  };

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.nama, r.nis, r.nisn].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [rows, query]);

  const bobotSum = bobotModal
    ? Number(bobotModal.bobot_tugas || 0) +
      Number(bobotModal.bobot_uh || 0) +
      Number(bobotModal.bobot_pts || 0) +
      Number(bobotModal.bobot_pas || 0)
    : 100;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Input Nilai per Mata Pelajaran</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Semester{' '}
            <span className="font-semibold text-[#3B449B]">{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</span>
            {!editable && <span className="ml-2 text-amber-700 font-semibold">(Mode Baca)</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable && (
            <button
              type="button"
              onClick={() => setBobotModal({ ...bobot })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Atur Bobot ({bobot.bobot_tugas}/{bobot.bobot_uh}/{bobot.bobot_pts}/{bobot.bobot_pas})
            </button>
          )}
          {editable && rows.length > 0 && (
            <button
              type="button"
              onClick={handleSaveBatch}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded text-xs font-bold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Menyimpan...' : dirty ? 'Simpan Perubahan *' : 'Simpan Semua Nilai'}
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-md px-3.5 py-2.5 text-xs border flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Selectors */}
      <div className="bs-card p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs items-center">
        <div className="md:col-span-3">
          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Kelas / Rombel</label>
          <select
            value={kelasId}
            onChange={(e) => setKelasId(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold"
          >
            {kelasList.length === 0 ? (
              <option value="">Belum ada rombel</option>
            ) : (
              kelasList.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas} ({k.siswa_aktif_count ?? 0})
                </option>
              ))
            )}
          </select>
        </div>
        <div className="md:col-span-4">
          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Mata Pelajaran</label>
          {mapelList.length === 0 ? (
            <button
              type="button"
              onClick={handleQuickPresetMapel}
              disabled={!editable || saving}
              className="w-full px-3 py-1.5 rounded bg-amber-50 border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
            >
              + Terapkan Preset Mapel {activeJenjang.kode}
            </button>
          ) : (
            <select
              value={mapelId}
              onChange={(e) => setMapelId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold"
            >
              {mapelList.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.kode_mapel ? `[${m.kode_mapel}] ` : ''}{m.nama_mapel} (KKM {m.kkm})
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="md:col-span-3">
          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Cari Siswa</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nama / NIS..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-300"
            />
          </div>
        </div>
        <div className="md:col-span-2 flex flex-col justify-end pt-3">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
            <input type="checkbox" checked={autoDesc} onChange={(e) => setAutoDesc(e.target.checked)} />
            <span>Auto deskripsi</span>
          </label>
        </div>
      </div>

      {/* Spreadsheet Table */}
      <div className="bs-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="bs-table w-full text-xs">
            <thead>
              <tr>
                <th className="w-9 text-center">No</th>
                <th className="text-left min-w-[180px]">Nama Siswa</th>
                <th className="text-center w-20">Tugas<div className="text-[9px] font-normal text-slate-400">{bobot.bobot_tugas}%</div></th>
                <th className="text-center w-20">UH<div className="text-[9px] font-normal text-slate-400">{bobot.bobot_uh}%</div></th>
                <th className="text-center w-20">PTS<div className="text-[9px] font-normal text-slate-400">{bobot.bobot_pts}%</div></th>
                <th className="text-center w-20">PAS<div className="text-[9px] font-normal text-slate-400">{bobot.bobot_pas}%</div></th>
                <th className="text-center w-20">Praktik</th>
                <th className="text-center w-16">Akhir</th>
                <th className="text-center w-14">Pred</th>
                <th className="text-left min-w-[210px]">Deskripsi Capaian (Opsional)</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={10} className="text-center py-8 text-slate-500">Memuat daftar nilai...</td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="text-center py-10 text-slate-500">
                    Pilih rombel dan mata pelajaran yang memiliki siswa aktif.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r, idx) => {
                  const belowKkm = r.nilai_akhir !== null && r.nilai_akhir < r.kkm;
                  return (
                    <tr key={r.siswa_id} className={belowKkm ? 'bg-rose-50/40' : ''}>
                      <td className="text-center font-mono text-slate-500">{idx + 1}</td>
                      <td>
                        <div className="font-semibold text-slate-900">{r.nama}</div>
                        <div className="text-[10px] font-mono text-slate-400">{r.nis || r.nisn || '-'}</div>
                      </td>
                      {(['nilai_tugas', 'nilai_uh', 'nilai_pts', 'nilai_pas', 'nilai_keterampilan'] as const).map((fld) => (
                        <td key={fld} className="text-center px-1">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.5"
                            disabled={!editable}
                            value={r[fld] ?? ''}
                            onChange={(e) => updateCell(r.siswa_id, fld, e.target.value)}
                            className="w-16 px-1.5 py-1 rounded border border-slate-300 text-center font-mono text-xs bg-white disabled:bg-slate-100 focus:border-[#3B449B] focus:outline-none"
                          />
                        </td>
                      ))}
                      <td className={`text-center font-mono font-bold ${belowKkm ? 'text-rose-700' : 'text-slate-900'}`}>
                        {r.nilai_akhir !== null ? r.nilai_akhir : '-'}
                        {belowKkm && <div className="text-[9px] font-semibold text-rose-600">&lt; KKM</div>}
                      </td>
                      <td className="text-center">
                        <PredikatBadge predikat={r.predikat} />
                      </td>
                      <td>
                        <input
                          type="text"
                          disabled={!editable}
                          value={r.deskripsi || ''}
                          onChange={(e) => updateCell(r.siswa_id, 'deskripsi', e.target.value)}
                          placeholder={autoDesc ? 'Otomatis saat disimpan...' : 'Tulis catatan capaian...'}
                          className="w-full px-2 py-1 rounded border border-slate-200 text-[11px] bg-white disabled:bg-slate-100"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Bobot Nilai */}
      {bobotModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveBobot} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Pengaturan Bobot Nilai & Predikat</h3>
              <button type="button" onClick={() => setBobotModal(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="font-bold text-slate-800">Komposisi Bobot Nilai Akhir (Total harus 100%)</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Tugas / PR (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={bobotModal.bobot_tugas}
                    onChange={(e) => setBobotModal({ ...bobotModal, bobot_tugas: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Ulangan Harian (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={bobotModal.bobot_uh}
                    onChange={(e) => setBobotModal({ ...bobotModal, bobot_uh: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">PTS / STS (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={bobotModal.bobot_pts}
                    onChange={(e) => setBobotModal({ ...bobotModal, bobot_pts: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">PAS / SAS (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={bobotModal.bobot_pas}
                    onChange={(e) => setBobotModal({ ...bobotModal, bobot_pas: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div className={`text-right font-mono font-bold ${bobotSum === 100 ? 'text-[#15803D]' : 'text-rose-700'}`}>
                Total Bobot: {bobotSum}% {bobotSum !== 100 && '(harus 100%)'}
              </div>

              <div className="pt-2 border-t border-slate-200 font-bold text-slate-800">Batas Minimum Predikat</div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-emerald-700 mb-1">Predikat A ≥</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={bobotModal.skala_a}
                    onChange={(e) => setBobotModal({ ...bobotModal, skala_a: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#3B449B] mb-1">Predikat B ≥</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={bobotModal.skala_b}
                    onChange={(e) => setBobotModal({ ...bobotModal, skala_b: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-amber-700 mb-1">Predikat C ≥</label>
                  <input
                    type="number"
                    min={1}
                    max={98}
                    value={bobotModal.skala_c}
                    onChange={(e) => setBobotModal({ ...bobotModal, skala_c: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBobotModal(null)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving || bobotSum !== 100}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan & Hitung Ulang'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. PRESENSI / ABSENSI HARIAN & REKAP (nilai_presensi)
// ============================================================================
export function PenilaianPresensiView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onChanged?: () => void;
}) {
  const editable = canWritePenilaian(user);
  const [subTab, setSubTab] = useState<'harian' | 'rekap'>('harian');
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [kelasId, setKelasId] = useState('');
  const [tanggal, setTanggal] = useState(() => new Date().toISOString().slice(0, 10));
  const [bulanFilter, setBulanFilter] = useState('');
  const [rows, setRows] = useState<PresensiHarianRow[]>([]);
  const [savedCount, setSavedCount] = useState(0);
  const [recentDates, setRecentDates] = useState<Array<{ tanggal: string; h: number; s: number; i: number; a: number }>>([]);
  const [rekapRows, setRekapRows] = useState<PresensiRekapRow[]>([]);
  const [rekapDays, setRekapDays] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    apiFetch<SantriKelasRow[]>(withJenjang('/api/santri'))
      .then((kRows) => {
        const activeK = kRows.filter((k) => k.aktif !== 0);
        setKelasList(activeK);
        setKelasId(activeK[0] ? String(activeK[0].id) : '');
      })
      .catch(() => {});
  }, [activeJenjang.id, activeTahun]);

  const loadData = async () => {
    if (!kelasId) return;
    setLoading(true);
    try {
      if (subTab === 'harian') {
        const res = await apiFetch<{
          rows: PresensiHarianRow[];
          savedCount: number;
          recentDates: typeof recentDates;
        }>(withJenjang(`/api/penilaian/presensi?kelasId=${kelasId}&tanggal=${tanggal}`));
        setRows(res.rows || []);
        setSavedCount(res.savedCount || 0);
        setRecentDates(res.recentDates || []);
      } else {
        const qs = new URLSearchParams({ kelasId });
        if (bulanFilter) qs.set('bulan', bulanFilter);
        const res = await apiFetch<{ rows: PresensiRekapRow[]; totalHari: number }>(
          withJenjang(`/api/penilaian/presensi/rekap?${qs.toString()}`)
        );
        setRekapRows(res.rows || []);
        setRekapDays(res.totalHari || 0);
      }
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat data presensi.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [kelasId, tanggal, subTab, bulanFilter, activeSemester, activeTahun, activeJenjang.id]);

  const setStatus = (sid: number, status: PresensiStatus) => {
    setRows((prev) => prev.map((r) => (r.siswa_id === sid ? { ...r, status } : r)));
  };

  const setKet = (sid: number, keterangan: string) => {
    setRows((prev) => prev.map((r) => (r.siswa_id === sid ? { ...r, keterangan } : r)));
  };

  const setAllHadir = () => {
    setRows((prev) => prev.map((r) => ({ ...r, status: 'H', keterangan: '' })));
  };

  const handleSave = async () => {
    if (!kelasId || rows.length === 0) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; saved: number }>(withJenjang('/api/penilaian/presensi/batch'), {
        method: 'POST',
        body: JSON.stringify({
          tahun: activeTahun,
          semester: activeSemester,
          kelas_id: Number(kelasId),
          tanggal,
          items: rows.map((r) => ({ siswa_id: r.siswa_id, status: r.status, keterangan: r.keterangan })),
        }),
      });
      setMsg({ type: 'ok', text: `Presensi tanggal ${formatTanggalID(tanggal)} berhasil disimpan (${res.saved} siswa).` });
      await loadData();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan presensi.' });
    } finally {
      setSaving(false);
    }
  };

  const counts = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        acc[r.status] = (acc[r.status] || 0) + 1;
        return acc;
      },
      { H: 0, S: 0, I: 0, A: 0 } as Record<PresensiStatus, number>
    );
  }, [rows]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Presensi / Absensi Siswa</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Semester{' '}
            <span className="font-semibold text-[#3B449B]">{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</span> · Tersinkron otomatis ke Rapor
          </p>
        </div>
        {subTab === 'harian' && editable && rows.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={setAllHadir}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Semua Hadir
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded text-xs font-bold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Menyimpan...' : 'Simpan Presensi'}
            </button>
          </div>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('harian')}
          className={`px-4 py-2 text-xs font-bold border-b-2 cursor-pointer ${
            subTab === 'harian' ? 'border-[#3B449B] text-[#3B449B] bg-white' : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Absensi Harian
        </button>
        <button
          type="button"
          onClick={() => setSubTab('rekap')}
          className={`px-4 py-2 text-xs font-bold border-b-2 cursor-pointer ${
            subTab === 'rekap' ? 'border-[#3B449B] text-[#3B449B] bg-white' : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Rekap Presensi Semester / Bulanan
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-md px-3.5 py-2.5 text-xs border flex items-center justify-between gap-2 ${
            msg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bs-card p-3 flex flex-wrap items-center gap-3 text-xs">
        <select
          value={kelasId}
          onChange={(e) => setKelasId(e.target.value)}
          className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold min-w-[200px]"
        >
          {kelasList.map((k) => (
            <option key={k.id} value={k.id}>
              {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas} ({k.siswa_aktif_count ?? 0})
            </option>
          ))}
        </select>

        {subTab === 'harian' ? (
          <>
            <input
              type="date"
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono"
            />
            <span
              className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                savedCount > 0
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {savedCount > 0 ? `Sudah tersimpan (${savedCount} siswa)` : 'Belum disimpan — default Hadir'}
            </span>
            <div className="ml-auto flex items-center gap-2 font-mono text-[11px]">
              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">H: {counts.H}</span>
              <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">S: {counts.S}</span>
              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">I: {counts.I}</span>
              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">A: {counts.A}</span>
            </div>
          </>
        ) : (
          <>
            <select
              value={bulanFilter}
              onChange={(e) => setBulanFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
            >
              <option value="">Seluruh Semester {activeSemester}</option>
              {BULAN_INDONESIA.map((b, i) => (
                <option key={b} value={i + 1}>{b}</option>
              ))}
            </select>
            <span className="text-slate-600 ml-auto">
              Total Hari Efektif Tercatat: <strong className="font-mono text-slate-900">{rekapDays} hari</strong>
            </span>
          </>
        )}
      </div>

      {subTab === 'harian' ? (
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-4">
          <div className="bs-card xl:col-span-3 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="bs-table w-full text-xs">
                <thead>
                  <tr>
                    <th className="w-9 text-center">No</th>
                    <th className="text-left">Siswa</th>
                    <th className="text-center">Status Kehadiran</th>
                    <th className="text-left">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={4} className="text-center py-8 text-slate-500">Memuat daftar presensi...</td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="text-center py-10 text-slate-500">Belum ada siswa aktif pada rombel ini.</td>
                    </tr>
                  ) : (
                    rows.map((r, idx) => (
                      <tr key={r.siswa_id}>
                        <td className="text-center font-mono text-slate-500">{idx + 1}</td>
                        <td>
                          <div className="font-semibold text-slate-900">{r.nama}</div>
                          <div className="text-[10px] font-mono text-slate-400">{r.nis || r.nisn || '-'}</div>
                        </td>
                        <td className="text-center">
                          <div className="inline-flex items-center gap-1">
                            {(
                              [
                                { k: 'H', lbl: 'Hadir', on: 'bg-emerald-600 text-white border-emerald-600' },
                                { k: 'S', lbl: 'Sakit', on: 'bg-sky-600 text-white border-sky-600' },
                                { k: 'I', lbl: 'Izin', on: 'bg-amber-500 text-white border-amber-500' },
                                { k: 'A', lbl: 'Alpa', on: 'bg-rose-600 text-white border-rose-600' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.k}
                                type="button"
                                disabled={!editable}
                                onClick={() => setStatus(r.siswa_id, opt.k)}
                                title={opt.lbl}
                                className={`w-8 h-7 rounded text-[11px] font-bold border transition-colors cursor-pointer disabled:cursor-default ${
                                  r.status === opt.k
                                    ? opt.on
                                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {opt.k}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td>
                          <input
                            type="text"
                            disabled={!editable}
                            value={r.keterangan || ''}
                            onChange={(e) => setKet(r.siswa_id, e.target.value)}
                            placeholder={r.status === 'H' ? '-' : 'mis. Surat dokter / izin keluarga'}
                            className="w-full px-2 py-1 rounded border border-slate-200 text-[11px] bg-white disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bs-card h-fit overflow-hidden">
            <div className="bs-card-header font-bold text-xs uppercase text-slate-700">Riwayat Tanggal Terakhir</div>
            <div className="divide-y divide-slate-100 text-xs">
              {recentDates.length === 0 ? (
                <div className="p-4 text-center text-slate-500 text-[11px]">Belum ada riwayat presensi.</div>
              ) : (
                recentDates.map((d) => (
                  <button
                    key={d.tanggal}
                    type="button"
                    onClick={() => setTanggal(d.tanggal)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between hover:bg-slate-50 cursor-pointer ${
                      d.tanggal === tanggal ? 'bg-indigo-50 font-semibold' : ''
                    }`}
                  >
                    <span className="font-mono text-[11px] text-slate-800">{formatTanggalID(d.tanggal)}</span>
                    <span className="font-mono text-[10px] text-slate-600">
                      <span className="text-emerald-700 font-bold">{d.h}</span>/
                      <span className="text-sky-700">{d.s}</span>/
                      <span className="text-amber-700">{d.i}</span>/
                      <span className="text-rose-700 font-bold">{d.a}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="bs-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="w-9 text-center">No</th>
                  <th className="text-left">Nama Siswa</th>
                  <th className="text-center">Hadir (H)</th>
                  <th className="text-center">Sakit (S)</th>
                  <th className="text-center">Izin (I)</th>
                  <th className="text-center">Alpa (A)</th>
                  <th className="text-center">Total Hari</th>
                  <th className="text-right">% Kehadiran</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="text-center py-8 text-slate-500">Memuat rekap presensi...</td>
                  </tr>
                ) : rekapRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-10 text-slate-500">Belum ada data siswa.</td>
                  </tr>
                ) : (
                  rekapRows.map((r, idx) => {
                    const warn = (r.total_hari > 0 && r.persen_hadir < 85) || r.alpa >= 3;
                    return (
                      <tr key={r.siswa_id} className={warn ? 'bg-rose-50/50' : ''}>
                        <td className="text-center font-mono text-slate-500">{idx + 1}</td>
                        <td>
                          <div className="font-semibold text-slate-900">{r.nama}</div>
                          <div className="text-[10px] font-mono text-slate-400">{r.nis || r.nisn || '-'}</div>
                        </td>
                        <td className="text-center font-mono text-emerald-800 font-semibold">{r.hadir}</td>
                        <td className="text-center font-mono text-sky-700">{r.sakit}</td>
                        <td className="text-center font-mono text-amber-700">{r.izin}</td>
                        <td className={`text-center font-mono ${r.alpa >= 3 ? 'text-rose-700 font-bold' : 'text-slate-700'}`}>
                          {r.alpa}
                        </td>
                        <td className="text-center font-mono text-slate-600">{r.total_hari}</td>
                        <td className={`text-right font-mono font-bold ${warn ? 'text-rose-700' : 'text-[#15803D]'}`}>
                          {r.total_hari > 0 ? `${r.persen_hadir.toFixed(1)}%` : '-'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
