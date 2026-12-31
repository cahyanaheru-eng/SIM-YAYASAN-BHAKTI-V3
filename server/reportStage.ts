import type Database from 'better-sqlite3';

export type ReportTahap = 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2';

export function isTahap1Closed(db: Database.Database, jenjangId: number, tahun: number): boolean {
  try {
    const row = db
      .prepare("SELECT status FROM spj_tahap_status WHERE jenjang_id = ? AND tahun = ? AND tahap = 'TAHAP_1' LIMIT 1")
      .get(jenjangId, tahun) as { status: string } | undefined;
    return row?.status === 'DITUTUP_DIARSIPKAN';
  } catch {
    return false;
  }
}

export function isMadinUlaOrWustha(db: Database.Database, jenjangId: number): boolean {
  try {
    const row = db.prepare('SELECT kode FROM jenjang WHERE id = ? LIMIT 1').get(jenjangId) as { kode?: string } | undefined;
    if (row?.kode) {
      const k = String(row.kode).trim().toUpperCase();
      return k === 'ULA' || k === 'WST';
    }
  } catch {
    // ignore fallback
  }
  return jenjangId === 1 || jenjangId === 2;
}

export function shouldZeroPriorStage(db: Database.Database, jenjangId: number, tahun: number): boolean {
  return isMadinUlaOrWustha(db, jenjangId) || isTahap1Closed(db, jenjangId, tahun);
}

export function isTahap2PencairanRow(row: any, tahun: number): boolean {
  if (!row) return false;
  if (String(row.status || '').toUpperCase() !== 'DITERIMA') return false;
  const tahapRaw = String(row.tahap || '').trim();
  const tgl = String(row.tanggal_pencairan || '').slice(0, 10);

  const isExplicitTahap2 =
    /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:2|ii)(?:\b|$)/i.test(tahapRaw) ||
    /tahap_2/i.test(tahapRaw);
  const isExplicitOtherTahap =
    /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:1|i|3|iii)(?:\b|$)/i.test(tahapRaw) && !isExplicitTahap2;

  if (isExplicitTahap2) return true;
  if (!isExplicitOtherTahap && /^\d{4}-\d{2}-\d{2}$/.test(tgl)) {
    return tgl >= `${tahun}-07-01` && tgl <= `${tahun}-12-31`;
  }
  return false;
}

export function matchesPencairanStage(row: any, stage: ReportStageInfo): boolean {
  if (!row) return false;
  if (stage.tahap === 'TAHUNAN') return true;
  if (stage.tahap === 'TAHAP_2') return isTahap2PencairanRow(row, stage.tahun);
  // TAHAP_1: everything that is NOT Tahap II (explicit Tahap I or Jan-Jun date without Tahap II label)
  if (String(row.status || '').toUpperCase() !== 'DITERIMA') return false;
  const tahapRaw = String(row.tahap || '').trim();
  const isExplicitTahap3 = /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:3|iii)(?:\b|$)/i.test(tahapRaw);
  if (isExplicitTahap3) return false;
  return !isTahap2PencairanRow(row, stage.tahun);
}

export interface ReportStageInfo {
  tahap: ReportTahap;
  tahun: number;
  startMonth: string;
  endMonth: string;
  startIso: string;
  endIso: string;
  fileSuffix: string;
  label: string;
  shortLabel: string;
  periodeLong: string;
  openingDate: string;
  openingLabel: string;
  closingDateIso: string;
  matchesDate: (iso?: string | null) => boolean;
  isPriorToDate: (iso?: string | null) => boolean;
  draftStorageKey: (sectionKey: string) => string;
}

export function normalizeReportTahap(
  raw?: unknown,
  fallbackPeriode?: unknown,
  fallbackNilai?: unknown
): ReportTahap {
  const candidates = [raw, fallbackNilai, fallbackPeriode]
    .map((v) => String(v || '').trim().toUpperCase())
    .filter(Boolean);

  for (const val of candidates) {
    if (
      val === 'TAHAP_1' ||
      val === 'TAHAP1' ||
      val === 'TAHAP I' ||
      val === '1' ||
      val === 'S1' ||
      val === 'SEMESTER_1' ||
      val === 'SEMESTER 1'
    ) {
      return 'TAHAP_1';
    }
    if (
      val === 'TAHAP_2' ||
      val === 'TAHAP2' ||
      val === 'TAHAP II' ||
      val === '2' ||
      val === 'S2' ||
      val === 'SEMESTER_2' ||
      val === 'SEMESTER 2'
    ) {
      return 'TAHAP_2';
    }
    if (val === 'TAHUNAN' || val === 'ALL' || val === 'FULL') {
      return 'TAHUNAN';
    }
  }
  return 'TAHUNAN';
}

export function getTahapInfo(tahapInput: ReportTahap | string | undefined, tahun: number): ReportStageInfo {
  const tahap = normalizeReportTahap(tahapInput);

  if (tahap === 'TAHAP_1') {
    const startIso = `${tahun}-01-01`;
    const endIso = `${tahun}-06-30`;
    return {
      tahap,
      tahun,
      startMonth: '01',
      endMonth: '06',
      startIso,
      endIso,
      fileSuffix: '_TAHAP_1',
      label: `Tahap I (Januari - Juni ${tahun})`,
      shortLabel: 'Tahap I (Jan - Jun)',
      periodeLong: `Tahap I (Januari s.d. Juni ${tahun})`,
      openingDate: `01/01/${tahun}`,
      openingLabel: 'Saldo Awal Tahun',
      closingDateIso: endIso,
      matchesDate: (iso?: string | null) => {
        const s = String(iso || '').slice(0, 10);
        return s.length === 10 && s >= startIso && s <= endIso;
      },
      isPriorToDate: () => false,
      draftStorageKey: (sectionKey: string) => `${sectionKey}::TAHAP_1`,
    };
  }

  if (tahap === 'TAHAP_2') {
    const startIso = `${tahun}-07-01`;
    const endIso = `${tahun}-12-31`;
    return {
      tahap,
      tahun,
      startMonth: '07',
      endMonth: '12',
      startIso,
      endIso,
      fileSuffix: '_TAHAP_2',
      label: `Tahap II (Juli - Desember ${tahun})`,
      shortLabel: 'Tahap II (Jul - Des)',
      periodeLong: `Tahap II (Juli s.d. Desember ${tahun})`,
      openingDate: `01/07/${tahun}`,
      openingLabel: 'Saldo Tahap I (Januari - Juni)',
      closingDateIso: endIso,
      matchesDate: (iso?: string | null) => {
        const s = String(iso || '').slice(0, 10);
        return s.length === 10 && s >= startIso && s <= endIso;
      },
      isPriorToDate: (iso?: string | null) => {
        const s = String(iso || '').slice(0, 10);
        return s.length === 10 && s >= `${tahun}-01-01` && s < startIso;
      },
      draftStorageKey: (sectionKey: string) => `${sectionKey}::TAHAP_2`,
    };
  }

  const startIso = `${tahun}-01-01`;
  const endIso = `${tahun}-12-31`;
  return {
    tahap: 'TAHUNAN',
    tahun,
    startMonth: '01',
    endMonth: '12',
    startIso,
    endIso,
    fileSuffix: '',
    label: `Tahunan (Januari - Desember ${tahun})`,
    shortLabel: 'Tahunan (Jan - Des)',
    periodeLong: `Tahap I & II (Januari s.d. Desember ${tahun})`,
    openingDate: `01/01/${tahun}`,
    openingLabel: 'Saldo Awal Tahun',
    closingDateIso: endIso,
    matchesDate: (iso?: string | null) => {
      const s = String(iso || '').slice(0, 10);
      return s.length === 10 && s >= startIso && s <= endIso;
    },
    isPriorToDate: () => false,
    draftStorageKey: (sectionKey: string) => sectionKey,
  };
}
