import React, { useEffect, useId, useState } from 'react';
import { fetchAuthObjectUrl } from '../lib/api';
import type { KartuPelajarConfig, SiswaRow } from '../types';

const BULAN_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const authUrlPromiseCache = new Map<string, Promise<string>>();
const authUrlResolvedCache = new Map<string, string>();

export function clearKartuImageCache(pathToClear?: string) {
  if (pathToClear) {
    authUrlPromiseCache.delete(pathToClear);
    authUrlResolvedCache.delete(pathToClear);
  } else {
    authUrlPromiseCache.clear();
    authUrlResolvedCache.clear();
  }
}

function useCachedAuthImage(storagePath?: string | null): string | null {
  const clean = String(storagePath || '').trim();
  const fullSrc = clean ? (clean.startsWith('/') ? clean : `/storage/${clean}`) : '';
  const [url, setUrl] = useState<string | null>(() =>
    fullSrc ? authUrlResolvedCache.get(fullSrc) || null : null
  );

  useEffect(() => {
    if (!fullSrc) {
      setUrl(null);
      return;
    }
    const cached = authUrlResolvedCache.get(fullSrc);
    if (cached) {
      setUrl(cached);
      return;
    }
    let active = true;
    let p = authUrlPromiseCache.get(fullSrc);
    if (!p) {
      p = fetchAuthObjectUrl(fullSrc).then((objUrl) => {
        authUrlResolvedCache.set(fullSrc, objUrl);
        return objUrl;
      });
      authUrlPromiseCache.set(fullSrc, p);
    }
    p.then((objUrl) => {
      if (active) setUrl(objUrl);
    }).catch(() => {
      authUrlPromiseCache.delete(fullSrc);
      if (active) setUrl(null);
    });
    return () => {
      active = false;
    };
  }, [fullSrc]);

  return url;
}

export function formatTanggalLahirKartuClient(isoDate?: string | null): string {
  const raw = String(isoDate || '').trim();
  if (!raw) return '-';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = m[1];
    const monthIdx = parseInt(m[2], 10) - 1;
    const day = parseInt(m[3], 10);
    return `${day} ${BULAN_ID[monthIdx] || m[2]} ${year}`;
  }
  const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const monthIdx = parseInt(dmy[2], 10) - 1;
    return `${day} ${BULAN_ID[monthIdx] || dmy[2]} ${dmy[3]}`;
  }
  return raw;
}

export function formatTtlClient(tempat?: string | null, tgl?: string | null): string {
  const t = String(tempat || '').trim();
  const d = formatTanggalLahirKartuClient(tgl);
  if (t && d !== '-') return `${t}, ${d}`;
  if (t) return t;
  return d;
}

export function formatAlamatClient(s: Partial<SiswaRow>): string {
  const parts: string[] = [];
  const base = String(s.alamat || '').trim();
  const dusun = String(s.dusun || '').trim();
  const desa = String(s.desa || '').trim();
  const kec = String(s.kecamatan || '').trim();
  const kab = String(s.kabupaten || '').trim();

  const lowerAll = base.toLowerCase();
  if (base) {
    parts.push(base);
  } else if (dusun) {
    parts.push(/dusun|dsn/i.test(dusun) ? dusun : `Dsn. ${dusun}`);
  }
  if (desa && !lowerAll.includes(desa.toLowerCase())) {
    parts.push(/^(?:ds\.?|desa)\s/i.test(desa) ? desa : `Ds. ${desa}`);
  }
  if (kec && !lowerAll.includes(kec.toLowerCase())) {
    parts.push(/^(?:kec\.?|kecamatan)\s/i.test(kec) ? kec : `Kec. ${kec}`);
  }
  if (kab && !lowerAll.includes(kab.toLowerCase())) {
    parts.push(/^(?:kab\.?|kabupaten|kota)\s/i.test(kab) ? kab : `Kab. ${kab}`);
  }
  return parts.join(', ') || '-';
}

function splitAlamatTwoLines(text: string, maxCharsLine1 = 36): [string, string] {
  if (text.length <= maxCharsLine1) return [text, ''];
  const slice = text.slice(0, maxCharsLine1 + 1);
  let splitIdx = slice.lastIndexOf(', ');
  if (splitIdx > 12) {
    return [text.slice(0, splitIdx + 1), text.slice(splitIdx + 2).trim()];
  }
  splitIdx = slice.lastIndexOf(' ');
  if (splitIdx > 10) {
    return [text.slice(0, splitIdx), text.slice(splitIdx + 1).trim()];
  }
  return [text.slice(0, maxCharsLine1), text.slice(maxCharsLine1).trim()];
}

function calcFitFontSize(text: string, baseSize: number, minSize: number, maxWidthPx: number, charRatio = 0.58): number {
  const estimated = text.length * baseSize * charRatio;
  if (estimated <= maxWidthPx) return baseSize;
  const scaled = (maxWidthPx / (Math.max(1, text.length) * charRatio));
  return Math.max(minSize, Math.min(baseSize, scaled));
}

function resolveNomorIndukClient(s: SiswaRow, mode: KartuPelajarConfig['nomor_induk_mode']): { label: string; value: string } {
  const nisn = String(s.nisn || '').trim();
  const nis = String(s.nis || '').trim();
  if (mode === 'NISN') return { label: 'NISN', value: nisn || nis || '-' };
  if (mode === 'NIS') return { label: 'NIS', value: nis || nisn || '-' };
  if (nisn) return { label: 'NISN', value: nisn };
  return { label: 'NIS', value: nis || '-' };
}

function KemenagPentagonCrestSvg({ cx, cy, size }: { cx: number; cy: number; size: number }) {
  const rOuter = size * 0.52;
  const rInner = size * 0.45;
  const makePoly = (r: number) =>
    Array.from({ length: 5 }, (_, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
    }).join(' ');

  const starY = cy - rInner * 0.56;
  const starR = size * 0.072;
  const starInner = starR * 0.42;
  const starPts = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 === 0 ? starR : starInner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(starY + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

  const bkY = cy - size * 0.03;

  return (
    <g>
      <polygon points={makePoly(rOuter)} fill="#FACC15" />
      <polygon points={makePoly(rInner)} fill="#044E15" />
      <polygon points={starPts} fill="#FACC15" />

      {/* Kapas (left wreath) */}
      <path
        d={`M ${cx - size * 0.04} ${cy + size * 0.24} C ${cx - size * 0.29} ${cy + size * 0.16}, ${cx - size * 0.31} ${cy - size * 0.12}, ${cx - size * 0.12} ${cy - size * 0.26}`}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={size * 0.025}
        strokeLinecap="round"
      />
      {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t, idx) => (
        <circle
          key={idx}
          cx={cx - size * (0.23 - 0.1 * Math.abs(t - 0.45))}
          cy={cy + size * (0.12 - 0.34 * t)}
          r={size * 0.026}
          fill="#FFFFFF"
        />
      ))}

      {/* Padi (right wreath) */}
      <path
        d={`M ${cx + size * 0.04} ${cy + size * 0.24} C ${cx + size * 0.29} ${cy + size * 0.16}, ${cx + size * 0.31} ${cy - size * 0.12}, ${cx + size * 0.12} ${cy - size * 0.26}`}
        fill="none"
        stroke="#FACC15"
        strokeWidth={size * 0.03}
        strokeLinecap="round"
      />
      {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t, idx) => (
        <ellipse
          key={idx}
          cx={cx + size * (0.23 - 0.1 * Math.abs(t - 0.45))}
          cy={cy + size * (0.12 - 0.34 * t)}
          rx={size * 0.022}
          ry={size * 0.036}
          transform={`rotate(${-25 + t * 50} ${cx + size * (0.23 - 0.1 * Math.abs(t - 0.45))} ${cy + size * (0.12 - 0.34 * t)})`}
          fill="#FACC15"
        />
      ))}

      {/* Kitab Terbuka */}
      <polygon
        points={`${cx},${bkY - size * 0.07} ${cx - size * 0.15},${bkY - size * 0.1} ${cx - size * 0.15},${bkY + size * 0.08} ${cx},${bkY + size * 0.11} ${cx + size * 0.15},${bkY + size * 0.08} ${cx + size * 0.15},${bkY - size * 0.1}`}
        fill="#FDE047"
        stroke="#111827"
        strokeWidth={1.2}
      />
      <line x1={cx} y1={bkY - size * 0.07} x2={cx} y2={bkY + size * 0.11} stroke="#111827" strokeWidth={1.5} />

      {/* Rehal */}
      <line x1={cx - size * 0.12} y1={bkY + size * 0.11} x2={cx + size * 0.1} y2={bkY + size * 0.22} stroke="#FFFFFF" strokeWidth={size * 0.026} strokeLinecap="round" />
      <line x1={cx + size * 0.12} y1={bkY + size * 0.11} x2={cx - size * 0.1} y2={bkY + size * 0.22} stroke="#FFFFFF" strokeWidth={size * 0.026} strokeLinecap="round" />

      {/* Pita Ikhlas Beramal */}
      <rect
        x={cx - size * 0.24}
        y={cy + size * 0.24}
        width={size * 0.48}
        height={size * 0.1}
        rx={3}
        fill="#FFFFFF"
        stroke="#111827"
        strokeWidth={1.2}
      />
      <text
        x={cx}
        y={cy + size * 0.308}
        textAnchor="middle"
        fill="#044E15"
        fontSize={size * 0.062}
        fontWeight="800"
        fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
      >
        IKHLAS BERAMAL
      </text>
    </g>
  );
}

function SchoolBlueStampVectorSvg({
  cx,
  cy,
  r,
  shortName,
}: {
  cx: number;
  cy: number;
  r: number;
  shortName: string;
}) {
  const uid = useId().replace(/:/g, '');
  const label = (shortName || 'MADRASAH').toUpperCase().slice(0, 18);
  const labelSize = calcFitFontSize(label, r * 0.26, 9, r * 1.12, 0.62);

  return (
    <g transform={`translate(${cx}, ${cy}) rotate(-7)`} opacity={0.82} style={{ mixBlendMode: 'multiply' }}>
      <defs>
        <path id={`topArc_${uid}`} d={`M ${-r * 0.72},0 A ${r * 0.72},${r * 0.72} 0 1,1 ${r * 0.72},0`} />
        <path id={`botArc_${uid}`} d={`M ${-r * 0.72},4 A ${r * 0.72},${r * 0.72} 0 0,0 ${r * 0.72},4`} />
      </defs>
      <circle cx={0} cy={0} r={r} fill="none" stroke="#1D4ED8" strokeWidth={3} />
      <circle cx={0} cy={0} r={r * 0.85} fill="none" stroke="#1D4ED8" strokeWidth={1.3} />
      <circle cx={0} cy={0} r={r * 0.56} fill="none" stroke="#1D4ED8" strokeWidth={1.5} />

      <text fill="#1D4ED8" fontSize={r * 0.155} fontWeight="700" fontFamily="'Plus Jakarta Sans', sans-serif">
        <textPath href={`#topArc_${uid}`} startOffset="50%" textAnchor="middle">
          YAYASAN PENDIDIKAN &amp; SOSIAL
        </textPath>
      </text>
      <text fill="#1D4ED8" fontSize={r * 0.145} fontWeight="700" fontFamily="'Plus Jakarta Sans', sans-serif">
        <textPath href={`#botArc_${uid}`} startOffset="50%" textAnchor="middle">
          BANDUNG · TULUNGAGUNG
        </textPath>
      </text>

      <rect
        x={-r * 0.64}
        y={-r * 0.19}
        width={r * 1.28}
        height={r * 0.38}
        fill="#FFFFFF"
        fillOpacity={0.9}
        stroke="#1D4ED8"
        strokeWidth={1.4}
      />
      <text
        x={0}
        y={labelSize * 0.34}
        textAnchor="middle"
        fill="#1D4ED8"
        fontSize={labelSize}
        fontWeight="800"
        fontFamily="'Plus Jakarta Sans', sans-serif"
      >
        {label}
      </text>
    </g>
  );
}

interface CardFaceProps {
  student: SiswaRow;
  config: KartuPelajarConfig;
  className?: string;
}

export function KartuPelajarFrontSvg({ student, config, className = 'w-full h-auto block' }: CardFaceProps) {
  const uid = useId().replace(/:/g, '');
  const photoUrl = useCachedAuthImage(student.foto_path);
  const stampUrl = useCachedAuthImage(config.effective_stempel_path);
  const ttdUrl = useCachedAuthImage(config.effective_ttd_path);

  const ni = resolveNomorIndukClient(student, config.nomor_induk_mode);
  const ttl = formatTtlClient(student.tempat_lahir, student.tanggal_lahir);
  const jk =
    String(student.jenis_kelamin || '').toUpperCase() === 'P'
      ? 'Perempuan'
      : String(student.jenis_kelamin || '').toUpperCase() === 'L'
        ? 'Laki-laki'
        : String(student.jenis_kelamin || '-');
  const [alamat1, alamat2] = splitAlamatTwoLines(formatAlamatClient(student), 35);

  const instSize = calcFitFontSize(config.instansi_atas.toUpperCase(), 17.5, 11, 760, 0.57);
  const schSize = calcFitFontSize(config.nama_sekolah.toUpperCase(), 32.5, 16, 770, 0.61);
  const almBarisSize = calcFitFontSize(config.alamat_baris, 19.5, 12, 760, 0.53);
  const headName = config.nama_kepala || 'Nama Kepala Sekolah';
  const headSize = calcFitFontSize(headName, 21.5, 12.5, 310, 0.56);
  const labelKepala = config.label_kepala || 'Kepala Madrasah';

  return (
    <svg
      viewBox="0 0 856 540"
      className={className}
      role="img"
      aria-label={`Kartu Pelajar Depan - ${student.nama}`}
    >
      <defs>
        <clipPath id={`cardClip_${uid}`}>
          <rect x={0} y={0} width={856} height={540} />
        </clipPath>
        <clipPath id={`photoClip_${uid}`}>
          <rect x={96} y={326} width={148} height={196} />
        </clipPath>
      </defs>

      <g clipPath={`url(#cardClip_${uid})`} fontFamily="'Plus Jakarta Sans', 'Public Sans', system-ui, sans-serif">
        {/* Background Putih */}
        <rect x={0} y={0} width={856} height={540} fill="#FFFFFF" />

        {/* Aksen Hijau Muda di Bawah Header Hijau Tua */}
        <path
          d="M 0,0 L 856,0 L 856,70 C 834,115 765,133 630,133 L 210,133 C 96,133 24,112 0,75 Z"
          fill={config.warna_aksen}
        />

        {/* Header Hijau Tua */}
        <path
          d="M 0,0 L 856,0 L 856,28 C 826,104 752,130 618,130 L 235,130 C 118,130 38,104 0,58 Z"
          fill={config.warna_utama}
        />

        {/* Teks Header */}
        <text x={428} y={39} textAnchor="middle" fill="#FFFFFF" fontSize={instSize} fontWeight="700">
          {config.instansi_atas.toUpperCase()}
        </text>
        <text x={428} y={78} textAnchor="middle" fill="#FFFFFF" fontSize={schSize} fontWeight="800" letterSpacing="0.3">
          {config.nama_sekolah.toUpperCase()}
        </text>
        <text x={428} y={109} textAnchor="middle" fill="#FFFFFF" fontSize={almBarisSize} fontWeight="700">
          {config.alamat_baris}
        </text>

        {/* Lengkungan Abu-abu Muda di Kiri Bawah */}
        <path
          d="M 0,218 C 195,184 395,305 504,540 L 0,540 Z"
          fill={config.warna_rim}
        />

        {/* Lengkungan Hijau Terang di Kiri Bawah */}
        <path
          d="M 0,238 C 190,206 382,326 484,540 L 0,540 Z"
          fill={config.warna_aksen}
        />

        {/* Blok Identitas Siswa */}
        <g fill="#111827" fontSize="21" fontWeight="700">
          <text x={124} y={175}>{ni.label}</text>
          <text x={332} y={175}>:</text>
          <text x={347} y={175} fontSize={calcFitFontSize(ni.value, 21, 14, 480, 0.56)}>{ni.value}</text>

          <text x={124} y={210}>Nama</text>
          <text x={332} y={210}>:</text>
          <text x={347} y={210} fontSize={calcFitFontSize(student.nama || '-', 21, 14, 480, 0.56)}>
            {student.nama || '-'}
          </text>

          <text x={124} y={245}>Tempat, Tgl Lahir</text>
          <text x={332} y={245}>:</text>
          <text x={347} y={245} fontSize={calcFitFontSize(ttl, 21, 14, 480, 0.54)}>
            {ttl}
          </text>

          <text x={124} y={280}>Jenis Kelamin</text>
          <text x={332} y={280}>:</text>
          <text x={347} y={280}>{jk}</text>

          <text x={124} y={315}>Alamat</text>
          <text x={332} y={315}>:</text>
          <text x={347} y={315} fontSize={calcFitFontSize(alamat1, 20.5, 13.5, 480, 0.53)}>
            {alamat1}
          </text>
          {alamat2 && (
            <text x={347} y={347} fontSize={calcFitFontSize(alamat2, 20.5, 13.5, 480, 0.53)}>
              {alamat2}
            </text>
          )}
        </g>

        {/* Pas Foto Siswa Kiri Bawah */}
        <rect x={96} y={326} width={148} height={196} fill="#DC0018" />
        <g clipPath={`url(#photoClip_${uid})`}>
          {photoUrl ? (
            <image
              href={photoUrl}
              x={96}
              y={326}
              width={148}
              height={196}
              preserveAspectRatio="xMidYMid slice"
            />
          ) : (
            <g>
              <circle cx={170} cy={394} r={34} fill="#FDE68A" />
              <ellipse cx={170} cy={504} rx={58} ry={66} fill="#FFFFFF" />
              <text
                x={170}
                y={508}
                textAnchor="middle"
                fill="#475569"
                fontSize="11.5"
                fontWeight="700"
              >
                BELUM ADA FOTO
              </text>
            </g>
          )}
        </g>
        <rect x={96} y={326} width={148} height={196} fill="none" stroke="#FFFFFF" strokeWidth={1.5} />

        {/* Blok Stempel, Tanda Tangan & Kepala Sekolah Kanan Bawah */}
        <text x={668} y={400} textAnchor="middle" fill="#1F2937" fontSize="20.5" fontWeight="700">
          {labelKepala}
        </text>

        {config.tampilkan_stempel && (
          stampUrl ? (
            <image
              href={stampUrl}
              x={600}
              y={380}
              width={136}
              height={136}
              preserveAspectRatio="xMidYMid meet"
              opacity={0.86}
              style={{ mixBlendMode: 'multiply' }}
            />
          ) : (
            <SchoolBlueStampVectorSvg
              cx={668}
              cy={446}
              r={64}
              shortName={config.jenjang_nama_singkat || config.nama_sekolah}
            />
          )
        )}

        {config.tampilkan_ttd && ttdUrl && (
          <image
            href={ttdUrl}
            x={602}
            y={408}
            width={138}
            height={78}
            preserveAspectRatio="xMidYMid meet"
            style={{ mixBlendMode: 'multiply' }}
          />
        )}

        <text
          x={668}
          y={510}
          textAnchor="middle"
          fill="#111827"
          fontSize={headSize}
          fontWeight="700"
          textDecoration="underline"
        >
          {headName}
        </text>
      </g>

      {/* Border Tepi Kartu */}
      <rect x={0.75} y={0.75} width={854.5} height={538.5} fill="none" stroke="#111827" strokeWidth={1.5} />
    </svg>
  );
}

export function KartuPelajarBackSvg({
  config,
  className = 'w-full h-auto block',
}: {
  config: KartuPelajarConfig;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const logoUrl = useCachedAuthImage(config.effective_logo_path);

  const instSize = calcFitFontSize(config.instansi_atas.toUpperCase(), 18.5, 11, 780, 0.57);
  const schSize = calcFitFontSize(config.nama_sekolah.toUpperCase(), 32, 16, 780, 0.61);
  const almSize = calcFitFontSize(config.alamat_baris, 19.5, 12, 780, 0.53);

  return (
    <svg
      viewBox="0 0 856 540"
      className={className}
      role="img"
      aria-label={`Kartu Pelajar Belakang - ${config.nama_sekolah}`}
    >
      <defs>
        <clipPath id={`backClip_${uid}`}>
          <rect x={0} y={0} width={856} height={540} />
        </clipPath>
      </defs>

      <g clipPath={`url(#backClip_${uid})`} fontFamily="'Plus Jakarta Sans', 'Public Sans', system-ui, sans-serif">
        {/* Dasar Putih untuk Sudut Notch Atas */}
        <rect x={0} y={0} width={856} height={540} fill="#FFFFFF" />

        {/* Badan Utama Hijau Tua */}
        <rect x={0} y={42} width={856} height={498} fill={config.warna_utama} />

        {/* Lengkungan Kecil Putih di Sudut Kiri & Kanan Bawah Strip Hijau Terang */}
        <path d="M 0,42 L 0,66 L 28,64 C 12,62 2,54 0,42 Z" fill="#FFFFFF" />
        <path d="M 856,42 L 856,66 L 828,64 C 844,62 854,54 856,42 Z" fill="#FFFFFF" />

        {/* Strip Atas Hijau Terang */}
        <path
          d="M 0,0 L 856,0 L 856,42 C 854,58 840,64 818,64 L 38,64 C 16,64 2,58 0,42 Z"
          fill={config.warna_aksen}
        />

        {/* Gelombang Putih & Hijau Terang di Bawah */}
        <path
          d="M 0,430 C 165,365 295,512 472,512 C 632,512 738,358 856,374 L 856,540 L 0,540 Z"
          fill="#FFFFFF"
        />
        <path
          d="M 0,437 C 165,372 295,519 472,519 C 632,519 738,365 856,381 L 856,540 L 0,540 Z"
          fill={config.warna_aksen}
        />

        {/* Logo Tengah */}
        {logoUrl ? (
          <image
            href={logoUrl}
            x={354}
            y={110}
            width={148}
            height={148}
            preserveAspectRatio="xMidYMid meet"
          />
        ) : (
          <KemenagPentagonCrestSvg cx={428} cy={184} size={150} />
        )}

        {/* Teks Lembaga di Bagian Belakang */}
        <text x={428} y={302} textAnchor="middle" fill="#FFFFFF" fontSize={instSize} fontWeight="700">
          {config.instansi_atas.toUpperCase()}
        </text>
        <text x={428} y={342} textAnchor="middle" fill="#FFFFFF" fontSize={schSize} fontWeight="800" letterSpacing="0.3">
          {config.nama_sekolah.toUpperCase()}
        </text>
        <text x={428} y={376} textAnchor="middle" fill="#FFFFFF" fontSize={almSize} fontWeight="700">
          {config.alamat_baris}
        </text>
      </g>

      <rect x={0.75} y={0.75} width={854.5} height={538.5} fill="none" stroke="#111827" strokeWidth={1.5} />
    </svg>
  );
}
