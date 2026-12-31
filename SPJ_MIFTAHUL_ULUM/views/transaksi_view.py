from pathlib import Path
from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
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
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from controllers.app_controller import AppController
from models.entities import DetailItem, TransaksiInput
from services.accounting_service import AllocationOverrunError
from services.formatting import format_rupiah, format_tanggal_id, parse_angka
from services.terbilang import terbilang_rupiah


class TransaksiView(QWidget):
    def __init__(self, controller: AppController, jenis: str = "PENGELUARAN", on_changed=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.jenis = jenis
        self.on_changed = on_changed
        self.attached_file: Path | None = None
        self.edit_id: int | None = None

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        # Header Bar
        hdr = QHBoxLayout()
        t_col = QVBoxLayout()
        t_col.setSpacing(2)
        title_txt = "Transaksi Penerimaan Dana" if jenis == "PENERIMAAN" else "Transaksi Pengeluaran / Belanja BOS"
        lbl = QLabel(title_txt)
        lbl.setObjectName("pageTitle")
        sub = QLabel("Input transaksi satu kali untuk memperbarui BKU, Buku Pembantu, Kwitansi, Nota, Pajak, dan Arsip Bukti.")
        sub.setObjectName("pageSubtitle")
        t_col.addWidget(lbl)
        t_col.addWidget(sub)
        hdr.addLayout(t_col)
        hdr.addStretch()

        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText("Cari nomor / uraian / toko...")
        self.search_input.setFixedWidth(220)
        self.search_input.textChanged.connect(self._render_table)
        hdr.addWidget(self.search_input)

        self.btn_toggle_form = QPushButton("+ Tambah Transaksi")
        self.btn_toggle_form.setObjectName("primaryBtn")
        self.btn_toggle_form.clicked.connect(self._toggle_form)
        hdr.addWidget(self.btn_toggle_form)
        layout.addLayout(hdr)

        # Form Card
        self.form_card = QFrame()
        self.form_card.setObjectName("card")
        fc = QVBoxLayout(self.form_card)
        fc.setContentsMargins(18, 16, 18, 16)
        fc.setSpacing(12)

        fh = QHBoxLayout()
        self.form_title = QLabel(f"Formulir Transaksi {jenis.title()}")
        self.form_title.setObjectName("sectionTitle")
        self.btn_cancel_form = QPushButton("Batalkan / Tutup")
        self.btn_cancel_form.setObjectName("secondaryBtn")
        self.btn_cancel_form.clicked.connect(self._close_form)
        fh.addWidget(self.form_title)
        fh.addStretch()
        fh.addWidget(self.btn_cancel_form)
        fc.addLayout(fh)

        grid = QGridLayout()
        grid.setSpacing(10)
        self.nomor_trx = QLineEdit()
        self.nomor_trx.setPlaceholderText("Otomatis jika dikosongkan")
        self.tanggal = QLineEdit("2026-03-01")
        self.kategori = QComboBox()
        self.metode = QComboBox()
        self.metode.addItems(["TUNAI", "TRANSFER"])
        self.alokasi = QComboBox()
        self.nama_kegiatan = QLineEdit()
        self.uraian = QLineEdit()
        self.penerima = QLineEdit()
        self.alamat_penerima = QLineEdit()

        grid_specs = [
            ("Nomor Transaksi (Opsional)", self.nomor_trx, 0, 0),
            ("Tanggal (YYYY-MM-DD)", self.tanggal, 0, 1),
            ("Kategori Belanja", self.kategori, 0, 2),
            ("Metode Pembayaran", self.metode, 0, 3),
        ]
        if jenis == "PENGELUARAN":
            grid_specs.append(("Alokasi Kegiatan (RKAM)", self.alokasi, 1, 0))
            grid_specs.append(("Nama Kegiatan", self.nama_kegiatan, 1, 1))
            grid_specs.append(("Uraian Transaksi", self.uraian, 1, 2))
            grid_specs.append(("Nama Toko / Penerima", self.penerima, 1, 3))
            grid_specs.append(("Alamat Toko / Penerima", self.alamat_penerima, 2, 0))
        else:
            grid_specs.append(("Nama Kegiatan", self.nama_kegiatan, 1, 0))
            grid_specs.append(("Uraian Transaksi", self.uraian, 1, 1))
            grid_specs.append(("Sumber / Penyetor", self.penerima, 1, 2))
            grid_specs.append(("Alamat", self.alamat_penerima, 1, 3))

        for lbl_txt, widget, r, c in grid_specs:
            cell = QVBoxLayout()
            cell.setSpacing(3)
            fl = QLabel(lbl_txt)
            fl.setStyleSheet("font-size: 11px; font-weight: 600; color: #475569;")
            cell.addWidget(fl)
            cell.addWidget(widget)
            grid.addLayout(cell, r, c)
        fc.addLayout(grid)

        # Multi-item table
        items_hdr = QHBoxLayout()
        ih_lbl = QLabel("Rincian Barang / Jasa")
        ih_lbl.setStyleSheet("font-size: 12px; font-weight: bold; color: #1E293B;")
        btn_add_item = QPushButton("+ Tambah Baris Barang")
        btn_add_item.setObjectName("tblPdfBtn")
        btn_add_item.clicked.connect(lambda: self._add_item_row())
        items_hdr.addWidget(ih_lbl)
        items_hdr.addStretch()
        items_hdr.addWidget(btn_add_item)
        fc.addLayout(items_hdr)

        self.items_table = QTableWidget(0, 7)
        self.items_table.setHorizontalHeaderLabels(["Nama Barang / Jasa", "Vol", "Satuan", "Harga Satuan (Rp)", "Diskon (Rp)", "Subtotal", "Aksi"])
        self.items_table.verticalHeader().setVisible(False)
        self.items_table.setMinimumHeight(140)
        self.items_table.itemChanged.connect(self._recalc_totals)
        fc.addWidget(self.items_table)

        # Tax + Proof + Summary box
        bottom_split = QHBoxLayout()
        bottom_split.setSpacing(16)

        left_opts = QVBoxLayout()
        left_opts.setSpacing(8)
        tax_row = QHBoxLayout()
        self.pajak = QComboBox()
        self.pajak.currentIndexChanged.connect(self._recalc_totals)
        tax_row.addWidget(QLabel("Jenis Pajak:"))
        tax_row.addWidget(self.pajak, 1)
        left_opts.addLayout(tax_row)

        proof_row = QHBoxLayout()
        btn_upload = QPushButton("Unggah Bukti Asli...")
        btn_upload.setObjectName("secondaryBtn")
        btn_upload.clicked.connect(self._pick_proof)
        self.proof_lbl = QLabel("Belum ada file terpilih")
        self.proof_lbl.setStyleSheet("font-size: 11px; color: #64748B;")
        proof_row.addWidget(btn_upload)
        proof_row.addWidget(self.proof_lbl, 1)
        left_opts.addLayout(proof_row)

        chk_row = QHBoxLayout()
        self.chk_kwitansi = QCheckBox("Terbitkan Kwitansi Otomatis")
        self.chk_kwitansi.setChecked(True)
        self.chk_nota = QCheckBox("Buat Salinan Nota Internal")
        self.chk_nota.setChecked(jenis == "PENGELUARAN")
        chk_row.addWidget(self.chk_kwitansi)
        if jenis == "PENGELUARAN":
            chk_row.addWidget(self.chk_nota)
        chk_row.addStretch()
        left_opts.addLayout(chk_row)
        bottom_split.addLayout(left_opts, 3)

        summary_box = QFrame()
        summary_box.setObjectName("summaryBox")
        sb_v = QVBoxLayout(summary_box)
        sb_v.setContentsMargins(14, 12, 14, 12)
        sb_v.setSpacing(4)
        self.lbl_subtotal = QLabel("Subtotal: Rp0")
        self.lbl_pajak = QLabel("Pajak: Rp0")
        self.lbl_total = QLabel("Total Pembayaran: Rp0")
        self.lbl_total.setStyleSheet("font-size: 14px; font-weight: bold; color: #14532D;")
        self.lbl_terbilang = QLabel("Terbilang: Nol Rupiah")
        self.lbl_terbilang.setStyleSheet("font-size: 11px; font-style: italic; color: #475569;")
        self.lbl_terbilang.setWordWrap(True)
        sb_v.addWidget(self.lbl_subtotal)
        sb_v.addWidget(self.lbl_pajak)
        sb_v.addWidget(self.lbl_total)
        sb_v.addWidget(self.lbl_terbilang)
        bottom_split.addWidget(summary_box, 2)
        fc.addLayout(bottom_split)

        btn_save_row = QHBoxLayout()
        btn_save_row.addStretch()
        self.btn_save = QPushButton("Simpan Transaksi")
        self.btn_save.setObjectName("primaryBtn")
        self.btn_save.clicked.connect(lambda: self._save(False))
        btn_save_row.addWidget(self.btn_save)
        fc.addLayout(btn_save_row)

        layout.addWidget(self.form_card)

        # Transactions Table Card
        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tc_v = QVBoxLayout(tbl_card)
        tc_v.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 7)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setHorizontalHeaderLabels(["Tanggal", "No. Transaksi", "Uraian & Penerima", "Kategori / Metode", "Kelengkapan", "Total", "Aksi"])
        self.table.setMinimumHeight(320)
        tc_v.addWidget(self.table)
        layout.addWidget(tbl_card, 1)

        self._all_rows = []
        self._add_item_row()
        self.refresh()

    def _toggle_form(self):
        if self.form_card.isVisible():
            self._close_form()
        else:
            self._reset_form()
            self.form_card.setVisible(True)
            self.btn_toggle_form.setText("Tutup Formulir")

    def _close_form(self):
        self._reset_form()
        self.form_card.setVisible(False)
        self.btn_toggle_form.setText("+ Tambah Transaksi")

    def _reset_form(self):
        self.edit_id = None
        self.attached_file = None
        self.form_title.setText(f"Formulir Transaksi {self.jenis.title()}")
        self.btn_save.setText("Simpan Transaksi")
        self.nomor_trx.setEnabled(True)
        self.nomor_trx.clear()
        self.tanggal.setText("2026-03-01")
        self.nama_kegiatan.clear()
        self.uraian.clear()
        self.penerima.clear()
        self.alamat_penerima.clear()
        self.proof_lbl.setText("Belum ada file terpilih")
        self.chk_kwitansi.setVisible(True)
        self.chk_nota.setVisible(self.jenis == "PENGELUARAN")
        self.items_table.blockSignals(True)
        self.items_table.setRowCount(0)
        self.items_table.blockSignals(False)
        self._add_item_row()
        self._recalc_totals()

    def _add_item_row(self, nama="", vol="1", sat="Unit", harga="0", diskon="0"):
        self.items_table.blockSignals(True)
        r = self.items_table.rowCount()
        self.items_table.insertRow(r)
        self.items_table.setItem(r, 0, QTableWidgetItem(str(nama)))
        self.items_table.setItem(r, 1, QTableWidgetItem(str(vol)))
        self.items_table.setItem(r, 2, QTableWidgetItem(str(sat)))
        self.items_table.setItem(r, 3, QTableWidgetItem(str(harga)))
        self.items_table.setItem(r, 4, QTableWidgetItem(str(diskon)))
        sub_item = QTableWidgetItem("Rp0")
        sub_item.setFlags(sub_item.flags() & ~sub_item.flags().ItemIsEditable)
        self.items_table.setItem(r, 5, sub_item)
        btn_rm = QPushButton("Hapus")
        btn_rm.setObjectName("tblDelBtn")
        btn_rm.clicked.connect(lambda _=False, row_btn=btn_rm: self._remove_item_by_btn(row_btn))
        self.items_table.setCellWidget(r, 6, btn_rm)
        self.items_table.blockSignals(False)
        self.items_table.resizeColumnsToContents()
        self.items_table.setColumnWidth(0, max(200, self.items_table.columnWidth(0)))
        self._recalc_totals()

    def _remove_item_by_btn(self, btn: QPushButton):
        if self.items_table.rowCount() <= 1:
            return
        for r in range(self.items_table.rowCount()):
            if self.items_table.cellWidget(r, 6) is btn:
                self.items_table.removeRow(r)
                break
        self._recalc_totals()

    def _collect_items(self) -> list[DetailItem]:
        items = []
        for r in range(self.items_table.rowCount()):
            nama = (self.items_table.item(r, 0).text() if self.items_table.item(r, 0) else "").strip()
            vol = parse_angka(self.items_table.item(r, 1).text() if self.items_table.item(r, 1) else "1") or 1.0
            sat = (self.items_table.item(r, 2).text() if self.items_table.item(r, 2) else "Unit").strip() or "Unit"
            hrg = parse_angka(self.items_table.item(r, 3).text() if self.items_table.item(r, 3) else "0")
            dsk = parse_angka(self.items_table.item(r, 4).text() if self.items_table.item(r, 4) else "0")
            if nama or hrg > 0:
                items.append(DetailItem(nama_barang=nama or self.uraian.text().strip(), volume=vol, satuan=sat, harga_satuan=hrg, diskon=dsk))
        return items

    def _recalc_totals(self):
        self.items_table.blockSignals(True)
        subtotal_sum = 0.0
        for r in range(self.items_table.rowCount()):
            vol = parse_angka(self.items_table.item(r, 1).text() if self.items_table.item(r, 1) else "1")
            hrg = parse_angka(self.items_table.item(r, 3).text() if self.items_table.item(r, 3) else "0")
            dsk = parse_angka(self.items_table.item(r, 4).text() if self.items_table.item(r, 4) else "0")
            sub = max(0.0, vol * hrg - dsk)
            subtotal_sum += sub
            if self.items_table.item(r, 5):
                self.items_table.item(r, 5).setText(format_rupiah(sub))
        self.items_table.blockSignals(False)

        tax_data = self.pajak.currentData() or ("NON_PAJAK", 0.0)
        rate = float(tax_data[1] or 0.0)
        pajak_nom = round(subtotal_sum * rate / 100.0) if tax_data[0] != "NON_PAJAK" and rate > 0 else 0.0
        total = subtotal_sum + pajak_nom
        self.lbl_subtotal.setText(f"Subtotal Barang/Jasa: {format_rupiah(subtotal_sum)}")
        self.lbl_pajak.setText(f"Pajak ({rate}%): {format_rupiah(pajak_nom)}")
        self.lbl_total.setText(f"Total Pembayaran: {format_rupiah(total)}")
        self.lbl_terbilang.setText(f"Terbilang: {terbilang_rupiah(total)}")

    def _pick_proof(self):
        fp, _ = QFileDialog.getOpenFileName(self, "Pilih Bukti Asli", "", "Semua File (*.*)")
        if fp:
            self.attached_file = Path(fp)
            self.proof_lbl.setText(self.attached_file.name)

    def refresh(self):
        with self.controller.db.connect() as conn:
            curr_kat = self.kategori.currentData()
            self.kategori.clear()
            for k in conn.execute("SELECT id, kode_kategori, nama_kategori FROM kategori_belanja WHERE aktif=1 ORDER BY kode_kategori").fetchall():
                self.kategori.addItem(f"{k['kode_kategori']} - {k['nama_kategori']}", k["id"])
            if curr_kat is not None and self.kategori.findData(curr_kat) >= 0:
                self.kategori.setCurrentIndex(self.kategori.findData(curr_kat))

            curr_alok = self.alokasi.currentData()
            self.alokasi.clear()
            self.alokasi.addItem("-- Umum / Tidak terikat alokasi --", None)
            for a in conn.execute("SELECT id, kode_anggaran, nama_kegiatan FROM alokasi_anggaran ORDER BY kode_anggaran").fetchall():
                self.alokasi.addItem(f"{a['kode_anggaran']} - {a['nama_kegiatan']}", a["id"])
            if curr_alok is not None and self.alokasi.findData(curr_alok) >= 0:
                self.alokasi.setCurrentIndex(self.alokasi.findData(curr_alok))

            curr_pjk = self.pajak.currentData()
            self.pajak.clear()
            for p in conn.execute("SELECT kode_pajak, nama_pajak, tarif_persen FROM konfigurasi_pajak WHERE aktif=1").fetchall():
                self.pajak.addItem(f"{p['nama_pajak']} ({p['tarif_persen']}%)", (p["kode_pajak"], p["tarif_persen"]))
            if curr_pjk is not None:
                for idx in range(self.pajak.count()):
                    if self.pajak.itemData(idx) == curr_pjk:
                        self.pajak.setCurrentIndex(idx)
                        break

            rows = conn.execute(
                """SELECT t.*, k.nama_kategori,
                          (SELECT COUNT(*) FROM dokumen_pendukung dp WHERE dp.transaksi_id = t.id) AS jml_dok,
                          (SELECT id FROM kwitansi kw WHERE kw.transaksi_id = t.id LIMIT 1) AS kwitansi_id
                   FROM transaksi t
                   LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
                   WHERE t.jenis_transaksi = ?
                   ORDER BY t.tanggal DESC, t.id DESC""",
                (self.jenis,),
            ).fetchall()
            self._all_rows = [dict(r) for r in rows]

        if len(self._all_rows) == 0 and not self.edit_id:
            self.form_card.setVisible(True)
            self.btn_toggle_form.setText("Tutup Formulir")
        self._render_table()

    def _render_table(self):
        q = self.search_input.text().strip().lower()
        filtered = [
            r for r in self._all_rows
            if not q or q in r["nomor_transaksi"].lower() or q in r["uraian"].lower() or q in r["nama_penerima"].lower()
        ]
        self.table.setRowCount(len(filtered))
        for i, r in enumerate(filtered):
            self.table.setItem(i, 0, QTableWidgetItem(format_tanggal_id(r["tanggal"])))
            self.table.setItem(i, 1, QTableWidgetItem(r["nomor_transaksi"]))
            self.table.setItem(i, 2, QTableWidgetItem(f"{r['uraian']}\n{r['nama_penerima']}"))
            self.table.setItem(i, 3, QTableWidgetItem(f"{r['nama_kategori'] or '-'}\n{r['metode_pembayaran']}"))
            status_txt = f"Bukti: {'Lengkap (' + str(r['jml_dok']) + ')' if r['status_bukti'] == 'LENGKAP' else 'Belum ada'}\nStatus: {r['status']} / {r['status_persetujuan']}"
            self.table.setItem(i, 4, QTableWidgetItem(status_txt))
            self.table.setItem(i, 5, QTableWidgetItem(format_rupiah(r["total_dibayar"])))

            act = QWidget()
            ah = QHBoxLayout(act)
            ah.setContentsMargins(4, 2, 4, 2)
            ah.setSpacing(4)

            b_det = QPushButton("Detail")
            b_det.setObjectName("tblEditBtn")
            b_det.clicked.connect(lambda _=False, tid=r["id"]: self._show_detail(tid))
            ah.addWidget(b_det)

            if r["status"] != "DIBATALKAN":
                b_edit = QPushButton("Edit")
                b_edit.setObjectName("tblEditBtn")
                b_edit.clicked.connect(lambda _=False, tid=r["id"]: self._start_edit(tid))
                ah.addWidget(b_edit)

                b_up = QPushButton("Bukti")
                b_up.setObjectName("tblEditBtn")
                b_up.clicked.connect(lambda _=False, tid=r["id"]: self._attach_existing(tid))
                ah.addWidget(b_up)

                if r["kwitansi_id"]:
                    b_pdf = QPushButton("PDF")
                    b_pdf.setObjectName("tblPdfBtn")
                    b_pdf.clicked.connect(lambda _=False, kid=r["kwitansi_id"]: self._open_kwitansi_pdf(kid))
                    ah.addWidget(b_pdf)

                b_batal = QPushButton("Batalkan")
                b_batal.setObjectName("tblWarnBtn")
                b_batal.clicked.connect(lambda _=False, tid=r["id"]: self._cancel_tx(tid))
                ah.addWidget(b_batal)

            b_del = QPushButton("Hapus")
            b_del.setObjectName("tblDelBtn")
            b_del.clicked.connect(lambda _=False, tid=r["id"], no=r["nomor_transaksi"]: self._delete_tx(tid, no))
            ah.addWidget(b_del)

            self.table.setCellWidget(i, 6, act)
            self.table.setRowHeight(i, 44)

        self.table.resizeColumnsToContents()
        self.table.setColumnWidth(2, max(220, self.table.columnWidth(2)))
        self.table.setColumnWidth(6, 360)

    def _start_edit(self, trx_id: int):
        det = self.controller.accounting.get_transaction_detail(trx_id)
        if not det:
            return
        t = det["trx"]
        self.edit_id = trx_id
        self.form_title.setText(f"Edit Transaksi {t['nomor_transaksi']}")
        self.btn_save.setText("Simpan Perubahan")
        self.nomor_trx.setText(t["nomor_transaksi"])
        self.nomor_trx.setEnabled(False)
        self.tanggal.setText(t["tanggal"])
        if t["kategori_id"] and self.kategori.findData(t["kategori_id"]) >= 0:
            self.kategori.setCurrentIndex(self.kategori.findData(t["kategori_id"]))
        if t["alokasi_id"] and self.alokasi.findData(t["alokasi_id"]) >= 0:
            self.alokasi.setCurrentIndex(self.alokasi.findData(t["alokasi_id"]))
        idx_m = self.metode.findText(t["metode_pembayaran"])
        if idx_m >= 0:
            self.metode.setCurrentIndex(idx_m)
        self.nama_kegiatan.setText(t["nama_kegiatan"] or "")
        self.uraian.setText(t["uraian"] or "")
        self.penerima.setText(t["nama_penerima"] or "")
        self.alamat_penerima.setText(t["alamat_penerima"] or "")
        self.chk_kwitansi.setVisible(False)
        self.chk_nota.setVisible(False)

        self.items_table.blockSignals(True)
        self.items_table.setRowCount(0)
        self.items_table.blockSignals(False)
        if det["items"]:
            for it in det["items"]:
                self._add_item_row(it["nama_barang"], str(it["volume"]), it["satuan"], str(int(float(it["harga_satuan"]))), str(int(float(it["diskon"]))))
        else:
            self._add_item_row(t["uraian"], "1", "Paket", str(int(float(t["jumlah"]))), "0")

        self.form_card.setVisible(True)
        self.btn_toggle_form.setText("Tutup Formulir")
        self._recalc_totals()

    def _show_detail(self, trx_id: int):
        det = self.controller.accounting.get_transaction_detail(trx_id)
        if not det:
            return
        t = det["trx"]
        dlg = QDialog(self)
        dlg.setWindowTitle(f"Detail Transaksi {t['nomor_transaksi']}")
        dlg.resize(620, 460)
        v = QVBoxLayout(dlg)
        info = QTextEdit()
        info.setReadOnly(True)
        lines = [
            f"Nomor Transaksi : {t['nomor_transaksi']}",
            f"Tanggal         : {format_tanggal_id(t['tanggal'])}",
            f"Jenis / Metode  : {t['jenis_transaksi']} / {t['metode_pembayaran']}",
            f"Uraian          : {t['uraian']}",
            f"Penerima / Toko : {t['nama_penerima']}",
            f"Total Dibayar   : {format_rupiah(t['total_dibayar'])}",
            f"Status          : {t['status']} (Bukti: {t['status_bukti']}, Persetujuan: {t['status_persetujuan']})",
            "",
            "Rincian Barang/Jasa:",
        ]
        for it in det["items"]:
            lines.append(f"  - {it['nama_barang']} ({it['volume']} {it['satuan']} x {format_rupiah(it['harga_satuan'])}) = {format_rupiah(it['subtotal'])}")
        lines.append("")
        lines.append("Dokumen Pendukung:")
        if det["dokumen"]:
            for d in det["dokumen"]:
                lines.append(f"  - [{d['jenis_dokumen']}] {d['nama_file']} ({d['status_verifikasi']})")
        else:
            lines.append("  - Belum ada dokumen bukti yang diunggah.")
        info.setPlainText("\n".join(lines))
        v.addWidget(info)
        b_close = QPushButton("Tutup")
        b_close.clicked.connect(dlg.accept)
        v.addWidget(b_close)
        dlg.exec()

    def _attach_existing(self, trx_id: int):
        fp, _ = QFileDialog.getOpenFileName(self, "Pilih Bukti Asli", "", "Semua File (*.*)")
        if fp:
            uid = self.controller.current_user.id if self.controller.current_user else None
            self.controller.accounting.attach_document(trx_id, "BUKTI_ASLI", Path(fp), "Diunggah dari daftar transaksi", uid)
            self.refresh()
            if self.on_changed:
                self.on_changed()
            QMessageBox.information(self, "Berhasil", "Bukti dokumen berhasil diarsipkan permanen.")

    def _open_kwitansi_pdf(self, kwitansi_id: int):
        pdf_path = self.controller.pdf.generate_kwitansi_pdf(kwitansi_id)
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(pdf_path)))

    def _cancel_tx(self, trx_id: int):
        if QMessageBox.question(self, "Batalkan Transaksi", "Batalkan transaksi ini? Saldo Buku Kas akan dihitung ulang.") != QMessageBox.Yes:
            return
        uid = self.controller.current_user.id if self.controller.current_user else None
        self.controller.accounting.cancel_transaction(trx_id, uid)
        self.refresh()
        if self.on_changed:
            self.on_changed()

    def _delete_tx(self, trx_id: int, nomor: str):
        if QMessageBox.question(
            self,
            "Hapus Permanen Transaksi",
            f"Hapus permanen transaksi {nomor} beserta rincian barang, kwitansi, nota, pajak, dan arsip dokumennya?",
        ) != QMessageBox.Yes:
            return
        uid = self.controller.current_user.id if self.controller.current_user else None
        self.controller.accounting.delete_transaction(trx_id, uid)
        if self.edit_id == trx_id:
            self._close_form()
        self.refresh()
        if self.on_changed:
            self.on_changed()

    def _save(self, force_overrun: bool):
        try:
            items = self._collect_items()
            if not items:
                raise ValueError("Masukkan minimal 1 rincian barang/jasa dengan nominal.")
            if not self.uraian.text().strip() or not self.penerima.text().strip():
                raise ValueError("Uraian transaksi dan nama penerima/toko wajib diisi.")

            tax_data = self.pajak.currentData() or ("NON_PAJAK", 0.0)
            inp = TransaksiInput(
                nomor_transaksi=self.nomor_trx.text().strip() or None,
                tanggal=self.tanggal.text().strip(),
                jenis_transaksi=self.jenis,
                kategori_id=self.kategori.currentData(),
                alokasi_id=self.alokasi.currentData() if self.jenis == "PENGELUARAN" else None,
                nama_kegiatan=self.nama_kegiatan.text().strip(),
                uraian=self.uraian.text().strip(),
                nama_penerima=self.penerima.text().strip(),
                alamat_penerima=self.alamat_penerima.text().strip(),
                metode_pembayaran=self.metode.currentText(),
                jenis_pajak=tax_data[0],
                tarif_pajak=float(tax_data[1]),
                items=items,
                buat_kwitansi=self.chk_kwitansi.isChecked(),
                buat_nota=self.chk_nota.isChecked() if self.jenis == "PENGELUARAN" else False,
                konfirmasi_melebihi_alokasi=force_overrun,
            )
            uid = self.controller.current_user.id if self.controller.current_user else None
            if self.edit_id:
                res = self.controller.accounting.update_transaction(self.edit_id, inp, uid)
                if self.attached_file:
                    self.controller.accounting.attach_document(self.edit_id, "BUKTI_ASLI", self.attached_file, "", uid)
                QMessageBox.information(self, "Berhasil", f"Perubahan transaksi {res['nomor_transaksi']} tersimpan.")
            else:
                res = self.controller.accounting.create_transaction(inp, uid)
                if self.attached_file:
                    self.controller.accounting.attach_document(res["id"], "BUKTI_ASLI", self.attached_file, "", uid)
                QMessageBox.information(self, "Berhasil", f"Transaksi {res['nomor_transaksi']} tersimpan dan disinkronkan ke BKU.")

            self._close_form()
            self.refresh()
            if self.on_changed:
                self.on_changed()
        except AllocationOverrunError as ov:
            reply = QMessageBox.question(
                self,
                "Melebihi Alokasi Anggaran",
                f"{ov}\n\nAjukan persetujuan khusus Kepala Madrasah?",
            )
            if reply == QMessageBox.Yes:
                self._save(True)
        except Exception as exc:
            QMessageBox.warning(self, "Kesalahan", str(exc))
