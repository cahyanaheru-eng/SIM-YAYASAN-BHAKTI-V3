import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import {
  STORAGE_DIR,
  generateNextNumber,
  logAudit,
  rebuildBukuKas,
} from './db.ts';
import { terbilangRupiahLpj } from './lpjTemplate.ts';
import { isMadinUlaOrWustha } from './reportStage.ts';
import { getTahapLifecycleStatus, isTargetLockedInTahap1 } from './tahapLifecycle.ts';

export const BULAN_NAMES_ID = [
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

export interface HonorKolektifEntryInput {
  ustadz_id: number;
  bulan_jumlah?: number;
  nominal: number;
  keterangan?: string;
}

export interface HonorKolektifInput {
  bulan: number;
  tanggal: string;
  metode_pembayaran?: 'TUNAI' | 'TRANSFER';
  kategori_id?: number | null;
  alokasi_id?: number | null;
  nama_kegiatan?: string;
  uraian?: string;
  jenis_pajak?: string;
  tarif_pajak?: number;
  buat_kwitansi_otomatis?: boolean;
  buat_nota_otomatis?: boolean;
  konfirmasi_melebihi_alokasi?: boolean;
  mode?: 'KOLEKTIF' | 'INDIVIDU';
  entries: HonorKolektifEntryInput[];
}

export interface HonorKolektifResult {
  ok: boolean;
  status?: number;
  error?: string;
  overrun?: boolean;
  sisaAlokasi?: number;
  createdCount: number;
  transaksiIds: number[];
  nomorTransaksiList: string[];
  subtotal: number;
  pajak: number;
  totalDibayar: number;
  penerimaCount: number;
}

function sanitizeNomorFolder(nomor: string): string {
  return String(nomor || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function resolveDefaultHonorKategoriId(db: Database.Database, jenjangId: number): number | null {
  const isMadin = isMadinUlaOrWustha(db, jenjangId);
  if (isMadin) {
    const madinKat = db
      .prepare(
        `SELECT id FROM kategori_belanja
         WHERE aktif = 1 AND (kode_kategori = '5.1.10' OR LOWER(nama_kategori) LIKE '%honor%' OR LOWER(nama_kategori) LIKE '%ustadz%')
         ORDER BY CASE WHEN kode_kategori = '5.1.10' THEN 0 ELSE 1 END, id ASC LIMIT 1`
      )
      .get() as { id: number } | undefined;
    if (madinKat?.id) return Number(madinKat.id);
  }
  const kat = db
    .prepare(
      `SELECT id FROM kategori_belanja
       WHERE aktif = 1 AND (kode_kategori = '5.1.10' OR LOWER(nama_kategori) LIKE '%honor%' OR LOWER(nama_kategori) LIKE '%guru%')
       ORDER BY CASE WHEN kode_kategori = '5.1.10' THEN 0 ELSE 1 END, id ASC LIMIT 1`
    )
    .get() as { id: number } | undefined;
  return kat?.id ? Number(kat.id) : null;
}

export function createHonorKolektif(
  db: Database.Database,
  actorId: number,
  jenjangId: number,
  tahun: number,
  input: HonorKolektifInput
): HonorKolektifResult {
  const emptyError = (status: number, error: string, extra?: Partial<HonorKolektifResult>): HonorKolektifResult => ({
    ok: false,
    status,
    error,
    createdCount: 0,
    transaksiIds: [],
    nomorTransaksiList: [],
    subtotal: 0,
    pajak: 0,
    totalDibayar: 0,
    penerimaCount: 0,
    ...extra,
  });

  const bulanNum = Number(input.bulan);
  if (!Number.isInteger(bulanNum) || bulanNum < 1 || bulanNum > 12) {
    return emptyError(400, 'Pilih bulan pembayaran honorarium yang valid (Januari–Desember).');
  }
  const bulanNama = BULAN_NAMES_ID[bulanNum - 1];

  const tanggal = String(input.tanggal || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    return emptyError(400, 'Tanggal pembayaran wajib diisi dengan format YYYY-MM-DD.');
  }
  if (Number(tanggal.slice(0, 4)) !== tahun) {
    return emptyError(400, `Tanggal pembayaran harus berada di Tahun Anggaran ${tahun}.`);
  }

  const stageStatus = getTahapLifecycleStatus(db, jenjangId, tahun);
  if (stageStatus?.onlyTahap2 && isTargetLockedInTahap1(db, jenjangId, tahun, tanggal)) {
    return emptyError(
      403,
      `Tahap I Tahun ${tahun} telah ditutup dan diarsipkan. Pembayaran honor baru hanya diperbolehkan di Tahap II (mulai ${tahun}-07-01).`
    );
  }

  const metode: 'TUNAI' | 'TRANSFER' = input.metode_pembayaran === 'TRANSFER' ? 'TRANSFER' : 'TUNAI';
  const mode: 'KOLEKTIF' | 'INDIVIDU' = input.mode === 'INDIVIDU' ? 'INDIVIDU' : 'KOLEKTIF';
  const buatKwitansi = input.buat_kwitansi_otomatis !== false;
  const buatNota = input.buat_nota_otomatis !== false;

  const rawEntries = Array.isArray(input.entries) ? input.entries : [];
  if (rawEntries.length === 0) {
    return emptyError(400, 'Pilih minimal 1 guru/ustadz penerima honorarium.');
  }

  // Validate and load teachers belonging strictly to the active unit
  const ustadzRows = db
    .prepare('SELECT id, nama, jabatan, status_npwp, npwp, no_rekening, nama_bank, honor_bulanan FROM ustadz WHERE jenjang_id = ? AND tahun = ?')
    .all(jenjangId, tahun) as Array<{
      id: number;
      nama: string;
      jabatan: string;
      status_npwp: string;
      npwp: string;
      no_rekening: string;
      nama_bank: string;
      honor_bulanan: number;
    }>;
  const ustadzMap = new Map(ustadzRows.map((u) => [Number(u.id), u]));

  const resolvedEntries: Array<{
    ustadz_id: number;
    nama: string;
    jabatan: string;
    bulan_jumlah: number;
    nominal: number;
    keterangan: string;
    no_rekening: string;
    nama_bank: string;
  }> = [];
  const seenUstadzIds = new Set<number>();

  for (const e of rawEntries) {
    const uid = Number(e.ustadz_id);
    if (!Number.isInteger(uid) || uid <= 0) {
      return emptyError(400, 'Data penerima guru/ustadz tidak valid.');
    }
    if (seenUstadzIds.has(uid)) {
      return emptyError(400, 'Terdapat guru/ustadz duplikat dalam daftar honor kolektif.');
    }
    seenUstadzIds.add(uid);

    const teacher = ustadzMap.get(uid);
    if (!teacher) {
      return emptyError(403, `Guru/Ustadz ID ${uid} tidak terdaftar pada lembaga dan tahun anggaran aktif.`);
    }
    const nominal = Math.round(Number(e.nominal || 0));
    const bulanJumlah = Math.max(1, Number(e.bulan_jumlah || 1));
    if (!Number.isFinite(nominal) || nominal <= 0) {
      return emptyError(400, `Nominal honor untuk ${teacher.nama} harus lebih dari Rp0.`);
    }
    if (!Number.isFinite(bulanJumlah) || bulanJumlah <= 0) {
      return emptyError(400, `Jumlah bulan/satuan honor untuk ${teacher.nama} tidak valid.`);
    }
    resolvedEntries.push({
      ustadz_id: uid,
      nama: teacher.nama,
      jabatan: teacher.jabatan || 'Ustadz / Guru',
      bulan_jumlah: bulanJumlah,
      nominal,
      keterangan: String(e.keterangan || '').trim(),
      no_rekening: teacher.no_rekening || '',
      nama_bank: teacher.nama_bank || '',
    });
  }

  let kategoriId: number | null = null;
  if (input.kategori_id) {
    const kat = db.prepare('SELECT id FROM kategori_belanja WHERE id = ?').get(Number(input.kategori_id)) as { id: number } | undefined;
    if (!kat) return emptyError(400, 'Kategori belanja tidak ditemukan.');
    kategoriId = Number(kat.id);
  } else {
    kategoriId = resolveDefaultHonorKategoriId(db, jenjangId);
  }

  let alokasiId: number | null = null;
  if (input.alokasi_id) {
    const alokOwner = db.prepare('SELECT id, jenjang_id FROM alokasi_anggaran WHERE id = ?').get(Number(input.alokasi_id)) as
      | { id: number; jenjang_id: number }
      | undefined;
    if (!alokOwner) return emptyError(400, 'Alokasi anggaran tidak ditemukan.');
    if (alokOwner.jenjang_id !== jenjangId) {
      return emptyError(403, 'Alokasi anggaran tersebut bukan milik lembaga aktif.');
    }
    alokasiId = Number(alokOwner.id);
  }

  const jenisPajak = String(input.jenis_pajak || 'NON_PAJAK').trim().toUpperCase() || 'NON_PAJAK';
  let tarifPajak = Math.max(0, Number(input.tarif_pajak ?? 0));
  if (jenisPajak !== 'NON_PAJAK' && (input.tarif_pajak === undefined || input.tarif_pajak === null)) {
    const cfg = db
      .prepare('SELECT tarif_persen FROM konfigurasi_pajak WHERE UPPER(kode_pajak) = ? AND aktif = 1 LIMIT 1')
      .get(jenisPajak) as { tarif_persen: number } | undefined;
    tarifPajak = cfg ? Number(cfg.tarif_persen || 0) : 0;
  }
  if (!Number.isFinite(tarifPajak) || tarifPajak < 0) {
    return emptyError(400, 'Tarif pajak tidak boleh bernilai negatif.');
  }

  const subtotalTotal = resolvedEntries.reduce((s, r) => s + r.nominal, 0);
  const perEntryTaxes = resolvedEntries.map((r) =>
    jenisPajak !== 'NON_PAJAK' && tarifPajak > 0 ? Math.round((r.nominal * tarifPajak) / 100) : 0
  );
  const collectiveTax =
    jenisPajak !== 'NON_PAJAK' && tarifPajak > 0
      ? mode === 'INDIVIDU'
        ? perEntryTaxes.reduce((s, t) => s + t, 0)
        : Math.round((subtotalTotal * tarifPajak) / 100)
      : 0;
  const grandTotalDibayar = subtotalTotal + collectiveTax;

  let melebihiAlokasi = 0;
  if (alokasiId) {
    const alok = db
      .prepare(
        `SELECT a.jumlah_anggaran,
                COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) as terpakai
         FROM alokasi_anggaran a WHERE a.id = ? AND a.jenjang_id = ?`
      )
      .get(alokasiId, jenjangId) as { jumlah_anggaran: number; terpakai: number } | undefined;
    if (alok && alok.terpakai + grandTotalDibayar > alok.jumlah_anggaran) {
      if (!input.konfirmasi_melebihi_alokasi) {
        const sisa = alok.jumlah_anggaran - alok.terpakai;
        return emptyError(
          409,
          `Total pembayaran honor (Rp${grandTotalDibayar.toLocaleString('id-ID')}) melebihi sisa alokasi anggaran (Sisa: Rp${sisa.toLocaleString('id-ID')}). Konfirmasikan pengajuan persetujuan Kepala Madrasah untuk melanjutkan.`,
          { overrun: true, sisaAlokasi: sisa }
        );
      }
      melebihiAlokasi = 1;
    }
  }

  const namaKegiatan = String(input.nama_kegiatan || '').trim() || `Pembayaran Honorarium Bulanan (${bulanNama} ${tahun})`;
  const defaultUraian = `Pembayaran Honorarium Ustadz/Guru Bulan ${bulanNama} ${tahun} (${resolvedEntries.length} orang)`;
  const customUraian = String(input.uraian || '').trim();

  const profil = db
    .prepare('SELECT nama_madrasah, nama_bendahara, alamat FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1')
    .get(jenjangId) as { nama_madrasah?: string; nama_bendahara?: string; alamat?: string } | undefined;
  const actorExists = Boolean(db.prepare('SELECT 1 FROM pengguna WHERE id = ? LIMIT 1').get(actorId));
  const safeActorId = actorExists ? actorId : null;

  const insTrx = db.prepare(
    `INSERT INTO transaksi (
      jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
      uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
      honor_penerima_json, status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
    ) VALUES (?, ?, ?, ?, 'PENGELUARAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', 'BELUM_LENGKAP', 'MENUNGGU', ?, ?, ?)`
  );
  const insItem = db.prepare(
    `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
  );
  const insPajak = db.prepare(
    `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
     VALUES (?, ?, ?, ?, ?, ?, 'BELUM_SETOR')`
  );
  const insKwitansi = db.prepare(
    `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'F4')`
  );
  const insNota = db.prepare(
    `INSERT INTO nota (jenjang_id, transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
  );

  const commitPayroll = db.transaction(() => {
    const transaksiIds: number[] = [];
    const nomorTransaksiList: string[] = [];

    if (mode === 'KOLEKTIF') {
      const trxNomor = generateNextNumber(db, 'TRANSAKSI', jenjangId, tahun);
      const archiveRel = path.join('bukti_transaksi', `jenjang_${jenjangId}`, sanitizeNomorFolder(trxNomor));
      const archiveAbs = path.join(STORAGE_DIR, archiveRel);
      if (!fs.existsSync(archiveAbs)) fs.mkdirSync(archiveAbs, { recursive: true });

      const recipientSummary =
        resolvedEntries.length === 1
          ? resolvedEntries[0].nama
          : `${resolvedEntries[0].nama}, dkk (${resolvedEntries.length} Ustadz/Guru)`;
      const uraian = customUraian || defaultUraian;

      const honorPenerimaJson = JSON.stringify(
        resolvedEntries.map((e, i) => ({
          ustadz_id: e.ustadz_id,
          nama: e.nama,
          jabatan: e.jabatan,
          bulan_jumlah: e.bulan_jumlah,
          nominal: e.nominal,
          pajak: perEntryTaxes[i],
          diterima: e.nominal,
          keterangan: e.keterangan,
        }))
      );

      const info = insTrx.run(
        jenjangId,
        tahun,
        trxNomor,
        tanggal,
        kategoriId,
        alokasiId,
        namaKegiatan,
        uraian,
        recipientSummary,
        profil?.alamat || '',
        metode,
        subtotalTotal,
        collectiveTax,
        grandTotalDibayar,
        honorPenerimaJson,
        melebihiAlokasi,
        archiveRel,
        safeActorId
      );
      const trxId = Number(info.lastInsertRowid);
      transaksiIds.push(trxId);
      nomorTransaksiList.push(trxNomor);

      for (let i = 0; i < resolvedEntries.length; i++) {
        const e = resolvedEntries[i];
        const unitHarga = e.bulan_jumlah > 1 && e.nominal % e.bulan_jumlah === 0 ? e.nominal / e.bulan_jumlah : e.nominal;
        const vol = e.bulan_jumlah > 1 && e.nominal % e.bulan_jumlah === 0 ? e.bulan_jumlah : 1;
        const itemLabel = `Honor ${e.nama} (${e.jabatan}) — ${bulanNama} ${tahun}${e.keterangan ? ` · ${e.keterangan}` : ''}`;
        insItem.run(jenjangId, trxId, itemLabel, vol, 'OB', unitHarga, perEntryTaxes[i], e.nominal);
      }

      if (jenisPajak !== 'NON_PAJAK' && collectiveTax > 0) {
        insPajak.run(jenjangId, trxId, jenisPajak, subtotalTotal, tarifPajak, collectiveTax);
      }

      if (buatKwitansi) {
        const kwtNo = generateNextNumber(db, 'KWITANSI', jenjangId, tahun);
        insKwitansi.run(
          jenjangId,
          trxId,
          kwtNo,
          tanggal,
          `Bendahara ${profil?.nama_madrasah || 'Madrasah Miftahul Ulum'}`,
          grandTotalDibayar,
          terbilangRupiahLpj(grandTotalDibayar),
          uraian,
          recipientSummary
        );
      }

      if (buatNota) {
        const notaNo = generateNextNumber(db, 'NOTA', jenjangId, tahun);
        insNota.run(
          jenjangId,
          trxId,
          notaNo,
          tanggal,
          recipientSummary,
          profil?.alamat || '',
          profil?.nama_bendahara || profil?.nama_madrasah || 'Bendahara Madrasah',
          subtotalTotal,
          collectiveTax,
          grandTotalDibayar
        );
      }
    } else {
      for (let i = 0; i < resolvedEntries.length; i++) {
        const e = resolvedEntries[i];
        const tax = perEntryTaxes[i];
        const total = e.nominal + tax;
        const trxNomor = generateNextNumber(db, 'TRANSAKSI', jenjangId, tahun);
        const archiveRel = path.join('bukti_transaksi', `jenjang_${jenjangId}`, sanitizeNomorFolder(trxNomor));
        const archiveAbs = path.join(STORAGE_DIR, archiveRel);
        if (!fs.existsSync(archiveAbs)) fs.mkdirSync(archiveAbs, { recursive: true });

        const uraianPerOrang = `${customUraian || `Honorarium Bulan ${bulanNama} ${tahun}`} — ${e.nama}${
          e.keterangan ? ` (${e.keterangan})` : ''
        }`;
        const rekeningNote = e.no_rekening ? `${e.nama_bank || 'Rekening'} ${e.no_rekening}` : '';

        const honorSingleJson = JSON.stringify([
          {
            ustadz_id: e.ustadz_id,
            nama: e.nama,
            jabatan: e.jabatan,
            bulan_jumlah: e.bulan_jumlah,
            nominal: e.nominal,
            pajak: tax,
            diterima: e.nominal,
            keterangan: e.keterangan,
          },
        ]);

        const info = insTrx.run(
          jenjangId,
          tahun,
          trxNomor,
          tanggal,
          kategoriId,
          alokasiId,
          namaKegiatan,
          uraianPerOrang,
          e.nama,
          rekeningNote,
          metode,
          e.nominal,
          tax,
          total,
          honorSingleJson,
          melebihiAlokasi,
          archiveRel,
          safeActorId
        );
        const trxId = Number(info.lastInsertRowid);
        transaksiIds.push(trxId);
        nomorTransaksiList.push(trxNomor);

        const unitHarga = e.bulan_jumlah > 1 && e.nominal % e.bulan_jumlah === 0 ? e.nominal / e.bulan_jumlah : e.nominal;
        const vol = e.bulan_jumlah > 1 && e.nominal % e.bulan_jumlah === 0 ? e.bulan_jumlah : 1;
        insItem.run(
          jenjangId,
          trxId,
          `Honor ${e.nama} (${e.jabatan}) — ${bulanNama} ${tahun}`,
          vol,
          'OB',
          unitHarga,
          tax,
          e.nominal
        );

        if (jenisPajak !== 'NON_PAJAK' && tax > 0) {
          insPajak.run(jenjangId, trxId, jenisPajak, e.nominal, tarifPajak, tax);
        }

        if (buatKwitansi) {
          const kwtNo = generateNextNumber(db, 'KWITANSI', jenjangId, tahun);
          insKwitansi.run(
            jenjangId,
            trxId,
            kwtNo,
            tanggal,
            `Bendahara ${profil?.nama_madrasah || 'Madrasah Miftahul Ulum'}`,
            total,
            terbilangRupiahLpj(total),
            uraianPerOrang,
            e.nama
          );
        }

        if (buatNota) {
          const notaNo = generateNextNumber(db, 'NOTA', jenjangId, tahun);
          insNota.run(
            jenjangId,
            trxId,
            notaNo,
            tanggal,
            e.nama,
            rekeningNote,
            profil?.nama_bendahara || profil?.nama_madrasah || 'Bendahara Madrasah',
            e.nominal,
            tax,
            total
          );
        }
      }
    }

    logAudit(
      db,
      safeActorId,
      'BAYAR_HONOR_KOLEKTIF',
      'transaksi',
      transaksiIds[0] || null,
      `Pembayaran honor kolektif (${mode}) ${bulanNama} ${tahun} untuk ${resolvedEntries.length} penerima (Total Rp${grandTotalDibayar})`,
      jenjangId
    );

    return { transaksiIds, nomorTransaksiList };
  });

  const { transaksiIds, nomorTransaksiList } = commitPayroll();
  rebuildBukuKas(db, jenjangId, tahun);
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore if reader holds lock
  }

  return {
    ok: true,
    createdCount: transaksiIds.length,
    transaksiIds,
    nomorTransaksiList,
    subtotal: subtotalTotal,
    pajak: collectiveTax,
    totalDibayar: grandTotalDibayar,
    penerimaCount: resolvedEntries.length,
  };
}
