import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Coins,
  DoorOpen,
  Layers,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatRupiah } from '../lib/format';
import type {
  AuthUser,
  JenjangInfo,
  SemesterKode,
  TahunAjaranRow,
  TahunAjaranWizardPreview,
  TahunAjaranWizardUnitResult,
} from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  user: AuthUser;
  activeTahun: number;
  activeJenjang?: JenjangInfo;
  tahunList: TahunAjaranRow[];
  onCompleted: (toTahun: number, semester: SemesterKode) => Promise<void> | void;
}

export default function TahunAjaranWizardModal({
  open,
  onClose,
  user,
  activeTahun,
  activeJenjang,
  tahunList,
  onCompleted,
}: Props) {
  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fromTahun, setFromTahun] = useState<number>(activeTahun);
  const [toTahun, setToTahun] = useState<number>(activeTahun + 1);
  const [tahunAjaranLabel, setTahunAjaranLabel] = useState<string>(`${activeTahun + 1}/${activeTahun + 2}`);
  const [semester, setSemester] = useState<SemesterKode>('GANJIL');
  const [scope, setScope] = useState<'ACTIVE_UNIT' | 'ALL_UNITS'>('ACTIVE_UNIT');
  const [isDefault, setIsDefault] = useState(false);

  const [options, setOptions] = useState({
    copy_rombel: true,
    copy_mapel: true,
    copy_tarif_iuran: true,
    copy_draft_anggaran: false,
    copy_ustadz: true,
    copy_siswa: false,
    issue_sk_massal: true,
  });

  const [skOptions, setSkOptions] = useState({
    tanggal_sk: `${activeTahun + 1}-07-01`,
    tmt_mulai: `${activeTahun + 1}-07-01`,
    berlaku_sampai: `30 Juni ${activeTahun + 2}`,
    nomor_surat_usulan: '',
    nomor_sk_prefix: '',
  });

  const [preview, setPreview] = useState<TahunAjaranWizardPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<TahunAjaranWizardUnitResult[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setFromTahun(activeTahun);
    const nextYr = activeTahun + 1;
    setToTahun(nextYr);
    setTahunAjaranLabel(`${nextYr}/${nextYr + 1}`);
    setSkOptions({
      tanggal_sk: `${nextYr}-07-01`,
      tmt_mulai: `${nextYr}-07-01`,
      berlaku_sampai: `30 Juni ${nextYr + 1}`,
      nomor_surat_usulan: '',
      nomor_sk_prefix: '',
    });
    setResults(null);
    setError('');
  }, [open, activeTahun]);

  const loadPreview = async () => {
    if (!Number.isInteger(fromTahun) || !Number.isInteger(toTahun) || fromTahun === toTahun) {
      setError('Tahun sumber dan tahun tujuan harus berbeda.');
      return false;
    }
    setLoadingPreview(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        from_tahun: String(fromTahun),
        to_tahun: String(toTahun),
        scope,
      });
      const data = await apiFetch<TahunAjaranWizardPreview>(`/api/tahun-ajaran/wizard-preview?${qs.toString()}`);
      setPreview(data);
      return true;
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat pratinjau data tahun ajaran.');
      return false;
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleGoStep2 = async () => {
    const ok = await loadPreview();
    if (ok) setStep(2);
  };

  const handleExecute = async () => {
    setExecuting(true);
    setError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        results: TahunAjaranWizardUnitResult[];
      }>('/api/tahun-ajaran/wizard-setup', {
        method: 'POST',
        body: JSON.stringify({
          from_tahun: fromTahun,
          to_tahun: toTahun,
          tahun_ajaran: tahunAjaranLabel,
          semester,
          is_default: isDefault,
          scope,
          options,
          sk_options: options.issue_sk_massal ? skOptions : undefined,
        }),
      });
      setResults(res.results || []);
      setStep(3);
    } catch (e: any) {
      setError(e?.message || 'Gagal menjalankan Wizard Tahun Ajaran Baru.');
    } finally {
      setExecuting(false);
    }
  };

  if (!open) return null;

  const totals = (preview?.units || []).reduce(
    (acc, u) => ({
      rombel: acc.rombel + u.source.rombel,
      mapel: acc.mapel + u.source.mapel,
      iuran: acc.iuran + u.source.iuran_jenis,
      alokasiCount: acc.alokasiCount + u.source.alokasi_count,
      alokasiTotal: acc.alokasiTotal + u.source.alokasi_total,
      ustadz: acc.ustadz + u.source.ustadz_aktif,
      siswa: acc.siswa + u.source.siswa_aktif,
    }),
    { rombel: 0, mapel: 0, iuran: 0, alokasiCount: 0, alokasiTotal: 0, ustadz: 0, siswa: 0 }
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[90vh] flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-[#3B449B]" />
              Wizard Persiapan Tahun Ajaran Baru &amp; SK Massal
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Salin rombel, mata pelajaran, tarif iuran, draf anggaran, guru/siswa, dan terbitkan SK pengangkatan dalam satu alur terstruktur.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded"
            aria-label="Tutup Wizard"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 text-xs">
          {[
            { num: 1 as const, label: '1. Periode & Cakupan' },
            { num: 2 as const, label: '2. Pilih Komponen & SK Massal' },
            { num: 3 as const, label: '3. Ringkasan Hasil' },
          ].map((s, idx) => (
            <React.Fragment key={s.num}>
              <div
                className={`px-2.5 py-1 rounded font-semibold ${
                  step === s.num
                    ? 'bg-[#3B449B] text-white'
                    : step > s.num
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'text-slate-500 bg-white border border-slate-200'
                }`}
              >
                {s.label}
              </div>
              {idx < 2 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
            </React.Fragment>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Salin Referensi Dari Tahun</label>
                  <select
                    value={fromTahun}
                    onChange={(e) => setFromTahun(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white font-mono"
                  >
                    {tahunList.map((t) => (
                      <option key={t.id} value={t.tahun}>
                        TA {t.tahun_ajaran} ({t.tahun})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tahun Anggaran / Ajaran Tujuan</label>
                  <input
                    type="number"
                    min={2020}
                    max={2099}
                    value={toTahun}
                    onChange={(e) => {
                      const yr = Number(e.target.value);
                      setToTahun(yr);
                      if (Number.isInteger(yr) && yr >= 2020 && yr <= 2099) {
                        setTahunAjaranLabel(`${yr}/${yr + 1}`);
                        setSkOptions((prev) => ({
                          ...prev,
                          tanggal_sk: `${yr}-07-01`,
                          tmt_mulai: `${yr}-07-01`,
                          berlaku_sampai: `30 Juni ${yr + 1}`,
                        }));
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Label Tahun Ajaran</label>
                  <input
                    type="text"
                    value={tahunAjaranLabel}
                    onChange={(e) => setTahunAjaranLabel(e.target.value)}
                    placeholder="2027/2028"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Semester Awal yang Diaktifkan</label>
                  <select
                    value={semester}
                    onChange={(e) => setSemester(e.target.value as SemesterKode)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
                  >
                    <option value="GANJIL">Semester I — Ganjil (Juli – Desember)</option>
                    <option value="GENAP">Semester II — Genap (Januari – Juni)</option>
                  </select>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
                <div className="text-xs font-bold text-slate-800">Cakupan Lembaga / Unit</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label
                    className={`flex items-start gap-2.5 p-3 rounded border cursor-pointer bg-white ${
                      scope === 'ACTIVE_UNIT' ? 'border-[#3B449B] ring-1 ring-[#3B449B]/30' : 'border-slate-200'
                    }`}
                  >
                    <input
                      type="radio"
                      name="wizScope"
                      checked={scope === 'ACTIVE_UNIT'}
                      onChange={() => setScope('ACTIVE_UNIT')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-slate-900">
                        Hanya Unit Aktif ({activeJenjang?.nama_singkat || activeJenjang?.kode || 'Unit'})
                      </div>
                      <div className="text-slate-500 mt-0.5">Menyalin struktur &amp; draf hanya untuk unit yang sedang aktif dipilih.</div>
                    </div>
                  </label>
                  {isYayasan && (
                    <label
                      className={`flex items-start gap-2.5 p-3 rounded border cursor-pointer bg-white ${
                        scope === 'ALL_UNITS' ? 'border-[#3B449B] ring-1 ring-[#3B449B]/30' : 'border-slate-200'
                      }`}
                    >
                      <input
                        type="radio"
                        name="wizScope"
                        checked={scope === 'ALL_UNITS'}
                        onChange={() => setScope('ALL_UNITS')}
                        className="mt-0.5"
                      />
                      <div className="text-xs">
                        <div className="font-semibold text-slate-900">Seluruh Lembaga Yayasan (Serentak)</div>
                        <div className="text-slate-500 mt-0.5">Menyiapkan TA baru sekaligus untuk semua jenjang aktif di yayasan.</div>
                      </div>
                    </label>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                  />
                  <span>Jadikan Tahun Ajaran {toTahun} sebagai Tahun Default saat login</span>
                </label>
              </div>
            </div>
          )}

          {step === 2 && preview && (
            <div className="space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-800">Sumber: TA {fromTahun}</span>
                  <span className="mx-2 text-slate-400">&rarr;</span>
                  <span className="font-bold text-[#3B449B]">Tujuan: TA {toTahun} ({tahunAjaranLabel})</span>
                </div>
                <div className="text-slate-600 font-mono">
                  {preview.units.length} Unit · {preview.target_exists ? 'TA Sudah Terdaftar (Tambah Data Aman)' : 'TA Baru Akan Dibuat'}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_rombel}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_rombel: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><DoorOpen className="w-3.5 h-3.5 text-[#3B449B]" /> Struktur Rombel / Kelas</span>
                      <span className="font-mono text-slate-600">{totals.rombel} rombel</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">Menyalin tingkat, jurusan, ruangan, kapasitas &amp; kurikulum (jumlah siswa direset 0 jika siswa tidak disalin).</p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_mapel}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_mapel: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-[#3B449B]" /> Mata Pelajaran &amp; KKM</span>
                      <span className="font-mono text-slate-600">{totals.mapel} mapel</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">Menyalin kode mapel, kelompok, KKM, jam/minggu, dan pengampu sesuai kurikulum.</p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_tarif_iuran}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_tarif_iuran: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><Coins className="w-3.5 h-3.5 text-emerald-700" /> Tarif &amp; Jenis Iuran Non-BOS</span>
                      <span className="font-mono text-slate-600">{totals.iuran} jenis</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">Menyalin pos SPP, Syahriah, dan tarif standar agar penagihan tahun baru siap langsung dipakai.</p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_ustadz}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_ustadz: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-[#3B449B]" /> Master Guru / Ustadz Aktif</span>
                      <span className="font-mono text-slate-600">{totals.ustadz} guru</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">Menyalin identitas, jabatan, honor bulanan, dan berkas guru ke tahun ajaran baru.</p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_draft_anggaran}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_draft_anggaran: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-amber-700" /> Draf Anggaran (Pagu &amp; Pos RKAS/RKAM/RKB)</span>
                      <span className="font-mono text-slate-600">{totals.alokasiCount} pos · {formatRupiah(totals.alokasiTotal)}</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      Menyalin sebagai draf awal saja (bukan carryover otomatis BOSP; penyesuaian Juknis tetap diverifikasi di ARKAS/RKB).
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.copy_siswa}
                    onChange={(e) => setOptions((o) => ({ ...o, copy_siswa: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs flex-1">
                    <div className="font-bold text-slate-900 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-slate-700" /> Salin Siswa Aktif ke Rombel Sama</span>
                      <span className="font-mono text-slate-600">{totals.siswa} siswa</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">Opsional. Untuk kenaikan tingkat otomatis, gunakan menu Kenaikan Kelas &amp; Lulus.</p>
                  </div>
                </label>
              </div>

              {/* SK Massal Option Block */}
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-4 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={options.issue_sk_massal}
                    onChange={(e) => setOptions((o) => ({ ...o, issue_sk_massal: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <div className="text-xs">
                    <div className="font-bold text-emerald-950 flex items-center gap-1.5">
                      <Award className="w-4 h-4 text-emerald-800" />
                      Terbitkan SK Pengangkatan Massal untuk Guru/Ustadz yang Belum Memiliki SK di TA {toTahun}
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      Otomatis menerbitkan SK Yayasan (beserta SK Bendahara &amp; SK Operator Lembaga) dengan tanggal penetapan seragam.
                    </div>
                  </div>
                </label>

                {options.issue_sk_massal && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-emerald-200/70 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Tanggal Penetapan SK</label>
                      <input
                        type="date"
                        value={skOptions.tanggal_sk}
                        onChange={(e) => setSkOptions({ ...skOptions, tanggal_sk: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">TMT Mulai Berlaku</label>
                      <input
                        type="date"
                        value={skOptions.tmt_mulai}
                        onChange={(e) => setSkOptions({ ...skOptions, tmt_mulai: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Berlaku Sampai</label>
                      <input
                        type="text"
                        value={skOptions.berlaku_sampai}
                        onChange={(e) => setSkOptions({ ...skOptions, berlaku_sampai: e.target.value })}
                        placeholder={`30 Juni ${toTahun + 1}`}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Format Prefix Nomor SK (Opsional)</label>
                      <input
                        type="text"
                        value={skOptions.nomor_sk_prefix}
                        onChange={(e) => setSkOptions({ ...skOptions, nomor_sk_prefix: e.target.value })}
                        placeholder={`{NO}/YPS/SK/VII/${toTahun}`}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && results && (
            <div className="space-y-4">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="text-xs text-emerald-950">
                  <div className="font-bold text-sm">
                    Tahun Ajaran {tahunAjaranLabel} ({toTahun}) &amp; Semester {semester} Berhasil Disiapkan
                  </div>
                  <div className="text-emerald-800 mt-0.5">
                    Data referensi telah disalin tanpa mengganggu arsip tahun ajaran {fromTahun}.
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Lembaga</th>
                      <th className="px-3 py-2 text-right font-semibold">Rombel</th>
                      <th className="px-3 py-2 text-right font-semibold">Mapel</th>
                      <th className="px-3 py-2 text-right font-semibold">Tarif Iuran</th>
                      <th className="px-3 py-2 text-right font-semibold">Pos Anggaran</th>
                      <th className="px-3 py-2 text-right font-semibold">Guru</th>
                      <th className="px-3 py-2 text-right font-semibold">Siswa</th>
                      <th className="px-3 py-2 text-right font-semibold">SK Diterbitkan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {results.map((r) => (
                      <tr key={r.jenjang_id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {r.nama_singkat} <span className="font-mono text-slate-400">({r.kode})</span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.copied_rombel}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.copied_mapel}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.copied_iuran_jenis}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {r.copied_alokasi}
                          {r.copied_rk_draft > 0 ? ` (+${r.copied_rk_draft} draf)` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.copied_ustadz}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.copied_siswa}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-emerald-800">
                          {r.issued_sk_created + r.issued_sk_lembaga} SK
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div>
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                disabled={executing}
                className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-100 text-slate-700"
              >
                Kembali
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-100 text-slate-700"
            >
              {step === 3 ? 'Tutup' : 'Batal'}
            </button>

            {step === 1 && (
              <button
                type="button"
                onClick={handleGoStep2}
                disabled={loadingPreview}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {loadingPreview && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                Lanjut Pratinjau Data
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                onClick={handleExecute}
                disabled={executing}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {executing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                {executing ? 'Menjalankan Wizard...' : `Jalankan Setup TA ${toTahun}`}
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                onClick={async () => {
                  await onCompleted(toTahun, semester);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
              >
                Aktifkan TA {toTahun} Sekarang
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
