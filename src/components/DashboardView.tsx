import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Edit3,
  FileCheck2,
  FileSpreadsheet,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, getApiTahun } from '../lib/api';
import { formatRupiah, formatTanggalID } from '../lib/format';
import { TahapArchivePanel, useTahapStatus } from '../lib/tahapLifecycle';
import type { AuthUser, GabunganDashboardData, JenjangInfo, MenuKey, PreFlightReport } from '../types';
import { CategoryDistributionChart, MonthlyFinanceChart } from './Charts';

interface Props {
  user?: AuthUser;
  refreshSignal: number;
  activeJenjang?: JenjangInfo;
  isYayasan?: boolean;
  onNavigate: (menu: MenuKey) => void;
  onSwitchJenjang?: (id: number) => void;
  onQuickPrintAll?: () => void;
}

export default function DashboardView({
  user,
  refreshSignal,
  activeJenjang,
  isYayasan = false,
  onNavigate,
  onSwitchJenjang,
  onQuickPrintAll,
}: Props) {
  const tahun = getApiTahun();
  const { status: tahapStatus, reload: reloadTahap } = useTahapStatus(`${refreshSignal}-${activeJenjang?.id}-${tahun}`);
  const [tahapMsg, setTahapMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [data, setData] = useState<any>(null);
  const [preflight, setPreflight] = useState<PreFlightReport | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<'BENDAHARA' | 'ADMIN'>(() =>
    user?.role === 'SEKRETARIS' ? 'ADMIN' : 'BENDAHARA'
  );
  const [gabungan, setGabungan] = useState<GabunganDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (user?.role === 'SEKRETARIS') setWorkspaceTab('ADMIN');
    else if (user?.role === 'BENDAHARA') setWorkspaceTab('BENDAHARA');
  }, [user?.role]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [res, pf, gab] = await Promise.all([
        apiFetch('/api/dashboard'),
        apiFetch<PreFlightReport>('/api/preflight').catch(() => null),
        isYayasan ? apiFetch<GabunganDashboardData>('/api/dashboard/gabungan').catch(() => null) : Promise.resolve(null),
      ]);
      setData(res);
      setPreflight(pf);
      setGabungan(gab);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat data dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal, activeJenjang?.id, isYayasan]);

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-300 rounded animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-300 rounded animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bs-card p-6 space-y-3 border-red-300">
        <div className="text-sm font-bold text-red-700">Gagal memuat data Dashboard</div>
        <p className="text-xs text-slate-600">{error}</p>
        <button
          type="button"
          onClick={load}
          className="px-4 py-2 bs-btn-primary text-xs font-semibold rounded"
        >
          Muat Ulang
        </button>
      </div>
    );
  }

  if (!data) return null;

  const profil = data.profil || {};
  const needsSetup = !profil.nama_kepala || !profil.nama_bendahara || data.totalPagu === 0;
  const kode = String(activeJenjang?.kode || '').toUpperCase();
  const isPkbm = kode === 'PKBM';
  const isSmk = kode === 'SMK';
  const isFormalMadrasah = kode === 'MTS' || kode === 'MA';

  const identitasRows: Array<{ label: string; value: string }> = [
    { label: 'Nama Kepala Lembaga', value: profil.nama_kepala || 'Belum diatur' },
    { label: 'Nama Bendahara', value: profil.nama_bendahara || 'Belum diatur' },
    { label: 'Tahun Anggaran', value: `${tahun}` },
    { label: 'Nama Lembaga', value: profil.nama_madrasah || activeJenjang?.nama || 'Lembaga Pendidikan' },
    { label: 'NPSN', value: profil.npsn || profil.nomor_identitas || '-' },
    { label: 'NSM / Kode Unit', value: `${profil.nsm || profil.nomor_identitas || '-'} (${activeJenjang?.kode || '-'})` },
    { label: 'Alamat Lembaga', value: profil.alamat || '-' },
    {
      label: 'Rekening & Bank',
      value: profil.nama_bank || profil.no_rekening
        ? `${profil.nama_bank || '-'} · ${profil.no_rekening || '-'}`
        : 'Belum diisi',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Toolbar Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-900">
            {profil.nama_madrasah || activeJenjang?.nama || 'Lembaga Pendidikan'}
          </span>
          <span aria-hidden="true">·</span>
          <span>Tahun Anggaran {tahun}</span>
          <span aria-hidden="true">·</span>
          <span>
            Backup terakhir:{' '}
            {data.lastBackup ? formatTanggalID(data.lastBackup.tanggal_backup) : 'Belum pernah backup'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {kode === 'ULA' || kode === 'WST' ? (
            <button
              type="button"
              onClick={() => onNavigate('rkb_nphd')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3B449B] bg-white border border-[#3B449B] rounded hover:bg-indigo-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              RKB Lampiran NPHD {tahun}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('arkas_2026')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3B449B] bg-white border border-[#3B449B] rounded hover:bg-indigo-50 whitespace-nowrap"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              ARKAS {tahun}
            </button>
          )}
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Segarkan Data
          </button>
        </div>
      </div>

      {needsSetup && (
        <div className="bg-amber-50 border border-amber-300 rounded p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-slate-900">
                Konfigurasi Awal Lembaga &amp; Anggaran Belum Lengkap
              </div>
              <p className="text-xs text-slate-700 mt-0.5">
                Lengkapi identitas pejabat/rekening di Data Madrasah &amp; Profil serta Pagu Anggaran BOS {tahun}.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!profil.nama_kepala && (
              <button
                type="button"
                onClick={() => onNavigate('profil')}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-amber-400 text-slate-900 rounded hover:bg-amber-100 whitespace-nowrap"
              >
                Lengkapi Data Identitas
              </button>
            )}
            {data.totalPagu === 0 && (
              <button
                type="button"
                onClick={() => onNavigate('anggaran')}
                className="px-3 py-1.5 text-xs font-semibold bs-btn-primary rounded whitespace-nowrap"
              >
                Atur Pagu BOS {tahun}
              </button>
            )}
          </div>
        </div>
      )}

      {tahapMsg && (
        <div
          className={`p-3 rounded-lg text-xs font-medium border ${
            tahapMsg.isError
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {tahapMsg.text}
        </div>
      )}

      {(tahapStatus?.tahap2Disbursed || tahapStatus?.onlyTahap2) && (
        <TahapArchivePanel
          status={tahapStatus}
          compact
          canClose={!user || ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'].includes(user.role)}
          canReopen={Boolean(user && ['SUPER_ADMIN_YAYASAN', 'ADMIN'].includes(user.role))}
          onUpdated={() => {
            reloadTahap();
            load();
          }}
          showMsg={(text, isError) => setTahapMsg({ text, isError })}
        />
      )}

      {/* 4 Signature Bootstrap Stat / Quick-Action Tiles (Red, Indigo, Green, Yellow) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('anggaran')}
          className="text-left bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded p-4 shadow-xs transition-colors"
        >
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(data.totalPagu)}
          </div>
          <div className="text-xs font-semibold mt-1 text-red-50">
            {isPkbm || isSmk ? `Pagu BOSP ARKAS ${tahun}` : `Total Pagu BOS ${tahun}`}
          </div>
          <div className="text-[11px] text-red-100 mt-1">
            Dana diterima{data.onlyTahap2 ? ' (Tahap II)' : ''}: {formatRupiah(data.totalDanaDiterima)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pengeluaran')}
          className="text-left bg-[#3B449B] hover:bg-[#2F3782] text-white rounded p-4 shadow-xs transition-colors"
        >
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(data.totalRealisasi)}
          </div>
          <div className="text-xs font-semibold mt-1 text-indigo-50">
            Total Realisasi{data.onlyTahap2 ? ' Tahap II' : ''} ({data.persentasePenyerapan.toFixed(1)}%)
          </div>
          <div className="text-[11px] text-indigo-100 mt-1">
            {data.jumlahTransaksi} transaksi{data.onlyTahap2 ? ' Tahap II' : ''} tercatat
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('bku')}
          className="text-left bg-[#15803D] hover:bg-[#166534] text-white rounded p-4 shadow-xs transition-colors"
        >
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(data.sisaSaldo)}
          </div>
          <div className="text-xs font-semibold mt-1 text-emerald-50">
            Sisa Saldo Kas &amp; Bank{data.onlyTahap2 ? ' (Tahap II)' : ''}
          </div>
          <div className="text-[11px] text-emerald-100 mt-1">
            Buka Buku Kas Umum (BKU){data.onlyTahap2 ? ' Tahap II' : ''}
          </div>
        </button>

        <button
          type="button"
          onClick={() => (onQuickPrintAll ? onQuickPrintAll() : onNavigate('cetak_spj'))}
          className="text-left bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 rounded p-4 shadow-xs transition-colors border border-amber-400"
        >
          <div className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <Printer className="w-5 h-5 shrink-0" />
            Cetak
          </div>
          <div className="text-xs font-bold mt-1 text-slate-900">
            Paket SPJ Lengkap F4
          </div>
          <div className="text-[11px] font-medium text-slate-800 mt-1">
            {data.belumLengkap > 0 || data.belumDisetujui > 0
              ? `${data.belumLengkap} bukti · ${data.belumDisetujui} persetujuan tertunda`
              : 'Dokumen siap cetak & unduh'}
          </div>
        </button>
      </div>

      {/* Role-Based Workspace (Pusat Tugas Peran) */}
      {preflight && (
        <div className="bs-card overflow-hidden">
          <div className="bs-card-header flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Pusat Tugas Peran — {activeJenjang?.nama_singkat || preflight.jenjangNama} ({preflight.tahapLabel})
              </h2>
              <p className="text-xs text-slate-500">
                Alur kerja berurutan sesuai peran untuk mempercepat pelaporan keuangan dan kesiapan administrasi unit.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded border border-slate-200">
              <button
                type="button"
                onClick={() => setWorkspaceTab('BENDAHARA')}
                className={`px-3 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 cursor-pointer ${
                  workspaceTab === 'BENDAHARA' ? 'bg-white text-[#3B449B] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Alur Bendahara (4 Tahap)
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceTab('ADMIN')}
                className={`px-3 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                  workspaceTab === 'ADMIN' ? 'bg-white text-[#3B449B] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Kesiapan Admin &amp; Akademik ({preflight.workspace.admin.completionPercent}%)
              </button>
            </div>
          </div>

          {workspaceTab === 'BENDAHARA' ? (
            <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Step 1: Rencana & Dana Masuk */}
              <div className="border border-slate-200 rounded bg-slate-50/70 p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#3B449B]">1. Rencana &amp; Dana Masuk</span>
                    <span className={`font-semibold ${preflight.workspace.bendahara.rencana.ready ? 'text-[#15803D]' : 'text-amber-700'}`}>
                      {preflight.workspace.bendahara.rencana.ready ? 'Siap' : 'Perlu Isi'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5 tabular-nums">
                    <div>Pagu: <span className="font-mono font-semibold text-slate-900">{formatRupiah(preflight.workspace.bendahara.rencana.paguTotal)}</span></div>
                    <div>Masuk: <span className="font-mono font-semibold text-slate-900">{formatRupiah(preflight.workspace.bendahara.rencana.danaDiterima)}</span></div>
                    <div className="text-[11px] text-slate-500">{preflight.workspace.bendahara.rencana.alokasiCount} pos alokasi anggaran</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onNavigate('anggaran')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Pagu
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate(preflight.isMadinNoArkas ? 'rkb_nphd' : 'arkas_2026')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    {preflight.isMadinNoArkas ? 'RKB NPHD' : 'ARKAS'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('pencairan')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Pencairan
                  </button>
                </div>
              </div>

              {/* Step 2: Belanja & Honor */}
              <div className="border border-slate-200 rounded bg-slate-50/70 p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#3B449B]">2. Belanja &amp; Honor</span>
                    <span className={`font-semibold ${preflight.workspace.bendahara.belanja.ready ? 'text-[#15803D]' : 'text-slate-500'}`}>
                      {preflight.workspace.bendahara.belanja.transaksiCount} Trx
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5 tabular-nums">
                    <div>Realisasi: <span className="font-mono font-semibold text-slate-900">{formatRupiah(preflight.workspace.bendahara.belanja.totalRealisasi)}</span></div>
                    <div className="text-[11px] text-slate-500">
                      {preflight.workspace.bendahara.belanja.honorCount} transaksi honorarium tercatat
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onNavigate('pengeluaran')}
                    className="px-2 py-1 text-[11px] font-semibold bg-[#3B449B] text-white rounded hover:bg-[#2F3782] whitespace-nowrap"
                  >
                    Belanja &amp; Honor Kolektif
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('mutasi_kas')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Mutasi Kas
                  </button>
                </div>
              </div>

              {/* Step 3: Antrean Kelengkapan SPJ */}
              <div className="border border-slate-200 rounded bg-slate-50/70 p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#3B449B]">3. Antrean Berkas SPJ</span>
                    <span className={`font-semibold tabular-nums ${preflight.workspace.bendahara.kelengkapan.ready ? 'text-[#15803D]' : 'text-amber-700'}`}>
                      {preflight.workspace.bendahara.kelengkapan.totalPendingCount === 0
                        ? 'Lengkap'
                        : `${preflight.workspace.bendahara.kelengkapan.totalPendingCount} Perlu Cek`}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700 space-y-0.5 tabular-nums">
                    <div>Bukti foto/nota kurang: <span className="font-mono font-semibold">{preflight.workspace.bendahara.kelengkapan.belumBukti}</span> · Kwt/Nota: <span className="font-mono font-semibold">{preflight.workspace.bendahara.kelengkapan.belumKwitansi + preflight.workspace.bendahara.kelengkapan.belumNota}</span></div>
                    <div>Pajak belum setor: <span className="font-mono font-semibold text-red-700">{preflight.workspace.bendahara.kelengkapan.pajakBelumSetorCount}</span> ({formatRupiah(preflight.workspace.bendahara.kelengkapan.pajakBelumSetorNominal)})</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onNavigate('dokumen')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Bukti
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('perpajakan')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Pajak
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('persetujuan')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Acc ({preflight.workspace.bendahara.kelengkapan.belumDisetujui})
                  </button>
                </div>
              </div>

              {/* Step 4: Tutup Buku & Cetak */}
              <div className="border border-slate-200 rounded bg-slate-50/70 p-4 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#3B449B]">4. Tutup Buku &amp; Cetak</span>
                    <span className={`font-semibold ${preflight.workspace.bendahara.tutupBuku.spjReady ? 'text-[#15803D]' : 'text-amber-700'}`}>
                      {preflight.workspace.bendahara.tutupBuku.spjReady ? 'Siap Cetak' : 'Draft'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700 space-y-0.5 tabular-nums">
                    <div>BA Pemeriksaan Kas: <span className="font-mono font-semibold">{preflight.workspace.bendahara.tutupBuku.baKasCount}</span> dokumen</div>
                    <div>Pre-Flight SPJ: <span className="font-mono font-semibold">{preflight.summary.spjPassCount}/{preflight.summary.spjTotalCount}</span> lulus</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => onNavigate('berita_acara_kas')}
                    className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    BA Kas
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('cetak_spj')}
                    className="px-2 py-1 text-[11px] font-semibold bg-[#15803D] text-white rounded hover:bg-[#166534] whitespace-nowrap"
                  >
                    Cetak SPJ F4
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700">
                  Kesiapan Administrasi &amp; Akademik Unit:{' '}
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {preflight.workspace.admin.completedCount}/{preflight.workspace.admin.totalSteps} langkah ({preflight.workspace.admin.completionPercent}%)
                  </span>
                </div>
                <div className="w-full sm:w-64 h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#15803D] transition-all"
                    style={{ width: `${preflight.workspace.admin.completionPercent}%` }}
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded divide-y divide-slate-200">
                {preflight.workspace.admin.steps.map((step, idx) => (
                  <div key={step.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-white hover:bg-slate-50">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {step.done ? (
                        <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900">
                          {idx + 1}. {step.title}
                        </div>
                        <div className="text-[11px] text-slate-500">{step.subtitle}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className={`text-xs font-mono tabular-nums font-semibold ${step.done ? 'text-[#15803D]' : 'text-amber-700'}`}>
                        {step.progressText}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate(step.actionMenu)}
                        className="px-2.5 py-1 text-[11px] font-semibold border border-[#3B449B] text-[#3B449B] bg-white hover:bg-indigo-50 rounded whitespace-nowrap shrink-0"
                      >
                        {step.actionLabel}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Reference-style Bootstrap Panel: DATA IDENTITAS */}
      <div className="bs-card overflow-hidden">
        <div className="bs-card-header-center flex items-center justify-between">
          <span className="w-24 hidden sm:inline-block" aria-hidden="true" />
          <span className="text-sm font-bold tracking-wider text-slate-900">DATA IDENTITAS LEMBAGA</span>
          <button
            type="button"
            onClick={() => onNavigate('profil')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#3B449B] bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 normal-case tracking-normal"
          >
            <Edit3 className="w-3 h-3" />
            Ubah Profil
          </button>
        </div>

        <div className="p-5 sm:p-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8">
              <table className="w-full text-sm">
                <tbody>
                  {identitasRows.map((row) => (
                    <tr key={row.label} className="border-b border-slate-100 last:border-b-0">
                      <td className="py-2 pr-3 font-medium text-slate-700 w-44 sm:w-52 align-top">
                        {row.label}
                      </td>
                      <td className="py-2 px-2 text-slate-500 w-4 align-top">:</td>
                      <td className="py-2 pl-2 font-semibold text-slate-900 align-top">
                        {row.value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Operational Counters Summary inside Bootstrap sub-panel */}
            <div className="lg:col-span-4 border border-slate-200 rounded bg-slate-50 p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wide text-[#3B449B] border-b border-slate-200 pb-2">
                Ringkasan Operasional{data.onlyTahap2 ? ' (Tahap II)' : ''}
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => onNavigate('pengeluaran')}
                  className="text-left bg-white border border-slate-200 hover:border-[#3B449B] rounded p-2.5 transition-colors"
                >
                  <div className="text-slate-500">Transaksi</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900">{data.jumlahTransaksi}</div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('kwitansi')}
                  className="text-left bg-white border border-slate-200 hover:border-[#3B449B] rounded p-2.5 transition-colors"
                >
                  <div className="text-slate-500">Kwitansi</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900">{data.jumlahKwitansi}</div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('nota')}
                  className="text-left bg-white border border-slate-200 hover:border-[#3B449B] rounded p-2.5 transition-colors"
                >
                  <div className="text-slate-500">Nota</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900">{data.jumlahNota}</div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('dokumen')}
                  className="text-left bg-white border border-slate-200 hover:border-amber-500 rounded p-2.5 transition-colors"
                >
                  <div className="text-slate-500">Belum Bukti</div>
                  <div
                    className={`text-lg font-bold font-mono tabular-nums ${
                      data.belumLengkap > 0 ? 'text-amber-700' : 'text-[#15803D]'
                    }`}
                  >
                    {data.belumLengkap}
                  </div>
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('persetujuan')}
                className="w-full flex items-center justify-between px-3 py-2 bg-white border border-slate-200 hover:border-[#3B449B] rounded text-xs font-semibold text-slate-800"
              >
                <span>Menunggu Persetujuan</span>
                <span className={`font-mono tabular-nums ${data.belumDisetujui > 0 ? 'text-amber-700' : 'text-[#15803D]'}`}>
                  {data.belumDisetujui} trx
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Chart.js Financial & Category Breakdown Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bs-card overflow-hidden">
          <div className="bs-card-header flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Grafik Keuangan Bulanan Tahun {tahun}{data.onlyTahap2 ? ' (Khusus Tahap II)' : ''}
              </h2>
              <p className="text-xs text-slate-500">
                {data.onlyTahap2
                  ? 'Perbandingan penerimaan dan pengeluaran khusus periode Tahap II (Jul–Des)'
                  : 'Perbandingan penerimaan dan pengeluaran per bulan (Chart.js)'}
              </p>
            </div>
          </div>
          <div className="p-5">
            <MonthlyFinanceChart rows={data.realisasiPerBulan || []} />
          </div>
        </div>

        <div className="lg:col-span-5 bs-card overflow-hidden flex flex-col justify-between">
          <div>
            <div className="bs-card-header flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Realisasi per Kategori Belanja</h2>
                <p className="text-xs text-slate-500">
                  {isPkbm
                    ? `Komponen Juknis BOSP Kesetaraan ${tahun}`
                    : isSmk
                      ? `Komponen Juknis BOSP SMK ${tahun}`
                      : isFormalMadrasah
                        ? `Komponen Juknis BOS Madrasah ${tahun}`
                        : `Komponen Juknis BPPDGS / BOS ${tahun}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('cetak_spj')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3B449B] hover:underline whitespace-nowrap"
              >
                Paket SPJ <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <CategoryDistributionChart rows={data.realisasiPerKategori || []} />

              <div className="space-y-2 max-h-36 overflow-y-auto pr-1 pt-2 border-t border-slate-200">
                {(data.realisasiPerKategori || []).map((k: any) => {
                  const pct = k.anggaran > 0 ? Math.min(100, (k.realisasi / k.anggaran) * 100) : 0;
                  return (
                    <div key={k.kode_kategori} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 truncate max-w-[210px]">
                          {k.kode_kategori} {k.nama_kategori}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 font-semibold">
                          {formatRupiah(k.realisasi)}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${k.realisasi > k.anggaran && k.anggaran > 0 ? 'bg-[#DC2626]' : 'bg-[#3B449B]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-600 flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-[#15803D]" />
              Siap cetak paket SPJ &amp; lampiran
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (onQuickPrintAll ? onQuickPrintAll() : onNavigate('cetak_spj'))}
                className="inline-flex items-center gap-1 px-3 py-1.5 bs-btn-primary text-xs font-semibold rounded whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Lengkap
              </button>
              <button
                type="button"
                onClick={() => onNavigate('cetak_spj')}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold rounded whitespace-nowrap"
              >
                Pilih Lampiran
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Ringkasan Gabungan Semua Jenjang Pendidikan */}
      {gabungan && gabungan.jenjangs.length > 0 && (
        <div className="bs-card overflow-hidden">
          <div className="bs-card-header flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Ringkasan Gabungan {gabungan.jenjangs.length} Jenjang Pendidikan (TA {tahun})
              </h2>
              <p className="text-xs text-slate-500">
                Konsolidasi anggaran, realisasi, saldo kas/bank, pendidik/tutor, santri/warga belajar, dan status SPJ antar lembaga.
              </p>
            </div>
            <div className="text-xs text-slate-500">
              Klik <span className="font-semibold text-[#3B449B]">Buka Jenjang</span> untuk berpindah pembukuan.
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="bs-table text-xs">
              <thead>
                <tr>
                  <th className="text-left">Jenjang &amp; Lembaga</th>
                  <th className="text-center">Peserta / Pendidik</th>
                  <th className="text-right">Pagu BOS / BOSP</th>
                  <th className="text-right">Dana Diterima</th>
                  <th className="text-right">Realisasi</th>
                  <th className="text-right">Sisa Saldo (Kas + Bank)</th>
                  <th className="text-center">Status SPJ</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {gabungan.jenjangs.map((item) => {
                  const isCurrent = item.jenjang.id === (activeJenjang?.id || 1);
                  return (
                    <tr key={item.jenjang.id} className={isCurrent ? 'bg-indigo-50/60!' : ''}>
                      <td>
                        <div className="font-semibold text-slate-900">
                          {item.jenjang.nama_singkat}{' '}
                          <span className="font-mono text-[11px] text-[#3B449B]">({item.jenjang.kode})</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {item.nama_madrasah}
                          {item.onlyTahap2 ? ' · Mode Tahap II' : ''}
                        </div>
                      </td>
                      <td className="text-center font-mono text-slate-700">
                        {item.jumlahSantri} peserta · {item.jumlahUstadz} pendidik
                      </td>
                      <td className="text-right font-mono tabular-nums font-medium text-slate-800">
                        {formatRupiah(item.totalPagu)}
                      </td>
                      <td className="text-right font-mono tabular-nums font-medium text-[#15803D]">
                        {formatRupiah(item.totalDanaDiterima)}
                      </td>
                      <td className="text-right font-mono tabular-nums font-medium text-slate-900">
                        <div>{formatRupiah(item.totalRealisasi)}</div>
                        <div className="text-[10px] text-slate-500">{item.persentasePenyerapan.toFixed(1)}% ({item.jumlahTransaksi} trx)</div>
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        <div className="font-semibold text-[#3B449B]">{formatRupiah(item.sisaSaldo)}</div>
                        <div className="text-[10px] text-slate-500">
                          Kas {formatRupiah(item.saldoKas)} · Bank {formatRupiah(item.saldoBank)}
                        </div>
                      </td>
                      <td className="text-center">
                        {item.spjLengkap ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Siap
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                            <AlertTriangle className="w-3.5 h-3.5" /> Proses
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        {isCurrent ? (
                          <span className="inline-block px-2.5 py-1 text-[11px] font-semibold bg-[#3B449B] text-white rounded">
                            Aktif
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSwitchJenjang?.(item.jenjang.id)}
                            className="px-2.5 py-1 text-[11px] font-semibold border border-[#3B449B] text-[#3B449B] hover:bg-indigo-50 rounded whitespace-nowrap"
                          >
                            Buka Jenjang
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-2.5">
                    <div>Total Gabungan {gabungan.jenjangs.length} Jenjang</div>
                    <div className="text-[10px] font-normal text-slate-500">Angka peserta &amp; pendidik telah dideduplikasi lintas unit</div>
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono">
                    <div>{gabungan.totalGabungan.jumlahSantri} unik · {gabungan.totalGabungan.jumlahUstadz} unik</div>
                    {(gabungan.totalGabungan.jumlahPenempatanSantri !== undefined || gabungan.totalGabungan.jumlahPenempatanUstadz !== undefined) &&
                      (gabungan.totalGabungan.jumlahPenempatanSantri !== gabungan.totalGabungan.jumlahSantri ||
                        gabungan.totalGabungan.jumlahPenempatanUstadz !== gabungan.totalGabungan.jumlahUstadz) && (
                        <div className="text-[10px] font-normal text-slate-500">
                          Penempatan unit: {gabungan.totalGabungan.jumlahPenempatanSantri ?? gabungan.totalGabungan.jumlahSantri} ·{' '}
                          {gabungan.totalGabungan.jumlahPenempatanUstadz ?? gabungan.totalGabungan.jumlahUstadz}
                        </div>
                      )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {formatRupiah(gabungan.totalGabungan.totalPagu)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D]">
                    {formatRupiah(gabungan.totalGabungan.totalDanaDiterima)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {formatRupiah(gabungan.totalGabungan.totalRealisasi)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#3B449B]">
                    {formatRupiah(gabungan.totalGabungan.sisaSaldo)}
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono text-[11px] text-slate-600">
                    {gabungan.totalGabungan.jumlahTransaksi} trx
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
