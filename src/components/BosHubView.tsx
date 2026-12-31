import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FolderArchive,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Unlock,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiTahun, withJenjang } from '../lib/api';
import type { AuthUser, JenjangInfo, MenuKey, PreFlightReport, TahunAjaranRow } from '../types';

export type BosHubMode =
  | 'dashboard_progres'
  | 'daftar_trx'
  | 'realisasi'
  | 'sisa'
  | 'rekap_kas'
  | 'honor'
  | 'pembelian'
  | 'rekap_pajak'
  | 'verifikasi'
  | 'arsip'
  | 'riwayat_cetak'
  | 'kunci_tahun';

interface Props {
  mode: BosHubMode;
  user: AuthUser;
  activeJenjang: JenjangInfo;
  activeTahun: number;
  tahunList: TahunAjaranRow[];
  onNavigate: (menu: MenuKey) => void;
  onTahunUpdated?: () => Promise<void> | void;
}

const rp = (n: number) => `Rp ${Math.round(Number(n || 0)).toLocaleString('id-ID')}`;

export default function BosHubView({
  mode,
  user,
  activeJenjang,
  activeTahun,
  tahunList,
  onNavigate,
  onTahunUpdated,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [anggaran, setAnggaran] = useState<any>(null);
  const [alokasi, setAlokasi] = useState<any[]>([]);
  const [pencairan, setPencairan] = useState<any[]>([]);
  const [transaksi, setTransaksi] = useState<any[]>([]);
  const [bkuRows, setBkuRows] = useState<any[]>([]);
  const [kasRows, setKasRows] = useState<any[]>([]);
  const [bankRows, setBankRows] = useState<any[]>([]);
  const [pajakRows, setPajakRows] = useState<any[]>([]);
  const [preflight, setPreflight] = useState<PreFlightReport | null>(null);
  const [dokumen, setDokumen] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [printLogs, setPrintLogs] = useState<any[]>([]);
  const [ringkasan, setRingkasan] = useState<any>(null);
  const [busyTahunId, setBusyTahunId] = useState<number | null>(null);
  const [downloadingWord, setDownloadingWord] = useState(false);

  // Filters for dashboard_progres & daftar_trx
  const [tahapFilter, setTahapFilter] = useState<'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2'>('TAHUNAN');
  const [trxSearch, setTrxSearch] = useState('');
  const [trxJenis, setTrxJenis] = useState<'ALL' | 'PENERIMAAN' | 'PENGELUARAN'>('ALL');
  const [trxMetode, setTrxMetode] = useState<'ALL' | 'TUNAI' | 'TRANSFER'>('ALL');
  const [trxBukti, setTrxBukti] = useState<'ALL' | 'LENGKAP' | 'BELUM_LENGKAP'>('ALL');
  const [showCancelled, setShowCancelled] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const tahun = activeTahun || getApiTahun();
      const jobs: Array<Promise<any>> = [];
      if (mode === 'dashboard_progres') {
        jobs.push(
          apiFetch<PreFlightReport>(withJenjang(`/api/preflight?tahun=${tahun}&tahap=${tahapFilter}`)).then(setPreflight),
          apiFetch(withJenjang(`/api/buku-kas?jenis=BKU&tahun=${tahun}&tahap=${tahapFilter}`)).then((r) => setBkuRows(r?.rows || (Array.isArray(r) ? r : []))),
          apiFetch(withJenjang(`/api/pajak?tahun=${tahun}&tahap=${tahapFilter}`)).then((r) => setPajakRows(Array.isArray(r) ? r : (r?.rows || []))),
          apiFetch(withJenjang(`/api/anggaran?tahun=${tahun}`)).then(setAnggaran),
          apiFetch(withJenjang(`/api/alokasi?tahun=${tahun}`)).then((r) => setAlokasi(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/pencairan?tahun=${tahun}`)).then((r) => setPencairan(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/transaksi?tahun=${tahun}&tahap=${tahapFilter}`)).then((r) => setTransaksi(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/dokumen?tahun=${tahun}`)).then((r) => setDokumen(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/print-log?tahun=${tahun}`)).then((r: any) => setPrintLogs(Array.isArray(r?.rows) ? r.rows : [])),
          apiFetch(withJenjang(`/api/laporan/ringkasan?tahun=${tahun}&tahap=${tahapFilter}&periode=TAHUNAN`)).then(setRingkasan)
        );
      } else if (mode === 'daftar_trx') {
        jobs.push(
          apiFetch(withJenjang(`/api/transaksi?tahun=${tahun}&tahap=${tahapFilter}`)).then((r) => setTransaksi(Array.isArray(r) ? r : []))
        );
      } else if (mode === 'realisasi' || mode === 'sisa') {
        jobs.push(
          apiFetch(withJenjang(`/api/anggaran?tahun=${tahun}`)).then(setAnggaran),
          apiFetch(withJenjang(`/api/alokasi?tahun=${tahun}`)).then((r) => setAlokasi(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/pencairan?tahun=${tahun}`)).then((r) => setPencairan(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/transaksi?tahun=${tahun}`)).then((r) => setTransaksi(Array.isArray(r) ? r : []))
        );
      } else if (mode === 'rekap_kas') {
        jobs.push(
          apiFetch(withJenjang(`/api/buku-kas?jenis=BKU&tahun=${tahun}`)).then((r) => setBkuRows(r?.rows || (Array.isArray(r) ? r : []))),
          apiFetch(withJenjang(`/api/buku-kas?jenis=KAS&tahun=${tahun}`)).then((r) => setKasRows(r?.rows || (Array.isArray(r) ? r : []))),
          apiFetch(withJenjang(`/api/buku-kas?jenis=BANK&tahun=${tahun}`)).then((r) => setBankRows(r?.rows || (Array.isArray(r) ? r : [])))
        );
      } else if (mode === 'honor' || mode === 'pembelian') {
        jobs.push(
          apiFetch(withJenjang(`/api/transaksi?tahun=${tahun}`)).then((r) => setTransaksi(Array.isArray(r) ? r : []))
        );
      } else if (mode === 'rekap_pajak') {
        jobs.push(
          apiFetch(withJenjang(`/api/pajak?tahun=${tahun}`)).then((r) => setPajakRows(Array.isArray(r) ? r : (r?.rows || [])))
        );
      } else if (mode === 'verifikasi') {
        jobs.push(
          apiFetch<PreFlightReport>(withJenjang(`/api/preflight?tahun=${tahun}`)).then(setPreflight),
          apiFetch(withJenjang(`/api/dokumen?tahun=${tahun}`)).then((r) => setDokumen(Array.isArray(r) ? r : [])),
          apiFetch(withJenjang(`/api/transaksi?tahun=${tahun}`)).then((r) => setTransaksi(Array.isArray(r) ? r : []))
        );
      } else if (mode === 'arsip') {
        jobs.push(
          apiFetch('/api/backup').then((r: any) => setBackups(Array.isArray(r?.logs) ? r.logs : []))
        );
      } else if (mode === 'riwayat_cetak') {
        jobs.push(
          apiFetch(withJenjang(`/api/print-log?tahun=${tahun}`)).then((r: any) => setPrintLogs(Array.isArray(r?.rows) ? r.rows : []))
        );
      }
      await Promise.allSettled(jobs);
    } catch (e: any) {
      setError(e?.message || 'Gagal memuat data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [mode, activeJenjang.id, activeTahun, tahapFilter]);

  const toggleTahunLock = async (row: TahunAjaranRow) => {
    setBusyTahunId(row.id);
    setMsg('');
    setError('');
    try {
      const nextStatus = row.status === 'TUTUP' ? 'AKTIF' : 'TUTUP';
      await apiFetch(`/api/tahun-ajaran/${row.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      setMsg(`Tahun anggaran ${row.tahun} berhasil diubah menjadi ${nextStatus === 'TUTUP' ? 'TERKUNCI (Arsip)' : 'AKTIF (Terbuka)'}.`);
      await onTahunUpdated?.();
    } catch (e: any) {
      setError(e?.message || 'Gagal mengubah status kunci tahun anggaran.');
    } finally {
      setBusyTahunId(null);
    }
  };

  const handleDownloadWord = async (targetTahap: 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2') => {
    setDownloadingWord(true);
    setError('');
    try {
      const tahun = activeTahun || getApiTahun();
      const suffix = targetTahap === 'TAHUNAN' ? '' : `_${targetTahap}`;
      await downloadAuthFile(
        withJenjang(`/api/spj/generate-word?tahun=${tahun}&tahap=${targetTahap}`),
        `SPJ_${activeJenjang.kode}_${tahun}${suffix}.docx`
      );
      setMsg(`File Word SPJ (${targetTahap === 'TAHAP_2' ? 'Tahap II' : targetTahap === 'TAHAP_1' ? 'Tahap I' : 'Tahunan'}) berhasil diunduh.`);
    } catch (e: any) {
      setError(e?.message || 'Gagal mengunduh file Word SPJ.');
    } finally {
      setDownloadingWord(false);
    }
  };

  const titles: Record<BosHubMode, { title: string; desc: string }> = {
    dashboard_progres: {
      title: 'Dashboard Progres LPJ BOS',
      desc: 'Pantau kekurangan BKU, bukti transaksi, kwitansi/nota, pajak, persetujuan, dan realisasi sebelum mencetak paket laporan akhir.',
    },
    daftar_trx: {
      title: 'Daftar Transaksi BOS',
      desc: 'Seluruh transaksi penerimaan dan pengeluaran unit aktif beserta filter tahap, metode bayar, dan status kelengkapan bukti.',
    },
    realisasi: {
      title: 'Realisasi Anggaran BOS',
      desc: 'Perbandingan langsung antara pagu/alokasi kegiatan dengan realisasi transaksi aktif dari database.',
    },
    sisa: {
      title: 'Monitoring Sisa Anggaran',
      desc: 'Pantau sisa dana yang belum terserap per kegiatan agar tidak terjadi kelebihan belanja.',
    },
    rekap_kas: {
      title: 'Rekapitulasi Penerimaan & Pengeluaran Kas',
      desc: 'Ringkasan saldo langsung dari Buku Kas Umum (BKU), Buku Pembantu Kas, dan Buku Pembantu Bank.',
    },
    honor: {
      title: 'Daftar Penerima Honorarium',
      desc: 'Rekap pembayaran honor guru/ustadz/tenaga kependidikan yang tercatat pada transaksi pengeluaran.',
    },
    pembelian: {
      title: 'Daftar Pembelian Barang & Jasa',
      desc: 'Rekap seluruh transaksi belanja barang dan jasa beserta rekanan/toko dan nominal dibayar.',
    },
    rekap_pajak: {
      title: 'Rekapitulasi Perpajakan',
      desc: 'Ringkasan pajak terpotong, status setor, dan NTPN per jenis pajak.',
    },
    verifikasi: {
      title: 'Verifikasi, Rekonsiliasi & Kelengkapan LPJ',
      desc: 'Pemeriksaan otomatis kelengkapan transaksi, bukti nota/kwitansi, dokumen pendukung, dan kesiapan cetak LPJ.',
    },
    arsip: {
      title: 'Arsip LPJ per Tahun Anggaran',
      desc: 'Daftar tahun anggaran dan riwayat cadangan arsip ZIP/SQLite LPJ BOS.',
    },
    riwayat_cetak: {
      title: 'Riwayat Pencetakan LPJ BOS',
      desc: 'Log otomatis setiap kali laporan LPJ PDF, Word, atau Excel dibuat oleh pengguna.',
    },
    kunci_tahun: {
      title: 'Penguncian Tahun Anggaran',
      desc: 'Tahun yang dikunci bersifat baca-saja untuk melindungi data LPJ historis dari perubahan tidak sengaja.',
    },
  };

  const totalPagu = (anggaran?.pagu || []).reduce((s: number, r: any) => s + Number(r.pagu || 0), 0);
  const totalPencairan = pencairan.reduce((s: number, r: any) => s + Number(r.jumlah || 0), 0);
  const trxAktif = transaksi.filter((t) => t.status !== 'DIBATALKAN');
  const trxOut = trxAktif.filter((t) => t.jenis_transaksi === 'PENGELUARAN');
  const totalRealisasi = trxOut.reduce((s: number, t: any) => s + Number(t.total_dibayar || 0), 0);
  const sisaDana = totalPencairan - totalRealisasi;
  const pctSerap = totalPagu > 0 ? Math.min(100, Math.round((totalRealisasi / totalPagu) * 1000) / 10) : 0;

  const realisasiByAlokasi = new Map<number, number>();
  for (const t of trxOut) {
    if (t.alokasi_id) {
      realisasiByAlokasi.set(Number(t.alokasi_id), (realisasiByAlokasi.get(Number(t.alokasi_id)) || 0) + Number(t.total_dibayar || 0));
    }
  }

  const sumBook = (rows: any[]) =>
    rows.reduce(
      (acc, r) => ({
        inSum: acc.inSum + Number(r.penerimaan || 0),
        outSum: acc.outSum + Number(r.pengeluaran || 0),
      }),
      { inSum: 0, outSum: 0 }
    );

  const bkuTot = sumBook(bkuRows);
  const kasTot = sumBook(kasRows);
  const bankTot = sumBook(bankRows);

  const honorRows = trxOut.flatMap((t) => {
    try {
      const list = JSON.parse(t.honor_penerima_json || '[]');
      if (Array.isArray(list) && list.length > 0) {
        return list.map((h: any, idx: number) => ({
          key: `${t.id}-${idx}`,
          tanggal: t.tanggal,
          nomor: t.nomor_transaksi,
          nama: h.nama || t.nama_penerima,
          jabatan: h.jabatan || h.peran || '-',
          nominal: Number(h.jumlah || h.nominal || h.total || 0),
          uraian: t.uraian,
        }));
      }
    } catch {
      // ignore invalid JSON
    }
    if (/honor|gaji|insentif|bisyarah|tunjangan/i.test(`${t.uraian} ${t.nama_kegiatan}`)) {
      return [{
        key: `${t.id}-0`,
        tanggal: t.tanggal,
        nomor: t.nomor_transaksi,
        nama: t.nama_penerima,
        jabatan: 'Penerima',
        nominal: Number(t.total_dibayar || 0),
        uraian: t.uraian,
      }];
    }
    return [];
  });

  const pajakByType = new Map<string, { count: number; total: number; setor: number; belum: number }>();
  for (const p of pajakRows) {
    const key = String(p.jenis_pajak || 'Lainnya');
    const cur = pajakByType.get(key) || { count: 0, total: 0, setor: 0, belum: 0 };
    const nom = Number(p.jumlah_pajak || 0);
    cur.count += 1;
    cur.total += nom;
    if (p.status_pembayaran === 'SUDAH_SETOR') cur.setor += nom;
    else cur.belum += nom;
    pajakByType.set(key, cur);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-[#3B449B] uppercase tracking-wider">
            Pelaporan Anggaran BOS / LPJ BOS · {activeJenjang.nama_singkat} · TA {activeTahun}
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">{titles[mode].title}</h1>
          <p className="text-xs text-slate-500 mt-1">{titles[mode].desc}</p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang
        </button>
      </div>

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {msg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
          Memuat data langsung dari database...
        </div>
      ) : (
        <>
          {mode === 'dashboard_progres' && (() => {
            const stageLabel =
              tahapFilter === 'TAHAP_1' ? 'Tahap I (Jan–Jun)' : tahapFilter === 'TAHAP_2' ? 'Tahap II (Jul–Des)' : `Tahunan ${activeTahun}`;
            const cairList = Array.isArray(ringkasan?.pencairans) ? ringkasan.pencairans : [];
            const danaDiterimaStage = cairList.reduce((s: number, r: any) => s + Number(r.jumlah || 0), 0);
            const saldoAwalStage = Number(ringkasan?.saldoAwalTahap || 0);
            const trxPengeluaran = trxAktif.filter((t) => t.jenis_transaksi === 'PENGELUARAN');
            const missingBuktiCount = trxPengeluaran.filter((t) => Number(t.jumlah_dokumen || 0) === 0 || t.status_bukti !== 'LENGKAP').length;
            const missingKwitansiNotaCount = trxPengeluaran.filter((t) => !t.kwitansi_id || !t.nota_id).length;
            const pajakBelumSetorCount = pajakRows.filter((p) => p.status_pembayaran !== 'SUDAH_SETOR').length;
            const menungguPersetujuanCount = trxAktif.filter((t) => t.status_persetujuan === 'MENUNGGU').length;
            const spjPass = preflight?.summary?.spjPassCount ?? 0;
            const spjTotal = preflight?.summary?.spjTotalCount ?? 0;

            type ProgressItem = {
              id: string;
              status: 'Lengkap' | 'Proses' | 'Belum';
              title: string;
              detail: string;
              actionLabel: string;
              target: MenuKey;
            };

            const progressItems: ProgressItem[] = [
              {
                id: 'pagu',
                status: totalPagu > 0 && alokasi.length > 0 ? 'Lengkap' : 'Belum',
                title: 'Perencanaan Pagu & Alokasi Kegiatan',
                detail:
                  totalPagu > 0 && alokasi.length > 0
                    ? `Pagu ${rp(totalPagu)} dan ${alokasi.length} kegiatan alokasi sudah tersusun.`
                    : `Pagu atau rincian alokasi kegiatan TA ${activeTahun} belum lengkap.`,
                actionLabel: 'Buka Alokasi',
                target: 'alokasi',
              },
              {
                id: 'bku',
                status: bkuRows.length > 0 ? 'Lengkap' : 'Belum',
                title: 'Buku Kas Umum (BKU)',
                detail:
                  bkuRows.length > 0
                    ? `BKU sudah dibuat (${bkuRows.length} baris transaksi tercatat pada ${stageLabel}).`
                    : `BKU belum memiliki catatan pada ${stageLabel}.`,
                actionLabel: 'Buka BKU',
                target: 'bku',
              },
              {
                id: 'bukti',
                status: trxPengeluaran.length > 0 && missingBuktiCount === 0 ? 'Lengkap' : trxPengeluaran.length === 0 ? 'Belum' : 'Proses',
                title: 'Bukti Transaksi & Dokumen Pendukung',
                detail:
                  trxPengeluaran.length === 0
                    ? `Belum ada transaksi pengeluaran pada ${stageLabel}.`
                    : missingBuktiCount === 0
                      ? `Seluruh ${trxPengeluaran.length} transaksi pengeluaran sudah lengkap dokumen pendukungnya.`
                      : `Bukti transaksi masih ${missingBuktiCount} dokumen belum diunggah / belum lengkap.`,
                actionLabel: 'Upload Dokumen',
                target: 'dokumen',
              },
              {
                id: 'kwitansi_nota',
                status: trxPengeluaran.length > 0 && missingKwitansiNotaCount === 0 ? 'Lengkap' : trxPengeluaran.length === 0 ? 'Belum' : 'Proses',
                title: 'Kwitansi & Nota Pembelian',
                detail:
                  trxPengeluaran.length === 0
                    ? `Belum ada transaksi yang memerlukan kwitansi/nota.`
                    : missingKwitansiNotaCount === 0
                      ? `Semua ${trxPengeluaran.length} transaksi pengeluaran memiliki kwitansi dan nota.`
                      : `Masih ${missingKwitansiNotaCount} transaksi belum lengkap kwitansi atau nota.`,
                actionLabel: 'Buka Kwitansi',
                target: 'kwitansi',
              },
              {
                id: 'pajak',
                status: pajakBelumSetorCount === 0 ? 'Lengkap' : 'Proses',
                title: 'Rekap & Verifikasi Pajak',
                detail:
                  pajakRows.length === 0
                    ? `Tidak ada potongan pajak tercatat pada ${stageLabel}.`
                    : pajakBelumSetorCount === 0
                      ? `Rekap pajak sudah diverifikasi (${pajakRows.length} bukti pajak sudah disetor).`
                      : `Rekap pajak belum diverifikasi (${pajakBelumSetorCount} dari ${pajakRows.length} pajak belum disetor).`,
                actionLabel: 'Buka Pajak',
                target: 'perpajakan',
              },
              {
                id: 'persetujuan',
                status: trxAktif.length > 0 && menungguPersetujuanCount === 0 ? 'Lengkap' : trxAktif.length === 0 ? 'Belum' : 'Proses',
                title: 'Persetujuan Pimpinan',
                detail:
                  trxAktif.length === 0
                    ? `Belum ada transaksi aktif pada ${stageLabel}.`
                    : menungguPersetujuanCount === 0
                      ? `Seluruh ${trxAktif.length} transaksi aktif sudah disetujui.`
                      : `Masih ${menungguPersetujuanCount} transaksi menunggu persetujuan pimpinan.`,
                actionLabel: 'Buka Persetujuan',
                target: 'persetujuan',
              },
              {
                id: 'realisasi',
                status: totalRealisasi > 0 ? 'Lengkap' : 'Belum',
                title: 'Realisasi Anggaran',
                detail:
                  totalRealisasi > 0
                    ? `Realisasi anggaran sudah direkap (${rp(totalRealisasi)}, ${pctSerap}% dari pagu tahunan).`
                    : `Belum ada realisasi belanja pada ${stageLabel}.`,
                actionLabel: 'Lihat Realisasi',
                target: 'bos_realisasi',
              },
            ];

            const doneCount = progressItems.filter((i) => i.status === 'Lengkap').length;
            const pctDone = Math.round((doneCount / progressItems.length) * 100);
            const sisaPeriode = saldoAwalStage + danaDiterimaStage - totalRealisasi;

            return (
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-600 mr-1">Periode LPJ:</span>
                    {([
                      ['TAHUNAN', 'Tahunan'],
                      ['TAHAP_1', 'Tahap I (Jan–Jun)'],
                      ['TAHAP_2', 'Tahap II (Jul–Des)'],
                    ] as const).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setTahapFilter(val)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors ${
                          tahapFilter === val
                            ? 'bg-[#3B449B] text-white border-[#3B449B]'
                            : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('bos_daftar_trx')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                    >
                      Daftar Transaksi
                    </button>
                    <button
                      type="button"
                      disabled={downloadingWord}
                      onClick={() => handleDownloadWord(tahapFilter)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3B449B] bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {downloadingWord ? 'Mengunduh...' : `Unduh Word ${tahapFilter === 'TAHAP_2' ? 'Tahap II' : tahapFilter === 'TAHAP_1' ? 'Tahap I' : 'Tahunan'}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('cetak_spj')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#3B449B] rounded hover:bg-[#2F3782]"
                    >
                      <Printer className="w-3.5 h-3.5" /> Cetak Paket LPJ
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Progres Kesiapan LPJ</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{pctDone}%</div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                      <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pctDone}%` }} />
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1.5">
                      {doneCount}/{progressItems.length} komponen lengkap · Cek otomatis {spjPass}/{spjTotal}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Dana Diterima ({stageLabel})</div>
                    <div className="text-lg font-bold text-emerald-700 tabular-nums mt-1">{rp(danaDiterimaStage)}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {cairList.length} pencairan diterima
                      {saldoAwalStage > 0 ? ` · Saldo awal ${rp(saldoAwalStage)}` : ''}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Realisasi ({stageLabel})</div>
                    <div className="text-lg font-bold text-[#3B449B] tabular-nums mt-1">{rp(totalRealisasi)}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {trxPengeluaran.length} transaksi pengeluaran ({pctSerap}% pagu thn)
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Sisa Dana ({stageLabel})</div>
                    <div className={`text-lg font-bold tabular-nums mt-1 ${sisaPeriode < 0 ? 'text-red-700' : 'text-slate-900'}`}>
                      {rp(sisaPeriode)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {dokumen.length} dokumen arsip · {printLogs.length} riwayat cetak
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Daftar Progres Kelengkapan LPJ BOS — {stageLabel}</h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Periksa status setiap poin berikut sebelum mencetak paket laporan akhir LPJ BOS.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('bos_verifikasi_lpj')}
                      className="text-xs font-semibold text-[#3B449B] hover:underline"
                    >
                      Lihat Pemeriksaan Lengkap
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {progressItems.map((item) => (
                      <div key={item.id} className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span
                            className={`mt-0.5 px-2 py-0.5 text-[11px] font-bold rounded shrink-0 ${
                              item.status === 'Lengkap'
                                ? 'bg-emerald-100 text-emerald-800'
                                : item.status === 'Proses'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {item.status}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900">{item.title}</div>
                            <div className="text-xs text-slate-600 mt-0.5">{item.detail}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate(item.target)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 shrink-0"
                        >
                          {item.actionLabel}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {mode === 'daftar_trx' && (() => {
            const q = trxSearch.trim().toLowerCase();
            const filtered = transaksi.filter((t) => {
              if (!showCancelled && t.status === 'DIBATALKAN') return false;
              if (trxJenis !== 'ALL' && t.jenis_transaksi !== trxJenis) return false;
              if (trxMetode !== 'ALL' && t.metode_pembayaran !== trxMetode) return false;
              if (trxBukti !== 'ALL' && t.status_bukti !== trxBukti) return false;
              if (q) {
                const hay = `${t.nomor_transaksi || ''} ${t.uraian || ''} ${t.nama_penerima || ''} ${t.nama_kegiatan || ''} ${t.nama_kategori || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            });
            const totIn = filtered
              .filter((t) => t.status !== 'DIBATALKAN' && t.jenis_transaksi === 'PENERIMAAN')
              .reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
            const totOut = filtered
              .filter((t) => t.status !== 'DIBATALKAN' && t.jenis_transaksi === 'PENGELUARAN')
              .reduce((s, t) => s + Number(t.total_dibayar || t.jumlah || 0), 0);
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Jumlah Transaksi</div>
                    <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">{filtered.length}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Total Penerimaan</div>
                    <div className="text-lg font-bold text-emerald-700 tabular-nums mt-1">{rp(totIn)}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Total Pengeluaran</div>
                    <div className="text-lg font-bold text-rose-700 tabular-nums mt-1">{rp(totOut)}</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs text-slate-500">Selisih Bersih</div>
                    <div className={`text-lg font-bold tabular-nums mt-1 ${totIn - totOut < 0 ? 'text-rose-700' : 'text-[#3B449B]'}`}>
                      {rp(totIn - totOut)}
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={trxSearch}
                        onChange={(e) => setTrxSearch(e.target.value)}
                        placeholder="Cari nomor transaksi, uraian, toko/rekanan, atau kegiatan..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#3B449B]/30 focus:border-[#3B449B]"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('penerimaan')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                      >
                        <Plus className="w-3.5 h-3.5" /> Penerimaan
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('pengeluaran')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#3B449B] rounded-lg hover:bg-[#2F3782]"
                      >
                        <Plus className="w-3.5 h-3.5" /> Pengeluaran
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      aria-label="Filter Tahap"
                      value={tahapFilter}
                      onChange={(e) => setTahapFilter(e.target.value as any)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="TAHUNAN">Semua Tahap (Tahunan)</option>
                      <option value="TAHAP_1">Tahap I (Jan–Jun)</option>
                      <option value="TAHAP_2">Tahap II (Jul–Des)</option>
                    </select>
                    <select
                      aria-label="Filter Jenis"
                      value={trxJenis}
                      onChange={(e) => setTrxJenis(e.target.value as any)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="ALL">Semua Jenis</option>
                      <option value="PENERIMAAN">Penerimaan</option>
                      <option value="PENGELUARAN">Pengeluaran</option>
                    </select>
                    <select
                      aria-label="Filter Metode"
                      value={trxMetode}
                      onChange={(e) => setTrxMetode(e.target.value as any)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="ALL">Semua Metode</option>
                      <option value="TUNAI">Tunai</option>
                      <option value="TRANSFER">Transfer</option>
                    </select>
                    <select
                      aria-label="Filter Kelengkapan Bukti"
                      value={trxBukti}
                      onChange={(e) => setTrxBukti(e.target.value as any)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="ALL">Semua Status Bukti</option>
                      <option value="LENGKAP">Bukti Lengkap</option>
                      <option value="BELUM_LENGKAP">Belum Lengkap</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-slate-600 ml-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showCancelled}
                        onChange={(e) => setShowCancelled(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tampilkan dibatalkan
                    </label>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="text-left p-2.5 whitespace-nowrap">Tanggal</th>
                          <th className="text-left p-2.5 whitespace-nowrap">No. Transaksi</th>
                          <th className="text-left p-2.5">Jenis</th>
                          <th className="text-left p-2.5">Uraian</th>
                          <th className="text-left p-2.5">Rekanan / Penerima</th>
                          <th className="text-left p-2.5">Metode</th>
                          <th className="text-left p-2.5">Bukti &amp; Pajak</th>
                          <th className="text-left p-2.5">Persetujuan</th>
                          <th className="text-right p-2.5 whitespace-nowrap">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filtered.map((t) => {
                          const isIn = t.jenis_transaksi === 'PENERIMAAN';
                          const isCancel = t.status === 'DIBATALKAN';
                          return (
                            <tr key={t.id} className={`hover:bg-slate-50 ${isCancel ? 'opacity-50 line-through' : ''}`}>
                              <td className="p-2.5 whitespace-nowrap tabular-nums">{t.tanggal}</td>
                              <td className="p-2.5 font-mono text-slate-700 whitespace-nowrap">{t.nomor_transaksi}</td>
                              <td className="p-2.5 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold ${
                                    isIn ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'
                                  }`}
                                >
                                  {isIn ? <ArrowDownCircle className="w-3 h-3" /> : <ArrowUpCircle className="w-3 h-3" />}
                                  {isIn ? 'Penerimaan' : 'Pengeluaran'}
                                </span>
                              </td>
                              <td className="p-2.5 text-slate-800 max-w-sm">
                                <div className="line-clamp-2">{t.uraian}</div>
                                {t.nama_kegiatan && <div className="text-[10px] text-slate-500 mt-0.5">{t.nama_kegiatan}</div>}
                              </td>
                              <td className="p-2.5 text-slate-700">{t.nama_penerima || '-'}</td>
                              <td className="p-2.5 whitespace-nowrap text-slate-600">{t.metode_pembayaran || '-'}</td>
                              <td className="p-2.5 whitespace-nowrap">
                                <div className="flex flex-col gap-0.5">
                                  <span
                                    className={`text-[10px] font-semibold ${
                                      t.status_bukti === 'LENGKAP' ? 'text-emerald-700' : 'text-amber-700'
                                    }`}
                                  >
                                    {t.status_bukti === 'LENGKAP' ? 'Bukti Lengkap' : 'Belum Lengkap'} ({Number(t.jumlah_dokumen || 0)} dok)
                                  </span>
                                  {Number(t.pajak_belum_setor || 0) > 0 && (
                                    <span className="text-[10px] font-semibold text-rose-700">
                                      {t.pajak_belum_setor} pajak belum setor
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-2.5 whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                                    t.status_persetujuan === 'DISETUJUI'
                                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                      : t.status_persetujuan === 'DITOLAK'
                                        ? 'bg-rose-50 text-rose-800 border border-rose-200'
                                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  {t.status_persetujuan === 'DISETUJUI' ? 'Disetujui' : t.status_persetujuan === 'DITOLAK' ? 'Ditolak' : 'Menunggu'}
                                </span>
                              </td>
                              <td className={`p-2.5 text-right font-semibold tabular-nums whitespace-nowrap ${isIn ? 'text-emerald-700' : 'text-slate-900'}`}>
                                {rp(t.total_dibayar || t.jumlah)}
                              </td>
                            </tr>
                          );
                        })}
                        {filtered.length === 0 && (
                          <tr>
                            <td colSpan={9} className="p-8 text-center text-slate-500">
                              Tidak ada transaksi yang cocok dengan filter saat ini.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          {(mode === 'realisasi' || mode === 'sisa') && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Total Pagu Anggaran</div>
                  <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">{rp(totalPagu)}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Total Dana Diterima</div>
                  <div className="text-lg font-bold text-emerald-700 tabular-nums mt-1">{rp(totalPencairan)}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Total Realisasi ({pctSerap}%)</div>
                  <div className="text-lg font-bold text-[#3B449B] tabular-nums mt-1">{rp(totalRealisasi)}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="text-xs text-slate-500">Sisa Dana Tersedia</div>
                  <div className={`text-lg font-bold tabular-nums mt-1 ${sisaDana < 0 ? 'text-red-700' : 'text-slate-900'}`}>{rp(sisaDana)}</div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Rincian per Kegiatan / Alokasi ({alokasi.length})</h2>
                  <button type="button" onClick={() => onNavigate('alokasi')} className="text-xs font-semibold text-[#3B449B] hover:underline">
                    Kelola Alokasi
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left p-2.5">Kode</th>
                        <th className="text-left p-2.5">Kegiatan</th>
                        <th className="text-right p-2.5">Anggaran</th>
                        <th className="text-right p-2.5">Realisasi</th>
                        <th className="text-right p-2.5">Sisa</th>
                        <th className="text-right p-2.5">Serapan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {alokasi.map((a) => {
                        const ang = Number(a.jumlah_anggaran || 0);
                        const rel = realisasiByAlokasi.get(Number(a.id)) || Number(a.total_realisasi || 0);
                        const sisa = ang - rel;
                        const pct = ang > 0 ? Math.round((rel / ang) * 1000) / 10 : 0;
                        return (
                          <tr key={a.id} className="hover:bg-slate-50">
                            <td className="p-2.5 font-mono text-slate-600">{a.kode_anggaran}</td>
                            <td className="p-2.5 font-medium text-slate-900">{a.nama_kegiatan}</td>
                            <td className="p-2.5 text-right tabular-nums">{rp(ang)}</td>
                            <td className="p-2.5 text-right tabular-nums text-[#3B449B] font-semibold">{rp(rel)}</td>
                            <td className={`p-2.5 text-right tabular-nums font-semibold ${sisa < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{rp(sisa)}</td>
                            <td className="p-2.5 text-right tabular-nums">{pct}%</td>
                          </tr>
                        );
                      })}
                      {alokasi.length === 0 && (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-500">Belum ada alokasi anggaran pada tahun ini.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {mode === 'rekap_kas' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { label: 'Buku Kas Umum (BKU)', rows: bkuRows, tot: bkuTot, target: 'bku' as MenuKey },
                { label: 'Buku Pembantu Kas Tunai', rows: kasRows, tot: kasTot, target: 'buku_kas' as MenuKey },
                { label: 'Buku Pembantu Bank', rows: bankRows, tot: bankTot, target: 'buku_bank' as MenuKey },
              ].map((card) => (
                <div key={card.label} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                  <div className="font-bold text-sm text-slate-900">{card.label}</div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between"><span className="text-slate-500">Jumlah Baris</span><span className="font-semibold tabular-nums">{card.rows.length}</span></div>
                    <div className="flex justify-between"><span className="text-slate-500">Total Penerimaan</span><span className="font-semibold text-emerald-700 tabular-nums">{rp(card.tot.inSum)}</span></div>
                    <div className="flex justify-between"><span className="text-slate-500">Total Pengeluaran</span><span className="font-semibold text-rose-700 tabular-nums">{rp(card.tot.outSum)}</span></div>
                    <div className="flex justify-between pt-2 border-t border-slate-200 font-bold"><span className="text-slate-800">Saldo Akhir</span><span className="text-[#3B449B] tabular-nums">{rp(card.tot.inSum - card.tot.outSum)}</span></div>
                  </div>
                  <button type="button" onClick={() => onNavigate(card.target)} className="w-full py-1.5 text-xs font-semibold text-[#3B449B] bg-indigo-50 hover:bg-indigo-100 rounded border border-indigo-200">
                    Buka Buku Lengkap
                  </button>
                </div>
              ))}
            </div>
          )}

          {mode === 'honor' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">Rekap Penerima Honorarium ({honorRows.length} baris)</h2>
                <button type="button" onClick={() => onNavigate('cetak_spj')} className="inline-flex items-center gap-1 text-xs font-semibold text-[#3B449B] hover:underline">
                  <Printer className="w-3.5 h-3.5" /> Cetak di Paket LPJ
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left p-2.5">Tanggal</th>
                      <th className="text-left p-2.5">No. Bukti</th>
                      <th className="text-left p-2.5">Nama Penerima</th>
                      <th className="text-left p-2.5">Uraian</th>
                      <th className="text-right p-2.5">Nominal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {honorRows.map((h) => (
                      <tr key={h.key} className="hover:bg-slate-50">
                        <td className="p-2.5 whitespace-nowrap">{h.tanggal}</td>
                        <td className="p-2.5 font-mono text-slate-600">{h.nomor}</td>
                        <td className="p-2.5 font-semibold text-slate-900">{h.nama}</td>
                        <td className="p-2.5 text-slate-600 max-w-md truncate">{h.uraian}</td>
                        <td className="p-2.5 text-right font-semibold tabular-nums">{rp(h.nominal)}</td>
                      </tr>
                    ))}
                    {honorRows.length === 0 && (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada transaksi honorarium tercatat pada tahun ini.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {mode === 'pembelian' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">Daftar Pembelian Barang &amp; Jasa ({trxOut.length} transaksi)</h2>
                <button type="button" onClick={() => onNavigate('pengeluaran')} className="text-xs font-semibold text-[#3B449B] hover:underline">
                  Kelola Pengeluaran
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left p-2.5">Tanggal</th>
                      <th className="text-left p-2.5">No. Transaksi</th>
                      <th className="text-left p-2.5">Uraian (Format BKU)</th>
                      <th className="text-left p-2.5">Rekanan / Penerima</th>
                      <th className="text-right p-2.5">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trxOut.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="p-2.5 whitespace-nowrap">{t.tanggal}</td>
                        <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">{t.nomor_transaksi}</td>
                        <td className="p-2.5 text-slate-800 max-w-md">{t.uraian}</td>
                        <td className="p-2.5 text-slate-600">{t.nama_penerima}</td>
                        <td className="p-2.5 text-right font-semibold tabular-nums whitespace-nowrap">{rp(t.total_dibayar)}</td>
                      </tr>
                    ))}
                    {trxOut.length === 0 && (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada transaksi pengeluaran pada tahun ini.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {mode === 'rekap_pajak' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Ringkasan per Jenis Pajak ({pajakRows.length} bukti pajak)</h2>
                  <button type="button" onClick={() => onNavigate('perpajakan')} className="text-xs font-semibold text-[#3B449B] hover:underline">
                    Input / Setor Pajak
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left p-2.5">Jenis Pajak</th>
                        <th className="text-right p-2.5">Jumlah Transaksi</th>
                        <th className="text-right p-2.5">Total Dipungut</th>
                        <th className="text-right p-2.5">Sudah Disetor</th>
                        <th className="text-right p-2.5">Belum Disetor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {Array.from(pajakByType.entries()).map(([jenis, st]) => (
                        <tr key={jenis}>
                          <td className="p-2.5 font-semibold text-slate-900">{jenis}</td>
                          <td className="p-2.5 text-right tabular-nums">{st.count}</td>
                          <td className="p-2.5 text-right tabular-nums">{rp(st.total)}</td>
                          <td className="p-2.5 text-right tabular-nums text-emerald-700 font-semibold">{rp(st.setor)}</td>
                          <td className={`p-2.5 text-right tabular-nums font-semibold ${st.belum > 0 ? 'text-amber-700' : 'text-slate-500'}`}>{rp(st.belum)}</td>
                        </tr>
                      ))}
                      {pajakByType.size === 0 && (
                        <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada pencatatan pajak pada tahun ini.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {mode === 'verifikasi' && (() => {
            const spjPass = preflight?.summary?.spjPassCount ?? 0;
            const spjTotal = preflight?.summary?.spjTotalCount ?? 0;
            const spjPct = spjTotal > 0 ? Math.round((spjPass / spjTotal) * 100) : 0;
            const spjReady = Boolean(preflight?.summary?.spjReady);
            return (
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <ClipboardCheck className={`w-6 h-6 ${spjReady ? 'text-emerald-700' : 'text-amber-600'}`} />
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        Status Kesiapan LPJ:{' '}
                        {spjReady
                          ? spjPass < spjTotal
                            ? `Siap Cetak (${spjTotal - spjPass} catatan perlu dicek)`
                            : 'Sudah Lengkap & Siap Cetak'
                          : 'Perlu Verifikasi / Ada Kekurangan'}
                      </div>
                      <div className="text-xs text-slate-500">
                        Skor Kesiapan {spjPct}% ({spjPass}/{spjTotal}) · {dokumen.length} dokumen arsip · {trxAktif.length} transaksi aktif
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => onNavigate('persetujuan')} className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded bg-white hover:bg-slate-50">
                      Buka Persetujuan
                    </button>
                    <button type="button" onClick={() => onNavigate('cetak_spj')} className="px-3 py-1.5 text-xs font-semibold bg-[#3B449B] text-white rounded hover:bg-[#2F3782]">
                      Cetak Paket LPJ
                    </button>
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {(preflight?.checks || []).map((c, idx) => (
                    <div key={c.id || idx} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{c.title}</div>
                        <div className="text-slate-500 mt-0.5">{c.summary}</div>
                      </div>
                      <span className={`px-2 py-0.5 rounded font-semibold whitespace-nowrap ${
                        c.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : c.status === 'WARN' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'
                      }`}>
                        {c.status === 'PASS' ? 'Lengkap' : c.status === 'WARN' ? 'Perlu Cek' : 'Belum Lengkap'}
                      </span>
                    </div>
                  ))}
                  {(!preflight || (preflight.checks || []).length === 0) && (
                    <div className="p-6 text-center text-xs text-slate-500">Belum ada hasil pemeriksaan otomatis.</div>
                  )}
                </div>
              </div>
            );
          })()}

          {mode === 'arsip' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FolderArchive className="w-4 h-4 text-[#3B449B]" /> Arsip Cadangan LPJ ({backups.length})
                </h2>
                <button type="button" onClick={() => onNavigate('backup')} className="text-xs font-semibold text-[#3B449B] hover:underline">
                  Buat / Pulihkan Backup
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left p-2.5">Nama Arsip</th>
                      <th className="text-left p-2.5">Jenis</th>
                      <th className="text-right p-2.5">Ukuran</th>
                      <th className="text-left p-2.5">Waktu</th>
                      <th className="text-right p-2.5">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backups.map((b) => (
                      <tr key={b.id}>
                        <td className="p-2.5 font-mono text-slate-900">{b.nama_file}</td>
                        <td className="p-2.5">{b.jenis_backup}</td>
                        <td className="p-2.5 text-right tabular-nums">{Math.round(Number(b.ukuran_bytes || 0) / 1024)} KB</td>
                        <td className="p-2.5 text-slate-500">{b.created_at}</td>
                        <td className="p-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => downloadAuthFile(`/api/backup/download/${b.id}`, b.nama_file).catch((e) => setError(e.message))}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-100"
                          >
                            <FileSpreadsheet className="w-3 h-3" /> Unduh
                          </button>
                        </td>
                      </tr>
                    ))}
                    {backups.length === 0 && (
                      <tr><td colSpan={5} className="p-6 text-center text-slate-500">Belum ada arsip backup tersimpan.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {mode === 'riwayat_cetak' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Riwayat Pencetakan Laporan LPJ ({printLogs.length})</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left p-2.5">Waktu</th>
                      <th className="text-left p-2.5">Jenis Laporan</th>
                      <th className="text-left p-2.5">Tahap</th>
                      <th className="text-left p-2.5">Format</th>
                      <th className="text-left p-2.5">Nama File</th>
                      <th className="text-left p-2.5">Dicetak Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {printLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="p-2.5 whitespace-nowrap text-slate-500">{l.created_at}</td>
                        <td className="p-2.5 font-semibold text-slate-900">{l.jenis_laporan}</td>
                        <td className="p-2.5">{l.tahap}</td>
                        <td className="p-2.5 font-mono">{l.format}</td>
                        <td className="p-2.5 font-mono text-slate-600">{l.nama_file}</td>
                        <td className="p-2.5 text-slate-700">{l.dicetak_oleh_nama || '-'}</td>
                      </tr>
                    ))}
                    {printLogs.length === 0 && (
                      <tr><td colSpan={6} className="p-6 text-center text-slate-500">Belum ada riwayat pencetakan laporan LPJ pada tahun ini.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {mode === 'kunci_tahun' && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">Status Penguncian Tahun Anggaran</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hanya Super Admin Yayasan yang berwenang mengunci atau membuka kunci tahun anggaran.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left p-2.5">Tahun</th>
                      <th className="text-left p-2.5">Tahun Ajaran</th>
                      <th className="text-left p-2.5">Status</th>
                      <th className="text-right p-2.5">Tindakan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tahunList.map((t) => (
                      <tr key={t.id}>
                        <td className="p-2.5 font-bold tabular-nums">{t.tahun}</td>
                        <td className="p-2.5">{t.tahun_ajaran}{t.is_default ? ' (Default)' : ''}</td>
                        <td className="p-2.5">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold ${
                            t.status === 'TUTUP' ? 'bg-slate-200 text-slate-800' : 'bg-emerald-100 text-emerald-800'
                          }`}>
                            {t.status === 'TUTUP' ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                            {t.status === 'TUTUP' ? 'Terkunci (Arsip)' : 'Aktif (Terbuka)'}
                          </span>
                        </td>
                        <td className="p-2.5 text-right">
                          {user.role === 'SUPER_ADMIN_YAYASAN' ? (
                            <button
                              type="button"
                              disabled={busyTahunId === t.id}
                              onClick={() => toggleTahunLock(t)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-semibold ${
                                t.status === 'TUTUP'
                                  ? 'bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                                  : 'bg-slate-800 text-white hover:bg-slate-900'
                              }`}
                            >
                              {t.status === 'TUTUP' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                              {t.status === 'TUTUP' ? 'Buka Kunci' : 'Kunci Tahun'}
                            </button>
                          ) : (
                            <span className="text-slate-400">Hanya Super Admin Yayasan</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
