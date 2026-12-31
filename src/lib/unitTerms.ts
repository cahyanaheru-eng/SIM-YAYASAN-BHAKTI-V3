export type UnitKode = 'ULA' | 'WST' | 'PKBM' | 'MTS' | 'MA' | 'SMK' | 'PONPES' | string | undefined | null;

export interface UnitTerms {
  isPkbm: boolean;
  isMadin: boolean;
  isSmk: boolean;
  isEmis: boolean;
  isPonpes: boolean;
  /** Short unit label, e.g. "PKBM", "Sekolah", "Madrasah" */
  lembaga: string;
  /** Formal full type label */
  lembagaLengkap: string;
  /** Default fallback institution name */
  namaDefault: string;
  /** Default office/meeting location */
  kantorDefault: string;
  /** Student singular/plural term */
  siswa: string;
  /** Student term for paired displays */
  siswaLengkap: string;
  /** Educator term */
  pendidik: string;
  /** Educator term plural/paired */
  pendidikLengkap: string;
  /** Default job title / jenis PTK */
  jabatanPendidikDefault: string;
  /** Head of institution title */
  kepalaLabel: string;
  /** Committee label */
  komiteLabel: string;
  /** Institution ID label */
  kodeLembagaLabel: string;
  /** Budget document acronym (RKAS for PKBM/SMK/ARKAS units, RKAM for Madrasah/Madin) */
  rencanaAnggaran: string;
  /** Placeholder code e.g. RKAS-01 */
  rencanaAnggaranPlaceholder: string;
  /** Funding source label */
  sumberDana: string;
  /** Non-BOS/Non-BOSP label */
  nonSumberDana: string;
  /** Default book/module asset term */
  bahanBacaan: string;
  /** Default curriculum option */
  kurikulumDefault: string;
  /** Default vendor example placeholder */
  contohToko: string;
  /** Default vendor category placeholder */
  contohKategoriToko: string;
  /** Default procurement activity example */
  contohKegiatan: string;
}

const PKBM_KATEGORI_MAP: Record<string, string> = {
  '5.1.1': 'Penerimaan Peserta Didik Baru (SPMB)',
  '5.1.2': 'Pengembangan Perpustakaan & Modul Kesetaraan',
  '5.1.3': 'Pelaksanaan Kegiatan Pembelajaran & Vokasi',
  '5.1.4': 'Pelaksanaan Evaluasi / Asesmen & Uji Kesetaraan',
  '5.1.5': 'Administrasi Kegiatan Satuan Pendidikan',
  '5.1.6': 'Pengembangan Profesi Pendidik / Tutor & Tendik',
  '5.1.7': 'Pembiayaan Langganan Daya dan Jasa',
  '5.1.8': 'Pemeliharaan Sarana dan Prasarana',
  '5.1.9': 'Penyediaan Alat Multimedia Pembelajaran',
  '5.1.10': 'Pembayaran Honorarium Tutor & Tendik Non-ASN',
};

export function getUnitTerms(kode?: UnitKode): UnitTerms {
  const k = String(kode || '').toUpperCase();
  const isPkbm = k === 'PKBM';
  const isMadin = k === 'ULA' || k === 'WST';
  const isSmk = k === 'SMK';
  const isEmis = k === 'MTS' || k === 'MA';
  const isPonpes = k === 'PONPES';

  if (isPkbm) {
    return {
      isPkbm: true,
      isMadin: false,
      isSmk: false,
      isEmis: false,
      isPonpes: false,
      lembaga: 'PKBM',
      lembagaLengkap: 'Pusat Kegiatan Belajar Masyarakat (PKBM)',
      namaDefault: 'PKBM Miftahul Ulum',
      kantorDefault: 'Kantor PKBM Miftahul Ulum',
      siswa: 'Siswa',
      siswaLengkap: 'Siswa / Warga Belajar',
      pendidik: 'Tutor',
      pendidikLengkap: 'Tutor & Tendik',
      jabatanPendidikDefault: 'Tutor Kesetaraan',
      kepalaLabel: 'Ketua PKBM',
      komiteLabel: 'Komite / Pembina PKBM',
      kodeLembagaLabel: 'NPSN',
      rencanaAnggaran: 'RKAS',
      rencanaAnggaranPlaceholder: 'RKAS-01',
      sumberDana: 'BOP Kesetaraan (BOSP)',
      nonSumberDana: 'Non-BOSP',
      bahanBacaan: 'Modul Kesetaraan & Buku',
      kurikulumDefault: 'Kurikulum Kesetaraan (PKBM Paket A/B/C)',
      contohToko: 'Contoh: CV Mitra Modul & ATK Nusantara',
      contohKategoriToko: 'ATK, Modul, Bahan Praktik, Konsumsi',
      contohKegiatan: 'Contoh: Pengadaan Modul Pembelajaran Paket A/B/C',
    };
  }

  if (isSmk) {
    return {
      isPkbm: false,
      isMadin: false,
      isSmk: true,
      isEmis: false,
      isPonpes: false,
      lembaga: 'Sekolah',
      lembagaLengkap: 'Sekolah Menengah Kejuruan (SMK)',
      namaDefault: 'SMK Bhakti',
      kantorDefault: 'Kantor SMK Bhakti',
      siswa: 'Siswa',
      siswaLengkap: 'Siswa',
      pendidik: 'Guru',
      pendidikLengkap: 'Guru & Tendik',
      jabatanPendidikDefault: 'Guru Mata Pelajaran',
      kepalaLabel: 'Kepala Sekolah',
      komiteLabel: 'Komite Sekolah',
      kodeLembagaLabel: 'NPSN',
      rencanaAnggaran: 'RKAS',
      rencanaAnggaranPlaceholder: 'RKAS-01',
      sumberDana: 'BOS Reguler (BOSP)',
      nonSumberDana: 'Non-BOSP',
      bahanBacaan: 'Buku Pelajaran & Referensi',
      kurikulumDefault: 'Kurikulum Merdeka SMK',
      contohToko: 'Contoh: CV Mitra Edukasi & ATK',
      contohKategoriToko: 'ATK, Bahan Praktik, Buku, Konsumsi',
      contohKegiatan: 'Contoh: Pengadaan Alat Praktik Kejuruan',
    };
  }

  return {
    isPkbm: false,
    isMadin,
    isSmk: false,
    isEmis,
    isPonpes,
    lembaga: isPonpes ? 'Pesantren' : 'Madrasah',
    lembagaLengkap: isMadin
      ? 'Madrasah Diniyah Takmiliyah'
      : isPonpes
        ? 'Pondok Pesantren'
        : 'Madrasah',
    namaDefault: isPonpes ? 'Pondok Pesantren Miftahul Ulum' : 'Madrasah Diniyah Miftahul Ulum',
    kantorDefault: 'Kantor Madrasah Diniyah Miftahul Ulum',
    siswa: isPonpes ? 'Santri' : isEmis ? 'Siswa' : 'Santri',
    siswaLengkap: isEmis ? 'Siswa / Peserta Didik' : 'Santri / Siswa',
    pendidik: isEmis ? 'Guru' : 'Ustadz',
    pendidikLengkap: isEmis ? 'Guru / GTK' : 'Ustadz / Guru',
    jabatanPendidikDefault: isEmis ? 'Guru Mapel' : 'Guru Mapel / Ustadz',
    kepalaLabel: isPonpes ? 'Pengasuh / Pimpinan' : isMadin ? 'Kepala Madin' : 'Kepala Madrasah',
    komiteLabel: 'Komite Madrasah',
    kodeLembagaLabel: isMadin ? 'NSDT / Nomor Statistik' : 'NSM',
    rencanaAnggaran: isMadin ? 'RKB' : 'RKAM',
    rencanaAnggaranPlaceholder: isMadin ? 'RKB-01' : 'RKAM-01',
    sumberDana: isMadin ? 'BPPDGS / BOS Madin' : 'BOS Madrasah',
    nonSumberDana: 'Non-BOS',
    bahanBacaan: 'Buku / Kitab & Referensi',
    kurikulumDefault: 'Kurikulum Madrasah Diniyah (KMA / MDT)',
    contohToko: 'Contoh: Toko Kitab Al-Hikmah',
    contohKategoriToko: 'ATK, Kitab, Konsumsi, Bangunan',
    contohKegiatan: 'Contoh: Pengadaan Kitab Fiqih & Akhlak',
  };
}

/**
 * Formats shared kategori_belanja names dynamically for PKBM (ARKAS 4 / Permendikdasmen 8/2026)
 * without mutating the underlying shared database rows used by MDT Ula/Wustha/MTs/MA/Ponpes.
 */
export function formatKategoriNama(kodeKategori: string | undefined, rawNama: string | undefined, unitKode?: UnitKode): string {
  const k = String(unitKode || '').toUpperCase();
  if (k === 'PKBM' && kodeKategori && PKBM_KATEGORI_MAP[kodeKategori]) {
    return PKBM_KATEGORI_MAP[kodeKategori];
  }
  return String(rawNama || '');
}

/**
 * Formats a class/room label. For PONPES, renders "Pondok Putra Kamar 01" (without em-dash
 * and without duplicating prefix if nama_kelas already starts with "Pondok Putra/Putri").
 */
export function formatRombelLabel(
  tingkat: string | undefined | null,
  namaKelas: string | undefined | null,
  unitKode?: UnitKode
): string {
  const t = String(tingkat || '').trim();
  const n = String(namaKelas || '').trim();
  const k = String(unitKode || '').toUpperCase();

  if (k === 'PONPES') {
    if (!t) return n || 'Tanpa Kamar';
    if (!n) return t;
    if (n.toLowerCase().startsWith(t.toLowerCase())) return n;
    return `${t} ${n}`.trim();
  }

  if (t && n) return `${t} — ${n}`;
  return n || t || 'Tanpa Rombel';
}

