export type JenisMapel = 'WAJIB' | 'PILIHAN' | 'MULOK' | 'KOKURIKULER';

export interface KurikulumPresetItem {
  kode_mapel: string;
  nama_mapel: string;
  jenis_mapel: JenisMapel;
  kelompok: string;
  kkm: number;
  jam_per_minggu: number;
}

export interface UnitCurriculumOption {
  kode: string;
  nama: string;
  deskripsi: string;
  default_for_unit?: boolean;
  items: KurikulumPresetItem[];
}

export const JENIS_MAPEL_LABELS: Record<JenisMapel, string> = {
  WAJIB: 'Wajib',
  PILIHAN: 'Pilihan',
  MULOK: 'Muatan Lokal',
  KOKURIKULER: 'Kokurikuler',
};

export function normalizeJenisMapel(raw: unknown, kelompokFallback = ''): JenisMapel {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'WAJIB' || s === 'WAJIB_UMUM' || s === 'WAJIB_KEJURUAN') return 'WAJIB';
  if (s === 'PILIHAN' || s === 'PEMINATAN' || s === 'ELEKTIF' || s === 'PENGAYAAN') return 'PILIHAN';
  if (s === 'MULOK' || s === 'MUATAN_LOKAL' || s === 'MUATAN LOKAL') return 'MULOK';
  if (s === 'KOKURIKULER' || s === 'P5' || s === 'P5RA' || s === 'PROJEK') return 'KOKURIKULER';

  const k = String(kelompokFallback ?? '').trim().toLowerCase();
  if (k.includes('mulok') || k.includes('muatan lokal') || k.includes('bahasa daerah')) return 'MULOK';
  if (k.includes('kokurikuler') || k.includes('p5') || k.includes('projek') || k.includes('ekstra')) return 'KOKURIKULER';
  if (
    k.includes('pilihan') ||
    k.includes('peminatan') ||
    k.includes('keterampilan') ||
    k.includes('pengayaan') ||
    k.includes('seni')
  ) {
    return 'PILIHAN';
  }
  return 'WAJIB';
}

export const UNIT_CURRICULUM_CATALOG: Record<string, UnitCurriculumOption[]> = {
  ULA: [
    {
      kode: 'MDT-ULA',
      nama: 'Kurikulum Madrasah Diniyah Takmiliyah (MDT Ula)',
      deskripsi: 'Kurikulum standar Diniyah Ula berbasis kitab dasar, Al-Qur’an, akhlak, dan bahasa Arab pemula.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'QUR-U', nama_mapel: 'Al-Qur’an & Tajwid', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'HAD-U', nama_mapel: 'Hadits Dasar', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AQD-U', nama_mapel: 'Aqidah Akhlak', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FQH-U', nama_mapel: 'Fiqih & Praktik Ibadah', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'SKI-U', nama_mapel: 'Tarikh / Sejarah Islam', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR-U', nama_mapel: 'Bahasa Arab Dasar', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'THF-U', nama_mapel: 'Tahfidz Juz Amma', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Diniyah', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'KHT-U', nama_mapel: 'Khat / Imla’ & Pegon', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BTQ-U', nama_mapel: 'Praktik Doa & Shalat Harian', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'SALAFIYAH-ULA',
      nama: 'Kurikulum Diniyah / Salafiyah Dasar',
      deskripsi: 'Penguatan baca kitab Arab Pegon, akhlak dasar, dan hafalan nazhom pemula.',
      items: [
        { kode_mapel: 'SFT', nama_mapel: 'Safinatun Najah (Fiqih)', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'AQW', nama_mapel: 'Aqidatul Awam', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AKB', nama_mapel: 'Akhlakul Banin / Banat', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'TJD', nama_mapel: 'Hidayatus Sibyan (Tajwid)', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PGN', nama_mapel: 'Tulis Arab Pegon', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'QSD', nama_mapel: 'Seni Baca Al-Qur’an / Sholawat', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Diniyah', kkm: 75, jam_per_minggu: 2 },
      ],
    },
  ],
  WST: [
    {
      kode: 'MDT-WST',
      nama: 'Kurikulum Madrasah Diniyah Takmiliyah (MDT Wustha)',
      deskripsi: 'Pendalaman kitab kuning tingkat menengah meliputi Nahwu, Shorof, Fiqih, Hadits, dan Tafsir.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'FQH-W', nama_mapel: 'Fiqih (Fathul Qorib)', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'NHW-W', nama_mapel: 'Ilmu Nahwu (Jurumiyah / Imrithi)', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'SHR-W', nama_mapel: 'Ilmu Shorof (Amtsilah Tashrifiyah)', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'TFS-W', nama_mapel: 'Tafsir Jalalain', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'HAD-W', nama_mapel: 'Hadits (Arba’in Nawawi)', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AKH-W', nama_mapel: 'Akhlak (Ta’lim Muta’allim)', jenis_mapel: 'WAJIB', kelompok: 'Diniyah Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR-W', nama_mapel: 'Bahasa Arab Terapan', jenis_mapel: 'WAJIB', kelompok: 'Bahasa', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'KHT-W', nama_mapel: 'Kaligrafi & Imla’ Lanjutan', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Diniyah', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BM-W', nama_mapel: 'Bahtsul Masail & Muhadharah', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'ASW-W', nama_mapel: 'Ke-NU-an / Aswaja', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'SALAFIYAH-WST',
      nama: 'Kurikulum Diniyah / Salafiyah Wustha',
      deskripsi: 'Kurikulum pesantren salaf terfokus pada penguasaan qira’atul kutub dan ilmu alat.',
      items: [
        { kode_mapel: 'IMR', nama_mapel: 'Nahwu Imrithi', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'KLA', nama_mapel: 'Shorof Qawa’idul I’lal', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'FQR', nama_mapel: 'Fathul Qorib al-Mujib', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'TMA', nama_mapel: 'Ta’limul Muta’allim', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'JLL', nama_mapel: 'Tafsir Jalalain & Ulumul Qur’an', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Diniyah', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SRG', nama_mapel: 'Sorogan & Muhafadzah', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 3 },
      ],
    },
  ],
  MTS: [
    {
      kode: 'MERDEKA-MTS',
      nama: 'Kurikulum Merdeka',
      deskripsi: 'Struktur Kurikulum Merdeka Madrasah Tsanawiyah mencakup mapel umum, PAI Kemenag, pilihan, mulok, dan P5RA.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'QRH', nama_mapel: 'Al-Qur’an Hadits', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AAK', nama_mapel: 'Akidah Akhlak', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FQH', nama_mapel: 'Fiqih', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SKI', nama_mapel: 'Sejarah Kebudayaan Islam', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR', nama_mapel: 'Bahasa Arab', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PP', nama_mapel: 'Pendidikan Pancasila', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BIND', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 5 },
        { kode_mapel: 'MTK', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'IPA', nama_mapel: 'Ilmu Pengetahuan Alam (IPA)', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'IPS', nama_mapel: 'Ilmu Pengetahuan Sosial (IPS)', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BING', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PJOK', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'INF', nama_mapel: 'Informatika', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan / Teknologi', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SBD', nama_mapel: 'Seni Budaya & Prakarya', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan / Seni', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'MLK-BD', nama_mapel: 'Bahasa Daerah / Aswaja', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'P5RA', nama_mapel: 'Projek P5RA', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'K13-MTS',
      nama: 'Kurikulum 13',
      deskripsi: 'Struktur Kurikulum 2013 (K-13) Madrasah Tsanawiyah Kelompok A, Kelompok B, dan Muatan Lokal.',
      items: [
        { kode_mapel: 'QRH', nama_mapel: 'Al-Qur’an Hadits', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AAK', nama_mapel: 'Akidah Akhlak', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FQH', nama_mapel: 'Fiqih', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SKI', nama_mapel: 'Sejarah Kebudayaan Islam', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR', nama_mapel: 'Bahasa Arab', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PPKN', nama_mapel: 'PPKn', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BIND', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 5 },
        { kode_mapel: 'MTK', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 5 },
        { kode_mapel: 'IPA', nama_mapel: 'IPA Terpadu', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 5 },
        { kode_mapel: 'IPS', nama_mapel: 'IPS Terpadu', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'BING', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'SBD', nama_mapel: 'Seni Budaya', jenis_mapel: 'PILIHAN', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PRK', nama_mapel: 'Prakarya / Informatika', jenis_mapel: 'PILIHAN', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PJOK', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'MLK', nama_mapel: 'Bahasa Daerah / Muatan Lokal', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
  ],
  MA: [
    {
      kode: 'MERDEKA-MA',
      nama: 'Kurikulum Merdeka',
      deskripsi: 'Struktur Kurikulum Merdeka Madrasah Aliyah meliputi mapel wajib, PAI, pilihan peminatan, mulok, dan P5RA.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'QRH-A', nama_mapel: 'Al-Qur’an Hadits', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AAK-A', nama_mapel: 'Akidah Akhlak', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FQH-A', nama_mapel: 'Fiqih', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SKI-A', nama_mapel: 'Sejarah Kebudayaan Islam', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR-A', nama_mapel: 'Bahasa Arab', jenis_mapel: 'WAJIB', kelompok: 'PAI Kemenag', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PP-A', nama_mapel: 'Pendidikan Pancasila', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BIND-A', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'MTK-A', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'BING-A', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'SEJ-A', nama_mapel: 'Sejarah Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PJOK-A', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FIS-A', nama_mapel: 'Fisika (Pilihan)', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan MIPA', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BIO-A', nama_mapel: 'Biologi (Pilihan)', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan MIPA', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'EKO-A', nama_mapel: 'Ekonomi (Pilihan)', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan IPS', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'SOS-A', nama_mapel: 'Sosiologi (Pilihan)', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan IPS', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'MLK-A', nama_mapel: 'Aswaja / Riset Ilmiah', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'P5RA-A', nama_mapel: 'Projek P5RA', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'K13-MA',
      nama: 'Kurikulum 13',
      deskripsi: 'Struktur Kurikulum 2013 (K-13) Madrasah Aliyah Kelompok A (Wajib), Kelompok B, Peminatan MIPA/IPS, dan Muatan Lokal.',
      items: [
        { kode_mapel: 'QRH-A13', nama_mapel: 'Al-Qur’an Hadits', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'AAK-A13', nama_mapel: 'Akidah Akhlak', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FQH-A13', nama_mapel: 'Fiqih', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SKI-A13', nama_mapel: 'Sejarah Kebudayaan Islam', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BAR-A13', nama_mapel: 'Bahasa Arab', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'PPKN-A13', nama_mapel: 'PPKn', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BIND-A13', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'MTK-A13', nama_mapel: 'Matematika Wajib', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'SEJ-A13', nama_mapel: 'Sejarah Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BING-A13', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Kelompok A', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SBD-A13', nama_mapel: 'Seni Budaya', jenis_mapel: 'WAJIB', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PJOK-A13', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PRK-A13', nama_mapel: 'Prakarya dan Kewirausahaan', jenis_mapel: 'WAJIB', kelompok: 'Kelompok B', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'FIS-A13', nama_mapel: 'Fisika (Peminatan)', jenis_mapel: 'PILIHAN', kelompok: 'Peminatan MIPA', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'KIM-A13', nama_mapel: 'Kimia (Peminatan)', jenis_mapel: 'PILIHAN', kelompok: 'Peminatan MIPA', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BIO-A13', nama_mapel: 'Biologi (Peminatan)', jenis_mapel: 'PILIHAN', kelompok: 'Peminatan MIPA', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'EKO-A13', nama_mapel: 'Ekonomi (Peminatan)', jenis_mapel: 'PILIHAN', kelompok: 'Peminatan IPS', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'SOS-A13', nama_mapel: 'Sosiologi (Peminatan)', jenis_mapel: 'PILIHAN', kelompok: 'Peminatan IPS', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'MLK-A13', nama_mapel: 'Bahasa Daerah / Muatan Lokal', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
  ],
  SMK: [
    {
      kode: 'MERDEKA-SMK',
      nama: 'Kurikulum Merdeka SMK (Kejuruan / TKJ)',
      deskripsi: 'Struktur mapel umum, konsentrasi keahlian produktif, mapel pilihan industri, mulok, dan P5.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'PAI-S', nama_mapel: 'Pendidikan Agama Islam & Budi Pekerti', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PP-S', nama_mapel: 'Pendidikan Pancasila', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BIND-S', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'MTK-S', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'BING-S', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'PJOK-S', nama_mapel: 'PJOK', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'SEJ-S', nama_mapel: 'Sejarah', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'DDK', nama_mapel: 'Dasar-Dasar Keahlian TKJ', jenis_mapel: 'WAJIB', kelompok: 'Kejuruan Wajib', kkm: 75, jam_per_minggu: 6 },
        { kode_mapel: 'PKK', nama_mapel: 'Projek Kreatif & Kewirausahaan', jenis_mapel: 'WAJIB', kelompok: 'Kejuruan Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'KJD', nama_mapel: 'Administrasi Infrastruktur Jaringan', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Kejuruan', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'DKV', nama_mapel: 'Desain Grafis & Multimedia', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Kejuruan', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'MLK-S', nama_mapel: 'Budaya Kerja & Aswaja', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'P5-S', nama_mapel: 'Projek Penguatan Profil Pelajar Pancasila', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'K13-SMK',
      nama: 'Kurikulum 2013 SMK (Rev. Industri)',
      deskripsi: 'Kurikulum kejuruan berbasis kompetensi Muatan Nasional, Kewilayahan, dan Peminatan Kejuruan.',
      items: [
        { kode_mapel: 'PAI-S13', nama_mapel: 'Pendidikan Agama Islam', jenis_mapel: 'WAJIB', kelompok: 'Muatan Nasional', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BIND-S13', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Muatan Nasional', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'MTK-S13', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Muatan Nasional', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'BING-S13', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Muatan Nasional', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'SIMKOM', nama_mapel: 'Simulasi & Komunikasi Digital', jenis_mapel: 'WAJIB', kelompok: 'Dasar Kejuruan', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'PRD', nama_mapel: 'Kompetensi Keahlian Produktif', jenis_mapel: 'WAJIB', kelompok: 'Kompetensi Keahlian', kkm: 75, jam_per_minggu: 6 },
        { kode_mapel: 'IOT', nama_mapel: 'Internet of Things / Web App', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Industri', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'BDR-S', nama_mapel: 'Bahasa Daerah', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
  ],
  PKBM: [
    {
      kode: 'PKBM-KESETARAAN',
      nama: 'Kurikulum Pendidikan Kesetaraan (Paket A/B/C)',
      deskripsi: 'Kurikulum Merdeka kesetaraan kelompok umum, pemberdayaan, serta keterampilan vokasi pilihan.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'PAI-K', nama_mapel: 'Pendidikan Agama & Budi Pekerti', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PP-K', nama_mapel: 'Pendidikan Pancasila', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BIND-K', nama_mapel: 'Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'MTK-K', nama_mapel: 'Matematika', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'IPAS-K', nama_mapel: 'IPA / IPS Terpadu', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'BING-K', nama_mapel: 'Bahasa Inggris', jenis_mapel: 'WAJIB', kelompok: 'Kelompok Umum', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'PMB', nama_mapel: 'Pemberdayaan & Kewirausahaan', jenis_mapel: 'PILIHAN', kelompok: 'Pemberdayaan', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'KTR-K', nama_mapel: 'Keterampilan Komputer & Desain', jenis_mapel: 'PILIHAN', kelompok: 'Keterampilan Pilihan', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'SBJ-K', nama_mapel: 'Seni Budaya & Olahraga', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Umum', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'MLK-K', nama_mapel: 'Bahasa Daerah / Literasi Kerja', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
    {
      kode: 'PKBM-VOKASI',
      nama: 'Kurikulum PKBM Berbasis Kecakapan Hidup',
      deskripsi: 'Penguatan literasi numerasi dan keterampilan kerja siap pakai bagi warga belajar.',
      items: [
        { kode_mapel: 'LIT-K', nama_mapel: 'Literasi Fungsional & Bahasa Indonesia', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'NUM-K', nama_mapel: 'Numerasi & Matematika Terapan', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'PAI-V', nama_mapel: 'Pendidikan Agama & Karakter', jenis_mapel: 'WAJIB', kelompok: 'Umum Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'WIR', nama_mapel: 'Kewirausahaan & Manajemen UMKM', jenis_mapel: 'PILIHAN', kelompok: 'Vokasi Pilihan', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'DGT', nama_mapel: 'Literasi Digital & Perkantoran', jenis_mapel: 'PILIHAN', kelompok: 'Vokasi Pilihan', kkm: 75, jam_per_minggu: 3 },
      ],
    },
  ],
  PONPES: [
    {
      kode: 'PONPES-SALAFIYAH',
      nama: 'Kurikulum Pondok Pesantren / Salafiyah',
      deskripsi: 'Pendidikan kepesantrenan berbasis kajian kitab kuning, tahfidz, bahasa Arab, dan musyawarah.',
      default_for_unit: true,
      items: [
        { kode_mapel: 'FQH-P', nama_mapel: 'Fiqih (Fathul Qorib / Fathul Mu’in)', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'NHW-P', nama_mapel: 'Nahwu (Alfiyah / Imrithi)', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'SHR-P', nama_mapel: 'Shorof & Balaghah', jenis_mapel: 'WAJIB', kelompok: 'Ilmu Alat', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'TFS-P', nama_mapel: 'Tafsir & Ulumul Qur’an', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 3 },
        { kode_mapel: 'HAD-P', nama_mapel: 'Hadits (Bulughul Maram / Riyadhus Shalihin)', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'TSW-P', nama_mapel: 'Akhlak & Tasawuf', jenis_mapel: 'WAJIB', kelompok: 'Kitab Wajib', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'THF-P', nama_mapel: 'Tahfidzul Qur’an (Takhasus)', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Takhasus', kkm: 75, jam_per_minggu: 4 },
        { kode_mapel: 'FLK-P', nama_mapel: 'Ilmu Falak & Faraidh', jenis_mapel: 'PILIHAN', kelompok: 'Pilihan Takhasus', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'BM-P', nama_mapel: 'Bahtsul Masail & Muhadharah', jenis_mapel: 'KOKURIKULER', kelompok: 'Kokurikuler', kkm: 75, jam_per_minggu: 2 },
        { kode_mapel: 'ASW-P', nama_mapel: 'Ke-NU-an / Aswaja', jenis_mapel: 'MULOK', kelompok: 'Muatan Lokal', kkm: 75, jam_per_minggu: 2 },
      ],
    },
  ],
};

export const STRICT_CURRICULUM_UNITS = new Set<string>(['MTS', 'MA']);

export function normalizeCurriculumAlias(raw: string): string {
  const target = String(raw || '').trim().toLowerCase();
  if (
    target === 'kurikulum merdeka' ||
    target === 'kurikulum merdeka mts (kma)' ||
    target === 'kurikulum merdeka ma (kma)' ||
    target === 'merdeka'
  ) {
    return 'Kurikulum Merdeka';
  }
  if (
    target === 'kurikulum 13' ||
    target === 'kurikulum 2013' ||
    target === 'kurikulum 2013 (k-13)' ||
    target === 'kurikulum 2013 mts (k-13)' ||
    target === 'k-13' ||
    target === 'k13'
  ) {
    return 'Kurikulum 13';
  }
  return String(raw || '').trim();
}

export function getUnitCurriculums(jenjangKode: string): UnitCurriculumOption[] {
  const key = String(jenjangKode || '').trim().toUpperCase();
  if (UNIT_CURRICULUM_CATALOG[key]) {
    return UNIT_CURRICULUM_CATALOG[key];
  }
  return UNIT_CURRICULUM_CATALOG.MTS;
}

export function findCurriculumPresetByName(jenjangKode: string, curriculumName: string): UnitCurriculumOption | undefined {
  const key = String(jenjangKode || '').trim().toUpperCase();
  const target = String(curriculumName || '').trim().toLowerCase();
  if (!target) return undefined;
  const unitOptions = getUnitCurriculums(key);
  const exact = unitOptions.find((o) => o.nama.toLowerCase() === target || o.kode.toLowerCase() === target);
  if (exact) return exact;
  const aliased = normalizeCurriculumAlias(curriculumName).toLowerCase();
  const aliasMatch = unitOptions.find((o) => o.nama.toLowerCase() === aliased);
  if (aliasMatch) return aliasMatch;
  if (STRICT_CURRICULUM_UNITS.has(key)) return undefined;
  for (const list of Object.values(UNIT_CURRICULUM_CATALOG)) {
    const found = list.find((o) => o.nama.toLowerCase() === target || o.kode.toLowerCase() === target);
    if (found) return found;
  }
  return undefined;
}

export function summarizeMapelList(
  rows: Array<{ jenis_mapel?: string | null; kelompok?: string | null; jam_per_minggu?: number | null; aktif?: number | boolean | null }>
) {
  let total_mapel = 0;
  let wajib_count = 0;
  let pilihan_count = 0;
  let mulok_count = 0;
  let kokurikuler_count = 0;
  let total_jp = 0;
  let wajib_jp = 0;
  let pilihan_jp = 0;
  let mulok_jp = 0;
  let kokurikuler_jp = 0;

  for (const r of rows) {
    if (r.aktif === 0 || r.aktif === false) continue;
    const jenis = normalizeJenisMapel(r.jenis_mapel, r.kelompok || '');
    const jp = Number(r.jam_per_minggu || 0);
    total_mapel++;
    total_jp += jp;
    if (jenis === 'WAJIB') {
      wajib_count++;
      wajib_jp += jp;
    } else if (jenis === 'PILIHAN') {
      pilihan_count++;
      pilihan_jp += jp;
    } else if (jenis === 'MULOK') {
      mulok_count++;
      mulok_jp += jp;
    } else {
      kokurikuler_count++;
      kokurikuler_jp += jp;
    }
  }

  return {
    total_mapel,
    wajib_count,
    pilihan_count,
    mulok_count,
    kokurikuler_count,
    total_jp,
    wajib_jp,
    pilihan_jp,
    mulok_jp,
    kokurikuler_jp,
  };
}
