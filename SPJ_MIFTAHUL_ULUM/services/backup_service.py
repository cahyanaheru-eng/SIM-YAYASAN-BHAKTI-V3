import shutil
import sqlite3
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Optional

from config.settings import BACKUP_DIR, STORAGE_DIR
from database.database import DatabaseManager


class BackupService:
    def __init__(self, db: DatabaseManager):
        self.db = db

    def create_backup(self, jenis: str = "MANUAL", target_dir: Optional[Path] = None, actor_id: Optional[int] = None) -> Path:
        dest_folder = Path(target_dir) if target_dir else BACKUP_DIR
        dest_folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        zip_path = dest_folder / f"BACKUP_SPJ_2026_{stamp}.zip"
        temp_db = dest_folder / f"_tmp_backup_{stamp}.db"

        # Safe SQLite online backup API so database never corrupts while active
        src_conn = sqlite3.connect(str(self.db.db_path))
        dst_conn = sqlite3.connect(str(temp_db))
        with dst_conn:
            src_conn.backup(dst_conn)
        dst_conn.close()
        src_conn.close()

        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(temp_db, arcname="spj_miftahul_ulum_2026.db")
            for sub in ["bukti_transaksi", "nota", "kwitansi", "dokumentasi", "logo", "pajak", "exports"]:
                sub_path = STORAGE_DIR / sub
                if sub_path.exists():
                    for file in sub_path.rglob("*"):
                        if file.is_file():
                            arc = Path("storage") / file.relative_to(STORAGE_DIR)
                            zf.write(file, arcname=str(arc))

        if temp_db.exists():
            temp_db.unlink()

        size_bytes = zip_path.stat().st_size
        with self.db.connect() as conn:
            conn.execute(
                """INSERT INTO backup_log (nama_file, lokasi_file, ukuran_bytes, jenis_backup, keterangan, status)
                   VALUES (?, ?, ?, ?, ?, 'BERHASIL')""",
                (zip_path.name, str(zip_path), size_bytes, jenis, "Backup lengkap database dan lampiran"),
            )
            self.db.log_audit(conn, actor_id, "BACKUP_DATABASE", "backup_log", None, f"Backup {zip_path.name}")
            conn.commit()

        return zip_path

    def restore_backup(self, archive_path: Path, actor_id: Optional[int] = None):
        archive_path = Path(archive_path)
        if not archive_path.exists():
            raise FileNotFoundError("File backup tidak ditemukan.")

        if archive_path.suffix.lower() == ".zip":
            with zipfile.ZipFile(archive_path, "r") as zf:
                names = zf.namelist()
                db_members = [n for n in names if n.endswith("spj_miftahul_ulum_2026.db")]
                if not db_members:
                    raise ValueError("File ZIP tidak berisi spj_miftahul_ulum_2026.db.")
                with zf.open(db_members[0]) as src, open(self.db.db_path, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                for member in names:
                    if member.startswith("storage/") and not member.endswith("/"):
                        rel = member[len("storage/"):]
                        out = STORAGE_DIR / rel
                        out.parent.mkdir(parents=True, exist_ok=True)
                        with zf.open(member) as src, open(out, "wb") as dst:
                            shutil.copyfileobj(src, dst)
        elif archive_path.suffix.lower() == ".db":
            shutil.copy2(archive_path, self.db.db_path)
        else:
            raise ValueError("Format file restore harus .zip atau .db")

        with self.db.connect() as conn:
            self.db.log_audit(conn, actor_id, "RESTORE_DATABASE", "backup_log", None, f"Restore dari {archive_path.name}")
            conn.commit()
