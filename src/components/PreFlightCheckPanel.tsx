import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, withJenjang } from '../lib/api';
import type { ReportTahap } from '../lib/reportStage';
import type { MenuKey, PreFlightCheckItem, PreFlightReport } from '../types';

interface Props {
  scope?: 'ALL' | 'SPJ' | 'AKADEMIK';
  tahap?: ReportTahap;
  compact?: boolean;
  refreshKey?: string | number;
  onNavigate?: (menu: MenuKey) => void;
  onFixed?: () => void;
}

export default function PreFlightCheckPanel({
  scope = 'ALL',
  tahap,
  compact = false,
  refreshKey,
  onNavigate,
  onFixed,
}: Props) {
  const [report, setReport] = useState<PreFlightReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(!compact);
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});
  const [showProfilEditor, setShowProfilEditor] = useState(false);
  const [showSiswaEditor, setShowSiswaEditor] = useState(false);

  const [profilDraft, setProfilDraft] = useState<Record<string, string>>({});
  const [siswaDraft, setSiswaDraft] = useState<Record<number, { nik: string; nisn: string }>>({});
  const [savingProfil, setSavingProfil] = useState(false);
  const [savingSiswa, setSavingSiswa] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = tahap ? `?tahap=${encodeURIComponent(tahap)}` : '';
      const data = await apiFetch<PreFlightReport>(withJenjang(`/api/preflight${qs}`));
      setReport(data);

      const pInit: Record<string, string> = {};
      for (const f of data.missingProfilFields || []) {
        pInit[f.key] = f.currentValue || '';
      }
      setProfilDraft(pInit);

      const sInit: Record<number, { nik: string; nisn: string }> = {};
      for (const s of data.siswaMissingIdentity || []) {
        sInit[s.id] = { nik: s.nik || '', nisn: s.nisn || '' };
      }
      setSiswaDraft(sInit);
    } catch {
      // keep existing state cleanly
    } finally {
      setLoading(false);
    }
  }, [tahap]);

  useEffect(() => {
    loadReport();
  }, [loadReport, refreshKey]);

  const visibleChecks = useMemo<PreFlightCheckItem[]>(() => {
    if (!report) return [];
    if (scope === 'ALL') return report.checks;
    return report.checks.filter((c) => c.scope === scope);
  }, [report, scope]);

  const stats = useMemo(() => {
    const total = visibleChecks.length;
    const pass = visibleChecks.filter((c) => c.status === 'PASS').length;
    const fail = visibleChecks.filter((c) => c.status === 'FAIL').length;
    const warn = visibleChecks.filter((c) => c.status === 'WARN').length;
    return { total, pass, fail, warn, ready: fail === 0 };
  }, [visibleChecks]);

  const canShowProfilFix =
    Boolean(report && report.missingProfilFields.length > 0) && (scope === 'ALL' || scope === 'SPJ');
  const canShowSiswaFix =
    Boolean(report && report.siswaMissingIdentity.length > 0) && (scope === 'ALL' || scope === 'AKADEMIK');

  const handleSaveProfilFix = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(profilDraft)) {
      const trimmed = String(v || '').trim();
      if (trimmed) payload[k] = trimmed;
    }
    if (Object.keys(payload).length === 0) {
      setFeedback({ type: 'err', text: 'Isi minimal satu kolom profil sebelum menyimpan.' });
      return;
    }

    setSavingProfil(true);
    setFeedback(null);
    try {
      await apiFetch(withJenjang('/api/preflight/quick-fix-profil'), {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setShowProfilEditor(false);
      setFeedback({ type: 'ok', text: 'Data profil pejabat & rekening berhasil dilengkapi.' });
      await loadReport();
      onFixed?.();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal menyimpan perbaikan profil.' });
    } finally {
      setSavingProfil(false);
    }
  };

  const handleSaveSiswaFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!report) return;
    const entries: Array<{ siswa_id: number; nik?: string; nisn?: string }> = [];
    for (const s of report.siswaMissingIdentity) {
      const draft = siswaDraft[s.id];
      if (!draft) continue;
      const nikTrim = draft.nik.trim();
      const nisnTrim = draft.nisn.trim();
      if (nikTrim !== (s.nik || '').trim() || nisnTrim !== (s.nisn || '').trim()) {
        entries.push({ siswa_id: s.id, nik: nikTrim, nisn: nisnTrim });
      }
    }
    if (entries.length === 0) {
      setFeedback({ type: 'err', text: 'Belum ada perubahan NIK atau NISN siswa.' });
      return;
    }

    setSavingSiswa(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ updatedCount: number }>(withJenjang('/api/preflight/quick-fix-siswa'), {
        method: 'PATCH',
        body: JSON.stringify({ entries }),
      });
      setShowSiswaEditor(false);
      setFeedback({ type: 'ok', text: `Berhasil melengkapi NIK/NISN untuk ${res.updatedCount} siswa.` });
      await loadReport();
      onFixed?.();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Gagal menyimpan NIK/NISN siswa.' });
    } finally {
      setSavingSiswa(false);
    }
  };

  if (loading && !report) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-500">
        Memeriksa kesiapan data sebelum cetak...
      </div>
    );
  }

  if (!report) return null;

  const headerTone =
    stats.fail > 0
      ? 'border-rose-300 bg-rose-50/70'
      : stats.warn > 0
        ? 'border-amber-300 bg-amber-50/70'
        : 'border-emerald-300 bg-emerald-50/70';

  const titleLabel =
    scope === 'SPJ'
      ? `Pre-Flight Check Sebelum Cetak SPJ (${report.tahapLabel})`
      : scope === 'AKADEMIK'
        ? `Pre-Flight Check Sebelum Cetak Rapor (Smt ${report.semester === 'GENAP' ? 'Genap' : 'Ganjil'})`
        : 'Pre-Flight Check Kesiapan Data Lembaga';

  return (
    <div className={`bg-white border rounded-lg overflow-hidden ${stats.fail > 0 ? 'border-rose-300' : stats.warn > 0 ? 'border-amber-300' : 'border-emerald-300'}`}>
      <div className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3 ${headerTone}`}>
        <div className="flex items-start gap-2.5 min-w-0">
          {stats.fail > 0 ? (
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
          ) : stats.warn > 0 ? (
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          ) : (
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">{titleLabel}</h2>
              <span className="text-xs font-bold tabular-nums px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-800">
                {stats.pass}/{stats.total} Lulus
              </span>
            </div>
            <p className="text-xs text-slate-700 mt-0.5">
              {stats.fail > 0
                ? `${stats.fail} poin wajib perlu dilengkapi sebelum mencetak dokumen resmi.`
                : stats.warn > 0
                  ? `${stats.warn} catatan perhatian ditemukan, namun dokumen tetap dapat dicetak.`
                  : 'Seluruh prasyarat identitas, kelengkapan bukti, dan validasi data siap cetak.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canShowProfilFix && (
            <button
              type="button"
              onClick={() => {
                setExpanded(true);
                setShowProfilEditor((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-white border border-rose-300 text-rose-800 hover:bg-rose-50 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Isi Pejabat &amp; Rekening di Tempat
            </button>
          )}
          {canShowSiswaFix && (
            <button
              type="button"
              onClick={() => {
                setExpanded(true);
                setShowSiswaEditor((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-white border border-rose-300 text-rose-800 hover:bg-rose-50 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Isi NIK / NISN Siswa di Tempat
            </button>
          )}
          <button
            type="button"
            onClick={loadReport}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            title="Periksa Ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Periksa Ulang
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" /> Ringkas
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" /> Rincian ({stats.total})
              </>
            )}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {expanded && (
        <div className="divide-y divide-slate-100">
          {visibleChecks.map((item) => {
            const hasDetails = Boolean(item.details && item.details.length > 0);
            const detailOpen = Boolean(openDetails[item.id]);
            return (
              <div key={item.id} className="px-4 py-2.5 flex flex-col gap-1.5 hover:bg-slate-50/70">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {item.status === 'PASS' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : item.status === 'FAIL' ? (
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                      <div className="text-[11px] text-slate-600">{item.summary}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {hasDetails && (
                      <button
                        type="button"
                        onClick={() => setOpenDetails((p) => ({ ...p, [item.id]: !p[item.id] }))}
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white cursor-pointer whitespace-nowrap"
                      >
                        {detailOpen ? 'Tutup Daftar' : `Lihat (${item.details!.length})`}
                      </button>
                    )}

                    {item.inlineFixType === 'PROFIL' && canShowProfilFix && (
                      <button
                        type="button"
                        onClick={() => setShowProfilEditor((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-50 border border-rose-300 text-rose-800 hover:bg-rose-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="w-3 h-3" /> Isi di Tempat
                      </button>
                    )}

                    {item.inlineFixType === 'SISWA_IDENTITAS' && canShowSiswaFix && (
                      <button
                        type="button"
                        onClick={() => setShowSiswaEditor((v) => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-50 border border-rose-300 text-rose-800 hover:bg-rose-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="w-3 h-3" /> Isi di Tempat
                      </button>
                    )}

                    {onNavigate && item.status !== 'PASS' && (
                      <button
                        type="button"
                        onClick={() => onNavigate(item.actionMenu as MenuKey)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {item.actionLabel}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {detailOpen && hasDetails && (
                  <div className="ml-6 pl-3 border-l-2 border-slate-200 space-y-0.5 text-[11px] text-slate-600 py-0.5">
                    {item.details!.map((d, idx) => (
                      <div key={idx}>• {d}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Quick-Fix Editor: Profil Madrasah */}
      {showProfilEditor && canShowProfilFix && (
        <form onSubmit={handleSaveProfilFix} className="border-t border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Lengkapi Pejabat &amp; Rekening {report.jenjangNama} di Tempat
              </h3>
              <p className="text-[11px] text-slate-600">
                Data langsung tersimpan ke Profil Lembaga dan otomatis muncul pada sampul, SPTJM, kwitansi, dan rapor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowProfilEditor(false)}
              className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {report.missingProfilFields.map((field) => (
              <div key={field.key}>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">{field.label}</label>
                <input
                  type="text"
                  value={profilDraft[field.key] ?? ''}
                  onChange={(e) => setProfilDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-[#3B449B]"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowProfilEditor(false)}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingProfil}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {savingProfil ? 'Menyimpan...' : 'Simpan Profil Cepat'}
            </button>
          </div>
        </form>
      )}

      {/* Inline Quick-Fix Editor: Siswa NIK & NISN */}
      {showSiswaEditor && canShowSiswaFix && (
        <form onSubmit={handleSaveSiswaFix} className="border-t border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Lengkapi NIK / NISN Siswa Aktif ({report.siswaMissingIdentity.length} siswa ditampilkan)
              </h3>
              <p className="text-[11px] text-slate-600">
                Isi langsung NIK (16 digit) atau NISN siswa sebelum mencetak rapor atau kartu pelajar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSiswaEditor(false)}
              className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded bg-white">
            <table className="w-full text-xs">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Nama Siswa</th>
                  <th className="text-left px-3 py-2 font-semibold">Kelas</th>
                  <th className="text-left px-3 py-2 font-semibold">NISN</th>
                  <th className="text-left px-3 py-2 font-semibold">NIK (16 Digit)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.siswaMissingIdentity.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-1.5 font-medium text-slate-900">{s.nama}</td>
                    <td className="px-3 py-1.5 text-slate-600">{s.nama_kelas}</td>
                    <td className="px-3 py-1.5">
                      <input
                        type="text"
                        value={siswaDraft[s.id]?.nisn ?? s.nisn ?? ''}
                        onChange={(e) =>
                          setSiswaDraft((prev) => ({
                            ...prev,
                            [s.id]: { nik: prev[s.id]?.nik ?? s.nik ?? '', nisn: e.target.value },
                          }))
                        }
                        placeholder="Nomor NISN"
                        className="w-36 px-2 py-1 rounded border border-slate-300 text-xs tabular-nums focus:outline-none focus:border-[#3B449B]"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        type="text"
                        value={siswaDraft[s.id]?.nik ?? s.nik ?? ''}
                        onChange={(e) =>
                          setSiswaDraft((prev) => ({
                            ...prev,
                            [s.id]: { nisn: prev[s.id]?.nisn ?? s.nisn ?? '', nik: e.target.value },
                          }))
                        }
                        placeholder="16 digit NIK"
                        className="w-44 px-2 py-1 rounded border border-slate-300 text-xs tabular-nums focus:outline-none focus:border-[#3B449B]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSiswaEditor(false)}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingSiswa}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {savingSiswa ? 'Menyimpan...' : 'Simpan Identitas Siswa'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
