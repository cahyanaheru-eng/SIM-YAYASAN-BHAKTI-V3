from pathlib import Path
from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QComboBox,
    QDialog,
    QFileDialog,
    QFormLayout,
    QFrame,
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

from config.settings import PAJAK_DIR, STORAGE_DIR
from controllers.app_controller import AppController
from services.formatting import format_rupiah, format_tanggal_id, parse_angka


class PajakDokumenPersetujuanView(QWidget):
    def __init__(self, controller: AppController, mode: str = "pajak", on_changed=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.mode = mode
        self.on_changed = on_changed
        self.selected_doc_file: Path | None = None

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        titles = {
            "pajak": ("Pengelolaan Pajak BOS", "Catat pemungutan, NTPN setor pajak, serta kelola tarif pajak sesuai aturan berlaku."),
            "dokumen": ("Arsip Dokumen Pendukung", "Arsip permanen per transaksi untuk nota asli pemasok, bukti transfer, dan foto kegiatan."),
            "persetujuan": ("Persetujuan Transaksi (Kepala Madrasah)", "Pemeriksaan dan keputusan transaksi termasuk yang melebihi alokasi anggaran."),
        }
        t_txt, sub_txt = titles.get(mode, ("Modul", ""))
        lbl = QLabel(t_txt)
        lbl.setObjectName("pageTitle")
        sub = QLabel(sub_txt)
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        if mode == "pajak":
            cfg_card = QFrame()
            cfg_card.setObjectName("card")
            cv = QVBoxLayout(cfg_card)
            cv.setContentsMargins(16, 14, 16, 14)
            cv.setSpacing(8)
            ch = QLabel("Konfigurasi Tarif Pajak Berlaku (Dapat Diedit)")
            ch.setObjectName("sectionTitle")
            cv.addWidget(ch)

            add_row = QHBoxLayout()
            self.tax_kode = QLineEdit()
            self.tax_kode.setPlaceholderText("Kode (mis. PPH_4_2)")
            self.tax_nama = QLineEdit()
            self.tax_nama.setPlaceholderText("Nama Jenis Pajak")
            self.tax_tarif = QLineEdit("11")
            self.tax_tarif.setFixedWidth(90)
            btn_add_tax = QPushButton("+ Tambah / Update Tarif")
            btn_add_tax.setObjectName("primaryBtn")
            btn_add_tax.clicked.connect(self._save_tax_config)
            add_row.addWidget(self.tax_kode)
            add_row.addWidget(self.tax_nama, 1)
            add_row.addWidget(QLabel("Tarif %:"))
            add_row.addWidget(self.tax_tarif)
            add_row.addWidget(btn_add_tax)
            cv.addLayout(add_row)

            self.tax_cfg_table = QTableWidget(0, 4)
            self.tax_cfg_table.setHorizontalHeaderLabels(["Kode", "Nama Pajak", "Tarif (%)", "Aksi"])
            self.tax_cfg_table.verticalHeader().setVisible(False)
            self.tax_cfg_table.setMaximumHeight(160)
            cv.addWidget(self.tax_cfg_table)
            layout.addWidget(cfg_card)

        elif mode == "dokumen":
            up_card = QFrame()
            up_card.setObjectName("card")
            uv = QHBoxLayout(up_card)
            uv.setContentsMargins(16, 14, 16, 14)
            self.doc_trx_cb = QComboBox()
            self.doc_jenis_cb = QComboBox()
            self.doc_jenis_cb.addItems(["NOTA_ASLI", "BUKTI_TRANSFER", "DOKUMENTASI_KEGIATAN", "BERITA_ACARA", "LAINNYA"])
            btn_pick = QPushButton("Pilih File...")
            btn_pick.setObjectName("secondaryBtn")
            btn_pick.clicked.connect(self._pick_doc_file)
            self.doc_file_lbl = QLabel("Belum ada file")
            self.doc_file_lbl.setStyleSheet("font-size: 11px; color: #64748B;")
            btn_save_doc = QPushButton("Simpan ke Arsip")
            btn_save_doc.setObjectName("primaryBtn")
            btn_save_doc.clicked.connect(self._save_doc)
            uv.addWidget(QLabel("Transaksi:"))
            uv.addWidget(self.doc_trx_cb, 2)
            uv.addWidget(self.doc_jenis_cb, 1)
            uv.addWidget(btn_pick)
            uv.addWidget(self.doc_file_lbl, 1)
            uv.addWidget(btn_save_doc)
            layout.addWidget(up_card)

        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tc = QVBoxLayout(tbl_card)
        tc.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 6)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setMinimumHeight(340)
        tc.addWidget(self.table)
        layout.addWidget(tbl_card, 1)

        self.refresh()

    def _pick_doc_file(self):
        fp, _ = QFileDialog.getOpenFileName(self, "Pilih Dokumen Pendukung", "", "Semua File (*.*)")
        if fp:
            self.selected_doc_file = Path(fp)
            self.doc_file_lbl.setText(self.selected_doc_file.name)

    def _save_doc(self):
        tid = self.doc_trx_cb.currentData()
        if not tid or not self.selected_doc_file:
            QMessageBox.warning(self, "Validasi", "Pilih transaksi dan file bukti terlebih dahulu.")
            return
        uid = self.controller.current_user.id if self.controller.current_user else None
        self.controller.accounting.attach_document(tid, self.doc_jenis_cb.currentText(), self.selected_doc_file, "", uid)
        self.selected_doc_file = None
        self.doc_file_lbl.setText("Belum ada file")
        self.refresh()
        if self.on_changed:
            self.on_changed()
        QMessageBox.information(self, "Berhasil", "Dokumen pendukung berhasil diarsipkan permanen.")

    def _save_tax_config(self):
        kode = self.tax_kode.text().strip()
        nama = self.tax_nama.text().strip()
        tarif = parse_angka(self.tax_tarif.text())
        if not kode or not nama:
            QMessageBox.warning(self, "Validasi", "Kode dan nama pajak wajib diisi.")
            return
        with self.controller.db.connect() as conn:
            existing = conn.execute("SELECT id FROM konfigurasi_pajak WHERE kode_pajak=?", (kode,)).fetchone()
            if existing:
                conn.execute("UPDATE konfigurasi_pajak SET nama_pajak=?, tarif_persen=?, updated_at=datetime('now','localtime') WHERE id=?", (nama, tarif, existing["id"]))
            else:
                conn.execute("INSERT INTO konfigurasi_pajak (kode_pajak, nama_pajak, tarif_persen, aktif) VALUES (?, ?, ?, 1)", (kode, nama, tarif))
            conn.commit()
        self.tax_kode.clear()
        self.tax_nama.clear()
        self.refresh()

    def refresh(self):
        with self.controller.db.connect() as conn:
            if self.mode == "pajak":
                cfgs = conn.execute("SELECT * FROM konfigurasi_pajak ORDER BY id ASC").fetchall()
                self.tax_cfg_table.setRowCount(len(cfgs))
                for i, c in enumerate(cfgs):
                    self.tax_cfg_table.setItem(i, 0, QTableWidgetItem(c["kode_pajak"]))
                    self.tax_cfg_table.setItem(i, 1, QTableWidgetItem(c["nama_pajak"]))
                    self.tax_cfg_table.setItem(i, 2, QTableWidgetItem(f"{c['tarif_persen']}%"))
                    w = QWidget()
                    h = QHBoxLayout(w)
                    h.setContentsMargins(4, 2, 4, 2)
                    b_ed = QPushButton("Edit")
                    b_ed.setObjectName("tblEditBtn")
                    b_ed.clicked.connect(lambda _=False, row_c=dict(c): self._load_tax_cfg(row_c))
                    h.addStretch()
                    h.addWidget(b_ed)
                    self.tax_cfg_table.setCellWidget(i, 3, w)
                self.tax_cfg_table.resizeColumnsToContents()
                self.tax_cfg_table.setColumnWidth(1, 260)

                rows = conn.execute(
                    """SELECT p.*, t.nomor_transaksi, t.uraian FROM pajak p
                       JOIN transaksi t ON t.id = p.transaksi_id WHERE t.status != 'DIBATALKAN' ORDER BY p.id DESC"""
                ).fetchall()
                self.table.setColumnCount(6)
                self.table.setHorizontalHeaderLabels(["No. Transaksi", "Jenis & Tarif", "DPP", "Nominal Pajak", "Status & NTPN", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(r["nomor_transaksi"]))
                    self.table.setItem(i, 1, QTableWidgetItem(f"{r['jenis_pajak']} ({r['tarif']}%)"))
                    self.table.setItem(i, 2, QTableWidgetItem(format_rupiah(r["dasar_pengenaan"])))
                    self.table.setItem(i, 3, QTableWidgetItem(format_rupiah(r["jumlah_pajak"])))
                    ntpn = f"{r['status_pembayaran']} {('· NTPN: ' + r['nomor_bukti_setor']) if r['nomor_bukti_setor'] else ''}"
                    self.table.setItem(i, 4, QTableWidgetItem(ntpn))

                    act = QWidget()
                    ah = QHBoxLayout(act)
                    ah.setContentsMargins(4, 2, 4, 2)
                    ah.setSpacing(6)
                    b_setor = QPushButton("Setor / Edit")
                    b_setor.setObjectName("tblPdfBtn")
                    b_setor.clicked.connect(lambda _=False, row_d=dict(r): self._edit_pajak(row_d))
                    b_del = QPushButton("Hapus")
                    b_del.setObjectName("tblDelBtn")
                    b_del.clicked.connect(lambda _=False, pid=r["id"]: self._delete_pajak(pid))
                    ah.addStretch()
                    ah.addWidget(b_setor)
                    ah.addWidget(b_del)
                    self.table.setCellWidget(i, 5, act)
                    self.table.setRowHeight(i, 38)

            elif self.mode == "dokumen":
                self.doc_trx_cb.clear()
                for t in conn.execute("SELECT id, nomor_transaksi, uraian FROM transaksi WHERE status!='DIBATALKAN' ORDER BY tanggal DESC").fetchall():
                    self.doc_trx_cb.addItem(f"{t['nomor_transaksi']} · {t['uraian']}", t["id"])

                rows = conn.execute(
                    """SELECT d.*, t.nomor_transaksi, t.uraian FROM dokumen_pendukung d
                       JOIN transaksi t ON t.id = d.transaksi_id ORDER BY d.id DESC"""
                ).fetchall()
                self.table.setColumnCount(5)
                self.table.setHorizontalHeaderLabels(["No. Transaksi", "Jenis Dokumen", "Nama File", "Status Verifikasi", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(f"{r['nomor_transaksi']}\n{r['uraian']}"))
                    self.table.setItem(i, 1, QTableWidgetItem(r["jenis_dokumen"]))
                    self.table.setItem(i, 2, QTableWidgetItem(r["nama_file"]))
                    self.table.setItem(i, 3, QTableWidgetItem(r["status_verifikasi"]))

                    act = QWidget()
                    ah = QHBoxLayout(act)
                    ah.setContentsMargins(4, 2, 4, 2)
                    ah.setSpacing(4)
                    b_open = QPushButton("Buka")
                    b_open.setObjectName("tblEditBtn")
                    b_open.clicked.connect(lambda _=False, loc=r["lokasi_file"]: QDesktopServices.openUrl(QUrl.fromLocalFile(str(STORAGE_DIR / loc))))
                    b_ver = QPushButton("Verifikasi")
                    b_ver.setObjectName("tblPdfBtn")
                    b_ver.clicked.connect(lambda _=False, did=r["id"]: self._verify_doc(did, "TERVERIFIKASI"))
                    b_del = QPushButton("Hapus")
                    b_del.setObjectName("tblDelBtn")
                    b_del.clicked.connect(lambda _=False, did=r["id"], tid=r["transaksi_id"]: self._delete_doc(did, tid))
                    ah.addStretch()
                    ah.addWidget(b_open)
                    ah.addWidget(b_ver)
                    ah.addWidget(b_del)
                    self.table.setCellWidget(i, 4, act)
                    self.table.setRowHeight(i, 42)

            elif self.mode == "persetujuan":
                rows = conn.execute(
                    """SELECT t.*, (SELECT COUNT(*) FROM dokumen_pendukung dp WHERE dp.transaksi_id=t.id) AS jml_dok,
                              (SELECT catatan FROM persetujuan p WHERE p.transaksi_id=t.id ORDER BY p.id DESC LIMIT 1) AS cat
                       FROM transaksi t WHERE t.status != 'DIBATALKAN'
                       ORDER BY CASE t.status_persetujuan WHEN 'MENUNGGU' THEN 0 ELSE 1 END, t.tanggal DESC"""
                ).fetchall()
                self.table.setColumnCount(6)
                self.table.setHorizontalHeaderLabels(["No. Transaksi", "Uraian & Penerima", "Bukti & Peringatan", "Jumlah", "Status", "Keputusan"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(f"{r['nomor_transaksi']}\n{format_tanggal_id(r['tanggal'])}"))
                    self.table.setItem(i, 1, QTableWidgetItem(f"{r['uraian']}\n{r['nama_penerima']}"))
                    warn = f"{r['jml_dok']} file bukti" + (" | MELEBIHI ALOKASI" if r["melebihi_alokasi"] else "")
                    self.table.setItem(i, 2, QTableWidgetItem(warn))
                    self.table.setItem(i, 3, QTableWidgetItem(format_rupiah(r["total_dibayar"])))
                    self.table.setItem(i, 4, QTableWidgetItem(f"{r['status_persetujuan']}\n{r['cat'] or ''}"))

                    act = QWidget()
                    ah = QHBoxLayout(act)
                    ah.setContentsMargins(4, 2, 4, 2)
                    ah.setSpacing(4)
                    b_ok = QPushButton("Setujui")
                    b_ok.setObjectName("tblPdfBtn")
                    b_ok.clicked.connect(lambda _=False, tid=r["id"]: self._decide(tid, "DISETUJUI"))
                    b_rev = QPushButton("Revisi")
                    b_rev.setObjectName("tblWarnBtn")
                    b_rev.clicked.connect(lambda _=False, tid=r["id"]: self._decide(tid, "REVISI"))
                    b_no = QPushButton("Tolak")
                    b_no.setObjectName("tblDelBtn")
                    b_no.clicked.connect(lambda _=False, tid=r["id"]: self._decide(tid, "DITOLAK"))
                    ah.addStretch()
                    ah.addWidget(b_ok)
                    ah.addWidget(b_rev)
                    ah.addWidget(b_no)
                    self.table.setCellWidget(i, 5, act)
                    self.table.setRowHeight(i, 44)

        self.table.resizeColumnsToContents()
        self.table.setColumnWidth(self.table.columnCount() - 1, 240)

    def _load_tax_cfg(self, c: dict):
        self.tax_kode.setText(c["kode_pajak"])
        self.tax_nama.setText(c["nama_pajak"])
        self.tax_tarif.setText(str(c["tarif_persen"]))

    def _edit_pajak(self, r: dict):
        dlg = QDialog(self)
        dlg.setWindowTitle(f"Catat / Edit Setoran Pajak ({r['nomor_transaksi']})")
        dlg.resize(420, 220)
        v = QVBoxLayout(dlg)
        form = QFormLayout()
        ntpn_ed = QLineEdit(r.get("nomor_bukti_setor") or "")
        tgl_ed = QLineEdit(r.get("tanggal_setor") or "2026-03-15")
        st_cb = QComboBox()
        st_cb.addItems(["BELUM_SETOR", "SUDAH_SETOR"])
        st_cb.setCurrentText(r.get("status_pembayaran") or "SUDAH_SETOR")
        trf_ed = QLineEdit(str(r.get("tarif") or 0))
        form.addRow("Tarif (%):", trf_ed)
        form.addRow("Nomor NTPN / Bukti:", ntpn_ed)
        form.addRow("Tanggal Setor:", tgl_ed)
        form.addRow("Status Pembayaran:", st_cb)
        v.addLayout(form)
        btns = QHBoxLayout()
        b_ok = QPushButton("Simpan")
        b_ok.setObjectName("primaryBtn")
        b_ok.clicked.connect(dlg.accept)
        btns.addStretch()
        btns.addWidget(b_ok)
        v.addLayout(btns)

        if dlg.exec() == QDialog.Accepted:
            tarif = parse_angka(trf_ed.text())
            jml = round(float(r["dasar_pengenaan"]) * tarif / 100.0)
            with self.controller.db.connect() as conn:
                conn.execute(
                    "UPDATE pajak SET tarif=?, jumlah_pajak=?, nomor_bukti_setor=?, tanggal_setor=?, status_pembayaran=? WHERE id=?",
                    (tarif, jml, ntpn_ed.text().strip(), tgl_ed.text().strip(), st_cb.currentText(), r["id"]),
                )
                conn.commit()
            self.refresh()
            if self.on_changed:
                self.on_changed()

    def _delete_pajak(self, pid: int):
        if QMessageBox.question(self, "Hapus Pajak", "Hapus catatan pajak ini?") != QMessageBox.Yes:
            return
        with self.controller.db.connect() as conn:
            conn.execute("DELETE FROM pajak WHERE id = ?", (pid,))
            conn.commit()
        self.refresh()
        if self.on_changed:
            self.on_changed()

    def _verify_doc(self, did: int, status: str):
        with self.controller.db.connect() as conn:
            conn.execute("UPDATE dokumen_pendukung SET status_verifikasi = ? WHERE id = ?", (status, did))
            conn.commit()
        self.refresh()

    def _delete_doc(self, did: int, tid: int):
        if QMessageBox.question(self, "Hapus Dokumen", "Hapus arsip dokumen ini?") != QMessageBox.Yes:
            return
        with self.controller.db.connect() as conn:
            conn.execute("DELETE FROM dokumen_pendukung WHERE id = ?", (did,))
            rem = conn.execute("SELECT COUNT(*) FROM dokumen_pendukung WHERE transaksi_id = ?", (tid,)).fetchone()[0]
            if rem == 0:
                conn.execute("UPDATE transaksi SET status_bukti = 'BELUM_LENGKAP' WHERE id = ?", (tid,))
            conn.commit()
        self.refresh()
        if self.on_changed:
            self.on_changed()

    def _decide(self, tid: int, status: str):
        uid = self.controller.current_user.id if self.controller.current_user else None
        mapped = "MENUNGGU" if status == "REVISI" else status
        with self.controller.db.connect() as conn:
            conn.execute("INSERT INTO persetujuan (transaksi_id, peninjau_id, status_persetujuan, catatan) VALUES (?, ?, ?, '')", (tid, uid, status))
            conn.execute("UPDATE transaksi SET status_persetujuan = ? WHERE id = ?", (mapped, tid))
            conn.commit()
        self.refresh()
        if self.on_changed:
            self.on_changed()
