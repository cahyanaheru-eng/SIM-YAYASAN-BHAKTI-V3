import React, { useEffect, useState } from 'react';
import { Lock, User, ShieldCheck, AlertCircle, Calendar, Building2, Eye, EyeOff } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser, TahunAjaranRow } from '../types';

interface Props {
  onLogin: (user: AuthUser, tahun: number) => void;
}

const FALLBACK_TAHUN: TahunAjaranRow[] = [
  { id: 1, tahun: 2025, tahun_ajaran: '2025/2026', keterangan: 'Tahun Ajaran 2025/2026', status: 'TUTUP', is_default: 0 },
  { id: 2, tahun: 2026, tahun_ajaran: '2026/2027', keterangan: 'Tahun Ajaran 2026/2027', status: 'AKTIF', is_default: 1 },
  { id: 3, tahun: 2027, tahun_ajaran: '2027/2028', keterangan: 'Tahun Ajaran 2027/2028', status: 'AKTIF', is_default: 0 },
];

export default function LoginScreen({ onLogin }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tahunList, setTahunList] = useState<TahunAjaranRow[]>(FALLBACK_TAHUN);
  const [selectedTahun, setSelectedTahun] = useState<number>(2026);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ tahunList?: TahunAjaranRow[] }>('/api/auth/public-config')
      .then((cfg) => {
        if (Array.isArray(cfg?.tahunList) && cfg.tahunList.length > 0) {
          setTahunList(cfg.tahunList);
          const def = cfg.tahunList.find((t) => t.is_default === 1) || cfg.tahunList[0];
          if (def?.tahun) setSelectedTahun(def.tahun);
        }
      })
      .catch(() => {
        // keep safe fallback list
      });
  }, []);

  const activeTahunObj = tahunList.find((t) => t.tahun === selectedTahun);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token?: string; user?: AuthUser } & Partial<AuthUser>>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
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
    <div className="min-h-screen bg-[#f1f5f9] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-300 rounded-lg shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-12">
        <div className="md:col-span-5 bg-[#3B449B] text-white p-7 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-md bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight">
                  SIM YPS BHAKTI SURUHAN LOR
                </div>
                <div className="text-xs text-indigo-100">
                  Pelaporan BOS / LPJ &amp; Akademik · TA {activeTahunObj?.tahun_ajaran || `${selectedTahun}/${selectedTahun + 1}`}
                </div>
              </div>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold leading-snug tracking-tight mb-3 text-balance">
              Sistem Informasi Manajemen Yayasan Terintegrasi
            </h1>
            <p className="text-sm text-indigo-100/90 leading-relaxed">
              Platform terpadu pengelolaan data induk yayasan, perencanaan &amp; pelaporan anggaran BOS / LPJ BOS, pembukuan kas, perpajakan, arsip dokumen, serta administrasi akademik dengan isolasi hak akses per unit lembaga.
            </p>
          </div>

          <div className="pt-6 mt-6 border-t border-white/20 text-xs text-indigo-100 space-y-2">
            <div className="font-semibold text-white flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" /> Unit Lembaga Terisolasi
            </div>
            <div>MDT Ula · MDT Wustha · PKBM · MTs Miftahul Huda · MA Unggulan · SMK Bhakti · Pondok Pesantren</div>
          </div>
        </div>

        <div className="md:col-span-7 p-7 sm:p-8 flex flex-col justify-center">
          <h2 className="text-xl font-bold text-slate-900 mb-1">Masuk ke SIM YPS BHAKTI</h2>
          <p className="text-sm text-slate-500 mb-6">
            Pilih Tahun Anggaran dan masukkan kredensial resmi yang diberikan Super Admin Yayasan atau Admin Lembaga Anda.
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
                  {tahunList.map((t) => (
                    <option key={t.id} value={t.tahun}>
                      {t.tahun_ajaran} (TA {t.tahun}){t.status === 'TUTUP' ? ' — Terkunci' : ''}{t.is_default ? ' — Default' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">Username</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B] focus:border-[#3B449B]"
                  placeholder="Masukkan username akun Anda"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">Kata Sandi</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B] focus:border-[#3B449B]"
                  placeholder="Masukkan kata sandi"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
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

          <div className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
            <div className="font-semibold text-slate-700">Keamanan Akses</div>
            <div>Kata sandi tidak ditampilkan atau disimpan otomatis di peramban. Pengguna baru wajib mengganti kata sandi pada login pertama. Hubungi Super Admin Yayasan jika lupa kata sandi.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
