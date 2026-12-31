from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

from config.settings import EXPORT_EXCEL_DIR
from database.database import DatabaseManager
from services.accounting_service import AccountingService
from services.formatting import format_tanggal_id, format_tanggal_panjang_id


class ExcelGenerator:
    def __init__(self, db: DatabaseManager):
        self.db = db

    def generate_rekap_excel(
        self,
        out_path: Path | None = None,
        mode: str = "TAHUNAN",
        bulan: str = "",
        tanggal: str = "",
    ) -> Path:
        dest = out_path or (EXPORT_EXCEL_DIR / "REKAP_SPJ_2026.xlsx")
        dest.parent.mkdir(parents=True, exist_ok=True)
        wb = Workbook()
        header_fill = PatternFill(start_color="14532D", end_color="14532D", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF")

        with self.db.connect() as conn:
            profil = conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone()
            pagus = conn.execute("SELECT * FROM pagu_anggaran WHERE tahun = 2026").fetchall()
            pencairans = conn.execute("SELECT * FROM pencairan_dana WHERE status != 'DIBATALKAN' ORDER BY tanggal_pencairan ASC").fetchall()
            alokasis = conn.execute(
                """SELECT a.*, k.nama_kategori,
                          COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) AS realisasi
                   FROM alokasi_anggaran a JOIN kategori_belanja k ON k.id = a.kategori_id"""
            ).fetchall()
            kas = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku = 'KAS' ORDER BY tanggal ASC, id ASC").fetchall()
            bank = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku = 'BANK' ORDER BY tanggal ASC, id ASC").fetchall()
            trxs = conn.execute(
                """SELECT t.*, k.nama_kategori FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
                   WHERE t.status != 'DIBATALKAN' ORDER BY t.tanggal ASC"""
            ).fetchall()

        ws1 = wb.active
        ws1.title = "Ringkasan SPJ 2026"
        ws1.append(["LAPORAN PERTANGGUNGJAWABAN BOS MADRASAH DINIYAH 2026"])
        ws1["A1"].font = Font(bold=True, size=13, color="14532D")
        if profil:
            ws1.append(["Nama Madrasah", profil["nama_madrasah"]])
            ws1.append(["Nomor Identitas", profil["nomor_identitas"] or "-"])
            ws1.append(["Alamat", profil["alamat"] or "-"])
            ws1.append(["Kepala Madrasah", profil["nama_kepala"] or "-"])
            ws1.append(["Bendahara", profil["nama_bendahara"] or "-"])
        total_pagu = sum(float(p["pagu"]) for p in pagus)
        total_cair = sum(float(p["jumlah"]) for p in pencairans)
        total_real = sum(float(t["total_dibayar"]) for t in trxs if t["jenis_transaksi"] == "PENGELUARAN")
        ws1.append([])
        ws1.append(["Total Pagu BOS 2026", total_pagu])
        ws1.append(["Total Dana Diterima", total_cair])
        ws1.append(["Total Realisasi Belanja", total_real])
        ws1.append(["Sisa Saldo", total_cair - total_real])

        def style_header(sheet):
            for cell in sheet[1]:
                cell.fill = header_fill
                cell.font = header_font

        ws2 = wb.create_sheet("Alokasi & Realisasi")
        ws2.append(["Kode", "Kategori", "Kegiatan", "Anggaran", "Realisasi", "Sisa"])
        style_header(ws2)
        for a in alokasis:
            ws2.append([a["kode_anggaran"], a["nama_kategori"], a["nama_kegiatan"], a["jumlah_anggaran"], a["realisasi"], a["jumlah_anggaran"] - a["realisasi"]])

        # Sheet Buku Kas Umum (T-Account format matching screenshot)
        bku_sheet = AccountingService(self.db).get_bku_sheet_data(mode=mode, bulan=bulan, tanggal=tanggal)
        sbku = wb.create_sheet("Buku Kas Umum")
        sbku.merge_cells("A1:H1")
        sbku["A1"] = "BUKU KAS UMUM"
        sbku["A1"].font = Font(bold=True, size=14, color="0F172A")
        sbku["A1"].alignment = Alignment(horizontal="center", vertical="middle")
        sbku["A1"].fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
        sbku.row_dimensions[1].height = 26

        p_meta = bku_sheet["profil"] or {}
        alamat_full = ", ".join(x for x in [p_meta.get("alamat", ""), f"Desa {p_meta['desa']}" if p_meta.get("desa") else ""] if x) or "-"
        meta_bku = [
            ("Nama Sekolah", p_meta.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum"),
            ("Alamat", alamat_full),
            ("Kecamatan", p_meta.get("kecamatan") or "-"),
            ("Kabupaten", p_meta.get("kabupaten") or "-"),
            ("Bulan", bku_sheet["periode_label"]),
        ]
        for i, (k, v) in enumerate(meta_bku):
            sbku.cell(row=3 + i, column=1, value=k).font = Font(bold=True, size=10)
            sbku.cell(row=3 + i, column=2, value=v).font = Font(size=10)

        thin = Side(style="thin", color="64748B")
        light_side = Side(style="thin", color="CBD5E1")
        border_hdr = Border(left=thin, right=thin, top=thin, bottom=thin)
        border_cell = Border(left=light_side, right=light_side, top=light_side, bottom=light_side)

        sbku.merge_cells("A9:D9")
        sbku.merge_cells("E9:H9")
        sbku["A9"] = "PENERIMAAN"
        sbku["E9"] = "PENGELUARAN"
        for col in range(1, 9):
            c = sbku.cell(row=9, column=col)
            c.font = Font(bold=True, size=11)
            c.alignment = Alignment(horizontal="center", vertical="middle")
            c.fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
            c.border = border_hdr

        hdrs = ["Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)", "Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)"]
        for col, h_txt in enumerate(hdrs, 1):
            c = sbku.cell(row=10, column=col, value=h_txt)
            c.font = Font(bold=True, size=10)
            c.alignment = Alignment(horizontal="center", vertical="middle")
            c.fill = PatternFill(start_color="D1D5DB", end_color="D1D5DB", fill_type="solid")
            c.border = border_hdr
        sbku.row_dimensions[10].height = 22

        acc_fmt = '#,##0.00;[Red](#,##0.00);"-"'
        l_rows = bku_sheet["penerimaan_rows"]
        r_rows = bku_sheet["pengeluaran_rows"]
        max_bku = max(len(l_rows), len(r_rows), 4)
        for i in range(max_bku):
            rn = 11 + i
            lr = l_rows[i] if i < len(l_rows) else None
            rr = r_rows[i] if i < len(r_rows) else None
            vals = [
                lr["tanggal"] if lr else "",
                lr["uraian"] if lr else "",
                lr["no_bukti"] if lr else "",
                lr["jumlah"] if lr else None,
                rr["tanggal"] if rr else "",
                rr["uraian"] if rr else "",
                rr["no_bukti"] if rr else "",
                rr["jumlah"] if rr else None,
            ]
            for col, val in enumerate(vals, 1):
                c = sbku.cell(row=rn, column=col, value=val)
                c.border = border_cell
                if col in (4, 8):
                    c.number_format = acc_fmt
                if col in (2, 6):
                    c.alignment = Alignment(wrap_text=True, vertical="top")

        cur = 11 + max_bku
        for ll, lv, rl, rv in [
            ("JUMLAH PENERIMAAN", bku_sheet["jumlah_penerimaan"], "JUMLAH PENGELUARAN", bku_sheet["jumlah_pengeluaran"]),
            ("SALDO AKHIR", bku_sheet["saldo_akhir"], "SALDO AKHIR", bku_sheet["saldo_akhir"]),
            ("JUMLAH PENUTUPAN", bku_sheet["jumlah_penutupan"], "JUMLAH PENUTUPAN", bku_sheet["jumlah_penutupan"]),
        ]:
            sbku.merge_cells(start_row=cur, start_column=1, end_row=cur, end_column=3)
            sbku.merge_cells(start_row=cur, start_column=5, end_row=cur, end_column=7)
            sbku.cell(row=cur, column=1, value=ll)
            sbku.cell(row=cur, column=4, value=lv).number_format = acc_fmt
            sbku.cell(row=cur, column=5, value=rl)
            sbku.cell(row=cur, column=8, value=rv).number_format = acc_fmt
            for col in range(1, 9):
                cell = sbku.cell(row=cur, column=col)
                cell.font = Font(bold=True, size=10)
                cell.border = border_hdr
            cur += 1

        cur += 1
        sbku.cell(row=cur, column=1, value="CATATAN PEMERIKSAAN DATA").font = Font(bold=True, size=10)
        for idx, note in enumerate(bku_sheet["catatan_pemeriksaan"]):
            cur += 1
            sbku.cell(row=cur, column=1, value=note).font = Font(bold=(idx == 0), size=9.5)

        cur += 2
        kota = p_meta.get("kabupaten") or p_meta.get("kecamatan") or "Madrasah"
        sbku.merge_cells(start_row=cur, start_column=1, end_row=cur, end_column=4)
        sbku.merge_cells(start_row=cur, start_column=5, end_row=cur, end_column=8)
        sbku.cell(row=cur, column=1, value="Mengetahui,").alignment = Alignment(horizontal="center")
        sbku.cell(row=cur, column=5, value=f"{kota}, {format_tanggal_panjang_id(bku_sheet['closing_date_iso'])}").alignment = Alignment(horizontal="center")

        sbku.merge_cells(start_row=cur + 1, start_column=1, end_row=cur + 1, end_column=4)
        sbku.merge_cells(start_row=cur + 1, start_column=5, end_row=cur + 1, end_column=8)
        sbku.cell(row=cur + 1, column=1, value="Kepala Madrasah").alignment = Alignment(horizontal="center")
        sbku.cell(row=cur + 1, column=5, value="Bendahara").alignment = Alignment(horizontal="center")

        sbku.merge_cells(start_row=cur + 5, start_column=1, end_row=cur + 5, end_column=4)
        sbku.merge_cells(start_row=cur + 5, start_column=5, end_row=cur + 5, end_column=8)
        c_k = sbku.cell(row=cur + 5, column=1, value=p_meta.get("nama_kepala") or "( .............................. )")
        c_b = sbku.cell(row=cur + 5, column=5, value=p_meta.get("nama_bendahara") or "( .............................. )")
        c_k.font = Font(bold=True)
        c_b.font = Font(bold=True)
        c_k.alignment = Alignment(horizontal="center")
        c_b.alignment = Alignment(horizontal="center")

        for col_letter, width_val in [("A", 13), ("B", 42), ("C", 14), ("D", 18), ("E", 13), ("F", 42), ("G", 14), ("H", 18)]:
            sbku.column_dimensions[col_letter].width = width_val

        for title, rows in [("Buku Pembantu Kas", kas), ("Buku Pembantu Bank", bank)]:
            sh = wb.create_sheet(title)
            sh.append(["No", "Tanggal", "No. Bukti", "Uraian", "Penerimaan", "Pengeluaran", "Saldo"])
            style_header(sh)
            for idx, r in enumerate(rows, 1):
                sh.append([idx, format_tanggal_id(r["tanggal"]), r["nomor_bukti"], r["uraian"], r["penerimaan"], r["pengeluaran"], r["saldo"]])

        ws_t = wb.create_sheet("Daftar Transaksi")
        ws_t.append(["No", "Nomor Transaksi", "Tanggal", "Jenis", "Kategori", "Uraian", "Penerima", "Metode", "Total", "Persetujuan"])
        style_header(ws_t)
        for idx, t in enumerate(trxs, 1):
            ws_t.append([idx, t["nomor_transaksi"], format_tanggal_id(t["tanggal"]), t["jenis_transaksi"], t["nama_kategori"] or "-", t["uraian"], t["nama_penerima"], t["metode_pembayaran"], t["total_dibayar"], t["status_persetujuan"]])

        wb.save(str(dest))
        return dest
