import React, { useEffect, useState } from 'react';
import {
  Save,
  RotateCcw,
  FileText,
  Printer,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Indent,
  CheckCircle2,
  XCircle,
  X,
  RefreshCw,
  Award,
  Landmark,
  Laptop,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatRupiah } from '../lib/format';
import type { JenjangInfo, ProfilMadrasah, SkLembagaJenis, SkLembagaRow, SkMassalStatus, SkUstadzRow, SpjBlock, SpjBlockType } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import { ProtectedImage, ProtectedPdfFrame } from './ProtectedMedia';

const BULAN_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function fmtTanggalIndo(iso: string | undefined, fallbackTahun = getApiTahun()): string {
  if (!iso) return `01 Juli ${fallbackTahun}`;
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${String(parseInt(m[3], 10)).padStart(2, '0')} ${BULAN_ID[parseInt(m[2], 10) - 1] || m[2]} ${m[1]}`;
}

function splitYayasanTitle(raw?: string): { line1: string; line2: string } {
  const clean = (raw || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”').trim();
  const m = clean.match(/^(.*?)\s*([“"][^”"]+[”"])\s*$/);
  if (m && m[1].trim() && m[2].trim()) {
    return { line1: m[1].trim().toUpperCase(), line2: m[2].trim().toUpperCase() };
  }
  return { line1: clean.toUpperCase(), line2: '' };
}

type ActiveTab = 'USTADZ' | 'BENDAHARA' | 'OPERATOR_DAPODIK_EMIS';

interface Props {
  initialUstadzId?: number | null;
  activeJenjang?: JenjangInfo;
}

export default function SkUstadzView({ initialUstadzId, activeJenjang }: Props) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const [activeTab, setActiveTab] = useState<ActiveTab>('USTADZ');
  const [rows, setRows] = useState<SkUstadzRow[]>([]);
  const [skLembagaList, setSkLembagaList] = useState<SkLembagaRow[]>([]);
  const [profil, setProfil] = useState<ProfilMadrasah | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  const [meta, setMeta] = useState({
    nomor_sk: '',
    tanggal_sk: `${tahun}-07-01`,
    tmt_mulai: `${tahun}-07-01`,
    berlaku_sampai: `30 Juni ${tahun + 1}`,
    tempat_lahir: '',
    tanggal_lahir: '',
    pendidikan_terakhir: '',
    tugas_mengajar: '',
    gaji_pokok: 0,
    tunjangan: 0,
    nomor_surat_usulan: '',
    tembusanText: '',
    judul: 'PENGANGKATAN GURU TIDAK TETAP',
  });

  const [lembagaMeta, setLembagaMeta] = useState({
    nama_petugas: '',
    nip_nik: '',
    tempat_lahir: '',
    tanggal_lahir: '',
    pendidikan_terakhir: '',
    jabatan_tugas: '',
    nomor_sk: '',
    tanggal_sk: `${tahun}-07-01`,
    tmt_mulai: `${tahun}-07-01`,
    berlaku_sampai: `30 Juni ${tahun + 1}`,
    honor_bulanan: 0,
    tembusanText: '',
    judul: '',
  });

  const [blocks, setBlocks] = useState<SpjBlock[]>([]);
  const [lembagaBlocks, setLembagaBlocks] = useState<SpjBlock[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [dirtyUstadz, setDirtyUstadz] = useState(false);
  const [dirtyLembaga, setDirtyLembaga] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [massalStatus, setMassalStatus] = useState<SkMassalStatus | null>(null);
  const [massalOpen, setMassalOpen] = useState(false);
  const [massalSaving, setMassalSaving] = useState(false);
  const [massalForm, setMassalForm] = useState({
    mode: 'MISSING_ONLY' as 'MISSING_ONLY' | 'UPDATE_NON_CUSTOM' | 'ALL',
    tanggal_sk: `${tahun}-07-01`,
    tmt_mulai: `${tahun}-07-01`,
    berlaku_sampai: `30 Juni ${tahun + 1}`,
    nomor_surat_usulan: '',
    nomor_sk_prefix: '',
    sync_honor_gaji: true,
  });

  const applySelectedRow = (row: SkUstadzRow) => {
    setActiveId(row.id);
    setMeta({
      nomor_sk: row.nomor_sk || '',
      tanggal_sk: row.tanggal_sk || `${tahun}-07-01`,
      tmt_mulai: row.tmt_mulai || `${tahun}-07-01`,
      berlaku_sampai: row.berlaku_sampai || `30 Juni ${tahun + 1}`,
      tempat_lahir: row.tempat_lahir || '',
      tanggal_lahir: row.tanggal_lahir || '',
      pendidikan_terakhir: row.pendidikan_terakhir || '',
      tugas_mengajar: row.tugas_mengajar || row.jabatan || '',
      gaji_pokok: Number(row.gaji_pokok ?? row.honor_bulanan ?? 0),
      tunjangan: Number(row.tunjangan ?? 0),
      nomor_surat_usulan: row.nomor_surat_usulan || '',
      tembusanText: (row.tembusan || []).join('\n'),
      judul: row.judul || 'PENGANGKATAN GURU TIDAK TETAP',
    });
    setBlocks(structuredClone(row.blocks || []));
    setSelectedBlockId(row.blocks?.[0]?.id || null);
    setDirtyUstadz(false);
  };

  const applySelectedLembaga = (row: SkLembagaRow) => {
    setLembagaMeta({
      nama_petugas: row.nama_petugas || '',
      nip_nik: row.nip_nik || '',
      tempat_lahir: row.tempat_lahir || '',
      tanggal_lahir: row.tanggal_lahir || '',
      pendidikan_terakhir: row.pendidikan_terakhir || '',
      jabatan_tugas: row.jabatan_tugas || '',
      nomor_sk: row.nomor_sk || '',
      tanggal_sk: row.tanggal_sk || `${tahun}-07-01`,
      tmt_mulai: row.tmt_mulai || `${tahun}-07-01`,
      berlaku_sampai: row.berlaku_sampai || `30 Juni ${tahun + 1}`,
      honor_bulanan: Number(row.honor_bulanan || 0),
      tembusanText: (row.tembusan || []).join('\n'),
      judul: row.judul || '',
    });
    setLembagaBlocks(structuredClone(row.blocks || []));
    setSelectedBlockId(row.blocks?.[0]?.id || null);
    setDirtyLembaga(false);
  };

  const [repairingDb, setRepairingDb] = useState(false);

  const loadAll = async (preferSkId?: number | null, preferUstadzId?: number | null) => {
    setLoading(true);
    setError('');
    try {
      const [skRes, lembagaRes, profRes, mRes] = await Promise.allSettled([
        apiFetch<SkUstadzRow[]>('/api/sk-ustadz'),
        apiFetch<SkLembagaRow[]>('/api/sk-lembaga'),
        apiFetch<ProfilMadrasah>('/api/profil'),
        apiFetch<SkMassalStatus>('/api/sk-ustadz/massal-status'),
      ]);

      const errs: string[] = [];
      const skList = skRes.status === 'fulfilled' ? skRes.value : [];
      if (skRes.status === 'rejected') errs.push(skRes.reason?.message || 'Gagal memuat SK Guru.');
      const skLembaga = lembagaRes.status === 'fulfilled' ? lembagaRes.value : [];
      if (lembagaRes.status === 'rejected') errs.push(lembagaRes.reason?.message || 'Gagal memuat SK Lembaga.');
      if (profRes.status === 'fulfilled') setProfil(profRes.value);
      if (mRes.status === 'fulfilled') setMassalStatus(mRes.value);

      setRows(skList);
      setSkLembagaList(skLembaga);
      if (errs.length > 0) setError(errs.join(' · '));

      let target: SkUstadzRow | undefined;
      if (preferSkId) target = skList.find((r) => r.id === preferSkId);
      if (!target && preferUstadzId) target = skList.find((r) => r.ustadz_id === preferUstadzId);
      if (!target && activeId) target = skList.find((r) => r.id === activeId);
      if (!target) target = skList[0];
      if (target) applySelectedRow(target);

      const currentJenis: SkLembagaJenis = activeTab === 'OPERATOR_DAPODIK_EMIS' ? 'OPERATOR_DAPODIK_EMIS' : 'BENDAHARA';
      const targetLembaga = skLembaga.find((x) => x.jenis_sk === currentJenis) || skLembaga[0];
      if (targetLembaga && activeTab !== 'USTADZ') {
        applySelectedLembaga(targetLembaga);
      }
    } catch (ex: any) {
      setError(ex.message || 'Gagal memuat daftar SK Pengangkatan.');
    } finally {
      setLoading(false);
    }
  };

  const handleRepairDb = async () => {
    setRepairingDb(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ message: string }>('/api/backup/repair-db', { method: 'POST' });
      setNotice(res.message || 'Database berhasil diperbaiki.');
      await loadAll(activeId, initialUstadzId);
    } catch (ex: any) {
      setError(ex?.message || 'Gagal memperbaiki database.');
    } finally {
      setRepairingDb(false);
    }
  };

  useEffect(() => {
    if (initialUstadzId) setActiveTab('USTADZ');
    loadAll(null, initialUstadzId);
  }, [initialUstadzId]);

  const handleSwitchTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setNotice('');
    setError('');
    if (tab === 'USTADZ') {
      const cur = rows.find((r) => r.id === activeId) || rows[0];
      if (cur) applySelectedRow(cur);
    } else {
      const item = skLembagaList.find((x) => x.jenis_sk === tab);
      if (item) applySelectedLembaga(item);
    }
  };

  const activeSk = rows.find((r) => r.id === activeId) || null;
  const activeLembagaSk = activeTab !== 'USTADZ' ? skLembagaList.find((x) => x.jenis_sk === activeTab) || null : null;

  const isLembagaTab = activeTab !== 'USTADZ';
  const currentBlocks = isLembagaTab ? lembagaBlocks : blocks;
  const setCurrentBlocks = (updater: (prev: SpjBlock[]) => SpjBlock[]) => {
    if (isLembagaTab) {
      setLembagaBlocks(updater);
      setDirtyLembaga(true);
    } else {
      setBlocks(updater);
      setDirtyUstadz(true);
    }
  };

  const updateMetaField = <K extends keyof typeof meta>(key: K, value: (typeof meta)[K]) => {
    setMeta((prev) => ({ ...prev, [key]: value }));
    setDirtyUstadz(true);
  };

  const updateLembagaMetaField = <K extends keyof typeof lembagaMeta>(key: K, value: (typeof lembagaMeta)[K]) => {
    setLembagaMeta((prev) => ({ ...prev, [key]: value }));
    setDirtyLembaga(true);
  };

  const updateBlock = (id: string, patch: Partial<SpjBlock>) => {
    setCurrentBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const moveBlock = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= currentBlocks.length) return;
    setCurrentBlocks((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const deleteBlock = (id: string) => {
    setCurrentBlocks((prev) => prev.filter((b) => b.id !== id));
    if (selectedBlockId === id) setSelectedBlockId(null);
  };

  const addBlock = (type: SpjBlockType) => {
    const newId = `sk_blk_${Date.now()}`;
    const newBlock: SpjBlock =
      type === 'heading'
        ? { id: newId, type: 'heading', text: 'JUDUL BAGIAN BARU', align: 'center', bold: true, fontSize: 11 }
        : type === 'subheading'
        ? { id: newId, type: 'subheading', text: 'Subjudul Baru', align: 'left', bold: true, fontSize: 10.5 }
        : type === 'bullet'
        ? { id: newId, type: 'bullet', text: 'Poin ketentuan baru...', align: 'justify', fontSize: 10 }
        : type === 'kv'
        ? { id: newId, type: 'kv', label: 'Keterangan', text: 'Isi keterangan...', align: 'left', fontSize: 10 }
        : { id: newId, type: 'paragraph', text: 'Paragraf naskah SK baru...', align: 'justify', indent: false, fontSize: 10 };

    setCurrentBlocks((prev) => {
      const insertAt = selectedBlockId ? prev.findIndex((b) => b.id === selectedBlockId) + 1 : prev.length;
      const next = [...prev];
      next.splice(insertAt > 0 ? insertAt : prev.length, 0, newBlock);
      return next;
    });
    setSelectedBlockId(newId);
  };

  const saveCurrentUstadzSk = async (regenerateFromMeta = false): Promise<SkUstadzRow | null> => {
    if (!activeSk) return null;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const tembusan = meta.tembusanText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await apiFetch<SkUstadzRow>(`/api/sk-ustadz/${activeSk.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nomor_sk: meta.nomor_sk,
          tanggal_sk: meta.tanggal_sk,
          tmt_mulai: meta.tmt_mulai,
          berlaku_sampai: meta.berlaku_sampai,
          tempat_lahir: meta.tempat_lahir,
          tanggal_lahir: meta.tanggal_lahir,
          pendidikan_terakhir: meta.pendidikan_terakhir,
          tugas_mengajar: meta.tugas_mengajar,
          gaji_pokok: Number(meta.gaji_pokok || 0),
          tunjangan: Number(meta.tunjangan || 0),
          nomor_surat_usulan: meta.nomor_surat_usulan,
          tembusan,
          judul: meta.judul,
          blocks: regenerateFromMeta ? undefined : blocks,
          regenerateBlocks: regenerateFromMeta,
        }),
      });
      setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      applySelectedRow(updated);
      setNotice(
        regenerateFromMeta
          ? `Metadata SK Yayasan "${updated.nama_ustadz}" diterapkan ke format resmi.`
          : `Perubahan SK Yayasan "${updated.nama_ustadz}" (${updated.nomor_sk}) tersimpan.`
      );
      return updated;
    } catch (ex: any) {
      setError(ex.message || 'Gagal menyimpan SK Ustadz.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const saveCurrentLembagaSk = async (regenerateFromMeta = false): Promise<SkLembagaRow | null> => {
    if (!isLembagaTab) return null;
    const jenis = activeTab as SkLembagaJenis;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const tembusan = lembagaMeta.tembusanText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await apiFetch<SkLembagaRow>(`/api/sk-lembaga/${jenis}`, {
        method: 'PUT',
        body: JSON.stringify({
          nama_petugas: lembagaMeta.nama_petugas,
          nip_nik: lembagaMeta.nip_nik,
          tempat_lahir: lembagaMeta.tempat_lahir,
          tanggal_lahir: lembagaMeta.tanggal_lahir,
          pendidikan_terakhir: lembagaMeta.pendidikan_terakhir,
          jabatan_tugas: lembagaMeta.jabatan_tugas,
          nomor_sk: lembagaMeta.nomor_sk,
          tanggal_sk: lembagaMeta.tanggal_sk,
          tmt_mulai: lembagaMeta.tmt_mulai,
          berlaku_sampai: lembagaMeta.berlaku_sampai,
          honor_bulanan: Number(lembagaMeta.honor_bulanan || 0),
          tembusan,
          judul: lembagaMeta.judul,
          blocks: regenerateFromMeta ? undefined : lembagaBlocks,
          regenerateBlocks: regenerateFromMeta,
        }),
      });
      setSkLembagaList((prev) => {
        const exists = prev.some((x) => x.jenis_sk === updated.jenis_sk);
        return exists ? prev.map((x) => (x.jenis_sk === updated.jenis_sk ? updated : x)) : [...prev, updated];
      });
      applySelectedLembaga(updated);
      const label = jenis === 'BENDAHARA' ? 'SK Bendahara' : 'SK Operator Dapodik / EMIS';
      setNotice(
        regenerateFromMeta
          ? `Metadata ${label} diterapkan ke template resmi Kepala Lembaga.`
          : `Perubahan ${label} (${updated.nomor_sk}) tersimpan.`
      );
      return updated;
    } catch (ex: any) {
      setError(ex.message || 'Gagal menyimpan SK Lembaga.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleResetTemplate = async () => {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      if (isLembagaTab) {
        const jenis = activeTab as SkLembagaJenis;
        const updated = await apiFetch<SkLembagaRow>(`/api/sk-lembaga/${jenis}/reset`, { method: 'POST' });
        setSkLembagaList((prev) => prev.map((x) => (x.jenis_sk === updated.jenis_sk ? updated : x)));
        applySelectedLembaga(updated);
        setNotice(`Format ${jenis === 'BENDAHARA' ? 'SK Bendahara' : 'SK Operator Dapodik/EMIS'} dikembalikan ke template standar.`);
      } else if (activeSk) {
        const updated = await apiFetch<SkUstadzRow>(`/api/sk-ustadz/${activeSk.id}/reset`, { method: 'POST' });
        setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        applySelectedRow(updated);
        setNotice(`Naskah SK Yayasan "${updated.nama_ustadz}" dikembalikan ke template standar.`);
      }
    } catch (ex: any) {
      setError(ex.message || 'Gagal mereset template SK.');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateAll = async () => {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const [resU, resL] = await Promise.all([
        apiFetch<{ created: number; rows: SkUstadzRow[] }>('/api/sk-ustadz/generate-all', { method: 'POST' }),
        apiFetch<{ created: number; rows: SkLembagaRow[] }>('/api/sk-lembaga/sync', { method: 'POST' }),
      ]);
      setRows(resU.rows);
      setSkLembagaList(resL.rows);
      if (activeTab === 'USTADZ') {
        const found = (activeId && resU.rows.find((r) => r.id === activeId)) || resU.rows[0];
        if (found) applySelectedRow(found);
      } else {
        const foundL = resL.rows.find((x) => x.jenis_sk === activeTab);
        if (foundL) applySelectedLembaga(foundL);
      }
      setNotice(
        resU.created + resL.created > 0
          ? `Sinkronisasi selesai: ${resU.created} SK Yayasan Guru/Ustadz dan ${resL.created} SK Lembaga baru dibuat otomatis.`
          : `Semua SK Guru/Ustadz, SK Bendahara, dan SK Operator untuk Tahun ${tahun} sudah sinkron.`
      );
      apiFetch<SkMassalStatus>('/api/sk-ustadz/massal-status').then(setMassalStatus).catch(() => {});
    } catch (ex: any) {
      setError(ex.message || 'Gagal sinkronisasi SK otomatis.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenMassal = async () => {
    setError('');
    setMassalOpen(true);
    try {
      const mStatus = await apiFetch<SkMassalStatus>('/api/sk-ustadz/massal-status');
      setMassalStatus(mStatus);
    } catch {
      // keep existing status
    }
  };

  const handleIssueMassal = async (e: React.FormEvent) => {
    e.preventDefault();
    setMassalSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        created: number;
        updated: number;
        skipped_custom: number;
        lembaga_created: number;
        status: SkMassalStatus;
        rows: SkUstadzRow[];
      }>('/api/sk-ustadz/issue-massal', {
        method: 'POST',
        body: JSON.stringify(massalForm),
      });
      setRows(res.rows);
      setMassalStatus(res.status);
      if (activeTab === 'USTADZ') {
        const found = (activeId && res.rows.find((r) => r.id === activeId)) || res.rows[0];
        if (found) applySelectedRow(found);
      }
      setMassalOpen(false);
      setNotice(
        `Penerbitan SK Massal selesai: ${res.created} SK baru diterbitkan, ${res.updated} SK otomatis diperbarui, ${res.skipped_custom} SK editan manual tetap dipertahankan.`
      );
    } catch (ex: any) {
      setError(ex.message || 'Gagal menerbitkan SK massal.');
    } finally {
      setMassalSaving(false);
    }
  };

  const triggerWordDownload = async (url: string, fallbackName: string) => {
    setDownloading(true);
    setError('');
    try {
      if (isLembagaTab && dirtyLembaga) {
        await saveCurrentLembagaSk(false);
      } else if (!isLembagaTab && dirtyUstadz && activeSk) {
        await saveCurrentUstadzSk(false);
      }
      await downloadAuthFile(withJenjang(url), fallbackName);
    } catch (ex: any) {
      setError(ex.message);
    } finally {
      setDownloading(false);
    }
  };

  const openPdfPreview = async (url: string, title: string) => {
    setError('');
    try {
      if (isLembagaTab && dirtyLembaga) {
        await saveCurrentLembagaSk(false);
      } else if (!isLembagaTab && dirtyUstadz && activeSk) {
        await saveCurrentUstadzSk(false);
      }
      setPreviewTitle(title);
      setPreviewPdfUrl(withJenjang(`${url}?t=${Date.now()}`));
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const filteredRows = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.nama_ustadz.toLowerCase().includes(q) ||
      r.nomor_sk.toLowerCase().includes(q) ||
      (r.tugas_mengajar || r.jabatan || '').toLowerCase().includes(q)
    );
  });

  const selectedBlock = currentBlocks.find((b) => b.id === selectedBlockId) || null;
  const yayasanTitle = splitYayasanTitle(profil?.nama_yayasan);

  const renderBlockToolbarAndPaper = (isYayasanDocument: boolean) => {
    const tembusanLines = (isYayasanDocument ? meta.tembusanText : lembagaMeta.tembusanText)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const activeTanggalSk = isYayasanDocument ? meta.tanggal_sk : lembagaMeta.tanggal_sk;

    return (
      <>
        {/* Toolbar Editor Format Naskah */}
        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => addBlock('paragraph')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" /> Paragraf
              </button>
              <button
                type="button"
                onClick={() => addBlock('subheading')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" /> Subjudul
              </button>
              <button
                type="button"
                onClick={() => addBlock('bullet')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" /> Poin
              </button>
              <button
                type="button"
                onClick={() => addBlock('kv')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" /> Baris Data
              </button>
            </div>
            <div className="text-[11px] font-mono text-slate-500">
              {(isYayasanDocument ? activeSk?.is_custom : activeLembagaSk?.is_custom)
                ? 'Mode: Naskah Diedit Manual'
                : 'Mode: Template Resmi Otomatis'}
            </div>
          </div>

          {selectedBlock ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500 font-medium mr-1">Format Blok Terpilih:</span>
              <button
                type="button"
                onClick={() => updateBlock(selectedBlock.id, { bold: !selectedBlock.bold })}
                className={`p-1.5 rounded border ${
                  selectedBlock.bold ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                }`}
                title="Tebal"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateBlock(selectedBlock.id, { italic: !selectedBlock.italic })}
                className={`p-1.5 rounded border ${
                  selectedBlock.italic ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                }`}
                title="Miring"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateBlock(selectedBlock.id, { underline: !selectedBlock.underline })}
                className={`p-1.5 rounded border ${
                  selectedBlock.underline ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                }`}
                title="Garis Bawah"
              >
                <Underline className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => updateBlock(selectedBlock.id, { indent: !selectedBlock.indent })}
                className={`p-1.5 rounded border ${
                  selectedBlock.indent ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                }`}
                title="Indentasi Baris Pertama"
              >
                <Indent className="w-3.5 h-3.5" />
              </button>
              <div className="h-4 w-px bg-slate-200 mx-1" />
              {(['left', 'center', 'right', 'justify'] as const).map((al) => {
                const Icon = al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : al === 'right' ? AlignRight : AlignJustify;
                return (
                  <button
                    key={al}
                    type="button"
                    onClick={() => updateBlock(selectedBlock.id, { align: al })}
                    className={`p-1.5 rounded border ${
                      (selectedBlock.align || 'left') === al
                        ? 'bg-emerald-900 text-white border-emerald-900'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                    title={`Rata ${al}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
              <select
                value={selectedBlock.fontSize || 10}
                onChange={(e) => updateBlock(selectedBlock.id, { fontSize: Number(e.target.value) })}
                className="ml-1 px-2 py-1 border border-slate-300 rounded bg-white font-mono text-xs"
              >
                {[9.5, 10, 10.5, 11, 12, 13, 14].map((sz) => (
                  <option key={sz} value={sz}>
                    {sz} pt
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="text-xs text-slate-500">Klik baris teks di bawah untuk menyunting isi &amp; format SK sebelum diekspor ke Word / PDF.</div>
          )}
        </div>

        {/* Kertas F4 Live Editor */}
        <div className="bg-slate-200/70 border border-slate-300 rounded-lg p-4 md:p-8 overflow-x-auto">
          <div
            className="bg-white mx-auto max-w-[820px] min-h-[1040px] shadow-sm p-8 md:p-12 space-y-2 border border-slate-300"
            style={{ fontFamily: 'Georgia, Cambria, "Times New Roman", serif' }}
          >
            {/* KOP SURAT: Kop Yayasan untuk SK Guru/Ustadz, Kop Lembaga untuk SK Bendahara & Operator */}
            {profil &&
              (isYayasanDocument ? (
                profil.kop_yayasan_path || profil.kop_surat_path ? (
                  <div className="pb-2 mb-4 flex justify-center">
                    <ProtectedImage
                      src={`/storage/${profil.kop_yayasan_path || profil.kop_surat_path}`}
                      alt="Kop Surat Yayasan"
                      className="max-h-32 w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="border-b-4 border-double border-slate-900 pb-3 mb-4 flex items-center gap-4">
                    {profil.logo_path && (
                      <ProtectedImage
                        src={`/storage/${profil.logo_path}`}
                        alt="Logo Yayasan"
                        className="w-16 h-16 object-contain shrink-0"
                      />
                    )}
                    <div className="flex-1 text-center">
                      <div className="text-base font-bold tracking-wide uppercase leading-tight">{yayasanTitle.line1}</div>
                      {yayasanTitle.line2 && (
                        <div className="text-base font-bold tracking-wide uppercase leading-tight">{yayasanTitle.line2}</div>
                      )}
                      <div className="text-[11px] font-semibold text-slate-800 mt-1">
                        Akta Notaris: {profil.akta_notaris || 'No. 4/2016'} | SK Kemenkumham RI: {profil.sk_kemenkumham || 'AHU-0023927.AH.01.04.Tahun 2015'}
                      </div>
                      <div className="text-[11px] italic text-slate-700">
                        Alamat: {profil.alamat_yayasan || `${profil.alamat}, ${profil.desa}, ${profil.kecamatan}, ${profil.kabupaten}`} | Telp.{' '}
                        {profil.telepon_yayasan || profil.telepon || '-'}
                      </div>
                    </div>
                  </div>
                )
              ) : profil.kop_surat_path ? (
                <div className="pb-2 mb-4 flex justify-center">
                  <ProtectedImage
                    src={`/storage/${profil.kop_surat_path}`}
                    alt="Kop Surat Lembaga"
                    className="max-h-32 w-full object-contain"
                  />
                </div>
              ) : (
                <div className="border-b-4 border-double border-slate-900 pb-3 mb-4 flex items-center gap-4">
                  {profil.logo_path && (
                    <ProtectedImage
                      src={`/storage/${profil.logo_path}`}
                      alt="Logo Lembaga"
                      className="w-16 h-16 object-contain shrink-0"
                    />
                  )}
                  <div className="flex-1 text-center">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      {profil.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL'}
                    </div>
                    <div className="text-base font-bold tracking-wide uppercase leading-tight mt-0.5">{profil.nama_madrasah}</div>
                    <div className="text-[11px] text-slate-700 mt-0.5">
                      {profil.alamat} · Desa {profil.desa} · Kec. {profil.kecamatan} · Kab. {profil.kabupaten}
                    </div>
                    {profil.nomor_identitas && (
                      <div className="text-[11px] font-mono text-slate-600">NPSN / NSM / Nomor Statistik: {profil.nomor_identitas}</div>
                    )}
                  </div>
                </div>
              ))}

            {currentBlocks.map((b, idx) => {
              const isSelected = selectedBlockId === b.id;
              const isBioBlock = b.id.startsWith('sk_bio_') || b.id.startsWith('skl_bio_');
              const alignClass =
                b.align === 'center'
                  ? 'text-center'
                  : b.align === 'right'
                  ? 'text-right'
                  : b.align === 'justify'
                  ? 'text-justify'
                  : 'text-left';

              return (
                <div
                  key={b.id}
                  onClick={() => setSelectedBlockId(b.id)}
                  className={`group relative rounded px-2 py-1 transition-colors ${
                    isSelected ? 'ring-1 ring-emerald-700 bg-emerald-50/30' : 'hover:bg-slate-50'
                  } ${isBioBlock ? 'ml-16 md:ml-36 border-l-2 border-slate-800 pl-3' : ''}`}
                >
                  {isSelected && (
                    <div className="flex items-center justify-end gap-1 mb-1 text-[11px] font-sans">
                      <span className="mr-auto text-slate-400 uppercase font-mono">{b.type}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          moveBlock(idx, -1);
                        }}
                        className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                        title="Naik"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          moveBlock(idx, 1);
                        }}
                        className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                        title="Turun"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteBlock(b.id);
                        }}
                        className="p-1 bg-white border border-red-200 text-red-700 rounded hover:bg-red-50"
                        title="Hapus Blok"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {b.type === 'kv' ? (
                    <div className="grid grid-cols-12 gap-1.5 items-start text-sm">
                      <input
                        type="text"
                        value={b.label || ''}
                        onChange={(e) => updateBlock(b.id, { label: e.target.value })}
                        className={`${
                          isBioBlock ? 'col-span-5' : 'col-span-3'
                        } bg-transparent font-medium focus:outline-none border-b border-transparent focus:border-slate-300`}
                        style={{ fontSize: `${b.fontSize || 10}pt`, fontWeight: isBioBlock ? 700 : 400 }}
                      />
                      <div className="col-span-1 text-center">:</div>
                      <textarea
                        rows={Math.max(1, Math.min(6, Math.ceil((b.text || '').length / 65) + (b.text.split('\n').length - 1)))}
                        value={b.text}
                        onChange={(e) => updateBlock(b.id, { text: e.target.value })}
                        className={`${
                          isBioBlock ? 'col-span-6' : 'col-span-8'
                        } bg-transparent resize-y focus:outline-none border-b border-transparent focus:border-slate-300 leading-relaxed`}
                        style={{
                          fontSize: `${b.fontSize || 10}pt`,
                          fontWeight: b.bold ? 700 : 400,
                          textDecoration: b.underline ? 'underline' : 'none',
                        }}
                      />
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      {b.type === 'bullet' && <span className="mt-1 font-bold select-none">•</span>}
                      <textarea
                        rows={Math.max(1, Math.min(8, Math.ceil((b.text || '').length / 75) + (b.text.split('\n').length - 1)))}
                        value={b.text}
                        onChange={(e) => updateBlock(b.id, { text: e.target.value })}
                        className={`w-full bg-transparent resize-y focus:outline-none leading-relaxed ${alignClass}`}
                        style={{
                          fontSize: `${b.fontSize || (b.type === 'heading' ? 11.5 : 10)}pt`,
                          fontWeight: b.bold ? 700 : 400,
                          fontStyle: b.italic ? 'italic' : 'normal',
                          textDecoration: b.underline ? 'underline' : 'none',
                          textIndent: b.indent ? '2rem' : '0px',
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}

            {/* Tanda Tangan & Tembusan sesuai Template PDF */}
            {profil && (
              <div className="pt-6 mt-6 border-t border-dashed border-slate-200 space-y-6 text-xs text-slate-900">
                <div className="grid grid-cols-12">
                  <div className="col-span-6" />
                  <div className="col-span-6 text-left space-y-0.5">
                    <div>
                      Ditetapkan di : {isYayasanDocument ? profil.tempat_penetapan_sk || profil.kabupaten || 'Tulungagung' : profil.kabupaten || 'Madrasah'}
                    </div>
                    <div>Pada tanggal : {fmtTanggalIndo(activeTanggalSk, tahun)}</div>
                    <div className="font-bold pt-1 leading-snug">
                      {isYayasanDocument ? (
                        <>
                          <div>{yayasanTitle.line1}</div>
                          {yayasanTitle.line2 && <div>{yayasanTitle.line2}</div>}
                        </>
                      ) : (
                        <div>
                          {profil.nama_madrasah?.toUpperCase().includes('PKBM')
                            ? 'Ketua'
                            : profil.nama_madrasah?.toUpperCase().includes('PESANTREN')
                              ? 'Pimpinan'
                              : 'Kepala'}{' '}
                          {profil.nama_madrasah}
                        </div>
                      )}
                    </div>
                    <div className="h-14" />
                    <div className="font-bold underline uppercase">
                      {isYayasanDocument
                        ? profil.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.'
                        : profil.nama_kepala || '..............................'}
                    </div>
                  </div>
                </div>

                {tembusanLines.length > 0 && (
                  <div className="text-[11px] text-slate-800 space-y-0.5 pt-2">
                    <div className="font-bold">Tembusan disampaikan kepada Yth.:</div>
                    {tembusanLines.map((line, i) => (
                      <div key={i} className="pl-2">
                        {i + 1}. {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            SK Pengangkatan {terms.isPkbm ? 'Tutor & Pengelola PKBM' : 'Pendidik & Pengelola'} (TA {tahun})
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            SK {terms.isPkbm ? 'Tutor' : 'Guru / Ustadz'} diterbitkan oleh <strong>Ketua Yayasan (Kop Yayasan)</strong> sesuai template SK resmi. SK Bendahara &amp; SK {terms.isPkbm ? 'Operator Dapodik / ARKAS' : 'Operator Dapodik/EMIS'} diterbitkan oleh <strong>{terms.isPkbm ? 'Ketua PKBM' : 'Kepala / Pimpinan Unit Lembaga'} (Kop Lembaga)</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenMassal}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Award className="w-3.5 h-3.5" />
            Terbitkan SK Massal
            {massalStatus && massalStatus.belum_punya_sk > 0
              ? ` (${massalStatus.belum_punya_sk} Belum Ada SK)`
              : ''}
          </button>
          <button
            type="button"
            onClick={handleGenerateAll}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-emerald-700 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sinkronkan Semua SK
          </button>
          {activeTab === 'USTADZ' && (
            <>
              <button
                type="button"
                onClick={() => openPdfPreview('/api/sk-ustadz/all/pdf', `Semua SK Yayasan ${terms.isPkbm ? 'Tutor' : 'Guru/Ustadz'} TA ${tahun}`)}
                disabled={rows.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" /> Pratinjau Semua SK {terms.isPkbm ? 'Tutor' : 'Guru'} (PDF)
              </button>
              <button
                type="button"
                onClick={() => triggerWordDownload('/api/sk-ustadz/all/word', `SK_Yayasan_Semua_${terms.isPkbm ? 'Tutor' : 'Guru_Ustadz'}_${tahun}.docx`)}
                disabled={downloading || rows.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" /> {downloading ? 'Menyusun Word...' : `Unduh Semua SK ${terms.isPkbm ? 'Tutor' : 'Guru'} (Word)`}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 3 Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => handleSwitchTab('USTADZ')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
            activeTab === 'USTADZ'
              ? 'bg-emerald-900 text-white border-emerald-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Award className="w-4 h-4" />
          1. SK {terms.isPkbm ? 'Tutor' : 'Guru / Ustadz'} (Kop Yayasan)
        </button>
        <button
          type="button"
          onClick={() => handleSwitchTab('BENDAHARA')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
            activeTab === 'BENDAHARA'
              ? 'bg-emerald-900 text-white border-emerald-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Landmark className="w-4 h-4" />
          2. SK Bendahara (Kop Lembaga)
        </button>
        <button
          type="button"
          onClick={() => handleSwitchTab('OPERATOR_DAPODIK_EMIS')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
            activeTab === 'OPERATOR_DAPODIK_EMIS'
              ? 'bg-emerald-900 text-white border-emerald-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Laptop className="w-4 h-4" />
          3. SK {terms.isPkbm ? 'Operator Dapodik / ARKAS' : 'Operator Dapodik / EMIS'} (Kop Lembaga)
        </button>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          {/malformed|corrupt/i.test(error) && (
            <button
              type="button"
              disabled={repairingDb}
              onClick={handleRepairDb}
              className="px-3 py-1.5 bg-[#3B449B] hover:bg-[#2E3680] text-white rounded text-xs font-semibold shrink-0 disabled:opacity-60 cursor-pointer"
            >
              {repairingDb ? 'Memperbaiki...' : 'Perbaiki Database Otomatis'}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="p-8 bg-white border border-slate-200 rounded-lg text-center text-xs text-slate-500">
          Menyiapkan dokumen SK Pengangkatan Tahun {tahun}...
        </div>
      ) : activeTab === 'USTADZ' ? (
        rows.length === 0 ? (
          <div className="p-8 bg-white border border-slate-200 rounded-lg text-center text-xs text-slate-500 space-y-2">
            <Award className="w-6 h-6 mx-auto text-slate-400" />
            <div>Belum ada data {terms.isPkbm ? 'Tutor' : 'Ustadz / Guru'} pada jenjang dan tahun ajaran aktif. Tambahkan atau impor Excel di menu Data {terms.isPkbm ? 'Tutor' : 'Ustadz / Guru'}.</div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Daftar Ustadz & SK */}
            <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2">
                <div className="text-xs font-bold text-slate-800">Daftar SK Yayasan ({rows.length})</div>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama atau nomor SK..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
                {filteredRows.map((row) => {
                  const isActive = row.id === activeId;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => {
                        applySelectedRow(row);
                        setNotice('');
                        setError('');
                      }}
                      className={`w-full text-left px-4 py-3 text-xs transition-colors ${
                        isActive ? 'bg-emerald-50 text-emerald-950 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">{row.nama_ustadz}</span>
                        {!row.aktif && <span className="text-[10px] text-slate-400 font-normal">Nonaktif</span>}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-emerald-800 truncate">{row.nomor_sk}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                        <span className="truncate">{row.tugas_mengajar || row.jabatan}</span>
                        <span className="shrink-0 font-mono text-[10px]">{row.is_custom ? 'Diedit' : 'Otomatis'}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Editor SK Yayasan Terpilih */}
            {activeSk && (
              <div className="lg:col-span-9 space-y-4">
                <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div>
                      <div className="text-sm font-bold text-slate-900">{activeSk.nama_ustadz}</div>
                      <div className="text-xs text-slate-500">
                        NIK: {activeSk.nik || '-'} · Gaji Pokok + Tunjangan:{' '}
                        {formatRupiah(Number(meta.gaji_pokok || 0) + Number(meta.tunjangan || 0))}/bln · Penandatangan: Ketua Yayasan (
                        {profil?.nama_ketua_yayasan || 'Atur di Profil'})
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openPdfPreview(`/api/sk-ustadz/${activeSk.id}/pdf`, `SK Yayasan — ${activeSk.nama_ustadz}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg"
                      >
                        <Printer className="w-3.5 h-3.5" /> Pratinjau PDF F4
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerWordDownload(`/api/sk-ustadz/${activeSk.id}/word`, `SK_${activeSk.nama_ustadz}_${tahun}.docx`)}
                        disabled={downloading}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 rounded-lg"
                      >
                        <FileText className="w-3.5 h-3.5" /> Ekspor Word (.DOCX)
                      </button>
                      <button
                        type="button"
                        onClick={handleResetTemplate}
                        disabled={saving}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reset Format
                      </button>
                      <button
                        type="button"
                        onClick={() => saveCurrentUstadzSk(false)}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg"
                      >
                        <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan...' : dirtyUstadz ? 'Simpan SK*' : 'Simpan SK'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Tentang (Judul SK Pengangkatan)</label>
                      <input
                        type="text"
                        value={meta.judul}
                        onChange={(e) => updateMetaField('judul', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Nomor SK Yayasan</label>
                      <input
                        type="text"
                        value={meta.nomor_sk}
                        onChange={(e) => updateMetaField('nomor_sk', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tanggal Penetapan SK</label>
                      <input
                        type="date"
                        value={meta.tanggal_sk}
                        onChange={(e) => updateMetaField('tanggal_sk', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">TMT Mulai Tugas</label>
                      <input
                        type="date"
                        value={meta.tmt_mulai}
                        onChange={(e) => updateMetaField('tmt_mulai', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Berlaku Sampai</label>
                      <input
                        type="text"
                        value={meta.berlaku_sampai}
                        onChange={(e) => updateMetaField('berlaku_sampai', e.target.value)}
                        placeholder={`30 Juni ${tahun + 1}`}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                      <input
                        type="text"
                        value={meta.tempat_lahir}
                        onChange={(e) => updateMetaField('tempat_lahir', e.target.value)}
                        placeholder="Contoh: Probolinggo"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                      <input
                        type="text"
                        value={meta.tanggal_lahir}
                        onChange={(e) => updateMetaField('tanggal_lahir', e.target.value)}
                        placeholder="Contoh: 08 September 1986"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Pendidikan Terakhir</label>
                      <input
                        type="text"
                        value={meta.pendidikan_terakhir}
                        onChange={(e) => updateMetaField('pendidikan_terakhir', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Nomor Surat Usulan Kepala Sekolah/Madrasah</label>
                      <input
                        type="text"
                        value={meta.nomor_surat_usulan}
                        onChange={(e) => updateMetaField('nomor_surat_usulan', e.target.value)}
                        placeholder={`MU/pp.00.05/01/VI/${tahun}`}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Gaji Pokok / Bulan (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        value={meta.gaji_pokok}
                        onChange={(e) => updateMetaField('gaji_pokok', Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tunjangan / Bulan (Rp)</label>
                      <input
                        type="number"
                        min="0"
                        value={meta.tunjangan}
                        onChange={(e) => updateMetaField('tunjangan', Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Unit Kerja &amp; Tugas Mengajar</label>
                      <input
                        type="text"
                        value={meta.tugas_mengajar}
                        onChange={(e) => updateMetaField('tugas_mengajar', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() => saveCurrentUstadzSk(true)}
                        disabled={saving}
                        className="w-full px-3 py-1.5 text-xs font-semibold border border-emerald-700 text-emerald-900 bg-emerald-50 hover:bg-emerald-100 rounded-md"
                      >
                        Terapkan Metadata ke Naskah SK
                      </button>
                    </div>
                    <div className="md:col-span-3">
                      <label className="block font-semibold text-slate-700 mb-1">Daftar Tembusan (1 baris per tujuan)</label>
                      <textarea
                        rows={3}
                        value={meta.tembusanText}
                        onChange={(e) => updateMetaField('tembusanText', e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                </div>

                {renderBlockToolbarAndPaper(true)}
              </div>
            )}
          </div>
        )
      ) : (
        /* TAB 2 & 3: SK BENDAHARA & SK OPERATOR DAPODIK / EMIS (KOP LEMBAGA, KEPALA MADRASAH / KETUA PKBM) */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {activeTab === 'BENDAHARA'
                    ? 'SK Pengangkatan Bendahara BOS / BOSP / BPPDGS'
                    : 'SK Pengangkatan Operator Dapodik / EMIS & ARKAS'}
                </div>
                <div className="text-xs text-slate-500">
                  Diterbitkan dengan Kop Lembaga ({profil?.nama_madrasah}) · Penandatangan: {profil?.nama_kepala || 'Kepala / Pimpinan Unit'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    openPdfPreview(
                      `/api/sk-lembaga/${activeTab}/pdf`,
                      `${activeTab === 'BENDAHARA' ? 'SK Bendahara' : 'SK Operator Dapodik / EMIS'} TA ${tahun}`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" /> Pratinjau PDF F4
                </button>
                <button
                  type="button"
                  onClick={() => triggerWordDownload(`/api/sk-lembaga/${activeTab}/word`, `SK_${activeTab}_${tahun}.docx`)}
                  disabled={downloading}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 rounded-lg"
                >
                  <FileText className="w-3.5 h-3.5" /> Ekspor Word (.DOCX)
                </button>
                <button
                  type="button"
                  onClick={handleResetTemplate}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Format
                </button>
                <button
                  type="button"
                  onClick={() => saveCurrentLembagaSk(false)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan...' : dirtyLembaga ? 'Simpan SK*' : 'Simpan SK'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Tentang (Judul SK Lembaga)</label>
                <input
                  type="text"
                  value={lembagaMeta.judul}
                  onChange={(e) => updateLembagaMetaField('judul', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-semibold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nomor SK Lembaga</label>
                <input
                  type="text"
                  value={lembagaMeta.nomor_sk}
                  onChange={(e) => updateLembagaMetaField('nomor_sk', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap &amp; Gelar Petugas</label>
                <input
                  type="text"
                  value={lembagaMeta.nama_petugas}
                  onChange={(e) => updateLembagaMetaField('nama_petugas', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-semibold"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NIK / NUPTK / NIP</label>
                <input
                  type="text"
                  value={lembagaMeta.nip_nik}
                  onChange={(e) => updateLembagaMetaField('nip_nik', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Honorarium Bulanan (Rp)</label>
                <input
                  type="number"
                  min="0"
                  value={lembagaMeta.honor_bulanan}
                  onChange={(e) => updateLembagaMetaField('honor_bulanan', Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                <input
                  type="text"
                  value={lembagaMeta.tempat_lahir}
                  onChange={(e) => updateLembagaMetaField('tempat_lahir', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                <input
                  type="text"
                  value={lembagaMeta.tanggal_lahir}
                  onChange={(e) => updateLembagaMetaField('tanggal_lahir', e.target.value)}
                  placeholder="Contoh: 15 Mei 1991"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Pendidikan Terakhir</label>
                <input
                  type="text"
                  value={lembagaMeta.pendidikan_terakhir}
                  onChange={(e) => updateLembagaMetaField('pendidikan_terakhir', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Penetapan SK</label>
                <input
                  type="date"
                  value={lembagaMeta.tanggal_sk}
                  onChange={(e) => updateLembagaMetaField('tanggal_sk', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">TMT Mulai Tugas</label>
                <input
                  type="date"
                  value={lembagaMeta.tmt_mulai}
                  onChange={(e) => updateLembagaMetaField('tmt_mulai', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Berlaku Sampai</label>
                <input
                  type="text"
                  value={lembagaMeta.berlaku_sampai}
                  onChange={(e) => updateLembagaMetaField('berlaku_sampai', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Jabatan &amp; Uraian Tugas</label>
                <input
                  type="text"
                  value={lembagaMeta.jabatan_tugas}
                  onChange={(e) => updateLembagaMetaField('jabatan_tugas', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => saveCurrentLembagaSk(true)}
                  disabled={saving}
                  className="w-full px-3 py-1.5 text-xs font-semibold border border-emerald-700 text-emerald-900 bg-emerald-50 hover:bg-emerald-100 rounded-md"
                >
                  Terapkan Metadata ke Naskah SK
                </button>
              </div>
              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Daftar Tembusan (1 baris per tujuan)</label>
                <textarea
                  rows={3}
                  value={lembagaMeta.tembusanText}
                  onChange={(e) => updateLembagaMetaField('tembusanText', e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          {renderBlockToolbarAndPaper(false)}
        </div>
      )}

      {/* Modal Pratinjau PDF F4 */}
      {previewPdfUrl && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Pratinjau Cetak PDF F4 — {previewTitle}</span>
              <button type="button" onClick={() => setPreviewPdfUrl(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <ProtectedPdfFrame src={previewPdfUrl} title="Pratinjau PDF SK" className="w-full flex-1" />
          </div>
        </div>
      )}

      {/* Modal Penerbitan SK Massal */}
      {massalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">Terbitkan &amp; Perbarui SK Yayasan Massal (TA {tahun})</h2>
                <p className="text-[11px] text-indigo-100 mt-0.5">
                  Otomatis menerbitkan SK untuk guru/ustadz yang belum memiliki SK dan menomori urut secara konsisten.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMassalOpen(false)}
                className="p-1 text-indigo-100 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleIssueMassal} className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
              {massalStatus && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="border border-slate-200 rounded-lg p-2.5 bg-slate-50">
                    <div className="text-[11px] text-slate-500">Guru Aktif</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {massalStatus.total_aktif}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5 bg-emerald-50">
                    <div className="text-[11px] text-emerald-800">Sudah Ada SK</div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-950">
                      {massalStatus.sudah_punya_sk}
                    </div>
                  </div>
                  <div className="border border-amber-200 rounded-lg p-2.5 bg-amber-50">
                    <div className="text-[11px] text-amber-800">Belum Ada SK</div>
                    <div className="text-base font-bold font-mono tabular-nums text-amber-950">
                      {massalStatus.belum_punya_sk}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-2.5 bg-slate-50">
                    <div className="text-[11px] text-slate-500">Editan Manual</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {massalStatus.custom_count}
                    </div>
                  </div>
                </div>
              )}

              {massalStatus && massalStatus.missing_list.length > 0 && (
                <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-3">
                  <div className="font-bold text-amber-950 mb-1.5">
                    Daftar Guru/Ustadz Aktif yang Belum Punya SK ({massalStatus.missing_list.length}):
                  </div>
                  <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-amber-900">
                    {massalStatus.missing_list.map((m) => (
                      <div key={m.id} className="flex items-center justify-between border-b border-amber-200/60 pb-1 last:border-0">
                        <span className="font-medium">
                          {m.nama} <span className="text-amber-700">({m.jabatan || 'Pendidik'})</span>
                        </span>
                        <span className="font-mono tabular-nums">{formatRupiah(m.honor_bulanan)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-800 mb-1.5">Mode Penerbitan Massal</label>
                <div className="space-y-2">
                  {[
                    {
                      id: 'MISSING_ONLY' as const,
                      title: 'Hanya Guru/Ustadz yang Belum Memiliki SK (Direkomendasikan)',
                      desc: 'Mempertahankan semua SK yang sudah terbit; hanya membuat SK baru bagi pendidik yang belum punya SK.',
                    },
                    {
                      id: 'UPDATE_NON_CUSTOM' as const,
                      title: 'Terbitkan Baru + Perbarui Template Otomatis (Aman bagi Edit Manual)',
                      desc: 'Menerbitkan yang kosong dan memperbarui tanggal/TMT/gaji pada SK otomatis, tanpa menimpa SK yang diedit manual.',
                    },
                    {
                      id: 'ALL' as const,
                      title: 'Terbitkan & Sinkronkan Ulang Semua Guru/Ustadz Aktif',
                      desc: 'Menyeragamkan tanggal, TMT, masa berlaku, dan format blok SK untuk seluruh pendidik aktif tahun ini.',
                    },
                  ].map((opt) => (
                    <label
                      key={opt.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                        massalForm.mode === opt.id
                          ? 'border-[#3B449B] bg-indigo-50/50'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="skMassalMode"
                        checked={massalForm.mode === opt.id}
                        onChange={() => setMassalForm({ ...massalForm, mode: opt.id })}
                        className="mt-0.5"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">{opt.title}</div>
                        <div className="text-[11px] text-slate-600">{opt.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal SK</label>
                  <input
                    type="date"
                    required
                    value={massalForm.tanggal_sk}
                    onChange={(e) => setMassalForm({ ...massalForm, tanggal_sk: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">TMT Mulai</label>
                  <input
                    type="date"
                    required
                    value={massalForm.tmt_mulai}
                    onChange={(e) => setMassalForm({ ...massalForm, tmt_mulai: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Berlaku Sampai</label>
                  <input
                    type="text"
                    required
                    value={massalForm.berlaku_sampai}
                    onChange={(e) => setMassalForm({ ...massalForm, berlaku_sampai: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Pola Nomor SK (Opsional)
                  </label>
                  <input
                    type="text"
                    value={massalForm.nomor_sk_prefix}
                    onChange={(e) => setMassalForm({ ...massalForm, nomor_sk_prefix: e.target.value })}
                    placeholder={`Kosongkan utk otomatis, atau {NO}/YBS/SK/${tahun}`}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nomor Surat Usulan Kepala (Opsional)
                  </label>
                  <input
                    type="text"
                    value={massalForm.nomor_surat_usulan}
                    onChange={(e) => setMassalForm({ ...massalForm, nomor_surat_usulan: e.target.value })}
                    placeholder="Otomatis mengikuti kode jenjang"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={massalForm.sync_honor_gaji}
                  onChange={(e) => setMassalForm({ ...massalForm, sync_honor_gaji: e.target.checked })}
                />
                Sinkronkan nominal gaji pokok SK dengan honor bulanan master guru/ustadz terbaru
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setMassalOpen(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded-lg font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={massalSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white font-semibold rounded-lg disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {massalSaving ? 'Menerbitkan SK...' : 'Proses Terbitkan SK Massal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
