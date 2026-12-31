import os
import shutil
import sqlite3
import sys
from pathlib import Path


def _db_has_user_data(db_file: Path) -> bool:
    if not db_file.exists() or db_file.stat().st_size == 0:
        return False
    conn = None
    try:
        conn = sqlite3.connect(str(db_file), timeout=5.0)
        for tbl in ("pagu_anggaran", "pencairan_dana", "alokasi_anggaran", "transaksi"):
            try:
                cnt = conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
                if cnt and int(cnt) > 0:
                    return True
            except sqlite3.Error:
                pass
        try:
            row = conn.execute("SELECT nama_kepala, nama_bendahara, alamat FROM profil_madrasah LIMIT 1").fetchone()
            if row and any(str(v or "").strip() for v in row):
                return True
        except sqlite3.Error:
            pass
    except Exception:
        return False
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    return False


def _copy_storage_tree(src_storage: Path, dst_storage: Path):
    if not src_storage.exists():
        return
    dst_storage.mkdir(parents=True, exist_ok=True)
    for item in src_storage.rglob("*"):
        rel = item.relative_to(src_storage)
        target = dst_storage / rel
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            if item.name.endswith("-wal") or item.name.endswith("-shm"):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists() or item.name == "spj_miftahul_ulum_2026.db":
                shutil.copy2(item, target)


def _resolve_bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent.parent


def _resolve_data_dir() -> Path:
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        local_app = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "SPJ_MIFTAHUL_ULUM"
        try:
            local_app.mkdir(parents=True, exist_ok=True)
            local_storage = local_app / "storage"
            local_db = local_storage / "spj_miftahul_ulum_2026.db"
            exe_storage = exe_dir / "storage"
            exe_db = exe_storage / "spj_miftahul_ulum_2026.db"

            # Migrate data seamlessly from older exe_dir/storage if canonical DB is absent or empty
            if exe_db.exists():
                if not local_db.exists() or (not _db_has_user_data(local_db) and _db_has_user_data(exe_db)):
                    if local_db.exists():
                        shutil.copy2(local_db, local_storage / "spj_miftahul_ulum_2026.pre_migrate.bak")
                    _copy_storage_tree(exe_storage, local_storage)
            return local_app
        except OSError:
            return exe_dir
    return Path(__file__).resolve().parent.parent


BUNDLE_DIR = _resolve_bundle_dir()
DATA_DIR = _resolve_data_dir()
BASE_DIR = DATA_DIR

STORAGE_DIR = DATA_DIR / "storage"
DB_PATH = STORAGE_DIR / "spj_miftahul_ulum_2026.db"
SCHEMA_PATH = BUNDLE_DIR / "database" / "schema.sql"
ASSETS_DIR = BUNDLE_DIR / "assets"

ARCHIVE_DIR = STORAGE_DIR / "bukti_transaksi"
NOTA_DIR = STORAGE_DIR / "nota"
KWITANSI_DIR = STORAGE_DIR / "kwitansi"
DOKUMENTASI_DIR = STORAGE_DIR / "dokumentasi"
BACKUP_DIR = STORAGE_DIR / "backups"
EXPORT_PDF_DIR = STORAGE_DIR / "exports" / "pdf"
EXPORT_EXCEL_DIR = STORAGE_DIR / "exports" / "excel"
EXPORT_WORD_DIR = STORAGE_DIR / "exports" / "word"
LOGO_DIR = STORAGE_DIR / "logo"
PAJAK_DIR = STORAGE_DIR / "pajak"

APP_NAME = "SPJ BOS Miftahul Ulum"
APP_TITLE = "SPJ BOS MADRASAH DINIYAH MIFTAHUL ULUM 2026"
TAHUN_ANGGARAN = 2026

PRIMARY_COLOR = "#14532D"
ACCENT_COLOR = "#166534"


def ensure_storage_dirs():
    for folder in [
        STORAGE_DIR,
        ARCHIVE_DIR,
        NOTA_DIR,
        KWITANSI_DIR,
        DOKUMENTASI_DIR,
        BACKUP_DIR,
        EXPORT_PDF_DIR,
        EXPORT_EXCEL_DIR,
        EXPORT_WORD_DIR,
        LOGO_DIR,
        PAJAK_DIR,
    ]:
        folder.mkdir(parents=True, exist_ok=True)
