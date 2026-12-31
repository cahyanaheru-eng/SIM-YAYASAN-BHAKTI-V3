import React, { useEffect, useState } from 'react';
import { Check, X, Upload, CheckCircle2, AlertTriangle, Plus, Trash2, Lock } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, uploadFile } from '../lib/api';
import { formatRupiah, formatTanggalID } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import {
  getEffectiveDefaultDate,
  isDateInTahap1,
  TahapModeBanner,
  useTahapStatus,
} from '../lib/tahapLifecycle';
import type { AuthUser, KonfigurasiPajak, TransaksiRow } from '../types';

export function PerpajakanView({ user, onChanged }: { user: AuthUser; onChanged: () => void }) {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<'AUTO' | ReportTahap>('AUTO');
  const activeStage: ReportTahap =
    tahapFilter === 'AUTO' ? (onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN') : tahapFilter;
  const [rows, setRows] = useState<any[]>([]);
  const [configs, setConfigs] = useState<KonfigurasiPajak[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [setorForm, setSetorForm] = useState({
    nomor_bukti_setor: '',
    tanggal_setor: getEffectiveDefaultDate(tahun, onlyTahap2),
    file_bukti: '',
  });
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [massalOpen, setMassalOpen] = useState(false);
  const [massalSaving, setMassalSaving] = useState(false);
  const [massalForm, setMassalForm] = useState({
    nomor_bukti_setor: '',
    tanggal_setor: getEffectiveDefaultDate(tahun, onlyTahap2),
    file_bukti: '',
  });
  const [massalNotice, setMassalNotice] = useState('');
  const [newTax, setNewTax] = useState({ kode_pajak: '', nama_pajak: '', tarif_persen: '11', keterangan: '' });
  const [err, setErr] = useState('');
  const canConfigTax = user.role === 'SUPER_ADMIN_YAYASAN' || user.role === 'ADMIN' || user.role === 'BENDAHARA';
  const allowedMin = onlyTahap2 ? `${tahun}-07-01` : `${tahun}-01-01`;
  const allowedMax = `${tahun}-12-31`;

  const load = async (stageOverride?: ReportTahap) => {
    const stage = stageOverride || activeStage;
    const d = await apiFetch(`/api/pajak?tahap=${stage}`);
    setRows(d.rows || []);
    setConfigs(d.configs || []);
    setSelectedIds([]);
  };

  useEffect(() => {
    load(activeStage);
  }, [activeStage, onlyTahap2]);

  useEffect(() => {
    if (onlyTahap2) {
      setSetorForm((f) => ({
        ...f,
        tanggal_setor: isDateInTahap1(f.tanggal_setor, tahun) ? `${tahun}-07-01` : f.tanggal_setor,
      }));
      setMassalForm((f) => ({
        ...f,
        tanggal_setor: isDateInTahap1(f.tanggal_setor, tahun) ? `${tahun}-07-01` : f.tanggal_setor,
      }));
    }
  }, [onlyTahap2, tahun]);

  const selectableRows = rows.filter(
    (r) => !(onlyTahap2 && isDateInTahap1(r.tanggal, tahun)) && r.status_pembayaran !== 'SUDAH_SETOR'
  );
  const allSelectableChecked =
    selectableRows.length > 0 && selectableRows.every((r) => selectedIds.includes(r.id));
  const selectedRows = rows.filter((r) => selectedIds.includes(r.id));
  const selectedNominalTotal = selectedRows.reduce((s, r) => s + Number(r.jumlah_pajak || 0), 0);

  const toggleSelectRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllUnpaid = () => {
    if (allSelectableChecked) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableRows.map((r) => r.id));
    }
  };

  const handleSetorMassal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setErr('Pilih minimal satu baris pajak yang belum disetor.');
      return;
    }
    if (!massalForm.nomor_bukti_setor.trim()) {
      setErr('Masukkan Nomor Bukti Setor / NTPN terlebih dahulu.');
      return;
    }
    setErr('');
    setMassalNotice('');
    setMassalSaving(true);
    try {
      const res = await apiFetch<{
        updated_count?: number;
        settled_count?: number;
        total_nominal?: number;
        total_setor?: number;
        nomor_bukti_setor: string;
      }>('/api/pajak/setor-massal', {
        method: 'POST',
        body: JSON.stringify({
          pajak_ids: selectedIds,
          nomor_bukti_setor: massalForm.nomor_bukti_setor.trim(),
          tanggal_setor: massalForm.tanggal_setor,
          file_bukti: massalForm.file_bukti,
        }),
      });
      const countSetor = Number(res.updated_count ?? res.settled_count ?? 0);
      const nomSetor = Number(res.total_nominal ?? res.total_setor ?? 0);
      setMassalNotice(
        `Berhasil menyetor massal ${countSetor} pajak sekaligus (Total ${formatRupiah(
          nomSetor
        )}) dengan NTPN ${res.nomor_bukti_setor}.`
      );
      setMassalOpen(false);
      setMassalForm((f) => ({ ...f, nomor_bukti_setor: '', file_bukti: '' }));
      await load();
      onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Gagal melakukan setor pajak massal.');
    } finally {
      setMassalSaving(false);
    }
  };

  const handleUploadBuktiMassal = async (file?: File) => {
    if (!file) return;
    setErr('');
    try {
      const res = await uploadFile(file, 'pajak');
      setMassalForm((f) => ({ ...f, file_bukti: res.lokasi_file }));
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah bukti setor massal.');
    }
  };

  const handleSetor = async (id: number) => {
    setErr('');
    setMassalNotice('');
    try {
      await apiFetch(`/api/pajak/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...setorForm,
          status_pembayaran: 'SUDAH_SETOR',
        }),
      });
      setEditId(null);
      await load();
      onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menyimpan setoran pajak.');
    }
  };

  const handleUploadBuktiSetor = async (file?: File) => {
    if (!file) return;
    setErr('');
    try {
      const res = await uploadFile(file, 'pajak');
      setSetorForm((f) => ({ ...f, file_bukti: res.lokasi_file }));
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah bukti setor.');
    }
  };

  const handleUpdateRate = async (c: KonfigurasiPajak, newRate: number) => {
    setErr('');
    try {
      await apiFetch(`/api/pajak/config/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...c, tarif_persen: newRate }),
      });
      load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal memperbarui tarif pajak.');
    }
  };

  const handleAddTaxType = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/pajak/config', {
        method: 'POST',
        body: JSON.stringify({ ...newTax, tarif_persen: Number(newTax.tarif_persen) }),
      });
      setNewTax({ kode_pajak: '', nama_pajak: '', tarif_persen: '0', keterangan: '' });
      load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menambah jenis pajak.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pengelolaan Pajak BOS</h1>
          <p className="text-xs text-slate-500 mt-1">
            Catat pemungutan, penyetoran (NTPN/Bukti Setor), dan sesuaikan tarif pajak sesuai ketentuan perpajakan yang berlaku.
          </p>
        </div>
        <div className="inline-flex border border-slate-300 rounded bg-white overflow-hidden text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_2')}
            className={`px-3 py-1.5 ${
              activeStage === 'TAHAP_2' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tahap II (Jul–Des)
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_1')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHAP_1' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Arsip Tahap I
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHUNAN')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHUNAN' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Semua Tahunan
          </button>
        </div>
      </div>

      <TahapModeBanner status={tahapStatus} />

      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>
      )}
      {massalNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span className="font-medium">{massalNotice}</span>
          <button type="button" onClick={() => setMassalNotice('')} className="text-emerald-700 hover:text-emerald-950">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Configurable Tax Rates */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Konfigurasi Tarif Pajak Berlaku</h2>
            <p className="text-xs text-slate-500">Tarif tidak bersifat permanen dan dapat diperbarui oleh Admin atau Bendahara.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {configs.map((c) => (
            <div key={c.id} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-900">{c.nama_pajak}</div>
                <div className="text-[11px] font-mono text-slate-500">{c.kode_pajak}</div>
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.1"
                  defaultValue={c.tarif_persen}
                  disabled={!canConfigTax}
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (v !== c.tarif_persen) handleUpdateRate(c, v);
                  }}
                  className="w-16 px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded bg-white"
                />
                <span className="text-xs text-slate-600">%</span>
              </div>
            </div>
          ))}
        </div>

        {canConfigTax && (
          <form onSubmit={handleAddTaxType} className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kode Pajak</label>
              <input
                type="text"
                value={newTax.kode_pajak}
                onChange={(e) => setNewTax({ ...newTax, kode_pajak: e.target.value })}
                placeholder="PPH_4_2"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                required
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Jenis Pajak</label>
              <input
                type="text"
                value={newTax.nama_pajak}
                onChange={(e) => setNewTax({ ...newTax, nama_pajak: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Tarif (%)</label>
              <input
                type="number"
                step="0.1"
                value={newTax.tarif_persen}
                onChange={(e) => setNewTax({ ...newTax, tarif_persen: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                required
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded hover:bg-emerald-800"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah Jenis Pajak
            </button>
          </form>
        )}
      </div>

      {/* Setor Pajak Massal Bar (1 NTPN untuk beberapa transaksi) */}
      {canConfigTax && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-bold text-slate-900">Setor Pajak Massal (1 Kode NTPN)</span>
              <span className="text-slate-500">
                Centang beberapa transaksi pajak belum disetor pada tabel di bawah untuk disetorkan sekaligus dalam 1 kode NTPN / Billing.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectableRows.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllUnpaid}
                  className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded hover:bg-slate-50 text-slate-700 whitespace-nowrap"
                >
                  {allSelectableChecked
                    ? 'Batal Pilih Semua'
                    : `Pilih Semua Belum Disetor (${selectableRows.length})`}
                </button>
              )}
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => setMassalOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Setor Massal Terpilih ({selectedIds.length})
              </button>
            </div>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-indigo-50 border border-indigo-200 rounded text-xs">
              <span className="text-indigo-950 font-medium">
                {selectedIds.length} objek pajak dipilih untuk penyetoran gabungan.
              </span>
              <span className="font-mono tabular-nums font-bold text-[#3B449B]">
                Total Setoran NTPN: {formatRupiah(selectedNominalTotal)}
              </span>
            </div>
          )}

          {massalOpen && selectedIds.length > 0 && (
            <form
              onSubmit={handleSetorMassal}
              className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end pt-2 border-t border-slate-200 bg-slate-50 p-3 rounded"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode NTPN / Bukti Setor Gabungan *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: 1A2B3C4D5E6F7G8H"
                  value={massalForm.nomor_bukti_setor}
                  onChange={(e) => setMassalForm({ ...massalForm, nomor_bukti_setor: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Setor *</label>
                <input
                  type="date"
                  required
                  min={allowedMin}
                  max={allowedMax}
                  value={massalForm.tanggal_setor}
                  onChange={(e) => setMassalForm({ ...massalForm, tanggal_setor: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Upload Bukti BPN/NTPN</label>
                <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded cursor-pointer hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5" />
                  {massalForm.file_bukti ? 'File Terpilih' : 'Pilih File'}
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => handleUploadBuktiMassal(e.target.files?.[0])}
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={massalSaving}
                  className="flex-1 px-4 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded hover:bg-emerald-800 disabled:opacity-50"
                >
                  {massalSaving ? 'Menyimpan...' : `Simpan ${selectedIds.length} Setoran`}
                </button>
                <button
                  type="button"
                  onClick={() => setMassalOpen(false)}
                  className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-700 text-xs font-semibold rounded hover:bg-slate-50"
                >
                  Batal
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Tax Records */}
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="px-3 py-3 w-10 text-center">
                {canConfigTax && selectableRows.length > 0 && (
                  <input
                    type="checkbox"
                    checked={allSelectableChecked}
                    onChange={toggleSelectAllUnpaid}
                    aria-label="Pilih semua pajak belum disetor"
                    className="rounded border-slate-300 cursor-pointer"
                  />
                )}
              </th>
              <th className="text-left px-4 py-3 font-semibold">Tanggal / Transaksi</th>
              <th className="text-left px-4 py-3 font-semibold">Jenis & Tarif</th>
              <th className="text-right px-4 py-3 font-semibold">DPP</th>
              <th className="text-right px-4 py-3 font-semibold">Nominal Pajak</th>
              <th className="text-left px-4 py-3 font-semibold">Status & NTPN</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada catatan pajak pada tahap ini.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const locked = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                const canSelect = canConfigTax && !locked && r.status_pembayaran !== 'SUDAH_SETOR';
                const isChecked = selectedIds.includes(r.id);
                return (
                  <React.Fragment key={r.id}>
                    <tr className={`hover:bg-slate-50 ${isChecked ? 'bg-indigo-50/50' : ''}`}>
                      <td className="px-3 py-2.5 text-center">
                        {canSelect ? (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectRow(r.id)}
                            aria-label={`Pilih pajak ${r.nomor_transaksi}`}
                            className="rounded border-slate-300 cursor-pointer"
                          />
                        ) : (
                          <span className="text-slate-300 text-[10px]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <div className="font-mono font-semibold">{r.nomor_transaksi}</div>
                        <div className="text-slate-500">{formatTanggalID(r.tanggal)} · {r.uraian}</div>
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <div className="font-semibold text-slate-900">{r.jenis_pajak}</div>
                        <div className="font-mono text-slate-500">Tarif {r.tarif}%</div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{formatRupiah(r.dasar_pengenaan)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums font-bold text-slate-900">
                        {formatRupiah(r.jumlah_pajak)}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <div className={r.status_pembayaran === 'SUDAH_SETOR' ? 'text-emerald-800 font-semibold' : 'text-amber-700 font-semibold'}>
                          {r.status_pembayaran === 'SUDAH_SETOR' ? 'Sudah Disetor' : 'Belum Disetor'}
                        </div>
                        {r.nomor_bukti_setor && (
                          <div className="font-mono text-[11px] text-slate-500">
                            NTPN: {r.nomor_bukti_setor} ({formatTanggalID(r.tanggal_setor)})
                          </div>
                        )}
                        {r.file_bukti && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthFile(
                                `/storage/${r.file_bukti}`,
                                String(r.file_bukti).split('/').pop() || 'bukti-setor-pajak'
                              )
                            }
                            className="text-[11px] text-emerald-800 underline"
                          >
                            Lihat Bukti Setor
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {locked ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded">
                            <Lock className="w-3 h-3" /> Arsip
                          </span>
                        ) : (
                          <button
                            onClick={() => {
                              setEditId(editId === r.id ? null : r.id);
                              setSetorForm({
                                nomor_bukti_setor: r.nomor_bukti_setor || '',
                                tanggal_setor: r.tanggal_setor || getEffectiveDefaultDate(tahun, onlyTahap2),
                                file_bukti: r.file_bukti || '',
                              });
                            }}
                            className="px-3 py-1 text-xs font-semibold border border-slate-300 rounded hover:bg-slate-50"
                          >
                            {r.status_pembayaran === 'SUDAH_SETOR' ? 'Ubah Setoran' : 'Catat Setoran'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {editId === r.id && !locked && (
                      <tr className="bg-slate-50">
                        <td colSpan={7} className="p-4">
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Bukti Setor / NTPN</label>
                              <input
                                type="text"
                                value={setorForm.nomor_bukti_setor}
                                onChange={(e) => setSetorForm({ ...setorForm, nomor_bukti_setor: e.target.value })}
                                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Setor</label>
                              <input
                                type="date"
                                min={allowedMin}
                                max={allowedMax}
                                value={setorForm.tanggal_setor}
                                onChange={(e) => setSetorForm({ ...setorForm, tanggal_setor: e.target.value })}
                                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Upload Bukti Setor</label>
                              <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded cursor-pointer">
                                <Upload className="w-3.5 h-3.5" />
                                {setorForm.file_bukti ? 'File Terpilih' : 'Pilih File'}
                                <input type="file" className="hidden" onChange={(e) => handleUploadBuktiSetor(e.target.files?.[0])} />
                              </label>
                            </div>
                            <button
                              onClick={() => handleSetor(r.id)}
                              className="px-4 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded hover:bg-emerald-800"
                            >
                              Simpan Setoran Pajak
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DokumenPendukungView({ user, onChanged }: { user: AuthUser; onChanged: () => void }) {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<'AUTO' | ReportTahap>('AUTO');
  const activeStage: ReportTahap =
    tahapFilter === 'AUTO' ? (onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN') : tahapFilter;
  const [docs, setDocs] = useState<any[]>([]);
  const [trxs, setTrxs] = useState<TransaksiRow[]>([]);
  const [form, setForm] = useState({ transaksi_id: '', jenis_dokumen: 'NOTA_ASLI', keterangan: '', nama_file: '', lokasi_file: '' });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async (stageOverride?: ReportTahap) => {
    const stage = stageOverride || activeStage;
    const trxStage: ReportTahap = onlyTahap2 ? 'TAHAP_2' : stage;
    const [d, t] = await Promise.all([
      apiFetch(`/api/dokumen?tahap=${stage}`),
      apiFetch<TransaksiRow[]>(`/api/transaksi?tahap=${trxStage}`),
    ]);
    setDocs(d);
    const activeTrxs = t.filter((x) => x.status !== 'DIBATALKAN');
    setTrxs(onlyTahap2 ? activeTrxs.filter((x) => !isDateInTahap1(x.tanggal, tahun)) : activeTrxs);
  };
  useEffect(() => {
    load(activeStage);
  }, [activeStage, onlyTahap2, tahun]);

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setErr('');
    try {
      const selTrx = trxs.find((t) => String(t.id) === form.transaksi_id);
      const folder = selTrx
        ? `bukti_transaksi/${selTrx.nomor_transaksi.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : 'dokumentasi';
      const res = await uploadFile(file, folder);
      setForm((f) => ({ ...f, nama_file: res.nama_file, lokasi_file: res.lokasi_file }));
      setMsg(`File ${res.nama_file} siap disimpan ke arsip permanen.`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengunggah file dokumen.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiFetch('/api/dokumen', {
        method: 'POST',
        body: JSON.stringify({ ...form, transaksi_id: Number(form.transaksi_id) }),
      });
      setForm({ transaksi_id: '', jenis_dokumen: 'NOTA_ASLI', keterangan: '', nama_file: '', lokasi_file: '' });
      setMsg('Dokumen pendukung berhasil diarsipkan.');
      await load();
      onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menyimpan dokumen pendukung.');
    }
  };

  const verify = async (id: number, status_verifikasi: string) => {
    setErr('');
    try {
      await apiFetch(`/api/dokumen/${id}/verifikasi`, {
        method: 'PUT',
        body: JSON.stringify({ status_verifikasi }),
      });
      load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal memverifikasi dokumen.');
    }
  };

  const remove = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/dokumen/${id}`, { method: 'DELETE' });
      await load();
      onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menghapus dokumen.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Arsip Dokumen Pendukung Transaksi</h1>
          <p className="text-xs text-slate-500 mt-1">
            Sistem arsip permanen per transaksi untuk nota asli pemasok, bukti transfer bank, dokumentasi foto kegiatan, dan berita acara.
          </p>
        </div>
        <div className="inline-flex border border-slate-300 rounded bg-white overflow-hidden text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_2')}
            className={`px-3 py-1.5 ${
              activeStage === 'TAHAP_2' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tahap II (Jul–Des)
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_1')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHAP_1' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Arsip Tahap I
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHUNAN')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHUNAN' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Semua Tahunan
          </button>
        </div>
      </div>

      <TahapModeBanner status={tahapStatus} />

      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>
      )}

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Transaksi Terkait {onlyTahap2 ? '(Khusus Tahap II)' : ''}
          </label>
          <select
            value={form.transaksi_id}
            onChange={(e) => setForm({ ...form, transaksi_id: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            required
          >
            <option value="">-- Pilih Transaksi --</option>
            {trxs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nomor_transaksi} · {t.uraian}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Dokumen</label>
          <select
            value={form.jenis_dokumen}
            onChange={(e) => setForm({ ...form, jenis_dokumen: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="NOTA_ASLI">Nota Asli Pemasok</option>
            <option value="BUKTI_TRANSFER">Bukti Transfer Bank</option>
            <option value="FOTO_KEGIATAN">Foto Kegiatan (Rapat / Acara)</option>
            <option value="FOTO_BARANG">Foto Barang / Aset Fisik</option>
            <option value="DOKUMENTASI_KEGIATAN">Dokumentasi Kegiatan (Umum)</option>
            <option value="BERITA_ACARA">Berita Acara / Daftar Hadir</option>
            <option value="LAINNYA">Dokumen Pendukung Lainnya</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Pilih File (JPG/PNG/PDF)</label>
          <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {form.nama_file ? form.nama_file.slice(0, 14) : 'Unggah File'}
            <input type="file" className="hidden" onChange={(e) => handleUpload(e.target.files?.[0])} />
          </label>
        </div>
        <button
          type="submit"
          disabled={!form.lokasi_file}
          className="px-4 py-2 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg"
        >
          Simpan ke Arsip
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Transaksi</th>
              <th className="text-left px-4 py-3 font-semibold">Jenis Dokumen</th>
              <th className="text-left px-4 py-3 font-semibold">Nama File</th>
              <th className="text-left px-4 py-3 font-semibold">Status Verifikasi</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {docs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada dokumen pendukung pada tahap ini.
                </td>
              </tr>
            ) : (
              docs.map((d) => {
                const locked = onlyTahap2 && isDateInTahap1(d.tanggal_transaksi || d.tanggal, tahun);
                return (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-xs">
                      <div className="font-mono font-semibold">{d.nomor_transaksi}</div>
                      <div className="text-slate-500">{d.uraian_transaksi}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs font-medium text-slate-800">{d.jenis_dokumen}</td>
                    <td className="px-4 py-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => downloadAuthFile(`/storage/${d.lokasi_file}`, d.nama_file || 'dokumen-pendukung')}
                        className="text-emerald-800 font-semibold underline text-left"
                      >
                        {d.nama_file}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold">
                      <span
                        className={
                          d.status_verifikasi === 'TERVERIFIKASI'
                            ? 'text-emerald-800'
                            : d.status_verifikasi === 'DITOLAK'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }
                      >
                        {d.status_verifikasi}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {locked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded">
                          <Lock className="w-3 h-3" /> Arsip
                        </span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          {(user.role === 'SUPER_ADMIN_YAYASAN' || user.role === 'ADMIN' || user.role === 'KEPALA_MADRASAH' || user.role === 'SEKRETARIS') && (
                            <>
                              <button
                                onClick={() => verify(d.id, 'TERVERIFIKASI')}
                                className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"
                                title="Verifikasi"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => verify(d.id, 'DITOLAK')}
                                className="p-1 text-red-600 hover:bg-red-50 rounded"
                                title="Tolak"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <button onClick={() => remove(d.id)} className="p-1 text-slate-400 hover:text-red-600" title="Hapus">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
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

export function PersetujuanTransaksiView({ user, onChanged }: { user: AuthUser; onChanged: () => void }) {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<'AUTO' | ReportTahap>('AUTO');
  const activeStage: ReportTahap =
    tahapFilter === 'AUTO' ? (onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN') : tahapFilter;
  const [rows, setRows] = useState<TransaksiRow[]>([]);
  const [catatanMap, setCatatanMap] = useState<Record<number, string>>({});
  const [err, setErr] = useState('');
  const canApprove = user.role === 'SUPER_ADMIN_YAYASAN' || user.role === 'ADMIN' || user.role === 'KEPALA_MADRASAH';

  const load = (stageOverride?: ReportTahap) => {
    const stage = stageOverride || activeStage;
    return apiFetch<TransaksiRow[]>(`/api/persetujuan?tahap=${stage}`).then(setRows);
  };
  useEffect(() => {
    load(activeStage);
  }, [activeStage, onlyTahap2]);

  const act = async (id: number, status: 'DISETUJUI' | 'DITOLAK' | 'REVISI') => {
    setErr('');
    try {
      await apiFetch(`/api/persetujuan/${id}`, {
        method: 'POST',
        body: JSON.stringify({ status_persetujuan: status, catatan: catatanMap[id] || '' }),
      });
      await load();
      onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Gagal memperbarui persetujuan transaksi.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Persetujuan Transaksi (Kepala Madrasah)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Pemeriksaan dan persetujuan transaksi keuangan termasuk transaksi yang melebihi alokasi anggaran.
          </p>
        </div>
        <div className="inline-flex border border-slate-300 rounded bg-white overflow-hidden text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_2')}
            className={`px-3 py-1.5 ${
              activeStage === 'TAHAP_2' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Tahap II (Jul–Des)
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHAP_1')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHAP_1' ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Arsip Tahap I
          </button>
          <button
            type="button"
            onClick={() => setTahapFilter('TAHUNAN')}
            className={`px-3 py-1.5 border-l border-slate-300 ${
              activeStage === 'TAHUNAN' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Semua Tahunan
          </button>
        </div>
      </div>

      <TahapModeBanner status={tahapStatus} />

      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>
      )}

      {!canApprove && (
        <div className="p-3 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-700">
          Mode baca saja: hanya Kepala Madrasah atau Admin yang berwenang menyetujui atau menolak transaksi.
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tanggal / Nomor</th>
              <th className="text-left px-4 py-3 font-semibold">Uraian & Penerima</th>
              <th className="text-left px-4 py-3 font-semibold">Bukti & Peringatan</th>
              <th className="text-right px-4 py-3 font-semibold">Jumlah</th>
              <th className="text-left px-4 py-3 font-semibold">Status</th>
              <th className="text-right px-4 py-3 font-semibold">Keputusan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada transaksi yang menunggu pemeriksaan pada tahap ini.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const locked = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-xs">
                      <div className="font-mono font-semibold">{r.nomor_transaksi}</div>
                      <div className="text-slate-500">{formatTanggalID(r.tanggal)}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <div className="font-medium text-slate-900">{r.uraian}</div>
                      <div className="text-slate-500">{r.nama_penerima} · {r.nama_kategori || r.jenis_transaksi}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <div className={r.jumlah_dokumen ? 'text-emerald-800' : 'text-amber-700'}>
                        {r.jumlah_dokumen ? `${r.jumlah_dokumen} file bukti` : 'Belum ada bukti'}
                      </div>
                      {r.melebihi_alokasi === 1 && (
                        <div className="inline-flex items-center gap-1 text-red-700 font-semibold mt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5" /> Melebihi Alokasi
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(r.total_dibayar || r.jumlah)}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold">
                      <span
                        className={
                          r.status_persetujuan === 'DISETUJUI'
                            ? 'text-emerald-800'
                            : r.status_persetujuan === 'DITOLAK'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }
                      >
                        {r.status_persetujuan}
                      </span>
                      {r.catatan_terakhir && <div className="font-normal text-[11px] text-slate-500">{r.catatan_terakhir}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {locked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded">
                          <Lock className="w-3 h-3" /> Arsip
                        </span>
                      ) : (
                        canApprove && (
                          <div className="flex items-center justify-end gap-1.5">
                            <input
                              type="text"
                              placeholder="Catatan..."
                              value={catatanMap[r.id] || ''}
                              onChange={(e) => setCatatanMap({ ...catatanMap, [r.id]: e.target.value })}
                              className="px-2 py-1 text-xs border border-slate-300 rounded w-28"
                            />
                            <button
                              onClick={() => act(r.id, 'DISETUJUI')}
                              className="px-2.5 py-1 text-xs font-semibold bg-emerald-900 text-white rounded hover:bg-emerald-800"
                            >
                              Setujui
                            </button>
                            <button
                              onClick={() => act(r.id, 'DITOLAK')}
                              className="px-2.5 py-1 text-xs font-semibold bg-red-700 text-white rounded hover:bg-red-800"
                            >
                              Tolak
                            </button>
                          </div>
                        )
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

