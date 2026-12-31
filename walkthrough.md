# Security Summary & Audit Walkthrough — SPJ BOS Miftahul Ulum

## Security Summary

### Resolved Vulnerabilities & Hardening
1. **Brute-Force Protection on Authentication (`/server.ts`)**:
   - Implemented sliding-window rate limiting (`checkLoginRateLimit`, `recordFailedLoginAttempt`, `clearAccountLoginAttempt`) on `POST /api/auth/login` enforced per client IP (`LOGIN_MAX_PER_IP = 30` / 15 min) and per `(IP, username)` pair (`LOGIN_MAX_PER_ACCOUNT_IP = 8` / 15 min), returning HTTP `429` with standard `Retry-After` header.
2. **Immediate Token Revocation & Session Invalidation (`/server/auth.ts`, `/server/db.ts`, `/server.ts`)**:
   - Added unique `jti` (UUID) and `ver` (`token_version`) claims to HMAC-SHA256 tokens (`createAuthToken`).
   - Added `revoked_tokens` table and `revokeToken()` on `POST /api/auth/logout`, checked on every authenticated request in `getAuthenticatedActor()`.
   - `PUT /api/users/:id` automatically increments `pengguna.token_version` whenever password, role, status (`NONAKTIF`), or institution assignment changes, immediately invalidating active tokens.
3. **Path Traversal, Tenant Isolation & Raw Database Protection (`/server.ts`, `/server/auth.ts`)**:
   - Hardened `validateSafeRelativeStoragePath()` and `/storage` static middleware to reject traversal (`..`), null bytes, malformed URI encodings (`400`), cross-institution asset access (`403`), and direct HTTP access to SQLite database/sidecar files (`*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite`, `*.sqlite3` -> `403`).
4. **Backup Restore Integrity & Zip-Slip Protection (`/server.ts`)**:
   - `POST /api/backup/restore` enforces archive entry count limits (`<= 2500`), entry/total uncompressed size caps (`100 MB` / `250 MB`), strict Zip-Slip path sanitization (`..`, absolute paths, null bytes), and SQLite header + `PRAGMA integrity_check` + core table verification on an isolated staging file before replacing `DB_PATH`.
5. **Financial Integrity & Role Enforcement (`/server.ts`, `/server/extraRoutes.ts`, `/server/spjRules.ts`)**:
   - Prevented mutating/canceling/deleting transactions whose taxes are already `SUDAH_SETOR` (`409 Conflict`).
   - Added bulk tax settlement (`POST /api/pajak/setor-massal`) with single-NTPN atomicity, stage lock verification, and cross-institution isolation.
   - Corrected `inventaris` discount subtraction (`volume * harga_satuan - diskon`) and UNIQUE error status mapping (`400`).
   - Enforced SPJ Rule \*1 (Konsumsi/Rapat: Undangan, Notulen, Daftar Hadir matching BKU date + `FOTO_KEGIATAN`) and Rule \*2 (Honor/Transport: Daftar Hadir, Tanda Terima Honor nominal match, SK Ustadz filtered to paid recipients) across `spjRules.ts`, `preflight.ts`, and `reports.ts`.

---

## PoC Verification

All checks below were executed after final code edits against isolated test databases and the live running server on port `3000`:

1. **Automated Unit & Integration Test Suite (`npx tsx --test server/*.test.ts src/lib/*.test.ts`)**:
   - Result: **46 passed, 0 failed** across all test files including `server/auditFixes.test.ts`, `server/preflight.test.ts`, `server/tahapLifecycle.test.ts`, `server/architectFeatures.test.ts`, `server/honorPayroll.test.ts`, `server/inputCepatIntegration.test.ts`, `server/inputCepatLogic.test.ts`, `server/kartuPelajar.test.ts`, `server/rkbNphd.test.ts`, `server/transaksiExcel.test.ts`, and `src/lib/api.test.ts`.
   - Verified `jti` revocation, `token_version` invalidation, storage ACL isolation, SPJ Rule \*1 & Rule \*2 detection and resolution, sequential per-transaction packet ordering, recipient-filtered `SK_USTADZ` inclusion in DOCX/PDF (excluding unpaid ustadz SKs), and editorial Page 11+ PDF/Word output validity (`%PDF-` and `PK` headers).

2. **Type-Check & Production Build (`npm run lint` / `tsc --noEmit` & `npm run build`)**:
   - `tsc --noEmit`: exited `0` with zero errors.
   - `npm run build`: `vite build` + `esbuild server.ts` exited `0`, emitting `dist/` and `dist-server/server.mjs`.

3. **Live HTTP API & Security PoC (`http://127.0.0.1:3000`)**:
   - `GET /api/health`: `200 { ok: true }`
   - `POST /api/auth/login` (`yayasan`): `200` with bearer token.
   - `GET /api/preflight?jenjangId=1&tahun=2026&tahap=TAHUNAN`: `200`, 13 checks including `spj_konsumsi_rapat` and `spj_honor_transport`.
   - `POST /api/spj/generate-pdf?jenjangId=1&tahun=2026`: `200`, valid `%PDF-` (`1,006,955` bytes).
   - `GET /api/spj/generate-word?jenjangId=1&tahun=2026&tahap=TAHUNAN`: `200`, valid `PK` DOCX (`443,226` bytes).
   - `GET /api/spj/generate-excel?jenjangId=1&tahun=2026&tahap=TAHUNAN`: `200`, valid `PK` XLSX (`158,597` bytes).
   - `GET /api/arkas/pdf?jenjangId=4&tahun=2026`: `200`, valid `%PDF-` (`49,658` bytes).
   - `POST /api/pajak/setor-massal` (empty `pajak_ids`): `400`.
   - `POST /api/backup/restore` with forged `.db`: `400` rejected (`File database terlalu kecil / korup.`).
   - `POST /api/backup/restore` with Zip-Slip entry (`../../evil.txt`): `400` rejected (`Path arsip tidak aman`).
   - Raw HTTP `GET /storage/%2e%2e/server.ts`: `403`; `GET /storage/spj_miftahul_ulum_2026.db`: `403`; `GET /storage/%FF`: `400`.
   - `POST /api/auth/logout` followed by `GET /api/auth/me` with revoked token: `200` then `401`.
   - Brute-force `POST /api/auth/login` (9 failed attempts): `429` with `Retry-After: 900`.
