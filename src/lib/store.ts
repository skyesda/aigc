// 本地持久化：作品登记台账 + 检测结果缓存（localStorage，仅保存在本机浏览器）
import { ref, watch } from 'vue'
import { type WorkRecord, emptyWork } from './copyright'
import type { VisionLabelResult } from './llm'
import type { OcrKeywordHit } from './ocr'

const LEDGER_KEY = 'saig25.ledger.v1'
// v4：增加人工改判理由字段后升级缓存键，旧缓存自动失效
const CACHE_KEY = 'saig25.detectcache.v4'

export const projectName = ref('我的 AIGC 素材自查')
export const works = ref<WorkRecord[]>([])

let ledgerLoaded = false
export function initLedger() {
  if (ledgerLoaded) return
  ledgerLoaded = true
  try {
    const raw = localStorage.getItem(LEDGER_KEY)
    if (raw) {
      const d = JSON.parse(raw) as { projectName?: unknown; works?: unknown }
      if (typeof d.projectName === 'string' && d.projectName) projectName.value = d.projectName
      if (Array.isArray(d.works)) works.value = d.works as WorkRecord[]
    }
  } catch {
    /* 忽略损坏的本地数据 */
  }
}

watch(
  [projectName, works],
  () => {
    if (!ledgerLoaded) return
    try {
      localStorage.setItem(LEDGER_KEY, JSON.stringify({ projectName: projectName.value, works: works.value }))
    } catch {
      /* 存储空间不足时忽略 */
    }
  },
  { deep: true }
)

export function nextWorkId(): string {
  let max = 0
  for (const w of works.value) {
    const m = /^W-(\d+)$/.exec(w.id)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `W-${String(max + 1).padStart(3, '0')}`
}

export function addWork(partial: Partial<WorkRecord> = {}): WorkRecord {
  const w: WorkRecord = { ...emptyWork(nextWorkId()), ...partial }
  works.value.push(w)
  return w
}

export function updateWork(id: string, patch: Partial<WorkRecord>) {
  const idx = works.value.findIndex((w) => w.id === id)
  if (idx >= 0) works.value[idx] = { ...works.value[idx], ...patch }
}

export function removeWork(id: string) {
  works.value = works.value.filter((w) => w.id !== id)
}

export function replaceWorks(list: WorkRecord[], name?: string) {
  works.value = list
  if (name) projectName.value = name
}

/* ------------------------------ 检测缓存 ------------------------------ */

export interface DetectCacheEntry {
  ai?: { result: VisionLabelResult; model: string; latencyMs: number; at: number }
  ocr?: { ok: boolean; hits: OcrKeywordHit[]; textPreview?: string; error?: string }
  override?: 'yes' | 'no' | null
  overrideReason?: string
}

let cache: Record<string, DetectCacheEntry> = {}
let cacheLoaded = false

function loadCache() {
  if (cacheLoaded) return
  cacheLoaded = true
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (raw) {
      const d = JSON.parse(raw) as Record<string, DetectCacheEntry>
      if (d && typeof d === 'object') cache = d
    }
  } catch {
    cache = {}
  }
}

function saveCache() {
  try {
    // 控制缓存规模，最多保留最近 200 条
    const keys = Object.keys(cache)
    if (keys.length > 200) {
      const sorted = keys.sort((a, b) => (cache[b].ai?.at || 0) - (cache[a].ai?.at || 0))
      const keep: Record<string, DetectCacheEntry> = {}
      for (const k of sorted.slice(0, 200)) keep[k] = cache[k]
      cache = keep
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    /* 忽略 */
  }
}

export function cacheGet(sha: string): DetectCacheEntry | undefined {
  loadCache()
  return cache[sha]
}

export function cacheSet(sha: string, patch: Partial<DetectCacheEntry>) {
  loadCache()
  cache[sha] = { ...(cache[sha] || {}), ...patch }
  saveCache()
}

export function cacheClear() {
  cache = {}
  cacheLoaded = true
  try {
    localStorage.removeItem(CACHE_KEY)
  } catch {
    /* 忽略 */
  }
}
