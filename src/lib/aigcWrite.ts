// 隐式标识写入引擎：JPEG / PNG / WebP 的 XMP TC260:AIGC 写入与读回校验
// 设计红线：只增不删、保留文件内全部既有元数据（EXIF/ICC/其他 XMP/C2PA 等），
// 已存在 TC260:AIGC 时原地更新，不产生重复标识。
import {
  ascii,
  concatBytes,
  crc32,
  fromUtf8,
  toUtf8,
  writeU32BE,
  writeU32LE,
  readU32LE,
  readU16BE,
  sha256Hex,
  asciiBytes,
} from './bytes'
import {
  type AigcFields,
  type AigcLabelRecord,
  type ImageFormat,
  type MetaReport,
  TC260_NS,
  WRITABLE_FORMATS,
  XMP_APP1_HEADER,
  FIELD_ORDER,
  buildHashBase,
  buildInnerJson,
  validateFields,
} from './aigcTypes'
import { scanJpegSegments, readPngChunks, parseWebpChunks, parseWebpDimsFromImageChunk, parseImageMeta, detectFormat } from './aigcContainers'
import { xmlEscape } from './aigcParse'

function attrEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function base64FromBytes(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[])
  }
  return btoa(bin)
}

function bytesToBase64(bytes: Uint8Array): string {
  return base64FromBytes(bytes)
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const idx = dataUrl.indexOf(',')
  if (idx < 0) throw new Error('无效的 data URL')
  const bin = atob(dataUrl.slice(idx + 1))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** 构造全新的 XMP 数据包（TC260 推荐方案：XMP 属性值为附录 E 内层对象） */
export function buildXmpPacket(innerJson: string): string {
  const attr = attrEscape(innerJson)
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="SAIG AIGC Label Tool 1.0">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `  <rdf:Description rdf:about="" xmlns:TC260="${TC260_NS}" TC260:AIGC="${attr}"/>`,
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('\n')
}

export type PatchMode = 'updated' | 'added' | 'replaced'

export interface PatchResult {
  packet: string
  mode: PatchMode
}

/**
 * 在既有 XMP 数据包中写入 TC260:AIGC：
 * - 已存在 TC260 命名空间与 AIGC 字段 → 原地更新其值（含重复项一并更新为同一份）
 * - 已存在 TC260 命名空间但无 AIGC 字段 → 追加 AIGC 属性，保留其它属性
 * - 未声明 TC260 命名空间 → 在首个 rdf:Description 上补充命名空间与属性
 */
export function patchXmpPacket(packet: string, innerJson: string): PatchResult {
  const attrVal = attrEscape(innerJson)
  const elVal = xmlEscape(innerJson)

  // 查找已绑定的 TC260 命名空间前缀
  let prefix = ''
  const nsRe = /xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']+)["']/g
  let m: RegExpExecArray | null
  while ((m = nsRe.exec(packet))) {
    if (m[2] === TC260_NS || /^http:\/\/www\.tc260\.org\.cn\/ns\/AIGC\/1\.0\/?$/i.test(m[2])) {
      prefix = m[1]
      break
    }
  }

  if (prefix) {
    const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // 1) 元素形式 <P:AIGC ...>值</P:AIGC>
    const elRe = new RegExp(`<(${esc}:AIGC)(\\s[^>]*)?>[\\s\\S]*?<\\/\\1>`, 'gi')
    if (elRe.test(packet)) {
      elRe.lastIndex = 0
      const next = packet.replace(elRe, (_all, qname: string, attrs?: string) => `<${qname}${attrs || ''}>${elVal}</${qname}>`)
      return { packet: next, mode: 'updated' }
    }
    // 2) 属性形式 P:AIGC="..."
    const attrRe = new RegExp(`((?:^|\\s)${esc}:AIGC\\s*=\\s*)(?:"[^"]*"|'[^']*')`, 'g')
    if (attrRe.test(packet)) {
      attrRe.lastIndex = 0
      const next = packet.replace(attrRe, (_all, lead: string) => `${lead}"${attrVal}"`)
      return { packet: next, mode: 'updated' }
    }
    // 3) 命名空间已有、属性缺失：补充到首个 rdf:Description
    return { packet: insertIntoFirstDescription(packet, ` ${prefix}:AIGC="${attrVal}"`), mode: 'added' }
  }

  // 未绑定 TC260 命名空间：确定可用前缀
  let usePrefix = 'TC260'
  if (new RegExp(`xmlns:${usePrefix}\\s*=`).test(packet)) usePrefix = 'TC260img'
  while (new RegExp(`xmlns:${usePrefix}\\s*=`).test(packet)) usePrefix += 'x'
  const decl = ` xmlns:${usePrefix}="${TC260_NS}" ${usePrefix}:AIGC="${attrVal}"`

  if (/<rdf:Description\b/i.test(packet)) {
    return { packet: insertIntoFirstDescription(packet, decl), mode: 'added' }
  }
  if (/<\/rdf:RDF>/i.test(packet)) {
    return {
      packet: packet.replace(/<\/rdf:RDF>/i, ` <rdf:Description rdf:about=""${decl}/>\n </rdf:RDF>`),
      mode: 'added',
    }
  }
  return { packet: buildXmpPacket(innerJson), mode: 'replaced' }
}

function insertIntoFirstDescription(packet: string, insertion: string): string {
  const re = /<rdf:Description\b[^>]*?(\/?)>/i
  const m = re.exec(packet)
  if (!m) return packet
  const tag = m[0]
  const selfClosing = m[1] === '/'
  const insertAt = selfClosing ? tag.length - 2 : tag.length - 1
  const newTag = tag.slice(0, insertAt) + insertion + tag.slice(insertAt)
  return packet.slice(0, m.index) + newTag + packet.slice(m.index + tag.length)
}

/* ------------------------------ JPEG ------------------------------ */

function writeJpeg(bytes: Uint8Array, innerJson: string): { out: Uint8Array; updatedInPlace: boolean; method: string } {
  const segs = scanJpegSegments(bytes)
  const xmpSeg = segs.find((s) => {
    if (s.marker !== 0xe1) return false
    const head = ascii(bytes, s.dataStart, Math.min(s.dataStart + 30, s.dataEnd))
    return head.startsWith('http://ns.adobe.com/xap/1.0/\u0000')
  })
  const headerBytes = asciiBytes(XMP_APP1_HEADER)
  if (xmpSeg) {
    const payload = bytes.subarray(xmpSeg.dataStart, xmpSeg.dataEnd)
    const xmpText = fromUtf8(payload.subarray(XMP_APP1_HEADER.length))
    const patched = patchXmpPacket(xmpText, innerJson).packet
    const newPayload = concatBytes([headerBytes, toUtf8(patched)])
    if (newPayload.length + 2 > 0xffff) throw new Error('写入后的 XMP 数据包超出 JPEG APP1 单段 64KB 上限')
    const seg = concatBytes([new Uint8Array([0xff, 0xe1]), new Uint8Array([(newPayload.length + 2) >> 8, (newPayload.length + 2) & 0xff]), newPayload])
    // 仅替换原 XMP APP1 段，其余段原样保留
    return {
      out: concatBytes([bytes.subarray(0, xmpSeg.start), seg, bytes.subarray(xmpSeg.end)]),
      updatedInPlace: true,
      method: 'JPEG：原地更新既有 APP1 XMP 段中的 TC260:AIGC（保留其余全部段）',
    }
  }
  const packet = buildXmpPacket(innerJson)
  const newPayload = concatBytes([headerBytes, toUtf8(packet)])
  if (newPayload.length + 2 > 0xffff) throw new Error('XMP 数据包超出 JPEG APP1 单段 64KB 上限')
  const seg = concatBytes([new Uint8Array([0xff, 0xe1]), new Uint8Array([(newPayload.length + 2) >> 8, (newPayload.length + 2) & 0xff]), newPayload])
  // 插入点：SOI 之后、JFIF APP0 之后（若有），保证 JFIF 仍位于文件最前
  let insertAt = 2
  const first = segs[0]
  if (first && first.marker === 0xe0) insertAt = first.end
  return {
    out: concatBytes([bytes.subarray(0, insertAt), seg, bytes.subarray(insertAt)]),
    updatedInPlace: false,
    method: 'JPEG：在文件头新增 APP1 XMP 段写入 TC260:AIGC（原有段全部保留）',
  }
}

/* ------------------------------ PNG ------------------------------ */

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = asciiBytes(type)
  const crc = crc32(concatBytes([typeBytes, data]))
  return concatBytes([writeU32BE(data.length), typeBytes, data, writeU32BE(crc)])
}

function buildItxtXmpChunk(packet: string): Uint8Array {
  const data = concatBytes([
    toUtf8('XML:com.adobe.xmp\u0000'),
    new Uint8Array([0x00, 0x00]), // 未压缩，压缩方法 0
    new Uint8Array([0x00]), // 语言标签为空
    new Uint8Array([0x00]), // 翻译关键词为空
    toUtf8(packet),
  ])
  return buildPngChunk('iTXt', data)
}

async function inflateBytes(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate')
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds)
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

interface PngTextInfo {
  keyword: string
  compressed: boolean
  text: string
}

async function readPngTextForWrite(type: 'tEXt' | 'iTXt' | 'zTXt', data: Uint8Array): Promise<PngTextInfo | null> {
  const z = data.indexOf(0)
  if (z < 0) return null
  const keyword = ascii(data, 0, z)
  if (type === 'tEXt') return { keyword, compressed: false, text: fromUtf8(data.subarray(z + 1)) }
  if (type === 'zTXt') {
    const raw = await inflateBytes(data.subarray(z + 2))
    return { keyword, compressed: true, text: fromUtf8(raw) }
  }
  const compFlag = data[z + 1] ?? 0
  let p = z + 3
  const langEnd = data.indexOf(0, p)
  if (langEnd < 0) return null
  p = langEnd + 1
  const transEnd = data.indexOf(0, p)
  if (transEnd < 0) return null
  p = transEnd + 1
  if (compFlag !== 0) {
    const raw = await inflateBytes(data.subarray(p))
    return { keyword, compressed: true, text: fromUtf8(raw) }
  }
  return { keyword, compressed: false, text: fromUtf8(data.subarray(p)) }
}

async function writePng(bytes: Uint8Array, innerJson: string): Promise<{ out: Uint8Array; updatedInPlace: boolean; method: string }> {
  const chunks = readPngChunks(bytes)
  const replacements: { start: number; end: number; data: Uint8Array }[] = []
  let updatedInPlace = false
  let anyXmp = false
  for (const c of chunks) {
    if (c.type !== 'iTXt' && c.type !== 'tEXt' && c.type !== 'zTXt') continue
    const info = await readPngTextForWrite(c.type, bytes.subarray(c.dataStart, c.dataEnd))
    if (!info || info.keyword !== 'XML:com.adobe.xmp') continue
    anyXmp = true
    const patched = patchXmpPacket(info.text, innerJson).packet
    replacements.push({ start: c.start, end: c.end, data: buildItxtXmpChunk(patched) })
    updatedInPlace = true
  }
  if (anyXmp) {
    return {
      out: spliceReplacements(bytes, replacements),
      updatedInPlace,
      method: 'PNG：原地更新既有 XMP 文本块（iTXt · XML:com.adobe.xmp）中的 TC260:AIGC（保留全部既有块）',
    }
  }
  const xmpChunk = buildItxtXmpChunk(buildXmpPacket(innerJson))
  const iend = chunks.find((c) => c.type === 'IEND')
  const insertAt = iend ? iend.start : bytes.length
  return {
    out: concatBytes([bytes.subarray(0, insertAt), xmpChunk, bytes.subarray(insertAt)]),
    updatedInPlace: false,
    method: 'PNG：在 IEND 前新增 iTXt XMP 块写入 TC260:AIGC（原有块全部保留）',
  }
}

function spliceReplacements(bytes: Uint8Array, reps: { start: number; end: number; data: Uint8Array }[]): Uint8Array {
  reps.sort((a, b) => a.start - b.start)
  const parts: Uint8Array[] = []
  let pos = 0
  for (const r of reps) {
    if (r.start < pos) continue
    parts.push(bytes.subarray(pos, r.start))
    parts.push(r.data)
    pos = r.end
  }
  parts.push(bytes.subarray(pos))
  return concatBytes(parts)
}

/* ------------------------------ WebP ------------------------------ */

function webpChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const pad = data.length & 1 ? new Uint8Array([0]) : new Uint8Array(0)
  return concatBytes([asciiBytes(fourcc), writeU32LE(data.length), data, pad])
}

function writeWebp(bytes: Uint8Array, innerJson: string): { out: Uint8Array; updatedInPlace: boolean; method: string } {
  const chunks = parseWebpChunks(bytes)
  const xmpChunk = chunks.find((c) => c.fourcc === 'XMP ')
  const vp8x = chunks.find((c) => c.fourcc === 'VP8X')
  const imageChunk = chunks.find((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L')

  if (xmpChunk) {
    const oldText = fromUtf8(bytes.subarray(xmpChunk.dataStart, xmpChunk.dataEnd))
    const patched = patchXmpPacket(oldText, innerJson).packet
    const reps: { start: number; end: number; data: Uint8Array }[] = [
      { start: xmpChunk.start, end: xmpChunk.end, data: webpChunk('XMP ', toUtf8(patched)) },
    ]
    // 若 VP8X 存在但未置 XMP 标志位，顺手置位（保留其余标志位与画布尺寸）
    if (vp8x && (bytes[vp8x.dataStart] & 0x04) === 0) {
      const d = bytes.slice(vp8x.dataStart, vp8x.dataEnd)
      d[0] = d[0] | 0x04
      reps.push({ start: vp8x.start, end: vp8x.end, data: webpChunk('VP8X', d) })
    }
    return {
      out: spliceReplacements(bytes, reps),
      updatedInPlace: true,
      method: 'WebP：原地更新既有 XMP 块中的 TC260:AIGC（保留图像数据与其他块）',
    }
  }

  // 无 XMP 块：需要扩展格式 VP8X
  const body: Uint8Array[] = []
  let method = ''
  if (vp8x) {
    const d = bytes.slice(vp8x.dataStart, vp8x.dataEnd)
    d[0] = d[0] | 0x04
    for (const c of chunks) {
      if (c === vp8x) body.push(webpChunk('VP8X', d))
      else body.push(bytes.subarray(c.start, Math.min(c.end, bytes.length)))
    }
    body.push(webpChunk('XMP ', toUtf8(buildXmpPacket(innerJson))))
    method = 'WebP：置位 VP8X 的 XMP 标志并追加 XMP 块写入 TC260:AIGC（保留图像数据与其他块）'
  } else {
    // 简易格式（仅 VP8/VP8L）：构造 VP8X 扩展头
    let width = 0
    let height = 0
    let alpha = false
    if (imageChunk) {
      const info = parseWebpDimsFromImageChunk(imageChunk.fourcc, bytes.subarray(imageChunk.dataStart, imageChunk.dataEnd))
      width = info.width || 0
      height = info.height || 0
      alpha = !!info.alpha
    }
    if (!width || !height) throw new Error('无法从 WebP 图像块解析画布尺寸，不能安全生成 VP8X 扩展头')
    const flags = 0x04 | (alpha ? 0x10 : 0)
    const vp8xData = new Uint8Array(10)
    vp8xData[0] = flags
    const w = width - 1
    const h = height - 1
    vp8xData[4] = w & 0xff
    vp8xData[5] = (w >> 8) & 0xff
    vp8xData[6] = (w >> 16) & 0xff
    vp8xData[7] = h & 0xff
    vp8xData[8] = (h >> 8) & 0xff
    vp8xData[9] = (h >> 16) & 0xff
    body.push(webpChunk('VP8X', vp8xData))
    for (const c of chunks) body.push(bytes.subarray(c.start, Math.min(c.end, bytes.length)))
    body.push(webpChunk('XMP ', toUtf8(buildXmpPacket(innerJson))))
    method = 'WebP：为简易格式新增 VP8X 扩展头并追加 XMP 块写入 TC260:AIGC（图像数据原样保留）'
  }
  const bodyLen = body.reduce((n, b) => n + b.length, 0)
  const total = 12 + bodyLen
  const header = concatBytes([asciiBytes('RIFF'), writeU32LE(total - 8), asciiBytes('WEBP')])
  return { out: concatBytes([header, ...body]), updatedInPlace: false, method }
}

/* ------------------------------ 完整性校验值与读回验证 ------------------------------ */

export const INTEGRITY_PREFIX = 'S256:'

/** 依据字段内容计算完整性校验值（SHA-256 前 40 位十六进制），写入 ReservedCode1 供后续核验是否被篡改 */
export async function makeIntegrityCode(fields: AigcFields): Promise<string> {
  const hash = await sha256Hex(toUtf8(buildHashBase(fields)))
  return INTEGRITY_PREFIX + hash.slice(0, 40)
}

export interface IntegrityCheck {
  algo: string
  expected: string
  computed: string
  match: boolean
}

export async function verifyIntegrity(fields: AigcFields): Promise<IntegrityCheck | null> {
  const code = fields.ReservedCode1 || ''
  if (!code.startsWith(INTEGRITY_PREFIX)) return null
  const computed = await makeIntegrityCode(fields)
  return { algo: 'SHA-256（前 40 位十六进制）', expected: code, computed, match: computed === code }
}

export interface VerificationResult {
  ok: boolean
  format: ImageFormat
  found: AigcLabelRecord | null
  mismatches: string[]
  integrity: IntegrityCheck | null
  report: MetaReport
}

function fieldsEqual(a: AigcFields, b: AigcFields): boolean {
  for (const k of FIELD_ORDER) if ((a[k] ?? '') !== (b[k] ?? '')) return false
  return true
}

/** 读回校验：重新解析写入后的字节，确认字段一致、校验值有效、原有其他标识未被破坏 */
export async function verifyReadBack(out: Uint8Array, expected: AigcFields, before?: MetaReport): Promise<VerificationResult> {
  const report = parseImageMeta(out)
  const mismatches: string[] = []
  const found = report.labels.find((l) => l.scheme === 'xmp-tc260' && l.fieldName.toUpperCase().endsWith('AIGC')) || report.labels.find((l) => l.scheme === 'xmp-tc260') || null
  if (!found) {
    mismatches.push('读回时未在 XMP（TC260 命名空间）中找到 AIGC 隐式标识')
  } else {
    if (!fieldsEqual(found.fields, expected)) {
      for (const k of FIELD_ORDER) {
        if ((found.fields[k] ?? '') !== (expected[k] ?? '')) mismatches.push(`字段 ${k} 读回值与写入值不一致`)
      }
    }
    if (!found.valid) mismatches.push(...found.issues.map((x) => `读回校验：${x}`))
  }
  const tcount = report.labels.filter((l) => l.scheme === 'xmp-tc260').length
  if (tcount > 1) mismatches.push(`读回发现 ${tcount} 份 TC260 标识，未满足“仅保留一份隐式标识”`)
  const integrity = await verifyIntegrity(found ? found.fields : expected)
  if (integrity && !integrity.match) mismatches.push('ReservedCode1 完整性校验值与当前字段内容不匹配（标识可能被改动）')
  if (before) {
    for (const l of before.labels) {
      if (l.scheme === 'xmp-tc260') continue
      if (!report.labels.some((x) => x.scheme === l.scheme && x.fieldName === l.fieldName && x.rawValue === l.rawValue)) {
        mismatches.push(`写入后原有标识（${l.scheme} · ${l.fieldName}）缺失，疑似被破坏`)
      }
    }
    if (before.c2pa && !report.c2pa) mismatches.push('写入后原有 C2PA 内容凭证缺失')
  }
  return { ok: mismatches.length === 0, format: report.format, found, mismatches, integrity, report }
}

export interface WriteResult {
  bytes: Uint8Array
  format: ImageFormat
  updatedInPlace: boolean
  method: string
  fields: AigcFields
  verification: VerificationResult
}

/**
 * 写入隐式标识（TC260 XMP），写入后立即独立读回校验。
 * 红线：本函数不做任何删除或覆盖除 TC260:AIGC 以外的操作。
 */
export async function writeAigcLabel(
  input: Uint8Array,
  fieldsIn: AigcFields,
  opts: { autoIntegrity?: boolean } = {}
): Promise<WriteResult> {
  const format = detectFormat(input)
  if (!WRITABLE_FORMATS.includes(format)) {
    throw new Error('当前文件格式不支持写入隐式标识，请使用 JPEG / PNG / WebP 图片')
  }
  let fields: AigcFields = { ...fieldsIn }
  if (!fields.ReservedCode1 && opts.autoIntegrity !== false) {
    fields.ReservedCode1 = await makeIntegrityCode(fields)
  }
  const issues = validateFields(fields)
  if (issues.length) throw new Error(issues.join('；'))
  const before = parseImageMeta(input)
  const innerJson = buildInnerJson(fields)

  let res: { out: Uint8Array; updatedInPlace: boolean; method: string }
  if (format === 'jpeg') res = writeJpeg(input, innerJson)
  else if (format === 'png') res = await writePng(input, innerJson)
  else res = writeWebp(input, innerJson)

  const verification = await verifyReadBack(res.out, fields, before)
  return { bytes: res.out, format, updatedInPlace: res.updatedInPlace, method: res.method, fields, verification }
}

// 保持导出以供其它模块按需使用
export { readU16BE, readU32LE }
