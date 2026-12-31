import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Save,
  School,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatRupiah } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import type { JenjangInfo, PengeluaranPrefillDraft, RkbNphdItem, RkbNphdRecord } from '../types';

function formatRpDot(val: number): string {
  const n = Math.round(Number(val) || 0);
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function buildFormulaPreview(bulan: number, nominal: number, jumlah: number, manualText: string): string {
  if (manualText.trim()) return manualText.trim();
  return `${Math.max(0, Math.round(bulan || 0))} bln x Rp. ${formatRpDot(nominal || 0)} x ${Math.max(0, Math.round(jumlah || 0))} Orang`;
}

export default function RkbNphdView({
  activeJenjang,
  jenjangList,
  onSwitchJenjang,
  onChanged,
  onRealize,
}: {
  activeJenjang?: JenjangInfo;
  jenjangList?: JenjangInfo[];
  onSwitchJenjang?: (jenjangId: number) => void;
  onChanged: () => void;
  onRealize?: (draft: Omit<PengeluaranPrefillDraft, 'token'>) => void;
}) {
  const tahun = getApiTahun();
  const [tahap, setTahap] = useState<ReportTahap>('TAHUNAN');
  const [data, setData] = useState<RkbNphdRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [realizingNo, setRealizingNo] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const load = async (targetTahap: ReportTahap = tahap) => {
    setLoading(true);
    setErr('');
    try {
      const rec = await apiFetch<RkbNphdRecord>(`/api/rkb-nphd?tahap=${targetTahap}`);
      setData(rec);
    } catch (ex: any) {
      setErr(ex.message || 'Gagal memuat RKB Lampiran NPHD.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(tahap);
  }, [tahap, activeJenjang?.id, tahun]);

  const recalcTotals = (items: RkbNphdItem[]) => {
    const totalSantri = items.filter((i) => i.no <= 7).reduce((s, i) => s + (Number(i.jumlah) || 0), 0);
    const totalUstadz = items.filter((i) => i.no === 8).reduce((s, i) => s + (Number(i.jumlah) || 0), 0);
    return {
      total_santri: totalSantri,
      total_ustadz: totalUstadz,
      total_rkb: totalSantri + totalUstadz,
    };
  };

  const updateItem = (no: number, patch: Partial<RkbNphdItem>) => {
    if (!data) return;
    const nextItems = data.items.map((it) => (it.no === no ? { ...it, ...patch } : it));
    setData({
      ...data,
      items: nextItems,
      sisa_tahap_sebelumnya: 0,
      ...recalcTotals(nextItems),
    });
  };

  const updateUstadzCalc = (
    bulan: number,
    nominal: number,
    jumlahOrang: number,
    manualText: string
  ) => {
    if (!data) return;
    const formulaText = buildFormulaPreview(bulan, nominal, jumlahOrang, manualText);
    const computedAmount =
      !manualText.trim()
        ? Math.max(0, Math.round(bulan || 0)) * Math.max(0, Math.round(nominal || 0)) * Math.max(0, Math.round(jumlahOrang || 0))
        : data.items.find((i) => i.no === 8)?.jumlah || 0;
    const nextItems = data.items.map((it) =>
      it.no === 8
        ? {
            ...it,
            uraian: `Bantuan untuk ustadz : ${formulaText}`,
            jumlah: computedAmount,
          }
        : it
    );
    setData({
      ...data,
      ustadz_bulan: bulan,
      ustadz_nominal: nominal,
      ustadz_jumlah: jumlahOrang,
      ustadz_manual_text: manualText,
      ustadz_formula_display: formulaText,
      items: nextItems,
      sisa_tahap_sebelumnya: 0,
      ...recalcTotals(nextItems),
    });
  };

  const handleSave = async (syncToAlokasi = false) => {
    if (!data) return;
    setErr('');
    setOk('');
    if (syncToAlokasi) setSyncing(true);
    else setSaving(true);
    try {
      const endpoint = syncToAlokasi ? '/api/rkb-nphd/sync-alokasi' : '/api/rkb-nphd';
      const method = syncToAlokasi ? 'POST' : 'PUT';
      const resp = await apiFetch<any>(endpoint, {
        method,
        body: JSON.stringify({ ...data, tahap, sisa_tahap_sebelumnya: 0 }),
      });
      const updated = syncToAlokasi ? resp.rkb : resp.data;
      if (updated) setData(updated);
      setOk(
        syncToAlokasi
          ? 'RKB NPHD disimpan dan berhasil disinkronkan ke Sumber Dana Pagu serta 8 Pos Alokasi Anggaran.'
          : 'RKB Lampiran NPHD berhasil disimpan.'
      );
      onChanged();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menyimpan RKB NPHD.');
    } finally {
      setSaving(false);
      setSyncing(false);
    }
  };

  const handlePullAlokasi = async () => {
    setErr('');
    setOk('');
    try {
      const pulled = await apiFetch<RkbNphdRecord>(`/api/rkb-nphd/pull-alokasi?tahap=${tahap}`);
      setData(pulled);
      setOk('Nilai anggaran diambil dari Alokasi Anggaran aktif. Silakan sesuaikan manual bila perlu, lalu klik Simpan RKB.');
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menarik data alokasi anggaran.');
    }
  };

  const handleRealizeItem = async (item: RkbNphdItem) => {
    if (!data || !onRealize) return;
    setErr('');
    setRealizingNo(item.no);
    try {
      let targetItem = item;
      if (!targetItem.alokasi_id) {
        const resp = await apiFetch<{ rkb?: RkbNphdRecord }>('/api/rkb-nphd/sync-alokasi', {
          method: 'POST',
          body: JSON.stringify({ ...data, tahap, sisa_tahap_sebelumnya: 0 }),
        });
        if (resp.rkb) {
          setData(resp.rkb);
          targetItem = resp.rkb.items.find((it) => it.no === item.no) || targetItem;
          onChanged();
        }
      }
      const pagu = Number(targetItem.jumlah || 0);
      const realisasi = Number(targetItem.realisasi || 0);
      const sisa = pagu - realisasi;
      onRealize({
        sumber: 'RKB_NPHD',
        alokasi_id: targetItem.alokasi_id ?? null,
        kategori_id: targetItem.kategori_id ?? null,
        kode_anggaran: targetItem.kode_anggaran || `RKB-${String(targetItem.no).padStart(2, '0')}`,
        nama_kegiatan: targetItem.uraian.slice(0, 90),
        uraian: targetItem.uraian,
        nama_barang: targetItem.uraian.slice(0, 90),
        pagu_anggaran: pagu,
        realisasi_sebelumnya: realisasi,
        sisa_pagu: sisa,
        suggested_harga: Math.max(0, sisa),
      });
    } catch (ex: any) {
      setErr(ex?.message || 'Gagal menyinkronkan pos RKB untuk realisasi.');
    } finally {
      setRealizingNo(null);
    }
  };

  const handleDownloadExcel = async () => {
    if (!data) return;
    setErr('');
    setDownloading(true);
    try {
      // Auto-save latest edits before exporting Excel so download matches screen exactly
      await apiFetch('/api/rkb-nphd', {
        method: 'PUT',
        body: JSON.stringify({ ...data, tahap, sisa_tahap_sebelumnya: 0 }),
      });
      const suffix = tahap === 'TAHUNAN' ? '' : `_${tahap}`;
      await downloadAuthFile(
        withJenjang(`/api/rkb-nphd/excel?tahap=${tahap}`),
        `RKB_Lampiran_NPHD_${data.jenjang_kode}_${tahun}${suffix}.xlsx`
      );
      setOk('File Excel RKB Lampiran NPHD berhasil diunduh sesuai format NPHD.');
      onChanged();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengunduh file Excel RKB.');
    } finally {
      setDownloading(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-500">
        Memuat formulir RKB Lampiran NPHD...
      </div>
    );
  }

  const isMadin = data?.supported ?? (activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST');
  if (!isMadin) {
    const madinUnits = (jenjangList || []).filter((j) => j.kode === 'ULA' || j.kode === 'WST');
    return (
      <div className="bg-white border border-amber-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Menu Khusus Madin Ula dan Madin Wustha
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Pembuatan RKB Lampiran NPHD (RAB 8 Pos Bantuan Santri &amp; Ustadz) hanya berlaku khusus untuk jenjang{' '}
              <strong>Madin Ula (ULA)</strong> dan <strong>Madin Wustha (WST)</strong>. Unit aktif saat ini adalah{' '}
              <strong>{activeJenjang?.nama_singkat || activeJenjang?.kode || 'Non-Madin'}</strong>.
            </p>
          </div>
        </div>
        {onSwitchJenjang && madinUnits.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {madinUnits.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => onSwitchJenjang(u.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
              >
                <School className="w-3.5 h-3.5" />
                Pindah ke {u.nama_singkat} ({u.kode})
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-5">
      {/* Page Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Pembuatan RKB Lampiran NPHD ({data.jenjang_kode} · {tahun})
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Isi manual Rencana Kebutuhan Biaya saat dana akan cair sesuai format resmi NPHD &amp; unduh langsung sebagai file Excel (.xlsx).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            {[
              { id: 'TAHUNAN' as ReportTahap, label: 'Tahunan / NPHD' },
              { id: 'TAHAP_1' as ReportTahap, label: 'Tahap I' },
              { id: 'TAHAP_2' as ReportTahap, label: 'Tahap II' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTahap(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                  tahap === opt.id ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handlePullAlokasi}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
            title="Salin nominal dari menu Alokasi Anggaran"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ambil dari Alokasi
          </button>

          <button
            type="button"
            disabled={saving || syncing}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Menyimpan...' : 'Simpan RKB'}
          </button>

          <button
            type="button"
            disabled={saving || syncing}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
            title="Simpan RKB sekaligus perbarui Sumber Dana & Alokasi Anggaran 8 Pos"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {syncing ? 'Menyinkron...' : 'Simpan & Sinkron ke Alokasi'}
          </button>

          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-800 hover:bg-emerald-900 disabled:opacity-60 text-white text-xs font-bold rounded-lg shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? 'Menyiapkan Excel...' : 'Download Excel (.xlsx)'}
          </button>
        </div>
      </div>

      {/* Zero Prior-Stage Remaining Funds Confirmation */}
      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>
            <strong>Aturan Khusus Madin Ula &amp; Wustha:</strong> Sisa dana dari tahap sebelumnya otomatis ditetapkan{' '}
            <strong className="font-mono">Rp. 0,-</strong> (tidak digabungkan ke RKB / Tahap berikutnya).
          </span>
        </div>
        <div className="font-mono font-bold text-emerald-900">
          Total RKB: {formatRupiah(data.total_rkb)}
        </div>
      </div>

      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}
      {ok && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{ok}</span>
        </div>
      )}

      {/* Sumber Dana (Sesuai Keputusan Dinas) & NPHD Header Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5">
          <FileSpreadsheet className="w-4 h-4 text-[#3B449B]" />
          <h2 className="text-sm font-bold text-slate-900">
            Pengaturan Sumber Dana (Sesuai Keputusan Dinas) &amp; Identitas NPHD
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Sumber Dana Cepat (Pilihan Keputusan Dinas)
            </label>
            <select
              value={
                data.sumber_dana_options.includes(data.sumber_dana) ? data.sumber_dana : '__CUSTOM__'
              }
              onChange={(e) => {
                if (e.target.value !== '__CUSTOM__') {
                  setData({ ...data, sumber_dana: e.target.value });
                }
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {data.sumber_dana_options.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
              <option value="__CUSTOM__">-- Tulis / Ubah Manual Sumber Dana Sesuai SK Dinas --</option>
            </select>
          </div>

          <div className="lg:col-span-6 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Teks Lengkap &quot;Pada Program/Kegiatan ...&quot; (Bisa Diedit Manual)
            </label>
            <input
              type="text"
              value={data.sumber_dana}
              onChange={(e) => setData({ ...data, sumber_dana: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              placeholder="Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta..."
            />
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Nomor Dinas (NPHD)</label>
            <input
              type="text"
              value={data.nomor_dinas}
              onChange={(e) => setData({ ...data, nomor_dinas: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Nomor Lembaga / SK</label>
            <input
              type="text"
              value={data.nomor_lembaga}
              onChange={(e) => setData({ ...data, nomor_lembaga: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">Tanggal NPHD</label>
            <input
              type="text"
              value={data.tanggal_naskah}
              onChange={(e) => setData({ ...data, tanggal_naskah: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {/* Pos 8 Ustadz Formula Helper */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2.5">
            <Calculator className="w-3.5 h-3.5 text-[#3B449B]" />
            Hitung Otomatis Pos 8 — Bantuan untuk Ustadz
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Lama (Bulan)</label>
              <input
                type="number"
                min={0}
                value={data.ustadz_bulan}
                onChange={(e) =>
                  updateUstadzCalc(
                    Number(e.target.value || 0),
                    data.ustadz_nominal,
                    data.ustadz_jumlah,
                    data.ustadz_manual_text
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Nominal / Bln (Rp)</label>
              <input
                type="number"
                min={0}
                value={data.ustadz_nominal}
                onChange={(e) =>
                  updateUstadzCalc(
                    data.ustadz_bulan,
                    Number(e.target.value || 0),
                    data.ustadz_jumlah,
                    data.ustadz_manual_text
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jumlah Ustadz (Orang)</label>
              <input
                type="number"
                min={0}
                value={data.ustadz_jumlah}
                onChange={(e) =>
                  updateUstadzCalc(
                    data.ustadz_bulan,
                    data.ustadz_nominal,
                    Number(e.target.value || 0),
                    data.ustadz_manual_text
                  )
                }
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Keterangan Rumus Custom (Opsional, kosongkan untuk otomatis)
              </label>
              <input
                type="text"
                value={data.ustadz_manual_text}
                onChange={(e) =>
                  updateUstadzCalc(
                    data.ustadz_bulan,
                    data.ustadz_nominal,
                    data.ustadz_jumlah,
                    e.target.value
                  )
                }
                placeholder={`${data.ustadz_bulan} bln x Rp. ${formatRpDot(data.ustadz_nominal)} x ${data.ustadz_jumlah} Orang`}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
            </div>
          </div>
        </div>
      </div>

      {/* WYSIWYG Excel Sheet Layout Matching Reference Image */}
      <div className="bg-white border border-slate-300 rounded-lg shadow-xs p-4 sm:p-6 overflow-x-auto">
        <div className="min-w-[820px] max-w-[1000px] mx-auto font-serif text-black">
          {/* Top-right Lampiran NPHD Block */}
          <div className="flex justify-end mb-4 text-[13px] leading-snug">
            <div className="w-[460px]">
              <div className="text-center">Lampiran Naskah Perjanjian Hibah Daerah</div>
              <div className="grid grid-cols-[90px_1fr] gap-2">
                <div className="text-right">Nomor</div>
                <div>: {data.nomor_dinas}</div>
              </div>
              <div className="grid grid-cols-[90px_1fr] gap-2">
                <div className="text-right">Nomor</div>
                <div>: {data.nomor_lembaga}</div>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-2">
                <div className="text-right">Tanggal</div>
                <div>: {data.tanggal_naskah}</div>
              </div>
            </div>
          </div>

          {/* Centered Title Header with Red Institution & Address */}
          <div className="text-center space-y-0.5 mb-4 text-[13.5px] leading-snug">
            <div>RENCANA KEBUTUHAN BIAYA</div>
            <div>Pada Program/Kegiatan {data.sumber_dana}</div>
            <div className="text-[#FF0000] uppercase">{data.nama_madrasah_display}</div>
            <div className="text-[#FF0000] uppercase">{data.alamat_display}</div>
            <div>Tahun Anggaran {data.tahun}</div>
          </div>

          {/* Main 4-Column Editable Table Matching Reference Image */}
          <table className="w-full border-collapse border border-black text-[12.5px]">
            <thead>
              <tr className="border-b-2 border-black">
                <th className="border border-black px-2 py-2 text-center font-bold w-11">No.</th>
                <th className="border border-black px-2 py-2 text-center font-bold">Rincian Program/Kegiatan</th>
                <th className="border border-black px-2 py-2 text-center font-bold w-48">
                  Rencana Kebutuhan Biaya
                  <br />
                  (Rp)
                </th>
                <th className="border border-black px-2 py-2 text-center font-bold w-44">Keterangan</th>
                {onRealize && (
                  <th className="border border-black px-2 py-2 text-center font-bold w-44 font-sans text-xs bg-slate-50">
                    Realisasi &amp; Aksi
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-black px-2 py-1.5 text-center align-middle">A.</td>
                <td className="border border-black px-2 py-1.5">Bantuan untuk santri dipergunakan :</td>
                <td className="border border-black px-2 py-1.5" />
                <td className="border border-black px-2 py-1.5" />
                {onRealize && <td className="border border-black px-2 py-1.5 bg-slate-50" />}
              </tr>
              {data.items.map((item, idx) => {
                const realisasi = Number(item.realisasi || 0);
                const sisaPagu = item.sisa_pagu !== undefined ? item.sisa_pagu : Number(item.jumlah || 0) - realisasi;
                return (
                  <tr key={`${item.no}-${idx}`} className="hover:bg-amber-50/40">
                    <td className="border border-black px-2 py-1.5 text-center align-middle">{item.no}.</td>
                    <td className="border border-black px-2 py-1.5 align-middle">
                      <textarea
                        rows={item.uraian.length > 160 ? 4 : item.uraian.length > 85 ? 3 : item.no === 8 ? 1 : 2}
                        value={item.uraian}
                        onChange={(e) => updateItem(item.no, { uraian: e.target.value })}
                        className="w-full bg-transparent resize-y focus:outline-none focus:bg-yellow-50 px-1 py-0.5 leading-snug"
                      />
                    </td>
                    <td className="border border-black px-2 py-1.5 align-middle">
                      <div className="flex items-center justify-between gap-2">
                        {item.no <= 7 ? (
                          <span className="text-slate-700 select-none shrink-0">Rp</span>
                        ) : (
                          <span className="shrink-0" />
                        )}
                        <input
                          type="number"
                          min={0}
                          value={item.jumlah === 0 ? '' : item.jumlah}
                          onChange={(e) => updateItem(item.no, { jumlah: Math.max(0, Math.round(Number(e.target.value || 0))) })}
                          placeholder="0"
                          className="w-full text-right bg-transparent font-serif focus:outline-none focus:bg-yellow-50 px-1 py-0.5 tabular-nums"
                        />
                      </div>
                      {item.jumlah > 0 && item.no <= 7 && (
                        <div className="text-[10.5px] text-slate-500 text-right font-sans">
                          Rp {formatRpDot(item.jumlah)}
                        </div>
                      )}
                    </td>
                    <td className="border border-black px-2 py-1.5 align-middle">
                      <input
                        type="text"
                        value={item.keterangan}
                        onChange={(e) => updateItem(item.no, { keterangan: e.target.value })}
                        placeholder="(Isi keterangan opsional)"
                        className="w-full bg-transparent focus:outline-none focus:bg-yellow-50 px-1 py-0.5 text-[12px]"
                      />
                    </td>
                    {onRealize && (
                      <td className="border border-black px-2 py-1.5 align-middle font-sans text-[11px] bg-slate-50/70">
                        <div className="flex items-center justify-between gap-1 text-slate-600">
                          <span>Terealisasi:</span>
                          <span className="font-mono font-semibold text-emerald-800">{formatRupiah(realisasi)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <span className="text-slate-600">Sisa:</span>
                          <span className={`font-mono font-bold ${sisaPagu < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                            {formatRupiah(sisaPagu)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={realizingNo === item.no}
                          onClick={() => handleRealizeItem(item)}
                          className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 bg-[#3B449B] hover:bg-[#2F3782] text-white text-[11px] font-semibold rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <ArrowUpRight className="w-3 h-3" />
                          {realizingNo === item.no ? 'Menyiapkan...' : 'Realisasikan'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              <tr>
                <td className="border border-black px-2 py-2" />
                <td className="border border-black px-2 py-2 text-center font-bold">JUMLAH</td>
                <td className="border border-black px-2 py-2 text-right font-bold tabular-nums">
                  <div>{data.total_rkb}</div>
                  <div className="text-[10.5px] font-sans font-semibold text-emerald-900">
                    ({formatRupiah(data.total_rkb)})
                  </div>
                </td>
                <td className="border border-black px-2 py-2" />
                {onRealize && <td className="border border-black px-2 py-2 bg-slate-50" />}
              </tr>
            </tbody>
          </table>

          {/* Signature Block (Pihak Kedua & Pihak Kesatu) */}
          <div className="grid grid-cols-2 gap-8 mt-8 text-[13px] text-center">
            <div className="space-y-1">
              <div>Pihak Kedua</div>
              <input
                type="text"
                value={data.pihak_kedua_jabatan}
                onChange={(e) => setData({ ...data, pihak_kedua_jabatan: e.target.value })}
                className="w-full text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <input
                type="text"
                value={data.pihak_kedua_lembaga}
                onChange={(e) => setData({ ...data, pihak_kedua_lembaga: e.target.value })}
                className="w-full text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <div className="h-14" />
              <input
                type="text"
                value={data.pihak_kedua_nama}
                onChange={(e) => setData({ ...data, pihak_kedua_nama: e.target.value })}
                className="w-full text-center font-bold uppercase bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
            </div>

            <div className="space-y-1">
              <div>Pihak Kesatu</div>
              <input
                type="text"
                value={data.pihak_kesatu_jabatan}
                onChange={(e) => setData({ ...data, pihak_kesatu_jabatan: e.target.value })}
                className="w-full text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <input
                type="text"
                value={data.pihak_kesatu_instansi}
                onChange={(e) => setData({ ...data, pihak_kesatu_instansi: e.target.value })}
                className="w-full text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <div className="h-14" />
              <input
                type="text"
                value={data.pihak_kesatu_nama}
                onChange={(e) => setData({ ...data, pihak_kesatu_nama: e.target.value })}
                className="w-full text-center font-bold bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <input
                type="text"
                value={data.pihak_kesatu_pangkat}
                onChange={(e) => setData({ ...data, pihak_kesatu_pangkat: e.target.value })}
                className="w-full text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
              />
              <div className="flex items-center justify-center gap-1">
                <span>NIP</span>
                <input
                  type="text"
                  value={data.pihak_kesatu_nip}
                  onChange={(e) => setData({ ...data, pihak_kesatu_nip: e.target.value })}
                  className="w-44 text-center bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-slate-600"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
