import React, { useEffect, useState } from 'react';
import { Banknote, Building2, CheckCircle2, Coins, RefreshCw, AlertTriangle } from 'lucide-react';
import { apiFetch, getApiTahun } from '../lib/api';
import { formatRupiah, formatTanggalID } from '../lib/format';
import type { KasTerpaduSummary } from '../types';

interface Props {
  tanggalOverride?: string;
  compact?: boolean;
  refreshTrigger?: any;
}

export default function KasTerpaduPanel({ tanggalOverride, compact = false, refreshTrigger }: Props) {
  const tahun = getApiTahun();
  const defaultToday = (() => {
    const now = new Date();
    if (now.getFullYear() === tahun) {
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    return `${tahun}-12-31`;
  })();
  const [tanggal, setTanggal] = useState<string>(tanggalOverride || defaultToday);
  const [data, setData] = useState<KasTerpaduSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [showDailyDetail, setShowDailyDetail] = useState(false);

  useEffect(() => {
    if (tanggalOverride && /^\d{4}-\d{2}-\d{2}$/.test(tanggalOverride)) {
      setTanggal(tanggalOverride);
    }
  }, [tanggalOverride]);

  const load = async (tgl = tanggal) => {
    setLoading(true);
    try {
      const res = await apiFetch<KasTerpaduSummary>(
        `/api/kas-terpadu/ringkasan?tanggal=${encodeURIComponent(tgl)}`
      );
      setData(res);
    } catch {
      // keep silent if endpoint unavailable temporarily
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(tanggal);
  }, [tanggal, tahun, refreshTrigger]);

  if (!data && loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-500">
        Memuat ringkasan saldo kas harian terpadu (BOS + Iuran Non-BOS)...
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Coins className="w-4 h-4 text-[#3B449B]" />
            Ringkasan Saldo Kas Harian Terpadu (Kas BOS + Kas Iuran Non-BOS)
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Posisi kumulatif s.d. <span className="font-semibold text-slate-700">{formatTanggalID(data.tanggal)}</span> untuk pemeriksaan brankas tunai &amp; saldo rekening unit {data.jenjang_nama}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">Tanggal Cutoff:</label>
          <input
            type="date"
            value={tanggal}
            min={`${tahun}-01-01`}
            max={`${tahun}-12-31`}
            onChange={(e) => setTanggal(e.target.value)}
            className="px-2.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
          />
          <button
            type="button"
            onClick={() => load(tanggal)}
            className="p-1.5 border border-slate-300 rounded bg-white text-slate-600 hover:bg-slate-100"
            title="Segarkan Saldo Terpadu"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Warning if BKU vs Tunai+Bank BOS has discrepancy */}
      {Math.abs(data.bos.selisih_bku_vs_komponen) >= 1 && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
          <span>
            Perhatian: Saldo BKU BOS ({formatRupiah(data.bos.saldo_bku)}) memiliki selisih {formatRupiah(data.bos.selisih_bku_vs_komponen)} terhadap penjumlahan Tunai + Bank BOS.
          </span>
        </div>
      )}

      {/* 3-Column Comparison Grid */}
      <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Kas BOS */}
        <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-emerald-800" />
              Kas BOS / BOSP / BPPDGS
            </span>
            <span className="font-mono text-[10px] text-slate-500">Sejak {formatTanggalID(data.bos_stage_start)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs pt-1">
            <div>
              <div className="text-[11px] text-slate-500">Tunai (Buku Kas)</div>
              <div className="font-mono font-bold tabular-nums text-slate-900">{formatRupiah(data.bos.saldo_tunai)}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Rekening (Bank BOS)</div>
              <div className="font-mono font-bold tabular-nums text-slate-900">{formatRupiah(data.bos.saldo_bank)}</div>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[11px]">
            <span className="text-slate-600">Total Saldo BKU</span>
            <span className="font-mono font-bold tabular-nums text-emerald-900">{formatRupiah(data.bos.saldo_bku)}</span>
          </div>
          {!compact && (
            <div className="text-[10px] font-mono text-slate-500 flex items-center justify-between">
              <span>Hari ini: +{formatRupiah(data.bos.harian_tunai_masuk + data.bos.harian_bank_masuk)}</span>
              <span>-{formatRupiah(data.bos.harian_tunai_keluar + data.bos.harian_bank_keluar)}</span>
            </div>
          )}
        </div>

        {/* Card 2: Kas Iuran Non-BOS */}
        <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
            <span className="inline-flex items-center gap-1.5">
              <Banknote className="w-3.5 h-3.5 text-[#3B449B]" />
              Kas Iuran / Syahriah (Non-BOS)
            </span>
            <span className="font-mono text-[10px] text-slate-500">{data.iuran.harian_trx_count} mutasi tgl ini</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs pt-1">
            <div>
              <div className="text-[11px] text-slate-500">Tunai Bendahara</div>
              <div className="font-mono font-bold tabular-nums text-slate-900">{formatRupiah(data.iuran.saldo_tunai)}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Transfer / QRIS</div>
              <div className="font-mono font-bold tabular-nums text-slate-900">{formatRupiah(data.iuran.saldo_bank)}</div>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[11px]">
            <span className="text-slate-600">Total Saldo Non-BOS</span>
            <span className="font-mono font-bold tabular-nums text-[#3B449B]">{formatRupiah(data.iuran.total_saldo)}</span>
          </div>
          {!compact && (
            <div className="text-[10px] font-mono text-slate-500 flex items-center justify-between">
              <span>Hari ini: +{formatRupiah(data.iuran.harian_tunai_masuk + data.iuran.harian_non_tunai_masuk)}</span>
              <span>-{formatRupiah(data.iuran.harian_tunai_keluar + data.iuran.harian_non_tunai_keluar)}</span>
            </div>
          )}
        </div>

        {/* Card 3: Gabungan Pemeriksaan Fisik */}
        <div className="border border-slate-300 rounded-lg p-3.5 bg-indigo-50/40 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-900">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              Target Pemeriksaan Kas Fisik (Gabungan)
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs pt-1">
            <div>
              <div className="text-[11px] text-slate-600">Brankas Tunai Gabungan</div>
              <div className="font-mono font-extrabold tabular-nums text-emerald-900 text-sm">
                {formatRupiah(data.terpadu.brankas_tunai_gabungan)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-600">Bank / QRIS Gabungan</div>
              <div className="font-mono font-bold tabular-nums text-slate-900 text-sm">
                {formatRupiah(data.terpadu.saldo_bank_gabungan)}
              </div>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Total Posisi Kas Unit</span>
            <span className="font-mono font-extrabold tabular-nums text-slate-950">{formatRupiah(data.terpadu.total_kas_gabungan)}</span>
          </div>
          <div className="flex items-center justify-between text-[11px] pt-0.5">
            <span className="font-mono text-slate-600">
              Neto tgl {formatTanggalID(data.tanggal)}: {data.terpadu.harian_total_neto >= 0 ? '+' : ''}
              {formatRupiah(data.terpadu.harian_total_neto)}
            </span>
            <button
              type="button"
              onClick={() => setShowDailyDetail((v) => !v)}
              className="font-semibold text-[#3B449B] hover:underline whitespace-nowrap shrink-0"
            >
              {showDailyDetail ? 'Sembunyikan Rincian' : `Rincian Harian (${data.mutasi_hari_ini.length})`}
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Daily Movement Log */}
      {showDailyDetail && (
        <div className="border-t border-slate-200 px-4 py-3 bg-slate-50/50">
          {data.mutasi_hari_ini.length === 0 ? (
            <div className="text-xs text-slate-500 text-center py-3">
              Tidak ada mutasi kas BOS maupun Iuran Non-BOS pada tanggal {formatTanggalID(data.tanggal)}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-1.5 px-2 text-left font-semibold">Sumber</th>
                    <th className="py-1.5 px-2 text-left font-semibold">Kanal</th>
                    <th className="py-1.5 px-2 text-left font-semibold">No. Bukti</th>
                    <th className="py-1.5 px-2 text-left font-semibold">Uraian</th>
                    <th className="py-1.5 px-2 text-right font-semibold">Masuk</th>
                    <th className="py-1.5 px-2 text-right font-semibold">Keluar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.mutasi_hari_ini.map((m) => (
                    <tr key={m.id}>
                      <td className="py-1.5 px-2 font-mono font-semibold text-slate-700">{m.sumber}</td>
                      <td className="py-1.5 px-2 font-mono text-slate-500">{m.kanal}</td>
                      <td className="py-1.5 px-2 font-mono text-slate-600">{m.nomor_bukti}</td>
                      <td className="py-1.5 px-2 text-slate-800">{m.uraian}</td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-emerald-800">
                        {m.arah === 'MASUK' ? formatRupiah(m.nominal) : '-'}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums text-rose-700">
                        {m.arah === 'KELUAR' ? formatRupiah(m.nominal) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
