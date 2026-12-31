import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiFetch, getApiJenjangId, getApiTahun } from '../lib/api';
import type { JenjangInfo } from '../types';

type ResetTahap = 'TAHAP_1' | 'TAHAP_2' | 'TAHUNAN';
type ResetScope = 'ACTIVE' | 'ALL';

interface ResetPreviewResponse {
  tahun: number;
  tahap: ResetTahap;
  units: Array<{ id: number; kode: string; nama_singkat: string }>;
  counts: {
    transaksi: number;
    detail_transaksi: number;
    kwitansi: number;
    nota: number;
    dokumen_pendukung: number;
    pajak: number;
    persetujuan: number;
    pencairan_dana: number;
    mutasi_kas: number;
    berita_acara_kas: number;
    lampiran_kegiatan: number;
    spj_tahap_status: number;
    spj_draft_sections: number;
    pagu_anggaran: number;
    alokasi_anggaran: number;
    inventaris: number;
    buku_kas_rebuilt: number;
    pengaturan_nomor_reset: number;
  };
  filesTotal: number;
  filesExistingOnDisk: number;
  survivingTransactionsDetachedFromAlokasi: number;
  survivingArkasDetachedFromAlokasi: number;
  dateRange: { start: string; end: string } | null;
}

interface ResetResultResponse {
  ok: true;
  backupFile: string;
  deletedCounts: ResetPreviewResponse['counts'];
  deletedFilesCount: number;
  skippedFilesCount: number;
  affectedUnits: Array<{ id: number; kode: string; nama_singkat: string }>;
}

const TAHAP_OPTIONS: Array<{ value: ResetTahap; label: string; desc: string }> = [
  { value: 'TAHAP_1', label: 'Tahap I (Januari – Juni)', desc: 'Hapus transaksi, kas, pencairan, BA kas & arsip Tahap I saja.' },
  { value: 'TAHAP_2', label: 'Tahap II (Juli – Desember)', desc: 'Hapus transaksi, kas, pencairan, BA kas & arsip Tahap II saja.' },
  { value: 'TAHUNAN', label: 'Tahap I & II (1 Tahun Penuh)', desc: 'Hapus seluruh pelaporan SPJ, kas, & naskah draft tahun ini.' },
];

export default function ResetSpjModal({
  open,
  activeJenjang,
  jenjangList,
  defaultTahap,
  onClose,
  onSuccess,
}: {
  open: boolean;
  activeJenjang?: JenjangInfo;
  jenjangList?: JenjangInfo[];
  defaultTahap?: ResetTahap;
  onClose: () => void;
  onSuccess: (summary: string) => void;
}) {
  const tahun = getApiTahun();
  const activeJenjangId = activeJenjang?.id || getApiJenjangId();

  const [scope, setScope] = useState<ResetScope>('ACTIVE');
  const [tahap, setTahap] = useState<ResetTahap>(defaultTahap || 'TAHUNAN');
  const [includePagu, setIncludePagu] = useState(true);
  const [includeInventaris, setIncludeInventaris] = useState(false);
  const [resetCounters, setResetCounters] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');

  const [preview, setPreview] = useState<ResetPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setScope('ACTIVE');
    setTahap(defaultTahap || 'TAHUNAN');
    setIncludePagu(true);
    setIncludeInventaris(false);
    setResetCounters(false);
    setConfirmText('');
    setPassword('');
    setSubmitError(null);
    setPreviewError(null);
  }, [open, defaultTahap]);

  useEffect(() => {
    if (!open) return;
    if (scope === 'ALL' && tahap === 'TAHUNAN') {
      setResetCounters(true);
    }
  }, [open, scope, tahap]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingPreview(true);
    setPreviewError(null);
    apiFetch<ResetPreviewResponse>('/api/spj/reset-preview', {
      method: 'POST',
      body: JSON.stringify({
        scope,
        tahap,
        tahun,
        jenjang_id: activeJenjangId,
        includePagu,
        includeInventaris,
        resetCounters,
      }),
    })
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(err?.message || 'Gagal menghitung pratinjau data yang akan dihapus.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, scope, tahap, tahun, activeJenjangId, includePagu, includeInventaris, resetCounters]);

  if (!open) return null;

  const confirmReady = confirmText.trim().toUpperCase() === 'HAPUS' && password.length > 0 && !submitting && !loadingPreview && !previewError;

  const handleClose = () => {
    if (submitting) return;
    setPassword('');
    setConfirmText('');
    setSubmitError(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmReady) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await apiFetch<ResetResultResponse>('/api/spj/reset-data', {
        method: 'POST',
        body: JSON.stringify({
          scope,
          tahap,
          tahun,
          jenjang_id: activeJenjangId,
          includePagu,
          includeInventaris,
          resetCounters,
          confirmText,
          password,
        }),
      });
      const unitDesc =
        result.affectedUnits.length === 1
          ? result.affectedUnits[0].nama_singkat
          : `${result.affectedUnits.length} lembaga`;
      const tahapDesc = tahap === 'TAHAP_1' ? 'Tahap I' : tahap === 'TAHAP_2' ? 'Tahap II' : 'Tahap I & II';
      setPassword('');
      setConfirmText('');
      onSuccess(
        `Berhasil menghapus data SPJ ${tahapDesc} TA ${tahun} (${unitDesc}): ${result.deletedCounts.transaksi} transaksi, ${result.deletedCounts.pencairan_dana} pencairan, ${result.deletedCounts.mutasi_kas} mutasi kas, ${result.deletedCounts.pagu_anggaran} pagu, ${result.deletedCounts.alokasi_anggaran} alokasi, dan ${result.deletedFilesCount} file fisik dihapus permanen. Backup otomatis: ${result.backupFile}.`
      );
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Gagal menghapus data pelaporan SPJ.');
    } finally {
      setSubmitting(false);
    }
  };

  const previewItems = preview
    ? [
        { label: 'Transaksi Belanja', value: preview.counts.transaksi },
        { label: 'Detail Item / Kwitansi / Nota', value: `${preview.counts.detail_transaksi} / ${preview.counts.kwitansi} / ${preview.counts.nota}` },
        { label: 'File Upload (Nota/Bukti/SP2D/PDF)', value: `${preview.filesExistingOnDisk} file fisik (${preview.counts.dokumen_pendukung} dok.)` },
        { label: 'Pencairan Dana (SP2D)', value: preview.counts.pencairan_dana },
        { label: 'Mutasi Kas & Bank', value: preview.counts.mutasi_kas },
        { label: 'Berita Acara Kas', value: preview.counts.berita_acara_kas },
        { label: 'Lampiran Kegiatan & Rapat', value: preview.counts.lampiran_kegiatan },
        { label: 'Arsip Status Tahap', value: preview.counts.spj_tahap_status },
        { label: 'Pagu Anggaran', value: includePagu ? preview.counts.pagu_anggaran : 0 },
        { label: 'Alokasi Anggaran', value: includePagu ? preview.counts.alokasi_anggaran : 0 },
        { label: 'Pajak / Persetujuan', value: `${preview.counts.pajak} / ${preview.counts.persetujuan}` },
        { label: 'Inventaris (KIB)', value: includeInventaris ? preview.counts.inventaris : 0 },
      ]
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]">
      <div className="bg-white border border-red-200 rounded-xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-4 bg-red-50 border-b border-red-200 rounded-t-xl">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-red-100 text-red-700 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-red-950">Hapus Data Pelaporan SPJ &amp; Kas (Super Admin Yayasan)</h2>
              <p className="text-[11px] text-red-800 mt-0.5">
                Kosongkan data SPJ Tahap I / Tahap II, kas/bank lembaga, pagu &amp; alokasi anggaran tahun {tahun} untuk pengisian ulang.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="p-1.5 text-red-700 hover:bg-red-100 rounded-lg transition-colors"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Cakupan Lembaga */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">1. Cakupan Lembaga</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label
                className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer text-xs transition-colors ${
                  scope === 'ACTIVE' ? 'border-red-600 bg-red-50/60' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="resetScope"
                  checked={scope === 'ACTIVE'}
                  onChange={() => setScope('ACTIVE')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold text-slate-900">
                    Unit Aktif: {activeJenjang?.nama_singkat || `Jenjang #${activeJenjangId}`}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Hanya lembaga yang sedang dibuka saat ini.</div>
                </div>
              </label>
              <label
                className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer text-xs transition-colors ${
                  scope === 'ALL' ? 'border-red-600 bg-red-50/60' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="resetScope"
                  checked={scope === 'ALL'}
                  onChange={() => setScope('ALL')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold text-slate-900">
                    Semua Lembaga ({jenjangList?.length || 'Seluruh'} Unit)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Hapus data SPJ di seluruh sekolah/madrasah yayasan.</div>
                </div>
              </label>
            </div>
          </div>

          {/* Periode SPJ */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">2. Periode Pelaporan SPJ (TA {tahun})</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {TAHAP_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer text-xs transition-colors ${
                    tahap === opt.value ? 'border-red-600 bg-red-50/60' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="resetTahap"
                    checked={tahap === opt.value}
                    onChange={() => setTahap(opt.value)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900">{opt.label}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Opsi Tambahan */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="text-xs font-bold text-slate-800">3. Opsi Penghapusan</div>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={includePagu}
                onChange={(e) => setIncludePagu(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <span className="font-semibold text-slate-900">Hapus Pagu &amp; Alokasi Anggaran</span>
                <span className="block text-[11px] text-slate-500">
                  Menghapus pagu &amp; rincian alokasi tahun {tahun} untuk lembaga terpilih agar dapat diisi ulang dari awal.
                </span>
              </div>
            </label>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={resetCounters}
                onChange={(e) => setResetCounters(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <span className="font-semibold text-slate-900">Reset counter penomoran otomatis ke 0001</span>
                <span className="block text-[11px] text-slate-500">
                  Counter global tahun {tahun} (TRX, KWT, NOT, PCR, SPJ, MTS). Disarankan hanya saat reset 1 tahun penuh semua lembaga.
                </span>
              </div>
            </label>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={includeInventaris}
                onChange={(e) => setIncludeInventaris(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <span className="font-semibold text-slate-900">Hapus juga data Inventaris &amp; Aset (KIB) terkait</span>
                <span className="block text-[11px] text-slate-500">
                  Jika tidak dicentang, data inventaris tetap disimpan dan tautan transaksinya dilepas otomatis.
                </span>
              </div>
            </label>
          </div>

          {/* Live Preview */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800">
                Pratinjau Data yang Akan Dihapus
                {preview?.dateRange ? ` (${preview.dateRange.start} s.d. ${preview.dateRange.end})` : ` (Seluruh TA ${tahun})`}
              </span>
              {loadingPreview && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin" /> Menghitung...
                </span>
              )}
            </div>
            {previewError ? (
              <div className="p-3 text-xs text-red-700 bg-red-50">{previewError}</div>
            ) : preview ? (
              <div className="p-3 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {previewItems.map((item) => (
                    <div key={item.label} className="rounded-md border border-slate-200 px-2.5 py-1.5 bg-slate-50/50">
                      <div className="text-[10px] text-slate-500 leading-tight">{item.label}</div>
                      <div className="text-xs font-bold font-mono text-slate-900 mt-0.5">{item.value}</div>
                    </div>
                  ))}
                </div>
                {preview.survivingTransactionsDetachedFromAlokasi > 0 && includePagu && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                    Perhatian: {preview.survivingTransactionsDetachedFromAlokasi} transaksi di tahap lain akan tetap tersimpan, namun tautan alokasi anggarannya dilepas karena pagu/alokasi bersifat tahunan.
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 text-xs text-slate-500">Memuat ringkasan data...</div>
            )}
          </div>

          {/* Warning Banner */}
          <div className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3 text-[11px] text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">File fisik bukti, nota, foto kegiatan, SP2D, dan arsip PDF tahap akan DIHAPUS PERMANEN dari server.</p>
              <p className="text-red-800">
                Sistem tetap membuat <strong>backup database otomatis (.db)</strong> sebelum penghapusan. Data master (Profil Yayasan &amp; Lembaga, PTK/Ustadz, Siswa, Rekanan, Akun Pengguna, dan Iuran) <strong>tidak tersentuh</strong>, serta BKU, Kas Tunai, dan Bank akan dihitung ulang otomatis.
              </p>
            </div>
          </div>

          {/* Konfirmasi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Ketik <span className="font-mono text-red-700">HAPUS</span> untuk konfirmasi
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="HAPUS"
                autoComplete="off"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">Kata Sandi Super Admin Yayasan</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan kata sandi Anda"
                autoComplete="current-password"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          {submitError && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {submitError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!confirmReady}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg shadow-xs transition-colors"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {submitting ? 'Membuat Backup & Menghapus...' : 'Hapus Permanen Data SPJ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
