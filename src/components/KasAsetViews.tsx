import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Printer, RefreshCw, ArrowLeftRight, CheckCircle2, XCircle, Package, Lock } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { BULAN_INDONESIA, formatRupiah, formatTanggalID } from '../lib/format';
import { getTahapFileSuffix, REPORT_TAHAP_OPTIONS, type ReportTahap } from '../lib/reportStage';
import { getEffectiveDefaultDate, isDateInTahap1, TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { BeritaAcaraKasRow, InventarisRow, JenjangInfo, MutasiKasRow } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import KasTerpaduPanel from './KasTerpaduPanel';

// ==================== 4. MUTASI KAS & BANK ====================
export function MutasiKasView({ activeJenjang, onChanged }: { activeJenjang?: JenjangInfo; onChanged: () => void }) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [rows, setRows] = useState<MutasiKasRow[]>([]);
  const [saldoKas, setSaldoKas] = useState(0);
  const [saldoBank, setSaldoBank] = useState(0);
  const [saldoBku, setSaldoBku] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    nomor_mutasi: '',
    tanggal: `${tahun}-03-01`,
    jenis_mutasi: 'TARIK_TUNAI' as 'TARIK_TUNAI' | 'SETOR_TUNAI',
    jumlah: 0,
    uraian: `Penarikan tunai dana ${terms.sumberDana} dari Bank untuk kas bendahara`,
    penanggung_jawab: `Bendahara ${terms.lembaga}`,
  });

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
      setForm((f) => ({
        ...f,
        tanggal: isDateInTahap1(f.tanggal, tahun) ? getEffectiveDefaultDate(tahun, true) : f.tanggal,
      }));
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage, tahun]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    const res = await apiFetch<{ rows: MutasiKasRow[]; saldoKas: number; saldoBank: number; saldoBku: number }>(
      `/api/mutasi-kas?tahap=${activeStage}`
    );
    setRows(res.rows || []);
    setSaldoKas(res.saldoKas || 0);
    setSaldoBank(res.saldoBank || 0);
    setSaldoBku(res.saldoBku || 0);
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ nomor_mutasi: string }>('/api/mutasi-kas', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setNotice(`Mutasi ${res.nomor_mutasi} berhasil dicatat dan otomatis disinkronkan ke BKU, Kas Tunai, dan Bank.`);
      setForm((f) => ({ ...f, nomor_mutasi: '', jumlah: 0 }));
      await load();
      onChanged();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleDelete = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/mutasi-kas/${id}`, { method: 'DELETE' });
      setNotice('Mutasi kas dihapus dan buku kas dibangun ulang.');
      await load();
      onChanged();
    } catch (ex: any) {
      setError(ex.message || 'Gagal menghapus mutasi kas.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Mutasi Kas &amp; Bank (Tarik / Setor Tunai)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Catat pergeseran uang antara Rekening Bank dan Kas Tunai Bendahara tanpa mengubah total belanja. Saldo BKU, Kas, dan Bank otomatis seimbang.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {[
            { id: 'TAHAP_2' as ReportTahap, label: 'Tahap II (Jul–Des)' },
            { id: 'TAHAP_1' as ReportTahap, label: 'Tahap I (Arsip)' },
            { id: 'TAHUNAN' as ReportTahap, label: 'Semua' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTahapFilter(opt.id)}
              className={`px-2.5 py-1 text-xs font-semibold rounded ${
                tahapFilter === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Mutasi Kas & Bank" />}

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Saldo Buku Pembantu Kas Tunai</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(saldoKas)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Saldo Buku Pembantu Bank</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(saldoBank)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Saldo BKU (Kas + Bank)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(saldoBku)}</div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Catat Mutasi Kas / Bank Baru</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Mutasi</label>
            <select
              value={form.jenis_mutasi}
              onChange={(e) => {
                const jenis = e.target.value as 'TARIK_TUNAI' | 'SETOR_TUNAI';
                setForm({
                  ...form,
                  jenis_mutasi: jenis,
                  uraian:
                    jenis === 'TARIK_TUNAI'
                      ? `Penarikan tunai dana ${terms.sumberDana} dari Bank untuk kas bendahara`
                      : 'Setoran pengembalian / penyimpanan sisa kas tunai ke rekening Bank',
                });
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="TARIK_TUNAI">Tarik Tunai (Bank → Kas)</option>
              <option value="SETOR_TUNAI">Setor Tunai (Kas → Bank)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Mutasi</label>
            <input
              type="date"
              min={allowedMin}
              max={allowedMax}
              required
              value={form.tanggal}
              onChange={(e) => setForm({ ...form, tanggal: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nominal Mutasi (Rp)</label>
            <input
              type="number"
              min="1"
              required
              value={form.jumlah || ''}
              onChange={(e) => setForm({ ...form, jumlah: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              placeholder="Contoh: 5000000"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Mutasi (Opsional)</label>
            <input
              type="text"
              value={form.nomor_mutasi}
              onChange={(e) => setForm({ ...form, nomor_mutasi: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              placeholder="Otomatis jika kosong"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Uraian Mutasi</label>
            <input
              type="text"
              required
              value={form.uraian}
              onChange={(e) => setForm({ ...form, uraian: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Penanggung Jawab</label>
            <input
              type="text"
              value={form.penanggung_jawab}
              onChange={(e) => setForm({ ...form, penanggung_jawab: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
          >
            <ArrowLeftRight className="w-4 h-4" /> Simpan &amp; Sinkronkan Buku Kas
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tanggal</th>
              <th className="text-left px-4 py-3 font-semibold">Nomor</th>
              <th className="text-left px-4 py-3 font-semibold">Jenis Pergeseran</th>
              <th className="text-left px-4 py-3 font-semibold">Uraian</th>
              <th className="text-right px-4 py-3 font-semibold">Nominal</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada catatan mutasi tarik/setor tunai.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(r.tanggal)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-900">{r.nomor_mutasi}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold text-slate-800">
                    {r.jenis_mutasi === 'TARIK_TUNAI' ? 'Tarik Tunai (Bank → Kas)' : 'Setor Tunai (Kas → Bank)'}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-700">{r.uraian}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-900 whitespace-nowrap">
                    {formatRupiah(r.jumlah)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {isLockedRow ? (
                      <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded">
                        <Lock className="w-3 h-3" /> Arsip Tahap I
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
                      </button>
                    )}
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 5. BERITA ACARA PEMERIKSAAN KAS (OPNAME) ====================
const KERTAS_DENOMS = [100000, 50000, 20000, 10000, 5000, 2000, 1000];
const LOGAM_DENOMS = [1000, 500, 200, 100];

export function BeritaAcaraKasView() {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [rows, setRows] = useState<BeritaAcaraKasRow[]>([]);
  const [balances, setBalances] = useState({ saldoBku: 0, saldoKas: 0, saldoBank: 0 });
  const [nomorBa, setNomorBa] = useState(`BA-KAS/01/${tahun}`);
  const [tanggal, setTanggal] = useState(`${tahun}-03-31`);
  const [periodeBulan, setPeriodeBulan] = useState(`${BULAN_INDONESIA[new Date().getMonth()]} ${tahun}`);
  const [saldoBankRek, setSaldoBankRek] = useState(0);
  const [catatan, setCatatan] = useState('Pemeriksaan kas rutin akhir bulan antara Kepala Madrasah dan Bendahara.');
  const [kertasCounts, setKertasCounts] = useState<Record<number, number>>({});
  const [logamCounts, setLogamCounts] = useState<Record<number, number>>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
      setTanggal((prev) => (isDateInTahap1(prev, tahun) ? getEffectiveDefaultDate(tahun, true) : prev));
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage, tahun]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    const res = await apiFetch<{ rows: BeritaAcaraKasRow[]; liveBalances: { saldoBku: number; saldoKas: number; saldoBank: number } }>(
      `/api/berita-acara-kas?tahap=${activeStage}`
    );
    setRows(res.rows || []);
    if (res.liveBalances) {
      setBalances(res.liveBalances);
      setSaldoBankRek(res.liveBalances.saldoBank);
    }
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter]);

  const totalKertas = KERTAS_DENOMS.reduce((s, d) => s + d * Number(kertasCounts[d] || 0), 0);
  const totalLogam = LOGAM_DENOMS.reduce((s, d) => s + d * Number(logamCounts[d] || 0), 0);
  const totalFisik = totalKertas + totalLogam;
  const selisih = totalFisik + Number(saldoBankRek || 0) - balances.saldoBku;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/berita-acara-kas', {
        method: 'POST',
        body: JSON.stringify({
          nomor_ba: nomorBa,
          tanggal,
          periode_bulan: periodeBulan,
          saldo_bku: balances.saldoBku,
          saldo_kas_buku: balances.saldoKas,
          saldo_bank_buku: balances.saldoBank,
          kas_fisik_kertas: totalKertas,
          kas_fisik_logam: totalLogam,
          rincian_pecahan: { kertas: kertasCounts, logam: logamCounts },
          saldo_bank_rekening: saldoBankRek,
          catatan,
        }),
      });
      setNotice('Berita Acara Pemeriksaan Kas berhasil disimpan dan siap dicetak PDF F4.');
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleDelete = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/berita-acara-kas/${id}`, { method: 'DELETE' });
      setNotice('Berita Acara Pemeriksaan Kas dihapus.');
      load();
    } catch (ex: any) {
      setError(ex.message || 'Gagal menghapus Berita Acara Kas.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Berita Acara Pemeriksaan Kas (Register Penutupan Kas)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Hitung fisik uang tunai kertas/logam bendahara dan rekonsiliasi saldo rekening bank terhadap saldo BKU bulanan untuk lampiran pemeriksaan.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {[
            { id: 'TAHAP_2' as ReportTahap, label: 'Tahap II (Jul–Des)' },
            { id: 'TAHAP_1' as ReportTahap, label: 'Tahap I (Arsip)' },
            { id: 'TAHUNAN' as ReportTahap, label: 'Semua' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTahapFilter(opt.id)}
              className={`px-2.5 py-1 text-xs font-semibold rounded ${
                tahapFilter === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Berita Acara Pemeriksaan Kas" />}

      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{notice}</div>}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Saldo Buku Kas Umum (BKU) Saat Ini</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(balances.saldoBku)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Saldo Buku Pembantu Kas Tunai</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(balances.saldoKas)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Saldo Buku Pembantu Bank</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(balances.saldoBank)}</div>
        </div>
      </div>

      <KasTerpaduPanel tanggalOverride={tanggal} />

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Berita Acara</label>
            <input
              type="text"
              required
              value={nomorBa}
              onChange={(e) => setNomorBa(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Pemeriksaan</label>
            <input
              type="date"
              min={allowedMin}
              max={allowedMax}
              required
              value={tanggal}
              onChange={(e) => setTanggal(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Periode Bulan</label>
            <input
              type="text"
              required
              value={periodeBulan}
              onChange={(e) => setPeriodeBulan(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Saldo Rekening Koran Bank (Rp)</label>
            <input
              type="number"
              value={saldoBankRek}
              onChange={(e) => setSaldoBankRek(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Uang Kertas */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex justify-between text-xs font-bold text-slate-800">
              <span>Hitung Fisik Uang Kertas</span>
              <span className="font-mono text-emerald-900">{formatRupiah(totalKertas)}</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200">
                {KERTAS_DENOMS.map((d) => {
                  const qty = Number(kertasCounts[d] || 0);
                  return (
                    <tr key={d}>
                      <td className="px-4 py-2 font-mono font-semibold text-slate-700">{formatRupiah(d)}</td>
                      <td className="px-4 py-2 w-28">
                        <input
                          type="number"
                          min="0"
                          value={qty || ''}
                          placeholder="0"
                          onChange={(e) => setKertasCounts({ ...kertasCounts, [d]: Math.max(0, Number(e.target.value)) })}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800">{formatRupiah(d * qty)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Uang Logam + Summary */}
          <div className="space-y-4">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex justify-between text-xs font-bold text-slate-800">
                <span>Hitung Fisik Uang Logam</span>
                <span className="font-mono text-emerald-900">{formatRupiah(totalLogam)}</span>
              </div>
              <table className="w-full text-xs">
                <tbody className="divide-y divide-slate-200">
                  {LOGAM_DENOMS.map((d) => {
                    const qty = Number(logamCounts[d] || 0);
                    return (
                      <tr key={d}>
                        <td className="px-4 py-2 font-mono font-semibold text-slate-700">{formatRupiah(d)}</td>
                        <td className="px-4 py-2 w-28">
                          <input
                            type="number"
                            min="0"
                            value={qty || ''}
                            placeholder="0"
                            onChange={(e) => setLogamCounts({ ...logamCounts, [d]: Math.max(0, Number(e.target.value)) })}
                            className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-800">{formatRupiah(d * qty)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Total Kas Fisik Tunai (Kertas + Logam)</span>
                <span className="font-mono font-bold text-slate-900">{formatRupiah(totalFisik)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Saldo Bank Menurut Rekening</span>
                <span className="font-mono font-bold text-slate-900">{formatRupiah(saldoBankRek)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2">
                <span className="text-slate-700 font-semibold">Total Keberadaan Kas (Tunai + Bank)</span>
                <span className="font-mono font-bold text-emerald-900">{formatRupiah(totalFisik + saldoBankRek)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-bold text-slate-900">Selisih Terhadap Saldo BKU</span>
                <span className={`font-mono font-bold ${Math.abs(selisih) < 1 ? 'text-emerald-800' : 'text-amber-700'}`}>
                  {formatRupiah(selisih)} {Math.abs(selisih) < 1 ? '(Sesuai / Nol)' : ''}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan Hasil Pemeriksaan</label>
              <input
                type="text"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end">
              <button type="submit" className="px-5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg">
                Simpan Berita Acara Kas
              </button>
            </div>
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tanggal / Periode</th>
              <th className="text-left px-4 py-3 font-semibold">Nomor BA</th>
              <th className="text-right px-4 py-3 font-semibold">Saldo BKU</th>
              <th className="text-right px-4 py-3 font-semibold">Kas Fisik</th>
              <th className="text-right px-4 py-3 font-semibold">Saldo Bank Rek.</th>
              <th className="text-right px-4 py-3 font-semibold">Selisih</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada Berita Acara Pemeriksaan Kas tersimpan.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 text-xs">
                    <div className="font-mono">{formatTanggalID(r.tanggal)}</div>
                    <div className="text-slate-500">{r.periode_bulan}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-900">{r.nomor_ba}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{formatRupiah(r.saldo_bku)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{formatRupiah(Number(r.kas_fisik_kertas) + Number(r.kas_fisik_logam))}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{formatRupiah(r.saldo_bank_rekening)}</td>
                  <td className={`px-4 py-2.5 text-right font-mono text-xs font-bold ${Math.abs(r.selisih) < 1 ? 'text-emerald-800' : 'text-amber-700'}`}>
                    {formatRupiah(r.selisih)}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(
                            withJenjang(`/api/berita-acara-kas/${r.id}/pdf`),
                            `ba-kas-${(r.nomor_ba || String(r.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-900 rounded hover:bg-emerald-100"
                      >
                        <Printer className="w-3.5 h-3.5" /> PDF F4
                      </button>
                      {isLockedRow ? (
                        <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded">
                          <Lock className="w-3 h-3" /> Arsip
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDelete(r.id)}
                          className="px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 6. INVENTARIS & ASET (KIB) ====================
export function InventarisView({ activeJenjang }: { activeJenjang?: JenjangInfo }) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [rows, setRows] = useState<InventarisRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [tahapCetak, setTahapCetak] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const emptyForm = {
    kode_barang: '',
    nama_barang: '',
    kategori: terms.bahanBacaan,
    sumber_dana: `${terms.sumberDana} ${tahun}`,
    tanggal_perolehan: getEffectiveDefaultDate(tahun, onlyTahap2),
    jumlah: 1,
    satuan: 'Unit',
    harga_satuan: 0,
    kondisi: 'BAIK' as 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT',
    lokasi: `Ruang Kelas ${terms.lembaga}`,
    keterangan: '',
  };
  const [form, setForm] = useState({
    ...emptyForm,
    tanggal_perolehan: `${tahun}-03-01`,
  });

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapCetak('TAHAP_2');
      setAutoSyncedStage(true);
      setForm((f) => ({
        ...f,
        tanggal_perolehan: isDateInTahap1(f.tanggal_perolehan, tahun) ? getEffectiveDefaultDate(tahun, true) : f.tanggal_perolehan,
      }));
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage, tahun]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapCetak;
    setRows(await apiFetch<InventarisRow[]>(`/api/inventaris?tahap=${activeStage}`));
  };

  useEffect(() => {
    load(tahapCetak);
  }, [tahapCetak]);

  const handleSync = async () => {
    setError('');
    setNotice('');
    const res = await apiFetch<{ added: number }>('/api/inventaris/sync-from-transaksi', { method: 'POST' });
    setNotice(`Sinkronisasi selesai: ${res.added} item barang dari transaksi belanja buku/sarpras/elektronik ditambahkan ke inventaris.`);
    load();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/inventaris', { method: 'POST', body: JSON.stringify(form) });
      setNotice('Barang inventaris berhasil dicatat.');
      setForm({ ...emptyForm, tanggal_perolehan: getEffectiveDefaultDate(tahun, onlyTahap2) });
      setShowForm(false);
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleDelete = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/inventaris/${id}`, { method: 'DELETE' });
      setNotice('Barang inventaris dihapus.');
      load();
    } catch (ex: any) {
      setError(ex.message || 'Gagal menghapus barang inventaris.');
    }
  };

  const totalNilai = rows.reduce((s, r) => s + Number(r.total_nilai || 0), 0);
  const totalUnit = rows.reduce((s, r) => s + Number(r.jumlah || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Inventaris &amp; Kartu Aset {terms.lembaga} (KIB)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Catatan barang modal, {terms.bahanBacaan.toLowerCase()}, dan sarana prasarana dari dana {terms.sumberDana}. Dapat ditarik otomatis dari transaksi belanja barang.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSync}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Tarik dari Transaksi Belanja
          </button>
          <select
            value={tahapCetak}
            onChange={(e) => setTahapCetak(e.target.value as ReportTahap)}
            aria-label="Pilih Tahap Cetak Aset"
            className="px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
          >
            {REPORT_TAHAP_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.shortLabel}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/inventaris/pdf?tahap=${tahapCetak}`),
                `inventaris-aset-${tahun}${getTahapFileSuffix(tahapCetak)}.pdf`
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-700 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-50 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" /> Cetak Daftar Aset F4
          </button>
          <button
            type="button"
            onClick={() => setShowForm(!showForm)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> {showForm ? 'Tutup' : 'Tambah Barang'}
          </button>
        </div>
      </div>

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Inventaris & Kartu Aset (KIB)" />}

      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{notice}</div>}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Jenis Barang Tercatat</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{rows.length} Item</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Kuantitas Barang</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{totalUnit} Unit/Eksemplar</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Nilai Perolehan Aset</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(totalNilai)}</div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Tambah Barang Inventaris</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Barang (Opsional)</label>
              <input
                type="text"
                value={form.kode_barang}
                onChange={(e) => setForm({ ...form, kode_barang: e.target.value })}
                placeholder="Otomatis jika kosong"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Barang / Aset</label>
              <input
                type="text"
                required
                value={form.nama_barang}
                onChange={(e) => setForm({ ...form, nama_barang: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Aset</label>
              <input
                type="text"
                value={form.kategori}
                onChange={(e) => setForm({ ...form, kategori: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Perolehan</label>
              <input
                type="date"
                min={allowedMin}
                max={allowedMax}
                required
                value={form.tanggal_perolehan}
                onChange={(e) => setForm({ ...form, tanggal_perolehan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah</label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={form.jumlah}
                  onChange={(e) => setForm({ ...form, jumlah: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Satuan</label>
                <input
                  type="text"
                  value={form.satuan}
                  onChange={(e) => setForm({ ...form, satuan: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Harga Satuan (Rp)</label>
              <input
                type="number"
                min="0"
                value={form.harga_satuan}
                onChange={(e) => setForm({ ...form, harga_satuan: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kondisi</label>
              <select
                value={form.kondisi}
                onChange={(e) => setForm({ ...form, kondisi: e.target.value as any })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="BAIK">BAIK</option>
                <option value="RUSAK_RINGAN">RUSAK RINGAN</option>
                <option value="RUSAK_BERAT">RUSAK BERAT</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Lokasi Penyimpanan</label>
              <input
                type="text"
                value={form.lokasi}
                onChange={(e) => setForm({ ...form, lokasi: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
              <input
                type="text"
                value={form.keterangan}
                onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
              Simpan Inventaris
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Kode</th>
              <th className="text-left px-4 py-3 font-semibold">Nama Barang &amp; Lokasi</th>
              <th className="text-left px-4 py-3 font-semibold">Tgl Perolehan</th>
              <th className="text-right px-4 py-3 font-semibold">Vol</th>
              <th className="text-right px-4 py-3 font-semibold">Harga Satuan</th>
              <th className="text-right px-4 py-3 font-semibold">Nilai Total</th>
              <th className="text-left px-4 py-3 font-semibold">Kondisi</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                  <Package className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Belum ada data aset. Klik &ldquo;Tarik dari Transaksi Belanja&rdquo; atau tambah manual.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(r.tanggal_perolehan, tahun);
                return (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-800">{r.kode_barang}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">{r.nama_barang}</div>
                    <div className="text-xs text-slate-500">
                      {r.kategori} · {r.lokasi}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(r.tanggal_perolehan)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs whitespace-nowrap">
                    {r.jumlah} {r.satuan}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{formatRupiah(r.harga_satuan)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs font-bold text-emerald-900">{formatRupiah(r.total_nilai)}</td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-700">{r.kondisi.replace('_', ' ')}</td>
                  <td className="px-4 py-2.5 text-right">
                    {isLockedRow ? (
                      <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded">
                        <Lock className="w-3 h-3" /> Arsip
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
