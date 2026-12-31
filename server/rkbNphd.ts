import ExcelJS from 'exceljs';
import type Database from 'better-sqlite3';
import { getTahapInfo, isMadinUlaOrWustha, normalizeReportTahap, type ReportTahap } from './reportStage.ts';

export interface RkbNphdItem {
  no: number;
  kode_kategori: string;
  uraian: string;
  jumlah: number;
  keterangan: string;
  kode_anggaran?: string;
  alokasi_id?: number | null;
  kategori_id?: number | null;
  realisasi?: number;
  sisa_pagu?: number;
}

export interface RkbNphdRecord {
  id?: number;
  jenjang_id: number;
  jenjang_kode: string;
  jenjang_nama: string;
  tahun: number;
  tahap: ReportTahap;
  supported: boolean;
  nama_madrasah_display: string;
  alamat_display: string;
  nomor_dinas: string;
  nomor_lembaga: string;
  tanggal_naskah: string;
  sumber_dana: string;
  sumber_dana_options: string[];
  items: RkbNphdItem[];
  ustadz_bulan: number;
  ustadz_nominal: number;
  ustadz_jumlah: number;
  ustadz_manual_text: string;
  ustadz_formula_display: string;
  pihak_kedua_jabatan: string;
  pihak_kedua_lembaga: string;
  pihak_kedua_nama: string;
  pihak_kesatu_jabatan: string;
  pihak_kesatu_instansi: string;
  pihak_kesatu_nama: string;
  pihak_kesatu_pangkat: string;
  pihak_kesatu_nip: string;
  sisa_tahap_sebelumnya: number;
  total_rkb: number;
  total_santri: number;
  total_ustadz: number;
  updated_at?: string;
}

export const MADIN_SUMBER_DANA_OPTIONS = [
  'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana BKK Provinsi Jawa Timur',
  'Bantuan Penyelenggaraan Pendidikan Diniyah dan Guru Swasta (BPPDGS) Sumberdana APBD Kabupaten',
  'Hibah Daerah / Bantuan Operasional Madrasah Diniyah (Keputusan Dinas Pendidikan)',
  'Bantuan Keuangan Khusus (BKK) Provinsi Jawa Timur Tahun Anggaran Berjalan',
];

export const MADIN_RKB_ITEM_TEMPLATES: Array<{
  no: number;
  kode_kategori: string;
  kode_anggaran: string;
  kelompok: string;
  nama_ringkas: string;
  uraian: string;
}> = [
  {
    no: 1,
    kode_kategori: '5.1.2',
    kode_anggaran: 'RKB-01',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Pembelian/pengadaan buku teks pelajaran & inventaris madrasah',
    uraian:
      'Pembelian atau pengadaan buku teks pelajaran untuk inventaris madrasah dan Boleh dipinjamkan kepada Siswa',
  },
  {
    no: 2,
    kode_kategori: '5.1.1',
    kode_anggaran: 'RKB-02',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Penerimaan santri baru (administrasi, daftar ulang, penggandaan)',
    uraian:
      'Kegiatan dalam rangka penerimaan santri baru.Untuk administrasi pendaftaran, pendftaran ulang, penggandaan',
  },
  {
    no: 3,
    kode_kategori: '5.1.3',
    kode_anggaran: 'RKB-03',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Kegiatan pembelajaran, remidial, peraga, olahraga, kesenian & lomba',
    uraian:
      'Kegiatan pembelajaran dan proses belajar mengajar, remidial, pengayaan, pemantapan persiapan ujian, olahraga, kesenian, pembelian dan pengadaan bahan, bantu ajar, peraga, membiayai pendaftaran, transportasi dan pengadaan konsumsi dalam rangka mengikuti lomba',
  },
  {
    no: 4,
    kode_kategori: '5.1.4',
    kode_anggaran: 'RKB-04',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Penggandaan bahan pembelajaran, surat, soal ujian/ulangan & berkas',
    uraian:
      'Penggandaan bahan pembelajaran, surat, soal untuk ujian atau ulangan, berkas madrasah baik itu umum atau administrasi',
  },
  {
    no: 5,
    kode_kategori: '5.1.5',
    kode_anggaran: 'RKB-05',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Bahan habis pakai adm, koran/majalah, konsumsi harian & rapat komite',
    uraian:
      'Penggandaan dan pembelian bahan habis pakai pengelolaan administrasi madrasah, pembelajaran, abonemen koran,majalah, minuman atau makanan ringan kebutuhan sehari-hari di madrasah, konsumsi rapat pengurus madrasah dengan orang tua santri atau komite',
  },
  {
    no: 6,
    kode_kategori: '5.1.6',
    kode_anggaran: 'RKB-06',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Peningkatan mutu pendidik / pelatihan profesi ustadz',
    uraian:
      'Kegiatan peningkatan mutu pendidik yaitu pembiayaan pengembangan profesi ustadz seperti mengikutkan pelatihan berupa bantuan transport dan konsumsi',
  },
  {
    no: 7,
    kode_kategori: '5.1.8',
    kode_anggaran: 'RKB-07',
    kelompok: 'A. Bantuan untuk santri',
    nama_ringkas: 'Operasional & manajemen pengelolaan BPPDGS (ATK, insentif, laporan)',
    uraian:
      'Kegiatan operasional dan manajemen pengelolaan BPPDGS di lembaga, berupa pembelian ATK, penggandaan bahan dan berkas, biaya surat menyurat, uang insentif dan transport bagi bendahara dan penanggungjawab dana, pengadministrasian keuangan, penyusunan laporan dan penyampaian laporan pelaksanaan program kegiatan BPPDGS di madrasah.',
  },
  {
    no: 8,
    kode_kategori: '5.1.10',
    kode_anggaran: 'RKB-08',
    kelompok: 'B. Bantuan untuk ustadz',
    nama_ringkas: 'Bantuan untuk ustadz (bulan x nominal x jumlah ustadz)',
    uraian: 'Bantuan untuk ustadz : 6 bln x Rp. 300.000 x 4 Orang',
  },
];

export function formatRpDotId(val: number): string {
  const num = Math.round(Number(val) || 0);
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function buildUstadzFormulaText(
  bulan: number,
  nominal: number,
  jumlahOrang: number,
  manualText = ''
): string {
  const manual = String(manualText || '').trim();
  if (manual) return manual;
  const b = Math.max(0, Math.round(Number(bulan) || 0));
  const n = Math.max(0, Math.round(Number(nominal) || 0));
  const j = Math.max(0, Math.round(Number(jumlahOrang) || 0));
  return `${b} bln x Rp. ${formatRpDotId(n)} x ${j} Orang`;
}

function buildMadinHeaderAddress(profil: any, yayasan: any): string {
  const rawAddr = String(profil?.alamat || yayasan?.alamat_lengkap || '').trim();
  const desa = String(profil?.desa || yayasan?.desa_kelurahan || '').trim();
  const kec = String(profil?.kecamatan || yayasan?.kecamatan || '').trim();

  if (rawAddr) {
    const upper = rawAddr.toUpperCase();
    const parts = [upper];
    if (desa && !upper.includes(desa.toUpperCase())) {
      parts.push(`DESA ${desa.toUpperCase()}`);
    }
    if (kec && !upper.includes(kec.toUpperCase())) {
      parts.push(`KEC. ${kec.toUpperCase()}`);
    }
    return parts.join(', ');
  }

  return [
    desa ? `DESA ${desa.toUpperCase()}` : '',
    kec ? `KEC. ${kec.toUpperCase()}` : '',
  ]
    .filter(Boolean)
    .join(', ') || '-';
}

function getDefaultItems(
  ustadzBulan = 6,
  ustadzNominal = 300000,
  ustadzJumlah = 4,
  ustadzManualText = ''
): RkbNphdItem[] {
  return MADIN_RKB_ITEM_TEMPLATES.map((tpl) => ({
    no: tpl.no,
    kode_kategori: tpl.kode_kategori,
    uraian:
      tpl.no === 8
        ? `Bantuan untuk ustadz : ${buildUstadzFormulaText(ustadzBulan, ustadzNominal, ustadzJumlah, ustadzManualText)}`
        : tpl.uraian,
    jumlah: 0,
    keterangan: '',
  }));
}

function normalizeItems(
  rawItems: any,
  ustadzBulan: number,
  ustadzNominal: number,
  ustadzJumlah: number,
  ustadzManualText: string
): RkbNphdItem[] {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const byNo = new Map<number, any>();
  for (const row of list) {
    const no = Number(row?.no);
    if (no >= 1 && no <= 8) byNo.set(no, row);
  }
  const formulaSuffix = buildUstadzFormulaText(ustadzBulan, ustadzNominal, ustadzJumlah, ustadzManualText);
  return MADIN_RKB_ITEM_TEMPLATES.map((tpl) => {
    const saved = byNo.get(tpl.no);
    const rawJumlah = Number(saved?.jumlah ?? 0);
    const jumlah = Number.isFinite(rawJumlah) && rawJumlah > 0 ? Math.round(rawJumlah) : 0;
    const savedUraian = String(saved?.uraian || '').trim();
    const uraian =
      tpl.no === 8
        ? savedUraian && savedUraian.startsWith('Bantuan untuk ustadz')
          ? ustadzManualText
            ? `Bantuan untuk ustadz : ${ustadzManualText}`
            : `Bantuan untuk ustadz : ${formulaSuffix}`
          : `Bantuan untuk ustadz : ${formulaSuffix}`
        : savedUraian || tpl.uraian;
    return {
      no: tpl.no,
      kode_kategori: tpl.kode_kategori,
      uraian,
      jumlah,
      keterangan: String(saved?.keterangan || '').trim(),
    };
  });
}

export function getMadinRkbKategoriRows(db: Database.Database) {
  const katRows = db.prepare('SELECT * FROM kategori_belanja ORDER BY id ASC').all() as Array<{
    id: number;
    kode_kategori: string;
    nama_kategori: string;
    komponen_juknis: string;
    deskripsi: string;
    aktif: number;
  }>;
  const byKode = new Map(katRows.map((k) => [String(k.kode_kategori || '').trim(), k]));
  const mappedIds = new Set<number>();
  const rkbRows = MADIN_RKB_ITEM_TEMPLATES.map((tpl) => {
    const match = byKode.get(tpl.kode_kategori);
    if (match) mappedIds.add(match.id);
    return {
      id: match?.id || tpl.no,
      kode_kategori: tpl.kode_kategori,
      nama_kategori: tpl.nama_ringkas,
      komponen_juknis: `${tpl.kelompok} · Pos ${tpl.no}`,
      deskripsi: tpl.uraian,
      aktif: match ? match.aktif : 1,
      madin_rkb_no: tpl.no,
      madin_rkb_kelompok: tpl.kelompok,
      madin_rkb_uraian: tpl.uraian,
      madin_kode_anggaran: tpl.kode_anggaran,
    };
  });
  return {
    rkbRows,
    extraRows: katRows
      .filter((k) => !mappedIds.has(k.id))
      .map((k) => ({
        ...k,
        madin_rkb_no: null,
        madin_rkb_kelompok: 'Kategori Tambahan',
        madin_rkb_uraian: k.deskripsi || k.nama_kategori,
        madin_kode_anggaran: null,
      })),
  };
}

export function getOrInitRkbNphd(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): RkbNphdRecord {
  const tahap = normalizeReportTahap(tahapInput);
  const jenjang = db.prepare('SELECT id, kode, nama FROM jenjang WHERE id = ? LIMIT 1').get(jenjangId) as
    | { id: number; kode: string; nama: string }
    | undefined;
  const jenjangKode = String(jenjang?.kode || (jenjangId === 2 ? 'WST' : 'ULA')).toUpperCase();
  const jenjangNama = String(jenjang?.nama || 'Madrasah Diniyah Miftahul Ulum');
  const supported = isMadinUlaOrWustha(db, jenjangId);

  const profil = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
  const yayasan = (db.prepare('SELECT * FROM yayasan_profil LIMIT 1').get() as any) || {};
  const paguRow = db
    .prepare('SELECT sumber_dana, nomor_sk FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id DESC LIMIT 1')
    .get(jenjangId, tahun) as { sumber_dana?: string; nomor_sk?: string } | undefined;

  const saved = db
    .prepare('SELECT * FROM rkb_nphd WHERE jenjang_id = ? AND tahun = ? AND tahap = ? LIMIT 1')
    .get(jenjangId, tahun, tahap) as any;

  const defaultNamaMadrasah = String(profil.nama_madrasah || jenjangNama).trim().toUpperCase();
  const defaultAlamat = buildMadinHeaderAddress(profil, yayasan);
  const defaultKepala = String(profil.nama_kepala || '').trim();
  const defaultSumberDana =
    (paguRow?.sumber_dana && !/^BOS Madrasah Diniyah$/i.test(String(paguRow.sumber_dana).trim())
      ? String(paguRow.sumber_dana).trim()
      : '') || MADIN_SUMBER_DANA_OPTIONS[0];

  const ustadzBulan = saved ? Number(saved.ustadz_bulan ?? 6) : 6;
  const ustadzNominal = saved ? Number(saved.ustadz_nominal ?? 300000) : 300000;
  const ustadzJumlah = saved ? Number(saved.ustadz_jumlah ?? 4) : 4;
  const ustadzManualText = saved ? String(saved.ustadz_manual_text || '') : '';

  let parsedItems: any[] = [];
  if (saved?.items_json) {
    try {
      parsedItems = JSON.parse(saved.items_json);
    } catch {
      parsedItems = [];
    }
  }

  const rawItems = saved
    ? normalizeItems(parsedItems, ustadzBulan, ustadzNominal, ustadzJumlah, ustadzManualText)
    : getDefaultItems(ustadzBulan, ustadzNominal, ustadzJumlah, ustadzManualText);

  const stage = getTahapInfo(tahap, tahun);
  const katRows = db.prepare('SELECT id, kode_kategori FROM kategori_belanja ORDER BY id ASC').all() as Array<{
    id: number;
    kode_kategori: string;
  }>;
  const katByKode = new Map(katRows.map((k) => [String(k.kode_kategori || '').trim(), k.id]));
  const fallbackKatId = katRows[0]?.id ?? null;

  const alokRows = db
    .prepare('SELECT id, kategori_id, kode_anggaran FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC')
    .all(jenjangId, tahun) as Array<{ id: number; kategori_id: number; kode_anggaran: string }>;
  const alokByKode = new Map(alokRows.map((a) => [String(a.kode_anggaran || '').trim(), a]));

  const trxParams: any[] = [jenjangId, tahun];
  let stageSql = '';
  if (stage.tahap !== 'TAHUNAN') {
    stageSql = ' AND tanggal >= ? AND tanggal <= ?';
    trxParams.push(stage.startIso, stage.endIso);
  }
  const trxByAlokasiRows = db
    .prepare(
      `SELECT alokasi_id, COALESCE(SUM(total_dibayar), 0) as total
       FROM transaksi
       WHERE jenjang_id = ? AND tahun = ? AND jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN'
         AND alokasi_id IS NOT NULL${stageSql}
       GROUP BY alokasi_id`
    )
    .all(...trxParams) as Array<{ alokasi_id: number; total: number }>;
  const realisasiByAlokasi = new Map(trxByAlokasiRows.map((r) => [Number(r.alokasi_id), Number(r.total || 0)]));

  const items: RkbNphdItem[] = rawItems.map((it) => {
    const tpl = MADIN_RKB_ITEM_TEMPLATES.find((t) => t.no === it.no);
    const kodeAnggaran = tpl?.kode_anggaran || `RKB-${String(it.no).padStart(2, '0')}`;
    const katKode = tpl?.kode_kategori || it.kode_kategori;
    const defaultKatId = katByKode.get(katKode) ?? fallbackKatId;
    const matchedAlok =
      alokByKode.get(kodeAnggaran) ||
      (defaultKatId ? alokRows.find((a) => a.kategori_id === defaultKatId && !String(a.kode_anggaran || '').startsWith('RKB-')) : undefined);
    const alokasiId = matchedAlok?.id ?? null;
    const realisasi = alokasiId ? realisasiByAlokasi.get(alokasiId) || 0 : 0;
    return {
      ...it,
      kode_anggaran: matchedAlok?.kode_anggaran || kodeAnggaran,
      alokasi_id: alokasiId,
      kategori_id: matchedAlok?.kategori_id ?? defaultKatId,
      realisasi,
      sisa_pagu: Number(it.jumlah || 0) - realisasi,
    };
  });

  const totalSantri = items.filter((i) => i.no <= 7).reduce((s, i) => s + Number(i.jumlah || 0), 0);
  const totalUstadz = items.filter((i) => i.no === 8).reduce((s, i) => s + Number(i.jumlah || 0), 0);
  const totalRkb = totalSantri + totalUstadz;

  return {
    id: saved?.id,
    jenjang_id: jenjangId,
    jenjang_kode: jenjangKode,
    jenjang_nama: jenjangNama,
    tahun,
    tahap,
    supported,
    nama_madrasah_display: defaultNamaMadrasah,
    alamat_display: defaultAlamat,
    nomor_dinas: saved?.nomor_dinas || `900 / 7677 / 25.02 / ${tahun}`,
    nomor_lembaga: saved?.nomor_lembaga || paguRow?.nomor_sk || `061/YPB.MU/SK/X/${tahun}`,
    tanggal_naskah: saved?.tanggal_naskah || `20 Oktober ${tahun}`,
    sumber_dana: saved?.sumber_dana || defaultSumberDana,
    sumber_dana_options: MADIN_SUMBER_DANA_OPTIONS,
    items,
    ustadz_bulan: ustadzBulan,
    ustadz_nominal: ustadzNominal,
    ustadz_jumlah: ustadzJumlah,
    ustadz_manual_text: ustadzManualText,
    ustadz_formula_display: buildUstadzFormulaText(ustadzBulan, ustadzNominal, ustadzJumlah, ustadzManualText),
    pihak_kedua_jabatan: saved?.pihak_kedua_jabatan || 'Kepala Madrasah',
    pihak_kedua_lembaga: saved?.pihak_kedua_lembaga || profil.nama_madrasah || 'Nama lembaga',
    pihak_kedua_nama: saved?.pihak_kedua_nama || defaultKepala,
    pihak_kesatu_jabatan: saved?.pihak_kesatu_jabatan || 'Kepala Dinas Pendidikan',
    pihak_kesatu_instansi: saved?.pihak_kesatu_instansi || 'Kabupaten Tulungagung',
    pihak_kesatu_nama: saved?.pihak_kesatu_nama || 'SUDARMAJI, S.Sos., M.Si',
    pihak_kesatu_pangkat: saved?.pihak_kesatu_pangkat || 'Pembina Utama Muda, IV/c',
    pihak_kesatu_nip: saved?.pihak_kesatu_nip || '197101101991011002',
    sisa_tahap_sebelumnya: 0,
    total_rkb: totalRkb,
    total_santri: totalSantri,
    total_ustadz: totalUstadz,
    updated_at: saved?.updated_at,
  };
}

export function pullRkbFromAlokasi(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): RkbNphdRecord {
  const current = getOrInitRkbNphd(db, jenjangId, tahun, tahapInput);
  const alokRows = db
    .prepare(
      `SELECT a.*, k.kode_kategori
       FROM alokasi_anggaran a
       LEFT JOIN kategori_belanja k ON k.id = a.kategori_id
       WHERE a.jenjang_id = ? AND a.tahun = ?
       ORDER BY a.id ASC`
    )
    .all(jenjangId, tahun) as any[];

  const bucketTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
  for (const a of alokRows) {
    const ka = String(a.kode_anggaran || '').toUpperCase();
    const kk = String(a.kode_kategori || '').trim();
    const txt = `${ka} ${a.nama_kegiatan || ''} ${a.uraian || ''}`.toLowerCase();
    let b = 5;
    const explicitMatch = ka.match(/^RKB-0?([1-8])$/);
    if (explicitMatch) {
      b = Number(explicitMatch[1]);
    } else if (kk === '5.1.10') {
      b = 8;
    } else if (kk === '5.1.2') {
      b = 1;
    } else if (kk === '5.1.1') {
      b = 2;
    } else if (kk === '5.1.3' || kk === '5.1.9') {
      b = 3;
    } else if (kk === '5.1.4') {
      b = 4;
    } else if (kk === '5.1.6') {
      b = 6;
    } else if (kk === '5.1.8') {
      b = /atk|manajemen|insentif|bendahara|penanggungjawab|surat\s*menyurat|penyusunan\s*laporan|operasional|bppdgs/.test(txt)
        ? 7
        : 5;
    }
    bucketTotals[b] += Math.round(Number(a.jumlah_anggaran || 0));
  }

  const nextItems = current.items.map((it) => ({
    ...it,
    jumlah: bucketTotals[it.no] || 0,
  }));
  const totalSantri = nextItems.filter((i) => i.no <= 7).reduce((s, i) => s + Number(i.jumlah || 0), 0);
  const totalUstadz = nextItems.filter((i) => i.no === 8).reduce((s, i) => s + Number(i.jumlah || 0), 0);

  return {
    ...current,
    items: nextItems,
    sisa_tahap_sebelumnya: 0,
    total_santri: totalSantri,
    total_ustadz: totalUstadz,
    total_rkb: totalSantri + totalUstadz,
  };
}

export function saveRkbNphd(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN',
  payload: Partial<RkbNphdRecord> & { sync_to_alokasi?: boolean }
): RkbNphdRecord {
  if (!isMadinUlaOrWustha(db, jenjangId)) {
    throw new Error('Menu RKB Lampiran NPHD hanya berlaku khusus untuk Madin Ula dan Madin Wustha.');
  }
  const tahap = normalizeReportTahap(tahapInput);
  const base = getOrInitRkbNphd(db, jenjangId, tahun, tahap);

  const ustadzBulan = Math.max(0, Math.round(Number(payload.ustadz_bulan ?? base.ustadz_bulan)));
  const ustadzNominal = Math.max(0, Math.round(Number(payload.ustadz_nominal ?? base.ustadz_nominal)));
  const ustadzJumlah = Math.max(0, Math.round(Number(payload.ustadz_jumlah ?? base.ustadz_jumlah)));
  const ustadzManualText = String(payload.ustadz_manual_text ?? base.ustadz_manual_text ?? '').trim();

  const items = normalizeItems(
    payload.items ?? base.items,
    ustadzBulan,
    ustadzNominal,
    ustadzJumlah,
    ustadzManualText
  );

  // If caller explicitly passed item 8 = 0 while formula params > 0 and no manual item 8 override, keep numeric as provided
  const nomorDinas = String(payload.nomor_dinas ?? base.nomor_dinas).trim();
  const nomorLembaga = String(payload.nomor_lembaga ?? base.nomor_lembaga).trim();
  const tanggalNaskah = String(payload.tanggal_naskah ?? base.tanggal_naskah).trim();
  const sumberDana = String(payload.sumber_dana ?? base.sumber_dana).trim() || base.sumber_dana;
  const pihakKeduaJabatan = String(payload.pihak_kedua_jabatan ?? base.pihak_kedua_jabatan).trim() || 'Kepala Madrasah';
  const pihakKeduaLembaga = String(payload.pihak_kedua_lembaga ?? base.pihak_kedua_lembaga).trim();
  const pihakKeduaNama = String(payload.pihak_kedua_nama ?? base.pihak_kedua_nama).trim();
  const pihakKesatuJabatan = String(payload.pihak_kesatu_jabatan ?? base.pihak_kesatu_jabatan).trim() || 'Kepala Dinas Pendidikan';
  const pihakKesatuInstansi = String(payload.pihak_kesatu_instansi ?? base.pihak_kesatu_instansi).trim() || 'Kabupaten Tulungagung';
  const pihakKesatuNama = String(payload.pihak_kesatu_nama ?? base.pihak_kesatu_nama).trim();
  const pihakKesatuPangkat = String(payload.pihak_kesatu_pangkat ?? base.pihak_kesatu_pangkat).trim();
  const pihakKesatuNip = String(payload.pihak_kesatu_nip ?? base.pihak_kesatu_nip).trim();

  db.prepare(
    `INSERT INTO rkb_nphd (
      jenjang_id, tahun, tahap, nomor_dinas, nomor_lembaga, tanggal_naskah, sumber_dana,
      items_json, ustadz_bulan, ustadz_nominal, ustadz_jumlah, ustadz_manual_text,
      pihak_kedua_jabatan, pihak_kedua_lembaga, pihak_kedua_nama,
      pihak_kesatu_jabatan, pihak_kesatu_instansi, pihak_kesatu_nama, pihak_kesatu_pangkat, pihak_kesatu_nip,
      sisa_tahap_sebelumnya, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now', 'localtime'))
    ON CONFLICT(jenjang_id, tahun, tahap) DO UPDATE SET
      nomor_dinas = excluded.nomor_dinas,
      nomor_lembaga = excluded.nomor_lembaga,
      tanggal_naskah = excluded.tanggal_naskah,
      sumber_dana = excluded.sumber_dana,
      items_json = excluded.items_json,
      ustadz_bulan = excluded.ustadz_bulan,
      ustadz_nominal = excluded.ustadz_nominal,
      ustadz_jumlah = excluded.ustadz_jumlah,
      ustadz_manual_text = excluded.ustadz_manual_text,
      pihak_kedua_jabatan = excluded.pihak_kedua_jabatan,
      pihak_kedua_lembaga = excluded.pihak_kedua_lembaga,
      pihak_kedua_nama = excluded.pihak_kedua_nama,
      pihak_kesatu_jabatan = excluded.pihak_kesatu_jabatan,
      pihak_kesatu_instansi = excluded.pihak_kesatu_instansi,
      pihak_kesatu_nama = excluded.pihak_kesatu_nama,
      pihak_kesatu_pangkat = excluded.pihak_kesatu_pangkat,
      pihak_kesatu_nip = excluded.pihak_kesatu_nip,
      sisa_tahap_sebelumnya = 0,
      updated_at = datetime('now', 'localtime')`
  ).run(
    jenjangId,
    tahun,
    tahap,
    nomorDinas,
    nomorLembaga,
    tanggalNaskah,
    sumberDana,
    JSON.stringify(items),
    ustadzBulan,
    ustadzNominal,
    ustadzJumlah,
    ustadzManualText,
    pihakKeduaJabatan,
    pihakKeduaLembaga,
    pihakKeduaNama,
    pihakKesatuJabatan,
    pihakKesatuInstansi,
    pihakKesatuNama,
    pihakKesatuPangkat,
    pihakKesatuNip
  );

  const saved = getOrInitRkbNphd(db, jenjangId, tahun, tahap);
  if (payload.sync_to_alokasi) {
    syncRkbToAlokasiAndPagu(db, jenjangId, tahun, tahap);
  }
  return saved;
}

export function syncRkbToAlokasiAndPagu(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
) {
  if (!isMadinUlaOrWustha(db, jenjangId)) {
    throw new Error('Sinkronisasi format RKB NPHD hanya berlaku untuk Madin Ula dan Wustha.');
  }
  const rkb = getOrInitRkbNphd(db, jenjangId, tahun, tahapInput);
  const katRows = db.prepare('SELECT id, kode_kategori FROM kategori_belanja').all() as Array<{
    id: number;
    kode_kategori: string;
  }>;
  const katByKode = new Map(katRows.map((k) => [String(k.kode_kategori || '').trim(), k.id]));
  const fallbackKatId = katRows[0]?.id;
  if (!fallbackKatId) {
    throw new Error('Data kategori belanja belum tersedia.');
  }

  const trxCountRow = db
    .prepare("SELECT COUNT(*) as c FROM transaksi WHERE jenjang_id = ? AND tahun = ? AND status != 'DIBATALKAN'")
    .get(jenjangId, tahun) as { c: number };

  const upsertTx = db.transaction(() => {
    for (const tpl of MADIN_RKB_ITEM_TEMPLATES) {
      const katId = katByKode.get(tpl.kode_kategori) || fallbackKatId;
      const item = rkb.items.find((i) => i.no === tpl.no);
      const jumlahAnggaran = Math.round(Number(item?.jumlah || 0));
      const uraian = item?.uraian || tpl.uraian;
      const kodeAnggaran = tpl.kode_anggaran;
      const namaKegiatan = tpl.no === 8 ? uraian : tpl.nama_ringkas;

      const existingRkb = db
        .prepare('SELECT id FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kode_anggaran = ? LIMIT 1')
        .get(jenjangId, tahun, kodeAnggaran) as { id: number } | undefined;

      if (existingRkb) {
        db.prepare(
          `UPDATE alokasi_anggaran
           SET kategori_id = ?, nama_kegiatan = ?, uraian = ?, jumlah_anggaran = ?
           WHERE id = ?`
        ).run(katId, namaKegiatan, uraian, jumlahAnggaran, existingRkb.id);
      } else {
        // Also see if there's an un-synced row with same kategori_id when no RKB row exists yet
        const sameKatRow = db
          .prepare(
            "SELECT id FROM alokasi_anggaran WHERE jenjang_id = ? AND tahun = ? AND kategori_id = ? AND kode_anggaran NOT LIKE 'RKB-%' ORDER BY id ASC LIMIT 1"
          )
          .get(jenjangId, tahun, katId) as { id: number } | undefined;
        if (sameKatRow && Number(trxCountRow?.c || 0) === 0) {
          db.prepare(
            `UPDATE alokasi_anggaran
             SET kode_anggaran = ?, nama_kegiatan = ?, uraian = ?, jumlah_anggaran = ?
             WHERE id = ?`
          ).run(kodeAnggaran, namaKegiatan, uraian, jumlahAnggaran, sameKatRow.id);
        } else {
          db.prepare(
            `INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(jenjangId, tahun, katId, kodeAnggaran, namaKegiatan, uraian, jumlahAnggaran);
        }
      }
    }

    // Update pagu_anggaran sumber_dana (and pagu if total > 0 or create if none)
    const paguRow = db
      .prepare('SELECT id, pagu FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY id ASC LIMIT 1')
      .get(jenjangId, tahun) as { id: number; pagu: number } | undefined;
    if (paguRow) {
      if (rkb.total_rkb > 0) {
        db.prepare('UPDATE pagu_anggaran SET sumber_dana = ?, pagu = ?, nomor_sk = ? WHERE id = ?').run(
          rkb.sumber_dana,
          rkb.total_rkb,
          rkb.nomor_lembaga,
          paguRow.id
        );
      } else {
        db.prepare('UPDATE pagu_anggaran SET sumber_dana = ?, nomor_sk = ? WHERE id = ?').run(
          rkb.sumber_dana,
          rkb.nomor_lembaga,
          paguRow.id
        );
      }
    } else {
      db.prepare(
        `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        jenjangId,
        tahun,
        rkb.sumber_dana,
        rkb.total_rkb,
        `${tahun}-01-05`,
        rkb.nomor_lembaga,
        'Disinkronkan dari RKB Lampiran NPHD'
      );
    }
  });

  upsertTx();
  return {
    rkb,
    synced_count: MADIN_RKB_ITEM_TEMPLATES.length,
    total_rkb: rkb.total_rkb,
  };
}

function estimateRowHeight(text: string, colWidthChars: number, basePt = 18): number {
  const lines = String(text || '')
    .split(/\r?\n/)
    .reduce((sum, line) => sum + Math.max(1, Math.ceil((line.length + 2) / Math.max(12, colWidthChars))), 0);
  return Math.max(basePt, lines * 14.5 + 8);
}

export async function generateRkbNphdExcel(
  db: Database.Database,
  jenjangId: number,
  tahun = 2026,
  tahapInput: ReportTahap | string = 'TAHUNAN'
): Promise<Buffer> {
  if (!isMadinUlaOrWustha(db, jenjangId)) {
    throw new Error('Download RKB Lampiran NPHD hanya tersedia untuk Madin Ula dan Madin Wustha.');
  }
  const rkb = getOrInitRkbNphd(db, jenjangId, tahun, tahapInput);
  const wb = new ExcelJS.Workbook();
  wb.creator = rkb.nama_madrasah_display;
  wb.created = new Date();

  const sheet = wb.addWorksheet('RKB NPHD', {
    views: [{ showGridLines: true }],
    pageSetup: {
      paperSize: 14 as ExcelJS.PaperSize, // F4 / Folio (215 x 330 mm)
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      margins: { left: 0.45, right: 0.45, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });

  const colBWidth = 58;
  sheet.columns = [
    { key: 'no', width: 6 },
    { key: 'rincian', width: colBWidth },
    { key: 'biaya', width: 22 },
    { key: 'ket', width: 32 },
  ];

  const baseFont: Partial<ExcelJS.Font> = { name: 'Times New Roman', size: 11, color: { argb: 'FF000000' } };
  const boldFont: Partial<ExcelJS.Font> = { ...baseFont, bold: true };
  const redFont: Partial<ExcelJS.Font> = { ...baseFont, color: { argb: 'FFFF0000' } };

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'thin', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };
  const headerBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF000000' } },
    left: { style: 'thin', color: { argb: 'FF000000' } },
    bottom: { style: 'medium', color: { argb: 'FF000000' } },
    right: { style: 'thin', color: { argb: 'FF000000' } },
  };

  // Top-right Lampiran NPHD block (Rows 1-4)
  sheet.mergeCells('C1:D1');
  sheet.getCell('C1').value = 'Lampiran Naskah Perjanjian Hibah Daerah';
  sheet.getCell('C1').font = { ...baseFont, size: 11 };
  sheet.getCell('C1').alignment = { horizontal: 'center', vertical: 'middle' };

  sheet.getCell('B2').value = 'Nomor';
  sheet.getCell('B2').font = baseFont;
  sheet.getCell('B2').alignment = { horizontal: 'right', vertical: 'middle' };
  sheet.mergeCells('C2:D2');
  sheet.getCell('C2').value = `: ${rkb.nomor_dinas}`;
  sheet.getCell('C2').font = baseFont;
  sheet.getCell('C2').alignment = { horizontal: 'left', vertical: 'middle' };

  sheet.getCell('B3').value = 'Nomor';
  sheet.getCell('B3').font = baseFont;
  sheet.getCell('B3').alignment = { horizontal: 'right', vertical: 'middle' };
  sheet.mergeCells('C3:D3');
  sheet.getCell('C3').value = `: ${rkb.nomor_lembaga}`;
  sheet.getCell('C3').font = baseFont;
  sheet.getCell('C3').alignment = { horizontal: 'left', vertical: 'middle' };

  sheet.getCell('C4').value = 'Tanggal';
  sheet.getCell('C4').font = baseFont;
  sheet.getCell('C4').alignment = { horizontal: 'right', vertical: 'middle' };
  sheet.getCell('D4').value = `: ${rkb.tanggal_naskah}`;
  sheet.getCell('D4').font = baseFont;
  sheet.getCell('D4').alignment = { horizontal: 'left', vertical: 'middle' };

  // Spacer row 5
  sheet.getRow(5).height = 10;

  // Title Block (Rows 6-10)
  const addCenteredHeader = (rowIdx: number, text: string, fontStyle: Partial<ExcelJS.Font>, wrap = false) => {
    sheet.mergeCells(`A${rowIdx}:D${rowIdx}`);
    const cell = sheet.getCell(`A${rowIdx}`);
    cell.value = text;
    cell.font = fontStyle;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: wrap };
    if (wrap) {
      sheet.getRow(rowIdx).height = estimateRowHeight(text, 105, 18);
    } else {
      sheet.getRow(rowIdx).height = 18;
    }
  };

  addCenteredHeader(6, 'RENCANA KEBUTUHAN BIAYA', { ...baseFont, size: 11 });
  addCenteredHeader(7, `Pada Program/Kegiatan ${rkb.sumber_dana}`, { ...baseFont, size: 11 }, true);
  addCenteredHeader(8, rkb.nama_madrasah_display, { ...redFont, size: 11 });
  addCenteredHeader(9, rkb.alamat_display, { ...redFont, size: 11 }, true);
  addCenteredHeader(10, `Tahun Anggaran ${rkb.tahun}`, { ...baseFont, size: 11 });

  sheet.getRow(11).height = 10;

  // Table Header (Row 12)
  const hdrRow = sheet.getRow(12);
  hdrRow.height = 34;
  hdrRow.getCell(1).value = 'No.';
  hdrRow.getCell(2).value = 'Rincian Program/Kegiatan';
  hdrRow.getCell(3).value = 'Rencana Kebutuhan Biaya\n(Rp)';
  hdrRow.getCell(4).value = 'Keterangan';
  for (let c = 1; c <= 4; c++) {
    const cell = hdrRow.getCell(c);
    cell.font = boldFont;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = headerBorder;
  }

  // Row 13: Sub-header A
  const rowA = sheet.getRow(13);
  rowA.height = 20;
  rowA.getCell(1).value = 'A.';
  rowA.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
  rowA.getCell(2).value = 'Bantuan untuk santri dipergunakan :';
  rowA.getCell(2).alignment = { horizontal: 'left', vertical: 'middle' };
  for (let c = 1; c <= 4; c++) {
    rowA.getCell(c).font = baseFont;
    rowA.getCell(c).border = thinBorder;
  }

  // Items 1..8 (Rows 14..21)
  const firstItemRow = 14;
  const rpAcctFmt = '_("Rp"* #,##0_);_("Rp"* (#,##0);_("-"_);_(@_)';
  rkb.items.forEach((item, idx) => {
    const rIdx = firstItemRow + idx;
    const row = sheet.getRow(rIdx);
    const amount = Number(item.jumlah || 0);
    row.getCell(1).value = `${item.no}.`;
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    row.getCell(2).value = item.uraian;
    row.getCell(2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    if (amount > 0) {
      row.getCell(3).value = amount;
      row.getCell(3).numFmt = item.no === 8 ? '0' : rpAcctFmt;
    } else {
      row.getCell(3).value = null;
    }
    row.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };

    row.getCell(4).value = item.keterangan || '';
    row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    for (let c = 1; c <= 4; c++) {
      row.getCell(c).font = baseFont;
      row.getCell(c).border = thinBorder;
    }
    const hB = estimateRowHeight(item.uraian, colBWidth - 3, 22);
    const hD = estimateRowHeight(item.keterangan || '', 28, 22);
    row.height = Math.max(hB, hD);
  });

  // JUMLAH Row (Row 22)
  const lastItemRow = firstItemRow + rkb.items.length - 1;
  const totalRowIdx = lastItemRow + 1;
  const totalRow = sheet.getRow(totalRowIdx);
  totalRow.height = 24;
  totalRow.getCell(1).value = '';
  totalRow.getCell(2).value = 'JUMLAH';
  totalRow.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
  totalRow.getCell(3).value = { formula: `SUM(C${firstItemRow}:C${lastItemRow})`, result: rkb.total_rkb };
  totalRow.getCell(3).numFmt = '0';
  totalRow.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };
  totalRow.getCell(4).value = '';
  for (let c = 1; c <= 4; c++) {
    totalRow.getCell(c).font = boldFont;
    totalRow.getCell(c).border = thinBorder;
  }

  // Signature Block below
  const sigStart = totalRowIdx + 3;
  const putSigRow = (offset: number, leftText: string, rightText: string, leftBold = false, rightBold = false) => {
    const r = sheet.getRow(sigStart + offset);
    r.height = 17;
    r.getCell(2).value = leftText;
    r.getCell(2).font = leftBold ? boldFont : baseFont;
    r.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.mergeCells(`C${sigStart + offset}:D${sigStart + offset}`);
    r.getCell(3).value = rightText;
    r.getCell(3).font = rightBold ? boldFont : baseFont;
    r.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };
  };

  putSigRow(0, 'Pihak Kedua', 'Pihak Kesatu');
  putSigRow(1, rkb.pihak_kedua_jabatan, rkb.pihak_kesatu_jabatan);
  putSigRow(2, rkb.pihak_kedua_lembaga || 'Nama lembaga', rkb.pihak_kesatu_instansi);
  // Signature space rows (3, 4, 5)
  putSigRow(6, (rkb.pihak_kedua_nama || '-').toUpperCase(), rkb.pihak_kesatu_nama, true, true);
  putSigRow(7, '', rkb.pihak_kesatu_pangkat, false, false);
  putSigRow(8, '', rkb.pihak_kesatu_nip ? `NIP ${rkb.pihak_kesatu_nip}` : '', false, false);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
