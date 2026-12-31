export type ReportTahap = 'TAHUNAN' | 'TAHAP_1' | 'TAHAP_2';

export const REPORT_TAHAP_OPTIONS: Array<{
  value: ReportTahap;
  label: string;
  shortLabel: string;
  fileSuffix: string;
}> = [
  {
    value: 'TAHAP_1',
    label: 'Tahap I (Januari - Juni)',
    shortLabel: 'Tahap I (Jan-Jun)',
    fileSuffix: '_TAHAP_1',
  },
  {
    value: 'TAHAP_2',
    label: 'Tahap II (Juli - Desember)',
    shortLabel: 'Tahap II (Jul-Des)',
    fileSuffix: '_TAHAP_2',
  },
  {
    value: 'TAHUNAN',
    label: 'Tahunan (Januari - Desember)',
    shortLabel: 'Tahunan (Jan-Des)',
    fileSuffix: '',
  },
];

export function getTahapFileSuffix(tahap: ReportTahap): string {
  return tahap === 'TAHAP_1' ? '_TAHAP_1' : tahap === 'TAHAP_2' ? '_TAHAP_2' : '';
}

export function getTahapLabel(tahap: ReportTahap): string {
  return tahap === 'TAHAP_1'
    ? 'Tahap I (Januari - Juni)'
    : tahap === 'TAHAP_2'
      ? 'Tahap II (Juli - Desember)'
      : 'Tahunan (Januari - Desember)';
}
