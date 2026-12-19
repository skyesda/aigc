<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../components/Icon.vue'
import CheckDetail from '../components/CheckDetail.vue'
import {
  computeVerdict, buildCheckCsv, buildSelfTestRows, buildSelfTestReport, SAMPLE_CASES,
  type CheckItem, type SelfTestRow,
} from '../lib/detect'
import { parseImageMeta } from '../lib/aigcContainers'
import { bytesToDataUrl, verifyIntegrity } from '../lib/aigcWrite'
import { FORMAT_LABEL, type ImageFormat } from '../lib/aigcTypes'
import { sha256Hex } from '../lib/bytes'
import { runOcr } from '../lib/ocr'
import { visionLabel } from '../lib/llm'
import { aiStatus } from '../lib/aiState'
import { cacheGet, cacheSet, cacheClear } from '../lib/store'
import { pushToast, downloadText, formatBytes, nowStamp } from '../lib/ui'
import type { WritePayload } from '../lib/nav'
import type { WorkRecord } from '../lib/copyright'

const emit = defineEmits<{
  (e: 'write', payload: WritePayload): void
  (e: 'register', prefill: Partial<WorkRecord>): void
  (e: 'navigate', tab: 'check' | 'write' | 'ledger' | 'guide'): void
}>()

/* ------------------------------ 示例样张清单（8 张覆盖全场景，带期望结论用于自测对照） ------------------------------ */
const SAMPLES = SAMPLE_CASES

const MIME_BY_FORMAT: Partial<Record<ImageFormat, string>> = {
  jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', tiff: 'image/tiff',
}

let uid = 0
const items = ref<CheckItem[]>([])
const activeId = ref<string | null>(null)
const dragOver = ref(false)
const autoOcr = ref(true)
const loadingSamples = ref(false)
const filter = ref<'all' | 'compliant' | 'noncompliant' | 'none' | 'uncertain' | 'implicit'>('all')
const confirmClear = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const startedAt = ref(0)
const finishedAt = ref(0)

const activeItem = computed(() => items.value.find((i) => i.id === activeId.value) || null)

const rows = computed(() => items.value.map((item) => ({ item, verdict: computeVerdict(item) })))

/* 自测对照：仅当 8 张样张全部载入后才展示期望 vs 实际 */
const selfTestRows = computed<SelfTestRow[]>(() => buildSelfTestRows(items.value))
const selfTestLoaded = computed(() => selfTestRows.value.filter((r) => r.loaded).length)
const selfTestSummary = computed(() => {
  const loaded = selfTestRows.value.filter((r) => r.loaded)
  const pass = loaded.filter((r) => r.pass).length
  const ocrMs = loaded.reduce((s, r) => s + (r.ocrMs || 0), 0)
  const wallMs = startedAt.value && finishedAt.value ? finishedAt.value - startedAt.value : 0
  return { loaded: loaded.length, total: SAMPLE_CASES.length, pass, ocrMs, wallMs }
})

const stats = computed(() => {
  const ready = rows.value.filter((r) => r.item.state === 'ready')
  return {
    total: ready.length,
    compliant: ready.filter((r) => r.verdict.status === 'compliant').length,
    noncompliant: ready.filter((r) => r.verdict.status === 'noncompliant').length,
    none: ready.filter((r) => r.verdict.status === 'none').length,
    uncertain: ready.filter((r) => r.verdict.status === 'uncertain').length,
    implicit: ready.filter((r) => r.verdict.hasImplicit).length,
    errors: items.value.filter((i) => i.state === 'error').length,
    running: items.value.filter((i) => i.ocrState === 'running' || i.aiState === 'running').length,
  }
})

const filteredRows = computed(() => {
  if (filter.value === 'all') return rows.value
  if (filter.value === 'implicit') return rows.value.filter((r) => r.verdict.hasImplicit)
  return rows.value.filter((r) => r.verdict.status === filter.value)
})

const badgeClass = (status: string) =>
  status === 'compliant' ? 'badge-ok' : status === 'noncompliant' ? 'badge-bad' : status === 'uncertain' ? 'badge-warn' : 'badge-outline'
const badgeIcon = (status: string) =>
  status === 'compliant' ? 'checkCircle' : status === 'noncompliant' ? 'alert' : status === 'uncertain' ? 'clock' : 'x'

/* ------------------------------ 读取文件 ------------------------------ */
type FileLike = { name: string; arrayBuffer(): Promise<ArrayBuffer>; type?: string }

async function readOne(file: FileLike) {
  const id = 'it_' + ++uid + '_' + Date.now().toString(36)
  const placeholder: CheckItem = {
    id, name: file.name, size: 0, mime: '', sha: '', bytes: new Uint8Array(), dataUrl: '',
    state: 'reading', ocr: null, ai: null, override: null,
    ocrState: 'idle', aiState: 'idle', integrity: null,
  }
  items.value.push(placeholder)
  const item = ref(items.value[items.value.length - 1]).value
  try {
    const buf = await file.arrayBuffer()
    const bytes = new Uint8Array(buf)
    const sha = await sha256Hex(bytes)
    let report
    try {
      report = parseImageMeta(bytes)
    } catch (e) {
      throw new Error('解析图片失败：' + ((e as Error).message || '文件结构异常'))
    }
    if (report.format === 'unknown') throw new Error('无法识别的文件格式，请上传 JPEG / PNG / WebP / GIF / BMP 等图片')
    const mime = MIME_BY_FORMAT[report.format] || file.type || 'application/octet-stream'
    const dataUrl = bytesToDataUrl(bytes, mime)
    const primary = report.labels.find((l) => l.scheme === 'xmp-tc260') || report.labels[0] || null
    const integrity = primary ? await verifyIntegrity(primary.fields) : null
    const cached = cacheGet(sha)
    Object.assign(item, {
      size: bytes.length, mime, sha, bytes, dataUrl, report, integrity, state: 'ready',
      ocr: cached?.ocr ? { ...cached.ocr } : null,
      ai: cached?.ai ? { ...cached.ai } : null,
      override: cached?.override ?? null,
      overrideReason: cached?.overrideReason || '',
      ocrState: cached?.ocr ? (cached.ocr.ok ? 'done' : 'error') : 'idle',
      aiState: cached?.ai ? 'done' : 'idle',
    } satisfies Partial<CheckItem>)
    if (autoOcr.value && !cached?.ocr) enqueueOcr(item)
  } catch (e) {
    Object.assign(item, { state: 'error', error: (e as Error).message || '读取失败' })
  }
}

async function addFiles(files: FileLike[]) {
  const imgs = files.filter(Boolean)
  if (!imgs.length) return
  for (const f of imgs) await readOne(f)
  if (imgs.length > 0) pushToast(`已读取 ${imgs.length} 张图片，正在排队进行本地 OCR 识别`, 'info')
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  addFiles(files)
}

function onDrop(e: DragEvent) {
  dragOver.value = false
  const files = Array.from(e.dataTransfer?.files || [])
  if (files.length) addFiles(files)
}

async function loadSamples() {
  if (loadingSamples.value) return
  loadingSamples.value = true
  items.value = []
  activeId.value = null
  startedAt.value = 0
  finishedAt.value = 0
  try {
    const files: File[] = []
    for (const s of SAMPLES) {
      const resp = await fetch('samples/' + s.file)
      if (!resp.ok) throw new Error(`样例 ${s.file} 加载失败（HTTP ${resp.status}）`)
      const blob = await resp.blob()
      const type = s.file.endsWith('.png') ? 'image/png' : s.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
      files.push(new File([blob], s.file, { type }))
    }
    startedAt.value = Date.now()
    await addFiles(files)
  } catch (e) {
    pushToast((e as Error).message || '示例样张加载失败', 'error')
  } finally {
    loadingSamples.value = false
  }
}

/* ------------------------------ 本地 OCR 队列（串行，避免多 Worker 争抢） ------------------------------ */
let ocrChain: Promise<void> = Promise.resolve()

function enqueueOcr(item: CheckItem) {
  if (item.state !== 'ready' || item.ocr) return
  if (item.ocrState === 'running') return
  item.ocrState = 'running'
  item.ocrProgress = 0
  ocrChain = ocrChain.then(async () => {
    const cur = items.value.find((i) => i.id === item.id)
    if (!cur || cur.state !== 'ready' || cur.ocr) {
      if (cur && cur.ocr) cur.ocrState = cur.ocr.ok ? 'done' : 'error'
      return
    }
    try {
      const res = await runOcr(cur.dataUrl, {
        onProgress: (r) => {
          cur.ocrProgress = r
        },
      })
      cur.ocr = { ok: res.ok, hits: res.hits, ms: res.ms, textPreview: res.text.slice(0, 400), error: res.error }
      cur.ocrState = res.ok ? 'done' : 'error'
      cur.ocrProgress = undefined
      cacheSet(cur.sha, { ocr: { ok: res.ok, hits: res.hits, textPreview: cur.ocr.textPreview, error: res.error } })
      if (!finishedAt.value && selfTestLoaded.value === SAMPLE_CASES.length && !items.value.some((i) => i.ocrState === 'running')) {
        finishedAt.value = Date.now()
      }
    } catch (e) {
      cur.ocr = { ok: false, hits: [], error: (e as Error).message || 'OCR 识别失败' }
      cur.ocrState = 'error'
      cur.ocrProgress = undefined
    }
  })
}

/* ------------------------------ AI 视觉复核 ------------------------------ */
async function runAi(item: CheckItem, silent = false): Promise<boolean> {
  if (item.state !== 'ready' || item.aiState === 'running') return false
  if (!aiStatus.value?.configured) {
    const msg = '模型未配置：请点击右上角「模型配置」填写接口地址、API Key 与模型名称'
    item.aiState = 'error'
    item.aiError = msg
    if (!silent) pushToast(msg, 'warn')
    return false
  }
  if (item.dataUrl.length > 12 * 1024 * 1024) {
    const msg = '图片体积过大，无法发送 AI 复核；可先压缩至 8MB 以内再试'
    item.aiState = 'error'
    item.aiError = msg
    if (!silent) pushToast(msg, 'warn')
    return false
  }
  item.aiState = 'running'
  item.aiError = ''
  try {
    const resp = await visionLabel(item.dataUrl, item.name)
    item.ai = { result: resp.result, model: resp.model, latencyMs: resp.latencyMs, at: Date.now() }
    item.aiState = 'done'
    cacheSet(item.sha, { ai: item.ai })
    return true
  } catch (e) {
    item.aiState = 'error'
    item.aiError = (e as Error).message || 'AI 视觉复核失败'
    if (!silent) pushToast(item.aiError, 'error')
    return false
  }
}

/* ------------------------------ 交互 ------------------------------ */
function open(item: CheckItem) {
  activeId.value = item.id
}

function setOverride(item: CheckItem, v: 'yes' | 'no' | null, reason: string) {
  item.override = v
  item.overrideReason = v ? reason.slice(0, 120) : ''
  cacheSet(item.sha, { override: v, overrideReason: item.overrideReason })
}

function removeItem(item: CheckItem) {
  items.value = items.value.filter((i) => i.id !== item.id)
  if (activeId.value === item.id) activeId.value = null
}

function clearAll() {
  items.value = []
  activeId.value = null
  confirmClear.value = false
  cacheClear()
}

function exportCsv() {
  const ready = items.value.filter((i) => i.state === 'ready')
  if (!ready.length) {
    pushToast('还没有可导出的检测结果', 'info')
    return
  }
  downloadText(buildCheckCsv(ready), `标识检测结果_${nowStamp()}.csv`, 'text/csv;charset=utf-8')
  pushToast(`已导出 ${ready.length} 条检测结果`, 'ok')
}

const selfTestReady = computed(() => selfTestLoaded.value === SAMPLE_CASES.length && !items.value.some((i) => i.ocrState === 'running' || i.ocrState === 'idle'))

function exportSelfTest() {
  if (!selfTestLoaded.value) {
    pushToast('请先点击「载入示例样张」完成 8 张内置样张自测', 'info')
    return
  }
  const s = selfTestSummary.value
  downloadText(
    buildSelfTestReport(selfTestRows.value, { totalMs: s.wallMs || s.ocrMs }),
    `标识判定自测报告_${nowStamp()}.csv`,
    'text/csv;charset=utf-8',
  )
  pushToast(`已导出自测报告：通过 ${s.pass}/${s.total}`, s.pass === s.total ? 'ok' : 'warn')
}

function handleWrite(item: CheckItem) {
  emit('write', { name: item.name, mime: item.mime, bytes: item.bytes, dataUrl: item.dataUrl })
  activeId.value = null
}

function handleRegister(item: CheckItem) {
  const v = computeVerdict(item)
  emit('register', {
    title: item.name.replace(/\.[^.]+$/, ''),
    author: '',
    workType: '插画 / 海报',
    sourceType: v.hasImplicit || v.hasExplicit === true ? 'ai' : 'unknown',
    sourceNote: `由「标识检测」登记：文件 ${item.name}（${v.statusLabel}）`,
    explicitLabel: v.hasExplicit === true,
    implicitLabel: v.hasImplicit,
    licenseId: v.implicitPrimary?.fields.ProduceID || '',
  })
}

const statusText = (s: string) =>
  s === 'compliant' ? '含合规显式标识' : s === 'noncompliant' ? '含不合规显式标识' : s === 'none' ? '未检出具标识' : '待检测'

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (confirmClear.value) confirmClear.value = false
    else if (activeId.value) activeId.value = null
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const filterChips: { key: typeof filter.value; label: string; count: () => number }[] = [
  { key: 'all', label: '全部', count: () => rows.value.length },
  { key: 'compliant', label: '合规显式标识', count: () => stats.value.compliant },
  { key: 'noncompliant', label: '不合规显式标识', count: () => stats.value.noncompliant },
  { key: 'none', label: '未检出具标识', count: () => stats.value.none },
  { key: 'uncertain', label: '待检测', count: () => stats.value.uncertain },
  { key: 'implicit', label: '含隐式标识', count: () => stats.value.implicit },
]
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="eyebrow">01 · 显式与隐式标识检测</div>
        <h1 class="page-title">先看清，再发布。</h1>
        <p class="page-desc">上传作品图片，本工具在浏览器本地离线完成元数据解析与 PaddleOCR 文字识别，逐张给出三态结论（含合规显式标识 / 含不合规显式标识 / 未检出具标识），单独标注隐式标识，并给出文字、位置、字高、置信度证据；可人工改判并填写理由。</p>
      </div>
      <div class="head-actions">
        <button class="btn" :disabled="loadingSamples" @click="loadSamples">
          <span v-if="loadingSamples" class="spinner"></span><Icon v-else name="layers" :size="16" />载入示例样张
        </button>
        <button class="btn btn-primary" @click="fileInput?.click()"><Icon name="upload" :size="16" />选择图片</button>
        <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="onPick" />
      </div>
    </div>

    <!-- 拖拽区 -->
    <div
      class="dropzone"
      :class="{ over: dragOver, compact: items.length > 0 }"
      role="button"
      tabindex="0"
      @click="fileInput?.click()"
      @keydown.enter="fileInput?.click()"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <div class="dz-icon"><Icon name="image" :size="items.length ? 22 : 28" /></div>
      <div class="dz-text">
        <div class="dz-title">{{ items.length ? '继续添加图片' : '把图片拖到这里，或点击选择' }}</div>
        <div class="dz-sub">支持 JPEG / PNG / WebP / GIF / BMP 批量检测 · 可一次拖入 20 张 · 图片仅在本机处理</div>
      </div>
      <span class="dz-tag"><Icon name="lock" :size="13" />本地解析</span>
    </div>

    <!-- 示例快捷入口（空状态） -->
    <div v-if="!items.length" class="samples-card card card-pad">
      <div class="row between wrap">
        <div>
          <div class="card-title"><Icon name="stamp" :size="17" />没有现成图片？用 8 张自制样张快速体验</div>
          <div class="card-sub">覆盖：显式 + 隐式齐全、仅显式、仅隐式、备选 EXIF 方案、无标识、普通文字干扰项、标识过小不合规、Label=2 等场景；载入后自动给出期望 vs 实际对照与通过数，可导出自测报告。</div>
        </div>
        <button class="btn btn-sm btn-ink" :disabled="loadingSamples" @click="loadSamples">
          <span v-if="loadingSamples" class="spinner"></span><Icon v-else name="sparkle" :size="14" />一键载入 8 张样张
        </button>
      </div>
      <div class="sample-grid">
        <div v-for="(s, i) in SAMPLES" :key="s.file" class="sample-cell">
          <span class="sample-no">{{ String(i + 1).padStart(2, '0') }}</span>
          <div class="grow">
            <div class="small strong">{{ s.title }}</div>
            <div class="tiny muted">{{ s.hint }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- 统计条 -->
    <div v-if="items.length" class="stats-strip card">
      <div class="stat">
        <div class="stat-n">{{ stats.total }}<span v-if="stats.running" class="stat-spin"><span class="spinner"></span></span></div>
        <div class="stat-l">已读取图片</div>
      </div>
      <div class="stat ok">
        <div class="stat-n">{{ stats.compliant }}</div>
        <div class="stat-l">含合规显式标识</div>
      </div>
      <div class="stat bad">
        <div class="stat-n">{{ stats.noncompliant }}</div>
        <div class="stat-l">含不合规显式标识</div>
      </div>
      <div class="stat">
        <div class="stat-n">{{ stats.none }}</div>
        <div class="stat-l">未检出具标识</div>
      </div>
      <div class="stat warn">
        <div class="stat-n">{{ stats.uncertain }}</div>
        <div class="stat-l">待检测</div>
      </div>
      <div class="stat indigo">
        <div class="stat-n">{{ stats.implicit }}</div>
        <div class="stat-l">含隐式标识</div>
      </div>
    </div>

    <!-- 工具栏 -->
    <div v-if="items.length" class="toolbar">
      <div class="filter-row">
        <button
          v-for="c in filterChips"
          :key="c.key"
          class="filter-chip"
          :class="{ on: filter === c.key }"
          @click="filter = c.key"
        >
          {{ c.label }} <span class="fc-n">{{ c.count() }}</span>
        </button>
      </div>
      <div class="toolbar-actions">
        <label class="switch auto-ocr" title="读取图片后自动运行本地 OCR 识别画面文字">
          <input v-model="autoOcr" type="checkbox" />
          <span class="track"></span>
          <span>自动 OCR</span>
        </label>
        <button class="btn btn-sm btn-ink" :disabled="!selfTestLoaded" @click="exportSelfTest">
          <Icon name="stamp" :size="14" />导出自测报告
        </button>
        <button class="btn btn-sm" :disabled="!stats.total" @click="exportCsv"><Icon name="download" :size="14" />导出判定表 CSV</button>
        <button class="btn btn-sm btn-danger" @click="confirmClear = true"><Icon name="trash" :size="14" />清空</button>
      </div>
    </div>

    <div v-if="items.length && stats.total" class="note-box indigo" style="margin-bottom: 14px">
      <Icon name="info" :size="15" />
      <span>本地 PaddleOCR 逐张串行离线识别，结果按文件哈希缓存在本机，重复上传无需重新识别；单张「AI 复核」为可选项（需在线 Key，非必需），不调用也不影响三态判定与自测通过。</span>
    </div>

    <!-- 自测对照面板（8 张内置样张全部载入后展示） -->
    <section v-if="selfTestLoaded" class="card selftest-card">
      <div class="row between wrap st-head">
        <div>
          <div class="card-title"><Icon name="stamp" :size="17" />可复现自测对照 · 8 张内置样张</div>
          <div class="card-sub">逐张对照期望结论与实际结论（显式三态 + 隐式标识有无）；自测在本地离线完成，可导出报告留档。</div>
        </div>
        <div class="st-summary">
          <span class="badge badge-lg" :class="selfTestSummary.pass === selfTestSummary.total ? 'badge-ok' : selfTestSummary.pass >= 6 ? 'badge-warn' : 'badge-bad'">
            <Icon :name="selfTestSummary.pass === selfTestSummary.total ? 'checkCircle' : 'alert'" :size="14" />
            通过 {{ selfTestSummary.pass }}/{{ selfTestSummary.total }}
          </span>
          <span class="tiny muted" v-if="selfTestReady">OCR 累计 {{ (selfTestSummary.ocrMs / 1000).toFixed(1) }}s · 总耗时 {{ ((selfTestSummary.wallMs || selfTestSummary.ocrMs) / 1000).toFixed(1) }}s</span>
          <span class="tiny muted" v-else>正在识别 {{ selfTestSummary.loaded }}/{{ selfTestSummary.total }}…</span>
        </div>
      </div>
      <div class="st-table-wrap">
        <table class="st-table">
          <thead>
            <tr><th>样张</th><th>期望结论</th><th>实际结论</th><th>隐式标识（期/实）</th><th>结果</th><th>依据摘要</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in selfTestRows" :key="r.file" :class="{ bad: r.loaded && !r.pass }">
              <td><span class="strong">{{ r.file }}</span><div class="tiny muted">{{ r.title }}</div></td>
              <td>{{ statusText(r.expected) }} · 隐式{{ r.expectedImplicit ? '有' : '无' }}</td>
              <td>{{ r.actual ? statusText(r.actual) : '未载入' }}</td>
              <td>{{ r.expectedImplicit ? '有' : '无' }} / {{ r.actualImplicit ? '有' : '无' }}</td>
              <td>
                <span class="badge" :class="r.pass ? 'badge-ok' : 'badge-bad'"><Icon :name="r.pass ? 'checkCircle' : 'alert'" :size="12" />{{ r.pass ? '通过' : '未通过' }}</span>
              </td>
              <td class="tiny muted st-ev">{{ r.evidence }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 结果列表 -->
    <div v-if="items.length" class="check-list">
      <article
        v-for="{ item, verdict } in filteredRows"
        :key="item.id"
        class="check-item"
        :class="[item.state, verdict.status]"
        tabindex="0"
        @click="open(item)"
        @keydown.enter="open(item)"
      >
        <template v-if="item.state === 'error'">
          <div class="thumb err"><Icon name="alert" :size="20" /></div>
          <div class="ci-main">
            <div class="row between">
              <div class="ci-name ellipsis">{{ item.name }}</div>
              <button class="icon-btn" aria-label="移除" @click.stop="removeItem(item)"><Icon name="x" :size="15" /></button>
            </div>
            <div class="small" style="color: var(--red-ink)">{{ item.error }}</div>
            <div class="ci-meta">未读取成功 · 请检查文件是否为有效图片</div>
          </div>
        </template>
        <template v-else>
          <div class="thumb">
            <img v-if="item.dataUrl" :src="item.dataUrl" :alt="item.name" loading="lazy" />
            <span class="fmt">{{ item.report ? FORMAT_LABEL[item.report.format] : '' }}</span>
          </div>
          <div class="ci-main">
            <div class="row between gap">
              <div class="ci-name ellipsis" :title="item.name">{{ item.name }}</div>
              <span class="badge" :class="badgeClass(verdict.status)">
                <Icon :name="badgeIcon(verdict.status)" :size="13" />{{ verdict.shortLabel }}
              </span>
            </div>
            <div class="ci-meta">
              {{ item.report?.width || '?' }}×{{ item.report?.height || '?' }} · {{ formatBytes(item.size) }} · <span class="mono">sha256 {{ item.sha.slice(0, 10) }}…</span>
            </div>
            <div class="row wrap" style="gap: 5px">
              <span class="badge" :class="verdict.hasImplicit ? 'badge-indigo' : 'badge-outline'">
                <Icon name="layers" :size="12" />{{ verdict.hasImplicit ? '含隐式标识' : '无隐式标识' }}
              </span>
              <span v-if="verdict.integrity" class="badge" :class="verdict.integrity.match ? 'badge-ok' : 'badge-bad'">
                <Icon :name="verdict.integrity.match ? 'shield' : 'alert'" :size="12" />{{ verdict.integrity.match ? '完整性通过' : '完整性不匹配' }}
              </span>
              <span v-if="item.override" class="badge badge-warn" :title="item.overrideReason || ''"><Icon name="edit" :size="12" />已人工改判{{ item.overrideReason ? '（已填理由）' : '' }}</span>
              <span v-if="item.ai" class="badge badge-indigo"><Icon name="sparkle" :size="12" />AI 已复核</span>
            </div>
            <div v-if="item.ocrState === 'running'" class="ocr-progress">
              <div class="row between tiny muted"><span>本地 OCR 识别中…</span><span>{{ Math.round((item.ocrProgress || 0) * 100) }}%</span></div>
              <div class="bar"><span :style="{ width: Math.max(4, Math.round((item.ocrProgress || 0) * 100)) + '%' }"></span></div>
            </div>
            <div v-else-if="item.aiState === 'running'" class="ocr-progress">
              <div class="row between tiny muted"><span>AI 视觉复核中…</span><span class="spinner" style="width: 11px; height: 11px"></span></div>
              <div class="bar ai"><span style="width: 55%"></span></div>
            </div>
            <div v-else-if="item.aiState === 'error' || item.ocrState === 'error'" class="tiny" style="color: var(--amber)">
              {{ item.aiError || '本地 OCR 未完成，可点击「OCR」重试' }}
            </div>
            <div v-else-if="verdict.reasons.length" class="ci-reason ellipsis">{{ verdict.reasons[0] }}</div>
            <div class="row wrap ci-actions" @click.stop>
              <button class="btn btn-xs btn-ai" :disabled="item.aiState === 'running'" @click="runAi(item)">
                <Icon name="sparkle" :size="12" />{{ item.ai ? '重新 AI 复核' : 'AI 复核' }}
              </button>
              <button v-if="!item.ocr" class="btn btn-xs" :disabled="item.ocrState === 'running'" @click="enqueueOcr(item)">
                <Icon name="scan" :size="12" />运行 OCR
              </button>
              <button class="btn btn-xs btn-ghost" @click="open(item)">查看详情<Icon name="right" :size="12" /></button>
              <button class="btn btn-xs btn-ghost" @click="handleWrite(item)"><Icon name="pen" :size="12" />写入标识</button>
            </div>
          </div>
        </template>
      </article>
    </div>

    <div v-else-if="!items.length" class="foot-hint">
      <span><Icon name="lock" :size="13" /> 全程本地处理</span>
      <span><Icon name="scan" :size="13" /> PaddleOCR 本地离线 OCR</span>
      <span><Icon name="stamp" :size="13" /> 8 样张自测与报告导出</span>
      <span><Icon name="shield" :size="13" /> 仅检查，不修改原图</span>
    </div>

    <div v-if="items.length && !filteredRows.length" class="card card-pad mt-16">
      <div class="empty-state">
        <Icon name="filter" :size="30" />
        <div class="t">当前筛选条件下没有图片</div>
        <button class="btn btn-sm mt-8" @click="filter = 'all'">查看全部</button>
      </div>
    </div>

    <!-- 详情抽屉 -->
    <CheckDetail
      v-if="activeItem"
      :key="activeItem.id"
      :item="activeItem"
      @close="activeId = null"
      @ai="runAi(activeItem!)"
      @override="(v, reason) => setOverride(activeItem!, v, reason)"
      @write="handleWrite(activeItem!)"
      @register="handleRegister(activeItem!)"
    />

    <!-- 清空确认 -->
    <Teleport to="body">
      <div v-if="confirmClear" class="backdrop" @click.self="confirmClear = false">
        <div class="modal" style="max-width: 420px">
          <div class="modal-hd">
            <div class="modal-title">清空检测列表？</div>
            <button class="icon-btn" @click="confirmClear = false"><Icon name="x" /></button>
          </div>
          <div class="modal-bd">
            <p class="small muted">将移除当前列表中的 {{ items.length }} 张图片及本机检测缓存；不会影响已下载的文件与版权台账。</p>
          </div>
          <div class="modal-ft">
            <button class="btn" @click="confirmClear = false">取消</button>
            <button class="btn btn-danger-solid" @click="clearAll">清空列表</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.dropzone {
  display: flex; align-items: center; gap: 16px; padding: 26px 24px;
  border: 1.5px dashed var(--line); border-radius: var(--radius);
  background: linear-gradient(180deg, var(--drop-bg-1), var(--drop-bg-2));
  cursor: pointer; transition: border-color 0.18s, background 0.18s, transform 0.12s;
}
.dropzone:hover { border-color: var(--red); background: var(--drop-hover); }
.dropzone.over { border-color: var(--red); background: var(--drop-over); box-shadow: inset 0 0 0 3px rgba(224, 102, 76, 0.14); }
.dropzone.compact { padding: 16px 20px; }
.dz-icon { width: 54px; height: 54px; border-radius: 14px; background: var(--red-soft); color: var(--red-ink); display: grid; place-items: center; flex: none; }
.dropzone.compact .dz-icon { width: 42px; height: 42px; border-radius: 11px; }
.dz-title { font-family: var(--serif); font-weight: 700; font-size: 17px; }
.dropzone.compact .dz-title { font-size: 15px; }
.dz-sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.dz-tag { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--green); background: var(--green-soft); padding: 4px 9px; border-radius: 999px; white-space: nowrap; flex: none; }

.samples-card { margin-top: 16px; }
.sample-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line-2); }
.sample-cell { display: flex; gap: 10px; align-items: flex-start; min-width: 0; }
.sample-no { font-family: var(--mono); font-size: 11px; color: var(--red-ink); background: var(--red-soft); border-radius: 5px; padding: 2px 5px; flex: none; margin-top: 2px; }

.stats-strip { display: grid; grid-template-columns: repeat(6, 1fr); margin-top: 16px; overflow: hidden; }
.stat { padding: 14px 16px; border-left: 1px solid var(--line-2); position: relative; }
.stat:first-child { border-left: 0; }
.stat-n { font-family: var(--serif); font-weight: 700; font-size: 26px; line-height: 1.15; display: flex; align-items: center; gap: 7px; }
.stat-l { font-size: 12px; color: var(--muted); margin-top: 3px; }
.stat.ok .stat-n { color: var(--green); }
.stat.bad .stat-n { color: var(--red-ink); }
.stat.warn .stat-n { color: var(--amber); }
.stat.indigo .stat-n { color: var(--indigo); }
.stat-spin { display: inline-flex; }

.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 16px 0 12px; flex-wrap: wrap; }
.filter-row { display: flex; gap: 6px; flex-wrap: wrap; }
.filter-chip { height: 32px; padding: 0 11px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); font-size: 12.5px; color: var(--ink-2); display: inline-flex; align-items: center; gap: 5px; transition: all 0.15s; }
.filter-chip:hover { border-color: var(--btn-hover-line); }
.filter-chip.on { background: var(--ink); border-color: var(--ink); color: var(--paper-2); font-weight: 500; }
.fc-n { font-family: var(--mono); font-size: 11px; opacity: 0.72; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.auto-ocr { font-size: 12.5px; color: var(--ink-2); margin-right: 2px; }

.check-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.check-item {
  display: flex; gap: 13px; padding: 13px; border-radius: 15px; background: var(--card);
  border: 1px solid var(--line); box-shadow: var(--shadow-sm); cursor: pointer; min-width: 0;
  transition: border-color 0.16s, box-shadow 0.16s, transform 0.14s;
}
.check-item:hover { border-color: var(--btn-hover-line); box-shadow: var(--shadow); }
.check-item.compliant { border-left: 3px solid var(--green); }
.check-item.noncompliant { border-left: 3px solid var(--red); }
.check-item.uncertain { border-left: 3px solid var(--amber); }
.check-item.none { border-left: 3px solid var(--faint); }
.check-item.reading { opacity: 0.7; }
.thumb { position: relative; width: 76px; height: 76px; border-radius: 10px; overflow: hidden; flex: none; background: var(--line-2); display: grid; place-items: center; }
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.thumb.err { background: var(--red-soft); color: var(--red-ink); }
.thumb .fmt { position: absolute; left: 4px; bottom: 4px; font-size: 9.5px; font-family: var(--mono); background: rgba(24, 28, 25, 0.72); color: #f5efe2; padding: 1px 4px; border-radius: 4px; letter-spacing: 0.04em; }
.ci-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.ci-name { font-weight: 600; font-size: 14px; min-width: 0; }
.ci-meta { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ci-reason { font-size: 12px; color: var(--ink-2); }
.ci-actions { margin-top: 3px; gap: 6px; }
.ocr-progress { margin-top: 2px; }
.bar { height: 4px; border-radius: 99px; background: var(--line-2); overflow: hidden; margin-top: 4px; }
.bar span { display: block; height: 100%; background: var(--red); border-radius: 99px; transition: width 0.25s; }
.bar.ai span { background: var(--indigo); animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }

.foot-hint { display: flex; justify-content: center; gap: 20px; flex-wrap: wrap; margin-top: 26px; color: var(--muted); font-size: 12px; }
.foot-hint span { display: inline-flex; align-items: center; gap: 5px; }

.selftest-card { padding: 16px 18px; margin-bottom: 14px; }
.st-head { gap: 12px; align-items: flex-start; }
.st-summary { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; }
.st-table-wrap { overflow-x: auto; margin-top: 12px; border: 1px solid var(--line-2); border-radius: 11px; }
.st-table { width: 100%; border-collapse: collapse; font-size: 12.5px; min-width: 780px; }
.st-table th { text-align: left; padding: 9px 10px; background: var(--paper-2); color: var(--muted); font-weight: 600; font-size: 11.5px; border-bottom: 1px solid var(--line-2); white-space: nowrap; }
.st-table td { padding: 9px 10px; border-top: 1px solid var(--line-2); vertical-align: top; line-height: 1.55; }
.st-table tr.bad td { background: var(--bad-row-bg); }
.st-ev { max-width: 330px; }
@media (max-width: 920px) {
  .st-summary { align-items: flex-start; width: 100%; }
}

@media (max-width: 1080px) {
  .check-list { grid-template-columns: 1fr; }
  .stats-strip { grid-template-columns: repeat(3, 1fr); }
  .stat:nth-child(4) { border-left: 0; }
  .stat:nth-child(n + 4) { border-top: 1px solid var(--line-2); }
}
@media (max-width: 920px) {
  .dropzone { padding: 16px; gap: 12px; }
  .dropzone.compact { padding: 12px 14px; }
  .dz-icon { width: 42px; height: 42px; border-radius: 11px; }
  .dz-title { font-size: 15px; }
  .dz-sub { font-size: 11.5px; line-height: 1.5; }
  .dz-tag { display: none; }
  .samples-card .card-title { font-size: 15px; line-height: 1.45; }
  .samples-card .row.between > .btn { width: 100%; margin-top: 10px; }
  .sample-grid { grid-template-columns: 1fr; gap: 9px; }
  .stats-strip { margin-top: 12px; }
  .stat { padding: 10px 10px; }
  .stat-n { font-size: 21px; }
  .stat-l { font-size: 11px; }
  .toolbar { gap: 10px; margin: 12px 0 10px; }
  .filter-row { width: 100%; flex-wrap: nowrap; overflow-x: auto; padding-bottom: 2px; -webkit-overflow-scrolling: touch; }
  .filter-chip { flex: none; }
  .toolbar-actions { width: 100%; }
  .toolbar-actions .btn { flex: 1; }
  .auto-ocr { flex: none; font-size: 12px; }
  .check-item { padding: 11px; gap: 11px; }
  .thumb { width: 64px; height: 64px; }
  .ci-actions .btn { flex: 1; justify-content: center; }
  .foot-hint { gap: 10px 16px; font-size: 11.5px; }
}
</style>
