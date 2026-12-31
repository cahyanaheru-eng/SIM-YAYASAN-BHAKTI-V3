from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QComboBox,
    QDialog,
    QFormLayout,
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

from controllers.app_controller import AppController
from services.formatting import format_rupiah, format_tanggal_id, parse_angka
from services.terbilang import terbilang_rupiah


class KwitansiNotaView(QWidget):
    def __init__(self, controller: AppController, mode: str = "kwitansi", on_changed=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.mode = mode
        self.on_changed = on_changed
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        title = "Generator Kwitansi BOS" if mode == "kwitansi" else "Salinan Nota Pembelian Internal"
        sub_txt = (
            "Terhubung langsung ke transaksi dengan terbilang otomatis, dukungan kertas A4 & F4, format resmi tanpa kop lembaga."
            if mode == "kwitansi"
            else "Dokumen salinan rincian transaksi internal (bukan pengganti nota asli pemasok). Mendukung A4, F4, Thermal 58/80 mm."
        )
        lbl = QLabel(title)
        lbl.setObjectName("pageTitle")
        sub = QLabel(sub_txt)
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        # Generator Form Card
        form_card = QFrame()
        form_card.setObjectName("card")
        fc = QGridLayout(form_card)
        fc.setContentsMargins(16, 14, 16, 14)
        fc.setSpacing(10)

        self.trx_cb = QComboBox()
        self.paper_cb = QComboBox()
        if mode == "kwitansi":
            self.paper_cb.addItems(["A4", "F4"])
        else:
            self.paper_cb.addItems(["A4", "F4", "THERMAL_58", "THERMAL_80"])

        btn_gen = QPushButton("Terbitkan Kwitansi" if mode == "kwitansi" else "Buat Salinan Nota")
        btn_gen.setObjectName("primaryBtn")
        btn_gen.clicked.connect(self._create_doc)

        fc.addWidget(QLabel("Pilih Transaksi:"), 0, 0)
        fc.addWidget(self.trx_cb, 1, 0, 1, 2)
        fc.addWidget(QLabel("Ukuran Kertas:"), 0, 2)
        fc.addWidget(self.paper_cb, 1, 2)
        fc.addWidget(btn_gen, 1, 3)
        layout.addWidget(form_card)

        # Table Card
        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tc = QVBoxLayout(tbl_card)
        tc.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 6)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setHorizontalHeaderLabels(["Nomor", "Tanggal", "Keterangan / Toko", "Kertas", "Jumlah", "Aksi"])
        self.table.setMinimumHeight(340)
        tc.addWidget(self.table)
        layout.addWidget(tbl_card, 1)

        self.refresh()

    def refresh(self):
        with self.controller.db.connect() as conn:
            self.trx_cb.clear()
            if self.mode == "kwitansi":
                pending = conn.execute(
                    """SELECT id, nomor_transaksi, tanggal, uraian, total_dibayar FROM transaksi
                       WHERE status != 'DIBATALKAN' AND id NOT IN (SELECT transaksi_id FROM kwitansi)
                       ORDER BY tanggal DESC"""
                ).fetchall()
                rows = conn.execute("SELECT * FROM kwitansi ORDER BY tanggal DESC, id DESC").fetchall()
            else:
                pending = conn.execute(
                    """SELECT id, nomor_transaksi, tanggal, nama_penerima AS uraian, total_dibayar FROM transaksi
                       WHERE jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN'
                         AND id NOT IN (SELECT transaksi_id FROM nota)
                       ORDER BY tanggal DESC"""
                ).fetchall()
                rows = conn.execute("SELECT * FROM nota ORDER BY tanggal DESC, id DESC").fetchall()

            for t in pending:
                self.trx_cb.addItem(f"{t['nomor_transaksi']} · {t['uraian']} ({format_rupiah(t['total_dibayar'])})", t["id"])

        self.table.setRowCount(len(rows))
        for i, r in enumerate(rows):
            no = r["nomor_kwitansi"] if self.mode == "kwitansi" else r["nomor_nota"]
            ket = r["untuk_pembayaran"] if self.mode == "kwitansi" else r["nama_toko"]
            jml = r["jumlah_angka"] if self.mode == "kwitansi" else r["total"]
            self.table.setItem(i, 0, QTableWidgetItem(no))
            self.table.setItem(i, 1, QTableWidgetItem(format_tanggal_id(r["tanggal"])))
            self.table.setItem(i, 2, QTableWidgetItem(ket))
            self.table.setItem(i, 3, QTableWidgetItem(r["ukuran_kertas"]))
            self.table.setItem(i, 4, QTableWidgetItem(format_rupiah(jml)))

            act = QWidget()
            ah = QHBoxLayout(act)
            ah.setContentsMargins(4, 2, 4, 2)
            ah.setSpacing(6)
            b_edit = QPushButton("Edit")
            b_edit.setObjectName("tblEditBtn")
            b_edit.clicked.connect(lambda _=False, row_d=dict(r): self._edit_doc(row_d))
            b_pdf = QPushButton("PDF / Cetak")
            b_pdf.setObjectName("tblPdfBtn")
            b_pdf.clicked.connect(lambda _=False, did=r["id"]: self._open_pdf(did))
            b_del = QPushButton("Hapus")
            b_del.setObjectName("tblDelBtn")
            b_del.clicked.connect(lambda _=False, did=r["id"], dno=no: self._delete_doc(did, dno))
            ah.addStretch()
            ah.addWidget(b_edit)
            ah.addWidget(b_pdf)
            ah.addWidget(b_del)
            self.table.setCellWidget(i, 5, act)
            self.table.setRowHeight(i, 38)

        self.table.resizeColumnsToContents()
        self.table.setColumnWidth(2, max(240, self.table.columnWidth(2)))
        self.table.setColumnWidth(5, 240)

    def _create_doc(self):
        trx_id = self.trx_cb.currentData()
        if not trx_id:
            QMessageBox.information(self, "Info", "Semua transaksi aktif sudah memiliki dokumen ini.")
            return
        paper = self.paper_cb.currentText()
        uid = self.controller.current_user.id if self.controller.current_user else None
        try:
            with self.controller.db.connect() as conn:
                trx = conn.execute("SELECT * FROM transaksi WHERE id = ?", (trx_id,)).fetchone()
                profil = conn.execute("SELECT nama_madrasah, nama_bendahara FROM profil_madrasah LIMIT 1").fetchone()
                if self.mode == "kwitansi":
                    kwt_no = self.controller.db.generate_next_number(conn, "KWITANSI")
                    amt = float(trx["total_dibayar"] or trx["jumlah"])
                    diterima_dari = f"Bendahara {profil['nama_madrasah'] if profil else 'Madrasah'}" if trx["jenis_transaksi"] == "PENGELUARAN" else trx["nama_penerima"]
                    conn.execute(
                        """INSERT INTO kwitansi (transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (trx_id, kwt_no, trx["tanggal"], diterima_dari, amt, terbilang_rupiah(amt), trx["uraian"], trx["nama_penerima"], paper),
                    )
                else:
                    nota_no = self.controller.db.generate_next_number(conn, "NOTA")
                    pembeli = profil["nama_bendahara"] if profil and profil["nama_bendahara"] else "Bendahara Madrasah"
                    conn.execute(
                        """INSERT INTO nota (transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
                           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'SALINAN_INTERNAL_APLIKASI')""",
                        (trx_id, nota_no, trx["tanggal"], trx["nama_penerima"], trx["alamat_penerima"] or "", pembeli, trx["jumlah"], trx["pajak"], trx["total_dibayar"], paper),
                    )
                self.controller.db.log_audit(conn, uid, f"BUAT_{self.mode.upper()}", self.mode, trx_id, f"Terbitkan {self.mode}")
                conn.commit()
            self.refresh()
            if self.on_changed:
                self.on_changed()
        except Exception as exc:
            QMessageBox.warning(self, "Kesalahan", str(exc))

    def _edit_doc(self, r: dict):
        dlg = QDialog(self)
        dlg.setWindowTitle(f"Edit {'Kwitansi' if self.mode == 'kwitansi' else 'Salinan Nota'}")
        dlg.resize(460, 320)
        v = QVBoxLayout(dlg)
        form = QFormLayout()

        if self.mode == "kwitansi":
            no_ed = QLineEdit(r["nomor_kwitansi"])
            tgl_ed = QLineEdit(r["tanggal"])
            dar_ed = QLineEdit(r["diterima_dari"])
            utk_ed = QLineEdit(r["untuk_pembayaran"])
            pen_ed = QLineEdit(r["nama_penerima"])
            jml_ed = QLineEdit(str(int(float(r["jumlah_angka"]))))
            krt_cb = QComboBox()
            krt_cb.addItems(["A4", "F4"])
            krt_cb.setCurrentText(r["ukuran_kertas"])
            form.addRow("No. Kwitansi:", no_ed)
            form.addRow("Tanggal:", tgl_ed)
            form.addRow("Diterima Dari:", dar_ed)
            form.addRow("Untuk Pembayaran:", utk_ed)
            form.addRow("Nama Penerima:", pen_ed)
            form.addRow("Nominal (Rp):", jml_ed)
            form.addRow("Ukuran Kertas:", krt_cb)
        else:
            no_ed = QLineEdit(r["nomor_nota"])
            tgl_ed = QLineEdit(r["tanggal"])
            toko_ed = QLineEdit(r["nama_toko"])
            almt_ed = QLineEdit(r.get("alamat_toko") or "")
            pemb_ed = QLineEdit(r.get("nama_pembeli") or "")
            krt_cb = QComboBox()
            krt_cb.addItems(["A4", "F4", "THERMAL_58", "THERMAL_80"])
            krt_cb.setCurrentText(r["ukuran_kertas"])
            form.addRow("No. Nota:", no_ed)
            form.addRow("Tanggal:", tgl_ed)
            form.addRow("Nama Toko:", toko_ed)
            form.addRow("Alamat Toko:", almt_ed)
            form.addRow("Nama Pembeli:", pemb_ed)
            form.addRow("Ukuran Kertas:", krt_cb)

        v.addLayout(form)
        btns = QHBoxLayout()
        b_cancel = QPushButton("Batal")
        b_cancel.clicked.connect(dlg.reject)
        b_ok = QPushButton("Simpan Perubahan")
        b_ok.setObjectName("primaryBtn")
        b_ok.clicked.connect(dlg.accept)
        btns.addStretch()
        btns.addWidget(b_cancel)
        btns.addWidget(b_ok)
        v.addLayout(btns)

        if dlg.exec() == QDialog.Accepted:
            try:
                with self.controller.db.connect() as conn:
                    if self.mode == "kwitansi":
                        amt = parse_angka(jml_ed.text())
                        conn.execute(
                            """UPDATE kwitansi SET nomor_kwitansi=?, tanggal=?, diterima_dari=?, jumlah_angka=?, jumlah_terbilang=?,
                               untuk_pembayaran=?, nama_penerima=?, ukuran_kertas=? WHERE id=?""",
                            (no_ed.text().strip(), tgl_ed.text().strip(), dar_ed.text().strip(), amt, terbilang_rupiah(amt), utk_ed.text().strip(), pen_ed.text().strip(), krt_cb.currentText(), r["id"]),
                        )
                    else:
                        conn.execute(
                            """UPDATE nota SET nomor_nota=?, tanggal=?, nama_toko=?, alamat_toko=?, nama_pembeli=?, ukuran_kertas=? WHERE id=?""",
                            (no_ed.text().strip(), tgl_ed.text().strip(), toko_ed.text().strip(), almt_ed.text().strip(), pemb_ed.text().strip(), krt_cb.currentText(), r["id"]),
                        )
                    conn.commit()
                self.refresh()
                if self.on_changed:
                    self.on_changed()
            except Exception as exc:
                QMessageBox.warning(self, "Kesalahan", str(exc))

    def _delete_doc(self, doc_id: int, nomor: str):
        if QMessageBox.question(self, "Hapus Dokumen", f"Hapus dokumen {nomor}?") != QMessageBox.Yes:
            return
        with self.controller.db.connect() as conn:
            tbl = "kwitansi" if self.mode == "kwitansi" else "nota"
            conn.execute(f"DELETE FROM {tbl} WHERE id = ?", (doc_id,))
            conn.commit()
        self.refresh()
        if self.on_changed:
            self.on_changed()

    def _open_pdf(self, doc_id: int):
        pdf_path = (
            self.controller.pdf.generate_kwitansi_pdf(doc_id)
            if self.mode == "kwitansi"
            else self.controller.pdf.generate_nota_pdf(doc_id)
        )
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(pdf_path)))
