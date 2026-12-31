import React, { useEffect, useState } from 'react';
import {
  Save,
  RotateCcw,
  FileText,
  Printer,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Indent,
  CheckCircle2,
  XCircle,
  X,
  Lock,
} from 'lucide-react';
import { apiFetch, downloadAuthFile, getApiJenjangId, getApiTahun, withJenjang } from '../lib/api';
import { getTahapFileSuffix, getTahapLabel, REPORT_TAHAP_OPTIONS, type ReportTahap } from '../lib/reportStage';
import { TahapModeBanner, useTahapStatus } from '../lib/tahapLifecycle';
import type { ProfilMadrasah, SpjBlock, SpjBlockType, SpjDraftSection } from '../types';
import { ProtectedPdfFrame } from './ProtectedMedia';

export default function EditorSpjView() {
  const tahun = getApiTahun();
  const { status: tahapStatus, onlyTahap2 } = useTahapStatus();
  const [tahap, setTahap] = useState<ReportTahap>('TAHUNAN');
  const [autoSyncedStage, setAutoSyncedStage] = useState(false);
  const [sections, setSections] = useState<SpjDraftSection[]>([]);
  const [activeKey, setActiveKey] = useState<string>('COVER_LPJ');
  const [blocks, setBlocks] = useState<SpjBlock[]>([]);
  const [judul, setJudul] = useState('');
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [profil, setProfil] = useState<ProfilMadrasah | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingAllWord, setExportingAllWord] = useState(false);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);

  const stageSuffix = getTahapFileSuffix(tahap);

  const loadAll = async (preserveKey?: string, stageOverride?: ReportTahap) => {
    const activeStage = stageOverride || tahap;
    try {
      const [drafts, prof] = await Promise.all([
        apiFetch<SpjDraftSection[]>(`/api/spj/drafts?tahap=${activeStage}`),
        apiFetch<ProfilMadrasah>('/api/profil'),
      ]);
      setSections(drafts);
      setProfil(prof);
      const targetKey = preserveKey || activeKey;
      const found = drafts.find((d) => d.section_key === targetKey) || drafts[0];
      if (found) {
        setActiveKey(found.section_key);
        setJudul(found.judul);
        setBlocks(structuredClone(found.blocks));
        setSelectedBlockId(found.blocks[0]?.id || null);
        setDirty(false);
      }
    } catch (ex: any) {
      setError(ex.message || 'Gagal memuat naskah SPJ.');
    }
  };

  useEffect(() => {
    if (onlyTahap2 && !autoSyncedStage) {
      setTahap('TAHAP_2');
      setAutoSyncedStage(true);
    } else if (!onlyTahap2 && autoSyncedStage) {
      setAutoSyncedStage(false);
    }
  }, [onlyTahap2, autoSyncedStage]);

  useEffect(() => {
    setPreviewPdfUrl(null);
    setNotice('');
    loadAll(undefined, tahap);
  }, [tahap]);

  const isReadOnlyStage = onlyTahap2 && tahap === 'TAHAP_1';

  const currentMeta = sections.find((s) => s.section_key === activeKey);

  const switchSection = (sec: SpjDraftSection) => {
    setActiveKey(sec.section_key);
    setJudul(sec.judul);
    setBlocks(structuredClone(sec.blocks));
    setSelectedBlockId(sec.blocks[0]?.id || null);
    setDirty(false);
    setNotice('');
    setError('');
  };

  const updateBlock = (id: string, patch: Partial<SpjBlock>) => {
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    setDirty(true);
  };

  const moveBlock = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[idx], next[target]] = [next[target], next[idx]];
    setBlocks(next);
    setDirty(true);
  };

  const deleteBlock = (id: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== id));
    if (selectedBlockId === id) setSelectedBlockId(null);
    setDirty(true);
  };

  const addBlock = (type: SpjBlockType) => {
    const newId = `blk_${Date.now()}`;
    const newBlock: SpjBlock =
      type === 'heading'
        ? { id: newId, type: 'heading', text: 'JUDUL BAGIAN BARU', align: 'center', bold: true, fontSize: 12 }
        : type === 'subheading'
        ? { id: newId, type: 'subheading', text: 'Subjudul Baru', align: 'left', bold: true, fontSize: 11 }
        : type === 'bullet'
        ? { id: newId, type: 'bullet', text: 'Poin uraian baru...', align: 'justify', fontSize: 10.5 }
        : type === 'kv'
        ? { id: newId, type: 'kv', label: 'Label Data', text: 'Isi data...', align: 'left', fontSize: 10.5 }
        : { id: newId, type: 'paragraph', text: 'Paragraf naskah baru...', align: 'justify', indent: true, fontSize: 11 };

    const insertAt = selectedBlockId ? blocks.findIndex((b) => b.id === selectedBlockId) + 1 : blocks.length;
    const next = [...blocks];
    next.splice(insertAt > 0 ? insertAt : blocks.length, 0, newBlock);
    setBlocks(next);
    setSelectedBlockId(newId);
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      await apiFetch(`/api/spj/drafts/${activeKey}`, {
        method: 'PUT',
        body: JSON.stringify({ judul, blocks, tahap }),
      });
      setNotice(
        `Naskah "${judul}" (${getTahapLabel(tahap)}) tersimpan. Hasil edit ini otomatis dipakai saat Ekspor Word (.DOCX) maupun Cetak PDF F4.`
      );
      await loadAll(activeKey);
    } catch (ex: any) {
      setError(ex.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const updated = await apiFetch<SpjDraftSection>(`/api/spj/drafts/${activeKey}/reset`, {
        method: 'POST',
        body: JSON.stringify({ tahap }),
      });
      setNotice(`Bagian "${judul}" (${getTahapLabel(tahap)}) dikembalikan ke template otomatis dari database transaksi & profil.`);
      if (updated?.blocks) {
        setBlocks(structuredClone(updated.blocks));
      }
      await loadAll(activeKey);
    } catch (ex: any) {
      setError(ex.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFullWord = async () => {
    setExportingAllWord(true);
    setError('');
    try {
      if (dirty) {
        await apiFetch(`/api/spj/drafts/${activeKey}`, {
          method: 'PUT',
          body: JSON.stringify({ judul, blocks, tahap }),
        });
        setDirty(false);
      }
      await downloadAuthFile('/api/spj/generate-word', `SPJ_LENGKAP_J${getApiJenjangId()}_${tahun}${stageSuffix}_F4.docx`, {
        method: 'POST',
        body: JSON.stringify({ includeSptjm: true, tahap }),
      });
    } catch (ex: any) {
      setError(ex.message);
    } finally {
      setExportingAllWord(false);
    }
  };

  const openSectionPdfPreview = async () => {
    setError('');
    try {
      if (dirty) {
        await apiFetch(`/api/spj/drafts/${activeKey}`, {
          method: 'PUT',
          body: JSON.stringify({ judul, blocks, tahap }),
        });
        await loadAll(activeKey);
      }
      setPreviewPdfUrl(withJenjang(`/api/spj/drafts/${activeKey}/pdf?tahap=${tahap}&t=${Date.now()}`));
    } catch (ex: any) {
      setError(ex.message);
    }
  };

  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) || null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Editor Naskah Word SPJ — {getTahapLabel(tahap)} (Kertas F4 Dalam Aplikasi)
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Sunting kata pengantar, nomor surat, isi BAB I–III, tabel rincian, pernyataan, dan SPTJM langsung per tahap (Tahap I / Tahap II / Tahunan).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {REPORT_TAHAP_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTahap(opt.value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                  tahap === opt.value ? 'bg-emerald-900 text-white shadow-xs' : 'text-slate-700 hover:bg-white'
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={openSectionPdfPreview}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" /> Pratinjau PDF F4
          </button>
          <button
            type="button"
            onClick={() =>
              downloadAuthFile(
                withJenjang(`/api/spj/drafts/${activeKey}/word?tahap=${tahap}`),
                `SPJ_${activeKey}_${tahun}${stageSuffix}.docx`
              ).catch((ex) => setError(ex.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-blue-300 text-blue-900 text-xs font-semibold rounded-lg hover:bg-blue-50 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" /> Unduh Word Bagian Ini
          </button>
          <button
            type="button"
            onClick={handleDownloadFullWord}
            disabled={exportingAllWord}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" /> {exportingAllWord ? 'Menyusun Word...' : 'Unduh Word SPJ Lengkap'}
          </button>
        </div>
      </div>

      {onlyTahap2 && <TahapModeBanner status={tahapStatus} contextLabel="Editor Naskah Word SPJ" />}

      {isReadOnlyStage && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-xs font-medium text-amber-950 flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Naskah SPJ Tahap I berstatus arsip terkunci (hanya baca). Pilih tab <strong>Tahap II (Jul–Des)</strong> untuk menyunting LPJ Tahap II.
          </span>
        </div>
      )}

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Sidebar daftar bagian dokumen */}
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
            Bagian Naskah LPJ &amp; SPJ
          </div>
          <div className="divide-y divide-slate-200">
            {sections.map((sec) => {
              const active = sec.section_key === activeKey;
              return (
                <button
                  key={sec.section_key}
                  type="button"
                  onClick={() => switchSection(sec)}
                  className={`w-full text-left px-4 py-3 text-xs transition-colors ${
                    active ? 'bg-emerald-50 text-emerald-950 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="leading-snug">{sec.judul}</div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    {sec.is_custom ? 'Status: Hasil Editan Tersimpan' : 'Status: Template Otomatis'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Area Editor */}
        <div className="lg:col-span-9 space-y-4">
          {/* Action & Formatting Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isReadOnlyStage}
                  onClick={() => addBlock('paragraph')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Paragraf
                </button>
                <button
                  type="button"
                  disabled={isReadOnlyStage}
                  onClick={() => addBlock('subheading')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Subjudul
                </button>
                <button
                  type="button"
                  disabled={isReadOnlyStage}
                  onClick={() => addBlock('bullet')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Poin
                </button>
                <button
                  type="button"
                  disabled={isReadOnlyStage}
                  onClick={() => addBlock('kv')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Baris Data
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={saving || isReadOnlyStage}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset ke Template DB
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || isReadOnlyStage}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" /> {isReadOnlyStage ? 'Terkunci (Arsip)' : saving ? 'Menyimpan...' : dirty ? 'Simpan Editan*' : 'Simpan Naskah'}
                </button>
              </div>
            </div>

            {/* Selected Block Format Bar */}
            {selectedBlock ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 font-medium mr-1">Format Blok Terpilih:</span>
                <button
                  type="button"
                  onClick={() => updateBlock(selectedBlock.id, { bold: !selectedBlock.bold })}
                  className={`p-1.5 rounded border ${
                    selectedBlock.bold ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                  title="Tebal (Bold)"
                >
                  <Bold className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateBlock(selectedBlock.id, { italic: !selectedBlock.italic })}
                  className={`p-1.5 rounded border ${
                    selectedBlock.italic ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                  title="Miring (Italic)"
                >
                  <Italic className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateBlock(selectedBlock.id, { underline: !selectedBlock.underline })}
                  className={`p-1.5 rounded border ${
                    selectedBlock.underline ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                  title="Garis Bawah"
                >
                  <Underline className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateBlock(selectedBlock.id, { indent: !selectedBlock.indent })}
                  className={`p-1.5 rounded border ${
                    selectedBlock.indent ? 'bg-emerald-900 text-white border-emerald-900' : 'bg-white border-slate-300 text-slate-700'
                  }`}
                  title="Indentasi Baris Pertama"
                >
                  <Indent className="w-3.5 h-3.5" />
                </button>

                <div className="h-4 w-px bg-slate-200 mx-1" />

                {(['left', 'center', 'right', 'justify'] as const).map((al) => {
                  const Icon = al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : al === 'right' ? AlignRight : AlignJustify;
                  return (
                    <button
                      key={al}
                      type="button"
                      onClick={() => updateBlock(selectedBlock.id, { align: al })}
                      className={`p-1.5 rounded border ${
                        (selectedBlock.align || 'left') === al
                          ? 'bg-emerald-900 text-white border-emerald-900'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                      title={`Rata ${al}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                <select
                  value={selectedBlock.fontSize || 11}
                  onChange={(e) => updateBlock(selectedBlock.id, { fontSize: Number(e.target.value) })}
                  className="ml-1 px-2 py-1 border border-slate-300 rounded bg-white font-mono text-xs"
                >
                  {[9.5, 10, 10.5, 11, 12, 13, 14].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} pt
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="text-xs text-slate-500">Klik blok teks mana saja pada kertas F4 di bawah untuk mengedit &amp; memformat.</div>
            )}
          </div>

          {/* F4 Paper Sheet Canvas */}
          <div className="bg-slate-200/70 border border-slate-300 rounded-lg p-4 md:p-8 overflow-x-auto">
            <div
              className={`bg-white mx-auto max-w-[820px] min-h-[960px] shadow-sm p-8 md:p-12 space-y-3 ${
                currentMeta?.has_cover_frame ? 'border-4 border-double border-blue-800' : 'border border-slate-300'
              }`}
              style={{ fontFamily: 'Georgia, Cambria, "Times New Roman", serif' }}
            >
              {/* Kop Surat Preview */}
              {currentMeta?.show_kop && profil && (
                <div className="border-b-4 border-double border-slate-900 pb-3 mb-4 text-center">
                  <div className="text-sm font-bold tracking-wide uppercase">
                    MADRASAH DINIYAH {profil.nama_madrasah}
                  </div>
                  <div className="text-xs text-slate-700 mt-0.5">
                    {profil.alamat} · Desa {profil.desa} · Kec. {profil.kecamatan} · Kab. {profil.kabupaten}
                  </div>
                  {profil.nomor_identitas && (
                    <div className="text-[11px] font-mono text-slate-600">NSDT / Nomor Statistik: {profil.nomor_identitas}</div>
                  )}
                </div>
              )}

              {/* Editable Blocks */}
              {blocks.map((b, idx) => {
                const isSelected = selectedBlockId === b.id;
                const alignClass =
                  b.align === 'center'
                    ? 'text-center'
                    : b.align === 'right'
                    ? 'text-right'
                    : b.align === 'justify'
                    ? 'text-justify'
                    : 'text-left';

                return (
                  <div
                    key={b.id}
                    onClick={() => setSelectedBlockId(b.id)}
                    className={`group relative rounded px-2 py-1 transition-colors ${
                      isSelected ? 'ring-1 ring-emerald-700 bg-emerald-50/30' : 'hover:bg-slate-50'
                    }`}
                  >
                    {/* Block Controls */}
                    {isSelected && (
                      <div className="flex items-center justify-end gap-1 mb-1 text-[11px] font-sans">
                        <span className="mr-auto text-slate-400 uppercase font-mono">{b.type}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveBlock(idx, -1);
                          }}
                          className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                          title="Naik"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveBlock(idx, 1);
                          }}
                          className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                          title="Turun"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteBlock(b.id);
                          }}
                          className="p-1 bg-white border border-red-200 text-red-700 rounded hover:bg-red-50"
                          title="Hapus Blok"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    {/* Block Input Representation */}
                    {b.type === 'table' ? (
                      <div className="overflow-x-auto my-2">
                        <table className="w-full border-collapse border border-slate-800 text-xs">
                          <thead>
                            <tr className="bg-slate-100">
                              {(b.headers || []).map((h, hIdx) => (
                                <th key={hIdx} className="border border-slate-800 px-2 py-1.5 text-left font-bold">
                                  <input
                                    type="text"
                                    value={h}
                                    onChange={(e) => {
                                      const nextHeaders = [...(b.headers || [])];
                                      nextHeaders[hIdx] = e.target.value;
                                      updateBlock(b.id, { headers: nextHeaders });
                                    }}
                                    className="w-full bg-transparent font-bold focus:outline-none"
                                  />
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {(b.rows || []).map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="border border-slate-800 px-2 py-1 align-top">
                                    <textarea
                                      rows={cell.length > 60 ? 3 : 1}
                                      value={cell}
                                      onChange={(e) => {
                                        const nextRows = (b.rows || []).map((rr, ri) =>
                                          ri === rIdx ? rr.map((cc, ci) => (ci === cIdx ? e.target.value : cc)) : rr
                                        );
                                        updateBlock(b.id, { rows: nextRows });
                                      }}
                                      className="w-full bg-transparent resize-y focus:outline-none text-xs leading-relaxed"
                                    />
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : b.type === 'kv' ? (
                      <div className="grid grid-cols-12 gap-2 items-start text-sm">
                        <input
                          type="text"
                          value={b.label || ''}
                          onChange={(e) => updateBlock(b.id, { label: e.target.value })}
                          className="col-span-4 bg-transparent font-medium focus:outline-none border-b border-transparent focus:border-slate-300"
                          style={{ fontSize: `${b.fontSize || 11}pt`, fontWeight: b.bold ? 700 : 500 }}
                        />
                        <div className="col-span-1 text-center">:</div>
                        <textarea
                          rows={1}
                          value={b.text}
                          onChange={(e) => updateBlock(b.id, { text: e.target.value })}
                          className="col-span-7 bg-transparent resize-y focus:outline-none border-b border-transparent focus:border-slate-300"
                          style={{
                            fontSize: `${b.fontSize || 11}pt`,
                            fontWeight: b.bold ? 700 : 400,
                            textDecoration: b.underline ? 'underline' : 'none',
                          }}
                        />
                      </div>
                    ) : (
                      <div className="flex items-start gap-2">
                        {b.type === 'bullet' && <span className="mt-1 font-bold select-none">•</span>}
                        <textarea
                          rows={Math.max(1, Math.min(8, Math.ceil((b.text || '').length / 75) + (b.text.split('\n').length - 1)))}
                          value={b.text}
                          onChange={(e) => updateBlock(b.id, { text: e.target.value })}
                          className={`w-full bg-transparent resize-y focus:outline-none leading-relaxed ${alignClass}`}
                          style={{
                            fontSize: `${b.fontSize || (b.type === 'heading' ? 12 : 11)}pt`,
                            fontWeight: b.bold ? 700 : 400,
                            fontStyle: b.italic ? 'italic' : 'normal',
                            textDecoration: b.underline ? 'underline' : 'none',
                            textIndent: b.indent ? '2rem' : '0px',
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Signature Block Preview */}
              {currentMeta?.show_signature && profil && (
                <div className="pt-8 mt-8 border-t border-dashed border-slate-200 grid grid-cols-2 gap-8 text-xs text-center text-slate-700">
                  <div>
                    <div>Mengetahui,</div>
                    <div className="font-bold">Kepala {profil.nama_madrasah}</div>
                    <div className="h-14" />
                    <div className="font-bold underline">{profil.nama_kepala || '..............................'}</div>
                  </div>
                  <div>
                    <div>{profil.kabupaten || 'Kabupaten'}, {profil.tanggal_laporan || String(tahun)}</div>
                    <div className="font-bold">Bendahara Madrasah</div>
                    <div className="h-14" />
                    <div className="font-bold underline">{profil.nama_bendahara || '..............................'}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Live PDF Preview Modal */}
      {previewPdfUrl && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Pratinjau Cetak PDF F4 — {judul}</span>
              <button type="button" onClick={() => setPreviewPdfUrl(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>
            <ProtectedPdfFrame src={previewPdfUrl} title="Preview Naskah SPJ" className="w-full flex-1" />
          </div>
        </div>
      )}
    </div>
  );
}
