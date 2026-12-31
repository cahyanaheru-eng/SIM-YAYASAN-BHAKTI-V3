import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Printer, Edit3, ClipboardList, UserPlus, Lock, Sparkles, Link2, Eye, FileText, Search, RefreshCw, Unlink2 } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatTanggalID } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import { getEffectiveDefaultDate, isDateInTahap1, TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { JenjangInfo, LampiranKegiatanJenis, LampiranKegiatanRow, LampiranPeserta, TransaksiRow, UstadzRow } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import PaketRapatEditorModal from './PaketRapatEditorModal';
import SppdBastEditorModal from './SppdBastEditorModal';
import { RowActionMenu, type RowActionItem } from './RowActionMenu';

const KONSUMSI_REGEX = /\b(makan|minum|konsumsi|snack|jamuan|prasmanan|nasi|kue|rapat)\b/i;

export default function LampiranKegiatanView({ activeJenjang }: { activeJenjang?: JenjangInfo }) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [rows, setRows] = useState<LampiranKegiatanRow[]>([]);
  const [trxs, setTrxs] = useState<TransaksiRow[]>([]);
  const [ustadzList, setUstadzList] = useState<UstadzRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [showPaketModal, setShowPaketModal] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [paketLoading, setPaketLoading] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{ id: number; jenis: LampiranKegiatanJenis; readOnly: boolean } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [jenisFilter, setJenisFilter] = useState<'SEMUA' | 'PAKET_RAPAT' | 'SURAT_TUGAS' | 'BERITA_ACARA' | 'ARSIP_LAMA'>('SEMUA');
  const [linkFilter, setLinkFilter] = useState<'SEMUA' | 'TERTAUT' | 'UMUM'>('SEMUA');
  const [autoNumberLoading, setAutoNumberLoading] = useState(false);

  const [paketForm, setPaketForm] = useState({
    transaksi_id: '',
    tempat: `Ruang Rapat ${terms.lembaga}`,
    waktu: '19.00 WIB (Ba’da Isyak)',
  });

  const [form, setForm] = useState({
    jenis: 'PAKET_RAPAT' as LampiranKegiatanJenis,
    transaksi_id: '' as string,
    nomor_dokumen: `021/YPB.MD.MU/U/VII/${tahun}`,
    judul: `Rapat Persiapan Peserta Didik Baru`,
    tanggal: `${tahun}-07-11`,
    waktu: '19.00 WIB (Ba’da Isyak)',
    tempat: terms.kantorDefault,
    agenda_uraian:
      `Pembahasan rencana penggunaan dana ${terms.isPkbm ? 'BOSP' : 'BOS'}, pembagian tugas pelaksana kegiatan, serta verifikasi kelengkapan administrasi SPJ.`,
  });
  const [peserta, setPeserta] = useState<LampiranPeserta[]>([
    { nama: terms.kepalaLabel, jabatan: 'Pimpinan Rapat', keterangan: 'Hadir' },
    { nama: `Bendahara ${terms.lembaga}`, jabatan: terms.isPkbm ? 'Bendahara BOSP' : 'Bendahara BOS', keterangan: 'Hadir' },
  ]);

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahapFilter('TAHAP_2');
      setAutoSyncedStage(true);
      setForm((f) => ({
        ...f,
        tanggal: !editId && isDateInTahap1(f.tanggal, tahun) ? getEffectiveDefaultDate(tahun, true) : f.tanggal,
      }));
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage, editId, tahun]);

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    const [list, ust, trxList] = await Promise.all([
      apiFetch<LampiranKegiatanRow[]>(`/api/lampiran-kegiatan?tahap=${activeStage}`),
      apiFetch<UstadzRow[]>('/api/ustadz'),
      apiFetch<TransaksiRow[]>(`/api/transaksi?jenis=PENGELUARAN&tahap=${activeStage}`),
    ]);
    setRows(list);
    setUstadzList(ust.filter((u) => u.aktif));
    setTrxs((trxList || []).filter((t) => t.status !== 'DIBATALKAN'));
  };

  useEffect(() => {
    load(tahapFilter);
  }, [tahapFilter]);

  const fetchNextNomor = async (docJenis: LampiranKegiatanJenis, tanggalIso: string) => {
    setAutoNumberLoading(true);
    try {
      const res = await apiFetch<{ nomor: string; seq: number }>(
        `/api/lampiran-kegiatan/next-number?jenis=${encodeURIComponent(docJenis)}&tanggal=${encodeURIComponent(tanggalIso || `${tahun}-01-01`)}`
      );
      if (res?.nomor) {
        setForm((prev) => ({ ...prev, nomor_dokumen: res.nomor }));
      }
    } catch {
      // biarkan nomor yang sedang terisi jika gagal memuat
    } finally {
      setAutoNumberLoading(false);
    }
  };

  useEffect(() => {
    if (!showForm || editId) return;
    fetchNextNomor(form.jenis, form.tanggal);
  }, [showForm, editId, form.jenis]);

  const selectedTrx = trxs.find((t) => String(t.id) === String(form.transaksi_id));

  const handleSelectTransaksi = (trxIdStr: string) => {
    const found = trxs.find((t) => String(t.id) === trxIdStr);
    if (found) {
      setForm((prev) => ({
        ...prev,
        transaksi_id: trxIdStr,
        tanggal: found.tanggal,
        judul:
          !prev.judul || prev.judul.startsWith('Rapat Koordinasi Pengelolaan Dana')
            ? `${found.nama_kegiatan || found.uraian}`
            : prev.judul,
      }));
    } else {
      setForm((prev) => ({ ...prev, transaksi_id: '' }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const cleanPeserta = peserta.filter((p) => p.nama.trim() !== '');
      const payload = {
        ...form,
        transaksi_id: form.transaksi_id ? Number(form.transaksi_id) : null,
        peserta: cleanPeserta,
      };
      if (editId) {
        await apiFetch(`/api/lampiran-kegiatan/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setNotice('Dokumen lampiran kegiatan diperbarui (tanggal tersinkron dengan BKU jika tertaut transaksi).');
      } else {
        const created = await apiFetch<{ id: number; tanggal: string }>('/api/lampiran-kegiatan', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Dokumen berhasil disimpan. Anda dapat langsung mengedit teks di preview & download Word / PDF.');
        if (['PAKET_RAPAT', 'SURAT_TUGAS', 'BERITA_ACARA'].includes(form.jenis) && created?.id) {
          setPreviewTarget({ id: created.id, jenis: form.jenis, readOnly: false });
        }
      }
      setEditId(null);
      setShowForm(false);
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleGeneratePaketKonsumsi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paketForm.transaksi_id) {
      setError('Pilih transaksi konsumsi/rapat terlebih dahulu.');
      return;
    }
    setError('');
    setNotice('');
    setPaketLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; id?: number; createdCount: number; tanggal: string }>(
        '/api/lampiran-kegiatan/auto-paket-konsumsi',
        {
          method: 'POST',
          body: JSON.stringify({
            transaksi_id: Number(paketForm.transaksi_id),
            tempat: paketForm.tempat,
            waktu: paketForm.waktu,
          }),
        }
      );
      setNotice(
        res.createdCount > 0
          ? `Berhasil membuat 1 file Paket Rapat Lengkap (Undangan + Daftar Hadir + Notulen) sesuai tanggal BKU ${formatTanggalID(res.tanggal)}.`
          : `Dokumen Paket Rapat Lengkap untuk transaksi tersebut sudah tersedia pada tanggal ${formatTanggalID(res.tanggal)}.`
      );
      setShowPaketModal(false);
      await load();
      if (res.id) {
        setPreviewTarget({ id: res.id, jenis: 'PAKET_RAPAT', readOnly: onlyTahap2 && isDateInTahap1(res.tanggal, tahun) });
      }
    } catch (ex: any) {
      setError(ex?.message || 'Gagal membuat paket rapat/konsumsi otomatis.');
    } finally {
      setPaketLoading(false);
    }
  };

  const handleEdit = (r: LampiranKegiatanRow) => {
    let parsed: LampiranPeserta[] = [];
    try {
      parsed = JSON.parse(r.peserta_json || '[]');
    } catch {
      parsed = [];
    }
    setEditId(r.id);
    setForm({
      jenis: r.jenis,
      transaksi_id: r.transaksi_id ? String(r.transaksi_id) : '',
      nomor_dokumen: r.nomor_dokumen || '',
      judul: r.judul,
      tanggal: r.tanggal,
      waktu: r.waktu || '',
      tempat: r.tempat || '',
      agenda_uraian: r.agenda_uraian || '',
    });
    setPeserta(parsed.length ? parsed : [{ nama: '', jabatan: '', keterangan: '' }]);
    setShowPaketModal(false);
    setShowForm(true);
  };

  const handleDelete = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/lampiran-kegiatan/${id}`, { method: 'DELETE' });
      setNotice('Dokumen lampiran kegiatan dihapus.');
      load();
    } catch (ex: any) {
      setError(ex.message || 'Gagal menghapus lampiran kegiatan.');
    }
  };

  const importUstadzToPeserta = () => {
    if (ustadzList.length === 0) return;
    const mapped = ustadzList.map((u) => ({
      nama: u.nama,
      jabatan: u.jabatan || terms.pendidikLengkap,
      keterangan: form.jenis === 'DAFTAR_HADIR' ? 'Hadir' : 'Ditugaskan',
    }));
    setPeserta(mapped);
  };

  const jenisLabel = (j: string) => {
    if (j === 'PAKET_RAPAT') return 'Paket Rapat 3-in-1 (Undangan + Daftar Hadir + Notulen)';
    if (j === 'UNDANGAN') return 'Undangan Rapat / Kegiatan';
    if (j === 'NOTULEN') return 'Notulen Rapat / Kegiatan';
    if (j === 'DAFTAR_HADIR') return 'Daftar Hadir Rapat';
    if (j === 'SURAT_TUGAS') return 'Surat Tugas / SPPD';
    return 'Berita Acara Serah Terima (BAST)';
  };

  const docFilePrefix = (j: string) => {
    if (j === 'SURAT_TUGAS') return 'Surat_Tugas';
    if (j === 'BERITA_ACARA') return 'BAST';
    return 'Paket_Rapat';
  };

  const konsumsiTrxs = trxs.filter((t) => KONSUMSI_REGEX.test(`${t.nama_kegiatan} ${t.uraian}`));

  const filteredRows = rows.filter((r) => {
    if (jenisFilter === 'ARSIP_LAMA') {
      if (!['UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR'].includes(r.jenis)) return false;
    } else if (jenisFilter !== 'SEMUA' && r.jenis !== jenisFilter) {
      return false;
    }
    if (linkFilter === 'TERTAUT' && !r.transaksi_id) return false;
    if (linkFilter === 'UMUM' && Boolean(r.transaksi_id)) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = `${r.judul || ''} ${r.nomor_dokumen || ''} ${r.nomor_transaksi || ''} ${r.tempat || ''} ${r.agenda_uraian || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const linkedCount = rows.filter((r) => Boolean(r.transaksi_id)).length;
  const unlinkedCount = rows.length - linkedCount;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Laporan Kegiatan, Rapat, Surat Tugas/SPPD &amp; BAST
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Kelola Paket Rapat 3-in-1 (Undangan + Daftar Hadir + Notulen), Surat Tugas / SPPD, dan Berita Acara Serah Terima Barang/Jasa (BAST) dengan kop lembaga otomatis. Klik Preview &amp; Edit untuk ubah langsung lalu unduh PDF atau Word (.docx).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            onClick={() => {
              setShowForm(false);
              setShowPaketModal(!showPaketModal);
              if (!paketForm.transaksi_id && konsumsiTrxs[0]) {
                setPaketForm((p) => ({ ...p, transaksi_id: String(konsumsiTrxs[0].id) }));
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-50 border border-amber-300 text-amber-950 hover:bg-amber-100 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4" /> Paket Rapat/Konsumsi Otomatis
          </button>
          <button
            type="button"
            onClick={() => {
              setEditId(null);
              setShowPaketModal(false);
              if (!showForm && onlyTahap2 && isDateInTahap1(form.tanggal, tahun)) {
                setForm((f) => ({ ...f, tanggal: getEffectiveDefaultDate(tahun, true) }));
              }
              setShowForm(!showForm);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> {showForm ? 'Tutup Formulir' : 'Buat Lampiran Baru'}
          </button>
        </div>
      </div>

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Lampiran Kegiatan & Rapat" />}

      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{notice}</div>}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      {showPaketModal && (
        <form onSubmit={handleGeneratePaketKonsumsi} className="bg-amber-50/70 border border-amber-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Pembuat 1 Dokumen Paket Rapat Otomatis (Undangan + Daftar Hadir + Notulen)
              </h2>
              <p className="text-xs text-amber-900 mt-1">
                Sistem otomatis membuat 1 file 3 halaman sesuai tanggal transaksi di BKU, mengisi daftar guru aktif, lalu membuka preview yang bisa langsung diedit &amp; diunduh PDF / Word.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pilih Transaksi Rapat / Konsumsi</label>
              <select
                value={paketForm.transaksi_id}
                onChange={(e) => setPaketForm({ ...paketForm, transaksi_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                required
              >
                <option value="">-- Pilih Transaksi --</option>
                {(konsumsiTrxs.length > 0 ? konsumsiTrxs : trxs).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nomor_transaksi} ({formatTanggalID(t.tanggal)}) · {t.uraian}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Kegiatan</label>
              <input
                type="text"
                value={paketForm.tempat}
                onChange={(e) => setPaketForm({ ...paketForm, tempat: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu</label>
              <input
                type="text"
                value={paketForm.waktu}
                onChange={(e) => setPaketForm({ ...paketForm, waktu: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowPaketModal(false)} className="px-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg">
              Batal
            </button>
            <button
              type="submit"
              disabled={paketLoading}
              className="px-4 py-1.5 text-xs font-semibold bg-amber-800 hover:bg-amber-900 disabled:opacity-50 text-white rounded-lg"
            >
              {paketLoading ? 'Memproses...' : 'Buat 1 File Paket Rapat Lengkap'}
            </button>
          </div>
        </form>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
            {editId ? 'Edit Dokumen Lampiran Kegiatan' : 'Formulir Lampiran Kegiatan Resmi'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Dokumen</label>
              <select
                value={form.jenis}
                onChange={(e) => {
                  const nextJenis = e.target.value as LampiranKegiatanJenis;
                  setForm((prev) => ({
                    ...prev,
                    jenis: nextJenis,
                    waktu:
                      nextJenis === 'SURAT_TUGAS'
                        ? '08.00 WIB s.d. selesai'
                        : nextJenis === 'PAKET_RAPAT'
                          ? prev.waktu || '19.00 WIB (Ba’da Isyak)'
                          : prev.waktu,
                    judul:
                      nextJenis === 'SURAT_TUGAS' && prev.judul === 'Rapat Persiapan Peserta Didik Baru'
                        ? 'Melaksanakan Tugas / Perjalanan Dinas'
                        : nextJenis === 'BERITA_ACARA' && prev.judul === 'Rapat Persiapan Peserta Didik Baru'
                          ? 'Serah Terima Barang / Jasa'
                          : prev.judul,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <optgroup label="Format Resmi (Live Preview + PDF/Word)">
                  <option value="PAKET_RAPAT">Paket Rapat Lengkap (Undangan + Daftar Hadir + Notulen)</option>
                  <option value="SURAT_TUGAS">Surat Tugas / SPPD</option>
                  <option value="BERITA_ACARA">Berita Acara Serah Terima Barang / Jasa (BAST)</option>
                </optgroup>
                <optgroup label="Format Terpisah (Arsip Lama)">
                  <option value="UNDANGAN">Undangan Rapat / Kegiatan</option>
                  <option value="NOTULEN">Notulen Rapat / Kegiatan</option>
                  <option value="DAFTAR_HADIR">Daftar Hadir Rapat / Kegiatan</option>
                </optgroup>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {form.jenis === 'BERITA_ACARA'
                  ? 'Tautkan transaksi belanja agar data rekanan, nota/kwitansi, rincian barang, total & terbilang terisi otomatis.'
                  : form.jenis === 'SURAT_TUGAS'
                    ? 'Nomor, Dasar 1–2, tabel pegawai (NIP/NIK, Pangkat/Gol., Jabatan) & tanda tangan dapat diedit langsung di preview.'
                    : 'Format 3 halaman resmi: Hal. 1 Undangan, Hal. 2 Daftar Hadir, Hal. 3 Notulen.'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {form.jenis === 'BERITA_ACARA'
                  ? 'Tautkan Transaksi Belanja / Pengeluaran (Sangat Disarankan)'
                  : 'Tautkan ke Transaksi / BKU (Disarankan)'}
              </label>
              <select
                value={form.transaksi_id}
                onChange={(e) => handleSelectTransaksi(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Umum / Tidak Tertaut Transaksi --</option>
                {trxs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nomor_transaksi} · {formatTanggalID(t.tanggal)} · {t.uraian}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {form.jenis === 'BERITA_ACARA' ? 'Tanggal Serah Terima' : 'Tanggal Kegiatan'}{' '}
                {selectedTrx ? '(Tersinkron BKU)' : ''}
              </label>
              <input
                type="date"
                min={allowedMin}
                max={allowedMax}
                required
                readOnly={Boolean(selectedTrx)}
                value={selectedTrx ? selectedTrx.tanggal : form.tanggal}
                onChange={(e) => setForm({ ...form, tanggal: e.target.value })}
                className={`w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono ${
                  selectedTrx ? 'bg-slate-100 text-slate-600' : ''
                }`}
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-semibold text-slate-700">Nomor Surat / Dokumen (Otomatis Berurutan)</label>
                <button
                  type="button"
                  onClick={() => fetchNextNomor(form.jenis, selectedTrx ? selectedTrx.tanggal : form.tanggal)}
                  disabled={autoNumberLoading}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 disabled:opacity-50"
                  title="Ambil nomor urut otomatis berikutnya per unit & tahun"
                >
                  <RefreshCw className={`w-3 h-3 ${autoNumberLoading ? 'animate-spin' : ''}`} />
                  No. Otomatis
                </button>
              </div>
              <input
                type="text"
                value={form.nomor_dokumen}
                onChange={(e) => setForm({ ...form, nomor_dokumen: e.target.value })}
                placeholder={
                  form.jenis === 'SURAT_TUGAS'
                    ? `800/001/${activeJenjang?.kode || 'UNIT'}/VII/${tahun}`
                    : form.jenis === 'BERITA_ACARA'
                      ? `001/VII/BAST/${tahun}`
                      : `001/YPB.${activeJenjang?.kode || 'UNIT'}/U/VII/${tahun}`
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {form.jenis === 'BERITA_ACARA' ? 'Judul / Perihal Pengadaan' : form.jenis === 'SURAT_TUGAS' ? 'Perihal / Nama Penugasan' : 'Judul / Nama Kegiatan'}
              </label>
              <input
                type="text"
                required
                value={form.judul}
                onChange={(e) => setForm({ ...form, judul: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            {form.jenis !== 'BERITA_ACARA' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu</label>
                <input
                  type="text"
                  value={form.waktu}
                  onChange={(e) => setForm({ ...form, waktu: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}
            <div className={form.jenis === 'BERITA_ACARA' ? 'md:col-span-1' : 'md:col-span-3'}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {form.jenis === 'BERITA_ACARA'
                  ? 'Lokasi Penyerahan (Opsional)'
                  : form.jenis === 'SURAT_TUGAS'
                    ? 'Tempat / Lokasi Tujuan Tugas'
                    : 'Tempat Kegiatan / Tujuan Tugas'}
              </label>
              <input
                type="text"
                value={form.tempat}
                onChange={(e) => setForm({ ...form, tempat: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {form.jenis === 'NOTULEN'
                  ? 'Catatan Jalannya Rapat & Keputusan'
                  : form.jenis === 'UNDANGAN'
                    ? 'Isi Undangan & Agenda Rapat'
                    : form.jenis === 'SURAT_TUGAS'
                      ? 'Uraian Tugas (Bagian "Untuk")'
                      : form.jenis === 'BERITA_ACARA'
                        ? 'Catatan Tambahan Pengadaan / Barang (Opsional)'
                        : 'Agenda / Uraian Isi Dokumen'}
              </label>
              <textarea
                rows={3}
                value={form.agenda_uraian}
                onChange={(e) => setForm({ ...form, agenda_uraian: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-2">
            {form.jenis === 'BERITA_ACARA' ? (
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
                Untuk <strong>BAST Barang / Jasa</strong>, tabel rincian barang/jasa (8 kolom + Total + Terbilang), identitas Pihak Pertama (dari Master Rekanan / Toko), dan Pihak Kedua (Kepala / Penerima) akan langsung dibuat saat Anda menekan <strong>Simpan Lampiran</strong> dan bisa diedit langsung di layar preview.
              </div>
            ) : (
            <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800">
                {form.jenis === 'SURAT_TUGAS' ? 'Daftar Pegawai yang Ditugaskan (Kepada)' : 'Daftar Peserta / Petugas / Panitia'}
              </label>
              <div className="flex items-center gap-2">
                {ustadzList.length > 0 && (
                  <button
                    type="button"
                    onClick={importUstadzToPeserta}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200"
                  >
                    <UserPlus className="w-3.5 h-3.5" /> Muat dari Data {terms.pendidik} ({ustadzList.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPeserta([...peserta, { nama: '', jabatan: '', keterangan: '' }])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Baris
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2">Nama Lengkap</th>
                    <th className="text-left px-3 py-2">Jabatan / Unsur</th>
                    <th className="text-left px-3 py-2">Keterangan / Catatan</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {peserta.map((p, idx) => (
                    <tr key={idx}>
                      <td className="p-2">
                        <input
                          type="text"
                          value={p.nama}
                          onChange={(e) => {
                            const next = [...peserta];
                            next[idx].nama = e.target.value;
                            setPeserta(next);
                          }}
                          className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          placeholder="Nama peserta"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={p.jabatan}
                          onChange={(e) => {
                            const next = [...peserta];
                            next[idx].jabatan = e.target.value;
                            setPeserta(next);
                          }}
                          className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          placeholder="Guru / Komite / Bendahara"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={p.keterangan || ''}
                          onChange={(e) => {
                            const next = [...peserta];
                            next[idx].keterangan = e.target.value;
                            setPeserta(next);
                          }}
                          className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          placeholder="Hadir / Keterangan"
                        />
                      </td>
                      <td className="p-2 text-center">
                        {peserta.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setPeserta(peserta.filter((_, i) => i !== idx))}
                            className="text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
              {editId ? 'Simpan Perubahan' : 'Simpan Lampiran'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul, nomor surat, no. transaksi, tempat..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <select
            value={jenisFilter}
            onChange={(e) => setJenisFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-700"
            aria-label="Filter jenis dokumen"
          >
            <option value="SEMUA">Semua Jenis Dokumen</option>
            <option value="PAKET_RAPAT">Paket Rapat (3-in-1)</option>
            <option value="SURAT_TUGAS">Surat Tugas / SPPD</option>
            <option value="BERITA_ACARA">BAST Barang / Jasa</option>
            <option value="ARSIP_LAMA">Arsip Format Terpisah</option>
          </select>
          <select
            value={linkFilter}
            onChange={(e) => setLinkFilter(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-700"
            aria-label="Filter status tautan transaksi"
          >
            <option value="SEMUA">Semua Status Tautan ({rows.length})</option>
            <option value="TERTAUT">Tertaut Transaksi ({linkedCount})</option>
            <option value="UMUM">Belum Tertaut / Umum ({unlinkedCount})</option>
          </select>
        </div>
        <div className="text-[11px] text-slate-500 font-medium whitespace-nowrap">
          Menampilkan <span className="font-bold text-slate-800">{filteredRows.length}</span> dari {rows.length} dokumen
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto overflow-y-auto max-h-[72vh] shadow-xs">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
            <tr>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap w-[96px]">Tanggal</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[140px]">Jenis Dokumen</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[250px] max-w-[380px]">Judul, Nomor &amp; Ref. Transaksi</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[150px] max-w-[210px]">Tempat / Peserta</th>
              <th className="sticky right-0 z-20 bg-slate-50 text-right px-3 py-3 font-semibold whitespace-nowrap w-[210px] shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.2)]">
                Aksi
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  <ClipboardList className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  {rows.length === 0
                    ? 'Belum ada lampiran undangan / notulen / daftar hadir / surat tugas / berita acara kegiatan.'
                    : 'Tidak ada dokumen yang cocok dengan pencarian atau filter yang dipilih.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((r) => {
                let count = 0;
                try {
                  count = JSON.parse(r.peserta_json || '[]').length;
                } catch {
                  count = 0;
                }
                const isLockedRow = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                const moreItems: RowActionItem[] = [
                  {
                    label: 'Download Word (.docx)',
                    icon: <FileText className="w-3.5 h-3.5" />,
                    tone: 'primary',
                    onClick: () =>
                      downloadAuthFile(
                        withJenjang(`/api/lampiran-kegiatan/${r.id}/docx`),
                        `${docFilePrefix(r.jenis)}_${r.id}.docx`
                      ),
                  },
                ];
                if (!isLockedRow) {
                  moreItems.push(
                    {
                      label: 'Edit Metadata',
                      icon: <Edit3 className="w-3.5 h-3.5" />,
                      onClick: () => handleEdit(r),
                      dividerBefore: true,
                    },
                    {
                      label: 'Hapus Dokumen',
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      tone: 'danger',
                      onClick: () => handleDelete(r.id),
                    }
                  );
                }
                return (
                  <tr key={r.id} className="group hover:bg-slate-50 align-top">
                    <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(r.tanggal)}</td>
                    <td className="px-3 py-2.5 text-xs font-semibold text-emerald-900 whitespace-nowrap">{jenisLabel(r.jenis)}</td>
                    <td className="px-3 py-2.5 min-w-[250px] max-w-[380px]">
                      <div className="font-semibold text-slate-900 text-xs leading-snug line-clamp-2 break-words" title={r.judul}>
                        {r.judul}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {r.nomor_dokumen && <span className="text-[11px] font-mono text-slate-500">No: {r.nomor_dokumen}</span>}
                        {r.nomor_transaksi ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-emerald-50 text-emerald-900 border border-emerald-200 rounded">
                            <Link2 className="w-3 h-3" /> {r.nomor_transaksi}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            <Unlink2 className="w-3 h-3" /> Belum tertaut
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600 min-w-[150px] max-w-[210px]">
                      <div className="line-clamp-1" title={r.tempat || '-'}>{r.tempat || '-'}</div>
                      <div className="text-[11px] text-slate-400">{count} orang tercantum</div>
                    </td>
                    <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewTarget({ id: r.id, jenis: r.jenis, readOnly: isLockedRow })}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold border border-indigo-200 bg-indigo-50 text-indigo-900 rounded hover:bg-indigo-100"
                          title={`Buka preview ${jenisLabel(r.jenis)} yang bisa langsung diedit`}
                        >
                          <Eye className="w-3.5 h-3.5" /> {isLockedRow ? 'Preview' : 'Edit Isi'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const isMeeting = r.jenis !== 'SURAT_TUGAS' && r.jenis !== 'BERITA_ACARA';
                            const url = isMeeting
                              ? `/api/lampiran-kegiatan/${r.id}/pdf?mode=paket`
                              : `/api/lampiran-kegiatan/${r.id}/pdf`;
                            downloadAuthFile(withJenjang(url), `${docFilePrefix(r.jenis)}_${r.id}.pdf`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-rose-200 bg-rose-50 text-rose-900 rounded hover:bg-rose-100"
                          title={`Download PDF (${jenisLabel(r.jenis)})`}
                        >
                          <Printer className="w-3.5 h-3.5" /> PDF
                        </button>
                        {isLockedRow && (
                          <span className="inline-flex items-center px-1.5 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded" title="Arsip">
                            <Lock className="w-3 h-3" />
                          </span>
                        )}
                        <RowActionMenu items={moreItems} />
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {previewTarget &&
        (previewTarget.jenis === 'SURAT_TUGAS' || previewTarget.jenis === 'BERITA_ACARA' ? (
          <SppdBastEditorModal
            lampiranId={previewTarget.id}
            ustadzList={ustadzList}
            readOnly={previewTarget.readOnly}
            onClose={() => setPreviewTarget(null)}
            onSaved={() => load()}
          />
        ) : (
          <PaketRapatEditorModal
            lampiranId={previewTarget.id}
            ustadzList={ustadzList}
            readOnly={previewTarget.readOnly}
            onClose={() => setPreviewTarget(null)}
            onSaved={() => load()}
          />
        ))}
    </div>
  );
}
