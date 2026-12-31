from dataclasses import dataclass, field
from typing import List, Optional


@dataclass
class UserSession:
    id: int
    nama: str
    username: str
    role: str


@dataclass
class DetailItem:
    nama_barang: str
    volume: float
    satuan: str
    harga_satuan: float
    diskon: float = 0.0
    pajak: float = 0.0

    @property
    def subtotal(self) -> float:
        return max(0.0, (self.volume * self.harga_satuan) - self.diskon)


@dataclass
class TransaksiInput:
    tanggal: str
    jenis_transaksi: str
    uraian: str
    nama_penerima: str
    metode_pembayaran: str = "TUNAI"
    kategori_id: Optional[int] = None
    alokasi_id: Optional[int] = None
    nama_kegiatan: str = ""
    alamat_penerima: str = ""
    nomor_transaksi: Optional[str] = None
    jenis_pajak: str = "NON_PAJAK"
    tarif_pajak: float = 0.0
    items: List[DetailItem] = field(default_factory=list)
    buat_kwitansi: bool = True
    buat_nota: bool = True
    konfirmasi_melebihi_alokasi: bool = False
