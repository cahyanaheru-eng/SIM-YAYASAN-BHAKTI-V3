import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, Lock, Printer } from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import { formatRupiah, formatTanggalID } from '../lib/format';
import { getTahapFileSuffix, type ReportTahap } from '../lib/reportStage';
import { TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { JenjangInfo } from '../types';
import { getUnitTerms } from '../lib/unitTerms';
import KasTerpaduPanel from './KasTerpaduPanel';

const BULAN_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function fmtAcc(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (Math.abs(v) < 0.005) return '-';
  const abs = Math.abs(v).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return v < 0 ? `(${abs})` : abs;
}

function fmtTanggalPanjang(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${parseInt(m[3], 10)} ${BULAN_ID[parseInt(m[2], 10) - 1] || m[2]} ${m[1]}`;
}

export function BukuKasView({
  jenis,
  activeJenjang,
}: {
  jenis: 'BKU' | 'KAS' | 'BANK' | 'PAJAK' | 'RINCIAN_OBJEK';
  activeJenjang?: JenjangInfo;
}) {
  const tahun = getApiTahun();
  const terms = getUnitTerms(activeJenjang?.kode);
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [rows, setRows] = useState<any[]>([]);
  const [bkuSheet, setBkuSheet] = useState<any | null>(null);
  const [mode, setMode] = useState<'TAHUNAN' | 'BULANAN' | 'HARIAN'>('TAHUNAN');
  const [tahap, setTahap] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [tanggal, setTanggal] = useState(`${tahun}-03-01`);
  const [bulan, setBulan] = useState(`${tahun}-03`);

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahap('TAHAP_2');
      setBulan(`${tahun}-07`);
      setTanggal(`${tahun}-07-01`);
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage, tahun]);

  const meta: Record<string, { title: string; desc: string }> = {
    BKU: {
      title: 'Buku Kas Umum (BKU)',
      desc: 'Format resmi dua sisi (Penerimaan & Pengeluaran) beserta saldo penutupan dan catatan pemeriksaan data.',
    },
    KAS: {
      title: 'Buku Pembantu Kas Tunai',
      desc: 'Mutasi transaksi pembayaran tunai yang diambil langsung dari transaksi utama.',
    },
    BANK: {
      title: 'Buku Pembantu Bank',
      desc: `Mutasi pencairan dana masuk ke rekening ${terms.lembaga.toLowerCase()} dan transaksi pengeluaran non-tunai (transfer).`,
    },
    PAJAK: {
      title: 'Buku Pembantu Pajak',
      desc: `Catatan pemungutan dan penyetoran pajak transaksi ${terms.isPkbm ? 'BOSP' : 'BOS'} ${tahun}.`,
    },
    RINCIAN_OBJEK: {
      title: 'Rekapitulasi & Buku Pembantu Rincian Objek Belanja',
      desc: `Rincian realisasi pengeluaran berdasarkan kategori belanja Juknis ${terms.isPkbm ? 'BOSP / ARKAS 4' : 'BOS'} ${tahun}.`,
    },
  };

  useEffect(() => {
    const qs = new URLSearchParams({ jenis, mode, tanggal, bulan, tahap });
    if (jenis === 'BKU') {
      apiFetch(`/api/buku-kas/bku-sheet?${qs.toString()}`).then(setBkuSheet);
    } else {
      apiFetch(`/api/buku-kas?${qs.toString()}`).then(setRows);
    }
  }, [jenis, mode, tanggal, bulan, tahap]);

  const totalMasuk = rows.reduce((s, r) => s + Number(r.penerimaan || 0), 0);
  const totalKeluar = rows.reduce((s, r) => s + Number(r.pengeluaran || r.total_dibayar || 0), 0);
  const saldoAkhir = rows.length ? Number(rows[rows.length - 1].saldo || 0) : 0;
  const stageSuffix = mode === 'TAHUNAN' ? getTahapFileSuffix(tahap) : '';

  const pdfHref = withJenjang(`/api/buku-kas/pdf?${new URLSearchParams({ jenis, mode, bulan, tanggal, tahap }).toString()}`);

  const renderBkuSheet = () => {
    if (!bkuSheet) {
      return (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
          Memuat lembar Buku Kas Umum...
        </div>
      );
    }
    const p = bkuSheet.profil || {};
    const alamatFull = [p.alamat, p.desa ? `Desa ${p.desa}` : ''].filter(Boolean).join(', ') || '-';
    const leftList = bkuSheet.penerimaanRows || [];
    const rightList = bkuSheet.pengeluaranRows || [];
    const maxLen = Math.max(leftList.length, rightList.length, 4);
    const kota = p.kabupaten || p.kecamatan || 'Madrasah';

    return (
      <div className="bg-white border border-slate-300 shadow-xs overflow-x-auto">
        {/* Title Bar */}
        <div className="bg-slate-200 border-b border-slate-300 py-2.5 px-4 text-center">
          <h2 className="text-base font-extrabold tracking-wide text-slate-900 uppercase">BUKU KAS UMUM</h2>
        </div>

        {/* School & Period Metadata */}
        <div className="px-5 py-3 text-xs text-slate-900 space-y-1">
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="font-bold">{terms.isPkbm ? 'Nama Lembaga' : 'Nama Sekolah'}</span>
            <span>{p.nama_madrasah || terms.namaDefault}</span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="font-bold">Alamat</span>
            <span>{alamatFull}</span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="font-bold">Kecamatan</span>
            <span>{p.kecamatan || '-'}</span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="font-bold">Kabupaten</span>
            <span>{p.kabupaten || '-'}</span>
          </div>
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <span className="font-bold">Bulan</span>
            <span>{bkuSheet.periodeLabel}</span>
          </div>
        </div>

        {/* Side-by-Side T-Account Table */}
        <table className="w-full border-collapse text-xs text-slate-900 min-w-[960px]">
          <thead>
            <tr className="bg-slate-100 border-t border-b border-slate-400">
              <th colSpan={4} className="py-1.5 px-2 text-center font-bold border-r border-slate-400 tracking-wide">
                PENERIMAAN
              </th>
              <th colSpan={4} className="py-1.5 px-2 text-center font-bold tracking-wide">
                PENGELUARAN
              </th>
            </tr>
            <tr className="bg-slate-300/80 border-b border-slate-400 text-[11px] font-bold">
              <th className="py-1.5 px-2 text-left border-r border-slate-400 w-[88px]">Tanggal</th>
              <th className="py-1.5 px-2 text-left border-r border-slate-400">Uraian</th>
              <th className="py-1.5 px-2 text-left border-r border-slate-400 w-[85px]">No. Bukti</th>
              <th className="py-1.5 px-2 text-right border-r border-slate-400 w-[115px]">Jumlah (Rp)</th>
              <th className="py-1.5 px-2 text-left border-r border-slate-400 w-[88px]">Tanggal</th>
              <th className="py-1.5 px-2 text-left border-r border-slate-400">Uraian</th>
              <th className="py-1.5 px-2 text-left border-r border-slate-400 w-[85px]">No. Bukti</th>
              <th className="py-1.5 px-2 text-right w-[115px]">Jumlah (Rp)</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: maxLen }).map((_, i) => {
              const l = leftList[i];
              const r = rightList[i];
              return (
                <tr key={i} className={i % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top whitespace-nowrap font-mono text-[11px]">
                    {l ? l.tanggal : ''}
                  </td>
                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top">
                    {l ? l.uraian : ''}
                  </td>
                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top whitespace-nowrap font-mono text-[11px]">
                    {l ? l.no_bukti : ''}
                  </td>
                  <td
                    className={`py-1.5 px-2 border-b border-r border-slate-400 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                      l && Number(l.jumlah) < 0 ? 'text-red-600 font-semibold' : ''
                    }`}
                  >
                    {l ? fmtAcc(l.jumlah) : ''}
                  </td>

                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top whitespace-nowrap font-mono text-[11px]">
                    {r ? r.tanggal : ''}
                  </td>
                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top">
                    {r ? r.uraian : ''}
                  </td>
                  <td className="py-1.5 px-2 border-b border-r border-slate-300 align-top whitespace-nowrap font-mono text-[11px]">
                    {r ? r.no_bukti : ''}
                  </td>
                  <td
                    className={`py-1.5 px-2 border-b border-slate-300 align-top text-right font-mono tabular-nums whitespace-nowrap ${
                      r && Number(r.jumlah) < 0 ? 'text-red-600 font-semibold' : ''
                    }`}
                  >
                    {r ? fmtAcc(r.jumlah) : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-blue-900 font-bold text-xs">
            <tr className="border-b border-slate-300 bg-white">
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                JUMLAH PENERIMAAN
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums border-r border-slate-400">
                {fmtAcc(bkuSheet.jumlahPenerimaan)}
              </td>
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                JUMLAH PENGELUARAN
              </td>
              <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                {fmtAcc(bkuSheet.jumlahPengeluaran)}
              </td>
            </tr>
            <tr className="border-b border-slate-300 bg-white">
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                SALDO AKHIR
              </td>
              <td
                className={`py-1.5 px-2 text-right font-mono tabular-nums border-r border-slate-400 ${
                  bkuSheet.saldoAkhir < 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {fmtAcc(bkuSheet.saldoAkhir)}
              </td>
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                SALDO AKHIR
              </td>
              <td
                className={`py-1.5 px-2 text-right font-mono tabular-nums ${
                  bkuSheet.saldoAkhir < 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {fmtAcc(bkuSheet.saldoAkhir)}
              </td>
            </tr>
            <tr className="border-b border-slate-400 bg-white">
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                JUMLAH PENUTUPAN
              </td>
              <td
                className={`py-1.5 px-2 text-right font-mono tabular-nums border-r border-slate-400 ${
                  bkuSheet.jumlahPenutupan < 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {fmtAcc(bkuSheet.jumlahPenutupan)}
              </td>
              <td colSpan={3} className="py-1.5 px-2 border-r border-slate-300">
                JUMLAH PENUTUPAN
              </td>
              <td
                className={`py-1.5 px-2 text-right font-mono tabular-nums ${
                  bkuSheet.jumlahPenutupan < 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {fmtAcc(bkuSheet.jumlahPenutupan)}
              </td>
            </tr>
          </tfoot>
        </table>

        {/* Gray Divider Bar */}
        <div className="h-2.5 bg-slate-300 border-b border-slate-400" />

        {/* CATATAN PEMERIKSAAN DATA */}
        <div className="px-5 py-3 text-xs text-slate-900 space-y-1.5">
          <div className="font-bold uppercase tracking-wide">CATATAN PEMERIKSAAN DATA</div>
          {(bkuSheet.catatanPemeriksaan || []).map((note: string, idx: number) => (
            <p key={idx} className={idx === 0 ? 'font-bold' : ''}>
              {note}
            </p>
          ))}
        </div>

        {/* Bottom 2-Column Signatures */}
        <div className="px-8 pt-6 pb-8 grid grid-cols-2 gap-8 text-xs text-slate-900 text-center">
          <div>
            <div>Mengetahui,</div>
            <div>
              {String(p.nama_madrasah || '').toUpperCase().includes('SMK')
                ? 'Kepala Sekolah'
                : String(p.nama_madrasah || '').toUpperCase().includes('PKBM')
                  ? 'Ketua PKBM'
                  : String(p.nama_madrasah || '').toUpperCase().includes('PESANTREN') ||
                      String(p.nama_madrasah || '').toUpperCase().includes('PONPES')
                    ? 'Pimpinan Pondok Pesantren'
                    : 'Kepala Madrasah'}
            </div>
            <div className="h-16" />
            <div className="font-bold">{p.nama_kepala || '( .............................. )'}</div>
          </div>
          <div>
            <div>
              {kota}, {fmtTanggalPanjang(bkuSheet.closingDateIso)}
            </div>
            <div>Bendahara</div>
            <div className="h-16" />
            <div className="font-bold">{p.nama_bendahara || '( .............................. )'}</div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{meta[jenis].title}</h1>
          <p className="text-xs text-slate-500 mt-1">{meta[jenis].desc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'TAHAP_1', label: 'Tahap I (Jan-Jun)' },
              { id: 'TAHAP_2', label: 'Tahap II (Jul-Des)' },
              { id: 'TAHUNAN', label: 'Tahunan' },
            ].map((st) => {
              const active = mode === 'TAHUNAN' && tahap === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setMode('TAHUNAN');
                    setTahap(st.id as ReportTahap);
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    active ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st.label}
                </button>
              );
            })}
            {jenis !== 'RINCIAN_OBJEK' &&
              (['BULANAN', 'HARIAN'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    mode === m ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m === 'BULANAN' ? 'Bulanan' : 'Harian'}
                </button>
              ))}
          </div>

          {jenis !== 'RINCIAN_OBJEK' && (
            <>
              {mode === 'BULANAN' && (
                <input
                  type="month"
                  min={onlyTahap2 ? `${tahun}-07` : `${tahun}-01`}
                  max={`${tahun}-12`}
                  value={bulan}
                  onChange={(e) => setBulan(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono"
                />
              )}
              {mode === 'HARIAN' && (
                <input
                  type="date"
                  min={onlyTahap2 ? `${tahun}-07-01` : `${tahun}-01-01`}
                  max={`${tahun}-12-31`}
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono"
                />
              )}
              <button
                type="button"
                onClick={() => downloadAuthFile(pdfHref, `buku-${jenis.toLowerCase()}-${tahun}${stageSuffix}.pdf`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-900 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" /> Cetak PDF
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const exportTahap: ReportTahap = mode === 'TAHUNAN' ? tahap : (onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN');
              const exportSuffix = getTahapFileSuffix(exportTahap);
              downloadAuthFile(
                withJenjang(`/api/spj/generate-excel?tahap=${exportTahap}`),
                `spj-bos-${tahun}${exportSuffix}.xlsx`
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Ekspor Excel
          </button>
        </div>
      </div>

      {onlyTahap2 && (
        <TahapModeBanner
          status={tahapStatus}
          contextLabel={`${meta[jenis].title} (khusus dana & transaksi Tahap II mulai 01/07/${tahun})`}
        />
      )}

      {onlyTahap2 && mode === 'TAHUNAN' && tahap === 'TAHAP_1' && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs font-medium text-amber-950 flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Anda sedang melihat arsip historis <strong>Tahap I (Jan–Jun {tahun})</strong> yang sudah ditutup. Pembukuan aktif saat ini adalah <strong>Tahap II (Jul–Des)</strong>.
          </span>
        </div>
      )}

      {jenis === 'BKU' ? (
        renderBkuSheet()
      ) : jenis === 'RINCIAN_OBJEK' ? (
        <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">No</th>
                <th className="text-left px-4 py-3 font-semibold">Kategori Belanja</th>
                <th className="text-left px-4 py-3 font-semibold">Tanggal</th>
                <th className="text-left px-4 py-3 font-semibold">No. Bukti</th>
                <th className="text-left px-4 py-3 font-semibold">Uraian & Penerima</th>
                <th className="text-right px-4 py-3 font-semibold">Realisasi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                    Belum ada transaksi pengeluaran untuk rincian objek belanja.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => (
                  <tr key={`${r.transaksi_id}-${i}`} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-xs">{i + 1}</td>
                    <td className="px-4 py-2.5 text-xs font-medium text-emerald-900">
                      {r.kode_kategori} {r.nama_kategori}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{formatTanggalID(r.tanggal)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{r.nomor_transaksi}</td>
                    <td className="px-4 py-2.5 text-xs">
                      <div className="font-medium text-slate-900">{r.uraian}</div>
                      <div className="text-slate-500">{r.nama_penerima}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {formatRupiah(r.total_dibayar)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-emerald-50 border-t border-emerald-200 font-bold text-xs text-emerald-950">
              <tr>
                <td colSpan={5} className="px-4 py-3 text-right">
                  Total Rincian Objek Belanja
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalKeluar)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg w-full max-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="text-left px-4 py-3 font-semibold w-14">No</th>
                <th className="text-left px-4 py-3 font-semibold">Tanggal</th>
                <th className="text-left px-4 py-3 font-semibold">Nomor Bukti</th>
                <th className="text-left px-4 py-3 font-semibold">Uraian</th>
                <th className="text-right px-4 py-3 font-semibold">{jenis === 'PAJAK' ? 'Pungut' : 'Penerimaan'}</th>
                <th className="text-right px-4 py-3 font-semibold">{jenis === 'PAJAK' ? 'Setor' : 'Pengeluaran'}</th>
                <th className="text-right px-4 py-3 font-semibold">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                    Belum ada mutasi pada periode yang dipilih.
                  </td>
                </tr>
              ) : (
                rows.map((r, idx) => (
                  <tr key={`${r.id ?? 'row'}-${r.tanggal || ''}-${r.nomor_bukti || ''}-${idx}`} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">{formatTanggalID(r.tanggal)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-800 whitespace-nowrap">
                      {r.nomor_bukti}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-800">{r.uraian}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs text-emerald-800">
                      {r.penerimaan > 0 ? formatRupiah(r.penerimaan) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs text-slate-900">
                      {r.pengeluaran > 0 ? formatRupiah(r.pengeluaran) : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-slate-900">
                      {formatRupiah(r.saldo)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-emerald-50 border-t border-emerald-200 text-xs font-bold text-emerald-950">
              <tr>
                <td colSpan={4} className="px-4 py-3 text-right">
                  Jumlah / Saldo Akhir
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalMasuk)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(totalKeluar)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatRupiah(saldoAkhir)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {(jenis === 'BKU' || jenis === 'KAS' || jenis === 'BANK') && (
        <KasTerpaduPanel compact tanggalOverride={mode === 'HARIAN' ? tanggal : undefined} />
      )}
    </div>
  );
}
