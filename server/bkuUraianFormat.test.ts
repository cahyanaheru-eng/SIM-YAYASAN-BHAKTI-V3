import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBkuDateDdMmYyyy,
  formatBkuUraian,
  isFormattedBkuUraian,
  joinNamaBarangList,
} from './bkuUraianFormat.ts';

test('formatBkuDateDdMmYyyy converts ISO, slashed, and dashed dates to dd/mm/yyyy', () => {
  assert.equal(formatBkuDateDdMmYyyy('2026-08-12'), '12/08/2026');
  assert.equal(formatBkuDateDdMmYyyy('2026-02-05T10:30:00.000Z'), '05/02/2026');
  assert.equal(formatBkuDateDdMmYyyy('5/8/2026'), '05/08/2026');
  assert.equal(formatBkuDateDdMmYyyy('12-08-2026'), '12/08/2026');
  assert.equal(formatBkuDateDdMmYyyy(''), '');
});

test('joinNamaBarangList joins multi-item names with commas and deduplicates preserving order', () => {
  assert.equal(
    joinNamaBarangList(['Kertas HVS F4 70gr', 'Tinta Printer Hitam', 'kertas hvs f4 70gr', '  ']),
    'Kertas HVS F4 70gr, Tinta Printer Hitam'
  );
  assert.equal(joinNamaBarangList([]), '');
});

test('formatBkuUraian formats single-item and multi-item expenses cleanly', () => {
  assert.equal(
    formatBkuUraian({
      itemNames: ['Kertas HVS F4 70gr'],
      namaRekanan: 'Toko Berkah Stationery',
      tanggal: '2026-08-12',
    }),
    'Pembayaran Kertas HVS F4 70gr Toko Berkah Stationery Pada Tanggal : 12/08/2026'
  );

  assert.equal(
    formatBkuUraian({
      itemNames: ['Kitab Safinatun Najah', 'Kitab Aqidatul Awam', 'Juz Amma & Buku Tulis Santri'],
      namaRekanan: 'Toko Kitab & Buku Al-Hikmah',
      tanggal: '2026-02-18',
    }),
    'Pembayaran Kitab Safinatun Najah, Kitab Aqidatul Awam, Juz Amma & Buku Tulis Santri Toko Kitab & Buku Al-Hikmah Pada Tanggal : 18/02/2026'
  );
});

test('formatBkuUraian is idempotent and strips duplicate Pembayaran, vendor, and date suffixes', () => {
  const once = formatBkuUraian({
    fallbackUraian: 'Pembayaran honorarium 6 Ustadz/Guru Diniyah periode Januari - Februari 2026',
    namaRekanan: 'Ust. KH. Ahmad Muzakki dkk (6 Ustadz)',
    tanggal: '2026-02-28',
  });
  assert.equal(
    once,
    'Pembayaran honorarium 6 Ustadz/Guru Diniyah periode Januari - Februari 2026 Ust. KH. Ahmad Muzakki dkk (6 Ustadz) Pada Tanggal : 28/02/2026'
  );

  const twice = formatBkuUraian({
    fallbackUraian: once,
    namaRekanan: 'Ust. KH. Ahmad Muzakki dkk (6 Ustadz)',
    tanggal: '2026-02-28',
  });
  assert.equal(twice, once);
  assert.equal(isFormattedBkuUraian(once), true);
  assert.equal(isFormattedBkuUraian('Belanja ATK kantor'), false);
});

test('formatBkuUraian handles missing store name or missing date gracefully', () => {
  assert.equal(
    formatBkuUraian({
      itemNames: ['Spidol Whiteboard'],
      namaRekanan: '',
      tanggal: '2026-03-10',
    }),
    'Pembayaran Spidol Whiteboard Pada Tanggal : 10/03/2026'
  );
  assert.equal(
    formatBkuUraian({
      fallbackUraian: 'Pembelian Materai 10000',
      namaRekanan: 'Koperasi Maju',
      tanggal: '',
    }),
    'Pembayaran Pembelian Materai 10000 Koperasi Maju'
  );
});
