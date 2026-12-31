import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Eye,
  Printer,
  Upload,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Edit3,
  X,
  Lock,
  FileSpreadsheet,
  Download,
  Users,
  Copy,
  FileText,
  FileCheck2,
} from 'lucide-react';
import { RowActionMenu, type RowActionItem } from './RowActionMenu';
import { apiFetch, downloadAuthFile, getApiTahun, uploadFile, withJenjang } from '../lib/api';
import { formatRupiah, formatTanggalID, terbilangRupiah } from '../lib/format';
import type { ReportTahap } from '../lib/reportStage';
import { getEffectiveDefaultDate, isDateInTahap1, TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type {
  AlokasiAnggaran,
  HonorPenerimaEntry,
  JenjangInfo,
  KategoriBelanja,
  KonfigurasiPajak,
  PengeluaranPrefillDraft,
  RekananRow,
  TransaksiItem,
  TransaksiRow,
  UstadzRow,
} from '../types';
import { formatKategoriNama, getUnitTerms } from '../lib/unitTerms';
import SppdBastEditorModal from './SppdBastEditorModal';

interface PengeluaranExcelPreviewRow {
  rowNumbers: number[];
  nomor_transaksi: string;
  auto_number: boolean;
  tanggal: string;
  kode_kategori: string;
  nama_kategori: string;
  kode_alokasi: string;
  nama_kegiatan: string;
  uraian: string;
  nama_penerima: string;
  metode_pembayaran: 'TUNAI' | 'TRANSFER';
  jenis_pajak: string;
  tarif_pajak: number;
  subtotal: number;
  pajak: number;
  total_dibayar: number;
  melebihi_alokasi: boolean;
  items: Array<{ nama_barang: string; volume: number; satuan: string; harga_satuan: number }>;
  status: 'VALID' | 'WARNING' | 'ERROR';
  messages: string[];
}

interface PengeluaranExcelImportResponse {
  ok: boolean;
  mode: 'preview' | 'commit';
  totalRows: number;
  totalTransactions: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  imported: number;
  totalNominal: number;
  onlyTahap2: boolean;
  rows: PengeluaranExcelPreviewRow[];
  errors: string[];
}

const BULAN_LIST = [
  { value: 1, label: 'Januari' },
  { value: 2, label: 'Februari' },
  { value: 3, label: 'Maret' },
  { value: 4, label: 'April' },
  { value: 5, label: 'Mei' },
  { value: 6, label: 'Juni' },
  { value: 7, label: 'Juli' },
  { value: 8, label: 'Agustus' },
  { value: 9, label: 'September' },
  { value: 10, label: 'Oktober' },
  { value: 11, label: 'November' },
  { value: 12, label: 'Desember' },
];

interface HonorDraftEntry {
  ustadz_id: number;
  nama: string;
  jabatan: string;
  no_rekening: string;
  nama_bank: string;
  selected: boolean;
  bulan_jumlah: number;
  tarif_bulanan: number;
  nominal: number;
  keterangan: string;
}

interface SpjReadinessResult {
  ready: boolean;
  hasKwitansi: boolean;
  hasNota: boolean;
  hasBukti: boolean;
  taxRequired: boolean;
  taxSettled: boolean;
  approvalOk: boolean;
  missing: string[];
}

function getSpjReadiness(r: TransaksiRow, jenis: 'PENERIMAAN' | 'PENGELUARAN'): SpjReadinessResult {
  const hasKwitansi = Boolean(r.kwitansi_id);
  const hasNota = jenis === 'PENGELUARAN' ? Boolean(r.nota_id) : true;
  const hasBukti = r.status_bukti === 'LENGKAP';
  const taxRequired = Number(r.pajak || 0) > 0 || Number(r.pajak_count || 0) > 0;
  const taxSettled = taxRequired ? Number(r.pajak_belum_setor || 0) === 0 : true;
  const approvalOk = r.melebihi_alokasi
    ? r.status_persetujuan === 'DISETUJUI'
    : r.status_persetujuan !== 'DITOLAK';

  const missing: string[] = [];
  if (!hasKwitansi) missing.push('Kwitansi');
  if (!hasNota && jenis === 'PENGELUARAN') missing.push('Nota');
  if (!hasBukti) missing.push('Bukti Upload');
  if (taxRequired && !taxSettled) missing.push('Setor Pajak');
  if (!approvalOk) missing.push(r.melebihi_alokasi ? 'Acc Kepala' : 'Persetujuan');

  return {
    ready: missing.length === 0,
    hasKwitansi,
    hasNota,
    hasBukti,
    taxRequired,
    taxSettled,
    approvalOk,
    missing,
  };
}

interface Props {
  jenis: 'PENERIMAAN' | 'PENGELUARAN';
  activeJenjang?: JenjangInfo;
  onChanged: () => void;
  initialPrefill?: PengeluaranPrefillDraft | null;
  onClearPrefill?: () => void;
}

export default function TransaksiView({ jenis, activeJenjang, onChanged, initialPrefill, onClearPrefill }: Props) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2, allowedMin, allowedMax } = useTahapStatus();
  const [tahapFilter, setTahapFilter] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [rows, setRows] = useState<TransaksiRow[]>([]);
  const [kategori, setKategori] = useState<KategoriBelanja[]>([]);
  const [alokasi, setAlokasi] = useState<AlokasiAnggaran[]>([]);
  const [taxConfigs, setTaxConfigs] = useState<KonfigurasiPajak[]>([]);
  const [rekananList, setRekananList] = useState<RekananRow[]>([]);
  const [ustadzList, setUstadzList] = useState<UstadzRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [editTaxLocked, setEditTaxLocked] = useState(false);
  const [detailModal, setDetailModal] = useState<any>(null);
  const [search, setSearch] = useState('');

  const [form, setForm] = useState({
    nomor_transaksi: '',
    tanggal: `${tahun}-03-01`,
    kategori_id: '',
    alokasi_id: '',
    nama_kegiatan: '',
    uraian: '',
    nama_penerima: '',
    alamat_penerima: '',
    metode_pembayaran: 'TUNAI' as 'TUNAI' | 'TRANSFER',
    jenis_pajak: 'NON_PAJAK',
    tarif_pajak: 0,
    buat_kwitansi_otomatis: true,
    buat_nota_otomatis: jenis === 'PENGELUARAN',
    konfirmasi_melebihi_alokasi: false,
  });

  const [items, setItems] = useState<TransaksiItem[]>([
    { nama_barang: '', volume: 1, satuan: 'Unit', harga_satuan: 0, diskon: 0, pajak: 0 },
  ]);
  const [honorPenerima, setHonorPenerima] = useState<HonorPenerimaEntry[]>([]);
  const [showHonorRecipients, setShowHonorRecipients] = useState(false);
  const [uploadJenisDok, setUploadJenisDok] = useState('NOTA_ASLI');
  const [uploadedDocs, setUploadedDocs] = useState<Array<{ jenis_dokumen: string; nama_file: string; lokasi_file: string }>>([]);
  const [error, setError] = useState('');
  const [overrunPrompt, setOverrunPrompt] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  // Excel Import states (PENGELUARAN)
  const [showImportForm, setShowImportForm] = useState(false);
  const [excelFile, setExcelFile] = useState<{ name: string; size: number; base64: string } | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importOpts, setImportOpts] = useState({
    buatKwitansi: true,
    buatNota: true,
    allowOverrun: false,
  });
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState('');
  const [importPreview, setImportPreview] = useState<PengeluaranExcelImportResponse | null>(null);

  // SPJ Readiness filter
  const [kelengkapanFilter, setKelengkapanFilter] = useState<'SEMUA' | 'BELUM_LENGKAP'>('SEMUA');

  // Quick BAST / Surat Tugas shortcut modal (PENGELUARAN)
  const [quickDocTarget, setQuickDocTarget] = useState<{ id: number; readOnly: boolean } | null>(null);
  const [quickDocLoadingKey, setQuickDocLoadingKey] = useState<string>('');

  // Collective Honor Payroll states (PENGELUARAN)
  const [showHonorForm, setShowHonorForm] = useState(false);
  const [honorLoading, setHonorLoading] = useState(false);
  const [honorError, setHonorError] = useState('');
  const [honorOverrunPrompt, setHonorOverrunPrompt] = useState<string | null>(null);
  const [honorMeta, setHonorMeta] = useState({
    bulan: onlyTahap2 ? 7 : Math.min(12, Math.max(1, new Date().getMonth() + 1)),
    tanggal: getEffectiveDefaultDate(tahun, onlyTahap2),
    metode_pembayaran: 'TRANSFER' as 'TUNAI' | 'TRANSFER',
    mode: 'KOLEKTIF' as 'KOLEKTIF' | 'INDIVIDU',
    kategori_id: '',
    alokasi_id: '',
    nama_kegiatan: 'Pembayaran Honorarium Bulanan',
    uraian: '',
    jenis_pajak: 'NON_PAJAK',
    tarif_pajak: 0,
    buat_kwitansi_otomatis: true,
    buat_nota_otomatis: true,
  });
  const [honorEntries, setHonorEntries] = useState<HonorDraftEntry[]>([]);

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

  const handleQuickLampiran = async (trx: TransaksiRow, docJenis: 'BERITA_ACARA' | 'SURAT_TUGAS') => {
    const key = `${trx.id}_${docJenis}`;
    setQuickDocLoadingKey(key);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; id: number; created: boolean; nomor_dokumen: string; tanggal: string }>(
        '/api/lampiran-kegiatan/quick-from-transaksi',
        {
          method: 'POST',
          body: JSON.stringify({ transaksi_id: trx.id, jenis: docJenis }),
        }
      );
      const label = docJenis === 'BERITA_ACARA' ? 'BAST' : 'Surat Tugas';
      setNotice(
        res.created
          ? `${label} (${res.nomor_dokumen}) berhasil dibuat otomatis dari ${trx.nomor_transaksi}.`
          : `Membuka ${label} (${res.nomor_dokumen}) yang sudah tertaut dengan ${trx.nomor_transaksi}.`
      );
      setQuickDocTarget({ id: res.id, readOnly: onlyTahap2 && isDateInTahap1(res.tanggal || trx.tanggal, tahun) });
    } catch (ex: any) {
      setError(ex?.message || 'Gagal membuka dokumen cepat dari transaksi.');
    } finally {
      setQuickDocLoadingKey('');
    }
  };

  const loadAll = async (openIfEmpty = false, stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahapFilter;
    try {
      const [txs, kats, aloks, pjk, nextNo, reks, usts] = await Promise.all([
        apiFetch<TransaksiRow[]>(`/api/transaksi?jenis=${jenis}&tahap=${activeStage}`),
        apiFetch<KategoriBelanja[]>('/api/kategori'),
        apiFetch<AlokasiAnggaran[]>('/api/alokasi'),
        apiFetch<{ configs: KonfigurasiPajak[] }>('/api/pajak'),
        apiFetch<{ preview: string }>('/api/transaksi/next-number'),
        apiFetch<RekananRow[]>('/api/rekanan'),
        apiFetch<UstadzRow[]>('/api/ustadz'),
      ]);
      setRows(txs);
      if (openIfEmpty && txs.length === 0) {
        setShowForm(true);
      }
      setKategori(kats.filter((k) => k.aktif));
      setAlokasi(aloks);
      setTaxConfigs((pjk.configs || []).filter((c) => c.aktif));
      setRekananList((reks || []).filter((r) => r.aktif));
      setUstadzList((usts || []).filter((u) => u.aktif));
      setForm((f) => ({
        ...f,
        nomor_transaksi: f.nomor_transaksi || nextNo.preview,
        kategori_id: f.kategori_id || (kats[0] ? String(kats[0].id) : ''),
        tanggal: onlyTahap2 && !editId && isDateInTahap1(f.tanggal, tahun) ? getEffectiveDefaultDate(tahun, true) : f.tanggal,
      }));
    } catch (e: any) {
      setError(e.message || 'Gagal memuat data transaksi.');
      setShowForm(true);
    }
  };

  useEffect(() => {
    setEditId(null);
    setError('');
    setNotice('');
    setKelengkapanFilter('SEMUA');
    if (jenis !== 'PENGELUARAN') {
      setShowImportForm(false);
      setShowHonorForm(false);
    }
    loadAll(!initialPrefill, tahapFilter);
  }, [jenis, tahapFilter]);

  useEffect(() => {
    if (jenis !== 'PENGELUARAN' || !initialPrefill) return;
    setEditId(null);
    setOverrunPrompt(null);
    setError('');
    setShowImportForm(false);
    setShowHonorForm(false);
    setShowForm(true);
    setForm((f) => ({
      ...f,
      kategori_id: initialPrefill.kategori_id ? String(initialPrefill.kategori_id) : f.kategori_id,
      alokasi_id: initialPrefill.alokasi_id ? String(initialPrefill.alokasi_id) : '',
      nama_kegiatan: initialPrefill.nama_kegiatan || '',
      uraian: initialPrefill.uraian || initialPrefill.nama_kegiatan || '',
      tanggal: onlyTahap2 && isDateInTahap1(f.tanggal, tahun) ? getEffectiveDefaultDate(tahun, true) : f.tanggal,
    }));
    setItems([
      {
        nama_barang: initialPrefill.nama_barang || initialPrefill.nama_kegiatan || '',
        volume: 1,
        satuan: 'Paket',
        harga_satuan: Math.max(0, Number(initialPrefill.suggested_harga ?? initialPrefill.sisa_pagu ?? 0)),
        diskon: 0,
        pajak: 0,
      },
    ]);
    setNotice(
      `Form pengeluaran siap direalisasikan dari ${initialPrefill.sumber === 'ARKAS' ? 'ARKAS' : initialPrefill.sumber === 'RKB_NPHD' ? 'RKB NPHD' : 'Pos Alokasi'} (${initialPrefill.kode_anggaran}). Sisa pagu tersedia: ${formatRupiah(initialPrefill.sisa_pagu)}.`
    );
  }, [initialPrefill?.token, jenis]);

  const handleDownloadExcelTemplate = async () => {
    setImportError('');
    try {
      await downloadAuthFile(
        withJenjang('/api/transaksi/pengeluaran/excel-template'),
        `Template_Transaksi_Pengeluaran_${tahun}.xlsx`
      );
    } catch (ex: any) {
      setImportError(ex.message || 'Gagal mengunduh template Excel.');
    }
  };

  const encodeArrayBufferBase64 = (buf: ArrayBuffer): string => {
    const bytes = new Uint8Array(buf);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  const handlePickExcelFile = async (picked: File | null) => {
    setImportPreview(null);
    setImportError('');
    if (!picked) {
      setExcelFile(null);
      return;
    }
    if (!/\.xlsx$/i.test(picked.name || '')) {
      setExcelFile(null);
      setImportError('Format file harus Excel (.xlsx).');
      return;
    }
    if (picked.size > 5 * 1024 * 1024) {
      setExcelFile(null);
      setImportError('Ukuran file Excel maksimal 5 MB.');
      return;
    }
    try {
      const ab = await picked.arrayBuffer();
      const payload = {
        name: picked.name,
        size: picked.size,
        base64: encodeArrayBufferBase64(ab),
      };
      setExcelFile(payload);
      await runExcelImport(payload, 'preview', importOpts);
    } catch {
      setExcelFile(null);
      setImportError(
        'File Excel gagal dibaca oleh browser (mungkin sedang dibuka/diubah di Excel). Simpan file lalu pilih kembali.'
      );
    }
  };

  const runExcelImport = async (
    fileToSend: { name: string; size: number; base64: string } | null,
    mode: 'preview' | 'commit',
    opts = importOpts
  ) => {
    if (!fileToSend) {
      setImportError('Pilih file Excel (.xlsx) terlebih dahulu.');
      return;
    }
    setImportLoading(true);
    setImportError('');
    if (mode === 'commit') setNotice('');
    try {
      const qs = new URLSearchParams({
        mode,
        buatKwitansi: opts.buatKwitansi ? '1' : '0',
        buatNota: opts.buatNota ? '1' : '0',
        allowOverrun: opts.allowOverrun ? '1' : '0',
      });
      const res = await apiFetch<PengeluaranExcelImportResponse>(
        withJenjang(`/api/transaksi/pengeluaran/excel-import?${qs.toString()}`),
        {
          method: 'POST',
          body: JSON.stringify({
            fileName: fileToSend.name,
            fileBase64: fileToSend.base64,
            mode,
            buatKwitansi: opts.buatKwitansi,
            buatNota: opts.buatNota,
            allowOverrun: opts.allowOverrun,
          }),
        }
      );
      if (mode === 'preview') {
        setImportPreview(res);
      } else {
        const hasStage1Rows = (res.rows || []).some((r) => r.tanggal && Number(r.tanggal.slice(5, 7)) <= 6);
        const hasStage2Rows = (res.rows || []).some((r) => r.tanggal && Number(r.tanggal.slice(5, 7)) >= 7);
        let nextStage: ReportTahap = tahapFilter;
        if ((tahapFilter === 'TAHAP_2' && hasStage1Rows && !onlyTahap2) || (tahapFilter === 'TAHAP_1' && hasStage2Rows)) {
          nextStage = 'TAHUNAN';
          setTahapFilter('TAHUNAN');
        }
        setSearch('');
        setNotice(
          `Berhasil mengimpor ${res.imported} transaksi pengeluaran dari Excel (Total ${formatRupiah(
            res.totalNominal
          )}) dan menyinkronkannya ke BKU.`
        );
        setExcelFile(null);
        setImportPreview(null);
        if (excelInputRef.current) excelInputRef.current.value = '';
        setShowImportForm(false);
        await loadAll(false, nextStage);
        onChanged();
      }
    } catch (ex: any) {
      const rawMsg = String(ex?.message || '');
      if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
        setImportError(
          'Gagal terhubung ke server (Failed to fetch). Pastikan server aplikasi masih berjalan, muat ulang halaman jika perlu, lalu coba lagi.'
        );
      } else {
        setImportError(rawMsg || 'Gagal memproses file Excel.');
      }
    } finally {
      setImportLoading(false);
    }
  };

  const resetForm = async () => {
    const nextNo = await apiFetch<{ preview: string }>('/api/transaksi/next-number');
    setEditId(null);
    setEditTaxLocked(false);
    setForm({
      nomor_transaksi: nextNo.preview,
      tanggal: getEffectiveDefaultDate(tahun, onlyTahap2),
      kategori_id: kategori[0] ? String(kategori[0].id) : '',
      alokasi_id: '',
      nama_kegiatan: '',
      uraian: '',
      nama_penerima: '',
      alamat_penerima: '',
      metode_pembayaran: 'TUNAI',
      jenis_pajak: 'NON_PAJAK',
      tarif_pajak: 0,
      buat_kwitansi_otomatis: true,
      buat_nota_otomatis: jenis === 'PENGELUARAN',
      konfirmasi_melebihi_alokasi: false,
    });
    setItems([{ nama_barang: '', volume: 1, satuan: 'Unit', harga_satuan: 0, diskon: 0, pajak: 0 }]);
    setHonorPenerima([]);
    setShowHonorRecipients(false);
    setUploadedDocs([]);
    setOverrunPrompt(null);
    setError('');
  };

  const subtotalSum = items.reduce(
    (s, it) => s + Math.max(0, Number(it.volume || 0) * Number(it.harga_satuan || 0) - Number(it.diskon || 0)),
    0
  );
  const pajakNominal = form.jenis_pajak !== 'NON_PAJAK' ? Math.round((subtotalSum * Number(form.tarif_pajak || 0)) / 100) : 0;
  const totalPembayaran = subtotalSum + pajakNominal;

  const handleUploadProof = async (file?: File, jenisDok = 'NOTA_ASLI') => {
    if (!file) return;
    try {
      const folder = `bukti_transaksi/${(form.nomor_transaksi || 'umum').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const res = await uploadFile(file, folder);
      setUploadedDocs((prev) => [...prev, { jenis_dokumen: jenisDok, nama_file: res.nama_file, lokasi_file: res.lokasi_file }]);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSubmit = async (e: React.FormEvent, forceOverrun = false) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const cleanItems = items.filter((it) => it.nama_barang.trim() !== '');
      if (cleanItems.length === 0) {
        setError('Masukkan minimal 1 rincian barang/uraian transaksi.');
        return;
      }

      const cleanHonor = honorPenerima
        .filter((h) => String(h.nama || '').trim() !== '' && (Number(h.nominal || 0) > 0 || Number(h.diterima || 0) > 0))
        .map((h) => ({
          ustadz_id: h.ustadz_id || null,
          nama: String(h.nama).trim(),
          jabatan: String(h.jabatan || terms.pendidikLengkap).trim(),
          bulan_jumlah: Math.max(1, Number(h.bulan_jumlah || 1)),
          nominal: Math.max(0, Math.round(Number(h.nominal || 0))),
          pajak: Math.max(0, Math.round(Number(h.pajak || 0))),
          diterima: Math.max(0, Math.round(Number(h.diterima ?? h.nominal ?? 0))),
          keterangan: String(h.keterangan || '').trim(),
        }));

      const payload = {
        ...form,
        jenis_transaksi: jenis,
        kategori_id: form.kategori_id ? Number(form.kategori_id) : null,
        alokasi_id: form.alokasi_id ? Number(form.alokasi_id) : null,
        items: cleanItems,
        jumlah: subtotalSum,
        pajak: pajakNominal,
        honor_penerima: cleanHonor,
        dokumen_awal: uploadedDocs,
        konfirmasi_melebihi_alokasi: forceOverrun || form.konfirmasi_melebihi_alokasi,
      };

      if (editId) {
        await apiFetch(`/api/transaksi/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setNotice('Perubahan transaksi berhasil disimpan.');
      } else {
        await apiFetch('/api/transaksi', { method: 'POST', body: JSON.stringify(payload) });
        setNotice(`Transaksi ${jenis.toLowerCase()} berhasil disimpan dan disinkronkan ke BKU.`);
      }

      setShowForm(false);
      onClearPrefill?.();
      await resetForm();
      await loadAll();
      onChanged();
    } catch (ex: any) {
      if (ex?.data?.overrun) {
        setOverrunPrompt(ex.message);
      } else {
        setError(ex.message);
      }
    }
  };

  const handleEdit = async (id: number) => {
    const det = await apiFetch(`/api/transaksi/${id}`);
    const t = det.trx;
    const pajakArr = Array.isArray(det.pajak) ? det.pajak : [];
    const firstTax = pajakArr[0] || null;
    const settledTax = pajakArr.some((p: any) => p.status_pembayaran === 'SUDAH_SETOR');
    let parsedHonor: HonorPenerimaEntry[] = [];
    try {
      const raw = JSON.parse(t.honor_penerima_json || '[]');
      if (Array.isArray(raw)) parsedHonor = raw;
    } catch {
      parsedHonor = [];
    }
    setEditId(id);
    setEditTaxLocked(settledTax);
    setForm({
      nomor_transaksi: t.nomor_transaksi,
      tanggal: t.tanggal,
      kategori_id: t.kategori_id ? String(t.kategori_id) : '',
      alokasi_id: t.alokasi_id ? String(t.alokasi_id) : '',
      nama_kegiatan: t.nama_kegiatan || '',
      uraian: t.uraian,
      nama_penerima: t.nama_penerima,
      alamat_penerima: t.alamat_penerima || '',
      metode_pembayaran: t.metode_pembayaran,
      jenis_pajak: firstTax?.jenis_pajak || 'NON_PAJAK',
      tarif_pajak: firstTax ? Number(firstTax.tarif || 0) : 0,
      buat_kwitansi_otomatis: false,
      buat_nota_otomatis: false,
      konfirmasi_melebihi_alokasi: Boolean(t.melebihi_alokasi),
    });
    setItems(
      det.items && det.items.length
        ? det.items
        : [{ nama_barang: t.uraian, volume: 1, satuan: 'Paket', harga_satuan: t.jumlah, diskon: 0, pajak: t.pajak }]
    );
    setHonorPenerima(parsedHonor);
    setShowHonorRecipients(parsedHonor.length > 0);
    setShowHonorForm(false);
    setShowImportForm(false);
    setShowForm(true);
  };

  const handleDuplicate = async (id: number) => {
    setError('');
    setNotice('');
    try {
      const [det, nextNo] = await Promise.all([
        apiFetch<any>(`/api/transaksi/${id}`),
        apiFetch<{ preview: string }>('/api/transaksi/next-number'),
      ]);
      const t = det.trx;
      const firstTax = Array.isArray(det.pajak) && det.pajak.length > 0 ? det.pajak[0] : null;
      setEditId(null);
      setForm({
        nomor_transaksi: nextNo.preview,
        tanggal: getEffectiveDefaultDate(tahun, onlyTahap2),
        kategori_id: t.kategori_id ? String(t.kategori_id) : '',
        alokasi_id: t.alokasi_id ? String(t.alokasi_id) : '',
        nama_kegiatan: t.nama_kegiatan || '',
        uraian: t.uraian || '',
        nama_penerima: t.nama_penerima || '',
        alamat_penerima: t.alamat_penerima || '',
        metode_pembayaran: t.metode_pembayaran || 'TUNAI',
        jenis_pajak: firstTax?.jenis_pajak || 'NON_PAJAK',
        tarif_pajak: firstTax ? Number(firstTax.tarif || 0) : 0,
        buat_kwitansi_otomatis: true,
        buat_nota_otomatis: jenis === 'PENGELUARAN',
        konfirmasi_melebihi_alokasi: false,
      });
      setItems(
        det.items && det.items.length
          ? det.items.map((it: any) => ({
              nama_barang: it.nama_barang || t.uraian || '',
              volume: Number(it.volume || 1),
              satuan: it.satuan || 'Unit',
              harga_satuan: Number(it.harga_satuan || 0),
              diskon: Number(it.diskon || 0),
              pajak: Number(it.pajak || 0),
            }))
          : [{ nama_barang: t.uraian, volume: 1, satuan: 'Paket', harga_satuan: Number(t.jumlah || 0), diskon: 0, pajak: 0 }]
      );
      setUploadedDocs([]);
      setOverrunPrompt(null);
      setShowImportForm(false);
      setShowHonorForm(false);
      setShowForm(true);
      setNotice(`Salinan dari transaksi ${t.nomor_transaksi} siap disesuaikan tanggal atau nominalnya lalu disimpan.`);
    } catch (ex: any) {
      setError(ex.message || 'Gagal menyalin transaksi.');
    }
  };

  const openHonorKolektifPanel = () => {
    const nextOpen = !showHonorForm;
    setShowHonorForm(nextOpen);
    if (!nextOpen) return;

    setShowForm(false);
    setShowImportForm(false);
    setHonorError('');
    setHonorOverrunPrompt(null);

    const honorKat =
      kategori.find((k) => k.kode_kategori === '5.1.10') ||
      kategori.find((k) => /honor|ustadz|guru/i.test(k.nama_kategori)) ||
      kategori[0];
    const defaultBulan = onlyTahap2 ? 7 : Math.min(12, Math.max(1, new Date().getMonth() + 1));

    setHonorMeta((prev) => ({
      ...prev,
      bulan: onlyTahap2 && prev.bulan < 7 ? 7 : prev.bulan || defaultBulan,
      tanggal: getEffectiveDefaultDate(tahun, onlyTahap2),
      kategori_id: prev.kategori_id || (honorKat ? String(honorKat.id) : ''),
      buat_kwitansi_otomatis: true,
      buat_nota_otomatis: true,
    }));

    setHonorEntries(
      ustadzList.map((u) => {
        const base = Math.max(0, Math.round(Number(u.honor_bulanan || 0)));
        return {
          ustadz_id: u.id,
          nama: u.nama,
          jabatan: u.jabatan || terms.pendidikLengkap,
          no_rekening: u.no_rekening || '',
          nama_bank: u.nama_bank || '',
          selected: base > 0,
          bulan_jumlah: 1,
          tarif_bulanan: base,
          nominal: base,
          keterangan: '',
        };
      })
    );
  };

  const honorSelectedEntries = honorEntries.filter((e) => e.selected && e.nominal > 0);
  const honorSubtotal = honorSelectedEntries.reduce((s, e) => s + Number(e.nominal || 0), 0);
  const honorPajakNominal =
    honorMeta.jenis_pajak !== 'NON_PAJAK' && Number(honorMeta.tarif_pajak || 0) > 0
      ? honorMeta.mode === 'INDIVIDU'
        ? honorSelectedEntries.reduce(
            (s, e) => s + Math.round((Number(e.nominal || 0) * Number(honorMeta.tarif_pajak || 0)) / 100),
            0
          )
        : Math.round((honorSubtotal * Number(honorMeta.tarif_pajak || 0)) / 100)
      : 0;
  const honorTotalDibayar = honorSubtotal + honorPajakNominal;

  const handleSubmitHonorKolektif = async (e: React.FormEvent, forceOverrun = false) => {
    e.preventDefault();
    setHonorError('');
    setNotice('');
    if (honorSelectedEntries.length === 0) {
      setHonorError('Pilih minimal 1 guru/ustadz dengan nominal honor lebih dari Rp0.');
      return;
    }
    setHonorLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        createdCount: number;
        nomorTransaksiList: string[];
        totalDibayar: number;
        penerimaCount: number;
      }>(withJenjang('/api/transaksi/honor-kolektif'), {
        method: 'POST',
        body: JSON.stringify({
          bulan: honorMeta.bulan,
          tanggal: honorMeta.tanggal,
          metode_pembayaran: honorMeta.metode_pembayaran,
          mode: honorMeta.mode,
          kategori_id: honorMeta.kategori_id ? Number(honorMeta.kategori_id) : null,
          alokasi_id: honorMeta.alokasi_id ? Number(honorMeta.alokasi_id) : null,
          nama_kegiatan: honorMeta.nama_kegiatan,
          uraian: honorMeta.uraian,
          jenis_pajak: honorMeta.jenis_pajak,
          tarif_pajak: Number(honorMeta.tarif_pajak || 0),
          buat_kwitansi_otomatis: honorMeta.buat_kwitansi_otomatis,
          buat_nota_otomatis: honorMeta.buat_nota_otomatis,
          konfirmasi_melebihi_alokasi: forceOverrun,
          entries: honorSelectedEntries.map((row) => ({
            ustadz_id: row.ustadz_id,
            bulan_jumlah: row.bulan_jumlah,
            nominal: row.nominal,
            keterangan: row.keterangan,
          })),
        }),
      });
      const bulanLabel = BULAN_LIST.find((b) => b.value === honorMeta.bulan)?.label || String(honorMeta.bulan);
      setNotice(
        `Honor kolektif ${bulanLabel} ${tahun} untuk ${res.penerimaCount} penerima (${res.createdCount} transaksi: ${res.nomorTransaksiList.join(', ')}) senilai ${formatRupiah(res.totalDibayar)} berhasil dicatat ke BKU.`
      );
      setHonorOverrunPrompt(null);
      setShowHonorForm(false);
      await loadAll();
      onChanged();
    } catch (ex: any) {
      if (ex?.data?.overrun) {
        setHonorOverrunPrompt(ex.message);
      } else {
        setHonorError(ex.message || 'Gagal menyimpan pembayaran honor kolektif.');
      }
    } finally {
      setHonorLoading(false);
    }
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const handleCancelTx = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/transaksi/${id}/cancel`, { method: 'POST' });
      setNotice('Transaksi dibatalkan dan buku kas diperbarui.');
      loadAll();
      onChanged();
    } catch (ex: any) {
      setError(ex.message || 'Gagal membatalkan transaksi.');
    }
  };

  const handleDeleteTx = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/transaksi/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setNotice('Transaksi beserta rincian & lampirannya telah dihapus permanen.');
      loadAll();
      onChanged();
    } catch (ex: any) {
      setError(ex.message || 'Gagal menghapus transaksi.');
    }
  };

  const openDetail = async (id: number) => {
    const det = await apiFetch(`/api/transaksi/${id}`);
    setDetailModal(det);
  };

  const handleUploadOnExisting = async (trxId: number, nomorTrx: string, file?: File) => {
    if (!file) return;
    const folder = `bukti_transaksi/${nomorTrx.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const res = await uploadFile(file, folder);
    await apiFetch('/api/dokumen', {
      method: 'POST',
      body: JSON.stringify({
        transaksi_id: trxId,
        jenis_dokumen: 'BUKTI_ASLI',
        nama_file: res.nama_file,
        lokasi_file: res.lokasi_file,
        keterangan: 'Diunggah dari daftar transaksi',
      }),
    });
    loadAll();
    onChanged();
    if (detailModal?.trx?.id === trxId) openDetail(trxId);
  };

  const incompleteCount = rows.filter((r) => r.status !== 'DIBATALKAN' && !getSpjReadiness(r, jenis).ready).length;

  const filtered = rows.filter((r) => {
    const matchesSearch =
      r.nomor_transaksi.toLowerCase().includes(search.toLowerCase()) ||
      r.uraian.toLowerCase().includes(search.toLowerCase()) ||
      r.nama_penerima.toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    if (kelengkapanFilter === 'BELUM_LENGKAP') {
      return r.status !== 'DIBATALKAN' && !getSpjReadiness(r, jenis).ready;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Transaksi {jenis === 'PENERIMAAN' ? 'Penerimaan Dana' : 'Pengeluaran / Belanja BOS'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Input transaksi satu kali untuk memperbarui BKU, Buku Pembantu, Kwitansi, Nota, Pajak, dan Arsip Bukti Transaksi.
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
                className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 ${
                  tahapFilter === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setKelengkapanFilter('SEMUA')}
              className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 ${
                kelengkapanFilter === 'SEMUA' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua Status
            </button>
            <button
              type="button"
              onClick={() => setKelengkapanFilter('BELUM_LENGKAP')}
              className={`px-2.5 py-1 text-xs font-semibold rounded whitespace-nowrap shrink-0 tabular-nums ${
                kelengkapanFilter === 'BELUM_LENGKAP'
                  ? 'bg-white text-amber-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              SPJ Belum Lengkap ({incompleteCount})
            </button>
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor / uraian / toko..."
            className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg w-52"
          />
          {jenis === 'PENGELUARAN' && (
            <>
              <button
                type="button"
                onClick={openHonorKolektifPanel}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 border ${
                  showHonorForm
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-950'
                }`}
              >
                <Users className="w-4 h-4" />
                {showHonorForm ? 'Tutup Honor Kolektif' : 'Bayar Honor Kolektif'}
              </button>
              <button
                type="button"
                onClick={handleDownloadExcelTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4 text-emerald-800" />
                Template Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !showImportForm;
                  setShowImportForm(next);
                  if (next) {
                    setShowForm(false);
                    setShowHonorForm(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 border ${
                  showImportForm
                    ? 'bg-amber-700 border-amber-700 text-white'
                    : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4" />
                {showImportForm ? 'Tutup Import Excel' : 'Import Excel'}
              </button>
            </>
          )}
          <button
            onClick={async () => {
              if (!showForm) {
                await resetForm();
                setShowImportForm(false);
                setShowHonorForm(false);
              }
              setShowForm(!showForm);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {showForm ? 'Tutup Formulir' : 'Tambah Transaksi'}
          </button>
        </div>
      </div>

      <TahapModeBanner
        status={tahapStatus}
        contextLabel={`Transaksi ${jenis === 'PENERIMAAN' ? 'Penerimaan Dana' : 'Pengeluaran / Belanja BOS'}`}
      />

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {jenis === 'PENGELUARAN' && showImportForm && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-800" />
                Form Import Excel Transaksi Pengeluaran (TA {tahun})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Impor banyak transaksi belanja sekaligus dari file Microsoft Excel (.xlsx) dengan validasi otomatis sebelum disimpan ke BKU.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadExcelTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-semibold rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template Excel (.xlsx)
            </button>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 space-y-1.5">
            <div className="font-semibold text-slate-900">Panduan Singkat Pengisian Template:</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                Unduh template di atas; sheet <strong>Referensi &amp; Petunjuk</strong> otomatis memuat Kode Kategori / Pos NPHD, Kode Alokasi Anggaran aktif, dan Kode Pajak lembaga ini.
              </li>
              <li>
                Kolom <strong>No. Transaksi</strong> dapat diisi <code className="px-1 bg-slate-200 rounded">AUTO</code> (atau dikosongkan) untuk penomoran berurutan otomatis. Jika beberapa baris diberi nomor/kode grup yang <em>sama</em>, item-item tersebut akan digabung ke dalam 1 transaksi multi-item.
              </li>
              <li>
                Format kolom <strong>Uraian Transaksi / BKU</strong> otomatis diselaraskan menjadi:{' '}
                <code className="px-1 bg-slate-200 rounded">
                  Pembayaran [Nama Barang/Jasa] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy
                </code>{' '}
                (untuk transaksi multi-item, seluruh nama barang digabung dan dipisahkan tanda koma).
              </li>
              {onlyTahap2 && (
                <li className="text-amber-800 font-semibold">
                  Mode Tahap II aktif: pastikan seluruh tanggal transaksi berada di rentang Tahap II ({tahun}-07-01 s.d. {tahun}-12-31).
                </li>
              )}
            </ul>
          </div>

          {importError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-6 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Pilih File Excel Transaksi (.xlsx)
              </label>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx"
                onChange={(e) => {
                  const picked = e.target.files?.[0] || null;
                  void handlePickExcelFile(picked);
                }}
                className="block w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-900 file:text-white hover:file:bg-emerald-800 border border-slate-300 rounded-lg bg-white p-1.5"
              />
              {excelFile && (
                <div className="text-[11px] text-slate-500">
                  File terpilih: <span className="font-semibold text-slate-800">{excelFile.name}</span> ({Math.max(1, Math.round(excelFile.size / 1024))} KB)
                </div>
              )}
            </div>

            <div className="lg:col-span-6 space-y-2 pt-1">
              <div className="text-xs font-semibold text-slate-700">Opsi Impor Transaksi</div>
              <div className="flex flex-col gap-1.5 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={importOpts.buatKwitansi}
                    onChange={(e) => setImportOpts((o) => ({ ...o, buatKwitansi: e.target.checked }))}
                  />
                  Terbitkan Kwitansi resmi otomatis per transaksi
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={importOpts.buatNota}
                    onChange={(e) => setImportOpts((o) => ({ ...o, buatNota: e.target.checked }))}
                  />
                  Buat salinan Rincian Nota Internal otomatis per transaksi
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={importOpts.allowOverrun}
                    onChange={(e) => {
                      const nextOpts = { ...importOpts, allowOverrun: e.target.checked };
                      setImportOpts(nextOpts);
                      if (excelFile) {
                        runExcelImport(excelFile, 'preview', nextOpts);
                      }
                    }}
                  />
                  Izinkan melebihi sisa alokasi anggaran (ditandai perlu persetujuan Kepala Madrasah)
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!excelFile || importLoading}
              onClick={() => runExcelImport(excelFile, 'preview', importOpts)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
            >
              <Upload className="w-3.5 h-3.5" />
              {importLoading ? 'Memproses...' : 'Periksa & Pratinjau Data'}
            </button>
            <button
              type="button"
              disabled={
                !excelFile ||
                importLoading ||
                !importPreview ||
                importPreview.errorCount > 0 ||
                importPreview.totalTransactions === 0
              }
              onClick={() => runExcelImport(excelFile, 'commit', importOpts)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Impor &amp; Simpan {importPreview ? `(${importPreview.totalTransactions} Transaksi)` : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowImportForm(false);
                setImportError('');
              }}
              className="px-3.5 py-2 border border-slate-300 text-xs font-semibold text-slate-700 rounded-lg hover:bg-slate-50"
            >
              Batal
            </button>
          </div>

          {importPreview && (
            <div className="space-y-3 pt-2 border-t border-slate-200">
              {importPreview.errorCount > 0 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  <div>
                    <span className="font-bold">
                      Data belum dapat disimpan karena ada {importPreview.errorCount} transaksi yang error.
                    </span>{' '}
                    Perbaiki file Excel sesuai kolom <em>Keterangan Validasi</em> di bawah (atau centang opsi{' '}
                    <em>Izinkan melebihi sisa alokasi</em> jika kendala hanya di batas alokasi) lalu unggah ulang.
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Total Transaksi</div>
                  <div className="font-mono font-bold text-slate-900 text-sm">{importPreview.totalTransactions} ({importPreview.totalRows} baris)</div>
                </div>
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <div className="text-emerald-700">Valid</div>
                  <div className="font-mono font-bold text-emerald-900 text-sm">{importPreview.validCount}</div>
                </div>
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                  <div className="text-amber-700">Peringatan</div>
                  <div className="font-mono font-bold text-amber-900 text-sm">{importPreview.warningCount}</div>
                </div>
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg">
                  <div className="text-red-700">Error</div>
                  <div className="font-mono font-bold text-red-900 text-sm">{importPreview.errorCount}</div>
                </div>
                <div className="p-2.5 bg-slate-900 text-white rounded-lg">
                  <div className="text-slate-300">Total Nominal Siap Impor</div>
                  <div className="font-mono font-bold text-sm">{formatRupiah(importPreview.totalNominal)}</div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="text-left p-2.5">Baris</th>
                      <th className="text-left p-2.5">Status</th>
                      <th className="text-left p-2.5">Tanggal</th>
                      <th className="text-left p-2.5">No. Transaksi</th>
                      <th className="text-left p-2.5">Kategori / Alokasi</th>
                      <th className="text-left p-2.5">Uraian &amp; Toko/Penerima</th>
                      <th className="text-left p-2.5">Metode</th>
                      <th className="text-right p-2.5">Total Dibayar</th>
                      <th className="text-left p-2.5">Keterangan Validasi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {importPreview.rows.map((r, idx) => (
                      <tr
                        key={`${r.rowNumbers.join('-')}-${idx}`}
                        className={
                          r.status === 'ERROR'
                            ? 'bg-red-50/70'
                            : r.status === 'WARNING'
                            ? 'bg-amber-50/70'
                            : 'hover:bg-slate-50'
                        }
                      >
                        <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {r.rowNumbers.join(', ')}
                        </td>
                        <td className="p-2.5 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded font-semibold text-[10px] ${
                              r.status === 'ERROR'
                                ? 'bg-red-100 text-red-800'
                                : r.status === 'WARNING'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="p-2.5 font-mono whitespace-nowrap">{r.tanggal || '-'}</td>
                        <td className="p-2.5 font-mono whitespace-nowrap">{r.nomor_transaksi}</td>
                        <td className="p-2.5">
                          <div className="font-semibold text-slate-900">{r.kode_kategori || '-'}</div>
                          {r.kode_alokasi && <div className="text-[11px] text-slate-500">{r.kode_alokasi}</div>}
                        </td>
                        <td className="p-2.5">
                          <div className="font-semibold text-slate-900">{r.uraian || '-'}</div>
                          <div className="text-[11px] text-slate-500">
                            {r.nama_penerima || '-'} · {r.items.length} item
                          </div>
                        </td>
                        <td className="p-2.5 whitespace-nowrap">{r.metode_pembayaran}</td>
                        <td className="p-2.5 text-right font-mono font-semibold whitespace-nowrap">
                          {formatRupiah(r.total_dibayar)}
                          {r.pajak > 0 && (
                            <div className="text-[10px] font-normal text-slate-500">
                              Termasuk pajak {formatRupiah(r.pajak)}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-[11px] text-slate-700">
                          {r.messages.length ? r.messages.join(' ') : 'Siap diimpor'}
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

      {jenis === 'PENGELUARAN' && showHonorForm && (
        <form onSubmit={(e) => handleSubmitHonorKolektif(e, false)} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-800" />
                Pembayaran Honorarium Kolektif Bulanan (TA {tahun})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Bayar honor banyak {terms.pendidik.toLowerCase()} aktif sekaligus dari Data {terms.pendidik}; otomatis mencatat BKU, daftar penerima, kwitansi, nota, dan pajak.
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600">
              Penerima terpilih: <span className="font-bold text-slate-900">{honorSelectedEntries.length}</span> / {honorEntries.length}
            </div>
          </div>

          {honorError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{honorError}</span>
            </div>
          )}

          {honorOverrunPrompt && (
            <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg space-y-3">
              <div className="flex items-start gap-2 text-amber-950 text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{honorOverrunPrompt}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={honorLoading}
                  onClick={(e) => handleSubmitHonorKolektif(e, true)}
                  className="px-3.5 py-1.5 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-md whitespace-nowrap"
                >
                  Ajukan Dengan Persetujuan {terms.kepalaLabel} &amp; Simpan
                </button>
                <button
                  type="button"
                  onClick={() => setHonorOverrunPrompt(null)}
                  className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-900 text-xs font-semibold rounded-md"
                >
                  Batalkan
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Bulan Honorarium</label>
              <select
                value={honorMeta.bulan}
                onChange={(e) => setHonorMeta({ ...honorMeta, bulan: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {BULAN_LIST.map((b) => (
                  <option key={b.value} value={b.value} disabled={onlyTahap2 && b.value <= 6}>
                    {b.label} {tahun} {onlyTahap2 && b.value <= 6 ? '(Tahap I Ditutup)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Pencatatan</label>
              <input
                type="date"
                min={allowedMin}
                max={allowedMax}
                value={honorMeta.tanggal}
                onChange={(e) => setHonorMeta({ ...honorMeta, tanggal: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Metode Pembayaran</label>
              <select
                value={honorMeta.metode_pembayaran}
                onChange={(e) => setHonorMeta({ ...honorMeta, metode_pembayaran: e.target.value as 'TUNAI' | 'TRANSFER' })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="TRANSFER">TRANSFER (Buku Pembantu Bank)</option>
                <option value="TUNAI">TUNAI (Buku Pembantu Kas)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mode Pencatatan</label>
              <select
                value={honorMeta.mode}
                onChange={(e) => setHonorMeta({ ...honorMeta, mode: e.target.value as 'KOLEKTIF' | 'INDIVIDU' })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="KOLEKTIF">1 Transaksi &amp; Kwitansi Kolektif</option>
                <option value="INDIVIDU">Terpisah Per Guru (1 Kwitansi / Orang)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Belanja</label>
              <select
                value={honorMeta.kategori_id}
                onChange={(e) => setHonorMeta({ ...honorMeta, kategori_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Otomatis Pos Honorarium --</option>
                {kategori.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.kode_kategori} - {formatKategoriNama(k.kode_kategori, k.nama_kategori, activeJenjang?.kode)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alokasi Kegiatan ({terms.rencanaAnggaran})</label>
              <select
                value={honorMeta.alokasi_id}
                onChange={(e) => {
                  const sel = alokasi.find((a) => String(a.id) === e.target.value);
                  setHonorMeta({
                    ...honorMeta,
                    alokasi_id: e.target.value,
                    nama_kegiatan: sel ? sel.nama_kegiatan : honorMeta.nama_kegiatan,
                    kategori_id: sel ? String(sel.kategori_id) : honorMeta.kategori_id,
                  });
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Umum / Tanpa Alokasi Khusus --</option>
                {alokasi.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.kode_anggaran} - {a.nama_kegiatan} (Sisa: {formatRupiah(a.jumlah_anggaran - a.realisasi)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Pajak (PPh 21 / Bebas)</label>
              <select
                value={honorMeta.jenis_pajak}
                onChange={(e) => {
                  const sel = taxConfigs.find((c) => c.kode_pajak === e.target.value);
                  setHonorMeta({
                    ...honorMeta,
                    jenis_pajak: e.target.value,
                    tarif_pajak: sel ? sel.tarif_persen : 0,
                  });
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {taxConfigs.map((c) => (
                  <option key={c.id} value={c.kode_pajak}>
                    {c.nama_pajak} ({c.tarif_persen}%)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tarif Pajak (%)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={honorMeta.tarif_pajak}
                onChange={(e) => setHonorMeta({ ...honorMeta, tarif_pajak: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kegiatan</label>
              <input
                type="text"
                value={honorMeta.nama_kegiatan}
                onChange={(e) => setHonorMeta({ ...honorMeta, nama_kegiatan: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan / Uraian Khusus (Opsional)</label>
              <input
                type="text"
                value={honorMeta.uraian}
                onChange={(e) => setHonorMeta({ ...honorMeta, uraian: e.target.value })}
                placeholder={`Otomatis: Pembayaran Honorarium ${terms.pendidikLengkap} Bulan ${
                  BULAN_LIST.find((b) => b.value === honorMeta.bulan)?.label || ''
                } ${tahun}`}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {honorEntries.length === 0 ? (
            <div className="p-6 border border-slate-200 rounded-lg text-center text-xs text-slate-600 bg-slate-50">
              Belum ada data {terms.pendidik.toLowerCase()} aktif pada tahun anggaran {tahun}. Tambahkan {terms.pendidik.toLowerCase()} terlebih dahulu di menu Data {terms.pendidik} atau Input Cepat.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-2.5 text-center w-10">
                      <input
                        type="checkbox"
                        checked={honorEntries.length > 0 && honorEntries.every((r) => r.selected)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setHonorEntries((prev) => prev.map((r) => ({ ...r, selected: checked })));
                        }}
                        title="Pilih Semua"
                      />
                    </th>
                    <th className="p-2.5 text-left font-semibold">Nama {terms.pendidikLengkap} &amp; Rekening</th>
                    <th className="p-2.5 text-right font-semibold w-24">Jml Bulan</th>
                    <th className="p-2.5 text-right font-semibold w-36">Honor / Bulan (Rp)</th>
                    <th className="p-2.5 text-right font-semibold w-36">Total Diterima (Rp)</th>
                    <th className="p-2.5 text-left font-semibold">Keterangan Tambahan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {honorEntries.map((row, idx) => (
                    <tr key={row.ustadz_id} className={row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-65'}>
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setHonorEntries((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, selected: checked } : r))
                            );
                          }}
                        />
                      </td>
                      <td className="p-2">
                        <div className="font-semibold text-slate-900">{row.nama}</div>
                        <div className="text-[11px] text-slate-500">
                          {row.jabatan}
                          {row.no_rekening ? ` · ${row.nama_bank || 'Rek'} ${row.no_rekening}` : ''}
                        </div>
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          disabled={!row.selected}
                          value={row.bulan_jumlah}
                          onChange={(e) => {
                            const qty = Math.max(1, Math.round(Number(e.target.value || 1)));
                            setHonorEntries((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, bulan_jumlah: qty, nominal: qty * r.tarif_bulanan } : r
                              )
                            );
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono tabular-nums"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          disabled={!row.selected}
                          value={row.tarif_bulanan}
                          onChange={(e) => {
                            const tarif = Math.max(0, Math.round(Number(e.target.value || 0)));
                            setHonorEntries((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, tarif_bulanan: tarif, nominal: tarif * r.bulan_jumlah } : r
                              )
                            );
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono tabular-nums"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          disabled={!row.selected}
                          value={row.nominal}
                          onChange={(e) => {
                            const nom = Math.max(0, Math.round(Number(e.target.value || 0)));
                            setHonorEntries((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, nominal: nom } : r))
                            );
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono tabular-nums font-semibold text-slate-900"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          disabled={!row.selected}
                          value={row.keterangan}
                          onChange={(e) => {
                            const ket = e.target.value;
                            setHonorEntries((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, keterangan: ket } : r))
                            );
                          }}
                          placeholder="Opsional (mis. Wali kelas / piket)"
                          className="w-full px-2 py-1 border border-slate-300 rounded"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-1">
            <div className="md:col-span-6 flex flex-wrap gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={honorMeta.buat_kwitansi_otomatis}
                  onChange={(e) => setHonorMeta({ ...honorMeta, buat_kwitansi_otomatis: e.target.checked })}
                />
                Terbitkan Kwitansi Otomatis
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={honorMeta.buat_nota_otomatis}
                  onChange={(e) => setHonorMeta({ ...honorMeta, buat_nota_otomatis: e.target.checked })}
                />
                Buat Salinan Nota / Rincian Daftar Honor
              </label>
            </div>
            <div className="md:col-span-6 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal Honor ({honorSelectedEntries.length} orang)</span>
                <span className="font-mono tabular-nums font-semibold">{formatRupiah(honorSubtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Pajak ({honorMeta.tarif_pajak}%)</span>
                <span className="font-mono tabular-nums font-semibold">{formatRupiah(honorPajakNominal)}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-slate-200 text-sm font-bold text-emerald-950">
                <span>Total Dibayarkan</span>
                <span className="font-mono tabular-nums">{formatRupiah(honorTotalDibayar)}</span>
              </div>
              <div className="text-[11px] italic text-slate-500">Terbilang: {terbilangRupiah(honorTotalDibayar)}</div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowHonorForm(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batalkan
            </button>
            <button
              type="submit"
              disabled={honorLoading || honorSelectedEntries.length === 0}
              className="px-5 py-2 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              {honorLoading ? 'Menyimpan...' : `Proses & Simpan Honor (${honorSelectedEntries.length} Penerima)`}
            </button>
          </div>
        </form>
      )}

      {showForm && (
        <form onSubmit={(e) => handleSubmit(e, false)} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-sm font-bold text-slate-900">
              {editId ? 'Edit Transaksi' : `Formulir Transaksi ${jenis === 'PENERIMAAN' ? 'Penerimaan' : 'Pengeluaran'}`}
            </h2>
            <span className="text-xs font-mono text-slate-500">Arsip Permanen: {form.nomor_transaksi}</span>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {overrunPrompt && (
            <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg space-y-3">
              <div className="flex items-start gap-2 text-amber-950 text-sm font-semibold">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
                <span>{overrunPrompt}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => handleSubmit(e, true)}
                  className="px-3.5 py-1.5 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded-md"
                >
                  Ajukan Dengan Persetujuan Khusus Kepala Madrasah
                </button>
                <button
                  type="button"
                  onClick={() => setOverrunPrompt(null)}
                  className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-900 text-xs font-semibold rounded-md"
                >
                  Batalkan
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Transaksi (Otomatis/Unik)</label>
              <input
                type="text"
                value={form.nomor_transaksi}
                onChange={(e) => setForm({ ...form, nomor_transaksi: e.target.value })}
                disabled={Boolean(editId)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono bg-slate-50"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Transaksi</label>
              <input
                type="date"
                min={allowedMin}
                max={allowedMax}
                value={form.tanggal}
                onChange={(e) => setForm({ ...form, tanggal: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Belanja</label>
              <select
                value={form.kategori_id}
                onChange={(e) => setForm({ ...form, kategori_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Pilih Kategori --</option>
                {kategori.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.kode_kategori} - {k.nama_kategori}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Metode Pembayaran</label>
              <select
                value={form.metode_pembayaran}
                onChange={(e) => setForm({ ...form, metode_pembayaran: e.target.value as 'TUNAI' | 'TRANSFER' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="TUNAI">TUNAI (Buku Pembantu Kas)</option>
                <option value="TRANSFER">TRANSFER (Buku Pembantu Bank)</option>
              </select>
            </div>

            {jenis === 'PENGELUARAN' && (
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alokasi Kegiatan ({terms.isPkbm ? 'RKAS / ARKAS 4' : 'RKAM / ARKAS / RKB'})
                </label>
                <select
                  value={form.alokasi_id}
                  onChange={(e) => {
                    const sel = alokasi.find((a) => String(a.id) === e.target.value);
                    setForm({
                      ...form,
                      alokasi_id: e.target.value,
                      nama_kegiatan: sel ? sel.nama_kegiatan : form.nama_kegiatan,
                      kategori_id: sel ? String(sel.kategori_id) : form.kategori_id,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Tidak terikat alokasi khusus / Umum --</option>
                  {alokasi.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.kode_anggaran} - {a.nama_kegiatan} (Sisa: {formatRupiah(a.jumlah_anggaran - a.realisasi)})
                    </option>
                  ))}
                </select>
                {(() => {
                  const selAlok = alokasi.find((a) => String(a.id) === form.alokasi_id);
                  if (!selAlok) return null;
                  const sisaSebelum = Number(selAlok.jumlah_anggaran || 0) - Number(selAlok.realisasi || 0);
                  const estimasiSisa = sisaSebelum - totalPembayaran;
                  return (
                    <div className="mt-1.5 px-3 py-2 rounded border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span>
                        Pagu: <strong className="font-mono text-slate-900">{formatRupiah(selAlok.jumlah_anggaran)}</strong> · Realisasi:{' '}
                        <strong className="font-mono text-emerald-800">{formatRupiah(selAlok.realisasi)}</strong>
                      </span>
                      <span className={estimasiSisa < 0 ? 'text-rose-700 font-bold' : 'text-slate-700 font-semibold'}>
                        Estimasi sisa setelah simpan:{' '}
                        <span className="font-mono">{formatRupiah(estimasiSisa)}</span>
                      </span>
                    </div>
                  );
                })()}
              </div>
            )}

            <div className={jenis === 'PENGELUARAN' ? 'md:col-span-2' : 'md:col-span-2'}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kegiatan</label>
              <input
                type="text"
                value={form.nama_kegiatan}
                onChange={(e) => setForm({ ...form, nama_kegiatan: e.target.value })}
                placeholder={`Nama kegiatan pada ${terms.rencanaAnggaran}`}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Uraian Transaksi</label>
              <input
                type="text"
                value={form.uraian}
                onChange={(e) => setForm({ ...form, uraian: e.target.value })}
                placeholder="Uraian lengkap keperluan pembayaran"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            {jenis === 'PENGELUARAN' && (rekananList.length > 0 || ustadzList.length > 0) && (
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ambil Cepat dari Master Rekanan / {terms.pendidik}
                </label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    if (val.startsWith('rek:')) {
                      const rek = rekananList.find((r) => String(r.id) === val.slice(4));
                      if (rek) {
                        setForm((f) => ({
                          ...f,
                          nama_penerima: rek.nama_toko,
                          alamat_penerima: rek.alamat || f.alamat_penerima,
                        }));
                      }
                    } else if (val.startsWith('ust:')) {
                      const ust = ustadzList.find((u) => String(u.id) === val.slice(4));
                      if (ust) {
                        setForm((f) => ({
                          ...f,
                          nama_penerima: ust.nama,
                          alamat_penerima: ust.jabatan || terms.lembaga,
                        }));
                        if (items.length === 1 && !items[0].nama_barang) {
                          setItems([
                            {
                              nama_barang: `Honorarium ${ust.nama} (${ust.jabatan})`,
                              volume: 1,
                              satuan: 'OB',
                              harga_satuan: Number(ust.honor_bulanan || 0),
                              diskon: 0,
                              pajak: 0,
                            },
                          ]);
                        }
                      }
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Pilih Rekanan / {terms.pendidik} (Opsional) --</option>
                  {rekananList.length > 0 && (
                    <optgroup label="Master Rekanan / Toko">
                      {rekananList.map((r) => (
                        <option key={`rek-${r.id}`} value={`rek:${r.id}`}>
                          {r.nama_toko} {r.kategori_usaha ? `(${r.kategori_usaha})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {ustadzList.length > 0 && (
                    <optgroup label={`Data ${terms.pendidik} / Penerima Honor`}>
                      {ustadzList.map((u) => (
                        <option key={`ust-${u.id}`} value={`ust:${u.id}`}>
                          {u.nama} — {formatRupiah(u.honor_bulanan)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {jenis === 'PENERIMAAN' ? 'Sumber / Penyetor' : 'Nama Toko / Penerima'}
              </label>
              <input
                type="text"
                value={form.nama_penerima}
                onChange={(e) => setForm({ ...form, nama_penerima: e.target.value })}
                placeholder="Nama toko atau penerima"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Toko / Penerima</label>
              <input
                type="text"
                value={form.alamat_penerima}
                onChange={(e) => setForm({ ...form, alamat_penerima: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Multi-item Rincian Barang */}
          <div className="pt-2">
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-800">Rincian Barang / Jasa</label>
              <button
                type="button"
                onClick={() =>
                  setItems([...items, { nama_barang: '', volume: 1, satuan: 'Unit', harga_satuan: 0, diskon: 0, pajak: 0 }])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Baris Barang
              </button>
            </div>
            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2">Nama Barang / Jasa</th>
                    <th className="text-right px-3 py-2 w-20">Jumlah</th>
                    <th className="text-left px-3 py-2 w-24">Satuan</th>
                    <th className="text-right px-3 py-2 w-32">Harga Satuan</th>
                    <th className="text-right px-3 py-2 w-28">Diskon (Rp)</th>
                    <th className="text-right px-3 py-2 w-32">Subtotal</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {items.map((it, idx) => {
                    const sub = Math.max(0, Number(it.volume || 0) * Number(it.harga_satuan || 0) - Number(it.diskon || 0));
                    return (
                      <tr key={idx}>
                        <td className="p-2">
                          <input
                            type="text"
                            value={it.nama_barang}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx].nama_barang = e.target.value;
                              setItems(next);
                            }}
                            placeholder="Nama barang / honor"
                            className="w-full px-2 py-1.5 border border-slate-300 rounded"
                            required
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={it.volume}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx].volume = Number(e.target.value);
                              setItems(next);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={it.satuan}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx].satuan = e.target.value;
                              setItems(next);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            value={it.harga_satuan}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx].harga_satuan = Number(e.target.value);
                              setItems(next);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            value={it.diskon}
                            onChange={(e) => {
                              const next = [...items];
                              next[idx].diskon = Number(e.target.value);
                              setItems(next);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="p-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatRupiah(sub)}
                        </td>
                        <td className="p-2 text-center">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setItems(items.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Contextual SPJ Compliance Guidance & Per-Transaction Honor Recipients */}
          {jenis === 'PENGELUARAN' && (
            <div className="space-y-3 pt-1">
              {/\b(makan|minum|konsumsi|snack|jamuan|prasmanan|nasi|kue|rapat)\b/i.test(`${form.nama_kegiatan} ${form.uraian}`) && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                  <div className="font-bold">Ketentuan SPJ Konsumsi / Makan Minum (*1):</div>
                  <div className="mt-0.5 text-amber-900">
                    Pastikan melengkapi <strong>Undangan</strong>, <strong>Notulen Rapat</strong>, <strong>Daftar Hadir Peserta</strong> (di menu Lampiran Kegiatan dengan tanggal sama seperti BKU: <span className="font-mono">{formatTanggalID(form.tanggal)}</span>), serta mengunggah <strong>Foto Kegiatan (FOTO_KEGIATAN)</strong>.
                  </div>
                </div>
              )}

              {(showHonorRecipients ||
                /\b(honor|honorarium|transport|gaji|insentif|bisyaroh)\b/i.test(
                  `${form.nama_kegiatan} ${form.uraian} ${kategori.find((k) => String(k.id) === String(form.kategori_id))?.nama_kategori || ''}`
                )) && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Rincian Penerima Honorarium / Transport {terms.pendidikLengkap} (*2)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Daftar ini dicetak pada Tanda Terima Honor per transaksi dan menjadi filter agar hanya SK {terms.pendidik} penerima transaksi ini yang dilampirkan.
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value=""
                        onChange={(e) => {
                          const uid = Number(e.target.value);
                          const u = ustadzList.find((row) => row.id === uid);
                          if (!u) return;
                          if (honorPenerima.some((p) => p.ustadz_id === u.id)) return;
                          const nom = Math.max(0, Math.round(Number(u.honor_bulanan || 0)));
                          setHonorPenerima((prev) => [
                            ...prev,
                            {
                              ustadz_id: u.id,
                              nama: u.nama,
                              jabatan: u.jabatan || terms.pendidikLengkap,
                              bulan_jumlah: 1,
                              nominal: nom,
                              pajak: 0,
                              diterima: nom,
                              keterangan: '',
                            },
                          ]);
                          setShowHonorRecipients(true);
                        }}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="">+ Pilih {terms.pendidik}</option>
                        {ustadzList.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.nama} ({u.jabatan}) — {formatRupiah(u.honor_bulanan)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          setHonorPenerima((prev) => [
                            ...prev,
                            { ustadz_id: null, nama: '', jabatan: terms.pendidikLengkap, bulan_jumlah: 1, nominal: 0, pajak: 0, diterima: 0, keterangan: '' },
                          ]);
                          setShowHonorRecipients(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                      >
                        <Plus className="w-3.5 h-3.5" /> Baris Manual
                      </button>
                    </div>
                  </div>

                  {honorPenerima.length > 0 && (
                    <div className="border border-slate-200 rounded-md overflow-x-auto bg-white">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-100 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="text-left px-2.5 py-1.5">Nama Penerima</th>
                            <th className="text-left px-2.5 py-1.5">Jabatan</th>
                            <th className="text-right px-2.5 py-1.5 w-32">Nominal (Rp)</th>
                            <th className="text-left px-2.5 py-1.5">Keterangan</th>
                            <th className="w-8"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {honorPenerima.map((hp, idx) => (
                            <tr key={idx}>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={hp.nama}
                                  onChange={(e) => {
                                    const next = [...honorPenerima];
                                    next[idx].nama = e.target.value;
                                    setHonorPenerima(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 rounded"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={hp.jabatan}
                                  onChange={(e) => {
                                    const next = [...honorPenerima];
                                    next[idx].jabatan = e.target.value;
                                    setHonorPenerima(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 rounded"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="number"
                                  min="0"
                                  value={hp.nominal}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value || 0));
                                    const next = [...honorPenerima];
                                    next[idx].nominal = val;
                                    next[idx].diterima = Math.max(0, val - Number(next[idx].pajak || 0));
                                    setHonorPenerima(next);
                                  }}
                                  className="w-full px-2 py-1 border border-slate-300 rounded text-right font-mono"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={hp.keterangan || ''}
                                  onChange={(e) => {
                                    const next = [...honorPenerima];
                                    next[idx].keterangan = e.target.value;
                                    setHonorPenerima(next);
                                  }}
                                  placeholder="Transport / Honor"
                                  className="w-full px-2 py-1 border border-slate-300 rounded"
                                />
                              </td>
                              <td className="p-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => setHonorPenerima(honorPenerima.filter((_, i) => i !== idx))}
                                  className="text-slate-400 hover:text-red-600"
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
              )}

              {!showHonorRecipients && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowHonorRecipients(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-900"
                  >
                    <Users className="w-3.5 h-3.5" /> + Tambah Rincian Penerima Honor / Transport (Opsional)
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Tax & Upload & Summary */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 pt-2 items-start">
            <div className="md:col-span-7 space-y-3">
              {editId && editTaxLocked && (
                <div className="p-2.5 bg-slate-100 border border-slate-300 rounded-lg text-xs text-slate-700 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Pajak transaksi ini sudah disetor (NTPN tercatat) sehingga tarif/jenis pajak dikunci.</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Pajak (Tarif Konfigurasi)</label>
                  <select
                    value={form.jenis_pajak}
                    disabled={Boolean(editId && editTaxLocked)}
                    onChange={(e) => {
                      const sel = taxConfigs.find((c) => c.kode_pajak === e.target.value);
                      setForm({
                        ...form,
                        jenis_pajak: e.target.value,
                        tarif_pajak: sel ? sel.tarif_persen : 0,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                  >
                    {taxConfigs.map((c) => (
                      <option key={c.id} value={c.kode_pajak}>
                        {c.nama_pajak} ({c.tarif_persen}%)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tarif Pajak (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    disabled={Boolean(editId && editTaxLocked)}
                    value={form.tarif_pajak}
                    onChange={(e) => setForm({ ...form, tarif_pajak: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                  />
                </div>
              </div>

              {!editId && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Upload Bukti Asli (Nota Pemasok / Bukti Transfer / Foto Kegiatan / Foto Barang)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={uploadJenisDok}
                        onChange={(e) => setUploadJenisDok(e.target.value)}
                        className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="NOTA_ASLI">Nota Asli Pemasok</option>
                        <option value="BUKTI_TRANSFER">Bukti Transfer Bank</option>
                        <option value="FOTO_KEGIATAN">Foto Kegiatan</option>
                        <option value="FOTO_BARANG">Foto Barang / Aset</option>
                        <option value="LAINNYA">Lainnya</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        Unggah File
                        <input
                          type="file"
                          className="hidden"
                          onChange={(e) => handleUploadProof(e.target.files?.[0], uploadJenisDok)}
                        />
                      </label>
                      {uploadedDocs.map((d, i) => (
                        <span key={i} className="text-xs text-emerald-800 font-medium">
                          · [{d.jenis_dokumen}] {d.nama_file}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.buat_kwitansi_otomatis}
                        onChange={(e) => setForm({ ...form, buat_kwitansi_otomatis: e.target.checked })}
                      />
                      Terbitkan Kwitansi Otomatis
                    </label>
                    {jenis === 'PENGELUARAN' && (
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.buat_nota_otomatis}
                          onChange={(e) => setForm({ ...form, buat_nota_otomatis: e.target.checked })}
                        />
                        Buat Salinan Rincian Nota Internal
                      </label>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="md:col-span-5 bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal Barang/Jasa</span>
                <span className="font-mono tabular-nums font-semibold">{formatRupiah(subtotalSum)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Pajak ({form.tarif_pajak}%)</span>
                <span className="font-mono tabular-nums font-semibold">{formatRupiah(pajakNominal)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold text-emerald-950">
                <span>Total Pembayaran</span>
                <span className="font-mono tabular-nums">{formatRupiah(totalPembayaran)}</span>
              </div>
              <div className="text-[11px] italic text-slate-500 pt-1">
                Terbilang: {terbilangRupiah(totalPembayaran)}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batalkan
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              {editId ? 'Simpan Perubahan' : 'Simpan Transaksi'}
            </button>
          </div>
        </form>
      )}

      {/* Transactions Table */}
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto overflow-y-auto max-h-[72vh] shadow-xs">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
            <tr>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap w-[96px]">Tanggal</th>
              <th className="text-left px-3 py-3 font-semibold whitespace-nowrap w-[138px]">No. Transaksi</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[260px] max-w-[360px]">Uraian &amp; Penerima</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[165px] max-w-[220px]">Kategori / Metode</th>
              <th className="text-left px-3 py-3 font-semibold min-w-[155px]">Kelengkapan</th>
              <th className="text-right px-3 py-3 font-semibold whitespace-nowrap w-[124px]">Total</th>
              <th className="sticky right-0 z-20 bg-slate-50 text-right px-3 py-3 font-semibold whitespace-nowrap w-[166px] shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.2)]">
                Aksi
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  {kelengkapanFilter === 'BELUM_LENGKAP'
                    ? 'Semua transaksi pada periode ini sudah memenuhi kelengkapan berkas SPJ.'
                    : `Belum ada transaksi ${jenis.toLowerCase()} tercatat. Klik "Tambah Transaksi" untuk memulai.`}
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const isLockedRow = onlyTahap2 && isDateInTahap1(r.tanggal, tahun);
                const readiness = getSpjReadiness(r, jenis);
                const moreItems: RowActionItem[] = [];
                if (r.status !== 'DIBATALKAN') {
                  moreItems.push({
                    label: 'Salin / Duplikat',
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onClick: () => handleDuplicate(r.id),
                    title: 'Salin / Duplikat Transaksi Rutin',
                  });
                }
                if (jenis === 'PENGELUARAN' && r.status !== 'DIBATALKAN') {
                  moreItems.push(
                    {
                      label: quickDocLoadingKey === `${r.id}_BERITA_ACARA` ? 'Membuka BAST...' : 'Buat / Buka BAST',
                      icon: <FileCheck2 className="w-3.5 h-3.5" />,
                      onClick: () => handleQuickLampiran(r, 'BERITA_ACARA'),
                      disabled: quickDocLoadingKey === `${r.id}_BERITA_ACARA`,
                      tone: 'primary',
                      title: 'Buat atau buka Berita Acara Serah Terima (BAST) langsung dari transaksi ini',
                    },
                    {
                      label: quickDocLoadingKey === `${r.id}_SURAT_TUGAS` ? 'Membuka S. Tugas...' : 'Buat / Buka S. Tugas',
                      icon: <FileText className="w-3.5 h-3.5" />,
                      onClick: () => handleQuickLampiran(r, 'SURAT_TUGAS'),
                      disabled: quickDocLoadingKey === `${r.id}_SURAT_TUGAS`,
                      tone: 'primary',
                      title: 'Buat atau buka Surat Tugas / SPPD langsung dari transaksi ini',
                    }
                  );
                }
                if (!isLockedRow) {
                  if (r.status !== 'DIBATALKAN') {
                    moreItems.push(
                      {
                        label: 'Edit Transaksi',
                        icon: <Edit3 className="w-3.5 h-3.5" />,
                        onClick: () => handleEdit(r.id),
                        dividerBefore: moreItems.length > 0,
                      },
                      {
                        label: 'Upload Bukti',
                        icon: <Upload className="w-3.5 h-3.5" />,
                        onFileSelect: (file) => handleUploadOnExisting(r.id, r.nomor_transaksi, file),
                        title: 'Upload file bukti transaksi',
                      },
                      {
                        label: 'Batalkan Transaksi',
                        icon: <XCircle className="w-3.5 h-3.5" />,
                        onClick: () => handleCancelTx(r.id),
                        tone: 'warning',
                        dividerBefore: true,
                      }
                    );
                  }
                  moreItems.push({
                    label: 'Hapus Permanen',
                    icon: <Trash2 className="w-3.5 h-3.5" />,
                    onClick: () => setConfirmDeleteId(r.id),
                    tone: 'danger',
                    dividerBefore: r.status === 'DIBATALKAN',
                  });
                }

                return (
                <tr key={r.id} className={`group hover:bg-slate-50 align-top ${r.status === 'DIBATALKAN' ? 'opacity-50 line-through' : ''}`}>
                  <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-slate-700">{formatTanggalID(r.tanggal)}</td>
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                    {r.nomor_transaksi}
                  </td>
                  <td className="px-3 py-2.5 min-w-[260px] max-w-[360px]">
                    <div className="font-medium text-slate-900 text-xs leading-snug line-clamp-2 break-words" title={r.uraian}>
                      {r.uraian}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={r.nama_penerima}>
                      {r.nama_penerima}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-600 min-w-[165px] max-w-[220px]">
                    <div className="leading-snug line-clamp-2 break-words" title={r.nama_kategori || '-'}>
                      {r.nama_kategori || '-'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 mt-0.5 uppercase tracking-wide">
                      {r.metode_pembayaran}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs min-w-[155px]">
                    {r.status === 'DIBATALKAN' ? (
                      <span className="text-slate-400">Dibatalkan</span>
                    ) : (
                      <div className="space-y-0.5">
                        <div className={`font-semibold text-[11px] flex items-start gap-1 leading-tight ${readiness.ready ? 'text-emerald-800' : 'text-amber-800'}`}>
                          {readiness.ready ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-700" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                          )}
                          <span className="line-clamp-2" title={readiness.ready ? 'SPJ Lengkap' : `Kurang: ${readiness.missing.join(', ')}`}>
                            {readiness.ready
                              ? 'SPJ Lengkap'
                              : `Kurang: ${readiness.missing.join(', ')}`}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums whitespace-nowrap">
                          <span className={readiness.hasKwitansi ? 'text-emerald-800' : 'text-amber-700'}>
                            Kwt:{readiness.hasKwitansi ? '✓' : '—'}
                          </span>
                          {jenis === 'PENGELUARAN' && (
                            <>
                              {' · '}
                              <span className={readiness.hasNota ? 'text-emerald-800' : 'text-amber-700'}>
                                Nota:{readiness.hasNota ? '✓' : '—'}
                              </span>
                            </>
                          )}
                          {' · '}
                          <span className={readiness.hasBukti ? 'text-emerald-800' : 'text-amber-700'}>
                            Bukti:{readiness.hasBukti ? `✓(${r.jumlah_dokumen || 1})` : '—'}
                          </span>
                        </div>
                        {(readiness.taxRequired || r.melebihi_alokasi) && (
                          <div className="text-[10px] font-mono whitespace-nowrap flex items-center gap-2">
                            {readiness.taxRequired && (
                              <span className={readiness.taxSettled ? 'text-emerald-800' : 'text-red-700 font-semibold'}>
                                Pajak:{readiness.taxSettled ? 'Setor' : 'Belum'}
                              </span>
                            )}
                            {r.melebihi_alokasi ? (
                              <span className={readiness.approvalOk ? 'text-emerald-800' : 'text-amber-800 font-semibold'}>
                                Acc:{r.status_persetujuan}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
                    {formatRupiah(r.total_dibayar || r.jumlah)}
                  </td>
                  <td className="sticky right-0 z-[5] bg-white group-hover:bg-slate-50 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.18)]">
                    {confirmDeleteId === r.id ? (
                      <div className="inline-flex items-center gap-1 bg-red-50 border border-red-200 px-1.5 py-1 rounded">
                        <button
                          type="button"
                          onClick={() => handleDeleteTx(r.id)}
                          className="px-2 py-0.5 text-[11px] font-bold bg-red-700 text-white rounded hover:bg-red-800"
                        >
                          Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 text-[11px] border border-slate-300 bg-white rounded hover:bg-slate-50"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(r.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-slate-200 bg-white rounded text-slate-700 hover:bg-slate-100"
                          title="Lihat Detail"
                        >
                          <Eye className="w-3.5 h-3.5" /> Detail
                        </button>
                        {r.kwitansi_id && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthFile(
                                withJenjang(`/api/kwitansi/${r.kwitansi_id}/pdf`),
                                `kwitansi-${(r.nomor_transaksi || String(r.kwitansi_id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-900 rounded hover:bg-emerald-100"
                            title="Cetak Kwitansi PDF"
                          >
                            <Printer className="w-3.5 h-3.5" /> PDF
                          </button>
                        )}
                        {isLockedRow ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 rounded" title="Arsip Tahap I">
                            <Lock className="w-3 h-3" />
                          </span>
                        ) : null}
                        <RowActionMenu items={moreItems} />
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

      {/* Detail Modal */}
      {detailModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Detail Transaksi {detailModal.trx.nomor_transaksi}</h3>
                <div className="text-xs text-slate-500">
                  {formatTanggalID(detailModal.trx.tanggal)} · {detailModal.trx.metode_pembayaran} · Arsip: {detailModal.trx.folder_arsip}
                </div>
              </div>
              <button onClick={() => setDetailModal(null)} className="p-1.5 text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500">Uraian:</span>{' '}
                <span className="font-semibold text-slate-900">{detailModal.trx.uraian}</span>
              </div>
              <div>
                <span className="text-slate-500">Penerima/Toko:</span>{' '}
                <span className="font-semibold text-slate-900">{detailModal.trx.nama_penerima}</span>
              </div>
              <div>
                <span className="text-slate-500">Kategori:</span>{' '}
                <span className="font-semibold text-slate-900">{detailModal.trx.nama_kategori || '-'}</span>
              </div>
              <div>
                <span className="text-slate-500">Total Dibayar:</span>{' '}
                <span className="font-mono font-bold text-emerald-900">{formatRupiah(detailModal.trx.total_dibayar)}</span>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-slate-800 mb-2">Rincian Barang / Jasa</h4>
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full min-w-[480px] text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="text-left p-2">Barang</th>
                      <th className="text-right p-2">Vol</th>
                      <th className="text-left p-2">Satuan</th>
                      <th className="text-right p-2">Harga</th>
                      <th className="text-right p-2">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(detailModal.items || []).map((it: any) => (
                      <tr key={it.id}>
                        <td className="p-2">{it.nama_barang}</td>
                        <td className="p-2 text-right font-mono">{it.volume}</td>
                        <td className="p-2">{it.satuan}</td>
                        <td className="p-2 text-right font-mono">{formatRupiah(it.harga_satuan)}</td>
                        <td className="p-2 text-right font-mono font-semibold">{formatRupiah(it.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-slate-800 mb-2">Arsip Dokumen Pendukung</h4>
              {detailModal.dokumen?.length ? (
                <ul className="space-y-1 text-xs">
                  {detailModal.dokumen.map((d: any) => (
                    <li key={d.id} className="flex items-center justify-between p-2 border border-slate-200 rounded">
                      <span>
                        {d.jenis_dokumen} — {d.nama_file} ({d.status_verifikasi})
                      </span>
                      <button
                        type="button"
                        onClick={() => downloadAuthFile(`/storage/${d.lokasi_file}`, d.nama_file || 'dokumen-transaksi')}
                        className="text-emerald-800 font-semibold underline"
                      >
                        Buka File
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-amber-700">Belum ada dokumen bukti yang diunggah untuk transaksi ini.</p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              {detailModal.kwitansi && (
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/kwitansi/${detailModal.kwitansi.id}/pdf`),
                      `kwitansi-${(detailModal.trx?.nomor_transaksi || String(detailModal.kwitansi.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                    )
                  }
                  className="px-3.5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg"
                >
                  Cetak Kwitansi PDF
                </button>
              )}
              {detailModal.nota && (
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/nota/${detailModal.nota.id}/pdf`),
                      `nota-${(detailModal.trx?.nomor_transaksi || String(detailModal.nota.id)).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                    )
                  }
                  className="px-3.5 py-2 text-xs font-semibold bg-slate-800 text-white rounded-lg"
                >
                  Cetak Salinan Nota PDF
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {quickDocTarget && (
        <SppdBastEditorModal
          lampiranId={quickDocTarget.id}
          ustadzList={ustadzList}
          readOnly={quickDocTarget.readOnly}
          onClose={() => setQuickDocTarget(null)}
          onSaved={() => loadAll()}
        />
      )}
    </div>
  );
}
