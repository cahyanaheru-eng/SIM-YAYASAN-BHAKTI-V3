import React, { useState } from 'react';
import { Lock, AlertCircle, CheckCircle2, ShieldAlert, LogOut } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types';

interface Props {
  user: AuthUser;
  forced?: boolean;
  onSuccess: (updatedUser: AuthUser) => void;
  onLogout?: () => void;
}

export default function ChangePasswordModal({ user, forced = false, onSuccess, onLogout }: Props) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setOkMsg('');
    if (newPassword.length < 8) {
      setError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; token?: string; user?: AuthUser }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (res.token) setAuthToken(res.token);
      setOkMsg('Kata sandi berhasil diperbarui.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const updatedUser: AuthUser = res.user
        ? { ...res.user, token: res.token || user.token, must_change_password: false }
        : { ...user, token: res.token || user.token, must_change_password: false };
      setTimeout(() => onSuccess(updatedUser), 400);
    } catch (err: any) {
      setError(err?.message || 'Gagal mengganti kata sandi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
        <div className="bg-[#3B449B] text-white px-5 py-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 mt-0.5 shrink-0 text-amber-300" />
          <div>
            <h2 className="text-base font-bold leading-tight">
              {forced ? 'Wajib Ganti Kata Sandi' : 'Ubah Kata Sandi'}
            </h2>
            <p className="text-xs text-indigo-100 mt-1">
              {forced
                ? `Halo ${user.nama}, demi keamanan akun Anda wajib mengganti kata sandi sebelum mengakses aplikasi.`
                : `Perbarui kata sandi untuk akun ${user.username}.`}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          {error && (
            <div className="p-2.5 rounded bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {okMsg && (
            <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{okMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kata Sandi Saat Ini</label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                placeholder="Kata sandi lama"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kata Sandi Baru (min. 8 karakter)</label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                placeholder="Buat kata sandi baru yang kuat"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ulangi Kata Sandi Baru</label>
            <div className="relative">
              <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
                placeholder="Konfirmasi kata sandi baru"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between gap-2">
            {forced && onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded border border-slate-300 flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" /> Keluar
              </button>
            ) : <span />}
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded disabled:opacity-60"
            >
              {busy ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
