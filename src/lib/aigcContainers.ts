// 图片容器解析：从 JPEG / PNG / WebP / GIF / TIFF / BMP / HEIF 中读取隐式标识与元数据线索
import { readU16BE, readU16LE, readU24LE, readU32BE, readU32LE, ascii, fromUtf8, startsWithBytes } from './bytes'
import {
  type ImageFormat,
  type MetaReport,
  FORMAT_LABEL,
  WRITABLE_FORMATS,
  XMP_APP1_HEADER,
  EXIF_APP1_HEADER,
} from './aigcTypes'
import {
  type ParseCollector,
  createCollector,
  parseXmpPacket,
  parseTiffExif,
  parseEmbeddedXmp,
  parseAigcJson,
  addStructuredLabel,
  addField,
  scanRawForXmp,
  scanAiTraces,
} from './aigcParse'

export function detectFormat(b: Uint8Array): ImageFormat {
  if (b.length < 4) return 'unknown'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (startsWithBytes(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp'
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'gif'
  if (startsWithBytes(b, [0x49, 0x49, 0x2a, 0x00]) || startsWithBytes(b, [0x4d, 0x4d, 0x00, 0x2a])) return 'tiff'
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp'
  if (ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12)
    if (/heic|heix|hevc|hevx|mif1|msf1|avif/i.test(brand)) return 'heif'
  }
  return 'unknown'
}

function isSofMarker(m: number): boolean {
  return (m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)
}

export interface JpegSegment {
  marker: number
  start: number
  end: number
  dataStart: number
  dataEnd: number
}

/** 解析 JPEG 头部段（止于 SOS / EOI），供读取与写入共用 */
export function scanJpegSegments(b: Uint8Array): JpegSegment[] {
  const segs: JpegSegment[] = []
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return segs
  let pos = 2
  while (pos < b.length) {
    if (b[pos] !== 0xff) break
    let mp = pos
    while (mp < b.length && b[mp] === 0xff) mp++
    if (mp >= b.length) break
    const marker = b[mp]
    const start = pos
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos = mp + 1
      segs.push({ marker, start, end: pos, dataStart: pos, dataEnd: pos })
      continue
    }
    if (marker === 0xd9 || marker === 0xda) {
      segs.push({ marker, start, end: mp + 1, dataStart: mp + 1, dataEnd: mp + 1 })
      break
    }
    if (mp + 3 > b.length) break
    const len = readU16BE(b, mp + 1)
    const dataStart = mp + 3
    const dataEnd = mp + 1 + len
    if (len < 2 || dataEnd > b.length) break
    segs.push({ marker, start, end: dataEnd, dataStart, dataEnd })
    pos = dataEnd
  }
  return segs
}

function parseJpeg(b: Uint8Array, col: ParseCollector): { width?: number; height?: number } {
  const segs = scanJpegSegments(b)
  let width: number | undefined
  let height: number | undefined
  for (const s of segs) {
    const payload = b.subarray(s.dataStart, s.dataEnd)
    if (s.marker === 0xe1) {
      const head = ascii(payload, 0, Math.min(payload.length, 40))
      if (head.startsWith('http://ns.adobe.com/xap/1.0/\u0000')) {
        parseEmbeddedXmp(fromUtf8(payload.subarray(XMP_APP1_HEADER.length)), col)
      } else if (head.startsWith('Exif\u0000\u0000') || head.startsWith('Exif')) {
        parseTiffExif(payload.subarray(6), col)
      } else if (head.startsWith('http://ns.adobe.com/xmp/extension/\u0000')) {
        col.notes.push('存在扩展 XMP（Extended XMP）段，本工具已解析主 XMP，扩展段未展开')
      }
    } else if (s.marker === 0xfe) {
      const text = fromUtf8(payload).replace(/\u0000+$/g, '').trim()
      if (text) {
        addField(col, 'JPEG Comment', text)
        if (/"AIGC"|"Label"\s*:/i.test(text)) addStructuredLabel(col, 'jpeg-comment', 'COM', text)
      }
    } else if (s.marker === 0xeb) {
      const head = ascii(payload, 0, Math.min(payload.length, 64))
      if (head.includes('jumb') || head.startsWith('JP')) {
        if (payload.length > 16 && ascii(payload, 4, Math.min(40, payload.length)).includes('jumb')) {
          col.c2pa = true
        } else if (ascii(payload, 0, Math.min(payload.length, 512)).includes('c2pa')) {
          col.c2pa = true
        }
      }
      if (payload.length > 8 && payload[0] === 0x4a && payload[1] === 0x50 && ascii(payload, 4, Math.min(20, payload.length)).startsWith('jumb')) {
        // APP11 中 JP 后常见 JUMBF 盒
        col.c2pa = true
      }
    } else if (s.marker === 0xed || s.marker === 0xe2) {
      // APP13 (IPTC/Photoshop) / APP2 (ICC) 中顺带扫描 AI 线索
      const text = fromUtf8(payload)
      if (/trainedAlgorithmicMedia|DigitalSourceType/i.test(text)) scanAiTraces(col, text, 'JPEG APP 段')
    } else if (isSofMarker(s.marker) && payload.length >= 5) {
      height = readU16BE(payload, 1)
      width = readU16BE(payload, 3)
    }
  }
  return { width, height }
}

export function readPngChunks(b: Uint8Array): { type: string; start: number; dataStart: number; dataEnd: number; end: number }[] {
  const chunks: { type: string; start: number; dataStart: number; dataEnd: number; end: number }[] = []
  let off = 8
  while (off + 12 <= b.length) {
    const len = readU32BE(b, off)
    const type = ascii(b, off + 4, off + 8)
    const dataStart = off + 8
    const dataEnd = dataStart + len
    const end = dataEnd + 4
    if (dataEnd > b.length || end > b.length) break
    chunks.push({ type, start: off, dataStart, dataEnd, end })
    off = end
    if (type === 'IEND') break
  }
  return chunks
}

interface PngText { keyword: string; compFlag: number; compMethod: number; text: string; textBytes: Uint8Array }

function parsePngTextChunk(type: 'tEXt' | 'iTXt' | 'zTXt', data: Uint8Array): PngText | null {
  let z = data.indexOf(0)
  if (z < 0) return null
  const keyword = ascii(data, 0, z)
  if (type === 'tEXt') {
    const textBytes = data.subarray(z + 1)
    return { keyword, compFlag: 0, compMethod: 0, text: fromUtf8(textBytes), textBytes }
  }
  if (type === 'zTXt') {
    const compMethod = data[z + 1] ?? 0
    return { keyword, compFlag: 1, compMethod, text: '', textBytes: data.subarray(z + 2) }
  }
  // iTXt
  const compFlag = data[z + 1] ?? 0
  const compMethod = data[z + 2] ?? 0
  let p = z + 3
  const langEnd = data.indexOf(0, p)
  if (langEnd < 0) return null
  p = langEnd + 1
  const transEnd = data.indexOf(0, p)
  if (transEnd < 0) return null
  p = transEnd + 1
  const textBytes = data.subarray(p)
  return { keyword, compFlag, compMethod, text: compFlag === 0 ? fromUtf8(textBytes) : '', textBytes }
}

function parsePng(b: Uint8Array, col: ParseCollector): { width?: number; height?: number } {
  let width: number | undefined
  let height: number | undefined
  let compressedTextSkipped = false
  for (const c of readPngChunks(b)) {
    const data = b.subarray(c.dataStart, c.dataEnd)
    if (c.type === 'IHDR' && data.length >= 8) {
      width = readU32BE(data, 0)
      height = readU32BE(data, 4)
    } else if (c.type === 'iTXt' || c.type === 'tEXt' || c.type === 'zTXt') {
      const t = parsePngTextChunk(c.type, data)
      if (!t) continue
      const kw = t.keyword
      if (kw === 'XML:com.adobe.xmp') {
        if (t.compFlag === 0) parseEmbeddedXmp(t.text, col)
        else compressedTextSkipped = true
        continue
      }
      if (/aigc/i.test(kw)) {
        if (t.compFlag !== 0) {
          compressedTextSkipped = true
          continue
        }
        addField(col, `PNG ${c.type} · ${kw}`, t.text)
        const isLabel = addStructuredLabel(col, 'png-text', kw, t.text)
        if (!isLabel) scanAiTraces(col, t.text, `PNG ${c.type} 文本块`)
      } else if (/^(Comment|Description|Software|parameters)$/i.test(kw)) {
        if (t.compFlag !== 0) continue
        addField(col, `PNG ${c.type} · ${kw}`, t.text)
        if (/"AIGC"|"Label"\s*:/i.test(t.text)) addStructuredLabel(col, 'png-text', kw, t.text)
        else if (/(Stable Diffusion|ComfyUI|Negative prompt|Steps:|Midjourney|DALL[·\- ]?E|即梦|可灵|通义万相)/i.test(t.text)) {
          col.traces.push({ kind: 'generation-params', title: '生成参数痕迹', detail: `PNG ${c.type} 的 ${kw} 文本块中发现 AI 生成工具痕迹` })
        }
      }
    } else if (c.type === 'eXIf') {
      parseTiffExif(data, col, 'PNG eXIf')
    } else if (c.type === 'caBX') {
      col.c2pa = true
    }
  }
  if (compressedTextSkipped) col.notes.push('存在压缩的 PNG 文本块（zTXt 或压缩 iTXt），当前未解压展开')
  return { width, height }
}

interface WebpInfo { width?: number; height?: number; alpha?: boolean }

export function parseWebpChunks(b: Uint8Array): { fourcc: string; start: number; dataStart: number; dataEnd: number; end: number; size: number }[] {
  const chunks: { fourcc: string; start: number; dataStart: number; dataEnd: number; end: number; size: number }[] = []
  let off = 12
  while (off + 8 <= b.length) {
    const fourcc = ascii(b, off, off + 4)
    const size = readU32LE(b, off + 4)
    const dataStart = off + 8
    const dataEnd = dataStart + size
    if (dataEnd > b.length) break
    const end = dataEnd + (size & 1)
    chunks.push({ fourcc, start: off, dataStart, dataEnd, end, size })
    off = end
  }
  return chunks
}

export function parseWebpDimsFromImageChunk(fourcc: string, d: Uint8Array): WebpInfo {
  if (fourcc === 'VP8 ' && d.length >= 10) {
    if (d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) return {}
    const w = (d[6] | (d[7] << 8)) & 0x3fff
    const h = (d[8] | (d[9] << 8)) & 0x3fff
    return { width: w, height: h, alpha: false }
  }
  if (fourcc === 'VP8L' && d.length >= 5 && d[0] === 0x2f) {
    const bits = readU32LE(d, 1)
    const w = (bits & 0x3fff) + 1
    const h = ((bits >> 14) & 0x3fff) + 1
    return { width: w, height: h, alpha: ((bits >> 28) & 1) === 1 }
  }
  return {}
}

function parseWebp(b: Uint8Array, col: ParseCollector): { width?: number; height?: number; alpha?: boolean } {
  let width: number | undefined
  let height: number | undefined
  let alpha: boolean | undefined
  for (const c of parseWebpChunks(b)) {
    const d = b.subarray(c.dataStart, c.dataEnd)
    if (c.fourcc === 'VP8X' && d.length >= 10) {
      width = readU24LE(d, 4) + 1
      height = readU24LE(d, 7) + 1
      alpha = (d[0] & 0x10) !== 0
    } else if (c.fourcc === 'VP8 ' || c.fourcc === 'VP8L') {
      const info = parseWebpDimsFromImageChunk(c.fourcc, d)
      if (width === undefined) width = info.width
      if (height === undefined) height = info.height
      if (alpha === undefined) alpha = info.alpha
    } else if (c.fourcc === 'XMP ') {
      parseEmbeddedXmp(fromUtf8(d), col)
    } else if (c.fourcc === 'EXIF') {
      let tiff = d
      if (ascii(tiff, 0, 6) === 'Exif\u0000\u0000') tiff = tiff.subarray(6)
      parseTiffExif(tiff, col, 'WebP EXIF')
    } else if (c.fourcc === 'C2PA') {
      col.c2pa = true
    }
  }
  return { width, height, alpha }
}

export function parseImageMeta(bytes: Uint8Array): MetaReport {
  const format = detectFormat(bytes)
  const col = createCollector()
  let width: number | undefined
  let height: number | undefined
  try {
    if (format === 'jpeg') {
      const r = parseJpeg(bytes, col)
      width = r.width
      height = r.height
    } else if (format === 'png') {
      const r = parsePng(bytes, col)
      width = r.width
      height = r.height
    } else if (format === 'webp') {
      const r = parseWebp(bytes, col)
      width = r.width
      height = r.height
    } else if (format === 'tiff') {
      parseTiffExif(bytes, col, 'TIFF')
      scanRawForXmp(bytes, col)
    } else {
      scanRawForXmp(bytes, col)
    }
  } catch (e) {
    col.notes.push(`解析过程中出现异常：${e instanceof Error ? e.message : String(e)}`)
  }
  if (col.c2pa && !col.traces.some((t) => t.kind === 'c2pa')) {
    col.traces.push({
      kind: 'c2pa',
      title: 'C2PA / JUMBF 内容凭证',
      detail: '文件包含 C2PA（内容凭证）或 JUMBF 容器，可能带有来源与 AI 生成声明；本工具仅检测其存在，不解析签名内容',
    })
  }
  if (format === 'gif' || format === 'tiff' || format === 'bmp' || format === 'heif') {
    col.notes.push(`${FORMAT_LABEL[format]} 格式当前仅支持读取检测，隐式标识写入请使用 JPEG / PNG / WebP`)
  }
  if (format === 'unknown') {
    col.notes.push('未能识别图片格式，仅进行了通用字节扫描')
  }
  return {
    format,
    formatLabel: FORMAT_LABEL[format],
    width,
    height,
    labels: col.labels,
    traces: col.traces,
    hasExif: col.hasExif,
    hasXmp: col.hasXmp,
    c2pa: col.c2pa,
    fields: col.fields,
    notes: col.notes,
    writable: WRITABLE_FORMATS.includes(format),
  }
}

export { parseAigcJson }
