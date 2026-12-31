import subprocess
import sys
from pathlib import Path

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QComboBox,
    QDialog,
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QVBoxLayout,
)

from controllers.app_controller import AppController


def _find_full_launcher() -> Path | None:
    candidates = [
        Path.cwd() / "JALANKAN_APLIKASI_TERBARU.bat",
        Path.cwd().parent / "JALANKAN_APLIKASI_TERBARU.bat",
        Path(__file__).resolve().parent.parent.parent / "JALANKAN_APLIKASI_TERBARU.bat",
        Path(sys.executable).resolve().parent / "JALANKAN_APLIKASI_TERBARU.bat",
        Path(sys.executable).resolve().parent.parent / "JALANKAN_APLIKASI_TERBARU.bat",
    ]
    for c in candidates:
        if c.exists():
            return c
    return None


class LoginDialog(QDialog):
    def __init__(self, controller: AppController, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.setWindowTitle("Masuk — SPJ BOS Miftahul Ulum 2026")
        self.setFixedSize(460, 380)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(12)

        title = QLabel("SPJ BOS MADRASAH DINIYAH & PKBM\nMIFTAHUL ULUM")
        title.setAlignment(Qt.AlignCenter)
        title.setStyleSheet("font-size: 15px; font-weight: bold; color: #14532D;")
        layout.addWidget(title)

        subtitle = QLabel("Pilih Tahun Ajaran lalu masuk menggunakan akun resmi Anda")
        subtitle.setAlignment(Qt.AlignCenter)
        subtitle.setStyleSheet("color: #475569; font-size: 12px;")
        layout.addWidget(subtitle)

        form = QFormLayout()
        self.tahun_combo = QComboBox()
        tahun_rows = controller.get_tahun_ajaran_list()
        default_idx = 0
        for idx, (yr, lbl) in enumerate(tahun_rows):
            self.tahun_combo.addItem(f"Tahun Ajaran {lbl} (TA {yr})", (yr, lbl))
            if yr == 2026:
                default_idx = idx
        self.tahun_combo.setCurrentIndex(default_idx)

        self.role_preset = QComboBox()
        self.role_preset.addItems(["Pilih Cepat Akun Awal...", "bendahara", "admin", "kepala", "sekretaris"])
        self.role_preset.currentTextChanged.connect(self._apply_preset)

        self.username_edit = QLineEdit("bendahara")
        self.password_edit = QLineEdit("bendahara2026")
        self.password_edit.setEchoMode(QLineEdit.Password)

        form.addRow("Tahun Ajaran:", self.tahun_combo)
        form.addRow("Akun Cepat:", self.role_preset)
        form.addRow("Username:", self.username_edit)
        form.addRow("Kata Sandi:", self.password_edit)
        layout.addLayout(form)

        btn_row = QHBoxLayout()
        btn_cancel = QPushButton("Batal")
        btn_cancel.clicked.connect(self.reject)
        btn_login = QPushButton("Masuk ke Aplikasi")
        btn_login.setStyleSheet("background-color: #14532D; color: white; font-weight: bold; padding: 8px 16px;")
        btn_login.clicked.connect(self._do_login)
        btn_row.addWidget(btn_cancel)
        btn_row.addWidget(btn_login)
        layout.addLayout(btn_row)

        launcher = _find_full_launcher()
        if launcher:
            btn_full = QPushButton("Buka Versi Lengkap Terbaru (ARKAS 2026, SK Yayasan, Dapodik/EMIS)")
            btn_full.setStyleSheet("background-color: #ECFDF5; color: #14532D; border: 1px solid #86EFAC; font-weight: bold; padding: 7px;")
            btn_full.clicked.connect(lambda: self._open_full_version(launcher))
            layout.addWidget(btn_full)

    def _open_full_version(self, launcher: Path):
        try:
            subprocess.Popen(["cmd", "/c", "start", "", str(launcher)], cwd=str(launcher.parent), shell=False)
            self.reject()
        except Exception as exc:
            QMessageBox.warning(self, "Info", f"Jalankan file {launcher} secara langsung.\nDetail: {exc}")

    def _apply_preset(self, val: str):
        mapping = {
            "admin": ("admin", "admin2026"),
            "bendahara": ("bendahara", "bendahara2026"),
            "kepala": ("kepala", "kepala2026"),
            "sekretaris": ("sekretaris", "sekretaris2026"),
        }
        if val in mapping:
            self.username_edit.setText(mapping[val][0])
            self.password_edit.setText(mapping[val][1])

    def _do_login(self):
        try:
            data = self.tahun_combo.currentData() or (2026, "2026/2027")
            self.controller.login(self.username_edit.text(), self.password_edit.text(), tahun=data[0], tahun_ajaran=data[1])
            self.accept()
        except Exception as exc:
            QMessageBox.warning(self, "Gagal Masuk", str(exc))
