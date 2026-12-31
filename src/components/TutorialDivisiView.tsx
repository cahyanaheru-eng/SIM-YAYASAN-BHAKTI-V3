import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Landmark,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { AuthUser, JenjangInfo, MenuKey, UserRole } from '../types';

interface Props {
  user: AuthUser;
  jenjangList: JenjangInfo[];
  activeJenjang?: JenjangInfo;
  activeTahun: number;
  onNavigate: (menu: MenuKey) => void;
  onOpenLembaga?: (jenjangId: number, menu?: MenuKey) => void;
}

type DivisionGuideKey = 'YAYASAN' | 'ULA' | 'WST' | 'PKBM' | 'MTS' | 'MA' | 'SMK' | 'PONPES';
type RoleFilter = 'ALL' | 'SUPER_ADMIN_YAYASAN' | 'ADMIN' | 'BENDAHARA' | 'KEPALA_MADRASAH' | 'SEKRETARIS';

interface GuideStep {
  id: string;
  phase: string;
  title: string;
  roles: UserRole[];
  targetMenu?: MenuKey;
  targetMenuLabel?: string;
  summary: string;
  steps: string[];
  output: string;
}

interface AccountRef {
  roleLabel: string;
  username: string;
  defaultPass: string;
  tugas: string;
}

interface DivisionGuideConfig {
  key: DivisionGuideKey;
  kode: string;
  nama: string;
  namaSingkat: string;
  identitasLabel: 'NSM' | 'NPSN' | 'Yayasan';
  sampleIdentitas: string;
  sampleNis: string;
  sumberDana: string;
  dinasTujuan: string;
  kurikulumKhas: string;
  fokusOperasional: string;
  accounts: AccountRef[];
  workflow: GuideStep[];
}

const ROLE_LABELS: Record<RoleFilter, string> = {
  ALL: 'Semua Peran',
  SUPER_ADMIN_YAYASAN: 'Admin Yayasan',
  ADMIN: 'Admin Unit',
  BENDAHARA: 'Bendahara',
  KEPALA_MADRASAH: 'Kepala / Pimpinan',
  SEKRETARIS: 'Sekretaris / Operator',
};

const MENU_ALLOWED_ROLES: Partial<Record<MenuKey, UserRole[]>> = {
  yayasan_dashboard: ['SUPER_ADMIN_YAYASAN'],
  yayasan_profil: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'BENDAHARA', 'SEKRETARIS'],
  orang_induk: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'],
  yayasan_upload_excel: ['SUPER_ADMIN_YAYASAN'],
  dashboard: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  profil: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  sk_ustadz: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  akademik_rombel: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  akademik_kenaikan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  iuran_tarif: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  iuran_tagihan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  iuran_bayar: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  iuran_kas: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  nilai_input: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  nilai_rapor: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  anggaran: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  rkb_nphd: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  arkas_2026: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  pencairan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  alokasi: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  penerimaan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  pengeluaran: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  mutasi_kas: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  kwitansi: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  nota: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  bku: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  berita_acara_kas: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  inventaris: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  perpajakan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'],
  dokumen: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  lampiran_kegiatan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  persetujuan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'BENDAHARA'],
  laporan_spj: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
  cetak_spj: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'],
  backup: ['SUPER_ADMIN_YAYASAN', 'ADMIN'],
  pengaturan: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'],
};

function buildUnitWorkflow(cfg: {
  kode: DivisionGuideKey;
  namaSingkat: string;
  identitasLabel: 'NSM' | 'NPSN';
  sampleIdentitas: string;
  sampleNis: string;
  sumberDana: string;
  dinasTujuan: string;
  kelasContoh: string;
  mapelHint: string;
  spjFocus: string;
  iuranHint: string;
  tahun: number;
}): GuideStep[] {
  const isFormalBosp = cfg.kode === 'PKBM' || cfg.kode === 'SMK';
  const isPonpes = cfg.kode === 'PONPES';
  const isMadinNoArkas = cfg.kode === 'ULA' || cfg.kode === 'WST';
  return [
    {
      id: `${cfg.kode}_profil`,
      phase: '01. Persiapan Awal Tahun',
      title: `Lengkapi Profil ${cfg.namaSingkat}, Kop Surat & ${cfg.identitasLabel}`,
      roles: ['ADMIN', 'SEKRETARIS', 'SUPER_ADMIN_YAYASAN'],
      targetMenu: 'profil',
      targetMenuLabel: 'Buka Data Madrasah & Profil',
      summary: `Pastikan identitas resmi (${cfg.identitasLabel}), nama Kepala/Pimpinan, Bendahara, Rekening Bank, Logo, Stempel, dan Dinas Tujuan sudah benar sebelum mencetak SK atau SPJ.`,
      steps: [
        `Buka menu Data Madrasah & Profil lalu cek kolom Nomor Identitas (${cfg.identitasLabel}: ${cfg.sampleIdentitas || 'isi sesuai SK resmi'}).`,
        `Periksa Dinas Tujuan SPJ (${cfg.dinasTujuan}), rekening bank unit, serta nama Kepala, Bendahara, dan Komite.`,
        'Unggah Logo Unit dan Stempel resmi agar otomatis tampil di Kwitansi, Nota, SK, dan Paket SPJ PDF/Word.',
      ],
      output: 'Profil unit valid, kop surat siap cetak, dan nomor identitas siap dipakai sebagai awalan NIS otomatis.',
    },
    {
      id: `${cfg.kode}_guru_sk`,
      phase: '02. Guru, Ustadz & SK Yayasan',
      title: 'Verifikasi Data Guru/Ustadz & Terbitkan SK Pengangkatan',
      roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'],
      targetMenu: 'sk_ustadz',
      targetMenuLabel: 'Buka SK Pengangkatan',
      summary: 'Data Guru/Ustadz diinput massal lewat Excel oleh Admin Yayasan atau perorangan di tab Data Guru/Ustadz, lalu disinkronkan menjadi SK Yayasan & SK Lembaga.',
      steps: [
        'Minta Admin Yayasan mengunggah file Excel Guru/Ustadz (berisi Tempat & Tanggal Lahir, NIK, NUPTK, Jabatan, Honor, Rekening) di menu Upload Excel Siswa & Guru, atau input/edit di Data Madrasah & Profil -> tab Guru/Ustadz.',
        'Buka menu SK Pengangkatan untuk memastikan setiap guru baru memiliki SK Pengangkatan dan SK Bendahara/Operator sudah terbentuk.',
        'Unduh atau cetak PDF/Word SK sebagai lampiran wajib SPJ honorarium guru.',
      ],
      output: 'Daftar pendidik aktif lengkap dengan honor bulanan, rekening, serta arsip SK Yayasan & SK Lembaga.',
    },
    {
      id: `${cfg.kode}_siswa_nis`,
      phase: '03. Kelas, Siswa & NIS Otomatis',
      title: `Atur Rombel (${cfg.kelasContoh}) & NIS Format ${cfg.identitasLabel}`,
      roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'],
      targetMenu: 'akademik_rombel',
      targetMenuLabel: 'Buka Kelas & Rombel',
      summary: ['MTS', 'MA', 'PKBM', 'SMK'].includes(cfg.kode)
        ? `Setiap siswa ${cfg.namaSingkat} menggunakan format NIS standar ${cfg.identitasLabel} + 2 Digit Tahun Masuk + 0001, termasuk siswa pindahan meski tingkat kelas berbeda (contoh: ${cfg.sampleNis}).`
        : `Setiap siswa ${cfg.namaSingkat} menggunakan format NIS standar ${cfg.identitasLabel} + Tahun Masuk + 0001 (contoh: ${cfg.sampleNis}).`,
      steps: [
        `Susun kelas/rombel aktif di Kelas & Rombel (contoh untuk ${cfg.namaSingkat}: ${cfg.kelasContoh}) dan pilih wali kelasnya.`,
        'Untuk upload massal dari Excel: Admin Yayasan mengunggah Template Excel Siswa. Kosongkan kolom NIS (atau isi AUTO) dan pastikan kolom Tahun Masuk terisi agar NIS otomatis terbentuk.',
        'Untuk tambah manual: buka Data Madrasah & Profil -> tab Siswa/Santri -> Tambah Siswa; klik Auto NIS atau kosongkan kolom NIS saat menyimpan.',
      ],
      output: `Seluruh siswa ${cfg.namaSingkat} masuk ke rombel aktif dengan NIS unik berformat ${cfg.sampleNis}.`,
    },
    {
      id: `${cfg.kode}_kurikulum_nilai`,
      phase: '04. Akademik, Presensi & Rapor',
      title: `Terapkan Mata Pelajaran (${cfg.mapelHint}), Presensi & Rapor`,
      roles: ['ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'],
      targetMenu: 'nilai_input',
      targetMenuLabel: 'Buka Input Nilai Mapel',
      summary: 'Kelola mata pelajaran sesuai kurikulum unit, catat kehadiran harian siswa, dan terbitkan leger serta rapor semester Ganjil/Genap.',
      steps: [
        `Buka Data Madrasah & Profil -> tab Mata Pelajaran & Kurikulum untuk menerapkan preset ${cfg.mapelHint} atau menambah mapel khusus unit.`,
        'Gunakan menu Presensi Harian untuk mencatat kehadiran (Hadir/Sakit/Izin/Alpa) dan Input Nilai Mapel untuk mengisi nilai tugas, PTS, dan PAS.',
        'Periksa peringkat kelas di Leger & Peringkat lalu cetak rapor di Catatan & Cetak Rapor sesuai semester aktif (Ganjil/Genap).',
      ],
      output: 'Leger nilai dan rapor semester Ganjil/Genap siap dibagikan beserta kenaikan kelas di akhir tahun.',
    },
    {
      id: `${cfg.kode}_anggaran_pencairan`,
      phase: '05. Anggaran & Pencairan Dana',
      title: isPonpes
        ? 'Tetapkan Pagu Operasional Pesantren & Terima Dana / Iuran'
        : isMadinNoArkas
          ? `Susun Pagu, RKB Lampiran NPHD & Catat Pencairan ${cfg.sumberDana}`
          : `Susun Pagu, RKAS/ARKAS & Catat Pencairan ${cfg.sumberDana}`,
      roles: ['BENDAHARA', 'ADMIN', 'KEPALA_MADRASAH', 'SUPER_ADMIN_YAYASAN'],
      targetMenu: isPonpes ? 'iuran_tarif' : isMadinNoArkas ? 'rkb_nphd' : 'arkas_2026',
      targetMenuLabel: isPonpes ? 'Buka Tarif & Beasiswa' : isMadinNoArkas ? 'Buka RKB Lampiran NPHD' : 'Buka ARKAS & RKAS',
      summary: isPonpes
        ? `Kelola dana ${cfg.sumberDana}, tarif syahriah/asrama, dan alokasi pengeluaran pesantren agar tercatat tertib per pos kegiatan.`
        : isMadinNoArkas
          ? `Madin Ula/Wustha tidak menggunakan ARKAS. Susun RKB Lampiran NPHD (8 Pos sesuai format dinas, sumber dana fleksibel sesuai keputusan dinas, sisa tahap sebelumnya Rp. 0,-), sinkronkan ke Alokasi Anggaran, dan catat pencairan dana.`
          : `Susun pagu ${cfg.sumberDana} tahun ${cfg.tahun}, bagi ke pos kategori belanja di Alokasi Anggaran / ARKAS, dan catat realisasi pencairan Tahap I & Tahap II.`,
      steps: isPonpes
        ? [
            'Buka Tarif & Beasiswa untuk menetapkan tarif bulanan syahriah, makan, asrama, atau daftar ulang santri serta potongan beasiswa.',
            'Terbitkan tagihan bulanan di menu Tagihan Siswa lalu catat pembayaran santri melalui Loket Bayar & Kwitansi.',
            'Jika ada dana bantuan/hibah yayasan atau BOS Ponpes, catat pagu di Anggaran BOS / BOSP dan pencairannya di Pencairan Dana.',
          ]
        : isMadinNoArkas
          ? [
              `Buka Anggaran BOS / BOSP untuk memilih Sumber Dana sesuai keputusan dinas (misal BPPDGS BKK Provinsi Jawa Timur, BOS Madin, atau Hibah Daerah) serta nominal pagu TA ${cfg.tahun}.`,
              'Buka menu RKB Lampiran NPHD (Madin Ula & Wustha tidak memakai ARKAS) untuk mengisi rencana kebutuhan biaya pada 8 pos kegiatan beserta bantuan untuk ustadz, unduh Excel (.xlsx), dan sinkronkan ke Alokasi Anggaran.',
              'Saat dana masuk rekening, catat di Pencairan Dana dengan memilih Tahap I atau Tahap II (sisa dana dari tahap sebelumnya otomatis Rp. 0,-).',
            ]
          : [
              `Buka Anggaran BOS / BOSP untuk memastikan total Pagu ${cfg.sumberDana} TA ${cfg.tahun} dan nomor SK penetapan sudah sesuai.`,
              'Rinci rencana belanja ke pos-pos kegiatan di Alokasi Anggaran dan ARKAS & RKAS (honor guru, buku/kitab, ATK, asesmen, daya jasa, sarpras) hingga seimbang 100% dengan pagu.',
              'Saat dana masuk rekening, catat di Pencairan Dana dengan memilih Tahap I (Januari - Juni) atau Tahap II (Juli - Desember).',
            ],
      output: isPonpes
        ? 'Tarif dan tagihan syahriah santri aktif; kas masuk non-BOS dan bantuan pesantren terpantau rapi.'
        : isMadinNoArkas
          ? 'Dokumen RKB Lampiran NPHD (Excel .xlsx) siap diajukan, 8 pos Alokasi Anggaran tersinkron, dan pencairan siap dibelanjakan tanpa carry-over tahap sebelumnya.'
          : `Pagu, RKAS/ARKAS, dan catatan pencairan Tahap I & II ${cfg.sumberDana} siap dibelanjakan.`,
    },
    {
      id: `${cfg.kode}_transaksi_bku`,
      phase: '06. Transaksi Harian, Bukti & Pembukuan',
      title: `Input Belanja, Mutasi Kas/Bank, Pajak & ${cfg.iuranHint}`,
      roles: ['BENDAHARA', 'ADMIN'],
      targetMenu: 'pengeluaran',
      targetMenuLabel: 'Buka Transaksi Pengeluaran',
      summary: 'Catat setiap transaksi sesuai metode pembayaran (Tunai atau Transfer), unggah bukti asli, setor pajak, dan rekonsiliasi saldo kas.',
      steps: [
        'Jika melakukan tarik tunai dari bank untuk kas bendahara, catat terlebih dahulu di Mutasi Kas & Bank (Tarik Tunai) agar saldo Buku Pembantu Kas tidak minus.',
        'Input belanja di Transaksi Pengeluaran (pilih Kategori & Alokasi, penerima/rekanan, rincian barang/honor, serta potongan pajak PPh 21/22/23 atau PPN jika wajib).',
        'Cetak Kwitansi dan Nota Pembelian, unggah scan/foto nota asli di Dokumen Pendukung, catat penyetoran pajak di Perpajakan, serta isi BA Pemeriksaan Kas tiap akhir bulan.',
        `Untuk iuran non-BOS (${cfg.iuranHint}), kelola tagihan dan kuitansi siswa di kelompok menu Keuangan Siswa (Non-BOS).`,
      ],
      output: 'BKU, Buku Pembantu Kas, Bank, Pajak, dan Rekapitulasi Belanja tersusun otomatis dan seimbang.',
    },
    {
      id: `${cfg.kode}_persetujuan_spj`,
      phase: '07. Verifikasi & Cetak SPJ Tahap I / Tahap II',
      title: `Persetujuan Kepala & Cetak Paket SPJ (${cfg.spjFocus})`,
      roles: ['KEPALA_MADRASAH', 'BENDAHARA', 'ADMIN', 'SUPER_ADMIN_YAYASAN'],
      targetMenu: 'cetak_spj',
      targetMenuLabel: 'Buka Cetak SPJ Lengkap',
      summary: 'Kepala unit menyetujui transaksi, melengkapi laporan kegiatan, lalu mencetak SPJ terpisah untuk Tahap I (Jan–Jun), Tahap II (Jul–Des), atau Tahunan.',
      steps: [
        'Kepala Madrasah/Unit membuka Persetujuan Transaksi untuk memeriksa kelengkapan bukti dan menyetujui (DISETUJUI) seluruh transaksi bulan berjalan.',
        'Lengkapi narasi kegiatan & rapat di Lampiran Kegiatan & Rapat, lalu cek daftar aset baru di Inventaris & Aset (KIB).',
        'Buka Cetak SPJ Lengkap (atau tombol 1-Klik Cetak Lengkap di kanan atas), pilih Tahap I (Januari - Juni) atau Tahap II (Juli - Desember), lalu unduh PDF F4 atau Word (.docx) untuk diserahkan ke dinas/yayasan.',
      ],
      output: `Bundel SPJ F4 lengkap (Sampul, Surat Pengantar ke ${cfg.dinasTujuan}, BAB I–III, BKU, Kwitansi, Nota, SK, BA Kas, Inventaris) terpisah per Tahap.`,
    },
  ];
}

const DIVISION_GUIDES: DivisionGuideConfig[] = [
  {
    key: 'YAYASAN',
    kode: 'YAYASAN',
    nama: 'Super Admin Yayasan Bhakti (Pusat)',
    namaSingkat: 'Yayasan Pusat',
    identitasLabel: 'Yayasan',
    sampleIdentitas: 'SK Kemenkumham / Akta Notaris',
    sampleNis: 'Sesuai NSM/NPSN tiap divisi + Tahun + 0001',
    sumberDana: 'Konsolidasi 7 Divisi (BOS/BOSP/BOP & Non-BOS)',
    dinasTujuan: 'Pembina & Pengawas Yayasan Bhakti + Audit Internal 7 Unit',
    kurikulumKhas: 'Koordinasi Lintas Unit (Diniyah, Kesetaraan, Kemenag, SMK, Ponpes)',
    fokusOperasional: 'Pengawasan konsolidasi keuangan, data induk orang (anti-duplikasi guru/siswa), upload Excel massal per divisi, dan standar format NIS.',
    accounts: [
      {
        roleLabel: 'Super Admin Yayasan',
        username: 'yayasan',
        defaultPass: 'yayasan2026',
        tugas: 'Akses penuh 7 divisi, upload Excel Siswa/Guru, atur NSM/NPSN & format NIS, audit konsolidasi.',
      },
    ],
    workflow: [
      {
        id: 'yayasan_profil_induk',
        phase: '01. Tata Kelola Yayasan',
        title: 'Lengkapi Data Yayasan, Ketua Yayasan, Kop & Stempel Pusat',
        roles: ['SUPER_ADMIN_YAYASAN'],
        targetMenu: 'yayasan_profil',
        targetMenuLabel: 'Buka Data & Dokumen Yayasan',
        summary: 'Data Yayasan pusat otomatis mengalir ke SK Pengangkatan Guru/Ustadz dan kop dokumen lintas unit.',
        steps: [
          'Buka menu Konsolidasi Yayasan -> Data & Dokumen Yayasan.',
          'Isi Nama Yayasan, Akta Notaris, SK Kemenkumham, Alamat, Nama Ketua Yayasan, serta Tempat Penetapan SK.',
          'Unggah Logo/Kop Yayasan dan simpan; seluruh divisi otomatis mewarisi identitas legal yayasan.',
        ],
        output: 'Kop surat Yayasan dan penandatangan SK Yayasan terstandardisasi di semua 7 divisi.',
      },
      {
        id: 'yayasan_identitas_nis',
        phase: '02. NSM/NPSN & Format NIS Resmi',
        title: 'Pastikan NSM / NPSN Tiap Divisi Terisi Sebelum Impor Siswa',
        roles: ['SUPER_ADMIN_YAYASAN'],
        targetMenu: 'yayasan_upload_excel',
        targetMenuLabel: 'Buka Upload Excel Siswa & Guru',
        summary: 'Format NIS resmi: NSM + Tahun Masuk + 0001 (untuk ULA, WST, MTS, MA, PONPES) dan NPSN + Tahun Masuk + 0001 (khusus PKBM & SMK).',
        steps: [
          'Buka Upload Excel Siswa & Guru lalu klik salah satu dari 7 kartu divisi di atas.',
          'Pada banner info divisi, cek badge NSM / NPSN. Jika masih "Belum diisi" (misal MTs, MA, SMK, atau Ponpes), klik "Isi NSM/NPSN" dan simpan.',
          'Klik tombol "Terapkan Format NIS" bila ingin merapikan NIS siswa lama di divisi tersebut menjadi NSM/NPSN + Tahun Masuk + 0001..',
        ],
        output: 'Seluruh 7 divisi memiliki nomor NSM/NPSN valid dan contoh NIS berikutnya tampil otomatis.',
      },
      {
        id: 'yayasan_excel_upload',
        phase: '03. Impor Massal Excel Siswa & Guru per Divisi',
        title: 'Unduh Template Resmi, Isi Data & Unggah per Divisi Tujuan',
        roles: ['SUPER_ADMIN_YAYASAN'],
        targetMenu: 'yayasan_upload_excel',
        targetMenuLabel: 'Buka Upload Excel Siswa & Guru',
        summary: 'Hanya Super Admin Yayasan yang dapat mengunggah data massal Excel Siswa (19 kolom) & Guru/Ustadz (26 kolom) per divisi agar data induk tetap bersih.',
        steps: [
          'Pilih divisi tujuan (misal PKBM, MTs, SMK, atau ULA), lalu unduh "Template Siswa (.xlsx)" dan "Template Guru/Ustadz (.xlsx)".',
          'Isi data sesuai kolom — pastikan kolom Tempat Lahir & Tanggal Lahir (YYYY-MM-DD) terisi. Pada Template Siswa, kosongkan kolom NIS (atau isi AUTO) dan isi Tahun Masuk untuk NIS otomatis.',
          'Unggah file Excel di panel masing-masing; guru baru otomatis dibuatkan SK Yayasan dan seluruh data tersinkron ke Data Induk Orang.',
        ],
        output: 'Data siswa, rombel baru, guru/ustadz, dan SK Yayasan terisi massal tanpa duplikasi NIK/NISN.',
      },
      {
        id: 'yayasan_orang_induk',
        phase: '04. Data Induk Orang & Audit Konsolidasi',
        title: 'Pantau Guru/Santri Multi-Divisi & Kepatuhan SPJ 7 Lembaga',
        roles: ['SUPER_ADMIN_YAYASAN'],
        targetMenu: 'yayasan_dashboard',
        targetMenuLabel: 'Buka Dashboard Yayasan',
        summary: 'Pantau realisasi anggaran, sisa kas/bank, progres persetujuan SPJ, serta individu yang mengajar atau belajar di lebih dari 1 divisi.',
        steps: [
          'Buka Dashboard Yayasan untuk membandingkan pagu, dana diterima, realisasi, dan pajak di seluruh 7 divisi.',
          'Buka Data Induk Orang untuk melihat individu yang tercatat lintas unit (misal Ustadz yang mengajar di ULA sekaligus MTs atau santri Ponpes yang sekolah di MA/SMK).',
          'Gunakan pemilih "Unit Lembaga Aktif" di kiri atas sidebar atau tombol "Buka Unit" untuk memeriksa detail transaksi, SK, atau mencetak SPJ divisi tertentu.',
        ],
        output: 'Konsolidasi keuangan dan SDM Yayasan terpantau real-time dalam satu layar.',
      },
      {
        id: 'yayasan_backup',
        phase: '05. Tahun Ajaran Baru & Backup Database',
        title: 'Kelola Tahun Ajaran & Cadangkan Database Secara Berkala',
        roles: ['SUPER_ADMIN_YAYASAN'],
        targetMenu: 'backup',
        targetMenuLabel: 'Buka Backup dan Restore',
        summary: 'Jaga keamanan data lintas divisi dengan backup database berkala dan salin data master saat berganti tahun ajaran.',
        steps: [
          'Buka menu Backup dan Restore minimal seminggu sekali atau sebelum impor massal besar untuk mengunduh cadangan file database (.db).',
          'Saat memasuki Tahun Ajaran baru, gunakan menu Pengaturan -> Tahun Ajaran untuk menambah tahun ajaran baru dan menyalin data master (profil, kelas, guru) antar tahun.',
        ],
        output: 'Arsip database aman dan siap dipakai lintas tahun anggaran.',
      },
    ],
  },
  {
    key: 'ULA',
    kode: 'ULA',
    nama: 'Madrasah Diniyah Ula Miftahul Ulum',
    namaSingkat: 'MDT Ula',
    identitasLabel: 'NSM',
    sampleIdentitas: '311235280142',
    sampleNis: '31123528014220260001',
    sumberDana: 'BOS Madrasah Diniyah / BPPDGS',
    dinasTujuan: 'Dinas Pendidikan & Kebudayaan Cq. Bidang PAUD & Dikmas',
    kurikulumKhas: 'Kurikulum Madrasah Diniyah (KMA / MDT) · Kelas 1-A s.d. 6',
    fokusOperasional: 'Pengelolaan santri tingkat dasar (Ula), honorarium ustadz/ustadzah diniyah, pengadaan kitab pegangan santri, serta SPJ BPPDGS/BOS Diniyah Tahap I & II.',
    accounts: [
      { roleLabel: 'Admin Unit', username: 'admin', defaultPass: 'admin2026', tugas: 'Kelola profil, rombel, siswa, dan operasional harian unit.' },
      { roleLabel: 'Bendahara Unit', username: 'bendahara', defaultPass: 'bendahara2026', tugas: 'Anggaran, pencairan, transaksi, kas/bank, pajak, dan cetak SPJ.' },
      { roleLabel: 'Kepala Madrasah', username: 'kepala', defaultPass: 'kepala2026', tugas: 'Verifikasi bukti, persetujuan transaksi, dan penandatanganan SPJ.' },
      { roleLabel: 'Sekretaris', username: 'sekretaris', defaultPass: 'sekretaris2026', tugas: 'Administrasi siswa, surat pengantar, lampiran kegiatan, dan SK.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'ULA',
      namaSingkat: 'MDT Ula',
      identitasLabel: 'NSM',
      sampleIdentitas: '311235280142',
      sampleNis: '31123528014220260001',
      sumberDana: 'BOS Madrasah Diniyah / BPPDGS',
      dinasTujuan: 'Dinas Pendidikan & Kebudayaan Cq. Bidang PAUD & Dikmas',
      kelasContoh: '1-A (Ula) s.d. 6-A (Ula)',
      mapelHint: 'Kurikulum Madrasah Diniyah (Fiqih, Akhlak, Tauhid, Tajwid, B. Arab)',
      spjFocus: 'SPJ BPPDGS / BOS Diniyah Ula',
      iuranHint: 'Iuran Syahriah / Kitab Santri Ula',
      tahun: 2026,
    }),
  },
  {
    key: 'WST',
    kode: 'WST',
    nama: 'Madrasah Diniyah Wustha Miftahul Ulum',
    namaSingkat: 'MDT Wustha',
    identitasLabel: 'NSM',
    sampleIdentitas: '321235130048',
    sampleNis: '32123513004820260001',
    sumberDana: 'BOS Madrasah Diniyah / BPPDGS',
    dinasTujuan: 'Dinas Pendidikan & Kebudayaan Cq. Bidang PAUD & Dikmas',
    kurikulumKhas: 'Kurikulum Madrasah Diniyah Wustha · Tingkat 1 s.d. 3 Wustha',
    fokusOperasional: 'Pengelolaan santri tingkat menengah diniyah (Wustha), honorarium ustadz kitab kuning, pengadaan kitab kuning/LKS, dan SPJ BPPDGS Tahap I & II.',
    accounts: [
      { roleLabel: 'Admin Wustha', username: 'admin_wst', defaultPass: 'lembaga2026', tugas: 'Kelola profil, kelas Wustha, data santri, dan akademik.' },
      { roleLabel: 'Bendahara Wustha', username: 'bendahara_wst', defaultPass: 'lembaga2026', tugas: 'Anggaran, transaksi harian, buku kas, pajak, dan SPJ Wustha.' },
      { roleLabel: 'Kepala Wustha', username: 'kepala_wst', defaultPass: 'lembaga2026', tugas: 'Persetujuan transaksi dan verifikasi laporan SPJ Wustha.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'WST',
      namaSingkat: 'MDT Wustha',
      identitasLabel: 'NSM',
      sampleIdentitas: '321235130048',
      sampleNis: '32123513004820260001',
      sumberDana: 'BOS Madrasah Diniyah / BPPDGS',
      dinasTujuan: 'Dinas Pendidikan & Kebudayaan Cq. Bidang PAUD & Dikmas',
      kelasContoh: '1-A (Wustha), 2-A (Wustha), 3-A (Wustha)',
      mapelHint: 'Kurikulum MDT Wustha (Nahwu, Shorof, Fiqih, Hadits, Tafsir)',
      spjFocus: 'SPJ BPPDGS / BOS Diniyah Wustha',
      iuranHint: 'Iuran Syahriah / Ujian Santri Wustha',
      tahun: 2026,
    }),
  },
  {
    key: 'PKBM',
    kode: 'PKBM',
    nama: 'PKBM Miftahul Ulum',
    namaSingkat: 'PKBM',
    identitasLabel: 'NPSN',
    sampleIdentitas: 'P9980142',
    sampleNis: 'P9980142260001',
    sumberDana: 'BOP Kesetaraan Reguler (ARKAS / BOSP)',
    dinasTujuan: 'Dinas Pendidikan Kabupaten Cq. Bidang PAUD dan PNF',
    kurikulumKhas: 'Pendidikan Kesetaraan (Paket A, Paket B, Paket C) · Tutor & Warga Belajar',
    fokusOperasional: 'Pengelolaan warga belajar Paket A/B/C dengan NIS berbasis NPSN (P9980142 + 2 Digit Tahun Masuk + 0001), honorarium tutor kesetaraan, ARKAS BOSP, serta SPJ BOP Kesetaraan Tahap I & II.',
    accounts: [
      { roleLabel: 'Admin PKBM', username: 'admin_pkbm', defaultPass: 'lembaga2026', tugas: 'Kelola data warga belajar Paket A/B/C, rombel, dan tutor.' },
      { roleLabel: 'Bendahara PKBM', username: 'bendahara_pkbm', defaultPass: 'lembaga2026', tugas: 'Penyusunan ARKAS BOP Kesetaraan, pencairan, belanja, dan SPJ.' },
      { roleLabel: 'Ketua PKBM', username: 'kepala_pkbm', defaultPass: 'lembaga2026', tugas: 'Persetujuan transaksi dan pengesahan laporan BOP Kesetaraan.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'PKBM',
      namaSingkat: 'PKBM',
      identitasLabel: 'NPSN',
      sampleIdentitas: 'P9980142',
      sampleNis: 'P9980142260001',
      sumberDana: 'BOP Kesetaraan Reguler',
      dinasTujuan: 'Dinas Pendidikan Kabupaten Cq. Bidang PAUD dan PNF',
      kelasContoh: 'Paket A, Paket B Kelas VII–IX, Paket C Kelas X–XII',
      mapelHint: 'Kurikulum Pendidikan Kesetaraan (Paket A / B / C)',
      spjFocus: 'SPJ BOP Kesetaraan & BOSP Permendikdasmen 8/2026',
      iuranHint: 'Iuran Kegiatan Warga Belajar (Non-BOP)',
      tahun: 2026,
    }),
  },
  {
    key: 'MTS',
    kode: 'MTS',
    nama: 'MTs Miftahul Huda',
    namaSingkat: 'MTs',
    identitasLabel: 'NSM',
    sampleIdentitas: 'Isi NSM MTs (mis. 121235130049)',
    sampleNis: '121235040041260001',
    sumberDana: 'BOS Madrasah Tsanawiyah (Kemenag)',
    dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
    kurikulumKhas: 'Kurikulum Merdeka & PAI Kemenag · Kelas VII, VIII, IX',
    fokusOperasional: 'Pengelolaan siswa MTs kelas VII–IX (NIS format NSM + 2 Digit Tahun Masuk + 0001, termasuk pindahan), nilai rapor & leger Kemenag, belanja BOS MTs (honorarium GTY, buku teks, asesmen ANBK/PAS), serta SPJ Pendma Kemenag.',
    accounts: [
      { roleLabel: 'Admin MTs', username: 'admin_mts', defaultPass: 'lembaga2026', tugas: 'Kelola profil NSM, kelas VII–IX, data siswa EMIS, dan jadwal/nilai.' },
      { roleLabel: 'Bendahara MTs', username: 'bendahara_mts', defaultPass: 'lembaga2026', tugas: 'RKAM/ARKAS BOS MTs, pencairan Kemenag, pajak, dan SPJ Pendma.' },
      { roleLabel: 'Kepala MTs', username: 'kepala_mts', defaultPass: 'lembaga2026', tugas: 'Persetujuan transaksi, review kas, dan pengesahan SPJ MTs.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'MTS',
      namaSingkat: 'MTs',
      identitasLabel: 'NSM',
      sampleIdentitas: '121235040041',
      sampleNis: '121235040041260001',
      sumberDana: 'BOS Madrasah Tsanawiyah',
      dinasTujuan: 'Kantor Kementerian Agama Cq. Seksi Pendma',
      kelasContoh: 'VII A, VIII A, IX A',
      mapelHint: 'Kurikulum Merdeka MTs & PAI (Al-Quran Hadits, Akidah Akhlak, Fiqih, SKI)',
      spjFocus: 'SPJ BOS Madrasah Kemenag (Pendma)',
      iuranHint: 'Infaq Komite / LKS / Kegiatan Siswa MTs',
      tahun: 2026,
    }),
  },
  {
    key: 'MA',
    kode: 'MA',
    nama: 'MA Unggulan',
    namaSingkat: 'MA Unggulan',
    identitasLabel: 'NSM',
    sampleIdentitas: 'Isi NSM MA (mis. 131235130050)',
    sampleNis: '131235040051260001',
    sumberDana: 'BOS Madrasah Aliyah (Kemenag)',
    dinasTujuan: 'Kantor Kementerian Agama Kab. Probolinggo Cq. Seksi Pendma',
    kurikulumKhas: 'Kurikulum Merdeka MA (IPA/IPS/Keagamaan) · Kelas X, XI, XII',
    fokusOperasional: 'Pengelolaan siswa MA kelas X–XII (NIS format NSM + 2 Digit Tahun Masuk + 0001, termasuk pindahan), leger & rapor penjurusan, pengelolaan BOS MA Tahap I & II, serta SPJ Pendma Kemenag.',
    accounts: [
      { roleLabel: 'Admin MA', username: 'admin_ma', defaultPass: 'lembaga2026', tugas: 'Kelola profil NSM, rombel X–XII, biodata EMIS, dan kelulusan.' },
      { roleLabel: 'Bendahara MA', username: 'bendahara_ma', defaultPass: 'lembaga2026', tugas: 'Pagu BOS MA, pencairan, belanja, buku kas/pajak, dan bundel SPJ.' },
      { roleLabel: 'Kepala MA', username: 'kepala_ma', defaultPass: 'lembaga2026', tugas: 'Pemeriksaan kas, persetujuan transaksi, dan tanda tangan SPJ.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'MA',
      namaSingkat: 'MA Unggulan',
      identitasLabel: 'NSM',
      sampleIdentitas: '131235040051',
      sampleNis: '131235040051260001',
      sumberDana: 'BOS Madrasah Aliyah',
      dinasTujuan: 'Kantor Kementerian Agama Cq. Seksi Pendma',
      kelasContoh: 'X IPA 1, XI IPA 1, XII IPA 1',
      mapelHint: 'Kurikulum Merdeka MA & Mapel Peminatan / Keagamaan',
      spjFocus: 'SPJ BOS MA Kemenag (Pendma)',
      iuranHint: 'Iuran Komite / Praktikum / Ujian Akhir MA',
      tahun: 2026,
    }),
  },
  {
    key: 'SMK',
    kode: 'SMK',
    nama: 'SMK Bhakti',
    namaSingkat: 'SMK Bhakti',
    identitasLabel: 'NPSN',
    sampleIdentitas: 'Isi NPSN SMK (mis. 20579851)',
    sampleNis: '20547861260001',
    sumberDana: 'BOS Reguler SMK (BOSP Kemendikdasmen)',
    dinasTujuan: 'Cabang Dinas Pendidikan Wilayah Probolinggo Prov. Jawa Timur',
    kurikulumKhas: 'Kurikulum Merdeka SMK Kejuruan (TKJ / Produktif) · Kelas X, XI, XII',
    fokusOperasional: 'Pengelolaan siswa SMK dengan NIS berbasis NPSN (NPSN + 2 Digit Tahun Masuk + 0001, termasuk pindahan), pengadaan alat praktik/lab kejuruan (KIB/Inventaris), ARKAS BOSP, serta SPJ Cabang Dinas Pendidikan Provinsi.',
    accounts: [
      { roleLabel: 'Admin SMK', username: 'admin_smk', defaultPass: 'lembaga2026', tugas: 'Kelola profil NPSN, kelas kejuruan X–XII, Dapodik siswa, dan nilai.' },
      { roleLabel: 'Bendahara SMK', username: 'bendahara_smk', defaultPass: 'lembaga2026', tugas: 'ARKAS BOSP SMK, belanja praktik/ATK/honor, pajak, dan SPJ Cabdin.' },
      { roleLabel: 'Kepala SMK', username: 'kepala_smk', defaultPass: 'lembaga2026', tugas: 'Persetujuan transaksi, audit BA kas, dan pengesahan SPJ SMK.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'SMK',
      namaSingkat: 'SMK Bhakti',
      identitasLabel: 'NPSN',
      sampleIdentitas: '20547861',
      sampleNis: '20547861260001',
      sumberDana: 'BOS Reguler SMK (BOSP)',
      dinasTujuan: 'Cabang Dinas Pendidikan Wilayah Prov. Jawa Timur',
      kelasContoh: 'X TKJ 1, XI TKJ 1, XII TKJ 1',
      mapelHint: 'Kurikulum Merdeka SMK & Mapel Produktif Kejuruan',
      spjFocus: 'SPJ BOSP SMK (Cabdin Pendidikan Provinsi)',
      iuranHint: 'Iuran Praktikum / Uji Kompetensi Keahlian (UKK)',
      tahun: 2026,
    }),
  },
  {
    key: 'PONPES',
    kode: 'PONPES',
    nama: 'Pondok Pesantren',
    namaSingkat: 'Ponpes',
    identitasLabel: 'NSM',
    sampleIdentitas: 'Isi NSPP / NSM Ponpes',
    sampleNis: 'NSPP20260001',
    sumberDana: 'Iuran Syahriah / Asrama Santri & Dana Yayasan / Bantuan Pesantren',
    dinasTujuan: 'Pengurus Yayasan Bhakti & Kantor Kemenag Cq. Seksi PD Pontren',
    kurikulumKhas: 'Kurikulum Pondok Pesantren / Salafiyah · Asrama Putra/Putri & Takhasus',
    fokusOperasional: 'Pencatatan santri mukim & asrama, tarif serta tagihan bulanan syahriah/makan/asrama (Non-BOS), pembukuan kas pesantren, SK Ustadz/Pengasuh, dan pelaporan keuangan ke Yayasan.',
    accounts: [
      { roleLabel: 'Admin Ponpes', username: 'admin_ponpes', defaultPass: 'lembaga2026', tugas: 'Kelola data santri mukim, asrama/komplek, dan pengasuh.' },
      { roleLabel: 'Bendahara Ponpes', username: 'bendahara_ponpes', defaultPass: 'lembaga2026', tugas: 'Kelola tarif syahriah, loket pembayaran santri, kas pesantren, dan laporan.' },
      { roleLabel: 'Pimpinan Ponpes', username: 'kepala_ponpes', defaultPass: 'lembaga2026', tugas: 'Review keuangan pesantren, persetujuan pengeluaran, dan pengesahan laporan.' },
    ],
    workflow: buildUnitWorkflow({
      kode: 'PONPES',
      namaSingkat: 'Ponpes',
      identitasLabel: 'NSM',
      sampleIdentitas: '510035130001',
      sampleNis: '51003513000120260001',
      sumberDana: 'Syahriah Santri & Dana Operasional Yayasan',
      dinasTujuan: 'Yayasan Bhakti & Kemenag Seksi PD Pontren',
      kelasContoh: 'Asrama Putra, Asrama Putri, Kelas Takhasus',
      mapelHint: 'Kurikulum Kepesantrenan / Salafiyah (Kitab Kuning, Tahfidz, Bahtsul Masail)',
      spjFocus: 'Laporan Pertanggungjawaban Keuangan Pesantren & Yayasan',
      iuranHint: 'Syahriah Bulanan, Asrama, Konsumsi & Kitab Santri',
      tahun: 2026,
    }),
  },
];

export default function TutorialDivisiView({
  user,
  jenjangList,
  activeJenjang,
  activeTahun,
  onNavigate,
  onOpenLembaga,
}: Props) {
  const isYayasan = user.role === 'SUPER_ADMIN_YAYASAN';

  const resolveInitialTab = (): DivisionGuideKey => {
    if (isYayasan) return 'YAYASAN';
    const kode = String(activeJenjang?.kode || user.jenjang_kode || 'ULA').toUpperCase();
    if (DIVISION_GUIDES.some((g) => g.key === kode)) return kode as DivisionGuideKey;
    return 'ULA';
  };

  const [selectedTab, setSelectedTab] = useState<DivisionGuideKey>(resolveInitialTab);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [completedMap, setCompletedMap] = useState<Record<string, boolean>>({});

  const storageKey = `spj_tutorial_progress_${user.id}_${selectedTab}_${activeTahun}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      setCompletedMap(raw ? JSON.parse(raw) : {});
    } catch {
      setCompletedMap({});
    }
  }, [storageKey]);

  const toggleStepDone = (stepId: string) => {
    setCompletedMap((prev) => {
      const next = { ...prev, [stepId]: !prev[stepId] };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const resetProgress = () => {
    setCompletedMap({});
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  };

  const activeGuide = DIVISION_GUIDES.find((g) => g.key === selectedTab) || DIVISION_GUIDES[0];
  const matchedJenjang = jenjangList.find((j) => j.kode.toUpperCase() === activeGuide.kode);

  const filteredWorkflow = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeGuide.workflow.filter((step) => {
      if (roleFilter !== 'ALL' && !step.roles.includes(roleFilter)) return false;
      if (!q) return true;
      return (
        step.title.toLowerCase().includes(q) ||
        step.phase.toLowerCase().includes(q) ||
        step.summary.toLowerCase().includes(q) ||
        step.steps.some((s) => s.toLowerCase().includes(q)) ||
        step.output.toLowerCase().includes(q)
      );
    });
  }, [activeGuide, roleFilter, searchQuery]);

  const totalSteps = activeGuide.workflow.length;
  const doneCount = activeGuide.workflow.filter((s) => Boolean(completedMap[s.id])).length;
  const progressPct = totalSteps > 0 ? Math.round((doneCount / totalSteps) * 100) : 0;

  const canAccessMenu = (menu: MenuKey): boolean => {
    const allowed = MENU_ALLOWED_ROLES[menu];
    if (!allowed) return true;
    return allowed.includes(user.role);
  };

  const isCurrentUserDivision =
    activeGuide.key === 'YAYASAN'
      ? isYayasan
      : isYayasan || (activeJenjang?.kode || '').toUpperCase() === activeGuide.kode;

  const handleOpenStepMenu = (menu: MenuKey) => {
    if (activeGuide.key !== 'YAYASAN' && isYayasan && matchedJenjang && onOpenLembaga) {
      onOpenLembaga(matchedJenjang.id, menu);
      return;
    }
    onNavigate(menu);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-3xl">
          <h1 className="text-xl font-bold text-slate-900 text-balance">
            Panduan &amp; Tutorial Penggunaan Aplikasi Tiap Divisi
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Tahun Ajaran {activeTahun}/{activeTahun + 1}</span>
            <span aria-hidden="true">·</span>
            <span>7 Unit Lembaga + Admin Yayasan Pusat</span>
            <span aria-hidden="true">·</span>
            <span>Alur Operasional Lengkap hingga Cetak SPJ Tahap I &amp; II</span>
          </div>
        </div>

        <div className="flex items-center gap-2 print:hidden shrink-0">
          <button
            type="button"
            onClick={resetProgress}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Checklist
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Panduan Divisi
          </button>
        </div>
      </div>

      {/* Division Switcher Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 print:hidden">
        <div className="text-xs font-semibold text-slate-600 mb-2">Pilih Divisi / Unit Kerja untuk Melihat Panduan:</div>
        <div className="flex flex-wrap gap-1.5">
          {DIVISION_GUIDES.map((g) => {
            const active = g.key === selectedTab;
            const isOwnUnit =
              (g.key === 'YAYASAN' && isYayasan) ||
              (!isYayasan && (activeJenjang?.kode || '').toUpperCase() === g.kode);
            return (
              <button
                key={g.key}
                type="button"
                onClick={() => setSelectedTab(g.key)}
                className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#3B449B] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {g.kode === 'YAYASAN' ? 'Admin Yayasan Pusat' : `${g.kode} · ${g.namaSingkat}`}
                {isOwnUnit ? ' (Aktif)' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Division Profile & Checklist Progress Overview */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#3B449B]">
              {activeGuide.key === 'YAYASAN' ? (
                <Landmark className="w-4 h-4 shrink-0" />
              ) : (
                <Building2 className="w-4 h-4 shrink-0" />
              )}
              <span>{activeGuide.kode}</span>
              <span aria-hidden="true">·</span>
              <span>{activeGuide.identitasLabel}</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 text-balance">{activeGuide.nama}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{activeGuide.fokusOperasional}</p>
          </div>

          <div className="w-full sm:w-64 bg-slate-50 border border-slate-200 rounded-lg p-3.5 shrink-0">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1.5">
              <span>Progres Checklist Divisi</span>
              <span className="font-mono tabular-nums text-[#3B449B]">
                {doneCount}/{totalSteps} ({progressPct}%)
              </span>
            </div>
            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {isYayasan && activeGuide.key !== 'YAYASAN' && matchedJenjang && onOpenLembaga && (
              <button
                type="button"
                onClick={() => onOpenLembaga(matchedJenjang.id, 'dashboard')}
                className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded transition-colors print:hidden"
              >
                Masuk ke Unit {activeGuide.namaSingkat}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Key Specs Grid (Flat hairline separators, zero nested cards) */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1">
            <div className="text-slate-500 font-medium">Sumber Dana Utama</div>
            <div className="font-semibold text-slate-900">{activeGuide.sumberDana}</div>
          </div>
          <div className="space-y-1">
            <div className="text-slate-500 font-medium">Instansi Tujuan SPJ</div>
            <div className="font-semibold text-slate-900">{activeGuide.dinasTujuan}</div>
          </div>
          <div className="space-y-1">
            <div className="text-slate-500 font-medium">Kurikulum &amp; Rombel</div>
            <div className="font-semibold text-slate-900">{activeGuide.kurikulumKhas}</div>
          </div>
          <div className="space-y-1">
            <div className="text-slate-500 font-medium">Format NIS ({activeGuide.identitasLabel} + Tahun + Urut)</div>
            <div className="font-mono tabular-nums font-semibold text-emerald-800">{activeGuide.sampleNis}</div>
          </div>
        </div>

        {/* Default Accounts Reference */}
        <div className="pt-4 border-t border-slate-200">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2.5">
            <ShieldCheck className="w-4 h-4 text-[#3B449B]" />
            <span>Akun Pengguna &amp; Pembagian Tugas {activeGuide.namaSingkat}</span>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 font-semibold">Peran</th>
                  <th className="py-2 px-3 font-semibold">Username</th>
                  <th className="py-2 px-3 font-semibold">Sandi Awal</th>
                  <th className="py-2 px-3 font-semibold">Tanggung Jawab Utama</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeGuide.accounts.map((acc) => (
                  <tr key={acc.username} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">{acc.roleLabel}</td>
                    <td className="py-2 px-3 font-mono text-[#3B449B] whitespace-nowrap">{acc.username}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">{acc.defaultPass}</td>
                    <td className="py-2 px-3 text-slate-700">{acc.tugas}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Filter Role & Search Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md">
          {(Object.keys(ROLE_LABELS) as RoleFilter[]).map((rKey) => (
            <button
              key={rKey}
              type="button"
              onClick={() => setRoleFilter(rKey)}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 ${
                roleFilter === rKey
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {ROLE_LABELS[rKey]}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari langkah, menu, atau topik..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#3B449B]"
          />
        </div>
      </div>

      {/* Step-by-Step Workflow Guide */}
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        {filteredWorkflow.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <BookOpen className="w-6 h-6 text-slate-400 mx-auto" />
            <div>Tidak ada langkah panduan yang cocok dengan filter peran atau kata kunci pencarian.</div>
            <button
              type="button"
              onClick={() => {
                setRoleFilter('ALL');
                setSearchQuery('');
              }}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-semibold"
            >
              Tampilkan Semua Langkah
            </button>
          </div>
        ) : (
          filteredWorkflow.map((item, idx) => {
            const checked = Boolean(completedMap[item.id]);
            const canClickNav =
              item.targetMenu &&
              isCurrentUserDivision &&
              canAccessMenu(item.targetMenu);

            return (
              <div
                key={item.id}
                className={`p-5 transition-colors ${checked ? 'bg-emerald-50/40' : 'bg-white'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => toggleStepDone(item.id)}
                      aria-label={`Tandai langkah ${item.title} selesai`}
                      className={`mt-0.5 w-6 h-6 rounded border flex items-center justify-center shrink-0 transition-colors print:hidden ${
                        checked
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'bg-white border-slate-300 text-transparent hover:border-[#3B449B]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>

                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono tabular-nums font-semibold text-[#3B449B]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700">{item.phase}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          PIC: {item.roles.map((r) => ROLE_LABELS[r]).join(', ')}
                        </span>
                        {checked && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Selesai
                            </span>
                          </>
                        )}
                      </div>

                      <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{item.summary}</p>

                      <ol className="space-y-1.5 pt-1 text-xs sm:text-[13px] text-slate-700 list-decimal pl-5">
                        {item.steps.map((stepText, sIdx) => (
                          <li key={sIdx} className="leading-relaxed">
                            {stepText}
                          </li>
                        ))}
                      </ol>

                      <div className="pt-2 text-xs text-slate-600">
                        <strong className="text-slate-900">Hasil yang Diharapkan:</strong> {item.output}
                      </div>
                    </div>
                  </div>

                  {item.targetMenu && (
                    <div className="shrink-0 print:hidden">
                      {canClickNav ? (
                        <button
                          type="button"
                          onClick={() => handleOpenStepMenu(item.targetMenu!)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          {item.targetMenuLabel || 'Buka Menu'}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 text-slate-500 text-[11px] font-medium rounded-md whitespace-nowrap">
                          <UserCheck className="w-3.5 h-3.5" />
                          {!isCurrentUserDivision
                            ? `Khusus akun ${activeGuide.namaSingkat}`
                            : `Khusus ${item.roles.map((r) => ROLE_LABELS[r]).join(' / ')}`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Essential System Rules Reference (Tahap I/II & NIS & Excel) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-bold text-slate-900">
          Ketentuan Penting Lintas Divisi (Tahap SPJ, Format NIS &amp; Upload Excel)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-slate-700">
          <div className="space-y-1.5">
            <div className="font-bold text-slate-900">1. Pelaporan Tahap I vs Tahap II</div>
            <p className="leading-relaxed">
              Aplikasi membedakan pencairan, realisasi transaksi, BKU, Kwitansi, Nota, Pajak, Inventaris, dan narasi BAB I–III menjadi <strong>Tahap I (Januari - Juni)</strong> dan <strong>Tahap II (Juli - Desember)</strong>, serta opsi <strong>Tahunan</strong>. Pilih tahap sebelum mengunduh PDF/Word SPJ.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="font-bold text-slate-900">2. Format NIS Otomatis Tiap Divisi</div>
            <p className="leading-relaxed">
              Divisi <strong>ULA, WST, MTS, MA, PONPES</strong> memakai format <span className="font-mono font-semibold">NSM + Tahun Masuk + 0001</span>. Khusus <strong>PKBM &amp; SMK</strong> memakai <span className="font-mono font-semibold">NPSN + Tahun Masuk + 0001</span>. Kosongkan NIS saat tambah siswa atau isi <span className="font-mono">AUTO</span> di Excel agar nomor berurutan otomatis.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="font-bold text-slate-900">3. Hak Akses Upload Excel Massal</div>
            <p className="leading-relaxed">
              Unduh template dan unggah massal Excel Siswa maupun Guru/Ustadz per divisi berada di menu <strong>Upload Excel Siswa &amp; Guru</strong> khusus akun <strong>Super Admin Yayasan</strong> untuk mencegah duplikasi data induk antar lembaga.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
