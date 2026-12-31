import React, { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, FileCheck2, Printer, FileEdit, Trash2 } from 'lucide-react';
import { apiFetch, apiFetchBlob, downloadAuthFile, getApiJenjangId, getApiTahun, withJenjang } from '../lib/api';
import { BULAN_INDONESIA, formatRupiah } from '../lib/format';
import { getTahapFileSuffix, getTahapLabel, REPORT_TAHAP_OPTIONS, type ReportTahap } from '../lib/reportStage';
import { TahapArchivePanel, TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { AuthUser, JenjangInfo, MenuKey, SpjDraftSection } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import { ProtectedPdfFrame } from './ProtectedMedia';
import PreFlightCheckPanel from './PreFlightCheckPanel';
import ResetSpjModal from './ResetSpjModal';

export function LaporanSpjView({
  user,
  activeJenjang,
  jenjangList,
  onChanged,
}: {
  user?: AuthUser;
  activeJenjang?: JenjangInfo;
  jenjangList?: JenjangInfo[];
  onChanged?: () => void;
}) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  void terms;
  const { status: tahapStatus, onlyTahap2, reload: reloadTahap } = useTahapStatus();
  const [periode, setPeriode] = useState<'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2' | 'TRIWULAN' | 'BULAN'>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [nilai, setNilai] = useState('TW1');
  const [data, setData] = useState<any>(null);
  const [tahapNotice, setTahapNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setPeriode('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  const activeTahap: ReportTahap =
    periode === 'TAHAP_1'
      ? 'TAHAP_1'
      : periode === 'TAHAP_2'
        ? 'TAHAP_2'
        : periode === 'TRIWULAN' && ['TW1', 'TW2'].includes(nilai)
          ? 'TAHAP_1'
          : periode === 'TRIWULAN' && ['TW3', 'TW4'].includes(nilai)
            ? 'TAHAP_2'
            : periode === 'BULAN' && /^\d+$/.test(nilai)
              ? Number(nilai) <= 6
                ? 'TAHAP_1'
                : 'TAHAP_2'
              : 'TAHUNAN';
  const activeSuffix = getTahapFileSuffix(activeTahap);

  const loadRingkasan = () => {
    let val = nilai;
    if (periode === 'TRIWULAN' && !val.startsWith('TW')) val = 'TW1';
    if (periode === 'BULAN' && !/^\d+$/.test(val)) val = '1';
    const qs = new URLSearchParams({ periode, nilai: val, tahap: activeTahap });
    apiFetch(`/api/laporan/ringkasan?${qs.toString()}`).then(setData);
  };

  useEffect(() => {
    loadRingkasan();
  }, [periode, nilai, activeTahap]);

  const totalAnggaran = (data?.rekapKategori || []).reduce((s: number, r: any) => s + Number(r.anggaran || 0), 0);
  const totalRealisasi = (data?.rekapKategori || []).reduce((s: number, r: any) => s + Number(r.realisasi || 0), 0);
  const totalPencairan = (data?.pencairans || []).reduce((s: number, p: any) => s + Number(p.jumlah || 0), 0);
  const saldoAwalTahap = Number(data?.saldoAwalTahap || 0);
  const saldoAkhirDana = saldoAwalTahap + totalPencairan - totalRealisasi;
  const canCloseTahap = !user || ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'].includes(user.role);
  const canReopenTahap = Boolean(user && ['SUPER_ADMIN_YAYASAN', 'ADMIN'].includes(user.role));
  const isSuperAdminYayasan = Boolean(user && user.role === 'SUPER_ADMIN_YAYASAN');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Laporan Pertanggungjawaban (SPJ)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Laporan penerimaan, penggunaan, realisasi anggaran per kategori, per tahap pencairan, dan saldo akhir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periode}
            onChange={(e) => {
              const p = e.target.value as any;
              setPeriode(p);
              if (p === 'TRIWULAN') setNilai('TW1');
              else if (p === 'BULAN') setNilai('1');
            }}
            className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-semibold"
          >
            <option value="TAHAP_1">Tahap I (Januari - Juni {tahun})</option>
            <option value="TAHAP_2">Tahap II (Juli - Desember {tahun})</option>
            <option value="TAHUNAN">Tahunan (Januari - Desember {tahun})</option>
            <option value="TRIWULAN">Per Triwulan</option>
            <option value="BULAN">Per Bulan</option>
          </select>

          {periode === 'TRIWULAN' && (
            <select value={nilai} onChange={(e) => setNilai(e.target.value)} className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg">
              <option value="TW1">Triwulan I (Jan - Mar)</option>
              <option value="TW2">Triwulan II (Apr - Jun)</option>
              <option value="TW3">Triwulan III (Jul - Sep)</option>
              <option value="TW4">Triwulan IV (Okt - Des)</option>
            </select>
          )}
          {periode === 'BULAN' && (
            <select value={nilai} onChange={(e) => setNilai(e.target.value)} className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg">
              {BULAN_INDONESIA.map((b, i) => (
                <option key={b} value={String(i + 1)}>
                  {b}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/spj/generate-excel?tahap=${activeTahap}`),
                `REKAP_SPJ_${tahun}${activeSuffix}.xlsx`
              ).catch(() => {})
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" /> Ekspor Excel (REKAP_SPJ_{tahun}{activeSuffix}.xlsx)
          </button>

          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/spj/generate-word?tahap=${activeTahap}`),
                `SPJ_LENGKAP_${tahun}${activeSuffix}.docx`
              ).catch(() => {})
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-blue-300 text-blue-900 text-xs font-semibold rounded-lg hover:bg-blue-50"
          >
            <FileText className="w-4 h-4 text-blue-700" /> Ekspor MS Word (.DOCX)
          </button>
        </div>
      </div>

      {tahapNotice && (
        <div
          className={`p-3 rounded-lg text-xs font-medium border ${
            tahapNotice.isError
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {tahapNotice.text}
        </div>
      )}

      <TahapArchivePanel
        status={tahapStatus}
        canClose={canCloseTahap}
        canReopen={canReopenTahap}
        onUpdated={() => {
          reloadTahap();
          loadRingkasan();
        }}
        showMsg={(text, isError) => setTahapNotice({ text, isError })}
      />

      {isSuperAdminYayasan && (
        <div className="bg-red-50/70 border border-red-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-red-950">
            <span className="font-bold">Kontrol Super Admin Yayasan:</span>{' '}
            Hapus data pelaporan SPJ Tahap I / Tahap II, kas/bank tiap lembaga, serta pagu &amp; alokasi anggaran untuk pengisian data baru.
          </div>
          <button
            type="button"
            onClick={() => setResetModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" /> Hapus Data SPJ
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            Pencairan Dana Diterima ({data?.tahapLabel || getTahapLabel(activeTahap)})
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(totalPencairan)}</div>
          {saldoAwalTahap !== 0 && (
            <div className="text-[11px] text-slate-500 mt-1">
              Saldo Lanjutan Tahap I: <span className="font-mono font-semibold text-slate-700">{formatRupiah(saldoAwalTahap)}</span>
            </div>
          )}
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Realisasi Belanja (Periode Dipilih)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(totalRealisasi)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {saldoAwalTahap !== 0 ? 'Saldo Akhir (Saldo Awal + Pencairan - Realisasi)' : 'Saldo Dana (Pencairan - Realisasi)'}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(saldoAkhirDana)}
          </div>
        </div>
      </div>

      {/* Category Table */}
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
          Rekapitulasi Realisasi per Kategori Belanja — {data?.tahapLabel || getTahapLabel(activeTahap)}
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Kode</th>
              <th className="text-left px-4 py-2.5 font-semibold">Kategori Komponen BOS</th>
              <th className="text-right px-4 py-2.5 font-semibold">Alokasi Anggaran</th>
              <th className="text-right px-4 py-2.5 font-semibold">Realisasi</th>
              <th className="text-right px-4 py-2.5 font-semibold">Sisa Anggaran</th>
              <th className="text-right px-4 py-2.5 font-semibold">Serapan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {(data?.rekapKategori || []).map((k: any) => {
              const sisa = k.anggaran - k.realisasi;
              const pct = k.anggaran > 0 ? ((k.realisasi / k.anggaran) * 100).toFixed(1) : '0.0';
              return (
                <tr key={k.kode_kategori} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs">{k.kode_kategori}</td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-900">{k.nama_kategori}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{formatRupiah(k.anggaran)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums font-semibold text-emerald-900">
                    {formatRupiah(k.realisasi)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{formatRupiah(sisa)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{pct}%</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-emerald-50 border-t border-emerald-200 text-xs font-bold text-emerald-950">
            <tr>
              <td colSpan={2} className="px-4 py-3 text-right">
                TOTAL
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalAnggaran)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalRealisasi)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalAnggaran - totalRealisasi)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">
                {totalAnggaran > 0 ? ((totalRealisasi / totalAnggaran) * 100).toFixed(1) : '0.0'}%
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {isSuperAdminYayasan && (
        <ResetSpjModal
          open={resetModalOpen}
          activeJenjang={activeJenjang}
          jenjangList={jenjangList}
          defaultTahap={activeTahap}
          onClose={() => setResetModalOpen(false)}
          onSuccess={(summary) => {
            setTahapNotice({ text: summary, isError: false });
            reloadTahap();
            loadRingkasan();
            if (onChanged) onChanged();
          }}
        />
      )}
    </div>
  );
}

const LPJ_MASTER_IDS = [
  'COVER_LPJ',
  'SURAT_PENGANTAR',
  'SURAT_LAPORAN',
  'BAB_I',
  'BAB_II',
  'BAB_III',
  'PERNYATAAN',
  'SCAN_PENGAMBILAN',
];

const PAKET_LENGKAP_IDS = [
  ...LPJ_MASTER_IDS,
  'ARKAS_RKAS',
  'BKU',
  'KAS',
  'BANK',
  'PAJAK',
  'TRANSAKSI',
  'KWITANSI',
  'DOKUMEN',
  'NOTA',
  'HONOR_USTADZ',
  'BA_KAS',
  'INVENTARIS',
  'LAMPIRAN_KEGIATAN',
  'PENGESAHAN',
  'SK_USTADZ',
  'SK_LEMBAGA',
];

const ALL_SECTIONS = [
  { id: 'COVER_LPJ', label: 'Hal. 1 — Sampul / Cover LPJ (F4 Portrait)' },
  { id: 'SURAT_PENGANTAR', label: 'Hal. 2 — Surat Pengantar LPJ (F4 Portrait)' },
  { id: 'SURAT_LAPORAN', label: 'Hal. 3 — Surat Laporan LPJ (F4 Portrait)' },
  { id: 'BAB_I', label: 'Hal. 4 — BAB I Pendahuluan (F4 Portrait)' },
  { id: 'BAB_II', label: 'Hal. 5–6 — BAB II Pelaksanaan Program & Tabel Rincian' },
  { id: 'BAB_III', label: 'Hal. 7 — BAB III Penutup (F4 Portrait)' },
  { id: 'PERNYATAAN', label: 'Hal. 8 — Pernyataan Tanggung Jawab (F4 Portrait)' },
  { id: 'SCAN_PENGAMBILAN', label: 'Hal. 9 — Scan Pengambilan Dana (F4 Portrait)' },
  { id: 'ARKAS_RKAS', label: 'Lampiran — ARKAS: 12 Tahapan, RKT, & Kertas Kerja RKAS (Permendikdasmen 8/2026)' },
  { id: 'BKU', label: 'Lampiran — Buku Kas Umum / BKU (F4 Landscape)' },
  { id: 'KAS', label: 'Lampiran — Buku Pembantu Kas Tunai (F4 Portrait)' },
  { id: 'BANK', label: 'Lampiran — Buku Pembantu Bank (F4 Portrait)' },
  { id: 'PAJAK', label: 'Lampiran — Buku Pembantu Pajak (F4 Portrait)' },
  { id: 'TRANSAKSI', label: 'Lampiran — Rekap Transaksi Keuangan (F4 Portrait)' },
  { id: 'KWITANSI', label: 'Lampiran — Semua Kwitansi Pembayaran (F4 Portrait)' },
  { id: 'DOKUMEN', label: 'Lampiran — Dokumen Pendukung (Setelah Kwitansi per Tanggal, F4 Portrait)' },
  { id: 'NOTA', label: 'Lampiran — Semua Nota Pembelian (F4 Portrait)' },
  { id: 'HONOR_USTADZ', label: 'Lampiran — Daftar Nominatif Penerimaan Honorarium Pendidik/Tutor (F4 Landscape)' },
  { id: 'BA_KAS', label: 'Lampiran — Berita Acara Pemeriksaan Kas & Rekonsiliasi (F4 Portrait)' },
  { id: 'INVENTARIS', label: 'Lampiran — Daftar Inventaris & Aset / KIB (F4 Portrait)' },
  { id: 'LAMPIRAN_KEGIATAN', label: 'Lampiran — Undangan, Daftar Hadir, Notulen, & Dokumentasi Kegiatan' },
  { id: 'SK_USTADZ', label: 'Lampiran — SK Pengangkatan Guru/Ustadz (Kop Yayasan)' },
  { id: 'SK_LEMBAGA', label: 'Lampiran — SK Bendahara & SK Operator Dapodik/EMIS (Kop Lembaga)' },
  { id: 'PENGESAHAN', label: 'Tambahan — Lembar Pengesahan Pejabat & Komite' },
  { id: 'IDENTITAS', label: 'Tambahan — Ringkasan Identitas Lembaga' },
  { id: 'SPTJM', label: 'Tambahan — SPTJM Kepala Lembaga' },
  { id: 'PENERIMAAN', label: 'Tambahan — Rekap Pagu & Pencairan Dana' },
  { id: 'ALOKASI', label: 'Tambahan — Rencana & Alokasi Anggaran' },
  { id: 'REALISASI', label: 'Tambahan — Rekapitulasi Realisasi' },
];

export function CetakSpjLengkapView({
  user,
  activeJenjang,
  onNavigate,
  onQuickPrintAll,
}: {
  user?: AuthUser;
  activeJenjang?: JenjangInfo;
  onNavigate?: (menu: MenuKey) => void;
  onQuickPrintAll?: () => void;
}) {
  const isMadinNoArkas = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const terms = getUnitTerms(activeJenjang?.kode);
  const visibleSections = isMadinNoArkas ? ALL_SECTIONS.filter((s) => s.id !== 'ARKAS_RKAS') : ALL_SECTIONS;
  const defaultPaketIds = isMadinNoArkas ? PAKET_LENGKAP_IDS.filter((id) => id !== 'ARKAS_RKAS') : PAKET_LENGKAP_IDS;
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2, reload: reloadTahap } = useTahapStatus();
  const [tahap, setTahap] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [selected, setSelected] = useState<string[]>(defaultPaketIds);
  const [includeSptjm, setIncludeSptjm] = useState(true);
  const [preflightRefresh, setPreflightRefresh] = useState(0);
  const [customDraftCount, setCustomDraftCount] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [generatingWord, setGeneratingWord] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tahapMsg, setTahapMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfAuthEndpoint, setPdfAuthEndpoint] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (isMadinNoArkas) {
      setSelected((prev) => prev.filter((id) => id !== 'ARKAS_RKAS'));
    }
  }, [isMadinNoArkas]);

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahap('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  const stageSuffix = getTahapFileSuffix(tahap);
  const canCloseTahap = !user || ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'].includes(user.role);
  const canReopenTahap = Boolean(user && ['SUPER_ADMIN_YAYASAN', 'ADMIN'].includes(user.role));

  useEffect(() => {
    setPdfUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPdfAuthEndpoint(null);
    setPreflightRefresh((n) => n + 1);
    apiFetch<SpjDraftSection[]>(`/api/spj/drafts?tahap=${tahap}`)
      .then((d) => setCustomDraftCount((d || []).filter((x) => x.is_custom).length))
      .catch(() => {});
  }, [tahap]);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleGeneratePdf = async () => {
    setGenerating(true);
    setErrorMsg(null);
    setPdfAuthEndpoint(null);
    try {
      const { blob } = await apiFetchBlob('/api/spj/generate-pdf', {
        method: 'POST',
        body: JSON.stringify({ sections: selected, includeSptjm, tahap }),
      });
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      const url = URL.createObjectURL(blob);
      setPdfUrl(url);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyusun PDF SPJ Lengkap.');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateWord = async () => {
    setGeneratingWord(true);
    setErrorMsg(null);
    try {
      await downloadAuthFile('/api/spj/generate-word', `SPJ_LENGKAP_J${getApiJenjangId()}_${tahun}${stageSuffix}_F4.docx`, {
        method: 'POST',
        body: JSON.stringify({ sections: selected, includeSptjm, tahap }),
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengekspor dokumen MS Word (.docx).');
    } finally {
      setGeneratingWord(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Generator Paket SPJ Lengkap Tahun {tahun} — {getTahapLabel(tahap)} (Kertas F4)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Ukuran kertas F4 (215 × 330 mm): Pisahkan pelaporan Tahap I (Januari–Juni) &amp; Tahap II (Juli–Desember) atau gabung Tahunan lengkap dalam PDF &amp; MS Word (.docx).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {REPORT_TAHAP_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTahap(opt.value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                  tahap === opt.value
                    ? 'bg-emerald-900 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              if (onQuickPrintAll && tahap === 'TAHUNAN') {
                onQuickPrintAll();
              } else {
                setPdfUrl(null);
                setPdfAuthEndpoint(withJenjang(`/api/spj/cetak-lengkap-otomatis?tahap=${tahap}&_t=${Date.now()}`));
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-950 hover:bg-emerald-900 text-white text-xs font-bold rounded-lg whitespace-nowrap shadow-xs"
          >
            <Printer className="w-4 h-4" />
            1-KLIK CETAK LENGKAP OTOMATIS
          </button>
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/spj/generate-excel?tahap=${tahap}`),
                `REKAP_SPJ_${tahun}${stageSuffix}.xlsx`
              ).catch((e) => setErrorMsg(e.message))
            }
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" />
            Ekspor Excel (.XLSX)
          </button>
          <button
            onClick={handleGenerateWord}
            disabled={generatingWord}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold rounded-lg whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            {generatingWord ? 'Menyusun MS Word...' : 'EKSPOR MS WORD (.DOCX)'}
          </button>
          <button
            onClick={handleGeneratePdf}
            disabled={generating}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-800 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg whitespace-nowrap"
          >
            <FileCheck2 className="w-4 h-4" />
            {generating ? 'Menyusun Paket PDF...' : 'GENERATE PDF TERPILIH'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
          {errorMsg}
        </div>
      )}

      {tahapMsg && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-semibold ${
            tahapMsg.isError
              ? 'border-red-300 bg-red-50 text-red-800'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
          }`}
        >
          {tahapMsg.text}
        </div>
      )}

      <TahapArchivePanel
        status={tahapStatus}
        canClose={canCloseTahap}
        canReopen={canReopenTahap}
        onUpdated={() => {
          reloadTahap();
          setPreflightRefresh((n) => n + 1);
        }}
        showMsg={(text, isError) => setTahapMsg({ text, isError })}
      />

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Cetak Paket SPJ Lengkap" />}

      {/* Shortcut ke Editor Naskah Word SPJ */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-700">
          <span className="font-bold text-slate-900">Naskah Word LPJ &amp; SPJ Bisa Diedit Langsung di Aplikasi:</span>{' '}
          {customDraftCount > 0
            ? `${customDraftCount} bagian naskah telah disesuaikan dan otomatis dipakai dalam ekspor Word (.DOCX) & PDF F4.`
            : 'Saat ini menggunakan template otomatis database. Anda dapat mengubah redaksi kata pengantar, isi BAB I–III, atau surat sebelum mencetak.'}
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('editor_spj')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-50 border border-emerald-700 text-emerald-900 hover:bg-emerald-100 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <FileEdit className="w-3.5 h-3.5" /> Edit Naskah Word SPJ
          </button>
        )}
      </div>

      {/* Pre-Flight Check Sebelum Cetak SPJ */}
      <PreFlightCheckPanel
        scope="SPJ"
        tahap={tahap}
        refreshKey={`${tahap}-${preflightRefresh}`}
        onNavigate={onNavigate}
        onFixed={() => setPreflightRefresh((n) => n + 1)}
      />

      {/* Checklist of Sections */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Pilih Dokumen Yang Dimasukkan Dalam Paket PDF F4 / MS Word</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Mengikuti urutan &amp; tata letak Master Template LPJ.pdf (Hal. 1–9), dilanjutkan lampiran BKU, Buku Pembantu, Kwitansi, Nota, SK Yayasan, dan SK Lembaga.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelected(LPJ_MASTER_IDS)}
              className="px-3 py-1.5 text-xs font-semibold border border-emerald-700 text-emerald-900 bg-emerald-50 hover:bg-emerald-100 rounded-lg"
            >
              {terms.isPkbm ? 'Master LPJ BOSP (Hal. 1–9)' : 'Master LPJ BPPDGS (Hal. 1–9)'}
            </button>
            <button
              type="button"
              onClick={() => setSelected(defaultPaketIds)}
              className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-slate-800 bg-slate-50 hover:bg-slate-100 rounded-lg"
            >
              Paket Lengkap (LPJ + BKU + Kwitansi + Nota + SK)
            </button>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer ml-2">
              <input type="checkbox" checked={includeSptjm} onChange={(e) => setIncludeSptjm(e.target.checked)} />
              Sertakan SPTJM
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {visibleSections.map((sec) => (
            <label
              key={sec.id}
              className="flex items-center gap-2.5 p-2.5 border border-slate-200 rounded-lg text-xs cursor-pointer hover:bg-slate-50"
            >
              <input
                type="checkbox"
                checked={selected.includes(sec.id)}
                onChange={() => toggle(sec.id)}
              />
              <span className="font-medium text-slate-800">
                {sec.id === 'SK_USTADZ' && terms.isPkbm
                  ? 'Lampiran — SK Pengangkatan Tutor (Kop Yayasan)'
                  : sec.id === 'SK_LEMBAGA' && terms.isPkbm
                    ? 'Lampiran — SK Bendahara & SK Operator Dapodik/ARKAS 4 (Kop Lembaga)'
                    : sec.label}
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Live PDF Preview & Download */}
      {(pdfUrl || pdfAuthEndpoint) && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              Preview SPJ_LENGKAP_J{getApiJenjangId()}_{tahun}{stageSuffix}.pdf
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => iframeRef.current?.contentWindow?.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-md hover:bg-slate-100"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak Langsung
              </button>
              {pdfUrl ? (
                <a
                  href={pdfUrl}
                  download={`SPJ_LENGKAP_J${getApiJenjangId()}_${tahun}${stageSuffix}.pdf`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-md hover:bg-emerald-800"
                >
                  <Printer className="w-3.5 h-3.5" /> Simpan / Unduh PDF
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/spj/cetak-lengkap-otomatis?tahap=${tahap}&download=1`),
                      `SPJ_LENGKAP_J${getApiJenjangId()}_${tahun}${stageSuffix}.pdf`
                    ).catch((e) => setErrorMsg(e.message))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-md hover:bg-emerald-800"
                >
                  <Printer className="w-3.5 h-3.5" /> Simpan / Unduh PDF
                </button>
              )}
            </div>
          </div>
          {pdfUrl ? (
            <iframe ref={iframeRef} src={pdfUrl} title={`Preview SPJ Lengkap ${tahun}`} className="w-full h-[640px]" />
          ) : (
            <ProtectedPdfFrame
              iframeRef={iframeRef}
              src={pdfAuthEndpoint}
              title={`Preview SPJ Lengkap ${tahun}`}
              className="w-full h-[640px]"
            />
          )}
        </div>
      )}
    </div>
  );
}
