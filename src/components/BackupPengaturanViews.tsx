import React, { useEffect, useState } from 'react';
import {
  HardDriveDownload,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  Terminal,
  Trash2,
  Edit3,
  X,
  Save,
  Calendar,
  Copy,
  Plus,
  Wifi,
  Smartphone,
  Monitor,
  Server,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, getAuthToken } from '../lib/api';
import { formatTanggalID } from '../lib/format';
import type { AuthUser, JenjangInfo, TahunAjaranRow } from '../types';

export function BackupRestoreView({ user, onRestored }: { user: AuthUser; onRestored: () => void }) {
  const [info, setInfo] = useState<any>(null);
  const [lokasiTujuan, setLokasiTujuan] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => apiFetch('/api/backup').then(setInfo);
  useEffect(() => {
    load();
  }, []);

  const handleBackup = async (jenis: 'MANUAL' | 'OTOMATIS') => {
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch('/api/backup/create', {
        method: 'POST',
        body: JSON.stringify({ jenis, lokasi_tujuan: lokasiTujuan }),
      });
      setMsg(`Backup berhasil dibuat: ${res.nama_file} (${Math.round(res.ukuran_bytes / 1024)} KB)`);
      load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBackup = async (id: number) => {
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/api/backup/${id}`, { method: 'DELETE' });
      setMsg('Riwayat dan file backup telah dihapus.');
      load();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const handleRestore = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const fd = new FormData();
      fd.append('backup', file);
      const data = await apiFetch<{ message: string }>('/api/backup/restore', {
        method: 'POST',
        body: fd,
      });
      setMsg(data.message);
      load();
      onRestored();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Backup dan Restore Lokal</h1>
        <p className="text-xs text-slate-500 mt-1">
          Mencadangkan database SQLite (spj_miftahul_ulum_2026.db), folder dokumen, foto nota, kwitansi, bukti transfer, dan file laporan secara aman tanpa merusak database aktif.
        </p>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Buat Backup Lengkap (ZIP)</h2>
          <div className="text-xs text-slate-600 space-y-1">
            <div>Lokasi Database Aktif: <span className="font-mono text-slate-800">{info?.dbPath || '-'}</span></div>
            <div>Folder Backup Bawaan: <span className="font-mono text-slate-800">{info?.backupDir || '-'}</span></div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Lokasi Folder Tujuan Kustom (Opsional)</label>
            <input
              type="text"
              value={lokasiTujuan}
              onChange={(e) => setLokasiTujuan(e.target.value)}
              placeholder="Kosongkan untuk menyimpan di folder backups aplikasi"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleBackup('MANUAL')}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
            >
              <HardDriveDownload className="w-4 h-4" />
              Backup Manual Sekarang
            </button>
            <button
              onClick={() => handleBackup('OTOMATIS')}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50"
            >
              Jalankan Backup Otomatis
            </button>
          </div>
        </div>

        {user.role === 'SUPER_ADMIN_YAYASAN' && (
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">Restore Database &amp; Lampiran (Super Admin Yayasan)</h2>
            <p className="text-xs text-slate-600">
              Pilih file <span className="font-mono">.zip</span> hasil backup aplikasi atau file database <span className="font-mono">.db</span> untuk memulihkan seluruh data dan lampiran bukti transaksi.
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer">
              <Upload className="w-4 h-4" />
              Pilih File Backup (.zip / .db) untuk Restore
              <input
                type="file"
                accept=".zip,.db"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  handleRestore(file);
                }}
              />
            </label>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
          Riwayat Backup ({info?.logs?.length || 0})
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Tanggal</th>
              <th className="text-left px-4 py-2.5 font-semibold">Nama Arsip</th>
              <th className="text-left px-4 py-2.5 font-semibold">Jenis</th>
              <th className="text-right px-4 py-2.5 font-semibold">Ukuran</th>
              <th className="text-right px-4 py-2.5 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {(info?.logs || []).length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  Belum ada riwayat backup.
                </td>
              </tr>
            ) : (
              info.logs.map((l: any) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs">{formatTanggalID(l.tanggal_backup)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900">{l.nama_file}</td>
                  <td className="px-4 py-2.5 text-xs">{l.jenis_backup}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{Math.round(l.ukuran_bytes / 1024)} KB</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthFile(`/api/backup/download/${l.id}`, l.nama_file || `backup_${l.id}.zip`).catch((e) =>
                            setErr(e.message)
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-900 border border-emerald-200 bg-emerald-50 rounded hover:bg-emerald-100"
                      >
                        <Download className="w-3.5 h-3.5" /> Unduh ZIP
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBackup(l.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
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
  );
}

interface PengaturanProps {
  user?: AuthUser;
  jenjangList?: JenjangInfo[];
  tahunList?: TahunAjaranRow[];
  activeTahun?: number;
  onSelectTahun?: (tahun: number) => void;
  onOpenWizard?: () => void;
  onTahunUpdated?: () => Promise<void> | void;
  onOpenChangePassword?: () => void;
}

export function PengaturanView({
  user,
  jenjangList = [],
  tahunList: propTahunList = [],
  activeTahun: propActiveTahun,
  onSelectTahun,
  onOpenWizard,
  onTahunUpdated,
  onOpenChangePassword,
}: PengaturanProps) {
  const isYayasan = user?.role === 'SUPER_ADMIN_YAYASAN';
  const canManageAdmin = isYayasan || user?.role === 'ADMIN';
  const currentActiveTahun = propActiveTahun ?? getApiTahun();
  const [users, setUsers] = useState<any[]>([]);
  const [nomor, setNomor] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [localTahunList, setLocalTahunList] = useState<TahunAjaranRow[]>(propTahunList);
  const [editUserId, setEditUserId] = useState<number | null>(null);
  const [newUser, setNewUser] = useState<{
    nama: string;
    username: string;
    password: string;
    role: string;
    jenjang_id: number | '';
    status: string;
  }>({
    nama: '',
    username: '',
    password: '',
    role: 'BENDAHARA',
    jenjang_id: user?.jenjang_id || jenjangList[0]?.id || 1,
    status: 'AKTIF',
  });
  const [editNomor, setEditNomor] = useState<any>(null);
  const [newTahun, setNewTahun] = useState({
    tahun: currentActiveTahun + 1,
    tahun_ajaran: `${currentActiveTahun + 1}/${currentActiveTahun + 2}`,
    keterangan: '',
    is_default: false,
    copy_from_tahun: currentActiveTahun,
  });
  const [copySourceTahun, setCopySourceTahun] = useState<number>(currentActiveTahun);
  const [busyTahun, setBusyTahun] = useState(false);
  const [serverInfo, setServerInfo] = useState<{
    hostname: string;
    port: number;
    platform: string;
    nodeVersion: string;
    storageDir: string;
    localUrl: string;
    primaryUrl: string;
    qrDataUrl: string;
    interfaces: Array<{ name: string; address: string; url: string }>;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    const [u, p, tRows, sInfo] = await Promise.all([
      canManageAdmin ? apiFetch('/api/users').catch(() => []) : Promise.resolve([]),
      canManageAdmin ? apiFetch('/api/pengaturan').catch(() => ({ nomor: [], audit: [] })) : Promise.resolve({ nomor: [], audit: [] }),
      apiFetch<TahunAjaranRow[]>('/api/tahun-ajaran').catch(() => propTahunList),
      apiFetch('/api/server-info').catch(() => null),
    ]);
    setUsers(Array.isArray(u) ? u : []);
    setNomor(p?.nomor || []);
    setAudit(p?.audit || []);
    if (Array.isArray(tRows) && tRows.length > 0) {
      setLocalTahunList(tRows);
    }
    if (sInfo) setServerInfo(sInfo);
  };
  useEffect(() => {
    load();
  }, [canManageAdmin]);

  useEffect(() => {
    if (propTahunList.length > 0) setLocalTahunList(propTahunList);
  }, [propTahunList]);

  const handleAddTahun = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyTahun(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch('/api/tahun-ajaran', {
        method: 'POST',
        body: JSON.stringify({
          tahun: Number(newTahun.tahun),
          tahun_ajaran: newTahun.tahun_ajaran,
          keterangan: newTahun.keterangan,
          is_default: newTahun.is_default ? 1 : 0,
          copy_from_tahun: newTahun.copy_from_tahun || undefined,
        }),
      });
      setMsg(`Tahun Ajaran ${newTahun.tahun_ajaran} berhasil ditambahkan.`);
      await load();
      await onTahunUpdated?.();
    } catch (ex: any) {
      setErr(ex.message);
    } finally {
      setBusyTahun(false);
    }
  };

  const handleUpdateTahun = async (row: TahunAjaranRow, patch: { status?: string; is_default?: boolean }) => {
    setBusyTahun(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch(`/api/tahun-ajaran/${row.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setMsg(`Pengaturan Tahun Ajaran ${row.tahun_ajaran} diperbarui.`);
      await load();
      await onTahunUpdated?.();
    } catch (ex: any) {
      setErr(ex.message);
    } finally {
      setBusyTahun(false);
    }
  };

  const handleDeleteTahun = async (row: TahunAjaranRow) => {
    setBusyTahun(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch(`/api/tahun-ajaran/${row.id}`, { method: 'DELETE' });
      setMsg(`Tahun Ajaran ${row.tahun_ajaran} dihapus.`);
      await load();
      await onTahunUpdated?.();
    } catch (ex: any) {
      setErr(ex.message);
    } finally {
      setBusyTahun(false);
    }
  };

  const handleCopyMasterToActive = async () => {
    if (copySourceTahun === currentActiveTahun) {
      setErr('Pilih tahun sumber yang berbeda dari Tahun Ajaran aktif.');
      return;
    }
    setBusyTahun(true);
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ ustadzCopied: number; santriCopied: number; skCreated: number }>(
        '/api/tahun-ajaran/copy-master',
        {
          method: 'POST',
          body: JSON.stringify({ from_tahun: copySourceTahun, to_tahun: currentActiveTahun }),
        }
      );
      setMsg(
        `Berhasil menyalin dari TA ${copySourceTahun} ke TA ${currentActiveTahun}: ${res.ustadzCopied} Guru/Ustadz, ${res.santriCopied} Rombel Santri/Siswa, dan ${res.skCreated} SK Yayasan otomatis dibuat.`
      );
      await onTahunUpdated?.();
    } catch (ex: any) {
      setErr(ex.message);
    } finally {
      setBusyTahun(false);
    }
  };

  const resetUserForm = () => {
    setEditUserId(null);
    setNewUser({
      nama: '',
      username: '',
      password: '',
      role: 'BENDAHARA',
      jenjang_id: user?.jenjang_id || jenjangList[0]?.id || 1,
      status: 'AKTIF',
    });
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const targetJenjangId =
        newUser.role === 'SUPER_ADMIN_YAYASAN'
          ? null
          : isYayasan
            ? Number(newUser.jenjang_id || jenjangList[0]?.id || 1)
            : user?.jenjang_id || 1;
      if (editUserId) {
        await apiFetch(`/api/users/${editUserId}`, {
          method: 'PUT',
          body: JSON.stringify({
            nama: newUser.nama,
            role: newUser.role,
            jenjang_id: targetJenjangId,
            allowed_jenjang_ids: targetJenjangId ? [targetJenjangId] : [],
            status: newUser.status,
            password: newUser.password || undefined,
          }),
        });
        setMsg('Data pengguna berhasil diperbarui.');
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            nama: newUser.nama,
            username: newUser.username,
            password: newUser.password,
            role: newUser.role,
            jenjang_id: targetJenjangId,
            allowed_jenjang_ids: targetJenjangId ? [targetJenjangId] : [],
          }),
        });
        setMsg('Pengguna baru berhasil ditambahkan.');
      }
      resetUserForm();
      load();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const startEditUser = (u: any) => {
    setEditUserId(u.id);
    setErr('');
    setMsg('');
    setNewUser({
      nama: u.nama,
      username: u.username,
      password: '',
      role: u.role,
      jenjang_id: u.jenjang_id || jenjangList[0]?.id || 1,
      status: u.status || 'AKTIF',
    });
  };

  const deleteUser = async (id: number) => {
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/api/users/${id}`, { method: 'DELETE' });
      if (editUserId === id) resetUserForm();
      setMsg('Pengguna berhasil dihapus.');
      load();
    } catch (ex: any) {
      setErr(ex.message);
    }
  };

  const updateNumberFormat = async (n: any) => {
    await apiFetch(`/api/pengaturan/nomor/${n.id}`, { method: 'PUT', body: JSON.stringify(n) });
    setEditNomor(null);
    setMsg(`Format nomor ${n.jenis_dokumen} diperbarui.`);
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pengaturan Sistem, Pengguna &amp; Server Lokal Windows</h1>
          <p className="text-xs text-slate-500 mt-1">
            Kelola keamanan kata sandi, hak akses pengguna per lembaga, tahun anggaran, penomoran otomatis, audit log, dan server lokal Windows 11.
          </p>
        </div>
        {onOpenChangePassword && (
          <button
            type="button"
            onClick={onOpenChangePassword}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg"
          >
            Ubah Kata Sandi Saya
          </button>
        )}
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* Bundle Komputer Induk / Server Multi-Klien (Laptop & HP) */}
      <div className="bg-emerald-950 text-white rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Server className="w-4 h-4 text-emerald-300" />
              <span>Bundle Komputer Induk / Server Multi-Klien (Komputer, Laptop &amp; HP via Browser)</span>
            </div>
            <p className="text-xs text-emerald-100/90 leading-relaxed">
              Unduh paket <span className="font-mono">.ZIP</span> ini untuk diinstal di <strong>1 Komputer Induk (Server)</strong> sekolah/yayasan. Semua laptop Tata Usaha, Bendahara, Kepala Madrasah, maupun HP cukup membuka browser ke alamat IP Server tanpa perlu menginstal aplikasi di tiap perangkat klien.
            </p>
            <div className="text-[11px] text-emerald-100 bg-emerald-900/70 border border-emerald-700 rounded px-3 py-2.5 space-y-1">
              <div><strong>Instalasi Baru di Komputer Induk:</strong> Ekstrak ZIP → klik 2x <span className="font-mono font-bold text-white">INSTALL_SERVER_INDUK.bat</span> (otomatis pasang pustaka, buka Firewall Port 3000, buat shortcut Desktop, &amp; opsi Auto-Start).</div>
              <div><strong>Update di Folder Lama (Data Aman):</strong> Unduh tombol kiri lalu ekstrak menimpa folder lama (folder <span className="font-mono">storage/</span> aman), lalu jalankan <span className="font-mono font-bold text-white">JALANKAN_SERVER_INDUK.bat</span> atau <span className="font-mono text-white">JALANKAN_APLIKASI_TERBARU.bat</span>.</div>
            </div>
          </div>
          {isYayasan && (
            <div className="flex flex-col sm:flex-row lg:flex-col gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadAuthFile('/api/desktop-package/download?updateOnly=1', 'SPJ_BOS_Server_Update.zip').catch(
                    (e) => setErr(e.message)
                  )
                }
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white text-emerald-950 hover:bg-emerald-50 text-xs font-bold rounded-lg whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Update Bundle Server (Data Lama Aman .ZIP)
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadAuthFile('/api/desktop-package/download', 'SPJ_BOS_Server_Lengkap.zip').catch((e) =>
                    setErr(e.message)
                  )
                }
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-800 text-white hover:bg-emerald-700 border border-emerald-600 text-xs font-bold rounded-lg whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                Bundle Server Induk + Database (.ZIP)
              </button>
            </div>
          )}
        </div>

        {/* Panel Koneksi LAN Multi-Klien & QR Code HP */}
        {serverInfo && (
          <div className="bg-white text-slate-900 rounded-lg p-4 border border-emerald-800/30 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-8 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Wifi className="w-4 h-4 text-emerald-800" />
                <span className="text-xs font-bold text-slate-900">
                  Alamat Akses Klien (Komputer Lain &amp; HP dalam 1 Wi-Fi / LAN)
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  Host: {serverInfo.hostname} · Port {serverInfo.port}
                </span>
              </div>

              <div className="space-y-1.5">
                {(serverInfo.interfaces.length > 0
                  ? serverInfo.interfaces
                  : [{ name: 'Server Aktif', address: '-', url: serverInfo.primaryUrl }]
                ).map((ifc) => (
                  <div
                    key={ifc.url}
                    className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Monitor className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                      <span className="text-[11px] text-slate-500 font-medium">{ifc.name}:</span>
                      <span className="text-xs font-mono font-bold text-emerald-950 truncate">{ifc.url}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(ifc.url);
                        setCopiedUrl(ifc.url);
                        setTimeout(() => setCopiedUrl(''), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedUrl === ifc.url ? 'Tersalin!' : 'Salin Link'}
                    </button>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Pastikan Komputer Induk dan seluruh laptop/HP klien berada pada jaringan Wi-Fi/LAN yang sama. Beberapa pengguna dapat masuk bersamaan dengan peran berbeda (Admin, Bendahara, Kepala Madrasah, Sekretaris) menuju 1 database terpusat.
              </p>
            </div>

            <div className="md:col-span-4 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-lg p-3 text-center">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800 mb-2">
                <Smartphone className="w-3.5 h-3.5 text-emerald-800" />
                <span>Pindai QR dari Kamera HP</span>
              </div>
              {serverInfo.qrDataUrl ? (
                <img
                  src={serverInfo.qrDataUrl}
                  alt="QR Akses Browser Klien"
                  className="w-32 h-32 rounded border border-slate-200 bg-white p-1"
                />
              ) : (
                <div className="w-32 h-32 flex items-center justify-center text-[11px] text-slate-400 border border-dashed rounded">
                  QR tidak tersedia
                </div>
              )}
              <div className="text-[10px] font-mono text-slate-600 mt-1.5 break-all max-w-[180px]">
                {serverInfo.primaryUrl}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Manajemen Tahun Ajaran */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-800" />
              Manajemen Tahun Ajaran &amp; Arsip Multi-Tahun (Aktif: TA {currentActiveTahun})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Setiap Tahun Ajaran memisahkan data anggaran, transaksi, BKU, SK Pengangkatan, dan dokumen SPJ tanpa menimpa arsip tahun sebelumnya.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenWizard && (
              <button
                type="button"
                onClick={onOpenWizard}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
              >
                <Calendar className="w-3.5 h-3.5" /> Wizard Tahun Ajaran Baru &amp; SK Massal
              </button>
            )}
            <select
              value={copySourceTahun}
              onChange={(e) => setCopySourceTahun(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {localTahunList.map((t) => (
                <option key={t.id} value={t.tahun}>
                  Sumber: TA {t.tahun_ajaran} ({t.tahun})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busyTahun}
              onClick={handleCopyMasterToActive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-semibold rounded-lg hover:bg-emerald-100 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" /> Salin Guru &amp; Santri ke TA {currentActiveTahun}
            </button>
          </div>
        </div>

        <form onSubmit={handleAddTahun} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end bg-slate-50 p-3.5 rounded-lg border border-slate-200">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tahun Anggaran</label>
            <input
              type="number"
              min="2020"
              max="2100"
              required
              value={newTahun.tahun}
              onChange={(e) => {
                const yr = Number(e.target.value);
                setNewTahun({
                  ...newTahun,
                  tahun: yr,
                  tahun_ajaran: Number.isFinite(yr) && yr >= 2020 ? `${yr}/${yr + 1}` : newTahun.tahun_ajaran,
                });
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Label Tahun Ajaran</label>
            <input
              type="text"
              required
              value={newTahun.tahun_ajaran}
              onChange={(e) => setNewTahun({ ...newTahun, tahun_ajaran: e.target.value })}
              placeholder="2027/2028"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Salin Data Master Dari</label>
            <select
              value={newTahun.copy_from_tahun}
              onChange={(e) => setNewTahun({ ...newTahun, copy_from_tahun: Number(e.target.value) })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value={0}>Mulai Kosong (Tanpa Salin)</option>
              {localTahunList.map((t) => (
                <option key={t.id} value={t.tahun}>
                  TA {t.tahun_ajaran} ({t.tahun})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
            <input
              type="text"
              value={newTahun.keterangan}
              onChange={(e) => setNewTahun({ ...newTahun, keterangan: e.target.value })}
              placeholder="Opsional"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={busyTahun}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" /> Tambah Tahun Ajaran
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-t border-slate-200">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left p-2.5">Tahun</th>
                <th className="text-left p-2.5">Tahun Ajaran</th>
                <th className="text-left p-2.5">Keterangan</th>
                <th className="text-left p-2.5">Status</th>
                <th className="text-right p-2.5">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {localTahunList.map((t) => {
                const isCurrent = t.tahun === currentActiveTahun;
                return (
                  <tr key={t.id} className={isCurrent ? 'bg-emerald-50/50' : 'hover:bg-slate-50'}>
                    <td className="p-2.5 font-mono font-bold text-slate-900">
                      {t.tahun} {t.is_default ? '· Default Login' : ''}
                    </td>
                    <td className="p-2.5 font-semibold text-slate-800">{t.tahun_ajaran}</td>
                    <td className="p-2.5 text-slate-600">{t.keterangan || '-'}</td>
                    <td className="p-2.5 font-mono">{t.status}</td>
                    <td className="p-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {onSelectTahun && (
                          <button
                            type="button"
                            disabled={isCurrent}
                            onClick={() => onSelectTahun(t.tahun)}
                            className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                              isCurrent
                                ? 'bg-emerald-900 text-white border-emerald-900'
                                : 'bg-white border-emerald-700 text-emerald-900 hover:bg-emerald-50'
                            }`}
                          >
                            {isCurrent ? 'Sedang Aktif' : 'Buka Tahun Ini'}
                          </button>
                        )}
                        {!t.is_default && (
                          <button
                            type="button"
                            disabled={busyTahun}
                            onClick={() => handleUpdateTahun(t, { is_default: true })}
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-medium"
                          >
                            Jadikan Default
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyTahun}
                          onClick={() => handleUpdateTahun(t, { status: t.status === 'AKTIF' ? 'TUTUP' : 'AKTIF' })}
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px]"
                        >
                          {t.status === 'AKTIF' ? 'Tutup Arsip' : 'Aktifkan'}
                        </button>
                        {!t.is_default && (
                          <button
                            type="button"
                            disabled={busyTahun}
                            onClick={() => handleDeleteTahun(t)}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700 text-[11px]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Users Management (Super Admin Yayasan & Admin Lembaga) */}
      {canManageAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              {editUserId ? `Edit Pengguna (ID #${editUserId})` : 'Manajemen Pengguna & Hak Akses (RBAC Multi-Lembaga)'}
            </h2>
            {editUserId && (
              <button type="button" onClick={resetUserForm} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900">
                <X className="w-3.5 h-3.5" /> Batal Edit
              </button>
            )}
          </div>
          <form onSubmit={saveUser} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap</label>
              <input
                type="text"
                value={newUser.nama}
                onChange={(e) => setNewUser({ ...newUser, nama: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
              <input
                type="text"
                value={newUser.username}
                disabled={Boolean(editUserId)}
                onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {editUserId ? 'Sandi Baru (Opsional)' : 'Kata Sandi'}
              </label>
              <input
                type="password"
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                placeholder={editUserId ? 'Min. 8 karakter (opsional)' : 'Min. 8 karakter'}
                minLength={editUserId ? undefined : 8}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required={!editUserId}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Peran</label>
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {isYayasan && <option value="SUPER_ADMIN_YAYASAN">SUPER_ADMIN_YAYASAN</option>}
                <option value="ADMIN">ADMIN</option>
                <option value="BENDAHARA">BENDAHARA</option>
                <option value="KEPALA_MADRASAH">KEPALA_MADRASAH</option>
                <option value="SEKRETARIS">SEKRETARIS</option>
              </select>
            </div>
            {isYayasan ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Lembaga</label>
                <select
                  value={newUser.role === 'SUPER_ADMIN_YAYASAN' ? '' : String(newUser.jenjang_id || '')}
                  disabled={newUser.role === 'SUPER_ADMIN_YAYASAN'}
                  onChange={(e) => setNewUser({ ...newUser, jenjang_id: e.target.value ? Number(e.target.value) : '' })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  {newUser.role === 'SUPER_ADMIN_YAYASAN' ? (
                    <option value="">Seluruh Lembaga (Yayasan)</option>
                  ) : (
                    jenjangList.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.nama_singkat} ({j.kode})
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={newUser.status}
                  onChange={(e) => setNewUser({ ...newUser, status: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="AKTIF">AKTIF</option>
                  <option value="NONAKTIF">NONAKTIF</option>
                </select>
              </div>
            )}
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-900 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800"
            >
              {editUserId ? <Save className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
              {editUserId ? 'Update Pengguna' : 'Tambah Pengguna'}
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-t border-slate-200 mt-3">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left p-2.5">Nama</th>
                  <th className="text-left p-2.5">Username</th>
                  <th className="text-left p-2.5">Peran</th>
                  <th className="text-left p-2.5">Lembaga</th>
                  <th className="text-left p-2.5">Status</th>
                  <th className="text-right p-2.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="p-2.5 font-medium text-slate-900">{u.nama}</td>
                    <td className="p-2.5 font-mono">{u.username}</td>
                    <td className="p-2.5 font-mono text-emerald-900 font-semibold">{u.role}</td>
                    <td className="p-2.5 text-slate-600">
                      {u.role === 'SUPER_ADMIN_YAYASAN'
                        ? 'Semua Lembaga (Yayasan)'
                        : u.jenjang_nama || u.jenjang_kode || `Lembaga #${u.jenjang_id || 1}`}
                    </td>
                    <td className="p-2.5">
                      <div>{u.status}</div>
                      {Boolean(u.must_change_password) && (
                        <div className="text-[10px] font-semibold text-amber-700 mt-0.5">Wajib ganti sandi</div>
                      )}
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditUser(u)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded hover:bg-slate-100 text-slate-700"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteUser(u.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 border border-red-200 bg-red-50 rounded hover:bg-red-100 text-red-700"
                        >
                          <Trash2 className="w-3 h-3" /> Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Document Numbering */}
      {canManageAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Pengaturan Penomoran Dokumen Otomatis</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {nomor.map((n) =>
              editNomor?.id === n.id && isYayasan ? (
                <div key={n.id} className="border border-emerald-300 bg-emerald-50/40 rounded-lg p-3 space-y-2 text-xs">
                  <div className="font-bold text-emerald-950">{n.jenis_dokumen}</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold">Prefix</label>
                      <input
                        type="text"
                        value={editNomor.prefix}
                        onChange={(e) => setEditNomor({ ...editNomor, prefix: e.target.value })}
                        className="w-full px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold">Format</label>
                      <input
                        type="text"
                        value={editNomor.format_nomor}
                        onChange={(e) => setEditNomor({ ...editNomor, format_nomor: e.target.value })}
                        className="w-full px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold">Urut Terakhir</label>
                      <input
                        type="number"
                        value={editNomor.nomor_terakhir}
                        onChange={(e) => setEditNomor({ ...editNomor, nomor_terakhir: Number(e.target.value) })}
                        className="w-full px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setEditNomor(null)} className="px-2.5 py-1 border border-slate-300 bg-white rounded">
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={() => updateNumberFormat(editNomor)}
                      className="px-2.5 py-1 bg-emerald-900 text-white rounded font-semibold"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              ) : (
                <div key={n.id} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-900">{n.jenis_dokumen}</div>
                    <div className="font-mono text-slate-500">
                      Format: {n.format_nomor} · Prefix: {n.prefix} · Urut: {n.nomor_terakhir}
                    </div>
                  </div>
                  {isYayasan && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditNomor({ ...n })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 text-[11px]"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => updateNumberFormat({ ...n, nomor_terakhir: 0 })}
                        className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 text-[11px]"
                      >
                        Reset Urut
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Audit Log */}
      {canManageAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
            Riwayat Perubahan / Audit Log Sistem
          </div>
          <div className="max-h-72 overflow-y-auto overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2">Waktu</th>
                  <th className="text-left px-4 py-2">Pengguna</th>
                  <th className="text-left px-4 py-2">Aktivitas</th>
                  <th className="text-left px-4 py-2">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {audit.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2 font-mono text-slate-500 whitespace-nowrap">{a.waktu}</td>
                    <td className="px-4 py-2 font-medium">{a.nama_pengguna || 'Sistem'}</td>
                    <td className="px-4 py-2 font-mono text-emerald-900">{a.aktivitas}</td>
                    <td className="px-4 py-2 text-slate-700">{a.keterangan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
