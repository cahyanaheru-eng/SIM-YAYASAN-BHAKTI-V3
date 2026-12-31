import fs from 'fs';
import path from 'path';
import { AlignmentType, ImageRun, Paragraph } from 'docx';
import { STORAGE_DIR } from './db.ts';

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg']);

export function resolveKopImageFile(relPath: string | null | undefined): string | null {
  if (!relPath) return null;
  const cleaned = String(relPath).trim().replace(/\\/g, '/');
  if (!cleaned) return null;
  const storageRoot = path.resolve(STORAGE_DIR);
  const abs = path.resolve(storageRoot, cleaned.replace(/^\/+/, ''));
  if (!abs.startsWith(storageRoot + path.sep) && abs !== storageRoot) return null;
  const ext = path.extname(abs).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) return null;
  if (!fs.existsSync(abs)) return null;
  return abs;
}

export function getImageDimensions(buf: Buffer, ext: string): { width: number; height: number } {
  const lower = ext.toLowerCase();
  if (lower === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  if (lower === '.jpg' || lower === '.jpeg') {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2 ||
        marker === 0xc3 ||
        marker === 0xc5 ||
        marker === 0xc6 ||
        marker === 0xc7 ||
        marker === 0xc9 ||
        marker === 0xca ||
        marker === 0xcb ||
        marker === 0xcd ||
        marker === 0xce ||
        marker === 0xcf
      ) {
        const height = buf.readUInt16BE(i + 5);
        const width = buf.readUInt16BE(i + 7);
        if (width > 0 && height > 0) return { width, height };
      }
      i += 2 + len;
    }
  }
  return { width: 1000, height: 220 };
}

/**
 * Draws an uploaded custom Kop Surat image proportionally fitted and centered
 * within the bounding width [left..right] and height <= maxH.
 * Returns the next Y coordinate below the Kop image, or null if image invalid/missing.
 */
export function drawUploadedKopPdf(
  doc: any,
  imagePath: string | null | undefined,
  left: number,
  right: number,
  yStart: number,
  maxH: number = 96
): number | null {
  const abs = resolveKopImageFile(imagePath);
  if (!abs) return null;
  try {
    const buf = fs.readFileSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const { width: pxW, height: pxH } = getImageDimensions(buf, ext);
    const boxW = Math.max(120, right - left);
    const scale = Math.min(boxW / pxW, maxH / pxH);
    const drawW = Math.max(60, pxW * scale);
    const drawH = Math.max(24, pxH * scale);
    const drawX = left + (boxW - drawW) / 2;
    doc.image(abs, drawX, yStart, { width: drawW, height: drawH });
    return yStart + drawH + 10;
  } catch {
    return null;
  }
}

/**
 * Creates a Word Paragraph containing the proportionally scaled uploaded Kop Surat image.
 * Returns null if the image does not exist or cannot be parsed.
 */
export function makeUploadedKopWordNode(
  imagePath: string | null | undefined,
  maxPxW: number = 630,
  maxPxH: number = 135
): Paragraph[] | null {
  const abs = resolveKopImageFile(imagePath);
  if (!abs) return null;
  try {
    const buf = fs.readFileSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const { width: pxW, height: pxH } = getImageDimensions(buf, ext);
    const scale = Math.min(maxPxW / pxW, maxPxH / pxH);
    const width = Math.max(120, Math.round(pxW * scale));
    const height = Math.max(40, Math.round(pxH * scale));
    const type: 'png' | 'jpg' = ext === '.png' ? 'png' : 'jpg';
    return [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 80 },
        children: [
          new ImageRun({
            type,
            data: buf,
            transformation: { width, height },
          }),
        ],
      }),
    ];
  } catch {
    return null;
  }
}
