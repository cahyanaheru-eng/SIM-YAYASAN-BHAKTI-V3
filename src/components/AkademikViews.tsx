import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  GraduationCap,
  DoorOpen,
  CalendarRange,
  ArrowUpRight,
  Plus,
  Pencil,
  Trash2,
  Copy,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
  ArrowRightLeft,
  ListOrdered,
  History,
  UserPlus,
  Search,
  Building2,
  Check,
  Crown,
  CalendarDays,
} from 'lucide-react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
  type ChartOptions,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import { formatTanggalID } from '../lib/format';
import { formatRombelLabel } from '../lib/unitTerms';
import { JadwalMengajarView } from './JadwalMengajarView';
import type {
  AuthUser,
  JenjangInfo,
  MenuKey,
  RombelAkademikRow,
  SemesterAkademikRow,
  SemesterKode,
  SiswaLogMutasiRow,
  SiswaRiwayatRombelRow,
  TahunAjaranRow,
} from '../types';

const WRITE_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS']);

export function canWriteAkademik(user: AuthUser | null | undefined): boolean {
  return Boolean(user && WRITE_ROLES.has(user.role));
}

export function StatusRiwayatBadge({ status }: { status: string }) {
  const s = String(status || 'AKTIF').toUpperCase();
  const map: Record<string, { label: string; cls: string }> = {
    AKTIF: { label: 'Aktif', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    NAIK_KELAS: { label: 'Naik Kelas', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
    TINGGAL_KELAS: { label: 'Tinggal Kelas', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    LULUS: { label: 'Lulus / Alumni', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
    PINDAH: { label: 'Pindah', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
    KELUAR: { label: 'Keluar / DO', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
    NONAKTIF: { label: 'Nonaktif', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
  };
  const item = map[s] || { label: s, cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold border rounded ${item.cls}`}>
      {item.label}
    </span>
  );
}

export function AksiLogBadge({ aksi }: { aksi: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    DAFTAR_BARU: { label: 'Daftar Baru', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    PENEMPATAN_ROMBEL: { label: 'Masuk Rombel', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
    PINDAH_ROMBEL: { label: 'Pindah Rombel', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
    LANJUT_SEMESTER: { label: 'Lanjut Semester', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
    NAIK_KELAS: { label: 'Naik Kelas', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
    TINGGAL_KELAS: { label: 'Tinggal Kelas', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    LULUS: { label: 'Lulus', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
    PINDAH_KELUAR: { label: 'Pindah Keluar', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
    KELUAR_DO: { label: 'Keluar / DO', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
    AKTIFKAN_KEMBALI: { label: 'Aktif Kembali', cls: 'bg-emerald-50 text-emerald-800 border-emerald-300' },
  };
  const info = map[aksi] || { label: aksi, cls: 'bg-slate-100 text-slate-700 border-slate-300' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold border rounded uppercase tracking-wide ${info.cls}`}>
      {info.label}
    </span>
  );
}

// ==================== SHARED MODAL: DETAIL RIWAYAT SISWA ====================
export function SiswaRiwayatModal({
  siswaId,
  onClose,
}: {
  siswaId: number | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<{
    siswa: any;
    riwayat: SiswaRiwayatRombelRow[];
    logs: SiswaLogMutasiRow[];
  } | null>(null);

  useEffect(() => {
    if (!siswaId) return;
    let active = true;
    setLoading(true);
    setError('');
    apiFetch(`/api/akademik/siswa/${siswaId}/riwayat`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((e: any) => {
        if (active) setError(e?.message || 'Gagal memuat riwayat siswa.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [siswaId]);

  if (!siswaId) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <History className="w-4 h-4 shrink-0" />
              Riwayat Perjalanan Akademik Siswa
            </h3>
            {data?.siswa && (
              <p className="text-xs text-indigo-100 truncate mt-0.5">
                {data.siswa.nama} · NIS: {data.siswa.nis || '-'} · NISN: {data.siswa.nisn || '-'} · ({data.siswa.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki'})
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-white/15 text-indigo-100 hover:text-white"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {loading && <div className="text-xs text-slate-500 py-8 text-center">Memuat riwayat akademik...</div>}
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>
          )}

          {!loading && data && (
            <>
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                  Arsip Penempatan Rombel ({data.riwayat.length} semester)
                </h4>
                {data.riwayat.length === 0 ? (
                  <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-300 rounded text-center">
                    Belum ada catatan riwayat rombel.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-300 rounded">
                    <table className="bs-table">
                      <thead>
                        <tr>
                          <th className="text-left">Unit</th>
                          <th className="text-left">Tahun Ajaran</th>
                          <th className="text-left">Semester</th>
                          <th className="text-left">Rombel / Kelas</th>
                          <th className="text-left">Asal Masuk</th>
                          <th className="text-left">Status Akhir</th>
                          <th className="text-left">Dokumen / Keterangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.riwayat.map((r) => (
                          <tr key={r.id}>
                            <td className="font-semibold text-slate-800">{r.jenjang_nama || r.jenjang_kode}</td>
                            <td className="font-mono text-xs">{r.tahun_ajaran || `${r.tahun}/${r.tahun + 1}`}</td>
                            <td>{r.semester === 'GENAP' ? 'Genap' : 'Ganjil'}</td>
                            <td>
                              <div className="font-semibold text-slate-900">
                                {r.nama_kelas_snapshot || r.tingkat_snapshot
                                  ? formatRombelLabel(r.tingkat_snapshot, r.nama_kelas_snapshot, r.jenjang_kode)
                                  : 'Tanpa Rombel'}
                              </div>
                              {r.wali_kelas_snapshot && (
                                <div className="text-[11px] text-slate-500">
                                  {r.jenjang_kode === 'PONPES' ? 'Musyrif' : 'Wali'}: {r.wali_kelas_snapshot}
                                </div>
                              )}
                            </td>
                            <td className="text-xs text-slate-600">{r.jenis_pendaftaran.replace(/_/g, ' ')}</td>
                            <td>
                              <StatusRiwayatBadge status={r.status_akhir} />
                            </td>
                            <td className="text-xs text-slate-600">
                              {[
                                r.no_ijazah ? `Ijazah: ${r.no_ijazah}` : '',
                                r.no_skl ? `SKL: ${r.no_skl}` : '',
                                r.no_sk_keputusan ? `SK: ${r.no_sk_keputusan}` : '',
                                r.tujuan_pindah ? `Tujuan: ${r.tujuan_pindah}` : '',
                                r.catatan || '',
                              ]
                                .filter(Boolean)
                                .join(' · ') || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                  Jejak Mutasi &amp; Keputusan ({data.logs.length})
                </h4>
                {data.logs.length === 0 ? (
                  <div className="text-xs text-slate-500 p-4 border border-dashed border-slate-300 rounded text-center">
                    Belum ada log mutasi yang tercatat.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {data.logs.map((l) => (
                      <div
                        key={l.id}
                        className="flex flex-wrap items-start justify-between gap-2 p-3 border border-slate-200 rounded bg-slate-50/70"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <AksiLogBadge aksi={l.aksi} />
                            <span className="text-xs font-semibold text-slate-800">{l.jenjang_nama}</span>
                            {l.dari_kelas_nama && l.ke_kelas_nama ? (
                              <span className="text-xs text-slate-600">
                                {l.dari_kelas_nama} ({l.dari_tahun} {l.dari_semester}) →{' '}
                                <strong className="text-slate-900">
                                  {l.ke_kelas_nama} ({l.ke_tahun} {l.ke_semester})
                                </strong>
                              </span>
                            ) : l.ke_kelas_nama ? (
                              <span className="text-xs text-slate-600">
                                → <strong className="text-slate-900">{l.ke_kelas_nama}</strong> ({l.ke_tahun} {l.ke_semester})
                              </span>
                            ) : l.dari_kelas_nama ? (
                              <span className="text-xs text-slate-600">
                                Dari {l.dari_kelas_nama} ({l.dari_tahun} {l.dari_semester})
                              </span>
                            ) : null}
                          </div>
                          {l.keterangan && <div className="text-xs text-slate-600">{l.keterangan}</div>}
                          {l.nomor_dokumen && (
                            <div className="text-[11px] font-mono text-slate-500">No. Dokumen: {l.nomor_dokumen}</div>
                          )}
                        </div>
                        <div className="text-right text-[11px] text-slate-500 shrink-0">
                          <div>{formatTanggalID(l.tanggal_efektif || l.created_at)}</div>
                          {l.actor_nama && <div>oleh {l.actor_nama}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded text-xs font-semibold"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== 1. RINGKASAN AKADEMIK VIEW ====================
export function AkademikRingkasanView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  onSelectSemester,
  onNavigate,
  onOpenLembaga,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onSelectSemester: (s: SemesterKode) => void;
  onNavigate: (menu: MenuKey) => void;
  onOpenLembaga?: (jenjangId: number, targetMenu?: MenuKey) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [yayasanSummary, setYayasanSummary] = useState<any>(null);
  const [historySiswaId, setHistorySiswaId] = useState<number | null>(null);

  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';
  const editable = canWriteAkademik(user);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const unitRes = await apiFetch(withJenjang('/api/akademik/ringkasan'));
      setSummary(unitRes);
      if (isYayasan) {
        const yRes = await apiFetch(withJenjang('/api/akademik/yayasan-ringkasan'));
        setYayasanSummary(yRes);
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat ringkasan akademik.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeJenjang.id, activeTahun, activeSemester]);

  const handleSyncBaseline = async () => {
    setSyncing(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ inserted: number; updated: number }>('/api/akademik/sinkron-riwayat', {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun, semester: activeSemester }),
      });
      setNotice(`Sinkronisasi selesai: ${res.inserted} penempatan baru ditambahkan, ${res.updated} tautan diperbarui.`);
      await loadData();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyinkronkan data siswa.');
    } finally {
      setSyncing(false);
    }
  };

  const chartData = useMemo(() => {
    const list: any[] = summary?.distribusiRombel || [];
    return {
      labels: list.map((r) => `${r.tingkat} ${r.nama_kelas}`.trim()),
      datasets: [
        {
          label: 'Putra (L)',
          data: list.map((r) => Number(r.putra_count || 0)),
          backgroundColor: '#3B449B',
          borderRadius: 3,
        },
        {
          label: 'Putri (P)',
          data: list.map((r) => Number(r.putri_count || 0)),
          backgroundColor: '#15803D',
          borderRadius: 3,
        },
      ],
    };
  }, [summary]);

  const chartOptions: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'top', align: 'end', labels: { boxWidth: 12, font: { size: 11 } } },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 } } },
      y: { stacked: true, beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: '#E2E8F0' } },
    },
  };

  const kpi = summary?.kpi;

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="bs-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            Tata Kelola Siswa &amp; Akademik — {activeJenjang.nama_singkat}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Tahun Ajaran <strong className="font-mono">{activeTahun}/{activeTahun + 1}</strong> ·{' '}
            Semester <strong>{activeSemester === 'GENAP' ? 'Genap (II)' : 'Ganjil (I)'}</strong>
            {summary?.semesterInfo?.tanggal_mulai && (
              <span>
                {' '}· Periode {formatTanggalID(summary.semesterInfo.tanggal_mulai)} s.d.{' '}
                {formatTanggalID(summary.semesterInfo.tanggal_selesai)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('santri')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded"
          >
            <Users className="w-3.5 h-3.5 text-[#3B449B]" />
            Biodata Siswa (Dapodik)
          </button>
          {editable && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncBaseline}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sinkronkan dari Dapodik
            </button>
          )}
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
          {editable && (
            <button
              type="button"
              onClick={() => onNavigate('akademik_kenaikan')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Proses Kenaikan / Lulus
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </span>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* Smart Callout when viewing GENAP while GANJIL has active students */}
      {kpi && kpi.ganjilSiapLanjutGenap > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-md flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900">
              <div className="font-bold">Semester Genap TA {activeTahun}/{activeTahun + 1} belum memiliki penempatan siswa.</div>
              <div className="mt-0.5">
                Terdapat <strong>{kpi.ganjilSiapLanjutGenap} siswa aktif</strong> di Semester Ganjil yang siap dilanjutkan ke Semester Genap melalui Wizard Siklus Akademik.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectSemester('GANJIL')}
              className="px-3 py-1.5 bg-white border border-amber-400 text-amber-900 hover:bg-amber-100 rounded text-xs font-semibold"
            >
              Lihat Ganjil
            </button>
            {editable && (
              <button
                type="button"
                onClick={() => {
                  onSelectSemester('GANJIL');
                  onNavigate('akademik_kenaikan');
                }}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded text-xs font-semibold"
              >
                Lanjutkan ke Genap
              </button>
            )}
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bs-card p-4 border-l-4 border-l-[#3B449B]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Siswa Aktif ({activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'})</span>
            <Users className="w-4 h-4 text-[#3B449B]" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono mt-1.5">
            {loading ? '—' : (kpi?.siswaAktif ?? 0)}
          </div>
          <div className="text-[11px] text-slate-600 mt-1 flex items-center gap-3">
            <span>Putra: <strong className="font-mono">{kpi?.aktifPutra ?? 0}</strong></span>
            <span>Putri: <strong className="font-mono">{kpi?.aktifPutri ?? 0}</strong></span>
            {(kpi?.tanpaRombel ?? 0) > 0 && (
              <span className="text-amber-700 font-semibold">{kpi.tanpaRombel} belum masuk rombel</span>
            )}
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-emerald-600">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Rombel Aktif &amp; Kuota</span>
            <DoorOpen className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono mt-1.5">
            {loading ? '—' : `${kpi?.jumlahRombel ?? 0} Rombel`}
          </div>
          <div className="text-[11px] text-slate-600 mt-1">
            Okupansi <strong className="font-mono">{kpi?.okupansiPersen ?? 0}%</strong> dari kapasitas{' '}
            <strong className="font-mono">{kpi?.totalKapasitas ?? 0}</strong> kursi
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-sky-600">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Lulusan / Arsip Alumni</span>
            <GraduationCap className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono mt-1.5">
            {loading ? '—' : (kpi?.totalAlumniSemuaTahun ?? 0)}
          </div>
          <div className="text-[11px] text-slate-600 mt-1">
            Semester ini lulus: <strong className="font-mono">{kpi?.lulusSemesterIni ?? 0}</strong> siswa
          </div>
        </div>

        <div className="bs-card p-4 border-l-4 border-l-amber-500">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Keputusan Akhir Semester</span>
            <CalendarRange className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono mt-1.5">
            {loading ? '—' : (kpi?.naikKelas ?? 0) + (kpi?.tinggalKelas ?? 0)}
          </div>
          <div className="text-[11px] text-slate-600 mt-1 flex flex-wrap gap-x-2.5">
            <span>Naik: <strong className="font-mono text-indigo-700">{kpi?.naikKelas ?? 0}</strong></span>
            <span>Tinggal: <strong className="font-mono text-amber-700">{kpi?.tinggalKelas ?? 0}</strong></span>
            <span>Mutasi: <strong className="font-mono text-orange-700">{(kpi?.pindah ?? 0) + (kpi?.keluar ?? 0)}</strong></span>
          </div>
        </div>
      </div>

      {/* Charts + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bs-card lg:col-span-2 flex flex-col">
          <div className="bs-card-header flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Distribusi Siswa Aktif per Rombel ({activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('akademik_rombel')}
              className="text-xs font-semibold text-[#3B449B] hover:underline"
            >
              Kelola Rombel →
            </button>
          </div>
          <div className="p-4 flex-1">
            {summary?.distribusiRombel?.length > 0 ? (
              <div className="h-64 w-full">
                <Bar data={chartData} options={chartOptions} />
              </div>
            ) : (
              <div className="h-56 flex flex-col items-center justify-center text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded p-4">
                <DoorOpen className="w-8 h-8 text-slate-300 mb-2" />
                <div>Belum ada rombel aktif di TA {activeTahun}/{activeTahun + 1}.</div>
                {editable && (
                  <button
                    type="button"
                    onClick={() => onNavigate('akademik_rombel')}
                    className="mt-3 px-3 py-1.5 bg-[#3B449B] text-white rounded text-xs font-semibold"
                  >
                    + Buat Rombel Pertama
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="bs-card flex flex-col">
          <div className="bs-card-header">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Tren Tahunan {activeJenjang.nama_singkat}
            </h2>
          </div>
          <div className="p-0 overflow-x-auto flex-1">
            <table className="bs-table">
              <thead>
                <tr>
                  <th className="text-left">TA</th>
                  <th className="text-right">Rombel</th>
                  <th className="text-right">Siswa</th>
                  <th className="text-right">Lulus</th>
                  <th className="text-right">Mutasi</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.trenTahun || []).map((t: any) => (
                  <tr key={t.tahun} className={t.tahun === activeTahun ? '!bg-indigo-50/70 font-semibold' : ''}>
                    <td className="font-mono text-xs">{t.tahun_ajaran || `${t.tahun}/${t.tahun + 1}`}</td>
                    <td className="text-right font-mono">{t.rombel}</td>
                    <td className="text-right font-mono text-slate-900">{t.siswa_belajar}</td>
                    <td className="text-right font-mono text-sky-700">{t.lulus}</td>
                    <td className="text-right font-mono text-orange-700">{t.mutasi_keluar}</td>
                  </tr>
                ))}
                {(!summary?.trenTahun || summary.trenTahun.length === 0) && (
                  <tr>
                    <td colSpan={5} className="text-center text-xs text-slate-500 py-6">
                      Belum ada data tahun ajaran.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="p-3 bg-slate-50 border-t border-slate-200 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('akademik_semester')}
              className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded text-xs font-semibold text-slate-700"
            >
              Atur Semester
            </button>
            <button
              type="button"
              onClick={() => onNavigate('akademik_alumni')}
              className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded text-xs font-semibold text-slate-700"
            >
              Alumni &amp; Mutasi
            </button>
          </div>
        </div>
      </div>

      {/* Konsolidasi 7 Unit for Super Admin Yayasan */}
      {isYayasan && yayasanSummary?.units?.length > 0 && (
        <div className="bs-card">
          <div className="bs-card-header flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-[#3B449B]" />
              Konsolidasi Kesiswaan 7 Unit Yayasan (TA {activeTahun}/{activeTahun + 1} · {activeSemester})
            </h2>
            {yayasanSummary.retensiLintasUnit?.length > 0 && (
              <span className="text-[11px] font-semibold text-emerald-700">
                Retensi Lintas Unit Terdeteksi: {yayasanSummary.retensiLintasUnit.reduce((a: number, b: any) => a + Number(b.jumlah_alumni_lanjut || 0), 0)} alumni lanjut internal
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th className="text-left">Unit / Lembaga</th>
                  <th className="text-right">Rombel</th>
                  <th className="text-right">Aktif (L)</th>
                  <th className="text-right">Aktif (P)</th>
                  <th className="text-right">Total Aktif</th>
                  <th className="text-right">Kapasitas</th>
                  <th className="text-right">Naik</th>
                  <th className="text-right">Tinggal</th>
                  <th className="text-right">Lulus</th>
                  <th className="text-right">Total Alumni</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {yayasanSummary.units.map((u: any) => (
                  <tr key={u.jenjang_id} className={u.jenjang_id === activeJenjang.id ? '!bg-indigo-50/70' : ''}>
                    <td>
                      <div className="font-semibold text-slate-900">{u.nama_singkat}</div>
                      <div className="text-[10px] font-mono text-slate-500">{u.kode}</div>
                    </td>
                    <td className="text-right font-mono">{u.rombel}</td>
                    <td className="text-right font-mono">{u.putra}</td>
                    <td className="text-right font-mono">{u.putri}</td>
                    <td className="text-right font-mono font-bold text-slate-900">{u.aktif}</td>
                    <td className="text-right font-mono text-slate-600">{u.kapasitas}</td>
                    <td className="text-right font-mono text-indigo-700">{u.naik}</td>
                    <td className="text-right font-mono text-amber-700">{u.tinggal}</td>
                    <td className="text-right font-mono text-sky-700">{u.lulus}</td>
                    <td className="text-right font-mono font-semibold text-sky-800">{u.alumniTotal}</td>
                    <td className="text-center">
                      {onOpenLembaga && u.jenjang_id !== activeJenjang.id ? (
                        <button
                          type="button"
                          onClick={() => onOpenLembaga(u.jenjang_id, 'akademik_rombel')}
                          className="px-2 py-1 text-[11px] font-semibold text-[#3B449B] hover:bg-indigo-50 border border-indigo-200 rounded"
                        >
                          Buka Unit
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Aktif</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {yayasanSummary.retensiLintasUnit?.length > 0 && (
            <div className="px-4 py-3 bg-emerald-50/60 border-t border-slate-200 flex flex-wrap gap-3 text-xs text-slate-700">
              <span className="font-bold text-emerald-900">Alur Alumni Lanjut Internal:</span>
              {yayasanSummary.retensiLintasUnit.map((r: any, idx: number) => (
                <span key={idx} className="px-2 py-0.5 bg-white border border-emerald-200 rounded font-medium">
                  {r.dari_unit} → {r.ke_unit}: <strong className="font-mono text-emerald-800">{r.jumlah_alumni_lanjut}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Recent Mutation Logs */}
      <div className="bs-card">
        <div className="bs-card-header flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Aktivitas Perubahan &amp; Mutasi Terbaru
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('akademik_alumni')}
            className="text-xs font-semibold text-[#3B449B] hover:underline"
          >
            Lihat Semua Log →
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="bs-table">
            <thead>
              <tr>
                <th className="text-left">Tanggal</th>
                <th className="text-left">Aksi</th>
                <th className="text-left">Siswa</th>
                <th className="text-left">Perpindahan</th>
                <th className="text-left">Keterangan</th>
                <th className="text-left">Operator</th>
              </tr>
            </thead>
            <tbody>
              {(summary?.recentLogs || []).map((l: SiswaLogMutasiRow) => (
                <tr key={l.id}>
                  <td className="font-mono text-xs whitespace-nowrap">{formatTanggalID(l.tanggal_efektif || l.created_at)}</td>
                  <td>
                    <AksiLogBadge aksi={l.aksi} />
                  </td>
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
                    {l.dari_kelas_nama && l.ke_kelas_nama
                      ? `${l.dari_kelas_nama} → ${l.ke_kelas_nama}`
                      : l.ke_kelas_nama || l.dari_kelas_nama || '-'}
                  </td>
                  <td className="text-xs text-slate-600">{l.keterangan || '-'}</td>
                  <td className="text-xs text-slate-500">{l.actor_nama || '-'}</td>
                </tr>
              ))}
              {(!summary?.recentLogs || summary.recentLogs.length === 0) && (
                <tr>
                  <td colSpan={6} className="text-center text-xs text-slate-500 py-6">
                    Belum ada log mutasi atau kenaikan kelas di unit ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <SiswaRiwayatModal siswaId={historySiswaId} onClose={() => setHistorySiswaId(null)} />
    </div>
  );
}

// ==================== 2. TAHUN AJARAN & SEMESTER VIEW ====================
export function AkademikSemesterView({
  user,
  activeTahun,
  activeSemester,
  onSelectTahun,
  onSelectSemester,
  onOpenWizard,
  onTahunUpdated,
}: {
  user: AuthUser;
  activeTahun: number;
  activeSemester: SemesterKode;
  onSelectTahun: (t: number) => void;
  onSelectSemester: (s: SemesterKode) => void;
  onOpenWizard?: () => void;
  onTahunUpdated: () => Promise<void>;
}) {
  const [rows, setRows] = useState<SemesterAkademikRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<SemesterAkademikRow | null>(null);
  const [newTahun, setNewTahun] = useState<string>(String(Math.max(2027, activeTahun + 1)));
  const [saving, setSaving] = useState(false);

  const editable = user.role === 'SUPER_ADMIN_YAYASAN' || user.role === 'ADMIN';

  const loadRows = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<SemesterAkademikRow[]>('/api/akademik/semester');
      setRows(data);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat kalender semester.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRows();
  }, []);

  const handleActivate = async (r: SemesterAkademikRow) => {
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/akademik/semester/aktifkan', {
        method: 'POST',
        body: JSON.stringify({ tahun: r.tahun, semester: r.semester }),
      });
      onSelectTahun(r.tahun);
      onSelectSemester(r.semester);
      setNotice(`Berhasil mengaktifkan ${r.nama_semester}.`);
      await loadRows();
    } catch (e: any) {
      setError(e?.message || 'Gagal mengaktifkan semester.');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch('/api/akademik/semester', {
        method: 'POST',
        body: JSON.stringify(editing),
      });
      setNotice(`Kalender ${editing.nama_semester} berhasil disimpan.`);
      setEditing(null);
      await loadRows();
      await onTahunUpdated();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan semester.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateYear = async (e: React.FormEvent) => {
    e.preventDefault();
    const y = Number(newTahun);
    if (!Number.isInteger(y) || y < 2020 || y > 2099) {
      setError('Masukkan tahun ajaran valid antara 2020 sampai 2099.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/akademik/semester', {
        method: 'POST',
        body: JSON.stringify({
          tahun: y,
          tahun_ajaran: `${y}/${y + 1}`,
          semester: 'GANJIL',
          tanggal_mulai: `${y}-07-14`,
          tanggal_selesai: `${y}-12-20`,
          tanggal_rapor: `${y}-12-19`,
          status: 'AKTIF',
          is_aktif: 1,
          keterangan: 'Semester 1 (Juli – Desember)',
        }),
      });
      setNotice(`Tahun Ajaran ${y}/${y + 1} (Semester Ganjil & Genap) siap digunakan.`);
      await onTahunUpdated();
      await loadRows();
      setNewTahun(String(y + 1));
    } catch (e: any) {
      setError(e?.message || 'Gagal membuat tahun ajaran baru.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bs-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900">Tahun Ajaran &amp; Kalender Semester</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Atur periode Semester Ganjil dan Genap, tanggal pembagian rapor, serta tambahkan tahun ajaran baru untuk proses kenaikan kelas.
          </p>
        </div>

        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            {onOpenWizard && (
              <button
                type="button"
                onClick={onOpenWizard}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                Wizard Tahun Ajaran Baru
              </button>
            )}
            <form onSubmit={handleCreateYear} className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">Tambah TA:</label>
              <input
                type="number"
                min={2020}
                max={2099}
                value={newTahun}
                onChange={(e) => setNewTahun(e.target.value)}
                className="w-24 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded"
                aria-label="Tahun Ajaran Baru"
              />
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Buat Ganjil &amp; Genap
              </button>
            </form>
          </div>
        )}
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

      <div className="bs-card overflow-x-auto">
        <table className="bs-table">
          <thead>
            <tr>
              <th className="text-left">Tahun Ajaran</th>
              <th className="text-left">Semester</th>
              <th className="text-left">Nama Periode</th>
              <th className="text-left">Mulai</th>
              <th className="text-left">Selesai</th>
              <th className="text-left">Tgl Rapor</th>
              <th className="text-left">Status</th>
              <th className="text-center">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={8} className="text-center text-xs text-slate-500 py-8">Memuat data semester...</td>
              </tr>
            )}
            {!loading &&
              rows.map((r) => {
                const isSelected = r.tahun === activeTahun && r.semester === activeSemester;
                return (
                  <tr key={r.id} className={isSelected ? '!bg-indigo-50/70' : ''}>
                    <td className="font-mono font-semibold text-slate-900">
                      {r.tahun_ajaran || `${r.tahun}/${r.tahun + 1}`}
                    </td>
                    <td>
                      <span
                        className={`inline-flex px-2 py-0.5 text-[11px] font-semibold border rounded ${
                          r.semester === 'GANJIL'
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            : 'bg-teal-50 text-teal-800 border-teal-200'
                        }`}
                      >
                        {r.semester === 'GANJIL' ? 'I — Ganjil' : 'II — Genap'}
                      </span>
                    </td>
                    <td>
                      <div className="font-semibold text-slate-900">{r.nama_semester}</div>
                      {r.keterangan && <div className="text-[11px] text-slate-500">{r.keterangan}</div>}
                    </td>
                    <td className="font-mono text-xs">{formatTanggalID(r.tanggal_mulai)}</td>
                    <td className="font-mono text-xs">{formatTanggalID(r.tanggal_selesai)}</td>
                    <td className="font-mono text-xs">{formatTanggalID(r.tanggal_rapor)}</td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex px-2 py-0.5 text-[10px] font-bold uppercase border rounded ${
                            r.status === 'AKTIF'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : r.status === 'SELESAI'
                              ? 'bg-slate-100 text-slate-700 border-slate-300'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {r.status}
                        </span>
                        {r.is_aktif === 1 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-[#3B449B] text-white rounded">
                            <Check className="w-2.5 h-2.5" /> Default
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectTahun(r.tahun);
                            onSelectSemester(r.semester);
                          }}
                          className={`px-2 py-1 text-[11px] font-semibold rounded border ${
                            isSelected
                              ? 'bg-[#3B449B] text-white border-[#3B449B]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {isSelected ? 'Sedang Dibuka' : 'Buka'}
                        </button>
                        {editable && r.is_aktif !== 1 && (
                          <button
                            type="button"
                            onClick={() => handleActivate(r)}
                            className="px-2 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 rounded"
                          >
                            Jadikan Default
                          </button>
                        )}
                        {editable && (
                          <button
                            type="button"
                            onClick={() => setEditing({ ...r })}
                            className="p-1 text-slate-600 hover:text-[#3B449B] border border-slate-300 rounded bg-white"
                            title="Ubah Kalender"
                          >
                            <Pencil className="w-3.5 h-3.5" />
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

      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                Ubah Kalender — TA {editing.tahun}/{editing.tahun + 1} ({editing.semester})
              </h3>
              <button type="button" onClick={() => setEditing(null)} className="text-indigo-100 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Periode Semester</label>
                <input
                  type="text"
                  required
                  value={editing.nama_semester}
                  onChange={(e) => setEditing({ ...editing, nama_semester: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Mulai</label>
                  <input
                    type="date"
                    value={editing.tanggal_mulai || ''}
                    onChange={(e) => setEditing({ ...editing, tanggal_mulai: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Selesai</label>
                  <input
                    type="date"
                    value={editing.tanggal_selesai || ''}
                    onChange={(e) => setEditing({ ...editing, tanggal_selesai: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tgl Bagi Rapor</label>
                  <input
                    type="date"
                    value={editing.tanggal_rapor || ''}
                    onChange={(e) => setEditing({ ...editing, tanggal_rapor: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value as any })}
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  >
                    <option value="DRAFT">DRAFT (Rencana)</option>
                    <option value="AKTIF">AKTIF (Berjalan)</option>
                    <option value="SELESAI">SELESAI (Ditutup)</option>
                  </select>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editing.is_aktif === 1}
                      onChange={(e) => setEditing({ ...editing, is_aktif: e.target.checked ? 1 : 0 })}
                    />
                    Jadikan semester default tahun ini
                  </label>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan</label>
                <input
                  type="text"
                  value={editing.keterangan || ''}
                  onChange={(e) => setEditing({ ...editing, keterangan: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ==================== 3. MANAJEMEN KELAS & ROMBEL VIEW ====================
export function AkademikRombelView({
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
  const [rombels, setRombels] = useState<RombelAkademikRow[]>([]);
  const [waliOptions, setWaliOptions] = useState<Array<{ id: number; nama: string; jabatan: string }>>([]);
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [jadwalRombelId, setJadwalRombelId] = useState<number | null>(null);

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    tingkat: '',
    nama_kelas: '',
    alias: '',
    jurusan: '',
    ruangan: '',
    kapasitas: 36,
    wali_kelas_id: '' as string,
    wali_kelas: '',
    ketua_kamar_siswa_id: '' as string,
    ketua_kamar_nama: '',
    kurikulum: 'Kurikulum Merdeka',
    tingkat_urutan: 1,
    tingkat_akhir: false,
    keterangan: '',
    aktif: true,
  });
  const [saving, setSaving] = useState(false);

  // Clone rombels modal
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneTargetYear, setCloneTargetYear] = useState<number>(activeTahun + 1);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<RombelAkademikRow | null>(null);

  // Member management modal
  const [memberRombel, setMemberRombel] = useState<RombelAkademikRow | null>(null);
  const [anggota, setAnggota] = useState<SiswaRiwayatRombelRow[]>([]);
  const [unassigned, setUnassigned] = useState<any[]>([]);
  const [memberLoading, setMemberLoading] = useState(false);
  const [selectedAddIds, setSelectedAddIds] = useState<number[]>([]);
  const [selectedMoveIds, setSelectedMoveIds] = useState<number[]>([]);
  const [moveTargetId, setMoveTargetId] = useState<string>('');
  const [absenDraft, setAbsenDraft] = useState<Record<number, number>>({});
  const [historySiswaId, setHistorySiswaId] = useState<number | null>(null);
  const [settingKetuaId, setSettingKetuaId] = useState<number | null>(null);

  // Mutakharrijin modal (PONPES)
  const [mutakharrijinOpen, setMutakharrijinOpen] = useState(false);
  const [mutakharrijinLoading, setMutakharrijinLoading] = useState(false);
  const [mutakharrijinSaving, setMutakharrijinSaving] = useState(false);
  const [mutakharrijinRows, setMutakharrijinRows] = useState<any[]>([]);
  const [mutakharrijinCandidates, setMutakharrijinCandidates] = useState<any[]>([]);
  const [mutakharrijinWstKelas, setMutakharrijinWstKelas] = useState<any[]>([]);
  const [mutakharrijinForm, setMutakharrijinForm] = useState({
    source_siswa_id: '',
    ponpes_kamar_id: '',
    wst_kelas_id: '',
    catatan: '',
  });
  const [mutakharrijinFilter, setMutakharrijinFilter] = useState('');

  const editable = canWriteAkademik(user);
  const isPonpes = activeJenjang.kode === 'PONPES';
  const isFormalJurusan = ['SMK', 'MA', 'PKBM'].includes(activeJenjang.kode);
  const jurusanLabel = isPonpes ? 'Asrama / Komplek' : activeJenjang.kode === 'PKBM' ? 'Program (Paket A/B/C)' : 'Jurusan / Peminatan';

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{
        rombels: RombelAkademikRow[];
        waliOptions: Array<{ id: number; nama: string; jabatan: string }>;
        unassignedCount: number;
      }>(withJenjang('/api/akademik/rombel'));
      setRombels(res.rombels || []);
      setWaliOptions(res.waliOptions || []);
      setUnassignedCount(Number(res.unassignedCount || 0));
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat daftar rombel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    setCloneTargetYear(activeTahun + 1);
  }, [activeJenjang.id, activeTahun, activeSemester]);

  const openCreate = () => {
    setEditId(null);
    const defaultKur = ['ULA', 'WST', 'PONPES'].includes(activeJenjang.kode)
      ? 'Kurikulum Diniyah / Salafiyah'
      : activeJenjang.kode === 'PKBM'
      ? 'Kurikulum Kesetaraan (PKBM Paket A/B/C)'
      : 'Kurikulum Merdeka';
    setForm({
      tingkat: isPonpes ? 'Pondok Putra' : '',
      nama_kelas: '',
      alias: '',
      jurusan: '',
      ruangan: '',
      kapasitas: isPonpes ? 20 : 36,
      wali_kelas_id: '',
      wali_kelas: '',
      ketua_kamar_siswa_id: '',
      ketua_kamar_nama: '',
      kurikulum: defaultKur,
      tingkat_urutan: isPonpes
        ? 1
        : rombels.length > 0
        ? Math.max(...rombels.map((r) => Number(r.tingkat_urutan || 1)))
        : 1,
      tingkat_akhir: false,
      keterangan: '',
      aktif: true,
    });
    setFormOpen(true);
  };

  const openEdit = (r: RombelAkademikRow) => {
    setEditId(r.id);
    setForm({
      tingkat: r.tingkat || (isPonpes ? 'Pondok Putra' : ''),
      nama_kelas: r.nama_kelas || '',
      alias: r.alias || '',
      jurusan: r.jurusan || '',
      ruangan: r.ruangan || '',
      kapasitas: Number(r.kapasitas || (isPonpes ? 20 : 36)),
      wali_kelas_id: r.wali_kelas_id ? String(r.wali_kelas_id) : '',
      wali_kelas: r.wali_kelas_display || r.wali_kelas || '',
      ketua_kamar_siswa_id: r.ketua_kamar_siswa_id ? String(r.ketua_kamar_siswa_id) : '',
      ketua_kamar_nama: r.ketua_kamar_display || r.ketua_kamar_nama || '',
      kurikulum: (() => {
        const raw = (r.kurikulum || 'Kurikulum Merdeka').trim();
        if (['MTS', 'MA'].includes(activeJenjang.kode)) {
          const low = raw.toLowerCase();
          if (low.includes('2013') || low.includes('k-13') || low === 'k13' || low === 'kurikulum 13') {
            return 'Kurikulum 13';
          }
          return 'Kurikulum Merdeka';
        }
        return raw;
      })(),
      tingkat_urutan: Number(r.tingkat_urutan || 1),
      tingkat_akhir: isPonpes ? false : Number(r.tingkat_akhir || 0) === 1,
      keterangan: r.keterangan || '',
      aktif: Number(r.aktif) === 1,
    });
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        tahun: activeTahun,
        wali_kelas_id: form.wali_kelas_id ? Number(form.wali_kelas_id) : null,
        ketua_kamar_siswa_id: form.ketua_kamar_siswa_id ? Number(form.ketua_kamar_siswa_id) : null,
        ketua_kamar_nama: form.ketua_kamar_nama || '',
        kapasitas: Number(form.kapasitas || 36),
        tingkat_urutan: isPonpes ? (form.tingkat.toLowerCase().includes('putri') ? 2 : 1) : Number(form.tingkat_urutan || 1),
        tingkat_akhir: isPonpes ? 0 : form.tingkat_akhir ? 1 : 0,
        aktif: form.aktif ? 1 : 0,
      };
      const label = formatRombelLabel(form.tingkat, form.nama_kelas, activeJenjang.kode);
      if (editId) {
        await apiFetch(`/api/akademik/rombel/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setNotice(`${isPonpes ? 'Kamar' : 'Rombel'} "${label}" berhasil diperbarui.`);
      } else {
        await apiFetch('/api/akademik/rombel', { method: 'POST', body: JSON.stringify(payload) });
        setNotice(`${isPonpes ? 'Kamar' : 'Rombel'} "${label}" berhasil ditambahkan.`);
      }
      setFormOpen(false);
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || `Gagal menyimpan ${isPonpes ? 'kamar' : 'rombel'}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSetKetuaKamar = async (siswaId: number, siswaNama: string) => {
    if (!memberRombel) return;
    setSettingKetuaId(siswaId);
    setError('');
    try {
      await apiFetch(`/api/akademik/rombel/${memberRombel.id}/set-ketua-kamar`, {
        method: 'POST',
        body: JSON.stringify({ siswa_id: siswaId, ketua_kamar_nama: siswaNama }),
      });
      setMemberRombel((prev) =>
        prev
          ? {
              ...prev,
              ketua_kamar_siswa_id: siswaId,
              ketua_kamar_nama: siswaNama,
              ketua_kamar_display: siswaNama,
            }
          : prev
      );
      setNotice(`${siswaNama} ditetapkan sebagai Ketua Kamar ${formatRombelLabel(memberRombel.tingkat, memberRombel.nama_kelas, 'PONPES')}.`);
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal menetapkan Ketua Kamar.');
    } finally {
      setSettingKetuaId(null);
    }
  };

  const openMutakharrijinModal = async () => {
    setMutakharrijinOpen(true);
    setMutakharrijinLoading(true);
    setError('');
    try {
      const [mutRes, optRes] = await Promise.all([
        apiFetch<{ rows: any[]; candidates: any[] }>(withJenjang('/api/ponpes/mutakharrijin')),
        apiFetch<{ kamarList: any[]; wstKelasList: any[] }>(`/api/ponpes/kamar-options?tahun=${activeTahun}`),
      ]);
      setMutakharrijinRows(mutRes.rows || []);
      setMutakharrijinCandidates(mutRes.candidates || []);
      setMutakharrijinWstKelas(optRes.wstKelasList || []);
      setMutakharrijinForm((prev) => ({
        source_siswa_id: '',
        ponpes_kamar_id: prev.ponpes_kamar_id || (rombels[0] ? String(rombels[0].id) : ''),
        wst_kelas_id: optRes.wstKelasList?.[0]?.id ? String(optRes.wstKelasList[0].id) : '',
        catatan: '',
      }));
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data Santri Mutakharrijīn.');
    } finally {
      setMutakharrijinLoading(false);
    }
  };

  const handleSaveMutakharrijin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mutakharrijinForm.source_siswa_id) {
      setError('Pilih santri/alumni yang akan didaftarkan sebagai Santri Mutakharrijīn.');
      return;
    }
    setMutakharrijinSaving(true);
    setError('');
    try {
      const res = await apiFetch<any>('/api/ponpes/mutakharrijin', {
        method: 'POST',
        body: JSON.stringify({
          source_siswa_id: Number(mutakharrijinForm.source_siswa_id),
          tahun: activeTahun,
          semester: activeSemester,
          ponpes_kamar_id: mutakharrijinForm.ponpes_kamar_id ? Number(mutakharrijinForm.ponpes_kamar_id) : null,
          wst_kelas_id: mutakharrijinForm.wst_kelas_id ? Number(mutakharrijinForm.wst_kelas_id) : null,
          catatan: mutakharrijinForm.catatan,
        }),
      });
      const selectedCandidate = mutakharrijinCandidates.find(
        (c: any) => String(c.id) === String(mutakharrijinForm.source_siswa_id)
      );
      setNotice(
        `Santri Mutakharrijīn "${selectedCandidate?.nama || 'Santri'}" berhasil didaftarkan di Pondok Pesantren & otomatis masuk MDT Wustha (${res.outcome?.wst_kelas_label || 'Kelas Alfiyah'}).`
      );
      await openMutakharrijinModal();
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal mendaftarkan Santri Mutakharrijīn.');
    } finally {
      setMutakharrijinSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setError('');
    try {
      await apiFetch(`/api/akademik/rombel/${deleteTarget.id}`, { method: 'DELETE' });
      setNotice(`Rombel "${deleteTarget.nama_kelas}" berhasil dihapus.`);
      setDeleteTarget(null);
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal menghapus rombel.');
      setDeleteTarget(null);
    }
  };

  const handleCloneRombels = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch<{ created: number; skipped: number }>('/api/akademik/rombel/salin-tahun', {
        method: 'POST',
        body: JSON.stringify({ dari_tahun: activeTahun, ke_tahun: cloneTargetYear }),
      });
      setNotice(
        `Berhasil menyalin ${res.created} rombel ke TA ${cloneTargetYear}/${cloneTargetYear + 1}${
          res.skipped > 0 ? ` (${res.skipped} sudah ada dan dilewati)` : ''
        }.`
      );
      setCloneOpen(false);
      await onTahunUpdated();
    } catch (e: any) {
      setError(e?.message || 'Gagal menyalin struktur rombel.');
    } finally {
      setSaving(false);
    }
  };

  const openMembers = async (r: RombelAkademikRow) => {
    setMemberRombel(r);
    setSelectedAddIds([]);
    setSelectedMoveIds([]);
    setMoveTargetId('');
    setMemberLoading(true);
    try {
      const res = await apiFetch<{ anggota: SiswaRiwayatRombelRow[]; unassigned: any[] }>(
        withJenjang(`/api/akademik/rombel/${r.id}/anggota`)
      );
      setAnggota(res.anggota || []);
      setUnassigned(res.unassigned || []);
      const draft: Record<number, number> = {};
      for (const a of res.anggota || []) draft[a.id] = Number(a.nomor_absen || 0);
      setAbsenDraft(draft);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat anggota rombel.');
    } finally {
      setMemberLoading(false);
    }
  };

  const handleAddMembers = async () => {
    if (!memberRombel || selectedAddIds.length === 0) return;
    try {
      await apiFetch(`/api/akademik/rombel/${memberRombel.id}/tambah-anggota`, {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun, semester: activeSemester, siswa_ids: selectedAddIds }),
      });
      await openMembers(memberRombel);
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal menambahkan anggota.');
    }
  };

  const handleMoveMembers = async () => {
    if (!memberRombel || selectedMoveIds.length === 0 || !moveTargetId) return;
    try {
      await apiFetch('/api/akademik/rombel/pindah-rombel', {
        method: 'POST',
        body: JSON.stringify({
          tahun: activeTahun,
          semester: activeSemester,
          siswa_ids: selectedMoveIds,
          target_kelas_id: Number(moveTargetId),
        }),
      });
      setNotice(`${selectedMoveIds.length} siswa dipindahkan ke rombel tujuan.`);
      await openMembers(memberRombel);
      await loadData();
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'Gagal memindahkan siswa.');
    }
  };

  const handleAutoAbsen = async () => {
    if (!memberRombel) return;
    try {
      await apiFetch(`/api/akademik/rombel/${memberRombel.id}/urutkan-absen`, {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun, semester: activeSemester }),
      });
      await openMembers(memberRombel);
    } catch (e: any) {
      setError(e?.message || 'Gagal mengurutkan nomor absen.');
    }
  };

  const handleSaveCustomAbsen = async () => {
    if (!memberRombel) return;
    try {
      const order = Object.entries(absenDraft).map(([rid, nomor_absen]) => ({
        riwayat_id: Number(rid),
        nomor_absen: Number(nomor_absen || 0),
      }));
      await apiFetch(`/api/akademik/rombel/${memberRombel.id}/urutkan-absen`, {
        method: 'POST',
        body: JSON.stringify({ tahun: activeTahun, semester: activeSemester, order }),
      });
      await openMembers(memberRombel);
    } catch (e: any) {
      setError(e?.message || 'Gagal menyimpan nomor absen.');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rombels;
    return rombels.filter((r) =>
      [r.tingkat, r.nama_kelas, r.jurusan, r.ruangan, r.wali_kelas_display, r.wali_kelas, r.ketua_kamar_display, r.ketua_kamar_nama].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [rombels, search]);

  const totalMutakharrijin = useMemo(
    () => rombels.reduce((sum, r) => sum + Number(r.mutakharrijin_count || 0), 0),
    [rombels]
  );
  const kamarPutraCount = useMemo(
    () => rombels.filter((r) => String(r.tingkat || '').toLowerCase().includes('putra')).length,
    [rombels]
  );
  const kamarPutriCount = useMemo(
    () => rombels.filter((r) => String(r.tingkat || '').toLowerCase().includes('putri')).length,
    [rombels]
  );

  if (jadwalRombelId !== null) {
    return (
      <JadwalMengajarView
        rombelId={jadwalRombelId}
        user={user}
        activeTahun={activeTahun}
        activeSemester={activeSemester}
        onBack={() => {
          setJadwalRombelId(null);
          loadData();
          onChanged();
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="bs-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900">
            {isPonpes ? `Pondok & Kamar — ${activeJenjang.nama_singkat}` : `Manajemen Kelas & Rombel — ${activeJenjang.nama_singkat}`}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            TA <strong className="font-mono">{activeTahun}/{activeTahun + 1}</strong> · Semester{' '}
            <strong>{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</strong> ·{' '}
            {unassignedCount > 0 ? (
              <span className="text-amber-700 font-semibold">
                {unassignedCount} {isPonpes ? 'santri aktif belum masuk kamar' : 'siswa aktif belum masuk rombel'}
              </span>
            ) : (
              <span className="text-emerald-700 font-medium">
                {isPonpes ? 'Semua santri aktif sudah terpetakan ke kamar' : 'Semua siswa aktif sudah terpetakan'}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder={isPonpes ? 'Cari kamar / ketua / musyrif...' : 'Cari rombel / wali...'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded w-52"
            />
          </div>
          {isPonpes && editable && (
            <button
              type="button"
              onClick={openMutakharrijinModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded"
            >
              <GraduationCap className="w-3.5 h-3.5 text-amber-700" />
              Santri Mutakharrijīn {totalMutakharrijin > 0 ? `(${totalMutakharrijin})` : ''}
            </button>
          )}
          {editable && (
            <>
              <button
                type="button"
                onClick={() => setCloneOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded"
              >
                <Copy className="w-3.5 h-3.5 text-[#3B449B]" />
                Salin ke TA Berikutnya
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                {isPonpes ? 'Tambah Kamar' : 'Tambah Rombel'}
              </button>
            </>
          )}
        </div>
      </div>

      {isPonpes && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bs-card px-4 py-3 flex items-center justify-between border-l-4 border-l-[#3B449B]">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">Kamar Pondok Putra</div>
              <div className="text-lg font-bold font-mono text-slate-900">{kamarPutraCount} Kamar</div>
            </div>
            <DoorOpen className="w-5 h-5 text-[#3B449B]" />
          </div>
          <div className="bs-card px-4 py-3 flex items-center justify-between border-l-4 border-l-emerald-600">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">Kamar Pondok Putri</div>
              <div className="text-lg font-bold font-mono text-slate-900">{kamarPutriCount} Kamar</div>
            </div>
            <DoorOpen className="w-5 h-5 text-emerald-600" />
          </div>
          <button
            type="button"
            onClick={openMutakharrijinModal}
            className="bs-card px-4 py-3 flex items-center justify-between border-l-4 border-l-amber-500 text-left hover:bg-amber-50/40 transition-colors"
          >
            <div>
              <div className="text-[11px] font-semibold text-amber-800">Santri Mutakharrijīn (Pengabdian)</div>
              <div className="text-lg font-bold font-mono text-slate-900">{totalMutakharrijin} Santri</div>
              <div className="text-[10px] text-slate-500">Otomatis terdaftar Madin Wustha (Alfiyah)</div>
            </div>
            <GraduationCap className="w-5 h-5 text-amber-600" />
          </button>
        </div>
      )}

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded">{error}</div>
      )}

      <div className="bs-card overflow-x-auto">
        <table className="bs-table">
          <thead>
            <tr>
              {!isPonpes && <th className="text-center w-14">Urut</th>}
              <th className="text-left">{isPonpes ? 'Pondok & Nama Kamar' : 'Tingkat & Rombel'}</th>
              {isPonpes && <th className="text-left">Ketua Kamar</th>}
              <th className="text-left">{jurusanLabel}</th>
              <th className="text-left">{isPonpes ? 'Gedung' : 'Ruangan'}</th>
              <th className="text-left">{isPonpes ? 'Musyrif / Pembina' : 'Wali Kelas'}</th>
              <th className="text-right">L</th>
              <th className="text-right">P</th>
              <th className="text-left w-44">Okupansi / Kuota</th>
              <th className="text-center">Status</th>
              <th className="text-center">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={10} className="text-center text-xs text-slate-500 py-8">
                  Memuat daftar {isPonpes ? 'kamar' : 'rombel'}...
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="text-center text-xs text-slate-500 py-10">
                  {isPonpes ? (
                    <>
                      Belum ada kamar pondok untuk TA {activeTahun}/{activeTahun + 1}. Klik <strong>+ Tambah Kamar</strong> (mis. Pondok Putra Kamar 01).
                    </>
                  ) : (
                    <>
                      Belum ada rombel untuk TA {activeTahun}/{activeTahun + 1}. Klik <strong>+ Tambah Rombel</strong> atau salin dari tahun sebelumnya.
                    </>
                  )}
                </td>
              </tr>
            )}
            {!loading &&
              filtered.map((r) => {
                const aktifCnt = Number(r.aktif_count || 0);
                const kap = Math.max(1, Number(r.kapasitas || (isPonpes ? 20 : 36)));
                const pct = Math.min(100, Math.round((aktifCnt / kap) * 100));
                const over = aktifCnt > kap;
                const displayLabel = formatRombelLabel(r.tingkat, r.nama_kelas, activeJenjang.kode);
                const isPutri = String(r.tingkat || '').toLowerCase().includes('putri');
                return (
                  <tr key={r.id}>
                    {!isPonpes && <td className="text-center font-mono text-xs text-slate-600">{r.tingkat_urutan}</td>}
                    <td>
                      <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>{displayLabel}</span>
                        {isPonpes && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold border rounded ${
                              isPutri
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            }`}
                          >
                            {isPutri ? 'Putri' : 'Putra'}
                          </span>
                        )}
                        {isPonpes && Number(r.mutakharrijin_count || 0) > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            {r.mutakharrijin_count} Mutakharrijīn
                          </span>
                        )}
                        {!isPonpes && Number(r.tingkat_akhir) === 1 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200 rounded">
                            Tingkat Akhir
                          </span>
                        )}
                      </div>
                      {!isPonpes && <div className="text-[11px] text-slate-500">{r.kurikulum || '-'}</div>}
                    </td>
                    {isPonpes && (
                      <td className="text-xs text-slate-800">
                        {r.ketua_kamar_display || r.ketua_kamar_nama ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                            <Crown className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            {r.ketua_kamar_display || r.ketua_kamar_nama}
                          </span>
                        ) : (
                          <span className="text-slate-400">Belum ditetapkan</span>
                        )}
                      </td>
                    )}
                    <td className="text-xs text-slate-700">{r.jurusan || (isFormalJurusan || isPonpes ? <span className="text-slate-400">Belum diisi</span> : '—')}</td>
                    <td className="text-xs text-slate-600 font-mono">{r.ruangan || '—'}</td>
                    <td className="text-xs text-slate-800">{r.wali_kelas_display || r.wali_kelas || <span className="text-slate-400">Belum ditetapkan</span>}</td>
                    <td className="text-right font-mono">{r.putra_count ?? 0}</td>
                    <td className="text-right font-mono">{r.putri_count ?? 0}</td>
                    <td>
                      <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                        <span className={over ? 'text-rose-700 font-bold' : 'text-slate-800 font-semibold'}>
                          {aktifCnt} / {kap}
                        </span>
                        <span className="text-slate-500">{r.okupansi_persen ?? 0}%</span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-200 rounded overflow-hidden">
                        <div
                          className={`h-full ${over ? 'bg-rose-600' : pct >= 85 ? 'bg-amber-500' : 'bg-[#3B449B]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                    <td className="text-center">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[10px] font-semibold border rounded ${
                          r.aktif ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-300'
                        }`}
                      >
                        {r.aktif ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openMembers(r)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#3B449B] bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded"
                        >
                          <Users className="w-3 h-3" /> {isPonpes ? 'Penghuni' : 'Anggota'} ({r.terdaftar_count ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => setJadwalRombelId(r.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded"
                          title="Buka Jadwal Mengajar Rombel"
                        >
                          <CalendarDays className="w-3 h-3" /> Jadwal Mengajar
                        </button>
                        {editable && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(r)}
                              className="p-1 text-slate-600 hover:text-[#3B449B] border border-slate-300 rounded bg-white"
                              title={isPonpes ? 'Edit Kamar' : 'Edit Rombel'}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(r)}
                              className="p-1 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded bg-white"
                              title={isPonpes ? 'Hapus Kamar' : 'Hapus Rombel'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Rombel / Kamar Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveForm}
            className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {isPonpes
                  ? editId
                    ? 'Ubah Data Kamar Pondok'
                    : `Tambah Kamar Pondok — TA ${activeTahun}/${activeTahun + 1}`
                  : editId
                  ? 'Ubah Data Rombel / Kelas'
                  : `Tambah Rombel Baru — TA ${activeTahun}/${activeTahun + 1}`}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="text-indigo-100 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Pondok *' : 'Tingkat *'}
                </label>
                {isPonpes ? (
                  <select
                    required
                    value={form.tingkat || 'Pondok Putra'}
                    onChange={(e) => setForm({ ...form, tingkat: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded bg-white font-semibold"
                  >
                    <option value="Pondok Putra">Pondok Putra</option>
                    <option value="Pondok Putri">Pondok Putri</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    placeholder="Contoh: Kelas 7 / VII / Ula 1 / X"
                    value={form.tingkat}
                    onChange={(e) => setForm({ ...form, tingkat: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                )}
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Nama Kamar *' : 'Nama Rombel *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={isPonpes ? 'Contoh: Kamar 01 / Kamar 02' : 'Contoh: VII-A / X TKJ 1'}
                  value={form.nama_kelas}
                  onChange={(e) => setForm({ ...form, nama_kelas: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
                {isPonpes && form.nama_kelas.trim() && (
                  <div className="mt-1 text-[11px] text-indigo-700 font-medium">
                    Tampilan: <strong>{formatRombelLabel(form.tingkat, form.nama_kelas, 'PONPES')}</strong>
                  </div>
                )}
              </div>

              {!isPonpes && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Urutan Tingkat (untuk Kenaikan Otomatis)</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={form.tingkat_urutan}
                    onChange={(e) => setForm({ ...form, tingkat_urutan: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Kapasitas Kamar (Santri)' : 'Kapasitas Maksimal (Siswa)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={form.kapasitas}
                  onChange={(e) => setForm({ ...form, kapasitas: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                />
              </div>

              {isPonpes && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Ketua Kamar (Opsional)</label>
                  <input
                    type="text"
                    placeholder="Nama ketua kamar atau pilih di tombol Penghuni"
                    value={form.ketua_kamar_nama}
                    onChange={(e) =>
                      setForm({ ...form, ketua_kamar_nama: e.target.value, ketua_kamar_siswa_id: '' })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{jurusanLabel}</label>
                <input
                  type="text"
                  placeholder={isPonpes ? 'Contoh: Komplek Utara / Asrama Al-Fatih' : 'Contoh: IPA / TKJ / Paket C'}
                  value={form.jurusan}
                  onChange={(e) => setForm({ ...form, jurusan: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Gedung / Lantai' : 'Ruangan / Gedung'}
                </label>
                <input
                  type="text"
                  placeholder={isPonpes ? 'Contoh: Gedung A Lt. 1' : 'Contoh: R.01 / Gedung B'}
                  value={form.ruangan}
                  onChange={(e) => setForm({ ...form, ruangan: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Musyrif / Pembina Kamar (Master Ustadz)' : 'Wali Kelas (dari Master Guru/Ustadz)'}
                </label>
                <select
                  value={form.wali_kelas_id}
                  onChange={(e) => {
                    const idStr = e.target.value;
                    const found = waliOptions.find((w) => String(w.id) === idStr);
                    setForm({
                      ...form,
                      wali_kelas_id: idStr,
                      wali_kelas: found ? found.nama : form.wali_kelas,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                >
                  <option value="">— Pilih atau ketik manual di sebelah —</option>
                  {waliOptions.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.nama} ({w.jabatan})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {isPonpes ? 'Nama Musyrif / Pembina (Tampilan)' : 'Nama Wali Kelas (Tampilan Rapor)'}
                </label>
                <input
                  type="text"
                  placeholder="Nama lengkap + gelar"
                  value={form.wali_kelas}
                  onChange={(e) => setForm({ ...form, wali_kelas: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              {!isPonpes && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kurikulum</label>
                  <select
                    value={form.kurikulum}
                    onChange={(e) => setForm({ ...form, kurikulum: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  >
                    {['MTS', 'MA'].includes(activeJenjang.kode) ? (
                      <>
                        <option value="Kurikulum Merdeka">Kurikulum Merdeka</option>
                        <option value="Kurikulum 13">Kurikulum 13</option>
                      </>
                    ) : (
                      <>
                        <option value="Kurikulum Merdeka">Kurikulum Merdeka</option>
                        <option value="Kurikulum 2013 (K-13)">Kurikulum 2013 (K-13)</option>
                        <option value="Kurikulum KMA / Kemenag">Kurikulum KMA / Kemenag</option>
                        <option value="Kurikulum Diniyah / Salafiyah">Kurikulum Diniyah / Salafiyah</option>
                        <option value="Kurikulum Kesetaraan (PKBM Paket A/B/C)">Kurikulum Kesetaraan (PKBM Paket A/B/C)</option>
                      </>
                    )}
                  </select>
                </div>
              )}
              <div className={isPonpes ? 'sm:col-span-2' : ''}>
                <label className="block font-semibold text-slate-700 mb-1">Keterangan</label>
                <input
                  type="text"
                  value={form.keterangan}
                  onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-6 pt-1">
                {!isPonpes && (
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.tingkat_akhir}
                      onChange={(e) => setForm({ ...form, tingkat_akhir: e.target.checked })}
                    />
                    Tandai sebagai Tingkat Akhir (rekomendasi otomatis = Lulus saat akhir tahun)
                  </label>
                )}
                <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.aktif}
                    onChange={(e) => setForm({ ...form, aktif: e.target.checked })}
                  />
                  {isPonpes ? 'Kamar Aktif' : 'Rombel Aktif'}
                </label>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : editId ? 'Simpan Perubahan' : isPonpes ? 'Simpan Kamar' : 'Simpan Rombel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Clone Rombels to Next Year Modal */}
      {cloneOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold">Salin Struktur Rombel</h3>
              <button type="button" onClick={() => setCloneOpen(false)} className="text-indigo-100 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Salin seluruh rombel aktif ({rombels.filter((r) => r.aktif === 1).length} rombel) dari{' '}
                <strong>TA {activeTahun}/{activeTahun + 1}</strong> ke tahun ajaran tujuan agar siap digunakan pada proses kenaikan kelas.
                Siswa tidak otomatis disalin (hanya struktur kelas, urutan tingkat, dan kuota).
              </p>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tahun Ajaran Tujuan</label>
                <input
                  type="number"
                  min={2020}
                  max={2099}
                  value={cloneTargetYear}
                  onChange={(e) => setCloneTargetYear(Number(e.target.value))}
                  list="tahun-suggestions"
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                />
                <datalist id="tahun-suggestions">
                  {tahunList.filter((t) => t.tahun !== activeTahun).map((t) => (
                    <option key={t.id} value={t.tahun}>{t.tahun_ajaran}</option>
                  ))}
                  <option value={activeTahun + 1}>{`${activeTahun + 1}/${activeTahun + 2}`}</option>
                </datalist>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloneOpen(false)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleCloneRombels}
                className="px-4 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyalin...' : `Salin ke TA ${cloneTargetYear}/${cloneTargetYear + 1}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-xl w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">{isPonpes ? 'Hapus Kamar?' : 'Hapus Rombel?'}</h3>
            <p className="text-xs text-slate-600">
              Anda yakin ingin menghapus {isPonpes ? 'kamar' : 'rombel'}{' '}
              <strong>{formatRombelLabel(deleteTarget.tingkat, deleteTarget.nama_kelas, activeJenjang.kode)}</strong>?
              Penghapusan akan ditolak otomatis jika masih terdapat {isPonpes ? 'santri' : 'siswa'} berstatus aktif di dalamnya.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-semibold"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Member Management Modal */}
      {memberRombel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">
                  {isPonpes ? 'Penghuni Kamar' : 'Anggota Rombel'}:{' '}
                  {formatRombelLabel(memberRombel.tingkat, memberRombel.nama_kelas, activeJenjang.kode)}
                </h3>
                <p className="text-[11px] text-indigo-100">
                  TA {activeTahun}/{activeTahun + 1} · Semester {activeSemester} ·{' '}
                  {isPonpes ? 'Musyrif' : 'Wali'}: {memberRombel.wali_kelas_display || memberRombel.wali_kelas || '-'}
                  {isPonpes
                    ? ` · Ketua Kamar: ${memberRombel.ketua_kamar_display || memberRombel.ketua_kamar_nama || 'Belum ditetapkan'}`
                    : ''}{' '}
                  · Kapasitas {memberRombel.kapasitas}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMemberRombel(null)}
                className="p-1.5 rounded hover:bg-white/15 text-indigo-100 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {memberLoading ? (
                <div className="text-xs text-slate-500 text-center py-8">Memuat anggota rombel...</div>
              ) : (
                <>
                  {/* Action bar for absen & move */}
                  {editable && anggota.length > 0 && (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleAutoAbsen}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded text-xs font-semibold text-slate-700"
                        >
                          <ListOrdered className="w-3.5 h-3.5" /> Urutkan Absen A–Z
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveCustomAbsen}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-indigo-300 hover:bg-indigo-50 rounded text-xs font-semibold text-[#3B449B]"
                        >
                          <Check className="w-3.5 h-3.5" /> Simpan No. Absen
                        </button>
                      </div>
                      {selectedMoveIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-700">
                            Pindahkan {selectedMoveIds.length} siswa ke:
                          </span>
                          <select
                            value={moveTargetId}
                            onChange={(e) => setMoveTargetId(e.target.value)}
                            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                          >
                            <option value="">— Pilih {isPonpes ? 'kamar' : 'rombel'} tujuan —</option>
                            {rombels
                              .filter((x) => x.id !== memberRombel.id && x.aktif === 1)
                              .map((x) => (
                                <option key={x.id} value={x.id}>
                                  {formatRombelLabel(x.tingkat, x.nama_kelas, activeJenjang.kode)}
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={!moveTargetId}
                            onClick={handleMoveMembers}
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#3B449B] text-white rounded text-xs font-semibold disabled:opacity-50"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" /> Pindah
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Member Table */}
                  <div className="overflow-x-auto border border-slate-300 rounded">
                    <table className="bs-table">
                      <thead>
                        <tr>
                          {editable && (
                            <th className="w-8 text-center">
                              <input
                                type="checkbox"
                                checked={anggota.length > 0 && selectedMoveIds.length === anggota.length}
                                onChange={(e) =>
                                  setSelectedMoveIds(e.target.checked ? anggota.map((a) => a.siswa_id) : [])
                                }
                              />
                            </th>
                          )}
                          <th className="w-16 text-center">Absen</th>
                          <th className="text-left">NIS / NISN</th>
                          <th className="text-left">Nama Lengkap</th>
                          <th className="text-center w-12">L/P</th>
                          <th className="text-left">Asal</th>
                          <th className="text-left">Status</th>
                          {isPonpes && <th className="text-center">Ketua Kamar</th>}
                          <th className="text-center">Riwayat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {anggota.length === 0 ? (
                          <tr>
                            <td colSpan={editable ? (isPonpes ? 9 : 8) : isPonpes ? 8 : 7} className="text-center text-xs text-slate-500 py-6">
                              Belum ada {isPonpes ? 'santri di kamar' : 'siswa di rombel'} ini pada Semester {activeSemester}.
                            </td>
                          </tr>
                        ) : (
                          anggota.map((a) => {
                            const isKetua =
                              isPonpes && Number(memberRombel.ketua_kamar_siswa_id || 0) === Number(a.siswa_id);
                            return (
                              <tr key={a.id}>
                                {editable && (
                                  <td className="text-center">
                                    <input
                                      type="checkbox"
                                      checked={selectedMoveIds.includes(a.siswa_id)}
                                      onChange={(e) =>
                                        setSelectedMoveIds((prev) =>
                                          e.target.checked ? [...prev, a.siswa_id] : prev.filter((id) => id !== a.siswa_id)
                                        )
                                      }
                                    />
                                  </td>
                                )}
                                <td className="text-center">
                                  {editable ? (
                                    <input
                                      type="number"
                                      min={0}
                                      max={999}
                                      value={absenDraft[a.id] ?? 0}
                                      onChange={(e) =>
                                        setAbsenDraft((prev) => ({ ...prev, [a.id]: Number(e.target.value) }))
                                      }
                                      className="w-14 px-1.5 py-0.5 text-center font-mono text-xs border border-slate-300 rounded"
                                    />
                                  ) : (
                                    <span className="font-mono text-xs">{a.nomor_absen || '-'}</span>
                                  )}
                                </td>
                                <td className="font-mono text-xs text-slate-600">
                                  {a.nis || '-'} / {a.nisn || '-'}
                                </td>
                                <td className="font-semibold text-slate-900">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span>{a.nama}</span>
                                    {a.kategori_santri === 'MUTAKHARRIJIN' && (
                                      <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                        Mutakharrijīn
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="text-center font-mono text-xs">{a.jenis_kelamin}</td>
                                <td className="text-xs text-slate-600">{a.jenis_pendaftaran.replace(/_/g, ' ')}</td>
                                <td><StatusRiwayatBadge status={a.status_akhir} /></td>
                                {isPonpes && (
                                  <td className="text-center whitespace-nowrap">
                                    {isKetua ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300 rounded">
                                        <Crown className="w-3 h-3" /> Ketua Kamar
                                      </span>
                                    ) : editable ? (
                                      <button
                                        type="button"
                                        disabled={settingKetuaId === a.siswa_id}
                                        onClick={() => handleSetKetuaKamar(a.siswa_id, a.nama || '')}
                                        className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:bg-amber-50 hover:border-amber-300 text-slate-700 rounded disabled:opacity-50"
                                      >
                                        {settingKetuaId === a.siswa_id ? '...' : 'Jadikan Ketua'}
                                      </button>
                                    ) : (
                                      <span className="text-slate-400 text-[11px]">—</span>
                                    )}
                                  </td>
                                )}
                                <td className="text-center">
                                  <button
                                    type="button"
                                    onClick={() => setHistorySiswaId(a.siswa_id)}
                                    className="px-2 py-0.5 text-[11px] font-semibold text-[#3B449B] hover:underline"
                                  >
                                    Lihat
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Assign Unassigned Students */}
                  {editable && (
                    <div className="border border-slate-300 rounded overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <UserPlus className="w-3.5 h-3.5 text-emerald-700" />
                          Tambahkan Siswa Belum Masuk Rombel ({unassigned.length})
                        </span>
                        {selectedAddIds.length > 0 && (
                          <button
                            type="button"
                            onClick={handleAddMembers}
                            className="px-3 py-1 bg-[#15803D] hover:bg-[#166534] text-white rounded text-xs font-semibold"
                          >
                            + Masukkan {selectedAddIds.length} Siswa ke {memberRombel.nama_kelas}
                          </button>
                        )}
                      </div>
                      {unassigned.length === 0 ? (
                        <div className="p-4 text-xs text-slate-500 text-center">
                          Tidak ada siswa aktif tanpa rombel di TA {activeTahun}/{activeTahun + 1} Semester {activeSemester}.
                        </div>
                      ) : (
                        <div className="max-h-48 overflow-y-auto divide-y divide-slate-200">
                          {unassigned.map((u) => (
                            <label
                              key={u.id}
                              className="flex items-center justify-between px-4 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                            >
                              <span className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={selectedAddIds.includes(u.id)}
                                  onChange={(e) =>
                                    setSelectedAddIds((prev) =>
                                      e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)
                                    )
                                  }
                                />
                                <span className="font-semibold text-slate-800">{u.nama}</span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  ({u.jenis_kelamin}) {u.nisn ? `NISN: ${u.nisn}` : u.nis ? `NIS: ${u.nis}` : ''}
                                </span>
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setMemberRombel(null)}
                className="px-4 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Santri Mutakharrijin Modal (PONPES) */}
      {isPonpes && mutakharrijinOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-md shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 shrink-0" />
                  Santri Mutakharrijīn (Pengabdian Pondok &amp; Alfiyah MDT Wustha)
                </h3>
                <p className="text-[11px] text-indigo-100 mt-0.5">
                  Santri lulusan sekolah yang mengabdi di pondok tercatat aktif sebagai Santri Mutakharrijīn dan otomatis ditempatkan di tingkat paling atas MDT Wustha (Kelas Alfiyah).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMutakharrijinOpen(false)}
                className="p-1.5 rounded hover:bg-white/15 text-indigo-100 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {editable && (
                <form
                  onSubmit={handleSaveMutakharrijin}
                  className="p-4 bg-amber-50/60 border border-amber-200 rounded-md space-y-3"
                >
                  <div className="font-bold text-amber-900 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> Daftarkan Santri Mutakharrijīn Baru
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Pilih Santri / Alumni *</label>
                      <select
                        required
                        value={mutakharrijinForm.source_siswa_id}
                        onChange={(e) => setMutakharrijinForm({ ...mutakharrijinForm, source_siswa_id: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="">— Pilih dari alumni / santri terdaftar —</option>
                        {mutakharrijinCandidates.map((c: any) => (
                          <option key={c.id} value={c.id}>
                            {c.nama} ({c.jenjang_kode} · {c.status}{c.nisn ? ` · NISN ${c.nisn}` : ''})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Kamar Pondok (Opsional)</label>
                      <select
                        value={mutakharrijinForm.ponpes_kamar_id}
                        onChange={(e) => setMutakharrijinForm({ ...mutakharrijinForm, ponpes_kamar_id: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="">— Belum ditetapkan ke kamar —</option>
                        {rombels.map((k) => (
                          <option key={k.id} value={k.id}>
                            {formatRombelLabel(k.tingkat, k.nama_kelas, 'PONPES')}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Kelas MDT Wustha (Otomatis Alfiyah)</label>
                      <select
                        value={mutakharrijinForm.wst_kelas_id}
                        onChange={(e) => setMutakharrijinForm({ ...mutakharrijinForm, wst_kelas_id: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      >
                        <option value="">Otomatis buat / gunakan Kelas Alfiyah (Wustho Atas)</option>
                        {mutakharrijinWstKelas.map((w: any) => (
                          <option key={w.id} value={w.id}>
                            {w.tingkat} — {w.nama_kelas}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Catatan Pengabdian (Opsional)</label>
                      <input
                        type="text"
                        placeholder="Contoh: Pengabdian Tahun 2026 / Pembimbing Kamar"
                        value={mutakharrijinForm.catatan}
                        onChange={(e) => setMutakharrijinForm({ ...mutakharrijinForm, catatan: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={mutakharrijinSaving}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white rounded font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {mutakharrijinSaving ? 'Mendaftarkan...' : 'Daftarkan ke Pondok & Alfiyah WST'}
                    </button>
                  </div>
                </form>
              )}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="font-bold uppercase tracking-wider text-slate-700">
                    Daftar Santri Mutakharrijīn ({mutakharrijinRows.length})
                  </h4>
                  <input
                    type="text"
                    placeholder="Cari nama / kamar..."
                    value={mutakharrijinFilter}
                    onChange={(e) => setMutakharrijinFilter(e.target.value)}
                    className="px-2.5 py-1 border border-slate-300 rounded w-48"
                  />
                </div>
                {mutakharrijinLoading ? (
                  <div className="text-center text-slate-500 py-8">Memuat daftar Santri Mutakharrijīn...</div>
                ) : (
                  <div className="overflow-x-auto border border-slate-300 rounded">
                    <table className="bs-table">
                      <thead>
                        <tr>
                          <th className="text-left">Nama Santri</th>
                          <th className="text-left">NIS / NISN</th>
                          <th className="text-left">Kamar Pondok</th>
                          <th className="text-left">Kelas MDT Wustha</th>
                          <th className="text-center">Status</th>
                          <th className="text-center">Riwayat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mutakharrijinRows
                          .filter((m: any) => {
                            const q = mutakharrijinFilter.trim().toLowerCase();
                            if (!q) return true;
                            return [m.nama, m.nis, m.nisn, m.kamar_label, m.wst_kelas_label].some((v) =>
                              String(v || '').toLowerCase().includes(q)
                            );
                          })
                          .map((m: any) => (
                            <tr key={m.id}>
                              <td className="font-semibold text-slate-900">{m.nama}</td>
                              <td className="font-mono text-slate-600">
                                {m.nis || '-'} / {m.nisn || '-'}
                              </td>
                              <td>{m.kamar_label || <span className="text-slate-400">Belum ditetapkan</span>}</td>
                              <td>
                                {m.wst_kelas_label ? (
                                  <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-medium">
                                    {m.wst_kelas_label}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="text-center">
                                <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                  Mutakharrijīn
                                </span>
                              </td>
                              <td className="text-center">
                                <button
                                  type="button"
                                  onClick={() => setHistorySiswaId(m.id)}
                                  className="text-[#3B449B] font-semibold hover:underline"
                                >
                                  Lihat
                                </button>
                              </td>
                            </tr>
                          ))}
                        {mutakharrijinRows.length === 0 && (
                          <tr>
                            <td colSpan={6} className="text-center text-slate-500 py-8">
                              Belum ada Santri Mutakharrijīn yang terdaftar.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setMutakharrijinOpen(false)}
                className="px-4 py-1.5 bg-white border border-slate-300 text-slate-700 rounded text-xs font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      <SiswaRiwayatModal siswaId={historySiswaId} onClose={() => setHistorySiswaId(null)} />
    </div>
  );
}
