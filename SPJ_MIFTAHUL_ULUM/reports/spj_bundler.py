from pathlib import Path
from typing import List, Optional
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from config.settings import EXPORT_PDF_DIR
from database.database import DatabaseManager
from services.accounting_service import AccountingService
from services.formatting import (
    format_accounting,
    format_rupiah,
    format_tanggal_id,
    format_tanggal_panjang_id,
)
from templates.kop_surat import draw_kop_madrasah, draw_signatures_block, resolve_asset_path
from reports.pdf_generator import draw_kwitansi_form
from reports.lpj_template import F4_LPJ_PORTRAIT, build_lpj_master_data, render_lpj_pages_pdf

# Ukuran Kertas F4 (215.9mm x 330mm sesuai LPJ.pdf)
F4_PORTRAIT = F4_LPJ_PORTRAIT
F4_LANDSCAPE = (330 * mm, 215.9 * mm)


class SpjBundler:
    def __init__(self, db: DatabaseManager):
        self.db = db
        self.accounting = AccountingService(db)

    def _wrap_text(self, c: canvas.Canvas, text: str, max_w: float, font_name: str = "Helvetica", font_size: float = 7.5) -> list[str]:
        words = str(text or "").split()
        if not words:
            return [""]
        lines = []
        cur = words[0]
        for w in words[1:]:
            cand = f"{cur} {w}"
            if c.stringWidth(cand, font_name, font_size) <= max_w:
                cur = cand
            else:
                lines.append(cur)
                cur = w
        lines.append(cur)
        return lines

    def _draw_bku_t_account_landscape(self, c: canvas.Canvas, page_counter: list[int], profil: dict):
        sheet = self.accounting.get_bku_sheet_data(mode="TAHUNAN")
        p = sheet["profil"] or profil or {}
        w, h = F4_LANDSCAPE
        c.setPageSize(F4_LANDSCAPE)

        left = 10 * mm
        usable = w - 20 * mm
        half = usable / 2.0
        y = h - 10 * mm

        # Title bar
        c.setFillColor(colors.HexColor("#E2E8F0"))
        c.rect(left, y - 8 * mm, usable, 8 * mm, fill=1, stroke=0)
        c.setFillColor(colors.HexColor("#0F172A"))
        c.setFont("Helvetica-Bold", 13)
        c.drawCentredString(w / 2, y - 5.8 * mm, "BUKU KAS UMUM")
        y -= 12 * mm

        # Metadata (5 lines)
        alamat_full = ", ".join(x for x in [p.get("alamat", ""), f"Desa {p['desa']}" if p.get("desa") else ""] if x) or "-"
        for lbl, val in [
            ("Nama Sekolah", p.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum"),
            ("Alamat", alamat_full),
            ("Kecamatan", p.get("kecamatan") or "-"),
            ("Kabupaten", p.get("kabupaten") or "-"),
            ("Bulan", sheet["periode_label"]),
        ]:
            c.setFont("Helvetica-Bold", 8.5)
            c.drawString(left, y, lbl)
            c.setFont("Helvetica", 8.5)
            c.drawString(left + 28 * mm, y, str(val))
            y -= 4.5 * mm
        y -= 2 * mm

        c_tgl = 21 * mm
        c_bukti = 22 * mm
        c_jml = 31 * mm
        c_ur = half - c_tgl - c_bukti - c_jml
        col_w = [c_tgl, c_ur, c_bukti, c_jml, c_tgl, c_ur, c_bukti, c_jml]
        hdrs = ["Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)", "Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)"]

        def draw_t_header(yy: float) -> float:
            c.setStrokeColor(colors.HexColor("#64748B"))
            c.setLineWidth(0.7)
            c.setFillColor(colors.HexColor("#F1F5F9"))
            c.rect(left, yy - 6.5 * mm, half, 6.5 * mm, fill=1, stroke=1)
            c.rect(left + half, yy - 6.5 * mm, half, 6.5 * mm, fill=1, stroke=1)
            c.setFillColor(colors.HexColor("#0F172A"))
            c.setFont("Helvetica-Bold", 9)
            c.drawCentredString(left + half / 2, yy - 4.6 * mm, "PENERIMAAN")
            c.drawCentredString(left + half + half / 2, yy - 4.6 * mm, "PENGELUARAN")
            yy -= 6.5 * mm

            c.setFillColor(colors.HexColor("#D1D5DB"))
            c.rect(left, yy - 6.5 * mm, usable, 6.5 * mm, fill=1, stroke=1)
            c.setFillColor(colors.HexColor("#0F172A"))
            c.setFont("Helvetica-Bold", 8)
            cx = left
            for idx, h_txt in enumerate(hdrs):
                c.rect(cx, yy - 6.5 * mm, col_w[idx], 6.5 * mm, fill=0, stroke=1)
                c.drawCentredString(cx + col_w[idx] / 2, yy - 4.6 * mm, h_txt)
                cx += col_w[idx]
            return yy - 6.5 * mm

        y = draw_t_header(y)
        l_rows = sheet["penerimaan_rows"]
        r_rows = sheet["pengeluaran_rows"]
        max_rows = max(len(l_rows), len(r_rows), 4)

        for i in range(max_rows):
            lr = l_rows[i] if i < len(l_rows) else None
            rr = r_rows[i] if i < len(r_rows) else None
            l_lines = self._wrap_text(c, lr["uraian"], c_ur - 3 * mm) if lr else [""]
            r_lines = self._wrap_text(c, rr["uraian"], c_ur - 3 * mm) if rr else [""]
            n_lines = max(len(l_lines), len(r_lines), 1)
            row_h = max(6.2 * mm, (n_lines * 3.6 + 2.6) * mm)

            if y - row_h < 34 * mm:
                c.showPage()
                page_counter[0] += 1
                c.setPageSize(F4_LANDSCAPE)
                y = draw_t_header(h - 12 * mm)

            c.setFillColor(colors.HexColor("#F8FAFC") if i % 2 == 1 else colors.white)
            c.rect(left, y - row_h, usable, row_h, fill=1, stroke=0)
            c.setStrokeColor(colors.HexColor("#CBD5E1"))
            c.setLineWidth(0.5)
            cx = left
            for cw in col_w:
                c.rect(cx, y - row_h, cw, row_h, fill=0, stroke=1)
                cx += cw

            c.setFont("Helvetica", 7.5)
            if lr:
                c.setFillColor(colors.HexColor("#0F172A"))
                c.drawString(left + 1.5 * mm, y - 4.2 * mm, lr["tanggal"])
                for li, line in enumerate(l_lines):
                    c.drawString(left + c_tgl + 1.5 * mm, y - (4.2 + li * 3.6) * mm, line)
                c.drawString(left + c_tgl + c_ur + 1.5 * mm, y - 4.2 * mm, str(lr["no_bukti"])[:14])
                j_str = format_accounting(lr["jumlah"])
                c.setFillColor(colors.HexColor("#DC2626") if lr["jumlah"] < 0 else colors.HexColor("#0F172A"))
                c.drawRightString(left + half - 1.5 * mm, y - 4.2 * mm, j_str)

            if rr:
                rx = left + half
                c.setFillColor(colors.HexColor("#0F172A"))
                c.drawString(rx + 1.5 * mm, y - 4.2 * mm, rr["tanggal"])
                for li, line in enumerate(r_lines):
                    c.drawString(rx + c_tgl + 1.5 * mm, y - (4.2 + li * 3.6) * mm, line)
                c.drawString(rx + c_tgl + c_ur + 1.5 * mm, y - 4.2 * mm, str(rr["no_bukti"])[:14])
                j_str = format_accounting(rr["jumlah"])
                c.setFillColor(colors.HexColor("#DC2626") if rr["jumlah"] < 0 else colors.HexColor("#0F172A"))
                c.drawRightString(left + usable - 1.5 * mm, y - 4.2 * mm, j_str)

            y -= row_h

        if y < 56 * mm:
            c.showPage()
            page_counter[0] += 1
            c.setPageSize(F4_LANDSCAPE)
            y = h - 16 * mm

        c.setStrokeColor(colors.HexColor("#1E3A8A"))
        c.setLineWidth(1.4)
        c.line(left, y, left + usable, y)

        lbl_span = c_tgl + c_ur + c_bukti
        sum_specs = [
            ("JUMLAH PENERIMAAN", sheet["jumlah_penerimaan"], "JUMLAH PENGELUARAN", sheet["jumlah_pengeluaran"], False),
            ("SALDO AKHIR", sheet["saldo_akhir"], "SALDO AKHIR", sheet["saldo_akhir"], True),
            ("JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], "JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], True),
        ]
        c.setLineWidth(0.6)
        for ll, lv, rl, rv, red_neg in sum_specs:
            rh = 6 * mm
            c.setStrokeColor(colors.HexColor("#94A3B8"))
            c.setFillColor(colors.white)
            c.rect(left, y - rh, lbl_span, rh, fill=1, stroke=1)
            c.rect(left + lbl_span, y - rh, c_jml, rh, fill=1, stroke=1)
            c.rect(left + half, y - rh, lbl_span, rh, fill=1, stroke=1)
            c.rect(left + half + lbl_span, y - rh, c_jml, rh, fill=1, stroke=1)

            c.setFont("Helvetica-Bold", 8)
            c.setFillColor(colors.HexColor("#0F172A"))
            c.drawString(left + 2 * mm, y - 4.2 * mm, ll)
            c.drawString(left + half + 2 * mm, y - 4.2 * mm, rl)

            c.setFillColor(colors.HexColor("#DC2626") if (red_neg and lv < 0) else colors.HexColor("#0F172A"))
            c.drawRightString(left + half - 1.5 * mm, y - 4.2 * mm, format_accounting(lv))
            c.setFillColor(colors.HexColor("#DC2626") if (red_neg and rv < 0) else colors.HexColor("#0F172A"))
            c.drawRightString(left + usable - 1.5 * mm, y - 4.2 * mm, format_accounting(rv))
            y -= rh

        c.setFillColor(colors.HexColor("#D1D5DB"))
        c.rect(left, y - 3.5 * mm, usable, 3.5 * mm, fill=1, stroke=0)
        y -= 8 * mm
        c.setFillColor(colors.HexColor("#0F172A"))
        c.setFont("Helvetica-Bold", 8.5)
        c.drawString(left + 1 * mm, y, "CATATAN PEMERIKSAAN DATA")
        y -= 4.8 * mm
        for idx, note in enumerate(sheet["catatan_pemeriksaan"]):
            c.setFont("Helvetica-Bold" if idx == 0 else "Helvetica", 8)
            c.drawString(left + 1 * mm, y, note)
            y -= 4.5 * mm

        y -= 6 * mm
        if y < 28 * mm:
            c.showPage()
            page_counter[0] += 1
            c.setPageSize(F4_LANDSCAPE)
            y = h - 20 * mm

        kota = p.get("kabupaten") or p.get("kecamatan") or "Madrasah"
        c1 = left + usable * 0.25
        c2 = left + usable * 0.75
        c.setFont("Helvetica", 8.5)
        c.drawCentredString(c1, y, "Mengetahui,")
        c.drawCentredString(c1, y - 4.2 * mm, "Kepala Madrasah")

        stempel = resolve_asset_path(p.get("stempel_path", ""))
        if stempel and stempel.suffix.lower() in (".png", ".jpg", ".jpeg"):
            try:
                c.drawImage(str(stempel), c1 - 10 * mm, y - 22 * mm, width=18 * mm, height=18 * mm, preserveAspectRatio=True, mask="auto")
            except Exception:
                pass

        c.drawCentredString(c2, y, f"{kota}, {format_tanggal_panjang_id(sheet['closing_date_iso'])}")
        c.drawCentredString(c2, y - 4.2 * mm, "Bendahara")

        c.setFont("Helvetica-Bold", 8.5)
        c.drawCentredString(c1, y - 22 * mm, p.get("nama_kepala") or "( .............................. )")
        c.drawCentredString(c2, y - 22 * mm, p.get("nama_bendahara") or "( .............................. )")

        c.showPage()
        page_counter[0] += 1
        # Kembalikan ke F4 Portrait untuk halaman berikutnya
        c.setPageSize(F4_PORTRAIT)

    def generate_spj_lengkap_pdf(
        self,
        sections: Optional[List[str]] = None,
        include_sptjm: bool = True,
        out_path: Path | None = None,
    ) -> Path:
        dest = out_path or (EXPORT_PDF_DIR / "SPJ_LENGKAP_2026.pdf")
        dest.parent.mkdir(parents=True, exist_ok=True)
        completeness = self.accounting.check_spj_completeness()

        with self.db.connect() as conn:
            profil = dict(conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone() or {})
            pagus = conn.execute("SELECT * FROM pagu_anggaran WHERE tahun = 2026").fetchall()
            pencairans = conn.execute("SELECT * FROM pencairan_dana WHERE status != 'DIBATALKAN' ORDER BY tanggal_pencairan ASC").fetchall()
            alokasis = conn.execute(
                """SELECT a.*, k.nama_kategori,
                          COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) AS realisasi
                   FROM alokasi_anggaran a JOIN kategori_belanja k ON k.id = a.kategori_id"""
            ).fetchall()
            kas_rows = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' ORDER BY tanggal ASC, id ASC").fetchall()
            bank_rows = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' ORDER BY tanggal ASC, id ASC").fetchall()
            pajak_rows = conn.execute(
                """SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
                   FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
                   WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC"""
            ).fetchall()
            trxs = conn.execute(
                """SELECT t.*, k.nama_kategori
                   FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
                   WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC, t.id ASC"""
            ).fetchall()
            kwitansis = conn.execute(
                """SELECT k.*, t.nomor_transaksi, t.metode_pembayaran,
                          COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') AS kode_rekening,
                          (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) AS has_nota
                   FROM kwitansi k
                   JOIN transaksi t ON t.id = k.transaksi_id
                   LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
                   LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
                   WHERE t.status != 'DIBATALKAN' ORDER BY k.tanggal ASC, k.id ASC"""
            ).fetchall()
            notas = conn.execute(
                """SELECT n.*, t.nomor_transaksi
                   FROM nota n JOIN transaksi t ON t.id = n.transaksi_id
                   WHERE t.status != 'DIBATALKAN' ORDER BY n.tanggal ASC, n.id ASC"""
            ).fetchall()
            nota_items_map = {}
            for n in notas:
                nota_items_map[n["transaksi_id"]] = conn.execute(
                    "SELECT * FROM detail_transaksi WHERE transaksi_id = ?", (n["transaksi_id"],)
                ).fetchall()
            doks = conn.execute(
                """SELECT d.*, t.nomor_transaksi, t.tanggal, t.uraian
                   FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id
                   WHERE t.status != 'DIBATALKAN'
                   ORDER BY t.tanggal ASC, d.id ASC"""
            ).fetchall()

        doks_by_trx: dict[int, list] = {}
        for d in doks:
            tid = int(d["transaksi_id"])
            doks_by_trx.setdefault(tid, []).append(d)

        lpj_keys = (
            "COVER_LPJ", "SURAT_PENGANTAR", "SURAT_LAPORAN",
            "BAB_I", "BAB_II", "BAB_III", "PERNYATAAN", "SCAN_PENGAMBILAN",
        )
        appendix_keys = (
            "IDENTITAS", "SPTJM", "PENERIMAAN", "ALOKASI", "REALISASI",
            "BKU", "KAS", "BANK", "PAJAK", "TRANSAKSI",
            "KWITANSI", "DOKUMEN", "NOTA", "PENGESAHAN",
        )
        selected = set(sections or [*lpj_keys, *appendix_keys])
        has_lpj = any(k in selected for k in lpj_keys)
        has_appendix = any(k in selected for k in appendix_keys)

        w, h = F4_PORTRAIT
        left = 18 * mm
        usable = w - 36 * mm
        c = canvas.Canvas(str(dest), pagesize=F4_PORTRAIT)
        page_counter = [1]

        if has_lpj:
            lpj_data = build_lpj_master_data(self.db)
            render_lpj_pages_pdf(c, lpj_data, selected, page_counter)
        else:
            # Page 1 Legacy Cover (bila section Master LPJ tidak dipilih)
            c.setStrokeColor(colors.HexColor("#14532D"))
            c.setLineWidth(2)
            c.rect(12 * mm, 12 * mm, w - 24 * mm, h - 24 * mm)
            logo = resolve_asset_path(profil.get("logo_path", ""))
            if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg"):
                try:
                    c.drawImage(str(logo), w / 2 - 15 * mm, h - 55 * mm, width=30 * mm, height=30 * mm, preserveAspectRatio=True, mask="auto")
                except Exception:
                    pass
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 18)
            c.drawCentredString(w / 2, h - 75 * mm, "SURAT PERTANGGUNGJAWABAN (SPJ)")
            c.setFillColor(colors.black)
            c.setFont("Helvetica-Bold", 14)
            c.drawCentredString(w / 2, h - 87 * mm, "DANA BOS MADRASAH DINIYAH TAHUN ANGGARAN 2026")
            c.setFont("Helvetica-Bold", 13)
            c.drawCentredString(w / 2, h - 195 * mm, (profil.get("nama_madrasah") or "MADRASAH DINIYAH MIFTAHUL ULUM").upper())
            c.setFillColor(colors.HexColor("#475569"))
            c.setFont("Helvetica", 9.5)
            c.drawCentredString(w / 2, 24 * mm, "Ukuran Kertas F4 (215.9mm x 330mm) — BKU Landscape, Kwitansi & Nota Portrait")

            if not completeness["lengkap"]:
                c.setFillColor(colors.HexColor("#FEF3C7"))
                c.rect(24 * mm, h - 140 * mm, w - 48 * mm, 14 * mm, fill=1, stroke=1)
                c.setFillColor(colors.HexColor("#92400E"))
                c.setFont("Helvetica-Bold", 9)
                c.drawCentredString(w / 2, h - 134 * mm, "STATUS KELENGKAPAN: BELUM LENGKAP (LIHAT DAFTAR KEKURANGAN)")
            c.showPage()
            page_counter[0] += 1

        # 1. IDENTITAS
        if "IDENTITAS" in selected:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "1. IDENTITAS MADRASAH & PENGELOLA BOS 2026")
            y -= 8 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 9.5)
            for lbl, key in [
                ("Nama Madrasah", "nama_madrasah"),
                ("Nomor Identitas", "nomor_identitas"),
                ("Alamat", "alamat"),
                ("Desa / Kelurahan", "desa"),
                ("Kecamatan", "kecamatan"),
                ("Kabupaten", "kabupaten"),
                ("Provinsi", "provinsi"),
                ("Kepala Madrasah", "nama_kepala"),
                ("Bendahara BOS", "nama_bendahara"),
                ("Sekretaris", "nama_sekretaris"),
                ("Komite Madrasah", "nama_komite"),
                ("Bank Penampung", "nama_bank"),
                ("Nomor Rekening", "nomor_rekening"),
            ]:
                c.drawString(left, y, lbl)
                c.drawString(left + 48 * mm, y, f": {profil.get(key) or '-'}")
                y -= 6 * mm
            c.showPage()
            page_counter[0] += 1

        # 2. SPTJM
        if "SPTJM" in selected and include_sptjm:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "2. SURAT PERNYATAAN TANGGUNG JAWAB MUTLAK (SPTJM)")
            y -= 10 * mm
            total_cair = sum(float(p["jumlah"] or 0) for p in pencairans)
            total_real = sum(float(t["total_dibayar"] or t["jumlah"] or 0) for t in trxs if t["jenis_transaksi"] == "PENGELUARAN")
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 10)
            c.drawString(left, y, "Yang bertanda tangan di bawah ini:")
            y -= 7 * mm
            c.drawString(left + 6 * mm, y, f"Nama    : {profil.get('nama_kepala') or '..............................'}")
            y -= 6 * mm
            c.drawString(left + 6 * mm, y, f"Jabatan : Kepala {profil.get('nama_madrasah') or 'Madrasah Diniyah Miftahul Ulum'}")
            y -= 10 * mm
            para = (
                f"Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS "
                f"Madrasah Diniyah Tahun Anggaran 2026 sebesar {format_rupiah(total_cair)} dengan total realisasi "
                f"penggunaan sebesar {format_rupiah(total_real)} dan sisa dana sebesar {format_rupiah(total_cair - total_real)}, "
                f"yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah."
            )
            for line in self._wrap_text(c, para, usable, "Helvetica", 10):
                c.drawString(left, y, line)
                y -= 5.5 * mm
            draw_signatures_block(
                c, profil, "2026-12-31", w, y - 16 * mm,
                right_label="Ketua Komite Madrasah,", right_name=profil.get("nama_komite", "")
            )
            c.showPage()
            page_counter[0] += 1

        # 3. PENERIMAAN
        if "PENERIMAAN" in selected:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "3. DOKUMEN PENERIMAAN & PENCAIRAN DANA BOS")
            y -= 7 * mm
            total_pagu = sum(float(pg["pagu"] or 0) for pg in pagus)
            c.setFillColor(colors.black)
            c.setFont("Helvetica-Bold", 9.5)
            c.drawString(left, y, f"Total Pagu Anggaran BOS 2026: {format_rupiah(total_pagu)}")
            y -= 8 * mm
            c.setFont("Helvetica", 9)
            for p in pencairans:
                if y < 30 * mm:
                    c.showPage()
                    page_counter[0] += 1
                    c.setPageSize(F4_PORTRAIT)
                    y = h - 20 * mm
                c.drawString(left, y, f"{format_tanggal_id(p['tanggal_pencairan'])}  |  {p['tahap']}  |  {p['nomor_sp2d']}  |  {format_rupiah(p['jumlah'])}")
                y -= 6 * mm
            c.showPage()
            page_counter[0] += 1

        # 4. ALOKASI & REALISASI
        if "ALOKASI" in selected or "REALISASI" in selected:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "4. ALOKASI & REKAPITULASI REALISASI ANGGARAN")
            y -= 8 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 8.5)
            for a in alokasis:
                if y < 30 * mm:
                    c.showPage()
                    page_counter[0] += 1
                    c.setPageSize(F4_PORTRAIT)
                    y = h - 20 * mm
                sisa = float(a["jumlah_anggaran"] or 0) - float(a["realisasi"] or 0)
                c.drawString(
                    left, y,
                    f"{a['kode_anggaran']} - {str(a['nama_kegiatan'])[:36]} | Anggaran: {format_rupiah(a['jumlah_anggaran'])} | Realisasi: {format_rupiah(a['realisasi'])} | Sisa: {format_rupiah(sisa)}"
                )
                y -= 5.5 * mm
            c.showPage()
            page_counter[0] += 1

        # 5. BUKU KAS UMUM (F4 LANDSCAPE T-ACCOUNT)
        if "BKU" in selected:
            self._draw_bku_t_account_landscape(c, page_counter, profil)

        # Helper ledger portrait
        def render_ledger_portrait(title: str, rows_data: list[dict]):
            c.setPageSize(F4_PORTRAIT)
            yy = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, yy, title)
            yy -= 8 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 8)
            if not rows_data:
                c.drawString(left, yy, "Belum ada catatan pada buku ini.")
            for idx, r in enumerate(rows_data, 1):
                if yy < 28 * mm:
                    c.showPage()
                    page_counter[0] += 1
                    c.setPageSize(F4_PORTRAIT)
                    yy = h - 20 * mm
                c.drawString(
                    left, yy,
                    f"{idx}. {format_tanggal_id(r['tanggal'])} | {str(r['nomor_bukti'])[:16]} | {str(r['uraian'])[:32]} | +{format_rupiah(r['penerimaan'])} | -{format_rupiah(r['pengeluaran'])} | Saldo: {format_rupiah(r['saldo'])}"
                )
                yy -= 5.2 * mm
            c.showPage()
            page_counter[0] += 1

        if "KAS" in selected:
            render_ledger_portrait("6. BUKU PEMBANTU KAS TUNAI", [dict(r) for r in kas_rows])
        if "BANK" in selected:
            render_ledger_portrait("7. BUKU PEMBANTU BANK", [dict(r) for r in bank_rows])
        if "PAJAK" in selected:
            s = 0.0
            mapped_pajak = []
            for p in pajak_rows:
                setor = float(p["jumlah_pajak"]) if p["status_pembayaran"] == "SUDAH_SETOR" else 0.0
                s += float(p["jumlah_pajak"]) - setor
                mapped_pajak.append({
                    "tanggal": p["tanggal"],
                    "nomor_bukti": p["nomor_bukti_setor"] or p["nomor_transaksi"],
                    "uraian": f"{p['jenis_pajak']} ({p['tarif']}%) - {p['uraian']}",
                    "penerimaan": float(p["jumlah_pajak"]),
                    "pengeluaran": setor,
                    "saldo": s,
                })
            render_ledger_portrait("8. BUKU PEMBANTU PAJAK", mapped_pajak)

        # 9. TRANSAKSI
        if "TRANSAKSI" in selected:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "9. REKAPITULASI TRANSAKSI KEUANGAN")
            y -= 8 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 8)
            for idx, t in enumerate(trxs, 1):
                if y < 28 * mm:
                    c.showPage()
                    page_counter[0] += 1
                    c.setPageSize(F4_PORTRAIT)
                    y = h - 20 * mm
                c.drawString(
                    left, y,
                    f"{idx}. {format_tanggal_id(t['tanggal'])} | {t['nomor_transaksi']} | {str(t['uraian'])[:36]} | {t['metode_pembayaran']} | {format_rupiah(t['total_dibayar'] or t['jumlah'])}"
                )
                y -= 5.2 * mm
            c.showPage()
            page_counter[0] += 1

        def draw_dokumen_page_like_kwitansi(d: dict):
            c.setPageSize(F4_PORTRAIT)
            m = 12 * mm
            outer_w = w - 2 * m
            outer_h = h - 2 * m
            inner_m = 2.5 * mm
            box_x = m + inner_m
            box_w = outer_w - 2 * inner_m

            def draw_frame_header(suffix: str = ""):
                c.saveState()
                c.setStrokeColor(colors.HexColor("#1E293B"))
                c.setLineWidth(0.9)
                c.setDash([6, 2.5, 1.5, 2.5])
                c.rect(m, m, outer_w, outer_h, stroke=1, fill=0)
                c.restoreState()

                hdr_h = 15.5 * mm
                hdr_top = h - m - inner_m
                hdr_bot = hdr_top - hdr_h
                c.saveState()
                c.setStrokeColor(colors.HexColor("#1E293B"))
                c.setLineWidth(0.85)
                c.rect(box_x, hdr_bot, box_w, hdr_h, stroke=1, fill=0)
                c.restoreState()

                jenis_lbl = str(d.get("jenis_dokumen") or "DOKUMEN PENDUKUNG").replace("_", " ")
                c.setFillColor(colors.HexColor("#0F172A"))
                c.setFont("Times-Bold", 13)
                c.drawString(box_x + 4 * mm, hdr_top - 6.5 * mm, f"DOKUMEN PENDUKUNG{suffix}")
                c.setFillColor(colors.HexColor("#334155"))
                c.setFont("Helvetica", 8.5)
                uraian_sub = f" - {str(d.get('uraian') or '')[:58]}" if d.get("uraian") else ""
                c.drawString(box_x + 4 * mm, hdr_top - 12 * mm, f"{jenis_lbl}{uraian_sub}")

                c.setFillColor(colors.HexColor("#0F172A"))
                c.setFont("Times-Italic", 9.5)
                c.drawRightString(box_x + box_w - 4 * mm, hdr_top - 6 * mm, f"Tgl. {format_tanggal_id(d.get('tanggal') or '')}")
                c.drawRightString(box_x + box_w - 4 * mm, hdr_top - 11.5 * mm, f"Ref: {d.get('nomor_transaksi') or '-'}")

                body_top = hdr_bot - 2.2 * mm
                body_bot = m + inner_m
                body_h = body_top - body_bot
                c.saveState()
                c.setStrokeColor(colors.HexColor("#1E293B"))
                c.setLineWidth(0.85)
                c.rect(box_x, body_bot, box_w, body_h, stroke=1, fill=0)
                c.restoreState()
                return box_x + 4 * mm, body_bot + 4 * mm, box_w - 8 * mm, body_h - 8 * mm

            fp = resolve_asset_path(d["lokasi_file"])
            if fp and fp.suffix.lower() in (".png", ".jpg", ".jpeg"):
                cx, cy, cw, ch = draw_frame_header()
                try:
                    c.drawImage(str(fp), cx, cy, width=cw, height=ch, preserveAspectRatio=True, anchor="c", mask="auto")
                except Exception:
                    c.setFillColor(colors.HexColor("#334155"))
                    c.setFont("Helvetica-Oblique", 9.5)
                    c.drawCentredString(w / 2, h / 2, f"File gambar tidak dapat dimuat: {d.get('nama_file') or '-'}")
                c.showPage()
                page_counter[0] += 1
                return

            if fp and fp.suffix.lower() == ".pdf":
                rendered_pdf = False
                try:
                    from PySide6.QtPdf import QPdfDocument
                    from PySide6.QtCore import QSize
                    import tempfile
                    qpdf = QPdfDocument(None)
                    qpdf.load(str(fp))
                    pc = qpdf.pageCount()
                    if pc > 0:
                        for pi in range(pc):
                            pts = qpdf.pagePointSize(pi)
                            scale_dpi = 2.0
                            img_w = max(100, int(pts.width() * scale_dpi))
                            img_h = max(100, int(pts.height() * scale_dpi))
                            qimg = qpdf.render(pi, QSize(img_w, img_h))
                            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
                                tmp_png = Path(tf.name)
                            try:
                                qimg.save(str(tmp_png), "PNG")
                                sfx = f" (Hal. {pi + 1}/{pc})" if pc > 1 else ""
                                cx, cy, cw, ch = draw_frame_header(sfx)
                                c.drawImage(str(tmp_png), cx, cy, width=cw, height=ch, preserveAspectRatio=True, anchor="c")
                                c.showPage()
                                page_counter[0] += 1
                                rendered_pdf = True
                            finally:
                                tmp_png.unlink(missing_ok=True)
                    qpdf.close()
                except Exception:
                    rendered_pdf = False
                if rendered_pdf:
                    return

            cx, cy, cw, ch = draw_frame_header()
            c.setFillColor(colors.HexColor("#334155"))
            c.setFont("Helvetica", 10)
            c.drawCentredString(w / 2, h / 2 + 6 * mm, f"Lampiran Dokumen: {d.get('nama_file') or '-'}")
            if d.get("keterangan"):
                c.setFont("Helvetica", 9)
                c.drawCentredString(w / 2, h / 2 - 2 * mm, f"Keterangan: {d.get('keterangan')}")
            c.showPage()
            page_counter[0] += 1

        # 10. SEMUA KWITANSI PEMBAYARAN & DOKUMEN PENDUKUNG BERURUTAN SESUAI TANGGAL (F4 PORTRAIT - TANPA KOP LEMBAGA)
        rendered_dok_ids: set[int] = set()
        if "KWITANSI" in selected:
            c.setPageSize(F4_PORTRAIT)
            if not kwitansis:
                y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
                c.setFillColor(colors.HexColor("#14532D"))
                c.setFont("Helvetica-Bold", 12)
                c.drawString(left, y, "10. LAMPIRAN SEMUA KWITANSI PEMBAYARAN (F4 PORTRAIT)")
                c.setFillColor(colors.HexColor("#64748B"))
                c.setFont("Helvetica-Oblique", 9.5)
                c.drawString(left, y - 10 * mm, "Belum ada kwitansi yang diterbitkan.")
                c.showPage()
                page_counter[0] += 1
            else:
                for row in kwitansis:
                    c.setPageSize(F4_PORTRAIT)
                    draw_kwitansi_form(c, dict(row), profil, w, h - 12 * mm)
                    c.showPage()
                    page_counter[0] += 1

                    if "DOKUMEN" in selected:
                        for d in doks_by_trx.get(int(row["transaksi_id"]), []):
                            rendered_dok_ids.add(int(d["id"]))
                            draw_dokumen_page_like_kwitansi(dict(d))

        # 11. DOKUMEN PENDUKUNG YANG BELUM MEMILIKI KWITANSI (ATAU JIKA KWITANSI TIDAK DICENTANG), BERURUTAN PER TANGGAL
        if "DOKUMEN" in selected:
            remaining_doks = [d for d in doks if int(d["id"]) not in rendered_dok_ids]
            if remaining_doks:
                for d in remaining_doks:
                    rendered_dok_ids.add(int(d["id"]))
                    draw_dokumen_page_like_kwitansi(dict(d))
            elif not rendered_dok_ids:
                c.setPageSize(F4_PORTRAIT)
                c.setFillColor(colors.HexColor("#334155"))
                c.setFont("Helvetica-Oblique", 9.5)
                c.drawString(12 * mm, h - 18 * mm, "Belum ada dokumen bukti pendukung yang diunggah.")
                c.showPage()
                page_counter[0] += 1

        # 12. SEMUA NOTA PEMBELIAN (F4 PORTRAIT - TANPA WARNA HIJAU)
        if "NOTA" in selected:
            c.setPageSize(F4_PORTRAIT)
            if not notas:
                y = draw_kop_madrasah(c, profil, w, h - 14 * mm, monochrome=True)
                c.setFillColor(colors.HexColor("#0F172A"))
                c.setFont("Helvetica-Bold", 12)
                c.drawString(left, y, "12. LAMPIRAN SEMUA NOTA PEMBELIAN (F4 PORTRAIT)")
                c.setFillColor(colors.HexColor("#64748B"))
                c.setFont("Helvetica-Oblique", 9.5)
                c.drawString(left, y - 10 * mm, "Belum ada salinan nota pembelian.")
                c.showPage()
                page_counter[0] += 1
            else:
                for n in notas:
                    c.setPageSize(F4_PORTRAIT)
                    y = draw_kop_madrasah(c, profil, w, h - 14 * mm, monochrome=True)
                    c.setFillColor(colors.HexColor("#334155"))
                    c.setFont("Helvetica-Bold", 8)
                    c.drawCentredString(w / 2, y, "SALINAN RINCIAN TRANSAKSI INTERNAL APLIKASI (BUKAN PENGGANTI NOTA ASLI PEMASOK)")
                    y -= 7 * mm
                    c.setFillColor(colors.HexColor("#0F172A"))
                    c.setFont("Helvetica-Bold", 12.5)
                    c.drawCentredString(w / 2, y, "RINCIAN NOTA PEMBELIAN")
                    y -= 8 * mm

                    c.setFillColor(colors.black)
                    c.setFont("Helvetica", 9)
                    c.drawString(left, y, f"Pemasok / Toko : {n['nama_toko']}")
                    c.drawString(w / 2, y, f"Nomor Nota     : {n['nomor_nota']}")
                    y -= 5 * mm
                    c.drawString(left, y, f"Alamat Toko    : {n['alamat_toko'] or '-'}")
                    c.drawString(w / 2, y, f"Tanggal        : {format_tanggal_id(n['tanggal'])}")
                    y -= 5 * mm
                    c.drawString(left, y, f"Pembeli        : {n['nama_pembeli']}")
                    c.drawString(w / 2, y, f"Ref. Transaksi : {n['nomor_transaksi']}")
                    y -= 8 * mm

                    c.setFillColor(colors.HexColor("#E2E8F0"))
                    c.setStrokeColor(colors.HexColor("#334155"))
                    c.setLineWidth(0.75)
                    c.rect(left, y - 6 * mm, usable, 7 * mm, fill=1, stroke=1)
                    c.setFillColor(colors.HexColor("#0F172A"))
                    c.setFont("Helvetica-Bold", 8.5)
                    c.drawString(left + 2 * mm, y - 4 * mm, "No")
                    c.drawString(left + 12 * mm, y - 4 * mm, "Nama Barang / Jasa")
                    c.drawRightString(left + 110 * mm, y - 4 * mm, "Vol / Sat")
                    c.drawRightString(left + 142 * mm, y - 4 * mm, "Harga Satuan")
                    c.drawRightString(w - 20 * mm, y - 4 * mm, "Subtotal")
                    y -= 7 * mm

                    items = nota_items_map.get(n["transaksi_id"], [])
                    c.setFillColor(colors.black)
                    c.setFont("Helvetica", 8.5)
                    for idx, it in enumerate(items, 1):
                        if y < 55 * mm:
                            c.showPage()
                            page_counter[0] += 1
                            c.setPageSize(F4_PORTRAIT)
                            y = h - 20 * mm
                        c.drawString(left + 2 * mm, y - 4 * mm, str(idx))
                        c.drawString(left + 12 * mm, y - 4 * mm, str(it["nama_barang"])[:42])
                        c.drawRightString(left + 110 * mm, y - 4 * mm, f"{it['volume']} {it['satuan']}")
                        c.drawRightString(left + 142 * mm, y - 4 * mm, format_rupiah(it["harga_satuan"]))
                        c.drawRightString(w - 20 * mm, y - 4 * mm, format_rupiah(it["subtotal"]))
                        y -= 6 * mm

                    y -= 6 * mm
                    c.setFont("Helvetica", 9)
                    c.drawRightString(w - 20 * mm, y, f"Subtotal: {format_rupiah(n['subtotal'])}   |   Diskon: {format_rupiah(n['diskon'])}   |   Pajak: {format_rupiah(n['pajak'])}")
                    y -= 6 * mm
                    c.setFillColor(colors.HexColor("#0F172A"))
                    c.setFont("Helvetica-Bold", 10.5)
                    c.drawRightString(w - 20 * mm, y, f"TOTAL: {format_rupiah(n['total'])}")

                    y -= 14 * mm
                    c.setFillColor(colors.black)
                    c.setFont("Helvetica", 9)
                    c.drawCentredString(left + 35 * mm, y, "Penjual / Toko,")
                    c.drawCentredString(w - left - 35 * mm, y, "Pembeli / Bendahara,")
                    y -= 18 * mm
                    c.setFont("Helvetica-Bold", 9)
                    c.drawCentredString(left + 35 * mm, y, n["nama_toko"])
                    c.drawCentredString(w - left - 35 * mm, y, n["nama_pembeli"])

                    c.showPage()
                    page_counter[0] += 1

        # 13. DAFTAR KEKURANGAN
        if not completeness["lengkap"] and (has_appendix or not has_lpj):
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#B91C1C"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "DAFTAR KEKURANGAN KELENGKAPAN SPJ")
            y -= 8 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 9)
            for m in completeness["missing_profil"]:
                c.drawString(left, y, f"- {m}")
                y -= 5.5 * mm
            for iss in completeness["issues"]:
                if y < 28 * mm:
                    c.showPage()
                    page_counter[0] += 1
                    c.setPageSize(F4_PORTRAIT)
                    y = h - 20 * mm
                c.drawString(left, y, f"- {iss['nomor_transaksi']} ({format_tanggal_id(iss['tanggal'])}): {', '.join(iss['kekurangan'])}")
                y -= 5.5 * mm
            c.showPage()
            page_counter[0] += 1

        # 14. LEMBAR PENGESAHAN
        if "PENGESAHAN" in selected:
            c.setPageSize(F4_PORTRAIT)
            y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
            c.setFillColor(colors.HexColor("#14532D"))
            c.setFont("Helvetica-Bold", 12)
            c.drawString(left, y, "LEMBAR PENGESAHAN SPJ BOS TAHUN 2026")
            draw_signatures_block(
                c, profil, "2026-12-31", w, y - 20 * mm,
                right_label="Ketua Komite Madrasah,", right_name=profil.get("nama_komite", "")
            )
            c.showPage()

        c.save()
        return dest
