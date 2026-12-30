'use strict';

/**
 * Extract embedded JPEG/PNG bitstreams from PDF without poppler.
 * More reliable here than pdfjs+node-canvas (Image or Canvas expected).
 */
const fs = require('fs');
const path = require('path');

function extractJpegBuffers(pdfBuf) {
  const out = [];
  const buf = Buffer.isBuffer(pdfBuf) ? pdfBuf : Buffer.from(pdfBuf);
  let i = 0;
  while (i < buf.length - 1) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8) {
      let j = i + 2;
      while (j < buf.length - 1) {
        if (buf[j] === 0xff && buf[j + 1] === 0xd9) {
          const slice = buf.slice(i, j + 2);
          if (slice.length >= 8000) out.push(slice);
          i = j + 2;
          break;
        }
        j++;
      }
      if (j >= buf.length - 1) break;
    } else {
      i++;
    }
  }
  return out;
}

function extractPngBuffers(pdfBuf) {
  const out = [];
  const buf = Buffer.isBuffer(pdfBuf) ? pdfBuf : Buffer.from(pdfBuf);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let i = 0;
  while (i < buf.length - 8) {
    if (buf.compare(sig, 0, 8, i, i + 8) === 0) {
      // scan for IEND
      let j = i + 8;
      let found = false;
      while (j < buf.length - 12) {
        if (
          buf[j] === 0x49 &&
          buf[j + 1] === 0x45 &&
          buf[j + 2] === 0x4e &&
          buf[j + 3] === 0x44
        ) {
          const end = j + 8; // IEND + CRC
          const slice = buf.slice(i, end);
          if (slice.length >= 8000) out.push(slice);
          i = end;
          found = true;
          break;
        }
        j++;
      }
      if (!found) break;
    } else {
      i++;
    }
  }
  return out;
}

async function extractPdfEmbeddedImages(pdfPath, outDir, { maxImages = 12 } = {}) {
  const pdfBuf = fs.readFileSync(pdfPath);
  fs.mkdirSync(outDir, { recursive: true });
  const jpegs = extractJpegBuffers(pdfBuf);
  const pngs = extractPngBuffers(pdfBuf);
  const files = [];
  let n = 0;
  for (const b of jpegs) {
    if (n >= maxImages) break;
    const file = path.join(outDir, `pdf-img-${String(n + 1).padStart(2, '0')}.jpg`);
    fs.writeFileSync(file, b);
    files.push(file);
    n++;
  }
  for (const b of pngs) {
    if (n >= maxImages) break;
    const file = path.join(outDir, `pdf-img-${String(n + 1).padStart(2, '0')}.png`);
    fs.writeFileSync(file, b);
    files.push(file);
    n++;
  }
  return { files, jpegCount: jpegs.length, pngCount: pngs.length };
}

async function renderPdfPages(pdfPath, outDir, opts = {}) {
  // Prefer embedded bitstream extract (stable). Keep name for run-job compatibility.
  const { files, jpegCount, pngCount } = await extractPdfEmbeddedImages(pdfPath, outDir, {
    maxImages: opts.maxPages || 12,
  });
  if (!files.length) {
    throw new Error(`pdf has no embedded jpeg/png streams (j=${jpegCount} p=${pngCount})`);
  }
  return files;
}

module.exports = {
  renderPdfPages,
  extractPdfEmbeddedImages,
  extractJpegBuffers,
  extractPngBuffers,
};
