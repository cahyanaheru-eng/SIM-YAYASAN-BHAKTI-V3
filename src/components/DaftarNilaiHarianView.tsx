import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  ClipboardList,
  Download,
  AlertCircle,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import type { AuthUser, JenjangInfo, SemesterKode } from '../types';

interface DaftarNilaiHarianViewProps {
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  activeSemester: SemesterKode;
}

interface NilaiHarianSiswaRow {
  id: number;
  nis: string;
  nisn: string;
  nama: string;
  jenis_kelamin: string;
  status: string;
}

interface NilaiHarianKelasSheet {
  kelas_id: number;
  tingkat: string;
  nama_kelas: string;
  label: string;
  wali_kelas: string;
  siswa: NilaiHarianSiswaRow[];
}

interface NilaiHarianResponse {
  meta: {
    jenjang_id: number;
    kode: string;
    nama_lembaga: string;
    nama_yayasan: string;
    alamat: string;
    nama_kepala: string;
    tahun: number;
    semester: string;
    mapel: string;
    guru: string;
    extra_rows: number;
    blank_cols: number;
    include_all_status: boolean;
  };
  sheets: NilaiHarianKelasSheet[];
  allKelas: Array<{
    id: number;
    label: string;
    tingkat: string;
    nama_kelas: string;
    wali_kelas: string;
    jumlah_siswa: number;
  }>;
  guruOptions: Array<{
    id: number;
    nama: string;
    jabatan: string;
    mapel_diampu: string;
  }>;
}

const BLANK_COLS = [0, 1, 2, 3, 4];

function safeFileSlug(raw: string): string {
  return String(raw || 'UNIT')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'UNIT';
}

export default function DaftarNilaiHarianView({
  activeJenjang,
  activeTahun,
  activeSemester,
}: DaftarNilaiHarianViewProps) {
  const [data, setData] = useState<NilaiHarianResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);

  const [selectedKelasId, setSelectedKelasId] = useState<number>(0);
  const [printAllMode, setPrintAllMode] = useState(false);
  const [semester, setSemester] = useState<SemesterKode>(activeSemester);
  const [mapel, setMapel] = useState('');
  const [guru, setGuru] = useState('');
  const [extraRows, setExtraRows] = useState<number>(0);
  const [includeAllStatus, setIncludeAllStatus] = useState(false);

  useEffect(() => {
    setSemester(activeSemester);
  }, [activeSemester]);

  useEffect(() => {
    setSelectedKelasId(0);
    setPrintAllMode(false);
  }, [activeJenjang.id, activeTahun]);

  const buildQuery = useCallback(
    (overrideAll?: boolean) => {
      const p = new URLSearchParams();
      p.set('tahun', String(activeTahun));
      p.set('semester', semester);
      const isAll = overrideAll !== undefined ? overrideAll : printAllMode;
      if (isAll) {
        p.set('all_classes', '1');
      } else if (selectedKelasId > 0) {
        p.set('kelas_id', String(selectedKelasId));
      }
      if (mapel.trim()) p.set('mapel', mapel.trim());
      if (guru.trim()) p.set('guru', guru.trim());
      if (extraRows > 0) p.set('extra_rows', String(extraRows));
      if (includeAllStatus) p.set('include_all_status', '1');
      return p.toString();
    },
    [activeTahun, semester, printAllMode, selectedKelasId, mapel, guru, extraRows, includeAllStatus]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQuery();
      const res = await apiFetch<NilaiHarianResponse>(
        withJenjang(`/api/akademik/daftar-nilai-harian?${qs}`)
      );
      setData(res);
      if (!printAllMode && selectedKelasId === 0 && res.allKelas.length > 0) {
        setSelectedKelasId(res.allKelas[0].id);
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat daftar siswa per kelas.');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, printAllMode, selectedKelasId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDownload = async (format: 'excel' | 'pdf', allClasses: boolean) => {
    const key = `${format}_${allClasses ? 'all' : 'one'}`;
    setDownloading(key);
    setError('');
    try {
      const qs = buildQuery(allClasses);
      const url = withJenjang(`/api/akademik/daftar-nilai-harian/${format}?${qs}`);
      const selectedLabel = allClasses
        ? 'Semua_Kelas'
        : safeFileSlug(data?.allKelas.find((k) => k.id === selectedKelasId)?.nama_kelas || 'Kelas');
      const ext = format === 'excel' ? 'xlsx' : 'pdf';
      const suffix = format === 'pdf' ? '_F4' : '';
      const filename = `Daftar_Nilai_Harian_${safeFileSlug(activeJenjang.kode)}_${selectedLabel}_${activeTahun}${suffix}.${ext}`;
      await downloadAuthFile(url, filename);
    } catch (e: any) {
      setError(e?.message || `Gagal mengunduh file ${format.toUpperCase()}.`);
    } finally {
      setDownloading(null);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const totalSiswaDitampilkan = useMemo(
    () => (data?.sheets || []).reduce((acc, sh) => acc + sh.siswa.length, 0),
    [data]
  );

  const selectedKelasLabel = useMemo(() => {
    if (printAllMode) return `Semua Kelas (${data?.sheets.length || 0} kelas)`;
    return data?.sheets[0]?.label || 'Pilih Kelas';
  }, [printAllMode, data]);

  return (
    <div className="space-y-4">
      {/* Header & Controls (Hidden when printing directly) */}
      <div className="no-print space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-[#3B449B]" />
              Daftar Siswa &amp; Format Nilai Harian — {activeJenjang.nama_singkat}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Unduh Excel/PDF per kelas atau cetak langsung dengan format <strong>No, NIS, Nama, Keterangan (5 kolom kosong ke kanan)</strong> untuk input nilai harian guru.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              disabled={loading || !data || data.sheets.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2E3680] text-white text-xs font-semibold rounded shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-4 h-4" /> Print Langsung
            </button>
            <button
              type="button"
              onClick={() => handleDownload('excel', false)}
              disabled={loading || !data || data.allKelas.length === 0 || Boolean(downloading)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {downloading === 'excel_one' ? 'Menyiapkan...' : 'Excel Kelas Ini'}
            </button>
            <button
              type="button"
              onClick={() => handleDownload('excel', true)}
              disabled={loading || !data || data.allKelas.length === 0 || Boolean(downloading)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-[#15803D] border border-emerald-300 text-xs font-semibold rounded disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading === 'excel_all' ? 'Menyiapkan...' : 'Excel Semua Kelas'}
            </button>
            <button
              type="button"
              onClick={() => handleDownload('pdf', printAllMode)}
              disabled={loading || !data || data.allKelas.length === 0 || Boolean(downloading)}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-semibold rounded disabled:opacity-50 cursor-pointer"
            >
              <FileText className="w-4 h-4 text-red-600" />
              {downloading === 'pdf_one' || downloading === 'pdf_all' ? 'Menyiapkan...' : 'PDF (F4)'}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md flex items-center gap-2 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Filter Panel */}
        <div className="bs-card p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Pilih Kelas / Rombel</label>
              <select
                value={printAllMode ? '__ALL__' : String(selectedKelasId)}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__ALL__') {
                    setPrintAllMode(true);
                  } else {
                    setPrintAllMode(false);
                    setSelectedKelasId(Number(val));
                  }
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                {data?.allKelas.length === 0 && <option value="0">-- Belum Ada Kelas --</option>}
                {(data?.allKelas || []).map((k) => (
                  <option key={k.id} value={String(k.id)}>
                    {k.label} ({k.jumlah_siswa} siswa)
                  </option>
                ))}
                {(data?.allKelas?.length || 0) > 1 && (
                  <option value="__ALL__">Semua Kelas ({data?.allKelas.length} kelas — 1 halaman/kelas)</option>
                )}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Semester</label>
              <select
                value={semester}
                onChange={(e) => setSemester(e.target.value as SemesterKode)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="GANJIL">Ganjil</option>
                <option value="GENAP">Genap</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Mata Pelajaran (Opsional)</label>
              <input
                value={mapel}
                onChange={(e) => setMapel(e.target.value)}
                placeholder="Kosongkan untuk tulis tangan"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Guru Pengampu (Opsional)</label>
              <input
                list="guru-nilai-harian-list"
                value={guru}
                onChange={(e) => setGuru(e.target.value)}
                placeholder="Pilih atau ketik nama guru"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
              <datalist id="guru-nilai-harian-list">
                {(data?.guruOptions || []).map((g) => (
                  <option key={g.id} value={g.nama}>
                    {g.mapel_diampu || g.jabatan}
                  </option>
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Baris Kosong Tambahan</label>
              <select
                value={extraRows}
                onChange={(e) => setExtraRows(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value={0}>0 baris (sesuai jumlah siswa)</option>
                <option value={3}>+ 3 baris cadangan</option>
                <option value={5}>+ 5 baris cadangan</option>
                <option value={10}>+ 10 baris cadangan</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAllStatus}
                  onChange={(e) => setIncludeAllStatus(e.target.checked)}
                />
                Tampilkan juga siswa non-aktif/pindah/lulus
              </label>
              <span className="text-slate-500">
                Pratinjau: <strong className="text-slate-800">{selectedKelasLabel}</strong> ·{' '}
                <strong className="text-slate-800">{totalSiswaDitampilkan} siswa</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
            </button>
          </div>
        </div>
      </div>

      {/* Printable Preview Sheet(s) */}
      {loading ? (
        <div className="bs-card p-10 text-center text-xs text-slate-500 no-print">
          Memuat daftar siswa per kelas...
        </div>
      ) : !data || data.allKelas.length === 0 ? (
        <div className="bs-card p-10 text-center text-sm text-slate-600 no-print">
          Belum ada data Kelas / Rombel aktif pada {activeJenjang.nama_singkat} tahun ajaran {activeTahun}/{activeTahun + 1}.
          Silakan tambahkan kelas &amp; siswa terlebih dahulu di menu <strong>Kelas &amp; Rombel</strong> atau <strong>Input Cepat</strong>.
        </div>
      ) : (
        <div className="space-y-6 print:space-y-0">
          {data.sheets.map((ks, sheetIdx) => {
            const totalRows = ks.siswa.length + extraRows;
            return (
              <section
                key={ks.kelas_id}
                className={`bg-white border border-slate-300 rounded-md shadow-xs p-6 sm:p-8 print:border-0 print:rounded-none print:shadow-none print:p-2 ${
                  sheetIdx > 0 ? 'print:break-before-page' : ''
                }`}
              >
                {/* Sheet Header / Kop Text */}
                <div className="text-center border-b-2 border-slate-900 pb-2.5 mb-3">
                  <div className="text-sm sm:text-base font-bold text-slate-900 uppercase tracking-wide">
                    {data.meta.nama_lembaga}
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-[#3B449B] print:text-slate-900 uppercase tracking-wide mt-0.5">
                    Daftar Siswa &amp; Format Nilai Harian
                  </div>
                  {data.meta.alamat && (
                    <div className="text-[11px] text-slate-600 mt-0.5">{data.meta.alamat}</div>
                  )}
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1 text-xs text-slate-900 mb-3">
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Kelas / Rombel</span>
                    <span>: {ks.label}</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Tahun Ajaran</span>
                    <span>: {activeTahun}/{activeTahun + 1} ({semester})</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Wali Kelas</span>
                    <span>: {ks.wali_kelas || '..............................'}</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Mata Pelajaran</span>
                    <span>: {mapel.trim() || '..............................'}</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Jumlah Siswa</span>
                    <span>: {ks.siswa.length} siswa</span>
                  </div>
                  <div className="flex gap-2">
                    <span className="font-semibold w-28 shrink-0">Guru Pengampu</span>
                    <span>: {guru.trim() || '..............................'}</span>
                  </div>
                </div>

                {/* Main Grade Table: No | NIS | Nama | Keterangan (5 blank columns to the right) */}
                <div className="overflow-x-auto print:overflow-visible">
                  <table className="w-full border-collapse text-xs text-slate-900">
                    <thead>
                      <tr>
                        <th
                          rowSpan={2}
                          className="border border-slate-700 bg-slate-200 px-2 py-2 text-center font-bold w-10"
                        >
                          No
                        </th>
                        <th
                          rowSpan={2}
                          className="border border-slate-700 bg-slate-200 px-2 py-2 text-center font-bold w-36"
                        >
                          NIS
                        </th>
                        <th
                          rowSpan={2}
                          className="border border-slate-700 bg-slate-200 px-3 py-2 text-center font-bold min-w-[200px]"
                        >
                          Nama
                        </th>
                        <th
                          colSpan={5}
                          className="border border-slate-700 bg-slate-200 px-2 py-1.5 text-center font-bold"
                        >
                          Keterangan
                        </th>
                      </tr>
                      <tr>
                        {BLANK_COLS.map((cIdx) => (
                          <th
                            key={cIdx}
                            className="border border-slate-700 bg-slate-50 h-7 w-16 sm:w-20"
                            aria-label={`Kolom nilai kosong ${cIdx + 1}`}
                          />
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {totalRows === 0 ? (
                        <tr>
                          <td
                            colSpan={8}
                            className="border border-slate-700 px-3 py-6 text-center italic text-slate-500"
                          >
                            Belum ada siswa aktif pada kelas ini.
                          </td>
                        </tr>
                      ) : (
                        Array.from({ length: totalRows }).map((_, idx) => {
                          const s = ks.siswa[idx];
                          return (
                            <tr key={s ? s.id : `extra-${idx}`} className={s && idx % 2 === 1 ? 'bg-slate-50/60 print:bg-white' : ''}>
                              <td className="border border-slate-700 px-2 py-1.5 text-center tabular-nums h-7">
                                {s ? idx + 1 : ''}
                              </td>
                              <td className="border border-slate-700 px-2 py-1.5 text-center font-mono text-[11px] whitespace-nowrap h-7">
                                {s ? s.nis || '-' : ''}
                              </td>
                              <td className="border border-slate-700 px-2.5 py-1.5 text-left h-7">
                                {s ? s.nama : ''}
                              </td>
                              {BLANK_COLS.map((cIdx) => (
                                <td key={cIdx} className="border border-slate-700 px-1 py-1.5 h-7" />
                              ))}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Signature Block */}
                <div className="grid grid-cols-2 gap-8 mt-6 text-xs text-slate-900 break-inside-avoid">
                  <div className="text-center">
                    <div>Mengetahui,</div>
                    <div className="font-bold">Kepala Madrasah / Sekolah</div>
                    <div className="h-14" />
                    <div className={`font-bold ${data.meta.nama_kepala ? 'underline' : ''}`}>
                      {data.meta.nama_kepala || '( .................................... )'}
                    </div>
                  </div>
                  <div className="text-center">
                    <div>..................., {activeTahun}</div>
                    <div className="font-bold">Guru Pengampu</div>
                    <div className="h-14" />
                    <div className={`font-bold ${guru.trim() ? 'underline' : ''}`}>
                      {guru.trim() || '( .................................... )'}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
