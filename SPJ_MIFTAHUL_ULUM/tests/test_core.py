import sys
import tempfile
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from config.settings import BUNDLE_DIR, DATA_DIR, SCHEMA_PATH
from database.database import DatabaseManager
from models.entities import DetailItem, TransaksiInput
from services.accounting_service import AccountingService, AllocationOverrunError
from services.backup_service import BackupService
from services.formatting import format_rupiah, format_tanggal_id, parse_angka
from services.terbilang import terbilang_rupiah


class TestSpjCore(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "test_spj_2026.db"
        self.db = DatabaseManager(self.db_path)
        self.acc = AccountingService(self.db)
        self.bkp = BackupService(self.db)

    def tearDown(self):
        self.tmp.cleanup()

    def test_paths_and_formatting(self):
        self.assertTrue(SCHEMA_PATH.exists())
        self.assertTrue(BUNDLE_DIR.exists())
        self.assertTrue(DATA_DIR.exists())
        self.assertEqual(format_rupiah(1000000), "Rp1.000.000")
        self.assertEqual(format_tanggal_id("2026-03-15"), "15-03-2026")
        self.assertEqual(parse_angka("Rp1.000.000"), 1000000.0)
        self.assertEqual(parse_angka("2.500.000"), 2500000.0)
        self.assertEqual(parse_angka("1500000,50"), 1500000.5)
        self.assertEqual(terbilang_rupiah(1250000), "Satu Juta Dua Ratus Lima Puluh Ribu Rupiah")
        self.assertEqual(terbilang_rupiah(1000), "Seribu Rupiah")

    def test_full_accounting_lifecycle_edit_and_delete(self):
        with self.db.connect() as conn:
            # 1. Input Pagu & Pencairan
            conn.execute(
                "INSERT INTO pagu_anggaran (tahun, sumber_dana, pagu, tanggal_penetapan) VALUES (2026, 'BOS-MD', 50000000, '2026-01-05')"
            )
            conn.execute(
                "INSERT INTO pencairan_dana (tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, status) VALUES (2026, 'Tahap 1', 'SP2D-001', '2026-02-01', 25000000, 'DITERIMA')"
            )
            kat_id = conn.execute("SELECT id FROM kategori_belanja LIMIT 1").fetchone()[0]
            cur_alok = conn.execute(
                "INSERT INTO alokasi_anggaran (tahun, kategori_id, kode_anggaran, nama_kegiatan, jumlah_anggaran) VALUES (2026, ?, 'RKAM-01', 'Pengadaan Kitab', 2000000)",
                (kat_id,),
            )
            alok_id = cur_alok.lastrowid
            conn.commit()

        self.acc.rebuild_buku_kas()

        # 2. Input Multi-Item Pengeluaran + Pajak
        trx = self.acc.create_transaction(
            TransaksiInput(
                tanggal="2026-02-10",
                jenis_transaksi="PENGELUARAN",
                kategori_id=kat_id,
                alokasi_id=alok_id,
                uraian="Pembelian Kitab Kuning & Buku Tulis",
                nama_penerima="Toko Kitab Barokah",
                metode_pembayaran="TUNAI",
                jenis_pajak="PPN",
                tarif_pajak=11.0,
                items=[
                    DetailItem("Kitab Fiqih", 10, "Eksemplar", 50000, 0),
                    DetailItem("Buku Tulis", 20, "Pak", 25000, 0),
                ],
                buat_kwitansi=True,
                buat_nota=True,
            ),
            actor_id=1,
        )
        # Subtotal 1.000.000 + PPN 11% (110.000) = 1.110.000
        self.assertEqual(trx["total_dibayar"], 1110000.0)

        # 3. Verify Overrun Guard triggers when exceeding allocation (remaining 890.000)
        with self.assertRaises(AllocationOverrunError):
            self.acc.create_transaction(
                TransaksiInput(
                    tanggal="2026-02-12",
                    jenis_transaksi="PENGELUARAN",
                    kategori_id=kat_id,
                    alokasi_id=alok_id,
                    uraian="Belanja Tambahan Melebihi Alokasi",
                    nama_penerima="Toko A",
                    items=[DetailItem("Barang", 1, "Unit", 1500000)],
                )
            )

        # 4. Verify Edit / Update Transaction updates Kwitansi, Nota & BKU
        upd = self.acc.update_transaction(
            trx["id"],
            TransaksiInput(
                tanggal="2026-02-11",
                jenis_transaksi="PENGELUARAN",
                kategori_id=kat_id,
                alokasi_id=alok_id,
                uraian="Pembelian Kitab Fiqih Revisi",
                nama_penerima="Toko Kitab Barokah",
                metode_pembayaran="TUNAI",
                jenis_pajak="NON_PAJAK",
                tarif_pajak=0.0,
                items=[DetailItem("Kitab Fiqih", 10, "Eksemplar", 50000, 0)],
            ),
            actor_id=1,
        )
        self.assertEqual(upd["total_dibayar"], 500000.0)
        with self.db.connect() as conn:
            bku_rows = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku='BKU' ORDER BY id ASC").fetchall()
            self.assertEqual(len(bku_rows), 2)
            self.assertEqual(bku_rows[-1]["saldo"], 24500000.0)
            kwt = conn.execute("SELECT * FROM kwitansi WHERE transaksi_id = ?", (trx["id"],)).fetchone()
            self.assertEqual(kwt["jumlah_terbilang"], "Lima Ratus Ribu Rupiah")

        # 4b. Verify BKU T-Account sheet data & non-destructive DB re-init
        bku_sheet = self.acc.get_bku_sheet_data(mode="BULANAN", bulan="2026-02")
        self.assertEqual(bku_sheet["periode_label"], "Februari 2026")
        self.assertEqual(bku_sheet["jumlah_penerimaan"], 25000000.0)
        self.assertEqual(bku_sheet["jumlah_pengeluaran"], 500000.0)
        self.assertEqual(bku_sheet["saldo_akhir"], 24500000.0)
        self.assertEqual(bku_sheet["penerimaan_rows"][0]["uraian"], "Saldo Bulan lalu")

        # Re-initializing DatabaseManager on existing DB must NOT wipe data
        db_reopened = DatabaseManager(self.db_path)
        with db_reopened.connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM transaksi WHERE id = ?", (trx["id"],)).fetchone()[0], 1)

        # 5. Verify Backup & Restore before deleting
        zip_out = self.bkp.create_backup("MANUAL", target_dir=Path(self.tmp.name))
        self.assertTrue(zip_out.exists())
        self.bkp.restore_backup(zip_out)

        # 6. Verify Delete Transaction cascades and restores BKU balance
        self.acc.delete_transaction(trx["id"], actor_id=1)
        with self.db.connect() as conn:
            bku_after = conn.execute("SELECT * FROM buku_kas WHERE jenis_buku='BKU' ORDER BY id ASC").fetchall()
            self.assertEqual(len(bku_after), 1)
            self.assertEqual(bku_after[-1]["saldo"], 25000000.0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM kwitansi WHERE transaksi_id=?", (trx["id"],)).fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM nota WHERE transaksi_id=?", (trx["id"],)).fetchone()[0], 0)

    def test_f4_bundler_and_word_generator_optional(self):
        import importlib.util

        if importlib.util.find_spec("reportlab") is not None:
            from reports.spj_bundler import F4_LANDSCAPE, F4_PORTRAIT, SpjBundler
            self.assertGreater(F4_LANDSCAPE[0], F4_LANDSCAPE[1])
            self.assertGreater(F4_PORTRAIT[1], F4_PORTRAIT[0])
            pdf_out = SpjBundler(self.db).generate_spj_lengkap_pdf(out_path=Path(self.tmp.name) / "spj_f4.pdf")
            self.assertTrue(pdf_out.exists())

        if importlib.util.find_spec("docx") is not None:
            from reports.word_generator import WordGenerator
            word_out = WordGenerator(self.db).generate_spj_word_docx(out_path=Path(self.tmp.name) / "spj_f4.docx")
            self.assertTrue(word_out.exists())


if __name__ == "__main__":
    unittest.main()
