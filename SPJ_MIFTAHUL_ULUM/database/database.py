import hashlib
import os
import sqlite3
from pathlib import Path
from typing import Optional

from config.settings import DB_PATH, SCHEMA_PATH, ensure_storage_dirs


def hash_password(password: str) -> str:
    salt = os.urandom(16).hex()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000).hex()
    return f"pbkdf2${salt}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    if stored_hash.startswith("pbkdf2$"):
        _, salt, digest = stored_hash.split("$", 2)
        calc = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000).hex()
        return calc == digest
    # Support bcrypt hashes if database was shared with web companion
    if stored_hash.startswith("$2"):
        try:
            import bcrypt  # type: ignore
            return bcrypt.checkpw(password.encode("utf-8"), stored_hash.encode("utf-8"))
        except ImportError:
            pass
    return False


class DatabaseManager:
    def __init__(self, db_path: Optional[Path] = None):
        ensure_storage_dirs()
        self.db_path = Path(db_path) if db_path else DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_database()

    def connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 30000;")
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def init_database(self):
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        conn = self.connect()
        try:
            try:
                conn.execute("PRAGMA journal_mode = DELETE;")
            except sqlite3.OperationalError:
                pass
            conn.executescript(schema_sql)
            self._ensure_profil_columns(conn)
            self._seed_defaults(conn)
            conn.commit()
        finally:
            conn.close()

    def _ensure_profil_columns(self, conn: sqlite3.Connection):
        existing_cols = {row["name"] for row in conn.execute("PRAGMA table_info(profil_madrasah)").fetchall()}
        migrations = [
            ("telepon", "TEXT DEFAULT ''"),
            ("tahun_berdiri", "TEXT DEFAULT ''"),
            ("nomor_surat_pengantar", "TEXT DEFAULT ''"),
            ("nomor_surat_laporan", "TEXT DEFAULT ''"),
            ("tanggal_laporan", "TEXT DEFAULT ''"),
            ("periode_laporan", "TEXT DEFAULT 'Tahap I (Januari s.d. Juni 2026)'"),
            ("dinas_tujuan", "TEXT DEFAULT 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas'"),
            ("alamat_dinas", "TEXT DEFAULT ''"),
        ]
        for col, col_def in migrations:
            if col not in existing_cols:
                conn.execute(f"ALTER TABLE profil_madrasah ADD COLUMN {col} {col_def}")

    def _seed_defaults(self, conn: sqlite3.Connection):
        if conn.execute("SELECT COUNT(*) FROM profil_madrasah").fetchone()[0] == 0:
            conn.execute("INSERT INTO profil_madrasah (nama_madrasah) VALUES (?)", ("Madrasah Diniyah Miftahul Ulum",))

        if conn.execute("SELECT COUNT(*) FROM tahun_anggaran").fetchone()[0] == 0:
            conn.execute(
                "INSERT INTO tahun_anggaran (tahun, keterangan, status) VALUES (?, ?, ?)",
                (2026, "Tahun Anggaran BOS Madrasah Diniyah 2026", "AKTIF"),
            )

        if conn.execute("SELECT COUNT(*) FROM sumber_dana").fetchone()[0] == 0:
            conn.execute(
                "INSERT INTO sumber_dana (kode, nama_sumber, keterangan, status) VALUES (?, ?, ?, ?)",
                ("BOS-MD", "BOS Madrasah Diniyah", "Bantuan Operasional Sekolah Madrasah Diniyah Tahun 2026", "AKTIF"),
            )

        if conn.execute("SELECT COUNT(*) FROM pengguna").fetchone()[0] == 0:
            users = [
                ("Administrator Sistem", "admin", hash_password("admin2026"), "ADMIN"),
                ("Bendahara Madrasah", "bendahara", hash_password("bendahara2026"), "BENDAHARA"),
                ("Kepala Madrasah", "kepala", hash_password("kepala2026"), "KEPALA_MADRASAH"),
                ("Sekretaris Madrasah", "sekretaris", hash_password("sekretaris2026"), "SEKRETARIS"),
            ]
            conn.executemany(
                "INSERT INTO pengguna (nama, username, password_hash, role, status) VALUES (?, ?, ?, ?, 'AKTIF')",
                users,
            )

        if conn.execute("SELECT COUNT(*) FROM kategori_belanja").fetchone()[0] == 0:
            juknis = [
                ("5.1.1", "Penerimaan Santri Baru", "Komponen 1 Juknis BOS 2026", "Administrasi pendaftaran dan formulir"),
                ("5.1.2", "Pengembangan Perpustakaan & Kitab", "Komponen 2 Juknis BOS 2026", "Pengadaan kitab kuning & buku pelajaran"),
                ("5.1.3", "Kegiatan Pembelajaran & Ekstrakurikuler", "Komponen 3 Juknis BOS 2026", "Alat peraga & ekstrakurikuler"),
                ("5.1.4", "Kegiatan Asesmen & Evaluasi Pembelajaran", "Komponen 4 Juknis BOS 2026", "Ujian semester & evaluasi"),
                ("5.1.5", "Administrasi & Pengelolaan Madrasah", "Komponen 5 Juknis BOS 2026", "ATK & administrasi operasional"),
                ("5.1.6", "Pengembangan Profesi Ustadz/Guru", "Komponen 6 Juknis BOS 2026", "Pelatihan & workshop kurikulum"),
                ("5.1.7", "Langganan Daya & Jasa", "Komponen 7 Juknis BOS 2026", "Listrik, air, dan internet"),
                ("5.1.8", "Pemeliharaan Sarana & Prasarana", "Komponen 8 Juknis BOS 2026", "Perbaikan ringan ruang belajar"),
                ("5.1.9", "Penyediaan Alat Multi Media Pembelajaran", "Komponen 9 Juknis BOS 2026", "Perangkat multimedia pembelajaran"),
                ("5.1.10", "Pembayaran Honorarium Ustadz/Tenaga Non-ASN", "Komponen 10 Juknis BOS 2026", "Honorarium guru sesuai Juknis BOS 2026"),
            ]
            conn.executemany(
                "INSERT INTO kategori_belanja (kode_kategori, nama_kategori, komponen_juknis, deskripsi, aktif) VALUES (?, ?, ?, ?, 1)",
                juknis,
            )

        if conn.execute("SELECT COUNT(*) FROM konfigurasi_pajak").fetchone()[0] == 0:
            taxes = [
                ("NON_PAJAK", "Tidak Kena Pajak", 0.0, "Bebas pajak atau di bawah batas kena pajak"),
                ("PPN", "PPN (Pajak Pertambahan Nilai)", 11.0, "Tarif dapat diperbarui sesuai ketentuan"),
                ("PPH_21", "PPh Pasal 21 (Honorarium)", 5.0, "Potongan honorarium"),
                ("PPH_22", "PPh Pasal 22 (Belanja Barang)", 1.5, "Belanja barang kena pajak"),
                ("PPH_23", "PPh Pasal 23 (Jasa)", 2.0, "Potongan pajak jasa"),
            ]
            conn.executemany(
                "INSERT INTO konfigurasi_pajak (kode_pajak, nama_pajak, tarif_persen, keterangan, aktif) VALUES (?, ?, ?, ?, 1)",
                taxes,
            )

        if conn.execute("SELECT COUNT(*) FROM pengaturan_nomor").fetchone()[0] == 0:
            nums = [
                ("TRANSAKSI", "TRX", "{PREFIX}/{TAHUN}/{URUT}"),
                ("KWITANSI", "KWT", "{PREFIX}/{TAHUN}/{URUT}"),
                ("NOTA", "NOT", "{PREFIX}/{TAHUN}/{URUT}"),
                ("PENCAIRAN", "PCR", "{PREFIX}/{TAHUN}/{URUT}"),
                ("SPJ", "SPJ", "{PREFIX}/MU/{TAHUN}/{URUT}"),
            ]
            conn.executemany(
                "INSERT INTO pengaturan_nomor (jenis_dokumen, prefix, format_nomor, nomor_terakhir, tahun, reset_tahunan) VALUES (?, ?, ?, 0, 2026, 1)",
                nums,
            )

    def generate_next_number(self, conn: sqlite3.Connection, jenis_dokumen: str) -> str:
        row = conn.execute("SELECT * FROM pengaturan_nomor WHERE jenis_dokumen = ?", (jenis_dokumen,)).fetchone()
        if not row:
            return f"{jenis_dokumen}-2026-0001"
        seq = int(row["nomor_terakhir"]) + 1
        conn.execute("UPDATE pengaturan_nomor SET nomor_terakhir = ? WHERE id = ?", (seq, row["id"]))
        return (
            row["format_nomor"]
            .replace("{PREFIX}", row["prefix"])
            .replace("{TAHUN}", str(row["tahun"]))
            .replace("{URUT}", f"{seq:04d}")
        )

    def log_audit(
        self,
        conn: sqlite3.Connection,
        pengguna_id: Optional[int],
        aktivitas: str,
        tabel_terkait: str,
        data_id: Optional[int],
        keterangan: str,
    ):
        conn.execute(
            "INSERT INTO audit_log (pengguna_id, aktivitas, tabel_terkait, data_id, keterangan) VALUES (?, ?, ?, ?, ?)",
            (pengguna_id, aktivitas, tabel_terkait, data_id, keterangan),
        )
