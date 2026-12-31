import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  GraduationCap,
  Repeat,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Copy,
  Search,
  Pencil,
  RotateCcw,
  History,
  Download,
  X,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import { formatTanggalID } from '../lib/format';
import { formatRombelLabel } from '../lib/unitTerms';
import type {
  AksiAkademik,
  AuthUser,
  JenjangInfo,
  RombelAkademikRow,
  SemesterKode,
  SiswaLogMutasiRow,
  SiswaRiwayatRombelRow,
  TahunAjaranRow,
} from '../types';
import { AksiLogBadge, SiswaRiwayatModal, StatusRiwayatBadge, canWriteAkademik } from './AkademikViews';

interface RowDecision {
  aksi: AksiAkademik;
  target_kelas_id: string;
  no_ijazah: string;
  no_skl: string;
  tujuan_pindah: string;
  catatan: string;
  lanjut_mutakharrijin?: boolean;
  ponpes_kamar_id?: string;
}

const AKSI_META: Record<AksiAkademik, { label: string; short: string; cls: string }> = {
  NAIK_KELAS: { label: 'Naik Kelas (TA Baru)', short: 'Naik Kelas', cls: 'text-indigo-800 bg-indigo-50 border-indigo-300' },
  TINGGAL_KELAS: { label: 'Tinggal Kelas (TA Baru)', short: 'Tinggal Kelas', cls: 'text-amber-800 bg-amber-50 border-amber-300' },
  LANJUT_SEMESTER: { label: 'Lanjut Semester (TA Sama)', short: 'Lanjut Smt', cls: 'text-teal-800 bg-teal-50 border-teal-300' },
  LULUS: { label: 'Lulus / Alumni', short: 'Lulus', cls: 'text-sky-800 bg-sky-50 border-sky-300' },
  PINDAH: { label: 'Pindah / Mutasi Keluar', short: 'Pindah', cls: 'text-orange-800 bg-orange-50 border-orange-300' },
  KELUAR: { label: 'Keluar / Nonaktif', short: 'Keluar', cls: 'text-rose-800 bg-rose-50 border-rose-300' },
};

function recommendTargetRombel(
  srcRow: SiswaRiwayatRombelRow,
  aksi: AksiAkademik,
  targetRombels: RombelAkademikRow[],
  sameYearRombels: RombelAkademikRow[]
): string {
  if (aksi === 'LANJUT_SEMESTER') {
    const same = sameYearRombels.find((k) => k.id === srcRow.kelas_id);
    return same ? String(same.id) : '';
  }
  if (aksi === 'LULUS' || aksi === 'PINDAH' || aksi === 'KELUAR') return '';

  const curOrder = Number(srcRow.tingkat_urutan || 1);
  const srcName = String(srcRow.nama_kelas || srcRow.nama_kelas_snapshot || '').trim();
  // Extract parallel suffix like "A", "B", "1", "TKJ 1" for smarter class matching
  const suffixMatch = srcName.match(/[- ]([A-Za-z0-9]+)$/);
  const suffix = suffixMatch ? suffixMatch[1].toUpperCase() : '';

  const desiredOrder = aksi === 'NAIK_KELAS' ? curOrder + 1 : curOrder;
  const candidates = targetRombels.filter((k) => Number(k.tingkat_urutan || 0) === desiredOrder);
  if (candidates.length === 0) return '';
  if (suffix) {
    const exactSuffix = candidates.find((k) => k.nama_kelas.toUpperCase().endsWith(suffix));
    if (exactSuffix) return String(exactSuffix.id);
  }
  if (aksi === 'TINGGAL_KELAS') {
    const sameName = candidates.find((k) => k.nama_kelas.toLowerCase() === srcName.toLowerCase());
    if (sameName) return String(sameName.id);
  }
  return String(candidates[0].id);
}

// ==================== 4. WIZARD KENAIKAN, TINGGAL KELAS, LULUS & MUTASI ====================
export function AkademikKenaikanView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  tahunList,
  onTahunUpdated,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  tahunList: TahunAjaranRow[];
  onTahunUpdated: () => Promise<void>;
  onChanged: () => void;
}) {
  const [keTahun, setKeTahun] = useState<number>(activeTahun + 1);
  const [keSemester, setKeSemester] = useState<SemesterKode>('GANJIL');
  const [filterKelasId, setFilterKelasId] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('AKTIF');
  const [search, setSearch] = useState('');
  const [tanggalKeputusan, setTanggalKeputusan] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [noSkDefault, setNoSkDefault] = useState('');

  const [rows, setRows] = useState<SiswaRiwayatRombelRow[]>([]);
  const [sameYearRombels, setSameYearRombels] = useState<RombelAkademikRow[]>([]);
  const [targetRombels, setTargetRombels] = useState<RombelAkademikRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [resultSummary, setResultSummary] = useState<any>(null);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [decisions, setDecisions] = useState<Record<number, RowDecision>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [historySiswaId, setHistorySiswaId] = useState<number | null>(null);
  const [ponpesKamarOptions, setPonpesKamarOptions] = useState<Array<{ id: number; label: string }>>([]);

  const editable = canWriteAkademik(user);
  const isPonpes = activeJenjang.kode === 'PONPES';

  useEffect(() => {
    let alive = true;
    apiFetch<{ kamarList: Array<{ id: number; label: string }> }>(`/api/ponpes/kamar-options?tahun=${activeTahun}`)
      .then((res) => {
        if (alive) setPonpesKamarOptions(res.kamarList || []);
      })
      .catch(() => {
        if (alive) setPonpesKamarOptions([]);
      });
    return () => {
      alive = false;
    };
  }, [activeTahun]);

  const loadData = async (nextKeTahun = keTahun) => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      qs.set('keTahun', String(nextKeTahun));
      if (filterKelasId) qs.set('kelasId', filterKelasId);
      if (filterStatus) qs.set('status', filterStatus);
      const res = await apiFetch<{
        rows: SiswaRiwayatRombelRow[];
        targetRombels: RombelAkademikRow[];
        sameYearRombels: RombelAkademikRow[];
      }>(withJenjang(`/api/akademik/penempatan?${qs.toString()}`));
      setRows(res.rows || []);
      setTargetRombels(res.targetRombels || []);
      setSameYearRombels(res.sameYearRombels || []);

      // Seed smart default decisions
      const nextDec: Record<number, RowDecision> = {};
      for (const r of res.rows || []) {
        const defaultAksi: AksiAkademik =
          activeSemester === 'GANJIL'
            ? 'LANJUT_SEMESTER'
            : Number(r.tingkat_akhir) === 1
            ? 'LULUS'
            : 'NAIK_KELAS';
        nextDec[r.siswa_id] = {
          aksi: defaultAksi,
          target_kelas_id: recommendTargetRombel(r, defaultAksi, res.targetRombels || [], res.sameYearRombels || []),
          no_ijazah: r.no_ijazah || '',
          no_skl: r.no_skl || '',
          tujuan_pindah: r.tujuan_pindah || '',
          catatan: '',
          lanjut_mutakharrijin: false,
          ponpes_kamar_id: '',
        };
      }
      setDecisions(nextDec);
      setSelectedIds([]);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat daftar siswa.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setKeTahun(activeTahun + 1);
    loadData(activeTahun + 1);
  }, [activeJenjang.id, activeTahun, activeSemester]);

  useEffect(() => {
    loadData(keTahun);
  }, [filterKelasId, filterStatus, keTahun]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.nama, r.nis, r.nisn, r.nama_kelas, r.nama_kelas_snapshot, r.tingkat].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [rows, search]);

  const applyPresetToSelected = (aksi: AksiAkademik | 'AUTO_AKHIR_TAHUN') => {
    const targetPool = selectedIds.length > 0 ? selectedIds : visibleRows.map((r) => r.siswa_id);
    if (selectedIds.length === 0) setSelectedIds(targetPool);
    setDecisions((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        if (!targetPool.includes(r.siswa_id)) continue;
        const chosen: AksiAkademik =
          aksi === 'AUTO_AKHIR_TAHUN'
            ? Number(r.tingkat_akhir) === 1
              ? 'LULUS'
              : 'NAIK_KELAS'
            : aksi;
        next[r.siswa_id] = {
          ...(next[r.siswa_id] || { no_ijazah: '', no_skl: '', tujuan_pindah: '', catatan: '' }),
          aksi: chosen,
          target_kelas_id: recommendTargetRombel(r, chosen, targetRombels, sameYearRombels),
        };
      }
      return next;
    });
  };

  const applyTargetClassToSelected = (kelasIdStr: string) => {
    if (selectedIds.length === 0) return;
    setDecisions((prev) => {
      const next = { ...prev };
      for (const sid of selectedIds) {
        if (next[sid]) {
          next[sid] = { ...next[sid], target_kelas_id: kelasIdStr };
        }
      }
      return next;
    });
  };

  const handleQuickCloneRombels = async () => {
    setCloning(true);
    setError('');
    try {
      await apiFetch('/api/akademik/rombel/salin-tahun', {
        method: 'POST',
        body: JSON.stringify({ dari_tahun: activeTahun, ke_tahun: keTahun }),
      });
      await onTahunUpdated();
      await loadData(keTahun);
    } catch (e: any) {
      setError(e?.message || 'Gagal menyalin struktur rombel.');
    } finally {
      setCloning(false);
    }
  };

  const selectedBreakdown = useMemo(() => {
    const counts: Record<AksiAkademik, number> = {
      LANJUT_SEMESTER: 0,
      NAIK_KELAS: 0,
      TINGGAL_KELAS: 0,
      LULUS: 0,
      PINDAH: 0,
      KELUAR: 0,
    };
    for (const sid of selectedIds) {
      const d = decisions[sid];
      if (d?.aksi) counts[d.aksi]++;
    }
    return counts;
  }, [selectedIds, decisions]);

  const handleExecuteBulk = async () => {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError('');
    setResultSummary(null);
    try {
      const items = selectedIds.map((sid) => {
        const d = decisions[sid];
        return {
          siswa_id: sid,
          aksi: d.aksi,
          target_kelas_id: d.target_kelas_id ? Number(d.target_kelas_id) : null,
          no_ijazah: d.no_ijazah || '',
          no_skl: d.no_skl || '',
          tujuan_pindah: d.tujuan_pindah || '',
          catatan: d.catatan || '',
          lanjut_mutakharrijin: d.aksi === 'LULUS' ? Boolean(d.lanjut_mutakharrijin) : false,
          ponpes_kamar_id:
            d.aksi === 'LULUS' && d.lanjut_mutakharrijin && d.ponpes_kamar_id
              ? Number(d.ponpes_kamar_id)
              : null,
        };
      });
      const res = await apiFetch<{ summary: any }>('/api/akademik/proses-massal', {
        method: 'POST',
        body: JSON.stringify({
          dari_tahun: activeTahun,
          dari_semester: activeSemester,
          ke_tahun: keTahun,
          ke_semester: keSemester,
          tanggal_keputusan: tanggalKeputusan,
          no_sk_keputusan: noSkDefault,
          items,
        }),
      });
      setResultSummary(res.summary);
      setConfirmOpen(false);
      await onTahunUpdated();
      await loadData(keTahun);
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Proses massal gagal.');
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const needsNextYearRombels =
    targetRombels.length === 0 &&
    (selectedBreakdown.NAIK_KELAS > 0 || selectedBreakdown.TINGGAL_KELAS > 0 || activeSemester === 'GENAP');

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bs-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            Wizard Kenaikan Kelas, Tinggal Kelas, Kelulusan &amp; Mutasi
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Unit <strong>{activeJenjang.nama_singkat}</strong> · Sumber:{' '}
            <strong className="font-mono">TA {activeTahun}/{activeTahun + 1} ({activeSemester})</strong>. Arsip tahun sebelumnya tetap terjaga otomatis tanpa tertimpa.
          </p>
        </div>
        {!editable && (
          <span className="px-2.5 py-1 bg-slate-100 border border-slate-300 rounded text-xs font-semibold text-slate-600">
            Mode Baca Saja
          </span>
        )}
      </div>

      {resultSummary && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-md flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-900">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Berhasil memproses {resultSummary.total} siswa secara atomik!</div>
              <div className="mt-1 flex flex-wrap gap-3 font-mono">
                {resultSummary.lanjut_semester > 0 && <span>Lanjut Smt: <strong>{resultSummary.lanjut_semester}</strong></span>}
                {resultSummary.naik_kelas > 0 && <span>Naik Kelas: <strong>{resultSummary.naik_kelas}</strong></span>}
                {resultSummary.tinggal_kelas > 0 && <span>Tinggal Kelas: <strong>{resultSummary.tinggal_kelas}</strong></span>}
                {resultSummary.lulus > 0 && <span>Lulus/Alumni: <strong>{resultSummary.lulus}</strong></span>}
                {resultSummary.mutakharrijin > 0 && (
                  <span className="text-amber-800">
                    Santri Mutakharrijīn + Alfiyah WST: <strong>{resultSummary.mutakharrijin}</strong>
                  </span>
                )}
                {resultSummary.pindah > 0 && <span>Pindah: <strong>{resultSummary.pindah}</strong></span>}
                {resultSummary.keluar > 0 && <span>Keluar: <strong>{resultSummary.keluar}</strong></span>}
              </div>
            </div>
          </div>
          <button type="button" onClick={() => setResultSummary(null)} className="text-emerald-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* Step 1: Configuration Panel */}
      <div className="bs-card p-4 space-y-4">
        <div className="text-xs font-bold uppercase tracking-wider text-[#3B449B]">
          1. Parameter Sumber &amp; Tujuan
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Filter Rombel Asal</label>
            <select
              value={filterKelasId}
              onChange={(e) => setFilterKelasId(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            >
              <option value="">Semua Rombel ({sameYearRombels.length})</option>
              <option value="NONE">Belum Masuk Rombel</option>
              {sameYearRombels.map((k) => (
                <option key={k.id} value={k.id}>
                  {formatRombelLabel(k.tingkat, k.nama_kelas, activeJenjang.kode)}{' '}
                  {!isPonpes && Number(k.tingkat_akhir) === 1 ? '(Akhir)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Status Sumber</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            >
              <option value="AKTIF">Hanya Aktif</option>
              <option value="SEMUA">Semua Status</option>
              <option value="NAIK_KELAS">Sudah Naik Kelas</option>
              <option value="TINGGAL_KELAS">Sudah Tinggal Kelas</option>
              <option value="LULUS">Sudah Lulus</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">TA Tujuan (Naik/Tinggal)</label>
            <input
              type="number"
              min={2020}
              max={2099}
              value={keTahun}
              onChange={(e) => setKeTahun(Number(e.target.value))}
              list="ke-tahun-opts"
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
            />
            <datalist id="ke-tahun-opts">
              {tahunList.filter((t) => t.tahun !== activeTahun).map((t) => (
                <option key={t.id} value={t.tahun}>{t.tahun_ajaran}</option>
              ))}
              <option value={activeTahun + 1}>{`${activeTahun + 1}/${activeTahun + 2}`}</option>
            </datalist>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Semester Tujuan</label>
            <select
              value={keSemester}
              onChange={(e) => setKeSemester(e.target.value as SemesterKode)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            >
              <option value="GANJIL">Ganjil (I)</option>
              <option value="GENAP">Genap (II)</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Tanggal Keputusan</label>
            <input
              type="date"
              value={tanggalKeputusan}
              onChange={(e) => setTanggalKeputusan(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">No. SK (Opsional)</label>
            <input
              type="text"
              placeholder="No. SK Kenaikan / Lulus"
              value={noSkDefault}
              onChange={(e) => setNoSkDefault(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
            />
          </div>
        </div>

        {/* Warning if target year has no rombels */}
        {needsNextYearRombels && sameYearRombels.length > 0 && (
          <div className="p-3 bg-amber-50 border border-amber-300 rounded flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span>
              <strong>Info:</strong> Belum ada struktur rombel pada <strong>TA {keTahun}/{keTahun + 1}</strong>. Salin struktur rombel dulu agar dropdown kelas tujuan langsung terisi &amp; rekomendasi otomatis bekerja.
            </span>
            {editable && (
              <button
                type="button"
                disabled={cloning}
                onClick={handleQuickCloneRombels}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded font-semibold disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5" />
                {cloning ? 'Menyalin...' : `Salin ${sameYearRombels.length} Rombel ke TA ${keTahun}/${keTahun + 1}`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Step 2: Preset Bar & Student Table */}
      <div className="bs-card overflow-hidden">
        <div className="bs-card-header flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-slate-700 mr-1">2. Terapkan Massal:</span>
            {editable && (
              <>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('AUTO_AKHIR_TAHUN')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 rounded"
                >
                  <Sparkles className="w-3 h-3" /> Auto Naik / Lulus
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('LANJUT_SEMESTER')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 rounded"
                >
                  <ArrowRight className="w-3 h-3" /> Lanjut {activeSemester === 'GANJIL' ? 'Genap' : 'Ganjil'}
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('NAIK_KELAS')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white text-indigo-800 border border-slate-300 hover:bg-slate-50 rounded"
                >
                  <ArrowUpRight className="w-3 h-3" /> Naik Kelas
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('TINGGAL_KELAS')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white text-amber-800 border border-slate-300 hover:bg-slate-50 rounded"
                >
                  <Repeat className="w-3 h-3" /> Tinggal
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('LULUS')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white text-sky-800 border border-slate-300 hover:bg-slate-50 rounded"
                >
                  <GraduationCap className="w-3 h-3" /> Lulus
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetToSelected('PINDAH')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white text-orange-800 border border-slate-300 hover:bg-slate-50 rounded"
                >
                  <LogOut className="w-3 h-3" /> Pindah
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editable && selectedIds.length > 0 && targetRombels.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) applyTargetClassToSelected(e.target.value);
                  e.target.value = '';
                }}
                className="px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
              >
                <option value="">Set Rombel Tujuan ({selectedIds.length} terpilih)...</option>
                {targetRombels.map((k) => (
                  <option key={k.id} value={k.id}>
                    TA {k.tahun}: {formatRombelLabel(k.tingkat, k.nama_kelas, activeJenjang.kode)}
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Cari siswa..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 pr-3 py-1 text-xs border border-slate-300 rounded w-44"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="bs-table">
            <thead>
              <tr>
                {editable && (
                  <th className="w-9 text-center">
                    <input
                      type="checkbox"
                      checked={visibleRows.length > 0 && visibleRows.every((r) => selectedIds.includes(r.siswa_id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds(Array.from(new Set([...selectedIds, ...visibleRows.map((r) => r.siswa_id)])));
                        } else {
                          const visSet = new Set(visibleRows.map((r) => r.siswa_id));
                          setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
                        }
                      }}
                    />
                  </th>
                )}
                <th className="text-left">Siswa</th>
                <th className="text-left">Rombel Asal</th>
                <th className="text-left">Status Saat Ini</th>
                <th className="text-left w-48">Keputusan</th>
                <th className="text-left w-52">Rombel Tujuan / Info Kelulusan</th>
                <th className="text-left w-44">Catatan</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={editable ? 7 : 6} className="text-center text-xs text-slate-500 py-8">
                    Memuat data penempatan siswa...
                  </td>
                </tr>
              )}
              {!loading && visibleRows.length === 0 && (
                <tr>
                  <td colSpan={editable ? 7 : 6} className="text-center text-xs text-slate-500 py-10">
                    Tidak ada siswa yang sesuai dengan filter.
                  </td>
                </tr>
              )}
              {!loading &&
                visibleRows.map((r) => {
                  const checked = selectedIds.includes(r.siswa_id);
                  const d: RowDecision = decisions[r.siswa_id] || {
                    aksi: 'NAIK_KELAS',
                    target_kelas_id: '',
                    no_ijazah: '',
                    no_skl: '',
                    tujuan_pindah: '',
                    catatan: '',
                  };
                  const updateDec = (patch: Partial<RowDecision>) => {
                    setDecisions((prev) => ({
                      ...prev,
                      [r.siswa_id]: { ...d, ...patch },
                    }));
                    if (!checked) setSelectedIds((prev) => [...prev, r.siswa_id]);
                  };

                  const optionsPool = d.aksi === 'LANJUT_SEMESTER' ? sameYearRombels : targetRombels;
                  return (
                    <tr key={r.id} className={checked ? '!bg-indigo-50/50' : ''}>
                      {editable && (
                        <td className="text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, r.siswa_id] : prev.filter((id) => id !== r.siswa_id)
                              )
                            }
                          />
                        </td>
                      )}
                      <td>
                        <button
                          type="button"
                          onClick={() => setHistorySiswaId(r.siswa_id)}
                          className="font-semibold text-slate-900 hover:text-[#3B449B] hover:underline text-left"
                        >
                          {r.nama}
                        </button>
                        <div className="text-[11px] font-mono text-slate-500">
                          {r.jenis_kelamin} · NIS: {r.nis || '-'} {r.nisn ? `· NISN: ${r.nisn}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="text-xs font-semibold text-slate-800">
                          {r.nama_kelas || r.nama_kelas_snapshot
                            ? formatRombelLabel(
                                r.tingkat || r.tingkat_snapshot,
                                r.nama_kelas || r.nama_kelas_snapshot,
                                activeJenjang.kode
                              )
                            : isPonpes
                            ? 'Tanpa Kamar'
                            : 'Tanpa Rombel'}
                        </div>
                        {!isPonpes && Number(r.tingkat_akhir) === 1 && (
                          <div className="text-[10px] font-semibold text-sky-700">Tingkat Akhir</div>
                        )}
                      </td>
                      <td>
                        <StatusRiwayatBadge status={r.status_akhir} />
                      </td>
                      <td>
                        <select
                          disabled={!editable}
                          value={d.aksi}
                          onChange={(e) => {
                            const nextAksi = e.target.value as AksiAkademik;
                            updateDec({
                              aksi: nextAksi,
                              target_kelas_id: recommendTargetRombel(r, nextAksi, targetRombels, sameYearRombels),
                            });
                          }}
                          className={`w-full px-2 py-1 text-xs font-semibold border rounded ${AKSI_META[d.aksi].cls}`}
                        >
                          <option value="LANJUT_SEMESTER">Lanjut Semester ({activeSemester === 'GANJIL' ? 'Genap' : 'Ganjil'})</option>
                          <option value="NAIK_KELAS">Naik Kelas → TA {keTahun}</option>
                          <option value="TINGGAL_KELAS">Tinggal Kelas → TA {keTahun}</option>
                          <option value="LULUS">Lulus / Alumni</option>
                          <option value="PINDAH">Pindah / Mutasi Keluar</option>
                          <option value="KELUAR">Keluar / DO</option>
                        </select>
                      </td>
                      <td>
                        {d.aksi === 'NAIK_KELAS' || d.aksi === 'TINGGAL_KELAS' || d.aksi === 'LANJUT_SEMESTER' ? (
                          <select
                            disabled={!editable}
                            value={d.target_kelas_id}
                            onChange={(e) => updateDec({ target_kelas_id: e.target.value })}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                          >
                            <option value="">— Belum ditempatkan —</option>
                            {optionsPool.map((k) => (
                              <option key={k.id} value={k.id}>
                                {formatRombelLabel(k.tingkat, k.nama_kelas, activeJenjang.kode)}
                              </option>
                            ))}
                          </select>
                        ) : d.aksi === 'LULUS' ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              disabled={!editable}
                              placeholder="No. Ijazah / SKL (opsional)"
                              value={d.no_ijazah}
                              onChange={(e) => updateDec({ no_ijazah: e.target.value })}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                            />
                            <input
                              type="text"
                              disabled={!editable}
                              placeholder="Lanjut ke sekolah..."
                              value={d.tujuan_pindah}
                              onChange={(e) => updateDec({ tujuan_pindah: e.target.value })}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                            />
                            <label className="flex items-start gap-1.5 text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!editable}
                                checked={Boolean(d.lanjut_mutakharrijin)}
                                onChange={(e) => updateDec({ lanjut_mutakharrijin: e.target.checked })}
                                className="mt-0.5 shrink-0"
                              />
                              <span className="leading-tight font-medium">
                                Mengabdi → Santri Mutakharrijīn &amp; Alfiyah (WST)
                              </span>
                            </label>
                            {d.lanjut_mutakharrijin && (
                              <select
                                disabled={!editable}
                                value={d.ponpes_kamar_id || ''}
                                onChange={(e) => updateDec({ ponpes_kamar_id: e.target.value })}
                                className="w-full px-2 py-1 text-[11px] border border-amber-300 rounded bg-white"
                              >
                                <option value="">— Kamar Pondok (opsional) —</option>
                                {ponpesKamarOptions.map((km) => (
                                  <option key={km.id} value={km.id}>
                                    {km.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        ) : (
                          <input
                            type="text"
                            disabled={!editable}
                            placeholder={d.aksi === 'PINDAH' ? 'Sekolah tujuan pindah...' : 'Alasan keluar...'}
                            value={d.tujuan_pindah}
                            onChange={(e) => updateDec({ tujuan_pindah: e.target.value })}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                          />
                        )}
                      </td>
                      <td>
                        <input
                          type="text"
                          disabled={!editable}
                          placeholder="Catatan opsional"
                          value={d.catatan}
                          onChange={(e) => updateDec({ catatan: e.target.value })}
                          className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                        />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        {/* Sticky Footer Bar */}
        {editable && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-300 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700 flex flex-wrap items-center gap-3">
              <span>
                Terpilih: <strong className="font-mono text-slate-900">{selectedIds.length}</strong> dari{' '}
                <strong className="font-mono">{rows.length}</strong> siswa
              </span>
              {selectedIds.length > 0 && (
                <span className="text-[11px] text-slate-600 font-mono">
                  ({Object.entries(selectedBreakdown)
                    .filter(([, cnt]) => cnt > 0)
                    .map(([k, cnt]) => `${AKSI_META[k as AksiAkademik].short}: ${cnt}`)
                    .join(' · ')})
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-bold rounded disabled:opacity-40"
            >
              <CheckCircle2 className="w-4 h-4" />
              3. Tinjau &amp; Proses {selectedIds.length} Siswa
            </button>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Konfirmasi Proses Siklus Akademik</h3>
              <button type="button" onClick={() => setConfirmOpen(false)} className="text-indigo-100 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-700">
                Sistem akan memproses <strong>{selectedIds.length} siswa</strong> di unit{' '}
                <strong>{activeJenjang.nama_singkat}</strong> dari{' '}
                <strong className="font-mono">TA {activeTahun}/{activeTahun + 1} ({activeSemester})</strong> secara atomik:
              </p>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(selectedBreakdown)
                  .filter(([, cnt]) => cnt > 0)
                  .map(([aksi, cnt]) => (
                    <div
                      key={aksi}
                      className={`p-2.5 border rounded flex items-center justify-between ${AKSI_META[aksi as AksiAkademik].cls}`}
                    >
                      <span className="font-semibold">{AKSI_META[aksi as AksiAkademik].short}</span>
                      <span className="font-mono font-bold text-sm">{cnt}</span>
                    </div>
                  ))}
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 space-y-1">
                <div>• Tanggal keputusan: <strong className="font-mono">{formatTanggalID(tanggalKeputusan)}</strong></div>
                {noSkDefault && <div>• Nomor SK: <strong className="font-mono">{noSkDefault}</strong></div>}
                {(selectedBreakdown.NAIK_KELAS > 0 || selectedBreakdown.TINGGAL_KELAS > 0) && (
                  <div>
                    • Tujuan Naik / Tinggal: <strong className="font-mono">TA {keTahun}/{keTahun + 1} ({keSemester})</strong> (data TA {activeTahun} tetap utuh sebagai arsip).
                  </div>
                )}
                {selectedBreakdown.LULUS > 0 && (
                  <div>• Siswa lulus otomatis tercatat di <strong>Arsip Alumni</strong> dan terhubung ke Data Induk Orang Yayasan.</div>
                )}
                {selectedIds.some((sid) => decisions[sid]?.aksi === 'LULUS' && decisions[sid]?.lanjut_mutakharrijin) && (
                  <div className="text-amber-800 font-medium">
                    • {selectedIds.filter((sid) => decisions[sid]?.aksi === 'LULUS' && decisions[sid]?.lanjut_mutakharrijin).length} santri mengabdi akan otomatis didaftarkan sebagai <strong>Santri Mutakharrijīn</strong> (Ponpes) &amp; masuk <strong>Kelas Alfiyah (MDT Wustha)</strong>.
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleExecuteBulk}
                className="px-4 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white rounded text-xs font-bold disabled:opacity-50"
              >
                {submitting ? 'Memproses...' : 'Ya, Eksekusi Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SiswaRiwayatModal siswaId={historySiswaId} onClose={() => setHistorySiswaId(null)} />
    </div>
  );
}

// ==================== 5. ALUMNI, MUTASI & RIWAYAT VIEW ====================
export function AkademikAlumniMutasiView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onChanged,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<'alumni' | 'mutasi' | 'log'>('alumni');
  const [search, setSearch] = useState('');
  const [tahunLulus, setTahunLulus] = useState<string>('');
  const [tahunOptions, setTahunOptions] = useState<number[]>([]);
  const [alumniRows, setAlumniRows] = useState<SiswaRiwayatRombelRow[]>([]);
  const [keluarRows, setKeluarRows] = useState<SiswaRiwayatRombelRow[]>([]);
  const [logs, setLogs] = useState<SiswaLogMutasiRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [editAlumni, setEditAlumni] = useState<SiswaRiwayatRombelRow | null>(null);
  const [revertRow, setRevertRow] = useState<SiswaRiwayatRombelRow | null>(null);
  const [revertReason, setRevertReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [historySiswaId, setHistorySiswaId] = useState<number | null>(null);

  const editable = canWriteAkademik(user);

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const qsA = new URLSearchParams();
      if (tahunLulus) qsA.set('tahunLulus', tahunLulus);
      if (search.trim()) qsA.set('q', search.trim());
      const qsM = new URLSearchParams();
      if (search.trim()) qsM.set('q', search.trim());

      const [resA, resM] = await Promise.all([
        apiFetch<{ rows: SiswaRiwayatRombelRow[]; tahunOptions: number[] }>(
          withJenjang(`/api/akademik/alumni?${qsA.toString()}`)
        ),
        apiFetch<{ keluarRows: SiswaRiwayatRombelRow[]; logs: SiswaLogMutasiRow[] }>(
          withJenjang(`/api/akademik/mutasi?${qsM.toString()}`)
        ),
      ]);
      setAlumniRows(resA.rows || []);
      setTahunOptions(resA.tahunOptions || []);
      setKeluarRows(resM.keluarRows || []);
      setLogs(resM.logs || []);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data alumni dan mutasi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [activeJenjang.id, tahunLulus]);

  const handleSaveAlumni = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAlumni) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(`/api/akademik/alumni/${editAlumni.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          no_ijazah: editAlumni.no_ijazah,
          no_skl: editAlumni.no_skl,
          no_sk_keputusan: editAlumni.no_sk_keputusan,
          tanggal_keputusan: editAlumni.tanggal_keputusan,
          tujuan_pindah: editAlumni.tujuan_pindah,
          catatan: editAlumni.catatan,
        }),
      });
      setNotice(`Data kelulusan ${editAlumni.nama} berhasil diperbarui.`);
      setEditAlumni(null);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan data alumni.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = async () => {
    if (!revertRow) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch('/api/akademik/batalkan-status', {
        method: 'POST',
        body: JSON.stringify({
          riwayat_id: revertRow.id,
          alasan: revertReason.trim() || 'Diaktifkan kembali oleh operator',
        }),
      });
      setNotice(`Siswa ${revertRow.nama} berhasil diaktifkan kembali.`);
      setRevertRow(null);
      setRevertReason('');
      await loadAll();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal mengaktifkan kembali siswa.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bs-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            Alumni, Mutasi &amp; Log Riwayat — {activeJenjang.nama_singkat}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Penelusuran lulusan (termasuk deteksi lanjut jenjang internal Yayasan Bhakti), arsip mutasi keluar, dan jejak audit perubahan rombel.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            downloadAuthFile(
              withJenjang('/api/akademik/export-excel'),
              `Tata_Kelola_Siswa_${activeJenjang.kode}_${activeTahun}_${activeSemester}.xlsx`
            ).catch((e) => setError(e?.message || 'Gagal mengekspor Excel'))
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded"
        >
          <Download className="w-3.5 h-3.5" />
          Export Excel
        </button>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>
      )}

      {/* Tabs + Search */}
      <div className="bs-card overflow-hidden">
        <div className="px-4 pt-3 bg-slate-50 border-b border-slate-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            {[
              { key: 'alumni', label: `Alumni / Lulusan (${alumniRows.length})` },
              { key: 'mutasi', label: `Pindah & Keluar (${keluarRows.length})` },
              { key: 'log', label: `Log Audit Mutasi (${logs.length})` },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key as any)}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors ${
                  tab === t.key
                    ? 'border-[#3B449B] text-[#3B449B] bg-white rounded-t'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadAll();
            }}
            className="flex flex-wrap items-center gap-2 pb-2"
          >
            {tab === 'alumni' && (
              <select
                value={tahunLulus}
                onChange={(e) => setTahunLulus(e.target.value)}
                className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="">Semua Angkatan</option>
                {tahunOptions.map((y) => (
                  <option key={y} value={y}>
                    Lulusan {y}/{y + 1}
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Cari nama / NISN / no. ijazah..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 pr-3 py-1 text-xs border border-slate-300 rounded w-56"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1 bg-[#3B449B] text-white text-xs font-semibold rounded"
            >
              Cari
            </button>
          </form>
        </div>

        {/* Tab 1: Alumni */}
        {tab === 'alumni' && (
          <div className="overflow-x-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th className="text-left">Angkatan</th>
                  <th className="text-left">Nama &amp; NISN</th>
                  <th className="text-center w-10">L/P</th>
                  <th className="text-left">Rombel Akhir</th>
                  <th className="text-left">No. Ijazah / SKL</th>
                  <th className="text-left">Tgl Lulus</th>
                  <th className="text-left">Melanjutkan Ke</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={8} className="text-center text-xs text-slate-500 py-8">Memuat data alumni...</td>
                  </tr>
                )}
                {!loading && alumniRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center text-xs text-slate-500 py-10">
                      Belum ada data lulusan / alumni tercatat untuk unit ini.
                    </td>
                  </tr>
                )}
                {!loading &&
                  alumniRows.map((a) => (
                    <tr key={a.id}>
                      <td className="font-mono text-xs font-semibold">{a.tahun_ajaran || `${a.tahun}/${a.tahun + 1}`}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setHistorySiswaId(a.siswa_id)}
                          className="font-semibold text-[#3B449B] hover:underline text-left"
                        >
                          {a.nama}
                        </button>
                        <div className="text-[11px] font-mono text-slate-500">
                          NIS: {a.nis || '-'} · NISN: {a.nisn || '-'}
                        </div>
                      </td>
                      <td className="text-center font-mono text-xs">{a.jenis_kelamin}</td>
                      <td className="text-xs text-slate-700">{a.nama_kelas_snapshot || '-'}</td>
                      <td className="text-xs font-mono text-slate-700">
                        <div>Ijazah: {a.no_ijazah || '-'}</div>
                        {a.no_skl && <div className="text-[11px] text-slate-500">SKL: {a.no_skl}</div>}
                      </td>
                      <td className="font-mono text-xs">{formatTanggalID(a.tanggal_keputusan)}</td>
                      <td className="text-xs">
                        {a.tujuan_pindah && <div className="text-slate-800">{a.tujuan_pindah}</div>}
                        {a.lanjut_internal && a.lanjut_internal.length > 0 ? (
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {a.lanjut_internal.map((li, idx) => (
                              <span
                                key={idx}
                                className="inline-flex px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                              >
                                Internal: {li.nama_singkat} ({li.status_keanggotaan})
                              </span>
                            ))}
                          </div>
                        ) : !a.tujuan_pindah ? (
                          <span className="text-slate-400">—</span>
                        ) : null}
                      </td>
                      <td className="text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {editable && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditAlumni({ ...a })}
                                className="p-1 text-slate-600 hover:text-[#3B449B] border border-slate-300 rounded bg-white"
                                title="Edit No. Ijazah / Sekolah Lanjut"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRevertRow(a);
                                  setRevertReason('');
                                }}
                                className="p-1 text-amber-700 hover:bg-amber-50 border border-amber-200 rounded bg-white"
                                title="Batalkan Kelulusan / Aktifkan Kembali"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistorySiswaId(a.siswa_id)}
                            className="p-1 text-[#3B449B] hover:bg-indigo-50 border border-indigo-200 rounded bg-white"
                            title="Lihat Riwayat Lengkap"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: Pindah & Keluar */}
        {tab === 'mutasi' && (
          <div className="overflow-x-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th className="text-left">TA / Smt</th>
                  <th className="text-left">Siswa</th>
                  <th className="text-left">Rombel Terakhir</th>
                  <th className="text-left">Status</th>
                  <th className="text-left">Tgl Efektif</th>
                  <th className="text-left">No. Surat / SK</th>
                  <th className="text-left">Tujuan / Alasan</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {!loading && keluarRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center text-xs text-slate-500 py-10">
                      Tidak ada siswa pindah / keluar tercatat.
                    </td>
                  </tr>
                )}
                {keluarRows.map((k) => (
                  <tr key={k.id}>
                    <td className="font-mono text-xs">{k.tahun_ajaran || `${k.tahun}/${k.tahun + 1}`} ({k.semester})</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => setHistorySiswaId(k.siswa_id)}
                        className="font-semibold text-[#3B449B] hover:underline text-left"
                      >
                        {k.nama}
                      </button>
                      <div className="text-[11px] font-mono text-slate-500">NISN: {k.nisn || '-'}</div>
                    </td>
                    <td className="text-xs text-slate-700">{k.nama_kelas_snapshot || '-'}</td>
                    <td><StatusRiwayatBadge status={k.status_akhir} /></td>
                    <td className="font-mono text-xs">{formatTanggalID(k.tanggal_keputusan)}</td>
                    <td className="font-mono text-xs text-slate-600">{k.no_sk_keputusan || '-'}</td>
                    <td className="text-xs text-slate-600">
                      {[k.tujuan_pindah, k.catatan].filter(Boolean).join(' · ') || '-'}
                    </td>
                    <td className="text-center whitespace-nowrap">
                      {editable && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevertRow(k);
                            setRevertReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded"
                        >
                          <RotateCcw className="w-3 h-3" /> Aktifkan Kembali
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Audit Logs */}
        {tab === 'log' && (
          <div className="overflow-x-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th className="text-left">Tanggal</th>
                  <th className="text-left">Aksi</th>
                  <th className="text-left">Siswa</th>
                  <th className="text-left">Dari</th>
                  <th className="text-left">Ke</th>
                  <th className="text-left">No. Dokumen</th>
                  <th className="text-left">Keterangan</th>
                  <th className="text-left">Operator</th>
                </tr>
              </thead>
              <tbody>
                {!loading && logs.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center text-xs text-slate-500 py-10">
                      Belum ada riwayat perubahan akademik yang tercatat.
                    </td>
                  </tr>
                )}
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="font-mono text-xs whitespace-nowrap">{formatTanggalID(l.tanggal_efektif || l.created_at)}</td>
                    <td><AksiLogBadge aksi={l.aksi} /></td>
                    <td>
                      <button
                        type="button"
                        onClick={() => setHistorySiswaId(l.siswa_id)}
                        className="font-semibold text-[#3B449B] hover:underline text-left"
                      >
                        {l.siswa_nama || `Siswa #${l.siswa_id}`}
                      </button>
                    </td>
                    <td className="text-xs text-slate-600">
                      {l.dari_kelas_nama ? `${l.dari_kelas_nama} (${l.dari_tahun || ''} ${l.dari_semester || ''})` : '—'}
                    </td>
                    <td className="text-xs text-slate-800 font-medium">
                      {l.ke_kelas_nama ? `${l.ke_kelas_nama} (${l.ke_tahun || ''} ${l.ke_semester || ''})` : '—'}
                    </td>
                    <td className="font-mono text-xs text-slate-600">{l.nomor_dokumen || '—'}</td>
                    <td className="text-xs text-slate-600">{l.keterangan || '—'}</td>
                    <td className="text-xs text-slate-500">{l.actor_nama || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Alumni Modal */}
      {editAlumni && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAlumni}
            className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Lengkapi Data Kelulusan — {editAlumni.nama}</h3>
              <button type="button" onClick={() => setEditAlumni(null)} className="text-indigo-100 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor Ijazah</label>
                  <input
                    type="text"
                    value={editAlumni.no_ijazah || ''}
                    onChange={(e) => setEditAlumni({ ...editAlumni, no_ijazah: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor SKL</label>
                  <input
                    type="text"
                    value={editAlumni.no_skl || ''}
                    onChange={(e) => setEditAlumni({ ...editAlumni, no_skl: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor SK Kelulusan</label>
                  <input
                    type="text"
                    value={editAlumni.no_sk_keputusan || ''}
                    onChange={(e) => setEditAlumni({ ...editAlumni, no_sk_keputusan: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Lulus</label>
                  <input
                    type="date"
                    value={editAlumni.tanggal_keputusan || ''}
                    onChange={(e) => setEditAlumni({ ...editAlumni, tanggal_keputusan: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Melanjutkan Pendidikan / Tujuan</label>
                <input
                  type="text"
                  placeholder="Contoh: MA Unggulan / SMK Bhakti / Pesantren..."
                  value={editAlumni.tujuan_pindah || ''}
                  onChange={(e) => setEditAlumni({ ...editAlumni, tujuan_pindah: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Catatan</label>
                <input
                  type="text"
                  value={editAlumni.catatan || ''}
                  onChange={(e) => setEditAlumni({ ...editAlumni, catatan: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditAlumni(null)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Data'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Revert Status Confirmation Modal */}
      {revertRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Aktifkan Kembali Siswa?</h3>
            <p className="text-slate-600">
              Status <strong>{revertRow.nama}</strong> pada TA {revertRow.tahun}/{revertRow.tahun + 1} ({revertRow.semester}) akan dikembalikan dari{' '}
              <strong>{revertRow.status_akhir}</strong> menjadi <strong>AKTIF</strong> dan dicatat dalam log audit.
            </p>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Alasan Pembatalan</label>
              <input
                type="text"
                placeholder="Contoh: Salah centang saat proses massal"
                value={revertReason}
                onChange={(e) => setRevertReason(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRevertRow(null)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleRevert}
                className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-semibold disabled:opacity-50"
              >
                {saving ? 'Memproses...' : 'Ya, Aktifkan Kembali'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SiswaRiwayatModal siswaId={historySiswaId} onClose={() => setHistorySiswaId(null)} />
    </div>
  );
}
