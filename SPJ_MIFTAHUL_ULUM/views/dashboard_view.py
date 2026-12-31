from PySide6.QtCore import Qt
from PySide6.QtGui import QColor, QPainter, QPen
from PySide6.QtWidgets import (
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from controllers.app_controller import AppController
from services.formatting import format_rupiah


class MonthlyBarChartWidget(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.data = []
        self.setMinimumHeight(230)

    def set_data(self, data):
        self.data = data or []
        self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        w = self.width()
        h = self.height()
        pad_left, pad_right, pad_top, pad_bottom = 16, 16, 16, 28
        chart_w = max(1, w - pad_left - pad_right)
        chart_h = max(1, h - pad_top - pad_bottom)

        # Baseline & grid
        painter.setPen(QPen(QColor("#E2E8F0"), 1))
        for step in range(4):
            y = pad_top + int(chart_h * step / 3)
            painter.drawLine(pad_left, y, w - pad_right, y)

        if not self.data:
            return

        max_val = max(
            [max(d["penerimaan"], d["pengeluaran"]) for d in self.data] + [1.0]
        )
        n = len(self.data)
        slot_w = chart_w / max(1, n)
        bar_w = max(5, int(slot_w * 0.28))

        for i, d in enumerate(self.data):
            cx = pad_left + int(i * slot_w + slot_w / 2)
            # Penerimaan bar (light emerald)
            h_in = int((d["penerimaan"] / max_val) * (chart_h - 8)) if d["penerimaan"] > 0 else 2
            painter.fillRect(cx - bar_w - 1, pad_top + chart_h - h_in, bar_w, h_in, QColor("#A7F3D0"))
            # Pengeluaran bar (deep green)
            h_out = int((d["pengeluaran"] / max_val) * (chart_h - 8)) if d["pengeluaran"] > 0 else 2
            painter.fillRect(cx + 1, pad_top + chart_h - h_out, bar_w, h_out, QColor("#14532D"))

            painter.setPen(QColor("#64748B"))
            painter.drawText(cx - 14, h - 8, 28, 16, Qt.AlignCenter, d["bulan"])


class DashboardView(QWidget):
    def __init__(self, controller: AppController, on_navigate=None, parent=None):
        super().__init__(parent)
        self.controller = controller
        self.on_navigate = on_navigate

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 24)
        layout.setSpacing(16)

        top_row = QHBoxLayout()
        title_col = QVBoxLayout()
        title_col.setSpacing(2)
        header = QLabel("Dashboard Keuangan BOS Madrasah Diniyah Miftahul Ulum 2026")
        header.setObjectName("pageTitle")
        sub = QLabel("Ringkasan real-time anggaran, pencairan, realisasi belanja, kelengkapan bukti, dan status persetujuan.")
        sub.setObjectName("pageSubtitle")
        title_col.addWidget(header)
        title_col.addWidget(sub)
        top_row.addLayout(title_col)
        top_row.addStretch()

        btn_refresh = QPushButton("Segarkan Data")
        btn_refresh.setObjectName("secondaryBtn")
        btn_refresh.clicked.connect(self.refresh)
        top_row.addWidget(btn_refresh)
        layout.addLayout(top_row)

        # Setup reminder banner (matches web preview)
        self.warn_banner = QFrame()
        self.warn_banner.setObjectName("warnBanner")
        wb_layout = QHBoxLayout(self.warn_banner)
        wb_layout.setContentsMargins(14, 10, 14, 10)
        self.warn_lbl = QLabel("Pengaturan Awal Belum Lengkap")
        self.warn_lbl.setStyleSheet("color: #78350F; font-size: 12px; font-weight: 600;")
        self.warn_lbl.setWordWrap(True)
        wb_layout.addWidget(self.warn_lbl, 1)
        if on_navigate:
            b_prof = QPushButton("Lengkapi Profil Madrasah")
            b_prof.setObjectName("tblWarnBtn")
            b_prof.clicked.connect(lambda: on_navigate("Profil Madrasah"))
            b_pagu = QPushButton("Tetapkan Pagu BOS 2026")
            b_pagu.setObjectName("tblWarnBtn")
            b_pagu.clicked.connect(lambda: on_navigate("Anggaran BOS"))
            wb_layout.addWidget(b_prof)
            wb_layout.addWidget(b_pagu)
        layout.addWidget(self.warn_banner)

        # 2x5 KPI Grid
        self.cards_grid = QGridLayout()
        self.cards_grid.setSpacing(12)
        self.card_labels = {}
        metrics = [
            ("total_pagu", "Total Pagu BOS 2026", "#0F172A"),
            ("total_diterima", "Total Dana Diterima", "#14532D"),
            ("total_realisasi", "Total Realisasi Belanja", "#0F172A"),
            ("sisa_saldo", "Sisa Saldo Kas & Bank", "#14532D"),
            ("persen_serapan", "Penyerapan Anggaran", "#0F172A"),
            ("jumlah_transaksi", "Jumlah Transaksi", "#0F172A"),
            ("jumlah_kwitansi", "Jumlah Kwitansi", "#0F172A"),
            ("jumlah_nota", "Jumlah Salinan Nota", "#0F172A"),
            ("belum_lengkap", "Belum Lengkap Bukti", "#B45309"),
            ("belum_disetujui", "Belum Disetujui", "#B91C1C"),
        ]
        for idx, (key, title, color) in enumerate(metrics):
            box = QFrame()
            box.setObjectName("kpiCard")
            vbox = QVBoxLayout(box)
            vbox.setContentsMargins(14, 12, 14, 12)
            vbox.setSpacing(4)
            t_lbl = QLabel(title)
            t_lbl.setStyleSheet("font-size: 11px; color: #64748B; font-weight: 600;")
            v_lbl = QLabel("0")
            v_lbl.setStyleSheet(f"font-size: 17px; font-weight: bold; color: {color};")
            vbox.addWidget(t_lbl)
            vbox.addWidget(v_lbl)
            self.card_labels[key] = v_lbl
            self.cards_grid.addWidget(box, idx // 5, idx % 5)

        layout.addLayout(self.cards_grid)

        # Charts row (Monthly bar chart + Category table)
        charts_row = QHBoxLayout()
        charts_row.setSpacing(16)

        chart_card = QFrame()
        chart_card.setObjectName("card")
        cc_v = QVBoxLayout(chart_card)
        cc_v.setContentsMargins(16, 14, 16, 14)
        cc_hdr = QHBoxLayout()
        c_title = QLabel("Realisasi Keuangan Per Bulan (2026)")
        c_title.setObjectName("sectionTitle")
        c_leg = QLabel("Hijau Muda: Penerimaan  |  Hijau Tua: Pengeluaran")
        c_leg.setStyleSheet("font-size: 11px; color: #64748B;")
        cc_hdr.addWidget(c_title)
        cc_hdr.addStretch()
        cc_hdr.addWidget(c_leg)
        cc_v.addLayout(cc_hdr)
        self.chart = MonthlyBarChartWidget()
        cc_v.addWidget(self.chart)
        charts_row.addWidget(chart_card, 3)

        kat_card = QFrame()
        kat_card.setObjectName("card")
        kc_v = QVBoxLayout(kat_card)
        kc_v.setContentsMargins(16, 14, 16, 14)
        k_title = QLabel("Realisasi Per Kategori Belanja")
        k_title.setObjectName("sectionTitle")
        kc_v.addWidget(k_title)
        self.kat_table = QTableWidget(0, 3)
        self.kat_table.setHorizontalHeaderLabels(["Kategori Belanja", "Anggaran", "Realisasi"])
        self.kat_table.horizontalHeader().setStretchLastSection(True)
        self.kat_table.setMinimumHeight(230)
        kc_v.addWidget(self.kat_table)
        charts_row.addWidget(kat_card, 2)

        layout.addLayout(charts_row)
        self.refresh()

    def refresh(self):
        m = self.controller.get_dashboard_metrics()
        self.card_labels["total_pagu"].setText(format_rupiah(m["total_pagu"]))
        self.card_labels["total_diterima"].setText(format_rupiah(m["total_diterima"]))
        self.card_labels["total_realisasi"].setText(format_rupiah(m["total_realisasi"]))
        self.card_labels["sisa_saldo"].setText(format_rupiah(m["sisa_saldo"]))
        self.card_labels["persen_serapan"].setText(f"{m['persen_serapan']}%")
        self.card_labels["jumlah_transaksi"].setText(str(m["jumlah_transaksi"]))
        self.card_labels["jumlah_kwitansi"].setText(str(m["jumlah_kwitansi"]))
        self.card_labels["jumlah_nota"].setText(str(m["jumlah_nota"]))
        self.card_labels["belum_lengkap"].setText(str(m["belum_lengkap"]))
        self.card_labels["belum_disetujui"].setText(str(m["belum_disetujui"]))

        with self.controller.db.connect() as conn:
            profil = conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone()
            needs_setup = not profil or not profil["nama_kepala"] or not profil["nama_bendahara"] or m["total_pagu"] == 0
            self.warn_banner.setVisible(needs_setup)
            if needs_setup:
                self.warn_lbl.setText(
                    "Pengaturan Awal Belum Lengkap: Lengkapi Profil Madrasah (Kepala Madrasah, Bendahara, Rekening) dan Pagu Anggaran BOS 2026 tanpa data fiktif bawaan."
                )

            bulan_names = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
            m_raw = conn.execute(
                """SELECT substr(tanggal, 6, 2) AS bln,
                          COALESCE(SUM(CASE WHEN jenis_transaksi='PENERIMAAN' THEN total_dibayar ELSE 0 END), 0) AS terima,
                          COALESCE(SUM(CASE WHEN jenis_transaksi='PENGELUARAN' THEN total_dibayar ELSE 0 END), 0) AS keluar
                   FROM transaksi WHERE status != 'DIBATALKAN' AND substr(tanggal, 1, 4) = '2026'
                   GROUP BY substr(tanggal, 6, 2)"""
            ).fetchall()
            m_map = {r["bln"]: (float(r["terima"]), float(r["keluar"])) for r in m_raw}
            chart_data = []
            for idx, nm in enumerate(bulan_names):
                k = f"{idx + 1:02d}"
                in_v, out_v = m_map.get(k, (0.0, 0.0))
                chart_data.append({"bulan": nm, "penerimaan": in_v, "pengeluaran": out_v})
            self.chart.set_data(chart_data)

            rows = conn.execute(
                """SELECT k.kode_kategori || ' ' || k.nama_kategori AS kat,
                          COALESCE((SELECT SUM(a.jumlah_anggaran) FROM alokasi_anggaran a WHERE a.kategori_id = k.id), 0) AS ang,
                          COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.kategori_id = k.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) AS real
                   FROM kategori_belanja k WHERE k.aktif = 1 ORDER BY k.kode_kategori"""
            ).fetchall()
        self.kat_table.setRowCount(len(rows))
        for i, r in enumerate(rows):
            self.kat_table.setItem(i, 0, QTableWidgetItem(r["kat"]))
            self.kat_table.setItem(i, 1, QTableWidgetItem(format_rupiah(r["ang"])))
            self.kat_table.setItem(i, 2, QTableWidgetItem(format_rupiah(r["real"])))
        self.kat_table.resizeColumnToContents(1)
