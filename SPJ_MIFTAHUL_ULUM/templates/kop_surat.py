from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from config.settings import STORAGE_DIR
from services.formatting import format_tanggal_panjang_id


def resolve_asset_path(rel_or_abs: str) -> Path | None:
    if not rel_or_abs:
        return None
    p = Path(rel_or_abs)
    if p.exists():
        return p
    p2 = STORAGE_DIR / rel_or_abs.lstrip("/")
    if p2.exists():
        return p2
    return None


def draw_kop_madrasah(c: canvas.Canvas, profil: dict, page_width: float, y_top: float, monochrome: bool = False) -> float:
    left = 18 * mm
    right = page_width - 18 * mm
    accent = colors.HexColor("#0F172A") if monochrome else colors.HexColor("#14532D")
    logo = resolve_asset_path(profil.get("logo_path", ""))
    if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg"):
        try:
            c.drawImage(str(logo), left, y_top - 18 * mm, width=18 * mm, height=18 * mm, preserveAspectRatio=True, mask="auto")
        except Exception:
            pass

    text_center_x = page_width / 2
    c.setFillColor(accent)
    c.setFont("Helvetica-Bold", 13)
    c.drawCentredString(text_center_x, y_top - 5 * mm, (profil.get("nama_madrasah") or "MADRASAH DINIYAH MIFTAHUL ULUM").upper())

    alamat_parts = [
        profil.get("alamat", ""),
        f"Desa {profil['desa']}" if profil.get("desa") else "",
        f"Kec. {profil['kecamatan']}" if profil.get("kecamatan") else "",
        f"Kab. {profil['kabupaten']}" if profil.get("kabupaten") else "",
        profil.get("provinsi", ""),
    ]
    alamat_str = ", ".join([x for x in alamat_parts if x]) or "Alamat belum diatur pada Profil Madrasah"
    c.setFillColor(colors.HexColor("#334155"))
    c.setFont("Helvetica", 8.5)
    c.drawCentredString(text_center_x, y_top - 11 * mm, alamat_str)

    if profil.get("nomor_identitas"):
        c.drawCentredString(text_center_x, y_top - 16 * mm, f"NSM / Nomor Identitas: {profil['nomor_identitas']}")

    line_y = y_top - 21 * mm
    c.setStrokeColor(accent)
    c.setLineWidth(2)
    c.line(left, line_y, right, line_y)
    c.setLineWidth(0.75)
    c.line(left, line_y - 1.5, right, line_y - 1.5)
    return line_y - 8 * mm


def draw_signatures_block(c: canvas.Canvas, profil: dict, tanggal_iso: str, page_width: float, y_top: float, right_label="Yang Menerima,", right_name=""):
    left = 18 * mm
    usable = page_width - 36 * mm
    col_w = usable / 3.0
    kota = profil.get("kabupaten") or profil.get("kecamatan") or "Madrasah"

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica", 9)

    c1 = left + col_w * 0.5
    c2 = left + col_w * 1.5
    c3 = left + col_w * 2.5

    c.drawCentredString(c1, y_top, "Mengetahui,")
    c.drawCentredString(c1, y_top - 4.5 * mm, "Kepala Madrasah,")

    stempel = resolve_asset_path(profil.get("stempel_path", ""))
    if stempel and stempel.suffix.lower() in (".png", ".jpg", ".jpeg"):
        try:
            c.drawImage(str(stempel), c1 - 12 * mm, y_top - 24 * mm, width=20 * mm, height=20 * mm, preserveAspectRatio=True, mask="auto")
        except Exception:
            pass
    else:
        c.setFont("Helvetica", 7)
        c.setFillColor(colors.HexColor("#94A3B8"))
        c.drawCentredString(c1, y_top - 15 * mm, "[ Ruang Stempel ]")

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica", 9)
    c.drawCentredString(c2, y_top, "Lunas Dibayar,")
    c.drawCentredString(c2, y_top - 4.5 * mm, "Bendahara BOS,")

    c.drawCentredString(c3, y_top, f"{kota}, {format_tanggal_panjang_id(tanggal_iso)}")
    c.drawCentredString(c3, y_top - 4.5 * mm, right_label)

    c.setFont("Helvetica-Bold", 9)
    c.drawCentredString(c1, y_top - 28 * mm, profil.get("nama_kepala") or "( .............................. )")
    c.drawCentredString(c2, y_top - 28 * mm, profil.get("nama_bendahara") or "( .............................. )")
    c.drawCentredString(c3, y_top - 28 * mm, right_name or "( .............................. )")
