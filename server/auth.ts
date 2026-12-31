import crypto from 'crypto';
import type express from 'express';
import type Database from 'better-sqlite3';
import { getDb } from './db.ts';

export type UserRole =
  | 'SUPER_ADMIN_YAYASAN'
  | 'ADMIN'
  | 'BENDAHARA'
  | 'KEPALA_MADRASAH'
  | 'SEKRETARIS';

export const ALL_USER_ROLES: UserRole[] = [
  'SUPER_ADMIN_YAYASAN',
  'ADMIN',
  'BENDAHARA',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
];

export const INSTITUTION_ROLES: UserRole[] = [
  'ADMIN',
  'BENDAHARA',
  'KEPALA_MADRASAH',
  'SEKRETARIS',
];

export interface ActorContext {
  id: number;
  nama: string;
  username: string;
  role: UserRole;
  jenjang_id: number | null;
  allowed_jenjang_ids: number[];
  must_change_password?: boolean;
}

// Ephemeral fallback ensures no hardcoded fallback secret in source control;
// set SESSION_SECRET env var in production for persistent tokens across restarts.
const HAS_ENV_SESSION_SECRET = Boolean((process.env.SESSION_SECRET || '').trim());
if (!HAS_ENV_SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.warn(
    '[security] SESSION_SECRET belum diatur di environment. Token sesi akan direset setiap server restart. Atur SESSION_SECRET permanen (minimal 32 karakter acak) di file .env.'
  );
}
const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

interface TokenPayload {
  uid: number;
  role: UserRole;
  jid: number | null;
  jti?: string;
  ver?: number;
  iat: number;
  exp: number;
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

function signHmac(input: string): string {
  return base64UrlEncode(crypto.createHmac('sha256', SESSION_SECRET).update(input).digest());
}

export function createAuthToken(user: {
  id: number;
  role: UserRole;
  jenjang_id: number | null;
  token_version?: number;
}): string {
  const now = Date.now();
  const payload: TokenPayload = {
    uid: user.id,
    role: user.role,
    jid: user.jenjang_id ?? null,
    jti: crypto.randomUUID(),
    ver: Number(user.token_version ?? 1),
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = signHmac(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = signHmac(encodedPayload);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8')) as TokenPayload;
    if (!payload || !Number.isInteger(payload.uid) || payload.uid <= 0) return null;
    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseAllowedJenjangIds(raw: unknown, primaryJenjangId: number | null): number[] {
  const set = new Set<number>();
  if (primaryJenjangId && Number.isInteger(primaryJenjangId) && primaryJenjangId > 0) {
    set.add(primaryJenjangId);
  }
  if (Array.isArray(raw)) {
    for (const v of raw) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0) set.add(n);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const v of parsed) {
          const n = Number(v);
          if (Number.isInteger(n) && n > 0) set.add(n);
        }
      }
    } catch {
      for (const piece of raw.split(',')) {
        const n = Number(piece.trim());
        if (Number.isInteger(n) && n > 0) set.add(n);
      }
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function extractBearerToken(req: express.Request): string {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

export function revokeToken(db: Database.Database, token: string): boolean {
  const payload = verifyAuthToken(token);
  if (!payload?.jti) return false;
  try {
    db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)').run(
      payload.jti,
      payload.exp
    );
    return true;
  } catch {
    return false;
  }
}

export function getAuthenticatedActor(req: express.Request): ActorContext | null {
  const token = extractBearerToken(req);
  if (!token) return null;

  const payload = verifyAuthToken(token);
  if (!payload) return null;

  const db = getDb();
  if (payload.jti) {
    try {
      const revoked = db
        .prepare('SELECT 1 FROM revoked_tokens WHERE jti = ? LIMIT 1')
        .get(payload.jti);
      if (revoked) return null;
    } catch {
      // table may not exist in ephemeral unit mocks
    }
  }

  const user = db
    .prepare(
      `SELECT id, nama, username, role, jenjang_id, allowed_jenjang_ids,
              COALESCE(token_version, 1) as token_version,
              COALESCE(must_change_password, 0) as must_change_password
       FROM pengguna
       WHERE id = ? AND status = 'AKTIF'`
    )
    .get(payload.uid) as
    | {
        id: number;
        nama: string;
        username: string;
        role: UserRole;
        jenjang_id: number | null;
        allowed_jenjang_ids: string;
        token_version: number;
        must_change_password: number;
      }
    | undefined;

  if (!user) return null;
  if (payload.ver !== undefined && Number(payload.ver) !== Number(user.token_version ?? 1)) {
    return null;
  }

  const primaryJenjangId = user.role === 'SUPER_ADMIN_YAYASAN' ? null : (user.jenjang_id ?? 1);
  const allowed =
    user.role === 'SUPER_ADMIN_YAYASAN'
      ? (db.prepare('SELECT id FROM jenjang ORDER BY id ASC').all() as Array<{ id: number }>).map((r) => r.id)
      : parseAllowedJenjangIds(user.allowed_jenjang_ids, primaryJenjangId);

  return {
    id: user.id,
    nama: user.nama,
    username: user.username,
    role: user.role,
    jenjang_id: primaryJenjangId,
    allowed_jenjang_ids: allowed,
    must_change_password: Boolean(user.must_change_password),
  };
}

export function requireAuth(
  req: express.Request,
  res: express.Response,
  options?: { allowPasswordChangeRequired?: boolean }
): ActorContext | null {
  const actor = getAuthenticatedActor(req);
  if (!actor) {
    res.status(401).json({ error: 'Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.' });
    return null;
  }
  if (actor.must_change_password && !options?.allowPasswordChangeRequired) {
    res.status(403).json({
      error: 'Demi keamanan, Anda wajib mengganti kata sandi terlebih dahulu sebelum menggunakan fitur ini.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    });
    return null;
  }
  return actor;
}

export function requireRole(actor: ActorContext, allowedRoles: UserRole[], res: express.Response): boolean {
  if (!allowedRoles.includes(actor.role)) {
    res.status(403).json({
      error: `Hak akses ditolak. Fitur ini memerlukan peran: ${allowedRoles.join(', ')}.`,
    });
    return false;
  }
  return true;
}

export function resolveAuthorizedJenjangId(
  req: express.Request,
  res: express.Response,
  actor: ActorContext,
  options?: { allowArchivedForSuperAdmin?: boolean }
): number | null {
  const db = getDb();
  const rawRequested = req.query?.jenjangId ?? req.headers['x-jenjang-id'] ?? req.body?.jenjang_id;
  const hasExplicit = rawRequested !== undefined && rawRequested !== null && String(rawRequested).trim() !== '';

  if (actor.role === 'SUPER_ADMIN_YAYASAN') {
    if (hasExplicit) {
      const requestedId = Number(rawRequested);
      if (!Number.isInteger(requestedId) || requestedId <= 0) {
        res.status(400).json({ error: 'Identitas lembaga (jenjangId) tidak valid.' });
        return null;
      }
      const row = db.prepare('SELECT id, aktif FROM jenjang WHERE id = ?').get(requestedId) as
        | { id: number; aktif: number }
        | undefined;
      if (!row || (row.aktif === 0 && !options?.allowArchivedForSuperAdmin && String(req.query?.includeArchived || '') !== '1')) {
        // Still allow Super Admin Yayasan to read explicit id if it exists in DB so legacy/drilldown never breaks
        if (!row) {
          res.status(404).json({ error: 'Lembaga tidak ditemukan.' });
          return null;
        }
      }
      return row.id;
    }
    const firstActive = db
      .prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC LIMIT 1')
      .get() as { id: number } | undefined;
    return firstActive?.id ?? 1;
  }

  // Non-Yayasan user: strictly locked to actor.allowed_jenjang_ids
  const allowed = actor.allowed_jenjang_ids;
  if (allowed.length === 0) {
    res.status(403).json({ error: 'Akun Anda belum ditugaskan ke lembaga manapun.' });
    return null;
  }

  if (hasExplicit) {
    const requestedId = Number(rawRequested);
    if (!Number.isInteger(requestedId) || requestedId <= 0) {
      res.status(400).json({ error: 'Identitas lembaga tidak valid.' });
      return null;
    }
    if (!allowed.includes(requestedId)) {
      res.status(403).json({
        error: 'Akses lintas lembaga ditolak. Anda tidak memiliki otorisasi untuk mengakses data lembaga lain.',
      });
      return null;
    }
    return requestedId;
  }

  return actor.jenjang_id && allowed.includes(actor.jenjang_id) ? actor.jenjang_id : allowed[0];
}

export function assertRecordJenjang(
  actor: ActorContext,
  recordJenjangId: number | null | undefined,
  res: express.Response
): boolean {
  if (actor.role === 'SUPER_ADMIN_YAYASAN') return true;
  const jId = Number(recordJenjangId);
  if (!Number.isInteger(jId) || !actor.allowed_jenjang_ids.includes(jId)) {
    res.status(403).json({
      error: 'Akses lintas lembaga ditolak. Data tersebut milik lembaga lain.',
    });
    return false;
  }
  return true;
}

export function isBlockedStoragePath(relPath: string): boolean {
  const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!normalized || normalized.includes('\0') || normalized.split('/').includes('..')) return true;
  if (normalized === 'backups' || normalized.startsWith('backups/') || normalized.includes('/backups/')) return true;
  if (/(^|\/)_tmp_/.test(normalized)) return true;
  if (/\.(db|db-wal|db-shm|sqlite|sqlite3|zip|env|sh|bat|cmd|ps1|exe|dll|js|mjs|cjs|ts|html|htm|svg)$/i.test(normalized)) {
    return true;
  }
  return false;
}

export function canActorAccessStoragePath(db: Database.Database, actor: ActorContext, relPath: string): boolean {
  if (isBlockedStoragePath(relPath)) return false;
  if (actor.role === 'SUPER_ADMIN_YAYASAN') return true;

  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const jIds = actor.allowed_jenjang_ids;
  if (jIds.length === 0) return false;

  // Allow common branding defaults or paths explicitly stored inside an authorized institution's folders/records
  const placeholders = jIds.map(() => '?').join(', ');

  const PRIVATE_DOC_ROLES = new Set(['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH']);
  const isPrivateRole = PRIVATE_DOC_ROLES.has(actor.role);
  const isBendahara = actor.role === 'BENDAHARA';

  // Private personal document folders: restricted to privileged roles within authorized jenjang_ids
  for (const jId of jIds) {
    const isPrivateDir =
      normalized.startsWith(`berkas_guru/jenjang_${jId}/`) ||
      normalized.startsWith(`berkas_siswa/jenjang_${jId}/`) ||
      normalized.startsWith(`bukti_transaksi/jenjang_${jId}/ustadz_doc/`) ||
      normalized.startsWith(`bukti_transaksi/jenjang_${jId}/siswa_doc/`);
    if (isPrivateDir) {
      if (isPrivateRole) return true;
      if (isBendahara) {
        const payrollScan = db
          .prepare(
            `SELECT 1 FROM ustadz
             WHERE jenjang_id = ? AND ? IN (scan_npwp_path, scan_rekening_path)
             LIMIT 1`
          )
          .get(jId, normalized);
        if (payrollScan) return true;

        const studentPhoto = db
          .prepare(
            `SELECT 1 FROM siswa
             WHERE jenjang_id = ? AND foto_path = ?
             LIMIT 1`
          )
          .get(jId, normalized);
        if (studentPhoto) return true;
      }
      return false;
    }

    if (
      normalized.startsWith(`bukti_transaksi/jenjang_${jId}/`) ||
      normalized.startsWith(`logo/jenjang_${jId}/`) ||
      normalized.startsWith(`pajak/jenjang_${jId}/`) ||
      normalized.startsWith(`arsip_spj/jenjang_${jId}/`)
    ) {
      return true;
    }
  }

  // Check if path matches a profile asset or record belonging to actor's jenjang_ids
  const profilMatch = db
    .prepare(
      `SELECT 1 FROM profil_madrasah
       WHERE jenjang_id IN (${placeholders})
         AND (logo_path = ? OR stempel_path = ? OR kop_surat_path = ? OR kop_yayasan_path = ?)
       LIMIT 1`
    )
    .get(...jIds, normalized, normalized, normalized, normalized);
  if (profilMatch) return true;

  const hasKartuCfg = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kartu_pelajar_config'")
    .get();
  if (hasKartuCfg) {
    const kartuMatch = db
      .prepare(
        `SELECT 1 FROM kartu_pelajar_config
         WHERE jenjang_id IN (${placeholders})
           AND ? IN (logo_kartu_path, stempel_kartu_path, ttd_kartu_path)
         LIMIT 1`
      )
      .get(...jIds, normalized);
    if (kartuMatch) return true;
  }

  const pencairanMatch = db
    .prepare(`SELECT 1 FROM pencairan_dana WHERE jenjang_id IN (${placeholders}) AND bukti_path = ? LIMIT 1`)
    .get(...jIds, normalized);
  if (pencairanMatch) return true;

  const dokMatch = db
    .prepare(
      `SELECT 1 FROM dokumen_pendukung d
       JOIN transaksi t ON t.id = d.transaksi_id
       WHERE t.jenjang_id IN (${placeholders}) AND d.lokasi_file = ?
       LIMIT 1`
    )
    .get(...jIds, normalized);
  if (dokMatch) return true;

  const pajakMatch = db
    .prepare(
      `SELECT 1 FROM pajak p
       JOIN transaksi t ON t.id = p.transaksi_id
       WHERE t.jenjang_id IN (${placeholders}) AND p.file_bukti = ?
       LIMIT 1`
    )
    .get(...jIds, normalized);
  if (pajakMatch) return true;

  const ustadzFotoMatch = db
    .prepare(`SELECT 1 FROM ustadz WHERE jenjang_id IN (${placeholders}) AND foto_path = ? LIMIT 1`)
    .get(...jIds, normalized);
  if (ustadzFotoMatch) return true;

  const siswaFotoMatch = db
    .prepare(`SELECT 1 FROM siswa WHERE jenjang_id IN (${placeholders}) AND foto_path = ? LIMIT 1`)
    .get(...jIds, normalized);
  if (siswaFotoMatch) return true;

  if (isBendahara) {
    const payrollDocMatch = db
      .prepare(
        `SELECT 1 FROM ustadz
         WHERE jenjang_id IN (${placeholders}) AND ? IN (scan_npwp_path, scan_rekening_path)
         LIMIT 1`
      )
      .get(...jIds, normalized);
    if (payrollDocMatch) return true;
  }

  if (isPrivateRole) {
    const ustadzMatch = db
      .prepare(
        `SELECT 1 FROM ustadz
         WHERE jenjang_id IN (${placeholders})
           AND ? IN (scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path, scan_ijazah_s1_path, scan_ijazah_s2_path, scan_npwp_path, scan_rekening_path)
         LIMIT 1`
      )
      .get(...jIds, normalized);
    if (ustadzMatch) return true;

    const siswaMatch = db
      .prepare(
        `SELECT 1 FROM siswa
         WHERE jenjang_id IN (${placeholders})
           AND ? IN (scan_ktp_path, scan_kk_path, scan_akta_path, scan_ijazah_sd_path, scan_ijazah_smp_path, scan_ijazah_sma_path)
         LIMIT 1`
      )
      .get(...jIds, normalized);
    if (siswaMatch) return true;
  }

  if (normalized.startsWith('yayasan_dokumen/')) {
    const hasYayasanProfil = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='yayasan_profil'")
      .get();
    if (hasYayasanProfil) {
      const ypMatch = db
        .prepare(
          `SELECT 1 FROM yayasan_profil
           WHERE ? IN (kop_yayasan_path, logo_yayasan_path, stempel_yayasan_path, bagan_struktur_path)
           LIMIT 1`
        )
        .get(normalized);
      if (ypMatch) return true;

      const ydMatch = db
        .prepare(
          `SELECT 1 FROM yayasan_dokumen
           WHERE lokasi_file = ?
             AND (jenjang_id IS NULL OR jenjang_id IN (${placeholders}))
           LIMIT 1`
        )
        .get(normalized, ...jIds);
      if (ydMatch) return true;
    }
  }

  return false;
}
