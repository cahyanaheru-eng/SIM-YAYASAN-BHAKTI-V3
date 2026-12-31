from PySide6.QtWidgets import (
    QComboBox,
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


class AnggaranView(QWidget):
    def __init__(self, controller: AppController, mode: str = "pagu", on_changed=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.mode = mode
        self.on_changed = on_changed
        self.edit_id = None

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(16)

        titles = {
            "pagu": ("Pagu Anggaran BOS 2026", "Tetapkan pagu anggaran resmi sesuai SK/RKAM Tahun Anggaran 2026."),
            "pencairan": ("Pencairan Dana BOS", "Setiap pencairan otomatis memperbarui saldo Buku Kas Umum dan Buku Pembantu Bank."),
            "kategori": ("Kategori Belanja (Juknis BOS 2026)", "Komponen belanja sesuai petunjuk teknis penggunaan dana BOS Madrasah Diniyah 2026."),
            "alokasi": ("Alokasi Anggaran Kegiatan (RKAM 2026)", "Transaksi pengeluaran divalidasi terhadap sisa alokasi anggaran ini."),
        }
        t_txt, sub_txt = titles.get(mode, ("Anggaran", ""))
        lbl = QLabel(t_txt)
        lbl.setObjectName("pageTitle")
        sub = QLabel(sub_txt)
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        # Form Card
        form_card = QFrame()
        form_card.setObjectName("card")
        fc_v = QVBoxLayout(form_card)
        fc_v.setContentsMargins(16, 14, 16, 14)
        fc_v.setSpacing(10)

        hdr_row = QHBoxLayout()
        self.mode_lbl = QLabel("Tambah Data Baru")
        self.mode_lbl.setObjectName("sectionTitle")
        self.btn_cancel_edit = QPushButton("Batal Edit")
        self.btn_cancel_edit.setObjectName("secondaryBtn")
        self.btn_cancel_edit.setVisible(False)
        self.btn_cancel_edit.clicked.connect(self._reset_form)
        hdr_row.addWidget(self.mode_lbl)
        hdr_row.addStretch()
        hdr_row.addWidget(self.btn_cancel_edit)
        fc_v.addLayout(hdr_row)

        grid = QGridLayout()
        grid.setSpacing(10)
        self.inputs = {}

        if mode == "pagu":
            self.inputs["tahun"] = QLineEdit("2026")
            self.inputs["sumber_dana"] = QLineEdit("BOS Madrasah Diniyah")
            self.inputs["pagu"] = QLineEdit()
            self.inputs["pagu"].setPlaceholderText("Contoh: 50000000")
            self.inputs["tanggal_penetapan"] = QLineEdit("2026-01-05")
            self.inputs["nomor_sk"] = QLineEdit()
            self.inputs["keterangan"] = QLineEdit()
            fields = [
                ("tahun", "Tahun", 0, 0),
                ("sumber_dana", "Sumber Dana", 0, 1),
                ("pagu", "Nilai Pagu (Rp)", 0, 2),
                ("tanggal_penetapan", "Tgl Penetapan (YYYY-MM-DD)", 0, 3),
                ("nomor_sk", "Nomor SK / RKAM", 1, 0),
                ("keterangan", "Keterangan", 1, 1),
            ]
        elif mode == "pencairan":
            self.inputs["tahap"] = QComboBox()
            self.inputs["tahap"].addItems(["Tahap 1", "Tahap 2", "Tahap 3", "Tambahan / Perubahan"])
            self.inputs["nomor_sp2d"] = QLineEdit()
            self.inputs["nomor_sp2d"].setPlaceholderText("Kosong = Otomatis")
            self.inputs["tanggal_pencairan"] = QLineEdit("2026-02-01")
            self.inputs["jumlah"] = QLineEdit()
            self.inputs["jumlah"].setPlaceholderText("Contoh: 25000000")
            self.inputs["bank_tujuan"] = QLineEdit()
            self.inputs["rekening_tujuan"] = QLineEdit()
            fields = [
                ("tahap", "Tahap Pencairan", 0, 0),
                ("nomor_sp2d", "Nomor SP2D / Bukti", 0, 1),
                ("tanggal_pencairan", "Tanggal (YYYY-MM-DD)", 0, 2),
                ("jumlah", "Nominal Diterima (Rp)", 0, 3),
                ("bank_tujuan", "Bank Tujuan", 1, 0),
                ("rekening_tujuan", "Nomor Rekening", 1, 1),
            ]
        elif mode == "kategori":
            self.inputs["kode_kategori"] = QLineEdit()
            self.inputs["kode_kategori"].setPlaceholderText("5.1.11")
            self.inputs["nama_kategori"] = QLineEdit()
            self.inputs["komponen_juknis"] = QLineEdit("Juknis BOS 2026")
            self.inputs["deskripsi"] = QLineEdit()
            fields = [
                ("kode_kategori", "Kode Kategori", 0, 0),
                ("nama_kategori", "Nama Kategori Belanja", 0, 1),
                ("komponen_juknis", "Referensi Juknis", 0, 2),
                ("deskripsi", "Deskripsi", 0, 3),
            ]
        else:
            self.inputs["kategori_id"] = QComboBox()
            self.inputs["kode_anggaran"] = QLineEdit()
            self.inputs["kode_anggaran"].setPlaceholderText("RKAM-01")
            self.inputs["nama_kegiatan"] = QLineEdit()
            self.inputs["jumlah_anggaran"] = QLineEdit()
            self.inputs["jumlah_anggaran"].setPlaceholderText("Contoh: 5000000")
            self.inputs["uraian"] = QLineEdit()
            fields = [
                ("kategori_id", "Kategori Belanja", 0, 0),
                ("kode_anggaran", "Kode Anggaran", 0, 1),
                ("nama_kegiatan", "Nama Kegiatan", 0, 2),
                ("jumlah_anggaran", "Jumlah Anggaran (Rp)", 0, 3),
                ("uraian", "Uraian Rencana", 1, 0),
            ]

        for key, label, r, c in fields:
            cell = QVBoxLayout()
            cell.setSpacing(3)
            fl = QLabel(label)
            fl.setStyleSheet("font-size: 11px; font-weight: 600; color: #475569;")
            cell.addWidget(fl)
            cell.addWidget(self.inputs[key])
            grid.addLayout(cell, r, c)

        fc_v.addLayout(grid)

        save_row = QHBoxLayout()
        save_row.addStretch()
        self.btn_save = QPushButton("Simpan Data")
        self.btn_save.setObjectName("primaryBtn")
        self.btn_save.clicked.connect(self._save)
        save_row.addWidget(self.btn_save)
        fc_v.addLayout(save_row)
        layout.addWidget(form_card)

        # Table Card
        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tc_v = QVBoxLayout(tbl_card)
        tc_v.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 6)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.horizontalHeader().setStretchLastSection(False)
        self.table.setMinimumHeight(340)
        tc_v.addWidget(self.table)
        layout.addWidget(tbl_card, 1)

        self.refresh()

    def _reset_form(self):
        self.edit_id = None
        self.mode_lbl.setText("Tambah Data Baru")
        self.btn_save.setText("Simpan Data")
        self.btn_cancel_edit.setVisible(False)
        if self.mode == "pagu":
            self.inputs["tahun"].setText("2026")
            self.inputs["sumber_dana"].setText("BOS Madrasah Diniyah")
            self.inputs["pagu"].clear()
            self.inputs["tanggal_penetapan"].setText("2026-01-05")
            self.inputs["nomor_sk"].clear()
            self.inputs["keterangan"].clear()
        elif self.mode == "pencairan":
            self.inputs["nomor_sp2d"].clear()
            self.inputs["jumlah"].clear()
            self.inputs["tanggal_pencairan"].setText("2026-02-01")
        elif self.mode == "kategori":
            self.inputs["kode_kategori"].clear()
            self.inputs["nama_kategori"].clear()
            self.inputs["komponen_juknis"].setText("Juknis BOS 2026")
            self.inputs["deskripsi"].clear()
        elif self.mode == "alokasi":
            self.inputs["kode_anggaran"].clear()
            self.inputs["nama_kegiatan"].clear()
            self.inputs["jumlah_anggaran"].clear()
            self.inputs["uraian"].clear()

    def _make_action_cell(self, row_data, on_edit, on_delete) -> QWidget:
        w = QWidget()
        h = QHBoxLayout(w)
        h.setContentsMargins(4, 2, 4, 2)
        h.setSpacing(6)
        b_edit = QPushButton("Edit")
        b_edit.setObjectName("tblEditBtn")
        b_edit.clicked.connect(lambda: on_edit(row_data))
        b_del = QPushButton("Hapus")
        b_del.setObjectName("tblDelBtn")
        b_del.clicked.connect(lambda: on_delete(row_data))
        h.addStretch()
        h.addWidget(b_edit)
        h.addWidget(b_del)
        return w

    def refresh(self):
        with self.controller.db.connect() as conn:
            if self.mode == "pencairan" and not self.edit_id:
                prof = conn.execute("SELECT nama_bank, nomor_rekening FROM profil_madrasah LIMIT 1").fetchone()
                if prof:
                    if not self.inputs["bank_tujuan"].text():
                        self.inputs["bank_tujuan"].setText(prof["nama_bank"] or "")
                    if not self.inputs["rekening_tujuan"].text():
                        self.inputs["rekening_tujuan"].setText(prof["nomor_rekening"] or "")

            if self.mode == "alokasi" and isinstance(self.inputs.get("kategori_id"), QComboBox):
                cb: QComboBox = self.inputs["kategori_id"]
                curr = cb.currentData()
                cb.clear()
                for k in conn.execute("SELECT id, kode_kategori, nama_kategori FROM kategori_belanja WHERE aktif=1 ORDER BY kode_kategori").fetchall():
                    cb.addItem(f"{k['kode_kategori']} - {k['nama_kategori']}", k["id"])
                if curr is not None:
                    idx = cb.findData(curr)
                    if idx >= 0:
                        cb.setCurrentIndex(idx)

            if self.mode == "pagu":
                rows = conn.execute("SELECT * FROM pagu_anggaran ORDER BY tahun DESC, id DESC").fetchall()
                self.table.setColumnCount(6)
                self.table.setHorizontalHeaderLabels(["Tahun", "Sumber Dana", "Nomor SK", "Tgl Penetapan", "Nominal Pagu", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(str(r["tahun"])))
                    self.table.setItem(i, 1, QTableWidgetItem(r["sumber_dana"]))
                    self.table.setItem(i, 2, QTableWidgetItem(r["nomor_sk"] or "-"))
                    self.table.setItem(i, 3, QTableWidgetItem(format_tanggal_id(r["tanggal_penetapan"])))
                    self.table.setItem(i, 4, QTableWidgetItem(format_rupiah(r["pagu"])))
                    self.table.setCellWidget(i, 5, self._make_action_cell(dict(r), self._start_edit, self._delete_row))
            elif self.mode == "pencairan":
                rows = conn.execute("SELECT * FROM pencairan_dana ORDER BY tanggal_pencairan DESC, id DESC").fetchall()
                self.table.setColumnCount(6)
                self.table.setHorizontalHeaderLabels(["Tanggal", "Tahap", "Nomor SP2D", "Bank / Rekening", "Nominal", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(format_tanggal_id(r["tanggal_pencairan"])))
                    self.table.setItem(i, 1, QTableWidgetItem(r["tahap"]))
                    self.table.setItem(i, 2, QTableWidgetItem(r["nomor_sp2d"]))
                    rek = f"{r['bank_tujuan'] or '-'} ({r['rekening_tujuan'] or '-'})"
                    self.table.setItem(i, 3, QTableWidgetItem(rek))
                    self.table.setItem(i, 4, QTableWidgetItem(format_rupiah(r["jumlah"])))
                    self.table.setCellWidget(i, 5, self._make_action_cell(dict(r), self._start_edit, self._delete_row))
            elif self.mode == "kategori":
                rows = conn.execute("SELECT * FROM kategori_belanja ORDER BY kode_kategori ASC").fetchall()
                self.table.setColumnCount(5)
                self.table.setHorizontalHeaderLabels(["Kode", "Nama Kategori", "Komponen Juknis", "Status", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    self.table.setItem(i, 0, QTableWidgetItem(r["kode_kategori"]))
                    self.table.setItem(i, 1, QTableWidgetItem(r["nama_kategori"]))
                    self.table.setItem(i, 2, QTableWidgetItem(r["komponen_juknis"] or ""))
                    self.table.setItem(i, 3, QTableWidgetItem("Aktif" if r["aktif"] else "Nonaktif"))
                    self.table.setCellWidget(i, 4, self._make_action_cell(dict(r), self._start_edit, self._delete_row))
            elif self.mode == "alokasi":
                rows = conn.execute(
                    """SELECT a.*, k.kode_kategori, k.nama_kategori,
                              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi='PENGELUARAN' AND t.status!='DIBATALKAN'),0) AS realisasi
                       FROM alokasi_anggaran a
                       LEFT JOIN kategori_belanja k ON k.id = a.kategori_id
                       ORDER BY a.kode_anggaran ASC"""
                ).fetchall()
                self.table.setColumnCount(6)
                self.table.setHorizontalHeaderLabels(["Kode", "Nama Kegiatan", "Anggaran", "Realisasi", "Sisa Alokasi", "Aksi"])
                self.table.setRowCount(len(rows))
                for i, r in enumerate(rows):
                    sisa = float(r["jumlah_anggaran"]) - float(r["realisasi"])
                    self.table.setItem(i, 0, QTableWidgetItem(r["kode_anggaran"]))
                    self.table.setItem(i, 1, QTableWidgetItem(r["nama_kegiatan"]))
                    self.table.setItem(i, 2, QTableWidgetItem(format_rupiah(r["jumlah_anggaran"])))
                    self.table.setItem(i, 3, QTableWidgetItem(format_rupiah(r["realisasi"])))
                    self.table.setItem(i, 4, QTableWidgetItem(format_rupiah(sisa)))
                    self.table.setCellWidget(i, 5, self._make_action_cell(dict(r), self._start_edit, self._delete_row))

        self.table.resizeColumnsToContents()
        if self.table.columnCount() > 1:
            self.table.setColumnWidth(1, max(220, self.table.columnWidth(1)))
        self.table.setColumnWidth(self.table.columnCount() - 1, 140)

    def _start_edit(self, r: dict):
        self.edit_id = r["id"]
        self.mode_lbl.setText(f"Mode Edit Data (ID #{self.edit_id})")
        self.btn_save.setText("Simpan Perubahan")
        self.btn_cancel_edit.setVisible(True)
        if self.mode == "pagu":
            self.inputs["tahun"].setText(str(r.get("tahun", 2026)))
            self.inputs["sumber_dana"].setText(r.get("sumber_dana", ""))
            self.inputs["pagu"].setText(str(int(float(r.get("pagu", 0)))))
            self.inputs["tanggal_penetapan"].setText(r.get("tanggal_penetapan", "2026-01-05"))
            self.inputs["nomor_sk"].setText(r.get("nomor_sk") or "")
            self.inputs["keterangan"].setText(r.get("keterangan") or "")
        elif self.mode == "pencairan":
            idx = self.inputs["tahap"].findText(r.get("tahap", "Tahap 1"))
            if idx >= 0:
                self.inputs["tahap"].setCurrentIndex(idx)
            self.inputs["nomor_sp2d"].setText(r.get("nomor_sp2d", ""))
            self.inputs["tanggal_pencairan"].setText(r.get("tanggal_pencairan", "2026-02-01"))
            self.inputs["jumlah"].setText(str(int(float(r.get("jumlah", 0)))))
            self.inputs["bank_tujuan"].setText(r.get("bank_tujuan") or "")
            self.inputs["rekening_tujuan"].setText(r.get("rekening_tujuan") or "")
        elif self.mode == "kategori":
            self.inputs["kode_kategori"].setText(r.get("kode_kategori", ""))
            self.inputs["nama_kategori"].setText(r.get("nama_kategori", ""))
            self.inputs["komponen_juknis"].setText(r.get("komponen_juknis") or "")
            self.inputs["deskripsi"].setText(r.get("deskripsi") or "")
        elif self.mode == "alokasi":
            idx = self.inputs["kategori_id"].findData(r.get("kategori_id"))
            if idx >= 0:
                self.inputs["kategori_id"].setCurrentIndex(idx)
            self.inputs["kode_anggaran"].setText(r.get("kode_anggaran", ""))
            self.inputs["nama_kegiatan"].setText(r.get("nama_kegiatan", ""))
            self.inputs["jumlah_anggaran"].setText(str(int(float(r.get("jumlah_anggaran", 0)))))
            self.inputs["uraian"].setText(r.get("uraian") or "")

    def _delete_row(self, r: dict):
        if QMessageBox.question(self, "Konfirmasi Hapus", "Yakin ingin menghapus data terpilih?") != QMessageBox.Yes:
            return
        try:
            with self.controller.db.connect() as conn:
                uid = self.controller.current_user.id if self.controller.current_user else None
                if self.mode == "pagu":
                    conn.execute("DELETE FROM pagu_anggaran WHERE id = ?", (r["id"],))
                    self.controller.db.log_audit(conn, uid, "HAPUS_PAGU", "pagu_anggaran", r["id"], f"Hapus pagu ID {r['id']}")
                elif self.mode == "pencairan":
                    conn.execute("DELETE FROM pencairan_dana WHERE id = ?", (r["id"],))
                    self.controller.accounting.rebuild_buku_kas(conn)
                    self.controller.db.log_audit(conn, uid, "HAPUS_PENCAIRAN", "pencairan_dana", r["id"], f"Hapus pencairan {r['nomor_sp2d']}")
                elif self.mode == "kategori":
                    used_a = conn.execute("SELECT COUNT(*) FROM alokasi_anggaran WHERE kategori_id=?", (r["id"],)).fetchone()[0]
                    used_t = conn.execute("SELECT COUNT(*) FROM transaksi WHERE kategori_id=?", (r["id"],)).fetchone()[0]
                    if used_a > 0 or used_t > 0:
                        QMessageBox.warning(self, "Tidak Dapat Dihapus", "Kategori sedang dipakai oleh Alokasi atau Transaksi.")
                        return
                    conn.execute("DELETE FROM kategori_belanja WHERE id = ?", (r["id"],))
                    self.controller.db.log_audit(conn, uid, "HAPUS_KATEGORI", "kategori_belanja", r["id"], f"Hapus kategori {r['kode_kategori']}")
                elif self.mode == "alokasi":
                    conn.execute("UPDATE transaksi SET alokasi_id = NULL WHERE alokasi_id = ?", (r["id"],))
                    conn.execute("DELETE FROM alokasi_anggaran WHERE id = ?", (r["id"],))
                    self.controller.db.log_audit(conn, uid, "HAPUS_ALOKASI", "alokasi_anggaran", r["id"], f"Hapus alokasi {r['kode_anggaran']}")
                conn.commit()
            if self.edit_id == r["id"]:
                self._reset_form()
            self.refresh()
            if self.on_changed:
                self.on_changed()
        except Exception as exc:
            QMessageBox.warning(self, "Kesalahan", str(exc))

    def _save(self):
        try:
            with self.controller.db.connect() as conn:
                uid = self.controller.current_user.id if self.controller.current_user else None
                if self.mode == "pagu":
                    pagu_val = parse_angka(self.inputs["pagu"].text())
                    tahun_val = int(parse_angka(self.inputs["tahun"].text()) or 2026)
                    if pagu_val <= 0:
                        raise ValueError("Nilai pagu harus lebih besar dari 0.")
                    if self.edit_id:
                        conn.execute(
                            "UPDATE pagu_anggaran SET tahun=?, sumber_dana=?, pagu=?, tanggal_penetapan=?, nomor_sk=?, keterangan=? WHERE id=?",
                            (tahun_val, self.inputs["sumber_dana"].text().strip(), pagu_val, self.inputs["tanggal_penetapan"].text().strip(), self.inputs["nomor_sk"].text().strip(), self.inputs["keterangan"].text().strip(), self.edit_id),
                        )
                    else:
                        conn.execute(
                            "INSERT INTO pagu_anggaran (tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan) VALUES (?, ?, ?, ?, ?, ?)",
                            (tahun_val, self.inputs["sumber_dana"].text().strip(), pagu_val, self.inputs["tanggal_penetapan"].text().strip(), self.inputs["nomor_sk"].text().strip(), self.inputs["keterangan"].text().strip()),
                        )
                elif self.mode == "pencairan":
                    jml_val = parse_angka(self.inputs["jumlah"].text())
                    if jml_val <= 0:
                        raise ValueError("Nominal pencairan harus lebih besar dari 0.")
                    sp2d = self.inputs["nomor_sp2d"].text().strip() or self.controller.db.generate_next_number(conn, "PENCAIRAN")
                    if self.edit_id:
                        conn.execute(
                            "UPDATE pencairan_dana SET tahap=?, nomor_sp2d=?, tanggal_pencairan=?, jumlah=?, bank_tujuan=?, rekening_tujuan=? WHERE id=?",
                            (self.inputs["tahap"].currentText(), sp2d, self.inputs["tanggal_pencairan"].text().strip(), jml_val, self.inputs["bank_tujuan"].text().strip(), self.inputs["rekening_tujuan"].text().strip(), self.edit_id),
                        )
                    else:
                        conn.execute(
                            "INSERT INTO pencairan_dana (tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, status, created_by) VALUES (2026, ?, ?, ?, ?, ?, ?, 'DITERIMA', ?)",
                            (self.inputs["tahap"].currentText(), sp2d, self.inputs["tanggal_pencairan"].text().strip(), jml_val, self.inputs["bank_tujuan"].text().strip(), self.inputs["rekening_tujuan"].text().strip(), uid),
                        )
                    self.controller.accounting.rebuild_buku_kas(conn)
                elif self.mode == "kategori":
                    kode = self.inputs["kode_kategori"].text().strip()
                    nama = self.inputs["nama_kategori"].text().strip()
                    if not kode or not nama:
                        raise ValueError("Kode dan nama kategori wajib diisi.")
                    if self.edit_id:
                        conn.execute(
                            "UPDATE kategori_belanja SET kode_kategori=?, nama_kategori=?, komponen_juknis=?, deskripsi=? WHERE id=?",
                            (kode, nama, self.inputs["komponen_juknis"].text().strip(), self.inputs["deskripsi"].text().strip(), self.edit_id),
                        )
                    else:
                        conn.execute(
                            "INSERT INTO kategori_belanja (kode_kategori, nama_kategori, komponen_juknis, deskripsi, aktif) VALUES (?, ?, ?, ?, 1)",
                            (kode, nama, self.inputs["komponen_juknis"].text().strip(), self.inputs["deskripsi"].text().strip()),
                        )
                elif self.mode == "alokasi":
                    kode = self.inputs["kode_anggaran"].text().strip()
                    keg = self.inputs["nama_kegiatan"].text().strip()
                    jml = parse_angka(self.inputs["jumlah_anggaran"].text())
                    if not kode or not keg:
                        raise ValueError("Kode anggaran dan nama kegiatan wajib diisi.")
                    if self.edit_id:
                        conn.execute(
                            "UPDATE alokasi_anggaran SET kategori_id=?, kode_anggaran=?, nama_kegiatan=?, uraian=?, jumlah_anggaran=? WHERE id=?",
                            (self.inputs["kategori_id"].currentData(), kode, keg, self.inputs["uraian"].text().strip(), jml, self.edit_id),
                        )
                    else:
                        conn.execute(
                            "INSERT INTO alokasi_anggaran (tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran) VALUES (2026, ?, ?, ?, ?, ?)",
                            (self.inputs["kategori_id"].currentData(), kode, keg, self.inputs["uraian"].text().strip(), jml),
                        )
                conn.commit()
            self._reset_form()
            self.refresh()
            if self.on_changed:
                self.on_changed()
            QMessageBox.information(self, "Berhasil", "Data berhasil disimpan permanen.")
        except Exception as exc:
            QMessageBox.warning(self, "Kesalahan", str(exc))
