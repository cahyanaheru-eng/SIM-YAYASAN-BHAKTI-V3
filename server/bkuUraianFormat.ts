export interface FormatBkuUraianInput {
  itemNames?: Array<string | null | undefined>;
  fallbackUraian?: string | null;
  namaRekanan?: string | null;
  tanggal?: string | null;
}

/**
 * Formats a date string into `dd/mm/yyyy`.
 * Supports ISO `YYYY-MM-DD`, ISO timestamps, `DD/MM/YYYY`, `D/M/YYYY`, and `DD-MM-YYYY`.
 */
export function formatBkuDateDdMmYyyy(rawDate?: string | null): string {
  const s = String(rawDate || '').trim();
  if (!s) return '';

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const [, yyyy, mm, dd] = iso;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }

  return '';
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTrailingRekanan(text: string, namaRekanan: string): string {
  const cleanText = collapseSpaces(text);
  const cleanRekanan = collapseSpaces(namaRekanan);
  if (!cleanText || !cleanRekanan) return cleanText;

  const re = new RegExp(`(?:\\s*[-–—]?\\s*)${escapeRegExp(cleanRekanan)}$`, 'i');
  if (!re.test(cleanText)) return cleanText;
  const stripped = collapseSpaces(cleanText.replace(re, ''));
  return stripped || cleanText;
}

function normalizeBarangText(raw: string, namaRekanan: string): string {
  let text = collapseSpaces(raw);
  if (!text) return '';

  // Remove any previously appended "Pada Tanggal : dd/mm/yyyy" (with or without parentheses)
  text = collapseSpaces(
    text.replace(/\s*Pada\s+Tanggal\s*:\s*\(?\s*\d{1,2}[/-]\d{1,2}[/-]\d{4}\s*\)?\s*$/i, '')
  );

  // Avoid repeating the store/vendor name right before "Pada Tanggal : ..."
  text = stripTrailingRekanan(text, namaRekanan);

  // Avoid duplicate leading "Pembayaran"
  while (/^pembayaran\s+/i.test(text)) {
    text = collapseSpaces(text.replace(/^pembayaran\s+/i, ''));
  }

  return text;
}

/**
 * Joins unique non-empty item names with `", "`, preserving first-seen order.
 */
export function joinNamaBarangList(itemNames?: Array<string | null | undefined>): string {
  if (!Array.isArray(itemNames) || itemNames.length === 0) return '';
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const raw of itemNames) {
    const clean = collapseSpaces(String(raw || ''));
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
  }

  return unique.join(', ');
}

/**
 * Formats BKU / multi-item expense description strictly as:
 * `Pembayaran [Nama Barang/Jasa] [Nama Toko/Rekanan] Pada Tanggal : dd/mm/yyyy`
 *
 * Idempotent: re-formatting an already formatted string will not duplicate
 * `"Pembayaran"`, the vendor/store name, or `"Pada Tanggal : ..."`.
 */
export function formatBkuUraian(input: FormatBkuUraianInput): string {
  const namaRekanan = collapseSpaces(String(input.namaRekanan || ''));
  const tgl = formatBkuDateDdMmYyyy(input.tanggal);

  const joinedItems = joinNamaBarangList(input.itemNames);
  const rawBarang = joinedItems || collapseSpaces(String(input.fallbackUraian || ''));
  const barang = normalizeBarangText(rawBarang, namaRekanan);

  const parts: string[] = ['Pembayaran'];
  if (barang) parts.push(barang);
  if (namaRekanan) parts.push(namaRekanan);
  if (tgl) parts.push(`Pada Tanggal : ${tgl}`);

  return parts.join(' ');
}

/**
 * Returns true if the given uraian string already matches the required BKU format.
 */
export function isFormattedBkuUraian(uraian?: string | null): boolean {
  const s = collapseSpaces(String(uraian || ''));
  return /^Pembayaran\s+.+\s+Pada Tanggal : \d{2}\/\d{2}\/\d{4}$/.test(s);
}
