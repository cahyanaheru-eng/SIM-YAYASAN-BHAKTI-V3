import calendar
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

from config.settings import ARCHIVE_DIR
from database.database import DatabaseManager
from models.entities import TransaksiInput
from services.formatting import (
    BULAN_INDONESIA,
    format_rupiah,
    format_tanggal_panjang_id,
    format_tanggal_slash,
)
from services.terbilang import terbilang_rupiah


class AllocationOverrunError(Exception):
    def __init__(self, sisa_alokasi: float):
        super().__init__(f"Transaksi melebihi sisa alokasi anggaran (sisa: Rp{int(sisa_alokasi):,}).")
        self.sisa_alokasi = sisa_alokasi


class AccountingService:
    def __init__(self, db: DatabaseManager):
        self.db = db

    @staticmethod
    def _safe_folder_name(nomor: str) -> str:
        return re.sub(r"[^a-zA-Z0-9_-]", "_", nomor)

    def rebuild_buku_kas(self, conn=None):
        own_conn = conn is None
        if own_conn:
            conn = self.db.connect()

        try:
            conn.execute("DELETE FROM buku_kas")

            pencairans = conn.execute(
                """SELECT id, tanggal_pencairan AS tanggal, nomor_sp2d AS nomor_bukti,
                          ('Pencairan Dana BOS ' || tahap) AS uraian, jumlah AS nominal
                   FROM pencairan_dana
                   WHERE status = 'DITERIMA'
                   ORDER BY tanggal_pencairan ASC, id ASC"""
            ).fetchall()

            transaksis = conn.execute(
                """SELECT id, tanggal, nomor_transaksi AS nomor_bukti, jenis_transaksi,
                          metode_pembayaran, uraian, jumlah, pajak, total_dibayar
                   FROM transaksi
                   WHERE status != 'DIBATALKAN'
                   ORDER BY tanggal ASC, id ASC"""
            ).fetchall()

            events = []
            for p in pencairans:
                events.append(
                    {
                        "tanggal": p["tanggal"],
                        "group": 0,
                        "id": p["id"],
                        "transaksi_id": None,
                        "pencairan_id": p["id"],
                        "nomor_bukti": p["nomor_bukti"],
                        "uraian": p["uraian"],
                        "penerimaan": float(p["nominal"]),
                        "pengeluaran": 0.0,
                        "metode": "BANK_PENCAIRAN",
                    }
                )

            for t in transaksis:
                amt = float(t["total_dibayar"]) if float(t["total_dibayar"]) > 0 else float(t["jumlah"]) + float(t["pajak"])
                events.append(
                    {
                        "tanggal": t["tanggal"],
                        "group": 1,
                        "id": t["id"],
                        "transaksi_id": t["id"],
                        "pencairan_id": None,
                        "nomor_bukti": t["nomor_bukti"],
                        "uraian": t["uraian"],
                        "penerimaan": amt if t["jenis_transaksi"] == "PENERIMAAN" else 0.0,
                        "pengeluaran": amt if t["jenis_transaksi"] == "PENGELUARAN" else 0.0,
                        "metode": t["metode_pembayaran"],
                    }
                )

            events.sort(key=lambda e: (e["tanggal"], e["group"], e["id"]))

            saldo_bku = 0.0
            saldo_kas = 0.0
            saldo_bank = 0.0

            for ev in events:
                saldo_bku += ev["penerimaan"] - ev["pengeluaran"]
                conn.execute(
                    """INSERT INTO buku_kas (transaksi_id, pencairan_id, tanggal, nomor_bukti, jenis_buku, uraian, penerimaan, pengeluaran, saldo)
                       VALUES (?, ?, ?, ?, 'BKU', ?, ?, ?, ?)""",
                    (
                        ev["transaksi_id"],
                        ev["pencairan_id"],
                        ev["tanggal"],
                        ev["nomor_bukti"],
                        ev["uraian"],
                        ev["penerimaan"],
                        ev["pengeluaran"],
                        saldo_bku,
                    ),
                )

                if ev["metode"] == "TUNAI":
                    saldo_kas += ev["penerimaan"] - ev["pengeluaran"]
                    conn.execute(
                        """INSERT INTO buku_kas (transaksi_id, pencairan_id, tanggal, nomor_bukti, jenis_buku, uraian, penerimaan, pengeluaran, saldo)
                           VALUES (?, ?, ?, ?, 'KAS', ?, ?, ?, ?)""",
                        (
                            ev["transaksi_id"],
                            ev["pencairan_id"],
                            ev["tanggal"],
                            ev["nomor_bukti"],
                            ev["uraian"],
                            ev["penerimaan"],
                            ev["pengeluaran"],
                            saldo_kas,
                        ),
                    )
                else:
                    saldo_bank += ev["penerimaan"] - ev["pengeluaran"]
                    conn.execute(
                        """INSERT INTO buku_kas (transaksi_id, pencairan_id, tanggal, nomor_bukti, jenis_buku, uraian, penerimaan, pengeluaran, saldo)
                           VALUES (?, ?, ?, ?, 'BANK', ?, ?, ?, ?)""",
                        (
                            ev["transaksi_id"],
                            ev["pencairan_id"],
                            ev["tanggal"],
                            ev["nomor_bukti"],
                            ev["uraian"],
                            ev["penerimaan"],
                            ev["pengeluaran"],
                            saldo_bank,
                        ),
                    )

            if own_conn:
                conn.commit()
        finally:
            if own_conn:
                conn.close()

    def create_transaction(self, inp: TransaksiInput, actor_id: Optional[int] = None) -> Dict:
        subtotal_sum = sum(it.subtotal for it in inp.items) if inp.items else 0.0
        pajak_nominal = (
            round(subtotal_sum * (inp.tarif_pajak / 100.0))
            if inp.jenis_pajak != "NON_PAJAK" and inp.tarif_pajak > 0
            else 0.0
        )
        total_dibayar = subtotal_sum + pajak_nominal

        with self.db.connect() as conn:
            melebihi = 0
            if inp.jenis_transaksi == "PENGELUARAN" and inp.alokasi_id:
                row = conn.execute(
                    """SELECT a.jumlah_anggaran,
                              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t
                                        WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) AS terpakai
                       FROM alokasi_anggaran a WHERE a.id = ?""",
                    (inp.alokasi_id,),
                ).fetchone()
                if row and (float(row["terpakai"]) + total_dibayar > float(row["jumlah_anggaran"])):
                    sisa = float(row["jumlah_anggaran"]) - float(row["terpakai"])
                    if not inp.konfirmasi_melebihi_alokasi:
                        raise AllocationOverrunError(sisa)
                    melebihi = 1

            nomor_trx = inp.nomor_transaksi or self.db.generate_next_number(conn, "TRANSAKSI")
            archive_rel = f"bukti_transaksi/{self._safe_folder_name(nomor_trx)}"
            (ARCHIVE_DIR / self._safe_folder_name(nomor_trx)).mkdir(parents=True, exist_ok=True)

            cur = conn.execute(
                """INSERT INTO transaksi (
                    nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
                    uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
                    status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', 'BELUM_LENGKAP', 'MENUNGGU', ?, ?, ?)""",
                (
                    nomor_trx,
                    inp.tanggal,
                    inp.jenis_transaksi,
                    inp.kategori_id,
                    inp.alokasi_id,
                    inp.nama_kegiatan,
                    inp.uraian,
                    inp.nama_penerima,
                    inp.alamat_penerima,
                    inp.metode_pembayaran,
                    subtotal_sum,
                    pajak_nominal,
                    total_dibayar,
                    melebihi,
                    archive_rel,
                    actor_id,
                ),
            )
            trx_id = cur.lastrowid

            for it in inp.items:
                conn.execute(
                    """INSERT INTO detail_transaksi (transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (trx_id, it.nama_barang, it.volume, it.satuan, it.harga_satuan, it.diskon, it.pajak, it.subtotal),
                )

            if inp.jenis_pajak != "NON_PAJAK" and pajak_nominal > 0:
                conn.execute(
                    """INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
                       VALUES (?, ?, ?, ?, ?, 'BELUM_SETOR')""",
                    (trx_id, inp.jenis_pajak, subtotal_sum, inp.tarif_pajak, pajak_nominal),
                )

            profil = conn.execute("SELECT nama_madrasah, nama_bendahara FROM profil_madrasah LIMIT 1").fetchone()
            nama_madrasah = profil["nama_madrasah"] if profil else "Madrasah Diniyah Miftahul Ulum"
            nama_bendahara = (profil["nama_bendahara"] if profil and profil["nama_bendahara"] else "Bendahara Madrasah")

            if inp.buat_kwitansi:
                kwt_no = self.db.generate_next_number(conn, "KWITANSI")
                diterima_dari = f"Bendahara {nama_madrasah}" if inp.jenis_transaksi == "PENGELUARAN" else inp.nama_penerima
                conn.execute(
                    """INSERT INTO kwitansi (transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'A4')""",
                    (
                        trx_id,
                        kwt_no,
                        inp.tanggal,
                        diterima_dari,
                        total_dibayar,
                        terbilang_rupiah(total_dibayar),
                        inp.uraian,
                        inp.nama_penerima,
                    ),
                )

            if inp.buat_nota and inp.jenis_transaksi == "PENGELUARAN":
                nota_no = self.db.generate_next_number(conn, "NOTA")
                conn.execute(
                    """INSERT INTO nota (transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
                       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'A4', 'SALINAN_INTERNAL_APLIKASI')""",
                    (
                        trx_id,
                        nota_no,
                        inp.tanggal,
                        inp.nama_penerima,
                        inp.alamat_penerima,
                        nama_bendahara,
                        subtotal_sum,
                        pajak_nominal,
                        total_dibayar,
                    ),
                )

            self.rebuild_buku_kas(conn)
            self.db.log_audit(conn, actor_id, "TAMBAH_TRANSAKSI", "transaksi", trx_id, f"Transaksi {nomor_trx} Rp{int(total_dibayar)}")
            conn.commit()
            return {"id": trx_id, "nomor_transaksi": nomor_trx, "total_dibayar": total_dibayar}

    def get_transaction_detail(self, trx_id: int) -> Optional[Dict]:
        with self.db.connect() as conn:
            trx = conn.execute(
                """SELECT t.*, k.nama_kategori, k.kode_kategori
                   FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
                   WHERE t.id = ?""",
                (trx_id,),
            ).fetchone()
            if not trx:
                return None
            items = conn.execute("SELECT * FROM detail_transaksi WHERE transaksi_id = ?", (trx_id,)).fetchall()
            dokumen = conn.execute("SELECT * FROM dokumen_pendukung WHERE transaksi_id = ?", (trx_id,)).fetchall()
            pajak = conn.execute("SELECT * FROM pajak WHERE transaksi_id = ?", (trx_id,)).fetchall()
            kwitansi = conn.execute("SELECT * FROM kwitansi WHERE transaksi_id = ?", (trx_id,)).fetchone()
            nota = conn.execute("SELECT * FROM nota WHERE transaksi_id = ?", (trx_id,)).fetchone()
            return {
                "trx": trx,
                "items": items,
                "dokumen": dokumen,
                "pajak": pajak,
                "kwitansi": kwitansi,
                "nota": nota,
            }

    def update_transaction(self, trx_id: int, inp: TransaksiInput, actor_id: Optional[int] = None) -> Dict:
        subtotal_sum = sum(it.subtotal for it in inp.items) if inp.items else 0.0
        pajak_nominal = (
            round(subtotal_sum * (inp.tarif_pajak / 100.0))
            if inp.jenis_pajak != "NON_PAJAK" and inp.tarif_pajak > 0
            else 0.0
        )
        total_dibayar = subtotal_sum + pajak_nominal

        with self.db.connect() as conn:
            existing = conn.execute("SELECT * FROM transaksi WHERE id = ?", (trx_id,)).fetchone()
            if not existing:
                raise ValueError("Transaksi tidak ditemukan.")

            melebihi = int(existing["melebihi_alokasi"] or 0)
            if inp.jenis_transaksi == "PENGELUARAN" and inp.alokasi_id:
                row = conn.execute(
                    """SELECT a.jumlah_anggaran,
                              COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t
                                        WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.id != ?), 0) AS terpakai
                       FROM alokasi_anggaran a WHERE a.id = ?""",
                    (trx_id, inp.alokasi_id),
                ).fetchone()
                if row and (float(row["terpakai"]) + total_dibayar > float(row["jumlah_anggaran"])):
                    sisa = float(row["jumlah_anggaran"]) - float(row["terpakai"])
                    if not inp.konfirmasi_melebihi_alokasi:
                        raise AllocationOverrunError(sisa)
                    melebihi = 1
                else:
                    melebihi = 0

            conn.execute(
                """UPDATE transaksi SET
                    tanggal = ?, kategori_id = ?, alokasi_id = ?, nama_kegiatan = ?, uraian = ?,
                    nama_penerima = ?, alamat_penerima = ?, metode_pembayaran = ?, jumlah = ?, pajak = ?, total_dibayar = ?,
                    melebihi_alokasi = ?, updated_at = datetime('now', 'localtime')
                   WHERE id = ?""",
                (
                    inp.tanggal,
                    inp.kategori_id,
                    inp.alokasi_id,
                    inp.nama_kegiatan,
                    inp.uraian,
                    inp.nama_penerima,
                    inp.alamat_penerima,
                    inp.metode_pembayaran,
                    subtotal_sum,
                    pajak_nominal,
                    total_dibayar,
                    melebihi,
                    trx_id,
                ),
            )

            conn.execute("DELETE FROM detail_transaksi WHERE transaksi_id = ?", (trx_id,))
            for it in inp.items:
                conn.execute(
                    """INSERT INTO detail_transaksi (transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (trx_id, it.nama_barang, it.volume, it.satuan, it.harga_satuan, it.diskon, it.pajak, it.subtotal),
                )

            conn.execute("DELETE FROM pajak WHERE transaksi_id = ?", (trx_id,))
            if inp.jenis_pajak != "NON_PAJAK" and pajak_nominal > 0:
                conn.execute(
                    """INSERT INTO pajak (transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
                       VALUES (?, ?, ?, ?, ?, 'BELUM_SETOR')""",
                    (trx_id, inp.jenis_pajak, subtotal_sum, inp.tarif_pajak, pajak_nominal),
                )

            conn.execute(
                "UPDATE kwitansi SET tanggal = ?, jumlah_angka = ?, jumlah_terbilang = ?, untuk_pembayaran = ?, nama_penerima = ? WHERE transaksi_id = ?",
                (inp.tanggal, total_dibayar, terbilang_rupiah(total_dibayar), inp.uraian, inp.nama_penerima, trx_id),
            )
            conn.execute(
                "UPDATE nota SET tanggal = ?, nama_toko = ?, alamat_toko = ?, subtotal = ?, pajak = ?, total = ? WHERE transaksi_id = ?",
                (inp.tanggal, inp.nama_penerima, inp.alamat_penerima, subtotal_sum, pajak_nominal, total_dibayar, trx_id),
            )

            self.rebuild_buku_kas(conn)
            self.db.log_audit(conn, actor_id, "UBAH_TRANSAKSI", "transaksi", trx_id, f"Ubah transaksi {existing['nomor_transaksi']}")
            conn.commit()
            return {"id": trx_id, "nomor_transaksi": existing["nomor_transaksi"], "total_dibayar": total_dibayar}

    def cancel_transaction(self, trx_id: int, actor_id: Optional[int] = None):
        with self.db.connect() as conn:
            conn.execute("UPDATE transaksi SET status = 'DIBATALKAN', updated_at = datetime('now', 'localtime') WHERE id = ?", (trx_id,))
            self.rebuild_buku_kas(conn)
            self.db.log_audit(conn, actor_id, "BATALKAN_TRANSAKSI", "transaksi", trx_id, f"Batalkan transaksi ID {trx_id}")
            conn.commit()

    def delete_transaction(self, trx_id: int, actor_id: Optional[int] = None):
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id, nomor_transaksi, folder_arsip FROM transaksi WHERE id = ?", (trx_id,)).fetchone()
            if not existing:
                raise ValueError("Transaksi tidak ditemukan.")
            for tbl in ("detail_transaksi", "kwitansi", "nota", "pajak", "dokumen_pendukung", "persetujuan", "buku_kas"):
                conn.execute(f"DELETE FROM {tbl} WHERE transaksi_id = ?", (trx_id,))
            conn.execute("DELETE FROM transaksi WHERE id = ?", (trx_id,))
            self.rebuild_buku_kas(conn)
            self.db.log_audit(conn, actor_id, "HAPUS_TRANSAKSI", "transaksi", trx_id, f"Hapus permanen {existing['nomor_transaksi']}")
            conn.commit()

            if existing["folder_arsip"]:
                folder_path = ARCHIVE_DIR / self._safe_folder_name(existing["nomor_transaksi"])
                if folder_path.exists():
                    shutil.rmtree(folder_path, ignore_errors=True)

    def attach_document(self, transaksi_id: int, jenis_dokumen: str, source_file: Path, keterangan: str = "", actor_id: Optional[int] = None):
        with self.db.connect() as conn:
            trx = conn.execute("SELECT nomor_transaksi, folder_arsip FROM transaksi WHERE id = ?", (transaksi_id,)).fetchone()
            if not trx:
                raise ValueError("Transaksi tidak ditemukan.")
            folder_name = self._safe_folder_name(trx["nomor_transaksi"])
            target_dir = ARCHIVE_DIR / folder_name
            target_dir.mkdir(parents=True, exist_ok=True)
            dest = target_dir / source_file.name
            if source_file.resolve() != dest.resolve():
                shutil.copy2(source_file, dest)
            rel_path = f"bukti_transaksi/{folder_name}/{dest.name}"
            cur = conn.execute(
                """INSERT INTO dokumen_pendukung (transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
                   VALUES (?, ?, ?, ?, ?, 'MENUNGGU')""",
                (transaksi_id, jenis_dokumen, dest.name, rel_path, keterangan),
            )
            conn.execute("UPDATE transaksi SET status_bukti = 'LENGKAP' WHERE id = ?", (transaksi_id,))
            self.db.log_audit(conn, actor_id, "UPLOAD_DOKUMEN", "dokumen_pendukung", cur.lastrowid, f"Upload {dest.name}")
            conn.commit()
            return rel_path

    def check_spj_completeness(self) -> Dict:
        with self.db.connect() as conn:
            profil = conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone()
            missing_profil: List[str] = []
            if not profil or not profil["nama_kepala"]:
                missing_profil.append("Nama Kepala Madrasah belum diisi")
            if not profil or not profil["nama_bendahara"]:
                missing_profil.append("Nama Bendahara belum diisi")
            if not profil or not profil["alamat"]:
                missing_profil.append("Alamat Madrasah belum diisi")
            if not profil or not profil["nomor_rekening"]:
                missing_profil.append("Nomor Rekening Bank belum diisi")

            trxs = conn.execute("SELECT * FROM transaksi WHERE status != 'DIBATALKAN' ORDER BY tanggal ASC").fetchall()
            issues = []
            for t in trxs:
                kekurangan = []
                docs = conn.execute("SELECT COUNT(*) FROM dokumen_pendukung WHERE transaksi_id = ?", (t["id"],)).fetchone()[0]
                kwt = conn.execute("SELECT COUNT(*) FROM kwitansi WHERE transaksi_id = ?", (t["id"],)).fetchone()[0]
                if docs == 0:
                    kekurangan.append("Belum ada bukti dokumen/nota asli")
                if t["jenis_transaksi"] == "PENGELUARAN" and kwt == 0:
                    kekurangan.append("Kwitansi belum diterbitkan")
                if t["status_persetujuan"] != "DISETUJUI":
                    kekurangan.append(f"Status persetujuan: {t['status_persetujuan']}")
                if kekurangan:
                    issues.append(
                        {
                            "nomor_transaksi": t["nomor_transaksi"],
                            "tanggal": t["tanggal"],
                            "uraian": t["uraian"],
                            "kekurangan": kekurangan,
                        }
                    )

            return {
                "lengkap": len(missing_profil) == 0 and len(issues) == 0 and len(trxs) > 0,
                "missing_profil": missing_profil,
                "issues": issues,
                "total_transaksi": len(trxs),
            }

    def get_bku_sheet_data(self, mode: str = "TAHUNAN", bulan: str = "", tanggal: str = "") -> Dict:
        mode = (mode or "TAHUNAN").upper()
        with self.db.connect() as conn:
            # Auto-heal buku_kas if migrating from an older DB where buku_kas wasn't populated
            bku_cnt = conn.execute("SELECT COUNT(*) FROM buku_kas").fetchone()[0]
            if bku_cnt == 0:
                src_cnt = (
                    conn.execute("SELECT COUNT(*) FROM pencairan_dana WHERE status = 'DITERIMA'").fetchone()[0]
                    + conn.execute("SELECT COUNT(*) FROM transaksi WHERE status != 'DIBATALKAN'").fetchone()[0]
                )
                if src_cnt > 0:
                    self.rebuild_buku_kas(conn)
                    conn.commit()

            profil_row = conn.execute("SELECT * FROM profil_madrasah LIMIT 1").fetchone()
            profil = dict(profil_row) if profil_row else {}
            all_rows = conn.execute(
                "SELECT * FROM buku_kas WHERE jenis_buku = 'BKU' ORDER BY tanggal ASC, id ASC"
            ).fetchall()

            prior_rows = []
            period_rows = []
            periode_label = "Januari - Desember 2026 (Tahunan)"
            opening_date = "01/01/2026"
            opening_label = "Saldo Awal Tahun"
            closing_date_iso = datetime.now().strftime("%Y-%m-%d")

            if mode == "BULANAN" and re.match(r"^\d{4}-\d{2}$", bulan or ""):
                yr_str, mo_str = bulan.split("-")
                yr, mo = int(yr_str), int(mo_str)
                start_iso = f"{bulan}-01"
                last_day = calendar.monthrange(yr, mo)[1]
                closing_date_iso = f"{bulan}-{last_day:02d}"
                periode_label = f"{BULAN_INDONESIA[mo - 1]} {yr_str}"
                opening_date = f"01/{mo_str}/{yr_str}"
                opening_label = "Saldo Bulan lalu"
                prior_rows = [r for r in all_rows if str(r["tanggal"]) < start_iso]
                period_rows = [r for r in all_rows if str(r["tanggal"]).startswith(bulan)]
            elif mode == "HARIAN" and re.match(r"^\d{4}-\d{2}-\d{2}$", tanggal or ""):
                periode_label = format_tanggal_panjang_id(tanggal)
                opening_date = format_tanggal_slash(tanggal)
                opening_label = "Saldo Sebelumnya"
                closing_date_iso = tanggal
                prior_rows = [r for r in all_rows if str(r["tanggal"]) < tanggal]
                period_rows = [r for r in all_rows if str(r["tanggal"]) == tanggal]
            else:
                period_rows = list(all_rows)
                if all_rows:
                    closing_date_iso = str(all_rows[-1]["tanggal"])

            saldo_lalu = sum(float(r["penerimaan"] or 0) - float(r["pengeluaran"] or 0) for r in prior_rows)

            penerimaan_rows = [
                {"tanggal": opening_date, "uraian": opening_label, "no_bukti": "-", "jumlah": saldo_lalu}
            ]
            pengeluaran_rows = []

            for r in period_rows:
                masuk = float(r["penerimaan"] or 0)
                keluar = float(r["pengeluaran"] or 0)
                if masuk > 0:
                    penerimaan_rows.append(
                        {
                            "tanggal": format_tanggal_slash(r["tanggal"]),
                            "uraian": r["uraian"] or "-",
                            "no_bukti": r["nomor_bukti"] or "-",
                            "jumlah": masuk,
                        }
                    )
                if keluar > 0:
                    pengeluaran_rows.append(
                        {
                            "tanggal": format_tanggal_slash(r["tanggal"]),
                            "uraian": r["uraian"] or "-",
                            "no_bukti": r["nomor_bukti"] or "-",
                            "jumlah": keluar,
                        }
                    )

            total_masuk_period = sum(float(r["penerimaan"] or 0) for r in period_rows)
            jumlah_penerimaan = saldo_lalu + total_masuk_period
            jumlah_pengeluaran = sum(float(r["pengeluaran"] or 0) for r in period_rows)
            saldo_akhir = jumlah_penerimaan - jumlah_pengeluaran
            jumlah_penutupan = saldo_akhir if (saldo_akhir < 0 and jumlah_penerimaan == 0) else jumlah_penerimaan

            trx_period = conn.execute(
                "SELECT * FROM transaksi WHERE status != 'DIBATALKAN' ORDER BY tanggal ASC"
            ).fetchall()
            if mode == "BULANAN" and re.match(r"^\d{4}-\d{2}$", bulan or ""):
                trx_period = [t for t in trx_period if str(t["tanggal"]).startswith(bulan)]
            elif mode == "HARIAN" and re.match(r"^\d{4}-\d{2}-\d{2}$", tanggal or ""):
                trx_period = [t for t in trx_period if str(t["tanggal"]) == tanggal]

            missing_proof = 0
            unapproved = 0
            for t in trx_period:
                cnt = conn.execute("SELECT COUNT(*) FROM dokumen_pendukung WHERE transaksi_id = ?", (t["id"],)).fetchone()[0]
                if cnt == 0:
                    missing_proof += 1
                if t["status_persetujuan"] != "DISETUJUI":
                    unapproved += 1

            catatan = []
            if jumlah_penerimaan == 0:
                catatan.append(
                    f"1. Nominal penerimaan / saldo awal periode {periode_label} belum tercatat (nihil); kolom jumlah penerimaan bernilai 0."
                )
            else:
                catatan.append(
                    f"1. Total penerimaan beserta saldo awal periode {periode_label} tercatat sebesar {format_rupiah(jumlah_penerimaan)}."
                )

            if missing_proof > 0 or unapproved > 0:
                catatan.append(
                    f"2. Pemeriksaan transaksi periode ini: {missing_proof} transaksi belum mengunggah bukti dokumen asli dan {unapproved} transaksi masih menunggu persetujuan."
                )
            elif len(trx_period) > 0:
                catatan.append(
                    f"2. Seluruh {len(trx_period)} transaksi pada periode {periode_label} telah memiliki tanggal, nomor bukti, lampiran dokumen, dan status persetujuan lengkap."
                )
            else:
                catatan.append(f"2. Belum ada transaksi pengeluaran atau penerimaan yang dicatat pada periode {periode_label}.")

            if saldo_akhir < 0:
                catatan.append(
                    f"3. Jumlah pengeluaran sesuai rincian adalah {format_rupiah(jumlah_pengeluaran)}. Saldo akhir bernilai {format_rupiah(saldo_akhir)} karena penerimaan belum mencukupi."
                )
            else:
                catatan.append(
                    f"3. Jumlah pengeluaran sesuai rincian adalah {format_rupiah(jumlah_pengeluaran)} dengan saldo akhir kas sebesar {format_rupiah(saldo_akhir)}."
                )

            return {
                "profil": profil,
                "mode": mode,
                "periode_label": periode_label,
                "closing_date_iso": closing_date_iso,
                "saldo_lalu": saldo_lalu,
                "penerimaan_rows": penerimaan_rows,
                "pengeluaran_rows": pengeluaran_rows,
                "jumlah_penerimaan": jumlah_penerimaan,
                "jumlah_pengeluaran": jumlah_pengeluaran,
                "saldo_akhir": saldo_akhir,
                "jumlah_penutupan": jumlah_penutupan,
                "catatan_pemeriksaan": catatan,
            }
