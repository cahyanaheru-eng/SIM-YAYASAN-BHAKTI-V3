import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookCheck,
  CheckCircle2,
  ClipboardList,
  Database as DbIcon,
  FileCheck2,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  Edit3,
} from 'lucide-react';
import ArkasImportPanel from './ArkasImportPanel';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatRupiah } from '../lib/format';
import { getTahapFileSuffix, getTahapLabel, REPORT_TAHAP_OPTIONS, type ReportTahap } from '../lib/reportStage';
import { TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type {
  ArkasKertasKerja,
  ArkasOverview,
  ArkasTahapan,
  DatabaseCorrelationAuditResult,
  JenjangInfo,
  KategoriBelanja,
  MenuKey,
  PengeluaranPrefillDraft,
} from '../types';

type TabKey = 'tahapan' | 'rapor' | 'kertas_kerja' | 'pengesahan' | 'korelasi' | 'impor';

interface Props {
  activeJenjang?: JenjangInfo;
  onNavigate?: (menu: MenuKey) => void;
  onChanged?: () => void;
  onQuickPrintAll?: () => void;
  onRealize?: (draft: Omit<PengeluaranPrefillDraft, 'token'>) => void;
}

export default function Arkas2026View({ activeJenjang, onNavigate, onChanged, onQuickPrintAll, onRealize }: Props) {
  const isMadinNoArkas = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const defaultTahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahap, setTahap] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [overview, setOverview] = useState<ArkasOverview | null>(null);
  const [kategoris, setKategoris] = useState<KategoriBelanja[]>([]);
  const [allAudits, setAllAudits] = useState<DatabaseCorrelationAuditResult[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('tahapan');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // RKT Form
  const [showRktForm, setShowRktForm] = useState(false);
  const [rktForm, setRktForm] = useState({
    kode_indikator: 'A.1.1',
    dimensi_rapor: 'Kemampuan Literasi Warga Belajar',
    akar_masalah: '',
    rekomendasi_pbd: '',
    program_rkt: '',
    kegiatan_rkt: '',
    prioritas: 'TINGGI' as 'TINGGI' | 'SEDANG' | 'RENDAH',
  });

  // Kertas Kerja Form
  const [showKkForm, setShowKkForm] = useState(false);
  const [editKkId, setEditKkId] = useState<number | null>(null);
  const [kkForm, setKkForm] = useState({
    rkt_id: '',
    kategori_id: 0,
    sumber_dana: `BOP Kesetaraan Reguler ${defaultTahun}`,
    kode_kegiatan_snp: '03.03.05',
    nama_kegiatan: 'Pelaksanaan Pembelajaran Tutorial & Keterampilan Vokasi',
    kode_rekening: '5.1.02.01.01.0024',
    nama_rekening: 'Belanja Alat/Bahan untuk Kegiatan Kantor - Alat Tulis Kantor / Bahan Praktik',
    uraian_belanja: '',
    volume: 1,
    satuan: 'Paket',
    harga_satuan: 0,
    is_honor: false,
    triwulan_1: 0,
    triwulan_2: 0,
    triwulan_3: 0,
    triwulan_4: 0,
    catatan: 'Mengacu Permendikdasmen Nomor 8 Tahun 2026',
  });

  // Pengesahan Form
  const [pengesahanForm, setPengesahanForm] = useState({
    status_pengesahan: 'DRAFT' as 'DRAFT' | 'MENUNGGU_REVIU' | 'REVISI' | 'DISAHKAN',
    nomor_pengesahan: '',
    tanggal_pengajuan: new Date().toISOString().slice(0, 10),
    tanggal_pengesahan: '',
    peninjau_dinas: 'Tim BOSP Dinas Pendidikan Kabupaten',
    catatan_reviu: '',
  });

  const [repairing, setRepairing] = useState(false);
  const [realizingId, setRealizingId] = useState<number | null>(null);

  const handleRealizeKk = async (kk: ArkasKertasKerja) => {
    if (!onRealize) return;
    setError('');
    setRealizingId(kk.id);
    try {
      let alokasiId = kk.alokasi_id || null;
      let kodeAnggaran = kk.kode_anggaran || kk.kode_kegiatan_snp;
      let kategoriId = kk.kategori_id;
      if (!alokasiId) {
        const res = await apiFetch<{ alokasi_id: number; kategori_id: number; kode_anggaran: string }>(
          `/api/arkas/kertas-kerja/${kk.id}/ensure-alokasi`,
          { method: 'POST' }
        );
        alokasiId = res.alokasi_id;
        kategoriId = res.kategori_id;
        kodeAnggaran = res.kode_anggaran || kodeAnggaran;
        onChanged?.();
      }
      const realisasi = Number(kk.realisasi_trx || 0);
      const pagu = Number(kk.total_anggaran || 0);
      const sisa = pagu - realisasi;
      onRealize({
        sumber: 'ARKAS',
        alokasi_id: alokasiId,
        kategori_id: kategoriId,
        kode_anggaran: kodeAnggaran,
        nama_kegiatan: kk.nama_kegiatan,
        uraian: kk.uraian_belanja || kk.nama_kegiatan,
        nama_barang: kk.uraian_belanja || kk.nama_kegiatan,
        pagu_anggaran: pagu,
        realisasi_sebelumnya: realisasi,
        sisa_pagu: sisa,
        suggested_harga: Math.max(0, sisa),
      });
    } catch (ex: any) {
      setError(ex?.message || 'Gagal menyiapkan form realisasi ARKAS.');
    } finally {
      setRealizingId(null);
    }
  };

  const load = async (stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahap;
    setLoading(true);
    setError('');
    try {
      const [ov, kats, aud] = await Promise.all([
        apiFetch<ArkasOverview>(`/api/arkas/overview?tahap=${activeStage}`),
        apiFetch<KategoriBelanja[]>('/api/kategori'),
        apiFetch<{ current: DatabaseCorrelationAuditResult; all: DatabaseCorrelationAuditResult[] }>('/api/database/audit-korelasi'),
      ]);
      setOverview(ov);
      setKategoris(kats);
      setAllAudits(aud.all || []);
      if (ov.pengesahan) {
        setPengesahanForm({
          status_pengesahan: ov.pengesahan.status_pengesahan || 'DRAFT',
          nomor_pengesahan: ov.pengesahan.nomor_pengesahan || '',
          tanggal_pengajuan: ov.pengesahan.tanggal_pengajuan || new Date().toISOString().slice(0, 10),
          tanggal_pengesahan: ov.pengesahan.tanggal_pengesahan || '',
          peninjau_dinas: ov.pengesahan.peninjau_dinas || 'Tim BOSP Dinas Pendidikan Kabupaten',
          catatan_reviu: ov.pengesahan.catatan_reviu || '',
        });
      }
      if (kats.length > 0 && kkForm.kategori_id === 0) {
        setKkForm((prev) => ({ ...prev, kategori_id: kats[0].id }));
      }
    } catch (e: any) {
      setError(e.message || `Gagal memuat data ARKAS ${defaultTahun}.`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahap('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  useEffect(() => {
    if (isMadinNoArkas) return;
    load(tahap);
  }, [tahap, isMadinNoArkas]);

  const handleUpdateTahapan = async (step: ArkasTahapan, status: 'BELUM' | 'PROSES' | 'SELESAI', catatan?: string) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/arkas/tahapan/${step.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status, catatan: catatan ?? step.catatan }),
      });
      setNotice(`Langkah ${step.nomor_langkah} (${step.nama_langkah}) diperbarui menjadi ${status}.`);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleAddRkt = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/arkas/rapor-rkt', { method: 'POST', body: JSON.stringify(rktForm) });
      setNotice(`Indikator Rapor Pendidikan & program RKT ${overview?.tahun || defaultTahun} berhasil ditambahkan.`);
      setShowRktForm(false);
      setRktForm({
        kode_indikator: 'A.1.1',
        dimensi_rapor: 'Kemampuan Literasi Warga Belajar',
        akar_masalah: '',
        rekomendasi_pbd: '',
        program_rkt: '',
        kegiatan_rkt: '',
        prioritas: 'TINGGI',
      });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleDeleteRkt = async (id: number) => {
    setError('');
    try {
      await apiFetch(`/api/arkas/rapor-rkt/${id}`, { method: 'DELETE' });
      setNotice('Indikator RKT dihapus.');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSelectSnp = (kodeSnp: string) => {
    const found = overview?.referensi.kegiatanSnp.find((x) => x.kode === kodeSnp);
    if (!found) return;
    const katMatch = kategoris.find((k) => k.kode_kategori === found.kodeKat);
    setKkForm((prev) => ({
      ...prev,
      kode_kegiatan_snp: found.kode,
      nama_kegiatan: found.nama,
      kategori_id: katMatch ? katMatch.id : prev.kategori_id,
      is_honor: found.kodeKat === '5.1.10' ? true : prev.is_honor,
    }));
  };

  const handleSelectRekening = (kodeRek: string) => {
    const found = overview?.referensi.rekeningBelanja.find((x) => x.kode === kodeRek);
    if (!found) return;
    setKkForm((prev) => ({
      ...prev,
      kode_rekening: found.kode,
      nama_rekening: found.nama,
      is_honor: found.isHonor,
    }));
  };

  const recalcTriwulan = (vol: number, harga: number) => {
    const total = Math.round(Math.max(0.01, vol) * Math.max(0, harga));
    const tw1 = Math.round(total / 4);
    const tw2 = Math.round(total / 4);
    const tw3 = Math.round(total / 4);
    const tw4 = Math.max(0, total - tw1 - tw2 - tw3);
    return { tw1, tw2, tw3, tw4 };
  };

  const handleSaveKk = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const payload = {
        ...kkForm,
        rkt_id: kkForm.rkt_id ? Number(kkForm.rkt_id) : null,
      };
      if (editKkId) {
        await apiFetch(`/api/arkas/kertas-kerja/${editKkId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setNotice(`Baris Kertas Kerja ARKAS ${overview?.tahun || defaultTahun} & Alokasi Anggaran berhasil diperbarui.`);
      } else {
        await apiFetch('/api/arkas/kertas-kerja', { method: 'POST', body: JSON.stringify(payload) });
        setNotice(`Baris Kertas Kerja ARKAS ${overview?.tahun || defaultTahun} ditambahkan dan otomatis tersinkron ke Alokasi Anggaran.`);
      }
      setEditKkId(null);
      setShowKkForm(false);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleEditKk = (kk: ArkasKertasKerja) => {
    setEditKkId(kk.id);
    setKkForm({
      rkt_id: kk.rkt_id ? String(kk.rkt_id) : '',
      kategori_id: kk.kategori_id,
      sumber_dana: kk.sumber_dana || `BOP Kesetaraan Reguler ${overview?.tahun || defaultTahun}`,
      kode_kegiatan_snp: kk.kode_kegiatan_snp,
      nama_kegiatan: kk.nama_kegiatan,
      kode_rekening: kk.kode_rekening,
      nama_rekening: kk.nama_rekening || '',
      uraian_belanja: kk.uraian_belanja,
      volume: Number(kk.volume),
      satuan: kk.satuan,
      harga_satuan: Number(kk.harga_satuan),
      is_honor: Boolean(kk.is_honor),
      triwulan_1: Number(kk.triwulan_1),
      triwulan_2: Number(kk.triwulan_2),
      triwulan_3: Number(kk.triwulan_3),
      triwulan_4: Number(kk.triwulan_4),
      catatan: kk.catatan || '',
    });
    setShowKkForm(true);
    setActiveTab('kertas_kerja');
  };

  const handleDeleteKk = async (id: number) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/arkas/kertas-kerja/${id}`, { method: 'DELETE' });
      setNotice('Baris Kertas Kerja ARKAS dihapus.');
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSavePengesahan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/arkas/pengesahan', { method: 'POST', body: JSON.stringify(pengesahanForm) });
      setNotice(`Status pengesahan RKAS ${overview?.tahun || defaultTahun} disimpan: ${pengesahanForm.status_pengesahan}.`);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleRepairKorelasi = async (allJenjang: boolean) => {
    setRepairing(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; current: DatabaseCorrelationAuditResult; all: DatabaseCorrelationAuditResult[] }>(
        '/api/database/repair-korelasi',
        { method: 'POST', body: JSON.stringify({ allJenjang: allJenjang ? '1' : '0' }) }
      );
      setAllAudits(res.all || []);
      setNotice(
        allJenjang
          ? 'Sinkronisasi & perbaikan korelasi database seluruh jenjang selesai dijalankan.'
          : 'Sinkronisasi korelasi database jenjang aktif selesai dijalankan.'
      );
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRepairing(false);
    }
  };

  if (isMadinNoArkas) {
    return (
      <div className="bg-white border border-amber-300 rounded-lg p-6 space-y-3">
        <div className="text-base font-bold text-slate-900">
          {activeJenjang?.nama_singkat || 'Madin Ula / Wustha'} Tidak Menggunakan ARKAS
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Khusus untuk Madin Ula dan Madin Wustha, perencanaan anggaran dan lampiran NPHD tidak menggunakan modul ARKAS, melainkan menggunakan menu <strong>RKB Lampiran NPHD</strong> serta Sumber Dana sesuai keputusan dinas.
        </p>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('rkb_nphd')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-md"
          >
            Buka Menu RKB Lampiran NPHD
          </button>
        )}
      </div>
    );
  }

  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6">
        <div className="text-sm font-bold text-red-800">Gagal memuat modul ARKAS {defaultTahun}</div>
        <p className="text-xs text-slate-600 mt-1">{error}</p>
        <button type="button" onClick={() => load()} className="mt-3 px-4 py-2 bg-emerald-900 text-white text-xs font-semibold rounded-lg">
          Coba Lagi
        </button>
      </div>
    );
  }

  const { summary, legalBasis } = overview;
  const activeTahun = overview.tahun || defaultTahun;
  const stageSuffix = getTahapFileSuffix(tahap);
  const displayRkas = tahap === 'TAHUNAN' ? summary.totalRkas : (summary.totalRkasTahap ?? summary.totalRkas);

  return (
    <div className="space-y-6">
      {/* Header & Priority Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            ARKAS {activeTahun} &amp; Pengelolaan BOSP ({overview.jenjang?.nama_singkat || 'Lembaga'})
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {overview.profil?.nama_madrasah} · {getTahapLabel(tahap)} · Terintegrasi Alokasi Anggaran, BKU, Pajak &amp; Cetak SPJ 1-Klik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {REPORT_TAHAP_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTahap(opt.value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                  tahap === opt.value ? 'bg-emerald-900 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('impor')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 border border-emerald-700 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-100"
          >
            <Upload className="w-4 h-4" />
            Impor Excel / PDF
          </button>
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/arkas/pdf?tahap=${tahap}`),
                `arkas-${activeTahun}${stageSuffix}.pdf`
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-800 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-50"
          >
            <Printer className="w-4 h-4" />
            Cetak Kertas Kerja ARKAS (F4)
          </button>
          {onQuickPrintAll && (
            <button
              type="button"
              onClick={onQuickPrintAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg"
            >
              <FileCheck2 className="w-4 h-4" />
              1-Klik Cetak SPJ Lengkap + Lampiran
            </button>
          )}
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Segarkan
          </button>
        </div>
      </div>

      {onlyTahap2 && (
        <TahapModeBanner status={tahapStatus} contextLabel={`ARKAS & Realisasi RKAS ${activeTahun}`} />
      )}

      {/* Regulatory Foundation Card: Permendikdasmen No. 8 Tahun 2026 */}
      <div className="bg-emerald-950 text-emerald-50 rounded-lg p-5 border border-emerald-900 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookCheck className="w-5 h-5 text-emerald-300 shrink-0" />
            <span className="text-sm font-bold text-white">
              Acuan Resmi: {legalBasis.nomor} tentang {legalBasis.tentang}
            </span>
          </div>
          <span className="px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-800 border border-emerald-700 text-emerald-100 rounded-md">
            Menggantikan {legalBasis.menggantikan}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-emerald-100/90">
          <div>
            Ditetapkan: <strong className="text-white">{legalBasis.ditetapkan}</strong>
          </div>
          <div>
            Diundangkan &amp; Mulai Berlaku: <strong className="text-white">{legalBasis.mulai_berlaku}</strong>
          </div>
          <div>
            Batas Maksimal Honor Non-ASN: <strong className="text-white">{legalBasis.batas_maks_honor_persen}% dari Pagu BOSP</strong>
          </div>
        </div>
        <div className="bg-amber-950/60 border border-amber-500/40 rounded-md px-3 py-2 text-xs text-amber-100 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>{legalBasis.catatan_penting}</span>
        </div>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Pagu BOSP / BOS {activeTahun}</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(summary.paguTotal)}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Tahapan ARKAS: {summary.completedSteps}/{summary.totalSteps} langkah selesai
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {tahap === 'TAHUNAN' ? `Total Kertas Kerja RKAS ${activeTahun}` : `RKAS ${getTahapLabel(tahap)}`}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(displayRkas)}</div>
          <div className={`text-[11px] mt-1 font-medium ${summary.isBalanced ? 'text-emerald-700' : 'text-amber-700'}`}>
            {tahap === 'TAHUNAN'
              ? summary.isBalanced
                ? 'Seimbang 100% dengan Pagu'
                : `Selisih terhadap Pagu: ${formatRupiah(summary.selisihPaguRkas)}`
              : `Total RKAS Tahunan: ${formatRupiah(summary.totalRkas)}`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {tahap === 'TAHUNAN' ? 'Realisasi Belanja Tercatat' : `Realisasi ${getTahapLabel(tahap)}`}
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(summary.totalRealisasi)}</div>
          <div className="text-[11px] text-slate-500 mt-1">Serapan {summary.realisasiPersen.toFixed(1)}% dari RKAS</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Porsi Honorarium Non-ASN (Maks 40%)</div>
          <div className={`text-lg font-bold font-mono tabular-nums mt-1 ${summary.isHonorValid ? 'text-emerald-900' : 'text-red-700'}`}>
            {summary.honorPct.toFixed(1)}% ({formatRupiah(summary.honorTotal)})
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
            <div
              className={`h-full ${summary.isHonorValid ? 'bg-emerald-800' : 'bg-red-600'}`}
              style={{ width: `${Math.min(100, (summary.honorPct / 40) * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {[
          { key: 'tahapan' as TabKey, label: `1. 12 Tahapan ARKAS ${activeTahun}` },
          { key: 'rapor' as TabKey, label: `2. Rapor Pendidikan & RKT (${overview.raporRkt.length})` },
          { key: 'kertas_kerja' as TabKey, label: `3. Kertas Kerja RKAS (${overview.kertasKerja.length})` },
          { key: 'pengesahan' as TabKey, label: `4. Reviu & Pengesahan (${overview.pengesahan?.status_pengesahan || 'DRAFT'})` },
          {
            key: 'korelasi' as TabKey,
            label: `5. Audit Korelasi Database (${overview.auditKorelasi.error_count === 0 ? 'Sehat' : `${overview.auditKorelasi.error_count} Isu`})`,
          },
          {
            key: 'impor' as TabKey,
            label: `6. Impor Excel / PDF ARKAS`,
          },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              activeTab === tab.key
                ? 'bg-emerald-900 border-emerald-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: 12 TAHAPAN ARKAS 2026 */}
      {activeTab === 'tahapan' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Alur Penyusunan ARKAS {activeTahun} (12 Langkah Standar Kemendikdasmen)</h2>
              <p className="text-[11px] text-slate-500">
                Langkah ke-2 dikunci hanya sebagai evaluasi historis 2025 agar angka tahun 2025 tidak otomatis tersalin ke RKAS {activeTahun}.
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-200">
            {overview.tahapan.map((step) => {
              const isStep2 = step.nomor_langkah === 2;
              return (
                <div key={step.id} className="p-4 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-50/70">
                  <div className="flex items-start gap-3 max-w-3xl">
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold font-mono shrink-0 ${
                        step.status === 'SELESAI'
                          ? 'bg-emerald-900 text-white'
                          : step.status === 'PROSES'
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {step.nomor_langkah}
                    </div>
                    <div>
                      <div className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>{step.nama_langkah}</span>
                        {isStep2 && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                            Historis 2025 Saja (Carryover Diblokir)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{step.deskripsi}</p>
                      {step.catatan && (
                        <div className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1 mt-1.5 inline-block">
                          Catatan: {step.catatan}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(['BELUM', 'PROSES', 'SELESAI'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => handleUpdateTahapan(step, st)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors ${
                          step.status === st
                            ? st === 'SELESAI'
                              ? 'bg-emerald-900 border-emerald-900 text-white'
                              : st === 'PROSES'
                                ? 'bg-amber-600 border-amber-600 text-white'
                                : 'bg-slate-700 border-slate-700 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: RAPOR PENDIDIKAN & RKT 2026 */}
      {activeTab === 'rapor' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Rapor Pendidikan &amp; Rencana Kerja Tahunan (RKT) {activeTahun}</h2>
              <p className="text-xs text-slate-500">Perencanaan Berbasis Data (PBD) sebelum masuk ke Kertas Kerja RKAS.</p>
            </div>
            <button
              type="button"
              onClick={() => setShowRktForm(!showRktForm)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" /> {showRktForm ? 'Tutup Form RKT' : 'Tambah Prioritas Rapor & RKT'}
            </button>
          </div>

          {showRktForm && (
            <form onSubmit={handleAddRkt} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Indikator Rapor</label>
                  <input
                    type="text"
                    required
                    value={rktForm.kode_indikator}
                    onChange={(e) => setRktForm({ ...rktForm, kode_indikator: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                    placeholder="Contoh: A.1.1"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Dimensi Rapor Pendidikan</label>
                  <input
                    type="text"
                    required
                    value={rktForm.dimensi_rapor}
                    onChange={(e) => setRktForm({ ...rktForm, dimensi_rapor: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Prioritas PBD</label>
                  <select
                    value={rktForm.prioritas}
                    onChange={(e) => setRktForm({ ...rktForm, prioritas: e.target.value as any })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="TINGGI">TINGGI</option>
                    <option value="SEDANG">SEDANG</option>
                    <option value="RENDAH">RENDAH</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Akar Masalah</label>
                  <input
                    type="text"
                    value={rktForm.akar_masalah}
                    onChange={(e) => setRktForm({ ...rktForm, akar_masalah: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rekomendasi PBD</label>
                  <input
                    type="text"
                    value={rktForm.rekomendasi_pbd}
                    onChange={(e) => setRktForm({ ...rktForm, rekomendasi_pbd: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Program RKT {activeTahun}</label>
                  <input
                    type="text"
                    required
                    value={rktForm.program_rkt}
                    onChange={(e) => setRktForm({ ...rktForm, program_rkt: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kegiatan RKT {activeTahun}</label>
                  <input
                    type="text"
                    required
                    value={rktForm.kegiatan_rkt}
                    onChange={(e) => setRktForm({ ...rktForm, kegiatan_rkt: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowRktForm(false)} className="px-4 py-2 text-xs border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg">
                  Simpan RKT {activeTahun}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Indikator</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Dimensi &amp; Akar Masalah</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Program &amp; Kegiatan RKT {activeTahun}</th>
                  <th className="px-3 py-2.5 text-center font-semibold">Prioritas</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {overview.raporRkt.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Belum ada entri Rapor Pendidikan &amp; RKT {activeTahun} pada jenjang ini.
                    </td>
                  </tr>
                ) : (
                  overview.raporRkt.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold text-emerald-900">{r.kode_indikator}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">{r.dimensi_rapor}</div>
                        <div className="text-[11px] text-slate-500">{r.akar_masalah || r.rekomendasi_pbd || '-'}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-800">{r.program_rkt}</div>
                        <div className="text-[11px] text-slate-600">{r.kegiatan_rkt}</div>
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold">{r.prioritas}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteRkt(r.id)}
                          className="p-1.5 border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: KERTAS KERJA RKAS 2026 */}
      {activeTab === 'kertas_kerja' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Kertas Kerja RKAS ARKAS {activeTahun} (Tersinkron ke Alokasi Anggaran)</h2>
              <p className="text-xs text-slate-500">
                Setiap baris terhubung langsung dengan Kode Kegiatan SNP, Kode Rekening Belanja ARKAS {activeTahun}, dan tabel Alokasi Anggaran.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditKkId(null);
                setShowKkForm(!showKkForm);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" /> {showKkForm ? 'Tutup Form' : 'Tambah Rincian Kertas Kerja'}
            </button>
          </div>

          {showKkForm && (
            <form onSubmit={handleSaveKk} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="text-xs font-bold text-slate-900 border-b border-slate-200 pb-2">
                {editKkId ? `Edit Rincian Kertas Kerja RKAS ${activeTahun}` : `Tambah Rincian Kertas Kerja RKAS ${activeTahun}`}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Referensi Kegiatan SNP (ARKAS {activeTahun})</label>
                  <select
                    value={kkForm.kode_kegiatan_snp}
                    onChange={(e) => handleSelectSnp(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {overview.referensi.kegiatanSnp.map((k) => (
                      <option key={k.kode} value={k.kode}>
                        {k.kode} — {k.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Belanja (Komponen Juknis 2026)</label>
                  <select
                    value={kkForm.kategori_id}
                    onChange={(e) => setKkForm({ ...kkForm, kategori_id: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {kategoris.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.kode_kategori} — {k.nama_kategori}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kaitkan dengan Program RKT (Opsional)</label>
                  <select
                    value={kkForm.rkt_id}
                    onChange={(e) => setKkForm({ ...kkForm, rkt_id: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Tidak ditautkan --</option>
                    {overview.raporRkt.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.kode_indikator} — {r.program_rkt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Referensi Kode Rekening Belanja ARKAS</label>
                  <select
                    value={kkForm.kode_rekening}
                    onChange={(e) => handleSelectRekening(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-mono"
                  >
                    {overview.referensi.rekeningBelanja.map((r) => (
                      <option key={r.kode} value={r.kode}>
                        {r.kode} — {r.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Sumber Dana</label>
                  <input
                    type="text"
                    value={kkForm.sumber_dana}
                    onChange={(e) => setKkForm({ ...kkForm, sumber_dana: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Uraian Belanja / Rincian Spesifikasi</label>
                  <input
                    type="text"
                    required
                    value={kkForm.uraian_belanja}
                    onChange={(e) => setKkForm({ ...kkForm, uraian_belanja: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    placeholder="Contoh: Modul Belajar Paket C & ATK Tutorial"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kkForm.is_honor}
                      onChange={(e) => setKkForm({ ...kkForm, is_honor: e.target.checked })}
                    />
                    Termasuk Belanja Honorarium Non-ASN (Batas 40%)
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Volume</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={kkForm.volume}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      const tw = recalcTriwulan(v, kkForm.harga_satuan);
                      setKkForm({
                        ...kkForm,
                        volume: v,
                        triwulan_1: tw.tw1,
                        triwulan_2: tw.tw2,
                        triwulan_3: tw.tw3,
                        triwulan_4: tw.tw4,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Satuan</label>
                  <input
                    type="text"
                    required
                    value={kkForm.satuan}
                    onChange={(e) => setKkForm({ ...kkForm, satuan: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    placeholder="Paket / OB / Eks"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Harga Satuan (Rp)</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={kkForm.harga_satuan}
                    onChange={(e) => {
                      const h = Number(e.target.value);
                      const tw = recalcTriwulan(kkForm.volume, h);
                      setKkForm({
                        ...kkForm,
                        harga_satuan: h,
                        triwulan_1: tw.tw1,
                        triwulan_2: tw.tw2,
                        triwulan_3: tw.tw3,
                        triwulan_4: tw.tw4,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">
                  Total Anggaran Baris Ini:{' '}
                  <strong className="font-mono text-emerald-900">
                    {formatRupiah(Math.round(kkForm.volume * kkForm.harga_satuan))}
                  </strong>
                </span>
                <span className="text-slate-500 font-mono">
                  TW1: {formatRupiah(kkForm.triwulan_1)} · TW2: {formatRupiah(kkForm.triwulan_2)} · TW3: {formatRupiah(kkForm.triwulan_3)} · TW4: {formatRupiah(kkForm.triwulan_4)}
                </span>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowKkForm(false);
                    setEditKkId(null);
                  }}
                  className="px-4 py-2 text-xs border border-slate-300 rounded-lg"
                >
                  Batal
                </button>
                <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg">
                  {editKkId ? 'Simpan Perubahan' : 'Simpan & Sinkronkan ke Alokasi'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Kode SNP &amp; Rekening</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Kegiatan &amp; Uraian Belanja</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Vol × Harga</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Anggaran RKAS</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Realisasi BKU</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Sisa Pagu</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {overview.kertasKerja.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      <ClipboardList className="w-5 h-5 mx-auto mb-1 text-slate-400" />
                      Belum ada baris Kertas Kerja ARKAS {activeTahun}. Klik &ldquo;Tambah Rincian Kertas Kerja&rdquo; di atas.
                    </td>
                  </tr>
                ) : (
                  overview.kertasKerja.map((kk) => {
                    const sisaPagu =
                      kk.sisa_pagu !== undefined
                        ? kk.sisa_pagu
                        : Number(kk.total_anggaran || 0) - Number(kk.realisasi_trx || 0);
                    return (
                      <tr key={kk.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono">
                          <div className="font-bold text-slate-900">{kk.kode_kegiatan_snp}</div>
                          <div className="text-[11px] text-slate-500">{kk.kode_rekening}</div>
                          {kk.is_honor === 1 && (
                            <span className="inline-block mt-0.5 text-[10px] font-sans font-semibold px-1.5 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded">
                              Honor Non-ASN
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">{kk.nama_kegiatan}</div>
                          <div className="text-[11px] text-slate-600">{kk.uraian_belanja}</div>
                          <div className="text-[10px] text-slate-400">
                            {kk.kode_kategori} {kk.nama_kategori}
                            {kk.kode_indikator ? ` · RKT ${kk.kode_indikator}` : ''}
                            {kk.kode_anggaran ? ` · Pos ${kk.kode_anggaran}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                          {kk.volume} {kk.satuan} × {formatRupiah(kk.harga_satuan)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                          {formatRupiah(kk.total_anggaran)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-emerald-900 whitespace-nowrap">
                          {formatRupiah(kk.realisasi_trx || 0)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap ${
                            sisaPagu < 0 ? 'text-rose-700' : 'text-slate-800'
                          }`}
                        >
                          {formatRupiah(sisaPagu)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onRealize && (
                              <button
                                type="button"
                                disabled={realizingId === kk.id}
                                onClick={() => handleRealizeKk(kk)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#3B449B] hover:bg-[#2F3782] text-white rounded whitespace-nowrap shrink-0 disabled:opacity-50"
                                title="Catat pengeluaran langsung dari baris ARKAS ini"
                              >
                                <ArrowUpRight className="w-3 h-3" />
                                {realizingId === kk.id ? 'Menyiapkan...' : 'Realisasikan'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleEditKk(kk)}
                              className="p-1.5 border border-slate-200 rounded hover:bg-slate-100"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteKk(kk.id)}
                              className="p-1.5 border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="bg-emerald-50 border-t border-emerald-200 font-bold text-emerald-950">
                <tr>
                  <td colSpan={3} className="px-3 py-2.5 text-right">
                    TOTAL KERTAS KERJA ARKAS {activeTahun}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatRupiah(summary.totalRkas)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{formatRupiah(summary.totalRealisasi)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {formatRupiah(summary.totalRkas - summary.totalRealisasi)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: REVIU & PENGESAHAN DINAS KABUPATEN */}
      {activeTab === 'pengesahan' && (
        <form onSubmit={handleSavePengesahan} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5 max-w-4xl">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Pengajuan Reviu &amp; Pengesahan RKAS {activeTahun} (Dinas Pendidikan Kabupaten)</h2>
            <p className="text-xs text-slate-500 mt-1">
              Sistem memblokir status <span className="font-semibold">DISAHKAN</span> apabila total RKAS tidak seimbang dengan Pagu atau Honorarium Non-ASN melebihi 40%.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className={`p-3 rounded-lg border ${summary.isBalanced ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
              <div className="font-bold">1. Keseimbangan Pagu vs RKAS</div>
              <div className="mt-1">{summary.isBalanced ? 'Memenuhi syarat (Selisih Rp 0)' : `Selisih ${formatRupiah(summary.selisihPaguRkas)}`}</div>
            </div>
            <div className={`p-3 rounded-lg border ${summary.isHonorValid ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-300 text-red-900'}`}>
              <div className="font-bold">2. Batas Honor Non-ASN (≤40%)</div>
              <div className="mt-1">Saat ini: {summary.honorPct.toFixed(1)}% ({summary.isHonorValid ? 'Memenuhi' : 'Melebihi 40%'})</div>
            </div>
            <div className={`p-3 rounded-lg border ${summary.step2IsolationOk ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-300 text-red-900'}`}>
              <div className="font-bold">3. Isolasi Ketentuan 2025</div>
              <div className="mt-1">{summary.step2IsolationOk ? 'Aktif (Berbasis Juknis 2026)' : 'Perlu verifikasi'}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Status Pengesahan RKAS {activeTahun}</label>
              <select
                value={pengesahanForm.status_pengesahan}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, status_pengesahan: e.target.value as any })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="MENUNGGU_REVIU">MENUNGGU_REVIU</option>
                <option value="REVISI">REVISI</option>
                <option value="DISAHKAN">DISAHKAN</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Pengesahan Dinas / SK RKAS</label>
              <input
                type="text"
                value={pengesahanForm.nomor_pengesahan}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, nomor_pengesahan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                placeholder={`421.9/ARKAS-BOSP/${activeTahun}/...`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Pengajuan</label>
              <input
                type="date"
                value={pengesahanForm.tanggal_pengajuan}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, tanggal_pengajuan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Pengesahan</label>
              <input
                type="date"
                value={pengesahanForm.tanggal_pengesahan}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, tanggal_pengesahan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tim Peninjau / Dinas Pendidikan Kabupaten</label>
              <input
                type="text"
                value={pengesahanForm.peninjau_dinas}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, peninjau_dinas: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Catatan Reviu / Verifikasi</label>
              <textarea
                rows={3}
                value={pengesahanForm.catatan_reviu}
                onChange={(e) => setPengesahanForm({ ...pengesahanForm, catatan_reviu: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg">
              Simpan Status Pengesahan RKAS {activeTahun}
            </button>
          </div>
        </form>
      )}

      {/* TAB 5: AUDIT KORELASI DATABASE LINTAS TABEL */}
      {activeTab === 'korelasi' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <DbIcon className="w-5 h-5 text-emerald-900" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">Verifikasi Ulang &amp; Audit Korelasi Database Lintas Tabel</h2>
                <p className="text-xs text-slate-500">
                  Memeriksa integritas Profil, Pagu ↔ Alokasi ↔ ARKAS {activeTahun}, Batas Honor ≤40%, Pencairan ↔ BKU, BKU = Kas + Bank, Bukti/Kwitansi, dan Tutor/Ustadz ↔ SK 1:1.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={repairing}
                onClick={() => handleRepairKorelasi(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-800 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-50"
              >
                <Wrench className="w-3.5 h-3.5" />
                {repairing ? 'Menyinkronkan...' : 'Sinkronkan Jenjang Aktif'}
              </button>
              <button
                type="button"
                disabled={repairing}
                onClick={() => handleRepairKorelasi(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Sinkronkan Semua Jenjang
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {allAudits.map((aud, audIdx) => (
              <div key={`${aud.jenjang_id}-${audIdx}`} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold px-2 py-0.5 bg-slate-200 text-slate-800 rounded">
                      {aud.jenjang_kode}
                    </span>
                    <span className="text-sm font-bold text-slate-900">{aud.jenjang_nama}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    {aud.metrics && (
                      <span className="font-mono text-slate-600">
                        BKU: {formatRupiah(aud.metrics.saldoBku)} (Kas {formatRupiah(aud.metrics.saldoKas)} + Bank {formatRupiah(aud.metrics.saldoBank)})
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-0.5 rounded font-bold ${
                        aud.sehat
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {aud.sehat ? 'KORELASI SEHAT' : `${aud.error_count} ERROR`}
                    </span>
                  </div>
                </div>
                <div className="divide-y divide-slate-100">
                  {aud.checks.map((chk, chkIdx) => {
                    const st = String(chk.status || '').toUpperCase();
                    const isPass = st === 'PASS' || st === 'VALID';
                    const isWarn = st === 'WARN' || st === 'PERINGATAN';
                    return (
                    <div key={`${chk.kode}-${chkIdx}`} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-slate-500 mr-2">[{chk.kode}]</span>
                        <span className="font-semibold text-slate-900">{chk.judul}</span>
                        <div className="text-[11px] text-slate-600 mt-0.5">{chk.detail}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
                          isPass
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : isWarn
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-red-50 text-red-800 border border-red-200'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: IMPOR EXCEL / PDF ARKAS 4 */}
      {activeTab === 'impor' && (
        <ArkasImportPanel
          activeJenjang={activeJenjang}
          activeTahun={activeTahun}
          onSynced={() => {
            load();
            onChanged?.();
          }}
          onOpenKertasKerja={() => setActiveTab('kertas_kerja')}
          onNavigate={onNavigate}
          onQuickPrintAll={onQuickPrintAll}
        />
      )}
    </div>
  );
}
