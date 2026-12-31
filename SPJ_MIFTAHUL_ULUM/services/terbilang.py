SATUAN = [
    "", "Satu", "Dua", "Tiga", "Empat", "Lima",
    "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas",
]


def _terbilang_angka(n: int) -> str:
    n = abs(int(n))
    if n == 0:
        return ""
    if n < 12:
        return SATUAN[n]
    if n < 20:
        return f"{_terbilang_angka(n - 10)} Belas"
    if n < 100:
        return f"{_terbilang_angka(n // 10)} Puluh {_terbilang_angka(n % 10)}".strip()
    if n < 200:
        return f"Seratus {_terbilang_angka(n - 100)}".strip()
    if n < 1000:
        return f"{_terbilang_angka(n // 100)} Ratus {_terbilang_angka(n % 100)}".strip()
    if n < 2000:
        return f"Seribu {_terbilang_angka(n - 1000)}".strip()
    if n < 1_000_000:
        return f"{_terbilang_angka(n // 1000)} Ribu {_terbilang_angka(n % 1000)}".strip()
    if n < 1_000_000_000:
        return f"{_terbilang_angka(n // 1_000_000)} Juta {_terbilang_angka(n % 1_000_000)}".strip()
    if n < 1_000_000_000_000:
        return f"{_terbilang_angka(n // 1_000_000_000)} Miliar {_terbilang_angka(n % 1_000_000_000)}".strip()
    return f"{_terbilang_angka(n // 1_000_000_000_000)} Triliun {_terbilang_angka(n % 1_000_000_000_000)}".strip()


def terbilang_rupiah(nominal) -> str:
    angka = int(round(float(nominal or 0)))
    if angka == 0:
        return "Nol Rupiah"
    prefix = "Minus " if angka < 0 else ""
    hasil = " ".join(_terbilang_angka(abs(angka)).split())
    return f"{prefix}{hasil} Rupiah"
