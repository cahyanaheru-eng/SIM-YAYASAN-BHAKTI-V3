import React, { useEffect, useState } from 'react';
import { Printer, FileText, Plus, Eye, X, Edit3, Trash2, Lock } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatRupiah, formatRupiahKwitansi, formatTanggalID, formatTanggalSlash } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import { isDateInTahap1, TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { JenjangInfo, ProfilMadrasah, TransaksiRow } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import { RowActionMenu, type RowActionItem } from './RowActionMenu';

export function KwitansiView({ activeJenjang, onChanged }: { activeJenjang?: JenjangInfo; onChanged: () => void }) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [list, setList] = useState<any[]>([]);
  const [trxs, setTrxs] = useState<TransaksiRow[]>([]);
  const [profil, setProfil] = useState<ProfilMadrasah | null>(null);
  const [selectedTrx, setSelectedTrx] = useState('');
  const [paper, setPaper] = useState<'F4'>('F4');
  const [preview, setPreview] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    const [k, t, p] = await Promise.all([
      apiFetch(`/api/kwitansi?tahap=${activeStage}`),
      apiFetch<TransaksiRow[]>(`/api/transaksi?tahap=${activeStage}`),
      apiFetch<ProfilMadrasah>('/api/profil'),
    ]);
    setList(k);
    setTrxs(
      t.filter((x) => x.status !== 'DIBATALKAN' && !x.kwitansi_id && (!onlyTahap2 || !isDateInTahap1(x.tanggal, tahun)))
    );
    setProfil(p);
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter, onlyTahap2]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!selectedTrx) return;
    try {
      await apiFetch('/api/kwitansi', {
        method: 'POST',
        body: JSON.stringify({ transaksi_id: Number(selectedTrx), ukuran_kertas: paper }),
      });
      setSelectedTrx('');
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setErr('');
    try {
      await apiFetch(`/api/kwitansi/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nomor_kwitansi: editing.nomor_kwitansi,
          tanggal: editing.tanggal,
          diterima_dari: editing.diterima_dari,
          untuk_pembayaran: editing.untuk_pembayaran,
          nama_penerima: editing.nama_penerima,
          jumlah_angka: Number(editing.jumlah_angka),
          ukuran_kertas: editing.ukuran_kertas,
        }),
      });
      setEditing(null);
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const handleDelete = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/kwitansi/${id}`, { method: 'DELETE' });
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menghapus kwitansi.');
    }
  };

  const changePaper = async (id: number, ukuran: string) => {
    setErr('');
    try {
      await apiFetch(`/api/kwitansi/${id}/paper`, {
        method: 'PUT',
        body: JSON.stringify({ ukuran_kertas: ukuran }),
      });
      load();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengubah ukuran kertas.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Generator Kwitansi BOS</h1>
          <p className="text-xs text-slate-500 mt-1">
            Terhubung langsung ke transaksi. Format Kwitansi resmi tanpa kop lembaga, terbilang otomatis, kertas F4 (215 × 330 mm).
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

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Generator Kwitansi BOS" />}

      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{err}</div>}

      <form onSubmit={handleGenerate} className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">Pilih Transaksi Belum Punya Kwitansi</label>
          <select
            value={selectedTrx}
            onChange={(e) => setSelectedTrx(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            required
          >
            <option value="">-- Pilih Transaksi --</option>
            {trxs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nomor_transaksi} · {formatTanggalID(t.tanggal)} · {t.uraian} ({formatRupiah(t.total_dibayar)})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Ukuran Kertas</label>
          <select
            value={paper}
            onChange={(e) => setPaper(e.target.value as 'F4')}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="F4">F4 (215 × 330 mm)</option>
          </select>
        </div>
        <div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
          >
            <Plus className="w-4 h-4" />
            Terbitkan Kwitansi
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto overflow-y-auto max-h-[72vh] shadow-xs">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
            <tr>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">No. Kwitansi</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Tanggal</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[250px] max-w-[360px]">Untuk Pembayaran</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[140px] max-w-[190px]">Penerima</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Kertas</th>
              <th className="text-right px-3 py-3 font-semibold whitespace-nowrap">Jumlah</th>
              <th className="sticky right-0 z-20 bg-slate-50 text-right px-3 py-3 font-semibold whitespace-nowrap w-[178px] shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.2)]">
                Aksi
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {list.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada kwitansi diterbitkan.
                </td>
              </tr>
            ) : (
              list.map((k) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(k.tanggal, tahun);
                const moreItems: RowActionItem[] = isLockedRow
                  ? []
                  : [
                      {
                        label: 'Edit Kwitansi',
                        icon: <Edit3 className="w-3.5 h-3.5" />,
                        onClick: () => setEditing({ ...k }),
                      },
                      {
                        label: 'Hapus Kwitansi',
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        tone: 'danger',
                        onClick: () => handleDelete(k.id),
                      },
                    ];
                return (
                <tr key={k.id} className="group hover:bg-slate-50 align-top">
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-emerald-900 whitespace-nowrap">{k.nomor_kwitansi}</td>
                  <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(k.tanggal)}</td>
                  <td className="px-3 py-2.5 min-w-[250px] max-w-[360px]">
                    <div className="text-slate-900 font-medium text-xs leading-snug line-clamp-2 break-words" title={k.untuk_pembayaran}>
                      {k.untuk_pembayaran}
                    </div>
                    <div className="text-[11px] text-slate-500 italic line-clamp-1 mt-0.5" title={k.jumlah_terbilang}>
                      {k.jumlah_terbilang}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-700 min-w-[140px] max-w-[190px]">
                    <div className="line-clamp-2 leading-snug" title={k.nama_penerima}>{k.nama_penerima}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <select
                      value="F4"
                      disabled={isLockedRow}
                      onChange={(e) => changePaper(k.id, e.target.value)}
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white disabled:bg-slate-50"
                    >
                      <option value="F4">F4</option>
                    </select>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap">
                    {formatRupiah(k.jumlah_angka)}
                  </td>
                  <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPreview(k)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-slate-300 bg-white rounded hover:bg-slate-50"
                      >
                        <Eye className="w-3.5 h-3.5" /> Preview
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(
                            withJenjang(`/api/kwitansi/${k.id}/pdf`),
                            `kwitansi-${(k.nomor_kwitansi || String(k.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold bg-emerald-900 text-white rounded hover:bg-emerald-800"
                      >
                        <Printer className="w-3.5 h-3.5" /> PDF
                      </button>
                      {isLockedRow ? (
                        <span className="inline-flex items-center px-1.5 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded" title="Arsip">
                          <Lock className="w-3 h-3" />
                        </span>
                      ) : (
                        <RowActionMenu items={moreItems} />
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

      {/* Edit Kwitansi Modal */}
      {editing && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleUpdate} className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Edit Kwitansi</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Nomor Kwitansi</label>
                <input
                  type="text"
                  value={editing.nomor_kwitansi}
                  onChange={(e) => setEditing({ ...editing, nomor_kwitansi: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Tanggal</label>
                <input
                  type="date"
                  min={allowedMin}
                  max={allowedMax}
                  value={editing.tanggal}
                  onChange={(e) => setEditing({ ...editing, tanggal: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  required
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Telah Diterima Dari</label>
                <input
                  type="text"
                  value={editing.diterima_dari}
                  onChange={(e) => setEditing({ ...editing, diterima_dari: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                  required
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Untuk Pembayaran</label>
                <input
                  type="text"
                  value={editing.untuk_pembayaran}
                  onChange={(e) => setEditing({ ...editing, untuk_pembayaran: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nama Penerima</label>
                <input
                  type="text"
                  value={editing.nama_penerima}
                  onChange={(e) => setEditing({ ...editing, nama_penerima: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nominal (Rp)</label>
                <input
                  type="number"
                  value={editing.jumlah_angka}
                  onChange={(e) => setEditing({ ...editing, jumlah_angka: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg">
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live Kwitansi Preview Modal */}
      {preview && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 no-print">
              <span className="text-sm font-bold text-slate-900">
                Preview Kwitansi ({preview.ukuran_kertas}) — {preview.nomor_kwitansi}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cetak Langsung
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/kwitansi/${preview.id}/pdf`),
                      `kwitansi-${(preview.nomor_kwitansi || String(preview.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                    )
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-emerald-900 text-white rounded-lg"
                >
                  Unduh PDF
                </button>
                <button onClick={() => setPreview(null)} className="p-1 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Formal Indonesian Kwitansi Layout (Tanpa Kop Lembaga) */}
            <div
              className="p-2 bg-white text-slate-900"
              style={{ border: '1.5px dashed #1e293b' }}
            >
              {/* Header Box */}
              <div className="border border-slate-800 px-5 py-3 flex items-center justify-between mb-1.5">
                <div className="w-36" />
                <div className="text-center font-serif text-3xl font-bold tracking-widest text-slate-900">
                  KWITANSI
                </div>
                <div className="w-44 text-xs italic space-y-0.5 text-slate-900">
                  <div>No. {preview.nomor_kwitansi}</div>
                  <div>Kode : {preview.kode_rekening || ''}</div>
                </div>
              </div>

              {/* Body Box */}
              <div className="border border-slate-800 px-6 py-5 space-y-3.5 text-sm">
                <div className="grid grid-cols-12 items-baseline">
                  <div className="col-span-3 font-bold italic text-slate-900">Telah diterima dari</div>
                  <div className="col-span-9 border-b border-slate-900 pb-0.5 text-slate-900">
                    : {preview.diterima_dari}
                  </div>
                </div>

                <div className="grid grid-cols-12 items-center">
                  <div className="col-span-3 font-bold italic text-slate-900">Uang sejumlah</div>
                  <div className="col-span-9 pl-1">
                    <div
                      className="px-3 py-1 italic text-slate-900 border-y border-blue-600"
                      style={{
                        transform: 'skewX(-12deg)',
                        backgroundImage:
                          'repeating-linear-gradient(to bottom, #2563eb 0px, #2563eb 1px, transparent 1px, transparent 3px)',
                      }}
                    >
                      <span style={{ display: 'inline-block', transform: 'skewX(12deg)' }}>
                        : {preview.jumlah_terbilang}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-12 items-start">
                  <div className="col-span-3 font-bold italic text-slate-900">Untuk pembayaran</div>
                  <div className="col-span-9 flex gap-1.5 text-slate-900 leading-relaxed">
                    <span>:</span>
                    <div>
                      <div>{preview.untuk_pembayaran}</div>
                      {Number(preview.has_nota || 0) > 0 &&
                        !String(preview.untuk_pembayaran || '').toLowerCase().includes('nota') && (
                          <div className="mt-0.5">Nota Terlampir</div>
                        )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-12 items-center pt-1">
                  <div className="col-span-3 font-bold italic text-slate-900">Nominal</div>
                  <div className="col-span-9 pl-1">
                    <div
                      className="inline-block min-w-[200px] px-3 py-1 font-bold italic text-slate-900 border-y border-blue-600"
                      style={{
                        transform: 'skewX(-12deg)',
                        backgroundImage:
                          'repeating-linear-gradient(to bottom, #2563eb 0px, #2563eb 1px, transparent 1px, transparent 3px)',
                      }}
                    >
                      <span style={{ display: 'inline-block', transform: 'skewX(12deg)' }}>
                        : {formatRupiahKwitansi(preview.jumlah_angka)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 pt-5 text-xs text-center text-slate-900">
                  <div>
                    <div>Menyetujui,</div>
                    <div>
                      {terms.isPkbm
                        ? 'Ketua PKBM,'
                        : String(profil?.nama_madrasah || '').toUpperCase().includes('SMK')
                          ? 'Kepala Sekolah,'
                          : String(profil?.nama_madrasah || '').toUpperCase().includes('PKBM')
                            ? 'Ketua PKBM,'
                            : String(profil?.nama_madrasah || '').toUpperCase().includes('PESANTREN') ||
                                String(profil?.nama_madrasah || '').toUpperCase().includes('PONPES')
                              ? 'Pimpinan Ponpes,'
                              : String(profil?.nama_madrasah || '').toUpperCase().includes('MTS') ||
                                  String(profil?.nama_madrasah || '').toUpperCase().includes('MA ')
                                ? 'Kepala Madrasah,'
                                : 'Kepala Madin,'}
                    </div>
                    <div className="h-14" />
                    <div className="font-bold underline uppercase">
                      {profil?.nama_kepala || '( ........................ )'}
                    </div>
                  </div>
                  <div>
                    <div>
                      {profil?.kabupaten || profil?.kecamatan || terms.lembaga}, {formatTanggalSlash(preview.tanggal)}
                    </div>
                    <div>{terms.isPkbm ? 'Bendahara BOSP,' : 'Bendahara BOS,'}</div>
                    <div className="h-14" />
                    <div className="font-bold underline uppercase">
                      {profil?.nama_bendahara || '( ........................ )'}
                    </div>
                  </div>
                  <div>
                    <div>
                      {profil?.kabupaten || profil?.kecamatan || 'Madrasah'}, {formatTanggalSlash(preview.tanggal)}
                    </div>
                    <div>Penerima</div>
                    <div className="h-14" />
                    <div className={`font-bold uppercase ${preview.nama_penerima ? 'underline' : ''}`}>
                      {preview.nama_penerima || '____________________'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotaPembelianView({ onChanged }: { onChanged: () => void }) {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [list, setList] = useState<any[]>([]);
  const [trxs, setTrxs] = useState<TransaksiRow[]>([]);
  const [selectedTrx, setSelectedTrx] = useState('');
  const [paper, setPaper] = useState<'F4' | 'THERMAL_58' | 'THERMAL_80'>('F4');
  const [editing, setEditing] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    const [n, t] = await Promise.all([
      apiFetch(`/api/nota?tahap=${activeStage}`),
      apiFetch<TransaksiRow[]>(`/api/transaksi?jenis=PENGELUARAN&tahap=${activeStage}`),
    ]);
    setList(n);
    setTrxs(
      t.filter((x) => x.status !== 'DIBATALKAN' && !x.nota_id && (!onlyTahap2 || !isDateInTahap1(x.tanggal, tahun)))
    );
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter, onlyTahap2]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!selectedTrx) return;
    try {
      await apiFetch('/api/nota', {
        method: 'POST',
        body: JSON.stringify({ transaksi_id: Number(selectedTrx), ukuran_kertas: paper }),
      });
      setSelectedTrx('');
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setErr('');
    try {
      await apiFetch(`/api/nota/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nomor_nota: editing.nomor_nota,
          tanggal: editing.tanggal,
          nama_toko: editing.nama_toko,
          alamat_toko: editing.alamat_toko,
          nama_pembeli: editing.nama_pembeli,
          ukuran_kertas: editing.ukuran_kertas,
        }),
      });
      setEditing(null);
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const handleDelete = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/nota/${id}`, { method: 'DELETE' });
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menghapus salinan nota.');
    }
  };

  const changePaper = async (id: number, ukuran: string) => {
    setErr('');
    try {
      await apiFetch(`/api/nota/${id}/paper`, {
        method: 'PUT',
        body: JSON.stringify({ ukuran_kertas: ukuran }),
      });
      load();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengubah ukuran kertas.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Salinan Nota Pembelian</h1>
          <p className="text-xs text-slate-500 mt-1">
            Dokumen hasil aplikasi bertanda resmi sebagai salinan rincian transaksi internal (bukan pengganti nota asli pemasok). Mendukung F4 (215 × 330 mm), Thermal 58 mm, dan Thermal 80 mm.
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

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Salinan Nota Pembelian" />}

      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{err}</div>}

      <form onSubmit={handleGenerate} className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">Pilih Transaksi Pengeluaran</label>
          <select
            value={selectedTrx}
            onChange={(e) => setSelectedTrx(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            required
          >
            <option value="">-- Pilih Transaksi --</option>
            {trxs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nomor_transaksi} · {t.nama_penerima} · {formatRupiah(t.total_dibayar)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Ukuran Kertas</label>
          <select
            value={paper}
            onChange={(e) => setPaper(e.target.value as any)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="F4">F4 (215 × 330 mm)</option>
            <option value="THERMAL_58">Thermal 58 mm</option>
            <option value="THERMAL_80">Thermal 80 mm</option>
          </select>
        </div>
        <div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
          >
            <FileText className="w-4 h-4" />
            Buat Salinan Nota
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto overflow-y-auto max-h-[72vh] shadow-xs">
        <table className="w-full min-w-[800px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
            <tr>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">No. Nota</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Tanggal</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[200px] max-w-[300px]">Toko / Pemasok</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Ref. Transaksi</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap">Ukuran Kertas</th>
              <th className="text-right px-3 py-3 font-semibold whitespace-nowrap">Total</th>
              <th className="sticky right-0 z-20 bg-slate-50 text-right px-3 py-3 font-semibold whitespace-nowrap w-[124px] shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.2)]">
                Aksi
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {list.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada salinan nota yang diterbitkan.
                </td>
              </tr>
            ) : (
              list.map((n) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(n.tanggal, tahun);
                const moreItems: RowActionItem[] = isLockedRow
                  ? []
                  : [
                      {
                        label: 'Edit Nota',
                        icon: <Edit3 className="w-3.5 h-3.5" />,
                        onClick: () => setEditing({ ...n }),
                      },
                      {
                        label: 'Hapus Nota',
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        tone: 'danger',
                        onClick: () => handleDelete(n.id),
                      },
                    ];
                return (
                <tr key={n.id} className="group hover:bg-slate-50 align-top">
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-emerald-900 whitespace-nowrap">{n.nomor_nota}</td>
                  <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(n.tanggal)}</td>
                  <td className="px-3 py-2.5 min-w-[200px] max-w-[300px]">
                    <div className="font-medium text-slate-900 text-xs line-clamp-2 leading-snug" title={n.nama_toko}>
                      {n.nama_toko}
                    </div>
                    <div className="text-[11px] text-amber-800">Salinan rincian internal aplikasi</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">{n.nomor_transaksi}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <select
                      value={n.ukuran_kertas === 'THERMAL_58' || n.ukuran_kertas === 'THERMAL_80' ? n.ukuran_kertas : 'F4'}
                      disabled={isLockedRow}
                      onChange={(e) => changePaper(n.id, e.target.value)}
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white disabled:bg-slate-50"
                    >
                      <option value="F4">F4</option>
                      <option value="THERMAL_58">Thermal 58 mm</option>
                      <option value="THERMAL_80">Thermal 80 mm</option>
                    </select>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap">{formatRupiah(n.total)}</td>
                  <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(
                            withJenjang(`/api/nota/${n.id}/pdf`),
                            `nota-${(n.nomor_nota || String(n.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-900 text-white rounded hover:bg-emerald-800"
                      >
                        <Printer className="w-3.5 h-3.5" /> PDF
                      </button>
                      {isLockedRow ? (
                        <span className="inline-flex items-center px-1.5 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded" title="Arsip">
                          <Lock className="w-3 h-3" />
                        </span>
                      ) : (
                        <RowActionMenu items={moreItems} />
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

      {/* Edit Nota Modal */}
      {editing && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleUpdate} className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Edit Salinan Nota</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Nomor Nota</label>
                <input
                  type="text"
                  value={editing.nomor_nota}
                  onChange={(e) => setEditing({ ...editing, nomor_nota: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Tanggal</label>
                <input
                  type="date"
                  min={allowedMin}
                  max={allowedMax}
                  value={editing.tanggal}
                  onChange={(e) => setEditing({ ...editing, tanggal: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  required
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Nama Toko / Pemasok</label>
                <input
                  type="text"
                  value={editing.nama_toko}
                  onChange={(e) => setEditing({ ...editing, nama_toko: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                  required
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Alamat Toko</label>
                <input
                  type="text"
                  value={editing.alamat_toko || ''}
                  onChange={(e) => setEditing({ ...editing, alamat_toko: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-semibold mb-1">Nama Pembeli (Madrasah)</label>
                <input
                  type="text"
                  value={editing.nama_pembeli || ''}
                  onChange={(e) => setEditing({ ...editing, nama_pembeli: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg">
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
