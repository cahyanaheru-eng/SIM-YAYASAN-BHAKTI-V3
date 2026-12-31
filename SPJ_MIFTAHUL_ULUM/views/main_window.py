from pathlib import Path
import subprocess
import sys

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from config.settings import APP_TITLE
from controllers.app_controller import AppController
from views.anggaran_view import AnggaranView
from views.backup_settings_view import BackupView, PengaturanView
from views.buku_kas_view import BukuKasView
from views.dashboard_view import DashboardView
from views.kwitansi_nota_view import KwitansiNotaView
from views.laporan_spj_view import LaporanSpjView
from views.pajak_dokumen_view import PajakDokumenPersetujuanView
from views.profil_view import ProfilView
from views.transaksi_view import TransaksiView


class MainWindow(QMainWindow):
    def __init__(self, controller: AppController):
        super().__init__()
        self.controller = controller
        ta_lbl = getattr(controller, "active_tahun_ajaran", "2026/2027")
        self.setWindowTitle(f"{APP_TITLE} · TA {ta_lbl}")
        self.resize(1380, 860)

        root = QWidget()
        self.setCentralWidget(root)
        main_layout = QHBoxLayout(root)
        main_layout.setContentsMargins(0, 0, 0, 0)
        main_layout.setSpacing(0)

        # Sidebar matching web preview (#052E16)
        sidebar_box = QWidget()
        sidebar_box.setFixedWidth(260)
        sidebar_box.setStyleSheet("background-color: #052E16; color: #ECFDF5;")
        sb_layout = QVBoxLayout(sidebar_box)
        sb_layout.setContentsMargins(0, 0, 0, 0)
        sb_layout.setSpacing(0)

        brand_box = QWidget()
        brand_box.setStyleSheet("border-bottom: 1px solid #064E3B; padding: 14px 16px;")
        brand_v = QVBoxLayout(brand_box)
        brand_v.setContentsMargins(16, 14, 16, 14)
        brand_v.setSpacing(2)
        b_title = QLabel("SPJ BOS Miftahul Ulum")
        b_title.setStyleSheet("font-size: 14px; font-weight: bold; color: #FFFFFF; border: none;")
        b_sub = QLabel(f"Madrasah Diniyah · TA {ta_lbl}")
        b_sub.setStyleSheet("font-size: 11px; color: #A7F3D0; border: none;")
        brand_v.addWidget(b_title)
        brand_v.addWidget(b_sub)
        sb_layout.addWidget(brand_box)

        self.nav_list = QListWidget()
        self.nav_list.setStyleSheet(
            """
            QListWidget {
                background: transparent;
                border: none;
                color: #D1FAE5;
                font-size: 12px;
                padding: 8px;
                outline: none;
            }
            QListWidget::item {
                padding: 7px 10px;
                border-radius: 5px;
                color: #D1FAE5;
            }
            QListWidget::item:hover:!disabled {
                background-color: #064E3B;
                color: #FFFFFF;
            }
            QListWidget::item:selected {
                background-color: #14532D;
                color: #FFFFFF;
                font-weight: bold;
            }
            QListWidget::item:disabled {
                color: #6EE7B7;
                font-size: 10px;
                font-weight: bold;
                padding-top: 10px;
                padding-bottom: 3px;
                background: transparent;
            }
            """
        )
        sb_layout.addWidget(self.nav_list, 1)

        user_box = QWidget()
        user_box.setStyleSheet("border-top: 1px solid #064E3B; background-color: #032210;")
        ub_layout = QVBoxLayout(user_box)
        ub_layout.setContentsMargins(14, 10, 14, 12)
        ub_layout.setSpacing(2)
        u_name = controller.current_user.nama if controller.current_user else "Pengguna"
        u_role = controller.current_user.role if controller.current_user else "-"
        lbl_un = QLabel(u_name)
        lbl_un.setStyleSheet("font-size: 12px; font-weight: bold; color: #FFFFFF;")
        lbl_ur = QLabel(f"Peran: {u_role} · Mode Offline")
        lbl_ur.setStyleSheet("font-size: 10px; color: #A7F3D0;")
        ub_layout.addWidget(lbl_un)
        ub_layout.addWidget(lbl_ur)
        sb_layout.addWidget(user_box)

        # Right column: Top white bar + Stacked page area
        right_col = QWidget()
        right_layout = QVBoxLayout(right_col)
        right_layout.setContentsMargins(0, 0, 0, 0)
        right_layout.setSpacing(0)

        top_bar = QFrame()
        top_bar.setObjectName("topBar")
        top_bar.setFixedHeight(54)
        tb_layout = QHBoxLayout(top_bar)
        tb_layout.setContentsMargins(24, 0, 24, 0)

        self.breadcrumb_lbl = QLabel(f"Madrasah Diniyah Miftahul Ulum  /  TA {ta_lbl}  /  Dashboard")
        self.breadcrumb_lbl.setStyleSheet("font-size: 12px; color: #475569;")
        tb_layout.addWidget(self.breadcrumb_lbl)
        tb_layout.addStretch()

        btn_full = QPushButton("Buka Versi Lengkap (ARKAS & Dapodik)")
        btn_full.setObjectName("secondaryBtn")
        btn_full.clicked.connect(self._open_full_launcher)
        tb_layout.addWidget(btn_full)

        btn_quick_spj = QPushButton("Generate SPJ 2026")
        btn_quick_spj.setObjectName("primaryBtn")
        btn_quick_spj.clicked.connect(lambda: self.navigate_to("Cetak SPJ Lengkap"))
        tb_layout.addWidget(btn_quick_spj)

        self.stack = QStackedWidget()
        self.page_widgets = []
        self.nav_to_stack = {}
        self.title_to_nav = {}

        right_layout.addWidget(top_bar)
        right_layout.addWidget(self.stack, 1)

        main_layout.addWidget(sidebar_box)
        main_layout.addWidget(right_col, 1)

        self._init_pages()
        self.nav_list.currentRowChanged.connect(self._on_nav_changed)
        self.navigate_to("Dashboard")

    def navigate_to(self, title: str):
        row = self.title_to_nav.get(title)
        if row is not None:
            self.nav_list.setCurrentRow(row)

    def _refresh_all(self):
        for w in self.page_widgets:
            if hasattr(w, "refresh"):
                w.refresh()

    def _init_pages(self):
        groups = [
            ("UTAMA", [
                ("Dashboard", DashboardView(self.controller, self.navigate_to)),
                ("Profil Madrasah", ProfilView(self.controller, self._refresh_all)),
            ]),
            ("PERENCANAAN", [
                ("Anggaran BOS", AnggaranView(self.controller, "pagu", self._refresh_all)),
                ("Pencairan Dana", AnggaranView(self.controller, "pencairan", self._refresh_all)),
                ("Kategori Belanja", AnggaranView(self.controller, "kategori", self._refresh_all)),
                ("Alokasi Anggaran", AnggaranView(self.controller, "alokasi", self._refresh_all)),
            ]),
            ("TRANSAKSI & BUKTI", [
                ("Transaksi Penerimaan", TransaksiView(self.controller, "PENERIMAAN", self._refresh_all)),
                ("Transaksi Pengeluaran", TransaksiView(self.controller, "PENGELUARAN", self._refresh_all)),
                ("Kwitansi", KwitansiNotaView(self.controller, "kwitansi", self._refresh_all)),
                ("Nota Pembelian", KwitansiNotaView(self.controller, "nota", self._refresh_all)),
            ]),
            ("PEMBUKUAN", [
                ("Buku Kas Umum", BukuKasView(self.controller, "BKU")),
                ("Buku Pembantu Kas", BukuKasView(self.controller, "KAS")),
                ("Buku Pembantu Bank", BukuKasView(self.controller, "BANK")),
                ("Buku Pembantu Pajak", BukuKasView(self.controller, "PAJAK")),
                ("Rekapitulasi Belanja", BukuKasView(self.controller, "RINCIAN_OBJEK")),
            ]),
            ("KONTROL & SPJ", [
                ("Perpajakan", PajakDokumenPersetujuanView(self.controller, "pajak", self._refresh_all)),
                ("Dokumen Pendukung", PajakDokumenPersetujuanView(self.controller, "dokumen", self._refresh_all)),
                ("Persetujuan Transaksi", PajakDokumenPersetujuanView(self.controller, "persetujuan", self._refresh_all)),
                ("Laporan SPJ", LaporanSpjView(self.controller, mode="laporan")),
                ("Cetak SPJ Lengkap", LaporanSpjView(self.controller, mode="cetak")),
            ]),
            ("SISTEM", [
                ("Backup & Restore", BackupView(self.controller, self._refresh_all)),
                ("Pengaturan", PengaturanView(self.controller, self._refresh_all)),
            ]),
        ]

        for group_label, items in groups:
            hdr = QListWidgetItem(group_label)
            hdr.setFlags(Qt.NoItemFlags)
            self.nav_list.addItem(hdr)

            for title, widget in items:
                scroll = QScrollArea()
                scroll.setWidgetResizable(True)
                scroll.setFrameShape(QFrame.NoFrame)
                scroll.setWidget(widget)
                stack_idx = self.stack.addWidget(scroll)
                self.page_widgets.append(widget)

                nav_item = QListWidgetItem(f"  {title}")
                self.nav_list.addItem(nav_item)
                nav_row = self.nav_list.row(nav_item)
                self.nav_to_stack[nav_row] = (stack_idx, title)
                self.title_to_nav[title] = nav_row

    def _open_full_launcher(self):
        candidates = [
            Path.cwd() / "JALANKAN_APLIKASI_TERBARU.bat",
            Path.cwd().parent / "JALANKAN_APLIKASI_TERBARU.bat",
            Path(__file__).resolve().parent.parent.parent / "JALANKAN_APLIKASI_TERBARU.bat",
            Path(sys.executable).resolve().parent / "JALANKAN_APLIKASI_TERBARU.bat",
            Path(sys.executable).resolve().parent.parent / "JALANKAN_APLIKASI_TERBARU.bat",
        ]
        found = next((c for c in candidates if c.exists()), None)
        if found:
            try:
                subprocess.Popen(["cmd", "/c", "start", "", str(found)], cwd=str(found.parent), shell=False)
                return
            except Exception as exc:
                QMessageBox.warning(self, "Gagal Membuka", f"Tidak dapat menjalankan {found}: {exc}")
                return
        QMessageBox.information(
            self,
            "Cara Membuka Versi Lengkap Terbaru",
            "Paket desktop .EXE Python (v1.0) hanya memuat modul akuntansi dasar.\n\n"
            "Untuk membuka versi lengkap terbaru (Pilihan Tahun Ajaran di Login, 3 Jenjang, ARKAS 2026, SK Yayasan/Lembaga, Upload Kop Surat, Kelas, Mapel, dan Dapodik/EMIS):\n"
            "1. Unduh paket 'Update Aplikasi Lengkap (Data Lama Aman .ZIP)' di menu Pengaturan.\n"
            "2. Ekstrak ke folder aplikasi Anda.\n"
            "3. Jalankan file JALANKAN_APLIKASI_TERBARU.bat (bukan file .EXE versi lama)."
        )

    def _on_nav_changed(self, nav_row: int):
        entry = self.nav_to_stack.get(nav_row)
        if not entry:
            return
        stack_idx, title = entry
        self.stack.setCurrentIndex(stack_idx)
        ta_lbl = getattr(self.controller, "active_tahun_ajaran", "2026/2027")
        self.breadcrumb_lbl.setText(f"Madrasah Diniyah Miftahul Ulum  /  TA {ta_lbl}  /  {title}")
        w = self.page_widgets[stack_idx]
        if hasattr(w, "refresh"):
            w.refresh()
