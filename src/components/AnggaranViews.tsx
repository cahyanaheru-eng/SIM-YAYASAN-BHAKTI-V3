import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Upload, CheckCircle2, AlertCircle, Edit3, X, Lock, FileSpreadsheet, RefreshCw, ArrowUpRight } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, uploadFile } from '../lib/api';
import { formatRupiah, formatTanggalID } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import {
  getEffectiveDefaultDate,
  isDateInTahap1,
  notifyTahapChanged,
  TahapArchivePanel,
  TahapModeBanner,
  useTahapStatus,
} from '../lib/tahapLifecycle';
import type { AlokasiAnggaran, JenjangInfo, KategoriBelanja, MenuKey, PengeluaranPrefillDraft } from '../types';
import { formatKategoriNama, getUnitTerms } from '../lib/unitTerms';

const MADIN_SUMBER_DANA_PRESETS = [
  'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana BKK Provinsi Jawa Timur',
  'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana APBD Kabupaten',
  'Hibah Daerah / Bantuan Operasional Madrasah Diniyah (Keputusan Dinas Pendidikan)',
  'Bantuan Keuangan Khusus (BKK) Provinsi Jawa Timur Tahun Anggaran Berjalan',
];

export function AnggaranBosView({
  activeJenjang,
  onNavigate,
  onChanged,
}: {
  activeJenjang?: JenjangInfo;
  onNavigate?: (menu: MenuKey) => void;
  onChanged: () => void;
}) {
  const tahun = getApiTahun();
  const isMadin = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const terms = getUnitTerms(activeJenjang?.kode);
  const defaultSumberDana = isMadin ? MADIN_SUMBER_DANA_PRESETS[0] : terms.isPkbm ? 'BOP Kesetaraan Reguler (BOSP)' : 'BOS Madrasah Diniyah';
  const [paguList, setPaguList] = useState<any[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    tahun,
    sumber_dana: defaultSumberDana,
    pagu: '',
    tanggal_penetapan: `${tahun}-01-05`,
    nomor_sk: '',
    keterangan: '',
  });
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const load = () => apiFetch('/api/anggaran').then((d) => setPaguList(d.pagu || []));
  useEffect(() => {
    load();
  }, []);

  const resetForm = () => {
    setEditId(null);
    setForm({
      tahun,
      sumber_dana: defaultSumberDana,
      pagu: '',
      tanggal_penetapan: `${tahun}-01-05`,
      nomor_sk: '',
      keterangan: '',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setOk('');
    try {
      const payload = { ...form, pagu: Number(form.pagu) };
      if (editId) {
        await apiFetch(`/api/anggaran/pagu/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setOk('Pagu anggaran berhasil diperbarui.');
      } else {
        await apiFetch('/api/anggaran/pagu', { method: 'POST', body: JSON.stringify(payload) });
        setOk('Pagu anggaran berhasil ditambahkan.');
      }
      resetForm();
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const startEdit = (r: any) => {
    setEditId(r.id);
    setErr('');
    setOk('');
    setForm({
      tahun: Number(r.tahun || tahun),
      sumber_dana: r.sumber_dana || defaultSumberDana,
      pagu: String(r.pagu || ''),
      tanggal_penetapan: r.tanggal_penetapan || `${tahun}-01-05`,
      nomor_sk: r.nomor_sk || '',
      keterangan: r.keterangan || '',
    });
  };

  const handleDelete = async (id: number) => {
    setErr('');
    setOk('');
    try {
      await apiFetch(`/api/anggaran/pagu/${id}`, { method: 'DELETE' });
      if (editId === id) resetForm();
      setOk('Pagu anggaran berhasil dihapus.');
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const totalPagu = paguList.reduce((s, r) => s + Number(r.pagu || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {terms.isPkbm ? `Pagu Anggaran BOSP ${tahun}` : `Pagu Anggaran BOS ${tahun}`}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Tetapkan pagu anggaran resmi sesuai SK/{terms.rencanaAnggaran} Tahun Anggaran {tahun}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isMadin && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('rkb_nphd')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Buka RKB Lampiran NPHD
            </button>
          )}
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2">
            <div className="text-[11px] text-slate-500">Total Pagu Aktif</div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-900">{formatRupiah(totalPagu)}</div>
          </div>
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

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        {editId && (
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-xs">
            <span className="font-bold text-emerald-900">Mode Edit Pagu Anggaran (ID #{editId})</span>
            <button type="button" onClick={resetForm} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900">
              <X className="w-3.5 h-3.5" /> Batal Edit
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tahun</label>
            <input
              type="number"
              value={form.tahun}
              onChange={(e) => setForm({ ...form, tahun: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Sumber Dana {isMadin ? '(Dapat Berubah Sesuai Keputusan Dinas)' : ''}
            </label>
            {isMadin && (
              <select
                value={MADIN_SUMBER_DANA_PRESETS.includes(form.sumber_dana) ? form.sumber_dana : '__CUSTOM__'}
                onChange={(e) => {
                  if (e.target.value !== '__CUSTOM__') {
                    setForm({ ...form, sumber_dana: e.target.value });
                  }
                }}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              >
                {MADIN_SUMBER_DANA_PRESETS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
                <option value="__CUSTOM__">-- Tulis Manual Sumber Dana Keputusan Dinas --</option>
              </select>
            )}
            <input
              type="text"
              value={form.sumber_dana}
              onChange={(e) => setForm({ ...form, sumber_dana: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nilai Pagu (Rp)</label>
            <input
              type="number"
              min="0"
              value={form.pagu}
              onChange={(e) => setForm({ ...form, pagu: e.target.value })}
              placeholder="0"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Penetapan</label>
            <input
              type="date"
              value={form.tanggal_penetapan}
              onChange={(e) => setForm({ ...form, tanggal_penetapan: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              {editId ? 'Update Pagu' : 'Simpan Pagu'}
            </button>
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor SK / {terms.rencanaAnggaran}</label>
            <input
              type="text"
              value={form.nomor_sk}
              onChange={(e) => setForm({ ...form, nomor_sk: e.target.value })}
              placeholder="Nomor dokumen penetapan pagu"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
            <input
              type="text"
              value={form.keterangan}
              onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
              placeholder="Catatan tambahan (opsional)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tahun</th>
              <th className="text-left px-4 py-3 font-semibold">Sumber Dana</th>
              <th className="text-left px-4 py-3 font-semibold">Nomor SK</th>
              <th className="text-left px-4 py-3 font-semibold">Tgl Penetapan</th>
              <th className="text-right px-4 py-3 font-semibold">Nominal Pagu</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {paguList.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada pagu anggaran yang ditetapkan untuk tahun {tahun}. Silakan input pagu di formulir atas.
                </td>
              </tr>
            ) : (
              paguList.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono">{r.tahun}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{r.sumber_dana}</td>
                  <td className="px-4 py-2.5 text-slate-600">{r.nomor_sk || '-'}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{formatTanggalID(r.tanggal_penetapan)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-900">
                    {formatRupiah(r.pagu)}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PencairanDanaView({ onChanged }: { onChanged: () => void }) {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax, reload: reloadTahap } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [list, setList] = useState<any[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    tahap: 'Tahap 1',
    nomor_sp2d: '',
    tanggal_pencairan: `${tahun}-02-01`,
    jumlah: '',
    bank_tujuan: '',
    rekening_tujuan: '',
    keterangan: '',
    bukti_path: '',
  });
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const load = (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    return apiFetch(`/api/pencairan?tahap=${activeStage}`).then(setList);
  };
  useEffect(() => {
    apiFetch('/api/profil').then((p) => {
      if (p) setForm((f) => ({ ...f, bank_tujuan: p.nama_bank || '', rekening_tujuan: p.nomor_rekening || '' }));
    });
  }, []);

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter]);

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  useEffect(() => {
    if (onlyTahap2 && !editId) {
      setForm((f) => ({
        ...f,
        tahap: f.tahap === 'Tahap 1' ? 'Tahap 2' : f.tahap,
        tanggal_pencairan: isDateInTahap1(f.tanggal_pencairan, tahun)
          ? getEffectiveDefaultDate(tahun, true)
          : f.tanggal_pencairan,
      }));
    }
  }, [onlyTahap2, editId, tahun]);

  const resetForm = () => {
    setEditId(null);
    setForm((f) => ({
      ...f,
      tahap: onlyTahap2 ? 'Tahap 2' : 'Tahap 1',
      nomor_sp2d: '',
      tanggal_pencairan: onlyTahap2 ? getEffectiveDefaultDate(tahun, true) : `${tahun}-02-01`,
      jumlah: '',
      keterangan: '',
      bukti_path: '',
    }));
  };

  const handleUpload = async (file?: File) => {
    if (!file) return;
    const res = await uploadFile(file, 'bukti_transaksi');
    setForm((prev) => ({ ...prev, bukti_path: res.lokasi_file }));
    setOk(`Bukti pencairan ${file.name} siap disimpan.`);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setOk('');
    try {
      const payload = { ...form, jumlah: Number(form.jumlah) };
      if (editId) {
        await apiFetch(`/api/pencairan/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setOk('Data pencairan berhasil diperbarui dan BKU disinkronkan ulang.');
      } else {
        await apiFetch('/api/pencairan', { method: 'POST', body: JSON.stringify(payload) });
        setOk('Pencairan dana tercatat ke Buku Kas Umum dan Buku Pembantu Bank.');
      }
      resetForm();
      await load();
      await reloadTahap();
      notifyTahapChanged();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const startEdit = (r: any) => {
    setEditId(r.id);
    setErr('');
    setOk('');
    setForm({
      tahap: r.tahap || 'Tahap 1',
      nomor_sp2d: r.nomor_sp2d || '',
      tanggal_pencairan: r.tanggal_pencairan || `${tahun}-02-01`,
      jumlah: String(r.jumlah || ''),
      bank_tujuan: r.bank_tujuan || '',
      rekening_tujuan: r.rekening_tujuan || '',
      keterangan: r.keterangan || '',
      bukti_path: r.bukti_path || '',
    });
  };

  const handleDelete = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/pencairan/${id}`, { method: 'DELETE' });
      if (editId === id) resetForm();
      setOk('Data pencairan dihapus dan saldo BKU diperbarui.');
      await load();
      await reloadTahap();
      notifyTahapChanged();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pencairan Dana BOS</h1>
          <p className="text-xs text-slate-500 mt-1">
            Setiap pencairan yang disimpan otomatis memperbarui saldo Buku Kas Umum (BKU) dan Buku Pembantu Bank.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
          {[
            { id: 'TAHAP_2' as ReportTahap, label: 'Tahap II (Jul–Des)' },
            { id: 'TAHAP_1' as ReportTahap, label: onlyTahap2 ? 'Arsip Tahap I' : 'Tahap I (Jan–Jun)' },
            { id: 'TAHUNAN' as ReportTahap, label: 'Semua' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTahapFilter(opt.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                tahapFilter === opt.id ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <TahapArchivePanel
        status={tahapStatus}
        compact
        canClose
        canReopen={false}
        onUpdated={() => {
          load();
          reloadTahap();
          onChanged();
        }}
        showMsg={(m, isErr) => {
          if (isErr) setErr(m);
          else setOk(m);
        }}
      />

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

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        {editId && (
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-xs">
            <span className="font-bold text-emerald-900">Mode Edit Pencairan (ID #{editId})</span>
            <button type="button" onClick={resetForm} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900">
              <X className="w-3.5 h-3.5" /> Batal Edit
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tahap Pencairan</label>
            <select
              value={form.tahap}
              onChange={(e) => setForm({ ...form, tahap: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Tahap 1" disabled={onlyTahap2 && !editId}>
                Tahap 1{onlyTahap2 && !editId ? ' (Ditutup & Diarsipkan)' : ''}
              </option>
              <option value="Tahap 2">Tahap 2</option>
              <option value="Tahap 3">Tahap 3</option>
              <option value="Tambahan / Perubahan">Tambahan / Perubahan</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor SP2D / Bukti Masuk (Kosong = Otomatis)</label>
            <input
              type="text"
              value={form.nomor_sp2d}
              onChange={(e) => setForm({ ...form, nomor_sp2d: e.target.value })}
              placeholder={`PCR/${tahun}/...`}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Pencairan</label>
            <input
              type="date"
              min={allowedMin}
              max={allowedMax}
              value={form.tanggal_pencairan}
              onChange={(e) => setForm({ ...form, tanggal_pencairan: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nominal Diterima (Rp)</label>
            <input
              type="number"
              min="1"
              value={form.jumlah}
              onChange={(e) => setForm({ ...form, jumlah: e.target.value })}
              placeholder="0"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bank Tujuan</label>
            <input
              type="text"
              value={form.bank_tujuan}
              onChange={(e) => setForm({ ...form, bank_tujuan: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Rekening</label>
            <input
              type="text"
              value={form.rekening_tujuan}
              onChange={(e) => setForm({ ...form, rekening_tujuan: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bukti Rekening Koran / SP2D</label>
            <label className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {form.bukti_path ? 'File Terunggah' : 'Unggah Bukti'}
              <input type="file" className="hidden" onChange={(e) => handleUpload(e.target.files?.[0])} />
            </label>
          </div>
          <div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              {editId ? 'Simpan Perubahan' : 'Catat Pencairan'}
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tanggal</th>
              <th className="text-left px-4 py-3 font-semibold">Tahap</th>
              <th className="text-left px-4 py-3 font-semibold">Nomor SP2D/Bukti</th>
              <th className="text-left px-4 py-3 font-semibold">Bank / Rekening</th>
              <th className="text-left px-4 py-3 font-semibold">Bukti</th>
              <th className="text-right px-4 py-3 font-semibold">Jumlah</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {list.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada data pencairan dana BOS {tahun}.
                </td>
              </tr>
            ) : (
              list.map((r) => {
                const isLockedRow =
                  onlyTahap2 &&
                  (String(r.tahap || '').toLowerCase().includes('tahap 1') ||
                    isDateInTahap1(r.tanggal_pencairan, tahun));
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono">{formatTanggalID(r.tanggal_pencairan)}</td>
                    <td className="px-4 py-2.5 font-medium">{r.tahap}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-700">{r.nomor_sp2d}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {r.bank_tujuan || '-'} {r.rekening_tujuan ? `(${r.rekening_tujuan})` : ''}
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {r.bukti_path ? (
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthFile(
                              `/storage/${r.bukti_path}`,
                              String(r.bukti_path).split('/').pop() || 'bukti-pencairan'
                            )
                          }
                          className="text-emerald-800 underline"
                        >
                          Lihat File
                        </button>
                      ) : (
                        <span className="text-slate-400">Belum ada</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-900">
                      {formatRupiah(r.jumlah)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {isLockedRow ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded">
                          <Lock className="w-3 h-3" /> Arsip Tahap I
                        </span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEdit(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(r.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Hapus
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

export function KategoriBelanjaView({
  activeJenjang,
  onNavigate,
}: {
  activeJenjang?: JenjangInfo;
  onNavigate?: (menu: MenuKey) => void;
}) {
  const tahun = getApiTahun();
  const isMadin = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const terms = getUnitTerms(activeJenjang?.kode);
  const [list, setList] = useState<KategoriBelanja[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({ kode_kategori: '', nama_kategori: '', komponen_juknis: '', deskripsi: '', aktif: true });
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const load = () => apiFetch<KategoriBelanja[]>('/api/kategori').then(setList);
  useEffect(() => {
    load();
  }, []);

  const resetForm = () => {
    setEditId(null);
    setForm({ kode_kategori: '', nama_kategori: '', komponen_juknis: '', deskripsi: '', aktif: true });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setOk('');
    try {
      if (editId) {
        await apiFetch(`/api/kategori/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setOk('Kategori belanja diperbarui.');
      } else {
        await apiFetch('/api/kategori', { method: 'POST', body: JSON.stringify(form) });
        setOk('Kategori belanja baru ditambahkan.');
      }
      resetForm();
      load();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const startEdit = (k: KategoriBelanja) => {
    setEditId(k.id);
    setErr('');
    setOk('');
    setForm({
      kode_kategori: k.kode_kategori,
      nama_kategori: k.nama_kategori,
      komponen_juknis: k.komponen_juknis || '',
      deskripsi: k.deskripsi || '',
      aktif: Boolean(k.aktif),
    });
  };

  const handleDelete = async (id: number) => {
    setErr('');
    setOk('');
    try {
      await apiFetch(`/api/kategori/${id}`, { method: 'DELETE' });
      if (editId === id) resetForm();
      setOk('Kategori belanja dihapus.');
      load();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const toggleAktif = async (k: KategoriBelanja) => {
    await apiFetch(`/api/kategori/${k.id}`, {
      method: 'PUT',
      body: JSON.stringify({ ...k, aktif: !k.aktif }),
    });
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {isMadin
              ? `Kategori Belanja RKB Lampiran NPHD (${activeJenjang?.kode} · ${tahun})`
              : terms.isPkbm
                ? `Kategori Belanja (Juknis BOSP / ARKAS 4 ${tahun})`
                : `Kategori Belanja (Juknis BOS ${tahun})`}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isMadin
              ? 'Struktur 8 Pos Kategori Belanja disesuaikan persis dengan format RKB Lampiran NPHD (A. Bantuan untuk santri No. 1–7 dan No. 8 Bantuan untuk ustadz).'
              : terms.isPkbm
                ? `Komponen belanja disesuaikan dengan petunjuk teknis BOP Kesetaraan (BOSP) & ARKAS 4 ${tahun}.`
                : `Komponen belanja disesuaikan dengan petunjuk teknis penggunaan dana BOS Madrasah Diniyah ${tahun}.`}
          </p>
        </div>
        {isMadin && onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('rkb_nphd')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Isi &amp; Download RKB Excel
          </button>
        )}
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{err}</div>}
      {ok && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">{ok}</div>}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        {editId && (
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-xs">
            <span className="font-bold text-emerald-900">Mode Edit Kategori (ID #{editId})</span>
            <button type="button" onClick={resetForm} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900">
              <X className="w-3.5 h-3.5" /> Batal Edit
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Kategori</label>
            <input
              type="text"
              value={form.kode_kategori}
              onChange={(e) => setForm({ ...form, kode_kategori: e.target.value })}
              placeholder="5.1.11"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kategori Belanja</label>
            <input
              type="text"
              value={form.nama_kategori}
              onChange={(e) => setForm({ ...form, nama_kategori: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Referensi Juknis</label>
            <input
              type="text"
              value={form.komponen_juknis}
              onChange={(e) => setForm({ ...form, komponen_juknis: e.target.value })}
              placeholder={`Komponen Juknis ${tahun}`}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Deskripsi</label>
            <input
              type="text"
              value={form.deskripsi}
              onChange={(e) => setForm({ ...form, deskripsi: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              {editId ? 'Update' : 'Tambah'}
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              {isMadin && <th className="text-center px-3 py-3 font-semibold w-16">Pos</th>}
              <th className="text-left px-4 py-3 font-semibold">Kode</th>
              <th className="text-left px-4 py-3 font-semibold">{isMadin ? 'Kelompok / Kategori' : 'Nama Kategori'}</th>
              <th className="text-left px-4 py-3 font-semibold">{isMadin ? 'Pos RKB NPHD' : 'Komponen Juknis'}</th>
              <th className="text-left px-4 py-3 font-semibold">{isMadin ? 'Rincian Program / Kegiatan (Format NPHD)' : 'Deskripsi'}</th>
              <th className="text-left px-4 py-3 font-semibold">Status</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {list.map((k) => (
              <tr key={`${k.id}-${k.madin_rkb_no || k.kode_kategori}`} className="hover:bg-slate-50">
                {isMadin && (
                  <td className="px-3 py-2.5 text-center font-mono font-bold text-[#3B449B]">
                    {k.madin_rkb_no ? `${k.madin_rkb_no}.` : '-'}
                  </td>
                )}
                <td className="px-4 py-2.5 font-mono font-semibold text-emerald-900">{k.kode_kategori}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900">
                  {formatKategoriNama(k.kode_kategori, k.nama_kategori, activeJenjang?.kode)}
                </td>
                <td className="px-4 py-2.5 text-slate-600 text-xs">{k.komponen_juknis}</td>
                <td className="px-4 py-2.5 text-slate-600 text-xs leading-relaxed">
                  {k.madin_rkb_uraian || (terms.isPkbm ? formatKategoriNama(k.kode_kategori, k.deskripsi, activeJenjang?.kode) : k.deskripsi)}
                </td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleAktif(k)}
                    className={`text-xs font-semibold hover:underline ${
                      k.aktif ? 'text-emerald-800' : 'text-slate-400'
                    }`}
                  >
                    {k.aktif ? 'Aktif' : 'Nonaktif'}
                  </button>
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(k)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(k.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Hapus
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AlokasiAnggaranView({
  activeJenjang,
  onNavigate,
  onChanged,
  onRealize,
}: {
  activeJenjang?: JenjangInfo;
  onNavigate?: (menu: MenuKey) => void;
  onChanged: () => void;
  onRealize?: (draft: Omit<PengeluaranPrefillDraft, 'token'>) => void;
}) {
  const tahun = getApiTahun();
  const isMadin = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [alokasi, setAlokasi] = useState<AlokasiAnggaran[]>([]);
  const [kategori, setKategori] = useState<KategoriBelanja[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    kategori_id: '',
    kode_anggaran: '',
    nama_kegiatan: '',
    uraian: '',
    jumlah_anggaran: '',
  });
  const [syncingRkb, setSyncingRkb] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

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
    const [a, k] = await Promise.all([
      apiFetch<AlokasiAnggaran[]>(`/api/alokasi?tahap=${activeStage}`),
      apiFetch<KategoriBelanja[]>('/api/kategori'),
    ]);
    setAlokasi(a);
    setKategori(k.filter((x) => x.aktif));
    if (!form.kategori_id && k.length) {
      setForm((f) => ({ ...f, kategori_id: String(k[0].id) }));
    }
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter]);

  const resetForm = () => {
    setEditId(null);
    setForm((f) => ({ ...f, kode_anggaran: '', nama_kegiatan: '', uraian: '', jumlah_anggaran: '' }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setOk('');
    try {
      const payload = { ...form, kategori_id: Number(form.kategori_id), jumlah_anggaran: Number(form.jumlah_anggaran) };
      if (editId) {
        await apiFetch(`/api/alokasi/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setOk('Alokasi anggaran berhasil diperbarui.');
      } else {
        await apiFetch('/api/alokasi', { method: 'POST', body: JSON.stringify(payload) });
        setOk('Alokasi anggaran berhasil disimpan.');
      }
      resetForm();
      load();
      onChanged();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const startEdit = (a: AlokasiAnggaran) => {
    setEditId(a.id);
    setErr('');
    setOk('');
    setForm({
      kategori_id: String(a.kategori_id),
      kode_anggaran: a.kode_anggaran,
      nama_kegiatan: a.nama_kegiatan,
      uraian: a.uraian || '',
      jumlah_anggaran: String(a.jumlah_anggaran),
    });
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/alokasi/${id}`, { method: 'DELETE' });
    if (editId === id) resetForm();
    setOk('Alokasi anggaran dihapus.');
    load();
    onChanged();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {isMadin
              ? `Alokasi Anggaran Kegiatan (${activeJenjang?.kode} · Format RKB NPHD ${tahun})`
              : `Alokasi Anggaran Kegiatan (${terms.rencanaAnggaran} ${tahun})`}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isMadin
              ? 'Alokasi anggaran disesuaikan dengan 8 Pos Rincian Program/Kegiatan RKB Lampiran NPHD. Sisa dana tahap sebelumnya otomatis Rp. 0,-.'
              : 'Memisahkan rencana anggaran dan realisasi. Transaksi pengeluaran akan divalidasi terhadap sisa alokasi ini.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isMadin && (
            <>
              <button
                type="button"
                disabled={syncingRkb}
                onClick={async () => {
                  setErr('');
                  setOk('');
                  setSyncingRkb(true);
                  try {
                    await apiFetch('/api/rkb-nphd/sync-alokasi', {
                      method: 'POST',
                      body: JSON.stringify({ tahap: tahapFilter }),
                    });
                    setOk('8 Pos Alokasi Anggaran diselaraskan dengan format RKB Lampiran NPHD.');
                    load();
                    onChanged();
                  } catch (ex: any) {
                    setErr(ex.message || 'Gagal menyinkronkan format RKB NPHD.');
                  } finally {
                    setSyncingRkb(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {syncingRkb ? 'Menyelaraskan...' : 'Sinkron 8 Pos RKB NPHD'}
              </button>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('rkb_nphd')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold rounded-lg"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  RKB Excel NPHD
                </button>
              )}
            </>
          )}
          <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            {[
              { id: 'TAHAP_2' as ReportTahap, label: 'Realisasi Tahap II' },
              { id: 'TAHAP_1' as ReportTahap, label: onlyTahap2 ? 'Arsip Tahap I' : 'Realisasi Tahap I' },
              { id: 'TAHUNAN' as ReportTahap, label: 'Tahunan' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTahapFilter(opt.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                  tahapFilter === opt.id ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {onlyTahap2 && (
        <TahapModeBanner
          status={tahapStatus}
          contextLabel={`Realisasi Alokasi Anggaran (${terms.rencanaAnggaran})`}
        />
      )}

      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{err}</div>}
      {ok && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">{ok}</div>}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        {editId && (
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-xs">
            <span className="font-bold text-emerald-900">Mode Edit Alokasi Anggaran (ID #{editId})</span>
            <button type="button" onClick={resetForm} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900">
              <X className="w-3.5 h-3.5" /> Batal Edit
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-6 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Belanja</label>
            <select
              value={form.kategori_id}
              onChange={(e) => setForm({ ...form, kategori_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              required
            >
              {kategori.map((k) => {
                const labelNama = formatKategoriNama(k.kode_kategori, k.nama_kategori, activeJenjang?.kode);
                return (
                  <option key={k.id} value={k.id}>
                    {k.madin_rkb_no
                      ? `Pos ${k.madin_rkb_no} (${k.kode_kategori}) - ${labelNama}`
                      : `${k.kode_kategori} - ${labelNama}`}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Anggaran</label>
            <input
              type="text"
              value={form.kode_anggaran}
              onChange={(e) => setForm({ ...form, kode_anggaran: e.target.value })}
              placeholder={terms.rencanaAnggaranPlaceholder}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kegiatan</label>
            <input
              type="text"
              value={form.nama_kegiatan}
              onChange={(e) => setForm({ ...form, nama_kegiatan: e.target.value })}
              placeholder={terms.contohKegiatan}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Anggaran (Rp)</label>
            <input
              type="number"
              min="0"
              value={form.jumlah_anggaran}
              onChange={(e) => setForm({ ...form, jumlah_anggaran: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              required
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Uraian Rencana Penggunaan</label>
            <input
              type="text"
              value={form.uraian}
              onChange={(e) => setForm({ ...form, uraian: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" />
              {editId ? 'Update' : 'Simpan'}
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Kode</th>
              <th className="text-left px-4 py-3 font-semibold">Kategori</th>
              <th className="text-left px-4 py-3 font-semibold">Nama Kegiatan</th>
              <th className="text-right px-4 py-3 font-semibold">Rencana Anggaran</th>
              <th className="text-right px-4 py-3 font-semibold">Realisasi</th>
              <th className="text-right px-4 py-3 font-semibold">Sisa Alokasi</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {alokasi.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada alokasi kegiatan. Tambahkan alokasi anggaran di atas.
                </td>
              </tr>
            ) : (
              alokasi.map((a) => {
                const sisa = a.sisa_pagu !== undefined ? a.sisa_pagu : a.jumlah_anggaran - a.realisasi;
                const sourceLabel =
                  a.sumber_rencana === 'ARKAS'
                    ? 'ARKAS'
                    : a.sumber_rencana === 'RKB_NPHD'
                      ? 'RKB NPHD'
                      : 'Manual';
                return (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                      <div>{a.kode_anggaran}</div>
                      <div className="text-[10px] font-sans font-semibold text-slate-500">
                        Sumber: {sourceLabel}
                        {a.kode_kegiatan_snp ? ` · SNP ${a.kode_kegiatan_snp}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {a.kode_kategori} {formatKategoriNama(a.kode_kategori, a.nama_kategori, activeJenjang?.kode)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      <div>{a.nama_kegiatan}</div>
                      {a.uraian && a.uraian !== a.nama_kegiatan && (
                        <div className="text-[11px] font-normal text-slate-500 line-clamp-1">{a.uraian}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatRupiah(a.jumlah_anggaran)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-800">{formatRupiah(a.realisasi)}</td>
                    <td className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${sisa < 0 ? 'text-red-700' : 'text-slate-900'}`}>
                      {formatRupiah(sisa)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {onRealize && (
                          <button
                            type="button"
                            onClick={() =>
                              onRealize({
                                sumber: 'ALOKASI',
                                alokasi_id: a.id,
                                kategori_id: a.kategori_id,
                                kode_anggaran: a.kode_anggaran,
                                nama_kegiatan: a.nama_kegiatan,
                                uraian: a.uraian || a.nama_kegiatan,
                                nama_barang: a.uraian || a.nama_kegiatan,
                                pagu_anggaran: Number(a.jumlah_anggaran || 0),
                                realisasi_sebelumnya: Number(a.realisasi || 0),
                                sisa_pagu: sisa,
                                suggested_harga: Math.max(0, sisa),
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-[#3B449B] bg-[#3B449B] text-white rounded hover:bg-[#2F3782] whitespace-nowrap shrink-0"
                            title="Buka formulir pengeluaran dengan pos alokasi & sisa pagu ini terisi otomatis"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" /> Realisasikan
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEdit(a)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(a.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </button>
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
