export type StrukturLevel = 1 | 2 | 3 | 4;

export type StrukturSlotKey =
  | 'direktur'
  | 'komite'
  | 'kepala'
  | 'bendahara'
  | 'waka_kurikulum'
  | 'waka_kesiswaan'
  | 'waka_sarpras'
  | 'waka_humas'
  | 'operator'
  | 'custom';

export type StrukturSourceType = 'manual' | 'guru' | 'pengurus_yayasan';

export interface StrukturNodeLike {
  id: string;
  jabatan: string;
  nama: string;
  nip?: string;
  level: StrukturLevel;
  slot_key?: StrukturSlotKey;
  source_type?: StrukturSourceType;
  guru_id?: number | null;
  pengurus_id?: number | null;
}

export interface GuruCandidate {
  id: number;
  nama: string;
  jabatan?: string;
  nip?: string;
  nuptk?: string;
}

export interface PengurusCandidate {
  id: number;
  jabatan: string;
  nama: string;
  nik?: string;
  aktif?: number;
}

export interface StrukturLayoutBuckets<T extends StrukturNodeLike = StrukturNodeLike> {
  direktur: T | null;
  komite: T | null;
  kepala: T | null;
  bendahara: T | null;
  wakas: T[];
  operator: T | null;
  extras: T[];
}

export const F4_LANDSCAPE_PT: [number, number] = [935.52, 612.12];
export const F4_LANDSCAPE_MM = { width: 330, height: 215.9 } as const;

export const VALID_SLOT_KEYS: readonly StrukturSlotKey[] = [
  'direktur',
  'komite',
  'kepala',
  'bendahara',
  'waka_kurikulum',
  'waka_kesiswaan',
  'waka_sarpras',
  'waka_humas',
  'operator',
  'custom',
];

export const VALID_SOURCE_TYPES: readonly StrukturSourceType[] = [
  'manual',
  'guru',
  'pengurus_yayasan',
];

/**
 * Normalizes a person's full name for exact duplicate detection across legacy
 * records (case-insensitive, collapses whitespace, ignores trailing/inner dots & commas).
 */
export function normalizePersonName(name: string | null | undefined): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(ustadzah|ustadz|ust)\s+/, '')
    .trim();
}

export function isPlaceholderName(name: string | null | undefined): boolean {
  const n = normalizePersonName(name);
  if (!n) return true;
  return (
    n === '-' ||
    n === 'nama pejabat' ||
    n.startsWith('tim koordinator') ||
    n.startsWith('dewan guru') ||
    n.startsWith('wali kelas') ||
    n.startsWith('komite ') ||
    n.startsWith('bendahara unit') ||
    n.startsWith('operator dapodik') ||
    n.startsWith('sekretaris / operator')
  );
}

export function isPengurusSlot(slotKey: StrukturSlotKey | undefined): boolean {
  return slotKey === 'direktur' || slotKey === 'komite';
}

export function resolveNodeSlot(node: Partial<StrukturNodeLike>): StrukturSlotKey {
  if (node.slot_key && VALID_SLOT_KEYS.includes(node.slot_key)) {
    return node.slot_key;
  }

  const id = String(node.id || '').toLowerCase();
  const jab = String(node.jabatan || '').toLowerCase();

  if (id === 'top-yayasan' || id === 'direktur' || jab.includes('direktur') || jab.includes('ketua yayasan') || jab.includes('pembina')) {
    return 'direktur';
  }
  if (id === 'top-komite' || id === 'komite' || jab.includes('komite')) {
    return 'komite';
  }
  if (id === 'kepala-divisi' || id === 'kepala' || Number(node.level) === 2) {
    return 'kepala';
  }
  if (id === 'bendahara' || jab.includes('bendahara')) {
    return 'bendahara';
  }
  if (id === 'sekretaris' || id === 'operator' || jab.includes('operator') || jab.includes('tata usaha') || jab === 'tu') {
    return 'operator';
  }
  if (id === 'waka-kurikulum' || jab.includes('kurikulum')) {
    return 'waka_kurikulum';
  }
  if (id === 'waka-kesiswaan' || jab.includes('kesiswaan') || jab.includes('pembinaan ibadah') || jab.includes('musyawarah')) {
    return 'waka_kesiswaan';
  }
  if (id === 'waka-sarpras' || jab.includes('sarpras') || jab.includes('sarana')) {
    return 'waka_sarpras';
  }
  if (id === 'waka-humas' || jab.includes('humas') || jab.includes('pkl') || jab.includes('bkk')) {
    return 'waka_humas';
  }
  return 'custom';
}

export function inferNodeLevelForSlot(slot: StrukturSlotKey, fallback: StrukturLevel = 4): StrukturLevel {
  if (slot === 'direktur') return 1;
  if (slot === 'komite' || slot === 'kepala' || slot === 'bendahara') return 2;
  if (slot === 'waka_kurikulum' || slot === 'waka_kesiswaan' || slot === 'waka_sarpras' || slot === 'waka_humas') return 3;
  if (slot === 'operator') return 4;
  return fallback;
}

/**
 * Organizes nodes into the exact visual slots required by the green-and-gold
 * F4 Landscape organizational chart, staying compatible with legacy records.
 */
export function buildStrukturLayoutBuckets<T extends StrukturNodeLike>(
  nodes: T[]
): StrukturLayoutBuckets<T> {
  let direktur: T | null = null;
  let komite: T | null = null;
  let kepala: T | null = null;
  let bendahara: T | null = null;
  let operator: T | null = null;
  const wakaMap: Partial<Record<'waka_kurikulum' | 'waka_kesiswaan' | 'waka_sarpras' | 'waka_humas', T>> = {};
  const extras: T[] = [];

  for (const node of nodes) {
    const slot = resolveNodeSlot(node);
    if (slot === 'direktur' && !direktur) {
      direktur = node;
    } else if (slot === 'komite' && !komite) {
      komite = node;
    } else if (slot === 'kepala' && !kepala) {
      kepala = node;
    } else if (slot === 'bendahara' && !bendahara) {
      bendahara = node;
    } else if (slot === 'operator' && !operator) {
      operator = node;
    } else if (
      (slot === 'waka_kurikulum' ||
        slot === 'waka_kesiswaan' ||
        slot === 'waka_sarpras' ||
        slot === 'waka_humas') &&
      !wakaMap[slot]
    ) {
      wakaMap[slot] = node;
    } else {
      extras.push(node);
    }
  }

  const orderedWakas: T[] = [];
  for (const key of ['waka_kurikulum', 'waka_kesiswaan', 'waka_sarpras', 'waka_humas'] as const) {
    if (wakaMap[key]) orderedWakas.push(wakaMap[key] as T);
  }

  // If fewer than 4 wakas exist and there are extra level 3/4 nodes (non-placeholder merged labels skipped? keep them),
  // promote extras cleanly into the waka row up to 4 slots so legacy 3-card setups stay balanced.
  const remainingExtras: T[] = [];
  for (const ex of extras) {
    if (orderedWakas.length < 4 && (ex.level === 3 || ex.level === 4)) {
      orderedWakas.push(ex);
    } else {
      remainingExtras.push(ex);
    }
  }

  return {
    direktur,
    komite,
    kepala,
    bendahara,
    wakas: orderedWakas,
    operator,
    extras: remainingExtras,
  };
}

/**
 * Returns active teachers for the unit who are NOT already assigned to any
 * structural position (by guru_id first, or exact normalized full name).
 */
export function filterDewanGuru<G extends GuruCandidate>(
  allActiveGuru: G[],
  structuralNodes: StrukturNodeLike[],
  signatoryNama?: string
): G[] {
  const excludedIds = new Set<number>();
  const excludedNames = new Set<string>();

  for (const node of structuralNodes) {
    if (node.guru_id !== undefined && node.guru_id !== null && Number(node.guru_id) > 0) {
      excludedIds.add(Number(node.guru_id));
    }
    const norm = normalizePersonName(node.nama);
    if (norm && !isPlaceholderName(node.nama)) {
      excludedNames.add(norm);
    }
  }

  if (signatoryNama && !isPlaceholderName(signatoryNama)) {
    excludedNames.add(normalizePersonName(signatoryNama));
  }

  const seenGuruIds = new Set<number>();
  const seenNames = new Set<string>();
  const result: G[] = [];

  for (const g of allActiveGuru) {
    const cleanName = String(g.nama || '').trim();
    if (!cleanName) continue;
    const norm = normalizePersonName(cleanName);
    if (excludedIds.has(Number(g.id)) || excludedNames.has(norm)) {
      continue;
    }
    if (seenGuruIds.has(Number(g.id)) || seenNames.has(norm)) {
      continue;
    }
    seenGuruIds.add(Number(g.id));
    seenNames.add(norm);
    result.push(g);
  }

  return result;
}

export interface DewanGuruGridMetrics {
  columns: 2 | 3;
  fontSize: number;
  lineHeight: number;
  maxRows: number;
  columnItems: GuruCandidate[][];
}

/**
 * Computes column count and typography sizing so the Dewan Guru box ALWAYS
 * fits inside a fixed height on 1 single F4 Landscape PDF page.
 */
export function computeDewanGuruGridMetrics(
  guruList: GuruCandidate[],
  availableBodyHeightPt: number
): DewanGuruGridMetrics {
  const count = guruList.length;
  const columns: 2 | 3 = count > 22 ? 3 : 2;
  const maxRows = Math.max(1, Math.ceil(count / columns));
  const safeH = Math.max(60, availableBodyHeightPt - 10);

  let lineHeight = Math.min(18, Math.floor((safeH / maxRows) * 10) / 10);
  if (lineHeight < 9.5) lineHeight = 9.5;

  let fontSize = 9.5;
  if (maxRows <= 7 && columns === 2) {
    fontSize = 9.8;
    lineHeight = Math.min(19.5, Math.max(15, safeH / Math.max(maxRows, 1)));
  } else if (maxRows <= 9 && columns === 2) {
    fontSize = 8.8;
    lineHeight = Math.min(16, safeH / maxRows);
  } else if (maxRows <= 12) {
    fontSize = 7.8;
    lineHeight = Math.min(13.5, safeH / maxRows);
  } else {
    fontSize = Math.max(6.2, Math.min(7.2, lineHeight - 2.4));
  }

  const columnItems: GuruCandidate[][] = [];
  for (let c = 0; c < columns; c++) {
    columnItems.push(guruList.slice(c * maxRows, (c + 1) * maxRows));
  }

  return {
    columns,
    fontSize: Number(fontSize.toFixed(1)),
    lineHeight: Number(lineHeight.toFixed(1)),
    maxRows,
    columnItems,
  };
}
