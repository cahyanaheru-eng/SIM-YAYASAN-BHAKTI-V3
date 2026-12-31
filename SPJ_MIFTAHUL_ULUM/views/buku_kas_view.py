from PySide6.QtCore import Qt, QUrl
from PySide6.QtGui import QColor, QDesktopServices, QFont
from PySide6.QtWidgets import (
    QComboBox,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from controllers.app_controller import AppController
from services.formatting import (
    format_accounting,
    format_rupiah,
    format_tanggal_id,
    format_tanggal_panjang_id,
)


class BukuKasView(QWidget):
    def __init__(self, controller: AppController, jenis: str = "BKU", parent=None):
        super().__init__(parent)
        self.controller = controller
        self.jenis = jenis
        titles = {
            "BKU": "Buku Kas Umum (BKU)",
            "KAS": "Buku Pembantu Kas Tunai",
            "BANK": "Buku Pembantu Bank",
            "PAJAK": "Buku Pembantu Pajak",
            "RINCIAN_OBJEK": "Rekapitulasi & Rincian Objek Belanja",
        }
        self.judul = titles.get(jenis, "Buku Kas")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        top = QHBoxLayout()
        t_col = QVBoxLayout()
        t_col.setSpacing(2)
        lbl = QLabel(self.judul)
        lbl.setObjectName("pageTitle")
        sub = QLabel(
            "Format dua sisi (Penerimaan & Pengeluaran), saldo penutupan, dan catatan pemeriksaan data."
            if jenis == "BKU"
            else "Pembukuan otomatis dari seluruh transaksi & pencairan dana BOS 2026."
        )
        sub.setObjectName("pageSubtitle")
        t_col.addWidget(lbl)
        t_col.addWidget(sub)
        top.addLayout(t_col)
        top.addStretch()

        self.mode_cb = QComboBox()
        self.mode_cb.addItems(["TAHUNAN", "BULANAN", "HARIAN"])
        self.mode_cb.currentTextChanged.connect(self.refresh)
        self.filter_val = QLineEdit()
        self.filter_val.setPlaceholderText("YYYY-MM atau YYYY-MM-DD")
        self.filter_val.setFixedWidth(160)
        self.filter_val.textChanged.connect(self.refresh)
        top.addWidget(self.mode_cb)
        top.addWidget(self.filter_val)

        if jenis != "RINCIAN_OBJEK":
            btn_pdf = QPushButton("Cetak / Ekspor PDF")
            btn_pdf.setObjectName("primaryBtn")
            btn_pdf.clicked.connect(self._export_pdf)
            top.addWidget(btn_pdf)
        btn_xls = QPushButton("Ekspor Excel")
        btn_xls.setObjectName("secondaryBtn")
        btn_xls.clicked.connect(self._export_excel)
        top.addWidget(btn_xls)
        layout.addLayout(top)

        if self.jenis == "BKU":
            self._build_bku_sheet_ui(layout)
        else:
            self._build_standard_table_ui(layout)

        self.refresh()

    def _build_bku_sheet_ui(self, parent_layout: QVBoxLayout):
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.NoFrame)

        sheet_card = QFrame()
        sheet_card.setObjectName("card")
        sc = QVBoxLayout(sheet_card)
        sc.setContentsMargins(0, 0, 0, 18)
        sc.setSpacing(0)

        # Title Bar
        title_bar = QLabel("BUKU KAS UMUM")
        title_bar.setAlignment(Qt.AlignCenter)
        title_bar.setStyleSheet(
            "background-color: #E2E8F0; color: #0F172A; font-size: 16px; font-weight: 800; padding: 10px; border-bottom: 1px solid #CBD5E1;"
        )
        sc.addWidget(title_bar)

        # Metadata block
        meta_wrap = QWidget()
        meta_grid = QGridLayout(meta_wrap)
        meta_grid.setContentsMargins(16, 10, 16, 10)
        meta_grid.setVerticalSpacing(3)
        meta_grid.setHorizontalSpacing(14)
        self.meta_labels = {}
        for r_idx, (key, title) in enumerate([
            ("nama", "Nama Sekolah"),
            ("alamat", "Alamat"),
            ("kecamatan", "Kecamatan"),
            ("kabupaten", "Kabupaten"),
            ("bulan", "Bulan"),
        ]):
            kl = QLabel(title)
            kl.setStyleSheet("font-weight: bold; font-size: 12px;")
            vl = QLabel("-")
            vl.setStyleSheet("font-size: 12px;")
            meta_grid.addWidget(kl, r_idx, 0)
            meta_grid.addWidget(vl, r_idx, 1)
            self.meta_labels[key] = vl
        meta_grid.setColumnStretch(1, 1)
        sc.addWidget(meta_wrap)

        # 8-column T-Account Table (includes Row 0 group headers, Row 1 subheaders, data rows, and 3 closing summary rows)
        self.table = QTableWidget(0, 8)
        self.table.horizontalHeader().setVisible(False)
        self.table.verticalHeader().setVisible(False)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.table.setWordWrap(True)
        self.table.setStyleSheet("QTableWidget { gridline-color: #CBD5E1; background-color: #FFFFFF; border: 1px solid #94A3B8; }")
        self.table.setMinimumHeight(380)

        hdr_mode = self.table.horizontalHeader()
        for col_idx, w in [(0, 88), (2, 85), (3, 115), (4, 88), (6, 85), (7, 115)]:
            hdr_mode.setSectionResizeMode(col_idx, QHeaderView.Fixed)
            self.table.setColumnWidth(col_idx, w)
        hdr_mode.setSectionResizeMode(1, QHeaderView.Stretch)
        hdr_mode.setSectionResizeMode(5, QHeaderView.Stretch)
        sc.addWidget(self.table, 1)

        # Divider bar
        div = QFrame()
        div.setFixedHeight(8)
        div.setStyleSheet("background-color: #CBD5E1; border-top: 1px solid #94A3B8; border-bottom: 1px solid #94A3B8;")
        sc.addWidget(div)

        # Catatan Pemeriksaan Data
        notes_wrap = QWidget()
        notes_lay = QVBoxLayout(notes_wrap)
        notes_lay.setContentsMargins(16, 10, 16, 10)
        notes_lay.setSpacing(4)
        notes_hdr = QLabel("CATATAN PEMERIKSAAN DATA")
        notes_hdr.setStyleSheet("font-weight: bold; font-size: 12px;")
        notes_lay.addWidget(notes_hdr)
        self.notes_box = QVBoxLayout()
        self.notes_box.setSpacing(3)
        notes_lay.addLayout(self.notes_box)
        sc.addWidget(notes_wrap)

        # 2-column Signature block
        sig_wrap = QWidget()
        sig_grid = QGridLayout(sig_wrap)
        sig_grid.setContentsMargins(24, 18, 24, 10)
        self.sig_left_top = QLabel("Mengetahui,\nKepala Madrasah")
        self.sig_left_top.setAlignment(Qt.AlignCenter)
        self.sig_left_name = QLabel("( .............................. )")
        self.sig_left_name.setAlignment(Qt.AlignCenter)
        self.sig_left_name.setStyleSheet("font-weight: bold;")

        self.sig_right_top = QLabel("Madrasah, -\nBendahara")
        self.sig_right_top.setAlignment(Qt.AlignCenter)
        self.sig_right_name = QLabel("( .............................. )")
        self.sig_right_name.setAlignment(Qt.AlignCenter)
        self.sig_right_name.setStyleSheet("font-weight: bold;")

        sig_grid.addWidget(self.sig_left_top, 0, 0)
        sig_grid.addWidget(self.sig_right_top, 0, 1)
        sig_grid.setRowMinimumHeight(1, 44)
        sig_grid.addWidget(self.sig_left_name, 2, 0)
        sig_grid.addWidget(self.sig_right_name, 2, 1)
        sc.addWidget(sig_wrap)

        scroll.setWidget(sheet_card)
        parent_layout.addWidget(scroll, 1)

    def _build_standard_table_ui(self, parent_layout: QVBoxLayout):
        tbl_card = QFrame()
        tbl_card.setObjectName("card")
        tc = QVBoxLayout(tbl_card)
        tc.setContentsMargins(14, 14, 14, 14)
        self.table = QTableWidget(0, 7)
        self.table.setAlternatingRowColors(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setHorizontalHeaderLabels(["No", "Tanggal", "No. Bukti", "Uraian", "Penerimaan", "Pengeluaran", "Saldo"])
        self.table.setMinimumHeight(400)
        tc.addWidget(self.table)
        parent_layout.addWidget(tbl_card, 1)

    def _make_item(self, text: str, align=Qt.AlignLeft | Qt.AlignVCenter, bold=False, bg=None, fg=None) -> QTableWidgetItem:
        it = QTableWidgetItem(text)
        it.setTextAlignment(align)
        if bold:
            f = QFont()
            f.setBold(True)
            it.setFont(f)
        if bg:
            it.setBackground(QColor(bg))
        if fg:
            it.setForeground(QColor(fg))
        return it

    def refresh(self):
        mode = self.mode_cb.currentText()
        fv = self.filter_val.text().strip()

        if self.jenis == "BKU":
            bulan = fv[:7] if mode == "BULANAN" else ""
            tgl = fv[:10] if mode == "HARIAN" else ""
            sheet = self.controller.accounting.get_bku_sheet_data(mode=mode, bulan=bulan, tanggal=tgl)
            p = sheet["profil"] or {}
            alamat_full = ", ".join(x for x in [p.get("alamat", ""), f"Desa {p['desa']}" if p.get("desa") else ""] if x) or "-"
            self.meta_labels["nama"].setText(p.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum")
            self.meta_labels["alamat"].setText(alamat_full)
            self.meta_labels["kecamatan"].setText(p.get("kecamatan") or "-")
            self.meta_labels["kabupaten"].setText(p.get("kabupaten") or "-")
            self.meta_labels["bulan"].setText(sheet["periode_label"])

            l_rows = sheet["penerimaan_rows"]
            r_rows = sheet["pengeluaran_rows"]
            max_data = max(len(l_rows), len(r_rows), 4)
            total_rows = 2 + max_data + 3

            self.table.clearSpans()
            self.table.setRowCount(total_rows)

            # Row 0: PENERIMAAN | PENGELUARAN
            self.table.setSpan(0, 0, 1, 4)
            self.table.setSpan(0, 4, 1, 4)
            self.table.setItem(0, 0, self._make_item("PENERIMAAN", Qt.AlignCenter, bold=True, bg="#F1F5F9"))
            self.table.setItem(0, 4, self._make_item("PENGELUARAN", Qt.AlignCenter, bold=True, bg="#F1F5F9"))

            # Row 1: Column Subheaders
            sub_hdrs = ["Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)", "Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)"]
            for c_idx, h_txt in enumerate(sub_hdrs):
                al = Qt.AlignRight | Qt.AlignVCenter if c_idx in (3, 7) else Qt.AlignLeft | Qt.AlignVCenter
                self.table.setItem(1, c_idx, self._make_item(h_txt, al, bold=True, bg="#D1D5DB"))

            # Data Rows
            for i in range(max_data):
                rn = 2 + i
                bg = "#F8FAFC" if i % 2 == 1 else "#FFFFFF"
                lr = l_rows[i] if i < len(l_rows) else None
                rr = r_rows[i] if i < len(r_rows) else None

                self.table.setItem(rn, 0, self._make_item(lr["tanggal"] if lr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                self.table.setItem(rn, 1, self._make_item(lr["uraian"] if lr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                self.table.setItem(rn, 2, self._make_item(lr["no_bukti"] if lr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                l_amt_str = format_accounting(lr["jumlah"]) if lr else ""
                l_fg = "#DC2626" if (lr and lr["jumlah"] < 0) else "#0F172A"
                self.table.setItem(rn, 3, self._make_item(l_amt_str, Qt.AlignRight | Qt.AlignTop, bold=(lr is not None and lr["jumlah"] < 0), bg=bg, fg=l_fg))

                self.table.setItem(rn, 4, self._make_item(rr["tanggal"] if rr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                self.table.setItem(rn, 5, self._make_item(rr["uraian"] if rr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                self.table.setItem(rn, 6, self._make_item(rr["no_bukti"] if rr else "", Qt.AlignLeft | Qt.AlignTop, bg=bg))
                r_amt_str = format_accounting(rr["jumlah"]) if rr else ""
                r_fg = "#DC2626" if (rr and rr["jumlah"] < 0) else "#0F172A"
                self.table.setItem(rn, 7, self._make_item(r_amt_str, Qt.AlignRight | Qt.AlignTop, bold=(rr is not None and rr["jumlah"] < 0), bg=bg, fg=r_fg))

            # 3 Summary Rows
            sum_start = 2 + max_data
            sum_defs = [
                ("JUMLAH PENERIMAAN", sheet["jumlah_penerimaan"], "JUMLAH PENGELUARAN", sheet["jumlah_pengeluaran"], False),
                ("SALDO AKHIR", sheet["saldo_akhir"], "SALDO AKHIR", sheet["saldo_akhir"], True),
                ("JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], "JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], True),
            ]
            for idx, (ll, lv, rl, rv, red_neg) in enumerate(sum_defs):
                rn = sum_start + idx
                self.table.setSpan(rn, 0, 1, 3)
                self.table.setSpan(rn, 4, 1, 3)
                self.table.setItem(rn, 0, self._make_item(ll, Qt.AlignLeft | Qt.AlignVCenter, bold=True, bg="#FFFFFF"))
                self.table.setItem(rn, 3, self._make_item(format_accounting(lv), Qt.AlignRight | Qt.AlignVCenter, bold=True, bg="#FFFFFF", fg="#DC2626" if (red_neg and lv < 0) else "#0F172A"))
                self.table.setItem(rn, 4, self._make_item(rl, Qt.AlignLeft | Qt.AlignVCenter, bold=True, bg="#FFFFFF"))
                self.table.setItem(rn, 7, self._make_item(format_accounting(rv), Qt.AlignRight | Qt.AlignVCenter, bold=True, bg="#FFFFFF", fg="#DC2626" if (red_neg and rv < 0) else "#0F172A"))

            self.table.resizeRowsToContents()

            while self.notes_box.count():
                item = self.notes_box.takeAt(0)
                if item.widget():
                    item.widget().deleteLater()
            for idx, note in enumerate(sheet["catatan_pemeriksaan"]):
                nl = QLabel(note)
                nl.setWordWrap(True)
                nl.setStyleSheet("font-weight: bold; font-size: 12px;" if idx == 0 else "font-size: 12px;")
                self.notes_box.addWidget(nl)

            kota = p.get("kabupaten") or p.get("kecamatan") or "Madrasah"
            self.sig_right_top.setText(f"{kota}, {format_tanggal_panjang_id(sheet['closing_date_iso'])}\nBendahara")
            self.sig_left_name.setText(p.get("nama_kepala") or "( .............................. )")
            self.sig_right_name.setText(p.get("nama_bendahara") or "( .............................. )")
            return

        with self.controller.db.connect() as conn:
            if self.jenis == "PAJAK":
                raw = conn.execute(
                    """SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian FROM pajak p
                       JOIN transaksi t ON t.id = p.transaksi_id WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC"""
                ).fetchall()
                rows = []
                s = 0.0
                for r in raw:
                    setor = float(r["jumlah_pajak"]) if r["status_pembayaran"] == "SUDAH_SETOR" else 0.0
                    s += float(r["jumlah_pajak"]) - setor
                    rows.append((r["tanggal"], r["nomor_bukti_setor"] or r["nomor_transaksi"], f"{r['jenis_pajak']} - {r['uraian']}", r["jumlah_pajak"], setor, s))
            elif self.jenis == "RINCIAN_OBJEK":
                raw = conn.execute(
                    """SELECT t.tanggal, t.nomor_transaksi, k.kode_kategori || ' ' || k.nama_kategori || ' - ' || t.uraian AS ur, t.total_dibayar
                       FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
                       WHERE t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' ORDER BY k.kode_kategori, t.tanggal"""
                ).fetchall()
                rows = [(r["tanggal"], r["nomor_transaksi"], r["ur"], 0.0, r["total_dibayar"], r["total_dibayar"]) for r in raw]
            else:
                raw = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku = ? ORDER BY tanggal ASC, id ASC", (self.jenis,)).fetchall()
                rows = [(r["tanggal"], r["nomor_bukti"], r["uraian"], r["penerimaan"], r["pengeluaran"], r["saldo"]) for r in raw]

        if mode == "BULANAN" and fv:
            rows = [r for r in rows if str(r[0]).startswith(fv[:7])]
        elif mode == "HARIAN" and fv:
            rows = [r for r in rows if str(r[0]) == fv[:10]]

        self.table.setRowCount(len(rows))
        for i, r in enumerate(rows):
            self.table.setItem(i, 0, QTableWidgetItem(str(i + 1)))
            self.table.setItem(i, 1, QTableWidgetItem(format_tanggal_id(r[0])))
            self.table.setItem(i, 2, QTableWidgetItem(str(r[1])))
            self.table.setItem(i, 3, QTableWidgetItem(str(r[2])))
            self.table.setItem(i, 4, QTableWidgetItem(format_rupiah(r[3])))
            self.table.setItem(i, 5, QTableWidgetItem(format_rupiah(r[4])))
            self.table.setItem(i, 6, QTableWidgetItem(format_rupiah(r[5])))
        self.table.resizeColumnsToContents()
        self.table.setColumnWidth(3, max(260, self.table.columnWidth(3)))

    def _export_pdf(self):
        mode = self.mode_cb.currentText()
        fv = self.filter_val.text().strip()
        bulan = fv[:7] if mode == "BULANAN" else ""
        tgl = fv[:10] if mode == "HARIAN" else ""
        p = self.controller.pdf.generate_buku_kas_pdf(self.jenis, self.judul, mode=mode, bulan=bulan, tanggal=tgl)
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(p)))

    def _export_excel(self):
        mode = self.mode_cb.currentText()
        fv = self.filter_val.text().strip()
        bulan = fv[:7] if mode == "BULANAN" else ""
        tgl = fv[:10] if mode == "HARIAN" else ""
        p = self.controller.excel.generate_rekap_excel(mode=mode, bulan=bulan, tanggal=tgl)
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(p)))
