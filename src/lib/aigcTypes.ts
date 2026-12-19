// AIGC 标识数据模型与国标字段校验
// 依据：
// 1. 《人工智能生成合成内容标识办法》（2025-09-01 施行）
// 2. GB 45438-2025《网络安全技术 人工智能生成合成内容标识方法》附录 E
// 3. TC260-PG-20259A《网络安全标准实践指南——人工智能生成合成内容标识方法 文件元数据隐式标识 图片文件》(V1.0-202508)

export const TC260_NS = 'http://www.tc260.org.cn/ns/AIGC/1.0/'
export const TC260_PREFIX = 'TC260'
export const AIGC_NS_ALT = 'http://www.ai-aigc.org/ns/1.0/'
export const XMP_APP1_HEADER = 'http://ns.adobe.com/xap/1.0/\u0000'
export const EXIF_APP1_HEADER = 'Exif\u0000\u0000'

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff' | 'bmp' | 'heif' | 'unknown'

export const FORMAT_LABEL: Record<ImageFormat, string> = {
  jpeg: 'JPEG',
  png: 'PNG',
  webp: 'WebP',
  gif: 'GIF',
  tiff: 'TIFF',
  bmp: 'BMP',
  heif: 'HEIF/AVIF',
  unknown: '未知格式',
}

export const WRITABLE_FORMATS: ImageFormat[] = ['jpeg', 'png', 'webp']

export interface AigcFields {
  Label: string
  ContentProducer: string
  ProduceID: string
  ReservedCode1: string
  ContentPropagator: string
  PropagateID: string
  ReservedCode2: string
}

export const FIELD_ORDER: (keyof AigcFields)[] = [
  'Label',
  'ContentProducer',
  'ProduceID',
  'ReservedCode1',
  'ContentPropagator',
  'PropagateID',
  'ReservedCode2',
]

export const FIELD_LABEL: Record<keyof AigcFields, string> = {
  Label: '生成合成标签',
  ContentProducer: '服务提供者',
  ProduceID: '内容制作编号',
  ReservedCode1: '预留字段 1',
  ContentPropagator: '传播服务提供者',
  PropagateID: '内容传播编号',
  ReservedCode2: '预留字段 2',
}

export const LABEL_MEANING: Record<string, string> = {
  '1': '属于人工智能生成合成内容',
  '2': '可能为人工智能生成合成内容',
  '3': '疑似为人工智能生成合成内容',
}

export type LabelScheme =
  | 'xmp-tc260'
  | 'xmp-aigc'
  | 'xmp-other'
  | 'exif-usercomment'
  | 'png-text'
  | 'jpeg-comment'
  | 'other'

export const SCHEME_LABEL: Record<LabelScheme, string> = {
  'xmp-tc260': 'XMP · TC260:AIGC（推荐方案）',
  'xmp-aigc': 'XMP · AIGC 扩展命名空间',
  'xmp-other': 'XMP · AIGC 字段',
  'exif-usercomment': 'EXIF UserComment（备选方案）',
  'png-text': 'PNG 文本块 AIGC（备选方案）',
  'jpeg-comment': 'JPEG 注释段',
  other: '其他位置',
}

export interface AigcLabelRecord {
  scheme: LabelScheme
  fieldName: string
  rawValue: string
  /** 原值是否为 GB 45438 附录 E 的 {"AIGC":{...}} 外层包装 */
  wrapped: boolean
  fields: AigcFields
  valid: boolean
  issues: string[]
  namespace?: string
  /** 维护/兼容用途：来源容器中的字符集说明 */
  charset?: string
}

export interface AiTrace {
  kind: 'c2pa' | 'iptc-digital-source' | 'generation-params' | 'other'
  title: string
  detail: string
}

export interface MetaField {
  key: string
  value: string
  truncated?: boolean
}

export interface MetaReport {
  format: ImageFormat
  formatLabel: string
  width?: number
  height?: number
  labels: AigcLabelRecord[]
  traces: AiTrace[]
  hasExif: boolean
  hasXmp: boolean
  c2pa: boolean
  fields: MetaField[]
  notes: string[]
  writable: boolean
}

export function emptyFields(): AigcFields {
  return {
    Label: '1',
    ContentProducer: '',
    ProduceID: '',
    ReservedCode1: '',
    ContentPropagator: '',
    PropagateID: '',
    ReservedCode2: '',
  }
}

/** GB 45438-2025 附录 E 对字段取值的字符要求：0x21、0x23~0x5B、0x5D~0x7E（不含反斜杠），以及双引号 */
const ALLOWED_CHARS = /^[\x21-\x5B\x5D-\x7E]*$/

export function hasIllegalChars(value: string): boolean {
  return !ALLOWED_CHARS.test(value)
}

export function validateFields(fields: AigcFields): string[] {
  const issues: string[] = []
  if (!['1', '2', '3'].includes(fields.Label)) issues.push('生成合成标签 Label 只能为 1（属于）、2（可能）或 3（疑似）')
  const required: (keyof AigcFields)[] = ['ContentProducer', 'ProduceID', 'ContentPropagator', 'PropagateID']
  for (const k of required) {
    const v = fields[k] ?? ''
    if (!v) issues.push(`${FIELD_LABEL[k]}（${k}）不能为空`)
    else if (hasIllegalChars(v)) issues.push(`${FIELD_LABEL[k]}（${k}）含国标不允许的字符，请使用字母、数字、连字符等 ASCII 字符（不含空格与反斜杠）`)
  }
  for (const k of ['ReservedCode1', 'ReservedCode2'] as (keyof AigcFields)[]) {
    const v = fields[k] ?? ''
    if (v && hasIllegalChars(v)) issues.push(`${FIELD_LABEL[k]}（${k}）含国标不允许的字符`)
  }
  return issues
}

/** 规范化字段顺序，缺失键补空字符串 */
export function normalizeFields(input: Partial<AigcFields> | Record<string, unknown>): AigcFields {
  const out = emptyFields()
  for (const k of FIELD_ORDER) {
    const v = (input as Record<string, unknown>)[k]
    out[k] = v === undefined || v === null ? '' : String(v)
  }
  return out
}

/** TC260 XMP 属性值：附录 E 的内层对象（不带外层 "AIGC" 键） */
export function buildInnerJson(fields: AigcFields): string {
  const ordered: Record<string, string> = {}
  for (const k of FIELD_ORDER) ordered[k] = fields[k] ?? ''
  return JSON.stringify(ordered)
}

/** EXIF UserComment / PNG tEXt 等备选方案：带 {"AIGC":{...}} 外层包装 */
export function buildWrappedJson(fields: AigcFields): string {
  return `{"AIGC":${buildInnerJson(fields)}}`
}

/** 计算完整性校验值时使用的规范字符串（预留字段置空后参与摘要） */
export function buildHashBase(fields: AigcFields): string {
  const base: AigcFields = { ...fields, ReservedCode1: '', ReservedCode2: '' }
  return buildInnerJson(base)
}

export function validateLabelFields(fields: AigcFields, label: string): string[] {
  const issues: string[] = []
  if (!label) issues.push('缺失 Label 字段')
  else if (!['1', '2', '3'].includes(label)) issues.push(`Label 取值“${label}”不符合国标（应为 1/2/3）`)
  const keys: (keyof AigcFields)[] = ['ContentProducer', 'ProduceID', 'ContentPropagator', 'PropagateID']
  for (const k of keys) {
    const v = fields[k]
    if (!v) issues.push(`缺失 ${k}`)
    else if (hasIllegalChars(v)) issues.push(`${k} 含不符合国标字符范围的字符`)
  }
  if (fields.ReservedCode1 && hasIllegalChars(fields.ReservedCode1)) issues.push('ReservedCode1 含不符合国标字符范围的字符')
  if (fields.ReservedCode2 && hasIllegalChars(fields.ReservedCode2)) issues.push('ReservedCode2 含不符合国标字符范围的字符')
  return issues
}

export function schemeLabel(scheme: LabelScheme): string {
  return SCHEME_LABEL[scheme] || scheme
}
