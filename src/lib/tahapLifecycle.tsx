import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Eye,
  Lock,
  ShieldAlert,
  Unlock,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, getAuthToken, withJenjang } from './api';
import { formatRupiah } from './format';
import { ProtectedPdfFrame } from '../components/ProtectedMedia';
import type { TahapLifecycleStatus } from '../types';

export function getTahap2DefaultDate(tahun = getApiTahun()): string {
  const min = `${tahun}-07-01`;
  const max = `${tahun}-12-31`;
  const today = new Date().toISOString().slice(0, 10);
  if (today >= min && today <= max) return today;
  if (today > max) return max;
  return min;
}

export function getEffectiveDefaultDate(
  tahun = getApiTahun(),
  onlyTahap2 = false
): string {
  if (onlyTahap2) return getTahap2DefaultDate(tahun);
  const min = `${tahun}-01-01`;
  const max = `${tahun}-12-31`;
  const today = new Date().toISOString().slice(0, 10);
  if (today >= min && today <= max) return today;
  if (today > max) return max;
  return min;
}

export function isDateInTahap1(
  dateStr?: string | null,
  tahun = getApiTahun()
): boolean {
  const d = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return d >= `${tahun}-01-01` && d <= `${tahun}-06-30`;
}

export function notifyTahapChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('spj-tahap-changed'));
  }
}

export async function fetchTahapStatus(): Promise<TahapLifecycleStatus> {
  return apiFetch<TahapLifecycleStatus>('/api/tahap-status');
}

export async function closeAndArchiveTahap1Api(
  catatan?: string
): Promise<TahapLifecycleStatus> {
  const res = await apiFetch<TahapLifecycleStatus>('/api/tahap/tutup-arsipkan', {
    method: 'POST',
    body: JSON.stringify({ catatan: catatan || '' }),
  });
  notifyTahapChanged();
  return res;
}

export async function reopenTahap1Api(
  catatan?: string
): Promise<TahapLifecycleStatus> {
  const res = await apiFetch<TahapLifecycleStatus>('/api/tahap/buka-kembali', {
    method: 'POST',
    body: JSON.stringify({ catatan: catatan || '' }),
  });
  notifyTahapChanged();
  return res;
}

export function useTahapStatus(extraDep?: unknown) {
  const [status, setStatus] = useState<TahapLifecycleStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!getAuthToken()) {
      setStatus(null);
      setLoading(false);
      return;
    }
    try {
      const data = await fetchTahapStatus();
      setStatus(data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [extraDep]);

  useEffect(() => {
    reload();
    const handler = () => {
      reload();
    };
    window.addEventListener('spj-tahap-changed', handler);
    return () => window.removeEventListener('spj-tahap-changed', handler);
  }, [reload]);

  const tahun = status?.tahun || getApiTahun();
  const onlyTahap2 = Boolean(status?.onlyTahap2);
  const allowedMin = onlyTahap2 ? `${tahun}-07-01` : `${tahun}-01-01`;
  const allowedMax = `${tahun}-12-31`;

  return { status, loading, reload, onlyTahap2, allowedMin, allowedMax, tahun };
}

export function TahapModeBanner({
  status,
  contextLabel = 'Pembukuan & Transaksi',
  onActionClose,
}: {
  status: TahapLifecycleStatus | null;
  contextLabel?: string;
  onActionClose?: () => void;
}) {
  if (!status) return null;
  const tahun = status.tahun || getApiTahun();

  if (status.onlyTahap2) {
    return (
      <div className="bg-emerald-950 text-white rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-emerald-800 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-emerald-800/70 text-emerald-200 shrink-0 mt-0.5">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-bold tracking-wide uppercase text-emerald-300">
              Mode Pengisian Khusus LPJ Tahap II Aktif (01 Juli – 31 Desember {tahun})
            </p>
            <p className="text-xs text-emerald-100 mt-0.5 leading-relaxed">
              SPJ Tahap I ({tahun}) telah ditutup &amp; diarsipkan permanen. {contextLabel} kini difokuskan khusus untuk periode{' '}
              <span className="font-semibold text-white">Tahap II</span> dan hanya memuat dana serta transaksi Tahap II saja.
            </p>
          </div>
        </div>
        {status.tahap1.hasArsipPdf && (
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang('/api/tahap/arsip-pdf?download=1'),
                `ARSIP_SPJ_TAHAP_1_${tahun}.pdf`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-xs font-semibold text-white border border-emerald-700"
          >
            <Download className="w-3.5 h-3.5" /> Arsip PDF Tahap I
          </button>
        )}
      </div>
    );
  }

  if (status.tahap2Disbursed && onActionClose) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Archive className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-amber-950">
              Pencairan Dana Tahap II Sudah Diterima ({formatRupiah(status.totalTahap2Pencairan)})
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              Anda dapat menutup &amp; mengarsipkan Laporan SPJ Tahap I sekarang agar transaksi dan pembukuan difokuskan ke LPJ Tahap II.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onActionClose}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold"
        >
          <Archive className="w-3.5 h-3.5" /> Tutup &amp; Arsipkan SPJ Tahap 1
        </button>
      </div>
    );
  }

  return null;
}

export function TahapArchivePanel({
  status,
  onUpdated,
  showMsg,
  canClose = true,
  canReopen = false,
  compact = false,
}: {
  status: TahapLifecycleStatus | null;
  onUpdated?: (next: TahapLifecycleStatus) => void;
  showMsg?: (msg: string, isError?: boolean) => void;
  canClose?: boolean;
  canReopen?: boolean;
  compact?: boolean;
}) {
  const [catatan, setCatatan] = useState('');
  const [confirmMode, setConfirmMode] = useState<'CLOSE' | 'REOPEN' | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!status) return null;
  const tahun = status.tahun || getApiTahun();
  const isClosed = status.onlyTahap2;

  const handleClose = async () => {
    setBusy(true);
    try {
      const next = await closeAndArchiveTahap1Api(catatan);
      setConfirmMode(null);
      setCatatan('');
      onUpdated?.(next);
      showMsg?.(
        `Laporan SPJ Tahap I TA ${tahun} berhasil ditutup, diarsipkan ke PDF permanen, dan mode pengisian LPJ Tahap II telah dibuka.`
      );
    } catch (e: any) {
      showMsg?.(e.message || 'Gagal menutup & mengarsipkan SPJ Tahap I.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleReopen = async () => {
    setBusy(true);
    try {
      const next = await reopenTahap1Api(catatan);
      setConfirmMode(null);
      setCatatan('');
      onUpdated?.(next);
      showMsg?.(`SPJ Tahap I TA ${tahun} dibuka kembali untuk penyesuaian.`);
    } catch (e: any) {
      showMsg?.(e.message || 'Gagal membuka kembali Tahap I.', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-5 shadow-xs ${
        isClosed
          ? 'bg-emerald-50/70 border-emerald-200'
          : status.tahap2Disbursed
            ? 'bg-amber-50/80 border-amber-300'
            : 'bg-white border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            {isClosed ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-bold bg-emerald-900 text-white">
                <Lock className="w-3 h-3" /> TAHAP I DITUTUP &amp; DIARSIPKAN
              </span>
            ) : status.tahap2Disbursed ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-bold bg-amber-600 text-white">
                <CheckCircle2 className="w-3 h-3" /> TAHAP II SUDAH CAIR — SIAP TUTUP TAHAP I
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-bold bg-slate-200 text-slate-700">
                <ShieldAlert className="w-3 h-3" /> TAHAP I MASIH AKTIF
              </span>
            )}
            <span className="text-xs text-slate-500 font-medium">TA {tahun}</span>
          </div>
          <h3 className="text-base font-bold text-slate-900">
            Penutup Laporan SPJ Tahap I &amp; Penguncian Mode LPJ Tahap II
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
            {isClosed
              ? `SPJ Tahap I (Januari–Juni ${tahun}) telah ditutup oleh ${status.tahap1.closed_by_nama || 'Pengelola'} pada ${status.tahap1.closed_at || '-'}. Transaksi, BKU, Pembantu Kas/Bank/Pajak, Kwitansi, Nota, dan Editor LPJ kini difokuskan khusus untuk pengisian LPJ Tahap II (01 Juli – 31 Desember ${tahun}).`
              : status.tahap2Disbursed
                ? `Pencairan Tahap II sebesar ${formatRupiah(status.totalTahap2Pencairan)} telah tercatat diterima. Tutup & arsipkan laporan SPJ Tahap I menjadi PDF permanen agar transaksi periode berikutnya khusus mengisi LPJ Tahap II.`
                : `Tombol penutupan & arsip SPJ Tahap I akan aktif otomatis setelah Pencairan Dana Tahap II (status DITERIMA) dicatat di menu Pencairan Dana.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isClosed ? (
            <>
              {status.tahap1.hasArsipPdf && (
                <>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-50 text-xs font-semibold"
                  >
                    <Eye className="w-4 h-4" /> Pratinjau Arsip Tahap I
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadAuthFile(
                        withJenjang('/api/tahap/arsip-pdf?download=1'),
                        `ARSIP_SPJ_TAHAP_1_${tahun}.pdf`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold"
                  >
                    <Download className="w-4 h-4" /> Unduh Arsip PDF Tahap I
                  </button>
                </>
              )}
              {canReopen && (
                <button
                  type="button"
                  onClick={() => setConfirmMode('REOPEN')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  <Unlock className="w-3.5 h-3.5" /> Buka Kembali Tahap I
                </button>
              )}
            </>
          ) : (
            canClose && (
              <button
                type="button"
                disabled={!status.tahap2Disbursed}
                onClick={() => setConfirmMode('CLOSE')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-900 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-bold shadow-xs transition-colors"
              >
                <Archive className="w-4 h-4" /> Tutup Laporan SPJ Tahap 1 &amp; Arsipkan
              </button>
            )
          )}
        </div>
      </div>

      {!compact && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-200/80 text-xs">
          <div className="bg-white/90 rounded-lg p-3 border border-slate-200/80">
            <p className="text-[11px] text-slate-500">Penerimaan Tahap I</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {formatRupiah(status.tahap1.total_penerimaan)}
            </p>
          </div>
          <div className="bg-white/90 rounded-lg p-3 border border-slate-200/80">
            <p className="text-[11px] text-slate-500">Realisasi Tahap I</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {formatRupiah(status.tahap1.total_pengeluaran)}
            </p>
          </div>
          <div className="bg-white/90 rounded-lg p-3 border border-slate-200/80">
            <p className="text-[11px] text-slate-500">Saldo Akhir Tahap I (Diarsipkan)</p>
            <p className="text-sm font-bold text-emerald-900 mt-0.5 font-mono tabular-nums">
              {formatRupiah(status.tahap1.saldo_akhir_bku)}
            </p>
          </div>
          <div className="bg-white/90 rounded-lg p-3 border border-slate-200/80">
            <p className="text-[11px] text-slate-500">Transaksi &amp; Pencairan Tahap II</p>
            <p className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {status.tahap1.jumlah_transaksi} trx •{' '}
              <span className={status.tahap2Disbursed ? 'text-emerald-700' : 'text-amber-700'}>
                {status.tahap2Disbursed ? formatRupiah(status.totalTahap2Pencairan) : 'Belum Cair'}
              </span>
            </p>
          </div>
        </div>
      )}

      {previewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                Arsip Permanen SPJ Tahap I TA {tahun}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang('/api/tahap/arsip-pdf?download=1'),
                      `ARSIP_SPJ_TAHAP_1_${tahun}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-md hover:bg-emerald-800"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="p-1 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <ProtectedPdfFrame
              src={withJenjang('/api/tahap/arsip-pdf')}
              title={`Arsip SPJ Tahap I TA ${tahun}`}
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}

      {confirmMode === 'CLOSE' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-emerald-100 text-emerald-900 shrink-0">
                <Archive className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  Tutup &amp; Arsipkan Laporan SPJ Tahap I TA {tahun}?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Sistem akan menyusun PDF lengkap SPJ Tahap I (Januari–Juni {tahun}), menyimpan arsip permanen (saldo akhir Tahap I{' '}
                  <span className="font-bold text-emerald-900">
                    {formatRupiah(status.liveTahap1.saldo_akhir_bku)}
                  </span>
                  ), mengunci perubahan data Tahap I, serta membuka mode khusus pengisian LPJ Tahap II (01 Juli–31 Desember {tahun}) yang hanya memuat dana dan transaksi Tahap II saja.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Penutupan / Arsip (Opsional)
              </label>
              <input
                type="text"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                placeholder="Contoh: SPJ Tahap I selesai diaudit bendahara & siap lanjut Tahap II"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmMode(null)}
                className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleClose}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg disabled:opacity-60"
              >
                <Archive className="w-3.5 h-3.5" />
                {busy ? 'Menyusun Arsip PDF...' : 'Ya, Tutup & Arsipkan Tahap I'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmMode === 'REOPEN' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <h4 className="text-base font-bold text-slate-900">
              Buka Kembali Periode SPJ Tahap I TA {tahun}?
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              Membuka kembali Tahap I hanya disarankan bagi Admin bila terdapat koreksi mendesak. File arsip PDF sebelumnya tetap tersimpan hingga Anda menutup kembali Tahap I.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Alasan Pembukaan Kembali
              </label>
              <input
                type="text"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                placeholder="Contoh: Revisi dokumen pendukung transaksi bulan Mei"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmMode(null)}
                className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleReopen}
                className="px-4 py-2 text-xs font-bold bg-amber-700 hover:bg-amber-800 text-white rounded-lg disabled:opacity-60"
              >
                {busy ? 'Memproses...' : 'Ya, Buka Kembali'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
