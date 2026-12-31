import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  X,
  Save,
  FileDown,
  FileText,
  Plus,
  Trash2,
  RotateCcw,
  UserPlus,
  CheckCircle2,
  Lock,
  Calculator,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import type {
  BastDetail,
  BastItemRow,
  LampiranKegiatanRow,
  SuratTugasDetail,
  SuratTugasKop,
  UstadzRow,
} from '../types';
import { ProtectedImage } from './ProtectedMedia';

interface DocProfilMeta {
  nama_madrasah?: string;
  nama_yayasan?: string;
  kop_surat_path?: string;
  logo_path?: string;
  alamat?: string;
  desa?: string;
  kecamatan?: string;
  kabupaten?: string;
  telepon?: string;
  nomor_identitas?: string;
}

type EditableDocDetail = SuratTugasDetail | BastDetail;

function terbilangAngka(n: number): string {
  const num = Math.floor(Math.abs(n));
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  if (num < 12) return satuan[num];
  if (num < 20) return `${terbilangAngka(num - 10)} belas`;
  if (num < 100) return `${terbilangAngka(Math.floor(num / 10))} puluh ${terbilangAngka(num % 10)}`.trim();
  if (num < 200) return `seratus ${terbilangAngka(num - 100)}`.trim();
  if (num < 1000) return `${terbilangAngka(Math.floor(num / 100))} ratus ${terbilangAngka(num % 100)}`.trim();
  if (num < 2000) return `seribu ${terbilangAngka(num - 1000)}`.trim();
  if (num < 1_000_000) return `${terbilangAngka(Math.floor(num / 1000))} ribu ${terbilangAngka(num % 1000)}`.trim();
  if (num < 1_000_000_000) return `${terbilangAngka(Math.floor(num / 1_000_000))} juta ${terbilangAngka(num % 1_000_000)}`.trim();
  if (num < 1_000_000_000_000) return `${terbilangAngka(Math.floor(num / 1_000_000_000))} miliar ${terbilangAngka(num % 1_000_000_000)}`.trim();
  return `${terbilangAngka(Math.floor(num / 1_000_000_000_000))} triliun ${terbilangAngka(num % 1_000_000_000_000)}`.trim();
}

function terbilangRupiah(amount: number): string {
  const n = Math.round(Number(amount || 0));
  if (!Number.isFinite(n) || n <= 0) return 'nol';
  return terbilangAngka(n).replace(/\s+/g, ' ').trim();
}

function parseNumeric(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const raw = String(val || '').replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.');
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function fmtNumID(val: number): string {
  return Math.round(Number(val || 0)).toLocaleString('id-ID');
}

function AutoTextarea({
  value,
  onChange,
  disabled,
  className = '',
  placeholder = '',
  rows = 1,
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 17)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      value={value}
      disabled={disabled}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full resize-none overflow-hidden bg-transparent border-0 outline-none rounded-[2px] px-0.5 py-0 text-black placeholder:text-slate-300 transition-colors ${
        disabled
          ? 'cursor-default'
          : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-indigo-400 focus:bg-amber-50/70 focus:outline focus:outline-1 focus:outline-indigo-600'
      } ${className}`}
    />
  );
}

function InlineInput({
  value,
  onChange,
  disabled,
  className = '',
  placeholder = '',
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}) {
  return (
    <input
      type="text"
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full bg-transparent border-0 outline-none rounded-[2px] px-0.5 py-0 text-black placeholder:text-slate-300 transition-colors ${
        disabled
          ? 'cursor-default'
          : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-indigo-400 focus:bg-amber-50/70 focus:outline focus:outline-1 focus:outline-indigo-600'
      } ${className}`}
    />
  );
}

function InlineSpanInput({
  value,
  onChange,
  disabled,
  placeholder = '',
  minWidthClass = 'min-w-[80px]',
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  placeholder?: string;
  minWidthClass?: string;
}) {
  const size = Math.max(String(value || placeholder || '').length + 1, 8);
  return (
    <input
      type="text"
      size={size}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`inline-block max-w-full bg-transparent border-0 outline-none rounded-[2px] px-0.5 py-0 text-black placeholder:text-slate-300 transition-colors ${minWidthClass} ${
        disabled
          ? 'cursor-default'
          : 'border-b border-dotted border-indigo-300 hover:bg-indigo-50/50 focus:bg-amber-50/80 focus:border-indigo-600'
      }`}
    />
  );
}

function KopLembagaPreview({
  kop,
  profil,
  onChange,
  disabled,
}: {
  kop: SuratTugasKop;
  profil?: DocProfilMeta | null;
  onChange: (patch: Partial<SuratTugasKop>) => void;
  disabled?: boolean;
}) {
  if (profil?.kop_surat_path) {
    return (
      <div className="mb-4">
        <ProtectedImage
          src={`/storage/${profil.kop_surat_path}`}
          alt="Kop Surat Lembaga"
          className="max-h-28 w-full object-contain block mx-auto"
        />
      </div>
    );
  }

  return (
    <div className="mb-4">
      <div className="flex items-center gap-3">
        {profil?.logo_path ? (
          <ProtectedImage
            src={`/storage/${profil.logo_path}`}
            alt="Logo Lembaga"
            className="w-16 h-16 object-contain shrink-0"
          />
        ) : (
          <div className="w-16 h-16 border border-dashed border-slate-300 flex items-center justify-center text-[8px] text-center text-slate-400 shrink-0 leading-tight px-1">
            LOGO LEMBAGA
          </div>
        )}
        <div className="flex-1 text-center leading-tight space-y-[1px]">
          <InlineInput
            value={kop.baris_1}
            disabled={disabled}
            onChange={(v) => onChange({ baris_1: v })}
            className="text-center font-bold text-[13.5px] tracking-[0.01em]"
          />
          <InlineInput
            value={kop.baris_2}
            disabled={disabled}
            onChange={(v) => onChange({ baris_2: v })}
            className="text-center font-bold text-[12px]"
          />
          <InlineInput
            value={kop.nama_unit}
            disabled={disabled}
            onChange={(v) => onChange({ nama_unit: v })}
            className="text-center font-bold text-[15px] tracking-[0.02em]"
          />
          <InlineInput
            value={kop.alamat}
            disabled={disabled}
            onChange={(v) => onChange({ alamat: v })}
            className="text-center text-[10.5px]"
          />
          <InlineInput
            value={kop.kontak}
            disabled={disabled}
            onChange={(v) => onChange({ kontak: v })}
            className="text-center text-[10px]"
          />
        </div>
      </div>
      <div className="mt-2 border-t-[3px] border-t-black border-b border-b-black h-[5px]" />
    </div>
  );
}

export default function SppdBastEditorModal({
  lampiranId,
  ustadzList,
  readOnly = false,
  onClose,
  onSaved,
}: {
  lampiranId: number;
  ustadzList: UstadzRow[];
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingDocx, setDownloadingDocx] = useState(false);
  const [rowMeta, setRowMeta] = useState<LampiranKegiatanRow | null>(null);
  const [profilMeta, setProfilMeta] = useState<DocProfilMeta | null>(null);
  const [detail, setDetail] = useState<EditableDocDetail | null>(null);
  const [dirty, setDirty] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const autosaveTimerRef = useRef<number | null>(null);
  const latestDetailRef = useRef<EditableDocDetail | null>(null);

  useEffect(() => {
    latestDetailRef.current = detail;
  }, [detail]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiFetch<{ row: LampiranKegiatanRow; detail: EditableDocDetail; profil?: DocProfilMeta }>(
      `/api/lampiran-kegiatan/${lampiranId}/detail`
    )
      .then((res) => {
        if (!active) return;
        setRowMeta(res.row);
        setProfilMeta(res.profil || null);
        setDetail(res.detail);
        setDirty(false);
      })
      .catch((ex: any) => {
        if (!active) return;
        setError(ex?.message || 'Gagal memuat dokumen.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [lampiranId]);

  const isBast = detail?.doc_kind === 'BERITA_ACARA' || rowMeta?.jenis === 'BERITA_ACARA';
  const docLabel = isBast ? 'Berita Acara Serah Terima (BAST)' : 'Surat Tugas / SPPD';

  const updateKop = (patch: Partial<SuratTugasKop>) => {
    setDetail((prev) => (prev ? { ...prev, kop: { ...prev.kop, ...patch } } : prev));
    setDirty(true);
  };

  const updateSpd = (patch: Partial<SuratTugasDetail>) => {
    setDetail((prev) => (prev && prev.doc_kind === 'SURAT_TUGAS' ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const updateBast = (patch: Partial<BastDetail>) => {
    setDetail((prev) => (prev && prev.doc_kind === 'BERITA_ACARA' ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const recomputeBastTotals = (items: BastItemRow[]): { items: BastItemRow[]; total_jumlah: string; terbilang: string } => {
    let grand = 0;
    const nextItems = items.map((it) => {
      const vol = parseNumeric(it.vol);
      const harga = parseNumeric(it.harga_satuan);
      const hasQtyPrice = vol > 0 && harga > 0;
      const subtotal = hasQtyPrice ? Math.round(vol * harga) : Math.round(parseNumeric(it.jumlah_harga));
      if (subtotal > 0) grand += subtotal;
      return {
        ...it,
        jumlah_harga: subtotal > 0 ? fmtNumID(subtotal) : it.jumlah_harga,
      };
    });
    return {
      items: nextItems,
      total_jumlah: grand > 0 ? fmtNumID(grand) : '0',
      terbilang: terbilangRupiah(grand),
    };
  };

  const handleBastItemChange = (idx: number, field: keyof BastItemRow, val: string) => {
    if (!detail || detail.doc_kind !== 'BERITA_ACARA') return;
    const cloned = detail.items.map((row, i) => (i === idx ? { ...row, [field]: val } : row));
    if (field === 'vol' || field === 'harga_satuan') {
      const { items, total_jumlah, terbilang } = recomputeBastTotals(cloned);
      updateBast({ items, total_jumlah, terbilang });
    } else if (field === 'jumlah_harga') {
      const grand = cloned.reduce((acc, it) => acc + Math.max(0, Math.round(parseNumeric(it.jumlah_harga))), 0);
      updateBast({
        items: cloned,
        total_jumlah: grand > 0 ? fmtNumID(grand) : '0',
        terbilang: terbilangRupiah(grand),
      });
    } else {
      updateBast({ items: cloned });
    }
  };

  const handleRecalcAllBast = () => {
    if (!detail || detail.doc_kind !== 'BERITA_ACARA') return;
    const { items, total_jumlah, terbilang } = recomputeBastTotals(detail.items);
    updateBast({ items, total_jumlah, terbilang });
    setNotice('Subtotal, jumlah total, dan terbilang berhasil dihitung ulang.');
  };

  const handleImportUstadzToSppd = () => {
    if (!detail || detail.doc_kind !== 'SURAT_TUGAS' || readOnly || ustadzList.length === 0) return;
    updateSpd({
      kepada_rows: ustadzList.map((u) => ({
        nama: u.nama || '',
        nip_nik: u.nip || u.nik || '-',
        pangkat_gol: '-',
        jabatan: u.jabatan || 'Guru',
      })),
    });
    setNotice(`${ustadzList.length} data guru/ustadz aktif dimuat ke tabel pegawai. Klik Simpan untuk menyimpan.`);
  };

  const saveDetail = async (silent = false, isAuto = false): Promise<boolean> => {
    const payload = latestDetailRef.current || detail;
    if (!payload || readOnly) return true;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (isAuto) {
      setAutosaveStatus('saving');
    } else {
      setSaving(true);
      setError('');
      if (!silent) setNotice('');
    }
    try {
      const res = await apiFetch<{ ok: boolean; detail: EditableDocDetail }>(
        `/api/lampiran-kegiatan/${lampiranId}/detail`,
        {
          method: 'PUT',
          body: JSON.stringify({ detail: payload }),
        }
      );
      if (!isAuto) {
        setDetail(res.detail);
      }
      if (!isAuto || latestDetailRef.current === payload) {
        setDirty(false);
      }
      setAutosaveStatus('saved');
      setLastSavedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      if (!silent && !isAuto) {
        setNotice(`Perubahan ${docLabel} berhasil disimpan. PDF & Word langsung mengikuti isi terbaru.`);
      }
      onSaved();
      return true;
    } catch (ex: any) {
      if (isAuto) {
        setAutosaveStatus('error');
      } else {
        setError(ex?.message || 'Gagal menyimpan perubahan dokumen.');
      }
      return false;
    } finally {
      if (!isAuto) setSaving(false);
    }
  };

  // Debounced autosave draft (1.5 detik setelah berhenti mengetik)
  useEffect(() => {
    if (readOnly || loading || !dirty || !detail) return;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      saveDetail(true, true);
    }, 1500);
    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [detail, dirty, readOnly, loading]);

  const handleReset = async () => {
    if (readOnly) return;
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; detail: EditableDocDetail }>(
        `/api/lampiran-kegiatan/${lampiranId}/detail/reset`,
        { method: 'POST' }
      );
      setDetail(res.detail);
      setDirty(false);
      setNotice(
        isBast
          ? 'BAST dikembalikan ke data default transaksi, rekanan, dan rincian barang.'
          : 'Surat Tugas dikembalikan ke data default profil & pegawai.'
      );
      onSaved();
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mereset format dokumen.');
    } finally {
      setSaving(false);
    }
  };

  const filePrefix = isBast ? 'BAST' : 'Surat_Tugas';
  const safeBaseName = String(detail?.nomor || rowMeta?.judul || lampiranId)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 48);

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      if (dirty && !readOnly) {
        const ok = await saveDetail(true);
        if (!ok) return;
      }
      await downloadAuthFile(
        withJenjang(`/api/lampiran-kegiatan/${lampiranId}/pdf`),
        `${filePrefix}_${safeBaseName || lampiranId}.pdf`
      );
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mengunduh PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadDocx = async () => {
    setDownloadingDocx(true);
    try {
      if (dirty && !readOnly) {
        const ok = await saveDetail(true);
        if (!ok) return;
      }
      await downloadAuthFile(
        withJenjang(`/api/lampiran-kegiatan/${lampiranId}/docx`),
        `${filePrefix}_${safeBaseName || lampiranId}.docx`
      );
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mengunduh file Word.');
    } finally {
      setDownloadingDocx(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 flex flex-col">
      {/* Top Toolbar */}
      <div className="bg-slate-900 text-white border-b border-slate-700 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
            title="Tutup Preview"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">{rowMeta?.judul || docLabel}</div>
            <div className="text-[11px] text-slate-300 flex flex-wrap items-center gap-2">
              <span>{docLabel} · Format Resmi F4 (215 × 330 mm) — Klik teks untuk edit langsung</span>
              {readOnly && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-900 text-emerald-100 text-[10px]">
                  <Lock className="w-2.5 h-2.5" /> Arsip (Hanya Baca)
                </span>
              )}
              {!readOnly && autosaveStatus === 'saving' && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/90 text-white font-semibold text-[10px]">
                  Menyimpan otomatis...
                </span>
              )}
              {!readOnly && dirty && autosaveStatus !== 'saving' && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-semibold text-[10px]">
                  Belum disimpan
                </span>
              )}
              {!readOnly && !dirty && autosaveStatus === 'saved' && lastSavedAt && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-800/90 text-emerald-100 text-[10px]">
                  Tersimpan otomatis {lastSavedAt}
                </span>
              )}
              {!readOnly && autosaveStatus === 'error' && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px]">
                  Gagal autosave — klik Simpan
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!readOnly && !isBast && ustadzList.length > 0 && (
            <button
              type="button"
              onClick={handleImportUstadzToSppd}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-slate-100"
              title="Muat seluruh guru/ustadz aktif beserta NIP/NIK & jabatan"
            >
              <UserPlus className="w-3.5 h-3.5" /> Muat Guru ({ustadzList.length})
            </button>
          )}

          {!readOnly && isBast && (
            <button
              type="button"
              onClick={handleRecalcAllBast}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-slate-100"
              title="Hitung ulang jumlah harga, total, dan terbilang"
            >
              <Calculator className="w-3.5 h-3.5" /> Hitung Ulang
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-slate-200 disabled:opacity-50"
              title="Kembalikan teks ke data default"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={() => saveDetail(false)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 rounded-md text-white disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-600 rounded-md text-white disabled:opacity-60"
          >
            <FileDown className="w-3.5 h-3.5" /> {downloadingPdf ? 'PDF...' : 'Download PDF'}
          </button>

          <button
            type="button"
            onClick={handleDownloadDocx}
            disabled={downloadingDocx || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-600 rounded-md text-white disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" /> {downloadingDocx ? 'Word...' : 'Download Word'}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {(notice || error) && (
        <div
          className={`px-4 py-1.5 text-xs flex items-center justify-between gap-2 shrink-0 ${
            error ? 'bg-red-600 text-white' : 'bg-emerald-700 text-white'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            {!error && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
            {error || notice}
          </span>
          <button
            type="button"
            onClick={() => {
              setNotice('');
              setError('');
            }}
            className="text-white/80 hover:text-white text-[11px] font-semibold"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Main Scrollable Canvas */}
      <div className="flex-1 overflow-y-auto py-6 px-3 md:px-6 bg-slate-700/90">
        {loading || !detail ? (
          <div className="max-w-[813px] mx-auto bg-white rounded shadow-xl p-12 text-center text-sm text-slate-600">
            {error ? error : `Memuat preview ${docLabel}...`}
          </div>
        ) : detail.doc_kind === 'SURAT_TUGAS' ? (
          /* ===================== SURAT TUGAS / SPPD ===================== */
          <div className="max-w-[813px] min-h-[1247px] mx-auto bg-white text-black shadow-2xl px-[56px] py-[44px] font-['Times_New_Roman',Times,serif] text-[12.5px] leading-[1.42]">
            {!readOnly && (
              <div className="mb-3 -mt-5 text-[10px] font-sans text-slate-400 flex items-center justify-between">
                <span>FORMAT RESMI: SURAT TUGAS / SPPD (F4 · 215 × 330 mm)</span>
                <span>
                  {profilMeta?.kop_surat_path ? 'Kop Surat: Gambar Lembaga' : 'Kop Surat: Teks Default (ubah di Profil)'}
                </span>
              </div>
            )}

            <KopLembagaPreview
              kop={detail.kop}
              profil={profilMeta}
              disabled={readOnly}
              onChange={updateKop}
            />

            {/* Title & Nomor */}
            <div className="text-center mt-2 mb-5">
              <InlineInput
                value={detail.judul}
                disabled={readOnly}
                onChange={(v) => updateSpd({ judul: v })}
                className="text-center font-bold text-[15px] underline tracking-[0.04em]"
              />
              <div className="flex items-center justify-center gap-1 mt-0.5 text-[12px]">
                <span>Nomor :</span>
                <div className="w-[260px]">
                  <InlineInput
                    value={detail.nomor}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ nomor: v })}
                    className="text-center text-[12px]"
                  />
                </div>
              </div>
            </div>

            {/* Dasar */}
            <div className="grid grid-cols-[72px_12px_1fr] items-start gap-y-1.5 mb-5">
              <span className="font-bold">Dasar</span>
              <span>:</span>
              <div className="space-y-1.5">
                <div className="grid grid-cols-[18px_1fr] items-start">
                  <span>1.</span>
                  <AutoTextarea
                    value={detail.dasar_1}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ dasar_1: v })}
                    className="text-justify leading-[1.4]"
                  />
                </div>
                <div className="grid grid-cols-[18px_1fr] items-start">
                  <span>2.</span>
                  <AutoTextarea
                    value={detail.dasar_2}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ dasar_2: v })}
                    className="text-justify leading-[1.4]"
                  />
                </div>
              </div>
            </div>

            {/* MEMERINTAHKAN */}
            <div className="text-center font-bold text-[13px] tracking-[0.04em] my-4">
              MEMERINTAHKAN :
            </div>

            {/* Kepada Table */}
            <div className="font-bold mb-1.5">Kepada :</div>
            <table className="w-full border-collapse border border-black text-[11.5px] mb-1.5">
              <thead>
                <tr className="bg-slate-100 text-center font-bold">
                  <th className="border border-black py-1.5 px-1.5 w-[36px]">No</th>
                  <th className="border border-black py-1.5 px-2 w-[28%]">Nama Lengkap</th>
                  <th className="border border-black py-1.5 px-2 w-[24%]">NIP / NIK</th>
                  <th className="border border-black py-1.5 px-2 w-[18%]">Pangkat / Gol.</th>
                  <th className="border border-black py-1.5 px-2">Jabatan</th>
                </tr>
              </thead>
              <tbody>
                {detail.kepada_rows.map((r, idx) => (
                  <tr key={idx} className="group">
                    <td className="border border-black text-center align-middle py-1.5 px-1">
                      {idx + 1}
                    </td>
                    <td className="border border-black align-middle py-1 px-1.5">
                      <AutoTextarea
                        value={r.nama}
                        disabled={readOnly}
                        placeholder="Nama lengkap"
                        onChange={(v) => {
                          const next = [...detail.kepada_rows];
                          next[idx] = { ...next[idx], nama: v };
                          updateSpd({ kepada_rows: next });
                        }}
                        className="text-[11.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-1 px-1.5">
                      <InlineInput
                        value={r.nip_nik}
                        disabled={readOnly}
                        placeholder="-"
                        onChange={(v) => {
                          const next = [...detail.kepada_rows];
                          next[idx] = { ...next[idx], nip_nik: v };
                          updateSpd({ kepada_rows: next });
                        }}
                        className="text-center text-[11px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-1 px-1.5">
                      <InlineInput
                        value={r.pangkat_gol}
                        disabled={readOnly}
                        placeholder="-"
                        onChange={(v) => {
                          const next = [...detail.kepada_rows];
                          next[idx] = { ...next[idx], pangkat_gol: v };
                          updateSpd({ kepada_rows: next });
                        }}
                        className="text-center text-[11px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-1 px-1.5 relative">
                      <div className="flex items-center gap-1">
                        <AutoTextarea
                          value={r.jabatan}
                          disabled={readOnly}
                          placeholder="Jabatan"
                          onChange={(v) => {
                            const next = [...detail.kepada_rows];
                            next[idx] = { ...next[idx], jabatan: v };
                            updateSpd({ kepada_rows: next });
                          }}
                          className="text-[11.5px]"
                        />
                        {!readOnly && detail.kepada_rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => updateSpd({ kepada_rows: detail.kepada_rows.filter((_, i) => i !== idx) })}
                            className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-700 p-0.5 shrink-0 font-sans"
                            title="Hapus baris pegawai"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!readOnly && (
              <div className="mb-5 font-sans">
                <button
                  type="button"
                  onClick={() =>
                    updateSpd({
                      kepada_rows: [
                        ...detail.kepada_rows,
                        { nama: '', nip_nik: '-', pangkat_gol: '-', jabatan: '' },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100"
                >
                  <Plus className="w-3 h-3" /> Tambah Baris Pegawai
                </button>
              </div>
            )}

            {/* Untuk / Hari / Waktu / Tempat */}
            <div className="space-y-2 mt-5 mb-5">
              <div className="grid grid-cols-[105px_12px_1fr] items-start">
                <span className="font-bold">Untuk</span>
                <span>:</span>
                <AutoTextarea
                  value={detail.untuk}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ untuk: v })}
                  className="text-justify leading-[1.45]"
                />
              </div>
              <div className="grid grid-cols-[105px_12px_1fr] items-center">
                <span>Hari / Tanggal</span>
                <span>:</span>
                <InlineInput
                  value={detail.hari_tanggal}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ hari_tanggal: v })}
                />
              </div>
              <div className="grid grid-cols-[105px_12px_1fr] items-center">
                <span>Waktu</span>
                <span>:</span>
                <InlineInput
                  value={detail.waktu}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ waktu: v })}
                />
              </div>
              <div className="grid grid-cols-[105px_12px_1fr] items-start">
                <span>Tempat</span>
                <span>:</span>
                <AutoTextarea
                  value={detail.tempat}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ tempat: v })}
                />
              </div>
            </div>

            {/* Penutup */}
            <AutoTextarea
              value={detail.penutup}
              disabled={readOnly}
              onChange={(v) => updateSpd({ penutup: v })}
              className="text-justify leading-[1.45] mb-10"
            />

            {/* Signature Block (Right) */}
            <div className="flex justify-end mt-10">
              <div className="w-[265px] space-y-0.5 text-[12px]">
                <div className="grid grid-cols-[88px_10px_1fr] items-center">
                  <span>Ditetapkan di</span>
                  <span>:</span>
                  <InlineInput
                    value={detail.ttd_tempat}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ ttd_tempat: v })}
                  />
                </div>
                <div className="grid grid-cols-[88px_10px_1fr] items-center">
                  <span>Pada tanggal</span>
                  <span>:</span>
                  <InlineInput
                    value={detail.ttd_tanggal}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ ttd_tanggal: v })}
                  />
                </div>
                <div className="border-t border-dashed border-black my-1.5" />
                <InlineInput
                  value={detail.ttd_jabatan}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ ttd_jabatan: v })}
                  className="font-bold"
                />
                <div className="h-[58px]" />
                <InlineInput
                  value={detail.ttd_nama}
                  disabled={readOnly}
                  onChange={(v) => updateSpd({ ttd_nama: v })}
                  className="font-bold underline"
                />
                <div className="flex items-center gap-1">
                  <span>NIP.</span>
                  <InlineInput
                    value={detail.ttd_nip}
                    disabled={readOnly}
                    onChange={(v) => updateSpd({ ttd_nip: v })}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* ===================== BERITA ACARA SERAH TERIMA (BAST) ===================== */
          <div className="max-w-[813px] min-h-[1247px] mx-auto bg-white text-black shadow-2xl px-[48px] py-[38px] font-['Times_New_Roman',Times,serif] text-[11px] leading-[1.35]">
            {!readOnly && (
              <div className="mb-2.5 -mt-4 text-[10px] font-sans text-slate-400 flex items-center justify-between">
                <span>FORMAT RESMI: BERITA ACARA SERAH TERIMA / BAST (F4 · 215 × 330 mm)</span>
                <span>
                  {profilMeta?.kop_surat_path ? 'Kop Surat: Gambar Lembaga' : 'Kop Surat: Teks Default (ubah di Profil)'}
                </span>
              </div>
            )}

            <KopLembagaPreview
              kop={detail.kop}
              profil={profilMeta}
              disabled={readOnly}
              onChange={updateKop}
            />

            {/* Title, Subtitle & Nomor */}
            <div className="text-center mb-3">
              <InlineInput
                value={detail.judul}
                disabled={readOnly}
                onChange={(v) => updateBast({ judul: v })}
                className="text-center font-bold text-[13.5px] underline tracking-[0.02em]"
              />
              <InlineInput
                value={detail.subjudul}
                disabled={readOnly}
                onChange={(v) => updateBast({ subjudul: v })}
                className="text-center font-bold text-[11.5px] mt-0.5"
              />
              <div className="flex items-center justify-center gap-1 mt-0.5 text-[11px]">
                <span>Nomor :</span>
                <div className="w-[240px]">
                  <InlineInput
                    value={detail.nomor}
                    disabled={readOnly}
                    onChange={(v) => updateBast({ nomor: v })}
                    className="text-center text-[11px]"
                  />
                </div>
              </div>
            </div>

            {/* Opening Paragraph */}
            <AutoTextarea
              value={detail.kalimat_pembuka}
              disabled={readOnly}
              onChange={(v) => updateBast({ kalimat_pembuka: v })}
              className="text-justify leading-[1.38] mb-2.5"
            />

            {/* I. PIHAK PERTAMA */}
            <div className="font-bold text-[11px] mb-1">I. PIHAK PERTAMA (Penyedia / Toko / Rekanan):</div>
            <div className="pl-2 space-y-0.5 mb-1">
              {[
                { label: 'Nama', key: 'pihak1_nama' as const },
                { label: 'Jabatan', key: 'pihak1_jabatan' as const },
                { label: 'Nama Perusahaan / Toko', key: 'pihak1_perusahaan' as const },
                { label: 'Alamat', key: 'pihak1_alamat' as const },
                { label: 'No. Telepon / HP', key: 'pihak1_telepon' as const },
              ].map((row) => (
                <div key={row.key} className="grid grid-cols-[155px_10px_1fr] items-center">
                  <span>{row.label}</span>
                  <span>:</span>
                  <InlineInput
                    value={detail[row.key]}
                    disabled={readOnly}
                    onChange={(v) => updateBast({ [row.key]: v })}
                    className="text-[11px]"
                  />
                </div>
              ))}
            </div>
            <p className="pl-2 mb-2.5 text-[10.8px]">
              Selanjutnya disebut sebagai <strong>PIHAK PERTAMA</strong> (yang menyerahkan barang/jasa).
            </p>

            {/* II. PIHAK KEDUA */}
            <div className="font-bold text-[11px] mb-1">II. PIHAK KEDUA (Satuan Pendidikan / Penerima):</div>
            <div className="pl-2 space-y-0.5 mb-1">
              {[
                { label: 'Nama', key: 'pihak2_nama' as const },
                { label: 'NIP', key: 'pihak2_nip' as const },
                { label: 'Jabatan', key: 'pihak2_jabatan' as const },
                { label: 'Nama Satuan Pendidikan', key: 'pihak2_instansi' as const },
                { label: 'Alamat', key: 'pihak2_alamat' as const },
              ].map((row) => (
                <div key={row.key} className="grid grid-cols-[155px_10px_1fr] items-center">
                  <span>{row.label}</span>
                  <span>:</span>
                  <InlineInput
                    value={detail[row.key]}
                    disabled={readOnly}
                    onChange={(v) => updateBast({ [row.key]: v })}
                    className="text-[11px]"
                  />
                </div>
              ))}
            </div>
            <p className="pl-2 mb-2.5 text-[10.8px]">
              Selanjutnya disebut sebagai <strong>PIHAK KEDUA</strong> (yang menerima barang/jasa).
            </p>

            {/* SPK / Nota Reference Paragraph */}
            <div className="text-justify leading-[1.45] mb-3 text-[10.8px]">
              Berdasarkan Nota Pesanan / Surat Pesanan / SPK Nomor:{' '}
              <InlineSpanInput
                value={detail.spk_nomor}
                disabled={readOnly}
                placeholder="................"
                onChange={(v) => updateBast({ spk_nomor: v })}
              />{' '}
              tanggal{' '}
              <InlineSpanInput
                value={detail.spk_tanggal}
                disabled={readOnly}
                placeholder="................"
                onChange={(v) => updateBast({ spk_tanggal: v })}
              />{' '}
              dan Nota Pembelian / Faktur / Kwitansi Nomor:{' '}
              <InlineSpanInput
                value={detail.nota_nomor}
                disabled={readOnly}
                placeholder="................"
                onChange={(v) => updateBast({ nota_nomor: v })}
              />{' '}
              tanggal{' '}
              <InlineSpanInput
                value={detail.nota_tanggal}
                disabled={readOnly}
                placeholder="................"
                onChange={(v) => updateBast({ nota_tanggal: v })}
              />{' '}
              yang dibiayai dari{' '}
              <InlineSpanInput
                value={detail.sumber_dana_label}
                disabled={readOnly}
                placeholder="Dana BOSP / BOS"
                onChange={(v) => updateBast({ sumber_dana_label: v })}
              />{' '}
              Tahun Anggaran{' '}
              <InlineSpanInput
                value={detail.tahun_anggaran}
                disabled={readOnly}
                placeholder="2026"
                minWidthClass="min-w-[42px]"
                onChange={(v) => updateBast({ tahun_anggaran: v })}
              />
              , dengan ini PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA, dan PIHAK KEDUA menerima dari PIHAK PERTAMA barang/jasa dengan rincian sebagai berikut:
            </div>

            {/* 8-Column Items Table */}
            <table className="w-full border-collapse border border-black text-[9.5px] mb-1.5">
              <thead>
                <tr className="bg-slate-100 text-center font-bold">
                  <th className="border border-black py-1.5 px-1 w-[26px]">No</th>
                  <th className="border border-black py-1.5 px-1.5 w-[24%]">Nama / Jenis Barang atau Jasa</th>
                  <th className="border border-black py-1.5 px-1 w-[15%]">Spesifikasi / Merk</th>
                  <th className="border border-black py-1.5 px-1 w-[36px]">Vol</th>
                  <th className="border border-black py-1.5 px-1 w-[46px]">Satuan</th>
                  <th className="border border-black py-1.5 px-1 w-[74px]">Harga Satuan (Rp)</th>
                  <th className="border border-black py-1.5 px-1 w-[76px]">Jumlah Harga (Rp)</th>
                  <th className="border border-black py-1.5 px-1 w-[68px]">Kondisi</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((it, idx) => (
                  <tr key={idx} className="group">
                    <td className="border border-black text-center align-middle py-1 px-0.5">{idx + 1}</td>
                    <td className="border border-black align-middle py-0.5 px-1">
                      <AutoTextarea
                        value={it.nama_barang}
                        disabled={readOnly}
                        placeholder="Nama barang/jasa"
                        onChange={(v) => handleBastItemChange(idx, 'nama_barang', v)}
                        className="text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-1">
                      <AutoTextarea
                        value={it.spesifikasi}
                        disabled={readOnly}
                        placeholder="-"
                        onChange={(v) => handleBastItemChange(idx, 'spesifikasi', v)}
                        className="text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-0.5">
                      <InlineInput
                        value={it.vol}
                        disabled={readOnly}
                        onChange={(v) => handleBastItemChange(idx, 'vol', v)}
                        className="text-center text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-0.5">
                      <InlineInput
                        value={it.satuan}
                        disabled={readOnly}
                        onChange={(v) => handleBastItemChange(idx, 'satuan', v)}
                        className="text-center text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-1">
                      <InlineInput
                        value={it.harga_satuan}
                        disabled={readOnly}
                        onChange={(v) => handleBastItemChange(idx, 'harga_satuan', v)}
                        className="text-right text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-1">
                      <InlineInput
                        value={it.jumlah_harga}
                        disabled={readOnly}
                        onChange={(v) => handleBastItemChange(idx, 'jumlah_harga', v)}
                        className="text-right text-[9.5px]"
                      />
                    </td>
                    <td className="border border-black align-middle py-0.5 px-1">
                      <div className="flex items-center gap-0.5">
                        <InlineInput
                          value={it.kondisi}
                          disabled={readOnly}
                          onChange={(v) => handleBastItemChange(idx, 'kondisi', v)}
                          className="text-center text-[9px]"
                        />
                        {!readOnly && detail.items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = detail.items.filter((_, i) => i !== idx);
                              const recomputed = recomputeBastTotals(next);
                              updateBast(recomputed);
                            }}
                            className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-700 shrink-0 font-sans"
                            title="Hapus baris"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {/* JUMLAH TOTAL */}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={6} className="border border-black text-right py-1.5 px-2 text-[9.8px]">
                    JUMLAH TOTAL (Rp)
                  </td>
                  <td className="border border-black text-right py-1 px-1">
                    <InlineInput
                      value={detail.total_jumlah}
                      disabled={readOnly}
                      onChange={(v) => updateBast({ total_jumlah: v })}
                      className="text-right font-bold text-[9.8px]"
                    />
                  </td>
                  <td className="border border-black" />
                </tr>
              </tbody>
            </table>

            {!readOnly && (
              <div className="mb-2.5 flex items-center gap-2 font-sans">
                <button
                  type="button"
                  onClick={() =>
                    updateBast({
                      items: [
                        ...detail.items,
                        {
                          nama_barang: '',
                          spesifikasi: '-',
                          vol: '1',
                          satuan: 'paket',
                          harga_satuan: '0',
                          jumlah_harga: '0',
                          kondisi: 'Baik / Lengkap',
                        },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[10.5px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100"
                >
                  <Plus className="w-3 h-3" /> Tambah Baris Barang / Jasa
                </button>
              </div>
            )}

            {/* Terbilang */}
            <div className="flex items-start gap-1.5 mb-2.5 text-[10.8px]">
              <span className="font-bold italic shrink-0">Terbilang :</span>
              <InlineInput
                value={detail.terbilang}
                disabled={readOnly}
                onChange={(v) => updateBast({ terbilang: v })}
                className="italic text-[10.8px] flex-1"
              />
              <span className="italic shrink-0">rupiah</span>
            </div>

            {/* Closing Paragraph */}
            <AutoTextarea
              value={detail.penutup}
              disabled={readOnly}
              onChange={(v) => updateBast({ penutup: v })}
              className="text-justify leading-[1.4] mb-6 text-[10.8px]"
            />

            {/* 2-Column Signature Block */}
            <div className="grid grid-cols-2 gap-8 mt-5 text-center text-[10.8px]">
              <div>
                <div className="h-[16px]" />
                <div className="font-bold">PIHAK PERTAMA</div>
                <div>Yang Menyerahkan,</div>
                <InlineInput
                  value={detail.ttd_pihak1_label_toko}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_pihak1_label_toko: v })}
                  className="text-center text-[10.8px]"
                />
                <div className="h-[52px]" />
                <InlineInput
                  value={detail.ttd_pihak1_nama}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_pihak1_nama: v })}
                  className="text-center font-bold underline text-[10.8px]"
                />
                <InlineInput
                  value={detail.ttd_pihak1_jabatan}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_pihak1_jabatan: v })}
                  className="text-center text-[10.5px]"
                />
              </div>

              <div>
                <InlineInput
                  value={detail.ttd_tempat_tanggal}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_tempat_tanggal: v })}
                  className="text-center text-[10.8px]"
                />
                <div className="font-bold">PIHAK KEDUA</div>
                <div>Yang Menerima,</div>
                <InlineInput
                  value={detail.ttd_pihak2_label_jabatan}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_pihak2_label_jabatan: v })}
                  className="text-center text-[10.8px]"
                />
                <div className="h-[52px]" />
                <InlineInput
                  value={detail.ttd_pihak2_nama}
                  disabled={readOnly}
                  onChange={(v) => updateBast({ ttd_pihak2_nama: v })}
                  className="text-center font-bold underline text-[10.8px]"
                />
                <div className="flex items-center justify-center gap-1 text-[10.5px]">
                  <span>NIP.</span>
                  <div className="w-[140px]">
                    <InlineInput
                      value={detail.ttd_pihak2_nip}
                      disabled={readOnly}
                      onChange={(v) => updateBast({ ttd_pihak2_nip: v })}
                      className="text-left text-[10.5px]"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
