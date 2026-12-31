import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Trash2,
  Save,
  CheckCircle2,
  AlertCircle,
  Image as ImageIcon,
  Layers,
  Plus,
  Edit3,
  UserPlus,
  BookOpen,
  Sparkles,
  GraduationCap,
  Search,
  FileSpreadsheet,
  Download,
  FileText,
  ExternalLink,
  X,
  CalendarDays,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, uploadExcelFile, uploadFile, withJenjang } from '../lib/api';
import { ProtectedImage } from './ProtectedMedia';
import { getUnitTerms } from '../lib/unitTerms';
import { JadwalMengajarView } from './JadwalMengajarView';
import type {
  AuthUser,
  MapelPresetItem,
  MataPelajaranRow,
  ProfilMadrasah,
  SantriKelasRow,
  SiswaRow,
  UstadzRow,
} from '../types';

const DEFAULT_CURRICULUM_LIST = [
  'Kurikulum Merdeka',
  'Kurikulum 2013 (K-13)',
  'Kurikulum Madrasah Diniyah (KMA / MDT)',
  'Kurikulum Pendidikan Kesetaraan (Paket A / B / C)',
  'Kurikulum Pondok Pesantren / Salafiyah',
];

const STRICT_MADRASAH_CURRICULUMS = ['Kurikulum Merdeka', 'Kurikulum 13'];

function getDefaultCurriculumsForUnit(jenjangKode?: string): string[] {
  return ['MTS', 'MA'].includes(String(jenjangKode || '').toUpperCase())
    ? STRICT_MADRASAH_CURRICULUMS
    : DEFAULT_CURRICULUM_LIST;
}

const TINGKAT_OPTIONS = [
  'Ula / Awaliyah',
  'Kelas 1 Ula',
  'Kelas 2 Ula',
  'Kelas 3 Ula',
  'Kelas 4 Ula',
  'Kelas 5 Ula',
  'Kelas 6 Ula',
  'Wustho',
  'Kelas 1 Wustho',
  'Kelas 2 Wustho',
  'Kelas 3 Wustho',
  'Ulya',
  'Paket A (Setara SD)',
  'Paket B (Setara SMP)',
  'Paket C (Setara SMA)',
  'TPQ / PAUD',
];

function isImagePath(p?: string) {
  return Boolean(p && /\.(png|jpe?g|webp)$/i.test(p));
}

// ==================== 1. UPLOAD KOP SURAT ====================
export function KopSuratSubmenu({
  form,
  setForm,
  onSaved,
  jenjangKode,
}: {
  form: ProfilMadrasah;
  setForm: React.Dispatch<React.SetStateAction<ProfilMadrasah>>;
  onSaved: () => void;
  jenjangKode?: string;
}) {
  const terms = getUnitTerms(jenjangKode);
  const [uploadingField, setUploadingField] = useState<'kop_surat_path' | 'kop_yayasan_path' | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const persistKop = async (nextForm: ProfilMadrasah, successText: string) => {
    setSaving(true);
    setMsg(null);
    try {
      const updated = await apiFetch<ProfilMadrasah>('/api/profil', {
        method: 'PUT',
        body: JSON.stringify(nextForm),
      });
      setForm(updated);
      setMsg({ type: 'ok', text: successText });
      onSaved();
    } catch (e: any) {
      setMsg({ type: 'err', text: e.message || 'Gagal menyimpan pengaturan Kop Surat.' });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadKop = async (field: 'kop_surat_path' | 'kop_yayasan_path', file?: File) => {
    if (!file) return;
    if (!/\.(png|jpe?g)$/i.test(file.name)) {
      setMsg({ type: 'err', text: 'Gunakan file gambar berformat .JPG, .JPEG, atau .PNG.' });
      return;
    }
    setUploadingField(field);
    setMsg(null);
    try {
      const res = await uploadFile(file, 'kop_surat');
      const nextForm = { ...form, [field]: res.lokasi_file };
      setForm(nextForm);
      await persistKop(
        nextForm,
        `${field === 'kop_surat_path' ? 'Kop Surat Lembaga' : 'Kop Surat Yayasan'} berhasil diunggah & diterapkan ke seluruh dokumen.`
      );
    } catch (e: any) {
      setMsg({ type: 'err', text: e.message || 'Gagal mengunggah gambar Kop Surat.' });
    } finally {
      setUploadingField(null);
    }
  };

  const handleResetKop = async (field: 'kop_surat_path' | 'kop_yayasan_path') => {
    const nextForm = { ...form, [field]: '' };
    setForm(nextForm);
    await persistKop(
      nextForm,
      `${field === 'kop_surat_path' ? 'Kop Surat Lembaga' : 'Kop Surat Yayasan'} dikembalikan ke format bawaan aplikasi.`
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 text-xs text-emerald-950 space-y-1">
        <div className="font-bold">Penggantian Kop Surat Global Presisi Tinggi</div>
        <p className="text-emerald-900/90 leading-relaxed">
          Gambar Kop Surat (.JPG / .PNG) yang Anda unggah otomatis menggantikan header Kop pada <strong>seluruh dokumen</strong> (SK Pengangkatan Guru/Bendahara/Operator, Surat Pengantar, Surat Laporan LPJ, Pernyataan Tanggung Jawab, ARKAS 2026, Honorarium, Berita Acara Kas, Inventaris, Kwitansi/Nota F4, PDF &amp; Word) secara proporsional tanpa mengubah tata letak atau isi dokumen yang sudah jadi.
        </p>
      </div>

      {msg && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Kop Surat Lembaga */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">1. Kop Surat Lembaga / Madrasah / PKBM</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Dipakai pada seluruh LPJ, SPJ, SK Bendahara/Operator, Buku Kas, ARKAS, dan Lampiran Lembaga ini. Rekomendasi rasio lebar: 2100 x 420 px (.PNG / .JPG).
              </p>
            </div>
          </div>

          <div className="border border-dashed border-slate-300 rounded-lg bg-slate-50 p-4 min-h-[150px] flex items-center justify-center">
            {form.kop_surat_path ? (
              <ProtectedImage
                src={`/storage/${form.kop_surat_path}`}
                alt="Preview Kop Surat Lembaga"
                className="max-h-36 w-full object-contain bg-white rounded border border-slate-200 p-1"
              />
            ) : (
              <div className="text-center text-xs text-slate-500 space-y-1">
                <ImageIcon className="w-7 h-7 mx-auto text-slate-400" />
                <div>Menggunakan Kop Surat Bawaan Aplikasi</div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploadingField === 'kop_surat_path' ? 'Mengunggah...' : 'Upload Gambar Kop Lembaga (.JPG/.PNG)'}
              <input
                type="file"
                accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                className="hidden"
                disabled={Boolean(uploadingField) || saving}
                onChange={(e) => {
                  handleUploadKop('kop_surat_path', e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {form.kop_surat_path && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleResetKop('kop_surat_path')}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" /> Kembalikan ke Kop Bawaan
              </button>
            )}
          </div>
        </div>

        {/* Kop Surat Yayasan (Khusus SK GTT/Ustadz) */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              2. Kop Surat Yayasan (Khusus SK Pengangkatan {terms.pendidikLengkap})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Opsional. Jika diunggah, SK Yayasan GTT memakai gambar ini; jika dikosongkan dan Kop Lembaga terisi, SK Yayasan juga memakai Kop Utama di sebelah kiri.
            </p>
          </div>

          <div className="border border-dashed border-slate-300 rounded-lg bg-slate-50 p-4 min-h-[150px] flex items-center justify-center">
            {form.kop_yayasan_path ? (
              <ProtectedImage
                src={`/storage/${form.kop_yayasan_path}`}
                alt="Preview Kop Surat Yayasan"
                className="max-h-36 w-full object-contain bg-white rounded border border-slate-200 p-1"
              />
            ) : (
              <div className="text-center text-xs text-slate-500 space-y-1">
                <ImageIcon className="w-7 h-7 mx-auto text-slate-400" />
                <div>Belum ada Kop Yayasan terpisah</div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploadingField === 'kop_yayasan_path' ? 'Mengunggah...' : 'Upload Kop Yayasan (.JPG/.PNG)'}
              <input
                type="file"
                accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                className="hidden"
                disabled={Boolean(uploadingField) || saving}
                onChange={(e) => {
                  handleUploadKop('kop_yayasan_path', e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {form.kop_yayasan_path && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleResetKop('kop_yayasan_path')}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" /> Hapus Kop Yayasan
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => persistKop(form, 'Pengaturan Kop Surat tersimpan.')}
          className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Menyimpan...' : 'Simpan Pengaturan Kop'}
        </button>
      </div>
    </div>
  );
}

// ==================== 2. SUBMENU KELAS / ROMBEL ====================
export function KelasSubmenu({
  onAddStudentToClass,
  onChanged,
  user,
  jenjangKode,
}: {
  onAddStudentToClass: (kelasId: number) => void;
  onChanged?: () => void;
  user?: AuthUser | null;
  jenjangKode?: string;
}) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN_YAYASAN';
  const terms = getUnitTerms(jenjangKode);
  const tahun = getApiTahun();
  const [rows, setRows] = useState<SantriKelasRow[]>([]);
  const [ustadzList, setUstadzList] = useState<UstadzRow[]>([]);
  const [curriculums, setCurriculums] = useState<string[]>(() => getDefaultCurriculumsForUnit(jenjangKode));
  const [showInactive, setShowInactive] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const excelRef = useRef<HTMLInputElement | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [jadwalRombelId, setJadwalRombelId] = useState<number | null>(null);

  const emptyForm = {
    tahun,
    tingkat: 'Ula / Awaliyah',
    nama_kelas: '',
    alias: '',
    kurikulum: 'Kurikulum Merdeka',
    wali_kelas: '',
    jumlah_putra: 0,
    jumlah_putri: 0,
    keterangan: '',
    aktif: 1,
  };
  const [form, setForm] = useState(emptyForm);

  const load = async () => {
    const jk = jenjangKode ? `?jenjangKode=${encodeURIComponent(jenjangKode)}` : '';
    const fallbackList = getDefaultCurriculumsForUnit(jenjangKode);
    const [kRows, uRows, presets] = await Promise.all([
      apiFetch<SantriKelasRow[]>('/api/santri'),
      apiFetch<UstadzRow[]>('/api/ustadz').catch(() => []),
      apiFetch<{ curriculums: string[] }>(`/api/mapel/presets${jk}`).catch(() => ({ curriculums: fallbackList })),
    ]);
    setRows(kRows);
    setUstadzList(uRows);
    if (presets?.curriculums?.length) setCurriculums(presets.curriculums);
  };

  useEffect(() => {
    load();
  }, []);

  const displayedRows = useMemo(
    () => (showInactive ? rows : rows.filter((r) => (r.aktif ?? 1) === 1)),
    [rows, showInactive]
  );

  const openAdd = () => {
    setEditId(null);
    setForm({ ...emptyForm, kurikulum: curriculums[0] || 'Kurikulum Merdeka' });
    setShowModal(true);
    setMsg('');
    setErr('');
  };

  const openEdit = (r: SantriKelasRow) => {
    setEditId(r.id);
    setForm({
      tahun: r.tahun || tahun,
      tingkat: r.tingkat || 'Ula / Awaliyah',
      nama_kelas: r.nama_kelas || '',
      alias: r.alias || '',
      kurikulum: r.kurikulum || curriculums[0] || 'Kurikulum Merdeka',
      wali_kelas: r.wali_kelas || '',
      jumlah_putra: Number(r.jumlah_putra || 0),
      jumlah_putri: Number(r.jumlah_putri || 0),
      keterangan: r.keterangan || '',
      aktif: (r.aktif ?? 1) ? 1 : 0,
    });
    setShowModal(true);
    setMsg('');
    setErr('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      if (editId) {
        await apiFetch(`/api/santri/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setMsg('Data kelas berhasil diperbarui.');
      } else {
        await apiFetch('/api/santri', { method: 'POST', body: JSON.stringify(form) });
        setMsg('Kelas baru berhasil ditambahkan.');
      }
      setShowModal(false);
      await load();
      onChanged?.();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menyimpan data kelas.');
    }
  };

  const handleDelete = async (r: SantriKelasRow) => {
    setErr('');
    setMsg('');
    await apiFetch(`/api/santri/${r.id}`, { method: 'DELETE' });
    setMsg(`Kelas ${r.nama_kelas} telah dihapus.`);
    await load();
    onChanged?.();
  };

  const handleImportExcel = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    setErr('');
    setMsg('');
    try {
      const res = await uploadExcelFile(withJenjang('/api/santri/excel-import'), file);
      setMsg(`Impor Kelas selesai: ${res.imported} baru, ${res.updated} diperbarui, ${res.skipped} dilewati.`);
      await load();
      onChanged?.();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengimpor Excel rombel.');
    } finally {
      setImporting(false);
      if (excelRef.current) excelRef.current.value = '';
    }
  };

  const totalSiswaAktif = displayedRows.reduce(
    (sum, r) => sum + (Number(r.siswa_aktif_count ?? 0) > 0 ? Number(r.siswa_aktif_count) : Number(r.jumlah_putra || 0) + Number(r.jumlah_putri || 0)),
    0
  );

  if (jadwalRombelId !== null) {
    return (
      <JadwalMengajarView
        rombelId={jadwalRombelId}
        user={user}
        activeTahun={tahun}
        onBack={() => {
          setJadwalRombelId(null);
          load();
          onChanged?.();
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Daftar Kelas / Rombongan Belajar Aktif (TA {tahun})</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur tingkat, nama kelas, alias, kurikulum, wali kelas, serta tambah siswa langsung ke dalam rombel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-white border border-slate-200 px-3 py-2 rounded-lg cursor-pointer">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Tampilkan Nonaktif
          </label>
          <button
            type="button"
            onClick={() => {
              setErr('');
              downloadAuthFile(withJenjang('/api/santri/excel-export'), `data-kelas-${tahun}.xlsx`).catch((ex: any) =>
                setErr(ex?.message || 'Gagal mengekspor Excel kelas.')
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" /> Ekspor Excel
          </button>
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={() => excelRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-semibold rounded-lg hover:bg-emerald-100 whitespace-nowrap"
              >
                <Upload className="w-4 h-4" /> {importing ? 'Mengimpor...' : 'Impor Excel'}
              </button>
              <input ref={excelRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => handleImportExcel(e.target.files?.[0])} />
            </>
          ) : (
            <span className="px-2.5 py-1.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-[11px] font-medium">
              Impor Excel: Khusus Admin Yayasan
            </span>
          )}
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" /> Tambah Kelas
          </button>
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{msg}</div>
      )}
      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Jumlah Kelas Aktif</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
            {rows.filter((r) => (r.aktif ?? 1) === 1).length} Rombel
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total {terms.isPkbm ? 'Siswa' : 'Siswa / Santri'} Terdaftar</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{totalSiswaAktif} Siswa</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Tahun Pelajaran</div>
          <div className="text-lg font-bold font-mono text-slate-900 mt-1">
            {tahun}/{tahun + 1}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tingkat &amp; Kelas</th>
              <th className="text-left px-4 py-3 font-semibold">Alias</th>
              <th className="text-left px-4 py-3 font-semibold">Kurikulum</th>
              <th className="text-left px-4 py-3 font-semibold">Wali Kelas</th>
              <th className="text-right px-4 py-3 font-semibold">Jumlah Siswa</th>
              <th className="text-left px-4 py-3 font-semibold">Status</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {displayedRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  <Layers className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Belum ada kelas aktif. Klik &ldquo;Tambah Kelas&rdquo; untuk memulai.
                </td>
              </tr>
            ) : (
              displayedRows.map((r) => {
                const countIndiv = Number(r.siswa_aktif_count ?? 0);
                const countPutra = countIndiv > 0 ? Number(r.siswa_putra_count ?? 0) : Number(r.jumlah_putra || 0);
                const countPutri = countIndiv > 0 ? Number(r.siswa_putri_count ?? 0) : Number(r.jumlah_putri || 0);
                const totalSiswa = countIndiv > 0 ? countIndiv : countPutra + countPutri;
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{r.nama_kelas}</div>
                      <div className="text-xs text-slate-500">{r.tingkat}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs font-mono text-slate-700">{r.alias || '-'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{r.kurikulum || 'Kurikulum Merdeka'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{r.wali_kelas || '-'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      <div className="font-bold text-emerald-900">{totalSiswa} Siswa</div>
                      <div className="text-[11px] text-slate-500">
                        L: {countPutra} · P: {countPutri}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold">
                      <span className={(r.aktif ?? 1) === 1 ? 'text-emerald-800' : 'text-slate-400'}>
                        {(r.aktif ?? 1) === 1 ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setJadwalRombelId(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-indigo-50 border border-indigo-300 text-[#3B449B] rounded hover:bg-indigo-100"
                          title="Buka Jadwal Mengajar kelas ini"
                        >
                          <CalendarDays className="w-3.5 h-3.5" /> Jadwal Mengajar
                        </button>
                        <button
                          type="button"
                          onClick={() => onAddStudentToClass(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-50 border border-emerald-700 text-emerald-900 rounded hover:bg-emerald-100"
                          title="Tambah siswa langsung ke kelas ini"
                        >
                          <UserPlus className="w-3.5 h-3.5" /> Tambah Siswa
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 bg-white rounded hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(r)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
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
        </table>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">{editId ? 'Edit Kelas / Rombel' : 'Tambah Kelas / Rombel Baru'}</h3>
              <button type="button" onClick={() => setShowModal(false)} className="text-emerald-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kurikulum Kelas</label>
                <select
                  value={form.kurikulum}
                  onChange={(e) => setForm({ ...form, kurikulum: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {curriculums.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tingkat</label>
                <select
                  value={TINGKAT_OPTIONS.includes(form.tingkat) ? form.tingkat : 'LAINNYA'}
                  onChange={(e) => {
                    if (e.target.value !== 'LAINNYA') setForm({ ...form, tingkat: e.target.value });
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {TINGKAT_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  {!TINGKAT_OPTIONS.includes(form.tingkat) && <option value="LAINNYA">{form.tingkat}</option>}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas</label>
                <input
                  type="text"
                  required
                  value={form.nama_kelas}
                  onChange={(e) => setForm({ ...form, nama_kelas: e.target.value })}
                  placeholder="Contoh: Kelas 1 Ula A / Paket B VIII"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Alias / Kode Singkat Kelas</label>
                <input
                  type="text"
                  value={form.alias}
                  onChange={(e) => setForm({ ...form, alias: e.target.value })}
                  placeholder="Contoh: 1A / VII-B / PKB-8"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Wali Kelas (Pilih {terms.pendidikLengkap} atau Ketik)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={ustadzList.some((u) => u.nama === form.wali_kelas) ? form.wali_kelas : ''}
                    onChange={(e) => {
                      if (e.target.value) setForm({ ...form, wali_kelas: e.target.value });
                    }}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Pilih dari Data {terms.pendidikLengkap} --</option>
                    {ustadzList.map((u) => (
                      <option key={u.id} value={u.nama}>
                        {u.nama} ({u.jabatan})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={form.wali_kelas}
                    onChange={(e) => setForm({ ...form, wali_kelas: e.target.value })}
                    placeholder="Atau ketik manual nama wali kelas"
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Rekap Putra (Manual/Sinkron)</label>
                <input
                  type="number"
                  min={0}
                  value={form.jumlah_putra}
                  onChange={(e) => setForm({ ...form, jumlah_putra: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Rekap Putri (Manual/Sinkron)</label>
                <input
                  type="number"
                  min={0}
                  value={form.jumlah_putri}
                  onChange={(e) => setForm({ ...form, jumlah_putri: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={form.keterangan}
                  onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                  placeholder="Keterangan kelas (opsional)"
                  className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.aktif === 1}
                    onChange={(e) => setForm({ ...form, aktif: e.target.checked ? 1 : 0 })}
                  />
                  Kelas Aktif
                </label>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg"
              >
                Batal
              </button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg">
                {editId ? 'Simpan Perubahan' : 'Simpan Kelas'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ==================== 3. SUBMENU MATA PELAJARAN & KURIKULUM ====================
export function MataPelajaranSubmenu({ jenjangKode }: { jenjangKode?: string } = {}) {
  const terms = getUnitTerms(jenjangKode);
  const tahun = getApiTahun();
  const [curriculums, setCurriculums] = useState<string[]>(() => getDefaultCurriculumsForUnit(jenjangKode));
  const [catalog, setCatalog] = useState<Record<string, MapelPresetItem[]>>({});
  const [selectedKurikulum, setSelectedKurikulum] = useState<string>('Kurikulum Merdeka');
  const [savedRows, setSavedRows] = useState<MataPelajaranRow[]>([]);
  const [ustadzList, setUstadzList] = useState<UstadzRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const emptyForm = {
    kurikulum: selectedKurikulum,
    kode_mapel: '',
    nama_mapel: '',
    kelompok: 'Umum / Wajib',
    kkm: 75,
    jam_per_minggu: 2,
    guru_pengampu: '',
    aktif: 1,
  };
  const [form, setForm] = useState(emptyForm);

  const loadAll = async () => {
    const jk = jenjangKode ? `?jenjangKode=${encodeURIComponent(jenjangKode)}` : '';
    const [presets, mapels, uRows] = await Promise.all([
      apiFetch<{ curriculums: string[]; catalog: Record<string, MapelPresetItem[]> }>(`/api/mapel/presets${jk}`),
      apiFetch<MataPelajaranRow[]>('/api/mapel'),
      apiFetch<UstadzRow[]>('/api/ustadz').catch(() => []),
    ]);
    if (presets?.curriculums?.length) {
      setCurriculums(presets.curriculums);
      setCatalog(presets.catalog || {});
      if (!presets.curriculums.includes(selectedKurikulum)) {
        setSelectedKurikulum(presets.curriculums[0]);
      }
    }
    setSavedRows(mapels);
    setUstadzList(uRows);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const savedForSelected = useMemo(
    () => savedRows.filter((r) => r.kurikulum === selectedKurikulum),
    [savedRows, selectedKurikulum]
  );

  const presetItems = catalog[selectedKurikulum] || [];
  const savedNameSet = useMemo(
    () => new Set(savedForSelected.map((r) => r.nama_mapel.trim().toLowerCase())),
    [savedForSelected]
  );
  const missingPresetCount = presetItems.filter((p) => !savedNameSet.has(p.nama_mapel.trim().toLowerCase())).length;

  const handleApplyPreset = async () => {
    setApplying(true);
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ added: number }>('/api/mapel/apply-preset', {
        method: 'POST',
        body: JSON.stringify({ kurikulum: selectedKurikulum }),
      });
      setMsg(
        res.added > 0
          ? `Berhasil menerapkan ${res.added} mata pelajaran standar ${selectedKurikulum} ke database TA ${tahun}.`
          : `Seluruh mata pelajaran standar ${selectedKurikulum} sudah lengkap tersimpan di database.`
      );
      await loadAll();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menerapkan paket mata pelajaran.');
    } finally {
      setApplying(false);
    }
  };

  const handleSaveMapel = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const payload = { ...form, kurikulum: selectedKurikulum };
      if (editId) {
        await apiFetch(`/api/mapel/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg('Mata pelajaran diperbarui.');
      } else {
        await apiFetch('/api/mapel', { method: 'POST', body: JSON.stringify(payload) });
        setMsg('Mata pelajaran baru ditambahkan.');
      }
      setEditId(null);
      setShowForm(false);
      setForm({ ...emptyForm, kurikulum: selectedKurikulum });
      await loadAll();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menyimpan mata pelajaran.');
    }
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/mapel/${id}`, { method: 'DELETE' });
    setMsg('Mata pelajaran dihapus.');
    await loadAll();
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex-1 min-w-[260px]">
            <label className="block text-xs font-bold text-slate-800 mb-1.5">
              Pilih Kurikulum (Otomatis Menampilkan Daftar Lengkap Mata Pelajaran)
            </label>
            <select
              value={selectedKurikulum}
              onChange={(e) => {
                setSelectedKurikulum(e.target.value);
                setForm((prev) => ({ ...prev, kurikulum: e.target.value }));
                setMsg('');
              }}
              className="w-full px-3.5 py-2.5 text-sm font-semibold border border-emerald-700 rounded-lg bg-emerald-50/40 text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-800"
            >
              {curriculums.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={handleApplyPreset}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              {applying
                ? 'Menerapkan...'
                : missingPresetCount > 0
                ? `Terapkan Semua ${presetItems.length} Mapel Kurikulum Ini`
                : `Semua ${presetItems.length} Mapel Terpasang`}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditId(null);
                setForm({ ...emptyForm, kurikulum: selectedKurikulum });
                setShowForm(!showForm);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-semibold rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" /> {showForm ? 'Tutup Form' : 'Tambah Mapel Kustom'}
            </button>
          </div>
        </div>

        <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <span>
            Katalog Standar <strong>{selectedKurikulum}</strong>: <strong>{presetItems.length} Mata Pelajaran</strong> · Tersimpan di database lembaga (TA {tahun}):{' '}
            <strong className="text-emerald-900">{savedForSelected.length} Mapel</strong>
          </span>
        </div>
      </div>

      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{msg}</div>}
      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>}

      {showForm && (
        <form onSubmit={handleSaveMapel} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
            {editId ? 'Edit Mata Pelajaran' : `Tambah Mata Pelajaran (${selectedKurikulum})`}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Mapel</label>
              <input
                type="text"
                required
                value={form.kode_mapel}
                onChange={(e) => setForm({ ...form, kode_mapel: e.target.value.toUpperCase() })}
                placeholder="PAI / MTK"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Mata Pelajaran</label>
              <input
                type="text"
                required
                value={form.nama_mapel}
                onChange={(e) => setForm({ ...form, nama_mapel: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kelompok</label>
              <input
                type="text"
                value={form.kelompok}
                onChange={(e) => setForm({ ...form, kelompok: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">KKM</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.kkm}
                  onChange={(e) => setForm({ ...form, kkm: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">JP/Mgg</label>
                <input
                  type="number"
                  min={1}
                  value={form.jam_per_minggu}
                  onChange={(e) => setForm({ ...form, jam_per_minggu: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">{terms.pendidikLengkap} Pengampu (Opsional)</label>
              <select
                value={form.guru_pengampu}
                onChange={(e) => setForm({ ...form, guru_pengampu: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">-- Belum ditentukan --</option>
                {ustadzList.map((u) => (
                  <option key={u.id} value={u.nama}>
                    {u.nama}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2 flex items-end justify-end gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
                Batal
              </button>
              <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
                Simpan Mapel
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Automatic Catalog Preview for Selected Curriculum */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-emerald-800" />
            Daftar Otomatis Mata Pelajaran Standar: {selectedKurikulum}
          </div>
          <span className="text-[11px] font-mono text-slate-500">{presetItems.length} Mapel Standar</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5">Kode</th>
                <th className="text-left px-4 py-2.5">Nama Mata Pelajaran</th>
                <th className="text-left px-4 py-2.5">Kelompok</th>
                <th className="text-right px-4 py-2.5">KKM</th>
                <th className="text-right px-4 py-2.5">Jam/Minggu</th>
                <th className="text-left px-4 py-2.5">Status Database</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {presetItems.map((p) => {
                const isSaved = savedNameSet.has(p.nama_mapel.trim().toLowerCase());
                return (
                  <tr key={p.kode_mapel} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono font-bold text-slate-700">{p.kode_mapel}</td>
                    <td className="px-4 py-2 font-semibold text-slate-900">{p.nama_mapel}</td>
                    <td className="px-4 py-2 text-slate-600">{p.kelompok}</td>
                    <td className="px-4 py-2 text-right font-mono">{p.kkm}</td>
                    <td className="px-4 py-2 text-right font-mono">{p.jam_per_minggu} JP</td>
                    <td className="px-4 py-2 font-semibold">
                      {isSaved ? (
                        <span className="text-emerald-800">Terpasang di Database</span>
                      ) : (
                        <span className="text-amber-700">Siap Diterapkan</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Saved Mapel in DB for active Jenjang + Tahun */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-emerald-950 text-white flex items-center justify-between">
          <div className="text-xs font-bold">Mata Pelajaran Tersimpan di Lembaga ({selectedKurikulum})</div>
          <span className="text-[11px] font-mono text-emerald-200">{savedForSelected.length} Aktif</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5">Kode</th>
                <th className="text-left px-4 py-2.5">Mata Pelajaran</th>
                <th className="text-left px-4 py-2.5">Kelompok</th>
                <th className="text-left px-4 py-2.5">Pengampu</th>
                <th className="text-right px-4 py-2.5">KKM / JP</th>
                <th className="text-right px-4 py-2.5">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {savedForSelected.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Belum ada mapel tersimpan untuk kurikulum ini. Klik &ldquo;Terapkan Semua Mapel Kurikulum Ini&rdquo; di atas untuk mengaktifkan seluruh mapel otomatis.
                  </td>
                </tr>
              ) : (
                savedForSelected.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono font-bold text-slate-800">{m.kode_mapel}</td>
                    <td className="px-4 py-2 font-semibold text-slate-900">{m.nama_mapel}</td>
                    <td className="px-4 py-2 text-slate-600">{m.kelompok}</td>
                    <td className="px-4 py-2 text-slate-700">{m.guru_pengampu || '-'}</td>
                    <td className="px-4 py-2 text-right font-mono">
                      KKM {m.kkm} · {m.jam_per_minggu} JP
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditId(m.id);
                            setForm({
                              kurikulum: m.kurikulum,
                              kode_mapel: m.kode_mapel,
                              nama_mapel: m.nama_mapel,
                              kelompok: m.kelompok,
                              kkm: m.kkm,
                              jam_per_minggu: m.jam_per_minggu,
                              guru_pengampu: m.guru_pengampu || '',
                              aktif: m.aktif,
                            });
                            setShowForm(true);
                          }}
                          className="px-2 py-1 border border-slate-200 rounded hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(m.id)}
                          className="px-2 py-1 border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ==================== 4. SUBMENU SANTRI / SISWA DAPODIK & EMIS ====================
const SISWA_DOC_FIELDS: Array<{ key: keyof Omit<SiswaRow, 'id'>; label: string; hint: string }> = [
  { key: 'foto_path', label: 'Foto Profil Siswa', hint: 'JPG / PNG pas foto' },
  { key: 'scan_ktp_path', label: 'Scan KTP / KIA / Kartu Pelajar', hint: 'JPG / PNG / PDF' },
  { key: 'scan_kk_path', label: 'Scan Kartu Keluarga (KK)', hint: 'JPG / PNG / PDF' },
  { key: 'scan_akta_path', label: 'Scan Akta Kelahiran', hint: 'JPG / PNG / PDF' },
  { key: 'scan_ijazah_sd_path', label: 'Scan Ijazah / SKL SD / MI', hint: 'JPG / PNG / PDF' },
  { key: 'scan_ijazah_smp_path', label: 'Scan Ijazah / SKL SMP / MTs', hint: 'JPG / PNG / PDF' },
  { key: 'scan_ijazah_sma_path', label: 'Scan Ijazah SMA / MA (Jika Ada)', hint: 'JPG / PNG / PDF' },
];

function computeUmurClientLabel(tgl?: string): string {
  const m = String(tgl || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const by = Number(m[1]);
  const bm = Number(m[2]);
  const bd = Number(m[3]);
  const now = new Date();
  let years = now.getFullYear() - by;
  let months = now.getMonth() + 1 - bm;
  if (now.getDate() < bd) months--;
  if (months < 0) {
    years--;
    months += 12;
  }
  if (years < 0 || years > 100) return '';
  return `${years} th, ${months} bln`;
}

export function SiswaDapodikView({
  preselectKelasId,
  onClearPreselect,
  onChanged,
  user,
  jenjangKode,
}: {
  preselectKelasId?: number | null;
  onClearPreselect?: () => void;
  onChanged?: () => void;
  user?: AuthUser | null;
  jenjangKode?: string;
}) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN_YAYASAN';
  const isEmis4Unit = ['MTS', 'MA', 'ULA', 'WST'].includes(String(jenjangKode || '').toUpperCase());
  const terms = getUnitTerms(jenjangKode);
  const tahun = getApiTahun();
  const [siswaRows, setSiswaRows] = useState<SiswaRow[]>([]);
  const [kelasRows, setKelasRows] = useState<SantriKelasRow[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [filterKelasId, setFilterKelasId] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('AKTIF');
  const [showRombelSummary, setShowRombelSummary] = useState(false);

  const [showModal, setShowModal] = useState(false);
  const [modalTab, setModalTab] = useState<'identitas' | 'alamat' | 'ortu' | 'berkas'>('identitas');
  const [editId, setEditId] = useState<number | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const excelRef = useRef<HTMLInputElement | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const buildEmptySiswa = (kelasId: number | null = null): Omit<SiswaRow, 'id'> => ({
    tahun,
    kelas_id: kelasId,
    nis: '',
    nisn: '',
    nik: '',
    no_kk: '',
    nama: '',
    jenis_kelamin: 'L',
    tempat_lahir: '',
    tanggal_lahir: '',
    agama: 'Islam',
    anak_ke: 1,
    jumlah_saudara: 1,
    alamat: '',
    rt_rw: '',
    dusun: '',
    desa: '',
    kecamatan: '',
    kabupaten: '',
    kode_pos: '',
    no_hp: '',
    nama_ayah: '',
    nik_ayah: '',
    pekerjaan_ayah: '',
    nama_ibu: '',
    nik_ibu: '',
    pekerjaan_ibu: '',
    nama_wali: '',
    no_hp_wali: '',
    kebutuhan_khusus: 'Tidak Ada',
    disabilitas: 'Tidak Ada',
    nomor_kip_pip: '',
    status: 'AKTIF',
    foto_path: '',
    scan_ktp_path: '',
    scan_kk_path: '',
    scan_akta_path: '',
    scan_ijazah_sd_path: '',
    scan_ijazah_smp_path: '',
    scan_ijazah_sma_path: '',
  });
  const [form, setForm] = useState<Omit<SiswaRow, 'id'>>(buildEmptySiswa(null));

  const load = async () => {
    const [sData, kData] = await Promise.all([
      apiFetch<SiswaRow[]>('/api/siswa?status=SEMUA'),
      apiFetch<SantriKelasRow[]>('/api/santri'),
    ]);
    setSiswaRows(sData);
    setKelasRows(kData);
  };

  useEffect(() => {
    load();
  }, []);

  const [nisHint, setNisHint] = useState<{
    nextNis: string;
    identitasLabel: string;
    prefixBase: string;
    hasIdentitas: boolean;
    tahunDigits?: 2 | 4;
    yearSegment?: string;
  } | null>(null);
  const [tahunMasukNis, setTahunMasukNis] = useState<number>(tahun);

  const loadNextNis = async (yr: number, prefillInput = false) => {
    try {
      const info = await apiFetch<{
        nextNis: string;
        identitasLabel: string;
        prefixBase: string;
        hasIdentitas: boolean;
        tahunDigits?: 2 | 4;
        yearSegment?: string;
      }>(`/api/siswa/next-nis?tahunMasuk=${yr}`);
      setNisHint(info);
      if (prefillInput) {
        setForm((prev) => ({ ...prev, nis: info.nextNis }));
      }
    } catch {
      // Ignore silent preview error
    }
  };

  useEffect(() => {
    if (preselectKelasId && kelasRows.length > 0) {
      setEditId(null);
      setTahunMasukNis(tahun);
      setForm(buildEmptySiswa(preselectKelasId));
      setModalTab('identitas');
      setShowModal(true);
      onClearPreselect?.();
      loadNextNis(tahun, true);
    }
  }, [preselectKelasId, kelasRows.length]);

  const filteredRows = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return siswaRows.filter((s) => {
      if (filterStatus !== 'SEMUA' && s.status !== filterStatus) return false;
      if (filterKelasId && String(s.kelas_id || '') !== filterKelasId) return false;
      if (q) {
        const hit = [
          s.nama,
          s.nis,
          s.nisn,
          s.nik,
          s.nama_kelas,
          s.alamat,
          s.no_hp,
          s.nama_ayah,
          s.nama_ibu,
          s.nama_wali,
          s.nomor_kip_pip,
        ].some((v) => String(v || '').toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [siswaRows, filterStatus, filterKelasId, searchQ]);

  const countDocs = (s: SiswaRow) =>
    SISWA_DOC_FIELDS.filter((f) => Boolean(s[f.key])).length;

  const openAdd = () => {
    setEditId(null);
    setTahunMasukNis(tahun);
    setForm(buildEmptySiswa(kelasRows[0]?.id ?? null));
    setModalTab('identitas');
    setShowModal(true);
    setMsg('');
    setErr('');
    loadNextNis(tahun, true);
  };

  const openEdit = (s: SiswaRow) => {
    setEditId(s.id);
    setForm({
      tahun: s.tahun || tahun,
      kelas_id: s.kelas_id ?? null,
      nis: s.nis || '',
      nisn: s.nisn || '',
      nik: s.nik || '',
      no_kk: s.no_kk || '',
      nama: s.nama || '',
      jenis_kelamin: s.jenis_kelamin || 'L',
      tempat_lahir: s.tempat_lahir || '',
      tanggal_lahir: s.tanggal_lahir || '',
      agama: s.agama || 'Islam',
      anak_ke: Number(s.anak_ke || 1),
      jumlah_saudara: Number(s.jumlah_saudara || 1),
      alamat: s.alamat || '',
      rt_rw: s.rt_rw || '',
      dusun: s.dusun || '',
      desa: s.desa || '',
      kecamatan: s.kecamatan || '',
      kabupaten: s.kabupaten || '',
      kode_pos: s.kode_pos || '',
      no_hp: s.no_hp || '',
      nama_ayah: s.nama_ayah || '',
      nik_ayah: s.nik_ayah || '',
      pekerjaan_ayah: s.pekerjaan_ayah || '',
      nama_ibu: s.nama_ibu || '',
      nik_ibu: s.nik_ibu || '',
      pekerjaan_ibu: s.pekerjaan_ibu || '',
      nama_wali: s.nama_wali || '',
      no_hp_wali: s.no_hp_wali || '',
      kebutuhan_khusus: s.kebutuhan_khusus || 'Tidak Ada',
      disabilitas: s.disabilitas || 'Tidak Ada',
      nomor_kip_pip: s.nomor_kip_pip || '',
      status: s.status || 'AKTIF',
      foto_path: s.foto_path || '',
      scan_ktp_path: s.scan_ktp_path || '',
      scan_kk_path: s.scan_kk_path || '',
      scan_akta_path: s.scan_akta_path || '',
      scan_ijazah_sd_path: s.scan_ijazah_sd_path || '',
      scan_ijazah_smp_path: s.scan_ijazah_smp_path || '',
      scan_ijazah_sma_path: s.scan_ijazah_sma_path || '',
    });
    setModalTab('identitas');
    setShowModal(true);
    setMsg('');
    setErr('');
  };

  const handleUploadDoc = async (fieldKey: keyof SiswaRow, file?: File) => {
    if (!file) return;
    setUploadingKey(String(fieldKey));
    setErr('');
    try {
      const res = await uploadFile(file, 'siswa_doc');
      setForm((prev) => ({ ...prev, [fieldKey]: res.lokasi_file }));
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengunggah dokumen siswa.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      if (editId) {
        await apiFetch(`/api/siswa/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setMsg(`Biodata Dapodik/EMIS siswa ${form.nama} berhasil diperbarui.`);
      } else {
        const created = await apiFetch<{ id: number; nis?: string }>('/api/siswa', {
          method: 'POST',
          body: JSON.stringify({ ...form, tahun_masuk: tahunMasukNis }),
        });
        setMsg(`Siswa baru ${form.nama} (NIS ${created.nis || form.nis || '-'}) berhasil ditambahkan dan jumlah kelas diperbarui otomatis.`);
      }
      setShowModal(false);
      await load();
      onChanged?.();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal menyimpan data siswa.');
    }
  };

  const handleDelete = async (s: SiswaRow) => {
    await apiFetch(`/api/siswa/${s.id}`, { method: 'DELETE' });
    setMsg(`Data siswa ${s.nama} dihapus.`);
    await load();
    onChanged?.();
  };

  const handleImportExcel = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    setErr('');
    setMsg('');
    try {
      const res = await uploadExcelFile(withJenjang('/api/siswa/excel-import'), file);
      const sheetNote =
        Array.isArray(res.sheetsProcessed) && res.sheetsProcessed.length > 0
          ? ` (${res.sheetsProcessed.length} sheet: ${res.sheetsProcessed.map((s: any) => s.name).join(', ')})`
          : '';
      setMsg(`Impor Excel Siswa selesai${sheetNote}: ${res.imported} baru, ${res.updated} diperbarui, ${res.skipped} dilewati.`);
      await load();
      onChanged?.();
    } catch (ex: any) {
      setErr(ex.message || 'Gagal mengimpor Excel siswa.');
    } finally {
      setImporting(false);
      if (excelRef.current) excelRef.current.value = '';
    }
  };

  const aktifCount = siswaRows.filter((s) => s.status === 'AKTIF').length;
  const putraCount = siswaRows.filter((s) => s.status === 'AKTIF' && s.jenis_kelamin === 'L').length;
  const putriCount = siswaRows.filter((s) => s.status === 'AKTIF' && s.jenis_kelamin === 'P').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {isEmis4Unit
              ? `Data Siswa / Santri Aktif TA ${tahun}/${tahun + 1} (Format EMIS 4.0)`
              : terms.isPkbm
                ? `Data Siswa Aktif TA ${tahun}/${tahun + 1} (Dapodik / ARKAS 4)`
                : `Data Singkat Seluruh Santri / Siswa Aktif TA ${tahun}/${tahun + 1} (Dapodik / EMIS)`}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isEmis4Unit
              ? 'Sesuai 18 kolom EMIS 4.0 (Nama Lengkap, NISN, NIK, TTL, Tingkat - Rombel, Umur, Status, Jenis Kelamin, Alamat, No Telepon, Kebutuhan Khusus, Disabilitas, Nomor KIP/PIP, Ayah, Ibu, Wali) serta Ekspor/Impor Excel multi-sheet per kelas.'
              : terms.isPkbm
                ? 'Menampilkan seluruh siswa aktif tahun pelajaran berjalan beserta rombelnya, biodata lengkap Dapodik/ARKAS 4, berkas digital (Foto, KTP/KIA, KK, Akta, Ijazah), dan Ekspor/Impor Excel.'
                : 'Menampilkan seluruh siswa aktif tahun pelajaran berjalan beserta kelasnya, biodata lengkap Dapodik/EMIS, berkas digital (Foto, KTP/KIA, KK, Akta, Ijazah), dan Ekspor/Impor Excel.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRombelSummary(!showRombelSummary)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50"
          >
            <Layers className="w-3.5 h-3.5" /> {showRombelSummary ? 'Tutup Rekap Kelas' : 'Rekap Per Kelas'}
          </button>
          <button
            type="button"
            onClick={() => {
              setErr('');
              downloadAuthFile(
                withJenjang('/api/siswa/excel-export'),
                isEmis4Unit ? `data-siswa-emis4-${jenjangKode}-${tahun}.xlsx` : `data-siswa-${tahun}.xlsx`
              ).catch((ex: any) => setErr(ex?.message || 'Gagal mengekspor Excel siswa.'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" /> {isEmis4Unit ? 'Ekspor EMIS 4.0' : 'Ekspor Excel'}
          </button>
          <button
            type="button"
            onClick={() => {
              setErr('');
              downloadAuthFile(
                withJenjang('/api/siswa/excel-template'),
                isEmis4Unit ? `template-siswa-emis4-${jenjangKode}-${tahun}.xlsx` : `template-siswa-${tahun}.xlsx`
              ).catch((ex: any) => setErr(ex?.message || 'Gagal mengunduh template Excel siswa.'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50"
          >
            <Download className="w-4 h-4" /> {isEmis4Unit ? 'Template EMIS 4.0' : 'Template'}
          </button>
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={() => excelRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-semibold rounded-lg hover:bg-emerald-100"
              >
                <Upload className="w-4 h-4" /> {importing ? 'Mengimpor...' : isEmis4Unit ? 'Impor EMIS 4.0' : 'Impor Excel'}
              </button>
              <input ref={excelRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => handleImportExcel(e.target.files?.[0])} />
            </>
          ) : (
            <span className="px-2.5 py-1.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-[11px] font-medium">
              Impor Excel: Khusus Admin Yayasan
            </span>
          )}
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-4 h-4" /> Tambah Siswa
          </button>
        </div>
      </div>

      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">{msg}</div>}
      {err && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{err}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Siswa Aktif TA {tahun}/{tahun + 1}</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{aktifCount} Siswa</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Laki-laki (Putra) / Perempuan (Putri)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
            {putraCount} L · {putriCount} P
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Rombel Aktif</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{kelasRows.length} Kelas</div>
        </div>
      </div>

      {showRombelSummary && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {kelasRows.map((k) => {
            const total = Number(k.siswa_aktif_count || 0) || Number(k.jumlah_putra || 0) + Number(k.jumlah_putri || 0);
            return (
              <div key={k.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                <div className="font-bold text-xs text-slate-900">{k.nama_kelas}</div>
                <div className="text-[11px] text-slate-500">{k.tingkat} · Wali: {k.wali_kelas || '-'}</div>
                <div className="text-xs font-mono font-bold text-emerald-900 mt-1">{total} Siswa Aktif</div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search & Filter */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Cari nama siswa, NIS, NISN, NIK, atau nama orang tua..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
          />
        </div>
        <select
          value={filterKelasId}
          onChange={(e) => setFilterKelasId(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="">Semua Kelas</option>
          {kelasRows.map((k) => (
            <option key={k.id} value={String(k.id)}>
              {k.nama_kelas} ({k.tingkat})
            </option>
          ))}
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="AKTIF">Status: AKTIF</option>
          <option value="SEMUA">Semua Status</option>
          <option value="LULUS">LULUS</option>
          <option value="PINDAH">PINDAH</option>
          <option value="NONAKTIF">NONAKTIF</option>
        </select>
      </div>

      {/* Roster Siswa Aktif */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Nama Lengkap / TTL &amp; Umur</th>
              <th className="text-left px-4 py-3 font-semibold">NISN / NIK / KIP-PIP</th>
              <th className="text-center px-3 py-3 font-semibold">{isEmis4Unit ? 'Jenis Kelamin' : 'L/P'}</th>
              <th className="text-left px-4 py-3 font-semibold">{isEmis4Unit ? 'Tingkat - Rombel' : `Kelas (TA ${tahun}/${tahun + 1})`}</th>
              <th className="text-left px-4 py-3 font-semibold">Ayah / Ibu / Wali &amp; Alamat</th>
              <th className="text-center px-3 py-3 font-semibold">Berkas</th>
              <th className="text-left px-3 py-3 font-semibold">Status</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                  <GraduationCap className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Tidak ada data siswa yang cocok. Klik &ldquo;Tambah Siswa&rdquo; untuk melengkapi database {isEmis4Unit ? 'EMIS 4.0' : 'Dapodik/EMIS'}.
                </td>
              </tr>
            ) : (
              filteredRows.map((s) => {
                const umurStr = computeUmurClientLabel(s.tanggal_lahir);
                const tingkatRombel = s.tingkat_kelas && s.nama_kelas
                  ? (s.nama_kelas.toLowerCase().startsWith(`${s.tingkat_kelas.toLowerCase()} - `) ? s.nama_kelas : `${s.tingkat_kelas} - ${s.nama_kelas}`)
                  : (s.nama_kelas || 'Belum masuk rombel');
                const alamatRingkas = [s.alamat, s.desa, s.kecamatan, s.kabupaten].filter(Boolean).join(', ');
                return (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      {s.foto_path && isImagePath(s.foto_path) ? (
                        <ProtectedImage
                          src={`/storage/${s.foto_path}`}
                          alt={s.nama}
                          className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                          fallback={
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs flex items-center justify-center shrink-0">
                              {s.nama.slice(0, 2).toUpperCase()}
                            </div>
                          }
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs flex items-center justify-center shrink-0">
                          {s.nama.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <div className="font-semibold text-slate-900 text-xs">{s.nama}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.tempat_lahir || '-'} {s.tanggal_lahir ? `, ${s.tanggal_lahir}` : ''}
                          {umurStr ? ` · ${umurStr}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-mono text-slate-600">
                    <div>NISN: {s.nisn || '-'} · NIS: {s.nis || '-'}</div>
                    <div className="text-[11px] text-slate-500">
                      NIK: {s.nik || '-'}
                      {s.nomor_kip_pip ? ` · KIP: ${s.nomor_kip_pip}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center text-xs font-semibold text-slate-700 whitespace-nowrap">
                    {isEmis4Unit ? (s.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki') : s.jenis_kelamin}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    <div className="font-semibold text-emerald-900">{isEmis4Unit ? tingkatRombel : (s.nama_kelas || 'Belum masuk kelas')}</div>
                    <div className="text-[11px] text-slate-500">
                      {isEmis4Unit
                        ? `Keb: ${s.kebutuhan_khusus || 'Tidak Ada'} · Dis: ${s.disabilitas || 'Tidak Ada'}`
                        : (s.tingkat_kelas || '-')}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">
                    <div className="truncate max-w-[240px]" title={`Ayah: ${s.nama_ayah || '-'} | Ibu: ${s.nama_ibu || '-'} | Wali: ${s.nama_wali || '-'}`}>
                      {s.nama_ayah || '-'}{s.nama_ibu ? ` / ${s.nama_ibu}` : ''}
                      {s.nama_wali ? ` · Wali: ${s.nama_wali}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate max-w-[240px]" title={`${alamatRingkas || '-'}${s.no_hp ? ` (${s.no_hp})` : ''}`}>
                      {s.no_hp ? <span className="font-mono text-slate-500">{s.no_hp} · </span> : null}
                      {alamatRingkas || '-'}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono text-xs font-semibold text-slate-700">
                    {countDocs(s)}/7
                  </td>
                  <td className="px-3 py-2.5 text-xs font-semibold">
                    <span className={s.status === 'AKTIF' ? 'text-emerald-800' : 'text-slate-500'}>{s.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 bg-white rounded hover:bg-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Detail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(s)}
                        className="px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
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
        </table>
      </div>

      {/* Modal Detail Dapodik / EMIS Siswa + 7 Berkas */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  {editId
                    ? `Detail ${terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'} Siswa: ${form.nama}`
                    : `Tambah ${terms.isPkbm ? 'Siswa' : 'Siswa / Santri'} Baru (${terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'})`}
                </h3>
                <p className="text-[11px] text-emerald-200">Lengkapi biodata kependudukan, wali, dan unggah dokumen digital siswa.</p>
              </div>
              <button type="button" onClick={() => setShowModal(false)} className="text-emerald-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 border-b border-slate-200 bg-slate-50 flex flex-wrap gap-1.5">
              {[
                { key: 'identitas', label: '1. Identitas & Kelas' },
                { key: 'alamat', label: '2. Alamat & Kontak' },
                { key: 'ortu', label: '3. Data Orang Tua / Wali' },
                { key: 'berkas', label: '4. Berkas Digital (7 Dokumen)' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setModalTab(t.key as any)}
                  className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
                    modalTab === t.key
                      ? 'border-emerald-800 text-emerald-950 bg-white'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {modalTab === 'identitas' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Lengkap {terms.isPkbm ? 'Siswa' : 'Siswa / Santri'}
                    </label>
                    <input
                      type="text"
                      required
                      value={form.nama}
                      onChange={(e) => setForm({ ...form, nama: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas / Rombel (TA {tahun})</label>
                    <select
                      value={form.kelas_id ?? ''}
                      onChange={(e) => setForm({ ...form, kelas_id: e.target.value ? Number(e.target.value) : null })}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Pilih Kelas --</option>
                      {kelasRows.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.nama_kelas} ({k.tingkat})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">NIS</label>
                      {!editId && (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1990}
                            max={2099}
                            value={tahunMasukNis}
                            onChange={(e) => {
                              const yr = Number(e.target.value) || tahun;
                              setTahunMasukNis(yr);
                              if (yr >= 1990 && yr <= 2099) loadNextNis(yr, true);
                            }}
                            title="Tahun Masuk untuk format NIS"
                            className="w-16 px-1.5 py-0.5 text-[11px] font-mono border border-slate-300 rounded"
                          />
                          <button
                            type="button"
                            onClick={() => loadNextNis(tahunMasukNis, true)}
                            className="text-[11px] font-semibold text-emerald-800 hover:underline"
                          >
                            Auto NIS
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={form.nis}
                      onChange={(e) => setForm({ ...form, nis: e.target.value })}
                      placeholder={nisHint ? `${nisHint.nextNis} (kosongkan = otomatis)` : 'Kosongkan = otomatis'}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                    {!editId && nisHint && (
                      <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                        Format: {nisHint.identitasLabel}+{nisHint.tahunDigits === 2 ? String(tahunMasukNis).slice(-2) : tahunMasukNis}+0001
                        {nisHint.tahunDigits === 2 ? ' (2 digit tahun masuk, termasuk pindahan)' : ''}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NISN (10 Digit)</label>
                    <input type="text" value={form.nisn} onChange={(e) => setForm({ ...form, nisn: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NIK Siswa (16 Digit)</label>
                    <input type="text" value={form.nik} onChange={(e) => setForm({ ...form, nik: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Kartu Keluarga (KK)</label>
                    <input type="text" value={form.no_kk} onChange={(e) => setForm({ ...form, no_kk: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                    <select value={form.jenis_kelamin} onChange={(e) => setForm({ ...form, jenis_kelamin: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="L">Laki-laki (L)</option>
                      <option value="P">Perempuan (P)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Status Keaktifan</label>
                    <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="AKTIF">AKTIF</option>
                      <option value="LULUS">LULUS</option>
                      <option value="PINDAH">PINDAH</option>
                      <option value="NONAKTIF">NONAKTIF</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                    <input type="text" value={form.tempat_lahir} onChange={(e) => setForm({ ...form, tempat_lahir: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                    <input type="date" value={form.tanggal_lahir} onChange={(e) => setForm({ ...form, tanggal_lahir: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                    {form.tanggal_lahir && computeUmurClientLabel(form.tanggal_lahir) && (
                      <p className="text-[10px] text-emerald-800 mt-0.5 font-medium">
                        Umur EMIS: {computeUmurClientLabel(form.tanggal_lahir)}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kebutuhan Khusus</label>
                    <input
                      type="text"
                      value={form.kebutuhan_khusus ?? 'Tidak Ada'}
                      onChange={(e) => setForm({ ...form, kebutuhan_khusus: e.target.value })}
                      placeholder="Tidak Ada"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Disabilitas</label>
                    <input
                      type="text"
                      value={form.disabilitas ?? 'Tidak Ada'}
                      onChange={(e) => setForm({ ...form, disabilitas: e.target.value })}
                      placeholder="Tidak Ada"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor KIP/PIP</label>
                    <input
                      type="text"
                      value={form.nomor_kip_pip ?? ''}
                      onChange={(e) => setForm({ ...form, nomor_kip_pip: e.target.value })}
                      placeholder="Opsional (jika penerima KIP/PIP)"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Agama</label>
                    <input type="text" value={form.agama} onChange={(e) => setForm({ ...form, agama: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Anak Ke-</label>
                    <input type="number" min={1} value={form.anak_ke} onChange={(e) => setForm({ ...form, anak_ke: Number(e.target.value) })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Saudara Kandung</label>
                    <input type="number" min={0} value={form.jumlah_saudara} onChange={(e) => setForm({ ...form, jumlah_saudara: Number(e.target.value) })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                </div>
              )}

              {modalTab === 'alamat' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Jalan / Rumah</label>
                    <input type="text" value={form.alamat} onChange={(e) => setForm({ ...form, alamat: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">RT / RW</label>
                    <input type="text" value={form.rt_rw} onChange={(e) => setForm({ ...form, rt_rw: e.target.value })} placeholder="001/002" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Dusun / Lingkungan</label>
                    <input type="text" value={form.dusun} onChange={(e) => setForm({ ...form, dusun: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Desa / Kelurahan</label>
                    <input type="text" value={form.desa} onChange={(e) => setForm({ ...form, desa: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kecamatan</label>
                    <input type="text" value={form.kecamatan} onChange={(e) => setForm({ ...form, kecamatan: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kabupaten / Kota</label>
                    <input type="text" value={form.kabupaten} onChange={(e) => setForm({ ...form, kabupaten: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kode Pos</label>
                    <input type="text" value={form.kode_pos} onChange={(e) => setForm({ ...form, kode_pos: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">No. HP / WhatsApp Siswa/Ortu</label>
                    <input type="text" value={form.no_hp} onChange={(e) => setForm({ ...form, no_hp: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                </div>
              )}

              {modalTab === 'ortu' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ayah Kandung</label>
                    <input type="text" value={form.nama_ayah} onChange={(e) => setForm({ ...form, nama_ayah: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NIK Ayah</label>
                    <input type="text" value={form.nik_ayah} onChange={(e) => setForm({ ...form, nik_ayah: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Pekerjaan Ayah</label>
                    <input type="text" value={form.pekerjaan_ayah} onChange={(e) => setForm({ ...form, pekerjaan_ayah: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ibu Kandung</label>
                    <input type="text" value={form.nama_ibu} onChange={(e) => setForm({ ...form, nama_ibu: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NIK Ibu</label>
                    <input type="text" value={form.nik_ibu} onChange={(e) => setForm({ ...form, nik_ibu: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Pekerjaan Ibu</label>
                    <input type="text" value={form.pekerjaan_ibu} onChange={(e) => setForm({ ...form, pekerjaan_ibu: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Wali (Jika Ada)</label>
                    <input type="text" value={form.nama_wali} onChange={(e) => setForm({ ...form, nama_wali: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">No. HP Wali</label>
                    <input type="text" value={form.no_hp_wali} onChange={(e) => setForm({ ...form, no_hp_wali: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                </div>
              )}

              {modalTab === 'berkas' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {SISWA_DOC_FIELDS.map((doc) => {
                    const val = String(form[doc.key] || '');
                    return (
                      <div key={String(doc.key)} className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-slate-900">{doc.label}</div>
                            <div className="text-[11px] text-slate-500">{doc.hint}</div>
                          </div>
                          {val && (
                            <button
                              type="button"
                              onClick={() => setForm((prev) => ({ ...prev, [doc.key]: '' }))}
                              className="text-red-600 hover:text-red-800 text-xs font-semibold"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                        {val ? (
                          <div className="flex items-center gap-3 bg-white border border-slate-200 rounded p-2">
                            {isImagePath(val) ? (
                              <ProtectedImage src={`/storage/${val}`} alt={doc.label} className="w-12 h-12 object-cover rounded border border-slate-200 shrink-0" />
                            ) : (
                              <FileText className="w-8 h-8 text-emerald-800 shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="text-[11px] font-mono text-slate-700 truncate">{val}</div>
                              <button
                                type="button"
                                onClick={() => downloadAuthFile(`/storage/${val}`, val.split('/').pop() || doc.label)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:underline mt-0.5"
                              >
                                <ExternalLink className="w-3 h-3" /> Lihat Berkas
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 italic">Belum ada berkas diunggah</div>
                        )}
                        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-md text-xs font-semibold cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingKey === String(doc.key) ? 'Mengunggah...' : val ? 'Ganti Berkas' : 'Unggah Berkas'}
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp,.pdf"
                            className="hidden"
                            disabled={uploadingKey === String(doc.key)}
                            onChange={(e) => {
                              handleUploadDoc(doc.key, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg">
                Batal
              </button>
              <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg">
                <Save className="w-3.5 h-3.5" />
                {editId ? 'Simpan Perubahan Siswa' : 'Simpan Siswa Baru'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
