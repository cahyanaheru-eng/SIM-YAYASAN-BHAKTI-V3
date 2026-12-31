import type express from 'express';
import type Database from 'better-sqlite3';
import { getDb, getTahunFromReq } from './db.ts';
import { requireAuth, resolveAuthorizedJenjangId } from './auth.ts';
import { shouldZeroPriorStage } from './reportStage.ts';

export interface KasTerpaduDailyMovement {
  id: string;
  sumber: 'BOS' | 'IURAN';
  kanal: 'TUNAI' | 'BANK' | 'TRANSFER' | 'QRIS';
  tanggal: string;
  nomor_bukti: string;
  arah: 'MASUK' | 'KELUAR';
  uraian: string;
  nominal: number;
}

export interface KasTerpaduSummary {
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  tahun: number;
  tanggal: string;
  bos_stage_start: string;
  tahap_1_closed_zeroed: boolean;
  bos: {
    saldo_tunai: number;
    saldo_bank: number;
    saldo_bku: number;
    total_termasuk_bank: number;
    selisih_bku_vs_komponen: number;
    harian_tunai_masuk: number;
    harian_tunai_keluar: number;
    harian_bank_masuk: number;
    harian_bank_keluar: number;
    harian_trx_count: number;
    tanggal_aktivitas_terakhir: string | null;
  };
  iuran: {
    saldo_tunai: number;
    saldo_transfer: number;
    saldo_qris: number;
    saldo_bank: number;
    total_saldo: number;
    harian_tunai_masuk: number;
    harian_tunai_keluar: number;
    harian_non_tunai_masuk: number;
    harian_non_tunai_keluar: number;
    harian_trx_count: number;
    tanggal_aktivitas_terakhir: string | null;
  };
  terpadu: {
    brankas_tunai_gabungan: number;
    saldo_bank_gabungan: number;
    total_kas_gabungan: number;
    harian_tunai_neto: number;
    harian_bank_neto: number;
    harian_total_neto: number;
  };
  mutasi_hari_ini: KasTerpaduDailyMovement[];
}

function resolveDefaultTanggal(tahun: number): string {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (now.getFullYear() === tahun) return todayIso;
  return `${tahun}-12-31`;
}

export function buildKasTerpaduSummary(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tanggalInput?: string
): KasTerpaduSummary {
  const jenjang = (db.prepare('SELECT id, kode, nama_singkat, nama FROM jenjang WHERE id = ? LIMIT 1').get(jenjangId) as any) || {
    id: jenjangId,
    kode: `J${jenjangId}`,
    nama_singkat: 'Unit',
    nama: 'Unit',
  };

  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(String(tanggalInput || '').trim())
    ? String(tanggalInput).trim()
    : resolveDefaultTanggal(tahun);

  const tahap1ClosedZeroed = shouldZeroPriorStage(db, jenjangId, tahun);
  const bosStageStart = tahap1ClosedZeroed && tanggal >= `${tahun}-07-01` ? `${tahun}-07-01` : `${tahun}-01-01`;

  // 1. Kas BOS / BOSP / BPPDGS (buku_kas)
  const bosCumRows = db
    .prepare(
      `SELECT jenis_buku,
              COALESCE(SUM(penerimaan), 0) as total_masuk,
              COALESCE(SUM(pengeluaran), 0) as total_keluar
       FROM buku_kas
       WHERE jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?
       GROUP BY jenis_buku`
    )
    .all(jenjangId, tahun, bosStageStart, tanggal) as Array<{
    jenis_buku: string;
    total_masuk: number;
    total_keluar: number;
  }>;

  const bosCumByJenis = new Map<string, number>();
  for (const r of bosCumRows) {
    bosCumByJenis.set(r.jenis_buku, Number(r.total_masuk || 0) - Number(r.total_keluar || 0));
  }

  const bosSaldoTunai = Number(bosCumByJenis.get('KAS') ?? 0);
  const bosSaldoBank = Number(bosCumByJenis.get('BANK') ?? 0);
  const bosSaldoBku = Number(bosCumByJenis.get('BKU') ?? 0);

  const bosDailyRows = db
    .prepare(
      `SELECT id, jenis_buku, tanggal, nomor_bukti, uraian, penerimaan, pengeluaran
       FROM buku_kas
       WHERE jenjang_id = ? AND tahun = ? AND tanggal = ? AND jenis_buku IN ('KAS', 'BANK')
       ORDER BY id ASC`
    )
    .all(jenjangId, tahun, tanggal) as Array<{
    id: number;
    jenis_buku: 'KAS' | 'BANK';
    tanggal: string;
    nomor_bukti: string;
    uraian: string;
    penerimaan: number;
    pengeluaran: number;
  }>;

  let bosHarianTunaiMasuk = 0;
  let bosHarianTunaiKeluar = 0;
  let bosHarianBankMasuk = 0;
  let bosHarianBankKeluar = 0;
  const mutasiHariIni: KasTerpaduDailyMovement[] = [];

  for (const r of bosDailyRows) {
    const masuk = Number(r.penerimaan || 0);
    const keluar = Number(r.pengeluaran || 0);
    if (r.jenis_buku === 'KAS') {
      bosHarianTunaiMasuk += masuk;
      bosHarianTunaiKeluar += keluar;
    } else {
      bosHarianBankMasuk += masuk;
      bosHarianBankKeluar += keluar;
    }
    if (masuk > 0) {
      mutasiHariIni.push({
        id: `BOS-${r.id}-IN`,
        sumber: 'BOS',
        kanal: r.jenis_buku === 'KAS' ? 'TUNAI' : 'BANK',
        tanggal: r.tanggal,
        nomor_bukti: r.nomor_bukti,
        arah: 'MASUK',
        uraian: r.uraian,
        nominal: masuk,
      });
    }
    if (keluar > 0) {
      mutasiHariIni.push({
        id: `BOS-${r.id}-OUT`,
        sumber: 'BOS',
        kanal: r.jenis_buku === 'KAS' ? 'TUNAI' : 'BANK',
        tanggal: r.tanggal,
        nomor_bukti: r.nomor_bukti,
        arah: 'KELUAR',
        uraian: r.uraian,
        nominal: keluar,
      });
    }
  }

  const bosLastDateRow = db
    .prepare('SELECT MAX(tanggal) as last_tgl FROM buku_kas WHERE jenjang_id = ? AND tahun = ? AND tanggal <= ?')
    .get(jenjangId, tahun, tanggal) as { last_tgl: string | null } | undefined;

  // 2. Kas Iuran Non-BOS (iuran_kas, status = 'SAH')
  const iuranCumRows = db
    .prepare(
      `SELECT metode,
              COALESCE(SUM(CASE WHEN jenis = 'MASUK' THEN jumlah ELSE 0 END), 0) as total_masuk,
              COALESCE(SUM(CASE WHEN jenis = 'KELUAR' THEN jumlah ELSE 0 END), 0) as total_keluar
       FROM iuran_kas
       WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH' AND tanggal <= ?
       GROUP BY metode`
    )
    .all(jenjangId, tahun, tanggal) as Array<{ metode: string; total_masuk: number; total_keluar: number }>;

  const iuranSaldoByMetode = new Map<string, number>();
  for (const r of iuranCumRows) {
    iuranSaldoByMetode.set(r.metode, Number(r.total_masuk || 0) - Number(r.total_keluar || 0));
  }
  const iuranSaldoTunai = Number(iuranSaldoByMetode.get('TUNAI') ?? 0);
  const iuranSaldoTransfer = Number(iuranSaldoByMetode.get('TRANSFER') ?? 0);
  const iuranSaldoQris = Number(iuranSaldoByMetode.get('QRIS') ?? 0);
  const iuranSaldoBank = iuranSaldoTransfer + iuranSaldoQris;

  const iuranDailyRows = db
    .prepare(
      `SELECT id, tanggal, nomor_bukti, jenis, metode, kategori, uraian, jumlah
       FROM iuran_kas
       WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH' AND tanggal = ?
       ORDER BY id ASC`
    )
    .all(jenjangId, tahun, tanggal) as Array<{
    id: number;
    tanggal: string;
    nomor_bukti: string;
    jenis: 'MASUK' | 'KELUAR';
    metode: 'TUNAI' | 'TRANSFER' | 'QRIS';
    kategori: string;
    uraian: string;
    jumlah: number;
  }>;

  let iuranHarianTunaiMasuk = 0;
  let iuranHarianTunaiKeluar = 0;
  let iuranHarianNonTunaiMasuk = 0;
  let iuranHarianNonTunaiKeluar = 0;

  for (const r of iuranDailyRows) {
    const amt = Number(r.jumlah || 0);
    if (r.metode === 'TUNAI') {
      if (r.jenis === 'MASUK') iuranHarianTunaiMasuk += amt;
      else iuranHarianTunaiKeluar += amt;
    } else {
      if (r.jenis === 'MASUK') iuranHarianNonTunaiMasuk += amt;
      else iuranHarianNonTunaiKeluar += amt;
    }
    mutasiHariIni.push({
      id: `IURAN-${r.id}`,
      sumber: 'IURAN',
      kanal: r.metode,
      tanggal: r.tanggal,
      nomor_bukti: r.nomor_bukti,
      arah: r.jenis,
      uraian: r.kategori ? `[${r.kategori}] ${r.uraian}` : r.uraian,
      nominal: amt,
    });
  }

  const iuranLastDateRow = db
    .prepare("SELECT MAX(tanggal) as last_tgl FROM iuran_kas WHERE jenjang_id = ? AND tahun = ? AND status = 'SAH' AND tanggal <= ?")
    .get(jenjangId, tahun, tanggal) as { last_tgl: string | null } | undefined;

  const brankasTunaiGabungan = bosSaldoTunai + iuranSaldoTunai;
  const saldoBankGabungan = bosSaldoBank + iuranSaldoBank;
  const totalKasGabungan = brankasTunaiGabungan + saldoBankGabungan;

  const harianTunaiNeto =
    bosHarianTunaiMasuk - bosHarianTunaiKeluar + (iuranHarianTunaiMasuk - iuranHarianTunaiKeluar);
  const harianBankNeto =
    bosHarianBankMasuk - bosHarianBankKeluar + (iuranHarianNonTunaiMasuk - iuranHarianNonTunaiKeluar);

  return {
    jenjang_id: jenjangId,
    jenjang_kode: String(jenjang.kode || `J${jenjangId}`),
    jenjang_nama: String(jenjang.nama_singkat || jenjang.nama || 'Unit'),
    tahun,
    tanggal,
    bos_stage_start: bosStageStart,
    tahap_1_closed_zeroed: tahap1ClosedZeroed,
    bos: {
      saldo_tunai: bosSaldoTunai,
      saldo_bank: bosSaldoBank,
      saldo_bku: bosSaldoBku,
      total_termasuk_bank: bosSaldoTunai + bosSaldoBank,
      selisih_bku_vs_komponen: bosSaldoBku - (bosSaldoTunai + bosSaldoBank),
      harian_tunai_masuk: bosHarianTunaiMasuk,
      harian_tunai_keluar: bosHarianTunaiKeluar,
      harian_bank_masuk: bosHarianBankMasuk,
      harian_bank_keluar: bosHarianBankKeluar,
      harian_trx_count: bosDailyRows.length,
      tanggal_aktivitas_terakhir: bosLastDateRow?.last_tgl ?? null,
    },
    iuran: {
      saldo_tunai: iuranSaldoTunai,
      saldo_transfer: iuranSaldoTransfer,
      saldo_qris: iuranSaldoQris,
      saldo_bank: iuranSaldoBank,
      total_saldo: iuranSaldoTunai + iuranSaldoBank,
      harian_tunai_masuk: iuranHarianTunaiMasuk,
      harian_tunai_keluar: iuranHarianTunaiKeluar,
      harian_non_tunai_masuk: iuranHarianNonTunaiMasuk,
      harian_non_tunai_keluar: iuranHarianNonTunaiKeluar,
      harian_trx_count: iuranDailyRows.length,
      tanggal_aktivitas_terakhir: iuranLastDateRow?.last_tgl ?? null,
    },
    terpadu: {
      brankas_tunai_gabungan: brankasTunaiGabungan,
      saldo_bank_gabungan: saldoBankGabungan,
      total_kas_gabungan: totalKasGabungan,
      harian_tunai_neto: harianTunaiNeto,
      harian_bank_neto: harianBankNeto,
      harian_total_neto: harianTunaiNeto + harianBankNeto,
    },
    mutasi_hari_ini: mutasiHariIni,
  };
}

export function registerKasTerpaduRoutes(app: express.Express) {
  app.get('/api/kas-terpadu/ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tanggal = req.query.tanggal ? String(req.query.tanggal).trim() : undefined;
    try {
      res.json(buildKasTerpaduSummary(db, jenjangId, tahun, tanggal));
    } catch (e: any) {
      res.status(500).json({ error: e.message || 'Gagal menyusun ringkasan saldo kas terpadu.' });
    }
  });
}
