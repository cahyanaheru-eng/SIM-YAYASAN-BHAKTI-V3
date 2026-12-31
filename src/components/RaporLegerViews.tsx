import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  FileSpreadsheet,
  Printer,
  Download,
  RefreshCw,
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
  Search,
  Medal,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import { canWritePenilaian, RaporPdfModal } from './PenilaianViews';
import PreFlightCheckPanel from './PreFlightCheckPanel';
import type {
  AuthUser,
  JenjangInfo,
  MenuKey,
  RaporCatatanData,
  SantriKelasRow,
  SemesterKode,
  SiswaRow,
} from '../types';

// ============================================================================
// 4. LEGER NILAI PER ROMBEL (nilai_leger)
// ============================================================================
interface LegerRes {
  tahun: number;
  semester: SemesterKode;
  kelas: SantriKelasRow | null;
  mapels: Array<{ id: number; kode_mapel: string; nama_mapel: string; kkm: number }>;
  rows: Array<{
    siswa_id: number;
    nis: string;
    nisn: string;
    nama: string;
    jenis_kelamin: string;
    scores: Record<number, { nilai_akhir: number | null; predikat: string; tuntas: number; kkm: number }>;
    filledCount: number;
    totalNilai: number;
    rataRata: number;
    belumTuntas: number;
    peringkat: number;
    presensi: { h: number; s: number; i: number; a: number };
  }>;
  mapelAverages: Record<number, number | null>;
}

export function PenilaianLegerView({
  activeJenjang,
  activeTahun,
  activeSemester,
  onOpenRapor,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  onOpenRapor: (siswaId: number) => void;
}) {
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [kelasId, setKelasId] = useState('');
  const [sortBy, setSortBy] = useState<'nama' | 'rank'>('nama');
  const [data, setData] = useState<LegerRes | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [err, setErr] = useState('');
  const [preview, setPreview] = useState<{ id: number; nama: string; nis: string } | null>(null);

  useEffect(() => {
    apiFetch<SantriKelasRow[]>(withJenjang('/api/santri'))
      .then((kRows) => {
        const activeK = kRows.filter((k) => k.aktif !== 0);
        setKelasList(activeK);
        setKelasId(activeK[0] ? String(activeK[0].id) : '');
      })
      .catch(() => {});
  }, [activeJenjang.id, activeTahun]);

  const load = async () => {
    if (!kelasId) {
      setData(null);
      return;
    }
    setLoading(true);
    setErr('');
    try {
      const res = await apiFetch<LegerRes>(withJenjang(`/api/penilaian/leger?kelasId=${kelasId}`));
      setData(res);
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat leger nilai.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [kelasId, activeSemester, activeTahun, activeJenjang.id]);

  const sortedRows = useMemo(() => {
    const list = [...(data?.rows || [])];
    if (sortBy === 'rank') {
      return list.sort((a, b) => {
        if (a.peringkat === 0 && b.peringkat === 0) return a.nama.localeCompare(b.nama);
        if (a.peringkat === 0) return 1;
        if (b.peringkat === 0) return -1;
        return a.peringkat - b.peringkat || a.nama.localeCompare(b.nama);
      });
    }
    return list.sort((a, b) => a.nama.localeCompare(b.nama));
  }, [data, sortBy]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const url = kelasId
        ? withJenjang(`/api/penilaian/export-excel?kelasId=${kelasId}`)
        : withJenjang('/api/penilaian/export-excel');
      await downloadAuthFile(url, `Leger_Nilai_${activeJenjang.kode}_${activeTahun}_${activeSemester}.xlsx`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengekspor Excel leger.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Leger Nilai & Peringkat Kelas</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Semester{' '}
            <span className="font-semibold text-[#3B449B]">{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || !kelasId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {exporting ? 'Menyiapkan...' : 'Export Excel Rombel'}
          </button>
          <button
            type="button"
            onClick={load}
            className="p-1.5 rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="Muat Ulang"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {err && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md px-3.5 py-2.5 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      <div className="bs-card p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={kelasId}
            onChange={(e) => setKelasId(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-300 bg-white font-semibold min-w-[210px]"
          >
            {kelasList.map((k) => (
              <option key={k.id} value={k.id}>
                {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas} ({k.siswa_aktif_count ?? 0})
              </option>
            ))}
          </select>
          <div className="inline-flex rounded border border-slate-300 overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setSortBy('nama')}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                sortBy === 'nama' ? 'bg-[#3B449B] text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Urut Abjad
            </button>
            <button
              type="button"
              onClick={() => setSortBy('rank')}
              className={`px-3 py-1.5 font-semibold cursor-pointer ${
                sortBy === 'rank' ? 'bg-[#3B449B] text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Urut Peringkat
            </button>
          </div>
        </div>
        <div className="text-[11px] text-slate-600">
          Nilai berwarna <span className="font-bold text-rose-700 bg-rose-50 px-1 rounded border border-rose-200">merah</span> menandakan di bawah KKM.
        </div>
      </div>

      <div className="bs-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="bs-table w-full text-[11px]">
            <thead>
              <tr>
                <th className="w-8 text-center">No</th>
                <th className="text-left min-w-[175px]">Nama Siswa</th>
                {(data?.mapels || []).map((m) => (
                  <th key={m.id} className="text-center min-w-[54px] px-1" title={`${m.nama_mapel} (KKM ${m.kkm})`}>
                    <div className="font-mono font-bold">{m.kode_mapel || m.nama_mapel.slice(0, 5)}</div>
                    <div className="text-[9px] font-normal text-slate-400">K:{m.kkm}</div>
                  </th>
                ))}
                <th className="text-right min-w-[58px]">Jml</th>
                <th className="text-right min-w-[56px]">Rata²</th>
                <th className="text-center w-12">Rank</th>
                <th className="text-center min-w-[66px]" title="Sakit / Izin / Alpa">S/I/A</th>
                <th className="text-center min-w-[96px]">Rapor</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={(data?.mapels.length || 0) + 7} className="text-center py-8 text-slate-500">
                    Memuat matriks leger nilai...
                  </td>
                </tr>
              ) : sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={(data?.mapels.length || 0) + 7} className="text-center py-10 text-slate-500">
                    Belum ada siswa aktif pada rombel ini.
                  </td>
                </tr>
              ) : (
                <>
                  {sortedRows.map((r, idx) => (
                    <tr key={r.siswa_id}>
                      <td className="text-center font-mono text-slate-500">{idx + 1}</td>
                      <td>
                        <div className="font-semibold text-slate-900 truncate max-w-[195px]">{r.nama}</div>
                        <div className="text-[9px] font-mono text-slate-400">{r.nis || r.nisn || '-'}</div>
                      </td>
                      {(data?.mapels || []).map((m) => {
                        const sc = r.scores[m.id];
                        const val = sc?.nilai_akhir;
                        const low = val !== null && val !== undefined && val < sc.kkm;
                        return (
                          <td
                            key={m.id}
                            className={`text-center font-mono px-1 ${
                              low ? 'bg-rose-50 text-rose-700 font-bold' : val !== null && val !== undefined ? 'text-slate-800' : 'text-slate-300'
                            }`}
                          >
                            {val !== null && val !== undefined ? val : '–'}
                          </td>
                        );
                      })}
                      <td className="text-right font-mono font-semibold text-slate-800">
                        {r.filledCount > 0 ? r.totalNilai : '-'}
                      </td>
                      <td className="text-right font-mono font-bold text-[#3B449B]">
                        {r.filledCount > 0 ? r.rataRata.toFixed(1) : '-'}
                      </td>
                      <td className="text-center">
                        {r.peringkat > 0 ? (
                          <span
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-mono font-bold text-[10px] ${
                              r.peringkat <= 3
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {r.peringkat <= 3 && <Medal className="w-2.5 h-2.5" />}
                            {r.peringkat}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="text-center font-mono text-[10px] text-slate-600">
                        {r.presensi.s}/{r.presensi.i}/
                        <span className={r.presensi.a >= 3 ? 'text-rose-700 font-bold' : ''}>{r.presensi.a}</span>
                      </td>
                      <td className="text-center">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreview({ id: r.siswa_id, nama: r.nama, nis: r.nis })}
                            className="p-1 rounded border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                            title="Cetak Rapor PDF"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenRapor(r.siswa_id)}
                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title="Edit Catatan Rapor"
                          >
                            Catatan
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {data && data.mapels.length > 0 && (
                    <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                      <td colSpan={2} className="text-right text-[10px] uppercase text-slate-600">
                        Rata-Rata Kelas
                      </td>
                      {data.mapels.map((m) => (
                        <td key={m.id} className="text-center font-mono text-[#3B449B]">
                          {data.mapelAverages[m.id] !== null && data.mapelAverages[m.id] !== undefined
                            ? data.mapelAverages[m.id]
                            : '–'}
                        </td>
                      ))}
                      <td colSpan={5} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <RaporPdfModal
        siswaId={preview?.id || null}
        siswaNama={preview?.nama}
        nis={preview?.nis}
        activeTahun={activeTahun}
        activeSemester={activeSemester}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}

// ============================================================================
// 5. EDITOR CATATAN RAPOR & CETAK PDF (nilai_rapor)
// ============================================================================
const EMPTY_CATATAN: RaporCatatanData = {
  sikap_spiritual: 'Baik — Taat beribadah, berdoa sebelum dan sesudah belajar, serta menjaga adab.',
  sikap_sosial: 'Baik — Disiplin, santun, jujur, dan mampu bekerja sama dengan teman.',
  ekskul: [],
  prestasi_text: '',
  sakit_override: null,
  izin_override: null,
  alpa_override: null,
  catatan_wali: '',
  keputusan: '',
  tanggal_rapor: new Date().toISOString().slice(0, 10),
};

export function PenilaianRaporView({
  user,
  activeJenjang,
  activeTahun,
  activeSemester,
  initialSiswaId,
  onClearInitialSiswa,
  onChanged,
  onNavigate,
}: {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
  initialSiswaId?: number | null;
  onClearInitialSiswa?: () => void;
  onChanged?: () => void;
  onNavigate?: (menu: MenuKey) => void;
}) {
  const editable = canWritePenilaian(user);
  const [siswaList, setSiswaList] = useState<SiswaRow[]>([]);
  const [kelasList, setKelasList] = useState<SantriKelasRow[]>([]);
  const [fKelas, setFKelas] = useState('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(initialSiswaId || null);

  const [form, setForm] = useState<RaporCatatanData>(EMPTY_CATATAN);
  const [presAuto, setPresAuto] = useState({ hadir: 0, sakit: 0, izin: 0, alpa: 0 });
  const [gradeStats, setGradeStats] = useState({ filled: 0, avg: 0, belumTuntas: 0 });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preflightRefresh, setPreflightRefresh] = useState(0);

  useEffect(() => {
    if (initialSiswaId) {
      setSelectedId(initialSiswaId);
      onClearInitialSiswa?.();
    }
  }, [initialSiswaId]);

  const reloadSiswaAndKelas = () => {
    Promise.all([
      apiFetch<SantriKelasRow[]>(withJenjang('/api/santri')),
      apiFetch<SiswaRow[]>(withJenjang('/api/siswa?status=AKTIF')),
    ])
      .then(([kRows, sRows]) => {
        setKelasList(kRows.filter((k) => k.aktif !== 0));
        setSiswaList(sRows);
        if (!initialSiswaId && sRows.length > 0) {
          setSelectedId((prev) => (prev && sRows.some((s) => s.id === prev) ? prev : sRows[0].id));
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    reloadSiswaAndKelas();
  }, [activeJenjang.id, activeTahun]);

  const loadCatatan = async (sid: number | null) => {
    if (!sid) return;
    setLoading(true);
    try {
      const res = await apiFetch<{
        presensiAuto: typeof presAuto;
        gradeStats: typeof gradeStats;
        catatan: RaporCatatanData;
      }>(withJenjang(`/api/penilaian/rapor/catatan?siswaId=${sid}`));
      setPresAuto(res.presensiAuto);
      setGradeStats(res.gradeStats);
      setForm(res.catatan);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal memuat catatan rapor.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatatan(selectedId);
  }, [selectedId, activeSemester, activeTahun, activeJenjang.id]);

  const filteredSiswa = useMemo(() => {
    const q = query.trim().toLowerCase();
    return siswaList
      .filter((s) => (!fKelas || String(s.kelas_id) === fKelas))
      .filter((s) => (!q || [s.nama, s.nis, s.nisn, s.nama_kelas].some((v) => String(v || '').toLowerCase().includes(q))))
      .slice(0, 80);
  }, [siswaList, fKelas, query]);

  const selectedSiswa = useMemo(
    () => siswaList.find((s) => s.id === selectedId) || null,
    [siswaList, selectedId]
  );

  const addEkskul = () => {
    setForm((prev) => ({
      ...prev,
      ekskul: [...prev.ekskul, { nama: '', predikat: 'B', keterangan: 'Aktif mengikuti kegiatan' }],
    }));
  };

  const updateEkskul = (idx: number, field: 'nama' | 'predikat' | 'keterangan', val: string) => {
    setForm((prev) => ({
      ...prev,
      ekskul: prev.ekskul.map((it, i) => (i === idx ? { ...it, [field]: val } : it)),
    }));
  };

  const removeEkskul = (idx: number) => {
    setForm((prev) => ({ ...prev, ekskul: prev.ekskul.filter((_, i) => i !== idx) }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setSaving(true);
    setMsg(null);
    try {
      await apiFetch(withJenjang('/api/penilaian/rapor/catatan'), {
        method: 'PUT',
        body: JSON.stringify({
          tahun: activeTahun,
          semester: activeSemester,
          siswa_id: selectedId,
          ...form,
        }),
      });
      setMsg({ type: 'ok', text: `Catatan rapor ${selectedSiswa?.nama || ''} berhasil disimpan.` });
      onChanged?.();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal menyimpan catatan rapor.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!selectedSiswa) return;
    const safeName = selectedSiswa.nama.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeNis = (selectedSiswa.nis || String(selectedSiswa.id)).replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      await downloadAuthFile(
        withJenjang(`/api/penilaian/rapor/${selectedSiswa.id}/pdf?download=1`),
        `Rapor_${safeName}_${safeNis}_${activeTahun}_${activeSemester}.pdf`
      );
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Gagal mengunduh rapor PDF.' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Catatan Wali Kelas & Cetak Rapor PDF</h1>
          <p className="text-xs text-slate-600">
            Unit <span className="font-semibold text-slate-800">{activeJenjang.nama_singkat}</span> · TA {activeTahun}/{activeTahun + 1} · Semester{' '}
            <span className="font-semibold text-[#3B449B]">{activeSemester === 'GENAP' ? 'Genap' : 'Ganjil'}</span>
          </p>
        </div>
        {selectedSiswa && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-bold bg-[#3B449B] text-white hover:bg-[#2F3782] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Pratinjau / Cetak Rapor PDF
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[#15803D] text-white hover:bg-emerald-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh PDF
            </button>
          </div>
        )}
      </div>

      {msg && (
        <div
          className={`rounded-md px-3.5 py-2.5 text-xs border flex items-center justify-between gap-2 ${
            msg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
          <button type="button" onClick={() => setMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <PreFlightCheckPanel
        scope="AKADEMIK"
        compact
        refreshKey={`${activeJenjang.id}-${activeTahun}-${activeSemester}-${preflightRefresh}`}
        onNavigate={onNavigate}
        onFixed={() => {
          reloadSiswaAndKelas();
          setPreflightRefresh((n) => n + 1);
          onChanged?.();
        }}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Student List */}
        <div className="bs-card lg:col-span-4 flex flex-col overflow-hidden">
          <div className="bs-card-header space-y-2">
            <div className="font-bold text-xs uppercase text-slate-700">Pilih Peserta Didik</div>
            <select
              value={fKelas}
              onChange={(e) => setFKelas(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
            >
              <option value="">Semua Rombel</option>
              {kelasList.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.tingkat ? `${k.tingkat} - ` : ''}{k.nama_kelas}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama atau NIS..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs"
              />
            </div>
          </div>
          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {filteredSiswa.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">Siswa tidak ditemukan.</div>
            ) : (
              filteredSiswa.map((s) => {
                const act = s.id === selectedId;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedId(s.id)}
                    className={`w-full text-left px-3.5 py-2.5 text-xs cursor-pointer ${
                      act ? 'bg-indigo-50 border-l-4 border-l-[#3B449B]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className={`font-semibold truncate ${act ? 'text-[#3B449B]' : 'text-slate-900'}`}>{s.nama}</div>
                    <div className="text-[10px] text-slate-500 flex justify-between mt-0.5">
                      <span>{s.nama_kelas || 'Tanpa Rombel'}</span>
                      <span className="font-mono">{s.nis || s.nisn || ''}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Catatan Form */}
        <form onSubmit={handleSave} className="bs-card lg:col-span-8 overflow-hidden flex flex-col">
          <div className="bs-card-header flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[#3B449B]" />
              <span className="font-bold text-xs uppercase text-slate-700">
                {selectedSiswa ? `Rapor: ${selectedSiswa.nama} (${selectedSiswa.nama_kelas || '-'})` : 'Pilih Siswa'}
              </span>
            </div>
            {selectedSiswa && (
              <div className="flex items-center gap-2 text-[11px] font-mono">
                <span className="px-2 py-0.5 rounded bg-indigo-50 text-[#3B449B] border border-indigo-200 font-bold">
                  {gradeStats.filled} mapel · Rata² {gradeStats.avg.toFixed(1)}
                </span>
                {gradeStats.belumTuntas > 0 && (
                  <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                    {gradeStats.belumTuntas} &lt; KKM
                  </span>
                )}
              </div>
            )}
          </div>

          {!selectedSiswa ? (
            <div className="p-10 text-center text-xs text-slate-500">Pilih siswa di panel sebelah kiri.</div>
          ) : loading ? (
            <div className="p-10 text-center text-xs text-slate-500">Memuat data rapor siswa...</div>
          ) : (
            <div className="p-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Sikap Spiritual</label>
                  <textarea
                    rows={2}
                    disabled={!editable}
                    value={form.sikap_spiritual}
                    onChange={(e) => setForm({ ...form, sikap_spiritual: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Sikap Sosial</label>
                  <textarea
                    rows={2}
                    disabled={!editable}
                    value={form.sikap_sosial}
                    onChange={(e) => setForm({ ...form, sikap_sosial: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* Ekstrakurikuler */}
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Kegiatan Ekstrakurikuler</span>
                  {editable && (
                    <button
                      type="button"
                      onClick={addEkskul}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-white border border-indigo-200 text-[#3B449B] hover:bg-indigo-50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Tambah Ekskul
                    </button>
                  )}
                </div>
                {form.ekskul.length === 0 ? (
                  <div className="text-[11px] text-slate-500 italic">Belum ada ekstrakurikuler (opsional, mis. Pramuka, Hadroh, Qiro'ah, PMR).</div>
                ) : (
                  form.ekskul.map((ek, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        disabled={!editable}
                        value={ek.nama}
                        onChange={(e) => updateEkskul(idx, 'nama', e.target.value)}
                        placeholder="Nama kegiatan"
                        className="sm:col-span-4 px-2 py-1 rounded border border-slate-300 bg-white"
                      />
                      <select
                        disabled={!editable}
                        value={ek.predikat}
                        onChange={(e) => updateEkskul(idx, 'predikat', e.target.value)}
                        className="sm:col-span-2 px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                      >
                        <option value="A">A (Sangat Baik)</option>
                        <option value="B">B (Baik)</option>
                        <option value="C">C (Cukup)</option>
                      </select>
                      <input
                        type="text"
                        disabled={!editable}
                        value={ek.keterangan}
                        onChange={(e) => updateEkskul(idx, 'keterangan', e.target.value)}
                        placeholder="Keterangan singkat"
                        className="sm:col-span-5 px-2 py-1 rounded border border-slate-300 bg-white"
                      />
                      {editable && (
                        <button
                          type="button"
                          onClick={() => removeEkskul(idx)}
                          className="sm:col-span-1 p-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 justify-self-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Kehadiran (Auto + Optional Override) */}
              <div className="border border-slate-200 rounded-md p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="font-bold text-slate-800">Ketidakhadiran di Rapor (Kosongkan = Pakai Otomatis dari Presensi)</span>
                  <span className="text-[11px] font-mono text-slate-600">
                    Otomatis: S={presAuto.sakit}, I={presAuto.izin}, A={presAuto.alpa}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Sakit (hari)</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      disabled={!editable}
                      value={form.sakit_override ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, sakit_override: e.target.value === '' ? null : Number(e.target.value) })
                      }
                      placeholder={`Auto (${presAuto.sakit})`}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Izin (hari)</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      disabled={!editable}
                      value={form.izin_override ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, izin_override: e.target.value === '' ? null : Number(e.target.value) })
                      }
                      placeholder={`Auto (${presAuto.izin})`}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Alpa (hari)</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      disabled={!editable}
                      value={form.alpa_override ?? ''}
                      onChange={(e) =>
                        setForm({ ...form, alpa_override: e.target.value === '' ? null : Number(e.target.value) })
                      }
                      placeholder={`Auto (${presAuto.alpa})`}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Prestasi Siswa (Opsional)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={form.prestasi_text}
                  onChange={(e) => setForm({ ...form, prestasi_text: e.target.value })}
                  placeholder="mis. Juara 1 MHQ Tingkat Kecamatan 2026"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Catatan Wali Kelas</label>
                <textarea
                  rows={3}
                  disabled={!editable}
                  value={form.catatan_wali}
                  onChange={(e) => setForm({ ...form, catatan_wali: e.target.value })}
                  placeholder="Tulis motivasi & evaluasi perkembangan belajar siswa..."
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 disabled:bg-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Keputusan Rapor</label>
                  <select
                    disabled={!editable}
                    value={form.keputusan}
                    onChange={(e) => setForm({ ...form, keputusan: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white disabled:bg-slate-100"
                  >
                    <option value="">-- Tanpa Kotak Keputusan --</option>
                    <option value="LANJUT">Lanjut ke Semester Berikutnya</option>
                    <option value="NAIK_KELAS">NAIK KELAS</option>
                    <option value="TINGGAL_KELAS">TINGGAL KELAS</option>
                    <option value="LULUS">LULUS</option>
                    <option value="TIDAK_LULUS">BELUM LULUS</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Titi Mangsa Rapor</label>
                  <input
                    type="date"
                    disabled={!editable}
                    value={(form.tanggal_rapor || '').slice(0, 10)}
                    onChange={(e) => setForm({ ...form, tanggal_rapor: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-mono disabled:bg-slate-100"
                  />
                </div>
              </div>

              {editable && (
                <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-bold bg-[#15803D] text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Menyimpan...' : 'Simpan Catatan Rapor'}
                  </button>
                </div>
              )}
            </div>
          )}
        </form>
      </div>

      <RaporPdfModal
        siswaId={previewOpen && selectedSiswa ? selectedSiswa.id : null}
        siswaNama={selectedSiswa?.nama}
        nis={selectedSiswa?.nis}
        activeTahun={activeTahun}
        activeSemester={activeSemester}
        onClose={() => setPreviewOpen(false)}
      />
    </div>
  );
}
