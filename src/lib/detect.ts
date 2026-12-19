// 显式 / 隐式标识检测的结论合成规则（本地元数据 + OCR + AI 视觉 + 人工复核）
import type { AigcLabelRecord, MetaReport } from './aigcTypes'
import type { VisionLabelResult } from './llm'
import type { OcrKeywordHit } from './ocr'
import type { IntegrityCheck } from './aigcWrite'

export interface OcrSummary {
  ok: boolean
  hits: OcrKeywordHit[]
  ms?: number
  textPreview?: string
  error?: string
}

export interface CheckItem {
  id: string
  name: string
  size: number
  mime: string
  sha: string
  bytes: Uint8Array
  dataUrl: string
  state: 'reading' | 'ready' | 'error'
  error?: string
  report?: MetaReport
  ocr?: OcrSummary | null
  ai?: { result: VisionLabelResult; model: string; latencyMs: number; at: number } | null
  override?: 'yes' | 'no' | null
  overrideReason?: string
  ocrState: 'idle' | 'running' | 'done' | 'error'
  aiState: 'idle' | 'running' | 'done' | 'error'
  aiError?: string
  ocrProgress?: number
  integrity: IntegrityCheck | null
}

export type DetectStatus = 'compliant' | 'noncompliant' | 'none' | 'uncertain'

export interface Verdict {
  hasExplicit: boolean | 'uncertain'
  status: DetectStatus
  statusLabel: string
  shortLabel: string
  reasons: string[]
  notes: string[]
  hasImplicit: boolean
  implicitPrimary: AigcLabelRecord | null
  implicitSummary: string
  integrity: IntegrityCheck | null
  explicitEvidence: { source: 'ocr' | 'ai' | 'manual'; text: string; detail: string; ok: boolean | null }[]
  needsReview: boolean
}

const EDGE_POSITIONS = new Set(['右下', '左下', '右上', '左上', '底部', '顶部', '右侧', '左侧'])
export const MIN_HEIGHT_RATIO = 0.05
const TOLERANCE_RATIO = 0.045

function pct(r: number): string {
  return (Math.round(r * 1000) / 10).toFixed(1) + '%'
}

export function computeVerdict(item: CheckItem): Verdict {
  const report = item.report
  const labels = report?.labels || []
  const tc = labels.filter((l) => l.scheme === 'xmp-tc260')
  const other = labels.filter((l) => l.scheme !== 'xmp-tc260')
  const implicitPrimary = tc[0] || labels[0] || null
  const hasImplicit = labels.length > 0

  let implicitSummary = '未检出隐式标识'
  if (tc.length > 0) {
    const f = tc[0].fields
    implicitSummary = `TC260 XMP · Label=${f.Label || '—'} · 生产者 ${f.ContentProducer || '—'}`
    if (tc.length > 1) implicitSummary += `（发现 ${tc.length} 份，建议仅保留一份）`
  } else if (other.length > 0) {
    implicitSummary = `${other[0].scheme} · ${other[0].fieldName}`
  }

  const evidence: Verdict['explicitEvidence'] = []
  const reasons: string[] = []
  const notes: string[] = []

  const ocrHits = item.ocr?.ok ? item.ocr.hits : []
  const strongHits = ocrHits.filter((h) => h.kind === 'ai-label')
  const ambiguousHits = ocrHits.filter((h) => h.kind === 'ambiguous')
  const platformHits = ocrHits.filter((h) => h.kind === 'platform')
  const ai = item.ai?.result || null

  let ocrOk: boolean | null = null
  if (strongHits.length > 0) {
    // 取高度最大的一条作为主要标识
    const main = [...strongHits].sort((a, b) => b.heightRatio - a.heightRatio)[0]
    const sizeOk = main.heightRatio >= TOLERANCE_RATIO
    const edgeOk = main.atEdge
    ocrOk = sizeOk && edgeOk
    evidence.push({
      source: 'ocr',
      text: `“${main.keyword}”`,
      detail: `OCR 识别到「${main.lineText}」，位置 ${main.position}，文字高度约为最短边 ${pct(main.heightRatio)}`,
      ok: ocrOk,
    })
    if (!sizeOk) reasons.push(`显式标识文字高度约为最短边 ${pct(main.heightRatio)}，低于 5% 的最低要求（GB 45438-2025）`)
    if (!edgeOk) reasons.push(`显式标识位于画面${main.position}，规范要求位于图片的边或角`)
    if (sizeOk && edgeOk) reasons.push(`OCR 识别到显式标识「${main.lineText}」，位于${main.position}，文字高度约 ${pct(main.heightRatio)}，满足边角与 5% 高度要求`)
  } else if (ambiguousHits.length > 0 && item.override === null) {
    // 无完整“生成/合成”表述，但画面边角出现 AIGC 等简称标识：按显式标识核验位置与字高，并保留说明
    const main = [...ambiguousHits].sort((a, b) => b.heightRatio - a.heightRatio)[0]
    const sizeOk = main.heightRatio >= TOLERANCE_RATIO
    const edgeOk = main.atEdge
    ocrOk = sizeOk && edgeOk
    evidence.push({
      source: 'ocr',
      text: `“${main.lineText}”`,
      detail: `OCR 在${main.position}识别到「${main.lineText}」（简称类 AI 标识），文字高度约为最短边 ${pct(main.heightRatio)}`,
      ok: ocrOk,
    })
    if (!sizeOk) reasons.push(`标识文字高度约为最短边 ${pct(main.heightRatio)}，低于 5% 的最低要求（GB 45438-2025）`)
    if (!edgeOk) reasons.push(`标识位于画面${main.position}，规范要求位于图片的边或角`)
    if (sizeOk && edgeOk) reasons.push(`OCR 在${main.position}识别到「${main.lineText}」字样，文字高度约 ${pct(main.heightRatio)}，满足边角与 5% 高度要求；建议同时具备“人工智能/AI 生成”等完整表述`)
  }

  let aiOk: boolean | null = null
  if (ai) {
    const posEdge = EDGE_POSITIONS.has(ai.position)
    aiOk = ai.hasExplicitLabel && ai.clear && posEdge && ai.heightRatio >= TOLERANCE_RATIO
    if (ai.hasExplicitLabel) {
      evidence.push({
        source: 'ai',
        text: `“${ai.labelText || 'AI 标识'}”`,
        detail: `AI 视觉复核：${ai.reason || '画面中存在显式 AI 标识'}（位置 ${ai.position || '—'}，高度占比约 ${pct(ai.heightRatio)}${ai.clear ? '' : '，清晰度不足'}）`,
        ok: aiOk,
      })
      if (!ai.clear) reasons.push('AI 视觉复核：标识文字不清晰或被裁切')
      if (!posEdge) reasons.push(`AI 视觉复核：标识位于画面${ai.position || '非边角'}，未处于边或角`)
      if (ai.heightRatio < TOLERANCE_RATIO) reasons.push(`AI 视觉复核：标识文字高度约为最短边 ${pct(ai.heightRatio)}，低于 5% 要求`)
      if (aiOk && strongHits.length === 0) reasons.push(`AI 视觉复核确认显式标识「${ai.labelText || 'AI 标识'}」，位于${ai.position}，高度约 ${pct(ai.heightRatio)}，满足要求`)
    }
  }

  const overrideNote = item.overrideReason?.trim() ? `；改判理由：${item.overrideReason.trim()}` : ''
  if (item.override === 'yes') {
    evidence.push({ source: 'manual', text: '人工复核确认含显式标识', detail: '由人工查看原图后确认' + overrideNote, ok: null })
  } else if (item.override === 'no') {
    evidence.push({ source: 'manual', text: '人工复核确认不含显式标识', detail: '由人工查看原图后改判' + overrideNote, ok: false })
  }

  // 平台水印属于来源线索，不直接等于显式 AI 标识
  for (const h of platformHits.slice(0, 2)) {
    notes.push(`OCR 识别到平台水印「${h.keyword}」（位置 ${h.position}），作为来源线索，请人工确认是否同时存在 AI 生成标识`)
  }
  if (ambiguousHits.length > 0 && strongHits.length === 0 && item.override === null) {
    notes.push('画面中的“AIGC / AI”属简称类标识，已按显式标识核验位置与字高；如需更稳妥，建议使用“人工智能生成合成”等完整表述')
  }
  if (ai && strongHits.length > 0 && !ai.hasExplicitLabel) {
    notes.push('OCR 与 AI 视觉复核结论不一致：OCR 识别到明确标识文字但 AI 未检出，建议人工查看原图')
  }
  if (strongHits.length > 0 && ai && ai.hasExplicitLabel && ocrOk === false && aiOk === true) {
    notes.push('OCR 与 AI 对标识合规性的判断不一致，建议人工复核标识尺寸与位置')
  }
  if (item.ocr && !item.ocr.ok) {
    notes.push('本地 OCR 未能完成：' + (item.ocr.error || '未知原因') + '，显式标识结果主要依赖 AI 复核')
  }
  if (tc.length > 1) notes.push(`文件内含 ${tc.length} 份 TC260 标识，未满足“仅保留一份隐式标识”的建议`)
  if (implicitPrimary && implicitPrimary.scheme !== 'xmp-tc260' && tc.length === 0) {
    notes.push(`隐式标识采用非推荐的备选方案（${implicitPrimary.scheme}），国标推荐使用 XMP TC260 方案`)
  }
  if (implicitPrimary && !implicitPrimary.valid) {
    notes.push('隐式标识字段校验未通过：' + implicitPrimary.issues.join('；'))
  }

  const ocrDone = item.ocrState === 'done' && !!item.ocr?.ok
  const aiDone = item.aiState === 'done' && !!ai

  let hasExplicit: boolean | 'uncertain'
  if (item.override === 'yes') hasExplicit = true
  else if (item.override === 'no') hasExplicit = false
  else if (strongHits.length > 0 || ambiguousHits.length > 0 || (ai && ai.hasExplicitLabel)) hasExplicit = true
  else if (!ocrDone && !aiDone) hasExplicit = 'uncertain'
  else hasExplicit = false

  let status: DetectStatus
  if (hasExplicit === 'uncertain') {
    status = 'uncertain'
  } else if (hasExplicit) {
    // 合规性：优先采用可量化的 OCR 几何结果；无 OCR 证据时采用 AI 视觉结果；仅人工确认时视为合规
    let compliant = true
    if (ocrOk !== null) compliant = ocrOk
    else if (aiOk !== null) compliant = aiOk
    else compliant = item.override === 'yes'
    status = compliant ? 'compliant' : 'noncompliant'
  } else {
    status = 'none'
  }

  const statusLabel =
    status === 'compliant'
      ? '含合规显式标识'
      : status === 'noncompliant'
        ? '含不合规显式标识'
        : status === 'uncertain'
          ? '待检测，需人工复核'
          : '未检出具标识'

  const shortLabel =
    status === 'compliant' ? '含合规显式标识' : status === 'noncompliant' ? '含不合规显式标识' : status === 'uncertain' ? '待检测' : '未检出具标识'

  const needsReview = status === 'uncertain' || (strongHits.length > 0 && !!ai && !ai.hasExplicitLabel) || (ocrHits.length > 0 && !ocrDone && !aiDone) || (ambiguousHits.length > 0 && strongHits.length === 0)

  return {
    hasExplicit,
    status,
    statusLabel,
    shortLabel,
    reasons,
    notes,
    hasImplicit,
    implicitPrimary,
    implicitSummary,
    integrity: item.integrity,
    explicitEvidence: evidence,
    needsReview,
  }
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** 导出批量检测结果 CSV（含三态判定、隐式标识、OCR/AI 证据与人工改判） */
export function buildCheckCsv(items: CheckItem[]): string {
  const header = ['文件名', '格式', '尺寸', 'SHA-256', '显式标识判定', '隐式标识', '隐式标识摘要', '完整性校验', 'OCR 命中', 'AI 复核', '人工改判', '改判理由', '证据摘要']
  const rows = items.map((it) => {
    const v = computeVerdict(it)
    const ocrHit = it.ocr?.hits?.length ? it.ocr.hits.map((h) => `${h.keyword}(${h.kind})`).join(' / ') : '无'
    const aiText = it.ai ? (it.ai.result.hasExplicitLabel ? `有：${it.ai.result.labelText}（${it.ai.result.position}，${pct(it.ai.result.heightRatio)}）` : '无') : '未复核'
    const overrideText = it.override === 'yes' ? '改判为含显式标识' : it.override === 'no' ? '改判为不含显式标识' : '无'
    return [
      it.name,
      it.report?.format?.toUpperCase() || '',
      it.report ? `${it.report.width}×${it.report.height}` : '',
      it.sha || '',
      v.statusLabel,
      v.hasImplicit ? '有' : '无',
      v.implicitSummary,
      v.integrity ? (v.integrity.match ? '通过' : '不匹配') : '—',
      ocrHit,
      aiText,
      overrideText,
      it.overrideReason || '',
      [...v.reasons, ...v.notes].join('；'),
    ]
  })
  return '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/* ------------------------------ 可复现自测（8 张内置样张） ------------------------------ */

export interface SampleCase {
  file: string
  title: string
  hint: string
  expected: DetectStatus
  expectedImplicit: boolean
}

/** 8 张内置样张的场景与期望结论（与 public/samples 一一对应） */
export const SAMPLE_CASES: SampleCase[] = [
  { file: 's01_full.jpg', title: '显式 + 隐式齐全', hint: '右下角“人工智能生成合成”≥5%，XMP Label=1', expected: 'compliant', expectedImplicit: true },
  { file: 's02_explicit_only.png', title: '仅显式标识', hint: '左上角“AI生成”，无隐式元数据', expected: 'compliant', expectedImplicit: false },
  { file: 's03_implicit_only.webp', title: '仅隐式标识', hint: 'WebP XMP Label=1，画面无文字标识', expected: 'none', expectedImplicit: true },
  { file: 's04_exif_alt.jpg', title: '备选方案写入', hint: 'EXIF UserComment 存外层包装 JSON', expected: 'none', expectedImplicit: true },
  { file: 's05_none.jpg', title: '无任何标识', hint: '普通图片，显式与隐式均未检出', expected: 'none', expectedImplicit: false },
  { file: 's06_decoy_text.png', title: '干扰项：普通文字', hint: '中央大字“AI 技术培训周”，不是显式标识', expected: 'none', expectedImplicit: false },
  { file: 's07_small_label.jpg', title: '显式标识不合规', hint: '有“AI生成”但字高约 2%，低于 5%', expected: 'noncompliant', expectedImplicit: false },
  { file: 's08_aigc_label2.webp', title: 'AIGC 字样 + Label=2', hint: '左下角“AIGC”，XMP Label=2（可能为 AI 生成）', expected: 'compliant', expectedImplicit: true },
]

export interface SelfTestRow {
  file: string
  title: string
  hint: string
  expected: DetectStatus
  expectedImplicit: boolean
  actual: DetectStatus | null
  actualImplicit: boolean
  pass: boolean
  evidence: string
  ocrMs: number
  loaded: boolean
}

export const STATUS_LABEL: Record<DetectStatus, string> = {
  compliant: '含合规显式标识',
  noncompliant: '含不合规显式标识',
  none: '未检出具标识',
  uncertain: '待检测',
}

/** 将检测列表与 8 张样张的期望结论逐张对照 */
export function buildSelfTestRows(items: CheckItem[]): SelfTestRow[] {
  return SAMPLE_CASES.map((c) => {
    const it = items.find((i) => i.state === 'ready' && i.name === c.file)
    if (!it) {
      return { ...c, actual: null, actualImplicit: false, pass: false, evidence: '未载入', ocrMs: 0, loaded: false }
    }
    const v = computeVerdict(it)
    return {
      ...c,
      actual: v.status,
      actualImplicit: v.hasImplicit,
      pass: v.status === c.expected && v.hasImplicit === c.expectedImplicit,
      evidence: [...v.reasons, ...v.notes].join('；') || v.implicitSummary,
      ocrMs: it.ocr?.ms || 0,
      loaded: true,
    }
  })
}

/** 生成可复现自测报告（CSV，UTF-8 BOM，可用表格软件打开） */
export function buildSelfTestReport(rows: SelfTestRow[], opts: { at?: string; totalMs?: number } = {}): string {
  const passCount = rows.filter((r) => r.pass).length
  const meta: string[][] = [
    ['AIGC 标识判定自测报告'],
    ['生成时间', opts.at || new Date().toLocaleString('zh-CN')],
    ['通过数', `${passCount}/${rows.length}`],
    ['总耗时(秒)', opts.totalMs != null ? (opts.totalMs / 1000).toFixed(1) : '—'],
    ['判定口径', '含合规显式标识 / 含不合规显式标识 / 未检出具标识；隐式标识单独标注'],
    [],
  ]
  const header = ['文件名', '场景', '期望结论', '实际结论', '期望隐式标识', '实际隐式标识', '是否正确', '证据摘要', 'OCR耗时(ms)']
  const body = rows.map((r) => [
    r.file,
    r.title,
    STATUS_LABEL[r.expected],
    r.actual ? STATUS_LABEL[r.actual] : '未载入',
    r.expectedImplicit ? '有' : '无',
    r.actualImplicit ? '有' : '无',
    r.pass ? '通过' : '未通过',
    r.evidence,
    r.ocrMs ? String(Math.round(r.ocrMs)) : '—',
  ])
  return '\uFEFF' + [...meta, header, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
