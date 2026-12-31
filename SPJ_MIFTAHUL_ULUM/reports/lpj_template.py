from datetime import date
from pathlib import Path
from typing import Dict, List
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from database.database import DatabaseManager
from services.formatting import format_tanggal_panjang_id
from services.terbilang import terbilang_rupiah
from templates.kop_surat import resolve_asset_path

F4_LPJ_PORTRAIT = (215.9 * mm, 330 * mm)


def fmt_rp_comma(val) -> str:
    v = abs(float(val or 0.0))
    if v < 0.005:
        return "0,00"
    return f"{v:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


def fmt_rp_table(val) -> str:
    v = abs(float(val or 0.0))
    if v < 0.005:
        return "-"
    return f"{v:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


def fmt_rp_dot_dash(val) -> str:
    nilai = int(round(abs(float(val or 0))))
    abs_str = f"{nilai:,}".replace(",", ".")
    return f"Rp. {abs_str},-"


def _split_madrasah_kop(raw_name: str):
    clean = (raw_name or "Madrasah Diniyah Miftahul Ulum").strip()
    import re

    m1 = re.match(r'^(.*?)\s*[“"]([^”"]+)[”"]\s*$', clean)
    if m1 and m1.group(1).strip() and m1.group(2).strip():
        return m1.group(1).strip().upper(), f"“{m1.group(2).strip().upper()}”"
    m2 = re.match(r'^(Madrasah\s+Diniyah(?:\s+Takmiliyah)?(?:\s+Ula|\s+Wustha|\s+Ulya)?)\s+(.+)$', clean, re.I)
    if m2 and m2.group(2).strip():
        return m2.group(1).strip().upper(), f"“{m2.group(2).strip().upper()}”"
    return clean.upper(), ""


def _map_bppdgs_bucket(kode_kat: str, kode_ang: str, nama_keg: str, uraian: str) -> int:
    k = (kode_kat or "").strip()
    txt = f"{kode_ang or ''} {nama_keg or ''} {uraian or ''}".lower()

    if k == "5.1.10":
        return 8
    if k == "5.1.2":
        return 1
    if k == "5.1.1":
        return 2
    if k in ("5.1.3", "5.1.9"):
        return 3
    if k == "5.1.4":
        return 4
    if k == "5.1.6":
        return 6
    if k in ("5.1.5", "5.1.7"):
        return 5
    if k == "5.1.8":
        return 7 if any(w in txt for w in ("atk", "manajemen", "insentif", "bendahara", "penanggungjawab", "surat menyurat", "penyusunan laporan", "operasional dan manajemen")) else 5

    if any(w in txt for w in ("ustadz", "guru", "honorarium", "bantuan transport")):
        return 8
    if any(w in txt for w in ("buku teks", "kitab", "perpustakaan", "inventaris madrasah")):
        return 1
    if any(w in txt for w in ("santri baru", "ppdb", "formulir pendaftaran", "penerimaan santri")):
        return 2
    if any(w in txt for w in ("penggandaan bahan", "soal", "ujian", "ulangan")):
        return 4
    if any(w in txt for w in ("pembelajaran", "remidial", "pengayaan", "peraga", "olahraga", "kesenian", "lomba", "multimedia")):
        return 3
    if any(w in txt for w in ("peningkatan mutu", "pelatihan", "workshop", "kkg", "mgmp", "profesi ustadz")):
        return 6
    if any(w in txt for w in ("atk", "manajemen pengelolaan", "insentif", "bendahara", "penanggungjawab", "surat menyurat", "penyusunan laporan", "operasional dan manajemen")):
        return 7
    return 5


def build_lpj_master_data(db: DatabaseManager) -> Dict:
    with db.connect() as conn:
        profil = dict(conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone() or {})
        pagus = conn.execute("SELECT * FROM pagu_anggaran WHERE tahun = 2026").fetchall()
        pencairans = conn.execute("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' ORDER BY tanggal_pencairan ASC, id ASC").fetchall()
        alokasis = conn.execute(
            """SELECT a.*, k.kode_kategori, k.nama_kategori
               FROM alokasi_anggaran a LEFT JOIN kategori_belanja k ON k.id = a.kategori_id ORDER BY a.id ASC"""
        ).fetchall()
        trxs = conn.execute(
            """SELECT t.*, k.kode_kategori, k.nama_kategori, a.kode_anggaran, a.nama_kegiatan AS alok_nama
               FROM transaksi t
               LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
               LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
               WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC, t.id ASC"""
        ).fetchall()
        doks = conn.execute(
            """SELECT d.*, t.nomor_transaksi, t.uraian AS trx_uraian
               FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id ORDER BY d.id ASC"""
        ).fetchall()

    total_pencairan = sum(float(p["jumlah"] or 0) for p in pencairans)
    total_pagu = sum(float(pg["pagu"] or 0) for pg in pagus)
    total_terima_trx = sum(float(t["total_dibayar"] or t["jumlah"] or 0) for t in trxs if t["jenis_transaksi"] == "PENERIMAAN")

    pengeluaran_trxs = [t for t in trxs if t["jenis_transaksi"] == "PENGELUARAN"]
    buckets = {i: 0.0 for i in range(1, 9)}
    ustadz_notes: List[str] = []

    if pengeluaran_trxs:
        for t in pengeluaran_trxs:
            b = _map_bppdgs_bucket(t["kode_kategori"] or "", t["kode_anggaran"] or "", t["alok_nama"] or t["nama_kegiatan"] or "", t["uraian"] or "")
            buckets[b] += float(t["total_dibayar"] or t["jumlah"] or 0)
            if b == 8 and t["uraian"]:
                ustadz_notes.append(str(t["uraian"]).strip())
    elif alokasis:
        for a in alokasis:
            b = _map_bppdgs_bucket(a["kode_kategori"] or "", a["kode_anggaran"] or "", a["nama_kegiatan"] or "", a["uraian"] or "")
            buckets[b] += float(a["jumlah_anggaran"] or 0)
            if b == 8 and (a["uraian"] or a["nama_kegiatan"]):
                ustadz_notes.append(str(a["uraian"] or a["nama_kegiatan"]).strip())

    bantuan_santri = sum(buckets[i] for i in range(1, 8))
    bantuan_guru = buckets[8]
    jumlah_total = bantuan_santri + bantuan_guru
    total_diterima = (
        total_pencairan if total_pencairan > 0
        else (total_terima_trx if total_terima_trx > 0 else (total_pagu if total_pagu > 0 else jumlah_total))
    )

    ustadz_detail = (
        f"Bantuan untuk ustadz : {ustadz_notes[0]}"
        if ustadz_notes
        else "Bantuan untuk ustadz : Pembayaran honorarium / transport guru diniyah"
    )

    rincian_items = [
        {"no": "A.", "uraian": "Bantuan untuk santri dipergunakan :", "jumlah": 0.0, "is_header": True},
        {"no": "1", "uraian": "Pembelian atau pengadaan buku teks pelajaran untuk inventaris madrasah", "jumlah": buckets[1], "is_header": False},
        {"no": "2", "uraian": "Kegiatan dalam rangka penerimaan santri baru", "jumlah": buckets[2], "is_header": False},
        {
            "no": "3",
            "uraian": "Kegiatan pembelajaran dan proses belajar mengajar, remidial, pengayaan, pemantapan persiapan ujian, olahraga, kesenian, pembelian dan pengadaan bahan, bantu ajar, peraga, membiayai pendaftaran, transportasi dan pengadaan konsumsi dalam rangka mengikuti lomba",
            "jumlah": buckets[3],
            "is_header": False,
        },
        {
            "no": "4",
            "uraian": "Penggandaan bahan pembelajaran, surat, soal untuk ujian atau ulangan, berkas madrasah baik itu umum atau administrasi",
            "jumlah": buckets[4],
            "is_header": False,
        },
        {
            "no": "5",
            "uraian": "Pengadaan dan pembelian bahan habis pakai pengelolaan administrasi madrasah, pembelajaran, abonemen koran,majalah, minuman atau makanan ringan kebutuhan sehari-hari di madrasah, konsumsi rapat pengurus madrasah dengan orang tua santri atau komite",
            "jumlah": buckets[5],
            "is_header": False,
        },
        {
            "no": "6",
            "uraian": "Kegiatan peningkatan mutu pendidik yaitu pembiayaan pengembangan profesi ustadz seperti mengikutkan pelatihan berupa bantuan transport dan konsumsi",
            "jumlah": buckets[6],
            "is_header": False,
        },
        {
            "no": "7",
            "uraian": "Kegiatan operasional dan manajemen pengelolaan BPPDGS di lembaga, berupa pembelian ATK, penggandaan bahan dan berkas, biaya surat menyurat, uang insentif dan transport bagi bendahara dan penanggungjawab dana, pengadministrasian keuangan, penyusunan laporan dan penyampaian laporan pelaksanaan program kegiatan BPPDGS di madrasah.",
            "jumlah": buckets[7],
            "is_header": False,
        },
        {"no": "8", "uraian": ustadz_detail, "jumlah": buckets[8], "is_header": False},
    ]

    nama_madrasah = str(profil.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum").strip()
    line1, line2 = _split_madrasah_kop(nama_madrasah)
    desa = str(profil.get("desa") or "").strip()
    kec = str(profil.get("kecamatan") or "").strip()
    kab = str(profil.get("kabupaten") or "").strip()
    prov = str(profil.get("provinsi") or "Jawa Timur").strip()
    alamat_lembaga = str(profil.get("alamat") or "").strip()
    telepon = str(profil.get("telepon") or "").strip()

    parts = [p for p in [
        alamat_lembaga or (f"Ds. {desa}" if desa else ""),
        f"Ds. {desa}" if (desa and alamat_lembaga and desa.lower() not in alamat_lembaga.lower()) else "",
        f"Kec. {kec}" if kec else "",
        f"Kab. {kab}" if kab else "",
    ] if p]
    kop_alamat = f"Alamat : {' '.join(parts) or '-'}" + (f"  Telp. {telepon}" if telepon else "")

    kota = kab or kec or "Madrasah"
    tgl_iso = str(profil.get("tanggal_laporan") or "").strip() or date.today().isoformat()
    tgl_panjang = format_tanggal_panjang_id(tgl_iso)
    periode_laporan = str(profil.get("periode_laporan") or "").strip() or "Tahap I (Januari s.d. Juni 2026)"
    raw_dinas = str(profil.get("dinas_tujuan") or "").strip() or "Dinas Pendidikan Cq. Bidang Paud dan Dikmas"
    dinas_lines = (
        [raw_dinas.split("Cq.")[0].strip(), f"Cq. {raw_dinas.split('Cq.')[1].strip()}"]
        if "Cq." in raw_dinas
        else [raw_dinas]
    )

    scan_images = []
    seen_paths = set()
    for p in pencairans:
        fp = resolve_asset_path(p["bukti_path"] or "")
        if fp and fp.suffix.lower() in (".png", ".jpg", ".jpeg") and str(fp) not in seen_paths:
            seen_paths.add(str(fp))
            scan_images.append({"path": fp, "label": f"{p['tahap']} ({p['nomor_sp2d']})"})
    for d in doks:
        jd = str(d["jenis_dokumen"] or "").upper()
        ket = str(d["keterangan"] or "").lower()
        if any(k in jd for k in ("TABUNGAN", "PENCAIRAN", "REKENING")) or any(k in ket for k in ("pengambilan", "tabungan")):
            fp = resolve_asset_path(d["lokasi_file"] or "")
            if fp and fp.suffix.lower() in (".png", ".jpg", ".jpeg") and str(fp) not in seen_paths:
                seen_paths.add(str(fp))
                scan_images.append({"path": fp, "label": d["nama_file"] or d["jenis_dokumen"]})

    return {
        "profil": profil,
        "nama_madrasah": nama_madrasah,
        "kop_line1": line1,
        "kop_line2": line2,
        "kop_alamat": kop_alamat,
        "kota": kota,
        "desa": desa,
        "kecamatan": kec,
        "kabupaten": kab,
        "provinsi": prov,
        "alamat_lembaga": alamat_lembaga,
        "tanggal_iso": tgl_iso,
        "tanggal_panjang": tgl_panjang,
        "periode_laporan": periode_laporan,
        "dinas_lines": dinas_lines,
        "alamat_dinas": str(profil.get("alamat_dinas") or "").strip(),
        "tahun_berdiri": str(profil.get("tahun_berdiri") or "").strip(),
        "nomor_surat_pengantar": str(profil.get("nomor_surat_pengantar") or "").strip(),
        "nomor_surat_laporan": str(profil.get("nomor_surat_laporan") or "").strip(),
        "total_diterima": total_diterima,
        "total_diterima_terbilang": terbilang_rupiah(total_diterima),
        "bantuan_santri": bantuan_santri,
        "bantuan_guru": bantuan_guru,
        "jumlah_total": jumlah_total,
        "rincian_items": rincian_items,
        "logo_path": resolve_asset_path(profil.get("logo_path", "")),
        "stempel_path": resolve_asset_path(profil.get("stempel_path", "")),
        "scan_images": scan_images,
    }


def _wrap_lines(c: canvas.Canvas, text: str, max_w: float, font_name: str, font_size: float, first_indent: float = 0.0) -> List[str]:
    words = str(text or "").split()
    if not words:
        return [""]
    lines: List[str] = []
    cur = words[0]
    limit = max_w - first_indent
    for w in words[1:]:
        cand = f"{cur} {w}"
        if c.stringWidth(cand, font_name, font_size) <= limit:
            cur = cand
        else:
            lines.append(cur)
            cur = w
            limit = max_w
    lines.append(cur)
    return lines


def _draw_justified_block(c: canvas.Canvas, text: str, x: float, y: float, max_w: float, font_name: str = "Times-Roman", font_size: float = 11.0, leading: float = 16.0, first_indent: float = 0.0) -> float:
    lines = _wrap_lines(c, text, max_w, font_name, font_size, first_indent)
    c.setFont(font_name, font_size)
    cur_y = y
    for i, ln in enumerate(lines):
        ix = x + (first_indent if i == 0 else 0.0)
        c.drawString(ix, cur_y, ln)
        cur_y -= leading
    return cur_y


def _draw_kop_lpj_pdf(c: canvas.Canvas, data: Dict, w: float, top_y: float) -> float:
    left = 22 * mm
    right = w - 21 * mm
    logo = data.get("logo_path")
    has_logo = logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg")
    if has_logo:
        try:
            c.drawImage(str(logo), left, top_y - 22 * mm, width=22 * mm, height=22 * mm, preserveAspectRatio=True, mask="auto")
        except Exception:
            pass
    text_left = left + 26 * mm if has_logo else left
    cx = (text_left + right) / 2.0

    c.setFillColor(colors.black)
    c.setFont("Times-Bold", 12.5)
    c.drawCentredString(cx, top_y - 5 * mm, data["kop_line1"])
    if data["kop_line2"]:
        c.setFont("Times-Bold", 17.5)
        c.drawCentredString(cx, top_y - 12.5 * mm, data["kop_line2"])
        addr_y = top_y - 18.5 * mm
    else:
        addr_y = top_y - 12 * mm
    c.setFont("Times-Italic", 9)
    c.drawCentredString(cx, addr_y, data["kop_alamat"])

    rule_y = top_y - 23.5 * mm
    c.setStrokeColor(colors.black)
    c.setLineWidth(2.4)
    c.line(left, rule_y, right, rule_y)
    c.setLineWidth(0.75)
    c.line(left, rule_y - 1.2 * mm, right, rule_y - 1.2 * mm)
    return rule_y - 8 * mm


def _draw_right_signature_lpj_pdf(c: canvas.Canvas, data: Dict, y: float, show_date: bool = True, jabatan: str = "") -> float:
    sig_x = 115 * mm
    cur_y = y
    c.setFillColor(colors.black)
    c.setFont("Times-Roman", 11)
    if show_date:
        c.drawString(sig_x, cur_y, f"{data['kota']},  {data['tanggal_panjang']}")
        cur_y -= 5.2 * mm
    c.drawString(sig_x, cur_y, jabatan or f"Kepala {data['nama_madrasah']}")

    stempel = data.get("stempel_path")
    if stempel and stempel.suffix.lower() in (".png", ".jpg", ".jpeg"):
        try:
            c.drawImage(str(stempel), sig_x + 4 * mm, cur_y - 23 * mm, width=22 * mm, height=22 * mm, preserveAspectRatio=True, mask="auto")
        except Exception:
            pass

    name_y = cur_y - 26 * mm
    kepala = str(data["profil"].get("nama_kepala") or "..............................").upper()
    c.setFont("Times-Bold", 11)
    c.drawString(sig_x, name_y, kepala)
    nw = c.stringWidth(kepala, "Times-Bold", 11)
    c.setLineWidth(0.8)
    c.line(sig_x, name_y - 1 * mm, sig_x + nw, name_y - 1 * mm)
    return name_y


def render_lpj_pages_pdf(c: canvas.Canvas, data: Dict, selected: set, page_counter: list[int]):
    w, h = F4_LPJ_PORTRAIT
    left = 24 * mm
    right = w - 22 * mm
    usable = right - left

    # HALAMAN 1: COVER LPJ BPPDGS
    if "COVER_LPJ" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        c.setStrokeColor(colors.HexColor("#1E3A8A"))
        c.setLineWidth(1.8)
        c.rect(16 * mm, 16 * mm, w - 32 * mm, h - 36 * mm, fill=0, stroke=1)

        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 13)
        cy = h - 42 * mm
        for ln in [
            "LAPORAN PERTANGGUNGJAWABAN (LPJ)",
            "BANTUAN PENYELENGGARAAN PENDIDIKAN DINIYAH",
            "DAN GURU SWASTA (BPPDGS)",
            "SUMBERDANA BANTUAN KEUANGAN KHUSUS (BKK)",
            f"PROVINSI {(data['provinsi'] or 'JAWA TIMUR').upper()}",
            "TAHUN 2026",
        ]:
            c.drawCentredString(w / 2.0, cy, ln)
            cy -= 6.5 * mm

        logo = data.get("logo_path")
        if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg"):
            try:
                c.drawImage(str(logo), w / 2.0 - 34 * mm, h / 2.0 - 20 * mm, width=68 * mm, height=68 * mm, preserveAspectRatio=True, mask="auto")
            except Exception:
                pass

        my = 84 * mm
        c.setFont("Times-Bold", 11)
        val_max_w = usable - 60 * mm
        for k, v in [
            ("NAMA LEMBAGA", data["nama_madrasah"].upper()),
            ("ALAMAT LEMBAGA", (data["alamat_lembaga"] or "-").upper()),
            ("DESA", (data["desa"] or "-").upper()),
            ("KECAMATAN", (data["kecamatan"] or "-").upper()),
            ("KABUPATEN", (data["kabupaten"] or "-").upper()),
        ]:
            v_lines = _wrap_lines(c, f":  {v}", val_max_w, "Times-Bold", 11)
            c.drawString(left + 1 * mm, my, k)
            for li, vl in enumerate(v_lines):
                c.drawString(left + 58 * mm, my - li * 4.8 * mm, vl)
            my -= max(7.2 * mm, len(v_lines) * 4.8 * mm + 2.4 * mm)

        c.showPage()
        page_counter[0] += 1

    # HALAMAN 2: SURAT PENGANTAR
    if "SURAT_PENGANTAR" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = _draw_kop_lpj_pdf(c, data, w, h - 15 * mm)
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12.5)
        c.drawCentredString(w / 2.0, y, "SURAT PENGANTAR")
        tw = c.stringWidth("SURAT PENGANTAR", "Times-Bold", 12.5)
        c.setLineWidth(0.8)
        c.line(w / 2.0 - tw / 2.0, y - 1 * mm, w / 2.0 + tw / 2.0, y - 1 * mm)
        y -= 5.5 * mm
        c.setFont("Times-Roman", 10.5)
        c.drawCentredString(w / 2.0, y, f"Nomor : {data['nomor_surat_pengantar'] or '...................................'}")
        y -= 10 * mm

        to_x = 125 * mm
        c.drawString(to_x, y, "Kepada :")
        y -= 5 * mm
        for idx, dl in enumerate(data["dinas_lines"]):
            line_txt = f"Yth. {dl}" if idx == 0 and not dl.lower().startswith("yth") else dl
            c.drawString(to_x, y, line_txt)
            y -= 5 * mm
        c.drawString(to_x, y, f"Kabupaten {data['kabupaten'] or '..................'}")
        y -= 5 * mm
        c.drawString(to_x, y, "Di")
        y -= 5 * mm
        kab_up = (data["kabupaten"] or "..................").upper()
        c.drawString(to_x, y, kab_up)
        c.line(to_x, y - 1 * mm, to_x + c.stringWidth(kab_up, "Times-Roman", 10.5), y - 1 * mm)
        y -= 12 * mm

        col_w = [11 * mm, 79 * mm, 32 * mm, usable - 122 * mm]
        hdr_h = 10.5 * mm
        hdrs = ["NO", "JENIS SURAT YANG DIKIRIM", "JUMLAH", "KETERANGAN"]
        cx = left
        c.setFont("Times-Bold", 10)
        for i, htxt in enumerate(hdrs):
            c.rect(cx, y - hdr_h, col_w[i], hdr_h, fill=0, stroke=1)
            c.drawCentredString(cx + col_w[i] / 2.0, y - 6.8 * mm, htxt)
            cx += col_w[i]
        y -= hdr_h

        jenis_txt = (
            f"Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Penyelenggaraan Pendidikan Diniyah Dan Guru Swasta (BPPDGS) "
            f"Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi {data['provinsi'] or 'Jawa Timur'} Tahun 2026 {data['periode_laporan']} "
            f"Sebesar {fmt_rp_dot_dash(data['total_diterima'])} ({data['total_diterima_terbilang']})."
        )
        j_lines = _wrap_lines(c, jenis_txt, col_w[1] - 4 * mm, "Times-Roman", 10)
        k_lines = _wrap_lines(c, "Dikirim dengan hormat sebagai laporan untuk menjadikan periksa", col_w[3] - 4 * mm, "Times-Roman", 10)
        body_h = max(44 * mm, max(len(j_lines), len(k_lines)) * 5 * mm + 8 * mm)
        cx = left
        for cw in col_w:
            c.rect(cx, y - body_h, cw, body_h, fill=0, stroke=1)
            cx += cw
        c.setFont("Times-Roman", 10)
        c.drawCentredString(left + col_w[0] / 2.0, y - 6 * mm, "1")
        for idx, jl in enumerate(j_lines):
            c.drawString(left + col_w[0] + 2 * mm, y - (6 + idx * 5) * mm, jl)
        c.drawString(left + col_w[0] + col_w[1] + 2 * mm, y - 6 * mm, "1(satu) bendel")
        for idx, kl in enumerate(k_lines):
            c.drawString(left + col_w[0] + col_w[1] + col_w[2] + 2 * mm, y - (6 + idx * 5) * mm, kl)

        _draw_right_signature_lpj_pdf(c, data, y - body_h - 20 * mm, show_date=True)
        c.showPage()
        page_counter[0] += 1

    # HALAMAN 3: SURAT LAPORAN LPJ BPPDGS
    if "SURAT_LAPORAN" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = _draw_kop_lpj_pdf(c, data, w, h - 15 * mm)
        c.setFillColor(colors.black)
        c.setFont("Times-Roman", 10.5)
        c.drawRightString(right, y, f"{data['kota']},  {data['tanggal_panjang']}")
        y -= 8 * mm

        c.drawString(left, y, "Nomor")
        c.drawString(left + 25 * mm, y, f": {data['nomor_surat_laporan'] or '...................................'}")
        y -= 5.5 * mm
        c.drawString(left, y, "Lamp.")
        c.drawString(left + 25 * mm, y, ": 1 Bendel")
        y -= 5.5 * mm
        c.drawString(left, y, "Perihal")
        c.setFont("Times-Bold", 10.5)
        perihal = ": Laporan Pertanggungjawaban BPPDGS tahun 2026"
        c.drawString(left + 25 * mm, y, perihal)
        c.line(left + 25 * mm, y - 1 * mm, left + 25 * mm + c.stringWidth(perihal, "Times-Bold", 10.5), y - 1 * mm)
        y -= 11 * mm

        c.setFont("Times-Roman", 10.5)
        c.drawString(left, y, "Kepada")
        y -= 5.5 * mm
        c.drawString(left, y, f"Yth. Bupati {data['kabupaten'] or '..................'}")
        y -= 5.5 * mm
        c.drawString(left + 10 * mm, y, "c.q. Kepala Dinas Pendidikan")
        y -= 5.5 * mm
        if data["alamat_dinas"]:
            c.drawString(left + 10 * mm, y, data["alamat_dinas"])
            y -= 5.5 * mm
        c.drawString(left + 10 * mm, y, "di")
        y -= 5.5 * mm
        c.setFont("Times-Bold", 10.5)
        kab_up = (data["kabupaten"] or "..................").upper()
        c.drawString(left + 10 * mm, y, kab_up)
        c.line(left + 10 * mm, y - 1 * mm, left + 10 * mm + c.stringWidth(kab_up, "Times-Bold", 10.5), y - 1 * mm)
        y -= 11 * mm

        c.setFont("Times-Roman", 10.5)
        c.drawString(left, y, "Kami yang bertanda tangan dibawah ini:")
        y -= 6.5 * mm
        c.drawString(left, y, "Nama")
        c.drawString(left + 34 * mm, y, f": {data['profil'].get('nama_kepala') or '..............................'}")
        y -= 5.5 * mm
        c.drawString(left, y, "Jabatan")
        c.drawString(left + 34 * mm, y, f": Kepala {data['nama_madrasah']}")
        y -= 5.5 * mm
        c.drawString(left, y, "Alamat")
        c.drawString(left + 34 * mm, y, f": Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}")
        y -= 5.2 * mm
        c.drawString(left + 36.5 * mm, y, f"Kabupaten {data['kabupaten'] or '-'}")
        y -= 10 * mm

        c.drawString(left, y, "Dengan ini melaporkan bahwa :")
        y -= 6.5 * mm
        c.drawString(left + 2 * mm, y, "1.")
        y = _draw_justified_block(
            c,
            f"Telah menerima dana bantuan penyelenggaran Pendidikan Diniyah dan Guru Swasta Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi {data['provinsi'] or 'Jawa Timur'} tahun anggaran 2026, sebesar Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']})",
            left + 8 * mm, y, usable - 8 * mm, "Times-Roman", 10.5, 15.0
        ) - 4
        c.drawString(left + 2 * mm, y, "2.")
        y = _draw_justified_block(
            c,
            "Dana tersebut telah dipergunakan untuk operasional penyelenggaran Pendidikan Diniyah sesuai dengan rencana anggaran dan biaya yang dilampirkan pada nota perjanjian hibah daerah tahun 2026.",
            left + 8 * mm, y, usable - 8 * mm, "Times-Roman", 10.5, 15.0
        ) - 6
        y = _draw_justified_block(
            c,
            "Demikian laporan ini disampaikan, untuk dipergunakan sebagaimana mestinya",
            left, y, usable, "Times-Roman", 10.5, 15.0
        )
        _draw_right_signature_lpj_pdf(c, data, y - 10 * mm, show_date=False)
        c.showPage()
        page_counter[0] += 1

    # HALAMAN 4: BAB I PENDAHULUAN
    if "BAB_I" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = h - 24 * mm
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12)
        c.drawCentredString(w / 2.0, y, "BAB I")
        y -= 6.5 * mm
        c.drawCentredString(w / 2.0, y, "PENDAHULUAN")
        y -= 12 * mm

        c.setFont("Times-Roman", 11)
        c.drawString(left, y, "A. Latar Belakang")
        y -= 7.5 * mm

        thn_txt = f" didirikan pada tahun {data['tahun_berdiri']}" if data["tahun_berdiri"] else ""
        for para in [
            "Madrasah diniyah merupakan lembaga Pendidikan pembentuk akhlak paling utama, Madrasah sebagai tempat Pendidikan yang sebenarnya dimana pembentukan karakter diawasi pelaksanaanya.",
            "Agama sebagai jadi diri bangsa Indonesia sebagai bentuk pelaksanaan Sila pertama Pancasila Ketuhanan Yang Maha Esa, Manusia yang berketuhanan bisa melaksanakan fungsinya apabila mengenal dan mengerti agamanya.",
            "Pada Agama Islam Pendidikan agama secara khusus dilaksanakan melalui sekolah-sekolah agama yang kita kenal dengan madrasah. Madrasah diniyah memberikan pembelajaran dan pendidikan bagi anak-anak Islam dalam memahami sekaligus mempraktekan agama.",
            f"{data['nama_madrasah']} beralamat di Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}{thn_txt}, melayani pendidikan diniyah untuk masyarakat Desa {data['desa'] or '-'} Kecamatan {data['kecamatan'] or '-'} dan sekitarnya.",
            f"Pada tahun 2026 {data['nama_madrasah']} mendapat Dana bantuan Penyelenggarakan Pendidikan Diniyah dan Guru Swasta (BPPDGS) dari Pemerintah Kabupaten {data['kabupaten'] or '-'} Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']}), dengan bantuan ini diharapkan operasional penyelenggaraan di {data['nama_madrasah']} dapat berjalan lebih baik dan lancar.",
        ]:
            y = _draw_justified_block(c, para, left, y, usable, "Times-Roman", 11, 16.0, first_indent=12.7 * mm) - 6

        c.showPage()
        page_counter[0] += 1

    # HALAMAN 5-6: BAB II PELAKSANAAN PROGRAM
    if "BAB_II" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = h - 24 * mm
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12)
        c.drawCentredString(w / 2.0, y, "BAB II")
        y -= 6.5 * mm
        c.drawCentredString(w / 2.0, y, "PELAKSANAAN PROGRAM")
        y -= 11 * mm

        intro = f"Pelaksanaan bantuan Penyelenggarakan Pendidikan Diniyah dan Guru Swasta (BPPDGS) dari Pemerintah Kabupaten {data['kabupaten'] or '-'} Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']}), digunakan untuk membiayai operasional penyelenggaraan pendidikan dengan uraian sebagai berikut :"
        y = _draw_justified_block(c, intro, left, y, usable, "Times-Roman", 11, 16.0, first_indent=12.7 * mm) - 6

        col_w = [12 * mm, usable - 55 * mm, 43 * mm]
        hdr_h = 15 * mm
        cx = left
        c.setFont("Times-Roman", 10)
        for i, (htxt, y_off) in enumerate([("No", 6 * mm), ("Rincian Program / Kegiatan", 6 * mm), ("Rencana Kebutuhan Biaya (Rp)", 4 * mm)]):
            c.rect(cx, y - hdr_h, col_w[i], hdr_h, fill=0, stroke=1)
            if i < 2:
                c.drawCentredString(cx + col_w[i] / 2.0, y - hdr_h + y_off, htxt)
            else:
                c.drawCentredString(cx + col_w[i] / 2.0, y - 5.5 * mm, "Rencana")
                c.drawCentredString(cx + col_w[i] / 2.0, y - 9.8 * mm, "Kebutuhan Biaya")
                c.drawCentredString(cx + col_w[i] / 2.0, y - 13.8 * mm, "(Rp)")
            cx += col_w[i]
        y -= hdr_h

        for item in data["rincian_items"]:
            u_lines = _wrap_lines(c, item["uraian"], col_w[1] - 4 * mm, "Times-Roman", 9.5)
            rh = 8 * mm if item["is_header"] else max(8.5 * mm, len(u_lines) * 4.2 * mm + 3.5 * mm)
            if y - rh < 24 * mm:
                c.showPage()
                page_counter[0] += 1
                c.setPageSize(F4_LPJ_PORTRAIT)
                y = h - 22 * mm
            cx = left
            for cw in col_w:
                c.rect(cx, y - rh, cw, rh, fill=0, stroke=1)
                cx += cw
            c.setFont("Times-Roman", 9.5)
            c.drawCentredString(left + col_w[0] / 2.0, y - 5.2 * mm, item["no"])
            for idx, ul in enumerate(u_lines):
                c.drawString(left + col_w[0] + 2 * mm, y - (5.2 + idx * 4.2) * mm, ul)
            if not item["is_header"]:
                c.drawRightString(left + usable - 2.5 * mm, y - rh / 2.0 - 1.5 * mm, fmt_rp_table(item["jumlah"]))
            y -= rh

        jml_h = 8.5 * mm
        c.rect(left, y - jml_h, col_w[0] + col_w[1], jml_h, fill=0, stroke=1)
        c.rect(left + col_w[0] + col_w[1], y - jml_h, col_w[2], jml_h, fill=0, stroke=1)
        c.setFont("Times-Roman", 10)
        c.drawCentredString(left + (col_w[0] + col_w[1]) / 2.0, y - 5.8 * mm, "JUMLAH")
        c.setFont("Times-Italic", 10)
        c.drawRightString(left + usable - 2.5 * mm, y - 5.8 * mm, fmt_rp_comma(data["jumlah_total"]))

        # Page 6 continuation
        c.showPage()
        page_counter[0] += 1
        c.setPageSize(F4_LPJ_PORTRAIT)
        y6 = h - 24 * mm
        y6 = _draw_justified_block(
            c,
            "Dengan bantuan ini madrasah diniyah diringankan didalam melaksanakan operasional. Lembaga penyelenggara, ustad/ pendidik dan santri mendapat bantuan yang bisa dibebankan pada bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) sehingga pelaksanaan kegiatan belajar dan mengajar di madrasah menjadi lancar dan optimal.",
            left, y6, usable, "Times-Roman", 11, 16.0, first_indent=12.7 * mm
        ) - 6
        _draw_justified_block(
            c,
            f"Adapun pelaksanaan bantuan penyelenggaraan Pendidikan Diniyah dan guru swasta digunakan untuk membiayai beban pengeluaran {data['periode_laporan']}.",
            left, y6, usable, "Times-Roman", 11, 16.0, first_indent=12.7 * mm
        )
        c.showPage()
        page_counter[0] += 1

    # HALAMAN 7: BAB III PENUTUP
    if "BAB_III" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = h - 24 * mm
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12)
        c.drawCentredString(w / 2.0, y, "BAB III")
        y -= 6.5 * mm
        c.drawCentredString(w / 2.0, y, "PENUTUP")
        y -= 11 * mm

        c.setFont("Times-Roman", 11)
        c.drawString(left, y, "A. Kesimpulan")
        y -= 6.5 * mm
        for item in [
            "Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), dapat berjalan lancar dan tidak menemui kendala yang berarti mulai dari tahap persiapan sampai dengan pelaksanaan kegiatan.",
            "Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), sangat diperlukan untuk menunjang belajar mengajar di madrasah, kehadiran madrasah diniyah dalam membentuk budaya dan karakter bangsa sangat penting dan tidak tergantikan.",
        ]:
            c.drawString(left + 1.5 * mm, y, "-")
            y = _draw_justified_block(c, item, left + 8.5 * mm, y, usable - 8.5 * mm, "Times-Roman", 11, 16.0) - 4

        y -= 4 * mm
        c.drawString(left, y, "B. Saran dan Harapan")
        y -= 6.5 * mm
        for item in [
            "Jumlah bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) belum mencukupi sepenuhnya dalam penyelenggaraan operasional pendidikan.",
            "Dengan jumlah bantuan yang mencukupi diharapkan peran madrasah diniyah di dalam menciptakan generasi bangsa yang beriman, bertakwa dan berkarakter pancasila dapat terwujud.",
        ]:
            c.drawString(left + 1.5 * mm, y, "-")
            y = _draw_justified_block(c, item, left + 8.5 * mm, y, usable - 8.5 * mm, "Times-Roman", 11, 16.0) - 4

        y -= 4 * mm
        y = _draw_justified_block(
            c,
            "Demikian laporan pertanggungjawaban pelaksanaan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) ini kami sampaikan dengan sebenar-benarnya. Bukti-bukti pengeluaran dan penggunaan dana dilampirkan sebagai satu kesatuan tidak terpisahkan dari laporan ini.",
            left, y, usable, "Times-Roman", 11, 16.0, first_indent=12.7 * mm
        )
        _draw_right_signature_lpj_pdf(c, data, y - 10 * mm, show_date=True)
        c.showPage()
        page_counter[0] += 1

    # HALAMAN 8: PERNYATAAN TANGGUNG JAWAB
    if "PERNYATAAN" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = _draw_kop_lpj_pdf(c, data, w, h - 15 * mm)
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12)
        c.drawCentredString(w / 2.0, y, "PERNYATAAN TANGGUNG JAWAB")
        y -= 10 * mm

        c.setFont("Times-Roman", 10.5)
        c.drawString(left, y, "Yang bertanda tangan di bawah ini :")
        y -= 6 * mm
        c.drawString(left, y, "Nama")
        c.drawString(left + 27 * mm, y, f": {data['profil'].get('nama_kepala') or '..............................'}")
        y -= 5.5 * mm
        c.drawString(left, y, "Jabatan")
        c.drawString(left + 27 * mm, y, f": Kepala/Pengelola {data['nama_madrasah']}")
        y -= 5.5 * mm
        c.drawString(left, y, "Alamat")
        c.drawString(left + 27 * mm, y, f": Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}, Kabupaten {data['kabupaten'] or '-'}")
        y -= 11 * mm

        c.drawString(left, y, "dengan ini menyatakan bahwa:")
        y -= 6.5 * mm
        c.drawString(left, y, "1.")
        y = _draw_justified_block(
            c,
            f"Belanja Bantuan Operasional Penyelenggaraan Madrasah Diniyah dan Guru Swasta (BPPDGS) Sumberdana Bantuan Keuangan Khusus (BKK) Provinsi {data['provinsi'] or 'Jawa Timur'} Tahun 2026 telah digunakan dalam rangka mendukung operasional Madrasah Diniyah dan Guru Swasta (BPPDGS) dan tidak untuk keperluan pribadi.",
            left + 8 * mm, y, usable - 8 * mm, "Times-Roman", 10.5, 15.0
        ) - 4

        c.drawString(left, y, "2.")
        y = _draw_justified_block(
            c,
            "Penggunaan Belanja Bantuan Operasional Madrasah Diniyah dan Guru Swasta (BPPDGS) adalah sebagai berikut:",
            left + 8 * mm, y, usable - 8 * mm, "Times-Roman", 10.5, 15.0
        ) - 3

        c.drawString(left + 16 * mm, y, "Penerimaan Dana BPPDGS")
        c.drawString(left + 97 * mm, y, "Rp.")
        c.drawRightString(left + 139 * mm, y, fmt_rp_comma(data["total_diterima"]))
        y -= 5.8 * mm
        c.drawString(left + 16 * mm, y, "Penggunaan Dana BPPDGS")
        y -= 5.8 * mm
        c.drawString(left + 16 * mm, y, "a. Bantuan Santri")
        c.drawString(left + 97 * mm, y, "Rp")
        c.drawRightString(left + 139 * mm, y, fmt_rp_comma(data["bantuan_santri"]))
        y -= 5.8 * mm
        c.drawString(left + 16 * mm, y, "b. Bantuan Guru")
        c.drawString(left + 97 * mm, y, "Rp")
        c.drawRightString(left + 139 * mm, y, fmt_rp_comma(data["bantuan_guru"]))
        y -= 5.8 * mm
        c.drawString(left + 16 * mm, y, "(Bukti penggunaan terlampir)")
        y -= 8.5 * mm

        c.drawString(left, y, "3.")
        y = _draw_justified_block(
            c,
            "Apabila dikemudian hari pernyataan ini tidak sesuai dengan keadaan yang sebenarnya, saya bersedia dikenakan sanksi administrasi dan/atau dituntut ganti rugi dan/atau tuntutan lainnya sesuai dengan ketentuan peraturan perundang-undangan yang berlaku.",
            left + 8 * mm, y, usable - 8 * mm, "Times-Roman", 10.5, 15.0
        ) - 5
        y = _draw_justified_block(
            c,
            "Demikian surat pernyataan ini dibuat dengan sebenarnya, untuk dipergunakan sebagaimana mestinya.",
            left, y, usable, "Times-Roman", 10.5, 15.0, first_indent=12.7 * mm
        )
        _draw_right_signature_lpj_pdf(c, data, y - 10 * mm, show_date=True)
        c.showPage()
        page_counter[0] += 1

    # HALAMAN 9: SCAN PENGAMBILAN DANA BPPDGS
    if "SCAN_PENGAMBILAN" in selected:
        c.setPageSize(F4_LPJ_PORTRAIT)
        y = h - 26 * mm
        c.setFillColor(colors.black)
        c.setFont("Times-Bold", 12)
        ttl = "SCAN PENGAMBILAN DANA BPPDGS"
        c.drawCentredString(w / 2.0, y, ttl)
        c.setLineWidth(0.9)
        c.line(w / 2.0 - c.stringWidth(ttl, "Times-Bold", 12) / 2.0, y - 1 * mm, w / 2.0 + c.stringWidth(ttl, "Times-Bold", 12) / 2.0, y - 1 * mm)
        y -= 10 * mm

        if not data["scan_images"]:
            c.saveState()
            c.setStrokeColor(colors.HexColor("#64748B"))
            c.setDash([5, 4])
            c.rect(left + 4 * mm, y - 80 * mm, usable - 8 * mm, 80 * mm, fill=0, stroke=1)
            c.restoreState()
            c.setFillColor(colors.HexColor("#475569"))
            c.setFont("Times-Italic", 10.5)
            c.drawCentredString(w / 2.0, y - 36 * mm, "Belum ada file scan buku tabungan / bukti pengambilan dana BPPDGS yang diunggah.")
            c.drawCentredString(w / 2.0, y - 43 * mm, "Unggah bukti scan pada menu Pencairan Dana atau Dokumen Pendukung.")
            c.showPage()
            page_counter[0] += 1
        else:
            for idx, img in enumerate(data["scan_images"]):
                if idx > 0:
                    c.setPageSize(F4_LPJ_PORTRAIT)
                    y = h - 26 * mm
                    c.setFillColor(colors.black)
                    c.setFont("Times-Bold", 12)
                    c.drawCentredString(w / 2.0, y, ttl)
                    y -= 10 * mm
                try:
                    c.drawImage(str(img["path"]), left + 2 * mm, y - 220 * mm, width=usable - 4 * mm, height=220 * mm, preserveAspectRatio=True, anchor="n")
                except Exception:
                    c.setFont("Times-Italic", 10)
                    c.drawString(left, y - 10 * mm, f"Gagal memuat gambar scan: {img['label']}")
                c.showPage()
                page_counter[0] += 1


def add_lpj_word_pages(doc, data: Dict, selected: set):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls
    from docx.shared import Mm, Pt, RGBColor

    font_name = "Bookman Old Style"

    def set_borders(cell, top="none", bottom="none", left="none", right="none", bot_sz="6", bot_val="single"):
        xml = f'<w:tcBorders {nsdecls("w")}>'
        for side, val in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
            if val == "single":
                sz = bot_sz if side == "bottom" else "6"
                s_val = bot_val if side == "bottom" else "single"
                xml += f'<w:{side} w:val="{s_val}" w:sz="{sz}" w:space="0" w:color="000000"/>'
            else:
                xml += f'<w:{side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        xml += "</w:tcBorders>"
        cell._tc.get_or_add_tcPr().append(parse_xml(xml))

    def set_page_blue_border(sec):
        pg_borders = parse_xml(
            f'<w:pgBorders {nsdecls("w")} w:offsetFrom="page">'
            '<w:top w:val="single" w:sz="14" w:space="24" w:color="1E3A8A"/>'
            '<w:left w:val="single" w:sz="14" w:space="24" w:color="1E3A8A"/>'
            '<w:bottom w:val="single" w:sz="14" w:space="24" w:color="1E3A8A"/>'
            '<w:right w:val="single" w:sz="14" w:space="24" w:color="1E3A8A"/>'
            "</w:pgBorders>"
        )
        sec._sectPr.append(pg_borders)

    def apply_f4_lpj(sec):
        sec.page_width = Mm(215.9)
        sec.page_height = Mm(330)
        sec.top_margin = Mm(18)
        sec.bottom_margin = Mm(18)
        sec.left_margin = Mm(24)
        sec.right_margin = Mm(22)

    def p_lpj(text: str, bold=False, italic=False, underline=False, size=11, align=WD_ALIGN_PARAGRAPH.LEFT, before=0, after=4, indent_mm=0.0, hanging_mm=0.0, line_sp=1.35):
        p = doc.add_paragraph()
        p.alignment = align
        p.paragraph_format.space_before = Pt(before)
        p.paragraph_format.space_after = Pt(after)
        p.paragraph_format.line_spacing = line_sp
        if indent_mm:
            p.paragraph_format.first_line_indent = Mm(indent_mm)
        if hanging_mm:
            p.paragraph_format.left_indent = Mm(hanging_mm)
            p.paragraph_format.first_line_indent = Mm(-hanging_mm)
        r = p.add_run(text)
        r.bold = bold
        r.italic = italic
        r.underline = underline
        r.font.name = font_name
        r.font.size = Pt(size)
        r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_kop_table():
        tbl = doc.add_table(rows=1, cols=2)
        c0, c1 = tbl.rows[0].cells
        c0.width = Mm(28)
        c1.width = Mm(142)
        set_borders(c0, bottom="single", bot_sz="18", bot_val="thickThinSmallGap")
        set_borders(c1, bottom="single", bot_sz="18", bot_val="thickThinSmallGap")
        logo = data.get("logo_path")
        if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg"):
            try:
                p0 = c0.paragraphs[0]
                p0.alignment = WD_ALIGN_PARAGRAPH.CENTER
                p0.add_run().add_picture(str(logo), width=Mm(21))
            except Exception:
                pass
        p1 = c1.paragraphs[0]
        p1.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p1.paragraph_format.space_after = Pt(2)
        r1 = p1.add_run(data["kop_line1"])
        r1.bold = True
        r1.font.name = font_name
        r1.font.size = Pt(12.5)
        if data["kop_line2"]:
            p2 = c1.add_paragraph()
            p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p2.paragraph_format.space_after = Pt(2)
            r2 = p2.add_run(data["kop_line2"])
            r2.bold = True
            r2.font.name = font_name
            r2.font.size = Pt(17)
        p3 = c1.add_paragraph()
        p3.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p3.paragraph_format.space_after = Pt(4)
        r3 = p3.add_run(data["kop_alamat"])
        r3.italic = True
        r3.font.name = font_name
        r3.font.size = Pt(9)

    def add_sig_right(show_date=True):
        tbl = doc.add_table(rows=1, cols=2)
        c0, c1 = tbl.rows[0].cells
        c0.width = Mm(90)
        c1.width = Mm(80)
        set_borders(c0)
        set_borders(c1)
        p = c1.paragraphs[0]
        p.paragraph_format.space_after = Pt(2)
        if show_date:
            r = p.add_run(f"{data['kota']}, {data['tanggal_panjang']}\n")
            r.font.name = font_name
            r.font.size = Pt(11)
        rj = p.add_run(f"Kepala {data['nama_madrasah']}")
        rj.font.name = font_name
        rj.font.size = Pt(11)

        stempel = data.get("stempel_path")
        if stempel and stempel.suffix.lower() in (".png", ".jpg", ".jpeg"):
            try:
                ps = c1.add_paragraph()
                ps.add_run().add_picture(str(stempel), width=Mm(20))
            except Exception:
                c1.add_paragraph().paragraph_format.space_after = Pt(36)
        else:
            sp = c1.add_paragraph()
            sp.paragraph_format.space_before = Pt(34)
            sp.paragraph_format.space_after = Pt(12)

        pn = c1.add_paragraph()
        rn = pn.add_run(str(data["profil"].get("nama_kepala") or "..............................").upper())
        rn.bold = True
        rn.underline = True
        rn.font.name = font_name
        rn.font.size = Pt(11)

    if "COVER_LPJ" in selected:
        apply_f4_lpj(doc.sections[0])
        set_page_blue_border(doc.sections[0])
        for idx, ln in enumerate([
            "LAPORAN PERTANGGUNGJAWABAN (LPJ)",
            "BANTUAN PENYELENGGARAAN PENDIDIKAN DINIYAH",
            "DAN GURU SWASTA (BPPDGS)",
            "SUMBERDANA BANTUAN KEUANGAN KHUSUS (BKK)",
            f"PROVINSI {(data['provinsi'] or 'JAWA TIMUR').upper()}",
            "TAHUN 2026",
        ]):
            p_lpj(ln, bold=True, size=13, align=WD_ALIGN_PARAGRAPH.CENTER, before=18 if idx == 0 else 0, after=2)

        logo = data.get("logo_path")
        if logo and logo.suffix.lower() in (".png", ".jpg", ".jpeg"):
            try:
                pl = doc.add_paragraph()
                pl.alignment = WD_ALIGN_PARAGRAPH.CENTER
                pl.paragraph_format.space_before = Pt(28)
                pl.paragraph_format.space_after = Pt(76)
                pl.add_run().add_picture(str(logo), width=Mm(60))
            except Exception:
                p_lpj("", after=180)
        else:
            p_lpj("", after=210)

        tbl_cov = doc.add_table(rows=5, cols=3)
        for ri, (k, v) in enumerate([
            ("NAMA LEMBAGA", data["nama_madrasah"].upper()),
            ("ALAMAT LEMBAGA", (data["alamat_lembaga"] or "-").upper()),
            ("DESA", (data["desa"] or "-").upper()),
            ("KECAMATAN", (data["kecamatan"] or "-").upper()),
            ("KABUPATEN", (data["kabupaten"] or "-").upper()),
        ]):
            rc = tbl_cov.rows[ri].cells
            rc[0].width, rc[1].width, rc[2].width = Mm(58), Mm(6), Mm(106)
            for c_i, txt in ((0, k), (1, ":"), (2, v)):
                set_borders(rc[c_i])
                p = rc[c_i].paragraphs[0]
                p.paragraph_format.space_after = Pt(4)
                r = p.add_run(txt)
                r.bold = True
                r.font.name = font_name
                r.font.size = Pt(11)

    has_body_lpj = any(
        k in selected
        for k in ("SURAT_PENGANTAR", "SURAT_LAPORAN", "BAB_I", "BAB_II", "BAB_III", "PERNYATAAN", "SCAN_PENGAMBILAN")
    )
    if "COVER_LPJ" in selected:
        if has_body_lpj:
            body_sec = doc.add_section()
            apply_f4_lpj(body_sec)
    elif has_body_lpj:
        apply_f4_lpj(doc.sections[0])

    first_lpj_body = True

    def start_lpj_page():
        nonlocal first_lpj_body
        if not first_lpj_body:
            doc.add_page_break()
        first_lpj_body = False

    if "SURAT_PENGANTAR" in selected:
        start_lpj_page()
        add_kop_table()
        p_lpj("SURAT PENGANTAR", bold=True, underline=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, before=12, after=2)
        p_lpj(f"Nomor : {data['nomor_surat_pengantar'] or '...................................'}", size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER, after=14)

        to_tbl = doc.add_table(rows=1, cols=2)
        c0, c1 = to_tbl.rows[0].cells
        c0.width, c1.width = Mm(94), Mm(76)
        set_borders(c0)
        set_borders(c1)
        p_to = c1.paragraphs[0]
        p_to.paragraph_format.space_after = Pt(8)
        to_lines = ["Kepada :"]
        for idx, dl in enumerate(data["dinas_lines"]):
            to_lines.append(f"Yth. {dl}" if idx == 0 and not dl.lower().startswith("yth") else dl)
        to_lines.extend([f"Kabupaten {data['kabupaten'] or '..................'}", "Di"])
        for line in to_lines:
            rt = p_to.add_run(line + "\n")
            rt.font.name = font_name
            rt.font.size = Pt(10.5)
        rk = p_to.add_run((data["kabupaten"] or "..................").upper())
        rk.underline = True
        rk.font.name = font_name
        rk.font.size = Pt(10.5)

        p_lpj("", after=4)
        tbl_sp = doc.add_table(rows=2, cols=4)
        widths = [Mm(12), Mm(80), Mm(32), Mm(46)]
        for ci, htxt in enumerate(["NO", "JENIS SURAT YANG DIKIRIM", "JUMLAH", "KETERANGAN"]):
            cell = tbl_sp.rows[0].cells[ci]
            cell.width = widths[ci]
            set_borders(cell, "single", "single", "single", "single")
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            r = p.add_run(htxt)
            r.bold = True
            r.font.name = font_name
            r.font.size = Pt(10)

        jenis_txt = (
            f"Laporan Pertanggungjawaban Penerimaan dan Penggunaan Dana Bantuan Penyelenggaraan Pendidikan Diniyah Dan Guru Swasta (BPPDGS) "
            f"Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi {data['provinsi'] or 'Jawa Timur'} Tahun 2026 {data['periode_laporan']} "
            f"Sebesar {fmt_rp_dot_dash(data['total_diterima'])} ({data['total_diterima_terbilang']})."
        )
        for ci, (txt, al) in enumerate([
            ("1", WD_ALIGN_PARAGRAPH.CENTER),
            (jenis_txt, WD_ALIGN_PARAGRAPH.JUSTIFY),
            ("1(satu) bendel", WD_ALIGN_PARAGRAPH.LEFT),
            ("Dikirim dengan hormat sebagai laporan untuk menjadikan periksa", WD_ALIGN_PARAGRAPH.LEFT),
        ]):
            cell = tbl_sp.rows[1].cells[ci]
            cell.width = widths[ci]
            set_borders(cell, "single", "single", "single", "single")
            p = cell.paragraphs[0]
            p.alignment = al
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(6)
            r = p.add_run(txt)
            r.font.name = font_name
            r.font.size = Pt(10)

        p_lpj("", before=20, after=6)
        add_sig_right(show_date=True)

    if "SURAT_LAPORAN" in selected:
        start_lpj_page()
        add_kop_table()
        p_lpj(f"{data['kota']}, {data['tanggal_panjang']}", size=10.5, align=WD_ALIGN_PARAGRAPH.RIGHT, before=10, after=8)

        mt = doc.add_table(rows=3, cols=2)
        for ri, (k, v, u) in enumerate([
            ("Nomor", f": {data['nomor_surat_laporan'] or '...................................'}", False),
            ("Lamp.", ": 1 Bendel", False),
            ("Perihal", ": Laporan Pertanggungjawaban BPPDGS tahun 2026", True),
        ]):
            c0, c1 = mt.rows[ri].cells
            c0.width, c1.width = Mm(26), Mm(144)
            set_borders(c0)
            set_borders(c1)
            r0 = c0.paragraphs[0].add_run(k)
            r0.font.name = font_name
            r0.font.size = Pt(10.5)
            r1 = c1.paragraphs[0].add_run(v)
            r1.bold = u
            r1.underline = u
            r1.font.name = font_name
            r1.font.size = Pt(10.5)

        p_lpj("Kepada", size=10.5, before=12, after=2)
        p_lpj(f"Yth. Bupati {data['kabupaten'] or '..................'}", size=10.5, after=2)
        p_lpj("c.q. Kepala Dinas Pendidikan", size=10.5, indent_mm=10, after=2)
        if data["alamat_dinas"]:
            p_lpj(data["alamat_dinas"], size=10.5, indent_mm=10, after=2)
        p_lpj("di", size=10.5, indent_mm=10, after=2)
        p_lpj((data["kabupaten"] or "..................").upper(), bold=True, underline=True, size=10.5, indent_mm=10, after=12)

        p_lpj("Kami yang bertanda tangan dibawah ini:", size=10.5, after=4)
        it_tbl = doc.add_table(rows=3, cols=2)
        for ri, (k, v) in enumerate([
            ("Nama", f": {data['profil'].get('nama_kepala') or '..............................'}"),
            ("Jabatan", f": Kepala {data['nama_madrasah']}"),
            ("Alamat", f": Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}\n  Kabupaten {data['kabupaten'] or '-'}"),
        ]):
            c0, c1 = it_tbl.rows[ri].cells
            c0.width, c1.width = Mm(32), Mm(138)
            set_borders(c0)
            set_borders(c1)
            for c_i, t_txt in ((c0, k), (c1, v)):
                rx = c_i.paragraphs[0].add_run(t_txt)
                rx.font.name = font_name
                rx.font.size = Pt(10.5)

        p_lpj("Dengan ini melaporkan bahwa :", size=10.5, before=10, after=4)
        p_lpj(
            f"1. Telah menerima dana bantuan penyelenggaran Pendidikan Diniyah dan Guru Swasta Sumberdana Bantuan Keuangan Khusus (Bkk) Provinsi {data['provinsi'] or 'Jawa Timur'} tahun anggaran 2026, sebesar Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']})",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6, line_sp=1.45, after=6
        )
        p_lpj(
            "2. Dana tersebut telah dipergunakan untuk operasional penyelenggaran Pendidikan Diniyah sesuai dengan rencana anggaran dan biaya yang dilampirkan pada nota perjanjian hibah daerah tahun 2026.",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6, line_sp=1.45, after=8
        )
        p_lpj("Demikian laporan ini disampaikan, untuk dipergunakan sebagaimana mestinya", size=10.5, after=14)
        add_sig_right(show_date=False)

    if "BAB_I" in selected:
        start_lpj_page()
        p_lpj("BAB I", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=2)
        p_lpj("PENDAHULUAN", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=16)
        p_lpj("A. Latar Belakang", size=11, after=6)
        thn_txt = f" didirikan pada tahun {data['tahun_berdiri']}" if data["tahun_berdiri"] else ""
        for para in [
            "Madrasah diniyah merupakan lembaga Pendidikan pembentuk akhlak paling utama, Madrasah sebagai tempat Pendidikan yang sebenarnya dimana pembentukan karakter diawasi pelaksanaanya.",
            "Agama sebagai jadi diri bangsa Indonesia sebagai bentuk pelaksanaan Sila pertama Pancasila Ketuhanan Yang Maha Esa, Manusia yang berketuhanan bisa melaksanakan fungsinya apabila mengenal dan mengerti agamanya.",
            "Pada Agama Islam Pendidikan agama secara khusus dilaksanakan melalui sekolah-sekolah agama yang kita kenal dengan madrasah. Madrasah diniyah memberikan pembelajaran dan pendidikan bagi anak-anak Islam dalam memahami sekaligus mempraktekan agama.",
            f"{data['nama_madrasah']} beralamat di Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}{thn_txt}, melayani pendidikan diniyah untuk masyarakat Desa {data['desa'] or '-'} Kecamatan {data['kecamatan'] or '-'} dan sekitarnya.",
            f"Pada tahun 2026 {data['nama_madrasah']} mendapat Dana bantuan Penyelenggarakan Pendidikan Diniyah dan Guru Swasta (BPPDGS) dari Pemerintah Kabupaten {data['kabupaten'] or '-'} Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']}), dengan bantuan ini diharapkan operasional penyelenggaraan di {data['nama_madrasah']} dapat berjalan lebih baik dan lancar.",
        ]:
            p_lpj(para, size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.5, after=8)

    if "BAB_II" in selected:
        start_lpj_page()
        p_lpj("BAB II", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=2)
        p_lpj("PELAKSANAAN PROGRAM", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=14)
        p_lpj(
            f"Pelaksanaan bantuan Penyelenggarakan Pendidikan Diniyah dan Guru Swasta (BPPDGS) dari Pemerintah Kabupaten {data['kabupaten'] or '-'} Rp. {fmt_rp_comma(data['total_diterima'])} ({data['total_diterima_terbilang']}), digunakan untuk membiayai operasional penyelenggaraan pendidikan dengan uraian sebagai berikut :",
            size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.45, after=10
        )

        tbl_b2 = doc.add_table(rows=len(data["rincian_items"]) + 2, cols=3)
        b2_w = [Mm(12), Mm(115), Mm(43)]
        for ci, htxt in enumerate(["No", "Rincian Program / Kegiatan", "Rencana Kebutuhan Biaya (Rp)"]):
            cell = tbl_b2.rows[0].cells[ci]
            cell.width = b2_w[ci]
            set_borders(cell, "single", "single", "single", "single")
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            r = p.add_run(htxt)
            r.font.name = font_name
            r.font.size = Pt(10)

        for idx, item in enumerate(data["rincian_items"], 1):
            rc = tbl_b2.rows[idx].cells
            for ci, (txt, al) in enumerate([
                (item["no"], WD_ALIGN_PARAGRAPH.CENTER),
                (item["uraian"], WD_ALIGN_PARAGRAPH.LEFT),
                ("" if item["is_header"] else fmt_rp_table(item["jumlah"]), WD_ALIGN_PARAGRAPH.RIGHT),
            ]):
                rc[ci].width = b2_w[ci]
                set_borders(rc[ci], "single", "single", "single", "single")
                p = rc[ci].paragraphs[0]
                p.alignment = al
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(2)
                r = p.add_run(txt)
                r.font.name = font_name
                r.font.size = Pt(9.5)

        tot_r = tbl_b2.rows[-1].cells
        merged_lbl = tot_r[0].merge(tot_r[1])
        merged_lbl.width = b2_w[0] + b2_w[1]
        set_borders(merged_lbl, "single", "single", "single", "single")
        p_lbl = merged_lbl.paragraphs[0]
        p_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r_lbl = p_lbl.add_run("JUMLAH")
        r_lbl.font.name = font_name
        r_lbl.font.size = Pt(10)

        tot_r[2].width = b2_w[2]
        set_borders(tot_r[2], "single", "single", "single", "single")
        p_amt = tot_r[2].paragraphs[0]
        p_amt.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        r_amt = p_amt.add_run(fmt_rp_comma(data["jumlah_total"]))
        r_amt.italic = True
        r_amt.font.name = font_name
        r_amt.font.size = Pt(10)

        doc.add_page_break()
        p_lpj(
            "Dengan bantuan ini madrasah diniyah diringankan didalam melaksanakan operasional. Lembaga penyelenggara, ustad/ pendidik dan santri mendapat bantuan yang bisa dibebankan pada bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) sehingga pelaksanaan kegiatan belajar dan mengajar di madrasah menjadi lancar dan optimal.",
            size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.5, after=10
        )
        p_lpj(
            f"Adapun pelaksanaan bantuan penyelenggaraan Pendidikan Diniyah dan guru swasta digunakan untuk membiayai beban pengeluaran {data['periode_laporan']}.",
            size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.5, after=10
        )

    if "BAB_III" in selected:
        start_lpj_page()
        p_lpj("BAB III", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=2)
        p_lpj("PENUTUP", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=14)
        p_lpj("A. Kesimpulan", size=11, after=4)
        for item in [
            "-   Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), dapat berjalan lancar dan tidak menemui kendala yang berarti mulai dari tahap persiapan sampai dengan pelaksanaan kegiatan.",
            "-   Kegiatan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS), sangat diperlukan untuk menunjang belajar mengajar di madrasah, kehadiran madrasah diniyah dalam membentuk budaya dan karakter bangsa sangat penting dan tidak tergantikan.",
        ]:
            p_lpj(item, size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6.5, line_sp=1.45, after=6)

        p_lpj("B. Saran dan Harapan", size=11, before=6, after=4)
        for item in [
            "-   Jumlah bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) belum mencukupi sepenuhnya dalam penyelenggaraan operasional pendidikan.",
            "-   Dengan jumlah bantuan yang mencukupi diharapkan peran madrasah diniyah di dalam menciptakan generasi bangsa yang beriman, bertakwa dan berkarakter pancasila dapat terwujud.",
        ]:
            p_lpj(item, size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6.5, line_sp=1.45, after=6)

        p_lpj(
            "Demikian laporan pertanggungjawaban pelaksanaan bantuan penyelenggaraan pendidikan diniyah dan guru swasta (BPPDGS) ini kami sampaikan dengan sebenar-benarnya. Bukti-bukti pengeluaran dan penggunaan dana dilampirkan sebagai satu kesatuan tidak terpisahkan dari laporan ini.",
            size=11, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.45, before=6, after=14
        )
        add_sig_right(show_date=True)

    if "PERNYATAAN" in selected:
        start_lpj_page()
        add_kop_table()
        p_lpj("PERNYATAAN TANGGUNG JAWAB", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, before=12, after=14)
        p_lpj("Yang bertanda tangan di bawah ini :", size=10.5, after=4)

        it_p = doc.add_table(rows=3, cols=2)
        for ri, (k, v) in enumerate([
            ("Nama", f": {data['profil'].get('nama_kepala') or '..............................'}"),
            ("Jabatan", f": Kepala/Pengelola {data['nama_madrasah']}"),
            ("Alamat", f": Desa {data['desa'] or '-'}, Kecamatan {data['kecamatan'] or '-'}, Kabupaten {data['kabupaten'] or '-'}"),
        ]):
            c0, c1 = it_p.rows[ri].cells
            c0.width, c1.width = Mm(28), Mm(142)
            set_borders(c0)
            set_borders(c1)
            for ci_cell, txt in ((c0, k), (c1, v)):
                r = ci_cell.paragraphs[0].add_run(txt)
                r.font.name = font_name
                r.font.size = Pt(10.5)

        p_lpj("dengan ini menyatakan bahwa:", size=10.5, before=8, after=4)
        p_lpj(
            f"1. Belanja Bantuan Operasional Penyelenggaraan Madrasah Diniyah dan Guru Swasta (BPPDGS) Sumberdana Bantuan Keuangan Khusus (BKK) Provinsi {data['provinsi'] or 'Jawa Timur'} Tahun 2026 telah digunakan dalam rangka mendukung operasional Madrasah Diniyah dan Guru Swasta (BPPDGS) dan tidak untuk keperluan pribadi.",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6, line_sp=1.4, after=6
        )
        p_lpj(
            "2. Penggunaan Belanja Bantuan Operasional Madrasah Diniyah dan Guru Swasta (BPPDGS) adalah sebagai berikut:",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6, line_sp=1.4, after=4
        )

        rinc_tbl = doc.add_table(rows=5, cols=4)
        for ri, (lbl, cur, amt) in enumerate([
            ("Penerimaan Dana BPPDGS", "Rp.", fmt_rp_comma(data["total_diterima"])),
            ("Penggunaan Dana BPPDGS", "", ""),
            ("a. Bantuan Santri", "Rp", fmt_rp_comma(data["bantuan_santri"])),
            ("b. Bantuan Guru", "Rp", fmt_rp_comma(data["bantuan_guru"])),
            ("(Bukti penggunaan terlampir)", "", ""),
        ]):
            rc = rinc_tbl.rows[ri].cells
            rc[0].width, rc[1].width, rc[2].width, rc[3].width = Mm(16), Mm(82), Mm(12), Mm(40)
            for ci, (txt, al) in enumerate([("", WD_ALIGN_PARAGRAPH.LEFT), (lbl, WD_ALIGN_PARAGRAPH.LEFT), (cur, WD_ALIGN_PARAGRAPH.LEFT), (amt, WD_ALIGN_PARAGRAPH.RIGHT)]):
                set_borders(rc[ci])
                p = rc[ci].paragraphs[0]
                p.alignment = al
                r = p.add_run(txt)
                r.font.name = font_name
                r.font.size = Pt(10.5)

        p_lpj(
            "3. Apabila dikemudian hari pernyataan ini tidak sesuai dengan keadaan yang sebenarnya, saya bersedia dikenakan sanksi administrasi dan/atau dituntut ganti rugi dan/atau tuntutan lainnya sesuai dengan ketentuan peraturan perundang-undangan yang berlaku.",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, hanging_mm=6, line_sp=1.4, before=6, after=6
        )
        p_lpj(
            "Demikian surat pernyataan ini dibuat dengan sebenarnya, untuk dipergunakan sebagaimana mestinya.",
            size=10.5, align=WD_ALIGN_PARAGRAPH.JUSTIFY, indent_mm=12.7, line_sp=1.4, after=14
        )
        add_sig_right(show_date=True)

    if "SCAN_PENGAMBILAN" in selected:
        start_lpj_page()
        p_lpj("SCAN PENGAMBILAN DANA BPPDGS", bold=True, underline=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=14)
        if not data["scan_images"]:
            t_empty = doc.add_table(rows=1, cols=1)
            set_borders(t_empty.rows[0].cells[0], "single", "single", "single", "single")
            p_e = t_empty.rows[0].cells[0].paragraphs[0]
            p_e.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_e.paragraph_format.space_before = Pt(36)
            p_e.paragraph_format.space_after = Pt(36)
            re_run = p_e.add_run("Belum ada file scan buku tabungan / bukti pengambilan dana BPPDGS yang diunggah. Silakan unggah pada menu Pencairan Dana atau Dokumen Pendukung.")
            re_run.italic = True
            re_run.font.name = font_name
            re_run.font.size = Pt(10)
        else:
            for idx, img in enumerate(data["scan_images"]):
                if idx > 0:
                    doc.add_page_break()
                    p_lpj("SCAN PENGAMBILAN DANA BPPDGS", bold=True, underline=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, after=14)
                try:
                    pi = doc.add_paragraph()
                    pi.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    pi.add_run().add_picture(str(img["path"]), width=Mm(155))
                except Exception:
                    p_lpj(f"Gagal memuat gambar scan: {img['label']}", italic=True, size=10)
