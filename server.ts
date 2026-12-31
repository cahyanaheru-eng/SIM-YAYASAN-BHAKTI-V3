import 'dotenv/config';
import express from 'express';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import AdmZip from 'adm-zip';
import QRCode from 'qrcode';
import {
  APP_ROOT,
  PYTHON_PROJECT_DIR,
  STORAGE_DIR,
  DB_PATH,
  getDb,
  reloadDb,
  generateNextNumber,
  previewNextNumber,
  logAudit,
  rebuildBukuKas,
  ensureDirectories,
  getTahunFromReq,
  copyMasterDataAcrossYears,
  syncCentralPeopleRegistry,
  syncYayasanToUnitProfiles,
  assertTahunAnggaranUnlocked,
  logPrintEvent,
} from './server/db.ts';
const F4_LANDSCAPE: [number, number] = [935.43, 609.45];
import { verifyStagingSqliteIntegrity } from './server/backupIntegrity.ts';
import {
  requireAuth,
  requireRole,
  resolveAuthorizedJenjangId,
  assertRecordJenjang,
  canActorAccessStoragePath,
  isBlockedStoragePath,
  parseAllowedJenjangIds,
  createAuthToken,
  extractBearerToken,
  revokeToken,
  getAuthenticatedActor,
  ALL_USER_ROLES,
  type ActorContext,
  type UserRole,
} from './server/auth.ts';
import {
  generateKwitansiPdf,
  generateNotaPdf,
  generateBukuKasPdf,
  generateSpjLengkapPdf,
  generateSpjWordDocx,
  generateRekapExcel,
  checkSpjCompleteness,
  buildBkuSheetData,
  mapStageKasBankRows,
  mapStagePajakRows,
} from './server/reports.ts';
import {
  getTahapInfo,
  isMadinUlaOrWustha,
  isTahap1Closed,
  isTahap2PencairanRow,
  matchesPencairanStage,
  normalizeReportTahap,
  shouldZeroPriorStage,
} from './server/reportStage.ts';
import { getMadinRkbKategoriRows } from './server/rkbNphd.ts';
import {
  assertStageMutationAllowed,
  closeAndArchiveTahap1,
  getTahapLifecycleStatus,
  reopenTahap1,
  resolveSafeArsipAbsPath,
} from './server/tahapLifecycle.ts';
import { registerExtraRoutes } from './server/extraRoutes.ts';
import { registerArkasRoutes } from './server/arkas2026.ts';
import { registerArkasImportRoutes } from './server/arkasImport.ts';
import { registerYayasanRoutes } from './server/yayasanRoutes.ts';
import { registerAkademikRoutes } from './server/akademik.ts';
import { registerIuranRoutes } from './server/iuran.ts';
import { registerPenilaianRoutes } from './server/penilaian.ts';
import { registerInputCepatRoutes } from './server/inputCepatRoutes.ts';
import { registerKartuPelajarRoutes } from './server/kartuPelajar.ts';
import { registerTahunAjaranWizardRoutes } from './server/tahunAjaranWizard.ts';
import { registerKasTerpaduRoutes } from './server/kasTerpadu.ts';
import { registerSuratRoutes } from './server/suratMenyurat.ts';
import { registerJadwalMengajarRoutes } from './server/jadwalMengajar.ts';
import { ensureAllSkLembaga, ensureAllSkUstadz } from './server/skUstadz.ts';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

const PORT = Number(process.env.PORT) || 3000;

function terbilangServer(amount: number): string {
  const SATUAN = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
  const conv = (n: number): string => {
    n = Math.floor(Math.abs(n));
    if (n === 0) return '';
    if (n < 12) return SATUAN[n];
    if (n < 20) return `${conv(n - 10)} Belas`;
    if (n < 100) return `${conv(Math.floor(n / 10))} Puluh ${conv(n % 10)}`.trim();
    if (n < 200) return `Seratus ${conv(n - 100)}`.trim();
    if (n < 1000) return `${conv(Math.floor(n / 100))} Ratus ${conv(n % 100)}`.trim();
    if (n < 2000) return `Seribu ${conv(n - 1000)}`.trim();
    if (n < 1_000_000) return `${conv(Math.floor(n / 1000))} Ribu ${conv(n % 1000)}`.trim();
    if (n < 1_000_000_000) return `${conv(Math.floor(n / 1_000_000))} Juta ${conv(n % 1_000_000)}`.trim();
    return `${conv(Math.floor(n / 1_000_000_000))} Miliar ${conv(n % 1_000_000_000)}`.trim();
  };
  const rounded = Math.round(amount || 0);
  if (rounded === 0) return 'Nol Rupiah';
  return `${rounded < 0 ? 'Minus ' : ''}${conv(rounded).replace(/\s+/g, ' ').trim()} Rupiah`;
}

const ALLOWED_UPLOAD_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.xlsx',
  '.docx',
  '.doc',
]);

const ALLOWED_BACKUP_EXTS = new Set(['.zip', '.db']);

// Configure multer to store uploaded document/image files safely inside storage/
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      ensureDirectories();
      const rawFolder = String(req.query.folder || 'bukti_transaksi').replace(/[^a-zA-Z0-9_/-]/g, '');
      const storageRoot = path.resolve(STORAGE_DIR);
      const dest = path.resolve(storageRoot, rawFolder || 'bukti_transaksi');
      if (!dest.startsWith(storageRoot + path.sep) && dest !== storageRoot) {
        return cb(new Error('Folder tujuan unggahan tidak valid.'), storageRoot);
      }
      if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${safeName}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      return cb(new Error(`Tipe file ${ext || '(tanpa ekstensi)'} tidak diizinkan.`));
    }
    cb(null, true);
  },
  limits: { fileSize: 25 * 1024 * 1024 },
});

const backupUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dir = path.join(os.tmpdir(), 'spj_restore_uploads');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const safeName = path.basename(file.originalname || 'backup').replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_BACKUP_EXTS.has(ext)) {
      return cb(new Error('Format file backup harus .zip atau .db.'));
    }
    cb(null, true);
  },
  limits: { fileSize: 120 * 1024 * 1024 },
});

const loginAttemptBuckets = new Map<string, number[]>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_ACCOUNT_IP = 8;
const LOGIN_MAX_PER_IP = 30;

function checkLoginRateLimit(ip: string, username: string): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - LOGIN_WINDOW_MS;
  const keys = [`ip:${ip}`, `acct:${ip}:${username.toLowerCase()}`];
  const limits = [LOGIN_MAX_PER_IP, LOGIN_MAX_PER_ACCOUNT_IP];

  for (let i = 0; i < keys.length; i++) {
    const arr = (loginAttemptBuckets.get(keys[i]) || []).filter((ts) => ts > cutoff);
    loginAttemptBuckets.set(keys[i], arr);
    if (arr.length >= limits[i]) {
      const retryAfterSec = Math.max(1, Math.ceil((arr[0] + LOGIN_WINDOW_MS - now) / 1000));
      return { limited: true, retryAfterSec };
    }
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordFailedLoginAttempt(ip: string, username: string) {
  const now = Date.now();
  const cutoff = now - LOGIN_WINDOW_MS;
  for (const key of [`ip:${ip}`, `acct:${ip}:${username.toLowerCase()}`]) {
    const arr = (loginAttemptBuckets.get(key) || []).filter((ts) => ts > cutoff);
    arr.push(now);
    loginAttemptBuckets.set(key, arr);
  }
  if (loginAttemptBuckets.size > 2000) {
    for (const [k, v] of loginAttemptBuckets.entries()) {
      if (v.length === 0 || v[v.length - 1] <= cutoff) loginAttemptBuckets.delete(k);
    }
  }
}

function clearAccountLoginAttempt(ip: string, username: string) {
  loginAttemptBuckets.delete(`acct:${ip}:${username.toLowerCase()}`);
}

function validateSafeRelativeStoragePath(
  db: any,
  actor: ActorContext,
  rawRel: string,
  targetJenjangId?: number
): string | null {
  const cleaned = String(rawRel || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  const storageRoot = path.resolve(STORAGE_DIR);
  const resolved = path.resolve(storageRoot, cleaned);
  if (!resolved.startsWith(storageRoot + path.sep)) return null;
  const relNormalized = path.relative(storageRoot, resolved).replace(/\\/g, '/');
  if (relNormalized.startsWith('..') || path.isAbsolute(relNormalized)) return null;
  if (actor.role === 'SUPER_ADMIN_YAYASAN') return relNormalized;
  if (targetJenjangId && actor.allowed_jenjang_ids.includes(targetJenjangId)) {
    if (
      relNormalized.startsWith(`bukti_transaksi/jenjang_${targetJenjangId}/`) ||
      relNormalized.startsWith(`pajak/jenjang_${targetJenjangId}/`) ||
      relNormalized.startsWith(`arsip_spj/jenjang_${targetJenjangId}/`) ||
      relNormalized.startsWith(`logo/jenjang_${targetJenjangId}/`)
    ) {
      return relNormalized;
    }
  }
  return canActorAccessStoragePath(db, actor, relNormalized) ? relNormalized : null;
}

function sanitizeNomorFolder(nomor: string): string {
  return nomor.replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    const origin = String(req.headers.origin || '').trim();
    const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Jenjang-Id, X-Tahun-Anggaran, X-Semester');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Initialize SQLite database & ensure automatic SK Ustadz & SK Lembaga exist
  const initDb = getDb();
  try {
    ensureAllSkUstadz(initDb);
  } catch (err) {
    console.error('[startup] ensureAllSkUstadz warning:', err);
  }
  try {
    ensureAllSkLembaga(initDb);
  } catch (err) {
    console.error('[startup] ensureAllSkLembaga warning:', err);
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Authenticated, path-confined, tenant-isolated /storage file serving
  app.use('/storage', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    let decodedPath = '';
    try {
      decodedPath = decodeURIComponent(req.path || '');
    } catch {
      return res.status(400).json({ error: 'Format path URL tidak valid.' });
    }
    const relRaw = decodedPath.replace(/^\/+/, '');
    if (!relRaw) return res.status(404).json({ error: 'File tidak ditemukan.' });
    if (isBlockedStoragePath(relRaw)) {
      try {
        logAudit(
          getDb(),
          actor.id,
          'AKSES_DITOLAK',
          'storage',
          null,
          `Akses file terlarang diblokir: ${relRaw.slice(0, 120)}`,
          actor.jenjang_id
        );
      } catch {
        // non-fatal
      }
      return res.status(403).json({ error: 'Akses langsung file sensitif, arsip backup, atau database melalui /storage tidak diizinkan.' });
    }
    const storageRoot = path.resolve(STORAGE_DIR);
    const resolved = path.resolve(storageRoot, relRaw);
    if (!resolved.startsWith(storageRoot + path.sep)) {
      return res.status(403).json({ error: 'Akses path tidak diizinkan.' });
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      return res.status(404).json({ error: 'File tidak ditemukan.' });
    }
    const relNormalized = path.relative(storageRoot, resolved).replace(/\\/g, '/');
    if (isBlockedStoragePath(relNormalized) || !canActorAccessStoragePath(getDb(), actor, relNormalized)) {
      try {
        logAudit(
          getDb(),
          actor.id,
          'AKSES_DITOLAK',
          'storage',
          null,
          `Akses file lintas lembaga ditolak: ${relNormalized.slice(0, 120)}`,
          actor.jenjang_id
        );
      } catch {
        // non-fatal
      }
      return res.status(403).json({ error: 'Akses file lintas lembaga ditolak.' });
    }
    const ext = path.extname(resolved).toLowerCase();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!['.png', '.jpg', '.jpeg', '.webp', '.pdf'].includes(ext)) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolved).replace(/"/g, '')}"`);
    }
    res.sendFile(resolved);
  });

  // ==================== AUTH & USERS ====================
  app.get('/api/auth/public-config', (_req, res) => {
    const db = getDb();
    let tahunList: Array<{ id: number; tahun: number; tahun_ajaran: string; status: string; is_default: number }> = [];
    try {
      tahunList = db
        .prepare('SELECT id, tahun, tahun_ajaran, keterangan, status, is_default FROM tahun_anggaran ORDER BY tahun DESC')
        .all() as any[];
    } catch {
      tahunList = [];
    }
    res.json({
      demoMode: process.env.SPJ_DEMO_LOGIN === 'true',
      minPasswordLength: 8,
      tahunList,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const db = getDb();
    const { username, password } = req.body || {};
    const uname = String(username || '').trim();
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
    if (!uname || !password) {
      return res.status(400).json({ error: 'Username dan kata sandi wajib diisi.' });
    }
    const rate = checkLoginRateLimit(clientIp, uname);
    if (rate.limited) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${rate.retryAfterSec} detik.`,
      });
    }

    const user = db.prepare('SELECT * FROM pengguna WHERE username = ?').get(uname) as any;
    if (!user || user.status !== 'AKTIF') {
      recordFailedLoginAttempt(clientIp, uname);
      try {
        logAudit(db, null, 'GAGAL_LOGIN', 'pengguna', null, `Percobaan login gagal (${uname.slice(0, 60)}) dari ${clientIp}`, null);
      } catch {
        // non-fatal
      }
      return res.status(401).json({ error: 'Akun tidak ditemukan atau tidak aktif.' });
    }
    if (!bcrypt.compareSync(String(password), user.password_hash)) {
      recordFailedLoginAttempt(clientIp, uname);
      try {
        logAudit(db, user.id, 'GAGAL_LOGIN', 'pengguna', user.id, `Kata sandi salah (${uname.slice(0, 60)}) dari ${clientIp}`, user.jenjang_id ?? null);
      } catch {
        // non-fatal
      }
      return res.status(401).json({ error: 'Kata sandi salah.' });
    }
    clearAccountLoginAttempt(clientIp, uname);

    const role = user.role as UserRole;
    const primaryJenjangId: number | null = role === 'SUPER_ADMIN_YAYASAN' ? null : (user.jenjang_id ?? 1);
    const allowedIds =
      role === 'SUPER_ADMIN_YAYASAN'
        ? (db.prepare('SELECT id FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{ id: number }>).map((r) => r.id)
        : parseAllowedJenjangIds(user.allowed_jenjang_ids, primaryJenjangId);

    const allowedJenjangs =
      allowedIds.length > 0
        ? db
            .prepare(`SELECT * FROM jenjang WHERE id IN (${allowedIds.map(() => '?').join(', ')}) ORDER BY id ASC`)
            .all(...allowedIds)
        : [];

    const primaryJenjang = primaryJenjangId
      ? (db.prepare('SELECT kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(primaryJenjangId) as any)
      : null;

    const token = createAuthToken({
      id: user.id,
      role,
      jenjang_id: primaryJenjangId,
      token_version: Number(user.token_version ?? 1),
    });

    logAudit(
      db,
      user.id,
      'LOGIN',
      'pengguna',
      user.id,
      `Login berhasil (${user.role}${primaryJenjang ? ` · ${primaryJenjang.nama_singkat}` : ' · Yayasan'})`,
      primaryJenjangId
    );

    return res.json({
      token,
      user: {
        id: user.id,
        nama: user.nama,
        username: user.username,
        role,
        status: user.status,
        jenjang_id: primaryJenjangId,
        allowed_jenjang_ids: allowedIds,
        jenjang_kode: primaryJenjang?.kode || (role === 'SUPER_ADMIN_YAYASAN' ? 'YAYASAN' : ''),
        jenjang_nama: primaryJenjang?.nama_singkat || (role === 'SUPER_ADMIN_YAYASAN' ? 'Yayasan (Multi Lembaga)' : ''),
        must_change_password: Boolean(user.must_change_password),
      },
      allowedJenjangs,
      defaultJenjangId: primaryJenjangId ?? (allowedIds[0] || 1),
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const actor = requireAuth(req, res, { allowPasswordChangeRequired: true });
    if (!actor) return;
    const db = getDb();
    const allowedJenjangs =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? db.prepare('SELECT * FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all()
        : actor.allowed_jenjang_ids.length > 0
          ? db
              .prepare(`SELECT * FROM jenjang WHERE id IN (${actor.allowed_jenjang_ids.map(() => '?').join(', ')}) ORDER BY id ASC`)
              .all(...actor.allowed_jenjang_ids)
          : [];
    const primaryJenjang = actor.jenjang_id
      ? (db.prepare('SELECT kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(actor.jenjang_id) as any)
      : null;
    res.json({
      user: {
        id: actor.id,
        nama: actor.nama,
        username: actor.username,
        role: actor.role,
        jenjang_id: actor.jenjang_id,
        allowed_jenjang_ids: actor.allowed_jenjang_ids,
        jenjang_kode: primaryJenjang?.kode || (actor.role === 'SUPER_ADMIN_YAYASAN' ? 'YAYASAN' : ''),
        jenjang_nama: primaryJenjang?.nama_singkat || (actor.role === 'SUPER_ADMIN_YAYASAN' ? 'Yayasan (Multi Lembaga)' : ''),
        must_change_password: Boolean(actor.must_change_password),
      },
      allowedJenjangs,
    });
  });

  app.post('/api/auth/change-password', (req, res) => {
    const actor = requireAuth(req, res, { allowPasswordChangeRequired: true });
    if (!actor) return;
    const db = getDb();
    const { currentPassword, newPassword } = req.body || {};
    const cur = String(currentPassword || '');
    const nxt = String(newPassword || '');
    if (!cur || !nxt) {
      return res.status(400).json({ error: 'Kata sandi saat ini dan kata sandi baru wajib diisi.' });
    }
    if (nxt.length < 8) {
      return res.status(400).json({ error: 'Kata sandi baru minimal 8 karakter.' });
    }
    if (nxt.toLowerCase() === actor.username.toLowerCase()) {
      return res.status(400).json({ error: 'Kata sandi baru tidak boleh sama dengan username.' });
    }
    if (cur === nxt) {
      return res.status(400).json({ error: 'Kata sandi baru harus berbeda dari kata sandi saat ini.' });
    }
    const row = db.prepare('SELECT * FROM pengguna WHERE id = ?').get(actor.id) as any;
    if (!row || !bcrypt.compareSync(cur, row.password_hash)) {
      logAudit(db, actor.id, 'GAGAL_UBAH_PASSWORD', 'pengguna', actor.id, `Kata sandi lama tidak cocok (${actor.username})`, actor.jenjang_id);
      return res.status(400).json({ error: 'Kata sandi saat ini salah.' });
    }
    const nextVersion = Number(row.token_version ?? 1) + 1;
    const hash = bcrypt.hashSync(nxt, 10);
    db.prepare(
      `UPDATE pengguna
       SET password_hash = ?, must_change_password = 0, password_changed_at = datetime('now', 'localtime'), token_version = ?
       WHERE id = ?`
    ).run(hash, nextVersion, actor.id);

    const oldToken = extractBearerToken(req);
    if (oldToken) revokeToken(db, oldToken);

    const newToken = createAuthToken({
      id: row.id,
      role: row.role,
      jenjang_id: actor.jenjang_id,
      token_version: nextVersion,
    });
    logAudit(db, actor.id, 'UBAH_PASSWORD', 'pengguna', actor.id, `Kata sandi berhasil diperbarui (${actor.username})`, actor.jenjang_id);
    const primaryJenjang = actor.jenjang_id
      ? (db.prepare('SELECT kode, nama, nama_singkat FROM jenjang WHERE id = ?').get(actor.jenjang_id) as any)
      : null;
    return res.json({
      ok: true,
      token: newToken,
      user: {
        id: actor.id,
        nama: actor.nama,
        username: actor.username,
        role: actor.role,
        status: row.status,
        jenjang_id: actor.jenjang_id,
        allowed_jenjang_ids: actor.allowed_jenjang_ids,
        jenjang_kode: primaryJenjang?.kode || (actor.role === 'SUPER_ADMIN_YAYASAN' ? 'YAYASAN' : ''),
        jenjang_nama: primaryJenjang?.nama_singkat || (actor.role === 'SUPER_ADMIN_YAYASAN' ? 'Yayasan (Multi Lembaga)' : ''),
        must_change_password: false,
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const db = getDb();
    const actor = getAuthenticatedActor(req);
    const rawToken = extractBearerToken(req);
    if (rawToken) {
      revokeToken(db, rawToken);
    }
    if (actor) {
      logAudit(db, actor.id, 'LOGOUT', 'pengguna', actor.id, `Logout (${actor.username})`, actor.jenjang_id);
    }
    res.json({ ok: true });
  });

  app.get('/api/users', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();

    const baseSelect = `
      SELECT p.id, p.nama, p.username, p.role, p.jenjang_id, p.allowed_jenjang_ids, p.status,
             COALESCE(p.must_change_password, 0) as must_change_password, p.password_changed_at, p.created_at,
             j.kode as jenjang_kode, j.nama_singkat as jenjang_singkat, j.nama as jenjang_nama
      FROM pengguna p
      LEFT JOIN jenjang j ON j.id = p.jenjang_id
    `;

    if (actor.role === 'SUPER_ADMIN_YAYASAN') {
      const filterJenjang = req.query.jenjangId ? Number(req.query.jenjangId) : null;
      if (filterJenjang && Number.isInteger(filterJenjang)) {
        return res.json(db.prepare(`${baseSelect} WHERE p.jenjang_id = ? ORDER BY p.id ASC`).all(filterJenjang));
      }
      return res.json(db.prepare(`${baseSelect} ORDER BY COALESCE(p.jenjang_id, 0) ASC, p.id ASC`).all());
    }

    // Admin Lembaga strictly sees only users inside their assigned lembaga (never Super Admin Yayasan)
    const targetJenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!targetJenjangId) return;
    const rows = db
      .prepare(`${baseSelect} WHERE p.jenjang_id = ? AND p.role != 'SUPER_ADMIN_YAYASAN' ORDER BY p.id ASC`)
      .all(targetJenjangId);
    return res.json(rows);
  });

  app.post('/api/users', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;

    const db = getDb();
    const { nama, username, password, role, jenjang_id, allowed_jenjang_ids, must_change_password } = req.body || {};
    if (!nama || !username || !password || !role) {
      return res.status(400).json({ error: 'Lengkapi nama, username, kata sandi, dan peran.' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Kata sandi pengguna baru minimal 8 karakter.' });
    }
    if (!ALL_USER_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Peran pengguna tidak valid.' });
    }

    let targetJenjangId: number | null = jenjang_id ? Number(jenjang_id) : actor.jenjang_id;
    let targetAllowedJson = '[]';

    if (actor.role === 'ADMIN') {
      if (role === 'SUPER_ADMIN_YAYASAN') {
        return res.status(403).json({ error: 'Admin Lembaga tidak berwenang membuat akun Super Admin Yayasan.' });
      }
      const authorizedJenjangId = resolveAuthorizedJenjangId(req, res, actor);
      if (!authorizedJenjangId) return;
      targetJenjangId = authorizedJenjangId;
    } else {
      // SUPER_ADMIN_YAYASAN
      if (role === 'SUPER_ADMIN_YAYASAN') {
        targetJenjangId = null;
      } else {
        if (!targetJenjangId || !Number.isInteger(targetJenjangId)) {
          return res.status(400).json({ error: 'Pilih lembaga yang ditugaskan untuk akun ini.' });
        }
        const jExists = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(targetJenjangId);
        if (!jExists) return res.status(400).json({ error: 'Lembaga tidak ditemukan.' });
        const parsedAllowed = parseAllowedJenjangIds(allowed_jenjang_ids, targetJenjangId);
        targetAllowedJson = JSON.stringify(parsedAllowed);
      }
    }

    try {
      const hash = bcrypt.hashSync(String(password), 10);
      const requireChange = must_change_password === false || must_change_password === 0 ? 0 : 1;
      const info = db
        .prepare(
          `INSERT INTO pengguna (nama, username, password_hash, role, jenjang_id, allowed_jenjang_ids, status, must_change_password)
           VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?)`
        )
        .run(String(nama).trim(), String(username).trim(), hash, role, targetJenjangId, targetAllowedJson, requireChange);
      logAudit(db, actor.id, 'TAMBAH_PENGGUNA', 'pengguna', Number(info.lastInsertRowid), `Tambah pengguna ${username} (${role})`, targetJenjangId);
      res.json({ id: info.lastInsertRowid, must_change_password: Boolean(requireChange) });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Username sudah digunakan.' : e.message });
    }
  });

  app.put('/api/users/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;

    const db = getDb();
    const id = Number(req.params.id);
    const target = db.prepare('SELECT * FROM pengguna WHERE id = ?').get(id) as any;
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

    const { nama, role, status, password, jenjang_id, allowed_jenjang_ids, must_change_password } = req.body || {};
    const nextRole = (role ?? target.role) as UserRole;
    if (!ALL_USER_ROLES.includes(nextRole)) {
      return res.status(400).json({ error: 'Peran pengguna tidak valid.' });
    }

    if (actor.role === 'ADMIN') {
      if (target.role === 'SUPER_ADMIN_YAYASAN' || target.jenjang_id !== actor.jenjang_id) {
        return res.status(403).json({ error: 'Anda tidak memiliki akses mengubah akun lembaga lain atau Yayasan.' });
      }
      if (nextRole === 'SUPER_ADMIN_YAYASAN') {
        return res.status(403).json({ error: 'Admin Lembaga tidak berwenang menaikkan peran menjadi Super Admin Yayasan.' });
      }
      if (jenjang_id !== undefined && Number(jenjang_id) !== actor.jenjang_id) {
        return res.status(403).json({ error: 'Admin Lembaga tidak berwenang memindahkan akun ke lembaga lain.' });
      }
    }

    const nextJenjangId =
      nextRole === 'SUPER_ADMIN_YAYASAN'
        ? null
        : jenjang_id !== undefined && actor.role === 'SUPER_ADMIN_YAYASAN'
          ? Number(jenjang_id)
          : target.jenjang_id ?? actor.jenjang_id ?? 1;
    const nextAllowedJson =
      nextRole === 'SUPER_ADMIN_YAYASAN'
        ? '[]'
        : allowed_jenjang_ids !== undefined && actor.role === 'SUPER_ADMIN_YAYASAN'
          ? JSON.stringify(parseAllowedJenjangIds(allowed_jenjang_ids, nextJenjangId))
          : target.allowed_jenjang_ids || '[]';

    const nextStatus = status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF';
    const rawNewPass = password !== undefined && password !== null ? String(password).trim() : '';
    if (rawNewPass.length > 0 && rawNewPass.length < 8) {
      return res.status(400).json({ error: 'Kata sandi baru minimal 8 karakter.' });
    }
    const hasPasswordChange = rawNewPass.length >= 8;
    const shouldBumpVersion =
      hasPasswordChange ||
      nextRole !== target.role ||
      nextStatus !== target.status ||
      Number(nextJenjangId ?? 0) !== Number(target.jenjang_id ?? 0) ||
      nextAllowedJson !== String(target.allowed_jenjang_ids || '[]');

    db.prepare(
      `UPDATE pengguna
       SET nama = ?, role = ?, jenjang_id = ?, allowed_jenjang_ids = ?, status = ?,
           token_version = CASE WHEN ? = 1 THEN COALESCE(token_version, 1) + 1 ELSE COALESCE(token_version, 1) END
       WHERE id = ?`
    ).run(
      String(nama ?? target.nama).trim(),
      nextRole,
      nextJenjangId,
      nextAllowedJson,
      nextStatus,
      shouldBumpVersion ? 1 : 0,
      id
    );
    if (hasPasswordChange) {
      const requireChange = must_change_password === false || must_change_password === 0 ? 0 : 1;
      db.prepare(
        "UPDATE pengguna SET password_hash = ?, must_change_password = ?, password_changed_at = datetime('now', 'localtime') WHERE id = ?"
      ).run(bcrypt.hashSync(rawNewPass, 10), requireChange, id);
    } else if (must_change_password !== undefined) {
      db.prepare('UPDATE pengguna SET must_change_password = ? WHERE id = ?').run(must_change_password ? 1 : 0, id);
    }
    logAudit(
      db,
      actor.id,
      hasPasswordChange ? 'RESET_PASSWORD_PENGGUNA' : 'UBAH_PENGGUNA',
      'pengguna',
      id,
      `Perbarui pengguna ID ${id}${hasPasswordChange ? ' (reset sandi)' : ''}`,
      nextJenjangId
    );
    res.json({ ok: true });
  });

  app.delete('/api/users/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;

    const db = getDb();
    const id = Number(req.params.id);
    if (actor.id === id) {
      return res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang digunakan login.' });
    }
    const target = db.prepare('SELECT id, username, role, jenjang_id FROM pengguna WHERE id = ?').get(id) as any;
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

    if (actor.role === 'ADMIN') {
      if (target.role === 'SUPER_ADMIN_YAYASAN' || target.jenjang_id !== actor.jenjang_id) {
        return res.status(403).json({ error: 'Anda tidak memiliki akses menghapus akun lembaga lain.' });
      }
    }

    if (target.role === 'SUPER_ADMIN_YAYASAN') {
      const superCount = (
        db.prepare("SELECT COUNT(*) as c FROM pengguna WHERE role = 'SUPER_ADMIN_YAYASAN' AND status = 'AKTIF'").get() as { c: number }
      ).c;
      if (superCount <= 1) {
        return res.status(400).json({ error: 'Minimal harus tersisa 1 pengguna SUPER_ADMIN_YAYASAN aktif.' });
      }
    } else if (target.role === 'ADMIN') {
      const adminCount = (
        db.prepare("SELECT COUNT(*) as c FROM pengguna WHERE role = 'ADMIN' AND jenjang_id = ? AND status = 'AKTIF'").get(target.jenjang_id) as {
          c: number;
        }
      ).c;
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Minimal harus tersisa 1 pengguna ADMIN aktif di lembaga ini.' });
      }
    }

    try {
      db.prepare('UPDATE transaksi SET created_by = NULL WHERE created_by = ?').run(id);
      db.prepare('UPDATE pencairan_dana SET created_by = NULL WHERE created_by = ?').run(id);
      db.prepare('UPDATE persetujuan SET peninjau_id = NULL WHERE peninjau_id = ?').run(id);
      db.prepare('UPDATE audit_log SET pengguna_id = NULL WHERE pengguna_id = ?').run(id);
      db.prepare('UPDATE mutasi_kas SET created_by = NULL WHERE created_by = ?').run(id);
      db.prepare('UPDATE berita_acara_kas SET created_by = NULL WHERE created_by = ?').run(id);
      db.prepare('DELETE FROM pengguna WHERE id = ?').run(id);
      logAudit(db, actor.id, 'HAPUS_PENGGUNA', 'pengguna', id, `Hapus pengguna ${target.username}`, target.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  // ==================== JENJANG MADRASAH (5 LEMBAGA AKTIF) ====================
  app.get('/api/jenjang', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    if (actor.role === 'SUPER_ADMIN_YAYASAN') {
      const includeArchived = String(req.query.includeArchived || '') === '1';
      const rows = includeArchived
        ? db.prepare('SELECT * FROM jenjang ORDER BY id ASC').all()
        : db.prepare('SELECT * FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all();
      return res.json(rows);
    }
    const allowed = actor.allowed_jenjang_ids;
    if (allowed.length === 0) return res.json([]);
    const rows = db
      .prepare(`SELECT * FROM jenjang WHERE aktif = 1 AND id IN (${allowed.map(() => '?').join(', ')}) ORDER BY id ASC`)
      .all(...allowed);
    return res.json(rows);
  });

  app.put('/api/jenjang/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ error: 'ID lembaga tidak valid.' });
    }
    if (!assertRecordJenjang(actor, id, res)) return;

    const existing = db.prepare('SELECT * FROM jenjang WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Lembaga tidak ditemukan.' });

    const { kode, nama, nama_singkat, keterangan } = req.body || {};
    const cleanKode = String(kode ?? existing.kode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanNama = String(nama ?? existing.nama).trim();
    const cleanSingkat = String(nama_singkat ?? existing.nama_singkat).trim();
    const cleanKet = String(keterangan ?? existing.keterangan ?? '').trim();

    if (!cleanKode || !cleanNama || !cleanSingkat) {
      return res.status(400).json({ error: 'Kode, nama lembaga, dan nama singkat wajib diisi.' });
    }
    try {
      db.prepare('UPDATE jenjang SET kode = ?, nama = ?, nama_singkat = ?, keterangan = ? WHERE id = ?').run(
        cleanKode,
        cleanNama,
        cleanSingkat,
        cleanKet,
        id
      );
      logAudit(db, actor.id, 'UBAH_JENJANG', 'jenjang', id, `Mengubah lembaga ${cleanKode} (${cleanNama})`, id);
      res.json(db.prepare('SELECT * FROM jenjang WHERE id = ?').get(id));
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode lembaga sudah digunakan.' : e.message });
    }
  });

  // ==================== TAHUN AJARAN / ANGGARAN ====================
  app.get('/api/tahun-ajaran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const rows = db.prepare('SELECT * FROM tahun_anggaran ORDER BY tahun DESC').all();
    res.json(rows);
  });

  app.post('/api/tahun-ajaran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const { tahun, tahun_ajaran, keterangan, status, is_default, copy_from_tahun } = req.body || {};
    const yr = Number(tahun);
    if (!Number.isInteger(yr) || yr < 2020 || yr > 2099) {
      return res.status(400).json({ error: 'Tahun anggaran harus berupa angka tahun valid (2020-2099).' });
    }
    const labelAjaran = String(tahun_ajaran || `${yr}/${yr + 1}`).trim();
    const st = status === 'TUTUP' ? 'TUTUP' : 'AKTIF';
    const defFlag = is_default ? 1 : 0;
    try {
      const info = db.transaction(() => {
        if (defFlag === 1) {
          db.prepare('UPDATE tahun_anggaran SET is_default = 0').run();
        }
        return db
          .prepare('INSERT INTO tahun_anggaran (tahun, tahun_ajaran, keterangan, status, is_default) VALUES (?, ?, ?, ?, ?)')
          .run(yr, labelAjaran, String(keterangan || `Tahun Ajaran ${labelAjaran}`).trim(), st, defFlag);
      })();

      const scopedJenjangs =
        actor.role === 'SUPER_ADMIN_YAYASAN'
          ? (db.prepare('SELECT id FROM jenjang WHERE aktif = 1').all() as Array<{ id: number }>)
          : actor.allowed_jenjang_ids.map((id) => ({ id }));

      if (copy_from_tahun && Number.isInteger(Number(copy_from_tahun))) {
        const srcYr = Number(copy_from_tahun);
        for (const j of scopedJenjangs) {
          copyMasterDataAcrossYears(db, j.id, srcYr, yr);
          ensureAllSkUstadz(db, j.id, yr);
        }
      } else {
        for (const j of scopedJenjangs) {
          ensureAllSkLembaga(db, j.id, yr);
        }
      }

      logAudit(db, actor.id, 'TAMBAH_TAHUN_AJARAN', 'tahun_anggaran', Number(info.lastInsertRowid), `Menambah Tahun Ajaran ${labelAjaran} (${yr})`, actor.jenjang_id);
      res.json(db.prepare('SELECT * FROM tahun_anggaran WHERE id = ?').get(info.lastInsertRowid));
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? `Tahun ${yr} sudah terdaftar.` : e.message });
    }
  });

  app.put('/api/tahun-ajaran/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM tahun_anggaran WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });
    const { tahun_ajaran, keterangan, status, is_default } = req.body || {};
    const st = status === 'TUTUP' ? 'TUTUP' : status === 'AKTIF' ? 'AKTIF' : existing.status;
    const defFlag = is_default !== undefined ? (is_default ? 1 : 0) : existing.is_default;
    db.transaction(() => {
      if (defFlag === 1) {
        db.prepare('UPDATE tahun_anggaran SET is_default = 0').run();
      }
      db.prepare('UPDATE tahun_anggaran SET tahun_ajaran = ?, keterangan = ?, status = ?, is_default = ? WHERE id = ?').run(
        String(tahun_ajaran ?? existing.tahun_ajaran).trim(),
        String(keterangan ?? existing.keterangan ?? '').trim(),
        st,
        defFlag,
        id
      );
    })();
    const actionName =
      st !== existing.status
        ? st === 'TUTUP'
          ? 'KUNCI_TAHUN'
          : 'BUKA_KUNCI_TAHUN'
        : 'UBAH_TAHUN_AJARAN';
    logAudit(db, actor.id, actionName, 'tahun_anggaran', id, `Memperbarui Tahun Ajaran ${existing.tahun} (status: ${st})`, actor.jenjang_id);
    res.json(db.prepare('SELECT * FROM tahun_anggaran WHERE id = ?').get(id));
  });

  app.post('/api/tahun-ajaran/copy-master', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const fromTahun = Number(req.body?.from_tahun);
    const toTahun = Number(req.body?.to_tahun || getTahunFromReq(req));
    if (!Number.isInteger(fromTahun) || !Number.isInteger(toTahun) || fromTahun === toTahun) {
      return res.status(400).json({ error: 'Pilih tahun sumber dan tahun tujuan yang berbeda.' });
    }
    const result = copyMasterDataAcrossYears(db, jenjangId, fromTahun, toTahun);
    ensureAllSkUstadz(db, jenjangId, toTahun);
    ensureAllSkLembaga(db, jenjangId, toTahun);
    logAudit(db, actor.id, 'SALIN_MASTER_TAHUN', 'tahun_anggaran', null, `Salin guru (${result.copiedUstadz}) & santri (${result.copiedSantri}) dari ${fromTahun} ke ${toTahun} (Jenjang ${jenjangId})`, jenjangId);
    res.json({ ok: true, ...result });
  });

  app.delete('/api/tahun-ajaran/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM tahun_anggaran WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });
    if (existing.is_default === 1) {
      return res.status(400).json({ error: 'Tahun ajaran default tidak dapat dihapus.' });
    }
    const used =
      (db.prepare('SELECT COUNT(*) as c FROM transaksi WHERE tahun = ?').get(existing.tahun) as { c: number }).c +
      (db.prepare('SELECT COUNT(*) as c FROM pagu_anggaran WHERE tahun = ?').get(existing.tahun) as { c: number }).c +
      (db.prepare('SELECT COUNT(*) as c FROM pencairan_dana WHERE tahun = ?').get(existing.tahun) as { c: number }).c;
    if (used > 0) {
      return res.status(400).json({ error: 'Tahun ajaran sudah memiliki data transaksi/anggaran. Ubah status menjadi TUTUP saja.' });
    }
    db.prepare('DELETE FROM tahun_anggaran WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_TAHUN_AJARAN', 'tahun_anggaran', id, `Menghapus tahun ajaran ${existing.tahun}`);
    res.json({ ok: true });
  });

  // ==================== DASHBOARD YAYASAN (SUPER ADMIN YAYASAN) ====================
  function buildYayasanDashboardPayload(
    tahun: number,
    filterJenjangId: number | null,
    jenisLaporan: string,
    periode: string,
    nilai: string
  ) {
    const db = getDb();
    const jenjangRows = db.prepare('SELECT * FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{
      id: number;
      kode: string;
      nama: string;
      nama_singkat: string;
      keterangan: string;
    }>;

    const tahap = normalizeReportTahap(undefined, periode, nilai);
    let dateCondition = '1 = 1';
    let trxAliasDateCondition = '1 = 1';
    let pencairanDateCondition = '1 = 1';
    const dateParams: string[] = [];
    if (periode === 'TAHAP_1' || periode === 'TAHAP_2') {
      const r = periode === 'TAHAP_2' ? ['07', '12'] : ['01', '06'];
      dateCondition = 'substr(tanggal, 6, 2) BETWEEN ? AND ?';
      trxAliasDateCondition = 'substr(t.tanggal, 6, 2) BETWEEN ? AND ?';
      pencairanDateCondition = 'substr(tanggal_pencairan, 6, 2) BETWEEN ? AND ?';
      dateParams.push(r[0], r[1]);
    } else if (periode === 'TRIWULAN') {
      const map: Record<string, [string, string]> = {
        TW1: ['01', '03'],
        TW2: ['04', '06'],
        TW3: ['07', '09'],
        TW4: ['10', '12'],
      };
      const r = map[nilai] || ['01', '12'];
      dateCondition = 'substr(tanggal, 6, 2) BETWEEN ? AND ?';
      trxAliasDateCondition = 'substr(t.tanggal, 6, 2) BETWEEN ? AND ?';
      pencairanDateCondition = 'substr(tanggal_pencairan, 6, 2) BETWEEN ? AND ?';
      dateParams.push(r[0], r[1]);
    } else if (periode === 'SEMESTER') {
      const r = nilai === 'S2' ? ['07', '12'] : ['01', '06'];
      dateCondition = 'substr(tanggal, 6, 2) BETWEEN ? AND ?';
      trxAliasDateCondition = 'substr(t.tanggal, 6, 2) BETWEEN ? AND ?';
      pencairanDateCondition = 'substr(tanggal_pencairan, 6, 2) BETWEEN ? AND ?';
      dateParams.push(r[0], r[1]);
    } else if (periode === 'BULAN' && /^\d{1,2}$/.test(nilai)) {
      dateCondition = 'substr(tanggal, 6, 2) = ?';
      trxAliasDateCondition = 'substr(t.tanggal, 6, 2) = ?';
      pencairanDateCondition = 'substr(tanggal_pencairan, 6, 2) = ?';
      dateParams.push(nilai.padStart(2, '0'));
    }

    const lembagaMetrics = jenjangRows.map((j) => {
      const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(j.id) as any;
      const paguRow = db
        .prepare('SELECT COALESCE(SUM(pagu), 0) as total FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?')
        .get(tahun, j.id) as { total: number };
      const pencairanRow = db
        .prepare(`SELECT COALESCE(SUM(jumlah), 0) as total FROM pencairan_dana WHERE tahun = ? AND status = 'DITERIMA' AND jenjang_id = ? AND ${pencairanDateCondition}`)
        .get(tahun, j.id, ...dateParams) as { total: number };
      const penerimaanLainRow = db
        .prepare(
          `SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi
           WHERE jenis_transaksi = 'PENERIMAAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ? AND ${dateCondition}`
        )
        .get(j.id, tahun, ...dateParams) as { total: number };
      const realisasiRow = db
        .prepare(
          `SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi
           WHERE jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ? AND ${dateCondition}`
        )
        .get(j.id, tahun, ...dateParams) as { total: number };

      const trxStats = db
        .prepare(
          `SELECT
             COUNT(*) as total_trx,
             SUM(CASE WHEN status_bukti = 'LENGKAP' AND status_persetujuan = 'DISETUJUI' THEN 1 ELSE 0 END) as spj_selesai,
             SUM(CASE WHEN status_bukti != 'LENGKAP' OR status_persetujuan != 'DISETUJUI' THEN 1 ELSE 0 END) as spj_belum,
             SUM(CASE WHEN status_persetujuan = 'MENUNGGU' THEN 1 ELSE 0 END) as menunggu_persetujuan
           FROM transaksi
           WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ? AND ${dateCondition}`
        )
        .get(j.id, tahun, ...dateParams) as {
        total_trx: number;
        spj_selesai: number | null;
        spj_belum: number | null;
        menunggu_persetujuan: number | null;
      };

      const pajakStats = db
        .prepare(
          `SELECT
             COALESCE(SUM(p.jumlah_pajak), 0) as total_pajak,
             COALESCE(SUM(CASE WHEN p.status_pembayaran = 'SUDAH_SETOR' THEN p.jumlah_pajak ELSE 0 END), 0) as pajak_disetor
           FROM pajak p
           JOIN transaksi t ON t.id = p.transaksi_id
           WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? AND ${trxAliasDateCondition}`
        )
        .get(j.id, tahun, ...dateParams) as { total_pajak: number; pajak_disetor: number };

      const lastKas = db
        .prepare("SELECT saldo FROM buku_kas WHERE jenis_buku = 'KAS' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1")
        .get(j.id, tahun) as { saldo: number } | undefined;
      const lastBank = db
        .prepare("SELECT saldo FROM buku_kas WHERE jenis_buku = 'BANK' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1")
        .get(j.id, tahun) as { saldo: number } | undefined;

      const spjCheck = checkSpjCompleteness(db, j.id, tahun, tahap);
      const anggaran = Number(paguRow.total || 0);
      const danaDiterima = Number(pencairanRow.total || 0) + Number(penerimaanLainRow.total || 0);
      const realisasi = Number(realisasiRow.total || 0);
      const sisaDana = anggaran - realisasi;
      const sisaKasBank = danaDiterima - realisasi;
      const persentase = anggaran > 0 ? Number(((realisasi / anggaran) * 100).toFixed(2)) : 0;

      const jumlahTransaksi = Number(trxStats.total_trx || 0);
      const spjSelesaiTrx = Number(trxStats.spj_selesai || 0);
      const spjBelumTrx = Number(trxStats.spj_belum || 0);
      const progresSpjPersen = jumlahTransaksi > 0 ? Number(((spjSelesaiTrx / jumlahTransaksi) * 100).toFixed(1)) : spjCheck.lengkap ? 100 : 0;

      return {
        jenjang: j,
        jenjang_id: j.id,
        kode: j.kode,
        lembaga: j.nama_singkat,
        nama_lengkap: profil?.nama_madrasah || j.nama,
        kepala: profil?.nama_kepala || '-',
        bendahara: profil?.nama_bendahara || '-',
        nomor_identitas: profil?.nomor_identitas || '-',
        anggaran,
        danaDiterima,
        realisasi,
        sisaDana,
        sisaKasBank,
        saldoKas: Number(lastKas?.saldo ?? 0),
        saldoBank: Number(lastBank?.saldo ?? 0),
        persentase,
        jumlahTransaksi,
        spjSelesaiTrx,
        spjBelumTrx,
        menungguPersetujuan: Number(trxStats.menunggu_persetujuan || 0),
        spjUnitSelesai: spjCheck.lengkap,
        progresSpjPersen,
        totalPajak: Number(pajakStats.total_pajak || 0),
        pajakDisetor: Number(pajakStats.pajak_disetor || 0),
      };
    });

    const filteredRows = filterJenjangId
      ? lembagaMetrics.filter((r) => r.jenjang_id === filterJenjangId)
      : lembagaMetrics;

    const totalAnggaran = filteredRows.reduce((s, r) => s + r.anggaran, 0);
    const totalDanaDiterima = filteredRows.reduce((s, r) => s + r.danaDiterima, 0);
    const totalRealisasi = filteredRows.reduce((s, r) => s + r.realisasi, 0);
    const totalSisaAnggaran = totalAnggaran - totalRealisasi;
    const totalSisaKasBank = totalDanaDiterima - totalRealisasi;
    const persentasePenyerapan = totalAnggaran > 0 ? Number(((totalRealisasi / totalAnggaran) * 100).toFixed(2)) : 0;
    const jumlahTransaksi = filteredRows.reduce((s, r) => s + r.jumlahTransaksi, 0);
    const spjSelesaiCount = filteredRows.reduce((s, r) => s + r.spjSelesaiTrx, 0);
    const spjBelumSelesaiCount = filteredRows.reduce((s, r) => s + r.spjBelumTrx, 0);
    const spjLembagaSelesaiCount = filteredRows.filter((r) => r.spjUnitSelesai).length;
    const spjLembagaBelumCount = filteredRows.length - spjLembagaSelesaiCount;

    const orangIndukCount = (db.prepare('SELECT COUNT(*) as c FROM orang_induk WHERE status_aktif = 1').get() as { c: number }).c;
    const peranUnitCount = (db.prepare("SELECT COUNT(*) as c FROM orang_peran_unit WHERE status_keanggotaan = 'AKTIF'").get() as { c: number }).c;
    const orangMultiUnitCount = (
      db.prepare("SELECT COUNT(*) as c FROM (SELECT orang_id FROM orang_peran_unit WHERE status_keanggotaan = 'AKTIF' GROUP BY orang_id HAVING COUNT(DISTINCT jenjang_id) > 1)").get() as { c: number }
    ).c;

    return {
      tahun,
      filters: {
        jenjangId: filterJenjangId,
        jenisLaporan,
        periode,
        nilai,
      },
      kpi: {
        totalAnggaran,
        totalDanaDiterima,
        totalRealisasi,
        totalSisaAnggaran,
        totalSisaKasBank,
        persentasePenyerapan,
        jumlahTransaksi,
        spjSelesaiCount,
        spjBelumSelesaiCount,
        spjLembagaSelesaiCount,
        spjLembagaBelumCount,
        orangIndukCount,
        peranUnitCount,
        orangMultiUnitCount,
      },
      lembagaList: lembagaMetrics,
      filteredLembaga: filteredRows,
      totals: {
        lembaga: 'TOTAL',
        anggaran: totalAnggaran,
        danaDiterima: totalDanaDiterima,
        realisasi: totalRealisasi,
        sisaDana: totalSisaAnggaran,
        sisaKasBank: totalSisaKasBank,
        persentase: persentasePenyerapan,
        jumlahTransaksi,
        spjSelesaiTrx: spjSelesaiCount,
        spjBelumTrx: spjBelumSelesaiCount,
        totalPajak: filteredRows.reduce((s, r) => s + r.totalPajak, 0),
        pajakDisetor: filteredRows.reduce((s, r) => s + r.pajakDisetor, 0),
      },
    };
  }

  app.get('/api/yayasan/dashboard', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const tahun = getTahunFromReq(req);
    const rawJenjang = req.query.jenjangId ? Number(req.query.jenjangId) : null;
    const filterJenjangId = rawJenjang && Number.isInteger(rawJenjang) && rawJenjang > 0 ? rawJenjang : null;
    const jenisLaporan = String(req.query.jenisLaporan || 'RINGKASAN').toUpperCase();
    const periode = String(req.query.periode || 'TAHUNAN').toUpperCase();
    const nilai = String(req.query.nilai || '');
    res.json(buildYayasanDashboardPayload(tahun, filterJenjangId, jenisLaporan, periode, nilai));
  });

  app.get('/api/yayasan/export-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    try {
      const tahun = getTahunFromReq(req);
      const rawJenjang = req.query.jenjangId ? Number(req.query.jenjangId) : null;
      const filterJenjangId = rawJenjang && Number.isInteger(rawJenjang) && rawJenjang > 0 ? rawJenjang : null;
      const jenisLaporan = String(req.query.jenisLaporan || 'RINGKASAN').toUpperCase();
      const periode = String(req.query.periode || 'TAHUNAN').toUpperCase();
      const nilai = String(req.query.nilai || '');
      const data = buildYayasanDashboardPayload(tahun, filterJenjangId, jenisLaporan, periode, nilai);

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Rekap Yayasan');
      ws.mergeCells('A1:H1');
      ws.getCell('A1').value = `SIM YAYASAN BHAKTI — REKAPITULASI KEUANGAN & SPJ (${data.lembagaList.length} UNIT LEMBAGA) - TA ${tahun}`;
      ws.getCell('A1').font = { bold: true, size: 13 };
      ws.getCell('A2').value = `Periode: ${periode}${nilai ? ` (${nilai})` : ''} · Jenis Laporan: ${jenisLaporan}`;
      ws.addRow([]);
      const header = ws.addRow(['No', 'Lembaga', 'Nama Lengkap', 'Anggaran (Rp)', 'Dana Diterima (Rp)', 'Realisasi (Rp)', 'Sisa Dana (Rp)', 'Serapan (%)', 'Trx', 'SPJ Selesai']);
      header.font = { bold: true };
      data.filteredLembaga.forEach((r, idx) => {
        ws.addRow([idx + 1, r.lembaga, r.nama_lengkap, r.anggaran, r.danaDiterima, r.realisasi, r.sisaDana, r.persentase, r.jumlahTransaksi, r.spjSelesaiTrx]);
      });
      const totRow = ws.addRow(['', 'TOTAL', 'Seluruh Lembaga Terpilih', data.totals.anggaran, data.totals.danaDiterima, data.totals.realisasi, data.totals.sisaDana, data.totals.persentase, data.totals.jumlahTransaksi, data.totals.spjSelesaiTrx]);
      totRow.font = { bold: true };
      ws.columns.forEach((col, i) => {
        col.width = i === 2 ? 36 : i >= 3 && i <= 6 ? 18 : 14;
      });
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      logAudit(getDb(), actor.id, 'EXPORT_YAYASAN_EXCEL', 'jenjang', filterJenjangId, `Export Rekap Yayasan TA ${tahun}`);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="REKAP_SIM_YAYASAN_BHAKTI_${tahun}.xlsx"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/yayasan/export-pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    try {
      const tahun = getTahunFromReq(req);
      const rawJenjang = req.query.jenjangId ? Number(req.query.jenjangId) : null;
      const filterJenjangId = rawJenjang && Number.isInteger(rawJenjang) && rawJenjang > 0 ? rawJenjang : null;
      const jenisLaporan = String(req.query.jenisLaporan || 'RINGKASAN').toUpperCase();
      const periode = String(req.query.periode || 'TAHUNAN').toUpperCase();
      const nilai = String(req.query.nilai || '');
      const data = buildYayasanDashboardPayload(tahun, filterJenjangId, jenisLaporan, periode, nilai);

      const buf = await new Promise<Buffer>((resolve, reject) => {
        const doc = new PDFDocument({ size: F4_LANDSCAPE, margin: 36 });
        const chunks: Buffer[] = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const unitNames = data.lembagaList.map((l) => l.lembaga).join(', ');
        doc.font('Helvetica-Bold').fontSize(14).text(`SIM YAYASAN BHAKTI — REKAPITULASI ANGGARAN & REALISASI TA ${tahun}`, { align: 'center' });
        doc.font('Helvetica').fontSize(9.5).text(`${data.lembagaList.length} Unit: ${unitNames} · Periode: ${periode}${nilai ? ` (${nilai})` : ''}`, { align: 'center' });
        doc.moveDown(1);

        const cols = [28, 100, 120, 115, 115, 115, 70, 95];
        const headers = ['No', 'Lembaga', 'Anggaran', 'Dana Diterima', 'Realisasi', 'Sisa Dana', 'Serapan', 'SPJ Selesai'];
        let y = doc.y;
        const drawRow = (vals: string[], bold = false, bg?: string) => {
          if (bg) {
            doc.save().rect(36, y, cols.reduce((a, b) => a + b, 0), 22).fill(bg).restore();
          }
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#0f172a');
          let x = 36;
          vals.forEach((v, idx) => {
            doc.rect(x, y, cols[idx], 22).stroke('#cbd5e1');
            doc.text(v, x + 6, y + 6, { width: cols[idx] - 12, align: idx >= 2 && idx <= 6 ? 'right' : 'left' });
            x += cols[idx];
          });
          y += 22;
        };

        drawRow(headers, true, '#ecfdf5');
        data.filteredLembaga.forEach((r, idx) => {
          drawRow([
            String(idx + 1),
            r.lembaga,
            `Rp ${r.anggaran.toLocaleString('id-ID')}`,
            `Rp ${r.danaDiterima.toLocaleString('id-ID')}`,
            `Rp ${r.realisasi.toLocaleString('id-ID')}`,
            `Rp ${r.sisaDana.toLocaleString('id-ID')}`,
            `${r.persentase}%`,
            `${r.spjSelesaiTrx}/${r.jumlahTransaksi} Trx`,
          ]);
        });
        drawRow(
          [
            '',
            'TOTAL',
            `Rp ${data.totals.anggaran.toLocaleString('id-ID')}`,
            `Rp ${data.totals.danaDiterima.toLocaleString('id-ID')}`,
            `Rp ${data.totals.realisasi.toLocaleString('id-ID')}`,
            `Rp ${data.totals.sisaDana.toLocaleString('id-ID')}`,
            `${data.totals.persentase}%`,
            `${data.totals.spjSelesaiTrx}/${data.totals.jumlahTransaksi} Trx`,
          ],
          true,
          '#f1f5f9'
        );
        doc.end();
      });

      logAudit(getDb(), actor.id, 'EXPORT_YAYASAN_PDF', 'jenjang', filterJenjangId, `Export PDF Rekap Yayasan TA ${tahun}`);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="REKAP_YAYASAN_${tahun}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== DATA INDUK ORANG TERPUSAT YAYASAN (SIM YAYASAN BHAKTI) ====================
  app.get('/api/yayasan/orang', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const isSuperAdmin = actor.role === 'SUPER_ADMIN_YAYASAN';
    const rawJenjangId = req.query.jenjangId ? Number(req.query.jenjangId) : null;
    if (rawJenjangId && !isSuperAdmin && !actor.allowed_jenjang_ids.includes(rawJenjangId)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengakses data orang untuk unit lembaga ini.' });
    }
    const q = String(req.query.q || '').trim().toLowerCase();
    const peranFilter = String(req.query.peranKategori || '').trim().toUpperCase();

    const allOrang = db
      .prepare('SELECT * FROM orang_induk ORDER BY status_aktif DESC, nama_lengkap ASC')
      .all() as any[];
    const allPeran = db
      .prepare(
        `SELECT opu.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama
         FROM orang_peran_unit opu
         JOIN jenjang j ON j.id = opu.jenjang_id
         ORDER BY opu.jenjang_id ASC, opu.id ASC`
      )
      .all() as any[];

    const peranByOrang = new Map<number, any[]>();
    for (const p of allPeran) {
      const list = peranByOrang.get(p.orang_id) || [];
      list.push(p);
      peranByOrang.set(p.orang_id, list);
    }

    const enriched = allOrang
      .map((o) => ({
        ...o,
        peran_units: peranByOrang.get(o.id) || [],
      }))
      .filter((o) => {
        if (!isSuperAdmin) {
          const inAllowedUnit = o.peran_units.some((p: any) => actor.allowed_jenjang_ids.includes(Number(p.jenjang_id)));
          if (!inAllowedUnit) return false;
        }
        if (rawJenjangId && !o.peran_units.some((p: any) => Number(p.jenjang_id) === rawJenjangId)) {
          return false;
        }
        if (peranFilter && peranFilter !== 'SEMUA' && !o.peran_units.some((p: any) => p.peran_kategori === peranFilter)) {
          return false;
        }
        if (q) {
          const hay = [
            o.kode_yayasan,
            o.nama_lengkap,
            o.nik,
            o.nisn,
            o.nuptk,
            o.no_hp,
            o.alamat,
            ...o.peran_units.map((p: any) => `${p.jenjang_nama} ${p.jabatan_atau_kelas} ${p.nomor_induk_unit}`),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    const activeMultiUnitCount = enriched.filter(
      (o) => new Set(o.peran_units.filter((p: any) => p.status_keanggotaan === 'AKTIF').map((p: any) => p.jenjang_id)).size > 1
    ).length;
    const santriSiswaUnik = enriched.filter((o) =>
      o.peran_units.some((p: any) => p.status_keanggotaan === 'AKTIF' && (p.peran_kategori === 'SANTRI' || p.peran_kategori === 'SISWA'))
    ).length;
    const ustadzGuruPegawaiUnik = enriched.filter((o) =>
      o.peran_units.some((p: any) => p.status_keanggotaan === 'AKTIF' && ['USTADZ_GURU', 'PEGAWAI', 'PENGURUS'].includes(p.peran_kategori))
    ).length;
    res.json({
      rows: enriched,
      summary: {
        totalOrang: enriched.length,
        multiUnit: activeMultiUnitCount,
        santriSiswa: santriSiswaUnik,
        ustadzGuruPegawai: ustadzGuruPegawaiUnik,
      },
    });
  });

  app.post('/api/yayasan/orang', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const nama = String(b.nama_lengkap || '').trim();
    if (!nama) return res.status(400).json({ error: 'Nama lengkap wajib diisi.' });

    const nik = String(b.nik || '').replace(/\s+/g, '').trim();
    const nisn = String(b.nisn || '').replace(/\s+/g, '').trim();
    if (nik.length >= 10) {
      const dupNik = db.prepare('SELECT id, kode_yayasan, nama_lengkap FROM orang_induk WHERE nik = ?').get(nik) as any;
      if (dupNik) {
        return res.status(409).json({
          error: `NIK ${nik} sudah terdaftar atas nama ${dupNik.nama_lengkap} (${dupNik.kode_yayasan}). Gunakan tambah penempatan unit pada profil tersebut.`,
        });
      }
    }
    if (nisn.length >= 8) {
      const dupNisn = db.prepare('SELECT id, kode_yayasan, nama_lengkap FROM orang_induk WHERE nisn = ?').get(nisn) as any;
      if (dupNisn) {
        return res.status(409).json({
          error: `NISN ${nisn} sudah terdaftar atas nama ${dupNisn.nama_lengkap} (${dupNisn.kode_yayasan}).`,
        });
      }
    }

    const initJenjangId = b.jenjang_id ? Number(b.jenjang_id) : null;
    if (initJenjangId && !assertRecordJenjang(actor, initJenjangId, res)) return;

    const jk = b.jenis_kelamin === 'P' ? 'P' : 'L';
    const nextSeq = ((db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM orang_induk').get() as { m: number }).m || 0) + 1;
    const kodeYayasan = `YYS-${String(nextSeq).padStart(5, '0')}`;

    const info = db
      .prepare(
        `INSERT INTO orang_induk (
          kode_yayasan, nik, nisn, nuptk, nama_lengkap, jenis_kelamin,
          tempat_lahir, tanggal_lahir, no_hp, email, alamat, status_aktif, catatan
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        kodeYayasan,
        nik,
        nisn,
        String(b.nuptk || '').trim(),
        nama,
        jk,
        String(b.tempat_lahir || '').trim(),
        String(b.tanggal_lahir || '').trim(),
        String(b.no_hp || '').trim(),
        String(b.email || '').trim(),
        String(b.alamat || '').trim(),
        b.status_aktif === 0 ? 0 : 1,
        String(b.catatan || '').trim()
      );
    const orangId = Number(info.lastInsertRowid);

    if (initJenjangId && b.peran_kategori) {
      const peranKategori = ['SANTRI', 'SISWA', 'USTADZ_GURU', 'PEGAWAI', 'PENGURUS'].includes(b.peran_kategori)
        ? b.peran_kategori
        : 'SANTRI';
      db.prepare(
        `INSERT INTO orang_peran_unit (
          orang_id, jenjang_id, peran_kategori, jabatan_atau_kelas, nomor_induk_unit, tahun_mulai, status_keanggotaan
        ) VALUES (?, ?, ?, ?, ?, ?, 'AKTIF')`
      ).run(
        orangId,
        initJenjangId,
        peranKategori,
        String(b.jabatan_atau_kelas || '').trim(),
        String(b.nomor_induk_unit || '').trim(),
        Number(b.tahun_mulai || getTahunFromReq(req))
      );
    }

    logAudit(db, actor.id, 'TAMBAH_ORANG_INDUK', 'orang_induk', orangId, `Menambah data induk orang ${kodeYayasan} (${nama})`, initJenjangId);
    res.json({ id: orangId, kode_yayasan: kodeYayasan });
  });

  app.put('/api/yayasan/orang/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM orang_induk WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data induk orang tidak ditemukan.' });

    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      const placements = db.prepare('SELECT jenjang_id FROM orang_peran_unit WHERE orang_id = ?').all(id) as Array<{ jenjang_id: number }>;
      const allOwned = placements.length > 0 && placements.every((p) => actor.allowed_jenjang_ids.includes(p.jenjang_id));
      if (!allOwned) {
        return res.status(403).json({ error: 'Profil lintas unit hanya dapat diubah oleh Super Admin Yayasan.' });
      }
    }

    const b = req.body || {};
    const nama = String(b.nama_lengkap ?? prev.nama_lengkap).trim();
    if (!nama) return res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    const nik = String(b.nik ?? prev.nik ?? '').replace(/\s+/g, '').trim();
    const nisn = String(b.nisn ?? prev.nisn ?? '').replace(/\s+/g, '').trim();
    if (nik.length >= 10) {
      const dupNik = db.prepare('SELECT id, kode_yayasan FROM orang_induk WHERE nik = ? AND id != ?').get(nik, id) as any;
      if (dupNik) return res.status(409).json({ error: `NIK ${nik} sudah dipakai oleh ${dupNik.kode_yayasan}.` });
    }
    if (nisn.length >= 8) {
      const dupNisn = db.prepare('SELECT id, kode_yayasan FROM orang_induk WHERE nisn = ? AND id != ?').get(nisn, id) as any;
      if (dupNisn) return res.status(409).json({ error: `NISN ${nisn} sudah dipakai oleh ${dupNisn.kode_yayasan}.` });
    }

    db.prepare(
      `UPDATE orang_induk SET
        nik = ?, nisn = ?, nuptk = ?, nama_lengkap = ?, jenis_kelamin = ?,
        tempat_lahir = ?, tanggal_lahir = ?, no_hp = ?, email = ?, alamat = ?,
        status_aktif = ?, catatan = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nik,
      nisn,
      String(b.nuptk ?? prev.nuptk ?? '').trim(),
      nama,
      (b.jenis_kelamin ?? prev.jenis_kelamin) === 'P' ? 'P' : 'L',
      String(b.tempat_lahir ?? prev.tempat_lahir ?? '').trim(),
      String(b.tanggal_lahir ?? prev.tanggal_lahir ?? '').trim(),
      String(b.no_hp ?? prev.no_hp ?? '').trim(),
      String(b.email ?? prev.email ?? '').trim(),
      String(b.alamat ?? prev.alamat ?? '').trim(),
      b.status_aktif !== undefined ? (b.status_aktif ? 1 : 0) : prev.status_aktif,
      String(b.catatan ?? prev.catatan ?? '').trim(),
      id
    );
    logAudit(db, actor.id, 'UBAH_ORANG_INDUK', 'orang_induk', id, `Memperbarui ${prev.kode_yayasan} (${nama})`, actor.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/yayasan/orang/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT kode_yayasan, nama_lengkap FROM orang_induk WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data induk orang tidak ditemukan.' });
    db.transaction(() => {
      db.prepare('UPDATE ustadz SET orang_id = NULL WHERE orang_id = ?').run(id);
      db.prepare('UPDATE siswa SET orang_id = NULL WHERE orang_id = ?').run(id);
      db.prepare('DELETE FROM orang_induk WHERE id = ?').run(id);
    })();
    logAudit(db, actor.id, 'HAPUS_ORANG_INDUK', 'orang_induk', id, `Menghapus data induk ${prev.kode_yayasan} (${prev.nama_lengkap})`);
    res.json({ ok: true });
  });

  app.post('/api/yayasan/orang/:id/peran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const orangId = Number(req.params.id);
    const person = db.prepare('SELECT id, kode_yayasan, nama_lengkap FROM orang_induk WHERE id = ?').get(orangId) as any;
    if (!person) return res.status(404).json({ error: 'Data induk orang tidak ditemukan.' });

    const b = req.body || {};
    const jenjangId = Number(b.jenjang_id);
    if (!jenjangId) return res.status(400).json({ error: 'Unit lembaga wajib dipilih.' });
    if (!assertRecordJenjang(actor, jenjangId, res)) return;

    const peranKategori = ['SANTRI', 'SISWA', 'USTADZ_GURU', 'PEGAWAI', 'PENGURUS'].includes(b.peran_kategori)
      ? b.peran_kategori
      : null;
    if (!peranKategori) return res.status(400).json({ error: 'Kategori peran tidak valid.' });
    const statusKeanggotaan = ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(b.status_keanggotaan)
      ? b.status_keanggotaan
      : 'AKTIF';

    db.prepare(
      `INSERT INTO orang_peran_unit (
        orang_id, jenjang_id, peran_kategori, jabatan_atau_kelas, nomor_induk_unit, tahun_mulai, status_keanggotaan
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(orang_id, jenjang_id, peran_kategori) DO UPDATE SET
        jabatan_atau_kelas = excluded.jabatan_atau_kelas,
        nomor_induk_unit = excluded.nomor_induk_unit,
        tahun_mulai = excluded.tahun_mulai,
        status_keanggotaan = excluded.status_keanggotaan,
        updated_at = datetime('now', 'localtime')`
    ).run(
      orangId,
      jenjangId,
      peranKategori,
      String(b.jabatan_atau_kelas || '').trim(),
      String(b.nomor_induk_unit || '').trim(),
      Number(b.tahun_mulai || getTahunFromReq(req)),
      statusKeanggotaan
    );
    logAudit(db, actor.id, 'TAMBAH_PERAN_UNIT', 'orang_peran_unit', orangId, `Penempatan ${person.kode_yayasan} pada jenjang ${jenjangId} (${peranKategori})`, jenjangId);
    res.json({ ok: true });
  });

  app.delete('/api/yayasan/orang-peran/:peranId', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const peranId = Number(req.params.peranId);
    const existing = db.prepare('SELECT id, jenjang_id, orang_id FROM orang_peran_unit WHERE id = ?').get(peranId) as any;
    if (!existing) return res.status(404).json({ error: 'Penempatan unit tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    db.prepare('DELETE FROM orang_peran_unit WHERE id = ?').run(peranId);
    logAudit(db, actor.id, 'HAPUS_PERAN_UNIT', 'orang_peran_unit', peranId, `Menghapus penempatan unit ID ${peranId}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/yayasan/orang/sync', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const stats = syncCentralPeopleRegistry(db);
    logAudit(db, actor.id, 'SYNC_ORANG_INDUK', 'orang_induk', null, `Sinkronisasi data induk terpusat: ${stats.totalOrang} orang, ${stats.totalPeran} penempatan unit`);
    res.json(stats);
  });

  // ==================== DASHBOARD ====================
  app.get('/api/dashboard/gabungan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenjangRows = db.prepare('SELECT * FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as Array<{
      id: number;
      kode: string;
      nama: string;
      nama_singkat: string;
      keterangan: string;
    }>;

    const jenjangs = jenjangRows.map((j) => {
      const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(j.id) as any;
      const onlyTahap2 = isTahap1Closed(db, j.id, tahun);
      const stage2 = getTahapInfo('TAHAP_2', tahun);
      const trxRangeSql = onlyTahap2 ? ' AND tanggal >= ? AND tanggal <= ?' : '';
      const trxRangeParams = onlyTahap2 ? [stage2.startIso, stage2.endIso] : [];

      const paguRow = db.prepare('SELECT COALESCE(SUM(pagu), 0) as total FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').get(tahun, j.id) as { total: number };
      const pencairanRows = db
        .prepare("SELECT status, tahap, tanggal_pencairan, jumlah FROM pencairan_dana WHERE tahun = ? AND status = 'DITERIMA' AND jenjang_id = ?")
        .all(tahun, j.id) as any[];
      const pencairanTotal = (onlyTahap2 ? pencairanRows.filter((p) => isTahap2PencairanRow(p, tahun)) : pencairanRows).reduce(
        (s, p) => s + Number(p.jumlah || 0),
        0
      );
      const penerimaanLainRow = db
        .prepare(`SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi WHERE jenis_transaksi = 'PENERIMAAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`)
        .get(j.id, tahun, ...trxRangeParams) as { total: number };
      const realisasiRow = db
        .prepare(`SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi WHERE jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`)
        .get(j.id, tahun, ...trxRangeParams) as { total: number };

      const getUnitLedgerSaldo = (jenisBuku: 'KAS' | 'BANK') => {
        if (onlyTahap2) {
          const net = db
            .prepare(
              `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as saldo
               FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? AND tanggal >= ? AND tanggal <= ?`
            )
            .get(jenisBuku, j.id, tahun, stage2.startIso, stage2.endIso) as { saldo: number } | undefined;
          return Number(net?.saldo ?? 0);
        }
        const row = db
          .prepare('SELECT saldo FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? ORDER BY tanggal DESC, id DESC LIMIT 1')
          .get(jenisBuku, j.id, tahun) as { saldo: number } | undefined;
        return Number(row?.saldo ?? 0);
      };

      const jumlahTransaksi = (
        db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`).get(j.id, tahun, ...trxRangeParams) as { c: number }
      ).c;
      const jumlahUstadz = (db.prepare('SELECT COUNT(*) as c FROM ustadz WHERE aktif = 1 AND jenjang_id = ? AND tahun = ?').get(j.id, tahun) as { c: number }).c;
      const jumlahSantri = (db.prepare('SELECT COALESCE(SUM(jumlah_putra + jumlah_putri), 0) as c FROM santri_kelas WHERE aktif = 1 AND jenjang_id = ? AND tahun = ?').get(j.id, tahun) as { c: number }).c;
      const spjCompleteness = checkSpjCompleteness(db, j.id, tahun, onlyTahap2 ? 'TAHAP_2' : 'TAHUNAN');

      const totalPagu = paguRow.total;
      const totalDanaDiterima = pencairanTotal + penerimaanLainRow.total;
      const totalRealisasi = realisasiRow.total;
      const sisaSaldo = totalDanaDiterima - totalRealisasi;
      const persentasePenyerapan = totalPagu > 0 ? Number(((totalRealisasi / totalPagu) * 100).toFixed(2)) : 0;

      return {
        jenjang: j,
        nama_madrasah: profil?.nama_madrasah || j.nama,
        onlyTahap2,
        totalPagu,
        totalDanaDiterima,
        totalRealisasi,
        sisaSaldo,
        saldoKas: getUnitLedgerSaldo('KAS'),
        saldoBank: getUnitLedgerSaldo('BANK'),
        persentasePenyerapan,
        jumlahTransaksi,
        jumlahUstadz,
        jumlahSantri,
        spjLengkap: spjCompleteness.lengkap,
      };
    });

    const unikUstadz = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT opu.orang_id) as c
           FROM orang_peran_unit opu
           JOIN orang_induk oi ON oi.id = opu.orang_id
           WHERE oi.status_aktif = 1
             AND opu.status_keanggotaan = 'AKTIF'
             AND opu.peran_kategori IN ('USTADZ_GURU', 'PEGAWAI')`
        )
        .get() as { c: number }
    ).c;
    const unikSantri = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT opu.orang_id) as c
           FROM orang_peran_unit opu
           JOIN orang_induk oi ON oi.id = opu.orang_id
           WHERE oi.status_aktif = 1
             AND opu.status_keanggotaan = 'AKTIF'
             AND opu.peran_kategori IN ('SANTRI', 'SISWA')`
        )
        .get() as { c: number }
    ).c;

    const sumPenempatanUstadz = jenjangs.reduce((s, r) => s + r.jumlahUstadz, 0);
    const sumPenempatanSantri = jenjangs.reduce((s, r) => s + r.jumlahSantri, 0);

    const totalGabungan = {
      totalPagu: jenjangs.reduce((s, r) => s + r.totalPagu, 0),
      totalDanaDiterima: jenjangs.reduce((s, r) => s + r.totalDanaDiterima, 0),
      totalRealisasi: jenjangs.reduce((s, r) => s + r.totalRealisasi, 0),
      sisaSaldo: jenjangs.reduce((s, r) => s + r.sisaSaldo, 0),
      saldoKas: jenjangs.reduce((s, r) => s + r.saldoKas, 0),
      saldoBank: jenjangs.reduce((s, r) => s + r.saldoBank, 0),
      jumlahTransaksi: jenjangs.reduce((s, r) => s + r.jumlahTransaksi, 0),
      jumlahUstadz: unikUstadz > 0 ? unikUstadz : sumPenempatanUstadz,
      jumlahSantri: unikSantri > 0 ? Math.max(unikSantri, sumPenempatanSantri > 0 && unikSantri === 0 ? sumPenempatanSantri : unikSantri) : sumPenempatanSantri,
      jumlahPenempatanUstadz: sumPenempatanUstadz,
      jumlahPenempatanSantri: sumPenempatanSantri,
    };

    res.json({ tahun, jenjangs, totalGabungan });
  });

  app.get('/api/dashboard', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenjang = db.prepare('SELECT * FROM jenjang WHERE id = ?').get(jenjangId);
    const onlyTahap2 = isTahap1Closed(db, jenjangId, tahun);
    const stage2 = getTahapInfo('TAHAP_2', tahun);
    const trxRangeSql = onlyTahap2 ? ' AND tanggal >= ? AND tanggal <= ?' : '';
    const trxRangeSqlT = onlyTahap2 ? ' AND t.tanggal >= ? AND t.tanggal <= ?' : '';
    const trxRangeParams = onlyTahap2 ? [stage2.startIso, stage2.endIso] : [];

    const paguRow = db.prepare('SELECT COALESCE(SUM(pagu), 0) as total FROM pagu_anggaran WHERE tahun = ? AND jenjang_id = ?').get(tahun, jenjangId) as { total: number };
    const pencairanRows = db
      .prepare("SELECT status, tahap, tanggal_pencairan, jumlah FROM pencairan_dana WHERE tahun = ? AND status = 'DITERIMA' AND jenjang_id = ?")
      .all(tahun, jenjangId) as any[];
    const totalPencairanDana = (onlyTahap2 ? pencairanRows.filter((p) => isTahap2PencairanRow(p, tahun)) : pencairanRows).reduce(
      (s, p) => s + Number(p.jumlah || 0),
      0
    );
    const penerimaanLainRow = db
      .prepare(`SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi WHERE jenis_transaksi = 'PENERIMAAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`)
      .get(jenjangId, tahun, ...trxRangeParams) as { total: number };
    const realisasiRow = db
      .prepare(`SELECT COALESCE(SUM(total_dibayar), 0) as total FROM transaksi WHERE jenis_transaksi = 'PENGELUARAN' AND status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`)
      .get(jenjangId, tahun, ...trxRangeParams) as { total: number };

    const totalPagu = paguRow.total;
    const totalDanaDiterima = totalPencairanDana + penerimaanLainRow.total;
    const totalRealisasi = realisasiRow.total;
    const sisaSaldo = totalDanaDiterima - totalRealisasi;
    const persentasePenyerapan = totalPagu > 0 ? Number(((totalRealisasi / totalPagu) * 100).toFixed(2)) : 0;

    const jumlahTransaksi = (
      db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`).get(jenjangId, tahun, ...trxRangeParams) as { c: number }
    ).c;
    const jumlahKwitansi = (
      db.prepare(`SELECT COUNT(*) as c FROM kwitansi k JOIN transaksi t ON t.id = k.transaksi_id WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?${trxRangeSqlT}`).get(jenjangId, tahun, ...trxRangeParams) as { c: number }
    ).c;
    const jumlahNota = (
      db.prepare(`SELECT COUNT(*) as c FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?${trxRangeSqlT}`).get(jenjangId, tahun, ...trxRangeParams) as { c: number }
    ).c;
    const belumLengkap = (
      db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE status != 'DIBATALKAN' AND status_bukti = 'BELUM_LENGKAP' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`).get(jenjangId, tahun, ...trxRangeParams) as { c: number }
    ).c;
    const belumDisetujui = (
      db.prepare(`SELECT COUNT(*) as c FROM transaksi WHERE status != 'DIBATALKAN' AND status_persetujuan = 'MENUNGGU' AND jenjang_id = ? AND tahun = ?${trxRangeSql}`).get(jenjangId, tahun, ...trxRangeParams) as { c: number }
    ).c;

    const monthlyRaw = db
      .prepare(
        `SELECT substr(tanggal, 6, 2) as bulan,
                COALESCE(SUM(CASE WHEN jenis_transaksi = 'PENERIMAAN' THEN total_dibayar ELSE 0 END), 0) as penerimaan,
                COALESCE(SUM(CASE WHEN jenis_transaksi = 'PENGELUARAN' THEN total_dibayar ELSE 0 END), 0) as pengeluaran
         FROM transaksi
         WHERE status != 'DIBATALKAN' AND jenjang_id = ? AND tahun = ?${trxRangeSql}
         GROUP BY substr(tanggal, 6, 2)`
      )
      .all(jenjangId, tahun, ...trxRangeParams) as Array<{ bulan: string; penerimaan: number; pengeluaran: number }>;

    const monthlyMap = new Map(monthlyRaw.map((m) => [m.bulan, m]));
    const bulanNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const realisasiPerBulan = bulanNames.map((nama, idx) => {
      const key = String(idx + 1).padStart(2, '0');
      const m = monthlyMap.get(key);
      return {
        bulan: nama,
        penerimaan: m ? m.penerimaan : 0,
        pengeluaran: m ? m.pengeluaran : 0,
      };
    });

    const realisasiPerKategori = db
      .prepare(
        `SELECT k.kode_kategori, k.nama_kategori,
                COALESCE((SELECT SUM(a.jumlah_anggaran) FROM alokasi_anggaran a WHERE a.kategori_id = k.id AND a.jenjang_id = ? AND a.tahun = ?), 0) as anggaran,
                COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.kategori_id = k.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?${trxRangeSqlT}), 0) as realisasi
         FROM kategori_belanja k
         WHERE k.aktif = 1
         ORDER BY k.kode_kategori ASC`
      )
      .all(jenjangId, tahun, jenjangId, tahun, ...trxRangeParams);

    const profil = db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId);
    const lastBackup =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? db.prepare('SELECT * FROM backup_log ORDER BY id DESC LIMIT 1').get()
        : db.prepare('SELECT * FROM backup_log WHERE jenjang_id = ? OR jenjang_id IS NULL ORDER BY id DESC LIMIT 1').get(jenjangId);

    res.json({
      tahun,
      jenjang,
      onlyTahap2,
      activeStage: onlyTahap2 ? 'TAHAP_2' : 'TAHAP_1',
      totalPagu,
      totalDanaDiterima,
      totalRealisasi,
      sisaSaldo,
      persentasePenyerapan,
      jumlahTransaksi,
      jumlahKwitansi,
      jumlahNota,
      belumLengkap,
      belumDisetujui,
      realisasiPerBulan,
      realisasiPerKategori,
      profil,
      lastBackup,
    });
  });

  // ==================== PROFIL MADRASAH ====================
  app.get('/api/profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const row = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any) || {};
    const yp = db.prepare('SELECT alamat_lengkap, desa_kelurahan, kecamatan, kabupaten_kota, provinsi, kode_pos FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any;
    const syncedAlamat =
      (yp?.alamat_lengkap || '').trim() ||
      [yp?.desa_kelurahan, yp?.kecamatan, yp?.kabupaten_kota, yp?.provinsi, yp?.kode_pos].filter(Boolean).join(', ');
    if (row && typeof row === 'object') {
      if (syncedAlamat) {
        row.alamat = syncedAlamat;
        row.alamat_yayasan = syncedAlamat;
      }
      if ((yp?.desa_kelurahan || '').trim()) row.desa = String(yp.desa_kelurahan).trim();
      if ((yp?.kecamatan || '').trim()) row.kecamatan = String(yp.kecamatan).trim();
      if ((yp?.kabupaten_kota || '').trim()) row.kabupaten = String(yp.kabupaten_kota).trim();
      if ((yp?.provinsi || '').trim()) row.provinsi = String(yp.provinsi).trim();
    }
    res.json(row);
  });

  app.put('/api/profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const p = req.body || {};
    const yp = db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any;

    // Keep Yayasan fields correlated from central yayasan_profil so units never diverge or require re-inputting
    const correlatedNamaYayasan = yp?.nama_lengkap || p.nama_yayasan || 'YAYASAN PENDIDIKAN DAN SOSIAL “BHAKTI SURUHAN LOR”';
    const correlatedAkta = yp?.no_akta_pendirian
      ? yp.tanggal_akta_pendirian && !String(yp.no_akta_pendirian).includes(yp.tanggal_akta_pendirian)
        ? `${yp.no_akta_pendirian} (${yp.tanggal_akta_pendirian})`
        : yp.no_akta_pendirian
      : p.akta_notaris || 'No. 4/2016';
    const correlatedSk = yp?.no_sk_kemenkumham || p.sk_kemenkumham || 'AHU-0023927.AH.01.04.Tahun 2015';
    const ypAlamatFull =
      (yp?.alamat_lengkap || '').trim() ||
      [yp?.desa_kelurahan, yp?.kecamatan, yp?.kabupaten_kota, yp?.provinsi, yp?.kode_pos].filter(Boolean).join(', ');
    const correlatedAlamatYayasan = ypAlamatFull || p.alamat_yayasan || 'Desa Suruhan Lor, Kec. Bandung, Kab. Tulungagung 66274';
    const correlatedAlamatUnit = ypAlamatFull || p.alamat || '';
    const correlatedDesaUnit = (yp?.desa_kelurahan || '').trim() || p.desa || '';
    const correlatedKecamatanUnit = (yp?.kecamatan || '').trim() || p.kecamatan || '';
    const correlatedKabupatenUnit = (yp?.kabupaten_kota || '').trim() || p.kabupaten || '';
    const correlatedProvinsiUnit = (yp?.provinsi || '').trim() || p.provinsi || '';
    const correlatedTeleponYayasan = yp?.no_telepon_wa || p.telepon_yayasan || '081334337330';
    const correlatedKetuaYayasan = yp?.nama_ketua_yayasan || p.nama_ketua_yayasan || 'HAMIM HIDAYATULLOH, S.Pn.';
    const correlatedTempatSk = yp?.tempat_penetapan_sk || p.tempat_penetapan_sk || 'Bandung – Tulungagung';
    const correlatedKopYayasan = p.kop_yayasan_path || yp?.kop_yayasan_path || '';

    const existing = db.prepare('SELECT id FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE profil_madrasah SET
          nama_madrasah = ?, nomor_identitas = ?, alamat = ?, desa = ?, kecamatan = ?,
          kabupaten = ?, provinsi = ?, nama_kepala = ?, nama_bendahara = ?, nama_sekretaris = ?,
          nama_komite = ?, nama_bank = ?, nomor_rekening = ?, logo_path = ?, stempel_path = ?,
          telepon = ?, tahun_berdiri = ?, nomor_surat_pengantar = ?, nomor_surat_laporan = ?,
          tanggal_laporan = ?, periode_laporan = ?, dinas_tujuan = ?, alamat_dinas = ?,
          nama_yayasan = ?, akta_notaris = ?, sk_kemenkumham = ?, alamat_yayasan = ?,
          telepon_yayasan = ?, nama_ketua_yayasan = ?, tempat_penetapan_sk = ?, nama_operator = ?,
          kop_surat_path = ?, kop_yayasan_path = ?, kurikulum_aktif = ?,
          updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        p.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum',
        p.nomor_identitas || '',
        correlatedAlamatUnit,
        correlatedDesaUnit,
        correlatedKecamatanUnit,
        correlatedKabupatenUnit,
        correlatedProvinsiUnit,
        p.nama_kepala || '',
        p.nama_bendahara || '',
        p.nama_sekretaris || '',
        p.nama_komite || '',
        p.nama_bank || '',
        p.nomor_rekening || '',
        p.logo_path || '',
        p.stempel_path || '',
        p.telepon || '',
        p.tahun_berdiri || '',
        p.nomor_surat_pengantar || '',
        p.nomor_surat_laporan || '',
        p.tanggal_laporan || '',
        p.periode_laporan || 'Tahap I (Januari s.d. Juni 2026)',
        p.dinas_tujuan || 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
        p.alamat_dinas || '',
        correlatedNamaYayasan,
        correlatedAkta,
        correlatedSk,
        correlatedAlamatYayasan,
        correlatedTeleponYayasan,
        correlatedKetuaYayasan,
        correlatedTempatSk,
        p.nama_operator || '',
        p.kop_surat_path ?? '',
        correlatedKopYayasan,
        p.kurikulum_aktif || 'Kurikulum Merdeka',
        existing.id
      );
      logAudit(db, actor.id, 'UBAH_PROFIL', 'profil_madrasah', existing.id, `Memperbarui profil lembaga (Jenjang ${jenjangId})`, jenjangId);
    } else {
      const info = db.prepare(
        `INSERT INTO profil_madrasah (
          jenjang_id, nama_madrasah, nomor_identitas, alamat, desa, kecamatan, kabupaten, provinsi,
          nama_kepala, nama_bendahara, nama_sekretaris, nama_komite, nama_bank, nomor_rekening,
          logo_path, stempel_path, telepon, tahun_berdiri, nomor_surat_pengantar, nomor_surat_laporan,
          tanggal_laporan, periode_laporan, dinas_tujuan, alamat_dinas,
          nama_yayasan, akta_notaris, sk_kemenkumham, alamat_yayasan, telepon_yayasan, nama_ketua_yayasan, tempat_penetapan_sk, nama_operator,
          kop_surat_path, kop_yayasan_path, kurikulum_aktif
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        jenjangId,
        p.nama_madrasah || 'Madrasah Diniyah Miftahul Ulum',
        p.nomor_identitas || '',
        correlatedAlamatUnit,
        correlatedDesaUnit,
        correlatedKecamatanUnit,
        correlatedKabupatenUnit,
        correlatedProvinsiUnit,
        p.nama_kepala || '',
        p.nama_bendahara || '',
        p.nama_sekretaris || '',
        p.nama_komite || '',
        p.nama_bank || '',
        p.nomor_rekening || '',
        p.logo_path || '',
        p.stempel_path || '',
        p.telepon || '',
        p.tahun_berdiri || '',
        p.nomor_surat_pengantar || '',
        p.nomor_surat_laporan || '',
        p.tanggal_laporan || '',
        p.periode_laporan || 'Tahap I (Januari s.d. Juni 2026)',
        p.dinas_tujuan || 'Dinas Pendidikan Cq. Bidang Paud dan Dikmas',
        p.alamat_dinas || '',
        correlatedNamaYayasan,
        correlatedAkta,
        correlatedSk,
        correlatedAlamatYayasan,
        correlatedTeleponYayasan,
        correlatedKetuaYayasan,
        correlatedTempatSk,
        p.nama_operator || '',
        p.kop_surat_path ?? '',
        correlatedKopYayasan,
        p.kurikulum_aktif || 'Kurikulum Merdeka'
      );
      logAudit(db, actor.id, 'TAMBAH_PROFIL', 'profil_madrasah', Number(info.lastInsertRowid), `Menambah profil lembaga (Jenjang ${jenjangId})`, jenjangId);
    }

    if (actor.role === 'SUPER_ADMIN_YAYASAN' && yp && p.kop_yayasan_path && p.kop_yayasan_path !== yp.kop_yayasan_path) {
      db.prepare('UPDATE yayasan_profil SET kop_yayasan_path = ? WHERE id = ?').run(p.kop_yayasan_path, yp.id);
      syncYayasanToUnitProfiles(db);
    }

    res.json(db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId));
  });

  app.post('/api/upload', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const reqFolder = String(req.query.folder || 'bukti_transaksi').trim().toLowerCase();
    const allowedUploadRoles =
      reqFolder === 'ttd' || reqFolder === 'denah' || reqFolder === 'kartu_pelajar' || reqFolder === 'logo_kemenag'
        ? (['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS', 'KEPALA_MADRASAH'] as const)
        : reqFolder === 'ustadz_doc' || reqFolder === 'siswa_doc'
          ? (['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS', 'KEPALA_MADRASAH'] as const)
          : (['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'] as const);
    if (!requireRole(actor, [...allowedUploadRoles], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;

    const ALLOWED_UPLOAD_FOLDERS = new Set([
      'bukti_transaksi',
      'nota',
      'kwitansi',
      'dokumentasi',
      'logo',
      'logo_kemenag',
      'kop_surat',
      'ttd',
      'denah',
      'kartu_pelajar',
      'stempel',
      'ustadz_doc',
      'siswa_doc',
      'pajak',
      'arsip_spj',
      'umum',
    ]);
    const cleanFolder = ALLOWED_UPLOAD_FOLDERS.has(reqFolder) ? reqFolder : '';
    if (!cleanFolder) {
      return res.status(400).json({ error: 'Folder tujuan unggahan tidak diizinkan.' });
    }
    if (cleanFolder === 'ustadz_doc') {
      req.query.folder = `berkas_guru/jenjang_${jenjangId}`;
    } else if (cleanFolder === 'siswa_doc') {
      req.query.folder = `berkas_siswa/jenjang_${jenjangId}`;
    } else if (cleanFolder === 'pajak') {
      req.query.folder = `pajak/jenjang_${jenjangId}`;
    } else if (cleanFolder === 'arsip_spj') {
      req.query.folder = `arsip_spj/jenjang_${jenjangId}`;
    } else if (cleanFolder === 'logo' || cleanFolder === 'logo_kemenag' || cleanFolder === 'stempel') {
      req.query.folder = `logo/jenjang_${jenjangId}/${cleanFolder}`;
    } else {
      req.query.folder = `bukti_transaksi/jenjang_${jenjangId}/${cleanFolder}`;
    }

    upload.single('file')(req, res, (err: any) => {
      if (err) return res.status(400).json({ error: err.message || 'Gagal mengunggah file.' });
      if (!req.file) return res.status(400).json({ error: 'File tidak ditemukan.' });
      const rel = path.relative(STORAGE_DIR, req.file.path).replace(/\\/g, '/');
      logAudit(getDb(), actor.id, 'UPLOAD_FILE', 'storage', null, `Unggah ${req.file.originalname} ke ${cleanFolder}`, jenjangId);
      res.json({ nama_file: req.file.originalname, lokasi_file: rel, url: `/storage/${rel}` });
    });
  });

  // ==================== ANGGARAN & PENCAIRAN ====================
  app.get('/api/anggaran', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const activeTahun = getTahunFromReq(req);
    const pagu = db.prepare('SELECT * FROM pagu_anggaran WHERE jenjang_id = ? AND tahun = ? ORDER BY tahun DESC, id DESC').all(jenjangId, activeTahun);
    const sumber = db.prepare('SELECT * FROM sumber_dana ORDER BY id ASC').all();
    const tahun = db.prepare('SELECT * FROM tahun_anggaran ORDER BY tahun DESC').all();
    res.json({ pagu, sumber, tahun, activeTahun });
  });

  app.post('/api/anggaran/pagu', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const activeTahun = getTahunFromReq(req);
    const { tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan } = req.body || {};
    if (!pagu || Number(pagu) < 0 || !tanggal_penetapan) {
      return res.status(400).json({ error: 'Nominal pagu dan tanggal penetapan wajib diisi.' });
    }
    const targetYr = Number(tahun || activeTahun);
    if (!assertTahunAnggaranUnlocked(db, targetYr, res, 'penambahan pagu anggaran')) return;
    const info = db
      .prepare(
        `INSERT INTO pagu_anggaran (jenjang_id, tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(jenjangId, targetYr, sumber_dana || 'BOS Madrasah Diniyah', Number(pagu), tanggal_penetapan, nomor_sk || '', keterangan || '');
    logAudit(db, actor.id, 'TAMBAH_PAGU', 'pagu_anggaran', Number(info.lastInsertRowid), `Menetapkan pagu Rp${pagu} (Jenjang ${jenjangId}, TA ${targetYr})`, jenjangId);
    res.json({ id: info.lastInsertRowid });
  });

  app.put('/api/anggaran/pagu/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM pagu_anggaran WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Data pagu anggaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;

    const activeTahun = getTahunFromReq(req);
    const { tahun, sumber_dana, pagu, tanggal_penetapan, nomor_sk, keterangan } = req.body || {};
    const nextTahun = Number(tahun || activeTahun);
    if (!assertTahunAnggaranUnlocked(db, existing.tahun || activeTahun, res, 'perubahan pagu anggaran')) return;
    if (!assertTahunAnggaranUnlocked(db, nextTahun, res, 'pemindahan tahun pagu anggaran')) return;
    if (pagu === undefined || Number(pagu) < 0 || !tanggal_penetapan) {
      return res.status(400).json({ error: 'Nominal pagu dan tanggal penetapan wajib diisi.' });
    }
    db.prepare(
      `UPDATE pagu_anggaran SET tahun = ?, sumber_dana = ?, pagu = ?, tanggal_penetapan = ?, nomor_sk = ?, keterangan = ? WHERE id = ?`
    ).run(nextTahun, sumber_dana || 'BOS Madrasah Diniyah', Number(pagu), tanggal_penetapan, nomor_sk || '', keterangan || '', id);
    logAudit(db, actor.id, 'UBAH_PAGU', 'pagu_anggaran', id, `Memperbarui pagu ID ${id} menjadi Rp${pagu}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/anggaran/pagu/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun FROM pagu_anggaran WHERE id = ?').get(id) as { jenjang_id: number; tahun?: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Data pagu anggaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertTahunAnggaranUnlocked(db, existing.tahun || getTahunFromReq(req), res, 'penghapusan pagu anggaran')) return;
    db.prepare('DELETE FROM pagu_anggaran WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_PAGU', 'pagu_anggaran', id, `Menghapus pagu ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/pencairan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const rows = db.prepare('SELECT * FROM pencairan_dana WHERE jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan DESC, id DESC').all(jenjangId, tahun) as any[];
    const rawTahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : null;
    if (rawTahap === 'TAHAP_2') {
      const stage2 = getTahapInfo('TAHAP_2', tahun);
      return res.json(
        rows.filter((r) => {
          const tahapRaw = String(r.tahap || '').trim();
          const isExp2 = /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:2|ii)(?:\b|$)/i.test(tahapRaw) || /tahap_2/i.test(tahapRaw);
          const isExpOther = /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:1|i|3|iii)(?:\b|$)/i.test(tahapRaw) && !isExp2;
          return isExp2 || (!isExpOther && stage2.matchesDate(r.tanggal_pencairan));
        })
      );
    }
    if (rawTahap === 'TAHAP_1') {
      const stage1 = getTahapInfo('TAHAP_1', tahun);
      return res.json(
        rows.filter((r) => {
          const tahapRaw = String(r.tahap || '').trim();
          const isExp1 = /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:1|i)(?:\b|$)/i.test(tahapRaw) || /tahap_1/i.test(tahapRaw);
          const isExpOther = /(?:^|[\s_/-])(?:tahap|thp)?\s*(?:2|ii|3|iii)(?:\b|$)/i.test(tahapRaw) && !isExp1;
          return isExp1 || (!isExpOther && stage1.matchesDate(r.tanggal_pencairan));
        })
      );
    }
    res.json(rows);
  });

  app.post('/api/pencairan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const { tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, bukti_path, status } = req.body || {};
    if (!tahap || !tanggal_pencairan || !jumlah || Number(jumlah) <= 0) {
      return res.status(400).json({ error: 'Tahap, tanggal pencairan, dan nominal harus valid.' });
    }
    if (!assertTahunAnggaranUnlocked(db, tahun, res, 'pencatatan pencairan dana')) return;
    if (!assertStageMutationAllowed(db, jenjangId, tahun, { date: tanggal_pencairan, tahap }, res, 'pencatatan pencairan dana')) {
      return;
    }
    const sp2d = (nomor_sp2d || '').trim() || generateNextNumber(db, 'PENCAIRAN', jenjangId, tahun);
    try {
      const info = db
        .prepare(
          `INSERT INTO pencairan_dana (jenjang_id, tahun, tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, bukti_path, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          jenjangId,
          tahun,
          tahap,
          sp2d,
          tanggal_pencairan,
          Number(jumlah),
          bank_tujuan || '',
          rekening_tujuan || '',
          keterangan || '',
          bukti_path || '',
          status || 'DITERIMA',
          actor.id
        );
      rebuildBukuKas(db, jenjangId, tahun);
      logAudit(db, actor.id, 'TAMBAH_PENCAIRAN', 'pencairan_dana', Number(info.lastInsertRowid), `Pencairan ${tahap} (${sp2d}) TA ${tahun}`, jenjangId);
      res.json({ id: info.lastInsertRowid, nomor_sp2d: sp2d });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor SP2D / Bukti Pencairan sudah terdaftar (duplikat ditolak).' : e.message });
    }
  });

  app.put('/api/pencairan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun, tahap, tanggal_pencairan FROM pencairan_dana WHERE id = ?').get(id) as
      | { jenjang_id: number; tahun: number; tahap: string; tanggal_pencairan: string }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Data pencairan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;

    const { tahap, nomor_sp2d, tanggal_pencairan, jumlah, bank_tujuan, rekening_tujuan, keterangan, bukti_path, status } = req.body || {};
    if (!tahap || !tanggal_pencairan || !jumlah || Number(jumlah) <= 0) {
      return res.status(400).json({ error: 'Tahap, tanggal pencairan, dan nominal harus valid.' });
    }
    const targetTahun = existing.tahun || getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, targetTahun, res, 'perubahan pencairan dana')) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, targetTahun, { date: existing.tanggal_pencairan, tahap: existing.tahap }, res, 'perubahan pencairan dana')) {
      return;
    }
    if (!assertStageMutationAllowed(db, existing.jenjang_id, targetTahun, { date: tanggal_pencairan, tahap }, res, 'pemindahan periode pencairan dana')) {
      return;
    }
    try {
      db.prepare(
        `UPDATE pencairan_dana SET
          tahap = ?, nomor_sp2d = ?, tanggal_pencairan = ?, jumlah = ?,
          bank_tujuan = ?, rekening_tujuan = ?, keterangan = ?, bukti_path = ?, status = ?
         WHERE id = ?`
      ).run(
        tahap,
        (nomor_sp2d || '').trim(),
        tanggal_pencairan,
        Number(jumlah),
        bank_tujuan || '',
        rekening_tujuan || '',
        keterangan || '',
        bukti_path || '',
        status || 'DITERIMA',
        id
      );
      rebuildBukuKas(db, existing.jenjang_id, targetTahun);
      logAudit(db, actor.id, 'UBAH_PENCAIRAN', 'pencairan_dana', id, `Mengubah pencairan ID ${id} (${tahap})`, existing.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor SP2D / Bukti Pencairan sudah terdaftar.' : e.message });
    }
  });

  app.delete('/api/pencairan/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun, tahap, tanggal_pencairan FROM pencairan_dana WHERE id = ?').get(id) as
      | { jenjang_id: number; tahun: number; tahap: string; tanggal_pencairan: string }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Data pencairan tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const targetTahun = existing.tahun || getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, targetTahun, res, 'penghapusan pencairan dana')) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, targetTahun, { date: existing.tanggal_pencairan, tahap: existing.tahap }, res, 'penghapusan pencairan dana')) {
      return;
    }
    db.prepare('DELETE FROM pencairan_dana WHERE id = ?').run(id);
    rebuildBukuKas(db, existing.jenjang_id, targetTahun);
    logAudit(db, actor.id, 'HAPUS_PENCAIRAN', 'pencairan_dana', id, `Menghapus pencairan ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== KATEGORI & ALOKASI ====================
  app.get('/api/kategori', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    if (isMadinUlaOrWustha(db, jenjangId) && String(req.query.raw || '') !== '1') {
      const { rkbRows, extraRows } = getMadinRkbKategoriRows(db);
      return res.json([...rkbRows, ...extraRows]);
    }
    res.json(db.prepare('SELECT * FROM kategori_belanja ORDER BY kode_kategori ASC').all());
  });

  app.post('/api/kategori', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const { kode_kategori, nama_kategori, komponen_juknis, deskripsi } = req.body || {};
    if (!kode_kategori || !nama_kategori) return res.status(400).json({ error: 'Kode dan nama kategori wajib diisi.' });
    try {
      const info = db
        .prepare('INSERT INTO kategori_belanja (kode_kategori, nama_kategori, komponen_juknis, deskripsi, aktif) VALUES (?, ?, ?, ?, 1)')
        .run(kode_kategori.trim(), nama_kategori.trim(), komponen_juknis || '', deskripsi || '');
      logAudit(db, actor.id, 'TAMBAH_KATEGORI', 'kategori_belanja', Number(info.lastInsertRowid), `Tambah kategori ${nama_kategori}`, actor.jenjang_id);
      res.json({ id: info.lastInsertRowid });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode kategori sudah ada.' : e.message });
    }
  });

  app.put('/api/kategori/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const { kode_kategori, nama_kategori, komponen_juknis, deskripsi, aktif } = req.body || {};
    try {
      db.prepare('UPDATE kategori_belanja SET kode_kategori = ?, nama_kategori = ?, komponen_juknis = ?, deskripsi = ?, aktif = ? WHERE id = ?').run(
        kode_kategori,
        nama_kategori,
        komponen_juknis || '',
        deskripsi || '',
        aktif !== undefined ? (aktif ? 1 : 0) : 1,
        id
      );
      logAudit(db, actor.id, 'UBAH_KATEGORI', 'kategori_belanja', id, `Mengubah kategori ${kode_kategori}`, actor.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode kategori sudah digunakan.' : e.message });
    }
  });

  app.delete('/api/kategori/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const usedAlok = (db.prepare('SELECT COUNT(*) as c FROM alokasi_anggaran WHERE kategori_id = ?').get(id) as { c: number }).c;
    const usedTrx = (db.prepare('SELECT COUNT(*) as c FROM transaksi WHERE kategori_id = ?').get(id) as { c: number }).c;
    if (usedAlok > 0 || usedTrx > 0) {
      return res.status(400).json({
        error: 'Kategori tidak dapat dihapus karena masih digunakan oleh Alokasi Anggaran atau Transaksi. Nonaktifkan saja jika tidak dipakai.',
      });
    }
    db.prepare('DELETE FROM kategori_belanja WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_KATEGORI', 'kategori_belanja', id, `Menghapus kategori ID ${id}`, actor.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/alokasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const rawTahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(rawTahap, tahun);
    const stageSql = stage.tahap !== 'TAHUNAN' ? ' AND t.tanggal >= ? AND t.tanggal <= ?' : '';
    const params: any[] =
      stage.tahap !== 'TAHUNAN'
        ? [jenjangId, tahun, stage.startIso, stage.endIso, jenjangId, tahun]
        : [jenjangId, tahun, jenjangId, tahun];
    const orderClause = isMadinUlaOrWustha(db, jenjangId)
      ? `ORDER BY CASE a.kode_anggaran
           WHEN 'RKB-01' THEN 1 WHEN 'RKB-02' THEN 2 WHEN 'RKB-03' THEN 3 WHEN 'RKB-04' THEN 4
           WHEN 'RKB-05' THEN 5 WHEN 'RKB-06' THEN 6 WHEN 'RKB-07' THEN 7 WHEN 'RKB-08' THEN 8 ELSE 99 END ASC,
           k.kode_kategori ASC, a.kode_anggaran ASC`
      : 'ORDER BY k.kode_kategori ASC, a.kode_anggaran ASC';
    const rows = db
      .prepare(
        `SELECT a.*, k.kode_kategori, k.nama_kategori,
                COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenjang_id = ? AND t.tahun = ? AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'${stageSql}), 0) as realisasi,
                (SELECT ak.id FROM arkas_kertas_kerja ak WHERE ak.alokasi_id = a.id AND ak.jenjang_id = a.jenjang_id AND ak.tahun = a.tahun ORDER BY ak.id DESC LIMIT 1) as arkas_id,
                (SELECT ak.kode_kegiatan_snp FROM arkas_kertas_kerja ak WHERE ak.alokasi_id = a.id AND ak.jenjang_id = a.jenjang_id AND ak.tahun = a.tahun ORDER BY ak.id DESC LIMIT 1) as kode_kegiatan_snp,
                (SELECT ak.kode_rekening FROM arkas_kertas_kerja ak WHERE ak.alokasi_id = a.id AND ak.jenjang_id = a.jenjang_id AND ak.tahun = a.tahun ORDER BY ak.id DESC LIMIT 1) as kode_rekening
         FROM alokasi_anggaran a
         JOIN kategori_belanja k ON k.id = a.kategori_id
         WHERE a.jenjang_id = ? AND a.tahun = ?
         ${orderClause}`
      )
      .all(...params) as any[];
    const mapped = rows.map((r) => {
      const realisasi = Number(r.realisasi || 0);
      const jumlah = Number(r.jumlah_anggaran || 0);
      const kodeAng = String(r.kode_anggaran || '').trim();
      const sumber_rencana = r.arkas_id ? 'ARKAS' : kodeAng.startsWith('RKB-') ? 'RKB_NPHD' : 'MANUAL';
      return {
        ...r,
        realisasi,
        sisa_pagu: jumlah - realisasi,
        sumber_rencana,
      };
    });
    res.json(mapped);
  });

  app.post('/api/alokasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, tahun, res, 'penambahan alokasi anggaran')) return;
    const { kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran } = req.body || {};
    if (!kategori_id || !kode_anggaran || !nama_kegiatan) {
      return res.status(400).json({ error: 'Kategori, kode anggaran, dan nama kegiatan wajib diisi.' });
    }
    const katExists = db.prepare('SELECT id FROM kategori_belanja WHERE id = ?').get(Number(kategori_id));
    if (!katExists) return res.status(400).json({ error: 'Kategori belanja tidak valid.' });
    try {
      const info = db
        .prepare(
          'INSERT INTO alokasi_anggaran (jenjang_id, tahun, kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(jenjangId, tahun, Number(kategori_id), kode_anggaran.trim(), nama_kegiatan.trim(), uraian || '', Number(jumlah_anggaran || 0));
      logAudit(db, actor.id, 'TAMBAH_ALOKASI', 'alokasi_anggaran', Number(info.lastInsertRowid), `Alokasi ${nama_kegiatan} (Jenjang ${jenjangId}, TA ${tahun})`, jenjangId);
      res.json({ id: info.lastInsertRowid });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode anggaran sudah ada.' : e.message });
    }
  });

  app.put('/api/alokasi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun FROM alokasi_anggaran WHERE id = ?').get(id) as { jenjang_id: number; tahun?: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Data alokasi anggaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertTahunAnggaranUnlocked(db, existing.tahun || getTahunFromReq(req), res, 'perubahan alokasi anggaran')) return;

    const { kategori_id, kode_anggaran, nama_kegiatan, uraian, jumlah_anggaran } = req.body || {};
    if (!kategori_id || !kode_anggaran || !nama_kegiatan) {
      return res.status(400).json({ error: 'Kategori, kode anggaran, dan nama kegiatan wajib diisi.' });
    }
    const katExists = db.prepare('SELECT id FROM kategori_belanja WHERE id = ?').get(Number(kategori_id));
    if (!katExists) return res.status(400).json({ error: 'Kategori belanja tidak valid.' });
    try {
      db.prepare(
        `UPDATE alokasi_anggaran SET kategori_id = ?, kode_anggaran = ?, nama_kegiatan = ?, uraian = ?, jumlah_anggaran = ? WHERE id = ?`
      ).run(Number(kategori_id), kode_anggaran.trim(), nama_kegiatan.trim(), uraian || '', Number(jumlah_anggaran || 0), id);
      logAudit(db, actor.id, 'UBAH_ALOKASI', 'alokasi_anggaran', id, `Mengubah alokasi ${nama_kegiatan}`, existing.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Kode anggaran sudah ada.' : e.message });
    }
  });

  app.delete('/api/alokasi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun FROM alokasi_anggaran WHERE id = ?').get(id) as { jenjang_id: number; tahun?: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Data alokasi anggaran tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertTahunAnggaranUnlocked(db, existing.tahun || getTahunFromReq(req), res, 'penghapusan alokasi anggaran')) return;

    db.prepare('UPDATE transaksi SET alokasi_id = NULL WHERE alokasi_id = ?').run(id);
    db.prepare('DELETE FROM alokasi_anggaran WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_ALOKASI', 'alokasi_anggaran', id, `Menghapus alokasi ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== TRANSAKSI ====================
  app.get('/api/transaksi/next-number', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const preview = previewNextNumber(db, 'TRANSAKSI', jenjangId, tahun);
    res.json({ preview });
  });

  app.get('/api/transaksi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenis = req.query.jenis ? String(req.query.jenis) : null;
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);

    const conditions = ['t.jenjang_id = ?', 't.tahun = ?'];
    const params: any[] = [jenjangId, tahun];
    if (jenis) {
      conditions.push('t.jenis_transaksi = ?');
      params.push(jenis);
    }
    if (stage.tahap !== 'TAHUNAN') {
      conditions.push('t.tanggal >= ? AND t.tanggal <= ?');
      params.push(stage.startIso, stage.endIso);
    }
    const sql = `
      SELECT t.*, k.nama_kategori, k.kode_kategori,
             (SELECT COUNT(*) FROM detail_transaksi d WHERE d.transaksi_id = t.id) as jumlah_item,
             (SELECT COUNT(*) FROM dokumen_pendukung dp WHERE dp.transaksi_id = t.id) as jumlah_dokumen,
             (SELECT id FROM kwitansi kw WHERE kw.transaksi_id = t.id LIMIT 1) as kwitansi_id,
             (SELECT nomor_kwitansi FROM kwitansi kw WHERE kw.transaksi_id = t.id LIMIT 1) as nomor_kwitansi,
             (SELECT id FROM nota nt WHERE nt.transaksi_id = t.id LIMIT 1) as nota_id,
             (SELECT nomor_nota FROM nota nt WHERE nt.transaksi_id = t.id LIMIT 1) as nomor_nota,
             COALESCE((SELECT COUNT(*) FROM pajak p WHERE p.transaksi_id = t.id), 0) as pajak_count,
             COALESCE((SELECT COUNT(*) FROM pajak p WHERE p.transaksi_id = t.id AND p.status_pembayaran != 'SUDAH_SETOR'), 0) as pajak_belum_setor
      FROM transaksi t
      LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY t.tanggal DESC, t.id DESC
    `;
    const rows = db.prepare(sql).all(...params);
    res.json(rows);
  });

  app.get('/api/transaksi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const id = Number(req.params.id);
    const trx = db
      .prepare(
        `SELECT t.*, k.nama_kategori, k.kode_kategori
         FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
         WHERE t.id = ?`
      )
      .get(id) as any;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan' });
    if (!assertRecordJenjang(actor, trx.jenjang_id, res)) return;
    const items = db.prepare('SELECT * FROM detail_transaksi WHERE transaksi_id = ?').all(id);
    const dokumen = db.prepare('SELECT * FROM dokumen_pendukung WHERE transaksi_id = ?').all(id);
    const pajak = db.prepare('SELECT * FROM pajak WHERE transaksi_id = ?').all(id);
    const kwitansi = db.prepare('SELECT * FROM kwitansi WHERE transaksi_id = ?').get(id);
    const nota = db.prepare('SELECT * FROM nota WHERE transaksi_id = ?').get(id);
    const persetujuan = db
      .prepare(
        `SELECT p.*, u.nama as nama_peninjau, u.role as role_peninjau
         FROM persetujuan p LEFT JOIN pengguna u ON u.id = p.peninjau_id
         WHERE p.transaksi_id = ? ORDER BY p.id DESC`
      )
      .all(id);
    res.json({ trx, items, dokumen, pajak, kwitansi, nota, persetujuan });
  });

  app.post('/api/transaksi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const b = req.body || {};
    if (!b.tanggal || !b.jenis_transaksi || !b.uraian || !b.nama_penerima) {
      return res.status(400).json({ error: 'Tanggal, jenis transaksi, uraian, dan penerima wajib diisi.' });
    }
    if (!assertTahunAnggaranUnlocked(db, tahun, res, 'pencatatan transaksi')) return;
    if (!assertStageMutationAllowed(db, jenjangId, tahun, b.tanggal, res, 'pencatatan transaksi')) {
      return;
    }

    if (b.alokasi_id) {
      const alokOwner = db.prepare('SELECT id, jenjang_id FROM alokasi_anggaran WHERE id = ?').get(Number(b.alokasi_id)) as
        | { id: number; jenjang_id: number }
        | undefined;
      if (!alokOwner) return res.status(400).json({ error: 'Alokasi anggaran tidak ditemukan.' });
      if (alokOwner.jenjang_id !== jenjangId) {
        return res.status(403).json({ error: 'Alokasi anggaran tersebut bukan milik lembaga aktif.' });
      }
    }

    const items: Array<{
      nama_barang: string;
      volume: number;
      satuan: string;
      harga_satuan: number;
      diskon: number;
      pajak: number;
    }> = Array.isArray(b.items) ? b.items : [];

    // Compute totals accurately
    let subtotalSum = 0;
    let totalItemDiskon = 0;
    if (items.length > 0) {
      for (const it of items) {
        const vol = Number(it.volume || 1);
        const hrg = Number(it.harga_satuan || 0);
        const disk = Number(it.diskon || 0);
        if (!Number.isFinite(vol) || vol < 0 || !Number.isFinite(hrg) || hrg < 0 || !Number.isFinite(disk) || disk < 0) {
          return res.status(400).json({ error: 'Volume, harga satuan, dan diskon item tidak boleh bernilai negatif.' });
        }
        totalItemDiskon += disk;
        subtotalSum += Math.max(0, vol * hrg - disk);
      }
    } else {
      subtotalSum = Number(b.jumlah || 0);
    }

    // Configurable tax rate check
    let pajakNominal = Number(b.pajak || 0);
    if (b.tarif_pajak !== undefined && b.jenis_pajak && b.jenis_pajak !== 'NON_PAJAK') {
      pajakNominal = Math.round((subtotalSum * Number(b.tarif_pajak || 0)) / 100);
    }
    if (!Number.isFinite(subtotalSum) || subtotalSum < 0 || !Number.isFinite(pajakNominal) || pajakNominal < 0) {
      return res.status(400).json({ error: 'Nominal transaksi dan pajak tidak boleh negatif.' });
    }
    const totalDibayar = subtotalSum + pajakNominal;
    if (totalDibayar <= 0) {
      return res.status(400).json({ error: 'Total nominal transaksi harus lebih dari Rp0.' });
    }

    const sanitizedDokAwal: Array<{ jenis_dokumen: string; nama_file: string; lokasi_file: string; keterangan: string }> = [];
    if (Array.isArray(b.dokumen_awal)) {
      for (const dok of b.dokumen_awal) {
        const safeLokasi = validateSafeRelativeStoragePath(db, actor, String(dok?.lokasi_file || ''), jenjangId);
        if (!safeLokasi) {
          return res.status(403).json({ error: 'Lokasi file dokumen awal tidak valid atau di luar direktori lembaga.' });
        }
        sanitizedDokAwal.push({
          jenis_dokumen: String(dok?.jenis_dokumen || 'NOTA_ASLI'),
          nama_file: String(dok?.nama_file || path.basename(safeLokasi)),
          lokasi_file: safeLokasi,
          keterangan: String(dok?.keterangan || ''),
        });
      }
    }

    const honorEntriesRaw: any[] = Array.isArray(b.honor_penerima) ? b.honor_penerima : [];
    const sanitizedHonorEntries = honorEntriesRaw
      .map((h) => ({
        ustadz_id: h?.ustadz_id ? Number(h.ustadz_id) : null,
        nama: String(h?.nama || '').trim(),
        jabatan: String(h?.jabatan || 'Ustadz / Guru').trim(),
        bulan_jumlah: Math.max(1, Number(h?.bulan_jumlah || 1)),
        nominal: Math.max(0, Math.round(Number(h?.nominal || 0))),
        pajak: Math.max(0, Math.round(Number(h?.pajak || 0))),
        diterima: Math.max(0, Math.round(Number(h?.diterima ?? h?.nominal ?? 0))),
        keterangan: String(h?.keterangan || '').trim(),
      }))
      .filter((h) => h.nama !== '' && (h.nominal > 0 || h.diterima > 0));
    const honorPenerimaJson = JSON.stringify(sanitizedHonorEntries);

    // Check allocation overrun warning/approval rule
    let melebihiAlokasi = 0;
    if (b.jenis_transaksi === 'PENGELUARAN' && b.alokasi_id) {
      const alok = db
        .prepare(
          `SELECT a.jumlah_anggaran,
                  COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) as terpakai
           FROM alokasi_anggaran a WHERE a.id = ? AND a.jenjang_id = ?`
        )
        .get(Number(b.alokasi_id), jenjangId) as { jumlah_anggaran: number; terpakai: number } | undefined;
      if (alok && alok.terpakai + totalDibayar > alok.jumlah_anggaran) {
        if (!b.konfirmasi_melebihi_alokasi) {
          return res.status(409).json({
            error: `Transaksi melebihi sisa alokasi anggaran (Sisa alokasi: Rp${(alok.jumlah_anggaran - alok.terpakai).toLocaleString('id-ID')}). Konfirmasikan pengajuan persetujuan khusus Kepala Madrasah terlebih dahulu.`,
            overrun: true,
            sisaAlokasi: alok.jumlah_anggaran - alok.terpakai,
          });
        }
        melebihiAlokasi = 1;
      }
    }

    const trxNomor = (b.nomor_transaksi || '').trim() || generateNextNumber(db, 'TRANSAKSI', jenjangId, tahun);
    const archiveRel = path.join('bukti_transaksi', `jenjang_${jenjangId}`, sanitizeNomorFolder(trxNomor));
    const archiveAbs = path.join(STORAGE_DIR, archiveRel);
    if (!fs.existsSync(archiveAbs)) fs.mkdirSync(archiveAbs, { recursive: true });

    try {
      const createTx = db.transaction(() => {
        const hasUploadedProof = sanitizedDokAwal.length > 0;
        const info = db
          .prepare(
            `INSERT INTO transaksi (
              jenjang_id, tahun, nomor_transaksi, tanggal, jenis_transaksi, kategori_id, alokasi_id, nama_kegiatan,
              uraian, nama_penerima, alamat_penerima, metode_pembayaran, jumlah, pajak, total_dibayar,
              honor_penerima_json, status, status_bukti, status_persetujuan, melebihi_alokasi, folder_arsip, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TERCATAT', ?, 'MENUNGGU', ?, ?, ?)`
          )
          .run(
            jenjangId,
            tahun,
            trxNomor,
            b.tanggal,
            b.jenis_transaksi,
            b.kategori_id ? Number(b.kategori_id) : null,
            b.alokasi_id ? Number(b.alokasi_id) : null,
            b.nama_kegiatan || '',
            b.uraian,
            b.nama_penerima,
            b.alamat_penerima || '',
            b.metode_pembayaran || 'TUNAI',
            subtotalSum,
            pajakNominal,
            totalDibayar,
            honorPenerimaJson,
            hasUploadedProof ? 'LENGKAP' : 'BELUM_LENGKAP',
            melebihiAlokasi,
            archiveRel,
            actor.id
          );
        const trxId = Number(info.lastInsertRowid);

        // Insert detail_transaksi rows (direct jenjang_id isolation)
        const insItem = db.prepare(
          `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        if (items.length > 0) {
          for (const it of items) {
            const sub = Math.max(0, Number(it.volume || 1) * Number(it.harga_satuan || 0) - Number(it.diskon || 0));
            insItem.run(jenjangId, trxId, it.nama_barang, Number(it.volume || 1), it.satuan || 'Unit', Number(it.harga_satuan || 0), Number(it.diskon || 0), Number(it.pajak || 0), sub);
          }
        } else {
          insItem.run(jenjangId, trxId, b.uraian, 1, 'Paket', subtotalSum, 0, pajakNominal, subtotalSum);
        }

        // Insert pajak record if applicable
        if (b.jenis_pajak && b.jenis_pajak !== 'NON_PAJAK' && pajakNominal > 0) {
          db.prepare(
            `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
             VALUES (?, ?, ?, ?, ?, ?, 'BELUM_SETOR')`
          ).run(jenjangId, trxId, b.jenis_pajak, subtotalSum, Number(b.tarif_pajak || 0), pajakNominal);
        }

        // Attach uploaded proof files permanently into transaction archive folder
        if (hasUploadedProof) {
          const insDok = db.prepare(
            `INSERT INTO dokumen_pendukung (jenjang_id, transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
             VALUES (?, ?, ?, ?, ?, ?, 'MENUNGGU')`
          );
          for (const dok of sanitizedDokAwal) {
            insDok.run(jenjangId, trxId, dok.jenis_dokumen, dok.nama_file, dok.lokasi_file, dok.keterangan);
          }
        }

        // Optionally auto-generate Kwitansi & Nota if requested
        if (b.buat_kwitansi_otomatis) {
          const profil = db.prepare('SELECT nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as { nama_madrasah: string } | undefined;
          const kwtNo = generateNextNumber(db, 'KWITANSI', jenjangId, tahun);
          db.prepare(
            `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'F4')`
          ).run(
            jenjangId,
            trxId,
            kwtNo,
            b.tanggal,
            b.jenis_transaksi === 'PENGELUARAN' ? `Bendahara ${profil?.nama_madrasah || 'Madrasah Miftahul Ulum'}` : b.nama_penerima,
            totalDibayar,
            terbilangServer(totalDibayar),
            b.uraian,
            b.nama_penerima
          );
        }

        if (b.buat_nota_otomatis && b.jenis_transaksi === 'PENGELUARAN') {
          const profil = db.prepare('SELECT nama_bendahara, nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;
          const notaNo = generateNextNumber(db, 'NOTA', jenjangId, tahun);
          db.prepare(
            `INSERT INTO nota (jenjang_id, transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'F4', 'SALINAN_INTERNAL_APLIKASI')`
          ).run(
            jenjangId,
            trxId,
            notaNo,
            b.tanggal,
            b.nama_penerima,
            b.alamat_penerima || '',
            profil?.nama_bendahara || profil?.nama_madrasah || 'Bendahara Madrasah',
            subtotalSum,
            totalItemDiskon,
            pajakNominal,
            totalDibayar
          );
        }

        logAudit(db, actor.id, 'TAMBAH_TRANSAKSI', 'transaksi', trxId, `Transaksi ${trxNomor} (${b.jenis_transaksi}) Rp${totalDibayar}`, jenjangId);
        return trxId;
      });

      const trxId = createTx();
      rebuildBukuKas(db, jenjangId, tahun);
      res.json({ id: trxId, nomor_transaksi: trxNomor });
    } catch (e: any) {
      res.status(400).json({
        error: e.message?.includes('UNIQUE')
          ? 'Nomor transaksi/bukti sudah terdaftar. Sistem menolak nomor bukti ganda.'
          : e.message,
      });
    }
  });

  app.put('/api/transaksi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const b = req.body || {};
    const existing = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const trxTahun = existing.tahun || getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, trxTahun, res, 'perubahan transaksi')) return;
    if (b.alokasi_id) {
      const alokOwner = db.prepare('SELECT id, jenjang_id FROM alokasi_anggaran WHERE id = ?').get(Number(b.alokasi_id)) as
        | { id: number; jenjang_id: number }
        | undefined;
      if (!alokOwner) return res.status(400).json({ error: 'Alokasi anggaran tidak ditemukan.' });
      if (alokOwner.jenjang_id !== existing.jenjang_id) {
        return res.status(403).json({ error: 'Alokasi anggaran tersebut bukan milik lembaga transaksi.' });
      }
    }
    if (!assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, existing.tanggal, res, 'perubahan transaksi')) {
      return;
    }
    if (b.tanggal && !assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, b.tanggal, res, 'pemindahan tanggal transaksi')) {
      return;
    }

    const items: any[] = Array.isArray(b.items) ? b.items : [];
    let subtotalSum = 0;
    let totalItemDiskon = 0;
    if (items.length > 0) {
      for (const it of items) {
        const vol = Number(it.volume || 1);
        const hrg = Number(it.harga_satuan || 0);
        const disk = Number(it.diskon || 0);
        if (!Number.isFinite(vol) || vol < 0 || !Number.isFinite(hrg) || hrg < 0 || !Number.isFinite(disk) || disk < 0) {
          return res.status(400).json({ error: 'Volume, harga satuan, dan diskon item tidak boleh negatif.' });
        }
        totalItemDiskon += disk;
        subtotalSum += Math.max(0, vol * hrg - disk);
      }
    } else {
      subtotalSum = Number(b.jumlah ?? existing.jumlah);
    }

    let pajakNominal = Number(b.pajak ?? existing.pajak);
    if (b.tarif_pajak !== undefined && b.jenis_pajak && b.jenis_pajak !== 'NON_PAJAK') {
      pajakNominal = Math.round((subtotalSum * Number(b.tarif_pajak || 0)) / 100);
    } else if (b.jenis_pajak === 'NON_PAJAK') {
      pajakNominal = 0;
    }
    if (!Number.isFinite(subtotalSum) || subtotalSum < 0 || !Number.isFinite(pajakNominal) || pajakNominal < 0) {
      return res.status(400).json({ error: 'Nominal transaksi dan pajak tidak boleh negatif.' });
    }
    const totalDibayar = subtotalSum + pajakNominal;
    if (totalDibayar <= 0) {
      return res.status(400).json({ error: 'Total nominal transaksi harus lebih dari Rp0.' });
    }

    const existingPajaks = db.prepare('SELECT * FROM pajak WHERE transaksi_id = ?').all(id) as any[];
    const hasSettledTax = existingPajaks.some((p) => p.status_pembayaran === 'SUDAH_SETOR');
    const firstExistingTax = existingPajaks[0] || null;
    const taxTypeChanged =
      b.jenis_pajak !== undefined &&
      ((firstExistingTax && b.jenis_pajak !== firstExistingTax.jenis_pajak) ||
        (!firstExistingTax && b.jenis_pajak !== 'NON_PAJAK'));
    if (hasSettledTax && (Math.round(pajakNominal) !== Math.round(Number(existing.pajak || 0)) || taxTypeChanged)) {
      return res.status(409).json({
        error: 'Pajak transaksi ini sudah disetor (NTPN tercatat). Nominal atau jenis pajak tidak dapat diubah.',
      });
    }

    const honorPenerimaJson =
      Array.isArray(b.honor_penerima)
        ? JSON.stringify(
            b.honor_penerima
              .map((h: any) => ({
                ustadz_id: h?.ustadz_id ? Number(h.ustadz_id) : null,
                nama: String(h?.nama || '').trim(),
                jabatan: String(h?.jabatan || 'Ustadz / Guru').trim(),
                bulan_jumlah: Math.max(1, Number(h?.bulan_jumlah || 1)),
                nominal: Math.max(0, Math.round(Number(h?.nominal || 0))),
                pajak: Math.max(0, Math.round(Number(h?.pajak || 0))),
                diterima: Math.max(0, Math.round(Number(h?.diterima ?? h?.nominal ?? 0))),
                keterangan: String(h?.keterangan || '').trim(),
              }))
              .filter((h: any) => h.nama !== '' && (h.nominal > 0 || h.diterima > 0))
          )
        : existing.honor_penerima_json || '[]';

    const nextKategoriId =
      b.kategori_id === null || b.kategori_id === '' ? null : b.kategori_id !== undefined ? Number(b.kategori_id) : existing.kategori_id;
    const nextAlokasiId =
      b.alokasi_id === null || b.alokasi_id === '' ? null : b.alokasi_id !== undefined ? Number(b.alokasi_id) : existing.alokasi_id;

    if (nextAlokasiId) {
      const alokOwner = db.prepare('SELECT id, jenjang_id FROM alokasi_anggaran WHERE id = ?').get(nextAlokasiId) as
        | { id: number; jenjang_id: number }
        | undefined;
      if (!alokOwner) return res.status(400).json({ error: 'Alokasi anggaran tidak ditemukan.' });
      if (alokOwner.jenjang_id !== existing.jenjang_id) {
        return res.status(403).json({ error: 'Alokasi anggaran tersebut bukan milik lembaga transaksi ini.' });
      }
    }

    let melebihiAlokasi = Number(existing.melebihi_alokasi || 0);
    if (existing.jenis_transaksi === 'PENGELUARAN' && nextAlokasiId) {
      const alok = db
        .prepare(
          `SELECT a.jumlah_anggaran,
                  COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.alokasi_id = a.id AND t.id != ? AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN'), 0) as terpakai
           FROM alokasi_anggaran a WHERE a.id = ?`
        )
        .get(id, nextAlokasiId) as { jumlah_anggaran: number; terpakai: number } | undefined;
      if (alok && alok.terpakai + totalDibayar > alok.jumlah_anggaran) {
        if (!b.konfirmasi_melebihi_alokasi) {
          return res.status(409).json({
            error: `Perubahan nominal melebihi sisa alokasi anggaran (Sisa alokasi: Rp${(alok.jumlah_anggaran - alok.terpakai).toLocaleString('id-ID')}).`,
            overrun: true,
            sisaAlokasi: alok.jumlah_anggaran - alok.terpakai,
          });
        }
        melebihiAlokasi = 1;
      } else {
        melebihiAlokasi = 0;
      }
    }

    const nextTanggal = b.tanggal || existing.tanggal;
    const nextUraian = b.uraian ?? existing.uraian;
    const nextPenerima = b.nama_penerima ?? existing.nama_penerima;
    const nextAlamatPenerima = b.alamat_penerima ?? existing.alamat_penerima;

    db.transaction(() => {
      db.prepare(
        `UPDATE transaksi SET
          tanggal = ?, kategori_id = ?, alokasi_id = ?, nama_kegiatan = ?, uraian = ?,
          nama_penerima = ?, alamat_penerima = ?, metode_pembayaran = ?, jumlah = ?, pajak = ?, total_dibayar = ?,
          honor_penerima_json = ?, melebihi_alokasi = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        nextTanggal,
        nextKategoriId,
        nextAlokasiId,
        b.nama_kegiatan ?? existing.nama_kegiatan,
        nextUraian,
        nextPenerima,
        nextAlamatPenerima,
        b.metode_pembayaran ?? existing.metode_pembayaran,
        subtotalSum,
        pajakNominal,
        totalDibayar,
        honorPenerimaJson,
        melebihiAlokasi,
        id
      );

      if (items.length > 0) {
        db.prepare('DELETE FROM detail_transaksi WHERE transaksi_id = ?').run(id);
        const ins = db.prepare(
          `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of items) {
          const sub = Math.max(0, Number(it.volume || 1) * Number(it.harga_satuan || 0) - Number(it.diskon || 0));
          ins.run(existing.jenjang_id || 1, id, it.nama_barang, Number(it.volume || 1), it.satuan || 'Unit', Number(it.harga_satuan || 0), Number(it.diskon || 0), Number(it.pajak || 0), sub);
        }
      } else {
        const detailCount = (db.prepare('SELECT COUNT(*) as c FROM detail_transaksi WHERE transaksi_id = ?').get(id) as { c: number }).c;
        db.prepare('DELETE FROM detail_transaksi WHERE transaksi_id = ?').run(id);
        if (detailCount <= 1 || b.jumlah !== undefined || b.uraian !== undefined) {
          db.prepare(
            `INSERT INTO detail_transaksi (jenjang_id, transaksi_id, nama_barang, volume, satuan, harga_satuan, diskon, pajak, subtotal)
             VALUES (?, ?, ?, 1, 'Paket', ?, 0, ?, ?)`
          ).run(existing.jenjang_id || 1, id, nextUraian, subtotalSum, pajakNominal, subtotalSum);
        }
      }

      if (!hasSettledTax && (b.jenis_pajak !== undefined || b.tarif_pajak !== undefined || b.pajak !== undefined || items.length > 0)) {
        const targetJenisPajak = String(b.jenis_pajak ?? firstExistingTax?.jenis_pajak ?? 'NON_PAJAK').trim();
        const targetTarifPajak = Number(b.tarif_pajak ?? firstExistingTax?.tarif ?? 0);
        if (targetJenisPajak === 'NON_PAJAK' || pajakNominal <= 0) {
          db.prepare("DELETE FROM pajak WHERE transaksi_id = ? AND status_pembayaran != 'SUDAH_SETOR'").run(id);
        } else if (firstExistingTax) {
          db.prepare(
            `UPDATE pajak SET jenis_pajak = ?, dasar_pengenaan = ?, tarif = ?, jumlah_pajak = ?
             WHERE id = ? AND status_pembayaran != 'SUDAH_SETOR'`
          ).run(targetJenisPajak, subtotalSum, targetTarifPajak, pajakNominal, firstExistingTax.id);
        } else {
          db.prepare(
            `INSERT INTO pajak (jenjang_id, transaksi_id, jenis_pajak, dasar_pengenaan, tarif, jumlah_pajak, status_pembayaran)
             VALUES (?, ?, ?, ?, ?, ?, 'BELUM_SETOR')`
          ).run(existing.jenjang_id || 1, id, targetJenisPajak, subtotalSum, targetTarifPajak, pajakNominal);
        }
      }

      // Sync linked kwitansi, nota, and lampiran_kegiatan dates/amounts automatically
      db.prepare(
        `UPDATE kwitansi SET tanggal = ?, jumlah_angka = ?, jumlah_terbilang = ?, untuk_pembayaran = ?, nama_penerima = ? WHERE transaksi_id = ?`
      ).run(nextTanggal, totalDibayar, terbilangServer(totalDibayar), nextUraian, nextPenerima, id);

      db.prepare(
        `UPDATE nota SET tanggal = ?, nama_toko = ?, alamat_toko = ?, subtotal = ?, diskon = ?, pajak = ?, total = ? WHERE transaksi_id = ?`
      ).run(nextTanggal, nextPenerima, nextAlamatPenerima || '', subtotalSum, totalItemDiskon, pajakNominal, totalDibayar, id);

      db.prepare('UPDATE lampiran_kegiatan SET tanggal = ? WHERE transaksi_id = ?').run(nextTanggal, id);

      logAudit(db, actor.id, 'UBAH_TRANSAKSI', 'transaksi', id, `Mengubah transaksi ${existing.nomor_transaksi}`, existing.jenjang_id);
    })();

    rebuildBukuKas(db, existing.jenjang_id || 1, existing.tahun || getTahunFromReq(req));
    res.json({ ok: true });
  });

  app.post('/api/transaksi/:id/cancel', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT jenjang_id, tahun, tanggal FROM transaksi WHERE id = ?').get(id) as
      | { jenjang_id: number; tahun: number; tanggal: string }
      | undefined;
    if (!existing) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const trxTahun = existing.tahun || getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, trxTahun, res, 'pembatalan transaksi')) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, existing.tanggal, res, 'pembatalan transaksi')) {
      return;
    }
    const settledTax = db
      .prepare("SELECT id FROM pajak WHERE transaksi_id = ? AND status_pembayaran = 'SUDAH_SETOR' LIMIT 1")
      .get(id);
    if (settledTax) {
      return res.status(409).json({
        error: 'Transaksi tidak dapat dibatalkan karena pajaknya sudah berstatus SUDAH_SETOR (memiliki NTPN).',
      });
    }

    db.prepare("UPDATE transaksi SET status = 'DIBATALKAN', updated_at = datetime('now', 'localtime') WHERE id = ?").run(id);
    rebuildBukuKas(db, existing.jenjang_id, trxTahun);
    logAudit(db, actor.id, 'BATALKAN_TRANSAKSI', 'transaksi', id, `Membatalkan transaksi ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/transaksi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, jenjang_id, tahun, tanggal, nomor_transaksi, folder_arsip FROM transaksi WHERE id = ?').get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const trxTahun = existing.tahun || getTahunFromReq(req);
    if (!assertTahunAnggaranUnlocked(db, trxTahun, res, 'penghapusan transaksi')) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, existing.tanggal, res, 'penghapusan transaksi')) {
      return;
    }
    const settledTax = db
      .prepare("SELECT id FROM pajak WHERE transaksi_id = ? AND status_pembayaran = 'SUDAH_SETOR' LIMIT 1")
      .get(id);
    if (settledTax) {
      return res.status(409).json({
        error: 'Transaksi tidak dapat dihapus permanen karena pajaknya sudah berstatus SUDAH_SETOR (memiliki NTPN).',
      });
    }

    db.transaction(() => {
      db.prepare('UPDATE inventaris SET transaksi_id = NULL WHERE transaksi_id = ?').run(id);
      db.prepare('UPDATE lampiran_kegiatan SET transaksi_id = NULL WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM detail_transaksi WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM kwitansi WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM nota WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM pajak WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM dokumen_pendukung WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM persetujuan WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM buku_kas WHERE transaksi_id = ?').run(id);
      db.prepare('DELETE FROM transaksi WHERE id = ?').run(id);
      logAudit(db, actor.id, 'HAPUS_TRANSAKSI', 'transaksi', id, `Menghapus permanen transaksi ${existing.nomor_transaksi}`, existing.jenjang_id);
    })();

    rebuildBukuKas(db, existing.jenjang_id || 1, existing.tahun || getTahunFromReq(req));
    if (existing.folder_arsip) {
      const folderPath = path.resolve(STORAGE_DIR, existing.folder_arsip);
      if (folderPath.startsWith(path.resolve(STORAGE_DIR)) && fs.existsSync(folderPath)) {
        try {
          fs.rmSync(folderPath, { recursive: true, force: true });
        } catch {
          // ignore filesystem cleanup warning
        }
      }
    }
    res.json({ ok: true });
  });

  // ==================== KWITANSI ====================
  app.get('/api/kwitansi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND t.tanggal >= ? AND t.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db
      .prepare(
        `SELECT k.*, t.nomor_transaksi, t.metode_pembayaran, t.status as status_transaksi, t.tanggal as tanggal_transaksi,
                COALESCE(NULLIF(a.kode_anggaran, ''), kb.kode_kategori, '') as kode_rekening,
                (SELECT COUNT(*) FROM nota n WHERE n.transaksi_id = k.transaksi_id) as has_nota
         FROM kwitansi k
         JOIN transaksi t ON t.id = k.transaksi_id
         LEFT JOIN alokasi_anggaran a ON a.id = t.alokasi_id
         LEFT JOIN kategori_belanja kb ON kb.id = t.kategori_id
         WHERE t.jenjang_id = ? AND t.tahun = ? ${stageWhere}
         ORDER BY k.tanggal DESC, k.id DESC`
      )
      .all(...params);
    res.json(rows);
  });

  app.post('/api/kwitansi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const { transaksi_id, nomor_kwitansi, ukuran_kertas } = req.body || {};
    const trx = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(Number(transaksi_id)) as any;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, trx.jenjang_id, res)) return;

    const jenjangId = trx.jenjang_id;
    const trxTahun = trx.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, jenjangId, trxTahun, trx.tanggal, res, 'penerbitan kwitansi')) {
      return;
    }
    const profil = db.prepare('SELECT nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;

    const existing = db.prepare('SELECT id FROM kwitansi WHERE transaksi_id = ?').get(trx.id);
    if (existing) return res.status(400).json({ error: 'Kwitansi untuk transaksi ini sudah diterbitkan (mencegah nomor ganda).' });

    const kwtNo = (nomor_kwitansi || '').trim() || generateNextNumber(db, 'KWITANSI', jenjangId, trxTahun);
    const amount = trx.total_dibayar || trx.jumlah;
    try {
      const info = db
        .prepare(
          `INSERT INTO kwitansi (jenjang_id, transaksi_id, nomor_kwitansi, tanggal, diterima_dari, jumlah_angka, jumlah_terbilang, untuk_pembayaran, nama_penerima, ukuran_kertas)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          jenjangId,
          trx.id,
          kwtNo,
          trx.tanggal,
          trx.jenis_transaksi === 'PENGELUARAN' ? `Bendahara ${profil?.nama_madrasah || 'Madrasah Miftahul Ulum'}` : trx.nama_penerima,
          amount,
          terbilangServer(amount),
          trx.uraian,
          trx.nama_penerima,
          'F4'
        );
      logAudit(db, actor.id, 'BUAT_KWITANSI', 'kwitansi', Number(info.lastInsertRowid), `Kwitansi ${kwtNo}`, jenjangId);
      res.json({ id: info.lastInsertRowid, nomor_kwitansi: kwtNo });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor kwitansi sudah digunakan.' : e.message });
    }
  });

  app.put('/api/kwitansi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT k.*, t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun FROM kwitansi k JOIN transaksi t ON t.id = k.transaksi_id WHERE k.id = ?')
      .get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const trxTahun = existing.trx_tahun || getTahunFromReq(req);
    const b = req.body || {};
    if (!assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, existing.trx_tanggal || existing.tanggal, res, 'perubahan kwitansi')) {
      return;
    }
    if (b.tanggal && !assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, b.tanggal, res, 'pemindahan tanggal kwitansi')) {
      return;
    }

    const amount = b.jumlah_angka !== undefined ? Number(b.jumlah_angka) : Number(existing.jumlah_angka);
    try {
      db.prepare(
        `UPDATE kwitansi SET
          nomor_kwitansi = ?, tanggal = ?, diterima_dari = ?, jumlah_angka = ?, jumlah_terbilang = ?,
          untuk_pembayaran = ?, nama_penerima = ?, ukuran_kertas = ?
         WHERE id = ?`
      ).run(
        (b.nomor_kwitansi ?? existing.nomor_kwitansi).trim(),
        b.tanggal ?? existing.tanggal,
        b.diterima_dari ?? existing.diterima_dari,
        amount,
        terbilangServer(amount),
        b.untuk_pembayaran ?? existing.untuk_pembayaran,
        b.nama_penerima ?? existing.nama_penerima,
        b.ukuran_kertas ?? existing.ukuran_kertas,
        id
      );
      logAudit(db, actor.id, 'UBAH_KWITANSI', 'kwitansi', id, `Mengubah kwitansi ${b.nomor_kwitansi ?? existing.nomor_kwitansi}`, existing.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor kwitansi sudah digunakan.' : e.message });
    }
  });

  app.put('/api/kwitansi/:id/paper', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT t.jenjang_id FROM kwitansi k JOIN transaksi t ON t.id = k.transaksi_id WHERE k.id = ?')
      .get(id) as { jenjang_id: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const { ukuran_kertas } = req.body || {};
    db.prepare('UPDATE kwitansi SET ukuran_kertas = ? WHERE id = ?').run(ukuran_kertas === 'F4' || !ukuran_kertas ? 'F4' : 'F4', id);
    res.json({ ok: true });
  });

  app.delete('/api/kwitansi/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun FROM kwitansi k JOIN transaksi t ON t.id = k.transaksi_id WHERE k.id = ?')
      .get(id) as { jenjang_id: number; trx_tanggal: string; trx_tahun: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, existing.trx_tahun || getTahunFromReq(req), existing.trx_tanggal, res, 'penghapusan kwitansi')) {
      return;
    }
    db.prepare('DELETE FROM kwitansi WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_KWITANSI', 'kwitansi', id, `Menghapus kwitansi ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/kwitansi/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const existing = db
        .prepare('SELECT t.jenjang_id FROM kwitansi k JOIN transaksi t ON t.id = k.transaksi_id WHERE k.id = ?')
        .get(id) as { jenjang_id: number } | undefined;
      if (!existing) return res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
      if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
      const buf = await generateKwitansiPdf(db, id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="kwitansi_${id}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  // ==================== NOTA PEMBELIAN ====================
  app.get('/api/nota', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND t.tanggal >= ? AND t.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db
      .prepare(
        `SELECT n.*, t.nomor_transaksi, t.tanggal as tanggal_transaksi
         FROM nota n JOIN transaksi t ON t.id = n.transaksi_id
         WHERE t.jenjang_id = ? AND t.tahun = ? ${stageWhere}
         ORDER BY n.tanggal DESC, n.id DESC`
      )
      .all(...params);
    res.json(rows);
  });

  app.post('/api/nota', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const { transaksi_id, nomor_nota, nama_toko, alamat_toko, nama_pembeli, ukuran_kertas } = req.body || {};
    const trx = db.prepare('SELECT * FROM transaksi WHERE id = ?').get(Number(transaksi_id)) as any;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, trx.jenjang_id, res)) return;

    const jenjangId = trx.jenjang_id;
    const trxTahun = trx.tahun || getTahunFromReq(req);
    if (!assertStageMutationAllowed(db, jenjangId, trxTahun, trx.tanggal, res, 'penerbitan salinan nota')) {
      return;
    }
    const profil = db.prepare('SELECT nama_bendahara, nama_madrasah FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(jenjangId) as any;

    const notaNo = (nomor_nota || '').trim() || generateNextNumber(db, 'NOTA', jenjangId, trxTahun);
    try {
      const info = db
        .prepare(
          `INSERT INTO nota (jenjang_id, transaksi_id, nomor_nota, tanggal, nama_toko, alamat_toko, nama_pembeli, subtotal, diskon, pajak, total, ukuran_kertas, status_salinan)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'SALINAN_INTERNAL_APLIKASI')`
        )
        .run(
          jenjangId,
          trx.id,
          notaNo,
          trx.tanggal,
          nama_toko || trx.nama_penerima,
          alamat_toko || trx.alamat_penerima || '',
          nama_pembeli || profil?.nama_bendahara || profil?.nama_madrasah || 'Bendahara Madrasah',
          trx.jumlah,
          trx.pajak,
          trx.total_dibayar,
          ukuran_kertas === 'THERMAL_58' || ukuran_kertas === 'THERMAL_80' ? ukuran_kertas : 'F4'
        );
      logAudit(db, actor.id, 'BUAT_NOTA', 'nota', Number(info.lastInsertRowid), `Nota ${notaNo}`, jenjangId);
      res.json({ id: info.lastInsertRowid, nomor_nota: notaNo });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor nota sudah terdaftar.' : e.message });
    }
  });

  app.put('/api/nota/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT n.*, t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE n.id = ?')
      .get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Nota tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const trxTahun = existing.trx_tahun || getTahunFromReq(req);
    const b = req.body || {};
    if (!assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, existing.trx_tanggal || existing.tanggal, res, 'perubahan nota')) {
      return;
    }
    if (b.tanggal && !assertStageMutationAllowed(db, existing.jenjang_id, trxTahun, b.tanggal, res, 'pemindahan tanggal nota')) {
      return;
    }
    try {
      db.prepare(
        `UPDATE nota SET
          nomor_nota = ?, tanggal = ?, nama_toko = ?, alamat_toko = ?, nama_pembeli = ?, ukuran_kertas = ?
         WHERE id = ?`
      ).run(
        (b.nomor_nota ?? existing.nomor_nota).trim(),
        b.tanggal ?? existing.tanggal,
        b.nama_toko ?? existing.nama_toko,
        b.alamat_toko ?? existing.alamat_toko,
        b.nama_pembeli ?? existing.nama_pembeli,
        b.ukuran_kertas ?? existing.ukuran_kertas,
        id
      );
      logAudit(db, actor.id, 'UBAH_NOTA', 'nota', id, `Mengubah nota ${b.nomor_nota ?? existing.nomor_nota}`, existing.jenjang_id);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(400).json({ error: e.message?.includes('UNIQUE') ? 'Nomor nota sudah terdaftar.' : e.message });
    }
  });

  app.put('/api/nota/:id/paper', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT t.jenjang_id FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE n.id = ?')
      .get(id) as { jenjang_id: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Nota tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    const { ukuran_kertas } = req.body || {};
    db.prepare('UPDATE nota SET ukuran_kertas = ? WHERE id = ?').run(
      ukuran_kertas === 'THERMAL_58' || ukuran_kertas === 'THERMAL_80' ? ukuran_kertas : 'F4',
      id
    );
    res.json({ ok: true });
  });

  app.delete('/api/nota/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE n.id = ?')
      .get(id) as { jenjang_id: number; trx_tanggal: string; trx_tahun: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Nota tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, existing.trx_tahun || getTahunFromReq(req), existing.trx_tanggal, res, 'penghapusan salinan nota')) {
      return;
    }
    db.prepare('DELETE FROM nota WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_NOTA', 'nota', id, `Menghapus salinan nota ID ${id}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.get('/api/nota/:id/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    try {
      const db = getDb();
      const id = Number(req.params.id);
      const existing = db
        .prepare('SELECT t.jenjang_id FROM nota n JOIN transaksi t ON t.id = n.transaksi_id WHERE n.id = ?')
        .get(id) as { jenjang_id: number } | undefined;
      if (!existing) return res.status(404).json({ error: 'Nota tidak ditemukan.' });
      if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
      const buf = await generateNotaPdf(db, id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="nota_${id}.pdf"`);
      res.send(buf);
    } catch (e: any) {
      res.status(404).json({ error: e.message });
    }
  });

  // ==================== BUKU KAS & PEMBANTU ====================
  app.get('/api/buku-kas', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenis = String(req.query.jenis || 'BKU');
    const mode = (String(req.query.mode || 'TAHUNAN').toUpperCase() as 'TAHUNAN' | 'BULANAN' | 'HARIAN');
    const tanggal = req.query.tanggal ? String(req.query.tanggal) : '';
    const bulan = req.query.bulan ? String(req.query.bulan) : '';
    const tahap = normalizeReportTahap(req.query.tahap);
    const stage = getTahapInfo(tahap, tahun);
    const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);

    if (jenis === 'PAJAK') {
      const pRows = db
        .prepare(
          `SELECT p.*, t.tanggal, t.nomor_transaksi, t.uraian
           FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
           WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?
           ORDER BY t.tanggal ASC, p.id ASC`
        )
        .all(jenjangId, tahun) as any[];
      return res.json(mapStagePajakRows(pRows, stage, mode, bulan, tanggal, tahap1Closed).mappedLedger);
    }

    if (jenis === 'RINCIAN_OBJEK') {
      let extraSql = '';
      const params: any[] = [jenjangId, tahun];
      if (mode === 'HARIAN' && /^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
        extraSql = ' AND t.tanggal = ?';
        params.push(tanggal);
      } else if (mode === 'BULANAN' && /^\d{4}-\d{2}$/.test(bulan)) {
        extraSql = ' AND substr(t.tanggal, 1, 7) = ?';
        params.push(bulan);
      } else if (stage.tahap !== 'TAHUNAN') {
        extraSql = ' AND t.tanggal >= ? AND t.tanggal <= ?';
        params.push(stage.startIso, stage.endIso);
      }
      const rows = db
        .prepare(
          `SELECT k.kode_kategori, k.nama_kategori,
                  t.id as transaksi_id, t.tanggal, t.nomor_transaksi, t.uraian, t.nama_penerima, t.total_dibayar
           FROM kategori_belanja k
           JOIN transaksi t ON t.kategori_id = k.id
           WHERE t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ?${extraSql}
           ORDER BY k.kode_kategori ASC, t.tanggal ASC`
        )
        .all(...params);
      return res.json(rows);
    }

    const allRows = db
      .prepare('SELECT * FROM buku_kas WHERE jenis_buku = ? AND jenjang_id = ? AND tahun = ? ORDER BY tanggal ASC, id ASC')
      .all(jenis, jenjangId, tahun) as any[];
    res.json(mapStageKasBankRows(allRows, stage, mode, bulan, tanggal, tahap1Closed));
  });

  app.get('/api/buku-kas/bku-sheet', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const mode = (String(req.query.mode || 'TAHUNAN').toUpperCase() as 'TAHUNAN' | 'BULANAN' | 'HARIAN');
    const bulan = req.query.bulan ? String(req.query.bulan) : '';
    const tanggal = req.query.tanggal ? String(req.query.tanggal) : '';
    const tahap = normalizeReportTahap(req.query.tahap);
    res.json(buildBkuSheetData(db, mode, bulan, tanggal, jenjangId, tahun, tahap));
  });

  app.get('/api/buku-kas/pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const jenis = String(req.query.jenis || 'BKU') as 'BKU' | 'KAS' | 'BANK' | 'PAJAK';
    const mode = (String(req.query.mode || 'TAHUNAN').toUpperCase() as 'TAHUNAN' | 'BULANAN' | 'HARIAN');
    const bulan = req.query.bulan ? String(req.query.bulan) : '';
    const tanggal = req.query.tanggal ? String(req.query.tanggal) : '';
    const tahap = normalizeReportTahap(req.query.tahap);
    const stage = getTahapInfo(tahap, tahun);
    const titles: Record<string, string> = {
      BKU: 'Buku Kas Umum (BKU)',
      KAS: 'Buku Pembantu Kas Tunai',
      BANK: 'Buku Pembantu Bank',
      PAJAK: 'Buku Pembantu Pajak',
    };
    const buf = await generateBukuKasPdf(db, jenis, titles[jenis] || 'Buku Kas', undefined, mode, bulan, tanggal, jenjangId, tahun, tahap);
    const suffix = mode === 'TAHUNAN' ? stage.fileSuffix : '';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${jenis.replace(/[^A-Z0-9_]/gi, '')}_${tahun}${suffix}.pdf"`);
    res.send(buf);
  });

  // ==================== PERPAJAKAN ====================
  app.get('/api/pajak', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND t.tanggal >= ? AND t.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db
      .prepare(
        `SELECT p.*, t.nomor_transaksi, t.tanggal, t.uraian, t.nama_penerima
         FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id
         WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ${stageWhere}
         ORDER BY t.tanggal DESC, p.id DESC`
      )
      .all(...params);
    const configs = db.prepare('SELECT * FROM konfigurasi_pajak ORDER BY id ASC').all();
    res.json({ rows, configs });
  });

  app.put('/api/pajak/config/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const { nama_pajak, tarif_persen, keterangan, aktif } = req.body || {};
    db.prepare(
      `UPDATE konfigurasi_pajak SET nama_pajak = ?, tarif_persen = ?, keterangan = ?, aktif = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(nama_pajak, Number(tarif_persen), keterangan || '', aktif ? 1 : 0, id);
    logAudit(db, actor.id, 'UBAH_TARIF_PAJAK', 'konfigurasi_pajak', id, `Tarif ${nama_pajak} menjadi ${tarif_persen}%`, actor.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/pajak/config', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const { kode_pajak, nama_pajak, tarif_persen, keterangan } = req.body || {};
    try {
      const info = db
        .prepare('INSERT INTO konfigurasi_pajak (kode_pajak, nama_pajak, tarif_persen, keterangan, aktif) VALUES (?, ?, ?, ?, 1)')
        .run(kode_pajak, nama_pajak, Number(tarif_persen), keterangan || '');
      logAudit(db, actor.id, 'TAMBAH_TARIF_PAJAK', 'konfigurasi_pajak', Number(info.lastInsertRowid), `Tambah tarif ${nama_pajak}`, actor.jenjang_id);
      res.json({ id: info.lastInsertRowid });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  app.put('/api/pajak/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const { nomor_bukti_setor, tanggal_setor, status_pembayaran, file_bukti, tarif, dasar_pengenaan } = req.body || {};
    const existing = db
      .prepare('SELECT p.*, t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun FROM pajak p JOIN transaksi t ON t.id = p.transaksi_id WHERE p.id = ?')
      .get(id) as any;
    if (!existing) return res.status(404).json({ error: 'Data pajak tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, existing.trx_tahun || getTahunFromReq(req), existing.trx_tanggal, res, 'perubahan status pajak')) {
      return;
    }

    let safeFileBukti: string | null = existing.file_bukti ?? null;
    if (file_bukti !== undefined && String(file_bukti).trim() !== '') {
      const validated = validateSafeRelativeStoragePath(db, actor, String(file_bukti), existing.jenjang_id);
      if (!validated) {
        return res.status(403).json({ error: 'Path bukti setor pajak tidak valid atau di luar direktori lembaga.' });
      }
      safeFileBukti = validated;
    } else if (file_bukti === '') {
      safeFileBukti = '';
    }

    const newTarif = tarif !== undefined ? Number(tarif) : existing.tarif;
    const newDpp = dasar_pengenaan !== undefined ? Number(dasar_pengenaan) : existing.dasar_pengenaan;
    const newJumlah = Math.round((newDpp * newTarif) / 100);
    db.prepare(
      `UPDATE pajak SET dasar_pengenaan = ?, tarif = ?, jumlah_pajak = ?, nomor_bukti_setor = ?, tanggal_setor = ?, status_pembayaran = ?, file_bukti = ? WHERE id = ?`
    ).run(
      newDpp,
      newTarif,
      newJumlah,
      nomor_bukti_setor ?? existing.nomor_bukti_setor,
      tanggal_setor ?? existing.tanggal_setor,
      status_pembayaran ?? existing.status_pembayaran,
      safeFileBukti,
      id
    );
    logAudit(db, actor.id, 'UPDATE_PAJAK', 'pajak', id, `Status setor pajak ID ${id}: ${status_pembayaran}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/pajak/setor-massal', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const rawIds: unknown[] = Array.isArray(b.pajak_ids) ? b.pajak_ids : [];
    const uniqueIds = Array.from(
      new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
    );
    if (uniqueIds.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal satu baris pajak yang akan disetor massal.' });
    }
    const ntpn = String(b.nomor_bukti_setor || '').trim();
    if (!ntpn) {
      return res.status(400).json({ error: 'Kode NTPN / Nomor Bukti Setor wajib diisi.' });
    }
    const tanggalSetor = String(b.tanggal_setor || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggalSetor)) {
      return res.status(400).json({ error: 'Tanggal setor pajak tidak valid (format YYYY-MM-DD).' });
    }
    const rawFileBukti = String(b.file_bukti || '').trim();

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT p.id, p.jumlah_pajak, p.status_pembayaran,
                t.jenjang_id, t.tanggal as trx_tanggal, t.tahun as trx_tahun, t.status as trx_status
         FROM pajak p
         JOIN transaksi t ON t.id = p.transaksi_id
         WHERE p.id IN (${placeholders})`
      )
      .all(...uniqueIds) as Array<{
      id: number;
      jumlah_pajak: number;
      status_pembayaran: string;
      jenjang_id: number;
      trx_tanggal: string;
      trx_tahun: number;
      trx_status: string;
    }>;

    if (rows.length !== uniqueIds.length) {
      return res.status(404).json({ error: 'Sebagian data pajak tidak ditemukan.' });
    }
    for (const r of rows) {
      if (r.trx_status === 'DIBATALKAN') {
        return res.status(400).json({ error: `Pajak ID ${r.id} berasal dari transaksi yang sudah dibatalkan.` });
      }
      if (!assertRecordJenjang(actor, r.jenjang_id, res)) return;
      const targetYear = Number(r.trx_tahun || getTahunFromReq(req));
      if (!assertStageMutationAllowed(db, r.jenjang_id, targetYear, r.trx_tanggal, res, 'setor pajak massal')) {
        return;
      }
      if (!assertStageMutationAllowed(db, r.jenjang_id, targetYear, tanggalSetor, res, 'tanggal setor pajak massal')) {
        return;
      }
    }

    let fileBukti = '';
    if (rawFileBukti) {
      const validated = validateSafeRelativeStoragePath(db, actor, rawFileBukti, rows[0]?.jenjang_id);
      if (!validated) {
        return res.status(403).json({ error: 'Path bukti setor massal tidak valid atau di luar direktori lembaga.' });
      }
      fileBukti = validated;
    }

    const totalSetor = rows.reduce((s, r) => s + Number(r.jumlah_pajak || 0), 0);
    db.transaction(() => {
      const stmt = db.prepare(
        `UPDATE pajak
         SET status_pembayaran = 'SUDAH_SETOR',
             nomor_bukti_setor = ?,
             tanggal_setor = ?,
             file_bukti = CASE WHEN ? != '' THEN ? ELSE file_bukti END
         WHERE id = ?`
      );
      for (const r of rows) {
        stmt.run(ntpn, tanggalSetor, fileBukti, fileBukti, r.id);
      }
    })();

    const auditJenjang = rows[0]?.jenjang_id ?? actor.jenjang_id;
    logAudit(
      db,
      actor.id,
      'SETOR_PAJAK_MASSAL',
      'pajak',
      null,
      `Setor massal ${rows.length} pajak (NTPN: ${ntpn}, Tgl: ${tanggalSetor}, Total Rp ${totalSetor})`,
      auditJenjang
    );
    res.json({
      ok: true,
      settled_count: rows.length,
      updated_count: rows.length,
      total_setor: totalSetor,
      total_nominal: totalSetor,
      nomor_bukti_setor: ntpn,
      tanggal_setor: tanggalSetor,
    });
  });

  // ==================== DOKUMEN PENDUKUNG ====================
  app.get('/api/dokumen', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND t.tanggal >= ? AND t.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db
      .prepare(
        `SELECT d.*, t.nomor_transaksi, t.tanggal as tanggal_transaksi, t.uraian as uraian_transaksi
         FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id
         WHERE t.jenjang_id = ? AND t.tahun = ? ${stageWhere}
         ORDER BY d.id DESC`
      )
      .all(...params);
    res.json(rows);
  });

  app.post('/api/dokumen', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const { transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan } = req.body || {};
    if (!transaksi_id || !nama_file || !lokasi_file) {
      return res.status(400).json({ error: 'Transaksi dan file dokumen wajib diisi.' });
    }
    const trx = db.prepare('SELECT id, jenjang_id, tanggal, tahun FROM transaksi WHERE id = ?').get(Number(transaksi_id)) as
      | { id: number; jenjang_id: number; tanggal: string; tahun: number }
      | undefined;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, trx.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, trx.jenjang_id, trx.tahun || getTahunFromReq(req), trx.tanggal, res, 'pengunggahan dokumen pendukung')) {
      return;
    }

    const safeLokasi = validateSafeRelativeStoragePath(db, actor, String(lokasi_file), trx.jenjang_id);
    if (!safeLokasi) {
      return res.status(403).json({ error: 'Path file dokumen tidak valid atau di luar direktori lembaga.' });
    }

    const info = db
      .prepare(
        `INSERT INTO dokumen_pendukung (jenjang_id, transaksi_id, jenis_dokumen, nama_file, lokasi_file, keterangan, status_verifikasi)
         VALUES (?, ?, ?, ?, ?, ?, 'MENUNGGU')`
      )
      .run(trx.jenjang_id, trx.id, jenis_dokumen || 'NOTA_ASLI', String(nama_file), safeLokasi, String(keterangan || ''));

    db.prepare("UPDATE transaksi SET status_bukti = 'LENGKAP' WHERE id = ?").run(trx.id);
    logAudit(db, actor.id, 'UPLOAD_DOKUMEN', 'dokumen_pendukung', Number(info.lastInsertRowid), `Upload ${nama_file} utk transaksi ${trx.id}`, trx.jenjang_id);
    res.json({ id: info.lastInsertRowid });
  });

  app.put('/api/dokumen/:id/verifikasi', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT d.id, t.jenjang_id, t.tanggal, t.tahun FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id WHERE d.id = ?')
      .get(id) as { id: number; jenjang_id: number; tanggal: string; tahun: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'Dokumen pendukung tidak ditemukan.' });
    if (!assertRecordJenjang(actor, existing.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, existing.jenjang_id, existing.tahun || getTahunFromReq(req), existing.tanggal, res, 'verifikasi dokumen')) {
      return;
    }

    const { status_verifikasi } = req.body || {};
    db.prepare('UPDATE dokumen_pendukung SET status_verifikasi = ? WHERE id = ?').run(status_verifikasi, id);
    logAudit(db, actor.id, 'VERIFIKASI_DOKUMEN', 'dokumen_pendukung', id, `Status verifikasi: ${status_verifikasi}`, existing.jenjang_id);
    res.json({ ok: true });
  });

  app.delete('/api/dokumen/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const dok = db
      .prepare('SELECT d.transaksi_id, t.jenjang_id, t.tanggal, t.tahun FROM dokumen_pendukung d JOIN transaksi t ON t.id = d.transaksi_id WHERE d.id = ?')
      .get(id) as { transaksi_id: number; jenjang_id: number; tanggal: string; tahun: number } | undefined;
    if (!dok) return res.status(404).json({ error: 'Dokumen pendukung tidak ditemukan.' });
    if (!assertRecordJenjang(actor, dok.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, dok.jenjang_id, dok.tahun || getTahunFromReq(req), dok.tanggal, res, 'penghapusan dokumen')) {
      return;
    }

    db.prepare('DELETE FROM dokumen_pendukung WHERE id = ?').run(id);
    const rem = (db.prepare('SELECT COUNT(*) as c FROM dokumen_pendukung WHERE transaksi_id = ?').get(dok.transaksi_id) as { c: number }).c;
    if (rem === 0) {
      db.prepare("UPDATE transaksi SET status_bukti = 'BELUM_LENGKAP' WHERE id = ?").run(dok.transaksi_id);
    }
    logAudit(db, actor.id, 'HAPUS_DOKUMEN', 'dokumen_pendukung', id, `Menghapus dokumen ID ${id}`, dok.jenjang_id);
    res.json({ ok: true });
  });

  // ==================== PERSETUJUAN TRANSAKSI ====================
  app.get('/api/persetujuan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = req.query.tahap ? normalizeReportTahap(String(req.query.tahap)) : 'TAHUNAN';
    const stage = getTahapInfo(tahap, tahun);
    const params: any[] = [jenjangId, tahun];
    let stageWhere = '';
    if (stage.tahap !== 'TAHUNAN') {
      stageWhere = 'AND t.tanggal >= ? AND t.tanggal <= ?';
      params.push(stage.startIso, stage.endIso);
    }
    const rows = db
      .prepare(
        `SELECT t.*, k.nama_kategori,
                (SELECT COUNT(*) FROM dokumen_pendukung dp WHERE dp.transaksi_id = t.id) as jumlah_dokumen,
                (SELECT catatan FROM persetujuan p WHERE p.transaksi_id = t.id ORDER BY p.id DESC LIMIT 1) as catatan_terakhir
         FROM transaksi t LEFT JOIN kategori_belanja k ON k.id = t.kategori_id
         WHERE t.status != 'DIBATALKAN' AND t.jenjang_id = ? AND t.tahun = ? ${stageWhere}
         ORDER BY CASE t.status_persetujuan WHEN 'MENUNGGU' THEN 0 ELSE 1 END, t.tanggal DESC`
      )
      .all(...params);
    res.json(rows);
  });

  app.post('/api/persetujuan/:transaksiId', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'KEPALA_MADRASAH'], res)) return;
    const db = getDb();
    const transaksiId = Number(req.params.transaksiId);
    const trx = db.prepare('SELECT id, jenjang_id, tanggal, tahun FROM transaksi WHERE id = ?').get(transaksiId) as
      | { id: number; jenjang_id: number; tanggal: string; tahun: number }
      | undefined;
    if (!trx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    if (!assertRecordJenjang(actor, trx.jenjang_id, res)) return;
    if (!assertStageMutationAllowed(db, trx.jenjang_id, trx.tahun || getTahunFromReq(req), trx.tanggal, res, 'persetujuan transaksi')) {
      return;
    }

    const { status_persetujuan, catatan } = req.body || {};
    if (!['DISETUJUI', 'DITOLAK', 'REVISI'].includes(status_persetujuan)) {
      return res.status(400).json({ error: 'Status persetujuan tidak valid.' });
    }
    const mappedStatus = status_persetujuan === 'REVISI' ? 'MENUNGGU' : status_persetujuan;
    db.transaction(() => {
      db.prepare('INSERT INTO persetujuan (jenjang_id, transaksi_id, peninjau_id, status_persetujuan, catatan) VALUES (?, ?, ?, ?, ?)').run(
        trx.jenjang_id,
        transaksiId,
        actor.id,
        status_persetujuan,
        catatan || ''
      );
      db.prepare("UPDATE transaksi SET status_persetujuan = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
        mappedStatus,
        transaksiId
      );
      logAudit(db, actor.id, 'PERSETUJUAN_TRANSAKSI', 'transaksi', transaksiId, `${status_persetujuan}: ${catatan || '-'}`, trx.jenjang_id);
    })();
    res.json({ ok: true });
  });

  // ==================== LAPORAN & GENERATOR SPJ LENGKAP ====================
  app.get('/api/laporan/ringkasan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const periode = String(req.query.periode || 'TAHUNAN').toUpperCase();
    const filterValue = String(req.query.nilai || '');
    const tahap = normalizeReportTahap(
      req.query.tahap ? String(req.query.tahap) : undefined,
      periode,
      filterValue
    );
    const stage = getTahapInfo(tahap, tahun);

    let startMonth = '01';
    let endMonth = '12';
    let hasSubFilter = false;
    if (periode === 'TAHAP_1' || periode === 'TAHAP_2') {
      const st = getTahapInfo(periode, tahun);
      startMonth = st.startMonth;
      endMonth = st.endMonth;
      hasSubFilter = true;
    } else if (periode === 'TRIWULAN') {
      const map: Record<string, [string, string]> = {
        TW1: ['01', '03'],
        TW2: ['04', '06'],
        TW3: ['07', '09'],
        TW4: ['10', '12'],
      };
      const r = map[filterValue] || ['01', '12'];
      startMonth = r[0];
      endMonth = r[1];
      hasSubFilter = true;
    } else if (periode === 'SEMESTER' || stage.tahap !== 'TAHUNAN') {
      startMonth = stage.tahap === 'TAHAP_2' || filterValue === 'S2' ? '07' : '01';
      endMonth = stage.tahap === 'TAHAP_2' || filterValue === 'S2' ? '12' : '06';
      hasSubFilter = true;
    } else if (periode === 'BULAN' && /^\d{1,2}$/.test(filterValue)) {
      const m = filterValue.padStart(2, '0');
      startMonth = m;
      endMonth = m;
      hasSubFilter = true;
    }

    const trxDateCondition = hasSubFilter ? 'substr(t.tanggal, 6, 2) BETWEEN ? AND ?' : '1 = 1';
    const extraParams: string[] = hasSubFilter ? [startMonth, endMonth] : [];

    const rekapKategori = db
      .prepare(
        `SELECT k.kode_kategori, k.nama_kategori,
                COALESCE((SELECT SUM(a.jumlah_anggaran) FROM alokasi_anggaran a WHERE a.kategori_id = k.id AND a.jenjang_id = ? AND a.tahun = ?), 0) as anggaran,
                COALESCE((SELECT SUM(t.total_dibayar) FROM transaksi t WHERE t.kategori_id = k.id AND t.jenjang_id = ? AND t.tahun = ? AND t.jenis_transaksi = 'PENGELUARAN' AND t.status != 'DIBATALKAN' AND ${trxDateCondition}), 0) as realisasi
         FROM kategori_belanja k
         ORDER BY k.kode_kategori ASC`
      )
      .all(jenjangId, tahun, jenjangId, tahun, ...extraParams);

    const allPencairans = db
      .prepare("SELECT * FROM pencairan_dana WHERE status = 'DITERIMA' AND jenjang_id = ? AND tahun = ? ORDER BY tanggal_pencairan ASC")
      .all(jenjangId, tahun) as any[];
    const pencairans =
      periode === 'TAHUNAN' && stage.tahap === 'TAHUNAN'
        ? allPencairans
        : stage.tahap !== 'TAHUNAN' && (periode === 'TAHUNAN' || periode === 'SEMESTER')
          ? allPencairans.filter((p) => matchesPencairanStage(p, stage))
          : allPencairans.filter((p) => {
              const mm = String(p.tanggal_pencairan || '').slice(5, 7);
              return mm >= startMonth && mm <= endMonth;
            });

    const tahap1Closed = shouldZeroPriorStage(db, jenjangId, tahun);
    let saldoAwalTahap = 0;
    if (hasSubFilter && startMonth > '01') {
      if (tahap1Closed && startMonth >= '07') {
        if (startMonth > '07') {
          const priorEndMonth = String(Number(startMonth) - 1).padStart(2, '0');
          const priorBku = db
            .prepare(
              `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as net
               FROM buku_kas
               WHERE jenis_buku = 'BKU' AND jenjang_id = ? AND tahun = ? AND substr(tanggal, 6, 2) BETWEEN '07' AND ?`
            )
            .get(jenjangId, tahun, priorEndMonth) as { net: number } | undefined;
          saldoAwalTahap = Number(priorBku?.net || 0);
        } else {
          saldoAwalTahap = 0;
        }
      } else {
        const priorEndMonth = String(Number(startMonth) - 1).padStart(2, '0');
        const priorBku = db
          .prepare(
            `SELECT COALESCE(SUM(penerimaan), 0) - COALESCE(SUM(pengeluaran), 0) as net
             FROM buku_kas
             WHERE jenis_buku = 'BKU' AND jenjang_id = ? AND tahun = ? AND substr(tanggal, 6, 2) BETWEEN '01' AND ?`
          )
          .get(jenjangId, tahun, priorEndMonth) as { net: number } | undefined;
        saldoAwalTahap = Number(priorBku?.net || 0);
      }
    }

    const completeness = checkSpjCompleteness(db, jenjangId, tahun, tahap);
    res.json({
      tahun,
      tahap,
      tahapLabel: stage.label,
      saldoAwalTahap,
      rekapKategori,
      pencairans,
      completeness,
    });
  });

  app.get('/api/spj/completeness', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const tahap = normalizeReportTahap(req.query.tahap);
    res.json(checkSpjCompleteness(db, jenjangId, tahun, tahap));
  });

  // ==================== PENUTUP & ARSIP SPJ TAHAP 1 + MODE LPJ TAHAP 2 ====================
  app.get('/api/tahap-status', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const lifecycle = getTahapLifecycleStatus(db, jenjangId, tahun);
    res.json(lifecycle);
  });

  app.post('/api/tahap/tutup-arsipkan', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'BENDAHARA', 'KEPALA_MADRASAH'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const catatan = req.body?.catatan ? String(req.body.catatan) : undefined;
      const lifecycle = await closeAndArchiveTahap1(db, {
        jenjangId,
        tahun,
        actor,
        catatan,
      });
      res.json(lifecycle);
    } catch (e: any) {
      res.status(400).json({ error: e.message || 'Gagal menutup dan mengarsipkan SPJ Tahap 1.' });
    }
  });

  app.post('/api/tahap/buka-kembali', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const catatan = req.body?.catatan ? String(req.body.catatan) : undefined;
    const lifecycle = reopenTahap1(db, { jenjangId, tahun, actor, catatan });
    res.json(lifecycle);
  });

  app.get('/api/tahap/arsip-pdf', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const lifecycle = getTahapLifecycleStatus(db, jenjangId, tahun);
    const absPath = resolveSafeArsipAbsPath(lifecycle.tahap1.arsip_pdf_path);
    if (!absPath || !fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'File arsip PDF SPJ Tahap 1 belum tersedia.' });
    }
    const download = String(req.query.download || '') === '1';
    const fileName = path.basename(absPath);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${fileName}"`);
    res.sendFile(absPath);
  });

  app.get('/api/spj/cetak-lengkap-otomatis', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const format = String(req.query.format || 'pdf').toLowerCase();
      const download = String(req.query.download || '') === '1';

      if (format === 'word' || format === 'docx') {
        const buffer = await generateSpjWordDocx(db, { jenjangId, tahun, includeSptjm: true, tahap });
        const wordDir = path.join(STORAGE_DIR, 'exports', 'word');
        if (!fs.existsSync(wordDir)) fs.mkdirSync(wordDir, { recursive: true });
        const fileName = `SPJ_LENGKAP_${jKode}_${tahun}${stage.fileSuffix}_F4.docx`;
        fs.writeFileSync(path.join(wordDir, fileName), buffer);
        logAudit(db, actor.id, 'CETAK_1_KLIK_WORD', 'transaksi', null, `1-Klik Cetak Lengkap Word ${fileName}`, jenjangId);
        logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'SPJ_LENGKAP_WORD', format: 'DOCX', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(buffer);
      }

      const { buffer } = await generateSpjLengkapPdf(db, { jenjangId, tahun, includeSptjm: true, tahap });
      const pdfDir = path.join(STORAGE_DIR, 'exports', 'pdf');
      if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir, { recursive: true });
      const fileName = `SPJ_LENGKAP_${jKode}_${tahun}${stage.fileSuffix}.pdf`;
      fs.writeFileSync(path.join(pdfDir, fileName), buffer);
      logAudit(db, actor.id, 'CETAK_1_KLIK_PDF', 'transaksi', null, `1-Klik Cetak Lengkap PDF ${fileName}`, jenjangId);
      logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'SPJ_LENGKAP_PDF', format: 'PDF', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${fileName}"`);
      return res.send(buffer);
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/spj/generate-pdf', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const { sections, includeSptjm, groupBy } = req.body || {};
      const tahap = normalizeReportTahap(req.body?.tahap ?? req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const { buffer } = await generateSpjLengkapPdf(db, { sections, includeSptjm, groupBy, jenjangId, tahun, tahap });
      const fileName = `SPJ_LENGKAP_${jKode}_${tahun}${stage.fileSuffix}.pdf`;
      const pdfDir = path.join(STORAGE_DIR, 'exports', 'pdf');
      if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir, { recursive: true });
      fs.writeFileSync(path.join(pdfDir, fileName), buffer);
      logAudit(db, actor.id, 'GENERATE_SPJ_PDF', 'transaksi', null, `Generate ${fileName}`, jenjangId);
      logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'SPJ_KUSTOM_PDF', format: 'PDF', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/spj/generate-excel', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(
        req.query.tahap ? String(req.query.tahap) : undefined,
        req.query.periode ? String(req.query.periode) : undefined,
        req.query.nilai ? String(req.query.nilai) : undefined
      );
      const stage = getTahapInfo(tahap, tahun);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const buffer = await generateRekapExcel(db, jenjangId, tahun, tahap);
      const fileName = `REKAP_SPJ_${jKode}_${tahun}${stage.fileSuffix}.xlsx`;
      const excelDir = path.join(STORAGE_DIR, 'exports', 'excel');
      if (!fs.existsSync(excelDir)) fs.mkdirSync(excelDir, { recursive: true });
      fs.writeFileSync(path.join(excelDir, fileName), buffer);
      logAudit(db, actor.id, 'EXPORT_EXCEL', 'transaksi', null, `Export ${fileName}`, jenjangId);
      logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'REKAP_SPJ_EXCEL', format: 'XLSX', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/spj/generate-word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const { sections, includeSptjm } = req.body || {};
      const tahap = normalizeReportTahap(req.body?.tahap ?? req.query.tahap);
      const stage = getTahapInfo(tahap, tahun);
      const buffer = await generateSpjWordDocx(db, { sections, includeSptjm, jenjangId, tahun, tahap });
      const wordDir = path.join(STORAGE_DIR, 'exports', 'word');
      if (!fs.existsSync(wordDir)) fs.mkdirSync(wordDir, { recursive: true });
      const fileName = `SPJ_LENGKAP_${jKode}_${tahun}${stage.fileSuffix}_F4.docx`;
      const outPath = path.join(wordDir, fileName);
      fs.writeFileSync(outPath, buffer);
      logAudit(db, actor.id, 'EXPORT_WORD', 'transaksi', null, `Export ${fileName}`, jenjangId);
      logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'SPJ_KUSTOM_WORD', format: 'DOCX', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/spj/generate-word', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    try {
      const db = getDb();
      const tahun = getTahunFromReq(req);
      const tahap = normalizeReportTahap(
        req.query.tahap ? String(req.query.tahap) : undefined,
        req.query.periode ? String(req.query.periode) : undefined,
        req.query.nilai ? String(req.query.nilai) : undefined
      );
      const stage = getTahapInfo(tahap, tahun);
      const jRow = db.prepare('SELECT kode FROM jenjang WHERE id = ?').get(jenjangId) as { kode: string } | undefined;
      const jKode = String(jRow?.kode || `J${jenjangId}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const buffer = await generateSpjWordDocx(db, { jenjangId, tahun, tahap });
      const wordDir = path.join(STORAGE_DIR, 'exports', 'word');
      if (!fs.existsSync(wordDir)) fs.mkdirSync(wordDir, { recursive: true });
      const fileName = `SPJ_LENGKAP_${jKode}_${tahun}${stage.fileSuffix}_F4.docx`;
      const outPath = path.join(wordDir, fileName);
      fs.writeFileSync(outPath, buffer);
      logAudit(db, actor.id, 'EXPORT_WORD', 'transaksi', null, `Export ${fileName}`, jenjangId);
      logPrintEvent(db, { jenjangId, tahun, tahap, jenisLaporan: 'SPJ_LENGKAP_WORD', format: 'DOCX', namaFile: fileName, actorId: actor.id, actorNama: actor.nama });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // ==================== RIWAYAT PENCETAKAN LPJ ====================
  app.get('/api/print-log', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const rows = db
      .prepare(
        `SELECT * FROM print_log
         WHERE jenjang_id = ? AND tahun = ?
         ORDER BY datetime(created_at) DESC, id DESC
         LIMIT 200`
      )
      .all(jenjangId, tahun);
    res.json({ rows, tahun, jenjangId });
  });

  app.post('/api/print-log', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const jenjangId = resolveAuthorizedJenjangId(req, res, actor);
    if (!jenjangId) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const { tahap, jenis_laporan, format, nama_file } = req.body || {};
    logPrintEvent(db, {
      jenjangId,
      tahun,
      tahap: String(tahap || 'TAHUNAN'),
      jenisLaporan: String(jenis_laporan || 'CETAK_LAPORAN').slice(0, 100),
      format: String(format || 'PDF').slice(0, 16),
      namaFile: String(nama_file || '').slice(0, 180),
      actorId: actor.id,
      actorNama: actor.nama,
    });
    res.json({ ok: true });
  });

  // ==================== BACKUP & RESTORE ====================
  app.get('/api/backup', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const logs =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? db.prepare('SELECT * FROM backup_log ORDER BY id DESC').all()
        : db.prepare('SELECT * FROM backup_log WHERE jenjang_id = ? OR created_by = ? ORDER BY id DESC').all(actor.jenjang_id, actor.id);
    res.json({ logs, dbPath: DB_PATH, backupDir: path.join(STORAGE_DIR, 'backups') });
  });

  app.post('/api/backup/create', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    try {
      const db = getDb();
      const targetJenjangId = actor.role === 'SUPER_ADMIN_YAYASAN' ? (req.body?.jenjang_id ? Number(req.body.jenjang_id) : null) : actor.jenjang_id;
      const jenis = req.body?.jenis === 'OTOMATIS' ? 'OTOMATIS' : 'MANUAL';
      const defaultBackupDir = path.resolve(STORAGE_DIR, 'backups');
      const customSub = req.body?.lokasi_tujuan ? String(req.body.lokasi_tujuan).trim() : '';
      let targetDir = defaultBackupDir;
      if (customSub) {
        const resolved = path.resolve(defaultBackupDir, customSub.replace(/^backups[\\/]/i, ''));
        if (resolved.startsWith(defaultBackupDir + path.sep) && fs.existsSync(resolved)) {
          targetDir = resolved;
        }
      }
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `BACKUP_SPJ_2026_${stamp}.zip`;
      const destZip = path.resolve(targetDir, fileName);
      if (!destZip.startsWith(targetDir + path.sep)) {
        return res.status(400).json({ error: 'Nama/lokasi file backup tidak valid.' });
      }

      const tempDbCopy = path.join(defaultBackupDir, `_tmp_${stamp}.db`);
      await db.backup(tempDbCopy);

      await new Promise<void>((resolve, reject) => {
        const output = fs.createWriteStream(destZip);
        const archive = new ZipArchive({ zlib: { level: 9 } });
        output.on('close', () => resolve());
        archive.on('error', reject);
        archive.pipe(output);

        archive.file(tempDbCopy, { name: 'spj_miftahul_ulum_2026.db' });
        for (const folder of ['bukti_transaksi', 'nota', 'kwitansi', 'dokumentasi', 'logo', 'kop_surat', 'berkas_guru', 'berkas_siswa', 'pajak', 'yayasan_dokumen', 'exports', 'arsip_spj']) {
          const full = path.join(STORAGE_DIR, folder);
          if (fs.existsSync(full)) {
            archive.directory(full, `storage/${folder}`);
          }
        }
        archive.finalize();
      });

      if (fs.existsSync(tempDbCopy)) fs.unlinkSync(tempDbCopy);
      const stats = fs.statSync(destZip);

      const bkInfo = db.prepare(
        `INSERT INTO backup_log (jenjang_id, created_by, nama_file, lokasi_file, ukuran_bytes, jenis_backup, keterangan, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'BERHASIL')`
      ).run(targetJenjangId, actor.id, fileName, destZip, stats.size, jenis, req.body?.keterangan || 'Backup lengkap database & lampiran');
      const backupId = Number(bkInfo.lastInsertRowid);

      logAudit(db, actor.id, 'BACKUP_DATABASE', 'backup_log', backupId, `Membuat backup ${fileName}`, targetJenjangId);
      res.json({ id: backupId, nama_file: fileName, lokasi_file: destZip, ukuran_bytes: stats.size });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/backup/download/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const row = db.prepare('SELECT * FROM backup_log WHERE id = ?').get(Number(req.params.id)) as any;
    if (!row || !row.lokasi_file) return res.status(404).json({ error: 'File backup tidak ditemukan.' });
    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      const owns = row.created_by === actor.id || (row.jenjang_id && actor.allowed_jenjang_ids.includes(Number(row.jenjang_id)));
      if (!owns) return res.status(403).json({ error: 'Anda tidak berwenang mengunduh backup ini.' });
    }
    const resolved = path.resolve(row.lokasi_file);
    if (!resolved.startsWith(path.resolve(STORAGE_DIR) + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'File backup tidak ditemukan.' });
    }
    res.download(resolved, path.basename(row.nama_file || 'backup.zip'));
  });

  app.delete('/api/backup/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM backup_log WHERE id = ?').get(id) as any;
    if (!row) return res.status(404).json({ error: 'Riwayat backup tidak ditemukan.' });
    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      const owns = row.created_by === actor.id || (row.jenjang_id && actor.allowed_jenjang_ids.includes(Number(row.jenjang_id)));
      if (!owns) return res.status(403).json({ error: 'Anda tidak berwenang menghapus backup ini.' });
    }
    if (row.lokasi_file) {
      const resolved = path.resolve(row.lokasi_file);
      if (resolved.startsWith(path.resolve(STORAGE_DIR) + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // ignore unlink errors
        }
      }
    }
    db.prepare('DELETE FROM backup_log WHERE id = ?').run(id);
    logAudit(db, actor.id, 'HAPUS_BACKUP', 'backup_log', id, `Menghapus riwayat backup ID ${id}`, row.jenjang_id ?? actor.jenjang_id);
    res.json({ ok: true });
  });

  app.post('/api/backup/restore', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;

    backupUpload.single('backup')(req, res, (uploadErr: any) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Gagal mengunggah file backup.' });
      }
      const stagingDbPath = path.join(os.tmpdir(), `spj_staging_restore_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.db`);
      try {
        if (!req.file) return res.status(400).json({ error: 'File backup (.zip atau .db) tidak diunggah.' });
        const ext = path.extname(req.file.originalname).toLowerCase();

        let repairedIndexes = false;
        let salvagedTables: string[] = [];
        if (ext === '.zip') {
          const zip = new AdmZip(req.file.path);
          const entries = zip.getEntries();
          if (entries.length > 2500) {
            return res.status(400).json({ error: 'Arsip ZIP melebihi batas maksimal 2500 entri.' });
          }
          let totalUncompressed = 0;
          const safeStorageEntries: Array<{ entry: AdmZip.IZipEntry; dest: string }> = [];
          const resolvedStorage = path.resolve(STORAGE_DIR);

          for (const entry of entries) {
            const rawName = String(entry.entryName || '').replace(/\\/g, '/');
            if (!rawName || rawName.includes('..') || path.isAbsolute(rawName) || rawName.includes('\0')) {
              return res.status(400).json({ error: `Path arsip tidak aman: ${rawName}` });
            }
            const declaredSize = Number(entry.header?.size || 0);
            if (declaredSize > 100 * 1024 * 1024) {
              return res.status(400).json({ error: `Entri arsip terlalu besar: ${rawName}` });
            }
            totalUncompressed += Math.max(0, declaredSize);
            if (totalUncompressed > 250 * 1024 * 1024) {
              return res.status(400).json({ error: 'Total ukuran arsip setelah ekstrak melebihi batas 250 MB.' });
            }
            if (rawName.startsWith('storage/') && !entry.isDirectory) {
              const rel = rawName.replace(/^storage\//, '');
              const unixMode = (Number(entry.header?.attr || 0) >>> 16) & 0o170000;
              if (unixMode === 0o120000) {
                logAudit(getDb(), actor.id, 'RESTORE_DITOLAK', 'backup_log', null, `Symlink dalam backup ditolak: ${rawName}`, null);
                return res.status(400).json({ error: `Arsip backup berisi symlink yang tidak diizinkan: ${rawName}` });
              }
              if (isBlockedStoragePath(rel)) {
                logAudit(getDb(), actor.id, 'RESTORE_DITOLAK', 'backup_log', null, `File terlarang dalam backup ditolak: ${rawName}`, null);
                return res.status(400).json({ error: `Arsip backup berisi file berisiko yang tidak diizinkan: ${rel}` });
              }
              const dest = path.resolve(resolvedStorage, rel);
              if (dest.startsWith(resolvedStorage + path.sep)) {
                safeStorageEntries.push({ entry, dest });
              }
            }
          }

          const dbEntry = entries.find((e) => !e.isDirectory && e.entryName.replace(/\\/g, '/').endsWith('spj_miftahul_ulum_2026.db'));
          if (!dbEntry) return res.status(400).json({ error: 'Arsip ZIP tidak berisi spj_miftahul_ulum_2026.db.' });

          fs.writeFileSync(stagingDbPath, dbEntry.getData());
          const integrity = verifyStagingSqliteIntegrity(stagingDbPath);
          if (!integrity.ok) {
            return res.status(400).json({ error: integrity.error || 'Database backup tidak valid.' });
          }
          repairedIndexes = Boolean(integrity.repairedIndexes);
          salvagedTables = integrity.salvagedTables || [];

          const currentDb = getDb();
          const safetyStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const safetyDir = path.resolve(STORAGE_DIR, 'backups');
          if (!fs.existsSync(safetyDir)) fs.mkdirSync(safetyDir, { recursive: true });
          const safetyPath = path.join(safetyDir, `pre_restore_${safetyStamp}.db`);
          if (fs.existsSync(DB_PATH)) {
            fs.copyFileSync(DB_PATH, safetyPath);
          }
          currentDb.close();
          for (const sidecar of [`${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
            if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
          }
          fs.copyFileSync(stagingDbPath, DB_PATH);

          for (const item of safeStorageEntries) {
            const dir = path.dirname(item.dest);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(item.dest, item.entry.getData());
          }
          reloadDb();
        } else if (ext === '.db') {
          fs.copyFileSync(req.file.path, stagingDbPath);
          const integrity = verifyStagingSqliteIntegrity(stagingDbPath);
          if (!integrity.ok) {
            return res.status(400).json({ error: integrity.error || 'Database backup tidak valid.' });
          }
          repairedIndexes = Boolean(integrity.repairedIndexes);
          salvagedTables = integrity.salvagedTables || [];
          const currentDb = getDb();
          const safetyStamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const safetyDir = path.resolve(STORAGE_DIR, 'backups');
          if (!fs.existsSync(safetyDir)) fs.mkdirSync(safetyDir, { recursive: true });
          const safetyPath = path.join(safetyDir, `pre_restore_${safetyStamp}.db`);
          if (fs.existsSync(DB_PATH)) {
            fs.copyFileSync(DB_PATH, safetyPath);
          }
          currentDb.close();
          for (const sidecar of [`${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
            if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
          }
          fs.copyFileSync(stagingDbPath, DB_PATH);
          reloadDb();
        } else {
          return res.status(400).json({ error: 'Format file harus .zip atau .db' });
        }

        const db = getDb();
        ensureAllSkUstadz(db);
        const jenjangRows = db.prepare('SELECT id FROM jenjang ORDER BY id').all() as Array<{ id: number }>;
        const tahunSet = new Set<number>([2026]);
        try {
          for (const y of db.prepare('SELECT tahun FROM tahun_anggaran').all() as Array<{ tahun: number }>) {
            if (Number.isInteger(Number(y.tahun))) tahunSet.add(Number(y.tahun));
          }
        } catch {
          // fallback to 2026
        }
        for (const j of jenjangRows) {
          for (const t of tahunSet) {
            try {
              ensureAllSkLembaga(db, j.id, t);
            } catch {
              // skip unit without complete profile
            }
          }
        }
        if (salvagedTables.some((t) => t.toLowerCase() === 'buku_kas')) {
          for (const j of jenjangRows) {
            for (const t of tahunSet) {
              try {
                rebuildBukuKas(db, j.id, t);
              } catch {
                // ignore
              }
            }
          }
        }

        const notes: string[] = [];
        if (repairedIndexes) notes.push('indeks sekunder diperbaiki otomatis');
        if (salvagedTables.length > 0) notes.push(`tabel otomatis dibangun ulang: ${salvagedTables.join(', ')}`);
        const auditSuffix = notes.length > 0 ? ` (${notes.join('; ')})` : '';
        logAudit(db, actor.id, 'RESTORE_DATABASE', 'backup_log', null, `Restore dari ${req.file.originalname}${auditSuffix}`, null);

        let message = 'Database dan lampiran berhasil dipulihkan.';
        if (salvagedTables.length > 0) {
          message = `Database dan lampiran berhasil dipulihkan! Seluruh transaksi, kas, pagu, siswa, guru, dan data utama tetap utuh. Tabel ${salvagedTables.join(', ')} pada file backup rusak sehingga dibangun ulang otomatis (mohon periksa kembali SK Bendahara/Operator jika sebelumnya pernah diedit manual).`;
        } else if (repairedIndexes) {
          message =
            'Database dan lampiran berhasil dipulihkan. Indeks sekunder SQLite pada file backup yang sempat tidak sinkron telah diperbaiki otomatis.';
        }
        res.json({ ok: true, repairedIndexes, salvagedTables, message });
      } catch (e: any) {
        res.status(500).json({ error: e.message || 'Gagal memulihkan database.' });
      } finally {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          try {
            fs.unlinkSync(req.file.path);
          } catch {
            // ignore
          }
        }
        for (const p of [stagingDbPath, `${stagingDbPath}-wal`, `${stagingDbPath}-shm`]) {
          if (fs.existsSync(p)) {
            try {
              fs.unlinkSync(p);
            } catch {
              // ignore
            }
          }
        }
      }
    });
  });

  app.post('/api/backup/repair-db', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor || !requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const backupDir = path.join(STORAGE_DIR, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = Date.now();
    const safetyBackup = path.join(backupDir, `pre_manual_repair_${stamp}.db`);
    const stagingPath = `${DB_PATH}.manual_repair_${stamp}`;
    try {
      const currentDb = getDb();
      try {
        currentDb.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore if WAL corrupt
      }
      currentDb.close();

      fs.copyFileSync(DB_PATH, safetyBackup);
      fs.copyFileSync(DB_PATH, stagingPath);
      if (fs.existsSync(`${DB_PATH}-wal`)) fs.copyFileSync(`${DB_PATH}-wal`, `${stagingPath}-wal`);
      if (fs.existsSync(`${DB_PATH}-shm`)) fs.copyFileSync(`${DB_PATH}-shm`, `${stagingPath}-shm`);

      const integrity = verifyStagingSqliteIntegrity(stagingPath);
      if (!integrity.ok) {
        reloadDb();
        return res.status(400).json({ error: integrity.error || 'Database tidak dapat diperbaiki otomatis.' });
      }

      for (const sidecar of [`${DB_PATH}-wal`, `${DB_PATH}-shm`]) {
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      }
      fs.copyFileSync(stagingPath, DB_PATH);
      const db = reloadDb();

      ensureAllSkUstadz(db);
      const jenjangRows = db.prepare('SELECT id FROM jenjang ORDER BY id').all() as Array<{ id: number }>;
      const tahunSet = new Set<number>([2026]);
      try {
        for (const y of db.prepare('SELECT tahun FROM tahun_anggaran').all() as Array<{ tahun: number }>) {
          if (Number.isInteger(Number(y.tahun))) tahunSet.add(Number(y.tahun));
        }
      } catch {
        // fallback 2026
      }
      for (const j of jenjangRows) {
        for (const t of tahunSet) {
          try {
            ensureAllSkLembaga(db, j.id, t);
          } catch {
            // ignore
          }
        }
      }
      if ((integrity.salvagedTables || []).some((t) => t.toLowerCase() === 'buku_kas')) {
        for (const j of jenjangRows) {
          for (const t of tahunSet) {
            try {
              rebuildBukuKas(db, j.id, t);
            } catch {
              // ignore
            }
          }
        }
      }

      const salvaged = integrity.salvagedTables || [];
      logAudit(
        db,
        actor.id,
        'REPAIR_DATABASE',
        'backup_log',
        null,
        `Perbaikan otomatis database (repairedIndexes=${Boolean(integrity.repairedIndexes)}, salvaged=${salvaged.join(',') || '-'})`,
        null
      );

      res.json({
        ok: true,
        repairedIndexes: Boolean(integrity.repairedIndexes),
        salvagedTables: salvaged,
        safetyBackup: path.basename(safetyBackup),
        message:
          salvaged.length > 0
            ? `Database berhasil diperbaiki! Seluruh data utama utuh. Tabel rusak yang dibangun ulang otomatis: ${salvaged.join(', ')}.`
            : integrity.repairedIndexes
              ? 'Database berhasil diperbaiki dan seluruh indeks SQLite telah dibangun ulang dengan aman.'
              : 'Database sehat (PRAGMA integrity_check: ok). Tidak ditemukan kerusakan.',
      });
    } catch (e: any) {
      try {
        reloadDb();
      } catch {
        // ignore
      }
      res.status(500).json({ error: e?.message || 'Gagal memperbaiki database.' });
    } finally {
      for (const p of [stagingPath, `${stagingPath}-wal`, `${stagingPath}-shm`]) {
        if (fs.existsSync(p)) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore
          }
        }
      }
    }
  });

  // ==================== PENGATURAN NOMOR & AUDIT LOG ====================
  app.get('/api/pengaturan', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN'], res)) return;
    const db = getDb();
    const nomor = db.prepare('SELECT * FROM pengaturan_nomor ORDER BY id ASC').all();
    const audit =
      actor.role === 'SUPER_ADMIN_YAYASAN'
        ? db
            .prepare(
              `SELECT a.*, u.nama as nama_pengguna, u.username
               FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id
               ORDER BY a.id DESC LIMIT 200`
            )
            .all()
        : db
            .prepare(
              `SELECT a.*, u.nama as nama_pengguna, u.username
               FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id
               WHERE a.jenjang_id = ? OR (a.jenjang_id IS NULL AND u.jenjang_id = ?)
               ORDER BY a.id DESC LIMIT 200`
            )
            .all(actor.jenjang_id, actor.jenjang_id);
    res.json({ nomor, audit });
  });

  app.put('/api/pengaturan/nomor/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const { prefix, format_nomor, nomor_terakhir, tahun } = req.body || {};
    db.prepare('UPDATE pengaturan_nomor SET prefix = ?, format_nomor = ?, nomor_terakhir = ?, tahun = ? WHERE id = ?').run(
      prefix,
      format_nomor,
      Number(nomor_terakhir || 0),
      Number(tahun || 2026),
      id
    );
    logAudit(db, actor.id, 'UBAH_PENOMORAN', 'pengaturan_nomor', id, `Format nomor ${prefix} diperbarui`, null);
    res.json({ ok: true });
  });

  // ==================== DOWNLOAD FULL LATEST APPLICATION PACKAGE (DESKTOP WINDOWS + WEB OFFLINE) ====================
  const getLatestMtimeMs = (targetPath: string): number => {
    if (!fs.existsSync(targetPath)) return 0;
    const stat = fs.statSync(targetPath);
    if (!stat.isDirectory()) return stat.mtimeMs;
    let latest = stat.mtimeMs;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-server') continue;
      const full = path.join(targetPath, entry.name);
      const m = getLatestMtimeMs(full);
      if (m > latest) latest = m;
    }
    return latest;
  };

  const ensureFreshDesktopBuild = () => {
    const serverBundlePath = path.join(APP_ROOT, 'dist-server', 'server.mjs');
    const clientIndexPath = path.join(APP_ROOT, 'dist', 'index.html');
    const esbuildBin = path.join(APP_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
    const viteBin = path.join(APP_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
    if (!fs.existsSync(esbuildBin) || !fs.existsSync(viteBin)) return;

    const serverBundleMtime = fs.existsSync(serverBundlePath) ? fs.statSync(serverBundlePath).mtimeMs : 0;
    const clientIndexMtime = fs.existsSync(clientIndexPath) ? fs.statSync(clientIndexPath).mtimeMs : 0;
    const latestServerSrc = Math.max(
      getLatestMtimeMs(path.join(APP_ROOT, 'server.ts')),
      getLatestMtimeMs(path.join(APP_ROOT, 'server'))
    );
    const latestClientSrc = Math.max(
      getLatestMtimeMs(path.join(APP_ROOT, 'index.html')),
      getLatestMtimeMs(path.join(APP_ROOT, 'src'))
    );

    if (serverBundleMtime < latestServerSrc || clientIndexMtime < latestClientSrc) {
      try {
        execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
          cwd: APP_ROOT,
          stdio: 'pipe',
          timeout: 120000,
        });
      } catch (err) {
        console.warn('[desktop-package] Gagal rebuild otomatis sebelum ZIP:', err);
      }
    }
  };

  app.get('/api/desktop-package/download', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    if (!fs.existsSync(APP_ROOT)) {
      return res.status(404).json({ error: 'Folder aplikasi belum tersedia.' });
    }
    ensureFreshDesktopBuild();
    const updateOnly = String(req.query.updateOnly || '') === '1';
    try {
      getDb().pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // ignore checkpoint issues
    }
    const filename = updateOnly
      ? 'SPJ_MIFTAHUL_ULUM_UPDATE_TERBARU_DATA_AMAN.zip'
      : 'SPJ_MIFTAHUL_ULUM_LENGKAP_TERBARU.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('error', (err: Error) => res.status(500).end(err.message));
    archive.pipe(res);

    const ignoreList = [
      '**/node_modules/**',
      'node_modules/**',
      '**/.git/**',
      '.git/**',
      '**/.aistudio/**',
      '.aistudio/**',
      '**/__pycache__/**',
      '**/*.pyc',
      '**/storage/backups/_tmp_*',
      '**/*.db-wal',
      '**/*.db-shm',
      'SPJ_MIFTAHUL_ULUM/venv/**',
      'SPJ_MIFTAHUL_ULUM/dist/**',
      'SPJ_MIFTAHUL_ULUM/build/**',
    ];
    if (updateOnly) {
      ignoreList.push('SPJ_MIFTAHUL_ULUM/storage/**', 'storage/**');
    }

    const rootEntries = [
      'server.ts',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'metadata.json',
      '.env.example',
      'JALANKAN_APLIKASI_TERBARU.bat',
      'BUAT_SHORTCUT_DESKTOP.vbs',
      'PANDUAN_UPDATE_DAN_JALANKAN.txt',
      'INSTALL_SERVER_INDUK.bat',
      'JALANKAN_SERVER_INDUK.bat',
      'PASANG_AUTOSTART_WINDOWS.bat',
      'install_and_start_server.sh',
      'PANDUAN_SERVER_MULTI_KLIEN.txt',
    ];
    for (const file of rootEntries) {
      const full = path.join(APP_ROOT, file);
      if (fs.existsSync(full)) {
        archive.file(full, { name: file });
      }
    }

    // Ship conflict-free runtime package.json so Windows npm install never hits vite/esbuild/node-gyp failures
    const rawPkgPath = path.join(APP_ROOT, 'package.json');
    if (fs.existsSync(rawPkgPath)) {
      archive.file(rawPkgPath, { name: 'package.dev.json' });
      try {
        const parsedPkg = JSON.parse(fs.readFileSync(rawPkgPath, 'utf-8'));
        const allDeps = parsedPkg.dependencies || {};
        const runtimeKeys = [
          'adm-zip',
          'archiver',
          'bcryptjs',
          'docx',
          'dotenv',
          'exceljs',
          'express',
          'multer',
          'pdf-lib',
          'pdfkit',
          'qrcode',
        ];
        const runtimeDeps: Record<string, string> = {};
        for (const k of runtimeKeys) {
          if (allDeps[k]) runtimeDeps[k] = allDeps[k];
        }
        const runtimePkg = {
          name: 'spj-bos-miftahul-ulum-server',
          private: true,
          version: '2026.2.0',
          type: 'module',
          scripts: {
            start: 'node dist-server/server.mjs',
            dev: 'tsx server.ts',
          },
          dependencies: runtimeDeps,
          optionalDependencies: {
            'better-sqlite3': allDeps['better-sqlite3'] || '^13.2.0',
          },
        };
        archive.append(JSON.stringify(runtimePkg, null, 2), { name: 'package.json' });
      } catch {
        archive.file(rawPkgPath, { name: 'package.json' });
      }
    }

    for (const dirName of ['dist', 'dist-server', 'server', 'src', 'public', 'SPJ_MIFTAHUL_ULUM']) {
      const fullDir = path.join(APP_ROOT, dirName);
      if (fs.existsSync(fullDir)) {
        archive.glob(`${dirName}/**/*`, {
          cwd: APP_ROOT,
          ignore: ignoreList,
          dot: false,
        });
      }
    }

    archive.finalize();
  });

  // ==================== LAN SERVER INFO & QR CODE UNTUK BANYAK KLIEN (KOMPUTER / HP) ====================
  const getServerLanInfo = () => {
    const nets = os.networkInterfaces();
    const interfaces: Array<{ name: string; address: string; url: string; priority: number }> = [];
    for (const [name, list] of Object.entries(nets)) {
      for (const info of list || []) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          const addr = info.address;
          let priority = 3;
          if (/^192\.168\./.test(addr)) priority = 1;
          else if (/^10\./.test(addr) || /^172\.(1[6-9]|2\d|3[01])\./.test(addr)) priority = 2;
          interfaces.push({
            name,
            address: addr,
            url: `http://${addr}:${PORT}`,
            priority,
          });
        }
      }
    }
    interfaces.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
    return {
      hostname: os.hostname(),
      port: PORT,
      platform: process.platform,
      nodeVersion: process.version,
      storageDir: STORAGE_DIR,
      dbPath: DB_PATH,
      localUrl: `http://localhost:${PORT}`,
      interfaces: interfaces.map(({ name, address, url }) => ({ name, address, url })),
    };
  };

  app.get('/api/server-info', async (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const info = getServerLanInfo();
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const reqHostUrl = req.get('host') ? `${req.protocol}://${req.get('host')}` : '';
    const primaryUrl = info.interfaces[0]?.url || originHeader || reqHostUrl || info.localUrl;
    let qrDataUrl = '';
    try {
      qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 240, margin: 1 });
    } catch {
      qrDataUrl = '';
    }
    res.json({
      ...info,
      primaryUrl,
      qrDataUrl,
    });
  });

  registerExtraRoutes(app);
  registerArkasRoutes(app);
  registerArkasImportRoutes(app);
  registerYayasanRoutes(app);
  registerAkademikRoutes(app);
  registerIuranRoutes(app);
  registerPenilaianRoutes(app);
  registerInputCepatRoutes(app);
  registerKartuPelajarRoutes(app);
  registerTahunAjaranWizardRoutes(app);
  registerKasTerpaduRoutes(app);
  registerSuratRoutes(app);
  registerJadwalMengajarRoutes(app);

  // Never let unmatched /api/* requests fall through to Vite or SPA index.html (<!doctype html>)
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `Endpoint API tidak ditemukan: ${req.method} ${req.originalUrl}`,
    });
  });

  app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    const status = Number(err?.status || err?.statusCode) >= 400 ? Number(err.status || err.statusCode) : 500;
    res.status(status).json({ error: err?.message || 'Terjadi kesalahan pada server API.' });
  });

  // Vite middleware in dev or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    app.use((req, res, next) => {
      const p = (() => {
        try {
          return decodeURIComponent(req.path || '').toLowerCase();
        } catch {
          return (req.path || '').toLowerCase();
        }
      })();
      if (
        p.startsWith('/server/') ||
        p === '/server.ts' ||
        p === '/server.js' ||
        p.startsWith('/spj_miftahul_ulum') ||
        p.startsWith('/.env') ||
        p.startsWith('/.git') ||
        p.startsWith('/backups') ||
        /\.(db|db-wal|db-shm|sqlite|sqlite3|zip|bat|cmd|ps1|sh|pem|key)$/.test(p)
      ) {
        return res.status(403).json({ error: 'Akses langsung ke file server, database, backup, atau konfigurasi tidak diizinkan.' });
      }
      return next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(APP_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const info = getServerLanInfo();
    console.log(`SPJ BOS Miftahul Ulum 2026 server running on http://0.0.0.0:${PORT}`);
    for (const iface of info.interfaces) {
      console.log(`  -> Akses Klien LAN/HP (${iface.name}): ${iface.url}`);
    }
  });
}

startServer();
