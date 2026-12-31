/**
 * Format & Terbilang utilities for Indonesian BOS Accounting (2026)
 * - Currency: Rp1.000.000
 * - Date: DD-MM-YYYY
 * - Terbilang: Bahasa Indonesia baku
 */

export function formatRupiah(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  const rounded = Math.round(num);
  const abs = Math.abs(rounded);
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return rounded < 0 ? `-Rp${formatted}` : `Rp${formatted}`;
}

export function formatRupiahKwitansi(amount: number | string | null | undefined): string {
  const num = Math.round(Math.abs(Number(amount || 0)));
  const formatted = num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp. ${formatted}.-`;
}

export function formatTanggalSlash(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '-';
  if (isoOrDate instanceof Date) {
    const d = String(isoOrDate.getDate()).padStart(2, '0');
    const m = String(isoOrDate.getMonth() + 1).padStart(2, '0');
    const y = isoOrDate.getFullYear();
    return `${d}/${m}/${y}`;
  }
  const s = String(isoOrDate).trim();
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s.replace(/-/g, '/');
  return s;
}

export function formatTanggalID(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '-';
  if (isoOrDate instanceof Date) {
    const d = String(isoOrDate.getDate()).padStart(2, '0');
    const m = String(isoOrDate.getMonth() + 1).padStart(2, '0');
    const y = isoOrDate.getFullYear();
    return `${d}-${m}-${y}`;
  }
  const s = String(isoOrDate).trim();
  // Match YYYY-MM-DD or YYYY-MM-DD HH:MM:SS
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  }
  // Already DD-MM-YYYY
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) return s;
  return s;
}

export function toIsoDate(ddmmyyyyOrIso: string): string {
  const s = (ddmmyyyyOrIso || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const match = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  return s;
}

export const BULAN_INDONESIA = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export function formatTanggalPanjangID(isoDate: string): string {
  const iso = toIsoDate(isoDate);
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  const day = parseInt(match[3], 10);
  const monthIdx = parseInt(match[2], 10) - 1;
  const year = match[1];
  const monthName = BULAN_INDONESIA[monthIdx] || match[2];
  return `${day} ${monthName} ${year}`;
}

const SATUAN = [
  '', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'
];

function terbilangAngka(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return '';
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${terbilangAngka(n - 10)} Belas`;
  if (n < 100) return `${terbilangAngka(Math.floor(n / 10))} Puluh ${terbilangAngka(n % 10)}`.trim();
  if (n < 200) return `Seratus ${terbilangAngka(n - 100)}`.trim();
  if (n < 1000) return `${terbilangAngka(Math.floor(n / 100))} Ratus ${terbilangAngka(n % 100)}`.trim();
  if (n < 2000) return `Seribu ${terbilangAngka(n - 1000)}`.trim();
  if (n < 1_000_000) return `${terbilangAngka(Math.floor(n / 1000))} Ribu ${terbilangAngka(n % 1000)}`.trim();
  if (n < 1_000_000_000) return `${terbilangAngka(Math.floor(n / 1_000_000))} Juta ${terbilangAngka(n % 1_000_000)}`.trim();
  if (n < 1_000_000_000_000) return `${terbilangAngka(Math.floor(n / 1_000_000_000))} Miliar ${terbilangAngka(n % 1_000_000_000)}`.trim();
  return `${terbilangAngka(Math.floor(n / 1_000_000_000_000))} Triliun ${terbilangAngka(n % 1_000_000_000_000)}`.trim();
}

export function terbilangRupiah(amount: number): string {
  const n = Math.round(amount || 0);
  if (n === 0) return 'Nol Rupiah';
  const prefix = n < 0 ? 'Minus ' : '';
  const words = terbilangAngka(Math.abs(n)).replace(/\s+/g, ' ').trim();
  return `${prefix}${words} Rupiah`;
}
