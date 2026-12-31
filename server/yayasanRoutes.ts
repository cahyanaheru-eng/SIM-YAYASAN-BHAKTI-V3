import type express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import {
  STORAGE_DIR,
  ensureDirectories,
  getDb,
  getTahunFromReq,
  logAudit,
  syncPengurusToCentralPeople,
  syncYayasanToUnitProfiles,
} from './db.ts';
import {
  assertRecordJenjang,
  requireAuth,
  requireRole,
} from './auth.ts';

const YAYASAN_ALLOWED_EXTS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.doc',
  '.docx',
  '.xlsx',
]);

const yayasanUpload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      ensureDirectories();
      const rawSub = String(req.query.sub || 'umum').replace(/[^a-zA-Z0-9_-]/g, '');
      const root = path.resolve(STORAGE_DIR, 'yayasan_dokumen');
      const dest = path.resolve(root, rawSub || 'umum');
      if (!dest.startsWith(root + path.sep) && dest !== root) {
        return cb(new Error('Folder dokumen yayasan tidak valid.'), root);
      }
      if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req, file, cb) => {
      const safeName = (file.originalname || 'dokumen').replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${safeName}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!YAYASAN_ALLOWED_EXTS.has(ext)) {
      return cb(new Error(`Tipe file ${ext || '(tanpa ekstensi)'} tidak diizinkan untuk dokumen yayasan.`));
    }
    cb(null, true);
  },
  limits: { fileSize: 25 * 1024 * 1024 },
});

const JABATAN_URUTAN_MAP: Record<string, number> = {
  'ketua pembina': 1,
  'anggota pembina': 2,
  'ketua pengurus': 3,
  sekretaris: 4,
  bendahara: 5,
  'ketua pengawas': 6,
  pengawas: 7,
};

function defaultUrutanForJabatan(jabatan: string): number {
  const key = String(jabatan || '').trim().toLowerCase();
  if (JABATAN_URUTAN_MAP[key] !== undefined) return JABATAN_URUTAN_MAP[key];
  for (const [k, v] of Object.entries(JABATAN_URUTAN_MAP)) {
    if (key.includes(k)) return v;
  }
  return 10;
}

const VALID_DOK_KATEGORI = new Set([
  'AKTA_PENDIRIAN',
  'SK_KEMENKUMHAM',
  'AKTA_PERUBAHAN',
  'SK_KEPENGURUSAN',
  'NPWP',
  'NIB',
  'REKENING_BANK',
  'SERTIFIKAT_TANAH',
  'IZIN_OPERASIONAL',
  'AKREDITASI',
  'STRUKTUR_ORGANISASI',
  'LAINNYA',
]);

export function registerYayasanRoutes(app: express.Express) {
  // ==================== DETAIL YAYASAN TERKONSOLIDASI ====================
  app.get('/api/yayasan/detail', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const db = getDb();
    const tahun = getTahunFromReq(req);
    const isSuperAdmin = actor.role === 'SUPER_ADMIN_YAYASAN';

    const profil =
      (db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any) || {};

    const pengurus = db
      .prepare(
        `SELECT yp.*, oi.kode_yayasan
         FROM yayasan_pengurus yp
         LEFT JOIN orang_induk oi ON oi.id = yp.orang_id
         ORDER BY yp.aktif DESC, yp.urutan ASC, yp.id ASC`
      )
      .all() as any[];

    let dokumen: any[];
    if (isSuperAdmin) {
      dokumen = db
        .prepare(
          `SELECT yd.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama
           FROM yayasan_dokumen yd
           LEFT JOIN jenjang j ON j.id = yd.jenjang_id
           ORDER BY yd.kategori_dokumen ASC, yd.id DESC`
        )
        .all() as any[];
    } else {
      const allowed = actor.allowed_jenjang_ids.length > 0 ? actor.allowed_jenjang_ids : [actor.jenjang_id || 1];
      const placeholders = allowed.map(() => '?').join(', ');
      dokumen = db
        .prepare(
          `SELECT yd.*, j.kode as jenjang_kode, j.nama_singkat as jenjang_nama
           FROM yayasan_dokumen yd
           LEFT JOIN jenjang j ON j.id = yd.jenjang_id
           WHERE yd.jenjang_id IS NULL OR yd.jenjang_id IN (${placeholders})
           ORDER BY yd.kategori_dokumen ASC, yd.id DESC`
        )
        .all(...allowed) as any[];
    }

    const jenjangRows = isSuperAdmin
      ? (db.prepare('SELECT * FROM jenjang WHERE aktif = 1 ORDER BY id ASC').all() as any[])
      : (db
          .prepare(
            `SELECT * FROM jenjang
             WHERE aktif = 1 AND id IN (${(actor.allowed_jenjang_ids.length > 0 ? actor.allowed_jenjang_ids : [actor.jenjang_id || 1]).map(() => '?').join(', ')})
             ORDER BY id ASC`
          )
          .all(...(actor.allowed_jenjang_ids.length > 0 ? actor.allowed_jenjang_ids : [actor.jenjang_id || 1])) as any[]);

    const lembaga = jenjangRows.map((j) => {
      const pm = (db.prepare('SELECT * FROM profil_madrasah WHERE jenjang_id = ? LIMIT 1').get(j.id) as any) || {};
      const ustadzAktif = (
        db
          .prepare('SELECT COUNT(*) as c FROM ustadz WHERE aktif = 1 AND jenjang_id = ? AND tahun = ?')
          .get(j.id, tahun) as { c: number }
      ).c;
      const santriRombel = (
        db
          .prepare('SELECT COALESCE(SUM(jumlah_putra + jumlah_putri), 0) as c FROM santri_kelas WHERE aktif = 1 AND jenjang_id = ? AND tahun = ?')
          .get(j.id, tahun) as { c: number }
      ).c;
      const siswaIndividu = (
        db
          .prepare("SELECT COUNT(*) as c FROM siswa WHERE status = 'AKTIF' AND jenjang_id = ? AND tahun = ?")
          .get(j.id, tahun) as { c: number }
      ).c;
      const izinCount = (
        db
          .prepare("SELECT COUNT(*) as c FROM yayasan_dokumen WHERE jenjang_id = ? AND kategori_dokumen = 'IZIN_OPERASIONAL'")
          .get(j.id) as { c: number }
      ).c;
      const akreditasiCount = (
        db
          .prepare("SELECT COUNT(*) as c FROM yayasan_dokumen WHERE jenjang_id = ? AND kategori_dokumen = 'AKREDITASI'")
          .get(j.id) as { c: number }
      ).c;

      return {
        jenjang_id: j.id,
        kode: j.kode,
        nama_singkat: j.nama_singkat,
        nama_lengkap: pm.nama_madrasah || j.nama,
        nomor_identitas: pm.nomor_identitas || '',
        nama_kepala: pm.nama_kepala || '',
        nama_bendahara: pm.nama_bendahara || '',
        nama_operator: pm.nama_operator || '',
        alamat: [pm.alamat, pm.desa, pm.kecamatan, pm.kabupaten].filter(Boolean).join(', '),
        telepon: pm.telepon || '',
        kurikulum_aktif: pm.kurikulum_aktif || '',
        tahun_berdiri: pm.tahun_berdiri || '',
        nama_yayasan_tersinkron: pm.nama_yayasan || '',
        sinkron_yayasan:
          String(pm.nama_yayasan || '').trim() === String(profil.nama_lengkap || '').trim(),
        jumlah_ustadz: ustadzAktif,
        jumlah_santri: Math.max(santriRombel, siswaIndividu),
        has_izin_operasional: izinCount > 0,
        has_akreditasi: akreditasiCount > 0,
      };
    });

    // Double-counting & consistency check across foundation
    const totalOrangUnik = (
      db.prepare('SELECT COUNT(*) as c FROM orang_induk WHERE status_aktif = 1').get() as { c: number }
    ).c;
    const multiUnitCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM (SELECT orang_id FROM orang_peran_unit WHERE status_keanggotaan = 'AKTIF' GROUP BY orang_id HAVING COUNT(DISTINCT jenjang_id) > 1)"
        )
        .get() as { c: number }
    ).c;
    const unikUstadzCount = (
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
    const unikSantriCount = (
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
    const penempatanUstadzCount = lembaga.reduce((s, l) => s + l.jumlah_ustadz, 0);
    const penempatanSantriCount = lembaga.reduce((s, l) => s + l.jumlah_santri, 0);

    const requiredYayasanCats = [
      'AKTA_PENDIRIAN',
      'SK_KEMENKUMHAM',
      'SK_KEPENGURUSAN',
      'NPWP',
      'REKENING_BANK',
      'SERTIFIKAT_TANAH',
      'IZIN_OPERASIONAL',
    ];
    const uploadedCats = new Set(dokumen.map((d) => String(d.kategori_dokumen)));
    const coreDocsCompleted = requiredYayasanCats.filter((c) => uploadedCats.has(c)).length;

    const unsyncedUnits = lembaga.filter((l) => !l.sinkron_yayasan).length;

    res.json({
      tahun,
      profil,
      pengurus,
      dokumen,
      lembaga,
      auditKorelasi: {
        totalOrangUnik,
        multiUnitCount,
        unikUstadzCount,
        penempatanUstadzCount,
        unikSantriCount,
        penempatanSantriCount,
        unsyncedUnits,
        coreDocsCompleted,
        coreDocsTotal: requiredYayasanCats.length,
        totalDokumen: dokumen.length,
        totalPengurusAktif: pengurus.filter((p) => Number(p.aktif) === 1).length,
      },
    });
  });

  // ==================== UPDATE IDENTITAS & PROFIL/PROGRAM YAYASAN ====================
  app.put('/api/yayasan/profil', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const b = req.body || {};

    const existing = db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as any;
    const namaLengkap = String(b.nama_lengkap ?? existing?.nama_lengkap ?? '').trim();
    if (!namaLengkap) {
      return res.status(400).json({ error: 'Nama lengkap yayasan wajib diisi.' });
    }

    if (existing) {
      db.prepare(
        `UPDATE yayasan_profil SET
          nama_lengkap = ?, singkatan = ?, no_akta_pendirian = ?, tanggal_akta_pendirian = ?, nama_notaris = ?,
          no_sk_kemenkumham = ?, npwp_yayasan = ?, nib = ?, alamat_lengkap = ?, desa_kelurahan = ?, kecamatan = ?,
          kabupaten_kota = ?, provinsi = ?, kode_pos = ?, no_telepon_wa = ?, email_resmi = ?, website_medsos = ?,
          tempat_penetapan_sk = ?, nama_ketua_yayasan = ?, kop_yayasan_path = ?, logo_yayasan_path = ?, stempel_yayasan_path = ?,
          sejarah_pendirian = ?, latar_belakang = ?, visi = ?, misi = ?, tujuan = ?,
          struktur_organisasi = ?, bagan_struktur_path = ?, program_kerja_tahunan = ?, program_unggulan = ?,
          kerja_sama_instansi = ?, prestasi_yayasan = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(
        namaLengkap,
        String(b.singkatan ?? existing.singkatan ?? '').trim(),
        String(b.no_akta_pendirian ?? existing.no_akta_pendirian ?? '').trim(),
        String(b.tanggal_akta_pendirian ?? existing.tanggal_akta_pendirian ?? '').trim(),
        String(b.nama_notaris ?? existing.nama_notaris ?? '').trim(),
        String(b.no_sk_kemenkumham ?? existing.no_sk_kemenkumham ?? '').trim(),
        String(b.npwp_yayasan ?? existing.npwp_yayasan ?? '').trim(),
        String(b.nib ?? existing.nib ?? '').trim(),
        String(b.alamat_lengkap ?? existing.alamat_lengkap ?? '').trim(),
        String(b.desa_kelurahan ?? existing.desa_kelurahan ?? '').trim(),
        String(b.kecamatan ?? existing.kecamatan ?? '').trim(),
        String(b.kabupaten_kota ?? existing.kabupaten_kota ?? '').trim(),
        String(b.provinsi ?? existing.provinsi ?? '').trim(),
        String(b.kode_pos ?? existing.kode_pos ?? '').trim(),
        String(b.no_telepon_wa ?? existing.no_telepon_wa ?? '').trim(),
        String(b.email_resmi ?? existing.email_resmi ?? '').trim(),
        String(b.website_medsos ?? existing.website_medsos ?? '').trim(),
        String(b.tempat_penetapan_sk ?? existing.tempat_penetapan_sk ?? '').trim(),
        String(b.nama_ketua_yayasan ?? existing.nama_ketua_yayasan ?? '').trim(),
        String(b.kop_yayasan_path ?? existing.kop_yayasan_path ?? '').trim(),
        String(b.logo_yayasan_path ?? existing.logo_yayasan_path ?? '').trim(),
        String(b.stempel_yayasan_path ?? existing.stempel_yayasan_path ?? '').trim(),
        String(b.sejarah_pendirian ?? existing.sejarah_pendirian ?? ''),
        String(b.latar_belakang ?? existing.latar_belakang ?? ''),
        String(b.visi ?? existing.visi ?? ''),
        String(b.misi ?? existing.misi ?? ''),
        String(b.tujuan ?? existing.tujuan ?? ''),
        String(b.struktur_organisasi ?? existing.struktur_organisasi ?? ''),
        String(b.bagan_struktur_path ?? existing.bagan_struktur_path ?? '').trim(),
        String(b.program_kerja_tahunan ?? existing.program_kerja_tahunan ?? ''),
        String(b.program_unggulan ?? existing.program_unggulan ?? ''),
        String(b.kerja_sama_instansi ?? existing.kerja_sama_instansi ?? ''),
        String(b.prestasi_yayasan ?? existing.prestasi_yayasan ?? ''),
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO yayasan_profil (
          nama_lengkap, singkatan, no_akta_pendirian, tanggal_akta_pendirian, nama_notaris,
          no_sk_kemenkumham, npwp_yayasan, nib, alamat_lengkap, desa_kelurahan, kecamatan,
          kabupaten_kota, provinsi, kode_pos, no_telepon_wa, email_resmi, website_medsos,
          tempat_penetapan_sk, nama_ketua_yayasan, kop_yayasan_path, logo_yayasan_path, stempel_yayasan_path,
          sejarah_pendirian, latar_belakang, visi, misi, tujuan,
          struktur_organisasi, bagan_struktur_path, program_kerja_tahunan, program_unggulan,
          kerja_sama_instansi, prestasi_yayasan
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        namaLengkap,
        String(b.singkatan || '').trim(),
        String(b.no_akta_pendirian || '').trim(),
        String(b.tanggal_akta_pendirian || '').trim(),
        String(b.nama_notaris || '').trim(),
        String(b.no_sk_kemenkumham || '').trim(),
        String(b.npwp_yayasan || '').trim(),
        String(b.nib || '').trim(),
        String(b.alamat_lengkap || '').trim(),
        String(b.desa_kelurahan || '').trim(),
        String(b.kecamatan || '').trim(),
        String(b.kabupaten_kota || '').trim(),
        String(b.provinsi || '').trim(),
        String(b.kode_pos || '').trim(),
        String(b.no_telepon_wa || '').trim(),
        String(b.email_resmi || '').trim(),
        String(b.website_medsos || '').trim(),
        String(b.tempat_penetapan_sk || '').trim(),
        String(b.nama_ketua_yayasan || '').trim(),
        String(b.kop_yayasan_path || '').trim(),
        String(b.logo_yayasan_path || '').trim(),
        String(b.stempel_yayasan_path || '').trim(),
        String(b.sejarah_pendirian || ''),
        String(b.latar_belakang || ''),
        String(b.visi || ''),
        String(b.misi || ''),
        String(b.tujuan || ''),
        String(b.struktur_organisasi || ''),
        String(b.bagan_struktur_path || '').trim(),
        String(b.program_kerja_tahunan || ''),
        String(b.program_unggulan || ''),
        String(b.kerja_sama_instansi || ''),
        String(b.prestasi_yayasan || '')
      );
    }

    syncYayasanToUnitProfiles(db);
    logAudit(db, actor.id, 'UBAH_PROFIL_YAYASAN', 'yayasan_profil', existing?.id || 1, `Memperbarui profil & program yayasan (${namaLengkap})`);
    const updated = db.prepare('SELECT * FROM yayasan_profil ORDER BY id ASC LIMIT 1').get();
    res.json(updated);
  });

  // Manual explicit sync trigger from Yayasan to all units
  app.post('/api/yayasan/sync-units', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    syncPengurusToCentralPeople(db);
    syncYayasanToUnitProfiles(db);
    logAudit(db, actor.id, 'SINKRON_YAYASAN_UNIT', 'yayasan_profil', 1, 'Menyinkronkan identitas yayasan ke seluruh lembaga di bawah naungan');
    res.json({ ok: true });
  });

  // ==================== DATA PENGURUS YAYASAN ====================
  app.post('/api/yayasan/pengurus', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const b = req.body || {};
    const jabatan = String(b.jabatan || '').trim();
    const nama = String(b.nama || '').trim();
    if (!jabatan || !nama) {
      return res.status(400).json({ error: 'Jabatan dan nama pengurus wajib diisi.' });
    }
    const yp = db.prepare('SELECT id FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
    const yayasanId = yp?.id || 1;
    const urutan = b.urutan !== undefined && b.urutan !== '' ? Number(b.urutan) : defaultUrutanForJabatan(jabatan);
    const aktif = b.aktif === 0 ? 0 : 1;

    const info = db
      .prepare(
        `INSERT INTO yayasan_pengurus (yayasan_id, jabatan, urutan, nama, nik, alamat, no_hp, aktif)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        yayasanId,
        jabatan,
        urutan,
        nama,
        String(b.nik || '').replace(/\s+/g, '').trim(),
        String(b.alamat || '').trim(),
        String(b.no_hp || '').trim(),
        aktif
      );
    const newId = Number(info.lastInsertRowid);
    syncPengurusToCentralPeople(db);
    syncYayasanToUnitProfiles(db);
    logAudit(db, actor.id, 'TAMBAH_PENGURUS_YAYASAN', 'yayasan_pengurus', newId, `Menambah pengurus ${jabatan}: ${nama}`);
    const created = db.prepare('SELECT * FROM yayasan_pengurus WHERE id = ?').get(newId);
    res.json(created || { id: newId });
  });

  app.put('/api/yayasan/pengurus/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM yayasan_pengurus WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data pengurus yayasan tidak ditemukan.' });

    const b = req.body || {};
    const jabatan = String(b.jabatan ?? prev.jabatan).trim();
    const nama = String(b.nama ?? prev.nama).trim();
    if (!jabatan || !nama) {
      return res.status(400).json({ error: 'Jabatan dan nama pengurus wajib diisi.' });
    }
    const urutan = b.urutan !== undefined && b.urutan !== '' ? Number(b.urutan) : prev.urutan;
    const aktif = b.aktif !== undefined ? (b.aktif ? 1 : 0) : prev.aktif;

    db.prepare(
      `UPDATE yayasan_pengurus SET
        jabatan = ?, urutan = ?, nama = ?, nik = ?, alamat = ?, no_hp = ?, aktif = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      jabatan,
      urutan,
      nama,
      String(b.nik ?? prev.nik ?? '').replace(/\s+/g, '').trim(),
      String(b.alamat ?? prev.alamat ?? '').trim(),
      String(b.no_hp ?? prev.no_hp ?? '').trim(),
      aktif,
      id
    );

    syncPengurusToCentralPeople(db);
    syncYayasanToUnitProfiles(db);
    logAudit(db, actor.id, 'UBAH_PENGURUS_YAYASAN', 'yayasan_pengurus', id, `Memperbarui pengurus ${jabatan}: ${nama}`);
    res.json({ ok: true });
  });

  app.delete('/api/yayasan/pengurus/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM yayasan_pengurus WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Data pengurus yayasan tidak ditemukan.' });

    db.transaction(() => {
      db.prepare('DELETE FROM yayasan_pengurus WHERE id = ?').run(id);
      if (prev.orang_id) {
        const stillPengurus = db
          .prepare('SELECT id FROM yayasan_pengurus WHERE orang_id = ? LIMIT 1')
          .get(prev.orang_id);
        if (!stillPengurus) {
          db.prepare("DELETE FROM orang_peran_unit WHERE orang_id = ? AND peran_kategori = 'PENGURUS'").run(prev.orang_id);
        }
      }
      syncYayasanToUnitProfiles(db);
      logAudit(db, actor.id, 'HAPUS_PENGURUS_YAYASAN', 'yayasan_pengurus', id, `Menghapus pengurus ${prev.jabatan}: ${prev.nama}`);
    })();
    res.json({ ok: true });
  });

  // ==================== UPLOAD & CRUD DOKUMEN LEGALITAS YAYASAN ====================
  app.post('/api/yayasan/upload', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;

    const kat = String(req.query.kategori || '').toUpperCase();
    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      if (!['IZIN_OPERASIONAL', 'AKREDITASI'].includes(kat)) {
        return res.status(403).json({
          error: 'Unggahan dokumen legalitas induk yayasan hanya dapat dilakukan oleh Super Admin Yayasan.',
        });
      }
      const reqJenjang = Number(req.query.jenjangId || actor.jenjang_id || 0);
      if (!reqJenjang || !actor.allowed_jenjang_ids.includes(reqJenjang)) {
        return res.status(403).json({ error: 'Anda tidak berwenang mengunggah dokumen untuk lembaga ini.' });
      }
    }

    yayasanUpload.single('file')(req, res, (err: any) => {
      if (err) return res.status(400).json({ error: err.message || 'Gagal mengunggah dokumen.' });
      if (!req.file) return res.status(400).json({ error: 'File dokumen tidak ditemukan.' });
      const rel = path.relative(STORAGE_DIR, req.file.path).replace(/\\/g, '/');
      res.json({
        nama_file: req.file.originalname,
        lokasi_file: rel,
        ukuran_bytes: req.file.size,
        url: `/storage/${rel}`,
      });
    });
  });

  app.post('/api/yayasan/dokumen', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const b = req.body || {};

    const kategori = String(b.kategori_dokumen || '').toUpperCase().trim();
    if (!VALID_DOK_KATEGORI.has(kategori)) {
      return res.status(400).json({ error: 'Kategori dokumen legalitas tidak valid.' });
    }
    const judul = String(b.judul_dokumen || '').trim();
    const namaFile = String(b.nama_file || '').trim();
    const lokasiFile = String(b.lokasi_file || '').trim();
    if (!judul || !namaFile || !lokasiFile) {
      return res.status(400).json({ error: 'Judul dokumen dan file lampiran wajib diisi.' });
    }
    if (!lokasiFile.startsWith('yayasan_dokumen/')) {
      return res.status(400).json({ error: 'Lokasi file dokumen yayasan tidak valid.' });
    }

    const jenjangId = b.jenjang_id ? Number(b.jenjang_id) : null;
    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      if (!['IZIN_OPERASIONAL', 'AKREDITASI'].includes(kategori)) {
        return res.status(403).json({ error: 'Hanya Super Admin Yayasan yang dapat mengelola dokumen induk yayasan.' });
      }
      if (!jenjangId || !assertRecordJenjang(actor, jenjangId, res)) return;
    } else if (jenjangId) {
      const jExists = db.prepare('SELECT id FROM jenjang WHERE id = ?').get(jenjangId);
      if (!jExists) return res.status(400).json({ error: 'Lembaga terkait tidak ditemukan.' });
    }

    const yp = db.prepare('SELECT id FROM yayasan_profil ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined;
    const yayasanId = yp?.id || 1;

    const info = db
      .prepare(
        `INSERT INTO yayasan_dokumen (
          yayasan_id, jenjang_id, kategori_dokumen, judul_dokumen, nomor_dokumen,
          tanggal_dokumen, tanggal_berlaku_sampai, nama_file, lokasi_file, ukuran_bytes,
          keterangan, uploaded_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        yayasanId,
        jenjangId,
        kategori,
        judul,
        String(b.nomor_dokumen || '').trim(),
        String(b.tanggal_dokumen || '').trim(),
        String(b.tanggal_berlaku_sampai || '').trim(),
        namaFile,
        lokasiFile,
        Number(b.ukuran_bytes || 0),
        String(b.keterangan || '').trim(),
        actor.id
      );

    const id = Number(info.lastInsertRowid);
    logAudit(db, actor.id, 'UPLOAD_DOKUMEN_YAYASAN', 'yayasan_dokumen', id, `Upload ${kategori}: ${judul}`, jenjangId);
    res.json({ id });
  });

  app.put('/api/yayasan/dokumen/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM yayasan_dokumen WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Dokumen yayasan tidak ditemukan.' });

    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      if (!['IZIN_OPERASIONAL', 'AKREDITASI'].includes(prev.kategori_dokumen) || !prev.jenjang_id) {
        return res.status(403).json({ error: 'Hanya Super Admin Yayasan yang dapat mengubah dokumen induk yayasan.' });
      }
      if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    }

    const b = req.body || {};
    const kategori = String(b.kategori_dokumen ?? prev.kategori_dokumen).toUpperCase().trim();
    if (!VALID_DOK_KATEGORI.has(kategori)) {
      return res.status(400).json({ error: 'Kategori dokumen tidak valid.' });
    }
    const judul = String(b.judul_dokumen ?? prev.judul_dokumen).trim();
    if (!judul) return res.status(400).json({ error: 'Judul dokumen wajib diisi.' });
    const nextLokasi = String(b.lokasi_file ?? prev.lokasi_file).trim();
    if (!nextLokasi.startsWith('yayasan_dokumen/')) {
      return res.status(400).json({ error: 'Lokasi file dokumen tidak valid.' });
    }
    const nextJenjang = b.jenjang_id === '' || b.jenjang_id === null ? null : b.jenjang_id !== undefined ? Number(b.jenjang_id) : prev.jenjang_id;
    if (actor.role !== 'SUPER_ADMIN_YAYASAN' && (!nextJenjang || !assertRecordJenjang(actor, nextJenjang, res))) return;

    db.prepare(
      `UPDATE yayasan_dokumen SET
        jenjang_id = ?, kategori_dokumen = ?, judul_dokumen = ?, nomor_dokumen = ?,
        tanggal_dokumen = ?, tanggal_berlaku_sampai = ?, nama_file = ?, lokasi_file = ?,
        ukuran_bytes = ?, keterangan = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nextJenjang,
      kategori,
      judul,
      String(b.nomor_dokumen ?? prev.nomor_dokumen ?? '').trim(),
      String(b.tanggal_dokumen ?? prev.tanggal_dokumen ?? '').trim(),
      String(b.tanggal_berlaku_sampai ?? prev.tanggal_berlaku_sampai ?? '').trim(),
      String(b.nama_file ?? prev.nama_file).trim(),
      nextLokasi,
      Number(b.ukuran_bytes ?? prev.ukuran_bytes ?? 0),
      String(b.keterangan ?? prev.keterangan ?? '').trim(),
      id
    );

    logAudit(db, actor.id, 'UBAH_DOKUMEN_YAYASAN', 'yayasan_dokumen', id, `Memperbarui ${kategori}: ${judul}`, nextJenjang);
    res.json({ ok: true });
  });

  app.delete('/api/yayasan/dokumen/:id', (req, res) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (!requireRole(actor, ['SUPER_ADMIN_YAYASAN', 'ADMIN', 'SEKRETARIS'], res)) return;
    const db = getDb();
    const id = Number(req.params.id);
    const prev = db.prepare('SELECT * FROM yayasan_dokumen WHERE id = ?').get(id) as any;
    if (!prev) return res.status(404).json({ error: 'Dokumen yayasan tidak ditemukan.' });

    if (actor.role !== 'SUPER_ADMIN_YAYASAN') {
      if (!['IZIN_OPERASIONAL', 'AKREDITASI'].includes(prev.kategori_dokumen) || !prev.jenjang_id) {
        return res.status(403).json({ error: 'Hanya Super Admin Yayasan yang dapat menghapus dokumen induk yayasan.' });
      }
      if (!assertRecordJenjang(actor, prev.jenjang_id, res)) return;
    }

    db.prepare('DELETE FROM yayasan_dokumen WHERE id = ?').run(id);
    if (prev.lokasi_file && prev.lokasi_file.startsWith('yayasan_dokumen/')) {
      const stillReferenced = db
        .prepare('SELECT 1 FROM yayasan_dokumen WHERE lokasi_file = ? LIMIT 1')
        .get(prev.lokasi_file);
      if (!stillReferenced) {
        const root = path.resolve(STORAGE_DIR, 'yayasan_dokumen');
        const resolved = path.resolve(STORAGE_DIR, prev.lokasi_file);
        if (resolved.startsWith(root + path.sep) && fs.existsSync(resolved)) {
          try {
            fs.unlinkSync(resolved);
          } catch {
            // ignore unlink errors
          }
        }
      }
    }

    logAudit(db, actor.id, 'HAPUS_DOKUMEN_YAYASAN', 'yayasan_dokumen', id, `Menghapus dokumen ${prev.kategori_dokumen}: ${prev.judul_dokumen}`, prev.jenjang_id);
    res.json({ ok: true });
  });
}
