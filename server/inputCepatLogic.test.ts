import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvErrorReport,
  cleanIdentityCode,
  createNigAllocatorFromExisting,
  isNonEmptyIdentity,
  matchCentralPersonCandidate,
  normalizeDateInput,
  normalizePersonNameForMatch,
  summarizePreviewStatuses,
  validateNik,
  validateNisn,
  validateNuptk,
  type PersonCandidateRecord,
} from './inputCepatLogic';

test('empty and placeholder identity values never match as non-empty keys', () => {
  assert.equal(isNonEmptyIdentity(''), false);
  assert.equal(isNonEmptyIdentity('-'), false);
  assert.equal(isNonEmptyIdentity('   —  '), false);
  assert.equal(isNonEmptyIdentity('0000000000000000'), false);
  assert.equal(isNonEmptyIdentity("'0000"), false);
  assert.equal(isNonEmptyIdentity('null'), false);
  assert.equal(isNonEmptyIdentity('3513010101880001', 10), true);
  assert.equal(cleanIdentityCode("'3513010101880001"), '3513010101880001');
});

test('NIK, NISN, and NUPTK validators enforce exact digit counts when provided', () => {
  assert.equal(validateNik('').valid, true);
  assert.equal(validateNik('3513010101880001').valid, true);
  assert.equal(validateNik('351301').valid, false);
  assert.equal(validateNik('351301010188000A').valid, false);

  assert.equal(validateNisn('').valid, true);
  assert.equal(validateNisn('3134801421').valid, true);
  assert.equal(validateNisn('12345').valid, false);

  assert.equal(validateNuptk('').valid, true);
  assert.equal(validateNuptk('1234567890123456').valid, true);
  assert.equal(validateNuptk('12345678').valid, false);
});

test('date normalization accepts ISO and DD/MM/YYYY and rejects invalid calendar dates', () => {
  assert.deepEqual(normalizeDateInput('19/07/2013'), { normalized: '2013-07-19', valid: true });
  assert.deepEqual(normalizeDateInput('2013-07-19'), { normalized: '2013-07-19', valid: true });
  assert.equal(normalizeDateInput('2013-02-30').valid, false);
  assert.equal(normalizeDateInput('not-a-date').valid, false);
});

test('NIG allocator increments cleanly per institution and year without collisions', () => {
  const alloc = createNigAllocatorFromExisting(['G-MTS-2026-0001', 'G-MTS-2026-0003', 'G-MA-2026-0010'], 'MTS', 2026);
  assert.equal(alloc.peek(), 'G-MTS-2026-0004');
  assert.equal(alloc.next(), 'G-MTS-2026-0004');
  assert.equal(alloc.next(), 'G-MTS-2026-0005');
});

test('central person matching never merges blank identities and matches across NIK, NISN, NUPTK, and DOB', () => {
  const existing: PersonCandidateRecord[] = [
    { id: 1, nama_lengkap: 'Ahmad Fauzi', nik: '', nisn: '', nuptk: '', tanggal_lahir: '2012-01-05' },
    { id: 2, nama_lengkap: 'Ust. Ahmad Fauzi, S.Pd.I', nik: '3513010101880001', nuptk: '1234567890123456', tanggal_lahir: '1988-01-01' },
    { id: 3, nama_lengkap: 'Muhammad Ali', nik: '3513010101120002', nisn: '0123456789', tanggal_lahir: '2012-05-10' },
  ];

  // Empty NIK/NISN/NUPTK with a different name must NOT match record 1
  const fresh = matchCentralPersonCandidate({ nama: 'Budi Santoso', nik: '', nisn: '', nuptk: '' }, existing);
  assert.equal(fresh.matchedId, null);
  assert.equal(fresh.conflict, false);

  // Same name but DIFFERENT birth date must NOT merge with record 1
  const homonym = matchCentralPersonCandidate(
    { nama: 'Ahmad Fauzi', nik: '', nisn: '', nuptk: '', tanggalLahir: '2013-08-17' },
    existing
  );
  assert.equal(homonym.matchedId, null);

  // Match by NUPTK even with honorific differences
  const byNuptk = matchCentralPersonCandidate(
    { nama: 'Ahmad Fauzi', nuptk: '1234567890123456' },
    existing
  );
  assert.equal(byNuptk.matchedId, 2);
  assert.equal(byNuptk.matchedBy, 'nuptk');

  // Detect cross-record conflict when NIK belongs to person 2 and NISN belongs to person 3
  const conflict = matchCentralPersonCandidate(
    { nama: 'Ahmad Fauzi', nik: '3513010101880001', nisn: '0123456789' },
    existing
  );
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.matchedId, null);
});

test('preview status summarizer & CSV error report neutralize formula injection', () => {
  assert.equal(normalizePersonNameForMatch('Ust. H. Ahmad Fauzi, S.Pd.I'), 'ahmad fauzi');
  const summary = summarizePreviewStatuses(['BARU', 'BARU', 'DIPERBARUI', 'DILEWATI', 'BERMASALAH']);
  assert.deepEqual(summary, { totalBaris: 5, baru: 2, diperbarui: 1, dilewati: 1, bermasalah: 1 });

  const csv = buildCsvErrorReport([
    { sheet: 'Sheet1', baris: 4, nama: '=CMD()', identitas: '3513', status: 'BERMASALAH', pesan: 'NIK kurang' },
  ]);
  assert.ok(csv.includes('"\'=CMD()"'));
});
