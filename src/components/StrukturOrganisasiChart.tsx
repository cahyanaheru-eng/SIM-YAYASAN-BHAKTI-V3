import React from 'react';
import { ProtectedImage } from './ProtectedMedia';
import type {
  DivisiProfilDocsRecord,
  StrukturGuruOption,
  StrukturOrganisasiNode,
  StrukturSlotKey,
} from '../types';

interface Props {
  data: DivisiProfilDocsRecord;
  dewanGuru: StrukturGuruOption[];
  fmtTanggalIndo: (iso?: string) => string;
}

function resolveClientSlot(node: StrukturOrganisasiNode): StrukturSlotKey {
  if (node.slot_key) return node.slot_key;
  const id = String(node.id || '').toLowerCase();
  const jab = String(node.jabatan || '').toLowerCase();
  if (id === 'top-yayasan' || id === 'direktur' || jab.includes('direktur') || jab.includes('ketua yayasan') || jab.includes('pembina')) {
    return 'direktur';
  }
  if (id === 'top-komite' || id === 'komite' || jab.includes('komite')) return 'komite';
  if (id === 'kepala-divisi' || id === 'kepala' || node.level === 2) return 'kepala';
  if (id === 'bendahara' || jab.includes('bendahara')) return 'bendahara';
  if (id === 'sekretaris' || id === 'operator' || jab.includes('operator') || jab.includes('tata usaha')) return 'operator';
  if (id === 'waka-kurikulum' || jab.includes('kurikulum')) return 'waka_kurikulum';
  if (id === 'waka-kesiswaan' || jab.includes('kesiswaan') || jab.includes('ibadah') || jab.includes('musyawarah')) return 'waka_kesiswaan';
  if (id === 'waka-sarpras' || jab.includes('sarpras') || jab.includes('sarana')) return 'waka_sarpras';
  if (id === 'waka-humas' || jab.includes('humas') || jab.includes('pkl') || jab.includes('bkk')) return 'waka_humas';
  return 'custom';
}

function bucketNodes(nodes: StrukturOrganisasiNode[]) {
  let direktur: StrukturOrganisasiNode | null = null;
  let komite: StrukturOrganisasiNode | null = null;
  let kepala: StrukturOrganisasiNode | null = null;
  let bendahara: StrukturOrganisasiNode | null = null;
  let operator: StrukturOrganisasiNode | null = null;
  const wakaMap: Partial<Record<'waka_kurikulum' | 'waka_kesiswaan' | 'waka_sarpras' | 'waka_humas', StrukturOrganisasiNode>> = {};
  const extras: StrukturOrganisasiNode[] = [];

  for (const n of nodes) {
    const slot = resolveClientSlot(n);
    if (slot === 'direktur' && !direktur) direktur = n;
    else if (slot === 'komite' && !komite) komite = n;
    else if (slot === 'kepala' && !kepala) kepala = n;
    else if (slot === 'bendahara' && !bendahara) bendahara = n;
    else if (slot === 'operator' && !operator) operator = n;
    else if (
      (slot === 'waka_kurikulum' || slot === 'waka_kesiswaan' || slot === 'waka_sarpras' || slot === 'waka_humas') &&
      !wakaMap[slot]
    ) {
      wakaMap[slot] = n;
    } else {
      extras.push(n);
    }
  }

  const wakas: StrukturOrganisasiNode[] = [];
  for (const k of ['waka_kurikulum', 'waka_kesiswaan', 'waka_sarpras', 'waka_humas'] as const) {
    if (wakaMap[k]) wakas.push(wakaMap[k] as StrukturOrganisasiNode);
  }
  for (const ex of extras) {
    if (wakas.length < 4 && (ex.level === 3 || ex.level === 4)) {
      wakas.push(ex);
    }
  }

  return { direktur, komite, kepala, bendahara, wakas, operator };
}

function OrgCard({
  jabatan,
  nama,
  nip,
  className = '',
}: {
  jabatan: string;
  nama: string;
  nip?: string;
  className?: string;
}) {
  return (
    <div
      className={`bg-white border-2 border-[#C9A227] rounded-lg overflow-hidden shadow-xs flex flex-col ${className}`}
    >
      <div className="bg-[#065227] text-white px-2.5 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide leading-tight">
        {jabatan || '-'}
      </div>
      <div className="px-3 py-3.5 text-center flex-1 flex flex-col items-center justify-center min-h-[58px]">
        <div className="text-sm font-bold text-slate-900 leading-snug" style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
          {nama || '—'}
        </div>
        {nip && (
          <div className="text-[10px] text-slate-500 mt-1 tabular-nums">
            NIP/NUPTK: {nip}
          </div>
        )}
      </div>
    </div>
  );
}

export default function StrukturOrganisasiChart({ data, dewanGuru, fmtTanggalIndo }: Props) {
  const { direktur, komite, kepala, bendahara, wakas, operator } = bucketNodes(data.struktur.nodes);
  const effectiveKepala: StrukturOrganisasiNode = kepala || {
    id: 'kepala-default',
    jabatan: data.struktur.jabatan_penandatangan || 'KEPALA SEKOLAH',
    nama: data.struktur.nama_penandatangan || '—',
    nip: data.struktur.nip_penandatangan || '',
    level: 2,
    slot_key: 'kepala',
  };

  const useThreeCols = dewanGuru.length > 22;
  const colCount = useThreeCols ? 3 : 2;
  const perCol = Math.max(1, Math.ceil(dewanGuru.length / colCount));
  const guruCols = Array.from({ length: colCount }, (_, idx) =>
    dewanGuru.slice(idx * perCol, (idx + 1) * perCol)
  );

  const idLabel = data.jenjang_kode === 'PKBM' || data.jenjang_kode === 'SMK' ? 'NPSN' : 'NSM';

  return (
    <div
      data-testid="struktur-org-chart"
      className="relative overflow-hidden rounded-lg border border-[#C9A227] bg-[#EEF4EF] shadow-sm"
    >
      {/* Subtle geometric mosque/arch watermark silhouette */}
      <svg
        aria-hidden="true"
        viewBox="0 0 960 520"
        preserveAspectRatio="xMidYMax slice"
        className="pointer-events-none select-none absolute inset-0 w-full h-full opacity-60"
      >
        <g fill="#D8E7DC">
          <circle cx="480" cy="240" r="110" />
          <rect x="370" y="240" width="220" height="280" />
          <circle cx="290" cy="315" r="78" />
          <rect x="212" y="315" width="156" height="205" />
          <circle cx="670" cy="315" r="78" />
          <rect x="592" y="315" width="156" height="205" />
        </g>
      </svg>

      {/* Top Green & Gold Banner with Circular Dual Logos */}
      <div className="relative pt-4 pb-3 px-3 sm:px-6">
        {/* Horizontal gold bar behind banner */}
        <div
          aria-hidden="true"
          className="hidden sm:block absolute left-0 right-0 top-[56%] h-3.5 bg-[#D4AF37]"
        />
        <div className="relative flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-5 max-w-[1060px] mx-auto">
          {/* Left Circular Logo Kemenag */}
          <div className="w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] rounded-full bg-white border-[3px] border-[#C9A227] shadow-xs flex items-center justify-center overflow-hidden shrink-0">
            {data.logo_kemenag_path ? (
              <ProtectedImage
                src={`/storage/${data.logo_kemenag_path}`}
                alt="Logo Kemenag"
                className="w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] object-contain"
              />
            ) : (
              <div
                className="text-center leading-tight font-bold text-[#064E26] text-[11px] sm:text-xs tracking-wide px-1"
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
              >
                <div>LOGO</div>
                <div>KEMENAG</div>
              </div>
            )}
          </div>

          {/* Center Forest Green Title Banner */}
          <div className="w-full flex-1 bg-[#065227] border-[3px] border-[#C9A227] rounded-xl px-4 sm:px-8 py-3 text-center shadow-sm">
            <h2
              className="text-xl sm:text-3xl font-bold text-white tracking-wide leading-tight"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            >
              {(data.struktur.judul_bagan || 'STRUKTUR ORGANISASI').toUpperCase()}
            </h2>
            <div
              className="text-xs sm:text-base font-bold text-[#F2CD4A] uppercase tracking-wider mt-1"
              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            >
              {data.nama_madrasah}
            </div>
          </div>

          {/* Right Circular Logo Lembaga */}
          <div className="w-[74px] h-[74px] sm:w-[82px] sm:h-[82px] rounded-full bg-white border-[3px] border-[#C9A227] shadow-xs flex items-center justify-center overflow-hidden shrink-0">
            {data.logo_path ? (
              <ProtectedImage
                src={`/storage/${data.logo_path}`}
                alt={`Logo ${data.nama_madrasah}`}
                className="w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] object-contain"
              />
            ) : (
              <div
                className="text-center leading-tight font-bold text-[#064E26] text-[11px] sm:text-xs tracking-wide px-1"
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
              >
                <div>{data.jenjang_kode || 'LOGO'}</div>
                <div className="text-[9px] font-semibold">LEMBAGA</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Chart Hierarchy */}
      <div className="relative z-10 px-4 sm:px-8 pb-6 pt-1 max-w-[1060px] mx-auto">
        {/* Connector from banner to Level 1 */}
        <div className="hidden md:flex justify-center">
          <div className="w-[3px] h-4 bg-[#0B5E2A]" />
        </div>

        {/* Row 1: Direktur Pendidikan Formal */}
        {direktur && (
          <div className="flex flex-col items-center">
            <OrgCard
              jabatan={direktur.jabatan}
              nama={direktur.nama}
              nip={direktur.nip}
              className="w-full max-w-[320px]"
            />
            <div className="w-[3px] h-5 bg-[#0B5E2A]" />
          </div>
        )}

        {/* Row 2: Komite (Left) — Kepala (Center) — Bendahara (Right) */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1.15fr_auto_1fr] items-center gap-3 md:gap-0">
          <div>
            {komite ? (
              <OrgCard
                jabatan={komite.jabatan}
                nama={komite.nama}
                nip={komite.nip}
              />
            ) : null}
          </div>

          <div className={`hidden md:block h-[3px] w-7 ${komite ? 'bg-[#0B5E2A]' : 'bg-transparent'}`} />

          <OrgCard
            jabatan={effectiveKepala.jabatan}
            nama={effectiveKepala.nama}
            nip={effectiveKepala.nip}
          />

          <div className={`hidden md:block h-[3px] w-7 ${bendahara ? 'bg-[#0B5E2A]' : 'bg-transparent'}`} />

          <div>
            {bendahara ? (
              <OrgCard
                jabatan={bendahara.jabatan}
                nama={bendahara.nama}
                nip={bendahara.nip}
              />
            ) : null}
          </div>
        </div>

        {/* Vertical Trunk from Kepala to Waka row */}
        <div className="flex justify-center">
          <div className="w-[3px] h-5 bg-[#0B5E2A]" />
        </div>

        {/* Row 3: 4 Waka Row */}
        {wakas.length > 0 && (
          <div className="relative">
            {/* Horizontal bus line on desktop */}
            {wakas.length > 1 && (
              <div
                aria-hidden="true"
                className={`hidden md:block absolute top-0 h-[3px] bg-[#0B5E2A] ${
                  wakas.length === 2
                    ? 'left-[25%] right-[25%]'
                    : wakas.length === 3
                      ? 'left-[16.67%] right-[16.67%]'
                      : 'left-[12%] right-[12%]'
                }`}
              />
            )}
            {/* Center trunk continuing straight down behind Waka row to Row 4 */}
            <div
              aria-hidden="true"
              className="hidden md:block absolute top-0 -bottom-5 left-1/2 -translate-x-1/2 w-[3px] bg-[#0B5E2A]"
            />
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                wakas.length <= 2
                  ? 'md:grid-cols-2 max-w-2xl mx-auto'
                  : wakas.length === 3
                    ? 'md:grid-cols-3'
                    : 'md:grid-cols-4'
              } gap-3 md:gap-5 md:pt-4`}
            >
              {wakas.map((w) => (
                <div key={w.id} className="relative flex flex-col">
                  <div
                    aria-hidden="true"
                    className="hidden md:block absolute -top-4 left-1/2 -translate-x-1/2 w-[3px] h-4 bg-[#0B5E2A]"
                  />
                  <OrgCard
                    jabatan={w.jabatan}
                    nama={w.nama}
                    nip={w.nip}
                    className="h-full"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Row 4 Connector Bus */}
        <div className="hidden md:block h-5" />
        <div className="relative">
          <div
            aria-hidden="true"
            className="hidden md:block absolute top-0 left-[32.2%] right-[17.4%] h-[3px] bg-[#0B5E2A]"
          />
          <div className="grid grid-cols-1 md:grid-cols-[1.85fr_1fr] gap-4 md:gap-5 md:pt-4 mt-4 md:mt-0">
            {/* Left Wide DEWAN GURU Card */}
            <div className="relative flex flex-col">
              <div
                aria-hidden="true"
                className="hidden md:block absolute -top-4 left-1/2 -translate-x-1/2 w-[3px] h-4 bg-[#0B5E2A]"
              />
              <div className="bg-white border-2 border-[#C9A227] rounded-lg overflow-hidden shadow-xs flex-1 flex flex-col">
                <div className="bg-[#065227] text-white px-3 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide">
                  DEWAN GURU ({dewanGuru.length})
                </div>
                <div className="p-4 flex-1">
                  {dewanGuru.length === 0 ? (
                    <div className="text-center text-xs italic text-slate-500 py-6">
                      Seluruh guru aktif telah tercantum pada jabatan struktural di atas.
                    </div>
                  ) : (
                    <div
                      className={`grid grid-cols-1 ${
                        useThreeCols ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                      } gap-x-4 gap-y-1.5`}
                    >
                      {guruCols.map((col, colIdx) => (
                        <ul
                          key={colIdx}
                          className={`space-y-1.5 ${
                            colIdx > 0 && col.length > 0 ? 'sm:border-l-2 sm:border-[#0B5E2A] sm:pl-4' : ''
                          }`}
                        >
                          {col.map((g) => (
                            <li
                              key={g.id}
                              className="flex items-start gap-2 text-[13px] font-bold text-slate-900 leading-snug"
                              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                            >
                              <span
                                aria-hidden="true"
                                className="w-2 h-2 rounded-full bg-[#0B5E2A] mt-1.5 shrink-0"
                              />
                              <span className="break-words">{g.nama}</span>
                            </li>
                          ))}
                        </ul>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Operator Sekolah + Penetapan Kepala Sekolah */}
            <div className="relative flex flex-col gap-3">
              <div
                aria-hidden="true"
                className="hidden md:block absolute -top-4 left-1/2 -translate-x-1/2 w-[3px] h-4 bg-[#0B5E2A]"
              />
              <OrgCard
                jabatan={operator?.jabatan || 'OPERATOR SEKOLAH'}
                nama={operator?.nama || '—'}
                nip={operator?.nip}
              />

              {/* Penetapan Kepala Sekolah Block */}
              <div className="bg-[#FAFCF9] border border-[#C9A227] rounded-lg px-4 py-3 text-slate-900 flex-1 flex flex-col justify-between">
                <div className="text-[11px] leading-relaxed text-slate-700">
                  <div>Ditetapkan di : {data.kota_penetapan || '-'}</div>
                  <div>Pada tanggal : {fmtTanggalIndo(data.tanggal_penetapan)}</div>
                  <div className="font-bold text-[#065227] mt-1">
                    {data.struktur.jabatan_penandatangan}
                  </div>
                </div>

                <div className="relative h-14 my-1 flex items-center">
                  {data.stempel_path && (
                    <ProtectedImage
                      src={`/storage/${data.stempel_path}`}
                      alt="Stempel Lembaga"
                      className="h-12 w-12 object-contain opacity-80"
                    />
                  )}
                  {data.ttd_kepala_path && (
                    <ProtectedImage
                      src={`/storage/${data.ttd_kepala_path}`}
                      alt="Tanda Tangan Kepala"
                      className="h-12 max-w-[130px] object-contain -ml-4"
                    />
                  )}
                  {!data.stempel_path && !data.ttd_kepala_path && (
                    <div className="text-[10px] italic text-slate-400">
                      ( Tanda tangan &amp; stempel Kepala )
                    </div>
                  )}
                </div>

                <div style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}>
                  <div className="text-xs font-bold text-slate-900 underline underline-offset-4">
                    {data.struktur.nama_penandatangan || '( ........................ )'}
                  </div>
                  {data.struktur.nip_penandatangan && (
                    <div className="text-[10px] text-slate-600 mt-0.5 tabular-nums">
                      NIP/NUPTK: {data.struktur.nip_penandatangan}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Gold + Deep Green Footer Band */}
      <div className="relative z-10 bg-[#C9A227] h-2" />
      <div className="relative z-10 bg-[#064E26] px-4 py-2 text-center text-[11px] font-bold text-[#F2CD4A] tracking-wide">
        {data.struktur.periode_jabatan} · Nomor SK: {data.nomor_sk_struktur || '-'}
        {data.nomor_identitas ? ` · ${idLabel}: ${data.nomor_identitas}` : ''}
      </div>
    </div>
  );
}
