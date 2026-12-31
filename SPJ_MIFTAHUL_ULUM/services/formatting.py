import re
from datetime import datetime

BULAN_INDONESIA = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
]


def parse_angka(value) -> float:
    """Parse formatted Indonesian numbers like 'Rp1.000.000', '1.000.000', or '1000000,50' safely."""
    if value is None:
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    s = str(value).strip()
    if not s:
        return 0.0
    s = re.sub(r"[Rr][Pp]\s*", "", s)
    s = s.replace(" ", "")
    if "," in s and "." in s:
        # e.g. 1.000.000,50 -> 1000000.50
        s = s.replace(".", "").replace(",", ".")
    elif "." in s:
        parts = s.split(".")
        # If multiple dots or trailing 3 digits after dot, treat dots as thousand separators
        if len(parts) > 2 or (len(parts) == 2 and len(parts[1]) == 3):
            s = s.replace(".", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts) > 2 or (len(parts) == 2 and len(parts[1]) == 3):
            s = s.replace(",", "")
        else:
            s = s.replace(",", ".")
    s = re.sub(r"[^0-9.\-]", "", s)
    return float(s) if s and s not in ("-", ".") else 0.0


def format_rupiah(nominal) -> str:
    nilai = int(round(float(nominal or 0)))
    abs_str = f"{abs(nilai):,}".replace(",", ".")
    return f"-Rp{abs_str}" if nilai < 0 else f"Rp{abs_str}"


def format_rupiah_kwitansi(nominal) -> str:
    nilai = int(round(float(nominal or 0)))
    abs_str = f"{abs(nilai):,}".replace(",", ".")
    return f"-Rp. {abs_str}.-" if nilai < 0 else f"Rp. {abs_str}.-"


def format_tanggal_id(iso_date: str) -> str:
    if not iso_date:
        return "-"
    s = str(iso_date).strip()[:10]
    try:
        dt = datetime.strptime(s, "%Y-%m-%d")
        return dt.strftime("%d-%m-%Y")
    except ValueError:
        return s


def format_tanggal_slash(iso_date: str) -> str:
    if not iso_date:
        return "-"
    s = str(iso_date).strip()[:10]
    try:
        dt = datetime.strptime(s, "%Y-%m-%d")
        return dt.strftime("%d/%m/%Y")
    except ValueError:
        return s


def format_accounting(nominal) -> str:
    v = float(nominal or 0.0)
    if abs(v) < 0.005:
        return "-"
    formatted = f"{abs(v):,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")
    return f"({formatted})" if v < 0 else formatted


def format_tanggal_panjang_id(iso_date: str) -> str:
    if not iso_date:
        return "-"
    s = str(iso_date).strip()[:10]
    try:
        dt = datetime.strptime(s, "%Y-%m-%d")
        return f"{dt.day} {BULAN_INDONESIA[dt.month - 1]} {dt.year}"
    except ValueError:
        return s
