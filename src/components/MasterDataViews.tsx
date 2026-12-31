import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Printer,
  CheckCircle2,
  XCircle,
  Users,
  GraduationCap,
  Store,
  Award,
  Download,
  Upload,
  FileSpreadsheet,
  FileText,
  ExternalLink,
  Save,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, uploadExcelFile, uploadFile, withJenjang } from '../lib/api';
import { BULAN_INDONESIA, formatRupiah } from '../lib/format';
import { ProtectedImage } from './ProtectedMedia';
import type { AuthUser, JenjangInfo, RekananRow, SantriKelasRow, UstadzRow } from '../types';
import { getUnitTerms } from '../lib/unitTerms';

const GURU_DOC_FIELDS: Array<{ key: keyof Omit<UstadzRow, 'id'>; label: string }> = [
  { key: 'foto_path', label: 'Foto Profil Guru' },
  { key: 'scan_ktp_path', label: 'Scan KTP' },
  { key: 'scan_kk_path', label: 'Scan Kartu Keluarga (KK)' },
  { key: 'scan_akta_path', label: 'Scan Akta Kelahiran' },
  { key: 'scan_ijazah_sd_path', label: 'Ijazah SD / MI' },
  { key: 'scan_ijazah_smp_path', label: 'Ijazah SMP / MTs' },
  { key: 'scan_ijazah_sma_path', label: 'Ijazah SMA / MA' },
  { key: 'scan_ijazah_s1_path', label: 'Ijazah S-1 / D-4' },
  { key: 'scan_ijazah_s2_path', label: 'Ijazah S-2 (Jika Ada)' },
  { key: 'scan_npwp_path', label: 'Scan Kartu NPWP' },
  { key: 'scan_rekening_path', label: 'Scan Buku Rekening Bank' },
];

// ==================== 1. DATA USTADZ & HONORARIUM (DAPODIK / EMIS) ====================
export function UstadzView({
  onOpenSk,
  user,
  jenjangKode,
}: {
  onOpenSk?: (ustadzId?: number) => void;
  user?: AuthUser | null;
  jenjangKode?: string;
}) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN_YAYASAN';
  const isEmis4Unit = ['MTS', 'MA', 'ULA', 'WST'].includes(String(jenjangKode || '').toUpperCase());
  const terms = getUnitTerms(jenjangKode);
  const tahun = getApiTahun();
  const [rows, setRows] = useState<UstadzRow[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [modalTab, setModalTab] = useState<'identitas' | 'alamat_honor' | 'berkas'>('identitas');
  const [editId, setEditId] = useState<number | null>(null);
  const [periodeHonor, setPeriodeHonor] = useState(`${BULAN_INDONESIA[new Date().getMonth()]} ${tahun}`);
  const [importing, setImporting] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const emptyForm: Omit<UstadzRow, 'id'> = {
    nama: '',
    nik: '',
    nuptk: '',
    npk: '',
    nip: '',
    jenis_kelamin: 'L',
    tempat_lahir: '',
    tanggal_lahir: '',
    nama_ibu_kandung: '',
    alamat: '',
    rt_rw: '',
    desa: '',
    kecamatan: '',
    kabupaten: '',
    email: '',
    email_madrasah: '',
    password_awal: '',
    no_hp: '',
    status_kepegawaian: 'Non PNS',
    jenis_ptk: terms.isPkbm ? 'Tutor Kesetaraan' : 'Guru Mapel',
    status_penugasan: 'Satminkal',
    pendidikan_terakhir: 'S-1',
    jurusan: '',
    tahun_lulus: '',
    status_sertifikasi: 'Belum Sertifikasi',
    tmt_pengangkatan: '',
    tugas_tambahan: '',
    mapel_diampu: '',
    jabatan: terms.isPkbm ? 'Tutor Kesetaraan' : 'Guru Mapel',
    status_npwp: 'NON_NPWP',
    npwp: '',
    honor_bulanan: 300000,
    nama_bank: 'Bank Jatim',
    no_rekening: '',
    aktif: 1,
    foto_path: '',
    scan_ktp_path: '',
    scan_kk_path: '',
    scan_akta_path: '',
    scan_ijazah_sd_path: '',
    scan_ijazah_smp_path: '',
    scan_ijazah_sma_path: '',
    scan_ijazah_s1_path: '',
    scan_ijazah_s2_path: '',
    scan_npwp_path: '',
    scan_rekening_path: '',
  };
  const [form, setForm] = useState<Omit<UstadzRow, 'id'>>(emptyForm);

  const load = async () => {
    const data = await apiFetch<UstadzRow[]>('/api/ustadz');
    setRows(data);
  };

  useEffect(() => {
    load();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      if (editId) {
        await apiFetch(`/api/ustadz/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setNotice(`Biodata ${terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik/EMIS'} ${terms.pendidik.toLowerCase()} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/ustadz', { method: 'POST', body: JSON.stringify(form) });
        setNotice(`Data ${terms.pendidik.toLowerCase()} berhasil ditambahkan dan SK Pengangkatan Yayasan otomatis dibuat.`);
      }
      setEditId(null);
      setForm(emptyForm);
      setShowModal(false);
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleEdit = (r: UstadzRow) => {
    setEditId(r.id);
    setForm({
      nama: r.nama,
      nik: r.nik || '',
      nuptk: r.nuptk || '',
      npk: r.npk || '',
      nip: r.nip || '',
      jenis_kelamin: r.jenis_kelamin || 'L',
      tempat_lahir: r.tempat_lahir || '',
      tanggal_lahir: r.tanggal_lahir || '',
      nama_ibu_kandung: r.nama_ibu_kandung || '',
      alamat: r.alamat || '',
      rt_rw: r.rt_rw || '',
      desa: r.desa || '',
      kecamatan: r.kecamatan || '',
      kabupaten: r.kabupaten || '',
      email: r.email || '',
      email_madrasah: r.email_madrasah || '',
      password_awal: r.password_awal || '',
      no_hp: r.no_hp || '',
      status_kepegawaian: r.status_kepegawaian || 'Non PNS',
      jenis_ptk: r.jenis_ptk || 'Guru Mapel',
      status_penugasan: r.status_penugasan || 'Satminkal',
      pendidikan_terakhir: r.pendidikan_terakhir || 'S-1',
      jurusan: r.jurusan || '',
      tahun_lulus: r.tahun_lulus || '',
      status_sertifikasi: r.status_sertifikasi || 'Belum Sertifikasi',
      tmt_pengangkatan: r.tmt_pengangkatan || '',
      tugas_tambahan: r.tugas_tambahan || '',
      mapel_diampu: r.mapel_diampu || '',
      jabatan: r.jabatan || 'Guru Mapel',
      status_npwp: r.status_npwp || 'NON_NPWP',
      npwp: r.npwp || '',
      honor_bulanan: Number(r.honor_bulanan || 0),
      nama_bank: r.nama_bank || '',
      no_rekening: r.no_rekening || '',
      aktif: r.aktif ? 1 : 0,
      foto_path: r.foto_path || '',
      scan_ktp_path: r.scan_ktp_path || '',
      scan_kk_path: r.scan_kk_path || '',
      scan_akta_path: r.scan_akta_path || '',
      scan_ijazah_sd_path: r.scan_ijazah_sd_path || '',
      scan_ijazah_smp_path: r.scan_ijazah_smp_path || '',
      scan_ijazah_sma_path: r.scan_ijazah_sma_path || '',
      scan_ijazah_s1_path: r.scan_ijazah_s1_path || '',
      scan_ijazah_s2_path: r.scan_ijazah_s2_path || '',
      scan_npwp_path: r.scan_npwp_path || '',
      scan_rekening_path: r.scan_rekening_path || '',
    });
    setModalTab('identitas');
    setShowModal(true);
  };

  const handleUploadDoc = async (fieldKey: keyof UstadzRow, file?: File) => {
    if (!file) return;
    setUploadingKey(String(fieldKey));
    setError('');
    try {
      const res = await uploadFile(file, 'guru_doc');
      setForm((prev) => ({ ...prev, [fieldKey]: res.lokasi_file }));
    } catch (ex: any) {
      setError(ex.message || 'Gagal mengunggah dokumen guru.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/ustadz/${id}`, { method: 'DELETE' });
    setNotice(`Data ${terms.pendidik.toLowerCase()} dihapus.`);
    load();
  };

  const handleImportExcel = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    setError('');
    setNotice('');
    try {
      const res = await uploadExcelFile(withJenjang('/api/ustadz/excel-import'), file);
      const sheetNote =
        res.sheetsProcessed && res.sheetsProcessed.length > 0
          ? ` (${res.sheetsProcessed.length} sheet: ${res.sheetsProcessed.map((s) => `${s.name} [+${s.imported}/${s.updated}]`).join(', ')})`
          : '';
      const errNote = res.errors?.length ? ` Catatan: ${res.errors.slice(0, 3).join('; ')}` : '';
      setNotice(
        `Impor ${isEmis4Unit ? 'EMIS 4.0 ' : ''}Excel selesai: ${res.imported} data baru ditambahkan (SK Yayasan otomatis dibuat), ${res.updated} diperbarui, ${res.skipped} dilewati${sheetNote}.${errNote}`
      );
      await load();
    } catch (ex: any) {
      setError(ex.message || 'Gagal mengimpor file Excel Guru/Ustadz.');
    } finally {
      setImporting(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const countDocs = (r: UstadzRow) => GURU_DOC_FIELDS.filter((f) => Boolean(r[f.key])).length;
  const activeRows = rows.filter((r) => r.aktif === 1);
  const totalHonorBulanan = activeRows.reduce((s, r) => s + Number(r.honor_bulanan || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {isEmis4Unit
              ? `Data Guru / GTK Aktif TA ${tahun}/${tahun + 1} (Format EMIS 4.0)`
              : terms.isPkbm
                ? `Data Tutor & Tendik Dapodik / ARKAS 4 (TA ${tahun})`
                : `Data Ustadz / Guru Dapodik & EMIS (TA ${tahun})`}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isEmis4Unit
              ? 'Sesuai 15 kolom EMIS 4.0 Kemenag (Nama Lengkap, NIK, NUPTK, Status Kepegawaian, NIP, Jenis Kelamin, Tempat/Tanggal Lahir, Nomor Handphone, Email, Email Akun Madrasah Digital, Password Awal, Tugas, Mata Pelajaran, Penempatan), Daftar Honor F4, Berkas Digital, Ekspor/Impor Multi-Sheet, & SK Yayasan.'
              : 'Biodata lengkap PTK, daftar honorarium F4, berkas digital (Foto, KTP, KK, Akta, Ijazah SD–S2, NPWP, Rekening), Ekspor/Impor Excel, dan SK Pengangkatan Yayasan.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={periodeHonor}
            onChange={(e) => setPeriodeHonor(e.target.value)}
            placeholder="Periode Honor..."
            className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg w-36"
          />
          <button
            type="button"
            onClick={() => {
              setError('');
              downloadAuthFile(
                withJenjang(`/api/ustadz/honor-pdf?periode=${encodeURIComponent(periodeHonor)}`),
                `daftar-honor-${tahun}.pdf`
              ).catch((ex: any) => setError(ex?.message || 'Gagal mengunduh Daftar Honor F4.'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-emerald-700 text-emerald-900 text-xs font-semibold rounded-lg hover:bg-emerald-50 whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" /> Daftar Honor F4
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              downloadAuthFile(
                withJenjang('/api/ustadz/excel-export'),
                isEmis4Unit ? `data-guru-emis4-${jenjangKode}-${tahun}.xlsx` : `data-ustadz-${tahun}.xlsx`
              ).catch((ex: any) => setError(ex?.message || 'Gagal mengekspor Excel Guru/Ustadz.'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" /> {isEmis4Unit ? 'Ekspor EMIS 4.0' : 'Ekspor Excel'}
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              downloadAuthFile(
                withJenjang('/api/ustadz/excel-template'),
                isEmis4Unit ? `template-guru-emis4-${jenjangKode}-${tahun}.xlsx` : `template-ustadz-${tahun}.xlsx`
              ).catch((ex: any) => setError(ex?.message || 'Gagal mengunduh template Excel Guru/Ustadz.'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" /> {isEmis4Unit ? 'Template EMIS 4.0' : 'Template Excel'}
          </button>
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={() => excelInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-semibold rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />{' '}
                {importing ? 'Mengimpor...' : isEmis4Unit ? 'Impor EMIS 4.0 (.xlsx)' : 'Impor Excel (.xlsx)'}
              </button>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => handleImportExcel(e.target.files?.[0])}
              />
            </>
          ) : (
            <span className="px-2.5 py-1.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-[11px] font-medium">
              Impor Excel: Khusus Admin Yayasan
            </span>
          )}
          {onOpenSk && (
            <button
              type="button"
              onClick={() => onOpenSk()}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-blue-600 text-blue-900 text-xs font-semibold rounded-lg hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              <Award className="w-4 h-4" /> Kelola &amp; Cetak SK
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditId(null);
              setForm(emptyForm);
              setModalTab('identitas');
              setShowModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> Tambah {terms.isPkbm ? 'Tutor' : 'Ustadz'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">{terms.pendidikLengkap} Aktif</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{activeRows.length} Orang</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Honor per Bulan</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">{formatRupiah(totalHonorBulanan)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Estimasi Honor Setahun (12 Bulan)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{formatRupiah(totalHonorBulanan * 12)}</div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">
                {isEmis4Unit ? 'Nama Lengkap / JK / TTL / Kontak' : `Nama ${terms.pendidikLengkap}`}
              </th>
              <th className="text-left px-4 py-3 font-semibold">
                {isEmis4Unit ? 'NIK / NUPTK / Kepegawaian' : 'NIK / NUPTK / Pendidikan'}
              </th>
              <th className="text-left px-4 py-3 font-semibold">
                {isEmis4Unit ? 'Tugas, Mapel & Penempatan' : 'Jabatan & Mapel'}
              </th>
              <th className="text-left px-4 py-3 font-semibold">NPWP &amp; Bank</th>
              <th className="text-right px-4 py-3 font-semibold">Honor / Bulan</th>
              <th className="text-center px-3 py-3 font-semibold">Berkas</th>
              <th className="text-left px-3 py-3 font-semibold">Status</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-xs text-slate-500">
                  <Users className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Belum ada data {isEmis4Unit ? 'guru / GTK EMIS 4.0' : terms.isPkbm ? 'tutor PKBM' : 'ustadz'}. Klik &ldquo;Tambah {terms.isPkbm ? 'Tutor' : 'Ustadz'}&rdquo; untuk melengkapi daftar penerima honorarium {terms.isPkbm ? 'BOSP (ARKAS 4)' : 'BPPDGS/BOSP'}.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      {r.foto_path && /\.(png|jpe?g|webp)$/i.test(r.foto_path) ? (
                        <ProtectedImage
                          src={`/storage/${r.foto_path}`}
                          alt={r.nama}
                          className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                          fallback={
                            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs flex items-center justify-center shrink-0">
                              {r.nama.slice(0, 2).toUpperCase()}
                            </div>
                          }
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs flex items-center justify-center shrink-0">
                          {r.nama.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <div className="font-semibold text-slate-900 text-xs">{r.nama}</div>
                        <div className="text-[11px] text-slate-500">
                          {isEmis4Unit
                            ? `${r.jenis_kelamin === 'P' ? 'Perempuan' : 'Laki-laki'} · ${
                                r.tempat_lahir || r.tanggal_lahir
                                  ? `${r.tempat_lahir || '-'}, ${r.tanggal_lahir || '-'}`
                                  : '-'
                              }`
                            : r.no_hp || r.status_kepegawaian || '-'}
                        </div>
                        {isEmis4Unit && (r.no_hp || r.email_madrasah || r.email) && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[260px]">
                            {r.no_hp || '-'}
                            {r.email_madrasah ? ` · ${r.email_madrasah}` : r.email ? ` · ${r.email}` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-mono text-slate-600">
                    <div>{r.nik || '-'}</div>
                    <div className="text-[11px] text-slate-400">
                      {r.nuptk || '-'}
                      {r.nip ? ` · NIP ${r.nip}` : ''}
                      {isEmis4Unit
                        ? ` · ${r.status_kepegawaian || 'Non PNS'}`
                        : r.pendidikan_terakhir
                          ? ` · ${r.pendidikan_terakhir}`
                          : ''}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-700">
                    <div className="font-medium">
                      {r.jabatan}
                      {r.tugas_tambahan ? ` (+${r.tugas_tambahan})` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {r.mapel_diampu || '-'}
                      {isEmis4Unit ? ` · ${r.status_penugasan || 'Satminkal'}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">
                    <div>{r.status_npwp === 'NPWP' ? `NPWP: ${r.npwp || 'Ada'}` : 'Non-NPWP'}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {r.nama_bank || '-'} {r.no_rekening ? `· ${r.no_rekening}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-900 whitespace-nowrap">
                    {formatRupiah(r.honor_bulanan)}
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono text-xs font-semibold text-slate-700">
                    {countDocs(r)}/11
                  </td>
                  <td className="px-3 py-2.5 text-xs font-medium">
                    <span className={r.aktif ? 'text-emerald-800' : 'text-slate-400'}>
                      {r.aktif ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {onOpenSk && (
                        <button
                          type="button"
                          onClick={() => onOpenSk(r.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-blue-200 bg-blue-50 text-blue-900 rounded hover:bg-blue-100"
                          title="Buka & Edit SK Pengangkatan Ustadz"
                        >
                          <Award className="w-3.5 h-3.5" /> SK
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEdit(r)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-200 rounded hover:bg-slate-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Detail
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Detail Dapodik / EMIS Guru + 11 Berkas Digital */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-950 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  {editId
                    ? `Detail ${terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'} ${terms.pendidik}: ${form.nama}`
                    : `Tambah Data ${terms.pendidikLengkap} Baru (${terms.isPkbm ? 'Dapodik / ARKAS 4' : 'Dapodik / EMIS'})`}
                </h3>
                <p className="text-[11px] text-emerald-200">Lengkapi biodata PTK, rekening honor, dan unggah ijazah SD–S2 beserta berkas pendukung.</p>
              </div>
              <button type="button" onClick={() => setShowModal(false)} className="text-emerald-200 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 border-b border-slate-200 bg-slate-50 flex flex-wrap gap-1.5">
              {[
                { key: 'identitas', label: '1. Identitas & Kepegawaian' },
                { key: 'alamat_honor', label: '2. Alamat, NPWP & Rekening' },
                { key: 'berkas', label: '3. Berkas Digital (11 Dokumen)' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setModalTab(t.key as any)}
                  className={`px-3 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
                    modalTab === t.key
                      ? 'border-emerald-800 text-emerald-950 bg-white'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {modalTab === 'identitas' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap &amp; Gelar</label>
                    <input type="text" required value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" placeholder="Ust. Ahmad Fauzi, S.Pd.I" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                    <select value={form.jenis_kelamin} onChange={(e) => setForm({ ...form, jenis_kelamin: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="L">Laki-laki (L)</option>
                      <option value="P">Perempuan (P)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NIK (16 Digit)</label>
                    <input type="text" value={form.nik} onChange={(e) => setForm({ ...form, nik: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NUPTK</label>
                    <input type="text" value={form.nuptk} onChange={(e) => setForm({ ...form, nuptk: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NPK / PegID EMIS 4.0</label>
                    <input type="text" value={form.npk || ''} onChange={(e) => setForm({ ...form, npk: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">NIP (Jika PNS/PPPK)</label>
                    <input type="text" value={form.nip} onChange={(e) => setForm({ ...form, nip: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                    <input type="text" value={form.tempat_lahir} onChange={(e) => setForm({ ...form, tempat_lahir: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                    <input type="date" value={form.tanggal_lahir} onChange={(e) => setForm({ ...form, tanggal_lahir: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ibu Kandung</label>
                    <input type="text" value={form.nama_ibu_kandung} onChange={(e) => setForm({ ...form, nama_ibu_kandung: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Status Kepegawaian</label>
                    <input type="text" value={form.status_kepegawaian} onChange={(e) => setForm({ ...form, status_kepegawaian: e.target.value })} placeholder="Non PNS / PNS / GTY" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis PTK</label>
                    <input type="text" value={form.jenis_ptk} onChange={(e) => setForm({ ...form, jenis_ptk: e.target.value })} placeholder="Guru Mapel / Tendik" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Penempatan (EMIS 4.0)</label>
                    <select value={form.status_penugasan || 'Satminkal'} onChange={(e) => setForm({ ...form, status_penugasan: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="Satminkal">Satminkal</option>
                      <option value="Non Satminkal">Non Satminkal</option>
                      <option value="Induk / Satminkal">Induk / Satminkal</option>
                      <option value="Non-Induk">Non-Induk</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">TMT Pengangkatan</label>
                    <input type="date" value={form.tmt_pengangkatan} onChange={(e) => setForm({ ...form, tmt_pengangkatan: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Pendidikan Terakhir</label>
                    <input type="text" value={form.pendidikan_terakhir} onChange={(e) => setForm({ ...form, pendidikan_terakhir: e.target.value })} placeholder="S-1" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jurusan / Prodi</label>
                    <input type="text" value={form.jurusan} onChange={(e) => setForm({ ...form, jurusan: e.target.value })} placeholder="Pendidikan Agama Islam" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tahun Lulus</label>
                    <input type="text" value={form.tahun_lulus} onChange={(e) => setForm({ ...form, tahun_lulus: e.target.value })} placeholder="2020" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Status Sertifikasi</label>
                    <select value={form.status_sertifikasi || 'Belum Sertifikasi'} onChange={(e) => setForm({ ...form, status_sertifikasi: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="Belum Sertifikasi">Belum Sertifikasi</option>
                      <option value="Sudah Sertifikasi">Sudah Sertifikasi</option>
                      <option value="Proses PPG">Proses PPG</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Jabatan / Tugas Utama</label>
                    <input type="text" value={form.jabatan} onChange={(e) => setForm({ ...form, jabatan: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran Diampu</label>
                    <input type="text" value={form.mapel_diampu} onChange={(e) => setForm({ ...form, mapel_diampu: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Tugas Tambahan</label>
                    <input type="text" value={form.tugas_tambahan} onChange={(e) => setForm({ ...form, tugas_tambahan: e.target.value })} placeholder="Wali Kelas / Pembina" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div className="md:col-span-3">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={form.aktif === 1} onChange={(e) => setForm({ ...form, aktif: e.target.checked ? 1 : 0 })} />
                      Status Aktif Mengajar
                    </label>
                  </div>
                </div>
              )}

              {modalTab === 'alamat_honor' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Domisili</label>
                    <input type="text" value={form.alamat} onChange={(e) => setForm({ ...form, alamat: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">RT / RW</label>
                    <input type="text" value={form.rt_rw} onChange={(e) => setForm({ ...form, rt_rw: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Desa / Kelurahan</label>
                    <input type="text" value={form.desa} onChange={(e) => setForm({ ...form, desa: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kecamatan</label>
                    <input type="text" value={form.kecamatan} onChange={(e) => setForm({ ...form, kecamatan: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Kabupaten / Kota</label>
                    <input type="text" value={form.kabupaten} onChange={(e) => setForm({ ...form, kabupaten: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Handphone / WA</label>
                    <input type="text" value={form.no_hp} onChange={(e) => setForm({ ...form, no_hp: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Email Pribadi</label>
                    <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Email Akun Madrasah Digital (EMIS 4.0)</label>
                    <input type="email" value={form.email_madrasah || ''} onChange={(e) => setForm({ ...form, email_madrasah: e.target.value })} placeholder="nama@madrasah.kemenag.go.id" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Password Awal (EMIS 4.0)</label>
                    <input type="text" value={form.password_awal || ''} onChange={(e) => setForm({ ...form, password_awal: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Honor Bulanan (Rp)</label>
                    <input type="number" min="0" value={form.honor_bulanan} onChange={(e) => setForm({ ...form, honor_bulanan: Number(e.target.value) })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Status NPWP</label>
                    <select value={form.status_npwp} onChange={(e) => setForm({ ...form, status_npwp: e.target.value as 'NPWP' | 'NON_NPWP' })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="NON_NPWP">Tidak Memiliki NPWP</option>
                      <option value="NPWP">Memiliki NPWP</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor NPWP</label>
                    <input type="text" value={form.npwp} onChange={(e) => setForm({ ...form, npwp: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Bank</label>
                    <input type="text" value={form.nama_bank} onChange={(e) => setForm({ ...form, nama_bank: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Rekening</label>
                    <input type="text" value={form.no_rekening} onChange={(e) => setForm({ ...form, no_rekening: e.target.value })} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono" />
                  </div>
                </div>
              )}

              {modalTab === 'berkas' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {GURU_DOC_FIELDS.map((doc) => {
                    const val = String(form[doc.key] || '');
                    const isImg = Boolean(val && /\.(png|jpe?g|webp)$/i.test(val));
                    return (
                      <div key={String(doc.key)} className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-bold text-slate-900">{doc.label}</div>
                          {val && (
                            <button
                              type="button"
                              onClick={() => setForm((prev) => ({ ...prev, [doc.key]: '' }))}
                              className="text-red-600 hover:text-red-800 text-[11px] font-semibold"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                        {val ? (
                          <div className="flex items-center gap-2.5 bg-white border border-slate-200 rounded p-2">
                            {isImg ? (
                              <ProtectedImage src={`/storage/${val}`} alt={doc.label} className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0" />
                            ) : (
                              <FileText className="w-7 h-7 text-emerald-800 shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="text-[11px] font-mono text-slate-700 truncate">{val}</div>
                              <button
                                type="button"
                                onClick={() => downloadAuthFile(`/storage/${val}`, val.split('/').pop() || doc.label)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" /> Lihat Berkas
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 italic">Belum ada file diunggah</div>
                        )}
                        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-md text-xs font-semibold cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingKey === String(doc.key) ? 'Mengunggah...' : val ? 'Ganti File' : 'Unggah File'}
                          <input
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp,.pdf"
                            className="hidden"
                            disabled={uploadingKey === String(doc.key)}
                            onChange={(e) => {
                              handleUploadDoc(doc.key, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg text-slate-700"
              >
                Batal
              </button>
              <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
                <Save className="w-3.5 h-3.5" />
                {editId ? 'Simpan Perubahan Guru' : 'Simpan Data Guru'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ==================== 2. DATA SANTRI PER KELAS ====================
export function SantriView({ user }: { user?: AuthUser | null }) {
  const isSuperAdmin = user?.role === 'SUPER_ADMIN_YAYASAN';
  const tahun = getApiTahun();
  const [rows, setRows] = useState<SantriKelasRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const emptyForm = {
    tahun,
    tingkat: 'Ula / Awaliyah',
    nama_kelas: '',
    wali_kelas: '',
    jumlah_putra: 0,
    jumlah_putri: 0,
    keterangan: '',
  };
  const [form, setForm] = useState(emptyForm);

  const load = async () => {
    setRows(await apiFetch<SantriKelasRow[]>('/api/santri'));
  };

  useEffect(() => {
    load();
  }, []);

  const handleImportExcel = async (file?: File) => {
    if (!file) return;
    setImporting(true);
    setError('');
    setNotice('');
    try {
      const res = await uploadExcelFile(withJenjang('/api/santri/excel-import'), file);
      const errNote = res.errors?.length ? ` Catatan: ${res.errors.slice(0, 3).join('; ')}` : '';
      setNotice(`Impor Excel Santri/Siswa selesai: ${res.imported} baru, ${res.updated} diperbarui, ${res.skipped} dilewati.${errNote}`);
      await load();
    } catch (ex: any) {
      setError(ex.message || 'Gagal mengimpor file Excel Santri/Siswa.');
    } finally {
      setImporting(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      if (editId) {
        await apiFetch(`/api/santri/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setNotice('Data rombel santri diperbarui.');
      } else {
        await apiFetch('/api/santri', { method: 'POST', body: JSON.stringify(form) });
        setNotice('Kelas santri ditambahkan.');
      }
      setEditId(null);
      setForm(emptyForm);
      setShowForm(false);
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleEdit = (r: SantriKelasRow) => {
    setEditId(r.id);
    setForm({
      tahun: r.tahun,
      tingkat: r.tingkat,
      nama_kelas: r.nama_kelas,
      wali_kelas: r.wali_kelas || '',
      jumlah_putra: Number(r.jumlah_putra || 0),
      jumlah_putri: Number(r.jumlah_putri || 0),
      keterangan: r.keterangan || '',
    });
    setShowForm(true);
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/santri/${id}`, { method: 'DELETE' });
    setNotice('Kelas santri dihapus.');
    load();
  };

  const totalPutra = rows.reduce((s, r) => s + Number(r.jumlah_putra || 0), 0);
  const totalPutri = rows.reduce((s, r) => s + Number(r.jumlah_putri || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Data Santri / Warga Belajar per Rombel (TA {tahun})</h1>
          <p className="text-xs text-slate-500 mt-1">
            Rekapitulasi jumlah santri / warga belajar aktif sebagai dasar perhitungan kuota penerima BOS / BOSP Kesetaraan Tahun {tahun}. Mendukung ekspor &amp; impor Excel (.xlsx).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadAuthFile(withJenjang('/api/santri/excel-export'), `data-rombel-${tahun}.xlsx`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-800" /> Ekspor Excel
          </button>
          <button
            type="button"
            onClick={() => downloadAuthFile(withJenjang('/api/santri/excel-template'), `template-rombel-${tahun}.xlsx`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" /> Template Excel
          </button>
          {isSuperAdmin ? (
            <>
              <button
                type="button"
                disabled={importing}
                onClick={() => excelInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-semibold rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" /> {importing ? 'Mengimpor...' : 'Impor Excel (.xlsx)'}
              </button>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => handleImportExcel(e.target.files?.[0])}
              />
            </>
          ) : (
            <span className="px-2.5 py-1.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-[11px] font-medium">
              Impor Excel: Khusus Admin Yayasan
            </span>
          )}
          <button
            onClick={() => {
              setEditId(null);
              setForm(emptyForm);
              setShowForm(!showForm);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> {showForm ? 'Tutup Formulir' : 'Tambah Kelas Santri'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Santri Putra</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{totalPutra} Santri</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Santri Putri</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">{totalPutri} Santri</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Total Keseluruhan Santri</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-1">
            {totalPutra + totalPutri} Santri ({rows.length} Kelas)
          </div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
            {editId ? 'Edit Data Kelas Santri' : 'Tambah Kelas Santri'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tingkat / Program</label>
              <select
                value={form.tingkat}
                onChange={(e) => setForm({ ...form, tingkat: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Ula / Awaliyah">Ula / Awaliyah</option>
                <option value="Wustho">Wustho</option>
                <option value="Ulya">Ulya</option>
                <option value="TPQ / PAUD">TPQ / PAUD</option>
                <option value="Paket A (Setara SD)">Paket A (Setara SD)</option>
                <option value="Paket B (Setara SMP)">Paket B (Setara SMP)</option>
                <option value="Paket C (Setara SMA)">Paket C (Setara SMA)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas</label>
              <input
                type="text"
                required
                value={form.nama_kelas}
                onChange={(e) => setForm({ ...form, nama_kelas: e.target.value })}
                placeholder="Contoh: Kelas 1 Ula A"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Wali Kelas</label>
              <input
                type="text"
                value={form.wali_kelas}
                onChange={(e) => setForm({ ...form, wali_kelas: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Santri Putra</label>
              <input
                type="number"
                min="0"
                value={form.jumlah_putra}
                onChange={(e) => setForm({ ...form, jumlah_putra: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Santri Putri</label>
              <input
                type="number"
                min="0"
                value={form.jumlah_putri}
                onChange={(e) => setForm({ ...form, jumlah_putri: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
              <input
                type="text"
                value={form.keterangan}
                onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
              {editId ? 'Simpan Perubahan' : 'Simpan Kelas'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Tingkat</th>
              <th className="text-left px-4 py-3 font-semibold">Nama Kelas</th>
              <th className="text-left px-4 py-3 font-semibold">Wali Kelas</th>
              <th className="text-right px-4 py-3 font-semibold">Putra</th>
              <th className="text-right px-4 py-3 font-semibold">Putri</th>
              <th className="text-right px-4 py-3 font-semibold">Total</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                  <GraduationCap className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Belum ada data kelas santri.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-700">{r.tingkat}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{r.nama_kelas}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">{r.wali_kelas || '-'}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.jumlah_putra}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.jumlah_putri}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-900">
                    {Number(r.jumlah_putra) + Number(r.jumlah_putri)}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => handleEdit(r)} className="px-2 py-1 text-xs border border-slate-200 rounded hover:bg-slate-100">
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==================== 3. MASTER REKANAN / TOKO ====================
export function RekananView({ activeJenjang }: { activeJenjang?: JenjangInfo }) {
  const terms = getUnitTerms(activeJenjang?.kode);
  const [rows, setRows] = useState<RekananRow[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const emptyForm = {
    nama_toko: '',
    kategori_usaha: 'ATK & Percetakan',
    nama_pemilik: '',
    telepon: '',
    npwp: '',
    alamat: '',
    nama_bank: '',
    no_rekening: '',
    aktif: 1,
  };
  const [form, setForm] = useState(emptyForm);

  const load = async () => {
    setRows(await apiFetch<RekananRow[]>('/api/rekanan'));
  };

  useEffect(() => {
    load();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      if (editId) {
        await apiFetch(`/api/rekanan/${editId}`, { method: 'PUT', body: JSON.stringify(form) });
        setNotice('Data rekanan/toko diperbarui.');
      } else {
        await apiFetch('/api/rekanan', { method: 'POST', body: JSON.stringify(form) });
        setNotice('Rekanan/toko baru berhasil disimpan dan siap dipilih di form Transaksi.');
      }
      setEditId(null);
      setForm(emptyForm);
      setShowForm(false);
      await load();
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const handleEdit = (r: RekananRow) => {
    setEditId(r.id);
    setForm({
      nama_toko: r.nama_toko,
      kategori_usaha: r.kategori_usaha || '',
      nama_pemilik: r.nama_pemilik || '',
      telepon: r.telepon || '',
      npwp: r.npwp || '',
      alamat: r.alamat || '',
      nama_bank: r.nama_bank || '',
      no_rekening: r.no_rekening || '',
      aktif: r.aktif ? 1 : 0,
    });
    setShowForm(true);
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/rekanan/${id}`, { method: 'DELETE' });
    setNotice('Rekanan dihapus.');
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Master Rekanan / Toko / Pemasok</h1>
          <p className="text-xs text-slate-500 mt-1">
            Database toko penyedia barang &amp; jasa agar input nama penerima, alamat, NPWP, dan rekening di Transaksi lebih cepat dan konsisten.
          </p>
        </div>
        <button
          onClick={() => {
            setEditId(null);
            setForm(emptyForm);
            setShowForm(!showForm);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" /> {showForm ? 'Tutup Formulir' : 'Tambah Toko / Rekanan'}
        </button>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">
            {editId ? 'Edit Rekanan / Toko' : 'Tambah Rekanan / Toko Baru'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Toko / Penyedia</label>
              <input
                type="text"
                required
                value={form.nama_toko}
                onChange={(e) => setForm({ ...form, nama_toko: e.target.value })}
                placeholder={terms.contohToko}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori Usaha</label>
              <input
                type="text"
                value={form.kategori_usaha}
                onChange={(e) => setForm({ ...form, kategori_usaha: e.target.value })}
                placeholder={terms.contohKategoriToko}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Pemilik / PIC</label>
              <input
                type="text"
                value={form.nama_pemilik}
                onChange={(e) => setForm({ ...form, nama_pemilik: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">No. Telepon / WA</label>
              <input
                type="text"
                value={form.telepon}
                onChange={(e) => setForm({ ...form, telepon: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">NPWP Toko (Opsional)</label>
              <input
                type="text"
                value={form.npwp}
                onChange={(e) => setForm({ ...form, npwp: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Bank &amp; No. Rekening</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Bank"
                  value={form.nama_bank}
                  onChange={(e) => setForm({ ...form, nama_bank: e.target.value })}
                  className="px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="No. Rekening"
                  value={form.no_rekening}
                  onChange={(e) => setForm({ ...form, no_rekening: e.target.value })}
                  className="px-2.5 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Lengkap Toko</label>
              <input
                type="text"
                value={form.alamat}
                onChange={(e) => setForm({ ...form, alamat: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg">
              Batal
            </button>
            <button type="submit" className="px-5 py-2 text-xs font-semibold bg-emerald-900 text-white rounded-lg hover:bg-emerald-800">
              {editId ? 'Simpan Perubahan' : 'Simpan Rekanan'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            <tr>
              <th className="text-left px-4 py-3 font-semibold">Nama Toko / Rekanan</th>
              <th className="text-left px-4 py-3 font-semibold">Kategori</th>
              <th className="text-left px-4 py-3 font-semibold">Alamat &amp; Kontak</th>
              <th className="text-left px-4 py-3 font-semibold">NPWP &amp; Rekening</th>
              <th className="text-right px-4 py-3 font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                  <Store className="w-5 h-5 mx-auto mb-1.5 text-slate-400" />
                  Belum ada data toko / rekanan.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">{r.nama_toko}</div>
                    {r.nama_pemilik && <div className="text-xs text-slate-500">PIC: {r.nama_pemilik}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-700">{r.kategori_usaha || '-'}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">
                    <div>{r.alamat || '-'}</div>
                    {r.telepon && <div className="font-mono text-[11px] text-slate-400">{r.telepon}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 font-mono">
                    <div>{r.npwp ? `NPWP: ${r.npwp}` : '-'}</div>
                    <div className="text-[11px] text-slate-400">
                      {r.nama_bank || ''} {r.no_rekening || ''}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => handleEdit(r)} className="px-2 py-1 text-xs border border-slate-200 rounded hover:bg-slate-100">
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="px-2 py-1 text-xs border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
