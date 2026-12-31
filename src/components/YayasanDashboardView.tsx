import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Landmark,
  RefreshCw,
  Users,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun } from '../lib/api';
import { formatRupiah } from '../lib/format';
import type { MenuKey, TahunAjaranRow, YayasanDashboardData } from '../types';
import { YayasanComparisonChart, YayasanSpjProgressChart } from './Charts';

interface Props {
  refreshSignal: number;
  tahunList: TahunAjaranRow[];
  activeTahun: number;
  onSelectTahun: (tahun: number) => void;
  onOpenLembaga: (jenjangId: number, targetMenu?: MenuKey) => void;
  onNavigate: (menu: MenuKey) => void;
}

type JenisLaporan = 'RINGKASAN' | 'REALISASI' | 'PROGRES_SPJ' | 'PAJAK';
type PeriodeLaporan = 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2' | 'TRIWULAN' | 'BULAN';

const BULAN_OPTIONS = [
  { val: '1', label: 'Januari' },
  { val: '2', label: 'Februari' },
  { val: '3', label: 'Maret' },
  { val: '4', label: 'April' },
  { val: '5', label: 'Mei' },
  { val: '6', label: 'Juni' },
  { val: '7', label: 'Juli' },
  { val: '8', label: 'Agustus' },
  { val: '9', label: 'September' },
  { val: '10', label: 'Oktober' },
  { val: '11', label: 'November' },
  { val: '12', label: 'Desember' },
];

export default function YayasanDashboardView({
  refreshSignal,
  tahunList,
  activeTahun,
  onSelectTahun,
  onOpenLembaga,
  onNavigate,
}: Props) {
  const tahun = activeTahun || getApiTahun();
  const [filterJenjangId, setFilterJenjangId] = useState<string>('');
  const [jenisLaporan, setJenisLaporan] = useState<JenisLaporan>('RINGKASAN');
  const [periode, setPeriode] = useState<PeriodeLaporan>('TAHUNAN');
  const [nilai, setNilai] = useState<string>('TW1');
  const [data, setData] = useState<YayasanDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const [error, setError] = useState('');

  const buildQueryString = () => {
    const params = new URLSearchParams();
    params.set('tahun', String(tahun));
    if (filterJenjangId) params.set('jenjangId', filterJenjangId);
    params.set('jenisLaporan', jenisLaporan);
    params.set('periode', periode);
    if (periode !== 'TAHUNAN' && periode !== 'TAHAP_1' && periode !== 'TAHAP_2') {
      params.set('nilai', nilai);
    }
    return params.toString();
  };

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<YayasanDashboardData>(`/api/yayasan/dashboard?${buildQueryString()}`);
      setData(res);
    } catch (e: any) {
      setError(e.message || 'Gagal memuat Dashboard Yayasan.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal, tahun, filterJenjangId, jenisLaporan, periode, nilai]);

  const handlePeriodeChange = (nextPeriode: PeriodeLaporan) => {
    setPeriode(nextPeriode);
    if (nextPeriode === 'TRIWULAN') setNilai('TW1');
    else if (nextPeriode === 'BULAN') setNilai('1');
    else setNilai('');
  };

  const handleExport = async (kind: 'excel' | 'pdf') => {
    setExporting(kind);
    setError('');
    try {
      const qs = buildQueryString();
      const suffix = periode === 'TAHAP_1' ? '_TAHAP_1' : periode === 'TAHAP_2' ? '_TAHAP_2' : '';
      if (kind === 'excel') {
        await downloadAuthFile(`/api/yayasan/export-excel?${qs}`, `Rekap_Yayasan_BOS_${tahun}${suffix}.xlsx`);
      } else {
        await downloadAuthFile(`/api/yayasan/export-pdf?${qs}`, `Rekap_Yayasan_BOS_${tahun}${suffix}.pdf`);
      }
    } catch (e: any) {
      setError(e.message || 'Gagal mengekspor laporan gabungan yayasan.');
    } finally {
      setExporting(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-300 rounded animate-pulse" />
          ))}
        </div>
        <div className="h-80 bg-white border border-slate-300 rounded animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bs-card p-6 space-y-3 border-red-300">
        <div className="text-sm font-bold text-red-700">Gagal memuat Dashboard Yayasan</div>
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

  const { kpi, lembagaList, filteredLembaga, totals } = data;

  return (
    <div className="space-y-5">
      {/* Header & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
          <span className="font-bold text-slate-900">Konsolidasi {lembagaList.length} Unit Lembaga</span>
          <span aria-hidden="true">·</span>
          <span>Tahun Anggaran {tahun}</span>
          <span aria-hidden="true">·</span>
          <span>{lembagaList.map((l) => l.lembaga).join(' · ')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('yayasan_profil')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#3B449B] hover:bg-[#2F3782] rounded whitespace-nowrap"
          >
            <Landmark className="w-3.5 h-3.5" />
            Data &amp; Dokumen Yayasan
          </button>
          <button
            type="button"
            onClick={() => onNavigate('orang_induk')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3B449B] bg-white border border-[#3B449B] rounded hover:bg-indigo-50 whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5" />
            Data Induk Orang ({kpi.orangIndukCount ?? 0})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pengaturan')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5 text-[#3B449B]" />
            Kelola Akun &amp; Profil Unit
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExport('excel')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded whitespace-nowrap disabled:opacity-60"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exporting === 'excel' ? 'Menyiapkan Excel...' : 'Ekspor Excel'}
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExport('pdf')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bs-btn-primary rounded whitespace-nowrap disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" />
            {exporting === 'pdf' ? 'Menyiapkan PDF...' : 'Cetak / PDF Rekap'}
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-300 text-red-800 text-xs rounded px-4 py-3">
          {error}
        </div>
      )}

      {/* 4 Signature Bootstrap Consolidated Stat Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#DC2626] text-white rounded p-4 shadow-xs">
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(kpi.totalAnggaran)}
          </div>
          <div className="text-xs font-semibold mt-1 text-red-50">
            Total Anggaran Yayasan
          </div>
          <div className="text-[11px] text-red-100 mt-1">
            Pagu terdaftar pada {filteredLembaga.length} unit lembaga
          </div>
        </div>

        <div className="bg-[#3B449B] text-white rounded p-4 shadow-xs">
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(kpi.totalRealisasi)}
          </div>
          <div className="text-xs font-semibold mt-1 text-indigo-50">
            Realisasi Belanja ({kpi.persentasePenyerapan.toFixed(1)}%)
          </div>
          <div className="text-[11px] text-indigo-100 mt-1">
            {kpi.jumlahTransaksi} transaksi aktif periode terpilih
          </div>
        </div>

        <div className="bg-[#15803D] text-white rounded p-4 shadow-xs">
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight truncate">
            {formatRupiah(kpi.totalSisaKasBank)}
          </div>
          <div className="text-xs font-semibold mt-1 text-emerald-50">
            Sisa Kas &amp; Bank Gabungan
          </div>
          <div className="text-[11px] text-emerald-100 mt-1">
            Dana diterima: {formatRupiah(kpi.totalDanaDiterima)}
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleExport('pdf')}
          className="text-left bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 rounded p-4 shadow-xs border border-amber-400 transition-colors"
        >
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight">
            {kpi.spjLembagaSelesaiCount} / {filteredLembaga.length} Unit
          </div>
          <div className="text-xs font-bold mt-1 text-slate-900">
            Kesiapan Paket SPJ Lembaga
          </div>
          <div className="text-[11px] font-medium text-slate-800 mt-1">
            {kpi.spjSelesaiCount} trx selesai · {kpi.spjBelumSelesaiCount} trx tertunda
          </div>
        </button>
      </div>

      {/* Bootstrap Filter Card */}
      <div className="bs-card p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#3B449B]">
            <Filter className="w-3.5 h-3.5" />
            Filter Rekapitulasi
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tahun Anggaran</label>
              <select
                value={tahun}
                onChange={(e) => onSelectTahun(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
              >
                {tahunList.map((t) => (
                  <option key={t.id} value={t.tahun}>
                    TA {t.tahun_ajaran} ({t.tahun})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Lembaga</label>
              <select
                value={filterJenjangId}
                onChange={(e) => setFilterJenjangId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
              >
                <option value="">Semua {lembagaList.length} Unit Lembaga</option>
                {lembagaList.map((l) => (
                  <option key={l.jenjang_id} value={String(l.jenjang_id)}>
                    {l.lembaga} ({l.kode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jenis Laporan</label>
              <select
                value={jenisLaporan}
                onChange={(e) => setJenisLaporan(e.target.value as JenisLaporan)}
                className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
              >
                <option value="RINGKASAN">Ringkasan Anggaran &amp; Realisasi</option>
                <option value="REALISASI">Realisasi &amp; Saldo Kas/Bank</option>
                <option value="PROGRES_SPJ">Progres Penyusunan SPJ</option>
                <option value="PAJAK">Kewajiban &amp; Setoran Pajak</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Periode Laporan</label>
              <select
                value={periode}
                onChange={(e) => handlePeriodeChange(e.target.value as PeriodeLaporan)}
                className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
              >
                <option value="TAHAP_1">Tahap I (Januari – Juni)</option>
                <option value="TAHAP_2">Tahap II (Juli – Desember)</option>
                <option value="TAHUNAN">Tahunan (Januari – Desember)</option>
                <option value="TRIWULAN">Per Triwulan (TW1–TW4)</option>
                <option value="BULAN">Per Bulan</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Rincian Periode</label>
              {periode === 'TAHUNAN' ? (
                <div className="px-2.5 py-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-300 rounded">
                  Januari – Desember {tahun}
                </div>
              ) : periode === 'TAHAP_1' ? (
                <div className="px-2.5 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded">
                  Tahap I: Januari – Juni {tahun}
                </div>
              ) : periode === 'TAHAP_2' ? (
                <div className="px-2.5 py-1.5 text-xs font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded">
                  Tahap II: Juli – Desember {tahun}
                </div>
              ) : periode === 'TRIWULAN' ? (
                <select
                  value={nilai}
                  onChange={(e) => setNilai(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
                >
                  <option value="TW1">Triwulan 1 (Jan–Mar)</option>
                  <option value="TW2">Triwulan 2 (Apr–Jun)</option>
                  <option value="TW3">Triwulan 3 (Jul–Sep)</option>
                  <option value="TW4">Triwulan 4 (Okt–Des)</option>
                </select>
              ) : (
                <select
                  value={nilai}
                  onChange={(e) => setNilai(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
                >
                  {BULAN_OPTIONS.map((b) => (
                    <option key={b.val} value={b.val}>
                      {b.label} {tahun}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Data Induk Orang Terpusat Strip */}
      <div className="bs-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6 text-xs">
          <div>
            <div className="font-bold text-slate-900">Identitas Orang Terpusat Yayasan</div>
            <div className="text-[11px] text-slate-500">
              Deduplikasi otomatis santri, siswa, ustadz, guru, dan pegawai lintas {lembagaList.length} unit
            </div>
          </div>
          <div className="flex items-center gap-5 font-mono tabular-nums">
            <div>
              <span className="text-slate-500 font-sans text-[11px] mr-1.5">Orang Unik:</span>
              <span className="font-bold text-slate-900">{kpi.orangIndukCount ?? 0}</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans text-[11px] mr-1.5">Penempatan Unit:</span>
              <span className="font-bold text-slate-900">{kpi.peranUnitCount ?? 0}</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans text-[11px] mr-1.5">Lintas Unit:</span>
              <span className="font-bold text-[#3B449B]">{kpi.orangMultiUnitCount ?? 0}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('orang_induk')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3B449B] border border-[#3B449B] rounded hover:bg-indigo-50 whitespace-nowrap"
        >
          Kelola Data Induk Orang <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Chart.js Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bs-card overflow-hidden">
          <div className="bs-card-header">
            <h2 className="text-sm font-bold text-slate-900">
              Perbandingan Keuangan per Lembaga (Chart.js)
            </h2>
            <p className="text-xs text-slate-500">
              Pagu anggaran, dana diterima, dan realisasi belanja Tahun {tahun}
            </p>
          </div>
          <div className="p-5">
            <YayasanComparisonChart rows={filteredLembaga} />
          </div>
        </div>

        <div className="lg:col-span-5 bs-card overflow-hidden flex flex-col justify-between">
          <div>
            <div className="bs-card-header">
              <h2 className="text-sm font-bold text-slate-900">Progres Penyusunan SPJ per Lembaga</h2>
              <p className="text-xs text-slate-500">
                Kelengkapan bukti transaksi, persetujuan kepala, dan kesiapan dokumen SPJ
              </p>
            </div>
            <div className="p-5">
              <YayasanSpjProgressChart rows={filteredLembaga} />
            </div>
          </div>

          <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500">
            Perubahan transaksi dilakukan di ruang kerja masing-masing lembaga.
          </div>
        </div>
      </div>

      {/* Main Consolidation Table (Bootstrap Bordered & Striped) */}
      <div className="bs-card overflow-hidden">
        <div className="bs-card-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Tabel Rekapitulasi Lembaga Pendidikan (TA {tahun})
            </h2>
            <p className="text-xs text-slate-500">
              Rekapitulasi otomatis anggaran, realisasi, sisa dana, persentase penyerapan, dan status SPJ seluruh lembaga.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B449B] hover:underline"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh Rekapitulasi (.xlsx)
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="bs-table text-xs">
            <thead>
              <tr>
                <th className="text-left">Lembaga</th>
                <th className="text-right">Anggaran</th>
                {jenisLaporan === 'REALISASI' && <th className="text-right">Dana Diterima</th>}
                <th className="text-right">Realisasi</th>
                <th className="text-right">Sisa Dana</th>
                <th className="text-right">Persentase</th>
                {jenisLaporan === 'PAJAK' ? (
                  <>
                    <th className="text-right">Total Pajak</th>
                    <th className="text-right">Sudah Disetor</th>
                  </>
                ) : (
                  <th className="text-center">Progres SPJ</th>
                )}
                <th className="text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filteredLembaga.map((row) => (
                <tr key={row.jenjang_id}>
                  <td>
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                      <Building2 className="w-3.5 h-3.5 text-[#3B449B] shrink-0" />
                      <span>{row.lembaga}</span>
                      <span className="font-mono text-[11px] text-slate-500">{row.kode}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {row.nama_lengkap} · Kepala: {row.kepala}
                    </div>
                  </td>
                  <td className="text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatRupiah(row.anggaran)}
                  </td>
                  {jenisLaporan === 'REALISASI' && (
                    <td className="text-right font-mono tabular-nums text-[#15803D]">
                      {formatRupiah(row.danaDiterima)}
                    </td>
                  )}
                  <td className="text-right font-mono tabular-nums font-medium text-slate-900">
                    {formatRupiah(row.realisasi)}
                  </td>
                  <td
                    className={`text-right font-mono tabular-nums font-semibold ${
                      row.sisaDana < 0 ? 'text-red-700' : 'text-[#3B449B]'
                    }`}
                  >
                    {formatRupiah(row.sisaDana)}
                  </td>
                  <td className="text-right font-mono tabular-nums font-semibold text-slate-800">
                    {row.persentase.toFixed(1)}%
                  </td>
                  {jenisLaporan === 'PAJAK' ? (
                    <>
                      <td className="text-right font-mono tabular-nums text-slate-800">
                        {formatRupiah(row.totalPajak)}
                      </td>
                      <td className="text-right font-mono tabular-nums text-[#15803D]">
                        {formatRupiah(row.pajakDisetor)}
                      </td>
                    </>
                  ) : (
                    <td className="text-center">
                      <div className="inline-flex items-center gap-1 font-medium">
                        {row.spjUnitSelesai ? (
                          <span className="inline-flex items-center gap-1 text-[#15803D]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Siap ({row.progresSpjPersen.toFixed(0)}%)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Clock className="w-3.5 h-3.5" /> {row.spjSelesaiTrx}/{row.jumlahTransaksi} trx
                          </span>
                        )}
                      </div>
                    </td>
                  )}
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenLembaga(row.jenjang_id, 'dashboard')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#3B449B] text-[#3B449B] hover:bg-indigo-50 rounded whitespace-nowrap"
                      >
                        Buka Lembaga <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenLembaga(row.jenjang_id, 'laporan_spj')}
                        className="px-2 py-1 text-[11px] font-medium border border-slate-300 text-slate-700 hover:bg-slate-100 rounded whitespace-nowrap"
                      >
                        SPJ
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr>
                <td className="px-3 py-3">TOTAL ({filteredLembaga.length} Lembaga)</td>
                <td className="px-3 py-3 text-right font-mono tabular-nums">{formatRupiah(totals.anggaran)}</td>
                {jenisLaporan === 'REALISASI' && (
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-[#15803D]">
                    {formatRupiah(totals.danaDiterima)}
                  </td>
                )}
                <td className="px-3 py-3 text-right font-mono tabular-nums">{formatRupiah(totals.realisasi)}</td>
                <td className="px-3 py-3 text-right font-mono tabular-nums text-[#3B449B]">
                  {formatRupiah(totals.sisaDana)}
                </td>
                <td className="px-3 py-3 text-right font-mono tabular-nums">{totals.persentase.toFixed(1)}%</td>
                {jenisLaporan === 'PAJAK' ? (
                  <>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{formatRupiah(totals.totalPajak)}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#15803D]">
                      {formatRupiah(totals.pajakDisetor)}
                    </td>
                  </>
                ) : (
                  <td className="px-3 py-3 text-center font-mono text-[11px] text-slate-700">
                    {totals.spjSelesaiTrx} selesai · {totals.spjBelumTrx} belum
                  </td>
                )}
                <td className="px-3 py-3 text-right font-mono text-[11px] text-slate-500">
                  {totals.jumlahTransaksi} trx
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
