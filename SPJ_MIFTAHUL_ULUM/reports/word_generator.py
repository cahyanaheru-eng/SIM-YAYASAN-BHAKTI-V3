from datetime import date
from pathlib import Path
from typing import List, Optional

from config.settings import EXPORT_WORD_DIR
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
from reports.lpj_template import add_lpj_word_pages, build_lpj_master_data
from templates.kop_surat import resolve_asset_path


class WordGenerator:
    def __init__(self, db: DatabaseManager):
        self.db = db
        self.accounting = AccountingService(db)

    def generate_spj_word_docx(
        self,
        sections: Optional[List[str]] = None,
        include_sptjm: bool = True,
        out_path: Path | None = None,
    ) -> Path:
        try:
            from docx import Document
            from docx.enum.section import WD_ORIENT
            from docx.enum.text import WD_ALIGN_PARAGRAPH
            from docx.oxml import parse_xml
            from docx.oxml.ns import nsdecls
            from docx.shared import Mm, Pt, RGBColor
        except ImportError as exc:
            raise RuntimeError(
                "Library 'python-docx' belum terpasang. Jalankan 'pip install python-docx' atau gunakan file EXE hasil build.bat."
            ) from exc

        dest = out_path or (EXPORT_WORD_DIR / "SPJ_LENGKAP_2026_F4.docx")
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

        doc = Document()

        def apply_f4(sec, landscape_mode: bool = False):
            if landscape_mode:
                sec.orientation = WD_ORIENT.LANDSCAPE
                sec.page_width = Mm(330)
                sec.page_height = Mm(215.9)
                sec.top_margin = Mm(10)
                sec.bottom_margin = Mm(10)
                sec.left_margin = Mm(10)
                sec.right_margin = Mm(10)
            else:
                sec.orientation = WD_ORIENT.PORTRAIT
                sec.page_width = Mm(215.9)
                sec.page_height = Mm(330)
                sec.top_margin = Mm(15)
                sec.bottom_margin = Mm(15)
                sec.left_margin = Mm(15)
                sec.right_margin = Mm(15)

        def set_cell_bg(cell, hex_color: str):
            shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{hex_color}"/>')
            cell._tc.get_or_add_tcPr().append(shading)

        def add_styled_table(
            headers: list[str],
            rows_data: list[list[str]],
            right_cols: set[int] | None = None,
            header_bg: str = "14532D",
            header_fg: tuple[int, int, int] = (0xFF, 0xFF, 0xFF),
        ):
            right_cols = right_cols or set()
            tbl = doc.add_table(rows=1, cols=len(headers))
            tbl.style = "Table Grid"
            hdr_cells = tbl.rows[0].cells
            for idx, h in enumerate(headers):
                hdr_cells[idx].text = h
                set_cell_bg(hdr_cells[idx], header_bg)
                p = hdr_cells[idx].paragraphs[0]
                p.alignment = WD_ALIGN_PARAGRAPH.RIGHT if idx in right_cols else WD_ALIGN_PARAGRAPH.LEFT
                for run in p.runs:
                    run.bold = True
                    run.font.size = Pt(9)
                    run.font.color.rgb = RGBColor(*header_fg)
            if not rows_data:
                row_cells = tbl.add_row().cells
                row_cells[0].merge(row_cells[-1])
                row_cells[0].text = "Belum ada data."
                return tbl
            for r_idx, row in enumerate(rows_data):
                row_cells = tbl.add_row().cells
                for c_idx, val in enumerate(row):
                    row_cells[c_idx].text = str(val)
                    if r_idx % 2 == 1:
                        set_cell_bg(row_cells[c_idx], "F8FAFC")
                    p = row_cells[c_idx].paragraphs[0]
                    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT if c_idx in right_cols else WD_ALIGN_PARAGRAPH.LEFT
                    for run in p.runs:
                        run.font.size = Pt(8.5)
            return tbl

        used_first_section = False

        # ==================== SECTION 0: MASTER TEMPLATE LPJ.PDF HAL. 1 - 9 ====================
        if has_lpj:
            lpj_data = build_lpj_master_data(self.db)
            add_lpj_word_pages(doc, lpj_data, selected)
            used_first_section = True

        # ==================== SECTION 1: F4 PORTRAIT (LEGACY COVER + IDENTITAS + SPTJM + ANGGARAN) ====================
        has_sec1_items = any(k in selected for k in ("IDENTITAS", "SPTJM", "PENERIMAAN", "ALOKASI", "REALISASI"))
        if (not has_lpj) or has_sec1_items:
            if used_first_section:
                sec1 = doc.add_section()
                apply_f4(sec1, landscape_mode=False)
            else:
                apply_f4(doc.sections[0], landscape_mode=False)
                used_first_section = True

            first_in_sec1 = True
            if not has_lpj:
                first_in_sec1 = False
                p_cov = doc.add_paragraph()
                p_cov.alignment = WD_ALIGN_PARAGRAPH.CENTER
                r1 = p_cov.add_run("SURAT PERTANGGUNGJAWABAN (SPJ)\nDANA BOS MADRASAH DINIYAH TAHUN ANGGARAN 2026\n\n")
                r1.bold = True
                r1.font.size = Pt(16)
                r1.font.color.rgb = RGBColor(0x14, 0x53, 0x2D)
                r2 = p_cov.add_run((profil.get("nama_madrasah") or "MADRASAH DINIYAH MIFTAHUL ULUM").upper() + "\n")
                r2.bold = True
                r2.font.size = Pt(13)
                r3 = p_cov.add_run(f"Dicetak pada: {format_tanggal_panjang_id(date.today().isoformat())} | Kertas F4 (215.9mm x 330mm)")
                r3.font.size = Pt(9)
                r3.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)

            def sec1_break():
                nonlocal first_in_sec1
                if not first_in_sec1:
                    doc.add_page_break()
                first_in_sec1 = False

            if "IDENTITAS" in selected:
                sec1_break()
                doc.add_heading("1. IDENTITAS LEMBAGA & PENGELOLA BOS 2026", level=2)
                add_styled_table(
                    ["Keterangan", "Isian Data"],
                    [
                        ["Nama Madrasah", profil.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum"],
                        ["Nomor Identitas / NSM", profil.get("nomor_identitas") or "-"],
                        ["Alamat Lengkap", profil.get("alamat") or "-"],
                        ["Desa / Kelurahan", profil.get("desa") or "-"],
                        ["Kecamatan", profil.get("kecamatan") or "-"],
                        ["Kabupaten / Kota", profil.get("kabupaten") or "-"],
                        ["Provinsi", profil.get("provinsi") or "-"],
                        ["Kepala Madrasah", profil.get("nama_kepala") or "-"],
                        ["Bendahara BOS", profil.get("nama_bendahara") or "-"],
                        ["Sekretaris", profil.get("nama_sekretaris") or "-"],
                        ["Komite Madrasah", profil.get("nama_komite") or "-"],
                        ["Bank / Nomor Rekening", f"{profil.get('nama_bank') or '-'} / {profil.get('nomor_rekening') or '-'}"],
                    ],
                )

            if "SPTJM" in selected and include_sptjm:
                sec1_break()
                doc.add_heading("2. SURAT PERNYATAAN TANGGUNG JAWAB MUTLAK (SPTJM)", level=2)
                total_cair = sum(float(p["jumlah"] or 0) for p in pencairans)
                total_real = sum(float(t["total_dibayar"] or t["jumlah"] or 0) for t in trxs if t["jenis_transaksi"] == "PENGELUARAN")
                doc.add_paragraph("Yang bertanda tangan di bawah ini:")
                doc.add_paragraph(f"Nama    : {profil.get('nama_kepala') or '..............................'}")
                doc.add_paragraph(f"Jabatan : Kepala {profil.get('nama_madrasah') or 'Madrasah Diniyah Miftahul Ulum'}")
                doc.add_paragraph(
                    f"Menyatakan dengan sesungguhnya bahwa kami bertanggung jawab penuh atas penggunaan dana BOS Madrasah Diniyah "
                    f"Tahun Anggaran 2026 sebesar {format_rupiah(total_cair)} dengan total realisasi penggunaan sebesar {format_rupiah(total_real)} "
                    f"dan sisa dana sebesar {format_rupiah(total_cair - total_real)}, yang telah dibukukan serta dilengkapi bukti pengeluaran yang sah."
                )

            if "PENERIMAAN" in selected:
                sec1_break()
                doc.add_heading("3. RINCIAN PAGU & PENERIMAAN / PENCAIRAN DANA BOS", level=2)
                total_pagu = sum(float(pg["pagu"] or 0) for pg in pagus)
                doc.add_paragraph(f"Total Pagu Anggaran BOS 2026: {format_rupiah(total_pagu)}")
                add_styled_table(
                    ["No", "Tahap", "Nomor SP2D / Bukti", "Tanggal", "Bank Tujuan", "Jumlah"],
                    [
                        [str(i), p["tahap"], p["nomor_sp2d"], format_tanggal_id(p["tanggal_pencairan"]), p["bank_tujuan"] or "-", format_rupiah(p["jumlah"])]
                        for i, p in enumerate(pencairans, 1)
                    ],
                    right_cols={5},
                )

            if "ALOKASI" in selected or "REALISASI" in selected:
                sec1_break()
                doc.add_heading("4. RENCANA ALOKASI & REKAPITULASI REALISASI ANGGARAN", level=2)
                add_styled_table(
                    ["No", "Kode", "Kegiatan / Komponen", "Anggaran", "Realisasi", "Sisa", "%"],
                    [
                        [
                            str(i),
                            a["kode_anggaran"],
                            a["nama_kegiatan"],
                            format_rupiah(a["jumlah_anggaran"]),
                            format_rupiah(a["realisasi"]),
                            format_rupiah(float(a["jumlah_anggaran"] or 0) - float(a["realisasi"] or 0)),
                            f"{(float(a['realisasi'] or 0) / float(a['jumlah_anggaran']) * 100.0):.1f}%" if float(a["jumlah_anggaran"] or 0) > 0 else "0.0%",
                        ]
                        for i, a in enumerate(alokasis, 1)
                    ],
                    right_cols={3, 4, 5, 6},
                )

        # ==================== SECTION 2: F4 LANDSCAPE BUKU KAS UMUM (T-ACCOUNT) ====================
        if "BKU" in selected:
            bku_sec = doc.add_section() if used_first_section else doc.sections[0]
            used_first_section = True
            apply_f4(bku_sec, landscape_mode=True)
            sheet = self.accounting.get_bku_sheet_data(mode="TAHUNAN")
            pm = sheet["profil"] or profil or {}
            alamat_full = ", ".join(x for x in [pm.get("alamat", ""), f"Desa {pm['desa']}" if pm.get("desa") else ""] if x) or "-"

            h_bku = doc.add_paragraph()
            h_bku.alignment = WD_ALIGN_PARAGRAPH.CENTER
            hb_run = h_bku.add_run("BUKU KAS UMUM")
            hb_run.bold = True
            hb_run.font.size = Pt(14)

            for k, v in [
                ("Nama Sekolah", pm.get("nama_madrasah") or "Madrasah Diniyah Miftahul Ulum"),
                ("Alamat", alamat_full),
                ("Kecamatan", pm.get("kecamatan") or "-"),
                ("Kabupaten", pm.get("kabupaten") or "-"),
                ("Bulan", sheet["periode_label"]),
            ]:
                mp = doc.add_paragraph(f"{k:<14}: {v}")
                mp.paragraph_format.space_after = Pt(1)
                for run in mp.runs:
                    run.font.size = Pt(9)

            tbl_bku = doc.add_table(rows=2, cols=8)
            tbl_bku.style = "Table Grid"
            tbl_bku.rows[0].cells[0].merge(tbl_bku.rows[0].cells[3])
            tbl_bku.rows[0].cells[4].merge(tbl_bku.rows[0].cells[7])
            tbl_bku.rows[0].cells[0].text = "PENERIMAAN"
            tbl_bku.rows[0].cells[4].text = "PENGELUARAN"
            for ci in (0, 4):
                set_cell_bg(tbl_bku.rows[0].cells[ci], "F1F5F9")
                tbl_bku.rows[0].cells[ci].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
                tbl_bku.rows[0].cells[ci].paragraphs[0].runs[0].bold = True

            sub_hdrs = ["Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)", "Tanggal", "Uraian", "No. Bukti", "Jumlah (Rp)"]
            for idx, sh in enumerate(sub_hdrs):
                c_cell = tbl_bku.rows[1].cells[idx]
                c_cell.text = sh
                set_cell_bg(c_cell, "D1D5DB")
                c_cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
                c_cell.paragraphs[0].runs[0].bold = True
                c_cell.paragraphs[0].runs[0].font.size = Pt(8.5)

            l_rows = sheet["penerimaan_rows"]
            r_rows = sheet["pengeluaran_rows"]
            max_r = max(len(l_rows), len(r_rows), 4)
            for i in range(max_r):
                rc = tbl_bku.add_row().cells
                lr = l_rows[i] if i < len(l_rows) else None
                rr = r_rows[i] if i < len(r_rows) else None
                vals = [
                    lr["tanggal"] if lr else "",
                    lr["uraian"] if lr else "",
                    lr["no_bukti"] if lr else "",
                    format_accounting(lr["jumlah"]) if lr else "",
                    rr["tanggal"] if rr else "",
                    rr["uraian"] if rr else "",
                    rr["no_bukti"] if rr else "",
                    format_accounting(rr["jumlah"]) if rr else "",
                ]
                for ci, val in enumerate(vals):
                    rc[ci].text = str(val)
                    p = rc[ci].paragraphs[0]
                    if ci in (3, 7):
                        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                    for run in p.runs:
                        run.font.size = Pt(8)
                        if ci == 3 and lr and lr["jumlah"] < 0:
                            run.font.color.rgb = RGBColor(0xDC, 0x26, 0x26)
                        if ci == 7 and rr and rr["jumlah"] < 0:
                            run.font.color.rgb = RGBColor(0xDC, 0x26, 0x26)

            for ll, lv, rl, rv, red_neg in [
                ("JUMLAH PENERIMAAN", sheet["jumlah_penerimaan"], "JUMLAH PENGELUARAN", sheet["jumlah_pengeluaran"], False),
                ("SALDO AKHIR", sheet["saldo_akhir"], "SALDO AKHIR", sheet["saldo_akhir"], True),
                ("JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], "JUMLAH PENUTUPAN", sheet["jumlah_penutupan"], True),
            ]:
                sr = tbl_bku.add_row().cells
                sr[0].merge(sr[2])
                sr[4].merge(sr[6])
                sr[0].text = ll
                sr[3].text = format_accounting(lv)
                sr[4].text = rl
                sr[7].text = format_accounting(rv)
                for ci in (0, 3, 4, 7):
                    p = sr[ci].paragraphs[0]
                    if ci in (3, 7):
                        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                    for run in p.runs:
                        run.bold = True
                        run.font.size = Pt(8.5)
                        if red_neg and ((ci == 3 and lv < 0) or (ci == 7 and rv < 0)):
                            run.font.color.rgb = RGBColor(0xDC, 0x26, 0x26)

            cn = doc.add_paragraph()
            cn.add_run("\nCATATAN PEMERIKSAAN DATA").bold = True
            for note in sheet["catatan_pemeriksaan"]:
                np = doc.add_paragraph(note)
                np.paragraph_format.space_after = Pt(2)
                for run in np.runs:
                    run.font.size = Pt(8.5)

            kota = pm.get("kabupaten") or pm.get("kecamatan") or "Madrasah"
            sig_tbl = doc.add_table(rows=1, cols=2)
            sig_tbl.rows[0].cells[0].text = f"Mengetahui,\nKepala Madrasah\n\n\n{pm.get('nama_kepala') or '( .............................. )'}"
            sig_tbl.rows[0].cells[1].text = f"{kota}, {format_tanggal_panjang_id(sheet['closing_date_iso'])}\nBendahara\n\n\n{pm.get('nama_bendahara') or '( .............................. )'}"
            for sc in sig_tbl.rows[0].cells:
                sc.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

        # ==================== SECTION 3: F4 PORTRAIT (PEMBANTU, TRANSAKSI, KWITANSI, DOKUMEN, NOTA, PENGESAHAN) ====================
        has_sec3 = any(x in selected for x in ("KAS", "BANK", "PAJAK", "TRANSAKSI", "KWITANSI", "DOKUMEN", "NOTA", "PENGESAHAN")) or (
            not completeness["lengkap"] and (has_appendix or not has_lpj)
        )
        if has_sec3:
            sec3 = doc.add_section() if used_first_section else doc.sections[0]
            used_first_section = True
            apply_f4(sec3, landscape_mode=False)
            first_in_sec3 = True

            def next_block(heading_title: str):
                nonlocal first_in_sec3
                if not first_in_sec3:
                    doc.add_page_break()
                first_in_sec3 = False
                doc.add_heading(heading_title, level=2)

            if "KAS" in selected:
                next_block("6. BUKU PEMBANTU KAS TUNAI")
                add_styled_table(
                    ["No", "Tanggal", "No. Bukti", "Uraian", "Penerimaan", "Pengeluaran", "Saldo"],
                    [[str(i), format_tanggal_id(r["tanggal"]), r["nomor_bukti"], r["uraian"], format_rupiah(r["penerimaan"]), format_rupiah(r["pengeluaran"]), format_rupiah(r["saldo"])] for i, r in enumerate(kas_rows, 1)],
                    right_cols={4, 5, 6},
                )

            if "BANK" in selected:
                next_block("7. BUKU PEMBANTU BANK")
                add_styled_table(
                    ["No", "Tanggal", "No. Bukti", "Uraian", "Penerimaan", "Pengeluaran", "Saldo"],
                    [[str(i), format_tanggal_id(r["tanggal"]), r["nomor_bukti"], r["uraian"], format_rupiah(r["penerimaan"]), format_rupiah(r["pengeluaran"]), format_rupiah(r["saldo"])] for i, r in enumerate(bank_rows, 1)],
                    right_cols={4, 5, 6},
                )

            if "PAJAK" in selected:
                next_block("8. BUKU PEMBANTU PAJAK")
                s = 0.0
                p_rows_data = []
                for i, p in enumerate(pajak_rows, 1):
                    setor = float(p["jumlah_pajak"]) if p["status_pembayaran"] == "SUDAH_SETOR" else 0.0
                    s += float(p["jumlah_pajak"]) - setor
                    p_rows_data.append([
                        str(i),
                        format_tanggal_id(p["tanggal"]),
                        p["nomor_bukti_setor"] or p["nomor_transaksi"],
                        f"{p['jenis_pajak']} ({p['tarif']}%) - {p['uraian']}",
                        format_rupiah(p["jumlah_pajak"]),
                        format_rupiah(setor),
                        format_rupiah(s),
                    ])
                add_styled_table(["No", "Tanggal", "No. Bukti", "Uraian", "Pungut", "Setor", "Saldo"], p_rows_data, right_cols={4, 5, 6})

            if "TRANSAKSI" in selected:
                next_block("9. REKAPITULASI TRANSAKSI KEUANGAN")
                add_styled_table(
                    ["No", "Tanggal", "Nomor", "Uraian", "Kategori", "Metode", "Jumlah"],
                    [[str(i), format_tanggal_id(t["tanggal"]), t["nomor_transaksi"], t["uraian"], t["nama_kategori"] or t["jenis_transaksi"], t["metode_pembayaran"], format_rupiah(t["total_dibayar"] or t["jumlah"])] for i, t in enumerate(trxs, 1)],
                    right_cols={6},
                )

            def set_kwitansi_borders(cell, top="none", bottom="none", left="none", right="none"):
                b_xml = f'<w:tcBorders {nsdecls("w")}>'
                for side, val in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
                    if val == "single":
                        b_xml += f'<w:{side} w:val="single" w:sz="6" w:space="0" w:color="1E293B"/>'
                    else:
                        b_xml += f'<w:{side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
                b_xml += "</w:tcBorders>"
                cell._tc.get_or_add_tcPr().append(parse_xml(b_xml))

            def push_dokumen_page_like_kwitansi(d: dict):
                nonlocal first_in_sec3
                if not first_in_sec3:
                    doc.add_page_break()
                first_in_sec3 = False

                hdr_tbl = doc.add_table(rows=1, cols=2)
                c0, c1 = hdr_tbl.rows[0].cells
                c0.width = Mm(120)
                c1.width = Mm(65)
                set_kwitansi_borders(c0, top="single", bottom="single", left="single", right="none")
                set_kwitansi_borders(c1, top="single", bottom="single", left="none", right="single")

                hp0 = c0.paragraphs[0]
                hp0.paragraph_format.space_before = Pt(2)
                hp0.paragraph_format.space_after = Pt(1)
                hr0 = hp0.add_run("DOKUMEN PENDUKUNG")
                hr0.bold = True
                hr0.font.size = Pt(12)
                hr0.font.name = "Times New Roman"
                jenis_lbl = str(d.get("jenis_dokumen") or "DOKUMEN PENDUKUNG").replace("_", " ")
                hp0_sub = c0.add_paragraph()
                hp0_sub.paragraph_format.space_before = Pt(0)
                hp0_sub.paragraph_format.space_after = Pt(2)
                r_sub = hp0_sub.add_run(f"{jenis_lbl}{' — ' + str(d.get('uraian') or '') if d.get('uraian') else ''}")
                r_sub.font.size = Pt(8.5)
                r_sub.font.color.rgb = RGBColor(0x33, 0x41, 0x55)

                hp1 = c1.paragraphs[0]
                hp1.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                hp1.paragraph_format.space_before = Pt(2)
                hp1.paragraph_format.space_after = Pt(1)
                r_tgl = hp1.add_run(f"Tgl. {format_tanggal_id(d.get('tanggal') or '')}")
                r_tgl.italic = True
                r_tgl.font.size = Pt(9.5)
                hp1_b = c1.add_paragraph()
                hp1_b.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                hp1_b.paragraph_format.space_before = Pt(0)
                hp1_b.paragraph_format.space_after = Pt(2)
                r_ref = hp1_b.add_run(f"Ref: {d.get('nomor_transaksi') or '-'}")
                r_ref.italic = True
                r_ref.font.size = Pt(9.5)

                sp_p = doc.add_paragraph()
                sp_p.paragraph_format.space_before = Pt(0)
                sp_p.paragraph_format.space_after = Pt(4)

                body_tbl = doc.add_table(rows=1, cols=1)
                bc = body_tbl.rows[0].cells[0]
                bc.width = Mm(185)
                set_kwitansi_borders(bc, top="single", bottom="single", left="single", right="single")
                bp = bc.paragraphs[0]
                bp.alignment = WD_ALIGN_PARAGRAPH.CENTER
                bp.paragraph_format.space_before = Pt(6)
                bp.paragraph_format.space_after = Pt(6)

                fp = resolve_asset_path(d.get("lokasi_file") or "")
                if fp and fp.suffix.lower() in (".png", ".jpg", ".jpeg"):
                    try:
                        from PIL import Image
                        with Image.open(fp) as im:
                            iw, ih = im.size
                        max_w_mm = 172.0
                        max_h_mm = 235.0
                        ratio = min(max_w_mm / max(iw, 1), max_h_mm / max(ih, 1))
                        bp.add_run().add_picture(str(fp), width=Mm(iw * ratio))
                    except Exception:
                        bp.add_run(f"File gambar tidak dapat dimuat: {d.get('nama_file') or '-'}").italic = True
                else:
                    bp.add_run(f"Lampiran File Dokumen: {d.get('nama_file') or '-'}").font.size = Pt(10)

            rendered_dok_ids: set[int] = set()
            if "KWITANSI" in selected:
                if not kwitansis:
                    next_block("10. LAMPIRAN SEMUA KWITANSI PEMBAYARAN (F4 PORTRAIT)")
                    doc.add_paragraph("Belum ada kwitansi yang diterbitkan.")
                else:
                    def set_blue_horz_stripe(cell):
                        shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="thinHorzStripe" w:color="2563EB" w:fill="FFFFFF"/>')
                        cell._tc.get_or_add_tcPr().append(shd)

                    for idx, k in enumerate(kwitansis):
                        if not first_in_sec3 or idx > 0:
                            doc.add_page_break()
                        first_in_sec3 = False

                        kota = profil.get("kabupaten") or profil.get("kecamatan") or "Madrasah"
                        tgl_slash = format_tanggal_slash(k["tanggal"])
                        raw_uraian = str(k["untuk_pembayaran"] or "")
                        show_nota_line = int(k["has_nota"] or 0) > 0 and ("nota" not in raw_uraian.lower())

                        # Header Box: KWITANSI + No. + Kode : (TANPA KOP LEMBAGA)
                        hdr_tbl = doc.add_table(rows=1, cols=3)
                        hdr_cells = hdr_tbl.rows[0].cells
                        hdr_cells[0].width = Mm(38)
                        hdr_cells[1].width = Mm(94)
                        hdr_cells[2].width = Mm(53)
                        set_kwitansi_borders(hdr_cells[0], top="single", bottom="single", left="single", right="none")
                        set_kwitansi_borders(hdr_cells[1], top="single", bottom="single", left="none", right="none")
                        set_kwitansi_borders(hdr_cells[2], top="single", bottom="single", left="none", right="single")

                        hp1 = hdr_cells[1].paragraphs[0]
                        hp1.alignment = WD_ALIGN_PARAGRAPH.CENTER
                        hp1.paragraph_format.space_before = Pt(4)
                        hp1.paragraph_format.space_after = Pt(4)
                        hr1 = hp1.add_run("KWITANSI")
                        hr1.bold = True
                        hr1.font.size = Pt(21)
                        hr1.font.name = "Times New Roman"

                        hp2 = hdr_cells[2].paragraphs[0]
                        hp2.paragraph_format.space_after = Pt(1)
                        r_no = hp2.add_run(f"No. {k['nomor_kwitansi'] or '-'}")
                        r_no.italic = True
                        r_no.font.size = Pt(10)
                        hp2_b = hdr_cells[2].add_paragraph()
                        hp2_b.paragraph_format.space_before = Pt(0)
                        r_kd = hp2_b.add_run(f"Kode : {k['kode_rekening'] or ''}")
                        r_kd.italic = True
                        r_kd.font.size = Pt(10)

                        sp_p = doc.add_paragraph()
                        sp_p.paragraph_format.space_before = Pt(0)
                        sp_p.paragraph_format.space_after = Pt(4)

                        # Body Box Kwitansi sesuai contoh
                        body_tbl = doc.add_table(rows=5, cols=2)
                        for r_i, (lbl_txt, val_txt) in enumerate([
                            ("Telah diterima dari", f":  {k['diterima_dari'] or '-'}"),
                            ("Uang sejumlah", f":  {k['jumlah_terbilang'] or ''}"),
                            ("Untuk pembayaran", f":  {raw_uraian}"),
                            ("Nominal", f":  {format_rupiah_kwitansi(k['jumlah_angka'])}"),
                        ]):
                            c0, c1 = body_tbl.rows[r_i].cells
                            c0.width = Mm(48)
                            c1.width = Mm(137)
                            b_top = "single" if r_i == 0 else "none"
                            b_bot_c1 = "single" if r_i == 0 else "none"
                            set_kwitansi_borders(c0, top=b_top, bottom="none", left="single", right="none")
                            set_kwitansi_borders(c1, top=b_top, bottom=b_bot_c1, left="none", right="single")

                            lp = c0.paragraphs[0]
                            lp.paragraph_format.space_before = Pt(4)
                            lp.paragraph_format.space_after = Pt(4)
                            lr = lp.add_run(lbl_txt)
                            lr.bold = True
                            lr.italic = True
                            lr.font.size = Pt(10)

                            vp = c1.paragraphs[0]
                            vp.paragraph_format.space_before = Pt(4)
                            vp.paragraph_format.space_after = Pt(4)
                            vr = vp.add_run(val_txt)
                            vr.font.size = Pt(10)
                            if r_i == 1:
                                vr.italic = True
                                set_blue_horz_stripe(c1)
                            elif r_i == 2 and show_nota_line:
                                np_p = c1.add_paragraph()
                                np_p.paragraph_format.space_before = Pt(0)
                                np_p.paragraph_format.space_after = Pt(4)
                                nr = np_p.add_run("   Nota Terlampir")
                                nr.font.size = Pt(10)
                            elif r_i == 3:
                                vr.bold = True
                                vr.italic = True
                                set_blue_horz_stripe(c1)

                        # Baris tanda tangan 3 kolom di dalam Body Box
                        sig_row = body_tbl.rows[4].cells
                        merged_sig = sig_row[0].merge(sig_row[1])
                        set_kwitansi_borders(merged_sig, top="none", bottom="single", left="single", right="single")
                        sig_inner = merged_sig.add_table(rows=1, cols=3)
                        sig_specs = [
                            ("Menyetujui,", "Kepala Madin,", (profil.get("nama_kepala") or "..............................").upper(), True),
                            (f"{kota}, {tgl_slash}", "Bendahara BOS,", (profil.get("nama_bendahara") or "..............................").upper(), True),
                            (f"{kota}, {tgl_slash}", "Penerima", str(k["nama_penerima"]).upper() if k["nama_penerima"] else "____________________", bool(k["nama_penerima"])),
                        ]
                        for ci_s, (top_l, role_l, nm_l, ul_flag) in enumerate(sig_specs):
                            sc = sig_inner.rows[0].cells[ci_s]
                            sc.width = Mm(60)
                            set_kwitansi_borders(sc)
                            p1 = sc.paragraphs[0]
                            p1.alignment = WD_ALIGN_PARAGRAPH.CENTER
                            p1.paragraph_format.space_before = Pt(8)
                            p1.paragraph_format.space_after = Pt(0)
                            r_a = p1.add_run(top_l)
                            r_a.font.size = Pt(9)

                            p2 = sc.add_paragraph()
                            p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
                            p2.paragraph_format.space_after = Pt(28)
                            r_b = p2.add_run(role_l)
                            r_b.font.size = Pt(9)

                            p3 = sc.add_paragraph()
                            p3.alignment = WD_ALIGN_PARAGRAPH.CENTER
                            r_c = p3.add_run(nm_l)
                            r_c.bold = True
                            r_c.underline = ul_flag
                            r_c.font.size = Pt(9)

                        if "DOKUMEN" in selected:
                            for d in doks_by_trx.get(int(k["transaksi_id"]), []):
                                rendered_dok_ids.add(int(d["id"]))
                                push_dokumen_page_like_kwitansi(dict(d))

            if "DOKUMEN" in selected:
                remaining_doks = [d for d in doks if int(d["id"]) not in rendered_dok_ids]
                for d in remaining_doks:
                    rendered_dok_ids.add(int(d["id"]))
                    push_dokumen_page_like_kwitansi(dict(d))
                if not rendered_dok_ids:
                    if not first_in_sec3:
                        doc.add_page_break()
                    first_in_sec3 = False
                    doc.add_paragraph("Belum ada dokumen bukti pendukung yang diunggah.")

            if "NOTA" in selected:
                if not notas:
                    if not first_in_sec3:
                        doc.add_page_break()
                    first_in_sec3 = False
                    pn_empty = doc.add_paragraph()
                    rn_empty = pn_empty.add_run("12. LAMPIRAN SEMUA NOTA PEMBELIAN (F4 PORTRAIT)")
                    rn_empty.bold = True
                    rn_empty.font.size = Pt(12)
                    rn_empty.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
                    doc.add_paragraph("Belum ada salinan nota pembelian.")
                else:
                    for idx, n in enumerate(notas):
                        if not first_in_sec3:
                            doc.add_page_break()
                        first_in_sec3 = False
                        pn_hdr = doc.add_paragraph()
                        rn_hdr = pn_hdr.add_run("12. LAMPIRAN SEMUA NOTA PEMBELIAN" if idx == 0 else f"NOTA {n['nomor_nota']}")
                        rn_hdr.bold = True
                        rn_hdr.font.size = Pt(12)
                        rn_hdr.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

                        pn = doc.add_paragraph()
                        pn.alignment = WD_ALIGN_PARAGRAPH.CENTER
                        rn = pn.add_run("RINCIAN NOTA PEMBELIAN (SALINAN INTERNAL APLIKASI)")
                        rn.bold = True
                        rn.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)
                        doc.add_paragraph(f"Toko / Pemasok: {n['nama_toko']}  |  Nomor Nota: {n['nomor_nota']}  |  Tanggal: {format_tanggal_id(n['tanggal'])}")
                        doc.add_paragraph(f"Pembeli: {n['nama_pembeli']}  |  Ref. Transaksi: {n['nomor_transaksi']}")
                        items = nota_items_map.get(n["transaksi_id"], [])
                        add_styled_table(
                            ["No", "Nama Barang / Jasa", "Vol", "Satuan", "Harga Satuan", "Diskon", "Subtotal"],
                            [[str(ii), it["nama_barang"], str(it["volume"]), it["satuan"], format_rupiah(it["harga_satuan"]), format_rupiah(it["diskon"]), format_rupiah(it["subtotal"])] for ii, it in enumerate(items, 1)],
                            right_cols={2, 4, 5, 6},
                            header_bg="E2E8F0",
                            header_fg=(0x0F, 0x17, 0x2A),
                        )
                        tot_p = doc.add_paragraph()
                        tot_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                        tot_r = tot_p.add_run(
                            f"Subtotal: {format_rupiah(n['subtotal'])}  |  Diskon: {format_rupiah(n['diskon'])}  |  "
                            f"Pajak: {format_rupiah(n['pajak'])}  |  TOTAL: {format_rupiah(n['total'])}"
                        )
                        tot_r.bold = True
                        tot_r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

            if not completeness["lengkap"] and (has_appendix or not has_lpj):
                next_block("DAFTAR KEKURANGAN KELENGKAPAN SPJ")
                for m in completeness["missing_profil"]:
                    doc.add_paragraph(f"- Profil: {m}")
                for iss in completeness["issues"]:
                    doc.add_paragraph(f"- {iss['nomor_transaksi']} ({format_tanggal_id(iss['tanggal'])}) - {iss['uraian']}: {', '.join(iss['kekurangan'])}")

            if "PENGESAHAN" in selected:
                next_block("LEMBAR PENGESAHAN SPJ BOS TAHUN ANGGARAN 2026")
                kota = profil.get("kabupaten") or profil.get("kecamatan") or "Madrasah"
                doc.add_paragraph(
                    f"Laporan Pertanggungjawaban (SPJ) Dana BOS {profil.get('nama_madrasah') or 'Madrasah Diniyah Miftahul Ulum'} "
                    f"Tahun Anggaran 2026 ini disusun sesuai pembukuan transaksi keuangan yang tercatat dalam sistem aplikasi."
                )
                st = doc.add_table(rows=1, cols=3)
                st.style = "Table Grid"
                st.rows[0].cells[0].text = f"Mengetahui,\nKepala Madrasah\n\n\n\n{profil.get('nama_kepala') or '( .................. )'}"
                st.rows[0].cells[1].text = f"Lunas Dibayar,\nBendahara BOS\n\n\n\n{profil.get('nama_bendahara') or '( .................. )'}"
                st.rows[0].cells[2].text = f"{kota}, {format_tanggal_panjang_id(date.today().isoformat())}\nKetua Komite Madrasah\n\n\n\n{profil.get('nama_komite') or '( .................. )'}"
                for cell in st.rows[0].cells:
                    cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

        doc.save(str(dest))
        return dest
