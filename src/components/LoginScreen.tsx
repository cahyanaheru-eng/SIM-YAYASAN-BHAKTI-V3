import React, { useState } from 'react';
import { Lock, User, ShieldCheck, AlertCircle, Calendar, Building2 } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, TahunAjaranRow } from '../types';

interface Props {
  onLogin: (user: AuthUser, tahun: number) => void;
}

const FALLBACK_TAHUN: TahunAjaranRow[] = [
  { id: 1, tahun: 2025, tahun_ajaran: '2025/2026', keterangan: 'Tahun Ajaran 2025/2026', status: 'AKTIF', is_default: 0 },
  { id: 2, tahun: 2026, tahun_ajaran: '2026/2027', keterangan: 'Tahun Ajaran 2026/2027', status: 'AKTIF', is_default: 1 },
  { id: 3, tahun: 2027, tahun_ajaran: '2027/2028', keterangan: 'Tahun Ajaran 2027/2028', status: 'AKTIF', is_default: 0 },
];

interface AccountPreset {
  label: string;
  username: string;
  pass: string;
  roleDesc: string;
}

const ACCOUNT_GROUPS: Array<{ kode: string; nama: string; accounts: AccountPreset[] }> = [
  {
    kode: 'YAYASAN',
    nama: 'Super Admin Yayasan',
    accounts: [
      { label: 'Super Admin Yayasan', username: 'yayasan', pass: 'yayasan2026', roleDesc: 'Konsolidasi 7 unit lembaga, data induk & profil' },
    ],
  },
  {
    kode: 'ULA',
    nama: 'MDT Ula',
    accounts: [
      { label: 'Admin Ula', username: 'admin', pass: 'admin2026', roleDesc: 'Admin Unit MDT Ula' },
      { label: 'Bendahara Ula', username: 'bendahara', pass: 'bendahara2026', roleDesc: 'Keuangan & SPJ MDT Ula' },
      { label: 'Kepala Ula', username: 'kepala', pass: 'kepala2026', roleDesc: 'Pemeriksaan & persetujuan MDT Ula' },
      { label: 'Sekretaris Ula', username: 'sekretaris', pass: 'sekretaris2026', roleDesc: 'Profil & arsip MDT Ula' },
    ],
  },
  {
    kode: 'WST',
    nama: 'MDT Wustha',
    accounts: [
      { label: 'Admin Wustha', username: 'admin_wst', pass: 'lembaga2026', roleDesc: 'Admin Unit MDT Wustha' },
      { label: 'Bendahara Wustha', username: 'bendahara_wst', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ MDT Wustha' },
      { label: 'Kepala Wustha', username: 'kepala_wst', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan MDT Wustha' },
    ],
  },
  {
    kode: 'PKBM',
    nama: 'PKBM',
    accounts: [
      { label: 'Admin PKBM', username: 'admin_pkbm', pass: 'lembaga2026', roleDesc: 'Admin Unit PKBM Miftahul Ulum' },
      { label: 'Bendahara PKBM', username: 'bendahara_pkbm', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ PKBM' },
      { label: 'Ketua PKBM', username: 'kepala_pkbm', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan PKBM' },
    ],
  },
  {
    kode: 'MTS',
    nama: 'MTs Miftahul Huda',
    accounts: [
      { label: 'Admin MTs', username: 'admin_mts', pass: 'lembaga2026', roleDesc: 'Admin Unit MTs Miftahul Huda' },
      { label: 'Bendahara MTs', username: 'bendahara_mts', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ MTs Miftahul Huda' },
      { label: 'Kepala MTs', username: 'kepala_mts', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan MTs Miftahul Huda' },
    ],
  },
  {
    kode: 'MA',
    nama: 'MA Unggulan',
    accounts: [
      { label: 'Admin MA', username: 'admin_ma', pass: 'lembaga2026', roleDesc: 'Admin Unit MA Unggulan' },
      { label: 'Bendahara MA', username: 'bendahara_ma', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ MA Unggulan' },
      { label: 'Kepala MA', username: 'kepala_ma', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan MA Unggulan' },
    ],
  },
  {
    kode: 'SMK',
    nama: 'SMK Bhakti',
    accounts: [
      { label: 'Admin SMK', username: 'admin_smk', pass: 'lembaga2026', roleDesc: 'Admin Unit SMK Bhakti' },
      { label: 'Bendahara SMK', username: 'bendahara_smk', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ SMK Bhakti' },
      { label: 'Kepala SMK', username: 'kepala_smk', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan SMK Bhakti' },
    ],
  },
  {
    kode: 'PONPES',
    nama: 'Pondok Pesantren',
    accounts: [
      { label: 'Admin Ponpes', username: 'admin_ponpes', pass: 'lembaga2026', roleDesc: 'Admin Unit Pondok Pesantren' },
      { label: 'Bendahara Ponpes', username: 'bendahara_ponpes', pass: 'lembaga2026', roleDesc: 'Keuangan & SPJ Pondok Pesantren' },
      { label: 'Pimpinan Ponpes', username: 'kepala_ponpes', pass: 'lembaga2026', roleDesc: 'Pemeriksaan & persetujuan Pondok Pesantren' },
    ],
  },
];

export default function LoginScreen({ onLogin }: Props) {
  const [username, setUsername] = useState('yayasan');
  const [password, setPassword] = useState('yayasan2026');
  const [selectedTahun, setSelectedTahun] = useState<number>(2026);
  const [selectedGroup, setSelectedGroup] = useState<string>('YAYASAN');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const activeTahunObj = FALLBACK_TAHUN.find((t) => t.tahun === selectedTahun);
  const activeGroup = ACCOUNT_GROUPS.find((g) => g.kode === selectedGroup) || ACCOUNT_GROUPS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token?: string; user?: AuthUser } & Partial<AuthUser>>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      const resolvedUser: AuthUser = res?.user
        ? { ...res.user, token: res.token || res.user.token }
        : (res as AuthUser);
      if (!resolvedUser?.role || !resolvedUser?.token) {
        throw new Error('Respons login dari server tidak valid.');
      }
      setAuthToken(resolvedUser.token);
      onLogin(resolvedUser, selectedTahun);
    } catch (err: any) {
      setError(err.message || 'Gagal masuk ke sistem.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f1f5f9] flex items-center justify-center p-6">
      <div className="w-full max-w-5xl bg-white border border-slate-300 rounded-md shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-12">
        <div className="md:col-span-5 bg-[#3B449B] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-md bg-white/15 border border-white/25 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight">
                  SIM YAYASAN BHAKTI · SPJ BOS &amp; ARKAS {selectedTahun}
                </div>
                <div className="text-xs text-indigo-100">
                  TA {activeTahunObj?.tahun_ajaran || `${selectedTahun}/${selectedTahun + 1}`}
                </div>
              </div>
            </div>
            <h1 className="text-2xl font-bold leading-snug tracking-tight mb-3 text-balance">
              SIM YAYASAN BHAKTI — Sistem Informasi Manajemen Terintegrasi
            </h1>
            <p className="text-sm text-indigo-100/90 leading-relaxed">
              Platform terpadu pengelolaan data induk yayasan, anggaran, pencairan dana, transaksi harian, buku kas umum, perpajakan, SK pengangkatan, dan paket SPJ lengkap bagi 7 unit lembaga dengan isolasi data per unit.
            </p>
          </div>

          <div className="pt-8 border-t border-white/20 text-xs text-indigo-100 space-y-2">
            <div className="font-semibold text-white flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" /> 7 Unit Lembaga Terintegrasi &amp; Terisolasi
            </div>
            <div>MDT Ula · MDT Wustha · PKBM · MTs Miftahul Huda · MA Unggulan · SMK Bhakti · Pondok Pesantren</div>
          </div>
        </div>

        <div className="md:col-span-7 p-8">
          <h2 className="text-xl font-bold text-slate-900 mb-1">Masuk SIM YAYASAN BHAKTI</h2>
          <p className="text-sm text-slate-500 mb-6">
            Pilih Tahun Anggaran dan masuk menggunakan akun Yayasan atau akun unit lembaga Anda.
          </p>

          {error && (
            <div className="mb-4 p-3 rounded bg-red-50 border border-red-300 text-red-700 text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Tahun Ajaran / Anggaran</label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <select
                  value={selectedTahun}
                  onChange={(e) => setSelectedTahun(Number(e.target.value))}
                  className="w-full pl-9 pr-3 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B] focus:border-[#3B449B]"
                >
                  {FALLBACK_TAHUN.map((t) => (
                    <option key={t.id} value={t.tahun}>
                      {t.tahun_ajaran} (TA {t.tahun}){t.is_default ? ' — Default' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Username</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B] focus:border-[#3B449B]"
                    placeholder="Masukkan username"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Kata Sandi</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B] focus:border-[#3B449B]"
                    placeholder="Masukkan kata sandi"
                    required
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#3B449B] hover:bg-[#2F3782] text-white text-sm font-semibold rounded transition-colors disabled:opacity-60"
            >
              {loading ? 'Memeriksa kredensial...' : `Masuk Tahun Anggaran ${activeTahunObj?.tahun_ajaran || selectedTahun}`}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Pilihan Cepat Akun Bawaan (Ubah kata sandi di menu Pengaturan):
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {ACCOUNT_GROUPS.map((grp) => (
                <button
                  key={grp.kode}
                  type="button"
                  onClick={() => {
                    setSelectedGroup(grp.kode);
                    const first = grp.accounts[0];
                    if (first) {
                      setUsername(first.username);
                      setPassword(first.pass);
                    }
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
                    selectedGroup === grp.kode
                      ? 'bg-[#3B449B] text-white border-[#3B449B]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {grp.nama}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {activeGroup.accounts.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword(acc.pass);
                  }}
                  className={`text-left p-2.5 rounded border text-xs transition-colors ${
                    username === acc.username
                      ? 'border-[#3B449B] bg-indigo-50 text-slate-900'
                      : 'border-slate-300 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-semibold">{acc.label}</div>
                  <div className="text-slate-500 mt-0.5 truncate">{acc.roleDesc}</div>
                  <div className="font-mono text-[11px] text-slate-500 mt-1">
                    {acc.username} / {acc.pass}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
