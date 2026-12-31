import shutil
from pathlib import Path
from PySide6.QtWidgets import (
    QFileDialog,
    QFormLayout,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from config.settings import LOGO_DIR
from controllers.app_controller import AppController


class ProfilView(QWidget):
    def __init__(self, controller: AppController, on_saved=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.on_saved = on_saved
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(16)

        title = QLabel("Profil & Identitas Madrasah")
        title.setObjectName("pageTitle")
        sub = QLabel("Atur identitas lembaga, rekening bank resmi, pejabat penandatangan, serta logo dan stempel madrasah.")
        sub.setObjectName("pageSubtitle")
        layout.addWidget(title)
        layout.addWidget(sub)

        cols = QHBoxLayout()
        cols.setSpacing(16)

        # Left card: Identitas & Rekening
        card_left = QFrame()
        card_left.setObjectName("card")
        vl = QVBoxLayout(card_left)
        vl.setContentsMargins(18, 16, 18, 16)
        hl = QLabel("Identitas Lembaga & Rekening Bank")
        hl.setObjectName("sectionTitle")
        vl.addWidget(hl)
        form_left = QFormLayout()
        form_left.setSpacing(10)

        # Right card: Pejabat & Aset
        card_right = QFrame()
        card_right.setObjectName("card")
        vr = QVBoxLayout(card_right)
        vr.setContentsMargins(18, 16, 18, 16)
        hr = QLabel("Pejabat Penandatangan & Aset Cetak")
        hr.setObjectName("sectionTitle")
        vr.addWidget(hr)
        form_right = QFormLayout()
        form_right.setSpacing(10)

        self.fields = {}
        left_specs = [
            ("nama_madrasah", "Nama Madrasah"),
            ("nomor_identitas", "Nomor Identitas / NSM"),
            ("alamat", "Alamat Lengkap"),
            ("desa", "Desa / Kelurahan"),
            ("kecamatan", "Kecamatan"),
            ("kabupaten", "Kabupaten / Kota"),
            ("provinsi", "Provinsi"),
            ("telepon", "Telepon (Kop Surat)"),
            ("tahun_berdiri", "Tahun Berdiri"),
            ("nama_bank", "Nama Bank"),
            ("nomor_rekening", "Nomor Rekening"),
        ]
        right_specs = [
            ("nama_kepala", "Kepala Madrasah"),
            ("nama_bendahara", "Bendahara BOS"),
            ("nama_sekretaris", "Sekretaris"),
            ("nama_komite", "Komite Madrasah"),
            ("nomor_surat_pengantar", "No. Surat Pengantar"),
            ("nomor_surat_laporan", "No. Surat Laporan LPJ"),
            ("tanggal_laporan", "Tanggal LPJ (YYYY-MM-DD)"),
            ("periode_laporan", "Periode Laporan"),
            ("dinas_tujuan", "Dinas Tujuan"),
            ("alamat_dinas", "Alamat Dinas"),
            ("logo_path", "File Logo"),
            ("stempel_path", "File Stempel"),
        ]
        for key, lbl in left_specs:
            inp = QLineEdit()
            self.fields[key] = inp
            form_left.addRow(lbl + ":", inp)
        for key, lbl in right_specs:
            inp = QLineEdit()
            self.fields[key] = inp
            form_right.addRow(lbl + ":", inp)

        vl.addLayout(form_left)
        vl.addStretch()

        vr.addLayout(form_right)
        asset_btns = QHBoxLayout()
        btn_logo = QPushButton("Pilih Logo...")
        btn_logo.setObjectName("secondaryBtn")
        btn_logo.clicked.connect(lambda: self._pick_asset("logo_path"))
        btn_stempel = QPushButton("Pilih Stempel...")
        btn_stempel.setObjectName("secondaryBtn")
        btn_stempel.clicked.connect(lambda: self._pick_asset("stempel_path"))
        asset_btns.addWidget(btn_logo)
        asset_btns.addWidget(btn_stempel)
        asset_btns.addStretch()
        vr.addLayout(asset_btns)
        vr.addStretch()

        cols.addWidget(card_left, 1)
        cols.addWidget(card_right, 1)
        layout.addLayout(cols)

        save_row = QHBoxLayout()
        save_row.addStretch()
        btn_save = QPushButton("Simpan Profil Madrasah")
        btn_save.setObjectName("primaryBtn")
        btn_save.clicked.connect(self._save)
        save_row.addWidget(btn_save)
        layout.addLayout(save_row)
        layout.addStretch()

        self.refresh()

    def _pick_asset(self, field_key: str):
        file_path, _ = QFileDialog.getOpenFileName(self, "Pilih Gambar", "", "Images (*.png *.jpg *.jpeg)")
        if file_path:
            src = Path(file_path)
            LOGO_DIR.mkdir(parents=True, exist_ok=True)
            dest = LOGO_DIR / src.name
            if src.resolve() != dest.resolve():
                shutil.copy2(src, dest)
            self.fields[field_key].setText(f"logo/{dest.name}")

    def refresh(self):
        with self.controller.db.connect() as conn:
            row = conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone()
        if row:
            for k, inp in self.fields.items():
                inp.setText(str(row[k] or ""))

    def _save(self):
        ordered_keys = [
            "nama_madrasah", "nomor_identitas", "alamat", "desa", "kecamatan", "kabupaten", "provinsi",
            "nama_kepala", "nama_bendahara", "nama_sekretaris", "nama_komite", "nama_bank", "nomor_rekening",
            "logo_path", "stempel_path", "telepon", "tahun_berdiri", "nomor_surat_pengantar",
            "nomor_surat_laporan", "tanggal_laporan", "periode_laporan", "dinas_tujuan", "alamat_dinas",
        ]
        vals = [self.fields[k].text().strip() for k in ordered_keys]
        if not vals[0]:
            vals[0] = "Madrasah Diniyah Miftahul Ulum"
        with self.controller.db.connect() as conn:
            existing = conn.execute("SELECT id FROM profil_madrasah LIMIT 1").fetchone()
            if existing:
                conn.execute(
                    """UPDATE profil_madrasah SET
                        nama_madrasah=?, nomor_identitas=?, alamat=?, desa=?, kecamatan=?, kabupaten=?, provinsi=?,
                        nama_kepala=?, nama_bendahara=?, nama_sekretaris=?, nama_komite=?, nama_bank=?, nomor_rekening=?,
                        logo_path=?, stempel_path=?, telepon=?, tahun_berdiri=?, nomor_surat_pengantar=?,
                        nomor_surat_laporan=?, tanggal_laporan=?, periode_laporan=?, dinas_tujuan=?, alamat_dinas=?,
                        updated_at=datetime('now','localtime')
                       WHERE id=?""",
                    tuple(vals + [existing["id"]]),
                )
            else:
                conn.execute(
                    """INSERT INTO profil_madrasah (
                        nama_madrasah, nomor_identitas, alamat, desa, kecamatan, kabupaten, provinsi,
                        nama_kepala, nama_bendahara, nama_sekretaris, nama_komite, nama_bank, nomor_rekening,
                        logo_path, stempel_path, telepon, tahun_berdiri, nomor_surat_pengantar,
                        nomor_surat_laporan, tanggal_laporan, periode_laporan, dinas_tujuan, alamat_dinas
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    tuple(vals),
                )
            uid = self.controller.current_user.id if self.controller.current_user else None
            self.controller.db.log_audit(conn, uid, "UBAH_PROFIL", "profil_madrasah", 1, "Memperbarui profil madrasah")
            conn.commit()
        QMessageBox.information(self, "Berhasil", "Profil madrasah berhasil disimpan permanen.")
        if self.on_saved:
            self.on_saved()
