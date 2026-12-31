import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  GitMerge,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, getApiTahun } from '../lib/api';
import type {
  AuthUser,
  JenjangInfo,
  OrangIndukListResponse,
  OrangIndukRow,
  OrangPeranKategori,
  OrangPeranUnitRow,
} from '../types';
import { ConfirmDialog } from './ProtectedMedia';

interface Props {
  user: AuthUser;
  jenjangList: JenjangInfo[];
  onChanged?: () => void;
}

const PERAN_OPTIONS: Array<{ value: OrangPeranKategori; label: string }> = [
  { value: 'SANTRI', label: 'Santri' },
  { value: 'SISWA', label: 'Siswa / Warga Belajar' },
  { value: 'USTADZ_GURU', label: 'Ustadz / Guru / Tutor' },
  { value: 'PEGAWAI', label: 'Pegawai / Tendik' },
  { value: 'PENGURUS', label: 'Pengurus Yayasan / Unit' },
];

const PERAN_LABEL_MAP: Record<string, string> = {
  SANTRI: 'Santri',
  SISWA: 'Siswa',
  USTADZ_GURU: 'Ustadz / Guru',
  PEGAWAI: 'Pegawai',
  PENGURUS: 'Pengurus',
};

export default function MasterOrangView({ user, jenjangList, onChanged }: Props) {
  const tahun = getApiTahun();
  const isSuperAdmin = user.role === 'SUPER_ADMIN_YAYASAN';
  const canEdit = ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'].includes(user.role);

  const [data, setData] = useState<OrangIndukListResponse>({
    rows: [],
    summary: { totalOrang: 0, multiUnit: 0, santriSiswa: 0, ustadzGuruPegawai: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [search, setSearch] = useState('');
  const [filterJenjangId, setFilterJenjangId] = useState<string>('');
  const [filterPeran, setFilterPeran] = useState<string>('SEMUA');

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Modal Tambah / Edit Orang
  const [personModalOpen, setPersonModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<OrangIndukRow | null>(null);
  const [personForm, setPersonForm] = useState({
    nama_lengkap: '',
    nik: '',
    nisn: '',
    nuptk: '',
    jenis_kelamin: 'L' as 'L' | 'P',
    tempat_lahir: '',
    tanggal_lahir: '',
    no_hp: '',
    email: '',
    alamat: '',
    status_aktif: 1,
    catatan: '',
    // initial unit placement on create
    jenjang_id: user.jenjang_id || jenjangList[0]?.id || 1,
    peran_kategori: 'SANTRI' as OrangPeranKategori,
    jabatan_atau_kelas: '',
    nomor_induk_unit: '',
    tahun_mulai: tahun,
  });

  // Modal Tambah / Edit Penempatan Unit
  const [peranModalPerson, setPeranModalPerson] = useState<OrangIndukRow | null>(null);
  const [peranForm, setPeranForm] = useState({
    jenjang_id: user.jenjang_id || jenjangList[0]?.id || 1,
    peran_kategori: 'SANTRI' as OrangPeranKategori,
    jabatan_atau_kelas: '',
    nomor_induk_unit: '',
    tahun_mulai: tahun,
    status_keanggotaan: 'AKTIF',
  });

  // Confirm Dialog
  const [confirmState, setConfirmState] = useState<{
    type: 'person' | 'peran';
    id: number;
    title: string;
    message: string;
  } | null>(null);

  // Super Admin Duplicate Guru Detection & Merge Modal
  const [dupModalOpen, setDupModalOpen] = useState(false);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupMergingKey, setDupMergingKey] = useState<string | null>(null);
  const [dupGroups, setDupGroups] = useState<
    Array<{
      groupKey: string;
      suggestedName: string;
      reason: string;
      members: Array<{
        id: number;
        orang_id: number | null;
        jenjang_id: number;
        jenjang_kode: string;
        jenjang_nama: string;
        nama: string;
        nik: string;
        nuptk: string;
        jabatan: string;
        nomor_induk_guru: string;
        status_penugasan: string;
        honor_bulanan: number;
      }>;
    }>
  >([]);
  const [dupEdits, setDupEdits] = useState<
    Record<string, { primaryId: number; cleanName: string; canonicalNik: string }>
  >({});

  const accessibleUnits = isSuperAdmin
    ? jenjangList
    : jenjangList.filter((j) => (user.allowed_jenjang_ids || [user.jenjang_id]).includes(j.id));

  const load = async () => {
    setLoading(true);
    setErr('');
    try {
      const params = new URLSearchParams();
      if (filterJenjangId) params.set('jenjangId', filterJenjangId);
      if (filterPeran && filterPeran !== 'SEMUA') params.set('peranKategori', filterPeran);
      if (search.trim()) params.set('q', search.trim());
      const res = await apiFetch<OrangIndukListResponse>(`/api/yayasan/orang?${params.toString()}`);
      setData(res);
    } catch (e: any) {
      setErr(e.message || 'Gagal memuat data induk orang terpusat.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [filterJenjangId, filterPeran]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    load();
  };

  const handleSyncFromUnits = async () => {
    setSyncing(true);
    setMsg('');
    setErr('');
    try {
      const stats = await apiFetch<{
        totalOrang: number;
        totalPeran: number;
        linkedUstadz: number;
        linkedSiswa: number;
      }>('/api/yayasan/orang/sync', { method: 'POST' });
      setMsg(
        `Sinkronisasi selesai: ${stats.totalOrang} profil unik terpusat dan ${stats.totalPeran} penempatan unit (${stats.linkedUstadz} ustadz/guru, ${stats.linkedSiswa} siswa/santri ditautkan tanpa duplikasi).`
      );
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e.message || 'Gagal melakukan sinkronisasi data induk.');
    } finally {
      setSyncing(false);
    }
  };

  const openCreateModal = () => {
    setEditingPerson(null);
    setPersonForm({
      nama_lengkap: '',
      nik: '',
      nisn: '',
      nuptk: '',
      jenis_kelamin: 'L',
      tempat_lahir: '',
      tanggal_lahir: '',
      no_hp: '',
      email: '',
      alamat: '',
      status_aktif: 1,
      catatan: '',
      jenjang_id: accessibleUnits[0]?.id || 1,
      peran_kategori: 'SANTRI',
      jabatan_atau_kelas: '',
      nomor_induk_unit: '',
      tahun_mulai: tahun,
    });
    setPersonModalOpen(true);
  };

  const openEditModal = (p: OrangIndukRow) => {
    setEditingPerson(p);
    setPersonForm({
      nama_lengkap: p.nama_lengkap,
      nik: p.nik || '',
      nisn: p.nisn || '',
      nuptk: p.nuptk || '',
      jenis_kelamin: p.jenis_kelamin === 'P' ? 'P' : 'L',
      tempat_lahir: p.tempat_lahir || '',
      tanggal_lahir: p.tanggal_lahir || '',
      no_hp: p.no_hp || '',
      email: p.email || '',
      alamat: p.alamat || '',
      status_aktif: p.status_aktif ? 1 : 0,
      catatan: p.catatan || '',
      jenjang_id: accessibleUnits[0]?.id || 1,
      peran_kategori: 'SANTRI',
      jabatan_atau_kelas: '',
      nomor_induk_unit: '',
      tahun_mulai: tahun,
    });
    setPersonModalOpen(true);
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      if (editingPerson) {
        await apiFetch(`/api/yayasan/orang/${editingPerson.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            nama_lengkap: personForm.nama_lengkap,
            nik: personForm.nik,
            nisn: personForm.nisn,
            nuptk: personForm.nuptk,
            jenis_kelamin: personForm.jenis_kelamin,
            tempat_lahir: personForm.tempat_lahir,
            tanggal_lahir: personForm.tanggal_lahir,
            no_hp: personForm.no_hp,
            email: personForm.email,
            alamat: personForm.alamat,
            status_aktif: personForm.status_aktif,
            catatan: personForm.catatan,
          }),
        });
        setMsg(`Profil terpusat ${personForm.nama_lengkap} (${editingPerson.kode_yayasan}) diperbarui.`);
      } else {
        const created = await apiFetch<{ id: number; kode_yayasan: string }>('/api/yayasan/orang', {
          method: 'POST',
          body: JSON.stringify(personForm),
        });
        setMsg(`Data induk orang baru ${personForm.nama_lengkap} (${created.kode_yayasan}) berhasil ditambahkan.`);
      }
      setPersonModalOpen(false);
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e.message || 'Gagal menyimpan data induk orang.');
    } finally {
      setBusy(false);
    }
  };

  const openAddPeranModal = (p: OrangIndukRow) => {
    setPeranModalPerson(p);
    const defaultUnit = accessibleUnits.find((u) => !p.peran_units.some((pu) => pu.jenjang_id === u.id)) || accessibleUnits[0];
    setPeranForm({
      jenjang_id: defaultUnit?.id || 1,
      peran_kategori: 'SANTRI',
      jabatan_atau_kelas: '',
      nomor_induk_unit: '',
      tahun_mulai: tahun,
      status_keanggotaan: 'AKTIF',
    });
  };

  const handleSavePeran = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peranModalPerson) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/api/yayasan/orang/${peranModalPerson.id}/peran`, {
        method: 'POST',
        body: JSON.stringify(peranForm),
      });
      setMsg(`Penempatan unit untuk ${peranModalPerson.nama_lengkap} berhasil disimpan.`);
      setPeranModalPerson(null);
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e.message || 'Gagal menambahkan penempatan unit.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmState) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      if (confirmState.type === 'person') {
        await apiFetch(`/api/yayasan/orang/${confirmState.id}`, { method: 'DELETE' });
        setMsg('Data induk orang berhasil dihapus.');
      } else {
        await apiFetch(`/api/yayasan/orang-peran/${confirmState.id}`, { method: 'DELETE' });
        setMsg('Penempatan unit berhasil dihapus.');
      }
      setConfirmState(null);
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e.message || 'Gagal menghapus data.');
      setConfirmState(null);
    } finally {
      setBusy(false);
    }
  };

  const openDuplicateGuruModal = async () => {
    setDupModalOpen(true);
    setDupLoading(true);
    setErr('');
    try {
      const res = await apiFetch<{ groups: typeof dupGroups }>('/api/guru/duplicates');
      const groups = res.groups || [];
      setDupGroups(groups);
      const nextEdits: typeof dupEdits = {};
      for (const g of groups) {
        const first = g.members[0];
        nextEdits[g.groupKey] = {
          primaryId: first.id,
          cleanName: g.suggestedName,
          canonicalNik: first.nik || '',
        };
      }
      setDupEdits(nextEdits);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mendeteksi data guru ganda.');
    } finally {
      setDupLoading(false);
    }
  };

  const handleMergeGroup = async (group: (typeof dupGroups)[number]) => {
    const edit = dupEdits[group.groupKey];
    if (!edit) return;
    const duplicateUstadzIds = group.members.filter((m) => m.id !== edit.primaryId).map((m) => m.id);
    if (duplicateUstadzIds.length === 0) return;

    setDupMergingKey(group.groupKey);
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ primaryOrangId: number; mergedCount: number; orphanedRemoved: number }>(
        '/api/guru/merge',
        {
          method: 'POST',
          body: JSON.stringify({
            primaryUstadzId: edit.primaryId,
            duplicateUstadzIds,
            cleanName: edit.cleanName,
            canonicalNik: edit.canonicalNik,
          }),
        }
      );
      setMsg(
        `Berhasil menggabungkan ${res.mergedCount + 1} catatan guru "${edit.cleanName}" menjadi 1 Data Induk (${res.orphanedRemoved} profil duplikat dibersihkan).`
      );
      const refreshed = await apiFetch<{ groups: typeof dupGroups }>('/api/guru/duplicates');
      setDupGroups(refreshed.groups || []);
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e?.message || 'Gagal menggabungkan data guru.');
    } finally {
      setDupMergingKey(null);
    }
  };

  const { rows, summary } = data;

  return (
    <div className="space-y-6">
      {/* Header & Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Data Induk Orang Terpusat Yayasan
          </h1>
          <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
            <span>SIM YAYASAN BHAKTI</span>
            <span aria-hidden="true">·</span>
            <span>Identitas Tunggal Santri, Siswa, Ustadz/Guru &amp; Pegawai Lintas 7 Unit</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={openDuplicateGuruModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap"
            >
              <GitMerge className="w-3.5 h-3.5" />
              Deteksi &amp; Gabungkan Guru Ganda
            </button>
          )}
          {['SUPER_ADMIN_YAYASAN', 'ADMIN'].includes(user.role) && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncFromUnits}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-950 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan dari Ustadz & Siswa'}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Tambah Orang Baru
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Total Orang Unik Terpusat</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{summary.totalOrang}</div>
          <div className="text-[11px] text-slate-500 mt-1">Identitas tunggal berbasis NIK / NISN</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Terdaftar Multi-Unit</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-900 mt-1">{summary.multiUnit}</div>
          <div className="text-[11px] text-slate-500 mt-1">Aktif di lebih dari 1 unit lembaga</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Penempatan Santri &amp; Siswa</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{summary.santriSiswa}</div>
          <div className="text-[11px] text-slate-500 mt-1">Total keanggotaan peserta didik</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Ustadz, Guru &amp; Pegawai</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{summary.ustadzGuruPegawai}</div>
          <div className="text-[11px] text-slate-500 mt-1">Total penugasan pendidik &amp; tendik</div>
        </div>
      </div>

      {/* Filter Bar */}
      <form onSubmit={handleSearchSubmit} className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[220px]">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Pencarian Nama / NIK / NISN / Kode Yayasan</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ketik nama, NIK, NISN, atau YYS-..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-800"
            />
          </div>
        </div>

        <div className="w-full sm:w-52">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Unit Lembaga</label>
          <select
            value={filterJenjangId}
            onChange={(e) => setFilterJenjangId(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-800"
          >
            <option value="">{isSuperAdmin ? 'Semua 7 Unit Lembaga' : 'Semua Unit Saya'}</option>
            {accessibleUnits.map((j) => (
              <option key={j.id} value={String(j.id)}>
                {j.nama_singkat} ({j.kode})
              </option>
            ))}
          </select>
        </div>

        <div className="w-full sm:w-48">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Kategori Peran</label>
          <select
            value={filterPeran}
            onChange={(e) => setFilterPeran(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-800"
          >
            <option value="SEMUA">Semua Peran</option>
            {PERAN_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          className="px-4 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-md whitespace-nowrap"
        >
          Terapkan
        </button>
      </form>

      {/* Main Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-900" />
            <h2 className="text-sm font-bold text-slate-900">
              Daftar Identitas Tunggal Yayasan ({rows.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            Satu orang dapat memiliki beberapa peran di unit berbeda tanpa duplikasi profil
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Kode Yayasan</th>
                <th className="px-4 py-3 text-left font-semibold">Nama &amp; Identitas Kependudukan</th>
                <th className="px-4 py-3 text-left font-semibold">Unit &amp; Peran Terdaftar</th>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Kontak</th>
                <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={5} className="px-4 py-4">
                      <div className="h-5 bg-slate-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-500 space-y-2">
                    <UserCheck className="w-6 h-6 mx-auto text-slate-400" />
                    <div>Belum ada data induk orang yang cocok dengan filter saat ini.</div>
                    {canEdit && (
                      <div className="pt-1 flex justify-center gap-2">
                        <button
                          type="button"
                          onClick={openCreateModal}
                          className="px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-md"
                        >
                          Tambah Orang Pertama
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((o) => {
                  const distinctUnits = new Set(o.peran_units.map((p) => p.jenjang_id)).size;
                  return (
                    <tr key={o.id} className="hover:bg-slate-50/80 align-top">
                      <td className="px-4 py-3 font-mono font-semibold text-emerald-950 whitespace-nowrap">
                        <div>{o.kode_yayasan}</div>
                        <div className="text-[11px] font-sans font-normal text-slate-500 mt-0.5">
                          {o.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki'}
                          {o.status_aktif ? '' : ' · Nonaktif'}
                        </div>
                      </td>
                      <td className="px-4 py-3 min-w-[220px]">
                        <div className="font-semibold text-slate-900">{o.nama_lengkap}</div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>NIK: {o.nik || '-'}</span>
                          <span aria-hidden="true">·</span>
                          <span>NISN: {o.nisn || '-'}</span>
                          {o.nuptk && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>NUPTK: {o.nuptk}</span>
                            </>
                          )}
                        </div>
                        {(o.tempat_lahir || o.tanggal_lahir) && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Lahir: {o.tempat_lahir || '-'}
                            {o.tanggal_lahir ? `, ${o.tanggal_lahir}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[280px]">
                        {o.peran_units.length === 0 ? (
                          <span className="text-[11px] text-slate-400">Belum terhubung ke unit</span>
                        ) : (
                          <div className="space-y-1.5">
                            {distinctUnits > 1 && (
                              <div className="text-[11px] font-semibold text-emerald-900">
                                Terdaftar di {distinctUnits} unit lembaga
                              </div>
                            )}
                            {o.peran_units.map((pu: OrangPeranUnitRow) => {
                              const canDeletePeran =
                                canEdit &&
                                (isSuperAdmin || (user.allowed_jenjang_ids || [user.jenjang_id]).includes(pu.jenjang_id));
                              return (
                                <div
                                  key={pu.id}
                                  className="flex items-center justify-between gap-2 text-[11px] border border-slate-200 bg-slate-50/70 rounded px-2.5 py-1"
                                >
                                  <div className="min-w-0 truncate">
                                    <span className="font-semibold text-slate-900">{pu.jenjang_nama}</span>
                                    <span className="text-slate-400 mx-1.5">·</span>
                                    <span className="font-medium text-emerald-900">
                                      {PERAN_LABEL_MAP[pu.peran_kategori] || pu.peran_kategori}
                                    </span>
                                    {pu.jabatan_atau_kelas && (
                                      <>
                                        <span className="text-slate-400 mx-1.5">·</span>
                                        <span className="text-slate-600">{pu.jabatan_atau_kelas}</span>
                                      </>
                                    )}
                                    {pu.nomor_induk_unit && (
                                      <span className="text-slate-500 font-mono ml-1.5">({pu.nomor_induk_unit})</span>
                                    )}
                                  </div>
                                  {canDeletePeran && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmState({
                                          type: 'peran',
                                          id: pu.id,
                                          title: 'Hapus Penempatan Unit',
                                          message: `Lepaskan peran ${PERAN_LABEL_MAP[pu.peran_kategori] || pu.peran_kategori} di ${pu.jenjang_nama} dari ${o.nama_lengkap}? Profil terpusat tidak ikut terhapus.`,
                                        })
                                      }
                                      title="Lepaskan penempatan unit ini"
                                      className="text-slate-400 hover:text-red-700 shrink-0"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[160px] text-[11px] text-slate-600">
                        <div className="font-mono">{o.no_hp || '-'}</div>
                        <div className="truncate max-w-[180px] text-slate-500 mt-0.5">{o.alamat || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {canEdit && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openAddPeranModal(o)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-emerald-800 text-emerald-900 hover:bg-emerald-50 rounded-md"
                            >
                              <Plus className="w-3 h-3" /> Unit
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(o)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-md"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmState({
                                    type: 'person',
                                    id: o.id,
                                    title: 'Hapus Profil Terpusat',
                                    message: `Hapus identitas terpusat ${o.nama_lengkap} (${o.kode_yayasan}) beserta seluruh penempatan unitnya? Data transaksi/rekap unit tetap aman.`,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 rounded-md"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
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
      </div>

      {/* Modal Tambah / Edit Profil Induk Orang */}
      {personModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingPerson ? `Edit Profil Terpusat (${editingPerson.kode_yayasan})` : 'Tambah Identitas Tunggal Yayasan'}
              </h3>
              <button type="button" onClick={() => setPersonModalOpen(false)} className="text-emerald-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePerson} className="p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap (Beserta Gelar Jika Ada) *</label>
                  <input
                    type="text"
                    required
                    value={personForm.nama_lengkap}
                    onChange={(e) => setPersonForm({ ...personForm, nama_lengkap: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NIK (Kunci Deduplikasi Utama)</label>
                  <input
                    type="text"
                    value={personForm.nik}
                    onChange={(e) => setPersonForm({ ...personForm, nik: e.target.value })}
                    placeholder="16 digit NIK"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NISN (Untuk Santri / Siswa)</label>
                  <input
                    type="text"
                    value={personForm.nisn}
                    onChange={(e) => setPersonForm({ ...personForm, nisn: e.target.value })}
                    placeholder="10 digit NISN"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NUPTK / PegID (Untuk Ustadz / Guru)</label>
                  <input
                    type="text"
                    value={personForm.nuptk}
                    onChange={(e) => setPersonForm({ ...personForm, nuptk: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                  <select
                    value={personForm.jenis_kelamin}
                    onChange={(e) => setPersonForm({ ...personForm, jenis_kelamin: e.target.value === 'P' ? 'P' : 'L' })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="L">Laki-laki</option>
                    <option value="P">Perempuan</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                  <input
                    type="text"
                    value={personForm.tempat_lahir}
                    onChange={(e) => setPersonForm({ ...personForm, tempat_lahir: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                  <input
                    type="date"
                    value={personForm.tanggal_lahir}
                    onChange={(e) => setPersonForm({ ...personForm, tanggal_lahir: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">No. HP / WhatsApp</label>
                  <input
                    type="text"
                    value={personForm.no_hp}
                    onChange={(e) => setPersonForm({ ...personForm, no_hp: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status Keaktifan Yayasan</label>
                  <select
                    value={personForm.status_aktif}
                    onChange={(e) => setPersonForm({ ...personForm, status_aktif: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={1}>Aktif</option>
                    <option value={0}>Nonaktif</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Alamat Lengkap</label>
                  <input
                    type="text"
                    value={personForm.alamat}
                    onChange={(e) => setPersonForm({ ...personForm, alamat: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {!editingPerson && (
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="font-bold text-slate-800">Penempatan Unit Awal</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Unit Lembaga</label>
                      <select
                        value={personForm.jenjang_id}
                        onChange={(e) => setPersonForm({ ...personForm, jenjang_id: Number(e.target.value) })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {accessibleUnits.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.nama_singkat} ({j.kode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Peran di Unit</label>
                      <select
                        value={personForm.peran_kategori}
                        onChange={(e) =>
                          setPersonForm({ ...personForm, peran_kategori: e.target.value as OrangPeranKategori })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {PERAN_OPTIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Jabatan / Kelas / Asrama</label>
                      <input
                        type="text"
                        value={personForm.jabatan_atau_kelas}
                        onChange={(e) => setPersonForm({ ...personForm, jabatan_atau_kelas: e.target.value })}
                        placeholder="Contoh: Kelas VII A / Guru Fiqih / Kamar Umar"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">NIS / Nomor Induk Unit</label>
                      <input
                        type="text"
                        value={personForm.nomor_induk_unit}
                        onChange={(e) => setPersonForm({ ...personForm, nomor_induk_unit: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPersonModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white font-semibold rounded-lg disabled:opacity-60"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Profil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tambah Penempatan Unit */}
      {peranModalPerson && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Tambah Penempatan Unit — {peranModalPerson.nama_lengkap}
              </h3>
              <button type="button" onClick={() => setPeranModalPerson(null)} className="text-emerald-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePeran} className="p-5 space-y-3 text-xs">
              <div className="text-slate-600">
                Kode Yayasan: <span className="font-mono font-semibold text-slate-900">{peranModalPerson.kode_yayasan}</span>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Unit Lembaga *</label>
                <select
                  value={peranForm.jenjang_id}
                  onChange={(e) => setPeranForm({ ...peranForm, jenjang_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {accessibleUnits.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nama_singkat} — {j.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kategori Peran *</label>
                  <select
                    value={peranForm.peran_kategori}
                    onChange={(e) =>
                      setPeranForm({ ...peranForm, peran_kategori: e.target.value as OrangPeranKategori })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {PERAN_OPTIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tahun Mulai</label>
                  <input
                    type="number"
                    value={peranForm.tahun_mulai}
                    onChange={(e) => setPeranForm({ ...peranForm, tahun_mulai: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jabatan / Kelas / Keterangan</label>
                <input
                  type="text"
                  value={peranForm.jabatan_atau_kelas}
                  onChange={(e) => setPeranForm({ ...peranForm, jabatan_atau_kelas: e.target.value })}
                  placeholder="Contoh: Santri Pondok / Guru Mapel / Pengasuh"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NIS / Nomor Induk Unit</label>
                  <input
                    type="text"
                    value={peranForm.nomor_induk_unit}
                    onChange={(e) => setPeranForm({ ...peranForm, nomor_induk_unit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status Keanggotaan</label>
                  <select
                    value={peranForm.status_keanggotaan}
                    onChange={(e) => setPeranForm({ ...peranForm, status_keanggotaan: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="AKTIF">AKTIF</option>
                    <option value="LULUS">LULUS</option>
                    <option value="PINDAH">PINDAH</option>
                    <option value="NONAKTIF">NONAKTIF</option>
                  </select>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPeranModalPerson(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white font-semibold rounded-lg disabled:opacity-60"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Penempatan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {dupModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Deteksi &amp; Gabungkan Guru Ganda</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Khusus Super Admin Yayasan · Satukan guru yang tercatat terpisah menjadi 1 Data Induk tanpa menghapus riwayat, NIG, atau SK tiap unit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
                aria-label="Tutup modal guru ganda"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {dupLoading ? (
                <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-700" />
                  <span>Memeriksa seluruh data guru lintas lembaga...</span>
                </div>
              ) : dupGroups.length === 0 ? (
                <div className="py-10 text-center text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                  Tidak ada duplikasi nama guru lintas Data Induk yang terdeteksi saat ini.
                </div>
              ) : (
                dupGroups.map((g) => {
                  const edit = dupEdits[g.groupKey] || {
                    primaryId: g.members[0].id,
                    cleanName: g.suggestedName,
                    canonicalNik: g.members[0].nik || '',
                  };
                  const isBusy = dupMergingKey === g.groupKey;
                  return (
                    <div key={g.groupKey} className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">{g.suggestedName}</div>
                          <div className="text-[11px] text-amber-800 font-medium mt-0.5">{g.reason}</div>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleMergeGroup(g)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                        >
                          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitMerge className="w-3.5 h-3.5" />}
                          Gabungkan ke 1 Data Induk
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">Nama Resmi Gabungan</label>
                          <input
                            type="text"
                            value={edit.cleanName}
                            onChange={(e) =>
                              setDupEdits((prev) => ({
                                ...prev,
                                [g.groupKey]: { ...edit, cleanName: e.target.value },
                              }))
                            }
                            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">NIK Utama (16 digit)</label>
                          <input
                            type="text"
                            value={edit.canonicalNik}
                            onChange={(e) =>
                              setDupEdits((prev) => ({
                                ...prev,
                                [g.groupKey]: { ...edit, canonicalNik: e.target.value },
                              }))
                            }
                            placeholder="Pilih atau ketik NIK asli"
                            className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md font-mono"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-600">
                          Pilih unit utama (Satminkal):
                        </div>
                        {g.members.map((m) => (
                          <label
                            key={m.id}
                            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border text-xs cursor-pointer ${
                              edit.primaryId === m.id
                                ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`primary-${g.groupKey}`}
                                checked={edit.primaryId === m.id}
                                onChange={() =>
                                  setDupEdits((prev) => ({
                                    ...prev,
                                    [g.groupKey]: {
                                      ...edit,
                                      primaryId: m.id,
                                      canonicalNik: m.nik || edit.canonicalNik,
                                    },
                                  }))
                                }
                              />
                              <span className="font-bold">{m.jenjang_nama}</span>
                              <span>{m.nama}</span>
                              <span className="text-[11px] text-slate-500">({m.jabatan})</span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              NIK: {m.nik || '-'} · NIG: {m.nomor_induk_guru || '-'}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setDupModalOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel="Ya, Hapus"
        danger
        busy={busy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
