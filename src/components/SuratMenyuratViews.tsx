import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Inbox,
  Send,
  FileSignature,
  ScrollText,
  Settings2,
  BookOpen,
  FolderKanban,
  Plus,
  Search,
  Download,
  Printer,
  FileText,
  Upload,
  Trash2,
  Edit3,
  QrCode,
  CheckCircle2,
  Clock,
  AlertCircle,
  X,
  RefreshCw,
  Folder,
  ArrowRight,
  UserCheck,
  Award,
  Paperclip,
  ExternalLink,
  Copy,
  FileSpreadsheet,
  Save,
  Users,
  UserPlus,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, getAuthToken, withJenjang } from '../lib/api';
import { formatTanggalID } from '../lib/format';
import type {
  AuthUser,
  JenjangInfo,
  MenuKey,
  SuratArah,
  SuratDisposisiRow,
  SuratKlasifikasiRow,
  SuratLookupPerson,
  SuratMetaResponse,
  SuratPengaturanRow,
  SuratSifat,
  SuratSkPanitiaRow,
  SuratSkSiswaRow,
  SuratStatusTtd,
  SuratTemplateRow,
  SuratTransaksiRow,
} from '../types';
import { ConfirmDialog, ProtectedImage, ProtectedPdfFrame } from './ProtectedMedia';
import SkUstadzView from './SkUstadzView';

interface CommonViewProps {
  user?: AuthUser;
  activeJenjang?: JenjangInfo;
  activeTahun?: number;
  onNavigate?: (menu: MenuKey) => void;
  onOpenProfilKop?: () => void;
  onChanged?: () => void;
}

interface SuratSkViewProps extends CommonViewProps {
  defaultTab?: 'pengangkatan' | 'umum';
  initialSkUstadzId?: number | null;
}

const WRITE_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

const BULAN_OPTIONS = [
  { v: 1, label: 'Januari (I)' },
  { v: 2, label: 'Februari (II)' },
  { v: 3, label: 'Maret (III)' },
  { v: 4, label: 'April (IV)' },
  { v: 5, label: 'Mei (V)' },
  { v: 6, label: 'Juni (VI)' },
  { v: 7, label: 'Juli (VII)' },
  { v: 8, label: 'Agustus (VIII)' },
  { v: 9, label: 'September (IX)' },
  { v: 10, label: 'Oktober (X)' },
  { v: 11, label: 'November (XI)' },
  { v: 12, label: 'Desember (XII)' },
];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function canWriteSurat(user?: AuthUser): boolean {
  if (!user) return true;
  return WRITE_ROLES.has(user.role);
}

function substituteTemplate(
  tpl: string,
  vars: Record<string, string | undefined | null>
): string {
  let out = String(tpl || '');
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`\\{\\{${k}\\}\\}`, 'gi');
    out = out.replace(re, String(v ?? '—'));
  }
  return out;
}

function statusTtdBadge(status: SuratStatusTtd | string): { label: string; cls: string } {
  switch (status) {
    case 'DISETUJUI':
      return { label: 'Disetujui', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'MENUNGGU_TTD':
      return { label: 'Menunggu TTD', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'ARSIP':
      return { label: 'Arsip', cls: 'bg-indigo-50 text-[#3B449B] border-indigo-200' };
    default:
      return { label: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  }
}

function arahBadge(arah: SuratArah | string): { label: string; cls: string } {
  switch (arah) {
    case 'MASUK':
      return { label: 'Surat Masuk', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'KELUAR':
      return { label: 'Surat Keluar', cls: 'bg-indigo-50 text-[#3B449B] border-indigo-200' };
    case 'SK':
      return { label: 'SK', cls: 'bg-amber-50 text-amber-900 border-amber-200' };
    case 'KETERANGAN':
      return { label: 'Keterangan', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    default:
      return { label: arah, cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  }
}

function sifatBadge(sifat: SuratSifat | string): string {
  switch (sifat) {
    case 'SEGERA':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'PENTING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'RAHASIA':
      return 'bg-slate-800 text-white border-slate-800';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}

function dispStatusBadge(status: string): string {
  if (status === 'SELESAI') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (status === 'PROSES') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-red-50 text-red-700 border-red-200';
}

function fileSlug(nomor: string, id: number): string {
  return String(nomor || `surat-${id}`).replace(/[^a-zA-Z0-9._-]+/g, '_');
}

function ToastBanner({
  error,
  success,
  onClear,
}: {
  error: string;
  success: string;
  onClear: () => void;
}) {
  if (!error && !success) return null;
  return (
    <div
      className={`px-4 py-2.5 rounded border text-xs font-medium flex items-center justify-between gap-3 ${
        error
          ? 'bg-red-50 border-red-200 text-red-800'
          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {error ? (
          <AlertCircle className="w-4 h-4 shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 shrink-0" />
        )}
        <span className="truncate">{error || success}</span>
      </div>
      <button type="button" onClick={onClear} className="p-0.5 hover:opacity-70 shrink-0" aria-label="Tutup pesan">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function PdfPreviewModal({
  open,
  title,
  src,
  downloadFilename,
  docxUrl,
  docxFilename,
  verifyKode,
  onClose,
}: {
  open: boolean;
  title: string;
  src: string | null;
  downloadFilename: string;
  docxUrl?: string | null;
  docxFilename?: string;
  verifyKode?: string | null;
  onClose: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [dlErr, setDlErr] = useState('');
  if (!open || !src) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
      <div className="bg-white border border-slate-300 rounded-lg shadow-2xl w-full max-w-5xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-4 py-3 bg-[#3B449B] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate">{title}</h3>
            <p className="text-[11px] text-indigo-100 mt-0.5">
              Ukuran Kertas F4 (215 × 330 mm){verifyKode ? ` · Kode QR: ${verifyKode}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => iframeRef.current?.contentWindow?.print()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white text-[#3B449B] rounded text-xs font-bold hover:bg-indigo-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Cetak
            </button>
            <button
              type="button"
              onClick={() => {
                setDlErr('');
                downloadAuthFile(src.replace('inline=1', 'inline=0'), downloadFilename).catch((e) =>
                  setDlErr(e?.message || 'Gagal mengunduh PDF.')
                );
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white rounded text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> PDF F4
            </button>
            {docxUrl && (
              <button
                type="button"
                onClick={() => {
                  setDlErr('');
                  downloadAuthFile(docxUrl, docxFilename || 'dokumen_F4.docx').catch((e) =>
                    setDlErr(e?.message || 'Gagal mengunduh Word.')
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-900 rounded text-xs font-bold cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" /> Word (.DOCX) F4
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-indigo-100 hover:text-white rounded hover:bg-white/15 cursor-pointer"
              aria-label="Tutup Pratinjau"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        {dlErr && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700">{dlErr}</div>
        )}
        <ProtectedPdfFrame iframeRef={iframeRef} src={src} title={title} className="w-full h-[76vh] bg-slate-100" />
      </div>
    </div>
  );
}

function QrVerifyModal({
  row,
  onClose,
}: {
  row: SuratTransaksiRow | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  if (!row || !row.kode_verifikasi) return null;
  const verifyPath = `/api/surat/verify/${row.kode_verifikasi}`;
  const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${verifyPath}` : verifyPath;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
        <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4" />
            <h3 className="text-sm font-bold">Verifikasi QR Dokumen</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 hover:bg-white/15 rounded cursor-pointer" aria-label="Tutup">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3 text-xs">
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-emerald-900">
            <div className="font-bold">{row.nomor_surat}</div>
            <div className="mt-0.5 text-emerald-800">{row.perihal}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Kode Verifikasi Unik</div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded px-3 py-2">
              {row.kode_verifikasi}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Tautan Verifikasi Publik</div>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={fullUrl}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] font-mono bg-slate-50 border border-slate-300 rounded"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(fullUrl).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }).catch(() => {});
                }}
                className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" /> {copied ? 'Tersalin' : 'Salin'}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            QR Code yang tertanam otomatis di dokumen PDF &amp; Word (F4) mengarah ke tautan verifikasi di atas. Data pribadi sensitif (seperti NIK) tidak ditampilkan pada halaman verifikasi publik.
          </p>
        </div>
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <a
            href={verifyPath}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3B449B] hover:underline"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Buka Halaman Verifikasi
          </a>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

async function uploadSuratAttachment(suratId: number, file: File): Promise<{ file_nama: string; file_path: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const headers: Record<string, string> = {};
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`/api/surat/${suratId}/upload-file`, {
    method: 'POST',
    headers,
    body: fd,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Gagal mengunggah scan surat.');
  return data;
}

function useSuratData(arahFilter?: SuratArah | '', defaultTahun?: number) {
  const [meta, setMeta] = useState<SuratMetaResponse | null>(null);
  const [rows, setRows] = useState<SuratTransaksiRow[]>([]);
  const [summary, setSummary] = useState<{
    MASUK: number;
    KELUAR: number;
    SK: number;
    KETERANGAN: number;
    total: number;
    disposisi_open: number;
    tahun_masehi: number;
  }>({ MASUK: 0, KELUAR: 0, SK: 0, KETERANGAN: 0, total: 0, disposisi_open: 0, tahun_masehi: new Date().getFullYear() });
  const [years, setYears] = useState<number[]>([new Date().getFullYear()]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadMeta = useCallback(async (kodeKlas = 'SK', tanggal?: string) => {
    const qs = new URLSearchParams();
    qs.set('kode_klasifikasi', kodeKlas);
    if (tanggal) qs.set('tanggal', tanggal);
    const data = await apiFetch<SuratMetaResponse>(withJenjang(`/api/surat/meta?${qs.toString()}`));
    setMeta(data);
    return data;
  }, []);

  const loadRows = useCallback(
    async (opts?: { arah?: string; tahun?: number; bulan?: number; kode_klasifikasi?: string; status_ttd?: string; q?: string }) => {
      setLoading(true);
      setError('');
      try {
        const qs = new URLSearchParams();
        const a = opts?.arah !== undefined ? opts.arah : arahFilter || '';
        if (a) qs.set('arah', a);
        const t = opts?.tahun !== undefined ? opts.tahun : defaultTahun || 0;
        if (t && t >= 2000) qs.set('tahun', String(t));
        if (opts?.bulan) qs.set('bulan', String(opts.bulan));
        if (opts?.kode_klasifikasi) qs.set('kode_klasifikasi', opts.kode_klasifikasi);
        if (opts?.status_ttd) qs.set('status_ttd', opts.status_ttd);
        if (opts?.q) qs.set('q', opts.q);
        const res = await apiFetch<{ rows: SuratTransaksiRow[]; summary: any; years: number[] }>(
          withJenjang(`/api/surat?${qs.toString()}`)
        );
        setRows(Array.isArray(res.rows) ? res.rows : []);
        if (res.summary) setSummary(res.summary);
        if (Array.isArray(res.years) && res.years.length > 0) setYears(res.years);
      } catch (e: any) {
        setError(e?.message || 'Gagal memuat data surat.');
      } finally {
        setLoading(false);
      }
    },
    [arahFilter, defaultTahun]
  );

  return { meta, setMeta, rows, summary, years, loading, error, setError, loadMeta, loadRows };
}

/* ============================================================================
 * 1. SURAT MASUK VIEW
 * ============================================================================ */
export function SuratMasukView({ user, activeJenjang }: CommonViewProps) {
  const canEdit = canWriteSurat(user);
  const { rows, summary, years, loading, error, setError, loadRows } = useSuratData('MASUK', 0);
  const [success, setSuccess] = useState('');
  const [filterTahun, setFilterTahun] = useState<number>(new Date().getFullYear());
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SuratTransaksiRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SuratTransaksiRow | null>(null);
  const [uploadingId, setUploadingId] = useState<number | null>(null);
  const [dispModalSurat, setDispModalSurat] = useState<SuratTransaksiRow | null>(null);
  const [dispList, setDispList] = useState<SuratDisposisiRow[]>([]);
  const [dispForm, setDispForm] = useState({ kepada_jabatan: '', kepada_nama: '', instruksi: '', batas_waktu: '' });
  const [previewState, setPreviewState] = useState<{ open: boolean; title: string; src: string | null; file: string }>({
    open: false,
    title: '',
    src: null,
    file: '',
  });
  const [form, setForm] = useState({
    nomor_surat: '',
    tanggal_surat: todayIso(),
    tanggal_diterima: todayIso(),
    asal_tujuan: '',
    perihal: '',
    ringkasan_isi: '',
    sifat: 'BIASA' as SuratSifat,
    kode_klasifikasi: 'LN',
  });

  useEffect(() => {
    loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
  }, [loadRows, filterTahun, search]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      nomor_surat: '',
      tanggal_surat: todayIso(),
      tanggal_diterima: todayIso(),
      asal_tujuan: '',
      perihal: '',
      ringkasan_isi: '',
      sifat: 'BIASA',
      kode_klasifikasi: 'LN',
    });
    setModalOpen(true);
  };

  const openEdit = (r: SuratTransaksiRow) => {
    setEditing(r);
    setForm({
      nomor_surat: r.nomor_surat,
      tanggal_surat: r.tanggal_surat,
      tanggal_diterima: r.tanggal_diterima || todayIso(),
      asal_tujuan: r.asal_tujuan,
      perihal: r.perihal,
      ringkasan_isi: r.ringkasan_isi,
      sifat: r.sifat,
      kode_klasifikasi: r.kode_klasifikasi || 'LN',
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      if (editing) {
        await apiFetch(`/api/surat/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        setSuccess('Data surat masuk berhasil diperbarui.');
      } else {
        await apiFetch(withJenjang('/api/surat'), {
          method: 'POST',
          body: JSON.stringify({ ...form, arah: 'MASUK', status_ttd: 'ARSIP' }),
        });
        setSuccess('Surat masuk berhasil dicatat.');
      }
      setModalOpen(false);
      await loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan surat masuk.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadScan = async (suratId: number, file?: File) => {
    if (!file) return;
    setUploadingId(suratId);
    setError('');
    setSuccess('');
    try {
      const res = await uploadSuratAttachment(suratId, file);
      setSuccess(`Scan "${res.file_nama}" berhasil diunggah.`);
      await loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
    } catch (err: any) {
      setError(err?.message || 'Gagal mengunggah scan.');
    } finally {
      setUploadingId(null);
    }
  };

  const openDisposisi = async (s: SuratTransaksiRow) => {
    setDispModalSurat(s);
    setDispForm({ kepada_jabatan: '', kepada_nama: '', instruksi: '', batas_waktu: '' });
    try {
      const res = await apiFetch<{ items: SuratDisposisiRow[] }>(`/api/surat/${s.id}/disposisi`);
      setDispList(res.items || []);
    } catch (err: any) {
      setError(err?.message || 'Gagal memuat riwayat disposisi.');
    }
  };

  const handleAddDisposisi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispModalSurat) return;
    setError('');
    try {
      const res = await apiFetch<{ items: SuratDisposisiRow[] }>(`/api/surat/${dispModalSurat.id}/disposisi`, {
        method: 'POST',
        body: JSON.stringify(dispForm),
      });
      setDispList(res.items || []);
      setDispForm({ kepada_jabatan: '', kepada_nama: '', instruksi: '', batas_waktu: '' });
      setSuccess('Disposisi baru berhasil ditambahkan.');
      await loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan disposisi.');
    }
  };

  const handleUpdateDispStatus = async (dispId: number, status: 'BELUM' | 'PROSES' | 'SELESAI', catatan: string) => {
    try {
      await apiFetch(`/api/surat/disposisi/${dispId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, catatan_tindak_lanjut: catatan }),
      });
      if (dispModalSurat) {
        const res = await apiFetch<{ items: SuratDisposisiRow[] }>(`/api/surat/${dispModalSurat.id}/disposisi`);
        setDispList(res.items || []);
      }
      await loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
    } catch (err: any) {
      setError(err?.message || 'Gagal memperbarui status disposisi.');
    }
  };

  const belumDisposisiCount = rows.filter((r) => Number(r.disposisi_count || 0) === 0).length;
  const selesaiCount = rows.filter((r) => Number(r.disposisi_count || 0) > 0 && Number(r.disposisi_open_count || 0) === 0).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Inbox className="w-5 h-5 text-[#3B449B]" />
            Surat Masuk — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Catat surat dari dinas/yayasan/instansi luar, unggah scan PDF/foto, dan kelola lembar disposisi (F4).
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Catat Surat Masuk
          </button>
        )}
      </div>

      <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bs-card p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Masuk ({filterTahun || 'Semua'})</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">{rows.length}</div>
          </div>
          <Inbox className="w-6 h-6 text-[#3B449B]/70" />
        </div>
        <div className="bs-card p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">Belum Disposisi</div>
            <div className="text-xl font-bold text-amber-700 mt-0.5">{belumDisposisiCount}</div>
          </div>
          <Clock className="w-6 h-6 text-amber-600/70" />
        </div>
        <div className="bs-card p-3.5 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase">Tindak Lanjut Selesai</div>
            <div className="text-xl font-bold text-[#15803D] mt-0.5">{selesaiCount}</div>
          </div>
          <CheckCircle2 className="w-6 h-6 text-[#15803D]/70" />
        </div>
      </div>

      <div className="bs-card p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor surat, pengirim, atau perihal..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
          />
        </div>
        <select
          value={filterTahun}
          onChange={(e) => setFilterTahun(Number(e.target.value))}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value={0}>Semua Tahun Masehi</option>
          {years.map((y) => (
            <option key={y} value={y}>Tahun {y}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search })}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
        </button>
        {summary.disposisi_open > 0 && (
          <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
            {summary.disposisi_open} disposisi masih terbuka
          </span>
        )}
      </div>

      <div className="bs-card overflow-x-auto">
        <table className="bs-table w-full text-xs">
          <thead>
            <tr>
              <th className="text-left">Nomor &amp; Tanggal</th>
              <th className="text-left">Pengirim / Asal</th>
              <th className="text-left">Perihal</th>
              <th className="text-center">Sifat</th>
              <th className="text-center">Disposisi</th>
              <th className="text-center">Scan</th>
              <th className="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Memuat daftar surat masuk...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Belum ada surat masuk tercatat pada periode ini.</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="font-mono font-semibold text-slate-900">{r.nomor_surat}</div>
                    <div className="text-[11px] text-slate-500">
                      Surat: {formatTanggalID(r.tanggal_surat)}
                      {r.tanggal_diterima ? ` · Terima: ${formatTanggalID(r.tanggal_diterima)}` : ''}
                    </div>
                  </td>
                  <td className="font-medium text-slate-800">{r.asal_tujuan || '-'}</td>
                  <td>
                    <div className="font-medium text-slate-900">{r.perihal}</div>
                    {r.ringkasan_isi && <div className="text-[11px] text-slate-500 line-clamp-1">{r.ringkasan_isi}</div>}
                  </td>
                  <td className="text-center">
                    <span className={`inline-block px-2 py-0.5 text-[10px] font-bold border rounded ${sifatBadge(r.sifat)}`}>
                      {r.sifat}
                    </span>
                  </td>
                  <td className="text-center">
                    <button
                      type="button"
                      onClick={() => openDisposisi(r)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-indigo-50 text-[#3B449B] border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                    >
                      {Number(r.disposisi_count || 0)} disposisi
                      {Number(r.disposisi_open_count || 0) > 0 && (
                        <span className="text-amber-700 font-bold">({r.disposisi_open_count})</span>
                      )}
                    </button>
                  </td>
                  <td className="text-center">
                    <div className="inline-flex items-center gap-1">
                      {r.file_path && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthFile(`/api/surat/${r.id}/file`, r.file_nama || `scan_${r.id}.pdf`).catch((err) =>
                              setError(err?.message || 'Gagal mengunduh scan.')
                            )
                          }
                          className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                          title={`Unduh ${r.file_nama}`}
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canEdit && (
                        <label
                          className="p-1 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                          title="Unggah Scan PDF/JPG/PNG (maks. 10 MB)"
                        >
                          <Upload className={`w-3.5 h-3.5 ${uploadingId === r.id ? 'animate-pulse text-[#3B449B]' : ''}`} />
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg"
                            className="hidden"
                            onChange={(e) => {
                              handleUploadScan(r.id, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewState({
                          open: true,
                          title: `Lembar Disposisi — ${r.nomor_surat}`,
                          src: `/api/surat/${r.id}/disposisi/pdf`,
                          file: `Disposisi_${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                        })
                      }
                      className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                      title="Cetak Lembar Disposisi F4"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                          title="Edit"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(r)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSave} className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">{editing ? 'Edit Surat Masuk' : 'Catat Surat Masuk Baru'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs max-h-[72vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor Surat Pengirim *</label>
                  <input
                    required
                    value={form.nomor_surat}
                    onChange={(e) => setForm((p) => ({ ...p, nomor_surat: e.target.value }))}
                    placeholder="Contoh: 045/Kemenag/XII/2026"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Sifat Surat</label>
                  <select
                    value={form.sifat}
                    onChange={(e) => setForm((p) => ({ ...p, sifat: e.target.value as SuratSifat }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="BIASA">BIASA</option>
                    <option value="PENTING">PENTING</option>
                    <option value="SEGERA">SEGERA</option>
                    <option value="RAHASIA">RAHASIA</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Surat *</label>
                  <input
                    type="date"
                    required
                    value={form.tanggal_surat}
                    onChange={(e) => setForm((p) => ({ ...p, tanggal_surat: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Diterima</label>
                  <input
                    type="date"
                    value={form.tanggal_diterima}
                    onChange={(e) => setForm((p) => ({ ...p, tanggal_diterima: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pengirim / Instansi Asal *</label>
                <input
                  required
                  value={form.asal_tujuan}
                  onChange={(e) => setForm((p) => ({ ...p, asal_tujuan: e.target.value }))}
                  placeholder="Contoh: Kantor Kementerian Agama Kab."
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Perihal *</label>
                <input
                  required
                  value={form.perihal}
                  onChange={(e) => setForm((p) => ({ ...p, perihal: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ringkasan Isi</label>
                <textarea
                  rows={3}
                  value={form.ringkasan_isi}
                  onChange={(e) => setForm((p) => ({ ...p, ringkasan_isi: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-semibold bg-[#3B449B] hover:bg-[#2E3680] text-white rounded disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan Surat Masuk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Disposisi Modal */}
      {dispModalSurat && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">Lembar Disposisi — {dispModalSurat.nomor_surat}</h3>
                <p className="text-[11px] text-indigo-100 truncate">{dispModalSurat.asal_tujuan} · {dispModalSurat.perihal}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewState({
                      open: true,
                      title: `Lembar Disposisi — ${dispModalSurat.nomor_surat}`,
                      src: `/api/surat/${dispModalSurat.id}/disposisi/pdf`,
                      file: `Disposisi_${fileSlug(dispModalSurat.nomor_surat, dispModalSurat.id)}_F4.pdf`,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-white text-[#3B449B] rounded text-[11px] font-bold hover:bg-indigo-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Cetak F4
                </button>
                <button type="button" onClick={() => setDispModalSurat(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto text-xs">
              {canEdit && (
                <form onSubmit={handleAddDisposisi} className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2.5">
                  <div className="font-bold text-slate-800">Tambah Instruksi Disposisi</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      required
                      placeholder="Kepada Jabatan * (mis. Waka Kurikulum)"
                      value={dispForm.kepada_jabatan}
                      onChange={(e) => setDispForm((p) => ({ ...p, kepada_jabatan: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <input
                      placeholder="Nama Penerima (opsional)"
                      value={dispForm.kepada_nama}
                      onChange={(e) => setDispForm((p) => ({ ...p, kepada_nama: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <input
                      type="date"
                      value={dispForm.batas_waktu}
                      onChange={(e) => setDispForm((p) => ({ ...p, batas_waktu: e.target.value }))}
                      title="Batas Waktu"
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      required
                      placeholder="Instruksi / arahan pimpinan *"
                      value={dispForm.instruksi}
                      onChange={(e) => setDispForm((p) => ({ ...p, instruksi: e.target.value }))}
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2E3680] text-white font-semibold rounded shrink-0 cursor-pointer"
                    >
                      Kirim Disposisi
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                {dispList.length === 0 ? (
                  <div className="text-center py-6 text-slate-500 border border-dashed border-slate-300 rounded">
                    Belum ada disposisi untuk surat ini.
                  </div>
                ) : (
                  dispList.map((d) => (
                    <div key={d.id} className="p-3 border border-slate-200 rounded bg-white space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-900">
                          {d.kepada_jabatan} {d.kepada_nama ? `(${d.kepada_nama})` : ''}
                        </div>
                        <span className={`px-2 py-0.5 text-[10px] font-bold border rounded ${dispStatusBadge(d.status)}`}>
                          {d.status}
                        </span>
                      </div>
                      <p className="text-slate-700">{d.instruksi}</p>
                      <div className="text-[11px] text-slate-500">
                        Tanggal: {formatTanggalID(d.tanggal_disposisi)}
                        {d.batas_waktu ? ` · Batas: ${formatTanggalID(d.batas_waktu)}` : ''}
                        {d.catatan_tindak_lanjut ? ` · Catatan: ${d.catatan_tindak_lanjut}` : ''}
                      </div>
                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {(['BELUM', 'PROSES', 'SELESAI'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => handleUpdateDispStatus(d.id, st, d.catatan_tindak_lanjut)}
                              className={`px-2 py-0.5 text-[10px] font-semibold border rounded cursor-pointer ${
                                d.status === st
                                  ? 'bg-[#3B449B] text-white border-[#3B449B]'
                                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              Tandai {st}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <PdfPreviewModal
        open={previewState.open}
        title={previewState.title}
        src={previewState.src}
        downloadFilename={previewState.file}
        onClose={() => setPreviewState((p) => ({ ...p, open: false }))}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Surat Masuk?"
        message={`Arsip surat "${deleteTarget?.nomor_surat || ''}" beserta riwayat disposisinya akan dihapus permanen.`}
        confirmLabel="Ya, Hapus"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await apiFetch(`/api/surat/${deleteTarget.id}`, { method: 'DELETE' });
            setDeleteTarget(null);
            setSuccess('Surat masuk berhasil dihapus.');
            await loadRows({ arah: 'MASUK', tahun: filterTahun || undefined, q: search });
          } catch (err: any) {
            setDeleteTarget(null);
            setError(err?.message || 'Gagal menghapus surat.');
          }
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 2. SURAT KELUAR VIEW (with auto-numbering, Lampiran Kegiatan pull, F4 PDF/DOCX, QR)
 * ============================================================================ */
export function SuratKeluarView({ user, activeJenjang }: CommonViewProps) {
  const canEdit = canWriteSurat(user);
  const { meta, rows, years, loading, error, setError, loadMeta, loadRows } = useSuratData('KELUAR', 0);
  const [success, setSuccess] = useState('');
  const [filterTahun, setFilterTahun] = useState<number>(new Date().getFullYear());
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SuratTransaksiRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SuratTransaksiRow | null>(null);
  const [qrRow, setQrRow] = useState<SuratTransaksiRow | null>(null);
  const [previewNomor, setPreviewNomor] = useState('');
  const [lampiranOptions, setLampiranOptions] = useState<any[]>([]);
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    src: string | null;
    file: string;
    docxUrl: string | null;
    docxFile: string;
    verifyKode: string | null;
  }>({ open: false, title: '', src: null, file: '', docxUrl: null, docxFile: '', verifyKode: null });

  const [form, setForm] = useState({
    kode_klasifikasi: 'SP',
    tanggal_surat: todayIso(),
    manual_nomor: false,
    nomor_surat: '',
    asal_tujuan: '',
    lampiran_teks: '-',
    perihal: '',
    ringkasan_isi: '',
    sifat: 'BIASA' as SuratSifat,
    status_ttd: 'DISETUJUI' as SuratStatusTtd,
    penandatangan_jabatan: '',
    penandatangan_nama: '',
    penandatangan_nip: '',
  });

  useEffect(() => {
    loadMeta('SP').catch(() => {});
    loadRows({ arah: 'KELUAR', tahun: filterTahun || undefined, q: search });
    apiFetch<{ items: any[] }>(withJenjang('/api/surat/lampiran-options'))
      .then((res) => setLampiranOptions(res.items || []))
      .catch(() => {});
  }, [loadMeta, loadRows, filterTahun, search]);

  const refreshPreviewNomor = useCallback(async (kodeKlas: string, tanggal: string) => {
    try {
      const res = await apiFetch<{ nomorSurat: string }>(
        withJenjang(`/api/surat/preview-nomor?kode_klasifikasi=${encodeURIComponent(kodeKlas)}&tanggal=${encodeURIComponent(tanggal)}`)
      );
      setPreviewNomor(res.nomorSurat || '');
    } catch {
      setPreviewNomor('');
    }
  }, []);

  useEffect(() => {
    if (modalOpen && !editing && !form.manual_nomor) {
      refreshPreviewNomor(form.kode_klasifikasi, form.tanggal_surat);
    }
  }, [modalOpen, editing, form.manual_nomor, form.kode_klasifikasi, form.tanggal_surat, refreshPreviewNomor]);

  const keluarTemplates = useMemo(
    () => (meta?.templates || []).filter((t) => t.jenis_target === 'KELUAR'),
    [meta]
  );

  const openCreate = () => {
    setEditing(null);
    setForm({
      kode_klasifikasi: 'SP',
      tanggal_surat: todayIso(),
      manual_nomor: false,
      nomor_surat: '',
      asal_tujuan: '',
      lampiran_teks: '-',
      perihal: '',
      ringkasan_isi: '',
      sifat: 'BIASA',
      status_ttd: 'DISETUJUI',
      penandatangan_jabatan: meta?.pengaturan?.jabatan_penandatangan || '',
      penandatangan_nama: meta?.pengaturan?.nama_penandatangan || meta?.profil?.nama_kepala || '',
      penandatangan_nip: meta?.pengaturan?.nip_penandatangan || '',
    });
    setModalOpen(true);
  };

  const openEdit = (r: SuratTransaksiRow) => {
    setEditing(r);
    setForm({
      kode_klasifikasi: r.kode_klasifikasi || 'SP',
      tanggal_surat: r.tanggal_surat,
      manual_nomor: true,
      nomor_surat: r.nomor_surat,
      asal_tujuan: r.asal_tujuan,
      lampiran_teks: r.lampiran_teks || '-',
      perihal: r.perihal,
      ringkasan_isi: r.ringkasan_isi,
      sifat: r.sifat,
      status_ttd: r.status_ttd,
      penandatangan_jabatan: r.penandatangan_jabatan,
      penandatangan_nama: r.penandatangan_nama,
      penandatangan_nip: r.penandatangan_nip,
    });
    setModalOpen(true);
  };

  const applyTemplate = (tplId: number) => {
    const t = keluarTemplates.find((x) => x.id === tplId);
    if (!t) return;
    const isi = substituteTemplate(t.isi_template, {
      NAMA_LEMBAGA: meta?.profil?.nama_madrasah || activeJenjang?.nama || '',
      JABATAN_PENANDATANGAN: form.penandatangan_jabatan || meta?.pengaturan?.jabatan_penandatangan || 'Kepala Madrasah',
      TAHUN_AJARAN: `${getApiTahun()}/${getApiTahun() + 1}`,
    });
    setForm((p) => ({
      ...p,
      kode_klasifikasi: t.kode_klasifikasi || p.kode_klasifikasi,
      perihal: t.perihal_default || p.perihal,
      ringkasan_isi: isi,
    }));
  };

  const applyLampiran = (lampId: number) => {
    const l = lampiranOptions.find((x) => x.id === lampId);
    if (!l) return;
    const kodeMap = l.jenis === 'UNDANGAN' || l.jenis === 'PAKET_RAPAT' ? 'UND' : l.jenis === 'SURAT_TUGAS' ? 'ST' : 'SPg';
    setForm((p) => ({
      ...p,
      kode_klasifikasi: kodeMap,
      perihal: l.judul || p.perihal,
      tanggal_surat: l.tanggal || p.tanggal_surat,
      ringkasan_isi: l.agenda_uraian
        ? `Sehubungan dengan kegiatan "${l.judul}"${l.tempat ? ` di ${l.tempat}` : ''}, bersama ini kami sampaikan:\n\n${l.agenda_uraian}`
        : p.ringkasan_isi,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      if (editing) {
        await apiFetch(`/api/surat/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        setSuccess('Surat keluar berhasil diperbarui.');
      } else {
        const res = await apiFetch<{ row: SuratTransaksiRow }>(withJenjang('/api/surat'), {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            arah: 'KELUAR',
            auto_nomor: !form.manual_nomor,
          }),
        });
        setSuccess(`Surat keluar diterbitkan dengan nomor: ${res.row.nomor_surat}`);
      }
      setModalOpen(false);
      await loadRows({ arah: 'KELUAR', tahun: filterTahun || undefined, q: search });
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan surat keluar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Send className="w-5 h-5 text-[#3B449B]" />
            Surat Keluar — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Penomoran otomatis reset tiap awal tahun Masehi ({meta?.pengaturan?.kode_unit || 'YPB...'}) · Output PDF &amp; Word F4 + QR Code.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Buat Surat Keluar
          </button>
        )}
      </div>

      <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />

      <div className="bs-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[200px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nomor surat, tujuan, atau perihal..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#3B449B]"
            />
          </div>
          <select
            value={filterTahun}
            onChange={(e) => setFilterTahun(Number(e.target.value))}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
          >
            <option value={0}>Semua Tahun</option>
            {years.map((y) => (
              <option key={y} value={y}>Tahun {y}</option>
            ))}
          </select>
        </div>
        {meta?.previewNomor && (
          <div className="text-[11px] bg-indigo-50 border border-indigo-200 text-[#3B449B] px-2.5 py-1 rounded font-mono font-semibold">
            Nomor Berikutnya: {meta.previewNomor.nomorSurat}
          </div>
        )}
      </div>

      <div className="bs-card overflow-x-auto">
        <table className="bs-table w-full text-xs">
          <thead>
            <tr>
              <th className="text-left">Nomor Surat</th>
              <th className="text-left">Tanggal</th>
              <th className="text-left">Tujuan</th>
              <th className="text-left">Perihal</th>
              <th className="text-center">Status</th>
              <th className="text-center">QR</th>
              <th className="text-right">Dokumen F4 &amp; Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Memuat surat keluar...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Belum ada surat keluar diterbitkan.</td></tr>
            ) : (
              rows.map((r) => {
                const st = statusTtdBadge(r.status_ttd);
                return (
                  <tr key={r.id}>
                    <td>
                      <div className="font-mono font-bold text-[#3B449B]">{r.nomor_surat}</div>
                      <div className="text-[10px] text-slate-500">Kode: {r.kode_klasifikasi}</div>
                    </td>
                    <td className="whitespace-nowrap">{formatTanggalID(r.tanggal_surat)}</td>
                    <td className="text-slate-800 font-medium">{r.asal_tujuan || '-'}</td>
                    <td className="text-slate-900 font-medium">{r.perihal}</td>
                    <td className="text-center">
                      <span className={`inline-block px-2 py-0.5 text-[10px] font-bold border rounded ${st.cls}`}>
                        {st.label}
                      </span>
                    </td>
                    <td className="text-center">
                      {r.kode_verifikasi && (
                        <button
                          type="button"
                          onClick={() => setQrRow(r)}
                          className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                          title={`Verifikasi QR: ${r.kode_verifikasi}`}
                        >
                          <QrCode className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewState({
                            open: true,
                            title: `Pratinjau Surat Keluar — ${r.nomor_surat}`,
                            src: `/api/surat/${r.id}/pdf?inline=1`,
                            file: `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                            docxUrl: `/api/surat/${r.id}/docx`,
                            docxFile: `${fileSlug(r.nomor_surat, r.id)}_F4.docx`,
                            verifyKode: r.kode_verifikasi,
                          })
                        }
                        className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                        title="Pratinjau / Cetak PDF (F4)"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(`/api/surat/${r.id}/pdf`, `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`).catch((e) =>
                            setError(e?.message || 'Gagal mengunduh PDF.')
                          )
                        }
                        className="p-1.5 text-[#15803D] hover:bg-emerald-50 rounded cursor-pointer"
                        title="Unduh PDF (F4)"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(`/api/surat/${r.id}/docx`, `${fileSlug(r.nomor_surat, r.id)}_F4.docx`).catch((e) =>
                            setError(e?.message || 'Gagal mengunduh Word.')
                          )
                        }
                        className="p-1.5 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                        title="Unduh Word (.DOCX) F4"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(r)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                            title="Edit"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSave} className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">{editing ? 'Edit Surat Keluar' : 'Buat Surat Keluar Baru (Kertas F4 + QR)'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs overflow-y-auto">
              {!editing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 bg-indigo-50/70 border border-indigo-200 rounded">
                  <div>
                    <label className="block font-semibold text-[#3B449B] mb-1">Gunakan Template Surat</label>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) applyTemplate(Number(e.target.value));
                      }}
                      className="w-full px-2.5 py-1.5 border border-indigo-200 rounded bg-white"
                    >
                      <option value="">-- Pilih Template (Opsional) --</option>
                      {keluarTemplates.map((t) => (
                        <option key={t.id} value={t.id}>{t.nama} ({t.kode_klasifikasi})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#3B449B] mb-1">Tarik dari Lampiran Kegiatan</label>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) applyLampiran(Number(e.target.value));
                      }}
                      className="w-full px-2.5 py-1.5 border border-indigo-200 rounded bg-white"
                    >
                      <option value="">-- Pilih Kegiatan/Rapat (Opsional) --</option>
                      {lampiranOptions.map((l) => (
                        <option key={l.id} value={l.id}>{l.judul} ({formatTanggalID(l.tanggal)})</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Klasifikasi Kode *</label>
                  <select
                    value={form.kode_klasifikasi}
                    onChange={(e) => setForm((p) => ({ ...p, kode_klasifikasi: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    {(meta?.klasifikasi || []).map((k) => (
                      <option key={k.kode} value={k.kode}>{k.kode} — {k.nama}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Surat *</label>
                  <input
                    type="date"
                    required
                    value={form.tanggal_surat}
                    onChange={(e) => setForm((p) => ({ ...p, tanggal_surat: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status TTD</label>
                  <select
                    value={form.status_ttd}
                    onChange={(e) => setForm((p) => ({ ...p, status_ttd: e.target.value as SuratStatusTtd }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="DRAFT">DRAFT</option>
                    <option value="MENUNGGU_TTD">MENUNGGU_TTD</option>
                    <option value="DISETUJUI">DISETUJUI</option>
                    <option value="ARSIP">ARSIP</option>
                  </select>
                </div>
              </div>

              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-600">Nomor Surat:</span>
                  {!form.manual_nomor && !editing ? (
                    <span className="font-mono font-bold text-[#3B449B]">{previewNomor || 'Menghitung otomatis...'}</span>
                  ) : (
                    <input
                      required
                      value={form.nomor_surat}
                      onChange={(e) => setForm((p) => ({ ...p, nomor_surat: e.target.value }))}
                      className="px-2 py-1 font-mono border border-slate-300 rounded bg-white w-64"
                    />
                  )}
                </div>
                {!editing && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.manual_nomor}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          manual_nomor: e.target.checked,
                          nomor_surat: e.target.checked ? previewNomor : '',
                        }))
                      }
                    />
                    Ubah nomor manual
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Kepada / Tujuan *</label>
                  <input
                    required
                    value={form.asal_tujuan}
                    onChange={(e) => setForm((p) => ({ ...p, asal_tujuan: e.target.value }))}
                    placeholder="Contoh: Wali Murid Kelas IX / Kepala Kemenag"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Lampiran</label>
                  <input
                    value={form.lampiran_teks}
                    onChange={(e) => setForm((p) => ({ ...p, lampiran_teks: e.target.value }))}
                    placeholder="- / 1 Berkas"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Perihal *</label>
                <input
                  required
                  value={form.perihal}
                  onChange={(e) => setForm((p) => ({ ...p, perihal: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Isi Surat</label>
                <textarea
                  rows={8}
                  value={form.ringkasan_isi}
                  onChange={(e) => setForm((p) => ({ ...p, ringkasan_isi: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono text-[11.5px] leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jabatan Penandatangan</label>
                  <input
                    value={form.penandatangan_jabatan}
                    onChange={(e) => setForm((p) => ({ ...p, penandatangan_jabatan: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nama Penandatangan</label>
                  <input
                    value={form.penandatangan_nama}
                    onChange={(e) => setForm((p) => ({ ...p, penandatangan_nama: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NIP / NUPTK</label>
                  <input
                    value={form.penandatangan_nip}
                    onChange={(e) => setForm((p) => ({ ...p, penandatangan_nip: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-semibold bg-[#3B449B] hover:bg-[#2E3680] text-white rounded disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan & Terbitkan'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PdfPreviewModal
        open={previewState.open}
        title={previewState.title}
        src={previewState.src}
        downloadFilename={previewState.file}
        docxUrl={previewState.docxUrl}
        docxFilename={previewState.docxFile}
        verifyKode={previewState.verifyKode}
        onClose={() => setPreviewState((p) => ({ ...p, open: false }))}
      />
      <QrVerifyModal row={qrRow} onClose={() => setQrRow(null)} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Surat Keluar?"
        message={`Surat keluar "${deleteTarget?.nomor_surat || ''}" akan dihapus dari buku agenda.`}
        confirmLabel="Ya, Hapus"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await apiFetch(`/api/surat/${deleteTarget.id}`, { method: 'DELETE' });
            setDeleteTarget(null);
            setSuccess('Surat keluar berhasil dihapus.');
            await loadRows({ arah: 'KELUAR', tahun: filterTahun || undefined, q: search });
          } catch (err: any) {
            setDeleteTarget(null);
            setError(err?.message || 'Gagal menghapus surat.');
          }
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 3. SURAT KEPUTUSAN (SK) — MERGED MENU (SK Pengangkatan Existing + SK Umum)
 * ============================================================================ */
function parseSkLampiranMetaClient(raw?: string): {
  lampiran_panitia: SuratSkPanitiaRow[];
  melibatkan_siswa: boolean;
  lampiran_siswa: SuratSkSiswaRow[];
} {
  if (!raw || !raw.trim()) {
    return { lampiran_panitia: [], melibatkan_siswa: false, lampiran_siswa: [] };
  }
  try {
    const obj = JSON.parse(raw);
    const panitia: SuratSkPanitiaRow[] = Array.isArray(obj?.lampiran_panitia)
      ? obj.lampiran_panitia.map((p: any) => ({
          ustadz_id: p?.ustadz_id ? Number(p.ustadz_id) : null,
          nama: String(p?.nama || ''),
          jabatan_dinas: String(p?.jabatan_dinas || ''),
          jabatan_panitia: String(p?.jabatan_panitia || ''),
        }))
      : [];
    const siswa: SuratSkSiswaRow[] = Array.isArray(obj?.lampiran_siswa)
      ? obj.lampiran_siswa.map((s: any) => ({
          siswa_id: s?.siswa_id ? Number(s.siswa_id) : null,
          nama: String(s?.nama || ''),
          nis: String(s?.nis || ''),
          nisn: String(s?.nisn || ''),
          nik: String(s?.nik || ''),
          jenis_kelamin: String(s?.jenis_kelamin || '').toUpperCase().startsWith('P') ? 'P' : 'L',
          ttl: String(s?.ttl || ''),
          kelas: String(s?.kelas || ''),
          keterangan: String(s?.keterangan || 'Peserta'),
        }))
      : [];
    return {
      lampiran_panitia: panitia,
      melibatkan_siswa: Boolean(obj?.melibatkan_siswa),
      lampiran_siswa: siswa,
    };
  } catch {
    return { lampiran_panitia: [], melibatkan_siswa: false, lampiran_siswa: [] };
  }
}

function buildDefaultPanitiaRows(
  guruList: SuratLookupPerson[],
  namaKepala?: string,
  namaBendahara?: string
): SuratSkPanitiaRow[] {
  const usedIds = new Set<number>();
  const norm = (s: string) => s.trim().toLowerCase();

  const pickByName = (name?: string): SuratLookupPerson | undefined => {
    if (!name || !name.trim()) return undefined;
    const target = norm(name);
    const found = guruList.find((g) => !usedIds.has(g.id) && norm(g.nama) === target);
    if (found) usedIds.add(found.id);
    return found;
  };

  const pickByKeyword = (keywords: string[]): SuratLookupPerson | undefined => {
    const found = guruList.find((g) => {
      if (usedIds.has(g.id)) return false;
      const hay = norm(`${g.kelas_atau_jabatan || ''} ${g.nama || ''}`);
      return keywords.some((kw) => hay.includes(kw));
    });
    if (found) usedIds.add(found.id);
    return found;
  };

  const pickNext = (): SuratLookupPerson | undefined => {
    const found = guruList.find((g) => !usedIds.has(g.id));
    if (found) usedIds.add(found.id);
    return found;
  };

  const r1Guru = pickByName(namaKepala) || pickByKeyword(['kepala madrasah', 'kepala sekolah', 'pimpinan']);
  const r2Guru = pickByKeyword(['waka', 'kurikulum']);
  const r3Guru = pickByKeyword(['tata usaha', 'staf tu', 'sekretaris', 'operator', ' tu']);
  const r4Guru = pickByName(namaBendahara) || pickByKeyword(['bendahara']);

  const r2Final = r2Guru || pickNext();
  const r3Final = r3Guru || pickNext();
  const r5Final = pickNext();
  const r6Final = pickNext();
  const r7Final = pickNext();

  return [
    {
      ustadz_id: r1Guru?.id ?? null,
      nama: namaKepala?.trim() || r1Guru?.nama || '',
      jabatan_dinas: 'Kepala Madrasah',
      jabatan_panitia: 'Penanggung Jawab',
    },
    {
      ustadz_id: r2Final?.id ?? null,
      nama: r2Final?.nama || '',
      jabatan_dinas: 'Waka Kurikulum',
      jabatan_panitia: 'Ketua',
    },
    {
      ustadz_id: r3Final?.id ?? null,
      nama: r3Final?.nama || '',
      jabatan_dinas: 'Guru / Staf TU',
      jabatan_panitia: 'Sekretaris',
    },
    {
      ustadz_id: r4Guru?.id ?? null,
      nama: namaBendahara?.trim() || r4Guru?.nama || '',
      jabatan_dinas: 'Bendahara Madrasah',
      jabatan_panitia: 'Bendahara',
    },
    {
      ustadz_id: r5Final?.id ?? null,
      nama: r5Final?.nama || '',
      jabatan_dinas: 'Guru Mapel',
      jabatan_panitia: 'Koordinator Sie. Acara / Teknis',
    },
    {
      ustadz_id: r6Final?.id ?? null,
      nama: r6Final?.nama || '',
      jabatan_dinas: 'Guru / Staf',
      jabatan_panitia: 'Koordinator Sie. Perlengkapan',
    },
    {
      ustadz_id: r7Final?.id ?? null,
      nama: r7Final?.nama || '',
      jabatan_dinas: 'Guru / Staf',
      jabatan_panitia: 'Anggota / Sie. Konsumsi & Dokumentasi',
    },
  ];
}

function siswaPersonToRow(p: SuratLookupPerson): SuratSkSiswaRow {
  return {
    siswa_id: p.id,
    nama: p.nama,
    nis: p.nis || '',
    nisn: p.nisn || '',
    nik: p.nik || '',
    jenis_kelamin: String(p.jenis_kelamin || '').toUpperCase().startsWith('P') ? 'P' : 'L',
    ttl: p.ttl || '',
    kelas: p.kelas_atau_jabatan || '',
    keterangan: 'Peserta',
  };
}

export function SuratSkView({ user, activeJenjang, defaultTab = 'pengangkatan', initialSkUstadzId }: SuratSkViewProps) {
  const [tab, setTab] = useState<'pengangkatan' | 'umum'>(defaultTab);
  const canEdit = canWriteSurat(user);
  const { meta, rows, years, loading, error, setError, loadMeta, loadRows } = useSuratData('SK', 0);
  const [success, setSuccess] = useState('');
  const [filterTahun, setFilterTahun] = useState<number>(new Date().getFullYear());
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SuratTransaksiRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SuratTransaksiRow | null>(null);
  const [qrRow, setQrRow] = useState<SuratTransaksiRow | null>(null);
  const [previewNomor, setPreviewNomor] = useState('');
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    src: string | null;
    file: string;
    docxUrl: string | null;
    docxFile: string;
    verifyKode: string | null;
  }>({ open: false, title: '', src: null, file: '', docxUrl: null, docxFile: '', verifyKode: null });

  const [guruList, setGuruList] = useState<SuratLookupPerson[]>([]);
  const [kelasList, setKelasList] = useState<Array<{ id: number; label: string; tahun: number; siswa_aktif: number }>>([]);
  const [siswaQuery, setSiswaQuery] = useState('');
  const [siswaOptions, setSiswaOptions] = useState<SuratLookupPerson[]>([]);
  const [siswaLoading, setSiswaLoading] = useState(false);
  const [selectedKelasBulk, setSelectedKelasBulk] = useState<number>(0);
  const [addingBulkKelas, setAddingBulkKelas] = useState(false);

  const [lampiranPanitia, setLampiranPanitia] = useState<SuratSkPanitiaRow[]>([]);
  const [melibatkanSiswa, setMelibatkanSiswa] = useState(false);
  const [lampiranSiswa, setLampiranSiswa] = useState<SuratSkSiswaRow[]>([]);

  const [form, setForm] = useState({
    kode_klasifikasi: 'SKep',
    tanggal_surat: todayIso(),
    manual_nomor: false,
    nomor_surat: '',
    perihal: '',
    ringkasan_isi: '',
    status_ttd: 'DISETUJUI' as SuratStatusTtd,
    penandatangan_jabatan: '',
    penandatangan_nama: '',
    penandatangan_nip: '',
  });

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  useEffect(() => {
    if (tab === 'umum') {
      loadMeta('SKep').catch(() => {});
      loadRows({ arah: 'SK', tahun: filterTahun || undefined });
      apiFetch<{ items: SuratLookupPerson[] }>(withJenjang('/api/surat/lookup-orang?tipe=USTADZ'))
        .then((res) => setGuruList(res.items || []))
        .catch(() => setGuruList([]));
      apiFetch<{ items: Array<{ id: number; label: string; tahun: number; siswa_aktif: number }> }>(
        withJenjang('/api/surat/lookup-kelas')
      )
        .then((res) => setKelasList(res.items || []))
        .catch(() => setKelasList([]));
    }
  }, [tab, loadMeta, loadRows, filterTahun]);

  useEffect(() => {
    if (!modalOpen || !melibatkanSiswa) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setSiswaLoading(true);
      apiFetch<{ items: SuratLookupPerson[] }>(
        withJenjang(`/api/surat/lookup-orang?tipe=SISWA&q=${encodeURIComponent(siswaQuery)}&limit=50`)
      )
        .then((res) => {
          if (active) setSiswaOptions(res.items || []);
        })
        .catch(() => {
          if (active) setSiswaOptions([]);
        })
        .finally(() => {
          if (active) setSiswaLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [modalOpen, melibatkanSiswa, siswaQuery]);

  useEffect(() => {
    if (modalOpen && !editing && !form.manual_nomor) {
      apiFetch<{ nomorSurat: string }>(
        withJenjang(`/api/surat/preview-nomor?kode_klasifikasi=${encodeURIComponent(form.kode_klasifikasi)}&tanggal=${encodeURIComponent(form.tanggal_surat)}`)
      )
        .then((res) => setPreviewNomor(res.nomorSurat || ''))
        .catch(() => {});
    }
  }, [modalOpen, editing, form.manual_nomor, form.kode_klasifikasi, form.tanggal_surat]);

  const skTemplates = useMemo(() => (meta?.templates || []).filter((t) => t.jenis_target === 'SK'), [meta]);

  const openCreateSk = () => {
    setEditing(null);
    setForm({
      kode_klasifikasi: 'SKep',
      tanggal_surat: todayIso(),
      manual_nomor: false,
      nomor_surat: '',
      perihal: '',
      ringkasan_isi: '',
      status_ttd: 'DISETUJUI',
      penandatangan_jabatan: meta?.pengaturan?.jabatan_penandatangan || '',
      penandatangan_nama: meta?.pengaturan?.nama_penandatangan || meta?.profil?.nama_kepala || '',
      penandatangan_nip: meta?.pengaturan?.nip_penandatangan || '',
    });
    setLampiranPanitia([]);
    setMelibatkanSiswa(false);
    setLampiranSiswa([]);
    setSiswaQuery('');
    setSelectedKelasBulk(0);
    setModalOpen(true);
  };

  const openEditSk = (r: SuratTransaksiRow) => {
    setEditing(r);
    setForm({
      kode_klasifikasi: r.kode_klasifikasi || 'SKep',
      tanggal_surat: r.tanggal_surat,
      manual_nomor: true,
      nomor_surat: r.nomor_surat,
      perihal: r.perihal,
      ringkasan_isi: r.ringkasan_isi,
      status_ttd: r.status_ttd,
      penandatangan_jabatan: r.penandatangan_jabatan,
      penandatangan_nama: r.penandatangan_nama,
      penandatangan_nip: r.penandatangan_nip,
    });
    const parsed = parseSkLampiranMetaClient(r.meta_json);
    setLampiranPanitia(parsed.lampiran_panitia);
    setMelibatkanSiswa(parsed.melibatkan_siswa);
    setLampiranSiswa(parsed.lampiran_siswa);
    setSiswaQuery('');
    setSelectedKelasBulk(0);
    setModalOpen(true);
  };

  const applySkTemplate = (tplId: number) => {
    const t = skTemplates.find((x) => x.id === tplId);
    if (!t) return;
    setForm((p) => ({
      ...p,
      kode_klasifikasi: t.kode_klasifikasi || 'SKep',
      perihal: t.perihal_default || p.perihal,
      ringkasan_isi: substituteTemplate(t.isi_template, {
        NAMA_LEMBAGA: meta?.profil?.nama_madrasah || activeJenjang?.nama || '',
        TAHUN_AJARAN: `${getApiTahun()}/${getApiTahun() + 1}`,
      }),
    }));
    const isPanitiaTpl = /panitia/i.test(`${t.nama} ${t.perihal_default}`);
    if (isPanitiaTpl && lampiranPanitia.length === 0) {
      setLampiranPanitia(
        buildDefaultPanitiaRows(
          guruList,
          meta?.profil?.nama_kepala || meta?.pengaturan?.nama_penandatangan,
          meta?.profil?.nama_bendahara
        )
      );
    }
  };

  const handleLoadPresetPanitia = () => {
    setLampiranPanitia(
      buildDefaultPanitiaRows(
        guruList,
        meta?.profil?.nama_kepala || meta?.pengaturan?.nama_penandatangan,
        meta?.profil?.nama_bendahara
      )
    );
  };

  const handleAddPanitiaRow = () => {
    setLampiranPanitia((prev) => [
      ...prev,
      { ustadz_id: null, nama: '', jabatan_dinas: 'Guru / Staf', jabatan_panitia: 'Anggota' },
    ]);
  };

  const handleSelectPanitiaGuru = (idx: number, rawId: string) => {
    if (!rawId) {
      setLampiranPanitia((prev) =>
        prev.map((row, i) => (i === idx ? { ...row, ustadz_id: null } : row))
      );
      return;
    }
    const gid = Number(rawId);
    const guru = guruList.find((g) => g.id === gid);
    if (!guru) return;
    setLampiranPanitia((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              ustadz_id: guru.id,
              nama: guru.nama,
              jabatan_dinas: guru.kelas_atau_jabatan || row.jabatan_dinas || 'Guru / Ustadz',
            }
          : row
      )
    );
  };

  const handleUpdatePanitiaField = (
    idx: number,
    field: keyof Omit<SuratSkPanitiaRow, 'ustadz_id'>,
    value: string
  ) => {
    setLampiranPanitia((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleRemovePanitiaRow = (idx: number) => {
    setLampiranPanitia((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleAddSingleSiswa = (person: SuratLookupPerson) => {
    setLampiranSiswa((prev) => {
      if (prev.some((s) => s.siswa_id && s.siswa_id === person.id)) return prev;
      return [...prev, siswaPersonToRow(person)];
    });
  };

  const handleBulkAddByKelas = async () => {
    if (!selectedKelasBulk) return;
    setAddingBulkKelas(true);
    setError('');
    try {
      const res = await apiFetch<{ items: SuratLookupPerson[] }>(
        withJenjang(`/api/surat/lookup-orang?tipe=SISWA&kelas_id=${selectedKelasBulk}&limit=500`)
      );
      const aktifOnly = (res.items || []).filter((p) => !p.status || p.status === 'AKTIF');
      setLampiranSiswa((prev) => {
        const existingIds = new Set(prev.map((x) => x.siswa_id).filter(Boolean));
        const toAdd = aktifOnly.filter((p) => !existingIds.has(p.id)).map(siswaPersonToRow);
        return [...prev, ...toAdd];
      });
    } catch (err: any) {
      setError(err?.message || 'Gagal mengambil daftar siswa per kelas.');
    } finally {
      setAddingBulkKelas(false);
    }
  };

  const handleBulkAddAllActiveSiswa = async () => {
    setAddingBulkKelas(true);
    setError('');
    try {
      const res = await apiFetch<{ items: SuratLookupPerson[] }>(
        withJenjang('/api/surat/lookup-orang?tipe=SISWA&limit=500')
      );
      const aktifOnly = (res.items || []).filter((p) => !p.status || p.status === 'AKTIF');
      setLampiranSiswa((prev) => {
        const existingIds = new Set(prev.map((x) => x.siswa_id).filter(Boolean));
        const toAdd = aktifOnly.filter((p) => !existingIds.has(p.id)).map(siswaPersonToRow);
        return [...prev, ...toAdd];
      });
    } catch (err: any) {
      setError(err?.message || 'Gagal mengambil semua siswa aktif.');
    } finally {
      setAddingBulkKelas(false);
    }
  };

  const handleSaveSk = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const cleanedPanitia = lampiranPanitia.filter((p) => p.nama.trim() || p.jabatan_panitia.trim());
      const cleanedSiswa = melibatkanSiswa ? lampiranSiswa.filter((s) => s.nama.trim()) : [];
      const metaObj = {
        lampiran_panitia: cleanedPanitia,
        melibatkan_siswa: melibatkanSiswa && cleanedSiswa.length > 0,
        lampiran_siswa: cleanedSiswa,
      };
      const attachmentCount =
        (cleanedPanitia.length > 0 ? 1 : 0) + (metaObj.melibatkan_siswa ? 1 : 0);
      const lampiranTeks =
        attachmentCount === 2 ? '2 (Dua) Berkas' : attachmentCount === 1 ? '1 (Satu) Berkas' : '-';

      const payload = {
        ...form,
        lampiran_teks: lampiranTeks,
        meta: metaObj,
        meta_json: JSON.stringify(metaObj),
      };

      if (editing) {
        await apiFetch(`/api/surat/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setSuccess('SK Umum & lampiran berhasil diperbarui.');
      } else {
        const res = await apiFetch<{ row: SuratTransaksiRow }>(withJenjang('/api/surat'), {
          method: 'POST',
          body: JSON.stringify({ ...payload, arah: 'SK', asal_tujuan: 'Internal Lembaga', auto_nomor: !form.manual_nomor }),
        });
        setSuccess(`SK Umum diterbitkan dengan nomor: ${res.row.nomor_surat}`);
      }
      setModalOpen(false);
      await loadRows({ arah: 'SK', tahun: filterTahun || undefined });
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan SK Umum.');
    } finally {
      setSaving(false);
    }
  };

  const addedSiswaIds = useMemo(
    () => new Set(lampiranSiswa.map((s) => s.siswa_id).filter((id): id is number => Boolean(id))),
    [lampiranSiswa]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FileSignature className="w-5 h-5 text-[#3B449B]" />
            Surat Keputusan (SK) Terpadu — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Gabungan 1 pintu: SK Pengangkatan Guru/Bendahara/Operator &amp; SK Umum (Panitia, Pembagian Tugas, Kepengurusan).
          </p>
        </div>
        <div className="inline-flex rounded border border-slate-300 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setTab('pengangkatan')}
            className={`px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              tab === 'pengangkatan' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Award className="w-3.5 h-3.5" /> SK Pengangkatan &amp; Lembaga
          </button>
          <button
            type="button"
            onClick={() => setTab('umum')}
            className={`px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 border-l border-slate-300 cursor-pointer ${
              tab === 'umum' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <FileSignature className="w-3.5 h-3.5" /> SK Umum (Panitia / Tugas)
          </button>
        </div>
      </div>

      {tab === 'pengangkatan' ? (
        <SkUstadzView initialUstadzId={initialSkUstadzId} activeJenjang={activeJenjang} />
      ) : (
        <div className="space-y-4">
          <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />
          <div className="bs-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <select
                value={filterTahun}
                onChange={(e) => setFilterTahun(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                <option value={0}>Semua Tahun</option>
                {years.map((y) => (
                  <option key={y} value={y}>Tahun {y}</option>
                ))}
              </select>
              {meta?.previewNomor && (
                <span className="text-[11px] font-mono font-semibold text-[#3B449B] bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded">
                  Nomor SK Berikutnya: {meta.previewNomor.nomorSurat}
                </span>
              )}
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={openCreateSk}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Terbitkan SK Umum Baru
              </button>
            )}
          </div>

          <div className="bs-card overflow-x-auto">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Nomor SK</th>
                  <th className="text-left">Tanggal</th>
                  <th className="text-left">Tentang / Perihal</th>
                  <th className="text-left">Penandatangan</th>
                  <th className="text-center">Status</th>
                  <th className="text-center">QR</th>
                  <th className="text-right">Dokumen F4 &amp; Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="text-center py-8 text-slate-500">Memuat daftar SK Umum...</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={7} className="text-center py-8 text-slate-500">Belum ada SK Umum diterbitkan.</td></tr>
                ) : (
                  rows.map((r) => {
                    const st = statusTtdBadge(r.status_ttd);
                    const lamp = parseSkLampiranMetaClient(r.meta_json);
                    return (
                      <tr key={r.id}>
                        <td className="font-mono font-bold text-[#3B449B]">{r.nomor_surat}</td>
                        <td className="whitespace-nowrap">{formatTanggalID(r.tanggal_surat)}</td>
                        <td className="font-medium text-slate-900">
                          <div>{r.perihal}</div>
                          {(lamp.lampiran_panitia.length > 0 || (lamp.melibatkan_siswa && lamp.lampiran_siswa.length > 0)) && (
                            <div className="flex flex-wrap items-center gap-1 mt-1">
                              {lamp.lampiran_panitia.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-[#3B449B] border border-indigo-200 rounded">
                                  <Users className="w-2.5 h-2.5" /> Lamp. Panitia ({lamp.lampiran_panitia.length})
                                </span>
                              )}
                              {lamp.melibatkan_siswa && lamp.lampiran_siswa.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-[#15803D] border border-emerald-200 rounded">
                                  <UserPlus className="w-2.5 h-2.5" /> Lamp. Siswa ({lamp.lampiran_siswa.length})
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="text-slate-700">{r.penandatangan_nama || '-'}</td>
                        <td className="text-center">
                          <span className={`inline-block px-2 py-0.5 text-[10px] font-bold border rounded ${st.cls}`}>
                            {st.label}
                          </span>
                        </td>
                        <td className="text-center">
                          {r.kode_verifikasi && (
                            <button
                              type="button"
                              onClick={() => setQrRow(r)}
                              className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                open: true,
                                title: `Pratinjau SK — ${r.nomor_surat}`,
                                src: `/api/surat/${r.id}/pdf?inline=1`,
                                file: `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                                docxUrl: `/api/surat/${r.id}/docx`,
                                docxFile: `${fileSlug(r.nomor_surat, r.id)}_F4.docx`,
                                verifyKode: r.kode_verifikasi,
                              })
                            }
                            className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                            title="Pratinjau PDF (F4)"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthFile(`/api/surat/${r.id}/pdf`, `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`).catch((e) =>
                                setError(e?.message || 'Gagal mengunduh PDF.')
                              )
                            }
                            className="p-1.5 text-[#15803D] hover:bg-emerald-50 rounded cursor-pointer"
                            title="Unduh PDF (F4)"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthFile(`/api/surat/${r.id}/docx`, `${fileSlug(r.nomor_surat, r.id)}_F4.docx`).catch((e) =>
                                setError(e?.message || 'Gagal mengunduh Word.')
                              )
                            }
                            className="p-1.5 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                            title="Unduh Word (.DOCX) F4"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditSk(r)}
                                className="p-1.5 text-slate-600 hover:bg-slate-100 rounded cursor-pointer"
                                title="Edit SK & Lampiran"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(r)}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                title="Hapus SK"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {modalOpen && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
              <form onSubmit={handleSaveSk} className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-5xl overflow-hidden flex flex-col max-h-[94vh]">
                <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between shrink-0">
                  <h3 className="text-sm font-bold">{editing ? 'Edit SK Umum & Lampiran' : 'Terbitkan SK Umum (Kertas F4 + Lampiran + QR)'}</h3>
                  <button type="button" onClick={() => setModalOpen(false)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-4 space-y-4 text-xs overflow-y-auto">
                  {!editing && (
                    <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded">
                      <label className="block font-semibold text-[#3B449B] mb-1">Template SK Umum</label>
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) applySkTemplate(Number(e.target.value));
                        }}
                        className="w-full px-2.5 py-1.5 border border-indigo-200 rounded bg-white"
                      >
                        <option value="">-- Pilih Template SK (Panitia / Pembagian Tugas) --</option>
                        {skTemplates.map((t) => (
                          <option key={t.id} value={t.id}>{t.nama}</option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-600 mt-1">
                        Memilih template <strong>SK Pembentukan Panitia</strong> akan otomatis menyiapkan 7 formasi standar panitia di Lampiran I.
                      </p>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tanggal Ditetapkan *</label>
                      <input
                        type="date"
                        required
                        value={form.tanggal_surat}
                        onChange={(e) => setForm((p) => ({ ...p, tanggal_surat: e.target.value }))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Kode Klasifikasi</label>
                      <input
                        value={form.kode_klasifikasi}
                        onChange={(e) => setForm((p) => ({ ...p, kode_klasifikasi: e.target.value }))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Status</label>
                      <select
                        value={form.status_ttd}
                        onChange={(e) => setForm((p) => ({ ...p, status_ttd: e.target.value as SuratStatusTtd }))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        <option value="DRAFT">DRAFT</option>
                        <option value="MENUNGGU_TTD">MENUNGGU_TTD</option>
                        <option value="DISETUJUI">DISETUJUI</option>
                        <option value="ARSIP">ARSIP</option>
                      </select>
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-600">Nomor SK:</span>
                      {!form.manual_nomor && !editing ? (
                        <span className="font-mono font-bold text-[#3B449B]">{previewNomor || '...'}</span>
                      ) : (
                        <input
                          required
                          value={form.nomor_surat}
                          onChange={(e) => setForm((p) => ({ ...p, nomor_surat: e.target.value }))}
                          className="px-2 py-1 font-mono border border-slate-300 rounded bg-white w-64"
                        />
                      )}
                    </div>
                    {!editing && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.manual_nomor}
                          onChange={(e) =>
                            setForm((p) => ({ ...p, manual_nomor: e.target.checked, nomor_surat: e.target.checked ? previewNomor : '' }))
                          }
                        />
                        Nomor manual
                      </label>
                    )}
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tentang / Judul Keputusan *</label>
                    <input
                      required
                      value={form.perihal}
                      onChange={(e) => setForm((p) => ({ ...p, perihal: e.target.value }))}
                      placeholder="Contoh: Pembentukan Panitia Ujian Semester Ganjil"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Konsiderans &amp; Diktum SK</label>
                    <textarea
                      rows={6}
                      value={form.ringkasan_isi}
                      onChange={(e) => setForm((p) => ({ ...p, ringkasan_isi: e.target.value }))}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono text-[11.5px]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      placeholder="Jabatan Penandatangan"
                      value={form.penandatangan_jabatan}
                      onChange={(e) => setForm((p) => ({ ...p, penandatangan_jabatan: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                    <input
                      placeholder="Nama Penandatangan"
                      value={form.penandatangan_nama}
                      onChange={(e) => setForm((p) => ({ ...p, penandatangan_nama: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                    <input
                      placeholder="NIP / NUPTK"
                      value={form.penandatangan_nip}
                      onChange={(e) => setForm((p) => ({ ...p, penandatangan_nip: e.target.value }))}
                      className="px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>

                  {/* LAMPIRAN I — SUSUNAN PANITIA KEGIATAN (DB GURU / USTADZ) */}
                  <div className="border border-indigo-200 rounded-md overflow-hidden bg-white">
                    <div className="px-3.5 py-2.5 bg-indigo-50/80 border-b border-indigo-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#3B449B] flex items-center gap-1.5">
                          <Users className="w-4 h-4" />
                          Lampiran I — Susunan Panitia Kegiatan ({lampiranPanitia.length} personel)
                        </div>
                        <p className="text-[11px] text-slate-600">
                          Terhubung ke database Guru/Ustadz unit {activeJenjang?.nama_singkat || 'aktif'}. Dicetak pada halaman F4 terpisah di PDF &amp; Word.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleLoadPresetPanitia}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#3B449B] hover:bg-[#2E3680] text-white rounded cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Muat 7 Formasi Standar
                        </button>
                        <button
                          type="button"
                          onClick={handleAddPanitiaRow}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-indigo-300 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Tambah Baris
                        </button>
                      </div>
                    </div>

                    {lampiranPanitia.length === 0 ? (
                      <div className="p-4 text-center text-slate-500 text-[11.5px]">
                        Belum ada susunan panitia. Klik <strong>Muat 7 Formasi Standar</strong> untuk mengisi otomatis (Penanggung Jawab, Ketua, Sekretaris, Bendahara, Sie. Acara, Sie. Perlengkapan, Sie. Konsumsi &amp; Dokumentasi) atau <strong>Tambah Baris</strong>.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11.5px] border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                              <th className="py-2 px-2 text-center w-9">No</th>
                              <th className="py-2 px-2 text-left min-w-[200px]">Pilih dari DB Guru/Ustadz</th>
                              <th className="py-2 px-2 text-left min-w-[180px]">Nama Lengkap</th>
                              <th className="py-2 px-2 text-left min-w-[160px]">Jabatan Dinas</th>
                              <th className="py-2 px-2 text-left min-w-[190px]">Jabatan dalam Panitia</th>
                              <th className="py-2 px-2 text-center w-10">Hapus</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {lampiranPanitia.map((row, idx) => (
                              <tr key={idx} className="hover:bg-slate-50/70">
                                <td className="py-1.5 px-2 text-center font-semibold text-slate-500">{idx + 1}</td>
                                <td className="py-1.5 px-2">
                                  <select
                                    value={row.ustadz_id ? String(row.ustadz_id) : ''}
                                    onChange={(e) => handleSelectPanitiaGuru(idx, e.target.value)}
                                    className="w-full px-2 py-1 border border-slate-300 rounded bg-white text-[11px]"
                                  >
                                    <option value="">-- Ketik Manual / Pilih Guru --</option>
                                    {guruList.map((g) => (
                                      <option key={g.id} value={String(g.id)}>
                                        {g.nama} ({g.kelas_atau_jabatan || 'Guru'})
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    value={row.nama}
                                    onChange={(e) => handleUpdatePanitiaField(idx, 'nama', e.target.value)}
                                    placeholder="[Nama Lengkap]"
                                    className="w-full px-2 py-1 border border-slate-300 rounded text-[11px]"
                                  />
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    value={row.jabatan_dinas}
                                    onChange={(e) => handleUpdatePanitiaField(idx, 'jabatan_dinas', e.target.value)}
                                    placeholder="Guru Mapel / TU"
                                    className="w-full px-2 py-1 border border-slate-300 rounded text-[11px]"
                                  />
                                </td>
                                <td className="py-1.5 px-2">
                                  <input
                                    value={row.jabatan_panitia}
                                    onChange={(e) => handleUpdatePanitiaField(idx, 'jabatan_panitia', e.target.value)}
                                    placeholder="Ketua / Sekretaris / Sie."
                                    className="w-full px-2 py-1 border border-slate-300 rounded text-[11px]"
                                  />
                                </td>
                                <td className="py-1.5 px-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePanitiaRow(idx)}
                                    className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    title="Hapus baris"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* LAMPIRAN II — OPSIONAL DAFTAR PESERTA SISWA / SANTRI (DB SISWA) */}
                  <div className="border border-emerald-200 rounded-md overflow-hidden bg-white">
                    <div className="px-3.5 py-2.5 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 font-bold text-[#15803D] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={melibatkanSiswa}
                          onChange={(e) => setMelibatkanSiswa(e.target.checked)}
                          className="w-4 h-4 accent-[#15803D]"
                        />
                        Kegiatan melibatkan siswa / santri (tambahkan Lampiran II Daftar Siswa)
                      </label>
                      {melibatkanSiswa && (
                        <span className="text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded">
                          {lampiranSiswa.length} siswa dipilih
                        </span>
                      )}
                    </div>

                    {melibatkanSiswa && (
                      <div className="p-3.5 space-y-3">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {/* Bulk add by Kelas/Rombel */}
                          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-700">Tambah Massal dari Kelas / Rombel</div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <select
                                value={selectedKelasBulk}
                                onChange={(e) => setSelectedKelasBulk(Number(e.target.value))}
                                className="flex-1 min-w-[160px] px-2 py-1.5 border border-slate-300 rounded bg-white text-[11.5px]"
                              >
                                <option value={0}>-- Pilih Kelas / Rombel --</option>
                                {kelasList.map((k) => (
                                  <option key={k.id} value={k.id}>
                                    {k.label} ({k.siswa_aktif} aktif)
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!selectedKelasBulk || addingBulkKelas}
                                onClick={handleBulkAddByKelas}
                                className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#15803D] hover:bg-[#166534] text-white rounded disabled:opacity-50 cursor-pointer"
                              >
                                + Tambah Kelas
                              </button>
                              <button
                                type="button"
                                disabled={addingBulkKelas}
                                onClick={handleBulkAddAllActiveSiswa}
                                className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-emerald-300 text-[#15803D] hover:bg-emerald-50 rounded disabled:opacity-50 cursor-pointer"
                              >
                                Semua Aktif
                              </button>
                            </div>
                          </div>

                          {/* Search & pick individual siswa */}
                          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-700">Cari &amp; Tambah Siswa Satu per Satu (Nama / NIS / NISN / NIK)</div>
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                value={siswaQuery}
                                onChange={(e) => setSiswaQuery(e.target.value)}
                                placeholder="Ketik nama, NISN, atau NIK siswa..."
                                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded bg-white text-[11.5px]"
                              />
                            </div>
                            <div className="max-h-28 overflow-y-auto border border-slate-200 rounded bg-white divide-y divide-slate-100">
                              {siswaLoading ? (
                                <div className="px-2.5 py-2 text-[11px] text-slate-500">Mencari siswa...</div>
                              ) : siswaOptions.length === 0 ? (
                                <div className="px-2.5 py-2 text-[11px] text-slate-500">
                                  Tidak ada data siswa pada unit ini.
                                </div>
                              ) : (
                                siswaOptions.map((s) => {
                                  const alreadyAdded = addedSiswaIds.has(s.id);
                                  return (
                                    <div key={s.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                                      <div className="min-w-0">
                                        <span className="font-semibold text-slate-900">{s.nama}</span>
                                        <span className="text-slate-500"> · {s.kelas_atau_jabatan || '-'} · NISN: {s.nisn || '-'}</span>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={alreadyAdded}
                                        onClick={() => handleAddSingleSiswa(s)}
                                        className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-[#15803D] border border-emerald-200 rounded hover:bg-emerald-100 disabled:opacity-50 shrink-0 cursor-pointer"
                                      >
                                        {alreadyAdded ? 'Sudah ada' : '+ Tambah'}
                                      </button>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        </div>

                        {lampiranSiswa.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold text-slate-700">
                                Daftar Peserta Terpilih ({lampiranSiswa.length} siswa — lengkap dengan NISN, NIK, TTL &amp; Kelas di PDF/Word)
                              </span>
                              <button
                                type="button"
                                onClick={() => setLampiranSiswa([])}
                                className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                              >
                                Kosongkan Daftar
                              </button>
                            </div>
                            <div className="overflow-x-auto border border-slate-200 rounded max-h-60 overflow-y-auto">
                              <table className="w-full text-[11px] border-collapse">
                                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                                  <tr>
                                    <th className="py-1.5 px-2 text-center w-8">No</th>
                                    <th className="py-1.5 px-2 text-left">Nama Lengkap</th>
                                    <th className="py-1.5 px-2 text-left">NIS / NISN</th>
                                    <th className="py-1.5 px-2 text-left">NIK</th>
                                    <th className="py-1.5 px-2 text-left">TTL</th>
                                    <th className="py-1.5 px-2 text-center">L/P</th>
                                    <th className="py-1.5 px-2 text-left">Kelas</th>
                                    <th className="py-1.5 px-2 text-left w-28">Ket.</th>
                                    <th className="py-1.5 px-2 text-center w-9">Hapus</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 bg-white">
                                  {lampiranSiswa.map((s, idx) => (
                                    <tr key={`${s.siswa_id || 'siswa'}-${idx}`}>
                                      <td className="py-1 px-2 text-center text-slate-500">{idx + 1}</td>
                                      <td className="py-1 px-2 font-medium text-slate-900">{s.nama}</td>
                                      <td className="py-1 px-2 font-mono">{[s.nis, s.nisn].filter(Boolean).join(' / ') || '-'}</td>
                                      <td className="py-1 px-2 font-mono">{s.nik || '-'}</td>
                                      <td className="py-1 px-2">{s.ttl || '-'}</td>
                                      <td className="py-1 px-2 text-center">{String(s.jenis_kelamin || '').toUpperCase().startsWith('P') ? 'P' : 'L'}</td>
                                      <td className="py-1 px-2">{s.kelas || '-'}</td>
                                      <td className="py-1 px-2">
                                        <input
                                          value={s.keterangan || ''}
                                          onChange={(e) =>
                                            setLampiranSiswa((prev) =>
                                              prev.map((row, i) => (i === idx ? { ...row, keterangan: e.target.value } : row))
                                            )
                                          }
                                          placeholder="Peserta"
                                          className="w-full px-1.5 py-0.5 border border-slate-300 rounded text-[11px]"
                                        />
                                      </td>
                                      <td className="py-1 px-2 text-center">
                                        <button
                                          type="button"
                                          onClick={() => setLampiranSiswa((prev) => prev.filter((_, i) => i !== idx))}
                                          className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                          title="Hapus siswa"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
                  <div className="text-[11px] text-slate-600">
                    {lampiranPanitia.length > 0 && `Lamp. I: ${lampiranPanitia.length} panitia`}
                    {lampiranPanitia.length > 0 && melibatkanSiswa && lampiranSiswa.length > 0 && ' · '}
                    {melibatkanSiswa && lampiranSiswa.length > 0 && `Lamp. II: ${lampiranSiswa.length} siswa`}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-1.5 text-xs font-semibold bg-[#3B449B] hover:bg-[#2E3680] text-white rounded disabled:opacity-60 cursor-pointer"
                    >
                      {saving ? 'Menyimpan...' : 'Simpan & Terbitkan SK'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}

          <PdfPreviewModal
            open={previewState.open}
            title={previewState.title}
            src={previewState.src}
            downloadFilename={previewState.file}
            docxUrl={previewState.docxUrl}
            docxFilename={previewState.docxFile}
            verifyKode={previewState.verifyKode}
            onClose={() => setPreviewState((p) => ({ ...p, open: false }))}
          />
          <QrVerifyModal row={qrRow} onClose={() => setQrRow(null)} />
          <ConfirmDialog
            open={Boolean(deleteTarget)}
            title="Hapus SK Umum?"
            message={`Dokumen "${deleteTarget?.nomor_surat || ''}" akan dihapus permanen.`}
            confirmLabel="Ya, Hapus"
            onCancel={() => setDeleteTarget(null)}
            onConfirm={async () => {
              if (!deleteTarget) return;
              try {
                await apiFetch(`/api/surat/${deleteTarget.id}`, { method: 'DELETE' });
                setDeleteTarget(null);
                setSuccess('SK Umum berhasil dihapus.');
                await loadRows({ arah: 'SK', tahun: filterTahun || undefined });
              } catch (err: any) {
                setDeleteTarget(null);
                setError(err?.message || 'Gagal menghapus SK.');
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. SURAT KETERANGAN VIEW (1-Click Generator from live Siswa/Santri/Guru biodata)
 * ============================================================================ */
export function SuratKeteranganView({ user, activeJenjang }: CommonViewProps) {
  const canEdit = canWriteSurat(user);
  const { meta, rows, years, loading, error, setError, loadMeta, loadRows } = useSuratData('KETERANGAN', 0);
  const [success, setSuccess] = useState('');
  const [filterTahun, setFilterTahun] = useState<number>(new Date().getFullYear());
  const [tipeSubjek, setTipeSubjek] = useState<'SISWA' | 'USTADZ'>('SISWA');
  const [querySubjek, setQuerySubjek] = useState('');
  const [subjekList, setSubjekList] = useState<SuratLookupPerson[]>([]);
  const [selectedPerson, setSelectedPerson] = useState<SuratLookupPerson | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number>(0);
  const [tanggalSurat, setTanggalSurat] = useState(todayIso());
  const [perihal, setPerihal] = useState('Surat Keterangan Aktif Belajar');
  const [isiSurat, setIsiSurat] = useState('');
  const [previewNomor, setPreviewNomor] = useState('');
  const [generating, setGenerating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SuratTransaksiRow | null>(null);
  const [qrRow, setQrRow] = useState<SuratTransaksiRow | null>(null);
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    src: string | null;
    file: string;
    docxUrl: string | null;
    docxFile: string;
    verifyKode: string | null;
  }>({ open: false, title: '', src: null, file: '', docxUrl: null, docxFile: '', verifyKode: null });

  const ketTemplates = useMemo(
    () => (meta?.templates || []).filter((t) => t.jenis_target === 'KETERANGAN'),
    [meta]
  );

  useEffect(() => {
    loadMeta('SK').then((m) => {
      const firstTpl = (m.templates || []).find((t) => t.jenis_target === 'KETERANGAN');
      if (firstTpl) {
        setSelectedTemplateId((prev) => prev || firstTpl.id);
        setPerihal(firstTpl.perihal_default || 'Surat Keterangan');
      }
      setPreviewNomor(m.previewNomor?.nomorSurat || '');
    }).catch(() => {});
    loadRows({ arah: 'KETERANGAN', tahun: filterTahun || undefined });
  }, [loadMeta, loadRows, filterTahun]);

  useEffect(() => {
    apiFetch<{ items: SuratLookupPerson[] }>(
      withJenjang(`/api/surat/lookup-orang?tipe=${tipeSubjek}&q=${encodeURIComponent(querySubjek)}`)
    )
      .then((res) => setSubjekList(res.items || []))
      .catch(() => setSubjekList([]));
  }, [tipeSubjek, querySubjek]);

  useEffect(() => {
    apiFetch<{ nomorSurat: string }>(
      withJenjang(`/api/surat/preview-nomor?kode_klasifikasi=SK&tanggal=${encodeURIComponent(tanggalSurat)}`)
    )
      .then((res) => setPreviewNomor(res.nomorSurat || ''))
      .catch(() => {});
  }, [tanggalSurat, rows.length]);

  const rebuildBody = useCallback(
    (person: SuratLookupPerson | null, tplId: number) => {
      const tpl = ketTemplates.find((t) => t.id === tplId);
      if (!tpl) return;
      setPerihal(tpl.perihal_default || tpl.nama);
      const rendered = substituteTemplate(tpl.isi_template, {
        JABATAN_PENANDATANGAN: meta?.pengaturan?.jabatan_penandatangan || 'Kepala Madrasah',
        NAMA_LEMBAGA: meta?.profil?.nama_madrasah || activeJenjang?.nama || '',
        TAHUN_AJARAN: `${getApiTahun()}/${getApiTahun() + 1}`,
        NAMA_SUBJEK: person?.nama || '[Pilih Siswa/Santri/Guru]',
        JENIS_KELAMIN: person?.jenis_kelamin || '—',
        TTL: person?.ttl || '—',
        NIS: person?.nis || '—',
        NISN: person?.nisn || '—',
        NIK: person?.nik || '—',
        NUPTK: person?.nuptk || '—',
        KELAS_ATAU_JABATAN: person?.kelas_atau_jabatan || '—',
        NAMA_ORTU: person?.nama_ortu || '—',
        ALAMAT: person?.alamat || '—',
      });
      setIsiSurat(rendered);
    },
    [ketTemplates, meta, activeJenjang]
  );

  useEffect(() => {
    if (selectedTemplateId > 0) {
      rebuildBody(selectedPerson, selectedTemplateId);
    }
  }, [selectedPerson, selectedTemplateId, rebuildBody]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPerson) {
      setError('Pilih nama Siswa/Santri atau Guru/Ustadz terlebih dahulu.');
      return;
    }
    setGenerating(true);
    setError('');
    setSuccess('');
    try {
      const tpl = ketTemplates.find((t) => t.id === selectedTemplateId);
      const res = await apiFetch<{ row: SuratTransaksiRow }>(withJenjang('/api/surat'), {
        method: 'POST',
        body: JSON.stringify({
          arah: 'KETERANGAN',
          kode_klasifikasi: tpl?.kode_klasifikasi || 'SK',
          tanggal_surat: tanggalSurat,
          perihal,
          asal_tujuan: selectedPerson.nama,
          ringkasan_isi: isiSurat,
          status_ttd: 'DISETUJUI',
          ref_entity_type: tipeSubjek,
          ref_entity_id: selectedPerson.id,
          ref_entity_nama: selectedPerson.nama,
          auto_nomor: true,
        }),
      });
      setSuccess(`Surat keterangan terbit: ${res.row.nomor_surat}`);
      await loadRows({ arah: 'KETERANGAN', tahun: filterTahun || undefined });
      setPreviewState({
        open: true,
        title: `Surat Keterangan — ${res.row.nomor_surat}`,
        src: `/api/surat/${res.row.id}/pdf?inline=1`,
        file: `${fileSlug(res.row.nomor_surat, res.row.id)}_F4.pdf`,
        docxUrl: `/api/surat/${res.row.id}/docx`,
        docxFile: `${fileSlug(res.row.nomor_surat, res.row.id)}_F4.docx`,
        verifyKode: res.row.kode_verifikasi,
      });
    } catch (err: any) {
      setError(err?.message || 'Gagal menerbitkan surat keterangan.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
          <ScrollText className="w-5 h-5 text-[#3B449B]" />
          Surat Keterangan Cepat — {activeJenjang?.nama_singkat || 'Lembaga'}
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Pilih siswa/santri atau guru/ustadz, biodata terisi otomatis · Format nomor kode <strong>SK</strong> · Output PDF &amp; Word F4 + QR Code.
        </p>
      </div>

      <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />

      {canEdit && (
        <form onSubmit={handleGenerate} className="bs-card p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-[#3B449B]" /> Generator 1-Klik Berbasis Template
            </div>
            <div className="font-mono text-[11px] font-bold text-[#3B449B] bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded">
              No. Otomatis: {previewNomor || '...'}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Jenis Subjek</label>
              <select
                value={tipeSubjek}
                onChange={(e) => {
                  const next = e.target.value as 'SISWA' | 'USTADZ';
                  setTipeSubjek(next);
                  setSelectedPerson(null);
                  setQuerySubjek('');
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="SISWA">Siswa / Santri</option>
                <option value="USTADZ">Guru / Ustadz</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Template Surat Keterangan</label>
              <select
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                {ketTemplates.map((t) => (
                  <option key={t.id} value={t.id}>{t.nama}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Tanggal Surat</label>
              <input
                type="date"
                required
                value={tanggalSurat}
                onChange={(e) => setTanggalSurat(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cari &amp; Pilih {tipeSubjek === 'SISWA' ? 'Siswa / Santri' : 'Guru / Ustadz'} *</label>
              <input
                type="text"
                value={querySubjek}
                onChange={(e) => setQuerySubjek(e.target.value)}
                placeholder="Ketik nama / NIS / NISN / NIK / NUPTK..."
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded mb-1.5"
              />
              <select
                size={4}
                value={selectedPerson?.id || ''}
                onChange={(e) => {
                  const found = subjekList.find((x) => x.id === Number(e.target.value)) || null;
                  setSelectedPerson(found);
                }}
                className="w-full border border-slate-300 rounded bg-white p-1"
              >
                {subjekList.length === 0 ? (
                  <option disabled value="">Tidak ada data cocok pada unit ini</option>
                ) : (
                  subjekList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nama} — {p.kelas_atau_jabatan} {p.nis ? `(NIS: ${p.nis})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Judul / Perihal Surat *</label>
              <input
                required
                value={perihal}
                onChange={(e) => setPerihal(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded mb-2"
              />
              <label className="block font-semibold text-slate-700 mb-1">Isi Naskah (dapat disunting sebelum terbit)</label>
              <textarea
                rows={6}
                value={isiSurat}
                onChange={(e) => setIsiSurat(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono text-[11px]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={generating || !selectedPerson}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold rounded disabled:opacity-60 cursor-pointer"
            >
              <ScrollText className="w-4 h-4" />
              {generating ? 'Menerbitkan...' : 'Terbitkan & Pratinjau PDF / Word F4'}
            </button>
          </div>
        </form>
      )}

      <div className="bs-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-slate-800">Riwayat Surat Keterangan Terbit</div>
        <select
          value={filterTahun}
          onChange={(e) => setFilterTahun(Number(e.target.value))}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value={0}>Semua Tahun</option>
          {years.map((y) => (
            <option key={y} value={y}>Tahun {y}</option>
          ))}
        </select>
      </div>

      <div className="bs-card overflow-x-auto">
        <table className="bs-table w-full text-xs">
          <thead>
            <tr>
              <th className="text-left">Nomor Surat</th>
              <th className="text-left">Tanggal</th>
              <th className="text-left">Atas Nama</th>
              <th className="text-left">Jenis / Perihal</th>
              <th className="text-center">QR</th>
              <th className="text-right">Dokumen F4 &amp; Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-8 text-slate-500">Memuat riwayat...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-8 text-slate-500">Belum ada surat keterangan diterbitkan.</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono font-bold text-[#3B449B]">{r.nomor_surat}</td>
                  <td className="whitespace-nowrap">{formatTanggalID(r.tanggal_surat)}</td>
                  <td className="font-medium text-slate-900">{r.ref_entity_nama || r.asal_tujuan}</td>
                  <td className="text-slate-700">{r.perihal}</td>
                  <td className="text-center">
                    {r.kode_verifikasi && (
                      <button type="button" onClick={() => setQrRow(r)} className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer">
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewState({
                          open: true,
                          title: `Surat Keterangan — ${r.nomor_surat}`,
                          src: `/api/surat/${r.id}/pdf?inline=1`,
                          file: `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                          docxUrl: `/api/surat/${r.id}/docx`,
                          docxFile: `${fileSlug(r.nomor_surat, r.id)}_F4.docx`,
                          verifyKode: r.kode_verifikasi,
                        })
                      }
                      className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                      title="Pratinjau PDF (F4)"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthFile(`/api/surat/${r.id}/pdf`, `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`).catch((e) =>
                          setError(e?.message || 'Gagal mengunduh PDF.')
                        )
                      }
                      className="p-1.5 text-[#15803D] hover:bg-emerald-50 rounded cursor-pointer"
                      title="Unduh PDF (F4)"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthFile(`/api/surat/${r.id}/docx`, `${fileSlug(r.nomor_surat, r.id)}_F4.docx`).catch((e) =>
                          setError(e?.message || 'Gagal mengunduh Word.')
                        )
                      }
                      className="p-1.5 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                      title="Unduh Word (.DOCX) F4"
                    >
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(r)}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <PdfPreviewModal
        open={previewState.open}
        title={previewState.title}
        src={previewState.src}
        downloadFilename={previewState.file}
        docxUrl={previewState.docxUrl}
        docxFilename={previewState.docxFile}
        verifyKode={previewState.verifyKode}
        onClose={() => setPreviewState((p) => ({ ...p, open: false }))}
      />
      <QrVerifyModal row={qrRow} onClose={() => setQrRow(null)} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Surat Keterangan?"
        message={`Surat keterangan "${deleteTarget?.nomor_surat || ''}" akan dihapus dari arsip.`}
        confirmLabel="Ya, Hapus"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await apiFetch(`/api/surat/${deleteTarget.id}`, { method: 'DELETE' });
            setDeleteTarget(null);
            setSuccess('Surat keterangan berhasil dihapus.');
            await loadRows({ arah: 'KETERANGAN', tahun: filterTahun || undefined });
          } catch (err: any) {
            setDeleteTarget(null);
            setError(err?.message || 'Gagal menghapus surat.');
          }
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 5. TEMPLATE & KOP SURAT VIEW
 * ============================================================================ */
export function SuratTemplateKopView({ user, activeJenjang, onOpenProfilKop }: CommonViewProps) {
  const canEdit = canWriteSurat(user);
  const [meta, setMeta] = useState<SuratMetaResponse | null>(null);
  const [form, setForm] = useState<SuratPengaturanRow | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const [newKlas, setNewKlas] = useState({ kode: '', nama: '', kelompok: 'KELUAR' });
  const [tplModal, setTplModal] = useState<Partial<SuratTemplateRow> | null>(null);

  const load = useCallback(async () => {
    try {
      const m = await apiFetch<SuratMetaResponse>(withJenjang('/api/surat/meta?kode_klasifikasi=SK'));
      setMeta(m);
      setForm(m.pengaturan);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat pengaturan surat.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(withJenjang('/api/surat/pengaturan'), {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setSuccess('Pengaturan penomoran, QR, stempel, dan penandatangan berhasil disimpan.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddKlas = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch(withJenjang('/api/surat/klasifikasi'), {
        method: 'POST',
        body: JSON.stringify(newKlas),
      });
      setNewKlas({ kode: '', nama: '', kelompok: 'KELUAR' });
      setSuccess('Kode klasifikasi disimpan.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan kode klasifikasi.');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplModal) return;
    setError('');
    try {
      await apiFetch(withJenjang('/api/surat/template'), {
        method: 'POST',
        body: JSON.stringify(tplModal),
      });
      setTplModal(null);
      setSuccess('Template surat berhasil disimpan.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan template.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-[#3B449B]" />
            Template, Kop &amp; Format Nomor — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Sinkron otomatis dengan Kop/Logo/Stempel di Data Madrasah &amp; Profil. Nomor surat reset setiap awal tahun Masehi.
          </p>
        </div>
        {onOpenProfilKop && (
          <button
            type="button"
            onClick={onOpenProfilKop}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#3B449B] text-[#3B449B] hover:bg-indigo-50 text-xs font-semibold rounded cursor-pointer"
          >
            Ubah Gambar Kop / Stempel <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />

      {/* Kop Preview */}
      <div className="bs-card p-4 space-y-2">
        <div className="text-xs font-bold text-slate-800">Pratinjau Kop Surat, Logo &amp; Stempel Aktif (Terpakai pada PDF &amp; Word F4)</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
          <div className="md:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded min-h-[82px] flex items-center justify-center">
            {meta?.profil?.kop_surat_path ? (
              <ProtectedImage
                src={`/storage/${meta.profil.kop_surat_path}`}
                alt="Kop Surat"
                className="max-h-24 w-auto object-contain"
              />
            ) : (
              <div className="text-center text-xs text-slate-600">
                <div className="font-bold uppercase">{meta?.profil?.nama_yayasan}</div>
                <div className="font-bold text-sm text-slate-900 uppercase">{meta?.profil?.nama_madrasah}</div>
                <div className="text-[11px]">{meta?.profil?.alamat || 'Menggunakan kop teks otomatis (belum unggah gambar kop)'}</div>
              </div>
            )}
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded flex items-center justify-around gap-3 min-h-[82px]">
            <div className="text-center">
              {meta?.profil?.logo_path ? (
                <ProtectedImage src={`/storage/${meta.profil.logo_path}`} alt="Logo" className="h-12 w-12 object-contain mx-auto" />
              ) : (
                <div className="h-12 w-12 rounded bg-slate-200 mx-auto" />
              )}
              <div className="text-[10px] text-slate-500 mt-1">Logo</div>
            </div>
            <div className="text-center">
              {meta?.profil?.stempel_path ? (
                <ProtectedImage src={`/storage/${meta.profil.stempel_path}`} alt="Stempel" className="h-12 w-12 object-contain mx-auto opacity-85" />
              ) : (
                <div className="h-12 w-12 rounded bg-slate-200 mx-auto" />
              )}
              <div className="text-[10px] text-slate-500 mt-1">Stempel</div>
            </div>
          </div>
        </div>
      </div>

      {/* Penomoran & Signer Form */}
      {form && (
        <form onSubmit={handleSaveSettings} className="bs-card p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <div className="font-bold text-slate-900">Format Nomor Surat, QR Code &amp; Penandatangan</div>
            {meta?.previewNomor && (
              <div className="font-mono text-[11px] font-bold text-[#15803D] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded">
                Contoh Nomor Berikutnya: {meta.previewNomor.nomorSurat}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kode Unit Surat *</label>
              <input
                required
                value={form.kode_unit}
                onChange={(e) => setForm((p) => (p ? { ...p, kode_unit: e.target.value } : p))}
                placeholder="Contoh: YPB.MTS.MH"
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Pola Format Nomor</label>
              <input
                value={form.format_nomor}
                onChange={(e) => setForm((p) => (p ? { ...p, format_nomor: e.target.value } : p))}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded"
              />
              <div className="text-[10px] text-slate-500 mt-0.5">
                Variabel: <code>{'{NO}'}</code> <code>{'{KODE_UNIT}'}</code> <code>{'{KODE_JENIS}'}</code> <code>{'{ROMAWI}'}</code> <code>{'{TAHUN}'}</code>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Mode Urutan (Reset 1 Jan)</label>
              <select
                value={form.mode_penomoran}
                onChange={(e) => setForm((p) => (p ? { ...p, mode_penomoran: e.target.value as any } : p))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="PER_JENJANG_TAHUN">Urut Gabungan Per Lembaga / Tahun</option>
                <option value="PER_JENIS">Urut Terpisah Per Kode Jenis / Tahun</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kota Penerbitan</label>
              <input
                value={form.kota_surat}
                onChange={(e) => setForm((p) => (p ? { ...p, kota_surat: e.target.value } : p))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
            <div className="flex items-end gap-4 pb-1.5">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.aktif_qr)}
                  onChange={(e) => setForm((p) => (p ? { ...p, aktif_qr: e.target.checked ? 1 : 0 } : p))}
                />
                Aktifkan QR Verifikasi
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.gunakan_stempel)}
                  onChange={(e) => setForm((p) => (p ? { ...p, gunakan_stempel: e.target.checked ? 1 : 0 } : p))}
                />
                Tampilkan Stempel PDF
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Jabatan Penandatangan Default</label>
              <input
                value={form.jabatan_penandatangan}
                onChange={(e) => setForm((p) => (p ? { ...p, jabatan_penandatangan: e.target.value } : p))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nama Penandatangan Default</label>
              <input
                value={form.nama_penandatangan}
                onChange={(e) => setForm((p) => (p ? { ...p, nama_penandatangan: e.target.value } : p))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">NIP / NUPTK Default</label>
              <input
                value={form.nip_penandatangan}
                onChange={(e) => setForm((p) => (p ? { ...p, nip_penandatangan: e.target.value } : p))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Catatan Kaki (Footer PDF)</label>
            <input
              value={form.catatan_kaki}
              onChange={(e) => setForm((p) => (p ? { ...p, catatan_kaki: e.target.value } : p))}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            />
          </div>

          {canEdit && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* Klasifikasi & Templates */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bs-card p-4 space-y-3 text-xs">
          <div className="font-bold text-slate-900">Klasifikasi Kode Surat</div>
          {canEdit && (
            <form onSubmit={handleAddKlas} className="flex flex-wrap gap-2">
              <input
                required
                placeholder="Kode (mis. SIm)"
                value={newKlas.kode}
                onChange={(e) => setNewKlas((p) => ({ ...p, kode: e.target.value }))}
                className="w-28 px-2 py-1.5 border border-slate-300 rounded font-mono"
              />
              <input
                required
                placeholder="Nama klasifikasi"
                value={newKlas.nama}
                onChange={(e) => setNewKlas((p) => ({ ...p, nama: e.target.value }))}
                className="flex-1 min-w-[140px] px-2 py-1.5 border border-slate-300 rounded"
              />
              <select
                value={newKlas.kelompok}
                onChange={(e) => setNewKlas((p) => ({ ...p, kelompok: e.target.value }))}
                className="px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="KELUAR">KELUAR</option>
                <option value="KETERANGAN">KETERANGAN</option>
                <option value="SK">SK</option>
              </select>
              <button type="submit" className="px-3 py-1.5 bg-[#3B449B] text-white font-semibold rounded cursor-pointer">
                Simpan
              </button>
            </form>
          )}
          <div className="max-h-72 overflow-y-auto border border-slate-200 rounded">
            <table className="bs-table w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Kode</th>
                  <th className="text-left">Nama</th>
                  <th className="text-center">Kelompok</th>
                </tr>
              </thead>
              <tbody>
                {(meta?.klasifikasi || []).map((k: SuratKlasifikasiRow) => (
                  <tr key={k.kode}>
                    <td className="font-mono font-bold text-[#3B449B]">{k.kode}</td>
                    <td>{k.nama}</td>
                    <td className="text-center text-[10px] font-semibold text-slate-600">{k.kelompok}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bs-card p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="font-bold text-slate-900">Master Template Naskah</div>
            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  setTplModal({ nama: '', jenis_target: 'KELUAR', kode_klasifikasi: 'SP', perihal_default: '', isi_template: '' })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#15803D] text-white rounded text-[11px] font-semibold cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Template Baru
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto space-y-1.5">
            {(meta?.templates || []).map((t) => (
              <div key={t.id} className="p-2.5 border border-slate-200 rounded flex items-center justify-between gap-2 bg-slate-50/60">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{t.nama}</div>
                  <div className="text-[10px] text-slate-500">
                    {t.jenis_target} · Kode {t.kode_klasifikasi} · {t.is_system ? 'Bawaan' : 'Kustom'}
                  </div>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setTplModal(t)}
                    className="p-1.5 text-[#3B449B] hover:bg-indigo-100 rounded cursor-pointer shrink-0"
                    title="Edit template"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {tplModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleSaveTemplate} className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-4 py-3 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">{tplModal.id ? 'Edit Template Surat' : 'Tambah Template Surat Baru'}</h3>
              <button type="button" onClick={() => setTplModal(null)} className="p-1 hover:bg-white/15 rounded cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Nama Template *</label>
                  <input
                    required
                    value={tplModal.nama || ''}
                    onChange={(e) => setTplModal((p) => ({ ...p, nama: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Target Menu</label>
                  <select
                    value={tplModal.jenis_target || 'KELUAR'}
                    onChange={(e) => setTplModal((p) => ({ ...p, jenis_target: e.target.value as any }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="KELUAR">KELUAR</option>
                    <option value="KETERANGAN">KETERANGAN</option>
                    <option value="SK">SK</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kode Klasifikasi</label>
                  <input
                    value={tplModal.kode_klasifikasi || 'SK'}
                    onChange={(e) => setTplModal((p) => ({ ...p, kode_klasifikasi: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Perihal Default</label>
                  <input
                    value={tplModal.perihal_default || ''}
                    onChange={(e) => setTplModal((p) => ({ ...p, perihal_default: e.target.value }))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Isi Template *</label>
                <textarea
                  required
                  rows={10}
                  value={tplModal.isi_template || ''}
                  onChange={(e) => setTplModal((p) => ({ ...p, isi_template: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono text-[11px]"
                />
                <div className="text-[10px] text-slate-500 mt-1">
                  Placeholder biodata: <code>{'{{NAMA_SUBJEK}}'}</code> <code>{'{{NIS}}'}</code> <code>{'{{NISN}}'}</code> <code>{'{{NIK}}'}</code> <code>{'{{NUPTK}}'}</code> <code>{'{{TTL}}'}</code> <code>{'{{KELAS_ATAU_JABATAN}}'}</code> <code>{'{{NAMA_ORTU}}'}</code> <code>{'{{ALAMAT}}'}</code> <code>{'{{NAMA_LEMBAGA}}'}</code> <code>{'{{TAHUN_AJARAN}}'}</code>
                </div>
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setTplModal(null)} className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold bg-[#3B449B] text-white rounded cursor-pointer">
                Simpan Template
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 6. BUKU AGENDA & REKAP VIEW
 * ============================================================================ */
export function SuratAgendaRekapView({ activeJenjang }: CommonViewProps) {
  const { meta, rows, summary, years, loading, error, setError, loadMeta, loadRows } = useSuratData('', 0);
  const [filterArah, setFilterArah] = useState('');
  const [filterTahun, setFilterTahun] = useState<number>(new Date().getFullYear());
  const [filterBulan, setFilterBulan] = useState<number>(0);
  const [filterKode, setFilterKode] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');
  const [qrRow, setQrRow] = useState<SuratTransaksiRow | null>(null);
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    src: string | null;
    file: string;
    docxUrl: string | null;
    docxFile: string;
    verifyKode: string | null;
  }>({ open: false, title: '', src: null, file: '', docxUrl: null, docxFile: '', verifyKode: null });

  useEffect(() => {
    loadMeta().catch(() => {});
  }, [loadMeta]);

  useEffect(() => {
    loadRows({
      arah: filterArah,
      tahun: filterTahun || undefined,
      bulan: filterBulan || undefined,
      kode_klasifikasi: filterKode,
      status_ttd: filterStatus,
      q: search,
    });
  }, [loadRows, filterArah, filterTahun, filterBulan, filterKode, filterStatus, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#3B449B]" />
            Buku Agenda &amp; Rekap Persuratan — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pencarian terpadu seluruh surat masuk, keluar, SK, dan surat keterangan + ekspor Buku Induk Excel.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const qs = filterTahun ? `&tahun=${filterTahun}` : '';
            downloadAuthFile(
              withJenjang(`/api/surat/export-excel?format=xlsx${qs}`),
              `Buku_Agenda_Surat_${activeJenjang?.kode || 'UNIT'}_${filterTahun || 'SEMUA'}.xlsx`
            ).catch((e) => setError(e?.message || 'Gagal mengekspor Excel.'));
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded shadow-xs cursor-pointer"
        >
          <FileSpreadsheet className="w-4 h-4" /> Ekspor Buku Induk (Excel)
        </button>
      </div>

      <ToastBanner error={error} success="" onClear={() => setError('')} />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bs-card p-3">
          <div className="text-[10px] font-semibold text-slate-500 uppercase">Total ({summary.tahun_masehi})</div>
          <div className="text-xl font-bold text-slate-900">{summary.total}</div>
        </div>
        <div className="bs-card p-3">
          <div className="text-[10px] font-semibold text-sky-700 uppercase">Surat Masuk</div>
          <div className="text-xl font-bold text-sky-800">{summary.MASUK}</div>
        </div>
        <div className="bs-card p-3">
          <div className="text-[10px] font-semibold text-[#3B449B] uppercase">Surat Keluar</div>
          <div className="text-xl font-bold text-[#3B449B]">{summary.KELUAR}</div>
        </div>
        <div className="bs-card p-3">
          <div className="text-[10px] font-semibold text-amber-700 uppercase">SK</div>
          <div className="text-xl font-bold text-amber-800">{summary.SK}</div>
        </div>
        <div className="bs-card p-3">
          <div className="text-[10px] font-semibold text-emerald-700 uppercase">Keterangan</div>
          <div className="text-xl font-bold text-emerald-800">{summary.KETERANGAN}</div>
        </div>
      </div>

      <div className="bs-card p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
        <div className="relative lg:col-span-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor, perihal, nama..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded"
          />
        </div>
        <select value={filterArah} onChange={(e) => setFilterArah(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="">Semua Jenis</option>
          <option value="MASUK">Surat Masuk</option>
          <option value="KELUAR">Surat Keluar</option>
          <option value="SK">SK</option>
          <option value="KETERANGAN">Surat Keterangan</option>
        </select>
        <select value={filterTahun} onChange={(e) => setFilterTahun(Number(e.target.value))} className="px-2 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value={0}>Semua Tahun</option>
          {years.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <select value={filterBulan} onChange={(e) => setFilterBulan(Number(e.target.value))} className="px-2 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value={0}>Semua Bulan</option>
          {BULAN_OPTIONS.map((b) => (
            <option key={b.v} value={b.v}>{b.label}</option>
          ))}
        </select>
        <div className="flex gap-1.5">
          <select value={filterKode} onChange={(e) => setFilterKode(e.target.value)} className="flex-1 min-w-0 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white">
            <option value="">Kode</option>
            {(meta?.klasifikasi || []).map((k) => (
              <option key={k.kode} value={k.kode}>{k.kode}</option>
            ))}
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="flex-1 min-w-0 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white">
            <option value="">Status</option>
            <option value="DRAFT">Draft</option>
            <option value="MENUNGGU_TTD">Tunggu TTD</option>
            <option value="DISETUJUI">Disetujui</option>
            <option value="ARSIP">Arsip</option>
          </select>
        </div>
      </div>

      <div className="bs-card overflow-x-auto">
        <table className="bs-table w-full text-xs">
          <thead>
            <tr>
              <th className="text-left">Jenis</th>
              <th className="text-left">Nomor Surat</th>
              <th className="text-left">Tanggal</th>
              <th className="text-left">Asal / Tujuan</th>
              <th className="text-left">Perihal</th>
              <th className="text-center">Status</th>
              <th className="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Memuat buku agenda...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-8 text-slate-500">Tidak ada arsip sesuai filter.</td></tr>
            ) : (
              rows.map((r) => {
                const ar = arahBadge(r.arah);
                const st = statusTtdBadge(r.status_ttd);
                return (
                  <tr key={r.id}>
                    <td><span className={`inline-block px-2 py-0.5 text-[10px] font-bold border rounded ${ar.cls}`}>{ar.label}</span></td>
                    <td className="font-mono font-semibold text-slate-900">{r.nomor_surat}</td>
                    <td className="whitespace-nowrap">{formatTanggalID(r.tanggal_surat)}</td>
                    <td>{r.asal_tujuan || '-'}</td>
                    <td className="font-medium text-slate-900">{r.perihal}</td>
                    <td className="text-center"><span className={`inline-block px-2 py-0.5 text-[10px] font-bold border rounded ${st.cls}`}>{st.label}</span></td>
                    <td className="text-right whitespace-nowrap">
                      {r.kode_verifikasi && (
                        <button type="button" onClick={() => setQrRow(r)} className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer" title="QR Verifikasi">
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {r.arah === 'MASUK' ? (
                        <>
                          {r.file_path && (
                            <button
                              type="button"
                              onClick={() => downloadAuthFile(`/api/surat/${r.id}/file`, r.file_nama || `scan_${r.id}.pdf`).catch(() => {})}
                              className="p-1.5 text-sky-700 hover:bg-sky-50 rounded cursor-pointer"
                              title="Unduh Scan"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                open: true,
                                title: `Disposisi — ${r.nomor_surat}`,
                                src: `/api/surat/${r.id}/disposisi/pdf`,
                                file: `Disposisi_${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                                docxUrl: null,
                                docxFile: '',
                                verifyKode: null,
                              })
                            }
                            className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                            title="Lembar Disposisi F4"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                open: true,
                                title: `${ar.label} — ${r.nomor_surat}`,
                                src: `/api/surat/${r.id}/pdf?inline=1`,
                                file: `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`,
                                docxUrl: `/api/surat/${r.id}/docx`,
                                docxFile: `${fileSlug(r.nomor_surat, r.id)}_F4.docx`,
                                verifyKode: r.kode_verifikasi,
                              })
                            }
                            className="p-1.5 text-[#3B449B] hover:bg-indigo-50 rounded cursor-pointer"
                            title="Pratinjau PDF F4"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadAuthFile(`/api/surat/${r.id}/docx`, `${fileSlug(r.nomor_surat, r.id)}_F4.docx`).catch(() => {})}
                            className="p-1.5 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                            title="Unduh Word F4"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <PdfPreviewModal
        open={previewState.open}
        title={previewState.title}
        src={previewState.src}
        downloadFilename={previewState.file}
        docxUrl={previewState.docxUrl}
        docxFilename={previewState.docxFile}
        verifyKode={previewState.verifyKode}
        onClose={() => setPreviewState((p) => ({ ...p, open: false }))}
      />
      <QrVerifyModal row={qrRow} onClose={() => setQrRow(null)} />
    </div>
  );
}

/* ============================================================================
 * 7. ARSIP DIGITAL & ANTREAN DISPOSISI VIEW
 * ============================================================================ */
export function SuratArsipDisposisiView({ user, activeJenjang }: CommonViewProps) {
  const canEdit = canWriteSurat(user);
  const [subTab, setSubTab] = useState<'arsip' | 'disposisi'>('arsip');
  const { rows, loadRows, error, setError } = useSuratData('', 0);
  const [disposisiRows, setDisposisiRows] = useState<SuratDisposisiRow[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<{ tahun: number; arah: string } | null>(null);
  const [success, setSuccess] = useState('');
  const [noteDraft, setNoteDraft] = useState<Record<number, string>>({});

  const loadDisposisi = useCallback(async () => {
    try {
      const res = await apiFetch<{ rows: SuratDisposisiRow[] }>(withJenjang('/api/surat/disposisi-semua'));
      setDisposisiRows(res.rows || []);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat antrean disposisi.');
    }
  }, [setError]);

  useEffect(() => {
    loadRows({});
    loadDisposisi();
  }, [loadRows, loadDisposisi]);

  const folderGroups = useMemo(() => {
    const map = new Map<string, { tahun: number; arah: string; count: number; withFile: number }>();
    for (const r of rows) {
      const key = `${r.tahun_masehi}__${r.arah}`;
      const existing = map.get(key) || { tahun: r.tahun_masehi, arah: r.arah, count: 0, withFile: 0 };
      existing.count += 1;
      if (r.file_path) existing.withFile += 1;
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.tahun - a.tahun || a.arah.localeCompare(b.arah));
  }, [rows]);

  const filteredFolderRows = useMemo(() => {
    if (!selectedFolder) return [];
    return rows.filter((r) => r.tahun_masehi === selectedFolder.tahun && r.arah === selectedFolder.arah);
  }, [rows, selectedFolder]);

  const openDispCount = disposisiRows.filter((d) => d.status !== 'SELESAI').length;

  const updateDisp = async (d: SuratDisposisiRow, status: 'PROSES' | 'SELESAI') => {
    setError('');
    try {
      await apiFetch(`/api/surat/disposisi/${d.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, catatan_tindak_lanjut: noteDraft[d.id] ?? d.catatan_tindak_lanjut }),
      });
      setSuccess(`Status disposisi diperbarui menjadi ${status}.`);
      await loadDisposisi();
    } catch (e: any) {
      setError(e?.message || 'Gagal memperbarui disposisi.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FolderKanban className="w-5 h-5 text-[#3B449B]" />
            Arsip Digital &amp; Disposisi — {activeJenjang?.nama_singkat || 'Lembaga'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pengelompokan arsip per Tahun Masehi &amp; jenis surat serta pantauan tindak lanjut disposisi.
          </p>
        </div>
        <div className="inline-flex rounded border border-slate-300 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setSubTab('arsip')}
            className={`px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              subTab === 'arsip' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Folder Arsip Digital ({folderGroups.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('disposisi')}
            className={`px-3.5 py-2 text-xs font-semibold border-l border-slate-300 cursor-pointer ${
              subTab === 'disposisi' ? 'bg-[#3B449B] text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            Antrean Disposisi ({openDispCount} aktif)
          </button>
        </div>
      </div>

      <ToastBanner error={error} success={success} onClear={() => { setError(''); setSuccess(''); }} />

      {subTab === 'arsip' ? (
        <div className="space-y-4">
          {folderGroups.length === 0 ? (
            <div className="bs-card p-8 text-center text-xs text-slate-500">Belum ada arsip digital tersimpan.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {folderGroups.map((fg) => {
                const ar = arahBadge(fg.arah);
                const isActive = selectedFolder?.tahun === fg.tahun && selectedFolder?.arah === fg.arah;
                return (
                  <button
                    key={`${fg.tahun}-${fg.arah}`}
                    type="button"
                    onClick={() => setSelectedFolder({ tahun: fg.tahun, arah: fg.arah })}
                    className={`bs-card p-4 text-left transition-colors cursor-pointer ${
                      isActive ? 'ring-2 ring-[#3B449B] border-[#3B449B]' : 'hover:border-[#3B449B]/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Folder className={`w-6 h-6 ${isActive ? 'text-[#3B449B]' : 'text-amber-500'}`} />
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 border rounded ${ar.cls}`}>{fg.tahun}</span>
                    </div>
                    <div className="font-bold text-slate-900 text-xs mt-2.5">{ar.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {fg.count} dokumen · {fg.withFile} lampiran scan
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {selectedFolder && (
            <div className="bs-card overflow-x-auto">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-800">
                <span>Isi Folder: {arahBadge(selectedFolder.arah).label} — Tahun {selectedFolder.tahun}</span>
                <button type="button" onClick={() => setSelectedFolder(null)} className="text-slate-500 hover:text-slate-800 cursor-pointer">
                  Tutup
                </button>
              </div>
              <table className="bs-table w-full text-xs">
                <thead>
                  <tr>
                    <th className="text-left">Nomor Surat</th>
                    <th className="text-left">Tanggal</th>
                    <th className="text-left">Perihal</th>
                    <th className="text-right">Unduh</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFolderRows.map((r) => (
                    <tr key={r.id}>
                      <td className="font-mono font-semibold text-[#3B449B]">{r.nomor_surat}</td>
                      <td className="whitespace-nowrap">{formatTanggalID(r.tanggal_surat)}</td>
                      <td className="font-medium">{r.perihal}</td>
                      <td className="text-right whitespace-nowrap space-x-1">
                        {r.file_path && (
                          <button
                            type="button"
                            onClick={() => downloadAuthFile(`/api/surat/${r.id}/file`, r.file_nama || `scan_${r.id}.pdf`).catch(() => {})}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded cursor-pointer"
                          >
                            <Paperclip className="w-3 h-3" /> Scan
                          </button>
                        )}
                        {r.arah !== 'MASUK' && (
                          <>
                            <button
                              type="button"
                              onClick={() => downloadAuthFile(`/api/surat/${r.id}/pdf`, `${fileSlug(r.nomor_surat, r.id)}_F4.pdf`).catch(() => {})}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded cursor-pointer"
                            >
                              <Download className="w-3 h-3" /> PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadAuthFile(`/api/surat/${r.id}/docx`, `${fileSlug(r.nomor_surat, r.id)}_F4.docx`).catch(() => {})}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded cursor-pointer"
                            >
                              <FileText className="w-3 h-3" /> DOCX
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {disposisiRows.length === 0 ? (
            <div className="bs-card p-8 text-center text-xs text-slate-500">Belum ada disposisi tercatat.</div>
          ) : (
            disposisiRows.map((d) => (
              <div key={d.id} className="bs-card p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-[#3B449B] mr-2">{d.nomor_surat}</span>
                    <span className="font-semibold text-slate-900">{d.perihal}</span>
                  </div>
                  <span className={`px-2 py-0.5 text-[10px] font-bold border rounded ${dispStatusBadge(d.status)}`}>
                    {d.status}
                  </span>
                </div>
                <div className="text-slate-700">
                  <strong>Kepada:</strong> {d.kepada_jabatan} {d.kepada_nama ? `(${d.kepada_nama})` : ''} · <strong>Instruksi:</strong> {d.instruksi}
                </div>
                <div className="text-[11px] text-slate-500">
                  Dari: {d.asal_tujuan || '-'} · Disposisi: {formatTanggalID(d.tanggal_disposisi)}
                  {d.batas_waktu ? ` · Batas: ${formatTanggalID(d.batas_waktu)}` : ''}
                  {d.tanggal_selesai ? ` · Selesai: ${formatTanggalID(d.tanggal_selesai)}` : ''}
                </div>
                {canEdit && d.status !== 'SELESAI' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      placeholder="Catatan tindak lanjut..."
                      value={noteDraft[d.id] ?? d.catatan_tindak_lanjut ?? ''}
                      onChange={(e) => setNoteDraft((p) => ({ ...p, [d.id]: e.target.value }))}
                      className="flex-1 min-w-[180px] px-2.5 py-1 border border-slate-300 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => updateDisp(d, 'PROSES')}
                      className="px-3 py-1 bg-amber-500 hover:bg-amber-600 text-white font-semibold rounded cursor-pointer"
                    >
                      Proses
                    </button>
                    <button
                      type="button"
                      onClick={() => updateDisp(d, 'SELESAI')}
                      className="px-3 py-1 bg-[#15803D] hover:bg-[#166534] text-white font-semibold rounded cursor-pointer"
                    >
                      Selesai
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
