import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import {
  apiFetch,
  downloadAuthFile,
  withJenjang,
} from '../lib/api';
import { formatRupiah } from '../lib/format';
import { formatKategoriNama } from '../lib/unitTerms';
import type { JenjangInfo, MenuKey } from '../types';

type ArkasDocType = 'RKAS' | 'BKU' | 'PAJAK';
type ArkasImportSyncMode = 'UPSERT_SAFE' | 'INSERT_ONLY' | 'RECONCILE_ONLY';
type ArkasRowAction = 'BARU' | 'PERBARUI' | 'DUPLIKAT' | 'DILEWATI';

interface ArkasParsedRow {
  rowKey: string;
  rowIndex: number;
  selected: boolean;
  action: ArkasRowAction;
  matchedId: number | null;
  status: 'VALID' | 'WARNING' | 'ERROR';
  messages: string[];
  kode_kegiatan_snp?: string;
  nama_kegiatan?: string;
  kode_rekening?: string;
  nama_rekening?: string;
  uraian?: string;
  volume?: number;
  satuan?: string;
  harga_satuan?: number;
  total_anggaran?: number;
  kategori_id?: number | null;
  kode_kategori?: string;
  nama_kategori?: string;
  is_honor?: boolean;
  triwulan_1?: number;
  triwulan_2?: number;
  triwulan_3?: number;
  triwulan_4?: number;
  tanggal?: string;
  nomor_bukti?: string;
  sub_jenis?: string;
  penerimaan?: number;
  pengeluaran?: number;
  saldo?: number;
  metode_pembayaran?: 'TUNAI' | 'TRANSFER';
  jenis_pajak?: string;
  ntpn?: string;
}

interface PreviewResponse {
  ok: boolean;
  sourceFormat: 'EXCEL' | 'PDF';
  fileName: string;
  fileSize: number;
  detectedDocType: ArkasDocType;
  selectedDocType: ArkasDocType;
  sheetOrPageCount: number;
  activeSheetName?: string;
  availableSheets?: string[];
  headerRowIndex?: number;
  headers: Array<{ index: number; label: string }>;
  columnMapping: Record<string, number | null | undefined>;
  metadata: {
    namaSekolah?: string;
    npsn?: string;
    tahunAnggaran?: number;
    periodeLabel?: string;
    sumberDana?: string;
    nomorPengesahan?: string;
    isScannedPdf?: boolean;
  };
  summary: {
    totalRows: number;
    baruCount: number;
    perbaruiCount: number;
    duplikatCount: number;
    dilewatiCount: number;
    warningCount: number;
    errorCount: number;
    totalNominal: number;
    paguSaatIni: number;
    selisihPagu: number;
    honorTotal: number;
    honorPct: number;
    isHonorValid: boolean;
    existingRkasCount: number;
    existingTrxCount: number;
    onlyTahap2: boolean;
    totalPenerimaan?: number;
    totalPengeluaran?: number;
  };
  warnings: string[];
  rows: ArkasParsedRow[];
  categories: Array<{ id: number; kode_kategori: string; nama_kategori: string }>;
}

interface CommitResponse {
  ok: boolean;
  docType: ArkasDocType;
  syncMode: ArkasImportSyncMode;
  backupFile: string;
  backupLogId: number | null;
  inserted: number;
  updated: number;
  skipped: number;
  mutasiInserted: number;
  pajakUpdated: number;
  paguUpdated: boolean;
  warnings: string[];
  message: string;
}

interface HistoryRow {
  id: number;
  aktivitas: string;
  tabel_terkait: string;
  waktu: string;
  keterangan: string;
  operator?: string;
}

interface Props {
  activeJenjang?: JenjangInfo;
  activeTahun: number;
  onSynced: () => void;
  onOpenKertasKerja: () => void;
  onNavigate?: (menu: MenuKey) => void;
  onQuickPrintAll?: () => void;
}

const DOC_TYPE_LABELS: Record<ArkasDocType, string> = {
  RKAS: 'Kertas Kerja / RKAS',
  BKU: 'Buku Kas Umum (BKU)',
  PAJAK: 'Buku Pembantu Pajak',
};

const MAPPING_FIELDS_BY_TYPE: Record<ArkasDocType, Array<{ key: string; label: string }>> = {
  RKAS: [
    { key: 'kode_kegiatan_snp', label: 'Kode Kegiatan SNP' },
    { key: 'nama_kegiatan', label: 'Nama Kegiatan' },
    { key: 'kode_rekening', label: 'Kode Rekening' },
    { key: 'uraian', label: 'Uraian Belanja' },
    { key: 'volume', label: 'Volume' },
    { key: 'satuan', label: 'Satuan' },
    { key: 'harga_satuan', label: 'Harga Satuan' },
    { key: 'total_anggaran', label: 'Total Anggaran' },
    { key: 'triwulan_1', label: 'Triwulan 1' },
    { key: 'triwulan_2', label: 'Triwulan 2' },
    { key: 'triwulan_3', label: 'Triwulan 3' },
    { key: 'triwulan_4', label: 'Triwulan 4' },
  ],
  BKU: [
    { key: 'tanggal', label: 'Tanggal' },
    { key: 'nomor_bukti', label: 'No. Bukti' },
    { key: 'kode_kegiatan_snp', label: 'Kode Kegiatan' },
    { key: 'kode_rekening', label: 'Kode Rekening' },
    { key: 'uraian', label: 'Uraian Transaksi' },
    { key: 'penerimaan', label: 'Penerimaan / Debet' },
    { key: 'pengeluaran', label: 'Pengeluaran / Kredit' },
    { key: 'saldo', label: 'Saldo' },
  ],
  PAJAK: [
    { key: 'tanggal', label: 'Tanggal' },
    { key: 'nomor_bukti', label: 'No. Bukti' },
    { key: 'jenis_pajak', label: 'Jenis Pajak' },
    { key: 'uraian', label: 'Uraian' },
    { key: 'penerimaan', label: 'Pungut / Terima' },
    { key: 'pengeluaran', label: 'Setor' },
    { key: 'ntpn', label: 'NTPN / Billing' },
  ],
};

function actionBadgeClass(action: ArkasRowAction): string {
  switch (action) {
    case 'BARU':
      return 'bg-emerald-50 text-emerald-900 border-emerald-200';
    case 'PERBARUI':
      return 'bg-blue-50 text-blue-900 border-blue-200';
    case 'DUPLIKAT':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export default function ArkasImportPanel({
  activeJenjang,
  activeTahun,
  onSynced,
  onOpenKertasKerja,
  onNavigate,
  onQuickPrintAll,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docTypeChoice, setDocTypeChoice] = useState<'AUTO' | ArkasDocType>('AUTO');
  const [sheetChoice, setSheetChoice] = useState<string>('');
  const [customMapping, setCustomMapping] = useState<Record<string, number | null | undefined>>({});
  const [showMapping, setShowMapping] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [rows, setRows] = useState<ArkasParsedRow[]>([]);
  const [syncMode, setSyncMode] = useState<ArkasImportSyncMode>('UPSERT_SAFE');
  const [updatePaguIfDifferent, setUpdatePaguIfDifferent] = useState(false);
  const [markStep7Done, setMarkStep7Done] = useState(true);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<CommitResponse | null>(null);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<HistoryRow[]>([]);

  const isPkbm = activeJenjang?.kode === 'PKBM';

  const loadHistory = async () => {
    try {
      const res = await apiFetch<{ history: HistoryRow[] }>('/api/arkas/import/history');
      setHistory(res.history || []);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    loadHistory();
  }, [activeJenjang?.id, activeTahun]);

  const runPreview = async (
    file: File,
    opts?: { docType?: 'AUTO' | ArkasDocType; sheetName?: string; mapping?: Record<string, number | null | undefined> }
  ) => {
    setError('');
    setCommitResult(null);
    setLoadingPreview(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('docType', opts?.docType ?? docTypeChoice);
      if (opts?.sheetName) fd.append('sheetName', opts.sheetName);
      if (opts?.mapping && Object.keys(opts.mapping).length > 0) {
        fd.append('columnMapping', JSON.stringify(opts.mapping));
      }
      const data = await apiFetch<PreviewResponse>(withJenjang('/api/arkas/import/preview'), {
        method: 'POST',
        body: fd,
      });
      setPreview(data);
      setRows(data.rows || []);
      setCustomMapping(data.columnMapping || {});
      if (data.activeSheetName) setSheetChoice(data.activeSheetName);
      if (data.sourceFormat === 'EXCEL' && data.rows.length === 0) {
        setShowMapping(true);
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal menganalisis file ARKAS.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFilePicked = (file: File | null | undefined) => {
    if (!file) return;
    const low = file.name.toLowerCase();
    if (!low.endsWith('.xlsx') && !low.endsWith('.pdf')) {
      setError('Format file harus Excel (.xlsx) atau PDF (.pdf) hasil unduhan aplikasi ARKAS 4.');
      return;
    }
    setSelectedFile(file);
    setSheetChoice('');
    setCustomMapping({});
    runPreview(file, { docType: docTypeChoice });
  };

  const toggleSelectAll = (checked: boolean) => {
    setRows((prev) =>
      prev.map((r) => (r.status === 'ERROR' || r.action === 'DILEWATI' ? r : { ...r, selected: checked }))
    );
  };

  const toggleRow = (rowKey: string) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, selected: !r.selected } : r)));
  };

  const updateRowCategory = (rowKey: string, kategoriId: number) => {
    const cat = preview?.categories.find((c) => c.id === kategoriId);
    if (!cat) return;
    setRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey
          ? {
              ...r,
              kategori_id: cat.id,
              kode_kategori: cat.kode_kategori,
              nama_kategori: cat.nama_kategori,
              is_honor: cat.kode_kategori === '5.1.10' ? true : r.is_honor,
            }
          : r
      )
    );
  };

  const handleCommit = async () => {
    if (!preview) return;
    setError('');
    setCommitting(true);
    try {
      const res = await apiFetch<CommitResponse>('/api/arkas/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          docType: preview.selectedDocType,
          syncMode,
          fileName: preview.fileName,
          updatePaguIfDifferent,
          markStep7Done,
          rows,
        }),
      });
      setCommitResult(res);
      await loadHistory();
      if (syncMode !== 'RECONCILE_ONLY') {
        onSynced();
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal menyinkronkan data impor ARKAS.');
    } finally {
      setCommitting(false);
    }
  };

  const selectedCount = rows.filter((r) => r.selected && r.status !== 'ERROR').length;
  const selectedNominal = rows
    .filter((r) => r.selected && r.status !== 'ERROR')
    .reduce((acc, r) => acc + Number(preview?.selectedDocType === 'RKAS' ? r.total_anggaran || 0 : r.pengeluaran || r.penerimaan || 0), 0);

  return (
    <div className="space-y-5">
      {/* Intro & Safety Card */}
      <div className="bg-white border border-emerald-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-800 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">
                Impor Data ARKAS 4 Terbaru (Desember {activeTahun}) — Excel (.xlsx) &amp; PDF (.pdf)
              </h2>
              {isPkbm && (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-900 text-white">
                  BOP Kesetaraan PKBM
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Unggah file <strong>PDF asli</strong> hasil cetak/<em>Simpan sebagai PDF</em> dari aplikasi ARKAS 4 atau file <strong>Excel (.xlsx)</strong> (hasil konversi PDF-to-Excel maupun template resmi). Data diproses secara lokal, dipratinjau terlebih dahulu, lalu disinkronkan ke <strong>Kertas Kerja RKAS, Alokasi Anggaran, BKU, Pajak, dan SPJ Lengkap</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['RKAS', 'BKU', 'PAJAK'] as ArkasDocType[]).map((tp) => (
              <button
                key={tp}
                type="button"
                onClick={() =>
                  downloadAuthFile(
                    withJenjang(`/api/arkas/import/template?type=${tp}`),
                    `Template_Impor_ARKAS_${tp}_${activeJenjang?.kode || 'PKBM'}_${activeTahun}.xlsx`
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-50 hover:bg-emerald-50 border border-slate-300 hover:border-emerald-700 text-slate-700 hover:text-emerald-900 text-[11px] font-semibold rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                Template {tp}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2 text-[11px] text-emerald-900">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-800" />
          <span>
            <strong>Jaminan Data Lama Aman:</strong> Setiap kali sinkronisasi dijalankan, aplikasi otomatis membuat <strong>backup database SQLite</strong> ke folder backup, mempertahankan seluruh transaksi &amp; lampiran SPJ yang sudah terverifikasi, serta melewati baris duplikat secara otomatis.
          </span>
        </div>
      </div>

      {/* Step 1: Upload Zone */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-slate-800">Langkah 1 — Pilih Jenis Dokumen &amp; File Unduhan ARKAS 4</div>
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
            {[
              { val: 'AUTO' as const, label: 'Deteksi Otomatis' },
              { val: 'RKAS' as const, label: 'Kertas Kerja / RKAS' },
              { val: 'BKU' as const, label: 'BKU Penatausahaan' },
              { val: 'PAJAK' as const, label: 'Buku Pajak' },
            ].map((opt) => (
              <button
                key={opt.val}
                type="button"
                onClick={() => {
                  setDocTypeChoice(opt.val);
                  if (selectedFile) runPreview(selectedFile, { docType: opt.val, sheetName: sheetChoice || undefined });
                }}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                  docTypeChoice === opt.val ? 'bg-emerald-900 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFilePicked(e.dataTransfer.files?.[0]);
          }}
          className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
            dragging ? 'border-emerald-700 bg-emerald-50/70' : 'border-slate-300 bg-slate-50/60 hover:border-emerald-600'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.pdf"
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0])}
          />
          <div className="flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-900 flex items-center justify-center">
              {loadingPreview ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
            </div>
            <div className="text-xs font-semibold text-slate-800">
              {selectedFile
                ? `File terpilih: ${selectedFile.name} (${Math.max(1, Math.round(selectedFile.size / 1024))} KB)`
                : 'Tarik & lepas file Excel (.xlsx) atau PDF (.pdf) ARKAS 4 di sini'}
            </div>
            <p className="text-[11px] text-slate-500">
              Mendukung PDF resmi ARKAS 4 (non-scan) dan Excel hasil konversi maupun template resmi (maks. 15 MB).
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loadingPreview}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
              >
                <Upload className="w-3.5 h-3.5" />
                {selectedFile ? 'Ganti File ARKAS' : 'Pilih File (.xlsx / .pdf)'}
              </button>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => runPreview(selectedFile, { docType: docTypeChoice, sheetName: sheetChoice || undefined, mapping: customMapping })}
                  disabled={loadingPreview}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
                  Analisis Ulang
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Commit Result Card */}
      {commitResult && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-lg p-5 space-y-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-800 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-bold text-emerald-950">{commitResult.message}</div>
              <div className="text-xs text-emerald-900/90 flex flex-wrap gap-x-4 gap-y-1">
                <span>Baru: <strong>{commitResult.inserted}</strong></span>
                <span>Diperbarui: <strong>{commitResult.updated}</strong></span>
                <span>Mutasi Kas: <strong>{commitResult.mutasiInserted}</strong></span>
                <span>Pajak Disinkron: <strong>{commitResult.pajakUpdated}</strong></span>
                <span>Dilewati: <strong>{commitResult.skipped}</strong></span>
                {commitResult.backupFile && (
                  <span>Backup Otomatis: <strong className="font-mono">{commitResult.backupFile}</strong></span>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenKertasKerja}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-md hover:bg-emerald-800"
            >
              Lihat Kertas Kerja RKAS <ArrowRight className="w-3.5 h-3.5" />
            </button>
            {onNavigate && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('alokasi')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold rounded-md hover:bg-emerald-100/60"
                >
                  Alokasi Anggaran
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('bku')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold rounded-md hover:bg-emerald-100/60"
                >
                  Buku Kas Umum (BKU)
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('perpajakan')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold rounded-md hover:bg-emerald-100/60"
                >
                  Pajak
                </button>
              </>
            )}
            {onQuickPrintAll && (
              <button
                type="button"
                onClick={onQuickPrintAll}
                className="px-3 py-1.5 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-md hover:bg-slate-50"
              >
                Cetak SPJ Lengkap + Lampiran
              </button>
            )}
          </div>
        </div>
      )}

      {/* Step 2: Preview & Column Mapping */}
      {preview && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {preview.sourceFormat === 'PDF' ? (
                  <FileText className="w-4 h-4 text-rose-700" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4 text-emerald-800" />
                )}
                <span className="text-sm font-bold text-slate-900">
                  Langkah 2 — Pratinjau {DOC_TYPE_LABELS[preview.selectedDocType]}
                </span>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-200 text-slate-800">
                  {preview.sourceFormat} · {preview.sheetOrPageCount} {preview.sourceFormat === 'PDF' ? 'halaman' : 'sheet'}
                </span>
                {preview.metadata.npsn && (
                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-emerald-100 text-emerald-900">
                    NPSN {preview.metadata.npsn}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                Data lama saat ini: <strong>{preview.summary.existingRkasCount} pos RKAS</strong>, <strong>{preview.summary.existingTrxCount} transaksi</strong>, Pagu <strong>{formatRupiah(preview.summary.paguSaatIni)}</strong>
                {preview.metadata.periodeLabel ? ` · Periode file: ${preview.metadata.periodeLabel}` : ''}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {preview.sourceFormat === 'EXCEL' && preview.availableSheets && preview.availableSheets.length > 1 && (
                <select
                  value={sheetChoice}
                  onChange={(e) => {
                    const nextSheet = e.target.value;
                    setSheetChoice(nextSheet);
                    setCustomMapping({});
                    if (selectedFile) runPreview(selectedFile, { docType: docTypeChoice, sheetName: nextSheet });
                  }}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-800"
                >
                  {preview.availableSheets.map((sh) => (
                    <option key={sh} value={sh}>
                      Sheet: {sh}
                    </option>
                  ))}
                </select>
              )}
              {preview.sourceFormat === 'EXCEL' && preview.headers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMapping((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {showMapping ? 'Tutup Pemetaan Kolom' : 'Pemetaan Kolom Manual'}
                </button>
              )}
            </div>
          </div>

          {preview.warnings.length > 0 && (
            <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 space-y-1">
              {preview.warnings.map((w, idx) => (
                <div key={idx} className="text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Collapsible Manual Column Mapping for Excel */}
          {showMapping && preview.sourceFormat === 'EXCEL' && preview.headers.length > 0 && (
            <div className="px-5 py-4 bg-slate-50/70 border-b border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800">
                  Pemetaan Kolom Excel (Baris Header #{preview.headerRowIndex})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedFile) {
                      runPreview(selectedFile, {
                        docType: preview.selectedDocType,
                        sheetName: sheetChoice || undefined,
                        mapping: customMapping,
                      });
                    }
                  }}
                  className="px-3 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-md"
                >
                  Terapkan Pemetaan &amp; Baca Ulang
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {MAPPING_FIELDS_BY_TYPE[preview.selectedDocType].map((fld) => (
                  <label key={fld.key} className="space-y-1 block">
                    <span className="text-[11px] font-medium text-slate-600 block">{fld.label}</span>
                    <select
                      value={customMapping[fld.key] ?? ''}
                      onChange={(e) =>
                        setCustomMapping((prev) => ({
                          ...prev,
                          [fld.key]: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      className="w-full text-xs border border-slate-300 rounded-md px-2 py-1.5 bg-white"
                    >
                      <option value="">— Tidak Ada —</option>
                      {preview.headers.map((h) => (
                        <option key={h.index} value={h.index}>
                          {h.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 p-4 border-b border-slate-200 bg-white">
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase font-semibold">Total Baris</div>
              <div className="text-base font-bold font-mono text-slate-900">{preview.summary.totalRows}</div>
            </div>
            <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] text-emerald-700 uppercase font-semibold">Baru</div>
              <div className="text-base font-bold font-mono text-emerald-900">{preview.summary.baruCount}</div>
            </div>
            <div className="p-2.5 rounded-md bg-blue-50 border border-blue-200">
              <div className="text-[10px] text-blue-700 uppercase font-semibold">Perbarui</div>
              <div className="text-base font-bold font-mono text-blue-900">{preview.summary.perbaruiCount}</div>
            </div>
            <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200">
              <div className="text-[10px] text-amber-700 uppercase font-semibold">Duplikat / Lewat</div>
              <div className="text-base font-bold font-mono text-amber-900">
                {preview.summary.duplikatCount + preview.summary.dilewatiCount}
              </div>
            </div>
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-[10px] text-slate-500 uppercase font-semibold">Nominal Dipilih</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatRupiah(selectedNominal)}
              </div>
            </div>
            <div className={`p-2.5 rounded-md border ${preview.selectedDocType === 'RKAS' ? (preview.summary.isHonorValid ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200') : 'bg-slate-50 border-slate-200'}`}>
              <div className="text-[10px] text-slate-600 uppercase font-semibold">
                {preview.selectedDocType === 'RKAS' ? 'Porsi Honor (≤40%)' : 'Dipilih Sinkron'}
              </div>
              <div className={`text-sm font-bold font-mono mt-0.5 ${preview.selectedDocType === 'RKAS' && !preview.summary.isHonorValid ? 'text-red-700' : 'text-slate-900'}`}>
                {preview.selectedDocType === 'RKAS' ? `${preview.summary.honorPct.toFixed(1)}%` : `${selectedCount} baris`}
              </div>
            </div>
          </div>

          {/* Preview Table */}
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 w-9 text-center">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua baris valid"
                      checked={rows.length > 0 && rows.filter((r) => r.status !== 'ERROR' && r.action !== 'DILEWATI').every((r) => r.selected)}
                      onChange={(e) => toggleSelectAll(e.target.checked)}
                    />
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                  {preview.selectedDocType === 'RKAS' ? (
                    <>
                      <th className="py-2.5 px-3 whitespace-nowrap">SNP / Rekening</th>
                      <th className="py-2.5 px-3 min-w-[220px]">Kegiatan &amp; Uraian Belanja</th>
                      <th className="py-2.5 px-3 min-w-[170px]">Kategori SPJ</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Vol × Harga</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Anggaran</th>
                    </>
                  ) : (
                    <>
                      <th className="py-2.5 px-3 whitespace-nowrap">Tanggal / Bukti</th>
                      <th className="py-2.5 px-3 min-w-[240px]">Uraian</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">{preview.selectedDocType === 'PAJAK' ? 'Jenis Pajak / NTPN' : 'Kategori SPJ'}</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">{preview.selectedDocType === 'PAJAK' ? 'Pungut' : 'Penerimaan'}</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">{preview.selectedDocType === 'PAJAK' ? 'Setor' : 'Pengeluaran'}</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      Tidak ada baris yang dapat ditampilkan. Periksa jenis dokumen, sheet Excel, atau pemetaan kolom di atas.
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.rowKey} className={r.selected ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/60 text-slate-500'}>
                      <td className="py-2 px-3 text-center align-top">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          disabled={r.status === 'ERROR'}
                          onChange={() => toggleRow(r.rowKey)}
                        />
                      </td>
                      <td className="py-2 px-3 align-top whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded border ${actionBadgeClass(r.action)}`}>
                          {r.action}
                        </span>
                        {r.is_honor && (
                          <span className="ml-1 inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded bg-purple-50 text-purple-800 border border-purple-200">
                            Honor
                          </span>
                        )}
                      </td>

                      {preview.selectedDocType === 'RKAS' ? (
                        <>
                          <td className="py-2 px-3 align-top font-mono text-[11px] whitespace-nowrap">
                            <div className="font-bold text-slate-800">{r.kode_kegiatan_snp}</div>
                            <div className="text-slate-500">{r.kode_rekening}</div>
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="font-semibold text-slate-900">{r.uraian}</div>
                            <div className="text-[11px] text-slate-500">{r.nama_kegiatan}</div>
                            {r.messages.length > 0 && (
                              <div className={`text-[11px] mt-0.5 ${r.status === 'ERROR' ? 'text-red-700' : 'text-amber-700'}`}>
                                {r.messages.join(' ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top">
                            <select
                              value={r.kategori_id ?? ''}
                              onChange={(e) => updateRowCategory(r.rowKey, Number(e.target.value))}
                              className="w-full text-[11px] border border-slate-300 rounded px-2 py-1 bg-white text-slate-800"
                            >
                              {preview.categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.kode_kategori} — {formatKategoriNama(c.kode_kategori, c.nama_kategori, activeJenjang?.kode)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap text-[11px]">
                            {r.volume} {r.satuan} × {formatRupiah(Number(r.harga_satuan || 0))}
                          </td>
                          <td className="py-2 px-3 align-top text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                            {formatRupiah(Number(r.total_anggaran || 0))}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2 px-3 align-top whitespace-nowrap font-mono text-[11px]">
                            <div className="font-semibold text-slate-900">{r.tanggal || '-'}</div>
                            <div className="text-slate-500">{r.nomor_bukti || '-'}</div>
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="font-medium text-slate-900">{r.uraian}</div>
                            {r.messages.length > 0 && (
                              <div className={`text-[11px] mt-0.5 ${r.status === 'ERROR' ? 'text-red-700' : 'text-amber-700'}`}>
                                {r.messages.join(' ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top">
                            {preview.selectedDocType === 'PAJAK' ? (
                              <div className="text-[11px]">
                                <div className="font-bold text-slate-800">{r.jenis_pajak}</div>
                                <div className="font-mono text-slate-500">{r.ntpn || 'Belum ada NTPN'}</div>
                              </div>
                            ) : (
                              <select
                                value={r.kategori_id ?? ''}
                                onChange={(e) => updateRowCategory(r.rowKey, Number(e.target.value))}
                                className="w-full text-[11px] border border-slate-300 rounded px-2 py-1 bg-white text-slate-800"
                              >
                                {preview.categories.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.kode_kategori} — {formatKategoriNama(c.kode_kategori, c.nama_kategori, activeJenjang?.kode)}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                            {Number(r.penerimaan || 0) > 0 ? formatRupiah(Number(r.penerimaan || 0)) : '-'}
                          </td>
                          <td className="py-2 px-3 align-top text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                            {Number(r.pengeluaran || 0) > 0 ? formatRupiah(Number(r.pengeluaran || 0)) : '-'}
                          </td>
                        </>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Step 3: Safe Sync Controls & Commit Bar */}
          <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1 block">
                <span className="text-[11px] font-bold text-slate-700 block">Mode Sinkronisasi Data</span>
                <select
                  value={syncMode}
                  onChange={(e) => setSyncMode(e.target.value as ArkasImportSyncMode)}
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white font-medium text-slate-800"
                >
                  <option value="UPSERT_SAFE">Gabung / Update Aman (Rekomendasi — Relasi Tetap Utuh)</option>
                  <option value="INSERT_ONLY">Hanya Tambah Data Baru (Data Lama Tidak Disentuh)</option>
                  <option value="RECONCILE_ONLY">Rekonsiliasi Saja (Bandingkan Tanpa Ubah Data)</option>
                </select>
              </label>

              <div className="flex flex-col justify-center gap-1.5 text-xs text-slate-700">
                {preview.selectedDocType === 'RKAS' && (
                  <>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={updatePaguIfDifferent}
                        onChange={(e) => setUpdatePaguIfDifferent(e.target.checked)}
                      />
                      <span>Perbarui Pagu BOSP jika total RKAS berbeda</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markStep7Done}
                        onChange={(e) => setMarkStep7Done(e.target.checked)}
                      />
                      <span>Tandai Langkah 7 ARKAS sebagai Selesai</span>
                    </label>
                  </>
                )}
                {preview.selectedDocType !== 'RKAS' && (
                  <div className="text-[11px] text-slate-600">
                    {preview.selectedDocType === 'BKU'
                      ? 'Saldo BKU, Kas Tunai, dan Bank akan dihitung ulang otomatis setelah impor.'
                      : 'Hanya memperbarui status SUDAH_SETOR & NTPN pada data pajak yang cocok.'}
                  </div>
                )}
              </div>

              <div className="flex items-end justify-end">
                <button
                  type="button"
                  disabled={committing || (syncMode !== 'RECONCILE_ONLY' && selectedCount === 0)}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-xs"
                >
                  {committing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  {syncMode === 'RECONCILE_ONLY'
                    ? 'Jalankan Rekonsiliasi (Baca Saja)'
                    : `Backup Otomatis & Sinkronkan (${selectedCount} Baris)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <History className="w-4 h-4 text-slate-600" />
            Riwayat Impor &amp; Sinkronisasi ARKAS ({activeJenjang?.nama_singkat || 'Lembaga'})
          </div>
          <button
            type="button"
            onClick={loadHistory}
            className="text-[11px] text-slate-600 hover:text-emerald-900 font-semibold"
          >
            Muat Ulang
          </button>
        </div>
        {history.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 text-center">
            Belum ada riwayat impor ARKAS pada lembaga ini.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 max-h-60 overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className="px-5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="space-y-0.5 max-w-3xl">
                  <div className="font-semibold text-slate-800">{h.aktivitas.replace(/_/g, ' ')}</div>
                  <div className="text-[11px] text-slate-600">{h.keterangan}</div>
                </div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap font-mono">
                  {h.waktu} {h.operator ? `· ${h.operator}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
