import React, { useEffect, useState } from 'react';
import {
  Save,
  Upload,
  CheckCircle2,
  AlertCircle,
  School,
  Building2,
  Image as ImageIcon,
  Layers,
  BookOpen,
  GraduationCap,
  Users,
  Landmark,
  Link2,
  ArrowRight,
} from 'lucide-react';
import { apiFetch, getApiTahun, uploadFile } from '../lib/api';
import type { AuthUser, JenjangInfo, MenuKey, ProfilMadrasah, ProfilTabKey, UstadzRow } from '../types';
import { ProtectedImage } from './ProtectedMedia';
import { KopSuratSubmenu, KelasSubmenu, SiswaDapodikView } from './ProfilDapodikViews';
import KurikulumMapelView from './KurikulumMapelView';
import { UstadzView } from './MasterDataViews';

import { getUnitTerms } from '../lib/unitTerms';
interface Props {
  user?: AuthUser | null;
  onSaved: () => void;
  jenjangList?: JenjangInfo[];
  activeJenjang?: JenjangInfo;
  onJenjangUpdated?: () => void;
  activeTab?: ProfilTabKey;
  onTabChange?: (tab: ProfilTabKey) => void;
  onNavigate?: (menu: MenuKey) => void;
  onOpenSk?: (ustadzId?: number) => void;
}

const PROFIL_TABS: Array<{ key: ProfilTabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'identitas', label: 'Identitas Lembaga & Yayasan', icon: Building2 },
  { key: 'kop_surat', label: 'Upload Kop Surat', icon: ImageIcon },
  { key: 'kelas', label: 'Kelas / Rombel', icon: Layers },
  { key: 'mapel', label: 'Mata Pelajaran', icon: BookOpen },
  { key: 'siswa', label: 'Santri / Siswa', icon: GraduationCap },
  { key: 'ustadz', label: 'Data Ustadz / Guru', icon: Users },
];

export default function ProfilView({
  user,
  onSaved,
  jenjangList = [],
  activeJenjang,
  onJenjangUpdated,
  activeTab = 'identitas',
  onTabChange,
  onNavigate,
  onOpenSk,
}: Props) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const [localTab, setLocalTab] = useState<ProfilTabKey>(activeTab);
  const currentTab = onTabChange ? activeTab : localTab;
  const switchTab = (tab: ProfilTabKey) => {
    if (onTabChange) onTabChange(tab);
    else setLocalTab(tab);
  };

  const [preselectKelasId, setPreselectKelasId] = useState<number | null>(null);
  const isStrictMadrasah = ['MTS', 'MA'].includes(String(activeJenjang?.kode || '').toUpperCase());
  const [curriculums, setCurriculums] = useState<string[]>(
    isStrictMadrasah
      ? ['Kurikulum Merdeka', 'Kurikulum 13']
      : [
          'Kurikulum Merdeka',
          'Kurikulum 2013 (K-13)',
          'Kurikulum Madrasah Diniyah (KMA / MDT)',
          'Kurikulum Pendidikan Kesetaraan (Paket A / B / C)',
          'Kurikulum Pondok Pesantren / Salafiyah',
        ]
  );

  const [form, setForm] = useState<ProfilMadrasah>({
    nama_madrasah: terms.namaDefault,
    nomor_identitas: '',
    alamat: '',
    desa: '',
    kecamatan: '',
    kabupaten: '',
    provinsi: '',
    nama_kepala: '',
    nama_bendahara: '',
    nama_sekretaris: '',
    nama_komite: '',
    nama_operator: '',
    nama_bank: '',
    nomor_rekening: '',
    logo_path: '',
    stempel_path: '',
    kop_surat_path: '',
    kop_yayasan_path: '',
    kurikulum_aktif: 'Kurikulum Merdeka',
    telepon: '',
    tahun_berdiri: '',
    nomor_surat_pengantar: '',
    nomor_surat_laporan: '',
    tanggal_laporan: '',
    periode_laporan: `Tahap I (Januari s.d. Juni ${tahun})`,
    dinas_tujuan: 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
    alamat_dinas: '',
    nama_yayasan: 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”',
    akta_notaris: '',
    sk_kemenkumham: '',
    alamat_yayasan: '',
    telepon_yayasan: '',
    nama_ketua_yayasan: '',
    tempat_penetapan_sk: '',
  });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [jenjangEdits, setJenjangEdits] = useState<JenjangInfo[]>([]);
  const [savingJenjangId, setSavingJenjangId] = useState<number | null>(null);
  const [ustadzList, setUstadzList] = useState<UstadzRow[]>([]);

  useEffect(() => {
    setLocalTab(activeTab);
  }, [activeTab]);

  useEffect(() => {
    apiFetch<ProfilMadrasah>('/api/profil').then((d) => {
      if (d && d.nama_madrasah) setForm(d);
    });
    const jk = activeJenjang?.kode ? `?jenjangKode=${encodeURIComponent(activeJenjang.kode)}` : '';
    apiFetch<{ curriculums: string[] }>(`/api/mapel/presets${jk}`)
      .then((res) => {
        if (res?.curriculums?.length) setCurriculums(res.curriculums);
      })
      .catch(() => {});
  }, [activeJenjang?.id, activeJenjang?.kode]);

  useEffect(() => {
    apiFetch<UstadzRow[]>('/api/ustadz')
      .then((rows) => {
        if (Array.isArray(rows)) setUstadzList(rows);
      })
      .catch(() => setUstadzList([]));
  }, [activeJenjang?.id, currentTab, tahun]);

  useEffect(() => {
    if (jenjangList.length > 0) {
      setJenjangEdits(jenjangList.map((j) => ({ ...j })));
    }
  }, [jenjangList]);

  const handleUploadAsset = async (field: 'logo_path' | 'stempel_path', file?: File) => {
    if (!file) return;
    try {
      const res = await uploadFile(file, 'logo');
      setForm((prev) => ({ ...prev, [field]: res.lokasi_file }));
      setMsg({ type: 'ok', text: `Berhasil mengunggah ${file.name}. Klik Simpan Profil untuk menerapkan.` });
    } catch (e: any) {
      setMsg({ type: 'err', text: e.message });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const updated = await apiFetch<ProfilMadrasah>('/api/profil', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setForm(updated);
      setMsg({ type: 'ok', text: `Profil ${terms.lembaga} berhasil disimpan ke database.` });
      onSaved();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveJenjang = async (j: JenjangInfo) => {
    setSavingJenjangId(j.id);
    setMsg(null);
    try {
      await apiFetch(`/api/jenjang/${j.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          kode: j.kode,
          nama: j.nama,
          nama_singkat: j.nama_singkat,
          keterangan: j.keterangan,
        }),
      });
      setMsg({ type: 'ok', text: `Identitas Jenjang ${j.nama_singkat} berhasil diperbarui.` });
      await onJenjangUpdated?.();
    } catch (err: any) {
      setMsg({ type: 'err', text: err.message });
    } finally {
      setSavingJenjangId(null);
    }
  };

  const jCode = String(activeJenjang?.kode || '').toUpperCase();
  const lembagaType =
    jCode === 'SMK'
      ? { namaLabel: 'Nama Sekolah (SMK)', idLabel: 'NPSN', kepalaLabel: 'Nama Kepala Sekolah', komiteLabel: 'Nama Ketua Komite Sekolah', unitName: 'Sekolah' }
      : jCode === 'PKBM'
        ? { namaLabel: 'Nama PKBM', idLabel: 'NPSN', kepalaLabel: 'Nama Ketua PKBM', komiteLabel: 'Nama Ketua Komite', unitName: 'PKBM' }
        : jCode === 'PONPES'
          ? { namaLabel: 'Nama Pondok Pesantren', idLabel: 'NSPP / Nomor Statistik', kepalaLabel: 'Nama Pimpinan Pondok Pesantren', komiteLabel: 'Nama Pengurus Pondok', unitName: 'Pondok Pesantren' }
          : jCode === 'MTS' || jCode === 'MA'
            ? { namaLabel: `Nama Madrasah (${jCode})`, idLabel: 'NSM / NPSN', kepalaLabel: 'Nama Kepala Madrasah', komiteLabel: 'Nama Ketua Komite Madrasah', unitName: 'Madrasah' }
            : { namaLabel: 'Nama Madrasah Diniyah (MDT)', idLabel: 'NSDT / Nomor Statistik', kepalaLabel: 'Nama Kepala Madin', komiteLabel: 'Nama Ketua Komite', unitName: 'Madrasah' };

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-bold text-slate-900">
            Profil {lembagaType.unitName} &amp; Data Pokok ({terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'})
          </h1>
          {activeJenjang && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-md">
              <School className="w-3.5 h-3.5" />
              {activeJenjang.nama_singkat} ({activeJenjang.kode})
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500 mt-1">
          Pusat pengelolaan identitas lembaga, Kop Surat kustom (.JPG/.PNG), Kelas/Rombel, Kurikulum &amp; Mata Pelajaran, {terms.isPkbm ? 'Siswa' : 'Santri/Siswa'}, serta Data {terms.isPkbm ? 'Tutor' : 'Ustadz/Guru'} TA {tahun}/{tahun + 1}.
        </p>
      </div>

      {/* Submenu Navigation inside Profil Madrasah / PKBM */}
      <div className="bg-white border border-slate-200 rounded-lg p-1.5 flex flex-wrap gap-1">
        {PROFIL_TABS.map((t) => {
          const Icon = t.icon;
          const active = currentTab === t.key;
          const tabLabel =
            terms.isPkbm && t.key === 'siswa'
              ? 'Siswa'
              : terms.isPkbm && t.key === 'ustadz'
                ? 'Data Tutor'
                : t.label;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => switchTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                active ? 'bg-emerald-900 text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tabLabel}
            </button>
          );
        })}
      </div>

      {currentTab === 'kop_surat' && <KopSuratSubmenu form={form} setForm={setForm} onSaved={onSaved} jenjangKode={jCode} />}

      {currentTab === 'kelas' && (
        <KelasSubmenu
          user={user}
          jenjangKode={jCode}
          onChanged={onSaved}
          onAddStudentToClass={(kelasId) => {
            setPreselectKelasId(kelasId);
            switchTab('siswa');
          }}
        />
      )}

      {currentTab === 'mapel' && (
        <KurikulumMapelView
          embedded
          user={user}
          activeJenjang={activeJenjang}
          activeTahun={tahun}
          onChanged={onSaved}
        />
      )}

      {currentTab === 'siswa' && (
        <SiswaDapodikView
          user={user}
          jenjangKode={jCode}
          preselectKelasId={preselectKelasId}
          onClearPreselect={() => setPreselectKelasId(null)}
          onChanged={onSaved}
        />
      )}

      {currentTab === 'ustadz' && <UstadzView user={user} jenjangKode={jCode} onOpenSk={onOpenSk} />}

      {currentTab === 'identitas' && (
        <div className="space-y-6 max-w-5xl">
          {msg && (
            <div
              className={`p-3 rounded-lg border text-sm flex items-center gap-2 ${
                msg.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{msg.text}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{lembagaType.namaLabel}</label>
                <input
                  type="text"
                  value={form.nama_madrasah}
                  onChange={(e) => setForm({ ...form, nama_madrasah: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Identitas ({lembagaType.idLabel})</label>
                <input
                  type="text"
                  value={form.nomor_identitas}
                  onChange={(e) => setForm({ ...form, nomor_identitas: e.target.value })}
                  placeholder="Contoh: 3112xxxxxxxx"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none font-mono"
                />
              </div>

              <div className="md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-semibold text-slate-700 flex flex-wrap items-center gap-2">
                    <span>Alamat Lengkap</span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-900 border border-emerald-200 rounded">
                      <Link2 className="w-2.5 h-2.5" /> Tersinkron dengan Data Yayasan
                    </span>
                  </label>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('yayasan_profil')}
                      className="text-[11px] font-semibold text-[#3B449B] hover:underline"
                    >
                      Ubah Alamat di Data Yayasan
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  readOnly
                  value={form.alamat || form.alamat_yayasan || ''}
                  placeholder="Otomatis mengikuti Alamat Lengkap di Data & Dokumen Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 text-slate-700 focus:outline-none cursor-default"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Alamat lengkap, Desa, Kecamatan, Kabupaten, dan Provinsi disinkronkan otomatis agar sama dengan Identitas Yayasan.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Desa / Kelurahan <span className="text-[10px] font-normal text-emerald-800">(Sinkron Yayasan)</span></label>
                <input
                  type="text"
                  readOnly
                  value={form.desa}
                  placeholder="Otomatis dari Data Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 text-slate-700 focus:outline-none cursor-default"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kecamatan <span className="text-[10px] font-normal text-emerald-800">(Sinkron Yayasan)</span></label>
                <input
                  type="text"
                  readOnly
                  value={form.kecamatan}
                  placeholder="Otomatis dari Data Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 text-slate-700 focus:outline-none cursor-default"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kabupaten / Kota <span className="text-[10px] font-normal text-emerald-800">(Sinkron Yayasan)</span></label>
                <input
                  type="text"
                  readOnly
                  value={form.kabupaten}
                  placeholder="Otomatis dari Data Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 text-slate-700 focus:outline-none cursor-default"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Provinsi <span className="text-[10px] font-normal text-emerald-800">(Sinkron Yayasan)</span></label>
                <input
                  type="text"
                  readOnly
                  value={form.provinsi}
                  placeholder="Otomatis dari Data Yayasan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-50 text-slate-700 focus:outline-none cursor-default"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
              {(() => {
                const activeUstadz = ustadzList.filter((u) => Number(u.aktif ?? 1) === 1);
                const renderGuruSelect = (
                  label: string,
                  currentValue: string,
                  onChangeVal: (val: string) => void
                ) => {
                  const trimmedCurrent = String(currentValue || '').trim();
                  const matchedActive = activeUstadz.some((u) => u.nama === trimmedCurrent);
                  const matchedInactive = !matchedActive
                    ? ustadzList.find((u) => u.nama === trimmedCurrent)
                    : undefined;
                  return (
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-semibold text-slate-700">{label}</label>
                        {ustadzList.length === 0 && (
                          <button
                            type="button"
                            onClick={() => switchTab('ustadz')}
                            className="text-[11px] font-semibold text-emerald-800 hover:underline"
                          >
                            + Isi Data {terms.pendidikLengkap}
                          </button>
                        )}
                      </div>
                      <select
                        value={currentValue || ''}
                        onChange={(e) => onChangeVal(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                      >
                        <option value="">-- Pilih dari Data {terms.pendidikLengkap} --</option>
                        {activeUstadz.map((u) => (
                          <option key={u.id} value={u.nama}>
                            {u.nama}
                            {u.jabatan ? ` (${u.jabatan})` : ''}
                          </option>
                        ))}
                        {matchedInactive && (
                          <option value={matchedInactive.nama}>
                            {matchedInactive.nama} (Nonaktif)
                          </option>
                        )}
                        {trimmedCurrent && !matchedActive && !matchedInactive && (
                          <option value={trimmedCurrent}>
                            {trimmedCurrent} (Tersimpan)
                          </option>
                        )}
                      </select>
                    </div>
                  );
                };

                return (
                  <>
                    {renderGuruSelect(lembagaType.kepalaLabel, form.nama_kepala, (val) =>
                      setForm({ ...form, nama_kepala: val })
                    )}
                    {renderGuruSelect('Nama Bendahara BOS / BOSP', form.nama_bendahara, (val) =>
                      setForm({ ...form, nama_bendahara: val })
                    )}
                    {renderGuruSelect('Nama Sekretaris', form.nama_sekretaris, (val) =>
                      setForm({ ...form, nama_sekretaris: val })
                    )}
                  </>
                );
              })()}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{lembagaType.komiteLabel}</label>
                <input
                  type="text"
                  value={form.nama_komite}
                  onChange={(e) => setForm({ ...form, nama_komite: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Bank Penampung</label>
                <input
                  type="text"
                  value={form.nama_bank}
                  onChange={(e) => setForm({ ...form, nama_bank: e.target.value })}
                  placeholder="Contoh: BRI / Bank Jatim / BSI"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Rekening Lembaga</label>
                <input
                  type="text"
                  value={form.nomor_rekening}
                  onChange={(e) => setForm({ ...form, nomor_rekening: e.target.value })}
                  placeholder="Masukkan nomor rekening resmi"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">No. Telepon Lembaga (Kop Surat)</label>
                <input
                  type="text"
                  value={form.telepon || ''}
                  onChange={(e) => setForm({ ...form, telepon: e.target.value })}
                  placeholder="Contoh: 0813xxxxxxxx"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Operator {terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'}
                </label>
                <input
                  type="text"
                  value={form.nama_operator || ''}
                  onChange={(e) => setForm({ ...form, nama_operator: e.target.value })}
                  placeholder="Digunakan otomatis untuk SK Operator"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tahun Berdiri {terms.lembaga} (BAB I LPJ)
                </label>
                <input
                  type="text"
                  value={form.tahun_berdiri || ''}
                  onChange={(e) => setForm({ ...form, tahun_berdiri: e.target.value })}
                  placeholder="Contoh: 1996"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kurikulum Aktif Lembaga</label>
                <select
                  value={form.kurikulum_aktif || 'Kurikulum Merdeka'}
                  onChange={(e) => setForm({ ...form, kurikulum_aktif: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                >
                  {curriculums.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-[#3B449B] shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-2">
                        <span>Identitas Yayasan Induk (Kop Surat, SK Pengangkatan &amp; LPJ)</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-900 border border-emerald-200 rounded">
                          <Link2 className="w-3 h-3" /> Tersinkron Otomatis
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Data Yayasan ditarik otomatis dari menu <strong>Data &amp; Dokumen Yayasan</strong> sehingga {terms.isPkbm ? 'PKBM' : 'sekolah/madrasah'} tidak perlu input ulang.
                      </p>
                    </div>
                  </div>
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('yayasan_profil')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#3B449B] hover:bg-[#2F3782] rounded-md whitespace-nowrap"
                    >
                      Kelola Data &amp; Dokumen Yayasan
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 pt-2 border-t border-indigo-200/70 text-xs">
                  <div className="md:col-span-2">
                    <span className="text-slate-500">Nama Resmi Yayasan:</span>{' '}
                    <span className="font-semibold text-slate-900">{form.nama_yayasan || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Akta Notaris:</span>{' '}
                    <span className="font-mono font-semibold text-slate-900">{form.akta_notaris || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">SK Kemenkumham RI:</span>{' '}
                    <span className="font-mono font-semibold text-slate-900">{form.sk_kemenkumham || '-'}</span>
                  </div>
                  <div className="md:col-span-2">
                    <span className="text-slate-500">Alamat Yayasan:</span>{' '}
                    <span className="font-medium text-slate-900">{form.alamat_yayasan || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Telepon Yayasan:</span>{' '}
                    <span className="font-mono font-medium text-slate-900">{form.telepon_yayasan || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Ketua Pengurus Yayasan:</span>{' '}
                    <span className="font-semibold text-slate-900">{form.nama_ketua_yayasan || '-'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Tempat Penetapan SK:</span>{' '}
                    <span className="font-medium text-slate-900">{form.tempat_penetapan_sk || '-'}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="text-xs font-bold text-slate-800">
                Pengaturan Surat &amp; Sampul Master Template LPJ / {terms.isPkbm ? 'BOSP (ARKAS 4)' : 'BPPDGS'}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Surat Pengantar</label>
                  <input
                    type="text"
                    value={form.nomor_surat_pengantar || ''}
                    onChange={(e) => setForm({ ...form, nomor_surat_pengantar: e.target.value })}
                    placeholder={`Contoh: 035/YPB.MD.MU/U/SP/XI/${tahun}`}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Surat Laporan LPJ</label>
                  <input
                    type="text"
                    value={form.nomor_surat_laporan || ''}
                    onChange={(e) => setForm({ ...form, nomor_surat_laporan: e.target.value })}
                    placeholder={`Contoh: 036/YPB-MADIN.MU.Ula/SL/XI/${tahun}`}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Penandatanganan LPJ</label>
                  <input
                    type="date"
                    value={form.tanggal_laporan || ''}
                    onChange={(e) => setForm({ ...form, tanggal_laporan: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tahap &amp; Periode Pelaporan</label>
                  <input
                    type="text"
                    value={form.periode_laporan || ''}
                    onChange={(e) => setForm({ ...form, periode_laporan: e.target.value })}
                    placeholder={`Tahap I (Januari s.d. Juni ${tahun})`}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tujuan Instansi / Dinas Pendidikan</label>
                  <input
                    type="text"
                    value={form.dinas_tujuan || ''}
                    onChange={(e) => setForm({ ...form, dinas_tujuan: e.target.value })}
                    placeholder="Dinas Pendidikan Cq. Bidang Paud dan Dikmas"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Dinas Tujuan (Surat Hal. 3)</label>
                  <input
                    type="text"
                    value={form.alamat_dinas || ''}
                    onChange={(e) => setForm({ ...form, alamat_dinas: e.target.value })}
                    placeholder="Contoh: Jl. Ki. Mangunsarkoro Beji - Boyolangu"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">Logo {lembagaType.unitName} (PNG/JPG)</label>
                <div className="flex items-center gap-4">
                  <div className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                    {form.logo_path ? (
                      <ProtectedImage
                        src={`/storage/${form.logo_path}`}
                        alt={`Logo ${lembagaType.unitName}`}
                        className="w-full h-full object-contain"
                        fallback={<span className="text-[11px] text-slate-400">Belum ada</span>}
                      />
                    ) : (
                      <span className="text-[11px] text-slate-400">Belum ada</span>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handleUploadAsset('logo_path', e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">Stempel {lembagaType.unitName} (PNG Transparan disarankan)</label>
                <div className="flex items-center gap-4">
                  <div className="w-20 h-20 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                    {form.stempel_path ? (
                      <ProtectedImage
                        src={`/storage/${form.stempel_path}`}
                        alt={`Stempel ${lembagaType.unitName}`}
                        className="w-full h-full object-contain"
                        fallback={<span className="text-[11px] text-slate-400">Belum ada</span>}
                      />
                    ) : (
                      <span className="text-[11px] text-slate-400">Belum ada</span>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Stempel
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handleUploadAsset('stempel_path', e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Menyimpan...' : `Simpan Profil ${terms.lembaga}`}
              </button>
            </div>
          </form>

          {jenjangEdits.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <School className="w-4 h-4 text-emerald-800" />
                  Pengaturan Nama &amp; Kode {jenjangEdits.length} Unit Lembaga Yayasan
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Sesuaikan kode nomor dokumen (ULA / WST / PKBM / MTS / MA / SMK / PONPES), NPSN/NSM/NSPP pada profil masing-masing unit, serta label yang tampil di pengalih lembaga.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {jenjangEdits.map((j, idx) => (
                  <div key={j.id} className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-900">Jenjang #{j.id}</span>
                      <span className="text-[11px] font-mono text-slate-500">Kode: {j.kode}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kode Penomoran</label>
                        <input
                          type="text"
                          value={j.kode}
                          onChange={(e) => {
                            const next = [...jenjangEdits];
                            next[idx] = { ...j, kode: e.target.value.toUpperCase() };
                            setJenjangEdits(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Singkat (Switcher)</label>
                        <input
                          type="text"
                          value={j.nama_singkat}
                          onChange={(e) => {
                            const next = [...jenjangEdits];
                            next[idx] = { ...j, nama_singkat: e.target.value };
                            setJenjangEdits(next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Lengkap Jenjang</label>
                      <input
                        type="text"
                        value={j.nama}
                        onChange={(e) => {
                          const next = [...jenjangEdits];
                          next[idx] = { ...j, nama: e.target.value };
                          setJenjangEdits(next);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Keterangan</label>
                      <input
                        type="text"
                        value={j.keterangan || ''}
                        onChange={(e) => {
                          const next = [...jenjangEdits];
                          next[idx] = { ...j, keterangan: e.target.value };
                          setJenjangEdits(next);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:ring-2 focus:ring-emerald-800 focus:outline-none"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingJenjangId === j.id}
                        onClick={() => handleSaveJenjang(j)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-md"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingJenjangId === j.id ? 'Menyimpan...' : `Simpan Jenjang ${j.id}`}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
