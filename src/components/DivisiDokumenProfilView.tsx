import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Compass,
  Download,
  Edit3,
  Eye,
  FileText,
  Image as ImageIcon,
  MapPin,
  Network,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, uploadFile, withJenjang } from '../lib/api';
import { ProtectedImage, ProtectedPdfFrame } from './ProtectedMedia';
import StrukturOrganisasiChart from './StrukturOrganisasiChart';
import type {
  AuthUser,
  DenahZonaItem,
  DivisiDokumenBagian,
  DivisiProfilDocsRecord,
  JenjangInfo,
  StrukturOrganisasiNode,
  StrukturSlotKey,
  StrukturSourceType,
} from '../types';

interface Props {
  user: AuthUser;
  activeJenjang?: JenjangInfo;
  activeTahun: number;
  jenjangList: JenjangInfo[];
  onSwitchJenjang?: (jenjangId: number) => void;
}

type ActiveSubTab = 'struktur' | 'visimisi' | 'denah';

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function fmtTanggalIndo(iso?: string): string {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '-';
  const d = parseInt(m[3], 10);
  const b = BULAN_ID[parseInt(m[2], 10) - 1] || m[2];
  return `${d} ${b} ${m[1]}`;
}

const TONE_CARD_CLASSES: Record<DenahZonaItem['tone'], { card: string; badge: string }> = {
  primary: {
    card: 'bg-indigo-50/70 border-indigo-300 text-slate-900',
    badge: 'bg-[#3B449B] text-white',
  },
  emerald: {
    card: 'bg-emerald-50/70 border-emerald-300 text-slate-900',
    badge: 'bg-[#15803D] text-white',
  },
  amber: {
    card: 'bg-amber-50/70 border-amber-300 text-slate-900',
    badge: 'bg-amber-700 text-white',
  },
  slate: {
    card: 'bg-slate-100/80 border-slate-300 text-slate-900',
    badge: 'bg-slate-700 text-white',
  },
};

const SLOT_OPTIONS: Array<{ value: StrukturSlotKey; label: string; level: 1 | 2 | 3 | 4 }> = [
  { value: 'direktur', label: '1 · Direktur Pendidikan Formal', level: 1 },
  { value: 'komite', label: '2 · Komite (Pengurus Yayasan)', level: 2 },
  { value: 'kepala', label: '2 · Kepala Sekolah / Madrasah', level: 2 },
  { value: 'bendahara', label: '2 · Bendahara', level: 2 },
  { value: 'waka_kurikulum', label: '3 · Waka Kurikulum', level: 3 },
  { value: 'waka_kesiswaan', label: '3 · Waka Kesiswaan', level: 3 },
  { value: 'waka_sarpras', label: '3 · Waka Sarpras', level: 3 },
  { value: 'waka_humas', label: '3 · Waka Humas', level: 3 },
  { value: 'operator', label: '4 · Operator Sekolah', level: 4 },
  { value: 'custom', label: '4 · Jabatan Tambahan', level: 4 },
];

function normNameClient(name?: string | null): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(ustadzah|ustadz|ust)\s+/, '')
    .trim();
}

function isPlaceholderClient(name?: string | null): boolean {
  const n = normNameClient(name);
  if (!n) return true;
  return (
    n === '-' ||
    n === 'nama pejabat' ||
    n.startsWith('tim koordinator') ||
    n.startsWith('dewan guru') ||
    n.startsWith('wali kelas') ||
    n.startsWith('komite ') ||
    n.startsWith('bendahara unit') ||
    n.startsWith('operator dapodik') ||
    n.startsWith('sekretaris / operator')
  );
}

export default function DivisiDokumenProfilView({
  user,
  activeJenjang,
  activeTahun,
  jenjangList,
  onSwitchJenjang,
}: Props) {
  const [data, setData] = useState<DivisiProfilDocsRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'ttd' | 'denah' | 'logo_kemenag' | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveSubTab>('struktur');
  const [editMode, setEditMode] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [previewBagian, setPreviewBagian] = useState<DivisiDokumenBagian | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);

  const canEdit =
    user.role === 'SUPER_ADMIN_YAYASAN' ||
    user.role === 'ADMIN' ||
    user.role === 'BENDAHARA' ||
    user.role === 'SEKRETARIS' ||
    user.role === 'KEPALA_MADRASAH';

  const loadData = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const res = await apiFetch<DivisiProfilDocsRecord>(withJenjang('/api/divisi-dokumen-profil'));
      setData(res);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat data struktur, visi misi & denah divisi.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJenjang?.id, activeTahun]);

  const handleSave = async (override?: DivisiProfilDocsRecord) => {
    const target = override || data;
    if (!target) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; data: DivisiProfilDocsRecord }>(
        withJenjang('/api/divisi-dokumen-profil'),
        {
          method: 'PUT',
          body: JSON.stringify({
            visi: target.visi,
            misi: target.misi,
            tujuan: target.tujuan,
            struktur: target.struktur,
            nomor_sk_struktur: target.nomor_sk_struktur,
            tanggal_penetapan: target.tanggal_penetapan,
            kota_penetapan: target.kota_penetapan,
            ttd_kepala_path: target.ttd_kepala_path,
            logo_kemenag_path: target.logo_kemenag_path || '',
            denah: target.denah,
            denah_image_path: target.denah_image_path,
          }),
        }
      );
      setData(res.data);
      setEditMode(false);
      setMsg({ type: 'ok', text: `Perubahan profil resmi ${res.data.nama_madrasah} berhasil disimpan.` });
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan perubahan.' });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setConfirmReset(false);
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; data: DivisiProfilDocsRecord }>(
        withJenjang('/api/divisi-dokumen-profil/reset'),
        { method: 'POST' }
      );
      setData(res.data);
      setEditMode(false);
      setMsg({ type: 'ok', text: `Data dikembalikan ke templat bawaan divisi ${res.data.jenjang_kode}.` });
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mereset data.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAsset = async (file: File, targetKind: 'ttd' | 'denah' | 'logo_kemenag') => {
    if (!data) return;
    setUploadingAsset(targetKind);
    setMsg(null);
    try {
      const uploaded = await uploadFile(file, targetKind);
      const next: DivisiProfilDocsRecord =
        targetKind === 'ttd'
          ? { ...data, ttd_kepala_path: uploaded.lokasi_file }
          : targetKind === 'logo_kemenag'
            ? { ...data, logo_kemenag_path: uploaded.lokasi_file }
            : { ...data, denah_image_path: uploaded.lokasi_file };
      await handleSave(next);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mengunggah gambar.' });
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleDownloadPdf = (bagian: DivisiDokumenBagian) => {
    if (!data) return;
    const prefix =
      bagian === 'struktur'
        ? 'Struktur_Organisasi'
        : bagian === 'visimisi'
          ? 'Visi_Misi'
          : bagian === 'denah'
            ? 'Denah_Lokasi'
            : 'Profil_Lengkap_Divisi';
    downloadAuthFile(
      withJenjang(`/api/divisi-dokumen-profil/pdf?bagian=${bagian}&download=1`),
      `${prefix}_${data.jenjang_kode}_${activeTahun}.pdf`
    ).catch((e) => setMsg({ type: 'err', text: e?.message || 'Gagal mengunduh PDF.' }));
  };

  const handleDownloadWord = (bagian: DivisiDokumenBagian) => {
    if (!data) return;
    const prefix =
      bagian === 'struktur'
        ? 'Struktur_Organisasi'
        : bagian === 'visimisi'
          ? 'Visi_Misi'
          : bagian === 'denah'
            ? 'Denah_Lokasi'
            : 'Profil_Lengkap_Divisi';
    downloadAuthFile(
      withJenjang(`/api/divisi-dokumen-profil/word?bagian=${bagian}`),
      `${prefix}_${data.jenjang_kode}_${activeTahun}.docx`
    ).catch((e) => setMsg({ type: 'err', text: e?.message || 'Gagal mengunduh Word (.docx).' }));
  };

  const liveDewanGuru = useMemo(() => {
    const guruOptions = data?.guru_options || [];
    const nodes = data?.struktur.nodes || [];
    const excludedIds = new Set<number>();
    const excludedNames = new Set<string>();
    for (const n of nodes) {
      if (n.guru_id && Number(n.guru_id) > 0) excludedIds.add(Number(n.guru_id));
      const nm = normNameClient(n.nama);
      if (nm && !isPlaceholderClient(n.nama)) excludedNames.add(nm);
    }
    const sigNm = normNameClient(data?.struktur.nama_penandatangan);
    if (sigNm && !isPlaceholderClient(data?.struktur.nama_penandatangan)) excludedNames.add(sigNm);

    return guruOptions.filter((g) => !excludedIds.has(Number(g.id)) && !excludedNames.has(normNameClient(g.nama)));
  }, [data]);

  const updateStrukturNode = (id: string, patch: Partial<StrukturOrganisasiNode>) => {
    if (!data) return;
    setData({
      ...data,
      struktur: {
        ...data.struktur,
        nodes: data.struktur.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
      },
    });
  };

  const addStrukturNode = () => {
    if (!data) return;
    const newNode: StrukturOrganisasiNode = {
      id: `node-${Date.now()}`,
      jabatan: 'WAKA BIDANG',
      nama: '',
      nip: '',
      level: 3,
      slot_key: 'custom',
      source_type: 'guru',
      guru_id: null,
      pengurus_id: null,
    };
    setData({
      ...data,
      struktur: {
        ...data.struktur,
        nodes: [...data.struktur.nodes, newNode],
      },
    });
  };

  const removeStrukturNode = (id: string) => {
    if (!data) return;
    setData({
      ...data,
      struktur: {
        ...data.struktur,
        nodes: data.struktur.nodes.filter((n) => n.id !== id),
      },
    });
  };

  const updateZona = (id: string, patch: Partial<DenahZonaItem>) => {
    if (!data) return;
    setData({
      ...data,
      denah: {
        ...data.denah,
        zonas: data.denah.zonas.map((z) => (z.id === id ? { ...z, ...patch } : z)),
      },
    });
  };

  const addZona = () => {
    if (!data) return;
    const nextIdx = data.denah.zonas.length;
    const nextKode = String.fromCharCode(65 + (nextIdx % 26));
    setData({
      ...data,
      denah: {
        ...data.denah,
        zonas: [
          ...data.denah.zonas,
          {
            id: `zona-${Date.now()}`,
            kode: nextKode,
            nama: 'Ruang Baru',
            fungsi: 'Keterangan fungsi ruang',
            col: 1,
            row: 3,
            colSpan: 1,
            tone: 'slate',
          },
        ],
      },
    });
  };

  const removeZona = (id: string) => {
    if (!data) return;
    setData({
      ...data,
      denah: {
        ...data.denah,
        zonas: data.denah.zonas.filter((z) => z.id !== id),
      },
    });
  };

  if (loading && !data) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
        Memuat Struktur Organisasi, Visi &amp; Misi, serta Denah Lokasi divisi...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 text-sm text-red-700">
        {msg?.text || 'Data profil dokumen divisi tidak tersedia.'}
      </div>
    );
  }

  const guruOptions = data.guru_options || [];
  const pengurusOptions = data.pengurus_yayasan_options || [];

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#3B449B]">{data.jenjang_kode}</span>
            <span aria-hidden="true">·</span>
            <span>SK Struktur: {data.nomor_sk_struktur || '-'}</span>
            <span aria-hidden="true">·</span>
            <span>Penetapan: {fmtTanggalIndo(data.tanggal_penetapan)}</span>
          </div>
          <h1 className="text-lg font-bold text-slate-900 mt-1 truncate">
            Struktur Organisasi, Visi Misi &amp; Denah — {data.nama_madrasah}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Dokumen resmi divisi yang ditandatangani oleh {data.struktur.jabatan_penandatangan}, siap pratinjau maupun diunduh ke PDF &amp; Word.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {user.role === 'SUPER_ADMIN_YAYASAN' && onSwitchJenjang && jenjangList.length > 1 && (
            <select
              value={data.jenjang_id}
              onChange={(e) => onSwitchJenjang(Number(e.target.value))}
              aria-label="Pilih Divisi"
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
            >
              {jenjangList.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.nama_singkat} ({j.kode})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setPreviewBagian('all')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
            Pratinjau Paket
          </button>
          <button
            type="button"
            onClick={() => handleDownloadPdf('all')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh PDF Lengkap
          </button>
          <button
            type="button"
            onClick={() => handleDownloadWord('all')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded transition-colors"
          >
            <FileText className="w-3.5 h-3.5" />
            Unduh Word Lengkap
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{msg.text}</span>
          <button type="button" onClick={() => setMsg(null)} className="p-0.5 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Sub-Tabs + Edit Toggle */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('struktur')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
              activeTab === 'struktur'
                ? 'bg-[#3B449B] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            Struktur Organisasi
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('visimisi')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
              activeTab === 'visimisi'
                ? 'bg-[#3B449B] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Target className="w-3.5 h-3.5" />
            Visi, Misi &amp; Tujuan
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('denah')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
              activeTab === 'denah'
                ? 'bg-[#3B449B] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            Denah Lokasi
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPreviewBagian(activeTab)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium rounded"
          >
            <Eye className="w-3.5 h-3.5" />
            Pratinjau Bagian Ini
          </button>
          <button
            type="button"
            onClick={() => handleDownloadPdf(activeTab)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold rounded"
          >
            <Download className="w-3.5 h-3.5" />
            PDF Bagian Ini
          </button>
          <button
            type="button"
            onClick={() => handleDownloadWord(activeTab)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-[#3B449B] text-xs font-semibold rounded"
          >
            <FileText className="w-3.5 h-3.5" />
            Word Bagian Ini
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border transition-colors ${
                  editMode
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                {editMode ? 'Tutup Editor' : 'Ubah / Edit Data'}
              </button>
              {editMode && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSave()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] disabled:opacity-60 text-white text-xs font-semibold rounded"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ==================== TAB 1: STRUKTUR ORGANISASI ==================== */}
      {activeTab === 'struktur' && (
        <div className="space-y-4">
          {editMode && canEdit && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Pengaturan Bagan, SK &amp; Pengesahan Kepala Divisi</h2>
                  <p className="text-xs text-slate-500">
                    Sesuaikan pejabat pada setiap tingkat dan unggah gambar tanda tangan Kepala Divisi (opsional, melengkapi stempel unit).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {confirmReset ? (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-700 font-medium">Reset ke bawaan?</span>
                      <button
                        type="button"
                        onClick={handleReset}
                        className="px-2.5 py-1 bg-red-600 text-white rounded font-semibold"
                      >
                        Ya, Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="px-2.5 py-1 border border-slate-300 rounded text-slate-700"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Bawaan
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Judul Bagan Organisasi</label>
                  <input
                    type="text"
                    value={data.struktur.judul_bagan}
                    onChange={(e) =>
                      setData({ ...data, struktur: { ...data.struktur, judul_bagan: e.target.value } })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Periode Jabatan</label>
                  <input
                    type="text"
                    value={data.struktur.periode_jabatan}
                    onChange={(e) =>
                      setData({ ...data, struktur: { ...data.struktur, periode_jabatan: e.target.value } })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nomor SK Struktur</label>
                  <input
                    type="text"
                    value={data.nomor_sk_struktur}
                    onChange={(e) => setData({ ...data, nomor_sk_struktur: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Jabatan Penandatangan (Kepala Divisi)</label>
                  <input
                    type="text"
                    value={data.struktur.jabatan_penandatangan}
                    onChange={(e) =>
                      setData({ ...data, struktur: { ...data.struktur, jabatan_penandatangan: e.target.value } })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Penandatangan (Kepala Divisi)</label>
                  <select
                    aria-label="Pilih Guru untuk Penandatangan Kepala"
                    value={
                      guruOptions.find((g) => normNameClient(g.nama) === normNameClient(data.struktur.nama_penandatangan))?.id || ''
                    }
                    onChange={(e) => {
                      const gid = Number(e.target.value);
                      const found = guruOptions.find((g) => g.id === gid);
                      if (found) {
                        setData({
                          ...data,
                          struktur: {
                            ...data.struktur,
                            nama_penandatangan: found.nama,
                            nip_penandatangan: found.nip || found.nuptk || data.struktur.nip_penandatangan,
                          },
                        });
                      }
                    }}
                    className="w-full px-2.5 py-1.5 mb-1.5 text-xs border border-slate-300 rounded bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#065227]"
                  >
                    <option value="">-- Pilih cepat dari daftar Guru --</option>
                    {guruOptions.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.nama}{g.jabatan ? ` (${g.jabatan})` : ''}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={data.struktur.nama_penandatangan}
                    onChange={(e) =>
                      setData({ ...data, struktur: { ...data.struktur, nama_penandatangan: e.target.value } })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#065227]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">NIP / NUPTK Kepala (Opsional)</label>
                  <input
                    type="text"
                    value={data.struktur.nip_penandatangan}
                    onChange={(e) =>
                      setData({ ...data, struktur: { ...data.struktur, nip_penandatangan: e.target.value } })
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#065227]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kota / Tempat Penetapan</label>
                  <input
                    type="text"
                    value={data.kota_penetapan}
                    onChange={(e) => setData({ ...data, kota_penetapan: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#065227]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Tanggal Penetapan</label>
                  <input
                    type="date"
                    value={data.tanggal_penetapan}
                    onChange={(e) => setData({ ...data, tanggal_penetapan: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#065227]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Aset Gambar (Logo Kemenag &amp; TTD Kepala)</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded text-xs font-semibold text-[#065227] cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAsset === 'logo_kemenag' ? 'Mengunggah...' : data.logo_kemenag_path ? 'Ganti Logo Kemenag' : 'Unggah Logo Kemenag'}
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAsset(f, 'logo_kemenag');
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {data.logo_kemenag_path && (
                      <button
                        type="button"
                        onClick={() => handleSave({ ...data, logo_kemenag_path: '' })}
                        className="px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded border border-red-200"
                      >
                        Hapus Logo
                      </button>
                    )}
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded text-xs font-semibold text-slate-700 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAsset === 'ttd' ? 'Mengunggah...' : 'Unggah TTD'}
                      <input
                        type="file"
                        accept=".png,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAsset(f, 'ttd');
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {data.ttd_kepala_path && (
                      <button
                        type="button"
                        onClick={() => handleSave({ ...data, ttd_kepala_path: '' })}
                        className="px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded border border-red-200"
                      >
                        Hapus TTD
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded px-3.5 py-2 text-xs text-emerald-900">
                <strong>Catatan data:</strong> Komite Sekolah/Madrasah tetap tersimpan di Profil Lembaga (
                <strong>{data.nama_komite_profil || '-'}</strong>) untuk seluruh laporan LPJ/SPJ dan tidak dihapus.
                Pada bagan, pilih <strong>Pengurus Yayasan</strong> untuk slot Direktur &amp; Komite, dan pilih{' '}
                <strong>Guru Aktif</strong> untuk jabatan struktural. Guru yang sudah menjabat otomatis disembunyikan dari kotak{' '}
                <strong>Dewan Guru ({liveDewanGuru.length} guru tampil)</strong>.
              </div>

              {/* Editable Nodes Table */}
              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">Daftar Unsur &amp; Pejabat Struktur Organisasi</span>
                  <button
                    type="button"
                    onClick={addStrukturNode}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-[#065227] border border-emerald-300 rounded text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Jabatan
                  </button>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold w-52">Posisi Bagan</th>
                        <th className="text-left px-3 py-2 font-semibold w-48">Label Jabatan</th>
                        <th className="text-left px-3 py-2 font-semibold">Nama Pejabat (Dropdown Guru / Pengurus Yayasan)</th>
                        <th className="text-left px-3 py-2 font-semibold w-36">NIP / NUPTK</th>
                        <th className="text-center px-2 py-2 font-semibold w-12">Hapus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {data.struktur.nodes.map((node) => {
                        const slotKey: StrukturSlotKey = node.slot_key || 'custom';
                        const isYayasanDefault = slotKey === 'direktur' || slotKey === 'komite';
                        const sourceType: StrukturSourceType =
                          node.source_type || (isYayasanDefault ? 'pengurus_yayasan' : 'guru');

                        return (
                          <tr key={node.id} className="align-top">
                            <td className="px-2 py-2">
                              <select
                                aria-label={`Posisi bagan untuk ${node.jabatan}`}
                                value={slotKey}
                                onChange={(e) => {
                                  const nextSlot = e.target.value as StrukturSlotKey;
                                  const meta = SLOT_OPTIONS.find((o) => o.value === nextSlot);
                                  const nextSource: StrukturSourceType =
                                    nextSlot === 'direktur' || nextSlot === 'komite'
                                      ? 'pengurus_yayasan'
                                      : 'guru';
                                  updateStrukturNode(node.id, {
                                    slot_key: nextSlot,
                                    level: meta?.level || 4,
                                    source_type: nextSource,
                                  });
                                }}
                                className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs bg-white"
                              >
                                {SLOT_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="text"
                                aria-label={`Label jabatan ${node.id}`}
                                value={node.jabatan}
                                onChange={(e) => updateStrukturNode(node.id, { jabatan: e.target.value })}
                                className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs"
                              />
                            </td>
                            <td className="px-2 py-2 space-y-1.5">
                              <div className="flex flex-col sm:flex-row gap-1.5">
                                <select
                                  aria-label={`Sumber data pejabat untuk ${node.jabatan}`}
                                  value={sourceType}
                                  onChange={(e) =>
                                    updateStrukturNode(node.id, {
                                      source_type: e.target.value as StrukturSourceType,
                                      ...(e.target.value === 'manual' ? { guru_id: null, pengurus_id: null } : {}),
                                    })
                                  }
                                  className="px-2 py-1 border border-slate-300 rounded text-[11px] bg-slate-50 shrink-0"
                                >
                                  <option value="guru">Guru Aktif</option>
                                  <option value="pengurus_yayasan">Pengurus Yayasan</option>
                                  <option value="manual">Manual</option>
                                </select>

                                {sourceType === 'guru' && (
                                  <select
                                    aria-label={`Pilih Guru untuk ${node.jabatan}`}
                                    value={node.guru_id || ''}
                                    onChange={(e) => {
                                      const gid = Number(e.target.value);
                                      const g = guruOptions.find((item) => item.id === gid);
                                      if (g) {
                                        updateStrukturNode(node.id, {
                                          guru_id: g.id,
                                          pengurus_id: null,
                                          source_type: 'guru',
                                          nama: g.nama,
                                          nip: g.nip || g.nuptk || '',
                                        });
                                      } else {
                                        updateStrukturNode(node.id, { guru_id: null });
                                      }
                                    }}
                                    className="flex-1 min-w-0 px-2 py-1 border border-emerald-300 rounded text-xs bg-emerald-50/40"
                                  >
                                    <option value="">-- Pilih Guru ({guruOptions.length}) --</option>
                                    {guruOptions.map((g) => (
                                      <option key={g.id} value={g.id}>
                                        {g.nama}{g.jabatan ? ` · ${g.jabatan}` : ''}
                                      </option>
                                    ))}
                                  </select>
                                )}

                                {sourceType === 'pengurus_yayasan' && (
                                  <select
                                    aria-label={`Pilih Pengurus Yayasan untuk ${node.jabatan}`}
                                    value={node.pengurus_id || ''}
                                    onChange={(e) => {
                                      const pid = Number(e.target.value);
                                      const p = pengurusOptions.find((item) => item.id === pid);
                                      if (p) {
                                        updateStrukturNode(node.id, {
                                          pengurus_id: p.id,
                                          guru_id: null,
                                          source_type: 'pengurus_yayasan',
                                          nama: p.nama,
                                        });
                                      } else {
                                        updateStrukturNode(node.id, { pengurus_id: null });
                                      }
                                    }}
                                    className="flex-1 min-w-0 px-2 py-1 border border-amber-300 rounded text-xs bg-amber-50/40"
                                  >
                                    <option value="">-- Pilih Pengurus Yayasan ({pengurusOptions.length}) --</option>
                                    {pengurusOptions.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                              <input
                                type="text"
                                aria-label={`Nama pejabat manual untuk ${node.jabatan}`}
                                value={node.nama}
                                placeholder="Nama pejabat pada bagan"
                                onChange={(e) => updateStrukturNode(node.id, { nama: e.target.value })}
                                className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="text"
                                aria-label={`NIP atau NUPTK untuk ${node.jabatan}`}
                                value={node.nip || ''}
                                placeholder="Opsional"
                                onChange={(e) => updateStrukturNode(node.id, { nip: e.target.value })}
                                className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs"
                              />
                            </td>
                            <td className="px-2 py-2 text-center">
                              <button
                                type="button"
                                aria-label={`Hapus jabatan ${node.jabatan}`}
                                onClick={() => removeStrukturNode(node.id)}
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                                title="Hapus Baris"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Green & Gold F4 Landscape Org Chart Board */}
          <StrukturOrganisasiChart
            data={data}
            dewanGuru={liveDewanGuru}
            fmtTanggalIndo={fmtTanggalIndo}
          />

          {/* Subtle Action Bar Below Chart (outside print card) */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600 no-print">
            <div>
              Format cetak resmi: <strong>1 halaman kertas F4 Landscape (330 × 215 mm)</strong> · Dewan Guru otomatis menampilkan{' '}
              <strong>{liveDewanGuru.length} guru</strong> non-struktural.
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 hover:bg-emerald-50 hover:border-emerald-300 rounded text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#065227]" />
                  {uploadingAsset === 'logo_kemenag'
                    ? 'Mengunggah...'
                    : data.logo_kemenag_path
                      ? 'Ganti Logo Kemenag'
                      : 'Unggah Logo Kemenag'}
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadAsset(f, 'logo_kemenag');
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 rounded text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingAsset === 'ttd'
                    ? 'Mengunggah...'
                    : data.ttd_kepala_path
                      ? 'Ganti Scan TTD Kepala'
                      : 'Unggah Scan TTD Kepala'}
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadAsset(f, 'ttd');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: VISI, MISI & TUJUAN ==================== */}
      {activeTab === 'visimisi' && (
        <div className="space-y-4">
          {editMode && canEdit && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-200">
                Editor Visi, Misi &amp; Tujuan {data.nama_madrasah}
              </h2>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Visi Divisi</label>
                <textarea
                  rows={3}
                  value={data.visi}
                  onChange={(e) => setData({ ...data, visi: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">Daftar Misi ({data.misi.length})</label>
                  <button
                    type="button"
                    onClick={() => setData({ ...data, misi: [...data.misi, ''] })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-[#3B449B] border border-indigo-200 rounded text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Misi
                  </button>
                </div>
                <div className="space-y-2">
                  {data.misi.map((item, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="text-xs font-semibold text-slate-500 w-5 pt-2 tabular-nums">{idx + 1}.</span>
                      <input
                        type="text"
                        value={item}
                        onChange={(e) => {
                          const next = [...data.misi];
                          next[idx] = e.target.value;
                          setData({ ...data, misi: next });
                        }}
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded"
                      />
                      <button
                        type="button"
                        onClick={() => setData({ ...data, misi: data.misi.filter((_, i) => i !== idx) })}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700">Daftar Tujuan ({data.tujuan.length})</label>
                  <button
                    type="button"
                    onClick={() => setData({ ...data, tujuan: [...data.tujuan, ''] })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-[#3B449B] border border-indigo-200 rounded text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Tujuan
                  </button>
                </div>
                <div className="space-y-2">
                  {data.tujuan.map((item, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="text-xs font-semibold text-slate-500 w-5 pt-2 tabular-nums">{idx + 1}.</span>
                      <input
                        type="text"
                        value={item}
                        onChange={(e) => {
                          const next = [...data.tujuan];
                          next[idx] = e.target.value;
                          setData({ ...data, tujuan: next });
                        }}
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded"
                      />
                      <button
                        type="button"
                        onClick={() => setData({ ...data, tujuan: data.tujuan.filter((_, i) => i !== idx) })}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Official Visi Misi Card */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6">
            <div className="text-center border-b-2 border-slate-900 pb-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{data.nama_madrasah}</div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-1">VISI, MISI, DAN TUJUAN LEMBAGA</h2>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#3B449B] mb-2">A. Visi</h3>
              <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg px-6 py-5 text-center">
                <p className="text-sm sm:text-base font-bold italic text-slate-900 leading-relaxed">
                  “{data.visi}”
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#3B449B] mb-2.5">B. Misi</h3>
              <ol className="space-y-2.5">
                {data.misi.map((m, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-sm text-slate-800 leading-relaxed">
                    <span className="w-6 h-6 rounded bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                      {idx + 1}
                    </span>
                    <span>{m}</span>
                  </li>
                ))}
              </ol>
            </div>

            {data.tujuan.length > 0 && (
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#15803D] mb-2.5">C. Tujuan Pendidikan</h3>
                <ol className="space-y-2.5">
                  {data.tujuan.map((t, idx) => (
                    <li key={idx} className="flex items-start gap-3 text-sm text-slate-800 leading-relaxed">
                      <span className="w-6 h-6 rounded bg-emerald-50 border border-emerald-200 text-xs font-bold text-[#15803D] flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                        {idx + 1}
                      </span>
                      <span>{t}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 flex justify-end">
              <div className="w-full md:w-80 text-sm">
                <div className="text-xs text-slate-600">
                  Mengetahui / Ditetapkan di {data.kota_penetapan || '-'}, {fmtTanggalIndo(data.tanggal_penetapan)}
                </div>
                <div className="text-xs font-bold text-slate-900 mt-1">{data.struktur.jabatan_penandatangan}</div>
                <div className="relative h-16 my-1 flex items-center">
                  {data.stempel_path && (
                    <ProtectedImage src={`/storage/${data.stempel_path}`} alt="Stempel" className="h-14 w-14 object-contain opacity-80" />
                  )}
                  {data.ttd_kepala_path && (
                    <ProtectedImage src={`/storage/${data.ttd_kepala_path}`} alt="TTD Kepala" className="h-14 max-w-[140px] object-contain -ml-5" />
                  )}
                </div>
                <div className="font-bold text-slate-900 underline underline-offset-4">{data.struktur.nama_penandatangan}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: DENAH LOKASI ==================== */}
      {activeTab === 'denah' && (
        <div className="space-y-4">
          {editMode && canEdit && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Editor Denah Lokasi &amp; Tata Ruang {data.jenjang_kode}</h2>
                  <p className="text-xs text-slate-500">
                    Anda dapat mengatur blok zona ruangan interaktif maupun mengunggah gambar denah lokasi asli (.png/.jpg).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded text-xs font-semibold text-[#3B449B] cursor-pointer">
                    <ImageIcon className="w-3.5 h-3.5" />
                    {uploadingAsset === 'denah' ? 'Mengunggah...' : 'Unggah Gambar Denah'}
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadAsset(f, 'denah');
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {data.denah_image_path && (
                    <button
                      type="button"
                      onClick={() => handleSave({ ...data, denah_image_path: '' })}
                      className="px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 border border-red-200 rounded font-medium"
                    >
                      Gunakan Denah Skematik
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Judul Denah</label>
                  <input
                    type="text"
                    value={data.denah.judul_denah}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, judul_denah: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Titik Koordinat (GPS)</label>
                  <input
                    type="text"
                    value={data.denah.koordinat}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, koordinat: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Alamat Lengkap</label>
                  <input
                    type="text"
                    value={data.denah.alamat_ringkas}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, alamat_ringkas: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Akses Jalan Utama</label>
                  <input
                    type="text"
                    value={data.denah.akses_jalan}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, akses_jalan: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Batas Sebelah Utara</label>
                  <input
                    type="text"
                    value={data.denah.batas_utara}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, batas_utara: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Batas Sebelah Timur</label>
                  <input
                    type="text"
                    value={data.denah.batas_timur}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, batas_timur: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Batas Sebelah Selatan</label>
                  <input
                    type="text"
                    value={data.denah.batas_selatan}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, batas_selatan: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Batas Sebelah Barat</label>
                  <input
                    type="text"
                    value={data.denah.batas_barat}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, batas_barat: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Catatan Rute / Petunjuk Arah</label>
                  <input
                    type="text"
                    value={data.denah.catatan_rute}
                    onChange={(e) => setData({ ...data, denah: { ...data.denah, catatan_rute: e.target.value } })}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="pt-2">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">Blok Ruangan / Zona Bangunan pada Denah</span>
                  <button
                    type="button"
                    onClick={addZona}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-[#3B449B] border border-indigo-200 rounded text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Zona
                  </button>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-2 py-2 text-left w-16">Kode</th>
                        <th className="px-2 py-2 text-left">Nama Gedung / Ruang</th>
                        <th className="px-2 py-2 text-left">Fungsi</th>
                        <th className="px-2 py-2 text-center w-20">Kolom</th>
                        <th className="px-2 py-2 text-center w-20">Baris</th>
                        <th className="px-2 py-2 text-center w-20">Lebar</th>
                        <th className="px-2 py-2 text-left w-28">Kategori</th>
                        <th className="px-2 py-2 text-center w-12">Hapus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {data.denah.zonas.map((z) => (
                        <tr key={z.id}>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={z.kode}
                              maxLength={4}
                              onChange={(e) => updateZona(z.id, { kode: e.target.value })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs text-center font-bold"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={z.nama}
                              onChange={(e) => updateZona(z.id, { nama: e.target.value })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={z.fungsi}
                              onChange={(e) => updateZona(z.id, { fungsi: e.target.value })}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={z.col}
                              onChange={(e) => updateZona(z.id, { col: Number(e.target.value) })}
                              className="w-full px-1.5 py-1 border border-slate-300 rounded text-xs bg-white"
                            >
                              <option value={1}>1</option>
                              <option value={2}>2</option>
                              <option value={3}>3</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={z.row}
                              onChange={(e) => updateZona(z.id, { row: Number(e.target.value) })}
                              className="w-full px-1.5 py-1 border border-slate-300 rounded text-xs bg-white"
                            >
                              <option value={1}>1</option>
                              <option value={2}>2</option>
                              <option value={3}>3</option>
                              <option value={4}>4</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={z.colSpan || 1}
                              onChange={(e) => updateZona(z.id, { colSpan: Number(e.target.value) })}
                              className="w-full px-1.5 py-1 border border-slate-300 rounded text-xs bg-white"
                            >
                              <option value={1}>1 Kol</option>
                              <option value={2}>2 Kol</option>
                              <option value={3}>3 Kol</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={z.tone}
                              onChange={(e) => updateZona(z.id, { tone: e.target.value as DenahZonaItem['tone'] })}
                              className="w-full px-1.5 py-1 border border-slate-300 rounded text-xs bg-white"
                            >
                              <option value="primary">Kantor/Utama</option>
                              <option value="emerald">Ibadah/Lab</option>
                              <option value="amber">Kelas/Asrama</option>
                              <option value="slate">Area Umum</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => removeZona(z.id)}
                              className="p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Official Denah Lokasi Card */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b-2 border-slate-900 pb-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{data.nama_madrasah}</div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">{data.denah.judul_denah}</h2>
                <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                  <span>{data.denah.alamat_ringkas}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">{data.denah.koordinat}</span>
                </div>
              </div>
              {canEdit && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded text-xs font-semibold text-slate-700 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingAsset === 'denah' ? 'Mengunggah...' : data.denah_image_path ? 'Ganti Foto Denah' : 'Unggah Foto Denah'}
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadAsset(f, 'denah');
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>

            {data.denah_image_path ? (
              <div className="border border-slate-300 rounded-lg p-3 bg-slate-50 text-center">
                <ProtectedImage
                  src={`/storage/${data.denah_image_path}`}
                  alt={`Denah Lokasi ${data.nama_madrasah}`}
                  className="max-h-[420px] mx-auto rounded object-contain"
                />
              </div>
            ) : (
              <div className="border border-slate-300 rounded-lg bg-slate-50 p-4 space-y-3">
                {/* North Compass & North Boundary */}
                <div className="flex items-center justify-between gap-3 pb-2 border-b border-dashed border-slate-300">
                  <div className="text-xs font-semibold text-slate-700">
                    Batas Utara: <span className="font-normal text-slate-600">{data.denah.batas_utara}</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-bold text-[#3B449B] shrink-0">
                    <Compass className="w-3.5 h-3.5" />
                    UTARA ↑
                  </div>
                </div>

                {/* 3-Col Architectural Campus Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {data.denah.zonas.map((z) => {
                    const cls = TONE_CARD_CLASSES[z.tone] || TONE_CARD_CLASSES.slate;
                    const spanCls =
                      (z.colSpan || 1) >= 3
                        ? 'md:col-span-3'
                        : z.colSpan === 2
                          ? 'md:col-span-2'
                          : 'md:col-span-1';
                    return (
                      <div key={z.id} className={`border rounded-md p-3.5 ${cls.card} ${spanCls}`}>
                        <div className="flex items-start gap-2.5">
                          <span className={`px-2 py-0.5 rounded text-xs font-bold shrink-0 ${cls.badge}`}>
                            {z.kode}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-bold leading-snug">{z.nama}</div>
                            {z.fungsi && <div className="text-xs text-slate-600 mt-0.5">{z.fungsi}</div>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Main Road Strip */}
                <div className="bg-slate-800 text-white rounded px-4 py-2 text-center text-xs font-semibold tracking-wide">
                  AKSES JALAN UTAMA: {data.denah.akses_jalan}
                </div>
              </div>
            )}

            {/* 4-Side Boundaries & Route Note */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                <div className="text-[11px] font-bold uppercase text-slate-500">Sebelah Utara</div>
                <div className="text-xs font-medium text-slate-900 mt-1">{data.denah.batas_utara}</div>
              </div>
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                <div className="text-[11px] font-bold uppercase text-slate-500">Sebelah Timur</div>
                <div className="text-xs font-medium text-slate-900 mt-1">{data.denah.batas_timur}</div>
              </div>
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                <div className="text-[11px] font-bold uppercase text-slate-500">Sebelah Selatan</div>
                <div className="text-xs font-medium text-slate-900 mt-1">{data.denah.batas_selatan}</div>
              </div>
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                <div className="text-[11px] font-bold uppercase text-slate-500">Sebelah Barat</div>
                <div className="text-xs font-medium text-slate-900 mt-1">{data.denah.batas_barat}</div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="text-xs text-slate-600 max-w-lg">
                <div className="font-semibold text-slate-800 mb-0.5 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#3B449B]" />
                  Petunjuk Akses Lokasi
                </div>
                <p>{data.denah.catatan_rute}</p>
              </div>
              <div className="w-full md:w-80 text-sm">
                <div className="text-xs text-slate-600">
                  Disahkan di {data.kota_penetapan || '-'}, {fmtTanggalIndo(data.tanggal_penetapan)}
                </div>
                <div className="text-xs font-bold text-slate-900 mt-1">{data.struktur.jabatan_penandatangan}</div>
                <div className="relative h-16 my-1 flex items-center">
                  {data.stempel_path && (
                    <ProtectedImage src={`/storage/${data.stempel_path}`} alt="Stempel" className="h-14 w-14 object-contain opacity-80" />
                  )}
                  {data.ttd_kepala_path && (
                    <ProtectedImage src={`/storage/${data.ttd_kepala_path}`} alt="TTD Kepala" className="h-14 max-w-[140px] object-contain -ml-5" />
                  )}
                </div>
                <div className="font-bold text-slate-900 underline underline-offset-4">{data.struktur.nama_penandatangan}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PDF Preview Modal */}
      {previewBagian && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-300 rounded-md shadow-2xl w-full max-w-5xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-3 bg-[#3B449B] text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">
                  Pratinjau Dokumen Resmi — {data.nama_madrasah}
                </h3>
                <p className="text-[11px] text-indigo-100">
                  Tertanda {data.struktur.jabatan_penandatangan} ({data.struktur.nama_penandatangan})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => previewFrameRef.current?.contentWindow?.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-[#3B449B] text-xs font-bold rounded hover:bg-indigo-50"
                >
                  <Printer className="w-3.5 h-3.5" /> Cetak
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(previewBagian)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadWord(previewBagian)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-900 text-xs font-bold rounded"
                >
                  <FileText className="w-3.5 h-3.5" /> Unduh Word
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewBagian(null)}
                  className="p-1.5 text-indigo-100 hover:text-white rounded hover:bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <ProtectedPdfFrame
              iframeRef={previewFrameRef}
              key={`divisi-profil-preview-${data.jenjang_id}-${previewBagian}-${data.updated_at || ''}`}
              src={withJenjang(`/api/divisi-dokumen-profil/pdf?bagian=${previewBagian}`)}
              title="Pratinjau Profil Struktur Organisasi, Visi Misi & Denah"
              className="w-full h-[78vh] bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
