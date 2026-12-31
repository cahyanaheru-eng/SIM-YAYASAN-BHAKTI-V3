from pathlib import Path
from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QComboBox,
    QFileDialog,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from config.settings import BACKUP_DIR, DB_PATH
from controllers.app_controller import AppController
from database.database import hash_password
from services.formatting import format_tanggal_id, parse_angka


class BackupView(QWidget):
    def __init__(self, controller: AppController, on_restored=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.on_restored = on_restored
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        lbl = QLabel("Backup & Restore Database + Lampiran Lokal")
        lbl.setObjectName("pageTitle")
        sub = QLabel("Mencadangkan database spj_miftahul_ulum_2026.db beserta seluruh folder dokumen, foto nota, kwitansi, dan PDF.")
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        action_card = QFrame()
        action_card.setObjectName("card")
        av = QVBoxLayout(action_card)
        av.setContentsMargins(16, 14, 16, 14)
        av.setSpacing(8)
        info_lbl = QLabel(f"Database Aktif: {DB_PATH}\nFolder Backup: {BACKUP_DIR}")
        info_lbl.setStyleSheet("font-size: 11px; color: #475569;")
        av.addWidget(info_lbl)

        bar = QHBoxLayout()
        btn_bkp = QPushButton("Backup Lengkap Sekarang (.ZIP)")
        btn_bkp.setObjectName("primaryBtn")
        btn_bkp.clicked.connect(self._create_backup)

        btn_rst = QPushButton("Restore dari File Backup (.zip / .db)...")
        btn_rst.setObjectName("secondaryBtn")
        btn_rst.clicked.connect(self._restore_backup)

        btn_open_dir = QPushButton("Buka Folder Backup")
        btn_open_dir.setObjectName("secondaryBtn")
        btn_open_dir.clicked.connect(lambda: QDesktopServices.openUrl(QUrl.fromLocalFile(str(BACKUP_DIR))))

        bar.addWidget(btn_bkp)
        bar.addWidget(btn_rst)
        bar.addWidget(btn_open_dir)
        bar.addStretch()
        av.addLayout(bar)
        layout.addWidget(action_card)

        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tv = QVBoxLayout(tbl_card)
        tv.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 5)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setHorizontalHeaderLabels(["Tanggal", "Nama File", "Jenis", "Lokasi", "Aksi"])
        self.table.setMinimumHeight(340)
        tv.addWidget(self.table)
        layout.addWidget(tbl_card, 1)
        self.refresh()

    def refresh(self):
        with self.controller.db.connect() as conn:
            rows = conn.execute("SELECT * FROM backup_log ORDER BY id DESC").fetchall()
        self.table.setRowCount(len(rows))
        for i, r in enumerate(rows):
            self.table.setItem(i, 0, QTableWidgetItem(format_tanggal_id(r["tanggal_backup"])))
            self.table.setItem(i, 1, QTableWidgetItem(r["nama_file"]))
            self.table.setItem(i, 2, QTableWidgetItem(r["jenis_backup"]))
            self.table.setItem(i, 3, QTableWidgetItem(r["lokasi_file"]))

            act = QWidget()
            ah = QHBoxLayout(act)
            ah.setContentsMargins(4, 2, 4, 2)
            ah.setSpacing(6)
            b_del = QPushButton("Hapus")
            b_del.setObjectName("tblDelBtn")
            b_del.clicked.connect(lambda _=False, bid=r["id"], loc=r["lokasi_file"]: self._delete_backup(bid, loc))
            ah.addStretch()
            ah.addWidget(b_del)
            self.table.setCellWidget(i, 4, act)
            self.table.setRowHeight(i, 36)
        self.table.resizeColumnsToContents()
        self.table.setColumnWidth(3, 280)
        self.table.setColumnWidth(4, 100)

    def _delete_backup(self, bid: int, lokasi: str):
        if QMessageBox.question(self, "Hapus Backup", "Hapus file dan catatan backup ini?") != QMessageBox.Yes:
            return
        p = Path(lokasi)
        if p.exists():
            try:
                p.unlink()
            except OSError:
                pass
        with self.controller.db.connect() as conn:
            conn.execute("DELETE FROM backup_log WHERE id = ?", (bid,))
            conn.commit()
        self.refresh()

    def _create_backup(self):
        uid = self.controller.current_user.id if self.controller.current_user else None
        out = self.controller.backup.create_backup("MANUAL", actor_id=uid)
        self.refresh()
        QMessageBox.information(self, "Backup Berhasil", f"File backup tersimpan:\n{out}")

    def _restore_backup(self):
        fp, _ = QFileDialog.getOpenFileName(self, "Pilih Backup", "", "Backup (*.zip *.db)")
        if fp:
            uid = self.controller.current_user.id if self.controller.current_user else None
            self.controller.backup.restore_backup(Path(fp), actor_id=uid)
            self.refresh()
            if self.on_restored:
                self.on_restored()
            QMessageBox.information(self, "Restore Berhasil", "Database dan lampiran berhasil dipulihkan.")


class PengaturanView(QWidget):
    def __init__(self, controller: AppController, on_changed=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.on_changed = on_changed
        self.edit_user_id = None

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        lbl = QLabel("Pengaturan Sistem, Pengguna (RBAC) & Penomoran Otomatis")
        lbl.setObjectName("pageTitle")
        sub = QLabel(f"Lokasi Penyimpanan Permanen Database: {DB_PATH}")
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        # Users Card
        u_card = QFrame()
        u_card.setObjectName("card")
        uv = QVBoxLayout(u_card)
        uv.setContentsMargins(16, 14, 16, 14)
        uv.setSpacing(10)
        uh = QHBoxLayout()
        self.u_title = QLabel("Manajemen Pengguna & Hak Akses (RBAC)")
        self.u_title.setObjectName("sectionTitle")
        self.b_cancel_user = QPushButton("Batal Edit")
        self.b_cancel_user.setObjectName("secondaryBtn")
        self.b_cancel_user.setVisible(False)
        self.b_cancel_user.clicked.connect(self._reset_user_form)
        uh.addWidget(self.u_title)
        uh.addStretch()
        uh.addWidget(self.b_cancel_user)
        uv.addLayout(uh)

        ug = QGridLayout()
        ug.setSpacing(8)
        self.u_nama = QLineEdit()
        self.u_nama.setPlaceholderText("Nama Lengkap")
        self.u_user = QLineEdit()
        self.u_user.setPlaceholderText("Username")
        self.u_pass = QLineEdit()
        self.u_pass.setEchoMode(QLineEdit.Password)
        self.u_pass.setPlaceholderText("Kata Sandi")
        self.u_role = QComboBox()
        self.u_role.addItems(["ADMIN", "BENDAHARA", "KEPALA_MADRASAH", "SEKRETARIS"])
        self.u_status = QComboBox()
        self.u_status.addItems(["AKTIF", "NONAKTIF"])
        self.b_save_user = QPushButton("Tambah Pengguna")
        self.b_save_user.setObjectName("primaryBtn")
        self.b_save_user.clicked.connect(self._save_user)

        ug.addWidget(self.u_nama, 0, 0)
        ug.addWidget(self.u_user, 0, 1)
        ug.addWidget(self.u_pass, 0, 2)
        ug.addWidget(self.u_role, 0, 3)
        ug.addWidget(self.u_status, 0, 4)
        ug.addWidget(self.b_save_user, 0, 5)
        uv.addLayout(ug)

        self.u_table = QTableWidget(0, 5)
        self.u_table.setHorizontalHeaderLabels(["Nama", "Username", "Peran", "Status", "Aksi"])
        self.u_table.verticalHeader().setVisible(False)
        self.u_table.setMinimumHeight(160)
        uv.addWidget(self.u_table)
        layout.addWidget(u_card)

        # Penomoran Card
        n_card = QFrame()
        n_card.setObjectName("card")
        nv = QVBoxLayout(n_card)
        nv.setContentsMargins(16, 14, 16, 14)
        nh = QLabel("Pengaturan Penomoran Dokumen Otomatis")
        nh.setObjectName("sectionTitle")
        nv.addWidget(nh)
        self.n_table = QTableWidget(0, 5)
        self.n_table.setHorizontalHeaderLabels(["Jenis Dokumen", "Prefix", "Format Nomor", "Urut Terakhir", "Aksi"])
        self.n_table.verticalHeader().setVisible(False)
        self.n_table.setMinimumHeight(180)
        nv.addWidget(self.n_table)
        layout.addWidget(n_card)

        # Audit Log Card
        a_card = QFrame()
        a_card.setObjectName("card")
        av = QVBoxLayout(a_card)
        av.setContentsMargins(16, 14, 16, 14)
        ah = QLabel("Riwayat Perubahan / Audit Log Sistem")
        ah.setObjectName("sectionTitle")
        av.addWidget(ah)
        self.a_table = QTableWidget(0, 4)
        self.a_table.setHorizontalHeaderLabels(["Waktu", "Pengguna", "Aktivitas", "Keterangan"])
        self.a_table.verticalHeader().setVisible(False)
        self.a_table.setMinimumHeight(180)
        av.addWidget(self.a_table)
        layout.addWidget(a_card)

        self.refresh()

    def _reset_user_form(self):
        self.edit_user_id = None
        self.u_title.setText("Manajemen Pengguna & Hak Akses (RBAC)")
        self.b_save_user.setText("Tambah Pengguna")
        self.b_cancel_user.setVisible(False)
        self.u_nama.clear()
        self.u_user.clear()
        self.u_user.setEnabled(True)
        self.u_pass.clear()
        self.u_pass.setPlaceholderText("Kata Sandi")

    def refresh(self):
        with self.controller.db.connect() as conn:
            users = conn.execute("SELECT id, nama, username, role, status FROM pengguna ORDER BY id ASC").fetchall()
            self.u_table.setRowCount(len(users))
            for i, u in enumerate(users):
                self.u_table.setItem(i, 0, QTableWidgetItem(u["nama"]))
                self.u_table.setItem(i, 1, QTableWidgetItem(u["username"]))
                self.u_table.setItem(i, 2, QTableWidgetItem(u["role"]))
                self.u_table.setItem(i, 3, QTableWidgetItem(u["status"]))
                w = QWidget()
                h = QHBoxLayout(w)
                h.setContentsMargins(4, 2, 4, 2)
                h.setSpacing(6)
                b_ed = QPushButton("Edit")
                b_ed.setObjectName("tblEditBtn")
                b_ed.clicked.connect(lambda _=False, ud=dict(u): self._start_edit_user(ud))
                b_del = QPushButton("Hapus")
                b_del.setObjectName("tblDelBtn")
                b_del.clicked.connect(lambda _=False, uid=u["id"], un=u["username"]: self._delete_user(uid, un))
                h.addStretch()
                h.addWidget(b_ed)
                h.addWidget(b_del)
                self.u_table.setCellWidget(i, 4, w)
                self.u_table.setRowHeight(i, 36)
            self.u_table.resizeColumnsToContents()
            self.u_table.setColumnWidth(4, 150)

            nums = conn.execute("SELECT * FROM pengaturan_nomor ORDER BY id ASC").fetchall()
            self.n_table.setRowCount(len(nums))
            for i, n in enumerate(nums):
                self.n_table.setItem(i, 0, QTableWidgetItem(n["jenis_dokumen"]))
                self.n_table.setItem(i, 1, QTableWidgetItem(n["prefix"]))
                self.n_table.setItem(i, 2, QTableWidgetItem(n["format_nomor"]))
                self.n_table.setItem(i, 3, QTableWidgetItem(str(n["nomor_terakhir"])))
                w = QWidget()
                h = QHBoxLayout(w)
                h.setContentsMargins(4, 2, 4, 2)
                h.setSpacing(6)
                b_save = QPushButton("Simpan Baris")
                b_save.setObjectName("tblEditBtn")
                b_save.clicked.connect(lambda _=False, row_idx=i, nid=n["id"]: self._save_nomor_row(row_idx, nid))
                b_rst = QPushButton("Reset 0")
                b_rst.setObjectName("tblWarnBtn")
                b_rst.clicked.connect(lambda _=False, nid=n["id"]: self._reset_nomor(nid))
                h.addStretch()
                h.addWidget(b_save)
                h.addWidget(b_rst)
                self.n_table.setCellWidget(i, 4, w)
                self.n_table.setRowHeight(i, 36)
            self.n_table.resizeColumnsToContents()
            self.n_table.setColumnWidth(4, 180)

            audits = conn.execute(
                """SELECT a.waktu, COALESCE(u.nama, 'Sistem') AS nama_u, a.aktivitas, a.keterangan
                   FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id ORDER BY a.id DESC LIMIT 100"""
            ).fetchall()
            self.a_table.setRowCount(len(audits))
            for i, a in enumerate(audits):
                self.a_table.setItem(i, 0, QTableWidgetItem(str(a["waktu"])))
                self.a_table.setItem(i, 1, QTableWidgetItem(a["nama_u"]))
                self.a_table.setItem(i, 2, QTableWidgetItem(a["aktivitas"]))
                self.a_table.setItem(i, 3, QTableWidgetItem(a["keterangan"] or ""))
            self.a_table.resizeColumnsToContents()
            self.a_table.setColumnWidth(3, 320)

    def _start_edit_user(self, u: dict):
        self.edit_user_id = u["id"]
        self.u_title.setText(f"Edit Pengguna: {u['username']}")
        self.b_save_user.setText("Simpan Perubahan")
        self.b_cancel_user.setVisible(True)
        self.u_nama.setText(u["nama"])
        self.u_user.setText(u["username"])
        self.u_user.setEnabled(False)
        self.u_pass.clear()
        self.u_pass.setPlaceholderText("Sandi baru (opsional)")
        self.u_role.setCurrentText(u["role"])
        self.u_status.setCurrentText(u["status"])

    def _save_user(self):
        nama = self.u_nama.text().strip()
        uname = self.u_user.text().strip()
        pwd = self.u_pass.text()
        role = self.u_role.currentText()
        status = self.u_status.currentText()
        if not nama or not uname:
            QMessageBox.warning(self, "Validasi", "Nama dan username wajib diisi.")
            return
        try:
            with self.controller.db.connect() as conn:
                if self.edit_user_id:
                    conn.execute("UPDATE pengguna SET nama=?, role=?, status=? WHERE id=?", (nama, role, status, self.edit_user_id))
                    if len(pwd.strip()) >= 4:
                        conn.execute("UPDATE pengguna SET password_hash=? WHERE id=?", (hash_password(pwd), self.edit_user_id))
                else:
                    if len(pwd.strip()) < 4:
                        raise ValueError("Kata sandi minimal 4 karakter.")
                    conn.execute(
                        "INSERT INTO pengguna (nama, username, password_hash, role, status) VALUES (?, ?, ?, ?, ?)",
                        (nama, uname, hash_password(pwd), role, status),
                    )
                conn.commit()
            self._reset_user_form()
            self.refresh()
        except Exception as exc:
            QMessageBox.warning(self, "Kesalahan", str(exc))

    def _delete_user(self, uid: int, uname: str):
        if self.controller.current_user and self.controller.current_user.id == uid:
            QMessageBox.warning(self, "Ditolak", "Tidak dapat menghapus akun yang sedang login.")
            return
        if QMessageBox.question(self, "Hapus Pengguna", f"Hapus akun pengguna {uname}?") != QMessageBox.Yes:
            return
        with self.controller.db.connect() as conn:
            conn.execute("UPDATE transaksi SET created_by=NULL WHERE created_by=?", (uid,))
            conn.execute("UPDATE pencairan_dana SET created_by=NULL WHERE created_by=?", (uid,))
            conn.execute("UPDATE persetujuan SET peninjau_id=NULL WHERE peninjau_id=?", (uid,))
            conn.execute("UPDATE audit_log SET pengguna_id=NULL WHERE pengguna_id=?", (uid,))
            conn.execute("DELETE FROM pengguna WHERE id=?", (uid,))
            conn.commit()
        if self.edit_user_id == uid:
            self._reset_user_form()
        self.refresh()

    def _save_nomor_row(self, row_idx: int, nid: int):
        prefix = self.n_table.item(row_idx, 1).text().strip()
        fmt = self.n_table.item(row_idx, 2).text().strip()
        urut = int(parse_angka(self.n_table.item(row_idx, 3).text()))
        with self.controller.db.connect() as conn:
            conn.execute("UPDATE pengaturan_nomor SET prefix=?, format_nomor=?, nomor_terakhir=? WHERE id=?", (prefix, fmt, urut, nid))
            conn.commit()
        self.refresh()
        QMessageBox.information(self, "Berhasil", "Format penomoran diperbarui.")

    def _reset_nomor(self, nid: int):
        with self.controller.db.connect() as conn:
            conn.execute("UPDATE pengaturan_nomor SET nomor_terakhir=0 WHERE id=?", (nid,))
            conn.commit()
        self.refresh()


# Backward compatible alias if referenced externally
BackupSettingsView = BackupView
