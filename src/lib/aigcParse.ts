// 隐式标识解析底层：XMP 数据包、GB 45438 字段值、EXIF/TIFF 元数据
import { readU16BE, readU16LE, readU32BE, readU32LE, ascii, fromUtf8, concatBytes } from './bytes'
import {
  type AigcFields,
  type AigcLabelRecord,
  type AiTrace,
  type MetaField,
  TC260_NS,
  AIGC_NS_ALT,
  normalizeFields,
  validateLabelFields,
} from './aigcTypes'

export interface ParseCollector {
  labels: AigcLabelRecord[]
  traces: AiTrace[]
  fields: MetaField[]
  hasExif: boolean
  hasXmp: boolean
  c2pa: boolean
  notes: string[]
}

export function createCollector(): ParseCollector {
  return { labels: [], traces: [], fields: [], hasExif: false, hasXmp: false, c2pa: false, notes: [] }
}

export function xmlUnescape(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function stripCdata(s: string): string {
  const t = s.trim()
  const m = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(t)
  return m ? m[1] : t
}

/** 解析 XMP 属性值（可能是内层对象或带 AIGC 包装的完整字符串，甚至二次编码的字符串） */
export function parseAigcJson(raw: string): { fields: AigcFields; wrapped: boolean } | null {
  let text = stripCdata(xmlUnescape(raw)).trim()
  if (!text) return null
  let parsed: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      parsed = JSON.parse(text)
    } catch {
      // 尝试提取第一个完整 JSON 对象
      const start = text.indexOf('{')
      const end = text.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          parsed = JSON.parse(text.slice(start, end + 1))
        } catch {
          return null
        }
      } else {
        return null
      }
    }
    if (typeof parsed === 'string') {
      text = parsed.trim()
      continue
    }
    break
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  let source: Record<string, unknown> | null = null
  let wrapped = false
  if (obj.AIGC && typeof obj.AIGC === 'object' && !Array.isArray(obj.AIGC)) {
    source = obj.AIGC as Record<string, unknown>
    wrapped = true
  } else if ('Label' in obj || 'ContentProducer' in obj || 'ProduceID' in obj) {
    source = obj
  } else {
    // 大小写不敏感寻找 aigc 键
    const key = Object.keys(obj).find((k) => k.toLowerCase() === 'aigc')
    if (key && obj[key] && typeof obj[key] === 'object') {
      source = obj[key] as Record<string, unknown>
      wrapped = true
    }
  }
  if (!source) return null
  const fields = normalizeFields(source)
  return { fields, wrapped }
}

function pushLabel(col: ParseCollector, rec: AigcLabelRecord) {
  const dup = col.labels.some((x) => x.scheme === rec.scheme && x.fieldName === rec.fieldName && x.rawValue === rec.rawValue)
  if (!dup) col.labels.push(rec)
}

export function addStructuredLabel(col: ParseCollector, scheme: AigcLabelRecord['scheme'], fieldName: string, rawValue: string, namespace?: string) {
  const parsed = parseAigcJson(rawValue)
  if (!parsed) return false
  const issues = validateLabelFields(parsed.fields, parsed.fields.Label)
  pushLabel(col, {
    scheme,
    fieldName,
    rawValue: rawValue.trim(),
    wrapped: parsed.wrapped,
    fields: parsed.fields,
    valid: issues.length === 0,
    issues,
    namespace,
  })
  return true
}

/** 扫描文本中可能存在的 AI 来源线索（IPTC digitalSourceType、常见生成工具痕迹） */
const TOOL_RE = /(Midjourney|Stable\s*Diffusion|AUTOMATIC1111|ComfyUI|DALL[·\- ]?E|Adobe\s*Firefly|NovelAI|InvokeAI|Leonardo\.?Ai|Ideogram|Flux\.?1|Imagen|即梦|可灵|通义万相|文心一格|豆包|海螺\s*AI|腾讯元宝|智谱清言|讯飞星火)/i

export function scanAiTraces(col: ParseCollector, text: string, where: string) {
  if (!text) return
  const ds = /(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia|DigitalSourceType[^<]{0,200})/i.exec(text)
  if (ds && /trainedAlgorithmicMedia|algorithmicMedia/i.test(ds[0])) {
    if (!col.traces.some((t) => t.kind === 'iptc-digital-source')) {
      col.traces.push({
        kind: 'iptc-digital-source',
        title: 'IPTC 数字来源类型',
        detail: `在${where}中发现 DigitalSourceType 含 trainedAlgorithmicMedia（训练算法媒体）声明`,
      })
    }
  }
  const tool = TOOL_RE.exec(text)
  if (tool) {
    if (!col.traces.some((t) => t.kind === 'generation-params' && t.detail.includes(tool[1]))) {
      col.traces.push({
        kind: 'generation-params',
        title: '生成工具痕迹',
        detail: `在${where}中发现“${tool[1]}”相关字样，可能为 AI 生成工具写入的线索`,
      })
    }
  }
}

/** 解析一个 XMP 数据包（xmpmeta / rdf:RDF 文本） */
export function parseXmpPacket(packet: string, col: ParseCollector) {
  if (!packet || !/AIGC|aigc|DigitalSourceType|trainedAlgorithmicMedia/i.test(packet)) {
    // 仍然扫描工具痕迹
    scanAiTraces(col, packet, 'XMP')
    return
  }
  col.hasXmp = true
  const nsMap = new Map<string, string>()
  const nsRe = /xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']+)["']/g
  let m: RegExpExecArray | null
  while ((m = nsRe.exec(packet))) nsMap.set(m[1], m[2])

  let foundAny = false
  // 元素形式：<prefix:AIGC ...>value</prefix:AIGC>
  const elRe = /<((?:[A-Za-z_][\w.-]*:)?)AIGC(?=[\s/>])([^>]*)>([\s\S]*?)<\/\1AIGC>/gi
  while ((m = elRe.exec(packet))) {
    const qname = `${m[1]}AIGC`
    const prefix = m[1].replace(/:$/, '')
    const ns = prefix ? nsMap.get(prefix) || '' : ''
    const raw = m[3]
    let scheme: AigcLabelRecord['scheme'] = 'xmp-other'
    if (ns === TC260_NS || /tc260\.org\.cn/i.test(ns)) scheme = 'xmp-tc260'
    else if (ns === AIGC_NS_ALT || /aigc/i.test(ns) || /aigc/i.test(prefix)) scheme = 'xmp-aigc'
    if (addStructuredLabel(col, scheme, qname, raw, ns)) foundAny = true
  }
  // 属性形式：<rdf:Description TC260:AIGC="..." />
  const attrRe = /<rdf:Description\b[^>]*?>/gi
  while ((m = attrRe.exec(packet))) {
    const tag = m[0]
    const aRe = /(?:^|\s)((?:[A-Za-z_][\w.-]*:)?AIGC)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
    let am: RegExpExecArray | null
    while ((am = aRe.exec(tag))) {
      const qname = am[1]
      const prefix = qname.includes(':') ? qname.split(':')[0] : ''
      const ns = prefix ? nsMap.get(prefix) || '' : ''
      const raw = am[2] !== undefined ? am[2] : am[3] || ''
      let scheme: AigcLabelRecord['scheme'] = 'xmp-other'
      if (ns === TC260_NS || /tc260\.org\.cn/i.test(ns)) scheme = 'xmp-tc260'
      else if (ns === AIGC_NS_ALT || /aigc/i.test(ns) || /aigc/i.test(prefix)) scheme = 'xmp-aigc'
      if (addStructuredLabel(col, scheme, qname, raw, ns)) foundAny = true
    }
  }
  if (!foundAny && /\bAIGC\b/i.test(packet)) {
    // 某些工具把 AIGC 写在其它结构化字段里：尝试抓取包含 AIGC 的 JSON 片段
    const jsonRe = /\{"AIGC"\s*:\s*\{[^{}]*\}\}/gi
    let jm: RegExpExecArray | null
    while ((jm = jsonRe.exec(packet))) {
      if (addStructuredLabel(col, 'xmp-other', 'AIGC', jm[0])) foundAny = true
    }
  }
  scanAiTraces(col, packet, 'XMP')
}

/** 从 XMP 中提取完整数据包 */
export function extractXmpPacketsFromText(text: string): string[] {
  const out: string[] = []
  const re = /<x:xmpmeta\b[\s\S]*?<\/x:xmpmeta>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push(m[0])
  if (!out.length) {
    const re2 = /<rdf:RDF\b[\s\S]*?<\/rdf:RDF>/gi
    while ((m = re2.exec(text))) out.push(m[0])
  }
  return out
}

/** 解码 EXIF UserComment 的 8 字节字符集前缀 */
export function decodeUserComment(raw: Uint8Array, littleEndian: boolean): { text: string; charset: string } {
  if (raw.length === 0) return { text: '', charset: 'empty' }
  const head = ascii(raw, 0, Math.min(8, raw.length)).replace(/\u0000/g, '')
  let body = raw
  let charset = 'undefined'
  if (raw.length >= 8) {
    if (head === 'ASCII') {
      body = raw.subarray(8)
      charset = 'ASCII'
    } else if (head === 'UNICODE') {
      body = raw.subarray(8)
      charset = 'UNICODE'
    } else if (head === 'JIS') {
      body = raw.subarray(8)
      charset = 'JIS'
    } else if (head === '') {
      body = raw.subarray(8)
      charset = 'undefined'
    }
  }
  let text = ''
  if (charset === 'UNICODE') {
    // 依 EXIF 规范为 UCS-2；按 TIFF 字节序解码，若出现大量 NUL 则换序重试
    const dec = (le: boolean): string => {
      let s = ''
      for (let i = 0; i + 1 < body.length; i += 2) {
        const code = le ? body[i] | (body[i + 1] << 8) : (body[i] << 8) | body[i + 1]
        if (code) s += String.fromCharCode(code)
      }
      try {
        return decodeURIComponent(escape(s))
      } catch {
        return s
      }
    }
    const first = dec(littleEndian)
    const second = dec(!littleEndian)
    text = (first.match(/[\u4e00-\u9fff\w{]/g) || []).length >= (second.match(/[\u4e00-\u9fff\w{]/g) || []).length ? first : second
  } else {
    text = fromUtf8(body)
  }
  return { text: text.replace(/\u0000+$/g, '').replace(/\u0000/g, '').trim(), charset }
}

const TIFF_TAGS = new Set([0x010e, 0x0131, 0x013b, 0x9286, 0x02bc])

/** 解析 TIFF（EXIF）结构，提取 UserComment、ImageDescription、Software、Artist、TIFF-XMP 等 */
export function parseTiffExif(tiff: Uint8Array, col: ParseCollector, where = 'EXIF') {
  if (tiff.length < 8) return
  col.hasExif = true
  const bom = ascii(tiff, 0, 2)
  const le = bom === 'II'
  const be = bom === 'MM'
  if (!le && !be) return
  const u16 = (b: Uint8Array, o: number) => (le ? readU16LE(b, o) : readU16BE(b, o))
  const u32 = (b: Uint8Array, o: number) => (le ? readU32LE(b, o) : readU32BE(b, o))
  const magic = u16(tiff, 2)
  if (magic !== 42) return
  const ifdOff = u32(tiff, 4)
  if (ifdOff + 2 > tiff.length) return
  const count = u16(tiff, ifdOff)
  const entries: { tag: number; type: number; count: number; valueOff: number }[] = []
  for (let i = 0; i < count; i++) {
    const off = ifdOff + 2 + i * 12
    if (off + 12 > tiff.length) break
    entries.push({ tag: u16(tiff, off), type: u16(tiff, off + 2), count: u32(tiff, off + 4), valueOff: off + 8 })
  }
  for (const e of entries) {
    if (!TIFF_TAGS.has(e.tag)) continue
    const sizeMap: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }
    const esize = sizeMap[e.type] || 1
    const total = e.count * esize
    let data: Uint8Array
    if (total <= 4) data = tiff.subarray(e.valueOff, e.valueOff + total)
    else {
      const o = u32(tiff, e.valueOff)
      if (o + total > tiff.length) continue
      data = tiff.subarray(o, o + total)
    }
    if (e.tag === 0x9286) {
      const { text, charset } = decodeUserComment(data, le)
      if (!text) continue
      addField(col, 'EXIF UserComment', text)
      const added = /\{[\s\S]*"AIGC"/i.test(text) || /"Label"\s*:/.test(text) ? addStructuredLabel(col, 'exif-usercomment', 'UserComment', text) : false
      if (!added) {
        if (/(Steps:|Negative prompt|Sampler|CFG scale|Stable Diffusion|ComfyUI|Midjourney|DALL[·\- ]?E|prompt)/i.test(text)) {
          col.traces.push({
            kind: 'generation-params',
            title: '生成参数痕迹',
            detail: 'EXIF UserComment 中发现 AI 绘图工具生成的参数文本（可能来自 Stable Diffusion / ComfyUI 等）',
          })
        }
      }
      if (added) col.notes.push(`已在 ${where} UserComment（字符集 ${charset}）中读取到 AIGC 隐式标识`)
    } else if (e.tag === 0x02bc) {
      const xmpText = fromUtf8(data)
      col.hasXmp = true
      parseXmpPacket(xmpText, col)
    } else {
      const text = fromUtf8(data).replace(/\u0000+$/g, '').trim()
      if (!text) continue
      const label = e.tag === 0x010e ? 'EXIF ImageDescription' : e.tag === 0x0131 ? 'EXIF Software' : 'EXIF Artist'
      addField(col, label, text)
      if (/(Stable Diffusion|ComfyUI|Midjourney|DALL[·\- ]?E|NovelAI|Adobe Firefly|即梦|可灵|通义万相|文心一格|豆包)/i.test(text)) {
        if (!col.traces.some((t) => t.kind === 'generation-params')) {
          col.traces.push({ kind: 'generation-params', title: '生成工具痕迹', detail: `${label} 中发现 AI 生成工具字样` })
        }
      }
    }
  }
}

export function addField(col: ParseCollector, key: string, value: string, max = 800) {
  const clean = value.replace(/\u0000/g, '').trim()
  if (!clean) return
  if (col.fields.some((f) => f.key === key && f.value === clean)) return
  const truncated = clean.length > max
  col.fields.push({ key, value: truncated ? clean.slice(0, max) + '…' : clean, truncated })
}

/** 合并来自多个来源的重复字段/标识 */
export function mergeCollector(target: ParseCollector, src: ParseCollector) {
  for (const l of src.labels) {
    if (!target.labels.some((x) => x.scheme === l.scheme && x.fieldName === l.fieldName && x.rawValue === l.rawValue)) target.labels.push(l)
  }
  for (const t of src.traces) {
    if (!target.traces.some((x) => x.kind === t.kind && x.detail === t.detail)) target.traces.push(t)
  }
  for (const f of src.fields) addField(target, f.key, f.value)
  target.hasExif = target.hasExif || src.hasExif
  target.hasXmp = target.hasXmp || src.hasXmp
  target.c2pa = target.c2pa || src.c2pa
  for (const n of src.notes) if (!target.notes.includes(n)) target.notes.push(n)
}

export function bytesIndexOf(bytes: Uint8Array, needle: Uint8Array, from = 0): number {
  if (!needle.length) return from
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

/** 以 UTF-8 粗略扫描二进制中的 XMP 数据包 */
export function scanRawForXmp(bytes: Uint8Array, col: ParseCollector) {
  const text = fromUtf8(bytes)
  const packets = extractXmpPacketsFromText(text)
  for (const p of packets) parseXmpPacket(p, col)
  if (/\{"AIGC"\s*:\s*\{/.test(text)) {
    const re = /\{"AIGC"\s*:\s*\{[^{}]*\}\}/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) addStructuredLabel(col, 'other', 'AIGC', m[0])
  }
}

export function parseEmbeddedXmp(xmpText: string, col: ParseCollector) {
  col.hasXmp = true
  const packets = extractXmpPacketsFromText(xmpText)
  if (packets.length) {
    for (const p of packets) parseXmpPacket(p, col)
  } else {
    parseXmpPacket(xmpText, col)
  }
}

export { concatBytes }
