from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from config.settings import EXPORT_PDF_DIR, KWITANSI_DIR, NOTA_DIR
from database.database import DatabaseManager
from services.accounting_service import AccountingService
from services.formatting import (
    format_accounting,
    format_rupiah,
    format_rupiah_kwitansi,
    format_tanggal_id,
    format_tanggal_panjang_id,
    format_tanggal_slash,
)
from templates.kop_surat import draw_kop_madrasah, draw_signatures_block, resolve_asset_path

F4_SIZE = (215 * mm, 330 * mm)
THERMAL_58 = (58 * mm, 220 * mm)
THERMAL_80 = (80 * mm, 240 * mm)


def get_pagesize(ukuran: str):
    if ukuran == "F4":
        return F4_SIZE
    if ukuran == "THERMAL_58":
        return THERMAL_58
    if ukuran == "THERMAL_80":
        return THERMAL_80
    return A4


def _wrap_canvas_text(c: canvas.Canvas, text: str, max_w: float, font_name: str, font_size: float) -> list[str]:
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


def draw_slanted_blue_stripe_box(
    c: canvas.Canvas,
    x: float,
    box_y: float,
    w: float,
    h: float,
    skew: float = 2.5 * mm,
):
    """Draw a slanted parallelogram filled with thin horizontal blue stripes (#2563EB)."""
    c.saveState()
    p = c.beginPath()
    p.moveTo(x, box_y)
    p.lineTo(x + w, box_y)
    p.lineTo(x + w + skew, box_y + h)
    p.lineTo(x + skew, box_y + h)
    p.close()
    c.clipPath(p, stroke=0, fill=0)

    c.setStrokeColor(colors.HexColor("#2563EB"))
    c.setLineWidth(0.75)
    ly = box_y + 0.6 * mm
    step = 0.85 * mm
    while ly <= box_y + h - 0.2 * mm:
        c.line(x - 1 * mm, ly, x + w + skew + 1 * mm, ly)
        ly += step
    c.restoreState()

    c.saveState()
    c.setStrokeColor(colors.HexColor("#2563EB"))
    c.setLineWidth(0.8)
    c.line(x + skew, box_y + h, x + w + skew, box_y + h)
    c.line(x, box_y, x + w, box_y)
    c.restoreState()


def draw_kwitansi_form(
    c: canvas.Canvas,
    row: dict,
    profil: dict,
    page_width: float,
    start_top_y: float,
    margin: float = 12 * mm,
) -> float:
    """Render Kwitansi sesuai format resmi tanpa Kop Lembaga. Mengembalikan Y bawah bingkai."""
    outer_w = page_width - 2 * margin
    inner_m = 2.5 * mm
    box_x = margin + inner_m
    box_w = outer_w - 2 * inner_m

    lbl_x = box_x + 4.5 * mm
    col_x = box_x + 44 * mm
    val_x = box_x + 48 * mm
    val_w = box_w - 54 * mm

    raw_uraian = str(row.get("untuk_pembayaran") or "")
    has_nota = int(row.get("has_nota") or 0) > 0
    show_nota_line = has_nota and ("nota" not in raw_uraian.lower())

    u_lines = _wrap_canvas_text(c, raw_uraian, val_w - 2 * mm, "Helvetica", 9.5)
    t_lines = _wrap_canvas_text(c, f":  {row.get('jumlah_terbilang') or ''}", val_w - 6 * mm, "Helvetica-Oblique", 9.5)

    uraian_h = max(6 * mm, len(u_lines) * 4.6 * mm)
    row3_h = uraian_h + (8 * mm if show_nota_line else 4 * mm)
    terbilang_h = max(7 * mm, len(t_lines) * 4.5 * mm + 2.5 * mm)

    hdr_box_h = 15.5 * mm
    gap_boxes = 2.2 * mm
    body_box_h = 5 * mm + 9.5 * mm + (terbilang_h + 3.5 * mm) + row3_h + 12 * mm + 32 * mm
    outer_h = 2 * inner_m + hdr_box_h + gap_boxes + body_box_h

    # 1. Bingkai luar garis putus-titik (- . - .) TANPA KOP LEMBAGA
    c.saveState()
    c.setStrokeColor(colors.HexColor("#1E293B"))
    c.setLineWidth(0.9)
    c.setDash([6, 2.5, 1.5, 2.5])
    c.rect(margin, start_top_y - outer_h, outer_w, outer_h, stroke=1, fill=0)
    c.restoreState()

    # 2. Header Box: KWITANSI + No. + Kode :
    hdr_top = start_top_y - inner_m
    hdr_bot = hdr_top - hdr_box_h
    c.saveState()
    c.setStrokeColor(colors.HexColor("#1E293B"))
    c.setLineWidth(0.85)
    c.rect(box_x, hdr_bot, box_w, hdr_box_h, stroke=1, fill=0)
    c.restoreState()

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Times-Bold", 22)
    c.drawCentredString(box_x + box_w / 2.0, hdr_bot + 4.8 * mm, "KWITANSI")

    right_meta_x = box_x + box_w - 50 * mm
    c.setFont("Times-Italic", 10)
    c.drawString(right_meta_x, hdr_top - 5.8 * mm, f"No. {row.get('nomor_kwitansi') or '-'}")
    c.drawString(right_meta_x, hdr_top - 11.2 * mm, f"Kode : {row.get('kode_rekening') or ''}")

    # 3. Body Box
    body_top = hdr_bot - gap_boxes
    body_bot = body_top - body_box_h
    c.saveState()
    c.setStrokeColor(colors.HexColor("#1E293B"))
    c.setLineWidth(0.85)
    c.rect(box_x, body_bot, box_w, body_box_h, stroke=1, fill=0)
    c.restoreState()

    y = body_top - 7 * mm

    # Row 1: Telah diterima dari
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-BoldOblique", 9.5)
    c.drawString(lbl_x, y, "Telah diterima dari")
    c.setFont("Helvetica", 9.5)
    c.drawString(col_x, y, f":  {row.get('diterima_dari') or '-'}")
    c.setLineWidth(0.75)
    c.setStrokeColor(colors.HexColor("#0F172A"))
    c.line(col_x, y - 1.5 * mm, col_x + val_w - 3 * mm, y - 1.5 * mm)
    y -= 9.5 * mm

    # Row 2: Uang sejumlah (parallelogram garis biru horizontal)
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-BoldOblique", 9.5)
    c.drawString(lbl_x, y, "Uang sejumlah")
    stripe_top = y + 3.6 * mm
    stripe_bot = stripe_top - terbilang_h
    draw_slanted_blue_stripe_box(c, col_x - 1.5 * mm, stripe_bot, val_w - 1.5 * mm, terbilang_h, 2.5 * mm)
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Oblique", 9.5)
    for idx, line in enumerate(t_lines):
        c.drawString(col_x + 1.5 * mm, y - idx * 4.5 * mm, line)
    y -= terbilang_h + 3.5 * mm

    # Row 3: Untuk pembayaran
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-BoldOblique", 9.5)
    c.drawString(lbl_x, y, "Untuk pembayaran")
    c.setFont("Helvetica", 9.5)
    c.drawString(col_x, y, ":")
    for idx, line in enumerate(u_lines):
        c.drawString(val_x, y - idx * 4.6 * mm, line)
    if show_nota_line:
        c.drawString(val_x, y - len(u_lines) * 4.6 * mm - 1.5 * mm, "Nota Terlampir")
    y -= row3_h

    # Row 4: Nominal (parallelogram lebih pendek garis biru horizontal)
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-BoldOblique", 9.5)
    c.drawString(lbl_x, y, "Nominal")
    draw_slanted_blue_stripe_box(c, col_x - 1.5 * mm, y - 2.0 * mm, 48 * mm, 7 * mm, 2.5 * mm)
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-BoldOblique", 10)
    c.drawString(col_x + 1.5 * mm, y, f":  {format_rupiah_kwitansi(row.get('jumlah_angka'))}")
    y -= 12 * mm

    # Row 5: Tanda Tangan 3 Kolom (Kepala Madin, Bendahara BOS, Penerima)
    kota = profil.get("kabupaten") or profil.get("kecamatan") or "Madrasah"
    tgl_slash = format_tanggal_slash(row.get("tanggal") or "")
    sig_col_w = (box_w - 8 * mm) / 3.0
    c1 = box_x + 4 * mm + sig_col_w / 2.0
    c2 = c1 + sig_col_w
    c3 = c2 + sig_col_w

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica", 9)
    c.drawCentredString(c1, y, "Menyetujui,")
    c.drawCentredString(c1, y - 4.2 * mm, "Kepala Madin,")

    c.drawCentredString(c2, y, f"{kota}, {tgl_slash}")
    c.drawCentredString(c2, y - 4.2 * mm, "Bendahara BOS,")

    c.drawCentredString(c3, y, f"{kota}, {tgl_slash}")
    c.drawCentredString(c3, y - 4.2 * mm, "Penerima")

    name_y = y - 22 * mm
    c.setFont("Helvetica-Bold", 9)
    c.setStrokeColor(colors.HexColor("#0F172A"))
    c.setLineWidth(0.75)

    n1 = str(profil.get("nama_kepala") or "..............................").upper()
    n2 = str(profil.get("nama_bendahara") or "..............................").upper()
    has_penerima = bool(row.get("nama_penerima"))
    n3 = str(row.get("nama_penerima")).upper() if has_penerima else "____________________"

    for cx, name_txt, do_ul in ((c1, n1, True), (c2, n2, True), (c3, n3, has_penerima)):
        c.drawCentredString(cx, name_y, name_txt)
        if do_ul:
            nw = c.stringWidth(name_txt, "Helvetica-Bold", 9)
            c.line(cx - nw / 2.0, name_y - 1.1 * mm, cx + nw / 2.0, name_y - 1.1 * mm)

    return start_top_y - outer_h


class PdfGenerator:
    def __init__(self, db: DatabaseManager):
        self.db = db

    def generate_kwitansi_pdf(self, kwitansi_id: int, out_path: Path | None = None) -> Path:
        with self.db.connect() as conn:
            row = conn.execute(
                """SELECT k.*, t.nomor_transaksi, t.metode_pembayaran,
                          COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') AS kode_rekening,
                          (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) AS has_nota
                   FROM kwitansi k
                   JOIN transaksi t ON t.id = k.transaksi_id
                   LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
                   LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
                   WHERE k.id = ?""",
                (kwitansi_id,),
            ).fetchone()
            if not row:
                raise ValueError("Kwitansi tidak ditemukan.")
            profil = dict(conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone() or {})

        pagesize = get_pagesize(row["ukuran_kertas"] or "A4")
        w, h = pagesize
        dest = out_path or (KWITANSI_DIR / f"kwitansi_{row['id']}.pdf")
        dest.parent.mkdir(parents=True, exist_ok=True)

        c = canvas.Canvas(str(dest), pagesize=pagesize)
        draw_kwitansi_form(c, dict(row), profil, w, h - 12 * mm)
        c.showPage()
        c.save()
        return dest

    def generate_nota_pdf(self, nota_id: int, out_path: Path | None = None) -> Path:
        with self.db.connect() as conn:
            row = conn.execute(
                """SELECT n.*, t.nomor_transaksi FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE n.id = ?""",
                (nota_id,),
            ).fetchone()
            if not row:
                raise ValueError("Nota tidak ditemukan.")
            items = conn.execute("SELECT * FROM detail_transaksi WHERE transaksi_id = ?", (row["transaksi_id"],)).fetchall()
            profil = dict(conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone() or {})

        ukuran = row["ukuran_kertas"] or "A4"
        pagesize = get_pagesize(ukuran)
        w, h = pagesize
        dest = out_path or (NOTA_DIR / f"nota_{row['id']}.pdf")
        dest.parent.mkdir(parents=True, exist_ok=True)
        c = canvas.Canvas(str(dest), pagesize=pagesize)

        if ukuran in ("THERMAL_58", "THERMAL_80"):
            m = 4 * mm
            y = h - 8 * mm
            c.setFont("Helvetica-Bold", 8.5)
            c.drawCentredString(w / 2, y, row["nama_toko"])
            y -= 4 * mm
            c.setFillColor(colors.HexColor("#B45309"))
            c.setFont("Helvetica-Bold", 6.5)
            c.drawCentredString(w / 2, y, "[SALINAN TRANSAKSI INTERNAL APLIKASI]")
            y -= 5 * mm
            c.setFillColor(colors.black)
            c.setFont("Helvetica", 7)
            c.drawString(m, y, f"No: {row['nomor_nota']}  ({format_tanggal_id(row['tanggal'])})")
            y -= 5 * mm
            for it in items:
                c.drawString(m, y, f"{it['nama_barang'][:24]}")
                y -= 3.5 * mm
                c.drawString(m, y, f"{it['volume']} {it['satuan']} x {format_rupiah(it['harga_satuan'])}")
                c.drawRightString(w - m, y, format_rupiah(it["subtotal"]))
                y -= 4.5 * mm
            c.setFont("Helvetica-Bold", 8)
            c.drawString(m, y - 2 * mm, "TOTAL")
            c.drawRightString(w - m, y - 2 * mm, format_rupiah(row["total"]))
            c.showPage()
            c.save()
            return dest

        y = draw_kop_madrasah(c, profil, w, h - 14 * mm, monochrome=True)
        left = 18 * mm
        c.setFillColor(colors.HexColor("#334155"))
        c.setFont("Helvetica-Bold", 8)
        c.drawCentredString(w / 2, y, "SALINAN RINCIAN TRANSAKSI INTERNAL APLIKASI (LAMPIRKAN NOTA ASLI PEMASOK)")
        y -= 7 * mm
        c.setFillColor(colors.HexColor("#0F172A"))
        c.setFont("Helvetica-Bold", 12)
        c.drawCentredString(w / 2, y, "RINCIAN NOTA PEMBELIAN")
        y -= 8 * mm

        c.setFillColor(colors.black)
        c.setFont("Helvetica", 9)
        c.drawString(left, y, f"Toko / Pemasok : {row['nama_toko']}")
        c.drawString(w / 2, y, f"No. Nota : {row['nomor_nota']}")
        y -= 5 * mm
        c.drawString(left, y, f"Pembeli        : {row['nama_pembeli']}")
        c.drawString(w / 2, y, f"Tanggal  : {format_tanggal_id(row['tanggal'])}")
        y -= 8 * mm

        c.setFillColor(colors.HexColor("#E2E8F0"))
        c.setStrokeColor(colors.HexColor("#334155"))
        c.setLineWidth(0.75)
        c.rect(left, y - 6 * mm, w - 36 * mm, 7 * mm, fill=1, stroke=1)
        c.setFillColor(colors.HexColor("#0F172A"))
        c.setFont("Helvetica-Bold", 8.5)
        c.drawString(left + 2 * mm, y - 4 * mm, "No")
        c.drawString(left + 12 * mm, y - 4 * mm, "Nama Barang")
        c.drawRightString(left + 115 * mm, y - 4 * mm, "Vol / Sat")
        c.drawRightString(left + 145 * mm, y - 4 * mm, "Harga")
        c.drawRightString(w - 20 * mm, y - 4 * mm, "Subtotal")
        y -= 7 * mm

        c.setFillColor(colors.black)
        c.setFont("Helvetica", 8.5)
        for idx, it in enumerate(items, 1):
            c.drawString(left + 2 * mm, y - 4 * mm, str(idx))
            c.drawString(left + 12 * mm, y - 4 * mm, str(it["nama_barang"])[:42])
            c.drawRightString(left + 115 * mm, y - 4 * mm, f"{it['volume']} {it['satuan']}")
            c.drawRightString(left + 145 * mm, y - 4 * mm, format_rupiah(it["harga_satuan"]))
            c.drawRightString(w - 20 * mm, y - 4 * mm, format_rupiah(it["subtotal"]))
            y -= 6 * mm

        y -= 6 * mm
        c.setFont("Helvetica-Bold", 10)
        c.drawRightString(w - 20 * mm, y, f"TOTAL: {format_rupiah(row['total'])}")
        c.showPage()
        c.save()
        return dest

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

    def generate_buku_kas_pdf(
        self,
        jenis_buku: str,
        judul: str,
        out_path: Path | None = None,
        mode: str = "TAHUNAN",
        bulan: str = "",
        tanggal: str = "",
    ) -> Path:
        if jenis_buku == "BKU":
            sheet = AccountingService(self.db).get_bku_sheet_data(mode=mode, bulan=bulan, tanggal=tanggal)
            p = sheet["profil"] or {}
            pagesize = landscape(A4)
            w, h = pagesize
            dest = out_path or (EXPORT_PDF_DIR / "BKU_2026.pdf")
            dest.parent.mkdir(parents=True, exist_ok=True)
            c = canvas.Canvas(str(dest), pagesize=pagesize)

            left = 10 * mm
            usable = w - 20 * mm
            half = usable / 2.0
            y = h - 10 * mm

            # Top Title Bar
            c.setFillColor(colors.HexColor("#E2E8F0"))
            c.rect(left, y - 8 * mm, usable, 8 * mm, fill=1, stroke=0)
            c.setFillColor(colors.HexColor("#0F172A"))
            c.setFont("Helvetica-Bold", 13)
            c.drawCentredString(w / 2, y - 5.8 * mm, "BUKU KAS UMUM")
            y -= 12 * mm

            # Metadata block (5 lines)
            alamat_full = ", ".join(x for x in [p.get("alamat", ""), f"Desa {p['desa']}" if p.get("desa") else ""] if x) or "-"
            meta_rows = [
                ("Nama Sekolah", p.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum"),
                ("Alamat", alamat_full),
                ("Kecamatan", p.get("kecamatan") or "-"),
                ("Kabupaten", p.get("kabupaten") or "-"),
                ("Bulan", sheet["periode_label"]),
            ]
            for lbl, val in meta_rows:
                c.setFont("Helvetica-Bold", 8.5)
                c.drawString(left, y, lbl)
                c.setFont("Helvetica", 8.5)
                c.drawString(left + 28 * mm, y, str(val))
                y -= 4.5 * mm
            y -= 2 * mm

            c_tgl = 20 * mm
            c_bukti = 21 * mm
            c_jml = 29 * mm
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

                if y - row_h < 36 * mm:
                    c.showPage()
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

            # Summary rows
            if y < 56 * mm:
                c.showPage()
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

            # Gray divider + CATATAN PEMERIKSAAN DATA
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
                y = h - 20 * mm

            # 2-column Signature block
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
            c.save()
            return dest

        with self.db.connect() as conn:
            profil = dict(conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone() or {})
            if jenis_buku == "PAJAK":
                raw = conn.execute(
                    """SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
                       FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
                       WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC"""
                ).fetchall()
                rows = []
                s = 0.0
                for r in raw:
                    setor = float(r["jumlah_pajak"]) if r["status_pembayaran"] == "SUDAH_SETOR" else 0.0
                    s += float(r["jumlah_pajak"]) - setor
                    rows.append(
                        {
                            "tanggal": r["tanggal"],
                            "nomor_bukti": r["nomor_bukti_setor"] or r["nomor_transaksi"],
                            "uraian": f"{r['jenis_pajak']} ({r['tarif']}%) - {r['uraian']}",
                            "penerimaan": float(r["jumlah_pajak"]),
                            "pengeluaran": setor,
                            "saldo": s,
                        }
                    )
            else:
                rows = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT * FROM buku_kas WHERE jenis_buku = ? ORDER BY tanggal ASC, id ASC", (jenis_buku,)
                    ).fetchall()
                ]

        w, h = A4
        dest = out_path or (EXPORT_PDF_DIR / f"{jenis_buku}_2026.pdf")
        dest.parent.mkdir(parents=True, exist_ok=True)
        c = canvas.Canvas(str(dest), pagesize=A4)

        y = draw_kop_madrasah(c, profil, w, h - 14 * mm)
        left = 18 * mm
        c.setFillColor(colors.HexColor("#14532D"))
        c.setFont("Helvetica-Bold", 11)
        c.drawCentredString(w / 2, y, judul.upper())
        y -= 8 * mm

        def draw_tbl_header(yy):
            c.setFillColor(colors.HexColor("#14532D"))
            c.rect(left, yy - 6 * mm, w - 36 * mm, 7 * mm, fill=1, stroke=0)
            c.setFillColor(colors.white)
            c.setFont("Helvetica-Bold", 8)
            c.drawString(left + 2 * mm, yy - 4 * mm, "No")
            c.drawString(left + 10 * mm, yy - 4 * mm, "Tanggal")
            c.drawString(left + 32 * mm, yy - 4 * mm, "No. Bukti")
            c.drawString(left + 62 * mm, yy - 4 * mm, "Uraian")
            c.drawRightString(left + 128 * mm, yy - 4 * mm, "Penerimaan")
            c.drawRightString(left + 152 * mm, yy - 4 * mm, "Pengeluaran")
            c.drawRightString(w - 20 * mm, yy - 4 * mm, "Saldo")
            return yy - 7 * mm

        y = draw_tbl_header(y)
        c.setFont("Helvetica", 7.5)
        for idx, r in enumerate(rows, 1):
            if y < 35 * mm:
                c.showPage()
                y = draw_tbl_header(h - 20 * mm)
                c.setFont("Helvetica", 7.5)
            c.setFillColor(colors.black)
            c.drawString(left + 2 * mm, y - 4 * mm, str(idx))
            c.drawString(left + 10 * mm, y - 4 * mm, format_tanggal_id(r["tanggal"]))
            c.drawString(left + 32 * mm, y - 4 * mm, str(r["nomor_bukti"])[:15])
            c.drawString(left + 62 * mm, y - 4 * mm, str(r["uraian"])[:30])
            c.drawRightString(left + 128 * mm, y - 4 * mm, format_rupiah(r["penerimaan"]))
            c.drawRightString(left + 152 * mm, y - 4 * mm, format_rupiah(r["pengeluaran"]))
            c.drawRightString(w - 20 * mm, y - 4 * mm, format_rupiah(r["saldo"]))
            y -= 5.5 * mm

        draw_signatures_block(c, profil, "2026-12-31", w, max(y - 12 * mm, 40 * mm), right_label="Komite Madrasah,", right_name=profil.get("nama_komite", ""))
        c.showPage()
        c.save()
        return dest
