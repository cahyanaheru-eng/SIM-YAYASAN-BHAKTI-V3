import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  Wallet,
  ArrowDownCircle,
  Tags,
  Layers,
  TrendingUp,
  TrendingDown,
  Receipt,
  FileText,
  BookOpen,
  Coins,
  Landmark,
  Percent,
  PieChart,
  Calculator,
  FolderArchive,
  CheckSquare,
  FileBarChart,
  FileCheck2,
  HardDrive,
  Settings,
  LogOut,
  Menu,
  X,
  Store,
  ArrowLeftRight,
  ClipboardCheck,
  Package,
  ClipboardList,
  FileEdit,
  School,
  Award,
  Printer,
  Download,
  Calendar,
  BarChart3,
  Users,
  UserRound,
  ChevronRight,
  ChevronDown,
  GraduationCap,
  DoorOpen,
  CalendarRange,
  ArrowUpRight,
  History,
  CreditCard,
  BadgePercent,
  FileSpreadsheet,
  AlertTriangle,
  BookMarked,
  BookOpenCheck,
  CalendarCheck2,
  Table2,
  Upload,
  Network,
  Lock,
  Contact,
  Inbox,
  Send,
  FileSignature,
  ScrollText,
  Settings2,
  FolderKanban,
} from 'lucide-react';
import {
  apiFetch,
  clearAuthToken,
  downloadAuthFile,
  getApiSemester,
  getApiTahun,
  setApiJenjangId,
  setApiSemester,
  setApiTahun,
  setAuthToken,
  setOnUnauthorized,
  withJenjang,
} from './lib/api';
import { getTahapFileSuffix, getTahapLabel, REPORT_TAHAP_OPTIONS, type ReportTahap } from './lib/reportStage';
import { useTahapStatus } from './lib/tahapLifecycle';
import type { AuthUser, JenjangInfo, MenuKey, PengeluaranPrefillDraft, PreFlightReport, ProfilTabKey, SemesterKode, TahunAjaranRow, UserRole } from './types';
import TahunAjaranWizardModal from './components/TahunAjaranWizardModal';
import LoginScreen from './components/LoginScreen';
import DashboardView from './components/DashboardView';
import YayasanDashboardView from './components/YayasanDashboardView';
import YayasanProfilView from './components/YayasanProfilView';
import YayasanUploadExcelView from './components/YayasanUploadExcelView';
import ProfilView from './components/ProfilView';
import { AnggaranBosView, PencairanDanaView, KategoriBelanjaView, AlokasiAnggaranView } from './components/AnggaranViews';
import TransaksiView from './components/TransaksiView';
import { KwitansiView, NotaPembelianView } from './components/KwitansiNotaViews';
import { BukuKasView } from './components/BukuKasViews';
import { PerpajakanView, DokumenPendukungView, PersetujuanTransaksiView } from './components/PajakDokumenPersetujuanViews';
import { LaporanSpjView, CetakSpjLengkapView } from './components/LaporanSpjViews';
import { BackupRestoreView, PengaturanView } from './components/BackupPengaturanViews';
import { RekananView } from './components/MasterDataViews';
import { MutasiKasView, BeritaAcaraKasView, InventarisView } from './components/KasAsetViews';
import LampiranKegiatanView from './components/LampiranKegiatanView';
import DaftarNilaiHarianView from './components/DaftarNilaiHarianView';
import EditorSpjView from './components/EditorSpjView';
import Arkas2026View from './components/Arkas2026View';
import MasterOrangView from './components/MasterOrangView';
import { AkademikRingkasanView, AkademikRombelView, AkademikSemesterView } from './components/AkademikViews';
import { AkademikAlumniMutasiView, AkademikKenaikanView } from './components/AkademikKenaikanViews';
import { IuranDashboardView, IuranTagihanView, IuranTarifView } from './components/IuranViews';
import { IuranBayarView, IuranKasView, IuranTunggakanView } from './components/IuranBayarKasViews';
import { PenilaianDashboardView, PenilaianInputView, PenilaianPresensiView } from './components/PenilaianViews';
import { PenilaianLegerView, PenilaianRaporView } from './components/RaporLegerViews';
import { ProtectedPdfFrame } from './components/ProtectedMedia';
import TutorialDivisiView from './components/TutorialDivisiView';
import DivisiDokumenProfilView from './components/DivisiDokumenProfilView';
import InputCepatView from './components/InputCepatView';
import KartuPelajarView from './components/KartuPelajarView';
import KurikulumMapelView from './components/KurikulumMapelView';
import ModelJadwalView from './components/ModelJadwalView';
import JadwalMengajarView from './components/JadwalMengajarView';
import RkbNphdView from './components/RkbNphdView';
import {
  SuratMasukView,
  SuratKeluarView,
  SuratSkView,
  SuratKeteranganView,
  SuratTemplateKopView,
  SuratAgendaRekapView,
  SuratArsipDisposisiView,
} from './components/SuratMenyuratViews';
import { getUnitTerms } from './lib/unitTerms';

interface MenuItem {
  key: MenuKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: UserRole[];
  section: string;
}

const DEFAULT_JENJANG: JenjangInfo[] = [
  { id: 1, kode: 'ULA', nama: 'Madrasah Diniyah Ula Miftahul Ulum', nama_singkat: 'MDT Ula', keterangan: 'Madrasah Diniyah Takmiliyah Ula', aktif: 1 },
  { id: 2, kode: 'WST', nama: 'Madrasah Diniyah Wustha Miftahul Ulum', nama_singkat: 'MDT Wustha', keterangan: 'Madrasah Diniyah Takmiliyah Wustha', aktif: 1 },
  { id: 3, kode: 'PKBM', nama: 'PKBM Miftahul Ulum', nama_singkat: 'PKBM', keterangan: 'Pusat Kegiatan Belajar Masyarakat', aktif: 1 },
  { id: 4, kode: 'MTS', nama: 'MTs Miftahul Huda', nama_singkat: 'MTs Miftahul Huda', keterangan: 'Madrasah Tsanawiyah Miftahul Huda', aktif: 1 },
  { id: 5, kode: 'MA', nama: 'MA Unggulan', nama_singkat: 'MA Unggulan', keterangan: 'Madrasah Aliyah Unggulan', aktif: 1 },
  { id: 6, kode: 'SMK', nama: 'SMK Bhakti', nama_singkat: 'SMK Bhakti', keterangan: 'Sekolah Menengah Kejuruan Bhakti', aktif: 1 },
  { id: 7, kode: 'PONPES', nama: 'Pondok Pesantren', nama_singkat: 'Pondok Pesantren', keterangan: 'Unit Pondok Pesantren Yayasan Bhakti', aktif: 1 },
];

const DEFAULT_TAHUN_LIST: TahunAjaranRow[] = [
  { id: 1, tahun: 2025, tahun_ajaran: '2025/2026', keterangan: 'Tahun Ajaran 2025/2026', status: 'AKTIF', is_default: 0 },
  { id: 2, tahun: 2026, tahun_ajaran: '2026/2027', keterangan: 'Tahun Ajaran 2026/2027', status: 'AKTIF', is_default: 1 },
  { id: 3, tahun: 2027, tahun_ajaran: '2027/2028', keterangan: 'Tahun Ajaran 2027/2028', status: 'AKTIF', is_default: 0 },
];

const MENU_ITEMS: MenuItem[] = [
  { key: 'yayasan_dashboard', label: 'Dashboard Yayasan', icon: BarChart3, roles: ['SUPER_ADMIN_YAYASAN'], section: 'Konsolidasi Yayasan' },
  { key: 'yayasan_profil', label: 'Data & Dokumen Yayasan', icon: Landmark, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'BENDAHARA', 'SEKRETARIS'], section: 'Konsolidasi Yayasan' },
  { key: 'orang_induk', label: 'Data Induk Orang', icon: Users, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'], section: 'Konsolidasi Yayasan' },
  { key: 'yayasan_upload_excel', label: 'Upload Excel Siswa & Guru', icon: Upload, roles: ['SUPER_ADMIN_YAYASAN'], section: 'Konsolidasi Yayasan' },
  { key: 'dashboard', label: 'Beranda Unit', icon: LayoutDashboard, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Beranda' },
  { key: 'input_cepat', label: 'Input Cepat Guru & Siswa', icon: Users, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Beranda' },

  { key: 'akademik_ringkasan', label: 'Ringkasan Akademik', icon: GraduationCap, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'akademik_rombel', label: 'Kelas & Rombel', icon: DoorOpen, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'akademik_semester', label: 'Tahun Ajaran & Semester', icon: CalendarRange, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'akademik_kenaikan', label: 'Kenaikan & Kelulusan', icon: ArrowUpRight, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'akademik_alumni', label: 'Alumni, Mutasi & Riwayat', icon: History, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'kurikulum_mapel', label: 'Kurikulum & Mata Pelajaran', icon: BookOpen, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'model_jadwal', label: 'Pengaturan Jadwal', icon: CalendarRange, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'kartu_pelajar', label: 'Kartu Pelajar Siswa', icon: Contact, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },
  { key: 'daftar_nilai_harian', label: 'Download Siswa & Nilai Harian', icon: FileSpreadsheet, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Akademik & Kesiswaan' },

  { key: 'iuran_dashboard', label: 'Ringkasan Iuran', icon: PieChart, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },
  { key: 'iuran_tarif', label: 'Tarif & Beasiswa', icon: BadgePercent, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },
  { key: 'iuran_tagihan', label: 'Tagihan Siswa', icon: FileSpreadsheet, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },
  { key: 'iuran_bayar', label: 'Loket Bayar & Kwitansi', icon: CreditCard, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },
  { key: 'iuran_tunggakan', label: 'Tunggakan & Kartu SPP', icon: AlertTriangle, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },
  { key: 'iuran_kas', label: 'Buku Kas Iuran (Non-BOS)', icon: BookMarked, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Keuangan Siswa (Non-BOS)' },

  { key: 'nilai_dashboard', label: 'Ringkasan Nilai', icon: BarChart3, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Penilaian & Rapor' },
  { key: 'nilai_input', label: 'Input Nilai Mapel', icon: BookOpenCheck, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Penilaian & Rapor' },
  { key: 'nilai_presensi', label: 'Presensi Harian', icon: CalendarCheck2, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Penilaian & Rapor' },
  { key: 'nilai_leger', label: 'Leger & Peringkat', icon: Table2, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Penilaian & Rapor' },
  { key: 'nilai_rapor', label: 'Catatan & Cetak Rapor', icon: Award, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Penilaian & Rapor' },

  { key: 'profil', label: 'Data Madrasah & Profil', icon: Building2, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Data & Anggaran' },
  { key: 'divisi_dokumen_profil', label: 'Struktur, Visi Misi & Denah', icon: Network, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Data & Anggaran' },
  { key: 'rekanan', label: 'Master Rekanan / Toko', icon: Store, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], section: 'Menu Data & Anggaran' },

  { key: 'surat_masuk', label: 'Surat Masuk', icon: Inbox, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_keluar', label: 'Surat Keluar', icon: Send, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_sk', label: 'Surat Keputusan (SK)', icon: FileSignature, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_keterangan', label: 'Surat Keterangan', icon: ScrollText, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_template', label: 'Template & Kop', icon: Settings2, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_agenda', label: 'Buku Agenda & Rekap', icon: BookOpen, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'surat_arsip', label: 'Arsip & Disposisi', icon: FolderKanban, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Surat Menyurat' },
  { key: 'anggaran', label: 'Anggaran BOS / BOSP', icon: Wallet, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Menu Data & Anggaran' },
  { key: 'rkb_nphd', label: 'RKB Lampiran NPHD', icon: FileSpreadsheet, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Data & Anggaran' },
  { key: 'arkas_2026', label: 'ARKAS & RKAS', icon: ClipboardList, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Data & Anggaran' },
  { key: 'pencairan', label: 'Pencairan Dana', icon: ArrowDownCircle, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Menu Data & Anggaran' },
  { key: 'kategori', label: 'Kategori Belanja', icon: Tags, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Menu Data & Anggaran' },
  { key: 'alokasi', label: 'Alokasi Anggaran', icon: Layers, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Menu Data & Anggaran' },

  { key: 'penerimaan', label: 'Transaksi Penerimaan', icon: TrendingUp, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Transaksi & Bukti' },
  { key: 'pengeluaran', label: 'Transaksi Pengeluaran', icon: TrendingDown, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Transaksi & Bukti' },
  { key: 'mutasi_kas', label: 'Mutasi Kas & Bank', icon: ArrowLeftRight, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Transaksi & Bukti' },
  { key: 'kwitansi', label: 'Kwitansi', icon: Receipt, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Transaksi & Bukti' },
  { key: 'nota', label: 'Nota Pembelian', icon: FileText, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Transaksi & Bukti' },

  { key: 'bku', label: 'Buku Kas Umum', icon: BookOpen, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'buku_kas', label: 'Buku Pembantu Kas', icon: Coins, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'buku_bank', label: 'Buku Pembantu Bank', icon: Landmark, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'buku_pajak', label: 'Buku Pembantu Pajak', icon: Percent, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'rekap_belanja', label: 'Rekapitulasi Belanja', icon: PieChart, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'berita_acara_kas', label: 'BA Pemeriksaan Kas', icon: ClipboardCheck, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Pembukuan & Pajak' },
  { key: 'inventaris', label: 'Inventaris & Aset (KIB)', icon: Package, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Pembukuan & Pajak' },
  { key: 'perpajakan', label: 'Perpajakan', icon: Calculator, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], section: 'Pembukuan & Pajak' },

  { key: 'dokumen', label: 'Dokumen Pendukung', icon: FolderArchive, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Cetak & SPJ' },
  { key: 'lampiran_kegiatan', label: 'Lampiran Kegiatan & Rapat', icon: ClipboardList, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Cetak & SPJ' },
  { key: 'persetujuan', label: 'Persetujuan Transaksi', icon: CheckSquare, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH', 'BENDAHARA'], section: 'Menu Cetak & SPJ' },
  { key: 'laporan_spj', label: 'Laporan SPJ', icon: FileBarChart, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Cetak & SPJ' },
  { key: 'editor_spj', label: 'Editor Naskah Word SPJ', icon: FileEdit, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Menu Cetak & SPJ' },
  { key: 'cetak_spj', label: 'Cetak SPJ Lengkap', icon: FileCheck2, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], section: 'Menu Cetak & SPJ' },

  { key: 'backup', label: 'Backup dan Restore', icon: HardDrive, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN'], section: 'Sistem' },
  { key: 'pengaturan', label: 'Pengaturan', icon: Settings, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Sistem' },
  { key: 'tutorial_divisi', label: 'Panduan Tiap Divisi', icon: BookOpen, roles: ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH', 'SEKRETARIS'], section: 'Sistem' },
];

function formatRoleLabel(role: UserRole, unitKode?: string): string {
  const terms = getUnitTerms(unitKode);
  switch (role) {
    case 'SUPER_ADMIN_YAYASAN':
      return 'Super Admin Yayasan';
    case 'KEPALA_MADRASAH':
      return terms.isPkbm ? 'Ketua PKBM' : terms.isSmk ? 'Kepala Sekolah' : 'Kepala Madrasah / Unit';
    case 'BENDAHARA':
      return 'Bendahara Unit';
    case 'SEKRETARIS':
      return 'Sekretaris / Operator';
    case 'ADMIN':
      return 'Admin Lembaga';
    default:
      return role;
  }
}

function getMenuDisplayLabel(item: MenuItem, unitKode?: string): string {
  const terms = getUnitTerms(unitKode);
  if (terms.isPonpes) {
    switch (item.key) {
      case 'akademik_rombel':
        return 'Pondok & Kamar';
      case 'akademik_kenaikan':
        return 'Perpindahan Kamar & Pengabdian';
      case 'akademik_alumni':
        return 'Mutakharrijīn, Alumni & Riwayat';
      default:
        return item.label;
    }
  }
  if (!terms.isPkbm) return item.label;
  switch (item.key) {
    case 'input_cepat':
      return 'Input Cepat Tutor & Siswa';
    case 'profil':
      return 'Data PKBM & Profil';
    case 'sk_ustadz':
      return 'SK Pengangkatan Tutor';
    case 'anggaran':
      return 'Anggaran BOSP / RKAS';
    case 'iuran_kas':
      return 'Buku Kas Iuran (Non-BOSP)';
    case 'arkas_2026':
      return 'ARKAS 4 & RKAS';
    default:
      return item.label;
  }
}

function getSectionDisplayLabel(section: string, unitKode?: string): string {
  const terms = getUnitTerms(unitKode);
  if (terms.isPkbm && section === 'Keuangan Siswa (Non-BOS)') {
    return 'Keuangan Siswa (Non-BOSP)';
  }
  return section;
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeMenu, setActiveMenu] = useState<MenuKey>('dashboard');
  const [activeJenjangId, setActiveJenjangId] = useState<number>(1);
  const [activeTahun, setActiveTahun] = useState<number>(() => getApiTahun());
  const [activeSemester, setActiveSemester] = useState<SemesterKode>(() => getApiSemester());
  const [directJadwalRombelId, setDirectJadwalRombelId] = useState<number | null>(null);
  const [jenjangList, setJenjangList] = useState<JenjangInfo[]>(DEFAULT_JENJANG);
  const [tahunList, setTahunList] = useState<TahunAjaranRow[]>(DEFAULT_TAHUN_LIST);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [selectedSkUstadzId, setSelectedSkUstadzId] = useState<number | null>(null);
  const [skInitialTab, setSkInitialTab] = useState<'pengangkatan' | 'umum'>('pengangkatan');
  const [selectedIuranSiswaId, setSelectedIuranSiswaId] = useState<number | null>(null);
  const [selectedRaporSiswaId, setSelectedRaporSiswaId] = useState<number | null>(null);
  const [pengeluaranPrefill, setPengeluaranPrefill] = useState<PengeluaranPrefillDraft | null>(null);
  const [wizardTahunOpen, setWizardTahunOpen] = useState(false);
  const [profilSubTab, setProfilSubTab] = useState<ProfilTabKey>('identitas');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickPrintOpen, setQuickPrintOpen] = useState(false);
  const [quickPrintTahap, setQuickPrintTahap] = useState<ReportTahap>('TAHUNAN');
  const [quickDownloadError, setQuickDownloadError] = useState('');
  const [quickPrintPreflight, setQuickPrintPreflight] = useState<PreFlightReport | null>(null);
  const [sidebarMode, setSidebarMode] = useState<'AUTO' | 'BENDAHARA' | 'ADMIN' | 'ALL'>(() => {
    try {
      const saved = window.localStorage.getItem('spj_sidebar_mode');
      if (saved === 'BENDAHARA' || saved === 'ADMIN' || saved === 'ALL' || saved === 'AUTO') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'AUTO';
  });
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    'Konsolidasi Yayasan': true,
    Beranda: true,
    'Akademik & Kesiswaan': true,
    'Keuangan Siswa (Non-BOS)': true,
    'Penilaian & Rapor': true,
    'Surat Menyurat': true,
    'Menu Data & Anggaran': true,
    'Transaksi & Bukti': true,
    'Pembukuan & Pajak': false,
    'Menu Cetak & SPJ': true,
    Sistem: false,
  });
  const printIframeRef = useRef<HTMLIFrameElement | null>(null);

  const isYayasan = user?.role === 'SUPER_ADMIN_YAYASAN';
  const { onlyTahap2 } = useTahapStatus(
    user ? `${user.id}-${activeJenjangId}-${activeTahun}-${refreshSignal}` : ''
  );

  useEffect(() => {
    setQuickPrintTahap(onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN');
  }, [onlyTahap2, activeJenjangId, activeTahun]);

  useEffect(() => {
    if (!quickPrintOpen || !user) {
      setQuickPrintPreflight(null);
      return;
    }
    apiFetch<PreFlightReport>(withJenjang(`/api/preflight?tahap=${quickPrintTahap}`))
      .then(setQuickPrintPreflight)
      .catch(() => setQuickPrintPreflight(null));
  }, [quickPrintOpen, quickPrintTahap, activeJenjangId, activeTahun, user]);

  const loadJenjang = async () => {
    try {
      const rows = await apiFetch<JenjangInfo[]>('/api/jenjang');
      if (Array.isArray(rows) && rows.length > 0) {
        setJenjangList(rows);
      }
    } catch {
      // keep fallback list
    }
  };

  const loadTahunList = async () => {
    try {
      const rows = await apiFetch<TahunAjaranRow[]>('/api/tahun-ajaran');
      if (Array.isArray(rows) && rows.length > 0) {
        setTahunList(rows);
      }
    } catch {
      // keep fallback list
    }
  };

  useEffect(() => {
    setOnUnauthorized(() => {
      clearAuthToken();
      setUser(null);
    });
    return () => setOnUnauthorized(null);
  }, []);

  useEffect(() => {
    if (user) {
      loadJenjang();
      loadTahunList();
    }
  }, [user]);

  const handleSelectJenjang = (id: number) => {
    if (!isYayasan) return;
    setApiJenjangId(id);
    setActiveJenjangId(id);
    setRefreshSignal((n) => n + 1);
  };

  const handleOpenLembagaFromYayasan = (jenjangId: number, targetMenu: MenuKey = 'dashboard') => {
    if (!isYayasan) return;
    setApiJenjangId(jenjangId);
    setActiveJenjangId(jenjangId);
    setActiveMenu(targetMenu);
    setRefreshSignal((n) => n + 1);
  };

  const handleSelectTahun = (tahun: number) => {
    setApiTahun(tahun);
    setActiveTahun(tahun);
    try {
      window.localStorage.setItem('spj_active_tahun', String(tahun));
    } catch {
      // ignore storage errors
    }
    setRefreshSignal((n) => n + 1);
  };

  const handleSelectSemester = (semester: SemesterKode) => {
    const next: SemesterKode = semester === 'GENAP' ? 'GENAP' : 'GANJIL';
    setApiSemester(next);
    setActiveSemester(next);
    try {
      window.localStorage.setItem('spj_active_semester', next);
    } catch {
      // ignore storage errors
    }
    setRefreshSignal((n) => n + 1);
  };

  const handleLogin = (u: AuthUser, selectedTahun?: number) => {
    const tahunToUse = selectedTahun && selectedTahun >= 2020 ? selectedTahun : activeTahun || 2026;
    const assignedJenjangId =
      u.role === 'SUPER_ADMIN_YAYASAN'
        ? 1
        : u.jenjang_id || u.allowed_jenjang_ids?.[0] || 1;

    setAuthToken(u.token || null);
    setApiJenjangId(assignedJenjangId);
    setApiTahun(tahunToUse);
    setActiveJenjangId(assignedJenjangId);
    setActiveTahun(tahunToUse);
    try {
      window.localStorage.setItem('spj_active_tahun', String(tahunToUse));
    } catch {
      // ignore
    }
    setUser(u);
    setActiveMenu(u.role === 'SUPER_ADMIN_YAYASAN' ? 'yayasan_dashboard' : 'dashboard');
  };

  const handleLogout = () => {
    apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearAuthToken();
    setQuickPrintOpen(false);
    setUser(null);
  };

  const bumpRefresh = () => setRefreshSignal((n) => n + 1);

  const handleJenjangUpdated = async () => {
    await loadJenjang();
    await loadTahunList();
    bumpRefresh();
  };

  if (!user) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  const activeJenjang =
    jenjangList.find((j) => j.id === activeJenjangId) ||
    (user.jenjang_kode
      ? {
          id: activeJenjangId,
          kode: user.jenjang_kode,
          nama: user.jenjang_nama || user.jenjang_kode,
          nama_singkat: user.jenjang_kode,
          keterangan: '',
          aktif: 1,
        }
      : jenjangList[0]);
  const isMadinUlaWustha = activeJenjang?.kode === 'ULA' || activeJenjang?.kode === 'WST';
  const allowedMenus = MENU_ITEMS.filter(
    (m) =>
      m.roles.includes(user.role) &&
      (m.key !== 'rkb_nphd' || isMadinUlaWustha) &&
      (m.key !== 'arkas_2026' || !isMadinUlaWustha)
  );
  const effectiveMenus = allowedMenus.length > 0 ? allowedMenus : MENU_ITEMS.filter((m) => m.key === 'dashboard');
  const currentItem = effectiveMenus.find((m) => m.key === activeMenu) || effectiveMenus[0] || MENU_ITEMS[2];

  const resolvedSidebarFocus: 'BENDAHARA' | 'ADMIN' | 'ALL' =
    sidebarMode === 'AUTO'
      ? user.role === 'BENDAHARA'
        ? 'BENDAHARA'
        : user.role === 'SEKRETARIS'
          ? 'ADMIN'
          : 'ALL'
      : sidebarMode;

  const BENDAHARA_FOCUS_SECTIONS = new Set([
    'Konsolidasi Yayasan',
    'Beranda',
    'Menu Data & Anggaran',
    'Transaksi & Bukti',
    'Pembukuan & Pajak',
    'Menu Cetak & SPJ',
    'Keuangan Siswa (Non-BOS)',
    'Sistem',
  ]);
  const ADMIN_FOCUS_SECTIONS = new Set([
    'Konsolidasi Yayasan',
    'Beranda',
    'Akademik & Kesiswaan',
    'Keuangan Siswa (Non-BOS)',
    'Penilaian & Rapor',
    'Surat Menyurat',
    'Sistem',
  ]);
  const ADMIN_FOCUS_EXTRA_KEYS = new Set<MenuKey>([
    'profil',
    'divisi_dokumen_profil',
    'sk_ustadz',
    'surat_masuk',
    'surat_keluar',
    'surat_sk',
    'surat_keterangan',
    'surat_template',
    'surat_agenda',
    'surat_arsip',
    'dokumen',
    'lampiran_kegiatan',
  ]);

  const visibleSidebarMenus = effectiveMenus.filter((m) => {
    if (m.key === currentItem.key) return true;
    if (resolvedSidebarFocus === 'ALL') return true;
    if (resolvedSidebarFocus === 'BENDAHARA') {
      if (m.key === 'input_cepat') return false;
      return BENDAHARA_FOCUS_SECTIONS.has(m.section);
    }
    return ADMIN_FOCUS_SECTIONS.has(m.section) || ADMIN_FOCUS_EXTRA_KEYS.has(m.key);
  });

  const sections = Array.from(new Set(visibleSidebarMenus.map((m) => m.section)));
  const activeTahunRow = tahunList.find((t) => t.tahun === activeTahun);

  const handleSetSidebarMode = (nextMode: 'BENDAHARA' | 'ADMIN' | 'ALL') => {
    setSidebarMode(nextMode);
    try {
      window.localStorage.setItem('spj_sidebar_mode', nextMode);
    } catch {
      // ignore
    }
  };

  const navigateToMenu = (menu: MenuKey) => {
    if (menu === 'ustadz') {
      setProfilSubTab('ustadz');
      setActiveMenu('profil');
      setOpenSections((prev) => ({ ...prev, 'Menu Data & Anggaran': true }));
      return;
    }
    if (menu === 'santri') {
      setProfilSubTab('siswa');
      setActiveMenu('profil');
      setOpenSections((prev) => ({ ...prev, 'Menu Data & Anggaran': true }));
      return;
    }
    if (menu === 'sk_ustadz') {
      setSkInitialTab('pengangkatan');
      setActiveMenu('surat_sk');
      setOpenSections((prev) => ({ ...prev, 'Surat Menyurat': true }));
      return;
    }
    const targetItem = effectiveMenus.find((m) => m.key === menu);
    if (targetItem) {
      setOpenSections((prev) => ({ ...prev, [targetItem.section]: true }));
    }
    setActiveMenu(menu);
  };

  const handleRealizeAnggaran = (draft: Omit<PengeluaranPrefillDraft, 'token'>) => {
    setPengeluaranPrefill({ ...draft, token: Date.now() });
    navigateToMenu('pengeluaran');
  };

  const toggleSection = (sec: string) => {
    setOpenSections((prev) => ({ ...prev, [sec]: !prev[sec] }));
  };

  const renderContent = () => {
    switch (currentItem.key) {
      case 'yayasan_dashboard':
        return (
          <YayasanDashboardView
            refreshSignal={refreshSignal}
            tahunList={tahunList}
            activeTahun={activeTahun}
            onSelectTahun={handleSelectTahun}
            onOpenLembaga={handleOpenLembagaFromYayasan}
            onNavigate={navigateToMenu}
          />
        );
      case 'yayasan_profil':
        return (
          <YayasanProfilView
            user={user}
            jenjangList={jenjangList}
            refreshSignal={refreshSignal}
            onChanged={bumpRefresh}
            onOpenLembaga={isYayasan ? handleOpenLembagaFromYayasan : undefined}
          />
        );
      case 'orang_induk':
        return <MasterOrangView user={user} jenjangList={jenjangList} onChanged={bumpRefresh} />;
      case 'yayasan_upload_excel':
        return (
          <YayasanUploadExcelView
            user={user}
            jenjangList={jenjangList}
            activeTahun={activeTahun}
            refreshSignal={refreshSignal}
            onChanged={bumpRefresh}
            onOpenDivisiData={(jenjangId, tab) => {
              handleSelectJenjang(jenjangId);
              setProfilSubTab(tab);
              navigateToMenu('profil');
            }}
          />
        );
      case 'dashboard':
        return (
          <DashboardView
            user={user}
            refreshSignal={refreshSignal}
            activeJenjang={activeJenjang}
            isYayasan={isYayasan}
            onNavigate={navigateToMenu}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
            onQuickPrintAll={() => setQuickPrintOpen(true)}
          />
        );
      case 'input_cepat':
        return (
          <InputCepatView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            jenjangList={jenjangList}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
            onNavigate={navigateToMenu}
            onChanged={bumpRefresh}
          />
        );
      case 'akademik_ringkasan':
        return (
          <AkademikRingkasanView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onSelectSemester={handleSelectSemester}
            onNavigate={navigateToMenu}
            onOpenLembaga={isYayasan ? handleOpenLembagaFromYayasan : undefined}
          />
        );
      case 'akademik_rombel':
        return (
          <AkademikRombelView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            tahunList={tahunList}
            onTahunUpdated={async () => {
              await loadTahunList();
              bumpRefresh();
            }}
            onChanged={bumpRefresh}
          />
        );
      case 'akademik_semester':
        return (
          <AkademikSemesterView
            user={user}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onSelectTahun={handleSelectTahun}
            onSelectSemester={handleSelectSemester}
            onOpenWizard={() => setWizardTahunOpen(true)}
            onTahunUpdated={async () => {
              await loadTahunList();
              bumpRefresh();
            }}
          />
        );
      case 'akademik_kenaikan':
        return (
          <AkademikKenaikanView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            tahunList={tahunList}
            onTahunUpdated={async () => {
              await loadTahunList();
              bumpRefresh();
            }}
            onChanged={bumpRefresh}
          />
        );
      case 'akademik_alumni':
        return (
          <AkademikAlumniMutasiView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onChanged={bumpRefresh}
          />
        );
      case 'kurikulum_mapel':
        return (
          <KurikulumMapelView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            onChanged={bumpRefresh}
          />
        );
      case 'model_jadwal':
        if (directJadwalRombelId) {
          return (
            <JadwalMengajarView
              rombelId={directJadwalRombelId}
              user={user}
              activeTahun={activeTahun}
              activeSemester={activeSemester}
              onBack={() => {
                setDirectJadwalRombelId(null);
                bumpRefresh();
              }}
            />
          );
        }
        return (
          <ModelJadwalView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onOpenRombelJadwal={(rid) => setDirectJadwalRombelId(rid)}
          />
        );
      case 'kartu_pelajar':
        return (
          <KartuPelajarView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            jenjangList={jenjangList}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
            onChanged={bumpRefresh}
          />
        );
      case 'daftar_nilai_harian':
        return (
          <DaftarNilaiHarianView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
          />
        );
      case 'iuran_dashboard':
        return (
          <IuranDashboardView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onNavigate={navigateToMenu}
            onOpenLembaga={isYayasan ? handleOpenLembagaFromYayasan : undefined}
            refreshSignal={refreshSignal}
          />
        );
      case 'iuran_tarif':
        return (
          <IuranTarifView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            onChanged={bumpRefresh}
          />
        );
      case 'iuran_tagihan':
        return (
          <IuranTagihanView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onChanged={bumpRefresh}
            onPaySiswa={(siswaId) => {
              setSelectedIuranSiswaId(siswaId);
              navigateToMenu('iuran_bayar');
            }}
          />
        );
      case 'iuran_bayar':
        return (
          <IuranBayarView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            initialSiswaId={selectedIuranSiswaId}
            onClearInitialSiswa={() => setSelectedIuranSiswaId(null)}
            onChanged={bumpRefresh}
          />
        );
      case 'iuran_tunggakan':
        return (
          <IuranTunggakanView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            onPaySiswa={(siswaId) => {
              setSelectedIuranSiswaId(siswaId);
              navigateToMenu('iuran_bayar');
            }}
          />
        );
      case 'iuran_kas':
        return (
          <IuranKasView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onChanged={bumpRefresh}
          />
        );
      case 'nilai_dashboard':
        return (
          <PenilaianDashboardView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onNavigate={navigateToMenu}
            onOpenLembaga={isYayasan ? handleOpenLembagaFromYayasan : undefined}
            refreshSignal={refreshSignal}
          />
        );
      case 'nilai_input':
        return (
          <PenilaianInputView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onChanged={bumpRefresh}
          />
        );
      case 'nilai_presensi':
        return (
          <PenilaianPresensiView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onChanged={bumpRefresh}
          />
        );
      case 'nilai_leger':
        return (
          <PenilaianLegerView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            onOpenRapor={(siswaId) => {
              setSelectedRaporSiswaId(siswaId);
              navigateToMenu('nilai_rapor');
            }}
          />
        );
      case 'nilai_rapor':
        return (
          <PenilaianRaporView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            activeSemester={activeSemester}
            initialSiswaId={selectedRaporSiswaId}
            onClearInitialSiswa={() => setSelectedRaporSiswaId(null)}
            onChanged={bumpRefresh}
            onNavigate={navigateToMenu}
          />
        );
      case 'profil':
        return (
          <ProfilView
            user={user}
            onSaved={bumpRefresh}
            jenjangList={jenjangList}
            activeJenjang={activeJenjang}
            onJenjangUpdated={handleJenjangUpdated}
            activeTab={profilSubTab}
            onTabChange={setProfilSubTab}
            onNavigate={navigateToMenu}
            onOpenSk={(ustadzId) => {
              setSelectedSkUstadzId(ustadzId ?? null);
              setSkInitialTab('pengangkatan');
              setOpenSections((prev) => ({ ...prev, 'Surat Menyurat': true }));
              setActiveMenu('surat_sk');
            }}
          />
        );
      case 'divisi_dokumen_profil':
        return (
          <DivisiDokumenProfilView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            jenjangList={jenjangList}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
          />
        );
      case 'sk_ustadz':
        return (
          <SuratSkView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            defaultTab="pengangkatan"
            initialSkUstadzId={selectedSkUstadzId}
          />
        );
      case 'surat_masuk':
        return <SuratMasukView user={user} activeJenjang={activeJenjang} activeTahun={activeTahun} />;
      case 'surat_keluar':
        return <SuratKeluarView user={user} activeJenjang={activeJenjang} activeTahun={activeTahun} />;
      case 'surat_sk':
        return (
          <SuratSkView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            defaultTab={skInitialTab}
            initialSkUstadzId={selectedSkUstadzId}
          />
        );
      case 'surat_keterangan':
        return <SuratKeteranganView user={user} activeJenjang={activeJenjang} activeTahun={activeTahun} />;
      case 'surat_template':
        return (
          <SuratTemplateKopView
            user={user}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            onOpenProfilKop={() => {
              setProfilSubTab('kop_surat');
              navigateToMenu('profil');
            }}
          />
        );
      case 'surat_agenda':
        return <SuratAgendaRekapView user={user} activeJenjang={activeJenjang} activeTahun={activeTahun} />;
      case 'surat_arsip':
        return <SuratArsipDisposisiView user={user} activeJenjang={activeJenjang} activeTahun={activeTahun} />;
      case 'rekanan':
        return <RekananView activeJenjang={activeJenjang} />;
      case 'anggaran':
        return <AnggaranBosView activeJenjang={activeJenjang} onNavigate={navigateToMenu} onChanged={bumpRefresh} />;
      case 'rkb_nphd':
        return (
          <RkbNphdView
            activeJenjang={activeJenjang}
            jenjangList={jenjangList}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
            onChanged={bumpRefresh}
            onRealize={handleRealizeAnggaran}
          />
        );
      case 'arkas_2026':
        return (
          <Arkas2026View
            activeJenjang={activeJenjang}
            onNavigate={navigateToMenu}
            onChanged={bumpRefresh}
            onQuickPrintAll={() => setQuickPrintOpen(true)}
            onRealize={handleRealizeAnggaran}
          />
        );
      case 'pencairan':
        return <PencairanDanaView onChanged={bumpRefresh} />;
      case 'kategori':
        return <KategoriBelanjaView activeJenjang={activeJenjang} onNavigate={navigateToMenu} />;
      case 'alokasi':
        return (
          <AlokasiAnggaranView
            activeJenjang={activeJenjang}
            onNavigate={navigateToMenu}
            onChanged={bumpRefresh}
            onRealize={handleRealizeAnggaran}
          />
        );
      case 'penerimaan':
        return <TransaksiView jenis="PENERIMAAN" activeJenjang={activeJenjang} onChanged={bumpRefresh} />;
      case 'pengeluaran':
        return (
          <TransaksiView
            jenis="PENGELUARAN"
            activeJenjang={activeJenjang}
            onChanged={bumpRefresh}
            initialPrefill={pengeluaranPrefill}
            onClearPrefill={() => setPengeluaranPrefill(null)}
          />
        );
      case 'mutasi_kas':
        return <MutasiKasView activeJenjang={activeJenjang} onChanged={bumpRefresh} />;
      case 'kwitansi':
        return <KwitansiView activeJenjang={activeJenjang} onChanged={bumpRefresh} />;
      case 'nota':
        return <NotaPembelianView onChanged={bumpRefresh} />;
      case 'bku':
        return <BukuKasView jenis="BKU" activeJenjang={activeJenjang} />;
      case 'buku_kas':
        return <BukuKasView jenis="KAS" activeJenjang={activeJenjang} />;
      case 'buku_bank':
        return <BukuKasView jenis="BANK" activeJenjang={activeJenjang} />;
      case 'buku_pajak':
        return <BukuKasView jenis="PAJAK" activeJenjang={activeJenjang} />;
      case 'rekap_belanja':
        return <BukuKasView jenis="RINCIAN_OBJEK" activeJenjang={activeJenjang} />;
      case 'berita_acara_kas':
        return <BeritaAcaraKasView />;
      case 'inventaris':
        return <InventarisView activeJenjang={activeJenjang} />;
      case 'perpajakan':
        return <PerpajakanView user={user} onChanged={bumpRefresh} />;
      case 'dokumen':
        return <DokumenPendukungView user={user} onChanged={bumpRefresh} />;
      case 'lampiran_kegiatan':
        return <LampiranKegiatanView activeJenjang={activeJenjang} />;
      case 'persetujuan':
        return <PersetujuanTransaksiView user={user} onChanged={bumpRefresh} />;
      case 'laporan_spj':
        return (
          <LaporanSpjView
            user={user}
            activeJenjang={activeJenjang}
            jenjangList={jenjangList}
            onChanged={bumpRefresh}
          />
        );
      case 'editor_spj':
        return <EditorSpjView />;
      case 'cetak_spj':
        return (
          <CetakSpjLengkapView
            user={user}
            activeJenjang={activeJenjang}
            onNavigate={navigateToMenu}
            onQuickPrintAll={() => setQuickPrintOpen(true)}
          />
        );
      case 'backup':
        return <BackupRestoreView user={user} onRestored={handleJenjangUpdated} />;
      case 'pengaturan':
        return (
          <PengaturanView
            user={user}
            jenjangList={jenjangList}
            tahunList={tahunList}
            activeTahun={activeTahun}
            onSelectTahun={handleSelectTahun}
            onOpenWizard={() => setWizardTahunOpen(true)}
            onTahunUpdated={async () => {
              await loadTahunList();
              bumpRefresh();
            }}
          />
        );
      case 'tutorial_divisi':
        return (
          <TutorialDivisiView
            user={user}
            jenjangList={jenjangList}
            activeJenjang={activeJenjang}
            activeTahun={activeTahun}
            onNavigate={navigateToMenu}
            onOpenLembaga={isYayasan ? handleOpenLembagaFromYayasan : undefined}
          />
        );
      default:
        return (
          <DashboardView
            user={user}
            refreshSignal={refreshSignal}
            activeJenjang={activeJenjang}
            isYayasan={isYayasan}
            onNavigate={navigateToMenu}
            onSwitchJenjang={isYayasan ? handleSelectJenjang : undefined}
            onQuickPrintAll={() => setQuickPrintOpen(true)}
          />
        );
    }
  };

  const taDisplay = activeTahunRow?.tahun_ajaran || `${activeTahun}/${activeTahun + 1}`;
  const topBannerTitle =
    currentItem.key === 'yayasan_dashboard' || currentItem.key === 'yayasan_profil' || currentItem.key === 'orang_induk'
      ? `${taDisplay} — KONSOLIDASI YAYASAN BHAKTI`
      : `${taDisplay} — ${(activeJenjang?.nama_singkat || 'LEMBAGA').toUpperCase()} (${activeJenjang?.kode || ''})`;

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden flex bg-[#f1f5f9] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Classic Indigo Sidebar (Inspired by Reference Layout) */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 w-[268px] bg-[#3B449B] text-white flex flex-col border-r border-[#2E3680] transition-transform duration-150 lg:static lg:translate-x-0 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top White/Soft-Gray Profile Box matching reference */}
        <div className="p-3 border-b border-[#2E3680]">
          <div className="bg-[#F3F4F6] text-slate-900 rounded-md p-3 border border-indigo-200/60 shadow-xs flex items-center gap-3 relative">
            <div className="w-11 h-11 rounded-full bg-white border-2 border-slate-500 flex items-center justify-center shrink-0 text-slate-500">
              <UserRound className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-900 uppercase truncate">{user.nama}</div>
              <div className="text-[11px] font-medium text-[#3B449B] truncate mt-0.5">
                {formatRoleLabel(user.role, activeJenjang?.kode)}
              </div>
              {!isYayasan && activeJenjang?.nama_singkat && (
                <div className="text-[10px] text-slate-500 truncate">{activeJenjang.nama_singkat}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-slate-500 hover:text-slate-800"
              aria-label="Tutup Menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Compact Active Unit Switcher (Yayasan) or Registered Institution Box */}
        <div className="px-3 py-2.5 border-b border-[#2E3680] bg-[#323A88]">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-indigo-200 mb-1.5 px-1">
            <span className="flex items-center gap-1.5">
              <School className="w-3 h-3" />
              {isYayasan ? 'Unit Lembaga Aktif' : 'Unit Terdaftar'}
            </span>
            <span className="font-mono text-indigo-100">{activeJenjang?.kode}</span>
          </div>
          {isYayasan ? (
            <select
              value={activeJenjangId}
              onChange={(e) => {
                handleSelectJenjang(Number(e.target.value));
                setMobileMenuOpen(false);
              }}
              aria-label="Pilih Unit Lembaga Aktif"
              className="w-full px-2.5 py-1.5 rounded bg-white text-slate-900 text-xs font-semibold border border-indigo-200 focus:outline-none focus:ring-2 focus:ring-amber-300 cursor-pointer"
            >
              {jenjangList.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.nama_singkat} ({j.kode})
                </option>
              ))}
            </select>
          ) : (
            <div className="px-2.5 py-1.5 rounded bg-[#2A3175] border border-indigo-400/30 text-white">
              <div className="text-xs font-semibold truncate">{activeJenjang?.nama_singkat || 'Lembaga'}</div>
              <div className="text-[10px] text-indigo-200 truncate">{activeJenjang?.nama}</div>
            </div>
          )}
        </div>

        {/* Compact Sidebar Focus Mode Switcher */}
        <div className="px-3 py-2 border-b border-[#2E3680] bg-[#2D357E]">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-indigo-200 mb-1.5 px-0.5">
            <span>Mode Fokus Menu</span>
            <span className="font-mono text-indigo-100">{visibleSidebarMenus.length}/{effectiveMenus.length}</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {[
              { id: 'BENDAHARA' as const, label: 'Bendahara' },
              { id: 'ADMIN' as const, label: 'Admin' },
              { id: 'ALL' as const, label: 'Semua' },
            ].map((opt) => {
              const isAct = resolvedSidebarFocus === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSetSidebarMode(opt.id)}
                  className={`px-1.5 py-1 text-[11px] font-semibold rounded text-center transition-colors cursor-pointer ${
                    isAct
                      ? 'bg-white text-[#3B449B]'
                      : 'bg-[#252C6C] text-indigo-100 hover:bg-[#20265E]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hierarchical Tree / Accordion Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
          {sections.map((sec) => {
            const items = visibleSidebarMenus.filter((m) => m.section === sec);
            const hasActiveChild = items.some((m) => m.key === currentItem.key);
            const isSingleTopItem = items.length === 1 && (sec === 'Beranda');
            const isOpen = isSingleTopItem || openSections[sec] || hasActiveChild;

            if (isSingleTopItem) {
              const item = items[0];
              const Icon = item.icon;
              const active = currentItem.key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    navigateToMenu(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-semibold rounded transition-colors text-left ${
                    active
                      ? 'bg-[#2B337A] text-white border border-white/90 shadow-xs'
                      : 'text-indigo-50 hover:bg-[#313987] hover:text-white border border-transparent'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{getMenuDisplayLabel(item, activeJenjang?.kode)}</span>
                </button>
              );
            }

            return (
              <div key={sec} className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleSection(sec)}
                  className="w-full flex items-center justify-between px-2 py-1.5 text-xs font-semibold text-indigo-100 hover:text-white rounded hover:bg-[#313987] transition-colors"
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-indigo-200 shrink-0" />
                    <span className="truncate">{getSectionDisplayLabel(sec, activeJenjang?.kode)} :</span>
                  </span>
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-indigo-200 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-indigo-200 shrink-0" />
                  )}
                </button>

                {isOpen && (
                  <div className="pl-3 space-y-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = currentItem.key === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            navigateToMenu(item.key);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs rounded transition-colors text-left ${
                            active
                              ? 'bg-[#2B337A] text-white font-semibold border border-white/90 shadow-xs'
                              : 'text-indigo-100/90 hover:bg-[#313987] hover:text-white border border-transparent font-medium'
                          }`}
                        >
                          <ChevronRight className="w-3 h-3 text-indigo-200 shrink-0" />
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{getMenuDisplayLabel(item, activeJenjang?.kode)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-[#2E3680] bg-[#323A88] space-y-2">
          <button
            type="button"
            onClick={() => {
              navigateToMenu('tutorial_divisi');
              setMobileMenuOpen(false);
            }}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded text-xs font-semibold border transition-colors ${
              currentItem.key === 'tutorial_divisi'
                ? 'bg-white text-[#3B449B] border-white'
                : 'bg-[#2B337A] hover:bg-[#242B68] text-indigo-50 border-indigo-400/30'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Panduan Tiap Divisi
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded text-xs font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar Sistem
          </button>
          <div className="text-[11px] italic text-indigo-200 text-center truncate">
            SIM Yayasan Bhakti · TA {taDisplay}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-hidden">
        {/* Top Banner Header matching Reference Layout */}
        <header className="bg-white border-b-2 border-[#3B449B]/25 px-5 py-3 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 border border-slate-300 rounded bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Buka Menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-bold text-[#3B449B] tracking-tight truncate">
                {topBannerTitle}
              </div>
              <div className="text-xs text-slate-500 flex items-center gap-1.5 truncate">
                <span>{currentItem.section}</span>
                <span aria-hidden="true">/</span>
                <span className="font-semibold text-slate-700 truncate">{getMenuDisplayLabel(currentItem, activeJenjang?.kode)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#3B449B] shrink-0" />
              <select
                value={activeTahun}
                onChange={(e) => handleSelectTahun(Number(e.target.value))}
                aria-label="Pilih Tahun Ajaran Aktif"
                className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer"
              >
                {tahunList.map((t) => (
                  <option key={t.id} value={t.tahun}>
                    TA {t.tahun_ajaran} ({t.tahun})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-2 py-1.5">
              <select
                value={activeSemester}
                onChange={(e) => handleSelectSemester(e.target.value as SemesterKode)}
                aria-label="Pilih Semester Aktif"
                className="bg-transparent text-xs font-semibold text-[#3B449B] focus:outline-none cursor-pointer"
              >
                <option value="GANJIL">Smt Ganjil</option>
                <option value="GENAP">Smt Genap</option>
              </select>
            </div>

            {onlyTahap2 && (
              <span
                title="SPJ Tahap I sudah ditutup & diarsipkan; sistem fokus pada LPJ Tahap II"
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 border border-emerald-700 text-emerald-950 text-xs font-bold rounded whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 text-emerald-800" />
                LPJ Tahap II Aktif
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                setQuickDownloadError('');
                setQuickPrintOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#3B449B] hover:bg-[#2F3782] text-white text-xs font-semibold rounded whitespace-nowrap shrink-0 shadow-xs transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              1-Klik Cetak Lengkap
            </button>

            <button
              type="button"
              onClick={() => navigateToMenu('cetak_spj')}
              className="hidden sm:inline-flex px-3 py-1.5 bg-white border border-[#3B449B] text-[#3B449B] hover:bg-indigo-50 text-xs font-semibold rounded whitespace-nowrap shrink-0 transition-colors"
            >
              Paket SPJ {activeJenjang?.kode || ''}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 max-w-full w-full overflow-x-hidden p-4 sm:p-5 lg:p-6 mx-auto">
          <div
            key={`${currentItem.key}-${activeJenjangId}-${activeTahun}-${activeSemester}`}
            className="min-w-0 w-full max-w-full"
          >
            {renderContent()}
          </div>
        </main>
      </div>

      {/* 1-Click Complete SPJ & All Appendices Modal */}
      {quickPrintOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-300 rounded-md shadow-2xl w-full max-w-6xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-3.5 bg-[#3B449B] text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">
                  Paket Lengkap SPJ &amp; Semua Lampiran — {activeJenjang?.nama_singkat || 'Lembaga'} · TA {activeTahunRow?.tahun_ajaran || activeTahun} · {getTahapLabel(quickPrintTahap)} (Kertas F4)
                </h3>
                <p className="text-[11px] text-indigo-100 mt-0.5">
                  Otomatis menyusun Sampul, Surat Pengantar, BAB I–III, {isMadinUlaWustha ? 'RKB Lampiran NPHD' : `ARKAS ${activeTahun} / RKAS`}, BKU, Kas/Bank/Pajak, Kwitansi, Nota, SK Yayasan &amp; SK Lembaga, BA Kas, Inventaris, &amp; Lampiran Kegiatan sesuai tahap pelaporan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={quickPrintTahap}
                  onChange={(e) => {
                    setQuickDownloadError('');
                    setQuickPrintTahap(e.target.value as ReportTahap);
                  }}
                  aria-label="Pilih Tahap Pelaporan"
                  className="px-2.5 py-1.5 bg-white text-slate-900 text-xs font-bold rounded border border-indigo-200 focus:outline-none cursor-pointer"
                >
                  {REPORT_TAHAP_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => printIframeRef.current?.contentWindow?.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-[#3B449B] text-xs font-bold rounded hover:bg-indigo-50"
                >
                  <Printer className="w-3.5 h-3.5" /> Cetak Sekarang
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/spj/cetak-lengkap-otomatis?tahap=${quickPrintTahap}&download=1`),
                      `Paket_SPJ_Lengkap_${activeJenjang?.kode || 'LEMBAGA'}_${activeTahun}${getTahapFileSuffix(quickPrintTahap)}.pdf`
                    ).catch((e) => setQuickDownloadError(e.message || 'Gagal mengunduh PDF'))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold rounded"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh PDF Lengkap F4
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthFile(
                      withJenjang(`/api/spj/cetak-lengkap-otomatis?tahap=${quickPrintTahap}&format=word`),
                      `Paket_SPJ_Lengkap_${activeJenjang?.kode || 'LEMBAGA'}_${activeTahun}${getTahapFileSuffix(quickPrintTahap)}.docx`
                    ).catch((e) => setQuickDownloadError(e.message || 'Gagal mengunduh Word'))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-900 text-xs font-bold rounded"
                >
                  <FileText className="w-3.5 h-3.5" /> Unduh Word Lengkap (.DOCX)
                </button>
                <button
                  type="button"
                  onClick={() => setQuickPrintOpen(false)}
                  className="p-1.5 text-indigo-100 hover:text-white rounded hover:bg-white/15"
                  title="Tutup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {quickDownloadError && (
              <div className="px-5 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700">{quickDownloadError}</div>
            )}
            {quickPrintPreflight && !quickPrintPreflight.summary.spjReady && (
              <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="truncate">
                    <strong className="font-semibold">
                      Pre-Flight SPJ ({quickPrintPreflight.summary.spjPassCount}/{quickPrintPreflight.summary.spjTotalCount} lulus):
                    </strong>{' '}
                    {quickPrintPreflight.checks
                      .filter((c) => c.scope === 'SPJ' && c.status === 'FAIL')
                      .map((c) => c.title)
                      .join(' · ')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuickPrintOpen(false);
                    navigateToMenu('cetak_spj');
                  }}
                  className="px-2.5 py-1 bg-white border border-amber-400 text-amber-900 hover:bg-amber-100 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Periksa &amp; Lengkapi Berkas SPJ
                </button>
              </div>
            )}
            <ProtectedPdfFrame
              iframeRef={printIframeRef}
              key={`quick-print-${activeJenjangId}-${activeTahun}-${quickPrintTahap}`}
              src={withJenjang(`/api/spj/cetak-lengkap-otomatis?tahap=${quickPrintTahap}`)}
              title="1-Klik Cetak Lengkap SPJ & Semua Lampiran"
              className="w-full h-[78vh] bg-slate-100"
            />
          </div>
        </div>
      )}

      <TahunAjaranWizardModal
        open={wizardTahunOpen}
        onClose={() => setWizardTahunOpen(false)}
        user={user}
        activeTahun={activeTahun}
        activeJenjang={activeJenjang}
        tahunList={tahunList}
        onCompleted={async (toTahun, sem) => {
          handleSelectTahun(toTahun);
          handleSelectSemester(sem);
          await loadTahunList();
          bumpRefresh();
        }}
      />
    </div>
  );
}
