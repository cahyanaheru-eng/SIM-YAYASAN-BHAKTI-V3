from PySide6.QtCore import QUrl
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFrame,
    QHBoxLayout,
    QLabel,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from controllers.app_controller import AppController
from services.formatting import format_rupiah


class LaporanSpjView(QWidget):
    def __init__(self, controller: AppController, mode: str = "cetak", parent=None):
        super().__init__(parent)
        self.controller = controller
        self.mode = mode
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(14)

        title = "Laporan SPJ BOS 2026" if mode == "laporan" else "Cetak Paket SPJ Lengkap Tahun 2026 (Kertas F4)"
        sub_txt = (
            "Rekapitulasi realisasi anggaran per kategori belanja dan ekspor laporan PDF/Excel/MS Word."
            if mode == "laporan"
            else "Kertas F4 (215x330mm): BKU (Landscape), Semua Kwitansi & Nota (Portrait), Lampiran Bukti, serta Ekspor MS Word (.docx)."
        )
        lbl = QLabel(title)
        lbl.setObjectName("pageTitle")
        sub = QLabel(sub_txt)
        sub.setObjectName("pageSubtitle")
        layout.addWidget(lbl)
        layout.addWidget(sub)

        if mode == "laporan":
            filter_card = QFrame()
            filter_card.setObjectName("card")
            fh = QHBoxLayout(filter_card)
            fh.setContentsMargins(16, 12, 16, 12)
            self.periode_cb = QComboBox()
            self.periode_cb.addItems(["TAHUNAN", "SEMESTER 1 (Jan-Jun)", "SEMESTER 2 (Jul-Des)", "TRIWULAN 1", "TRIWULAN 2", "TRIWULAN 3", "TRIWULAN 4"])
            self.periode_cb.currentIndexChanged.connect(self.refresh)
            btn_xls = QPushButton("Ekspor Excel (.xlsx)")
            btn_xls.setObjectName("primaryBtn")
            btn_xls.clicked.connect(self._gen_excel)
            btn_word = QPushButton("Ekspor MS Word (.docx)")
            btn_word.setObjectName("secondaryBtn")
            btn_word.clicked.connect(lambda: self._gen_word(use_checks=False))
            btn_pdf_bku = QPushButton("Cetak BKU PDF")
            btn_pdf_bku.setObjectName("secondaryBtn")
            btn_pdf_bku.clicked.connect(lambda: QDesktopServices.openUrl(QUrl.fromLocalFile(str(self.controller.pdf.generate_buku_kas_pdf("BKU", "Buku Kas Umum (BKU)")))))
            fh.addWidget(QLabel("Periode Laporan:"))
            fh.addWidget(self.periode_cb)
            fh.addStretch()
            fh.addWidget(btn_pdf_bku)
            fh.addWidget(btn_word)
            fh.addWidget(btn_xls)
            layout.addWidget(filter_card)

            tbl_card = QFrame()
            tbl_card.setObjectName("card")
            tv = QVBoxLayout(tbl_card)
            tv.setContentsMargins(14, 14, 14, 14)
            self.rekap_table = QTableWidget(0, 4)
            self.rekap_table.setHorizontalHeaderLabels(["Kode", "Kategori Belanja", "Anggaran", "Realisasi"])
            self.rekap_table.verticalHeader().setVisible(False)
            self.rekap_table.setMinimumHeight(340)
            tv.addWidget(self.rekap_table)
            layout.addWidget(tbl_card, 1)
        else:
            opt_card = QFrame()
            opt_card.setObjectName("card")
            ov = QVBoxLayout(opt_card)
            ov.setContentsMargins(16, 14, 16, 14)
            ov.setSpacing(6)
            oh = QLabel("Komponen Paket SPJ F4 (Sesuai Master Template LPJ.pdf & Lampiran)")
            oh.setObjectName("sectionTitle")
            ov.addWidget(oh)

            preset_row = QHBoxLayout()
            btn_lpj_only = QPushButton("Preset: Master LPJ BPPDGS (Hal. 1–9)")
            btn_lpj_only.setObjectName("secondaryBtn")
            btn_lpj_full = QPushButton("Preset: Paket Lengkap (LPJ + BKU + Kwitansi + Nota)")
            btn_lpj_full.setObjectName("secondaryBtn")
            preset_row.addWidget(btn_lpj_only)
            preset_row.addWidget(btn_lpj_full)
            preset_row.addStretch()
            ov.addLayout(preset_row)

            lpj_keys = (
                "COVER_LPJ", "SURAT_PENGANTAR", "SURAT_LAPORAN",
                "BAB_I", "BAB_II", "BAB_III", "PERNYATAAN", "SCAN_PENGAMBILAN",
            )
            default_full_keys = set([
                *lpj_keys,
                "BKU", "KAS", "BANK", "PAJAK", "TRANSAKSI",
                "KWITANSI", "DOKUMEN", "NOTA", "PENGESAHAN",
            ])

            self.checks = {}
            for key, text in [
                ("COVER_LPJ", "Hal. 1 — Sampul / Cover LPJ BPPDGS (F4 Portrait)"),
                ("SURAT_PENGANTAR", "Hal. 2 — Surat Pengantar LPJ (F4 Portrait)"),
                ("SURAT_LAPORAN", "Hal. 3 — Surat Laporan LPJ BPPDGS (F4 Portrait)"),
                ("BAB_I", "Hal. 4 — BAB I Pendahuluan (F4 Portrait)"),
                ("BAB_II", "Hal. 5–6 — BAB II Pelaksanaan Program & Tabel Rincian"),
                ("BAB_III", "Hal. 7 — BAB III Penutup (F4 Portrait)"),
                ("PERNYATAAN", "Hal. 8 — Pernyataan Tanggung Jawab BPPDGS (F4 Portrait)"),
                ("SCAN_PENGAMBILAN", "Hal. 9 — Scan Pengambilan Dana BPPDGS (F4 Portrait)"),
                ("BKU", "Lampiran — Buku Kas Umum / BKU (F4 Landscape)"),
                ("KAS", "Lampiran — Buku Pembantu Kas Tunai (F4 Portrait)"),
                ("BANK", "Lampiran — Buku Pembantu Bank (F4 Portrait)"),
                ("PAJAK", "Lampiran — Buku Pembantu Pajak (F4 Portrait)"),
                ("TRANSAKSI", "Lampiran — Rekapitulasi Transaksi Keuangan (F4 Portrait)"),
                ("KWITANSI", "Lampiran — Semua Kwitansi Pembayaran (F4 Portrait)"),
                ("DOKUMEN", "Lampiran — Dokumen Pendukung (Setelah Kwitansi per Tanggal, F4 Portrait)"),
                ("NOTA", "Lampiran — Semua Nota Pembelian (F4 Portrait)"),
                ("PENGESAHAN", "Tambahan — Lembar Pengesahan Pejabat & Komite"),
                ("IDENTITAS", "Tambahan — Ringkasan Identitas Madrasah (F4 Portrait)"),
                ("SPTJM", "Tambahan — SPTJM Kepala Madrasah (F4 Portrait)"),
                ("PENERIMAAN", "Tambahan — Rekap Pencairan & Penerimaan Dana"),
                ("ALOKASI", "Tambahan — Rencana & Alokasi Anggaran"),
            ]:
                cb = QCheckBox(text)
                cb.setChecked(key in default_full_keys)
                self.checks[key] = cb
                ov.addWidget(cb)

            btn_lpj_only.clicked.connect(lambda: [cb.setChecked(k in lpj_keys) for k, cb in self.checks.items()])
            btn_lpj_full.clicked.connect(lambda: [cb.setChecked(k in default_full_keys) for k, cb in self.checks.items()])

            btn_row = QHBoxLayout()
            btn_pdf = QPushButton("GENERATE PDF F4 LENGKAP 2026")
            btn_pdf.setObjectName("primaryBtn")
            btn_pdf.clicked.connect(self._gen_pdf)
            btn_word = QPushButton("EKSPOR MS WORD (.DOCX)")
            btn_word.setObjectName("secondaryBtn")
            btn_word.clicked.connect(lambda: self._gen_word(use_checks=True))
            btn_xls = QPushButton("Ekspor Excel (.xlsx)")
            btn_xls.setObjectName("secondaryBtn")
            btn_xls.clicked.connect(self._gen_excel)
            btn_row.addWidget(btn_pdf)
            btn_row.addWidget(btn_word)
            btn_row.addWidget(btn_xls)
            btn_row.addStretch()
            ov.addLayout(btn_row)
            layout.addWidget(opt_card)

            audit_card = QFrame()
            audit_card.setObjectName("card")
            av = QVBoxLayout(audit_card)
            av.setContentsMargins(16, 14, 16, 14)
            ah = QLabel("Audit Kelengkapan SPJ Otomatis")
            ah.setObjectName("sectionTitle")
            av.addWidget(ah)
            self.audit_box = QTextEdit()
            self.audit_box.setReadOnly(True)
            self.audit_box.setMinimumHeight(180)
            av.addWidget(self.audit_box)
            layout.addWidget(audit_card, 1)

        self.refresh()

    def refresh(self):
        if self.mode == "laporan":
            p_txt = self.periode_cb.currentText()
            cond = "substr(t.tanggal, 1, 4) = '2026'"
            if "SEMESTER 1" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '01' AND '06'"
            elif "SEMESTER 2" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '07' AND '12'"
            elif "TRIWULAN 1" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '01' AND '03'"
            elif "TRIWULAN 2" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '04' AND '06'"
            elif "TRIWULAN 3" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '07' AND '09'"
            elif "TRIWULAN 4" in p_txt:
                cond = "substr(t.tanggal, 6, 2) BETWEEN '10' AND '12'"

            with self.controller.db.connect() as conn:
                rows = conn.execute(
                    f"""SELECT k.kode_kategori, k.nama_kategori,
                               COALESCE((SELECT SUM(a.jumlah_anggaran) FROM alokasi_anggaran a WHERE a.kategori_id=k.id), 0) AS ang,
                               COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.kategori_id=k.id AND t.jenis_transaksi='PENGELUARAN' AND t.status!='DIBATALKAN' AND {cond}), 0) AS real
                        FROM kategori_belanja k ORDER BY k.kode_kategori"""
                ).fetchall()
            self.rekap_table.setRowCount(len(rows))
            for i, r in enumerate(rows):
                self.rekap_table.setItem(i, 0, QTableWidgetItem(r["kode_kategori"]))
                self.rekap_table.setItem(i, 1, QTableWidgetItem(r["nama_kategori"]))
                self.rekap_table.setItem(i, 2, QTableWidgetItem(format_rupiah(r["ang"])))
                self.rekap_table.setItem(i, 3, QTableWidgetItem(format_rupiah(r["real"])))
            self.rekap_table.resizeColumnsToContents()
            self.rekap_table.setColumnWidth(1, 300)
        else:
            comp = self.controller.accounting.check_spj_completeness()
            if comp["lengkap"]:
                self.audit_box.setPlainText("STATUS KELENGKAPAN: LENGKAP.\nSemua transaksi memiliki bukti pendukung dan telah disetujui Kepala Madrasah.")
            else:
                lines = ["STATUS KELENGKAPAN: BELUM LENGKAP (Transaksi tanpa bukti tetap dicantumkan dalam daftar kekurangan):", ""]
                for m in comp["missing_profil"]:
                    lines.append(f"- Profil: {m}")
                for iss in comp["issues"]:
                    lines.append(f"- {iss['nomor_transaksi']} ({iss['tanggal']}): {', '.join(iss['kekurangan'])}")
                if comp["total_transaksi"] == 0:
                    lines.append("- Belum ada transaksi yang tercatat untuk tahun anggaran 2026.")
                self.audit_box.setPlainText("\n".join(lines))

    def _gen_pdf(self):
        selected = [k for k, cb in self.checks.items() if cb.isChecked()]
        out = self.controller.bundler.generate_spj_lengkap_pdf(selected)
        QMessageBox.information(self, "Berhasil", f"Paket SPJ PDF F4 berhasil dibuat:\n{out}")
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(out)))

    def _gen_word(self, use_checks: bool = True):
        try:
            selected = [k for k, cb in self.checks.items() if cb.isChecked()] if (use_checks and hasattr(self, "checks")) else None
            out = self.controller.word.generate_spj_word_docx(selected)
            QMessageBox.information(self, "Berhasil", f"Dokumen MS Word (.docx) F4 berhasil dibuat & siap diedit:\n{out}")
            QDesktopServices.openUrl(QUrl.fromLocalFile(str(out)))
        except Exception as exc:
            QMessageBox.warning(self, "Gagal Ekspor MS Word", str(exc))

    def _gen_excel(self):
        out = self.controller.excel.generate_rekap_excel()
        QMessageBox.information(self, "Berhasil", f"Rekap Excel berhasil dibuat:\n{out}")
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(out)))

