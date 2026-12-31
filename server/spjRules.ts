import path from 'path';
import type Database from 'better-sqlite3';

export const KONSUMSI_REGEX = /\b(makan|minum|konsumsi|snack|jamuan|prasmanan|nasi|kue|rapat)\b/i;
export const HONOR_REGEX = /\b(honor|honorarium|transport|gaji|insentif|bisyaroh)\b/i;

export interface ResolvedHonorRecipient {
  ustadz_id: number | null;
  nama: string;
  jabatan: string;
  bulan_jumlah: number;
  nominal: number;
  pajak: number;
  diterima: number;
  keterangan: string;
}

export function normPersonName(name: string | null | undefined): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function isKonsumsiTransaction(trx: any): boolean {
  if (!trx || trx.jenis_transaksi !== 'PENGELUARAN') return false;
  return KONSUMSI_REGEX.test(`${trx.nama_kegiatan || ''} ${trx.uraian || ''}`);
}

export function isHonorTransaction(trx: any): boolean {
  if (!trx || trx.jenis_transaksi !== 'PENGELUARAN') return false;
  if (HONOR_REGEX.test(`${trx.nama_kegiatan || ''} ${trx.uraian || ''} ${trx.nama_kategori || ''}`)) {
    return true;
  }
  try {
    const parsed = JSON.parse(trx.honor_penerima_json || '[]');
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

export function resolveHonorRecipientsForTrx(db: Database.Database, trx: any): ResolvedHonorRecipient[] {
  const jenjangId = Number(trx.jenjang_id || 1);
  const tahun = Number(trx.tahun || 2026);
  const ustadzRows = db
    .prepare('SELECT id, nama, jabatan, honor_bulanan, aktif FROM ustadz WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC')
    .all(jenjangId, tahun) as Array<{ id: number; nama: string; jabatan: string; honor_bulanan: number; aktif: number }>;

  const matchUstadzByName = (rawName: string) => {
    const needle = normPersonName(rawName);
    if (!needle) return undefined;
    return (
      ustadzRows.find((u) => normPersonName(u.nama) === needle) ||
      ustadzRows.find((u) => {
        const uNorm = normPersonName(u.nama);
        return uNorm.length >= 4 && (needle.includes(uNorm) || uNorm.includes(needle));
      })
    );
  };

  // 1. Prefer explicit per-transaction honor_penerima_json
  try {
    const parsed = JSON.parse(trx.honor_penerima_json || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((h: any) => {
          const matchedU = h?.ustadz_id
            ? ustadzRows.find((u) => u.id === Number(h.ustadz_id))
            : matchUstadzByName(String(h?.nama || ''));
          const nominal = Math.max(0, Math.round(Number(h?.nominal || 0)));
          const pajak = Math.max(0, Math.round(Number(h?.pajak || 0)));
          const diterima = Math.max(0, Math.round(Number(h?.diterima ?? nominal - pajak)));
          return {
            ustadz_id: matchedU ? matchedU.id : h?.ustadz_id ? Number(h.ustadz_id) : null,
            nama: String(h?.nama || matchedU?.nama || '').trim(),
            jabatan: String(h?.jabatan || matchedU?.jabatan || 'Ustadz / Guru').trim(),
            bulan_jumlah: Math.max(1, Number(h?.bulan_jumlah || 1)),
            nominal,
            pajak,
            diterima,
            keterangan: String(h?.keterangan || '').trim(),
          };
        })
        .filter((r) => r.nama !== '');
    }
  } catch {
    // ignore malformed json
  }

  // 2. Fallback: match detail_transaksi items against ustadz master
  const items = db
    .prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ? ORDER BY id ASC')
    .all(trx.id) as any[];
  const trxSubtotal = Number(trx.jumlah || 0);
  const trxPajak = Number(trx.pajak || 0);

  const matchedFromItems: ResolvedHonorRecipient[] = [];
  for (const it of items) {
    const u = matchUstadzByName(String(it.nama_barang || ''));
    if (u) {
      const nom = Math.max(0, Math.round(Number(it.subtotal || 0)));
      const propTax = trxSubtotal > 0 ? Math.round((trxPajak * nom) / trxSubtotal) : 0;
      matchedFromItems.push({
        ustadz_id: u.id,
        nama: u.nama,
        jabatan: u.jabatan || 'Ustadz / Guru',
        bulan_jumlah: Math.max(1, Number(it.volume || 1)),
        nominal: nom,
        pajak: propTax,
        diterima: Math.max(0, nom - propTax),
        keterangan: it.satuan || 'OB',
      });
    }
  }
  if (matchedFromItems.length > 0) {
    return matchedFromItems;
  }

  // 3. Fallback: match nama_penerima against ustadz master (single recipient transaction)
  const recipientUstadz = matchUstadzByName(String(trx.nama_penerima || ''));
  if (recipientUstadz) {
    const nom = Math.max(0, Math.round(trxSubtotal));
    return [
      {
        ustadz_id: recipientUstadz.id,
        nama: recipientUstadz.nama,
        jabatan: recipientUstadz.jabatan || 'Ustadz / Guru',
        bulan_jumlah: 1,
        nominal: nom,
        pajak: Math.max(0, Math.round(trxPajak)),
        diterima: Math.max(0, Math.round(Number(trx.total_dibayar || nom + trxPajak))),
        keterangan: String(trx.uraian || ''),
      },
    ];
  }

  // 4. Fallback: use detail_transaksi lines (or single summary row) so nominal always matches trx
  if (items.length > 0) {
    return items.map((it) => {
      const nom = Math.max(0, Math.round(Number(it.subtotal || 0)));
      const propTax = trxSubtotal > 0 ? Math.round((trxPajak * nom) / trxSubtotal) : 0;
      return {
        ustadz_id: null,
        nama: String(trx.nama_penerima || it.nama_barang || 'Penerima Honor').trim(),
        jabatan: String(it.nama_barang || trx.uraian || 'Penerima').trim(),
        bulan_jumlah: Math.max(1, Number(it.volume || 1)),
        nominal: nom,
        pajak: propTax,
        diterima: Math.max(0, nom - propTax),
        keterangan: String(it.satuan || 'OB'),
      };
    });
  }

  return [
    {
      ustadz_id: null,
      nama: String(trx.nama_penerima || 'Penerima Honor').trim(),
      jabatan: 'Guru / Ustadz / Penerima',
      bulan_jumlah: 1,
      nominal: Math.max(0, Math.round(trxSubtotal)),
      pajak: Math.max(0, Math.round(trxPajak)),
      diterima: Math.max(0, Math.round(Number(trx.total_dibayar || trxSubtotal))),
      keterangan: String(trx.uraian || ''),
    },
  ];
}

export function matchSkUstadzForRecipients<T extends { ustadz_id: number; nama_ustadz: string }>(
  skList: T[],
  recipients: ResolvedHonorRecipient[]
): T[] {
  const targetIds = new Set(recipients.map((r) => r.ustadz_id).filter((id): id is number => Boolean(id)));
  const targetNames = new Set(recipients.map((r) => normPersonName(r.nama)).filter(Boolean));
  if (targetIds.size === 0 && targetNames.size === 0) return [];
  return skList.filter((sk) => targetIds.has(Number(sk.ustadz_id)) || targetNames.has(normPersonName(sk.nama_ustadz)));
}

export function getLampiranForTransaksi(db: Database.Database, trx: any): any[] {
  const linked = db
    .prepare(
      `SELECT * FROM lampiran_kegiatan
       WHERE transaksi_id = ?
       ORDER BY CASE jenis
         WHEN 'PAKET_RAPAT' THEN 0
         WHEN 'UNDANGAN' THEN 1
         WHEN 'NOTULEN' THEN 2
         WHEN 'DAFTAR_HADIR' THEN 3
         WHEN 'SURAT_TUGAS' THEN 4
         WHEN 'BERITA_ACARA' THEN 5
         ELSE 9
       END, tanggal ASC, id ASC`
    )
    .all(trx.id) as any[];
  return linked;
}

export function evaluateTransaksiSpjRules(db: Database.Database, trx: any) {
  const doks = db
    .prepare('SELECT * FROM dokumen_pendukung WHERE transaksi_id = ? ORDER BY id ASC')
    .all(trx.id) as any[];
  const linkedLampiran = getLampiranForTransaksi(db, trx);
  const sameDateUnlinkedLampiran = db
    .prepare('SELECT * FROM lampiran_kegiatan WHERE jenjang_id = ? AND tahun = ? AND tanggal = ? AND transaksi_id IS NULL ORDER BY id ASC')
    .all(trx.jenjang_id, trx.tahun, trx.tanggal) as any[];
  const allCandidateLampiran = [...linkedLampiran, ...sameDateUnlinkedLampiran];

  const konsumsi = isKonsumsiTransaction(trx);
  const honor = isHonorTransaction(trx);
  const rule1Issues: string[] = [];
  const rule2Issues: string[] = [];

  if (konsumsi) {
    const hasJenis = (j: string) =>
      allCandidateLampiran.some((l) => l.jenis === j || l.jenis === 'PAKET_RAPAT');
    if (!hasJenis('UNDANGAN')) rule1Issues.push('Undangan rapat/kegiatan belum dibuat (Rule *1)');
    if (!hasJenis('NOTULEN')) rule1Issues.push('Notulen rapat/kegiatan belum dibuat (Rule *1)');
    if (!hasJenis('DAFTAR_HADIR')) rule1Issues.push('Daftar Hadir peserta rapat belum dibuat (Rule *1)');

    for (const lk of linkedLampiran) {
      if (['PAKET_RAPAT', 'UNDANGAN', 'NOTULEN', 'DAFTAR_HADIR'].includes(lk.jenis) && lk.tanggal !== trx.tanggal) {
        rule1Issues.push(`Tanggal ${lk.jenis.replace('_', ' ')} (${lk.tanggal}) tidak sama dengan BKU (${trx.tanggal})`);
      }
    }

    const hasFotoKegiatan = doks.some((d) => {
      if (d.jenis_dokumen === 'FOTO_KEGIATAN' || d.jenis_dokumen === 'DOKUMENTASI_KEGIATAN') return true;
      const ext = path.extname(String(d.lokasi_file || d.nama_file || '')).toLowerCase();
      return ['.jpg', '.jpeg', '.png'].includes(ext) && d.jenis_dokumen !== 'NOTA_ASLI' && d.jenis_dokumen !== 'BUKTI_TRANSFER';
    });
    if (!hasFotoKegiatan) {
      rule1Issues.push('Foto Dokumentasi Kegiatan (FOTO_KEGIATAN) belum diunggah (Rule *1)');
    }
  }

  let honorRecipients: ResolvedHonorRecipient[] = [];
  if (honor) {
    honorRecipients = resolveHonorRecipientsForTrx(db, trx);
    const hasDaftarHadir = allCandidateLampiran.some(
      (l) => l.jenis === 'DAFTAR_HADIR' || l.jenis === 'PAKET_RAPAT'
    );
    if (!hasDaftarHadir) {
      rule2Issues.push('Daftar Hadir penerima honor/transport belum dibuat (Rule *2)');
    }
    const skRows = db
      .prepare('SELECT id, ustadz_id FROM sk_ustadz WHERE jenjang_id = ? AND tahun = ?')
      .all(trx.jenjang_id, trx.tahun) as Array<{ id: number; ustadz_id: number }>;
    const skUstadzIds = new Set(skRows.map((r) => Number(r.ustadz_id)));
    const ustadzWithoutSk: string[] = [];
    for (const r of honorRecipients) {
      if (r.ustadz_id && !skUstadzIds.has(r.ustadz_id)) {
        ustadzWithoutSk.push(r.nama);
      }
    }
    if (ustadzWithoutSk.length > 0) {
      rule2Issues.push(`SK Guru/Ustadz belum diterbitkan untuk: ${ustadzWithoutSk.join(', ')} (Rule *2)`);
    }
    const sumNom = honorRecipients.reduce((s, r) => s + Number(r.nominal || 0), 0);
    if (honorRecipients.length > 0 && Math.abs(sumNom - Number(trx.jumlah || 0)) > 100) {
      rule2Issues.push(
        `Total tanda terima honor (Rp${sumNom.toLocaleString('id-ID')}) berbeda dengan nominal transaksi (Rp${Number(trx.jumlah || 0).toLocaleString('id-ID')})`
      );
    }
  }

  return {
    konsumsi,
    honor,
    doks,
    linkedLampiran,
    honorRecipients,
    rule1Issues,
    rule2Issues,
  };
}
