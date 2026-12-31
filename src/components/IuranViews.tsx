import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wallet,
  TrendingUp,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Pencil,
  Trash2,
  Download,
  RefreshCw,
  Sparkles,
  BadgePercent,
  Receipt,
  Printer,
  X,
  Search,
  Layers,
  ShieldCheck,
  Building2,
  CreditCard,
  Clock,
  FileSpreadsheet,
  ArrowRight,
  Users,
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
import { BULAN_INDONESIA, formatRupiah, formatTanggalID } from '../lib/format';
import { ConfirmDialog, ProtectedPdfFrame } from './ProtectedMedia';
import type {
  AuthUser,
  IuranJenisRow,
  IuranKeringananRow,
  IuranPembayaranRow,
  IuranTagihanRow,
  JenjangInfo,
  MenuKey,
  SantriKelasRow,
  SemesterKode,
  SiswaRow,
} from '../types';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

const WRITE_IURAN_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA']);

export function canWriteIuran(user: AuthUser | null | undefined): boolean {
  return Boolean(user && WRITE_IURAN_ROLES.has(user.role));
}

export const BULAN_TA_ORDER = [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6];

export function StatusTagihanBadge({ status }: { status: string }) {
  const s = String(status || '').toUpperCase();
  const map: Record<string, { label: string; cls: string }> = {
    LUNAS: { label: 'Lunas', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    SEBAGIAN: { label: 'Cicilan', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    BELUM_BAYAR: { label: 'Belum Bayar', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
    BEBAS: { label: 'Bebas / Beasiswa', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
    BATAL: { label: 'Batal', cls: 'bg-slate-100 text-slate-600 border-slate-300' },
  };
  const item = map[s] || { label: s || '-', cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold border rounded ${item.cls}`}>
      {item.label}
    </span>
  );
}

export function KategoriIuranBadge({ kategori }: { kategori: string }) {
  const k = String(kategori || '').toUpperCase();
  const map: Record<string, { label: string; cls: string }> = {
    BULANAN: { label: 'Bulanan', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
    SEMESTER: { label: 'Semester', cls: 'bg-violet-50 text-violet-800 border-violet-200' },
    TAHUNAN: { label: 'Tahunan', cls: 'bg-teal-50 text-teal-800 border-teal-200' },
    INSIDENTIL: { label: 'Insidentil', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  };
  const item = map[k] || { label: k || '-', cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold border rounded ${item.cls}`}>
      {item.label}
    </span>
  );
}

export function NonBosBanner({ title, subtitle }: { title?: string; subtitle?: string }) {
  return (
    <div className="bg-indigo-50/80 border border-indigo-200 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
      <div className="flex items-start sm:items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#3B449B] shrink-0 mt-0.5 sm:mt-0" />
        <div>
          <span className="font-bold text-[#3B449B]">
            {title || 'Pembukuan Non-BOS (Terpisah 100% dari Dana BOS/BOSP)'}
          </span>
          <span className="text-slate-700 ml-1.5">
            {subtitle || 'Seluruh tagihan, kwitansi, dan saldo kas iuran/SPP/syahriah siswa tidak mencampuri BKU maupun SPJ BOS.'}
          </span>
        </div>
      </div>
    </div>
  );
}

export function KwitansiPdfModal({
  pembayaranId,
  nomorKwitansi,
  onClose,
}: {
  pembayaranId: number | null;
  nomorKwitansi?: string;
  onClose: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState('');

  if (!pembayaranId) return null;
  const pdfUrl = withJenjang(`/api/iuran/pembayaran/${pembayaranId}/kwitansi-pdf`);
  const dlUrl = withJenjang(`/api/iuran/pembayaran/${pembayaranId}/kwitansi-pdf?download=1`);

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      setErr('Gunakan tombol Unduh PDF jika pratinjau cetak tidak terbuka otomatis.');
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    setErr('');
    try {
      const safeToken = (nomorKwitansi || `IUR_${pembayaranId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      await downloadAuthFile(dlUrl, `Kwitansi_${safeToken}.pdf`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunduh PDF kwitansi.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="bg-white border border-slate-200 rounded-lg shadow-2xl w-full max-w-4xl flex flex-col max-h-[92vh] overflow-hidden">
        <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Receipt className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">Kwitansi Pembayaran Iuran (Non-BOS)</div>
              {nomorKwitansi && <div className="text-[11px] text-indigo-100 font-mono truncate">{nomorKwitansi}</div>}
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? 'Mengunduh...' : 'Unduh PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup Kwitansi"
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
            title={`Kwitansi ${nomorKwitansi || pembayaranId}`}
            iframeRef={iframeRef}
            className="w-full h-[70vh] min-h-[420px]"
          />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 1. RINGKASAN & ANALITIK IURAN (iuran_dashboard)
// ============================================================================
interface RingkasanResponse {
  jenjangId: number;
  tahun: number;
  semester: SemesterKode;
  kpi: {
    totalTagihanCount: number;
    totalBruto: number;
    totalPotongan: number;
    totalTagihan: number;
    totalTerbayar: number;
    totalTunggakan: number;
    kolektibilitasPersen: number;
    countLunas: number;
    countBebas: number;
    countSebagian: number;
    countBelum: number;
    siswaMenunggak: number;
    jumlahKeringanan: number;
    kasMasuk: number;
    kasKeluar: number;
    saldoKasIuran: number;
    saldoTunai: number;
    saldoBank: number;
  };
  aging: {
    belumJatuhTempo: { count: number; amount: number };
    d1_30: { count: number; amount: number };
    d31_60: { count: number; amount: number };
    d61_90: { count: number; amount: number };
    gt90: { count: number; amount: number };
  };
  bulanan: Array<{ bulan: number; tahunBulan: number; label: string; ditagih: number; terbayar: number; sisa: number }>;
  perJenis: Array<{
    id: number;
    kode: string;
    nama: string;
    kategori: string;
    nominal_default: number;
    jumlah_tagihan: number;
    ditagih: number;
    terbayar: number;
    sisa: number;
  }>;
  recentPayments: IuranPembayaranRow[];
}

interface YayasanIuranResponse {
  tahun: number;
  units: Array<{
    jenjang_id: number;
    kode: string;
    nama_singkat: string;
    ditagih: number;
    potongan: number;
    terbayar: number;
    tunggakan: number;
    siswa_menunggak: number;
    kolektibilitas: number;
    saldo_kas: number;
  }>;
  totals: {
    ditagih: number;
    potongan: number;
    terbayar: number;
    tunggakan: number;
    siswa_menunggak: number;
    saldo_kas: number;
    kolektibilitas: number;
  };
}

export function IuranDashboardView({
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
  const [data, setData] = useState<RingkasanResponse | null>(null);
  const [yayasanData, setYayasanData] = useState<YayasanIuranResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [previewKwitansi, setPreviewKwitansi] = useState<{ id: number; nomor: string } | null>(null);

  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [resUnit, resYay] = await Promise.all([
        apiFetch<RingkasanResponse>(withJenjang('/api/iuran/ringkasan')),
        isYayasan ? apiFetch<YayasanIuranResponse>(`/api/iuran/yayasan-ringkasan?tahun=${activeTahun}`) : Promise.resolve(null),
      ]);
      setData(resUnit);
      setYayasanData(resYay);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat ringkasan iuran siswa.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeJenjang.id, activeTahun, activeSemester, refreshSignal]);

  const handleExportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      await downloadAuthFile(
        withJenjang('/api/iuran/export-excel'),
        `Laporan_Iuran_Siswa_${activeJenjang.kode}_${activeTahun}.xlsx`
      );
    } catch (e: any) {
      setError(e?.message || 'Gagal mengekspor Excel iuran siswa.');
    } finally {
      setExporting(false);
    }
  };

  const chartData = useMemo(() => {
    const rows = data?.bulanan || [];
    return {
      labels: rows.map((r) => r.label),
      datasets: [
        {
          label: 'Ditagih (Netto)',
          data: rows.map((r) => r.ditagih),
          backgroundColor: 'rgba(59, 68, 155, 0.25)',
          borderColor: '#3B449B',
          borderWidth: 1.5,
          borderRadius: 3,
        },
        {
          label: 'Terbayar',
          data: rows.map((r) => r.terbayar),
          backgroundColor: '#15803D',
          borderColor: '#166534',
          borderWidth: 1,
          borderRadius: 3,
        },
      ],
    };
  }, [data]);

  const chartOptions = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatRupiah(Number(ctx.parsed.y || 0))}`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            font: { size: 10 },
            callback: (val) => {
              const n = Number(val);
              if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} jt`;
              if (n >= 1_000) return `${Math.round(n / 1_000)} rb`;
              return String(n);
            },
          },
          grid: { color: '#e2e8f0' },
        },
        x: {
          ticks: { font: { size: 10 } },
          grid: { display: false },
        },
      },
    }),
    []
  );

  const kpi = data?.kpi;
  const aging = data?.aging;
  const agingItems = aging
    ? [
        { label: 'Belum Jatuh Tempo', count: aging.belumJatuhTempo.count, amount: aging.belumJatuhTempo.amount, bar: 'bg-sky-500', text: 'text-sky-800' },
        { label: 'Terlambat 1–30 Hari', count: aging.d1_30.count, amount: aging.d1_30.amount, bar: 'bg-amber-500', text: 'text-amber-800' },
        { label: 'Terlambat 31–60 Hari', count: aging.d31_60.count, amount: aging.d31_60.amount, bar: 'bg-orange-500', text: 'text-orange-800' },
        { label: 'Terlambat 61–90 Hari', count: aging.d61_90.count, amount: aging.d61_90.amount, bar: 'bg-rose-500', text: 'text-rose-800' },
        { label: 'Terlambat > 90 Hari', count: aging.gt90.count, amount: aging.gt90.amount, bar: 'bg-red-700', text: 'text-red-800' },
      ]
    : [];
  const totalAgingAmt = agingItems.reduce((a, b) => a + b.amount, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Ringkasan & Analitik Iuran Siswa</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · Tahun Ajaran {activeTahun}/{activeTahun + 1}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('iuran_tarif')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <BadgePercent className="w-3.5 h-3.5" />
            Atur Tarif
          </button>
          <button
            type="button"
            onClick={() => onNavigate('iuran_bayar')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            Loket Bayar
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exporting ? 'Menyiapkan...' : 'Export Excel (4 Sheet)'}
          </button>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Muat Ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <NonBosBanner />

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md px-3.5 py-2.5 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bs-card p-4 border-l-4 border-l-[#3B449B]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span>Total Tagihan Netto</span>
            <Layers className="w-4 h-4 text-[#3B449B]" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(kpi?.totalTagihan || 0)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2">
            <span>Bruto: {formatRupiah(kpi?.totalBruto || 0)}</span>
            {(kpi?.totalPotongan || 0) > 0 && (
              <span className="text-sky-700 font-medium">· Beasiswa -{formatRupiah(kpi?.totalPotongan || 0)}</span>
            )}
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-[#15803D]">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span>Terbayar & Kolektibilitas</span>
            <TrendingUp className="w-4 h-4 text-[#15803D]" />
          </div>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <div className="text-xl font-bold font-mono tabular-nums text-[#15803D]">
              {formatRupiah(kpi?.totalTerbayar || 0)}
            </div>
            <span className="text-xs font-bold font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              {(kpi?.kolektibilitasPersen || 0).toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-2">
            <div
              className="h-full bg-[#15803D] transition-all"
              style={{ width: `${Math.min(100, Math.max(0, kpi?.kolektibilitasPersen || 0))}%` }}
            />
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {kpi?.countLunas || 0} lunas · {kpi?.countBebas || 0} bebas · {kpi?.countSebagian || 0} cicilan
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-rose-600">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span>Total Tunggakan</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-1">
            {formatRupiah(kpi?.totalTunggakan || 0)}
          </div>
          <div className="text-[11px] text-slate-600 mt-1 flex items-center justify-between">
            <span>
              <strong className="text-rose-700">{kpi?.siswaMenunggak || 0}</strong> siswa menunggak ({kpi?.countBelum || 0} belum bayar)
            </span>
            <button
              type="button"
              onClick={() => onNavigate('iuran_tunggakan')}
              className="text-[#3B449B] font-semibold hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              Detail <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-amber-600">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span>Saldo Kas Iuran (Non-BOS)</span>
            <Wallet className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(kpi?.saldoKasIuran || 0)}
          </div>
          <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap justify-between gap-1">
            <span>Tunai: <strong className="font-mono">{formatRupiah(kpi?.saldoTunai || 0)}</strong></span>
            <span>Bank: <strong className="font-mono">{formatRupiah(kpi?.saldoBank || 0)}</strong></span>
          </div>
        </div>
      </div>

      {/* Onboarding hint if no tariffs yet */}
      {!loading && data && data.perJenis.length === 0 && (
        <div className="bs-card p-5 bg-amber-50/60 border-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-slate-900">
              Belum ada jenis & tarif iuran untuk {activeJenjang.nama_singkat} TA {activeTahun}/{activeTahun + 1}
            </div>
            <p className="text-xs text-slate-600">
              Mulai cepat dengan menerapkan preset tarif sesuai unit (SPP / Syahriah / Uang Makan / Daftar Ulang), lalu buat tagihan massal untuk seluruh rombel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('iuran_tarif')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Buka Tarif & Terapkan Preset
          </button>
        </div>
      )}

      {/* Chart + Aging */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bs-card lg:col-span-2 flex flex-col">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700">
              Tren Tagihan vs Realisasi Pembayaran (Juli – Juni TA {activeTahun}/{activeTahun + 1})
            </span>
          </div>
          <div className="p-4 h-[270px]">
            <Bar data={chartData} options={chartOptions} />
          </div>
        </div>

        <div className="bs-card flex flex-col">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#3B449B]" />
              Umur Piutang (Aging)
            </span>
            <span className="text-[11px] font-mono text-slate-500">{formatRupiah(totalAgingAmt)}</span>
          </div>
          <div className="p-4 space-y-3 flex-1">
            {agingItems.map((it) => {
              const pct = totalAgingAmt > 0 ? Math.round((it.amount / totalAgingAmt) * 100) : 0;
              return (
                <div key={it.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className={`font-medium ${it.text}`}>{it.label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-800">
                      {formatRupiah(it.amount)}{' '}
                      <span className="text-[10px] text-slate-500 font-normal">({it.count})</span>
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${it.bar}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-sky-700" />
                Penerima Beasiswa/Keringanan Aktif
              </span>
              <span className="font-bold font-mono text-slate-900">{kpi?.jumlahKeringanan || 0} program</span>
            </div>
          </div>
        </div>
      </div>

      {/* Per-Jenis Breakdown & Recent Payments */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bs-card overflow-hidden">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700">Rincian per Jenis Iuran</span>
            <button
              type="button"
              onClick={() => onNavigate('iuran_tagihan')}
              className="text-[11px] font-semibold text-[#3B449B] hover:underline cursor-pointer"
            >
              Kelola Tagihan →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Jenis Iuran</th>
                  <th className="text-center">Kategori</th>
                  <th className="text-right">Ditagih</th>
                  <th className="text-right">Terbayar</th>
                  <th className="text-right">Sisa</th>
                </tr>
              </thead>
              <tbody>
                {(data?.perJenis || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-6 text-slate-500">
                      Belum ada jenis iuran terdaftar.
                    </td>
                  </tr>
                ) : (
                  (data?.perJenis || []).map((j) => (
                    <tr key={j.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{j.nama}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {j.kode} · {j.jumlah_tagihan} tagihan
                        </div>
                      </td>
                      <td className="text-center">
                        <KategoriIuranBadge kategori={j.kategori} />
                      </td>
                      <td className="text-right font-mono tabular-nums">{formatRupiah(j.ditagih)}</td>
                      <td className="text-right font-mono tabular-nums text-[#15803D] font-semibold">
                        {formatRupiah(j.terbayar)}
                      </td>
                      <td className="text-right font-mono tabular-nums text-rose-700">{formatRupiah(j.sisa)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bs-card overflow-hidden">
          <div className="bs-card-header flex items-center justify-between">
            <span className="font-bold text-xs uppercase tracking-wide text-slate-700">Pembayaran Terbaru</span>
            <button
              type="button"
              onClick={() => onNavigate('iuran_bayar')}
              className="text-[11px] font-semibold text-[#3B449B] hover:underline cursor-pointer"
            >
              Semua Kwitansi →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Kwitansi / Tgl</th>
                  <th className="text-left">Siswa</th>
                  <th className="text-center">Metode</th>
                  <th className="text-right">Jumlah</th>
                  <th className="text-center">PDF</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentPayments || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-6 text-slate-500">
                      Belum ada transaksi pembayaran iuran.
                    </td>
                  </tr>
                ) : (
                  (data?.recentPayments || []).map((p) => (
                    <tr key={p.id} className={p.status === 'BATAL' ? 'opacity-60 line-through bg-slate-50' : ''}>
                      <td>
                        <div className="font-mono font-semibold text-slate-800 text-[11px]">{p.nomor_kwitansi}</div>
                        <div className="text-[10px] text-slate-500">{formatTanggalID(p.tanggal_bayar)}</div>
                      </td>
                      <td>
                        <div className="font-semibold text-slate-900">{p.siswa_nama}</div>
                        {p.status === 'BATAL' && <span className="text-[10px] text-rose-700 font-bold">DIBATALKAN</span>}
                      </td>
                      <td className="text-center">
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {p.metode_pembayaran}
                        </span>
                      </td>
                      <td className="text-right font-mono tabular-nums font-bold text-[#15803D]">
                        {formatRupiah(p.total_bayar)}
                      </td>
                      <td className="text-center">
                        <button
                          type="button"
                          onClick={() => setPreviewKwitansi({ id: p.id, nomor: p.nomor_kwitansi })}
                          className="p-1 rounded border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                          title="Lihat / Cetak Kwitansi PDF"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Consolidation Table across all 7 Yayasan units (SUPER_ADMIN_YAYASAN only) */}
      {isYayasan && yayasanData && yayasanData.units.length > 0 && (
        <div className="bs-card overflow-hidden">
          <div className="bs-card-header flex items-center justify-between bg-indigo-50/70">
            <span className="font-bold text-xs uppercase tracking-wide text-[#3B449B] flex items-center gap-1.5">
              <Building2 className="w-4 h-4" />
              Konsolidasi Iuran Siswa 7 Unit Yayasan (Non-BOS) — TA {activeTahun}/{activeTahun + 1}
            </span>
            <span className="text-xs font-mono font-bold text-[#15803D]">
              Kolektibilitas Gabungan: {(yayasanData.totals?.kolektibilitas || 0).toFixed(1)}%
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Unit Lembaga</th>
                  <th className="text-right">Ditagih Netto</th>
                  <th className="text-right">Beasiswa</th>
                  <th className="text-right">Terbayar</th>
                  <th className="text-right">Tunggakan</th>
                  <th className="text-center">Menunggak</th>
                  <th className="text-right">Kolektib.</th>
                  <th className="text-right">Saldo Kas Iuran</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {yayasanData.units.map((u) => {
                  const isActive = u.jenjang_id === activeJenjang.id;
                  return (
                    <tr key={u.jenjang_id} className={isActive ? 'bg-indigo-50/50 font-medium' : ''}>
                      <td>
                        <span className="font-semibold text-slate-900">{u.nama_singkat}</span>
                        <span className="ml-1.5 text-[10px] font-mono text-slate-500">({u.kode})</span>
                      </td>
                      <td className="text-right font-mono tabular-nums">{formatRupiah(u.ditagih)}</td>
                      <td className="text-right font-mono tabular-nums text-sky-700">{formatRupiah(u.potongan)}</td>
                      <td className="text-right font-mono tabular-nums text-[#15803D] font-semibold">
                        {formatRupiah(u.terbayar)}
                      </td>
                      <td className="text-right font-mono tabular-nums text-rose-700">{formatRupiah(u.tunggakan)}</td>
                      <td className="text-center font-mono">{u.siswa_menunggak}</td>
                      <td className="text-right font-mono tabular-nums font-semibold">{u.kolektibilitas.toFixed(1)}%</td>
                      <td className="text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatRupiah(u.saldo_kas)}
                      </td>
                      <td className="text-center">
                        {onOpenLembaga && (
                          <button
                            type="button"
                            onClick={() => onOpenLembaga(u.jenjang_id, 'iuran_dashboard')}
                            disabled={isActive}
                            className="px-2 py-1 text-[11px] font-semibold rounded border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 disabled:opacity-50 disabled:cursor-default cursor-pointer"
                          >
                            {isActive ? 'Aktif' : 'Buka Unit'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                  <td>TOTAL YAYASAN</td>
                  <td className="text-right font-mono tabular-nums">{formatRupiah(yayasanData.totals.ditagih)}</td>
                  <td className="text-right font-mono tabular-nums text-sky-800">{formatRupiah(yayasanData.totals.potongan)}</td>
                  <td className="text-right font-mono tabular-nums text-[#15803D]">{formatRupiah(yayasanData.totals.terbayar)}</td>
                  <td className="text-right font-mono tabular-nums text-rose-800">{formatRupiah(yayasanData.totals.tunggakan)}</td>
                  <td className="text-center font-mono">{yayasanData.totals.siswa_menunggak}</td>
                  <td className="text-right font-mono tabular-nums">{yayasanData.totals.kolektibilitas.toFixed(1)}%</td>
                  <td className="text-right font-mono tabular-nums">{formatRupiah(yayasanData.totals.saldo_kas)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      <KwitansiPdfModal
        pembayaranId={previewKwitansi?.id || null}
        nomorKwitansi={previewKwitansi?.nomor}
        onClose={() => setPreviewKwitansi(null)}
      />
    </div>
  );
}

// ============================================================================
// 2. MASTER TARIF & BEASISWA / KERINGANAN (iuran_tarif)
// ============================================================================
const PROGRAM_BEASISWA_PRESETS = [
  'Beasiswa Yatim / Piatu',
  'Keringanan Saudara Kandung',
  'Beasiswa Prestasi Akademik',
  'Beasiswa Tahfidz Al-Qur\'an',
  'Keringanan Kurang Mampu / KIP',
  'Anak Guru / Pengurus Yayasan',
];

export function IuranTarifView({
  user,
  activeJenjang,
  activeTahun,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  onChanged?: () => void;
}) {
  const editable = canWriteIuran(user);
  const [subTab, setSubTab] = useState<'jenis' | 'keringanan'>('jenis');
  const [jenisList, setJenisList] = useState<IuranJenisRow[]>([]);
  const [keringananList, setKeringananList] = useState<IuranKeringananRow[]>([]);
  const [siswaList, setSiswaList] = useState<SiswaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal Jenis
  const [jenisModal, setJenisModal] = useState<Partial<IuranJenisRow> | null>(null);
  const [delJenis, setDelJenis] = useState<IuranJenisRow | null>(null);

  // Modal Keringanan
  const [krModalOpen, setKrModalOpen] = useState(false);
  const [krSiswaSearch, setKrSiswaSearch] = useState('');
  const [krForm, setKrForm] = useState({
    siswa_id: '',
    jenis_id: '',
    nama_program: 'Beasiswa Yatim / Piatu',
    tipe_potongan: 'PERSEN' as 'PERSEN' | 'NOMINAL',
    nilai_potongan: '50',
    keterangan: '',
  });
  const [delKr, setDelKr] = useState<IuranKeringananRow | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [jRows, kRows, sRows] = await Promise.all([
        apiFetch<IuranJenisRow[]>(withJenjang('/api/iuran/jenis')),
        apiFetch<IuranKeringananRow[]>(withJenjang('/api/iuran/keringanan')),
        apiFetch<SiswaRow[]>(withJenjang('/api/siswa?status=AKTIF')),
      ]);
      setJenisList(jRows);
      setKeringananList(kRows);
      setSiswaList(sRows);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat data tarif & beasiswa.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [activeJenjang.id, activeTahun]);

  const handleApplyPreset = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; created: number; skipped: number }>(
        withJenjang('/api/iuran/jenis/apply-preset'),
        { method: 'POST', body: JSON.stringify({ tahun: activeTahun }) }
      );
      setMsg({
        type: 'ok',
        text: `Preset tarif ${activeJenjang.nama_singkat} diterapkan: ${res.created} jenis baru ditambahkan (${res.skipped} sudah ada).`,
      });
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menerapkan preset tarif.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveJenis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jenisModal) return;
    setBusy(true);
    setMsg(null);
    try {
      const payload = {
        tahun: activeTahun,
        kode: jenisModal.kode || '',
        nama: jenisModal.nama || '',
        kategori: jenisModal.kategori || 'BULANAN',
        nominal_default: Number(jenisModal.nominal_default || 0),
        tingkat_target: jenisModal.tingkat_target || '',
        jatuh_tempo_hari: Number(jenisModal.jatuh_tempo_hari || 10),
        wajib: jenisModal.wajib === 0 ? 0 : 1,
        aktif: jenisModal.aktif === 0 ? 0 : 1,
        keterangan: jenisModal.keterangan || '',
      };
      if (jenisModal.id) {
        await apiFetch(withJenjang(`/api/iuran/jenis/${jenisModal.id}`), {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Jenis iuran "${payload.nama}" berhasil diperbarui.` });
      } else {
        await apiFetch(withJenjang('/api/iuran/jenis'), {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMsg({ type: 'ok', text: `Jenis iuran "${payload.nama}" berhasil ditambahkan.` });
      }
      setJenisModal(null);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan jenis iuran.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteJenis = async () => {
    if (!delJenis) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/jenis/${delJenis.id}`), { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Jenis iuran "${delJenis.nama}" telah dihapus.` });
      setDelJenis(null);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menghapus jenis iuran.' });
      setDelJenis(null);
    } finally {
      setBusy(false);
    }
  };

  const filteredSiswaOptions = useMemo(() => {
    const q = krSiswaSearch.trim().toLowerCase();
    if (!q) return siswaList.slice(0, 120);
    return siswaList
      .filter((s) => [s.nama, s.nis, s.nisn, s.nama_kelas].some((v) => String(v || '').toLowerCase().includes(q)))
      .slice(0, 120);
  }, [siswaList, krSiswaSearch]);

  const handleSaveKeringanan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!krForm.siswa_id) {
      setMsg({ type: 'err', text: 'Pilih siswa penerima beasiswa/keringanan terlebih dahulu.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang('/api/iuran/keringanan'), {
        method: 'POST',
        body: JSON.stringify({
          tahun: activeTahun,
          siswa_id: Number(krForm.siswa_id),
          jenis_id: krForm.jenis_id ? Number(krForm.jenis_id) : null,
          nama_program: krForm.nama_program,
          tipe_potongan: krForm.tipe_potongan,
          nilai_potongan: Number(krForm.nilai_potongan || 0),
          keterangan: krForm.keterangan,
        }),
      });
      setMsg({ type: 'ok', text: 'Program beasiswa/keringanan siswa berhasil disimpan.' });
      setKrModalOpen(false);
      setKrForm({
        siswa_id: '',
        jenis_id: '',
        nama_program: 'Beasiswa Yatim / Piatu',
        tipe_potongan: 'PERSEN',
        nilai_potongan: '50',
        keterangan: '',
      });
      setKrSiswaSearch('');
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan keringanan siswa.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteKeringanan = async () => {
    if (!delKr) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/keringanan/${delKr.id}`), { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Keringanan "${delKr.nama_program}" untuk ${delKr.siswa_nama} dihapus.` });
      setDelKr(null);
      await loadAll();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menghapus keringanan.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Master Tarif Iuran & Beasiswa Siswa</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1}
            {!editable && <span className="ml-2 text-amber-700 font-semibold">(Mode Baca)</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subTab === 'jenis' && editable && (
            <>
              <button
                type="button"
                onClick={handleApplyPreset}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 disabled:opacity-60 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Terapkan Preset {activeJenjang.kode}
              </button>
              <button
                type="button"
                onClick={() =>
                  setJenisModal({
                    kode: '',
                    nama: '',
                    kategori: 'BULANAN',
                    nominal_default: 50000,
                    tingkat_target: '',
                    jatuh_tempo_hari: 10,
                    wajib: 1,
                    aktif: 1,
                    keterangan: '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Jenis Iuran
              </button>
            </>
          )}
          {subTab === 'keringanan' && editable && (
            <button
              type="button"
              onClick={() => setKrModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Beasiswa / Keringanan
            </button>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('jenis')}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === 'jenis'
              ? 'border-[#3B449B] text-[#3B449B] bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Jenis & Tarif Iuran ({jenisList.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('keringanan')}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === 'keringanan'
              ? 'border-[#3B449B] text-[#3B449B] bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Beasiswa & Keringanan Siswa ({keringananList.length})
        </button>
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
          <button type="button" onClick={() => setMsg(null)} className="p-0.5 hover:opacity-70 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subTab === 'jenis' ? (
        <div className="bs-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Kode</th>
                  <th className="text-left">Nama Jenis Iuran</th>
                  <th className="text-center">Kategori</th>
                  <th className="text-right">Tarif Default</th>
                  <th className="text-center">Target Tingkat</th>
                  <th className="text-center">Jatuh Tempo</th>
                  <th className="text-center">Tagihan / Terbayar</th>
                  <th className="text-center">Status</th>
                  {editable && <th className="text-center">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={editable ? 9 : 8} className="text-center py-8 text-slate-500">
                      Memuat daftar jenis iuran...
                    </td>
                  </tr>
                ) : jenisList.length === 0 ? (
                  <tr>
                    <td colSpan={editable ? 9 : 8} className="text-center py-10 text-slate-500">
                      Belum ada jenis iuran. Klik <strong>Terapkan Preset {activeJenjang.kode}</strong> untuk membuat daftar tarif standar secara otomatis.
                    </td>
                  </tr>
                ) : (
                  jenisList.map((j) => (
                    <tr key={j.id} className={j.aktif ? '' : 'opacity-60 bg-slate-50'}>
                      <td className="font-mono font-bold text-[#3B449B]">{j.kode}</td>
                      <td>
                        <div className="font-semibold text-slate-900">{j.nama}</div>
                        {j.keterangan && <div className="text-[11px] text-slate-500">{j.keterangan}</div>}
                      </td>
                      <td className="text-center">
                        <KategoriIuranBadge kategori={j.kategori} />
                      </td>
                      <td className="text-right font-mono tabular-nums font-bold text-slate-900">
                        {formatRupiah(j.nominal_default)}
                      </td>
                      <td className="text-center text-slate-600">{j.tingkat_target || 'Semua'}</td>
                      <td className="text-center font-mono text-slate-600">Tgl {j.jatuh_tempo_hari}</td>
                      <td className="text-center">
                        <div className="font-mono text-[11px] text-slate-700">{j.tagihan_count || 0} tagihan</div>
                        <div className="font-mono text-[10px] text-[#15803D] font-semibold">
                          {formatRupiah(j.total_terbayar || 0)}
                        </div>
                      </td>
                      <td className="text-center">
                        <span
                          className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${
                            j.aktif
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-300'
                          }`}
                        >
                          {j.aktif ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      {editable && (
                        <td className="text-center">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setJenisModal({ ...j })}
                              className="p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                              title="Edit Jenis Iuran"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDelJenis(j)}
                              className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="Hapus Jenis Iuran"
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
      ) : (
        <div className="bs-card overflow-hidden">
          <div className="px-4 py-2.5 bg-sky-50/70 border-b border-sky-200 text-xs text-sky-900">
            Potongan beasiswa & keringanan akan diterapkan <strong>otomatis</strong> saat Anda menjalankan Generator Tagihan Massal.
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Siswa</th>
                  <th className="text-left">Rombel</th>
                  <th className="text-left">Program Beasiswa / Keringanan</th>
                  <th className="text-left">Berlaku Untuk</th>
                  <th className="text-right">Potongan</th>
                  <th className="text-left">Keterangan</th>
                  {editable && <th className="text-center">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={editable ? 7 : 6} className="text-center py-8 text-slate-500">
                      Memuat daftar keringanan...
                    </td>
                  </tr>
                ) : keringananList.length === 0 ? (
                  <tr>
                    <td colSpan={editable ? 7 : 6} className="text-center py-10 text-slate-500">
                      Belum ada siswa penerima beasiswa / keringanan di TA {activeTahun}/{activeTahun + 1}.
                    </td>
                  </tr>
                ) : (
                  keringananList.map((k) => (
                    <tr key={k.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{k.siswa_nama}</div>
                        <div className="text-[10px] font-mono text-slate-500">{k.nis || k.nisn || '-'}</div>
                      </td>
                      <td className="text-slate-700">{k.nama_kelas || '-'}</td>
                      <td className="font-semibold text-[#3B449B]">{k.nama_program}</td>
                      <td className="text-slate-700">{k.nama_jenis || 'Semua Jenis Iuran'}</td>
                      <td className="text-right font-mono tabular-nums font-bold text-sky-800">
                        {k.tipe_potongan === 'PERSEN' ? `${k.nilai_potongan}%` : formatRupiah(k.nilai_potongan)}
                      </td>
                      <td className="text-slate-600">{k.keterangan || '-'}</td>
                      {editable && (
                        <td className="text-center">
                          <button
                            type="button"
                            onClick={() => setDelKr(k)}
                            className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Hapus Keringanan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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

      {/* Modal Add/Edit Jenis Iuran */}
      {jenisModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveJenis} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">{jenisModal.id ? 'Edit Jenis Iuran' : 'Tambah Jenis Iuran Baru'}</h3>
              <button type="button" onClick={() => setJenisModal(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kode *</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(jenisModal.id)}
                    value={jenisModal.kode || ''}
                    onChange={(e) => setJenisModal({ ...jenisModal, kode: e.target.value.toUpperCase() })}
                    placeholder="mis. SPP"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono uppercase disabled:bg-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Nama Jenis Iuran *</label>
                  <input
                    type="text"
                    required
                    value={jenisModal.nama || ''}
                    onChange={(e) => setJenisModal({ ...jenisModal, nama: e.target.value })}
                    placeholder="mis. SPP / Syahriah Bulanan"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kategori Periode</label>
                  <select
                    value={jenisModal.kategori || 'BULANAN'}
                    onChange={(e) => setJenisModal({ ...jenisModal, kategori: e.target.value as any })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                  >
                    <option value="BULANAN">BULANAN (Juli–Juni)</option>
                    <option value="SEMESTER">SEMESTER (Ganjil/Genap)</option>
                    <option value="TAHUNAN">TAHUNAN (1x / TA)</option>
                    <option value="INSIDENTIL">INSIDENTIL (Seragam/PKL/dll)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nominal Default (Rp) *</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    required
                    value={jenisModal.nominal_default ?? 0}
                    onChange={(e) => setJenisModal({ ...jenisModal, nominal_default: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Tingkat (Opsional)</label>
                  <input
                    type="text"
                    value={jenisModal.tingkat_target || ''}
                    onChange={(e) => setJenisModal({ ...jenisModal, tingkat_target: e.target.value })}
                    placeholder="Kosongkan = semua tingkat"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Jatuh Tempo (1–28)</label>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={jenisModal.jatuh_tempo_hari ?? 10}
                    onChange={(e) => setJenisModal({ ...jenisModal, jatuh_tempo_hari: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan</label>
                <textarea
                  rows={2}
                  value={jenisModal.keterangan || ''}
                  onChange={(e) => setJenisModal({ ...jenisModal, keterangan: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  placeholder="Catatan peruntukan iuran non-BOS..."
                />
              </div>
              <div className="flex items-center gap-5 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jenisModal.wajib !== 0}
                    onChange={(e) => setJenisModal({ ...jenisModal, wajib: e.target.checked ? 1 : 0 })}
                  />
                  <span>Iuran Wajib</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jenisModal.aktif !== 0}
                    onChange={(e) => setJenisModal({ ...jenisModal, aktif: e.target.checked ? 1 : 0 })}
                  />
                  <span>Aktif</span>
                </label>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setJenisModal(null)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Jenis Iuran'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Add Keringanan */}
      {krModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveKeringanan} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Tambah Beasiswa / Keringanan Siswa</h3>
              <button type="button" onClick={() => setKrModalOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cari & Pilih Siswa Aktif *</label>
                <input
                  type="text"
                  value={krSiswaSearch}
                  onChange={(e) => setKrSiswaSearch(e.target.value)}
                  placeholder="Ketik nama / NIS / kelas untuk menyaring..."
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 mb-1.5"
                />
                <select
                  required
                  value={krForm.siswa_id}
                  onChange={(e) => setKrForm({ ...krForm, siswa_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="">-- Pilih Siswa ({filteredSiswaOptions.length} cocok) --</option>
                  {filteredSiswaOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama} {s.nama_kelas ? `(${s.nama_kelas})` : ''} {s.nis ? `· NIS ${s.nis}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Berlaku Untuk Jenis Iuran</label>
                <select
                  value={krForm.jenis_id}
                  onChange={(e) => setKrForm({ ...krForm, jenis_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="">Semua Jenis Iuran</option>
                  {jenisList.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nama} ({j.kategori} · {formatRupiah(j.nominal_default)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Program *</label>
                <input
                  type="text"
                  required
                  value={krForm.nama_program}
                  onChange={(e) => setKrForm({ ...krForm, nama_program: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {PROGRAM_BEASISWA_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setKrForm({ ...krForm, nama_program: p })}
                      className="px-2 py-0.5 text-[10px] rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-indigo-50 hover:border-indigo-200 cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tipe Potongan</label>
                  <select
                    value={krForm.tipe_potongan}
                    onChange={(e) => setKrForm({ ...krForm, tipe_potongan: e.target.value as any })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                  >
                    <option value="PERSEN">Persentase (%)</option>
                    <option value="NOMINAL">Nominal Tetap (Rp)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nilai ({krForm.tipe_potongan === 'PERSEN' ? '1–100%' : 'Rp'}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={krForm.tipe_potongan === 'PERSEN' ? 100 : 100000000}
                    value={krForm.nilai_potongan}
                    onChange={(e) => setKrForm({ ...krForm, nilai_potongan: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan / Dasar SK</label>
                <input
                  type="text"
                  value={krForm.keterangan}
                  onChange={(e) => setKrForm({ ...krForm, keterangan: e.target.value })}
                  placeholder="mis. SK Kepala Madrasah No. 12/2026"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setKrModalOpen(false)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Keringanan'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(delJenis)}
        title="Hapus Jenis Iuran?"
        message={`Hapus jenis iuran "${delJenis?.nama || ''}"? Jika sudah dipakai oleh tagihan siswa, sistem akan menolaknya dan Anda cukup menonaktifkannya.`}
        confirmLabel="Ya, Hapus"
        busy={busy}
        onConfirm={handleDeleteJenis}
        onCancel={() => setDelJenis(null)}
      />

      <ConfirmDialog
        open={Boolean(delKr)}
        title="Hapus Beasiswa / Keringanan?"
        message={`Hapus program "${delKr?.nama_program || ''}" untuk ${delKr?.siswa_nama || ''}? Tagihan yang sudah terbit sebelumnya tidak akan berubah.`}
        confirmLabel="Ya, Hapus"
        busy={busy}
        onConfirm={handleDeleteKeringanan}
        onCancel={() => setDelKr(null)}
      />
    </div>
  );
}

// ============================================================================
// 3. GENERATOR TAGIHAN MASSAL & DAFTAR TAGIHAN (iuran_tagihan)
// ============================================================================
export function IuranTagihanView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onChanged,
  onPaySiswa,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onChanged?: () => void;
  onPaySiswa: (siswaId: number) => void;
}) {
  const editable = canWriteIuran(user);
  const [jenisList, setJenisList] = useState<IuranJenisRow[]>([]);
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [rows, setRows] = useState<IuranTagihanRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [totals, setTotals] = useState({ nominal_akhir: 0, potongan: 0, terbayar: 0, sisa: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [fKelas, setFKelas] = useState('');
  const [fJenis, setFJenis] = useState('');
  const [fBulan, setFBulan] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fQuery, setFQuery] = useState('');

  // Generator modal
  const [genOpen, setGenOpen] = useState(false);
  const [genJenisId, setGenJenisId] = useState('');
  const [genNominalOverride, setGenNominalOverride] = useState('');
  const [genMonths, setGenMonths] = useState<number[]>([7]);
  const [genAllRombel, setGenAllRombel] = useState(true);
  const [genKelasIds, setGenKelasIds] = useState<number[]>([]);
  const [genTerapkanKr, setGenTerapkanKr] = useState(true);
  const [genPeriodeLabel, setGenPeriodeLabel] = useState('');
  const [genJatuhTempo, setGenJatuhTempo] = useState('');
  const [genCatatan, setGenCatatan] = useState('');

  // Edit / Delete Tagihan
  const [editRow, setEditRow] = useState<IuranTagihanRow | null>(null);
  const [delRow, setDelRow] = useState<IuranTagihanRow | null>(null);

  const selectedGenJenis = useMemo(
    () => jenisList.find((j) => String(j.id) === String(genJenisId)) || null,
    [jenisList, genJenisId]
  );

  const loadRefs = async () => {
    try {
      const [jRows, kRows] = await Promise.all([
        apiFetch<IuranJenisRow[]>(withJenjang('/api/iuran/jenis')),
        apiFetch<SantriKelasRow[]>(withJenjang('/api/santri')),
      ]);
      setJenisList(jRows);
      setKelasList(kRows);
      if (!genJenisId && jRows.length > 0) {
        const activeFirst = jRows.find((j) => j.aktif === 1) || jRows[0];
        setGenJenisId(String(activeFirst.id));
      }
    } catch {
      // handled in loadTagihan
    }
  };

  const loadTagihan = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (fKelas) qs.set('kelasId', fKelas);
      if (fJenis) qs.set('jenisId', fJenis);
      if (fBulan) qs.set('bulan', fBulan);
      if (fStatus) qs.set('status', fStatus);
      if (fQuery.trim()) qs.set('q', fQuery.trim());
      qs.set('limit', '350');
      const res = await apiFetch<{ rows: IuranTagihanRow[]; totalRows: number; totals: typeof totals }>(
        withJenjang(`/api/iuran/tagihan?${qs.toString()}`)
      );
      setRows(res.rows || []);
      setTotalRows(res.totalRows || 0);
      setTotals(res.totals || { nominal_akhir: 0, potongan: 0, terbayar: 0, sisa: 0 });
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat daftar tagihan siswa.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRefs();
  }, [activeJenjang.id, activeTahun]);

  useEffect(() => {
    const t = setTimeout(loadTagihan, 160);
    return () => clearTimeout(t);
  }, [activeJenjang.id, activeTahun, fKelas, fJenis, fBulan, fStatus, fQuery]);

  const toggleMonth = (m: number) => {
    setGenMonths((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const toggleKelas = (id: number) => {
    setGenKelasIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genJenisId) return;
    if (selectedGenJenis?.kategori === 'BULANAN' && genMonths.length === 0) {
      setMsg({ type: 'err', text: 'Pilih minimal 1 bulan untuk iuran kategori BULANAN.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        created: number;
        skipped: number;
        totalNominalAkhir: number;
        siswaCount: number;
        periodeCount: number;
      }>(withJenjang('/api/iuran/tagihan/generate'), {
        method: 'POST',
        body: JSON.stringify({
          tahun: activeTahun,
          semester: activeSemester,
          jenis_id: Number(genJenisId),
          nominal_override: genNominalOverride.trim() !== '' ? Number(genNominalOverride) : undefined,
          bulan_list: selectedGenJenis?.kategori === 'BULANAN' ? genMonths : undefined,
          kelas_ids: genAllRombel ? [] : genKelasIds,
          terapkan_keringanan: genTerapkanKr,
          periode_label: genPeriodeLabel.trim() || undefined,
          jatuh_tempo: genJatuhTempo.trim() || undefined,
          catatan: genCatatan.trim() || undefined,
        }),
      });
      setMsg({
        type: 'ok',
        text: `Berhasil membuat ${res.created} tagihan baru (${res.skipped} duplikat dilewati otomatis) · Total netto: ${formatRupiah(res.totalNominalAkhir)}.`,
      });
      setGenOpen(false);
      await loadTagihan();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menjalankan generator tagihan.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/tagihan/${editRow.id}`), {
        method: 'PUT',
        body: JSON.stringify({
          nominal_awal: Number(editRow.nominal_awal || 0),
          potongan: Number(editRow.potongan || 0),
          keterangan_potongan: editRow.keterangan_potongan || '',
          jatuh_tempo: editRow.jatuh_tempo || '',
          catatan: editRow.catatan || '',
        }),
      });
      setMsg({ type: 'ok', text: `Tagihan ${editRow.nomor_tagihan} berhasil diperbarui.` });
      setEditRow(null);
      await loadTagihan();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mengubah tagihan.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTagihan = async () => {
    if (!delRow) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/tagihan/${delRow.id}`), { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Tagihan ${delRow.nomor_tagihan} telah dihapus.` });
      setDelRow(null);
      await loadTagihan();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menghapus tagihan.' });
      setDelRow(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Tagihan Iuran Siswa (Anti-Duplikat)</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {editable && (
            <button
              type="button"
              onClick={() => {
                if (jenisList.length === 0) {
                  setMsg({ type: 'err', text: 'Belum ada jenis iuran. Buat tarif atau terapkan preset terlebih dahulu di menu Tarif & Beasiswa.' });
                  return;
                }
                if (!genJenisId && jenisList.length > 0) setGenJenisId(String(jenisList[0].id));
                setGenNominalOverride('');
                setGenPeriodeLabel('');
                setGenJatuhTempo('');
                setGenCatatan('');
                setGenOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate Tagihan Massal
            </button>
          )}
          <button
            type="button"
            onClick={loadTagihan}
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
          <button type="button" onClick={() => setMsg(null)} className="p-0.5 hover:opacity-70 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bs-card p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="lg:col-span-2 relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={fQuery}
            onChange={(e) => setFQuery(e.target.value)}
            placeholder="Cari nama siswa, NIS, no. tagihan..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-300"
          />
        </div>
        <select value={fKelas} onChange={(e) => setFKelas(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white">
          <option value="">Semua Rombel</option>
          {kelasList.map((k) => (
            <option key={k.id} value={k.id}>
              {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas}
            </option>
          ))}
        </select>
        <select value={fJenis} onChange={(e) => setFJenis(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white">
          <option value="">Semua Jenis Iuran</option>
          {jenisList.map((j) => (
            <option key={j.id} value={j.id}>{j.nama}</option>
          ))}
        </select>
        <select value={fBulan} onChange={(e) => setFBulan(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white">
          <option value="">Semua Bulan</option>
          {BULAN_TA_ORDER.map((m) => (
            <option key={m} value={m}>
              {BULAN_INDONESIA[m - 1]} {m >= 7 ? activeTahun : activeTahun + 1}
            </option>
          ))}
        </select>
        <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white">
          <option value="">Semua Aktif</option>
          <option value="TUNGGAKAN">Menunggak (Belum/Cicilan)</option>
          <option value="BELUM_BAYAR">Belum Bayar</option>
          <option value="SEBAGIAN">Cicilan</option>
          <option value="LUNAS">Lunas</option>
          <option value="BEBAS">Bebas / Beasiswa</option>
        </select>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-white border border-slate-200 rounded px-3 py-2">
          <div className="text-[10px] uppercase text-slate-500 font-semibold">Total Tagihan ({totalRows})</div>
          <div className="font-mono font-bold text-slate-900">{formatRupiah(totals.nominal_akhir)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded px-3 py-2">
          <div className="text-[10px] uppercase text-slate-500 font-semibold">Total Potongan Beasiswa</div>
          <div className="font-mono font-bold text-sky-700">{formatRupiah(totals.potongan)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded px-3 py-2">
          <div className="text-[10px] uppercase text-slate-500 font-semibold">Total Terbayar</div>
          <div className="font-mono font-bold text-[#15803D]">{formatRupiah(totals.terbayar)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded px-3 py-2">
          <div className="text-[10px] uppercase text-slate-500 font-semibold">Total Sisa Tunggakan</div>
          <div className="font-mono font-bold text-rose-700">{formatRupiah(totals.sisa)}</div>
        </div>
      </div>

      {/* Table */}
      <div className="bs-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="bs-table w-full text-xs">
            <thead>
              <tr>
                <th className="text-left">Siswa & Rombel</th>
                <th className="text-left">Jenis & Periode</th>
                <th className="text-center">Jatuh Tempo</th>
                <th className="text-right">Tagihan</th>
                <th className="text-right">Terbayar</th>
                <th className="text-right">Sisa</th>
                <th className="text-center">Status</th>
                <th className="text-center">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-slate-500">Memuat tagihan siswa...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-10 text-slate-500">
                    Tidak ada tagihan yang sesuai filter. Klik <strong>Generate Tagihan Massal</strong> untuk menerbitkan tagihan baru.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="font-semibold text-slate-900">{r.siswa_nama}</div>
                      <div className="text-[10px] text-slate-500">
                        {r.nama_kelas_snapshot || '-'} {r.nis ? `· ${r.nis}` : ''}
                      </div>
                    </td>
                    <td>
                      <div className="font-semibold text-slate-800">{r.nama_jenis_snapshot}</div>
                      <div className="text-[10px] text-slate-500">
                        {r.periode_label} · <span className="font-mono">{r.nomor_tagihan}</span>
                      </div>
                      {r.potongan > 0 && (
                        <div className="text-[10px] text-sky-700 font-medium">
                          Potongan {formatRupiah(r.potongan)}{r.keterangan_potongan ? ` (${r.keterangan_potongan})` : ''}
                        </div>
                      )}
                    </td>
                    <td className="text-center font-mono text-[11px] text-slate-600">
                      {formatTanggalID(r.jatuh_tempo)}
                    </td>
                    <td className="text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(r.nominal_akhir)}
                    </td>
                    <td className="text-right font-mono tabular-nums text-[#15803D]">
                      {formatRupiah(r.terbayar)}
                    </td>
                    <td className="text-right font-mono tabular-nums font-bold text-rose-700">
                      {formatRupiah(r.sisa)}
                    </td>
                    <td className="text-center">
                      <StatusTagihanBadge status={r.status} />
                    </td>
                    <td className="text-center">
                      <div className="inline-flex items-center gap-1">
                        {editable && r.sisa > 0 && (r.status === 'BELUM_BAYAR' || r.status === 'SEBAGIAN') && (
                          <button
                            type="button"
                            onClick={() => onPaySiswa(r.siswa_id)}
                            className="px-2 py-1 text-[10px] font-bold rounded bg-[#15803D] text-white hover:bg-emerald-800 cursor-pointer"
                            title="Buka di Loket Pembayaran"
                          >
                            Bayar
                          </button>
                        )}
                        {editable && r.status !== 'BATAL' && (
                          <button
                            type="button"
                            onClick={() => setEditRow({ ...r })}
                            className="p-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title="Edit Nominal / Potongan"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {editable && r.terbayar === 0 && (
                          <button
                            type="button"
                            onClick={() => setDelRow(r)}
                            className="p-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Hapus Tagihan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalRows > rows.length && (
          <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
            Menampilkan {rows.length} dari {totalRows} tagihan. Gunakan filter rombel/bulan/status untuk mempersempit hasil.
          </div>
        )}
      </div>

      {/* Modal Generator Tagihan Massal */}
      {genOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleGenerate}
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Generator Tagihan Massal (Anti-Duplikat)</h3>
                <p className="text-[11px] text-indigo-100">
                  Siswa yang sudah memiliki tagihan pada periode yang sama akan otomatis dilewati.
                </p>
              </div>
              <button type="button" onClick={() => setGenOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jenis Iuran *</label>
                  <select
                    required
                    value={genJenisId}
                    onChange={(e) => setGenJenisId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                  >
                    {jenisList
                      .filter((j) => j.aktif === 1)
                      .map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.nama} ({j.kategori} · {formatRupiah(j.nominal_default)})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Override Nominal (Opsional)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={genNominalOverride}
                    onChange={(e) => setGenNominalOverride(e.target.value)}
                    placeholder={`Default: ${formatRupiah(selectedGenJenis?.nominal_default || 0)}`}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>

              {selectedGenJenis?.kategori === 'BULANAN' ? (
                <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="font-bold text-slate-800">Pilih Bulan (TA {activeTahun}/{activeTahun + 1}) *</span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setGenMonths([7, 8, 9, 10, 11, 12])}
                        className="px-2 py-0.5 text-[10px] font-semibold rounded border border-indigo-200 bg-white text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                      >
                        Ganjil (Jul–Des)
                      </button>
                      <button
                        type="button"
                        onClick={() => setGenMonths([1, 2, 3, 4, 5, 6])}
                        className="px-2 py-0.5 text-[10px] font-semibold rounded border border-indigo-200 bg-white text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                      >
                        Genap (Jan–Jun)
                      </button>
                      <button
                        type="button"
                        onClick={() => setGenMonths([...BULAN_TA_ORDER])}
                        className="px-2 py-0.5 text-[10px] font-semibold rounded border border-indigo-200 bg-white text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                      >
                        1 Tahun Penuh
                      </button>
                      <button
                        type="button"
                        onClick={() => setGenMonths([])}
                        className="px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                    {BULAN_TA_ORDER.map((m) => {
                      const active = genMonths.includes(m);
                      const yr = m >= 7 ? activeTahun : activeTahun + 1;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleMonth(m)}
                          className={`px-2 py-1.5 rounded text-[11px] font-semibold border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#3B449B] text-white border-[#3B449B]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50'
                          }`}
                        >
                          {BULAN_INDONESIA[m - 1].slice(0, 3)} {yr}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border border-slate-200 rounded-md p-3 bg-slate-50/70">
                  {selectedGenJenis?.kategori === 'INSIDENTIL' && (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Label Periode / Kegiatan</label>
                      <input
                        type="text"
                        value={genPeriodeLabel}
                        onChange={(e) => setGenPeriodeLabel(e.target.value)}
                        placeholder={`mis. ${selectedGenJenis.nama} ${activeTahun}`}
                        className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tanggal Jatuh Tempo (Opsional)</label>
                    <input
                      type="date"
                      value={genJatuhTempo}
                      onChange={(e) => setGenJatuhTempo(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Target Rombel */}
              <div className="border border-slate-200 rounded-md p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-slate-800">Target Siswa / Rombel</span>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={genAllRombel}
                        onChange={() => setGenAllRombel(true)}
                      />
                      <span>Semua Siswa Aktif</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={!genAllRombel}
                        onChange={() => setGenAllRombel(false)}
                      />
                      <span>Pilih Rombel Tertentu</span>
                    </label>
                  </div>
                </div>
                {!genAllRombel && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pt-1">
                    {kelasList.map((k) => {
                      const checked = genKelasIds.includes(k.id);
                      return (
                        <label
                          key={k.id}
                          className={`flex items-center gap-2 px-2 py-1.5 rounded border cursor-pointer text-[11px] ${
                            checked ? 'bg-indigo-50 border-indigo-300 text-[#3B449B] font-semibold' : 'bg-white border-slate-200'
                          }`}
                        >
                          <input type="checkbox" checked={checked} onChange={() => toggleKelas(k.id)} />
                          <span className="truncate">
                            {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas} ({k.siswa_aktif_count ?? 0})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={genTerapkanKr}
                    onChange={(e) => setGenTerapkanKr(e.target.checked)}
                  />
                  <span>Terapkan Beasiswa & Keringanan Siswa secara otomatis</span>
                </label>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Catatan Tagihan (Opsional)</label>
                <input
                  type="text"
                  value={genCatatan}
                  onChange={(e) => setGenCatatan(e.target.value)}
                  placeholder="mis. Tagihan resmi TA 2026/2027"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setGenOpen(false)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || (!genAllRombel && genKelasIds.length === 0)}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Membuat Tagihan...' : 'Terbitkan Tagihan Sekarang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Tagihan Modal */}
      {editRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveEdit} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit Tagihan — {editRow.nomor_tagihan}</h3>
              <button type="button" onClick={() => setEditRow(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                <div className="font-bold text-slate-900">{editRow.siswa_nama}</div>
                <div className="text-slate-600">{editRow.nama_jenis_snapshot} · {editRow.periode_label}</div>
                <div className="text-[11px] text-[#15803D] mt-0.5">
                  Sudah terbayar: <strong className="font-mono">{formatRupiah(editRow.terbayar)}</strong>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nominal Awal (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editRow.nominal_awal}
                    onChange={(e) => setEditRow({ ...editRow, nominal_awal: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Potongan (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editRow.potongan}
                    onChange={(e) => setEditRow({ ...editRow, potongan: Number(e.target.value) })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Alasan / Keterangan Potongan</label>
                <input
                  type="text"
                  value={editRow.keterangan_potongan || ''}
                  onChange={(e) => setEditRow({ ...editRow, keterangan_potongan: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jatuh Tempo</label>
                <input
                  type="date"
                  value={(editRow.jatuh_tempo || '').slice(0, 10)}
                  onChange={(e) => setEditRow({ ...editRow, jatuh_tempo: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
              <div className="text-right text-xs font-semibold text-slate-700">
                Nominal Akhir:{' '}
                <span className="font-mono text-slate-900">
                  {formatRupiah(Math.max(0, Number(editRow.nominal_awal || 0) - Number(editRow.potongan || 0)))}
                </span>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditRow(null)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(delRow)}
        title="Hapus Tagihan Siswa?"
        message={`Hapus tagihan ${delRow?.nomor_tagihan || ''} (${delRow?.siswa_nama || ''} — ${delRow?.nama_jenis_snapshot || ''} ${delRow?.periode_label || ''})?`}
        confirmLabel="Ya, Hapus"
        busy={busy}
        onConfirm={handleDeleteTagihan}
        onCancel={() => setDelRow(null)}
      />
    </div>
  );
}
