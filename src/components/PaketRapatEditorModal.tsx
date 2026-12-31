import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  X,
  Save,
  FileDown,
  FileText,
  Plus,
  Trash2,
  RotateCcw,
  UserPlus,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, withJenjang } from '../lib/api';
import type { LampiranKegiatanRow, PaketRapatDetail, PaketRapatKop, UstadzRow } from '../types';
import { ProtectedImage } from './ProtectedMedia';

interface PaketRapatProfilMeta {
  nama_madrasah?: string;
  nama_yayasan?: string;
  kop_surat_path?: string;
  logo_path?: string;
}

function AutoTextarea({
  value,
  onChange,
  disabled,
  className = '',
  placeholder = '',
  rows = 1,
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 18)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      value={value}
      disabled={disabled}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full resize-none overflow-hidden bg-transparent border-0 outline-none rounded-[2px] px-0.5 py-0 text-black placeholder:text-slate-300 transition-colors ${
        disabled ? 'cursor-default' : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-indigo-400 focus:bg-amber-50/70 focus:outline focus:outline-1 focus:outline-indigo-600'
      } ${className}`}
    />
  );
}

function InlineInput({
  value,
  onChange,
  disabled,
  className = '',
  placeholder = '',
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}) {
  return (
    <input
      type="text"
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full bg-transparent border-0 outline-none rounded-[2px] px-0.5 py-0 text-black placeholder:text-slate-300 transition-colors ${
        disabled ? 'cursor-default' : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-indigo-400 focus:bg-amber-50/70 focus:outline focus:outline-1 focus:outline-indigo-600'
      } ${className}`}
    />
  );
}

function KopSuratEditable({
  kop,
  profil,
  onChange,
  disabled,
}: {
  kop: PaketRapatKop;
  profil?: PaketRapatProfilMeta | null;
  onChange: (patch: Partial<PaketRapatKop>) => void;
  disabled?: boolean;
}) {
  if (profil?.kop_surat_path) {
    return (
      <div className="mb-5">
        <ProtectedImage
          src={`/storage/${profil.kop_surat_path}`}
          alt="Kop Surat Lembaga"
          className="max-h-32 w-full object-contain block mx-auto"
        />
      </div>
    );
  }

  return (
    <div className="mb-5">
      <div className="flex items-center gap-3">
        {profil?.logo_path && (
          <ProtectedImage
            src={`/storage/${profil.logo_path}`}
            alt="Logo Lembaga"
            className="w-16 h-16 object-contain shrink-0"
          />
        )}
        <div className="flex-1 text-center leading-tight space-y-[1px]">
          <InlineInput
            value={kop.yayasan}
            disabled={disabled}
            onChange={(v) => onChange({ yayasan: v })}
            className="text-center font-bold text-[16px] tracking-[0.01em]"
          />
          <InlineInput
            value={kop.akta_notaris}
            disabled={disabled}
            onChange={(v) => onChange({ akta_notaris: v })}
            className="text-center text-[12.5px]"
          />
          <InlineInput
            value={kop.menkumham}
            disabled={disabled}
            onChange={(v) => onChange({ menkumham: v })}
            className="text-center text-[12.5px]"
          />
          <InlineInput
            value={kop.lembaga}
            disabled={disabled}
            onChange={(v) => onChange({ lembaga: v })}
            className="text-center font-bold text-[17px] tracking-[0.03em]"
          />
          <InlineInput
            value={kop.alamat}
            disabled={disabled}
            onChange={(v) => onChange({ alamat: v })}
            className="text-center italic text-[12.5px]"
          />
        </div>
      </div>
      <div className="mt-2 border-t-[3px] border-t-black border-b border-b-black h-[5px]" />
    </div>
  );
}

export default function PaketRapatEditorModal({
  lampiranId,
  ustadzList,
  readOnly = false,
  onClose,
  onSaved,
}: {
  lampiranId: number;
  ustadzList: UstadzRow[];
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingDocx, setDownloadingDocx] = useState(false);
  const [rowMeta, setRowMeta] = useState<LampiranKegiatanRow | null>(null);
  const [profilMeta, setProfilMeta] = useState<PaketRapatProfilMeta | null>(null);
  const [detail, setDetail] = useState<PaketRapatDetail | null>(null);
  const [dirty, setDirty] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string>('');
  const [activePage, setActivePage] = useState<'ALL' | 1 | 2 | 3>('ALL');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const autosaveTimerRef = useRef<number | null>(null);
  const latestDetailRef = useRef<PaketRapatDetail | null>(null);

  useEffect(() => {
    latestDetailRef.current = detail;
  }, [detail]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiFetch<{ row: LampiranKegiatanRow; detail: PaketRapatDetail; profil?: PaketRapatProfilMeta }>(
      `/api/lampiran-kegiatan/${lampiranId}/detail`
    )
      .then((res) => {
        if (!active) return;
        setRowMeta(res.row);
        setProfilMeta(res.profil || null);
        setDetail(res.detail);
        setDirty(false);
      })
      .catch((ex: any) => {
        if (!active) return;
        setError(ex?.message || 'Gagal memuat dokumen rapat.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [lampiranId]);

  const updateKop = (patch: Partial<PaketRapatKop>) => {
    setDetail((prev) => (prev ? { ...prev, kop: { ...prev.kop, ...patch } } : prev));
    setDirty(true);
  };

  const updateUnd = (patch: Partial<PaketRapatDetail['undangan']>) => {
    setDetail((prev) => (prev ? { ...prev, undangan: { ...prev.undangan, ...patch } } : prev));
    setDirty(true);
  };

  const updateDh = (patch: Partial<PaketRapatDetail['daftar_hadir']>) => {
    setDetail((prev) => (prev ? { ...prev, daftar_hadir: { ...prev.daftar_hadir, ...patch } } : prev));
    setDirty(true);
  };

  const updateNotu = (patch: Partial<PaketRapatDetail['notulen']>) => {
    setDetail((prev) => (prev ? { ...prev, notulen: { ...prev.notulen, ...patch } } : prev));
    setDirty(true);
  };

  const saveDetail = async (silent = false, isAuto = false): Promise<boolean> => {
    const payload = latestDetailRef.current || detail;
    if (!payload || readOnly) return true;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (isAuto) {
      setAutosaveStatus('saving');
    } else {
      setSaving(true);
      setError('');
      if (!silent) setNotice('');
    }
    try {
      const res = await apiFetch<{ ok: boolean; detail: PaketRapatDetail }>(`/api/lampiran-kegiatan/${lampiranId}/detail`, {
        method: 'PUT',
        body: JSON.stringify({ detail: payload }),
      });
      if (!isAuto) setDetail(res.detail);
      if (!isAuto || latestDetailRef.current === payload) {
        setDirty(false);
      }
      setAutosaveStatus('saved');
      setLastSavedAt(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
      if (!silent && !isAuto) setNotice('Perubahan dokumen berhasil disimpan. PDF & Word langsung mengikuti isi terbaru.');
      onSaved();
      return true;
    } catch (ex: any) {
      if (isAuto) {
        setAutosaveStatus('error');
      } else {
        setError(ex?.message || 'Gagal menyimpan perubahan dokumen.');
      }
      return false;
    } finally {
      if (!isAuto) setSaving(false);
    }
  };

  useEffect(() => {
    if (readOnly || loading || !dirty || !detail) return;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      saveDetail(true, true);
    }, 1500);
    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [detail, dirty, readOnly, loading]);

  const handleReset = async () => {
    if (readOnly) return;
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; detail: PaketRapatDetail }>(
        `/api/lampiran-kegiatan/${lampiranId}/detail/reset`,
        { method: 'POST' }
      );
      setDetail(res.detail);
      setDirty(false);
      setNotice('Format dokumen dikembalikan ke data default profil & peserta.');
      onSaved();
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mereset format dokumen.');
    } finally {
      setSaving(false);
    }
  };

  const handleImportUstadz = () => {
    if (!detail || readOnly || ustadzList.length === 0) return;
    updateDh({
      rows: ustadzList.map((u) => ({
        nama: u.nama,
        jabatan: u.jabatan || 'Guru',
        tanda_tangan: '',
      })),
    });
    setNotice(`${ustadzList.length} data guru/ustadz aktif dimuat ke Daftar Hadir. Klik Simpan untuk menyimpan.`);
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      if (dirty && !readOnly) {
        const ok = await saveDetail(true);
        if (!ok) return;
      }
      const safeName = String(detail?.undangan.keperluan || rowMeta?.judul || `rapat_${lampiranId}`)
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 48);
      await downloadAuthFile(
        withJenjang(`/api/lampiran-kegiatan/${lampiranId}/pdf?mode=paket`),
        `Paket_Rapat_${safeName || lampiranId}.pdf`
      );
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mengunduh PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadDocx = async () => {
    setDownloadingDocx(true);
    try {
      if (dirty && !readOnly) {
        const ok = await saveDetail(true);
        if (!ok) return;
      }
      const safeName = String(detail?.undangan.keperluan || rowMeta?.judul || `rapat_${lampiranId}`)
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 48);
      await downloadAuthFile(
        withJenjang(`/api/lampiran-kegiatan/${lampiranId}/docx`),
        `Paket_Rapat_${safeName || lampiranId}.docx`
      );
    } catch (ex: any) {
      setError(ex?.message || 'Gagal mengunduh file Word.');
    } finally {
      setDownloadingDocx(false);
    }
  };

  const safeTitle = detail?.undangan.keperluan || rowMeta?.judul || 'Dokumen Rapat';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 flex flex-col">
      {/* Top Toolbar */}
      <div className="bg-slate-900 text-white border-b border-slate-700 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
            title="Tutup Preview"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">{safeTitle}</div>
            <div className="text-[11px] text-slate-300 flex items-center gap-2">
              <span>1 File Dokumen Lengkap (F4 · 215 × 330 mm): Hal. 1 Undangan · Hal. 2 Daftar Hadir · Hal. 3 Notulen</span>
              {readOnly && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-900 text-emerald-100 text-[10px]">
                  <Lock className="w-2.5 h-2.5" /> Arsip (Hanya Baca)
                </span>
              )}
              {!readOnly && autosaveStatus === 'saving' && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/90 text-white font-semibold text-[10px]">
                  Menyimpan otomatis...
                </span>
              )}
              {!readOnly && dirty && autosaveStatus !== 'saving' && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-semibold text-[10px]">
                  Belum disimpan
                </span>
              )}
              {!readOnly && !dirty && autosaveStatus === 'saved' && lastSavedAt && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-800/90 text-emerald-100 text-[10px]">
                  Tersimpan otomatis {lastSavedAt}
                </span>
              )}
              {!readOnly && autosaveStatus === 'error' && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px]">
                  Gagal autosave — klik Simpan
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Page Filter Tabs */}
          <div className="flex items-center gap-0.5 bg-slate-800 p-0.5 rounded-md border border-slate-700 mr-1">
            {([
              ['ALL', 'Semua (3 Hal.)'],
              [1, 'Hal. 1 Undangan'],
              [2, 'Hal. 2 Daftar Hadir'],
              [3, 'Hal. 3 Notulen'],
            ] as const).map(([key, label]) => (
              <button
                key={String(key)}
                type="button"
                onClick={() => setActivePage(key)}
                className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                  activePage === key ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!readOnly && ustadzList.length > 0 && (
            <button
              type="button"
              onClick={handleImportUstadz}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-slate-100"
              title="Muat ulang daftar hadir dari data guru/ustadz aktif"
            >
              <UserPlus className="w-3.5 h-3.5" /> Muat Guru ({ustadzList.length})
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md text-slate-200 disabled:opacity-50"
              title="Kembalikan teks ke format default"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={() => saveDetail(false)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 rounded-md text-white disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-500 rounded-md text-white disabled:opacity-60"
          >
            <FileDown className="w-3.5 h-3.5" /> {downloadingPdf ? 'Membuat PDF...' : 'Download PDF'}
          </button>

          <button
            type="button"
            onClick={handleDownloadDocx}
            disabled={downloadingDocx || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-500 rounded-md text-white disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" /> {downloadingDocx ? 'Membuat Word...' : 'Download Word'}
          </button>
        </div>
      </div>

      {/* Inline hint / status bar */}
      {(notice || error || !readOnly) && (
        <div
          className={`px-4 py-1.5 text-xs flex items-center justify-between gap-2 shrink-0 ${
            error
              ? 'bg-red-50 text-red-800 border-b border-red-200'
              : notice
                ? 'bg-emerald-50 text-emerald-900 border-b border-emerald-200'
                : 'bg-indigo-50 text-indigo-900 border-b border-indigo-200'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            {notice && !error && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />}
            {error || notice || (
              profilMeta?.kop_surat_path
                ? 'Kop Surat otomatis memakai Kop Lembaga yang diunggah di Data Madrasah & Profil. Klik teks isi dokumen untuk langsung mengedit.'
                : 'Tip: Klik langsung teks mana pun pada lembar preview untuk mengedit. Unggah gambar Kop Lembaga di menu Data Madrasah & Profil → Upload Kop Surat agar otomatis tampil di ketiga halaman.'
            )}
          </span>
          {(notice || error) && (
            <button
              type="button"
              onClick={() => {
                setNotice('');
                setError('');
              }}
              className="text-[11px] font-semibold underline"
            >
              Tutup
            </button>
          )}
        </div>
      )}

      {/* Document Canvas */}
      <div className="flex-1 overflow-auto bg-slate-200 p-4 sm:p-8">
        {loading ? (
          <div className="max-w-3xl mx-auto bg-white rounded-lg p-12 text-center text-sm text-slate-600 shadow">
            Memuat preview dokumen rapat (Undangan + Daftar Hadir + Notulen)...
          </div>
        ) : !detail ? (
          <div className="max-w-xl mx-auto bg-white rounded-lg p-8 text-center text-sm text-red-700 shadow">
            {error || 'Data dokumen tidak dapat dimuat.'}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-8 font-['Times_New_Roman',Times,serif] text-black">
            {/* ==================== HALAMAN 1: SURAT UNDANGAN ==================== */}
            {(activePage === 'ALL' || activePage === 1) && (
              <div className="relative w-[813px] max-w-none min-h-[1247px] bg-white shadow-xl border border-slate-300 px-[77px] py-[60px] text-[15px] leading-[1.45] shrink-0">
                <div className="absolute top-2 right-3 text-[10px] font-sans font-semibold text-slate-400 select-none">
                  Halaman 1 / 3 · Surat Undangan
                </div>

                <KopSuratEditable kop={detail.kop} profil={profilMeta} onChange={updateKop} disabled={readOnly} />

                {/* Nomor / Lamp / Hal */}
                <table className="w-full border-collapse mb-8">
                  <tbody>
                    {([
                      ['No', 'nomor'],
                      ['Lamp', 'lampiran'],
                      ['Hal', 'hal'],
                    ] as const).map(([label, key]) => (
                      <tr key={key}>
                        <td className="w-[56px] py-[2px] align-top">{label}</td>
                        <td className="w-[14px] py-[2px] align-top">:</td>
                        <td className="py-[2px] align-top">
                          <InlineInput
                            value={detail.undangan[key]}
                            disabled={readOnly}
                            onChange={(v) => updateUnd({ [key]: v })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Kepada */}
                <div className="pl-[50px] space-y-1 mb-7">
                  <InlineInput
                    value={detail.undangan.kepada_label}
                    disabled={readOnly}
                    onChange={(v) => updateUnd({ kepada_label: v })}
                  />
                  <InlineInput
                    value={detail.undangan.kepada_yth}
                    disabled={readOnly}
                    onChange={(v) => updateUnd({ kepada_yth: v })}
                  />
                  <InlineInput
                    value={detail.undangan.kepada_instansi}
                    disabled={readOnly}
                    onChange={(v) => updateUnd({ kepada_instansi: v })}
                  />
                  <InlineInput
                    value={detail.undangan.kepada_di}
                    disabled={readOnly}
                    onChange={(v) => updateUnd({ kepada_di: v })}
                  />
                  <div className="pl-[48px] pt-1">
                    <InlineInput
                      value={detail.undangan.kepada_tempat}
                      disabled={readOnly}
                      onChange={(v) => updateUnd({ kepada_tempat: v })}
                      className="font-bold tracking-[0.02em]"
                    />
                  </div>
                </div>

                {/* Salam & Pembuka */}
                <div className="pl-[50px] space-y-2 mb-7">
                  <InlineInput
                    value={detail.undangan.salam}
                    disabled={readOnly}
                    onChange={(v) => updateUnd({ salam: v })}
                  />
                  <AutoTextarea
                    value={detail.undangan.pembuka}
                    disabled={readOnly}
                    rows={2}
                    onChange={(v) => updateUnd({ pembuka: v })}
                    className="leading-[1.6]"
                  />
                </div>

                {/* Rincian Hari / Tanggal / Jam / Tempat / Keperluan */}
                <div className="pl-[50px] mb-7">
                  <table className="w-full border-collapse">
                    <tbody>
                      {([
                        ['Hari', 'hari', false],
                        ['Tanggal', 'tanggal_teks', false],
                        ['Jam', 'jam', false],
                        ['Tempat', 'tempat', false],
                        ['Keperluan', 'keperluan', true],
                      ] as const).map(([label, key, isBold]) => (
                        <tr key={key}>
                          <td className="w-[92px] py-[4px] align-top">{label}</td>
                          <td className="w-[14px] py-[4px] align-top">:</td>
                          <td className="py-[4px] align-top">
                            <InlineInput
                              value={detail.undangan[key]}
                              disabled={readOnly}
                              onChange={(v) => updateUnd({ [key]: v })}
                              className={isBold ? 'font-bold' : ''}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Penutup */}
                <div className="pl-[50px] mb-24">
                  <AutoTextarea
                    value={detail.undangan.penutup}
                    disabled={readOnly}
                    rows={2}
                    onChange={(v) => updateUnd({ penutup: v })}
                    className="leading-[1.6]"
                  />
                </div>

                {/* Tanda Tangan Halaman 1 (Rata kiri di kolom kanan) */}
                <div className="flex justify-end pr-4">
                  <div className="w-[225px] text-left space-y-1">
                    <InlineInput
                      value={detail.undangan.ttd_tempat_tanggal}
                      disabled={readOnly}
                      onChange={(v) => updateUnd({ ttd_tempat_tanggal: v })}
                    />
                    <InlineInput
                      value={detail.undangan.ttd_jabatan_1}
                      disabled={readOnly}
                      onChange={(v) => updateUnd({ ttd_jabatan_1: v })}
                    />
                    <InlineInput
                      value={detail.undangan.ttd_jabatan_2}
                      disabled={readOnly}
                      placeholder="(baris jabatan ke-2 opsional)"
                      onChange={(v) => updateUnd({ ttd_jabatan_2: v })}
                    />
                    <div className="h-[82px]" />
                    <InlineInput
                      value={detail.undangan.ttd_nama}
                      disabled={readOnly}
                      onChange={(v) => updateUnd({ ttd_nama: v })}
                      className="font-bold underline underline-offset-2"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ==================== HALAMAN 2: DAFTAR HADIR GURU ==================== */}
            {(activePage === 'ALL' || activePage === 2) && (
              <div className="relative w-[813px] max-w-none min-h-[1247px] bg-white shadow-xl border border-slate-300 px-[77px] py-[60px] text-[14px] leading-[1.35] shrink-0">
                <div className="absolute top-2 right-3 text-[10px] font-sans font-semibold text-slate-400 select-none">
                  Halaman 2 / 3 · Daftar Hadir
                </div>

                <KopSuratEditable kop={detail.kop} profil={profilMeta} onChange={updateKop} disabled={readOnly} />

                <div className="mb-5">
                  <AutoTextarea
                    value={detail.daftar_hadir.judul}
                    disabled={readOnly}
                    rows={1}
                    onChange={(v) => updateDh({ judul: v })}
                    className="text-center font-bold text-[15px] uppercase tracking-[0.01em]"
                  />
                </div>

                <table className="w-full border-collapse border border-black text-[13.5px]">
                  <thead>
                    <tr>
                      <th className="border border-black py-1.5 px-1.5 w-[7%] font-normal text-center">NO</th>
                      <th className="border border-black py-1.5 px-2 w-[30%] font-normal text-center">NAMA</th>
                      <th className="border border-black py-1.5 px-2 w-[28%] font-normal text-center">JABATAN</th>
                      <th className="border border-black py-1.5 px-2 w-[35%] font-normal text-center">TANDA TANGAN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.daftar_hadir.rows.map((r, idx) => {
                      const num = idx + 1;
                      const isEven = num % 2 === 0;
                      return (
                        <tr key={idx} className="group">
                          <td className="border border-black py-1 px-1.5 align-middle text-left">{num}</td>
                          <td className="border border-black py-1 px-1.5 align-middle">
                            <InlineInput
                              value={r.nama}
                              disabled={readOnly}
                              placeholder="Nama lengkap"
                              onChange={(v) => {
                                const next = [...detail.daftar_hadir.rows];
                                next[idx] = { ...next[idx], nama: v };
                                updateDh({ rows: next });
                              }}
                            />
                          </td>
                          <td className="border border-black py-1 px-1.5 align-middle">
                            <InlineInput
                              value={r.jabatan}
                              disabled={readOnly}
                              placeholder="Jabatan"
                              onChange={(v) => {
                                const next = [...detail.daftar_hadir.rows];
                                next[idx] = { ...next[idx], jabatan: v };
                                updateDh({ rows: next });
                              }}
                            />
                          </td>
                          <td className="border border-black py-1 px-2 align-middle relative">
                            <div className={isEven ? 'pl-[44%]' : 'pl-0'}>
                              <InlineInput
                                value={r.tanda_tangan !== undefined && r.tanda_tangan !== '' ? r.tanda_tangan : String(num)}
                                disabled={readOnly}
                                onChange={(v) => {
                                  const next = [...detail.daftar_hadir.rows];
                                  next[idx] = { ...next[idx], tanda_tangan: v };
                                  updateDh({ rows: next });
                                }}
                                className="w-[70px]"
                              />
                            </div>
                            {!readOnly && detail.daftar_hadir.rows.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateDh({
                                    rows: detail.daftar_hadir.rows.filter((_, i) => i !== idx),
                                  })
                                }
                                className="opacity-0 group-hover:opacity-100 transition-opacity absolute -right-7 top-1/2 -translate-y-1/2 w-5 h-5 rounded bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 inline-flex items-center justify-center font-sans"
                                title="Hapus baris"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {!readOnly && (
                  <div className="mt-2 font-sans flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateDh({
                          rows: [...detail.daftar_hadir.rows, { nama: '', jabatan: 'Guru', tanda_tangan: '' }],
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700"
                    >
                      <Plus className="w-3 h-3" /> Tambah Baris Peserta
                    </button>
                  </div>
                )}

                {/* Tanda Tangan Halaman 2 (Rata tengah di kolom kanan) */}
                <div className="flex justify-end pr-3 mt-12">
                  <div className="w-[225px] text-center space-y-2">
                    <InlineInput
                      value={detail.daftar_hadir.ttd_tempat_tanggal}
                      disabled={readOnly}
                      onChange={(v) => updateDh({ ttd_tempat_tanggal: v })}
                      className="text-center"
                    />
                    <InlineInput
                      value={detail.daftar_hadir.ttd_jabatan}
                      disabled={readOnly}
                      onChange={(v) => updateDh({ ttd_jabatan: v })}
                      className="text-center"
                    />
                    <div className="h-[68px]" />
                    <InlineInput
                      value={detail.daftar_hadir.ttd_nama}
                      disabled={readOnly}
                      onChange={(v) => updateDh({ ttd_nama: v })}
                      className="text-center font-bold underline underline-offset-2"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ==================== HALAMAN 3: NOTULEN RAPAT GURU ==================== */}
            {(activePage === 'ALL' || activePage === 3) && (
              <div className="relative w-[813px] max-w-none min-h-[1247px] bg-white shadow-xl border border-slate-300 px-[77px] py-[60px] text-[14px] leading-[1.4] shrink-0">
                <div className="absolute top-2 right-3 text-[10px] font-sans font-semibold text-slate-400 select-none">
                  Halaman 3 / 3 · Notulen Rapat
                </div>

                <KopSuratEditable kop={detail.kop} profil={profilMeta} onChange={updateKop} disabled={readOnly} />

                <div className="text-center mb-4 space-y-0.5">
                  <AutoTextarea
                    value={detail.notulen.judul}
                    disabled={readOnly}
                    rows={1}
                    onChange={(v) => updateNotu({ judul: v })}
                    className="text-center font-bold text-[15px] uppercase tracking-[0.01em]"
                  />
                  <InlineInput
                    value={detail.notulen.subjudul_tanggal}
                    disabled={readOnly}
                    onChange={(v) => updateNotu({ subjudul_tanggal: v })}
                    className="text-center font-bold text-[14.5px]"
                  />
                </div>

                <table className="w-full border-collapse border border-black text-[13.5px]">
                  <thead>
                    <tr>
                      <th className="border border-black py-2 px-1 w-[7%] font-bold text-center align-middle">NO</th>
                      <th className="border border-black py-2 px-2 w-[21%] font-bold text-center align-middle">NAMA</th>
                      <th className="border border-black py-2 px-2 w-[40%] font-bold text-center align-middle">USULAN</th>
                      <th className="border border-black py-1.5 px-2 w-[32%] font-bold text-center align-top">
                        Tindak Lanjut
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.notulen.rows.map((r, idx) => (
                      <tr key={idx} className="group">
                        <td className="border border-black py-2.5 px-1 text-center align-middle">{idx + 1}</td>
                        <td className="border border-black py-2.5 px-2 align-middle">
                          <AutoTextarea
                            value={r.nama}
                            disabled={readOnly}
                            placeholder="Nama penyampai"
                            onChange={(v) => {
                              const next = [...detail.notulen.rows];
                              next[idx] = { ...next[idx], nama: v };
                              updateNotu({ rows: next });
                            }}
                            className="leading-[1.4]"
                          />
                        </td>
                        <td className="border border-black py-2.5 px-2 align-middle">
                          <AutoTextarea
                            value={r.usulan}
                            disabled={readOnly}
                            rows={2}
                            placeholder="Tulis usulan / hasil pembahasan rapat..."
                            onChange={(v) => {
                              const next = [...detail.notulen.rows];
                              next[idx] = { ...next[idx], usulan: v };
                              updateNotu({ rows: next });
                            }}
                            className="leading-[1.5]"
                          />
                        </td>
                        <td className="border border-black py-2.5 px-2 align-middle relative">
                          <AutoTextarea
                            value={r.tindak_lanjut}
                            disabled={readOnly}
                            rows={2}
                            placeholder="Tindak lanjut (opsional)"
                            onChange={(v) => {
                              const next = [...detail.notulen.rows];
                              next[idx] = { ...next[idx], tindak_lanjut: v };
                              updateNotu({ rows: next });
                            }}
                            className="leading-[1.5]"
                          />
                          {!readOnly && detail.notulen.rows.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateNotu({
                                  rows: detail.notulen.rows.filter((_, i) => i !== idx),
                                })
                              }
                              className="opacity-0 group-hover:opacity-100 transition-opacity absolute -right-7 top-1/2 -translate-y-1/2 w-5 h-5 rounded bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 inline-flex items-center justify-center font-sans"
                              title="Hapus baris usulan"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {!readOnly && (
                  <div className="mt-2 font-sans flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateNotu({
                          rows: [...detail.notulen.rows, { nama: '', usulan: '', tindak_lanjut: '' }],
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-slate-700"
                    >
                      <Plus className="w-3 h-3" /> Tambah Baris Usulan
                    </button>
                  </div>
                )}

                {/* Tanda Tangan Halaman 3 (Rata tengah di kolom kanan) */}
                <div className="flex justify-end pr-3 mt-10">
                  <div className="w-[225px] text-center space-y-1">
                    <InlineInput
                      value={detail.notulen.ttd_tempat_tanggal}
                      disabled={readOnly}
                      onChange={(v) => updateNotu({ ttd_tempat_tanggal: v })}
                      className="text-center"
                    />
                    <InlineInput
                      value={detail.notulen.ttd_jabatan}
                      disabled={readOnly}
                      onChange={(v) => updateNotu({ ttd_jabatan: v })}
                      className="text-center"
                    />
                    <div className="h-[68px]" />
                    <InlineInput
                      value={detail.notulen.ttd_nama}
                      disabled={readOnly}
                      onChange={(v) => updateNotu({ ttd_nama: v })}
                      className="text-center font-bold underline underline-offset-2"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
