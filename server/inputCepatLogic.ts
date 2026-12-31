export type ImportRowStatus = 'BARU' | 'DIPERBARUI' | 'DILEWATI' | 'BERMASALAH';

export interface IdentityValidationResult {
  valid: boolean;
  cleaned: string;
  error?: string;
}

export interface PersonCandidateRecord {
  id: number;
  kode_yayasan?: string;
  nik?: string;
  nisn?: string;
  nuptk?: string;
  nama_lengkap: string;
  jenis_kelamin?: string;
  tanggal_lahir?: string;
}

export interface MatchCandidateOutcome {
  matchedId: number | null;
  matchedBy: 'existingOrangId' | 'nik' | 'nisn' | 'nuptk' | 'nama_tgl' | 'nama_exact' | null;
  conflict: boolean;
  conflictReason?: string;
  matchedRecord?: PersonCandidateRecord;
}

export function cleanIdentityCode(val: unknown): string {
  const raw = String(val ?? '')
    .replace(/^['’‘`]+/, '')
    .trim();
  if (!raw || raw === '-' || raw === '—' || raw === '–') return '';
  const lower = raw.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'n/a' || lower === 'na' || lower === 'kosong' || lower === 'tidak ada') {
    return '';
  }
  return raw.replace(/\s+/g, '');
}

export function isNonEmptyIdentity(val: unknown, minLength = 4): boolean {
  const cleaned = cleanIdentityCode(val);
  if (!cleaned || cleaned.length < minLength) return false;
  if (/^0+$/.test(cleaned)) return false;
  if (/^-+$/.test(cleaned)) return false;
  return true;
}

export function validateNik(val: unknown): IdentityValidationResult {
  const cleaned = cleanIdentityCode(val);
  if (!cleaned) return { valid: true, cleaned: '' };
  if (!/^\d{16}$/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: `NIK "${cleaned}" tidak valid (harus tepat 16 digit angka).`,
    };
  }
  return { valid: true, cleaned };
}

export function validateNisn(val: unknown): IdentityValidationResult {
  const cleaned = cleanIdentityCode(val);
  if (!cleaned) return { valid: true, cleaned: '' };
  if (!/^\d{10}$/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: `NISN "${cleaned}" tidak valid (harus tepat 10 digit angka).`,
    };
  }
  return { valid: true, cleaned };
}

export function validateNuptk(val: unknown): IdentityValidationResult {
  const cleaned = cleanIdentityCode(val);
  if (!cleaned) return { valid: true, cleaned: '' };
  if (!/^\d{16}$/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: `NUPTK "${cleaned}" tidak valid (harus tepat 16 digit angka).`,
    };
  }
  return { valid: true, cleaned };
}

export function normalizeDateInput(raw: unknown): { normalized: string; valid: boolean; error?: string } {
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—') return { normalized: '', valid: true };
  let yyyy = 0;
  let mm = 0;
  let dd = 0;

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  const ymdSlash = s.match(/^(\d{4})[\/](\d{1,2})[\/](\d{1,2})$/);

  if (iso) {
    yyyy = Number(iso[1]);
    mm = Number(iso[2]);
    dd = Number(iso[3]);
  } else if (dmy) {
    dd = Number(dmy[1]);
    mm = Number(dmy[2]);
    yyyy = Number(dmy[3]);
  } else if (ymdSlash) {
    yyyy = Number(ymdSlash[1]);
    mm = Number(ymdSlash[2]);
    dd = Number(ymdSlash[3]);
  } else {
    return { normalized: s, valid: false, error: `Format tanggal "${s}" tidak dikenali (gunakan YYYY-MM-DD).` };
  }

  if (yyyy < 1930 || yyyy > 2099 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return { normalized: s, valid: false, error: `Tanggal "${s}" di luar rentang kalender yang wajar.` };
  }
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() + 1 !== mm || dt.getUTCDate() !== dd) {
    return { normalized: s, valid: false, error: `Tanggal kalender "${s}" tidak valid.` };
  }
  return {
    normalized: `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
    valid: true,
  };
}

export function normalizePersonNameForMatch(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/\b(kh|hj|h|ust|ustadz|ustadzah|drs|dr|ir|prof|nyai|k|m)\b\.?/gi, ' ')
    .replace(/,\s*(s\.pd\.i|s\.pd|m\.pd\.i|m\.pd|s\.ag|s\.e|s\.ak|s\.kom|s\.pn|m\.t|s\.sos|s\.hi|m\.si|lc|ma|m\.ag|s\.kep)\.?/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createNigAllocatorFromExisting(
  existingNigs: string[],
  jenjangKode: string,
  tahun: number
): {
  prefix: string;
  peek: () => string;
  next: () => string;
} {
  const safeKode =
    String(jenjangKode || 'UNIT')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'UNIT';
  const safeYear = Number.isInteger(tahun) && tahun >= 2000 && tahun <= 2099 ? tahun : 2026;
  const prefix = `G-${safeKode}-${safeYear}-`;
  const used = new Set<string>();
  let maxSeq = 0;

  const pat = new RegExp(`^G-${escapeRegExp(safeKode)}-${safeYear}-(\\d+)$`, 'i');
  for (const raw of existingNigs) {
    const val = String(raw || '').trim();
    if (!val) continue;
    used.add(val.toUpperCase());
    const m = val.match(pat);
    if (m) {
      const seq = Number(m[1]);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }

  const peek = (): string => {
    let seq = maxSeq + 1;
    let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    while (used.has(candidate.toUpperCase())) {
      seq++;
      candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    }
    return candidate;
  };

  const next = (): string => {
    let seq = maxSeq + 1;
    let candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    while (used.has(candidate.toUpperCase())) {
      seq++;
      candidate = `${prefix}${String(seq).padStart(4, '0')}`;
    }
    maxSeq = seq;
    used.add(candidate.toUpperCase());
    return candidate;
  };

  return { prefix, peek, next };
}

export function matchCentralPersonCandidate(
  input: {
    existingOrangId?: number | null;
    nama: string;
    nik?: string;
    nisn?: string;
    nuptk?: string;
    tanggalLahir?: string;
    allowNameOnlyMatch?: boolean;
  },
  records: PersonCandidateRecord[]
): MatchCandidateOutcome {
  const cleanNik = isNonEmptyIdentity(input.nik, 10) ? cleanIdentityCode(input.nik) : '';
  const cleanNisn = isNonEmptyIdentity(input.nisn, 8) ? cleanIdentityCode(input.nisn) : '';
  const cleanNuptk = isNonEmptyIdentity(input.nuptk, 12) ? cleanIdentityCode(input.nuptk) : '';
  const normTgl = normalizeDateInput(input.tanggalLahir || '').normalized;
  const normName = normalizePersonNameForMatch(input.nama);

  const byId = new Map<number, PersonCandidateRecord>();
  const byNik = new Map<string, PersonCandidateRecord>();
  const byNisn = new Map<string, PersonCandidateRecord>();
  const byNuptk = new Map<string, PersonCandidateRecord>();

  for (const r of records) {
    byId.set(r.id, r);
    const rNik = isNonEmptyIdentity(r.nik, 10) ? cleanIdentityCode(r.nik) : '';
    const rNisn = isNonEmptyIdentity(r.nisn, 8) ? cleanIdentityCode(r.nisn) : '';
    const rNuptk = isNonEmptyIdentity(r.nuptk, 12) ? cleanIdentityCode(r.nuptk) : '';
    if (rNik && !byNik.has(rNik)) byNik.set(rNik, r);
    if (rNisn && !byNisn.has(rNisn)) byNisn.set(rNisn, r);
    if (rNuptk && !byNuptk.has(rNuptk)) byNuptk.set(rNuptk, r);
  }

  const nikMatch = cleanNik ? byNik.get(cleanNik) : undefined;
  const nisnMatch = cleanNisn ? byNisn.get(cleanNisn) : undefined;
  const nuptkMatch = cleanNuptk ? byNuptk.get(cleanNuptk) : undefined;

  // Detect identity collisions across different orang_induk records
  const distinctMatchedIds = new Set<number>();
  if (nikMatch) distinctMatchedIds.add(nikMatch.id);
  if (nisnMatch) distinctMatchedIds.add(nisnMatch.id);
  if (nuptkMatch) distinctMatchedIds.add(nuptkMatch.id);

  if (distinctMatchedIds.size > 1) {
    return {
      matchedId: null,
      matchedBy: null,
      conflict: true,
      conflictReason: 'Konflik identitas: NIK, NISN, atau NUPTK merujuk pada dua profil orang yang berbeda.',
    };
  }

  if (input.existingOrangId && byId.has(input.existingOrangId)) {
    const rec = byId.get(input.existingOrangId)!;
    if ((nikMatch && nikMatch.id !== rec.id) || (nisnMatch && nisnMatch.id !== rec.id) || (nuptkMatch && nuptkMatch.id !== rec.id)) {
      return {
        matchedId: rec.id,
        matchedBy: 'existingOrangId',
        conflict: true,
        conflictReason: 'NIK/NISN/NUPTK yang dimasukkan sudah dimiliki orang lain di database.',
        matchedRecord: rec,
      };
    }
    return { matchedId: rec.id, matchedBy: 'existingOrangId', conflict: false, matchedRecord: rec };
  }

  const checkCompatibility = (rec: PersonCandidateRecord): string | null => {
    const recNik = isNonEmptyIdentity(rec.nik, 10) ? cleanIdentityCode(rec.nik) : '';
    const recNisn = isNonEmptyIdentity(rec.nisn, 8) ? cleanIdentityCode(rec.nisn) : '';
    const recNuptk = isNonEmptyIdentity(rec.nuptk, 12) ? cleanIdentityCode(rec.nuptk) : '';
    if (cleanNik && recNik && cleanNik !== recNik) {
      return `NIK tidak cocok dengan profil "${rec.nama_lengkap}".`;
    }
    if (cleanNisn && recNisn && cleanNisn !== recNisn) {
      return `NISN tidak cocok dengan profil "${rec.nama_lengkap}".`;
    }
    if (cleanNuptk && recNuptk && cleanNuptk !== recNuptk) {
      return `NUPTK tidak cocok dengan profil "${rec.nama_lengkap}".`;
    }
    return null;
  };

  if (nikMatch) {
    const err = checkCompatibility(nikMatch);
    if (err) return { matchedId: nikMatch.id, matchedBy: 'nik', conflict: true, conflictReason: err, matchedRecord: nikMatch };
    return { matchedId: nikMatch.id, matchedBy: 'nik', conflict: false, matchedRecord: nikMatch };
  }
  if (nisnMatch) {
    const err = checkCompatibility(nisnMatch);
    if (err) return { matchedId: nisnMatch.id, matchedBy: 'nisn', conflict: true, conflictReason: err, matchedRecord: nisnMatch };
    return { matchedId: nisnMatch.id, matchedBy: 'nisn', conflict: false, matchedRecord: nisnMatch };
  }
  if (nuptkMatch) {
    const err = checkCompatibility(nuptkMatch);
    if (err) return { matchedId: nuptkMatch.id, matchedBy: 'nuptk', conflict: true, conflictReason: err, matchedRecord: nuptkMatch };
    return { matchedId: nuptkMatch.id, matchedBy: 'nuptk', conflict: false, matchedRecord: nuptkMatch };
  }

  if (normName && normTgl) {
    const dobMatch = records.find((r) => {
      if (!r.tanggal_lahir) return false;
      const rTgl = normalizeDateInput(r.tanggal_lahir).normalized;
      if (!rTgl || rTgl !== normTgl) return false;
      if (normalizePersonNameForMatch(r.nama_lengkap) !== normName) return false;
      return checkCompatibility(r) === null;
    });
    if (dobMatch) {
      return { matchedId: dobMatch.id, matchedBy: 'nama_tgl', conflict: false, matchedRecord: dobMatch };
    }
  }

  if (input.allowNameOnlyMatch !== false && normName) {
    const candidates = records.filter(
      (r) => normalizePersonNameForMatch(r.nama_lengkap) === normName && checkCompatibility(r) === null
    );
    if (candidates.length === 1) {
      const only = candidates[0];
      // Do not merge different birth dates under name-only match
      const rTgl = only.tanggal_lahir ? normalizeDateInput(only.tanggal_lahir).normalized : '';
      if (normTgl && rTgl && normTgl !== rTgl) {
        return { matchedId: null, matchedBy: null, conflict: false };
      }
      return { matchedId: only.id, matchedBy: 'nama_exact', conflict: false, matchedRecord: only };
    }
  }

  return { matchedId: null, matchedBy: null, conflict: false };
}

export interface PreviewValidationSummary {
  totalBaris: number;
  baru: number;
  diperbarui: number;
  dilewati: number;
  bermasalah: number;
}

export function summarizePreviewStatuses(statuses: ImportRowStatus[]): PreviewValidationSummary {
  const summary: PreviewValidationSummary = {
    totalBaris: statuses.length,
    baru: 0,
    diperbarui: 0,
    dilewati: 0,
    bermasalah: 0,
  };
  for (const st of statuses) {
    if (st === 'BARU') summary.baru++;
    else if (st === 'DIPERBARUI') summary.diperbarui++;
    else if (st === 'DILEWATI') summary.dilewati++;
    else summary.bermasalah++;
  }
  return summary;
}

export function buildCsvErrorReport(
  rows: Array<{ sheet: string; baris: number; nama: string; identitas: string; status: string; pesan: string }>
): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const header = ['Sheet', 'Baris Excel', 'Nama', 'NIK/NISN/NUPTK/NIS', 'Status', 'Keterangan / Kesalahan'].map(esc).join(',');
  const lines = rows.map((r) => [r.sheet, r.baris, r.nama, r.identitas, r.status, r.pesan].map(esc).join(','));
  return `\uFEFF${[header, ...lines].join('\r\n')}`;
}
