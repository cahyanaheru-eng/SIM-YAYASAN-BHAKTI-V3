from typing import Optional

from database.database import DatabaseManager, verify_password
from models.entities import UserSession
from reports.excel_generator import ExcelGenerator
from reports.pdf_generator import PdfGenerator
from reports.spj_bundler import SpjBundler
from reports.word_generator import WordGenerator
from services.accounting_service import AccountingService
from services.backup_service import BackupService


class AppController:
    def __init__(self, db_path=None):
        self.db = DatabaseManager(db_path)
        self.accounting = AccountingService(self.db)
        self.backup = BackupService(self.db)
        self.pdf = PdfGenerator(self.db)
        self.excel = ExcelGenerator(self.db)
        self.bundler = SpjBundler(self.db)
        self.word = WordGenerator(self.db)
        self.current_user: Optional[UserSession] = None
        self.active_tahun: int = 2026
        self.active_tahun_ajaran: str = "2026/2027"

    def get_tahun_ajaran_list(self) -> list[tuple[int, str]]:
        fallback = [(2025, "2025/2026"), (2026, "2026/2027"), (2027, "2027/2028")]
        try:
            with self.db.connect() as conn:
                tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
                if "tahun_ajaran" in tbls:
                    rows = conn.execute("SELECT tahun, tahun_ajaran FROM tahun_ajaran WHERE status='AKTIF' ORDER BY tahun ASC").fetchall()
                    if rows:
                        return [(int(r["tahun"]), str(r["tahun_ajaran"])) for r in rows]
        except Exception:
            pass
        return fallback

    def login(self, username: str, password: str, tahun: int = 2026, tahun_ajaran: str = "2026/2027") -> UserSession:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM pengguna WHERE username = ? AND status = 'AKTIF'", (username.strip(),)).fetchone()
            if not row or not verify_password(password, row["password_hash"]):
                raise ValueError("Username atau kata sandi tidak sesuai.")
            session = UserSession(id=row["id"], nama=row["nama"], username=row["username"], role=row["role"])
            self.current_user = session
            self.active_tahun = int(tahun or 2026)
            self.active_tahun_ajaran = tahun_ajaran or f"{self.active_tahun}/{self.active_tahun + 1}"
            self.db.log_audit(conn, session.id, "LOGIN", "pengguna", session.id, f"Login desktop ({session.role}) TA {self.active_tahun_ajaran}")
            conn.commit()
            return session

    def get_dashboard_metrics(self) -> dict:
        with self.db.connect() as conn:
            pagu = conn.execute("SELECT COALESCE(SUM(pagu), 0) FROM pagu_anggaran WHERE tahun = 2026").fetchone()[0]
            cair = conn.execute("SELECT COALESCE(SUM(jumlah), 0) FROM pencairan_dana WHERE tahun = 2026 AND status = 'DITERIMA'").fetchone()[0]
            terima = conn.execute("SELECT COALESCE(SUM(total_dibayar), 0) FROM transaksi WHERE jenis_transaksi = 'PENERIMAAN' AND status != 'DIBATALKAN'").fetchone()[0]
            realisasi = conn.execute("SELECT COALESCE(SUM(total_dibayar), 0) FROM transaksi WHERE jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN'").fetchone()[0]
            diterima = float(cair) + float(terima)
            sisa = diterima - float(realisasi)
            persen = round((float(realisasi) / float(pagu) * 100.0), 2) if float(pagu) > 0 else 0.0
            return {
                "total_pagu": float(pagu),
                "total_diterima": diterima,
                "total_realisasi": float(realisasi),
                "sisa_saldo": sisa,
                "persen_serapan": persen,
                "jumlah_transaksi": conn.execute("SELECT COUNT(*) FROM transaksi WHERE status != 'DIBATALKAN'").fetchone()[0],
                "jumlah_kwitansi": conn.execute("SELECT COUNT(*) FROM kwitansi").fetchone()[0],
                "jumlah_nota": conn.execute("SELECT COUNT(*) FROM nota").fetchone()[0],
                "belum_lengkap": conn.execute("SELECT COUNT(*) FROM transaksi WHERE status != 'DIBATALKAN' AND status_bukti = 'BELUM_LENGKAP'").fetchone()[0],
                "belum_disetujui": conn.execute("SELECT COUNT(*) FROM transaksi WHERE status != 'DIBATALKAN' AND status_persetujuan = 'MENUNGGU'").fetchone()[0],
            }
