import React, { useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Search,
  Printer,
  Download,
  CheckCircle2,
  AlertCircle,
  X,
  RotateCcw,
  RefreshCw,
  Plus,
  Trash2,
  Wallet,
  TrendingUp,
  TrendingDown,
  Landmark,
  Coins,
  Receipt,
  Phone,
  Calendar,
  FileSpreadsheet,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import { formatRupiah, formatTanggalID, terbilangRupiah } from '../lib/format';
import { ConfirmDialog } from './ProtectedMedia';
import { canWriteIuran, KwitansiPdfModal, NonBosBanner, StatusTagihanBadge } from './IuranViews';
import KasTerpaduPanel from './KasTerpaduPanel';
import type {
  AuthUser,
  IuranKasRow,
  IuranPembayaranRow,
  IuranTagihanRow,
  JenjangInfo,
  SantriKelasRow,
  SemesterKode,
  SiswaRow,
} from '../types';

// ============================================================================
// 4. LOKET PEMBAYARAN CEPAT & RIWAYAT KWITANSI (iuran_bayar)
// ============================================================================
export function IuranBayarView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  initialSiswaId,
  onClearInitialSiswa,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  initialSiswaId?: number | null;
  onClearInitialSiswa?: () => void;
  onChanged?: () => void;
}) {
  const editable = canWriteIuran(user);
  const [subTab, setSubTab] = useState<'loket' | 'riwayat'>(editable ? 'loket' : 'riwayat');
  const [siswaList, setSiswaList] = useState<SiswaRow[]>([]);
  const [siswaQuery, setSiswaQuery] = useState('');
  const [selectedSiswaId, setSelectedSiswaId] = useState<number | null>(initialSiswaId || null);
  const [openBills, setOpenBills] = useState<IuranTagihanRow[]>([]);
  const [loadingBills, setLoadingBills] = useState(false);

  // Selected bill id -> amount to pay
  const [checkedMap, setCheckedMap] = useState<Record<number, number>>({});
  const [tanggalBayar, setTanggalBayar] = useState(() => new Date().toISOString().slice(0, 10));
  const [metode, setMetode] = useState<'TUNAI' | 'TRANSFER' | 'QRIS'>('TUNAI');
  const [refBank, setRefBank] = useState('');
  const [namaPembayar, setNamaPembayar] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // History
  const [historyRows, setHistoryRows] = useState<IuranPembayaranRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [histQuery, setHistQuery] = useState('');
  const [histStatus, setHistStatus] = useState('');

  // PDF Modal & Void Modal
  const [previewKwitansi, setPreviewKwitansi] = useState<{ id: number; nomor: string } | null>(null);
  const [voidTarget, setVoidTarget] = useState<IuranPembayaranRow | null>(null);
  const [voidReason, setVoidReason] = useState('');

  useEffect(() => {
    if (initialSiswaId && editable) {
      setSelectedSiswaId(initialSiswaId);
      setSubTab('loket');
      onClearInitialSiswa?.();
    }
  }, [initialSiswaId]);

  const loadSiswa = async () => {
    try {
      const rows = await apiFetch<SiswaRow[]>(withJenjang('/api/siswa?status=AKTIF'));
      setSiswaList(rows);
    } catch {
      // ignore
    }
  };

  const loadBills = async (sid: number | null) => {
    if (!sid) {
      setOpenBills([]);
      setCheckedMap({});
      return;
    }
    setLoadingBills(true);
    try {
      const res = await apiFetch<{ rows: IuranTagihanRow[] }>(
        withJenjang(`/api/iuran/tagihan?siswaId=${sid}&status=TUNGGAKAN&limit=200`)
      );
      setOpenBills(res.rows || []);
      setCheckedMap({});
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat tagihan siswa.' });
    } finally {
      setLoadingBills(false);
    }
  };

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const qs = new URLSearchParams();
      if (histQuery.trim()) qs.set('q', histQuery.trim());
      if (histStatus) qs.set('status', histStatus);
      qs.set('limit', '200');
      const rows = await apiFetch<IuranPembayaranRow[]>(withJenjang(`/api/iuran/pembayaran?${qs.toString()}`));
      setHistoryRows(rows);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat riwayat pembayaran.' });
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadSiswa();
    setSelectedSiswaId(initialSiswaId || null);
  }, [activeJenjang.id, activeTahun]);

  useEffect(() => {
    loadBills(selectedSiswaId);
    const s = siswaList.find((x) => x.id === selectedSiswaId);
    if (s) {
      setNamaPembayar(s.nama_wali || s.nama_ayah || s.nama_ibu || s.nama);
    }
  }, [selectedSiswaId, siswaList.length]);

  useEffect(() => {
    const t = setTimeout(loadHistory, 160);
    return () => clearTimeout(t);
  }, [activeJenjang.id, activeTahun, histQuery, histStatus, subTab]);

  const filteredSiswa = useMemo(() => {
    const q = siswaQuery.trim().toLowerCase();
    if (!q) return siswaList.slice(0, 60);
    return siswaList
      .filter((s) =>
        [s.nama, s.nis, s.nisn, s.nama_kelas, s.nama_ayah, s.nama_ibu].some((v) =>
          String(v || '').toLowerCase().includes(q)
        )
      )
      .slice(0, 60);
  }, [siswaList, siswaQuery]);

  const selectedSiswa = useMemo(
    () => siswaList.find((s) => s.id === selectedSiswaId) || null,
    [siswaList, selectedSiswaId]
  );

  const toggleBill = (bill: IuranTagihanRow) => {
    setCheckedMap((prev) => {
      const next = { ...prev };
      if (next[bill.id] !== undefined) {
        delete next[bill.id];
      } else {
        next[bill.id] = Number(bill.sisa || 0);
      }
      return next;
    });
  };

  const selectAllBills = () => {
    const next: Record<number, number> = {};
    for (const b of openBills) next[b.id] = Number(b.sisa || 0);
    setCheckedMap(next);
  };

  const clearBills = () => setCheckedMap({});

  const updateBillAmount = (bill: IuranTagihanRow, val: number) => {
    const clamped = Math.max(0, Math.min(Number(bill.sisa || 0), Math.round(val || 0)));
    setCheckedMap((prev) => ({ ...prev, [bill.id]: clamped }));
  };

  const selectedItems = useMemo(
    () =>
      Object.entries(checkedMap)
        .map(([tid, amt]) => ({ tagihan_id: Number(tid), jumlah_bayar: Number(amt) }))
        .filter((x) => x.jumlah_bayar > 0),
    [checkedMap]
  );

  const totalBayar = useMemo(() => selectedItems.reduce((a, b) => a + b.jumlah_bayar, 0), [selectedItems]);

  const handleSubmitBayar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSiswaId || selectedItems.length === 0) {
      setMsg({ type: 'err', text: 'Pilih siswa dan minimal satu tagihan yang akan dibayar.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; id: number; nomor_kwitansi: string; total_bayar: number }>(
        withJenjang('/api/iuran/pembayaran'),
        {
          method: 'POST',
          body: JSON.stringify({
            tahun: activeTahun,
            semester: activeSemester,
            siswa_id: selectedSiswaId,
            tanggal_bayar: tanggalBayar,
            metode_pembayaran: metode,
            referensi_bank: refBank.trim(),
            nama_pembayar: namaPembayar.trim(),
            keterangan: keterangan.trim(),
            items: selectedItems,
          }),
        }
      );
      setMsg({
        type: 'ok',
        text: `Pembayaran ${res.nomor_kwitansi} sebesar ${formatRupiah(res.total_bayar)} berhasil dicatat ke Buku Kas Iuran (Non-BOS).`,
      });
      setRefBank('');
      setKeterangan('');
      setPreviewKwitansi({ id: res.id, nomor: res.nomor_kwitansi });
      await Promise.all([loadBills(selectedSiswaId), loadHistory()]);
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mencatat pembayaran.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/pembayaran/${voidTarget.id}/batal`), {
        method: 'POST',
        body: JSON.stringify({ alasan: voidReason.trim() || 'Dibatalkan oleh bendahara/admin' }),
      });
      setMsg({
        type: 'ok',
        text: `Kwitansi ${voidTarget.nomor_kwitansi} telah dibatalkan. Tagihan siswa dan Buku Kas Iuran otomatis dikembalikan.`,
      });
      setVoidTarget(null);
      setVoidReason('');
      await Promise.all([loadHistory(), loadBills(selectedSiswaId)]);
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal membatalkan pembayaran.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Loket Pembayaran & Kwitansi Iuran</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Dukung bayar multi-tagihan & cicilan
          </p>
        </div>
      </div>

      <NonBosBanner subtitle="Setiap pembayaran yang disimpan langsung menerbitkan Kwitansi PDF A5 dan tercatat otomatis ke Buku Kas Iuran (terpisah dari BOS)." />

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        {editable && (
          <button
            type="button"
            onClick={() => setSubTab('loket')}
            className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              subTab === 'loket'
                ? 'border-[#3B449B] text-[#3B449B] bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Loket Pembayaran Cepat
          </button>
        )}
        <button
          type="button"
          onClick={() => setSubTab('riwayat')}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === 'riwayat'
              ? 'border-[#3B449B] text-[#3B449B] bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Riwayat Pembayaran & Kwitansi ({historyRows.length})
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

      {subTab === 'loket' && editable ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Student Picker */}
          <div className="bs-card lg:col-span-4 flex flex-col overflow-hidden">
            <div className="bs-card-header">
              <div className="font-bold text-xs uppercase tracking-wide text-slate-700 mb-2">1. Pilih Siswa</div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={siswaQuery}
                  onChange={(e) => setSiswaQuery(e.target.value)}
                  placeholder="Cari nama, NIS, atau rombel..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
                />
              </div>
            </div>
            <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
              {filteredSiswa.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">Siswa tidak ditemukan.</div>
              ) : (
                filteredSiswa.map((s) => {
                  const active = s.id === selectedSiswaId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSiswaId(s.id)}
                      className={`w-full text-left px-3.5 py-2.5 text-xs transition-colors cursor-pointer ${
                        active ? 'bg-indigo-50 border-l-4 border-l-[#3B449B]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className={`font-semibold truncate ${active ? 'text-[#3B449B]' : 'text-slate-900'}`}>
                        {s.nama}
                      </div>
                      <div className="text-[10px] text-slate-500 flex items-center justify-between mt-0.5">
                        <span>{s.nama_kelas || 'Tanpa Rombel'}</span>
                        <span className="font-mono">{s.nis || s.nisn || ''}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Open Bills & Payment Form */}
          <form onSubmit={handleSubmitBayar} className="lg:col-span-8 space-y-4">
            <div className="bs-card overflow-hidden">
              <div className="bs-card-header flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-xs uppercase tracking-wide text-slate-700">
                    2. Tagihan Belum Lunas
                  </span>
                  {selectedSiswa && (
                    <span className="ml-2 text-xs font-bold text-[#3B449B]">
                      — {selectedSiswa.nama} ({selectedSiswa.nama_kelas || 'Tanpa Rombel'})
                    </span>
                  )}
                </div>
                {openBills.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={selectAllBills}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded border border-indigo-200 bg-white text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                    >
                      Pilih Semua ({openBills.length})
                    </button>
                    {selectedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={clearBills}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="bs-table w-full text-xs">
                  <thead>
                    <tr>
                      <th className="w-9 text-center">✓</th>
                      <th className="text-left">Jenis Iuran & Periode</th>
                      <th className="text-center">Status</th>
                      <th className="text-right">Sisa Tagihan</th>
                      <th className="text-right w-40">Nominal Bayar (Rp)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!selectedSiswaId ? (
                      <tr>
                        <td colSpan={5} className="text-center py-10 text-slate-500">
                          Pilih siswa di panel sebelah kiri untuk melihat daftar tagihan yang harus dibayar.
                        </td>
                      </tr>
                    ) : loadingBills ? (
                      <tr>
                        <td colSpan={5} className="text-center py-8 text-slate-500">Memuat tagihan siswa...</td>
                      </tr>
                    ) : openBills.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="text-center py-10 text-emerald-700 font-semibold">
                          Tidak ada tunggakan. Semua tagihan siswa ini sudah lunas atau belum diterbitkan.
                        </td>
                      </tr>
                    ) : (
                      openBills.map((b) => {
                        const isChecked = checkedMap[b.id] !== undefined;
                        return (
                          <tr key={b.id} className={isChecked ? 'bg-emerald-50/40' : ''}>
                            <td className="text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleBill(b)}
                                className="cursor-pointer"
                              />
                            </td>
                            <td onClick={() => toggleBill(b)} className="cursor-pointer">
                              <div className="font-semibold text-slate-900">{b.nama_jenis_snapshot}</div>
                              <div className="text-[10px] text-slate-500">
                                {b.periode_label} · JT: {formatTanggalID(b.jatuh_tempo)}
                                {b.terbayar > 0 ? ` · Sudah dibayar ${formatRupiah(b.terbayar)}` : ''}
                              </div>
                            </td>
                            <td className="text-center">
                              <StatusTagihanBadge status={b.status} />
                            </td>
                            <td className="text-right font-mono tabular-nums font-semibold text-rose-700">
                              {formatRupiah(b.sisa)}
                            </td>
                            <td className="text-right">
                              {isChecked ? (
                                <input
                                  type="number"
                                  min={1}
                                  max={b.sisa}
                                  step={500}
                                  value={checkedMap[b.id]}
                                  onChange={(e) => updateBillAmount(b, Number(e.target.value))}
                                  className="w-36 px-2 py-1 rounded border border-emerald-400 text-right font-mono font-bold text-slate-900 bg-white"
                                />
                              ) : (
                                <span className="text-slate-400 text-[11px]">Centang u/ bayar</span>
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

            {/* Payment Details & Submit */}
            <div className="bs-card p-4 space-y-3 text-xs">
              <div className="font-bold text-xs uppercase tracking-wide text-slate-700">3. Rincian Penerimaan & Cetak Kwitansi</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Bayar *</label>
                  <input
                    type="date"
                    required
                    value={tanggalBayar}
                    onChange={(e) => setTanggalBayar(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Metode Pembayaran</label>
                  <select
                    value={metode}
                    onChange={(e) => setMetode(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                  >
                    <option value="TUNAI">TUNAI (Kas Tunai)</option>
                    <option value="TRANSFER">TRANSFER BANK</option>
                    <option value="QRIS">QRIS / E-Wallet</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">No. Referensi (Opsional)</label>
                  <input
                    type="text"
                    value={refBank}
                    onChange={(e) => setRefBank(e.target.value)}
                    placeholder={metode === 'TUNAI' ? '-' : 'No. bukti transfer / QRIS'}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nama Penyetor / Wali Murid</label>
                  <input
                    type="text"
                    value={namaPembayar}
                    onChange={(e) => setNamaPembayar(e.target.value)}
                    placeholder="Nama wali atau siswa penyetor"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Catatan (Opsional)</label>
                  <input
                    type="text"
                    value={keterangan}
                    onChange={(e) => setKeterangan(e.target.value)}
                    placeholder="mis. Titip wali kelas / cicilan ke-1"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase text-emerald-800">
                    Total Diterima ({selectedItems.length} tagihan dipilih)
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-[#15803D]">
                    {formatRupiah(totalBayar)}
                  </div>
                  {totalBayar > 0 && (
                    <div className="text-[11px] italic text-emerald-900 mt-0.5">
                      Terbilang: {terbilangRupiah(totalBayar)}
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={busy || totalBayar <= 0}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded text-xs font-bold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  <CreditCard className="w-4 h-4" />
                  {busy ? 'Menyimpan...' : 'Simpan & Buka Kwitansi PDF'}
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bs-card p-3 flex flex-wrap items-center gap-2.5 text-xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={histQuery}
                onChange={(e) => setHistQuery(e.target.value)}
                placeholder="Cari no. kwitansi, nama siswa, penyetor, atau uraian..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-300"
              />
            </div>
            <select
              value={histStatus}
              onChange={(e) => setHistStatus(e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
            >
              <option value="">Semua Status</option>
              <option value="SAH">SAH</option>
              <option value="BATAL">DIBATALKAN</option>
            </select>
            <button
              type="button"
              onClick={loadHistory}
              className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
              title="Muat Ulang"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="bs-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="bs-table w-full text-xs">
                <thead>
                  <tr>
                    <th className="text-left">No. Kwitansi & Tanggal</th>
                    <th className="text-left">Siswa & Penyetor</th>
                    <th className="text-left">Rincian Tagihan</th>
                    <th className="text-center">Metode</th>
                    <th className="text-right">Total Bayar</th>
                    <th className="text-center">Status</th>
                    <th className="text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingHistory ? (
                    <tr>
                      <td colSpan={7} className="text-center py-8 text-slate-500">Memuat riwayat kwitansi...</td>
                    </tr>
                  ) : historyRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center py-10 text-slate-500">Belum ada kwitansi pembayaran iuran.</td>
                    </tr>
                  ) : (
                    historyRows.map((p) => (
                      <tr key={p.id} className={p.status === 'BATAL' ? 'bg-slate-50 opacity-70' : ''}>
                        <td>
                          <div className="font-mono font-bold text-[#3B449B] text-[11px]">{p.nomor_kwitansi}</div>
                          <div className="text-[10px] text-slate-500">{formatTanggalID(p.tanggal_bayar)}</div>
                        </td>
                        <td>
                          <div className="font-semibold text-slate-900">{p.siswa_nama}</div>
                          <div className="text-[10px] text-slate-500">
                            {p.nama_kelas || '-'} · Penyetor: {p.nama_pembayar || p.siswa_nama}
                          </div>
                        </td>
                        <td className="max-w-xs">
                          <div className="text-[11px] text-slate-700 line-clamp-2">{p.ringkasan_item || '-'}</div>
                          {p.status === 'BATAL' && p.alasan_batal && (
                            <div className="text-[10px] text-rose-700 font-medium mt-0.5">Alasan batal: {p.alasan_batal}</div>
                          )}
                        </td>
                        <td className="text-center">
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                            {p.metode_pembayaran}
                          </span>
                        </td>
                        <td
                          className={`text-right font-mono tabular-nums font-bold ${
                            p.status === 'BATAL' ? 'text-slate-500 line-through' : 'text-[#15803D]'
                          }`}
                        >
                          {formatRupiah(p.total_bayar)}
                        </td>
                        <td className="text-center">
                          <span
                            className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded border ${
                              p.status === 'SAH'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="text-center">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewKwitansi({ id: p.id, nomor: p.nomor_kwitansi })}
                              className="p-1.5 rounded border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                              title="Pratinjau / Cetak Kwitansi PDF"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                downloadAuthFile(
                                  withJenjang(`/api/iuran/pembayaran/${p.id}/kwitansi-pdf?download=1`),
                                  `Kwitansi_${p.nomor_kwitansi.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                                )
                              }
                              className="p-1.5 rounded border border-emerald-200 text-[#15803D] hover:bg-emerald-50 cursor-pointer"
                              title="Unduh PDF"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            {editable && p.status === 'SAH' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(p);
                                  setVoidReason('');
                                }}
                                className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                title="Batalkan Pembayaran"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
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
          </div>
        </div>
      )}

      {/* Modal Void Payment */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 bg-rose-700 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Batalkan Kwitansi Pembayaran?</h3>
              <button type="button" onClick={() => setVoidTarget(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-700">
                Kwitansi <strong className="font-mono">{voidTarget.nomor_kwitansi}</strong> ({voidTarget.siswa_nama} —{' '}
                <strong className="font-mono">{formatRupiah(voidTarget.total_bayar)}</strong>) akan diberi cap{' '}
                <strong className="text-rose-700">DIBATALKAN</strong>. Saldo tagihan siswa & Buku Kas Iuran akan dikembalikan otomatis.
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Alasan Pembatalan</label>
                <input
                  type="text"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="mis. Salah pilih siswa / salah nominal"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmVoid}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Membatalkan...' : 'Ya, Batalkan Kwitansi'}
              </button>
            </div>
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
// 5. REKAP TUNGGAKAN & KARTU SPP 12 BULAN (iuran_tunggakan)
// ============================================================================
interface TunggakanRow {
  siswa_id: number;
  nis: string;
  nisn: string;
  nama: string;
  nama_kelas: string;
  no_hp: string;
  no_hp_wali: string;
  jumlah_tagihan: number;
  total_tagihan: number;
  total_terbayar: number;
  total_tunggakan: number;
  jatuh_tempo_terlama: string;
  hari_terlambat: number;
  rincian: string;
}

interface KartuSppResponse {
  tahun: number;
  selectedJenisId: number | null;
  jenisBulanan: Array<{ id: number; kode: string; nama: string; nominal_default: number }>;
  months: Array<{ bulan: number; short: string; label: string }>;
  rows: Array<{
    id: number;
    nis: string;
    nama: string;
    nama_kelas: string;
    cells: Record<number, { id: number; status: string; sisa: number; terbayar: number; nominal: number } | null>;
    totalSisa: number;
    totalTerbayar: number;
  }>;
  totalStudents: number;
}

export function IuranTunggakanView({
  user,
  activeJenjang,
  activeTahun,
  onPaySiswa,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  onPaySiswa: (siswaId: number) => void;
}) {
  const editable = canWriteIuran(user);
  const [subTab, setSubTab] = useState<'tunggakan' | 'kartu'>('tunggakan');
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [fKelas, setFKelas] = useState('');
  const [fQuery, setFQuery] = useState('');
  const [fJenisId, setFJenisId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [tgkRows, setTgkRows] = useState<TunggakanRow[]>([]);
  const [totalTgk, setTotalTgk] = useState(0);
  const [kartu, setKartu] = useState<KartuSppResponse | null>(null);

  useEffect(() => {
    apiFetch<SantriKelasRow[]>(withJenjang('/api/santri'))
      .then(setKelasList)
      .catch(() => {});
  }, [activeJenjang.id, activeTahun]);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (fKelas) qs.set('kelasId', fKelas);
      if (fQuery.trim()) qs.set('q', fQuery.trim());
      if (subTab === 'tunggakan') {
        const res = await apiFetch<{ rows: TunggakanRow[]; totalTunggakan: number }>(
          withJenjang(`/api/iuran/tunggakan?${qs.toString()}`)
        );
        setTgkRows(res.rows || []);
        setTotalTgk(res.totalTunggakan || 0);
      } else {
        if (fJenisId) qs.set('jenisId', fJenisId);
        const res = await apiFetch<KartuSppResponse>(withJenjang(`/api/iuran/kartu-spp?${qs.toString()}`));
        setKartu(res);
        if (!fJenisId && res.selectedJenisId) setFJenisId(String(res.selectedJenisId));
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data tunggakan / Kartu SPP.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setFJenisId('');
  }, [activeJenjang.id, activeTahun]);

  useEffect(() => {
    const t = setTimeout(loadData, 160);
    return () => clearTimeout(t);
  }, [activeJenjang.id, activeTahun, subTab, fKelas, fQuery, fJenisId]);

  const delayBadge = (days: number) => {
    if (days <= 0) return <span className="px-1.5 py-0.5 text-[10px] rounded bg-sky-50 text-sky-700 border border-sky-200">Aktif</span>;
    if (days <= 30) return <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-800 border border-amber-200">{days} hr</span>;
    if (days <= 60) return <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-orange-50 text-orange-800 border border-orange-200">{days} hr</span>;
    return <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-rose-100 text-rose-800 border border-rose-300">{days} hr</span>;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Tunggakan Siswa & Kartu SPP 12 Bulan</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1}
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            downloadAuthFile(
              withJenjang('/api/iuran/export-excel'),
              `Laporan_Iuran_Siswa_${activeJenjang.kode}_${activeTahun}.xlsx`
            )
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Export Excel
        </button>
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('tunggakan')}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === 'tunggakan'
              ? 'border-[#3B449B] text-[#3B449B] bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Rekap Tunggakan per Siswa
        </button>
        <button
          type="button"
          onClick={() => setSubTab('kartu')}
          className={`px-4 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === 'kartu'
              ? 'border-[#3B449B] text-[#3B449B] bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Kartu SPP 12 Bulan (Juli–Juni)
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md px-3.5 py-2.5 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bs-card p-3 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={fQuery}
            onChange={(e) => setFQuery(e.target.value)}
            placeholder="Cari nama siswa atau NIS..."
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
        {subTab === 'kartu' && kartu && kartu.jenisBulanan.length > 0 && (
          <select value={fJenisId} onChange={(e) => setFJenisId(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 bg-white">
            {kartu.jenisBulanan.map((j) => (
              <option key={j.id} value={j.id}>{j.nama}</option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={loadData}
          className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
          title="Muat Ulang"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {subTab === 'tunggakan' ? (
        <>
          <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-rose-900">
              Total Siswa Menunggak: <strong className="font-mono">{tgkRows.length}</strong> siswa
            </span>
            <span className="font-bold text-rose-800 font-mono text-sm">
              Total Piutang: {formatRupiah(totalTgk)}
            </span>
          </div>

          <div className="bs-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="bs-table w-full text-xs">
                <thead>
                  <tr>
                    <th className="text-left">Siswa & Rombel</th>
                    <th className="text-left">Kontak Wali</th>
                    <th className="text-center">Item</th>
                    <th className="text-center">Telat</th>
                    <th className="text-left">Rincian Tunggakan</th>
                    <th className="text-right">Total Tunggakan</th>
                    {editable && <th className="text-center">Aksi</th>}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={editable ? 7 : 6} className="text-center py-8 text-slate-500">Memuat rekap tunggakan...</td>
                    </tr>
                  ) : tgkRows.length === 0 ? (
                    <tr>
                      <td colSpan={editable ? 7 : 6} className="text-center py-10 text-emerald-700 font-semibold">
                        Alhamdulillah, tidak ada tunggakan pada filter yang dipilih.
                      </td>
                    </tr>
                  ) : (
                    tgkRows.map((r) => (
                      <tr key={r.siswa_id}>
                        <td>
                          <div className="font-semibold text-slate-900">{r.nama}</div>
                          <div className="text-[10px] text-slate-500">
                            {r.nama_kelas} {r.nis ? `· ${r.nis}` : ''}
                          </div>
                        </td>
                        <td className="text-[11px] font-mono text-slate-600">
                          {r.no_hp_wali || r.no_hp ? (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="w-3 h-3 text-slate-400" />
                              {r.no_hp_wali || r.no_hp}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="text-center font-mono font-semibold">{r.jumlah_tagihan}</td>
                        <td className="text-center">{delayBadge(r.hari_terlambat)}</td>
                        <td className="max-w-xs text-[11px] text-slate-600">
                          <div className="line-clamp-2">{r.rincian}</div>
                        </td>
                        <td className="text-right font-mono tabular-nums font-bold text-rose-700">
                          {formatRupiah(r.total_tunggakan)}
                        </td>
                        {editable && (
                          <td className="text-center">
                            <button
                              type="button"
                              onClick={() => onPaySiswa(r.siswa_id)}
                              className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#15803D] text-white hover:bg-emerald-800 cursor-pointer"
                            >
                              Bayar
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
        </>
      ) : (
        <div className="space-y-3">
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700 px-1">
            <span className="inline-flex items-center gap-1">
              <span className="w-5 h-5 rounded bg-emerald-600 text-white font-bold inline-flex items-center justify-center text-[10px]">L</span> Lunas
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-5 h-5 rounded bg-amber-500 text-white font-bold inline-flex items-center justify-center text-[10px]">S</span> Sebagian / Cicilan
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-5 h-5 rounded bg-rose-600 text-white font-bold inline-flex items-center justify-center text-[10px]">T</span> Tunggak / Belum Bayar
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-5 h-5 rounded bg-sky-600 text-white font-bold inline-flex items-center justify-center text-[10px]">B</span> Bebas / Beasiswa
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-5 h-5 rounded bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center justify-center text-[10px]">–</span> Belum Ditagih
            </span>
          </div>

          <div className="bs-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="bs-table w-full text-[11px]">
                <thead>
                  <tr>
                    <th className="text-left min-w-[180px]">Siswa</th>
                    <th className="text-left min-w-[90px]">Rombel</th>
                    {(kartu?.months || []).map((m) => (
                      <th key={m.bulan} className="text-center w-10 px-1" title={m.label}>
                        {m.short}
                      </th>
                    ))}
                    <th className="text-right min-w-[88px]">Terbayar</th>
                    <th className="text-right min-w-[88px]">Sisa</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={16} className="text-center py-8 text-slate-500">Memuat matriks Kartu SPP...</td>
                    </tr>
                  ) : !kartu || kartu.jenisBulanan.length === 0 ? (
                    <tr>
                      <td colSpan={16} className="text-center py-10 text-slate-500">
                        Belum ada jenis iuran kategori <strong>BULANAN</strong> (SPP/Syahriah) pada unit ini.
                      </td>
                    </tr>
                  ) : kartu.rows.length === 0 ? (
                    <tr>
                      <td colSpan={16} className="text-center py-10 text-slate-500">Tidak ada siswa aktif.</td>
                    </tr>
                  ) : (
                    kartu.rows.map((row) => (
                      <tr key={row.id}>
                        <td className="font-semibold text-slate-900">
                          <div className="truncate max-w-[200px]">{row.nama}</div>
                          {row.nis && <div className="text-[10px] font-mono text-slate-400 font-normal">{row.nis}</div>}
                        </td>
                        <td className="text-slate-600 truncate max-w-[110px]">{row.nama_kelas}</td>
                        {kartu.months.map((m) => {
                          const cell = row.cells[m.bulan];
                          if (!cell) {
                            return (
                              <td key={m.bulan} className="text-center px-0.5">
                                <span className="w-6 h-6 rounded bg-slate-100 text-slate-400 inline-flex items-center justify-center text-[10px]">
                                  –
                                </span>
                              </td>
                            );
                          }
                          const map: Record<string, { code: string; cls: string }> = {
                            LUNAS: { code: 'L', cls: 'bg-emerald-600 text-white' },
                            SEBAGIAN: { code: 'S', cls: 'bg-amber-500 text-white cursor-pointer hover:opacity-90' },
                            BELUM_BAYAR: { code: 'T', cls: 'bg-rose-600 text-white cursor-pointer hover:opacity-90' },
                            BEBAS: { code: 'B', cls: 'bg-sky-600 text-white' },
                          };
                          const st = map[cell.status] || { code: '?', cls: 'bg-slate-400 text-white' };
                          const tip = `${m.label}: ${cell.status} · Tagihan ${formatRupiah(cell.nominal)} · Bayar ${formatRupiah(cell.terbayar)} · Sisa ${formatRupiah(cell.sisa)}`;
                          const clickable = editable && cell.sisa > 0;
                          return (
                            <td key={m.bulan} className="text-center px-0.5">
                              <button
                                type="button"
                                disabled={!clickable}
                                onClick={() => clickable && onPaySiswa(row.id)}
                                title={tip}
                                className={`w-6 h-6 rounded font-bold inline-flex items-center justify-center text-[10px] ${st.cls} disabled:cursor-default`}
                              >
                                {st.code}
                              </button>
                            </td>
                          );
                        })}
                        <td className="text-right font-mono tabular-nums text-[#15803D] font-semibold">
                          {formatRupiah(row.totalTerbayar)}
                        </td>
                        <td className="text-right font-mono tabular-nums text-rose-700 font-semibold">
                          {formatRupiah(row.totalSisa)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {kartu && kartu.totalStudents > kartu.rows.length && (
              <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
                Menampilkan {kartu.rows.length} dari {kartu.totalStudents} siswa. Filter per rombel untuk melihat seluruh siswa.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. BUKU KAS IURAN / KOMITE / SYAHRIAH — NON-BOS (iuran_kas)
// ============================================================================
const KATEGORI_KAS_KELUAR = [
  'Konsumsi Santri / Asrama',
  'Honor Guru / Ustadz Non-BOS',
  'Operasional Asrama & Pondok',
  'Listrik / Air / Internet Non-BOS',
  'Kegiatan Komite / Kesiswaan',
  'Setoran ke Kas Yayasan',
  'Pengadaan Kitab / Seragam',
  'Pemeliharaan Sarana Non-BOS',
  'Lainnya (Non-BOS)',
];

const KATEGORI_KAS_MASUK = [
  'Infaq / Donasi Wali Murid',
  'Sumbangan Komite Sukarela',
  'Subsidi Internal Yayasan',
  'Saldo Awal Kas Iuran',
  'Pemasukan Non-BOS Lainnya',
];

export function IuranKasView({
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
  const editable = canWriteIuran(user);
  const [rows, setRows] = useState<IuranKasRow[]>([]);
  const [summary, setSummary] = useState({ totalMasuk: 0, totalKeluar: 0, saldoAkhir: 0, saldoTunai: 0, saldoBank: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    jenis: 'KELUAR' as 'MASUK' | 'KELUAR',
    tanggal: new Date().toISOString().slice(0, 10),
    metode: 'TUNAI' as 'TUNAI' | 'TRANSFER' | 'QRIS',
    kategori: KATEGORI_KAS_KELUAR[0],
    uraian: '',
    jumlah: '',
  });
  const [delRow, setDelRow] = useState<IuranKasRow | null>(null);
  const [previewKwitansi, setPreviewKwitansi] = useState<{ id: number; nomor: string } | null>(null);

  const loadKas = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ rows: IuranKasRow[]; summary: typeof summary }>(withJenjang('/api/iuran/kas'));
      setRows(res.rows || []);
      setSummary(res.summary || { totalMasuk: 0, totalKeluar: 0, saldoAkhir: 0, saldoTunai: 0, saldoBank: 0 });
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat Buku Kas Iuran.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKas();
  }, [activeJenjang.id, activeTahun]);

  const handleSaveKas = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ id: number; nomor_bukti: string }>(withJenjang('/api/iuran/kas'), {
        method: 'POST',
        body: JSON.stringify({
          tahun: activeTahun,
          semester: activeSemester,
          jenis: form.jenis,
          tanggal: form.tanggal,
          metode: form.metode,
          kategori: form.kategori,
          uraian: form.uraian.trim(),
          jumlah: Number(form.jumlah || 0),
        }),
      });
      setMsg({ type: 'ok', text: `Transaksi kas manual ${res.nomor_bukti} berhasil dicatat.` });
      setModalOpen(false);
      setForm({
        jenis: 'KELUAR',
        tanggal: new Date().toISOString().slice(0, 10),
        metode: 'TUNAI',
        kategori: KATEGORI_KAS_KELUAR[0],
        uraian: '',
        jumlah: '',
      });
      await loadKas();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan transaksi kas iuran.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVoidManual = async () => {
    if (!delRow) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang(`/api/iuran/kas/${delRow.id}`), { method: 'DELETE' });
      setMsg({ type: 'ok', text: `Catatan kas ${delRow.nomor_bukti} berhasil dibatalkan.` });
      setDelRow(null);
      await loadKas();
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal membatalkan catatan kas.' });
      setDelRow(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Buku Kas Iuran / Komite / Syahriah (Non-BOS)</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {editable && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Catat Kas Manual (Non-BOS)
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang('/api/iuran/export-excel'),
                `Laporan_Iuran_Siswa_${activeJenjang.kode}_${activeTahun}.xlsx`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={loadKas}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Muat Ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <NonBosBanner
        title="Buku Kas Terpisah dari BKU Dana BOS/BOSP"
        subtitle="Gunakan buku kas ini khusus untuk penerimaan SPP/Syahriah/Infaq dan belanja operasional Non-BOS agar audit SPJ BOS selalu bersih."
      />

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

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <div className="bs-card p-3.5 border-l-4 border-l-[#15803D]">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
            <span>Total Pemasukan</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#15803D]" />
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-[#15803D] mt-1">
            {formatRupiah(summary.totalMasuk)}
          </div>
        </div>
        <div className="bs-card p-3.5 border-l-4 border-l-rose-600">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
            <span>Total Pengeluaran</span>
            <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-rose-700 mt-1">
            {formatRupiah(summary.totalKeluar)}
          </div>
        </div>
        <div className="bs-card p-3.5 border-l-4 border-l-[#3B449B]">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
            <span>Total Saldo Kas Iuran</span>
            <Wallet className="w-3.5 h-3.5 text-[#3B449B]" />
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(summary.saldoAkhir)}
          </div>
        </div>
        <div className="bs-card p-3.5 border-l-4 border-l-amber-500">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
            <span>Saldo Tunai</span>
            <Coins className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(summary.saldoTunai)}
          </div>
        </div>
        <div className="bs-card p-3.5 border-l-4 border-l-sky-600">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase text-slate-500">
            <span>Saldo Bank / QRIS</span>
            <Landmark className="w-3.5 h-3.5 text-sky-600" />
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatRupiah(summary.saldoBank)}
          </div>
        </div>
      </div>

      <KasTerpaduPanel compact refreshTrigger={rows.length} />

      {/* Ledger Table */}
      <div className="bs-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="bs-table w-full text-xs">
            <thead>
              <tr>
                <th className="text-left">Tanggal & Bukti</th>
                <th className="text-left">Kategori & Uraian</th>
                <th className="text-center">Metode</th>
                <th className="text-right">Masuk (Debit)</th>
                <th className="text-right">Keluar (Kredit)</th>
                <th className="text-right">Saldo Berjalan</th>
                <th className="text-center">Sumber / Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-500">Memuat Buku Kas Iuran...</td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-500">
                    Belum ada transaksi pada Buku Kas Iuran TA {activeTahun}/{activeTahun + 1}.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">
                      <div className="font-mono text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        {formatTanggalID(r.tanggal)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">{r.nomor_bukti}</div>
                    </td>
                    <td>
                      <div className="font-semibold text-slate-900">{r.kategori}</div>
                      <div className="text-[11px] text-slate-600">{r.uraian}</div>
                    </td>
                    <td className="text-center">
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {r.metode}
                      </span>
                    </td>
                    <td className="text-right font-mono tabular-nums font-semibold text-[#15803D]">
                      {r.jenis === 'MASUK' ? formatRupiah(r.jumlah) : '-'}
                    </td>
                    <td className="text-right font-mono tabular-nums font-semibold text-rose-700">
                      {r.jenis === 'KELUAR' ? formatRupiah(r.jumlah) : '-'}
                    </td>
                    <td className="text-right font-mono tabular-nums font-bold text-slate-900">
                      {formatRupiah(r.saldo_berjalan ?? 0)}
                    </td>
                    <td className="text-center">
                      {r.pembayaran_id ? (
                        <button
                          type="button"
                          onClick={() => setPreviewKwitansi({ id: r.pembayaran_id!, nomor: r.nomor_bukti })}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded border border-indigo-200 bg-indigo-50 text-[#3B449B] hover:bg-indigo-100 cursor-pointer"
                          title="Otomatis dari pembayaran iuran siswa — lihat kwitansi"
                        >
                          <Receipt className="w-3 h-3" />
                          Kwitansi
                        </button>
                      ) : editable ? (
                        <button
                          type="button"
                          onClick={() => setDelRow(r)}
                          className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                          title="Batalkan Transaksi Manual"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400">Manual</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Add Manual Non-BOS Cash Transaction */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveKas} className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Catat Transaksi Kas Iuran Manual (Non-BOS)</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, jenis: 'KELUAR', kategori: KATEGORI_KAS_KELUAR[0] })}
                  className={`py-2 rounded font-bold border cursor-pointer ${
                    form.jenis === 'KELUAR'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Pengeluaran (Keluar)
                </button>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, jenis: 'MASUK', kategori: KATEGORI_KAS_MASUK[0] })}
                  className={`py-2 rounded font-bold border cursor-pointer ${
                    form.jenis === 'MASUK'
                      ? 'bg-[#15803D] text-white border-[#15803D]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Pemasukan (Masuk)
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal *</label>
                  <input
                    type="date"
                    required
                    value={form.tanggal}
                    onChange={(e) => setForm({ ...form, tanggal: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Metode Kas</label>
                  <select
                    value={form.metode}
                    onChange={(e) => setForm({ ...form, metode: e.target.value as any })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                  >
                    <option value="TUNAI">TUNAI</option>
                    <option value="TRANSFER">TRANSFER BANK</option>
                    <option value="QRIS">QRIS</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kategori Non-BOS *</label>
                <select
                  value={form.kategori}
                  onChange={(e) => setForm({ ...form, kategori: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {(form.jenis === 'KELUAR' ? KATEGORI_KAS_KELUAR : KATEGORI_KAS_MASUK).map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jumlah (Rp) *</label>
                <input
                  type="number"
                  required
                  min={100}
                  step={500}
                  value={form.jumlah}
                  onChange={(e) => setForm({ ...form, jumlah: e.target.value })}
                  placeholder="mis. 500000"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Uraian Transaksi *</label>
                <textarea
                  rows={2}
                  required
                  value={form.uraian}
                  onChange={(e) => setForm({ ...form, uraian: e.target.value })}
                  placeholder="Jelaskan peruntukan transaksi Non-BOS..."
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 rounded text-xs font-semibold border border-slate-300 bg-white text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 rounded text-xs font-semibold bg-[#3B449B] text-white hover:bg-[#2F3782] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan ke Buku Kas Iuran'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(delRow)}
        title="Batalkan Transaksi Kas Manual?"
        message={`Batalkan catatan kas ${delRow?.nomor_bukti || ''} (${delRow?.uraian || ''} — ${formatRupiah(delRow?.jumlah || 0)})? Saldo Buku Kas Iuran akan dihitung ulang otomatis.`}
        confirmLabel="Ya, Batalkan"
        busy={busy}
        onConfirm={handleVoidManual}
        onCancel={() => setDelRow(null)}
      />

      <KwitansiPdfModal
        pembayaranId={previewKwitansi?.id || null}
        nomorKwitansi={previewKwitansi?.nomor}
        onClose={() => setPreviewKwitansi(null)}
      />
    </div>
  );
}
