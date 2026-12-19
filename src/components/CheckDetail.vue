<script setup lang="ts">
import { computed, ref } from 'vue'
import Icon from './Icon.vue'
import { computeVerdict, type CheckItem } from '../lib/detect'
import { FIELD_LABEL, FIELD_ORDER, LABEL_MEANING, SCHEME_LABEL, FORMAT_LABEL } from '../lib/aigcTypes'
import { normalizeForMatch } from '../lib/ocr'
import { formatBytes } from '../lib/ui'

const props = defineProps<{ item: CheckItem }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'write'): void
  (e: 'register'): void
  (e: 'override', v: 'yes' | 'no' | null, reason: string): void
  (e: 'ai'): void
}>()

const verdict = computed(() => computeVerdict(props.item))
const reasonDraft = ref(props.item.overrideReason || '')
function setOverride(v: 'yes' | 'no' | null) {
  if (!v) reasonDraft.value = ''
  emit('override', v, v ? (reasonDraft.value || '').trim() : '')
}
function onReasonInput(e: Event) {
  reasonDraft.value = (e.target as HTMLInputElement).value
  if (props.item.override) emit('override', props.item.override, reasonDraft.value.trim())
}
const showFields = ref(true)
const showMeta = ref(false)
const report = computed(() => props.item.report)

const statusBadge = computed(() => {
  switch (verdict.value.status) {
    case 'compliant': return 'badge-ok'
    case 'noncompliant': return 'badge-bad'
    case 'uncertain': return 'badge-warn'
    default: return 'badge-outline'
  }
})
const statusIcon = computed(() => {
  switch (verdict.value.status) {
    case 'compliant': return 'checkCircle'
    case 'noncompliant': return 'alert'
    case 'uncertain': return 'clock'
    default: return 'x'
  }
})
const labelText = (v: string) => (v ? `${v} · ${LABEL_MEANING[v] || ''}` : '—')
const pct = (r: number) => (Math.round(r * 1000) / 10).toFixed(1) + '%'
const fmtPos = (p: string) => p || '—'
const normalizedText = (t: string) => normalizeForMatch(t)
</script>

<template>
  <Teleport to="body">
    <div class="drawer-backdrop" @click="emit('close')"></div>
    <aside class="drawer" role="dialog" aria-label="检测详情">
      <div class="drawer-hd">
        <div class="grow">
          <div class="eyebrow" style="margin-bottom: 3px">检测详情</div>
          <div class="serif strong ellipsis" style="font-size: 16px" :title="item.name">{{ item.name }}</div>
        </div>
        <button class="icon-btn" aria-label="关闭" @click="emit('close')"><Icon name="x" /></button>
      </div>

      <div class="drawer-bd">
        <!-- 预览 -->
        <div class="preview-wrap">
          <img :src="item.dataUrl" :alt="item.name" />
        </div>

        <!-- 结论 -->
        <div class="verdict-card" :class="verdict.status">
          <div class="row between">
            <span class="badge badge-lg" :class="statusBadge"><Icon :name="statusIcon" :size="14" />{{ verdict.shortLabel }}</span>
            <span class="tiny muted">{{ report ? `${FORMAT_LABEL[report.format]} · ${report.width || '?'}×${report.height || '?'} · ${formatBytes(item.size)}` : '' }}</span>
          </div>
          <div class="verdict-text">{{ verdict.statusLabel }}</div>
          <ul v-if="verdict.reasons.length" class="reason-list">
            <li v-for="(r, i) in verdict.reasons" :key="i"><span class="bullet"></span>{{ r }}</li>
          </ul>
          <ul v-if="verdict.notes.length" class="note-list">
            <li v-for="(n, i) in verdict.notes" :key="i"><Icon name="info" :size="13" />{{ n }}</li>
          </ul>
          <div class="row wrap mt-12">
            <button class="btn btn-sm btn-ai" :disabled="item.aiState === 'running'" @click="emit('ai')">
              <span v-if="item.aiState === 'running'" class="spinner"></span>
              <Icon v-else name="sparkle" :size="14" />
              {{ item.aiState === 'running' ? 'AI 复核中…' : item.ai ? '重新 AI 复核' : 'AI 视觉复核' }}
            </button>
            <button class="btn btn-sm btn-primary" @click="emit('write')"><Icon name="pen" :size="14" />写入隐式标识</button>
            <button class="btn btn-sm" @click="emit('register')"><Icon name="ledger" :size="14" />登记到台账</button>
          </div>
          <div v-if="item.aiError" class="note-box bad mt-12"><Icon name="alert" :size="15" /><span>{{ item.aiError }}</span></div>
        </div>

        <!-- 人工复核 -->
        <section class="block">
          <div class="block-title"><span>人工复核改判</span><span class="tiny muted strong" style="font-weight: 400">仅在本机记录，可随时撤销</span></div>
          <div class="seg">
            <button :class="{ on: item.override === 'yes', green: item.override === 'yes' }" @click="setOverride(item.override === 'yes' ? null : 'yes')"><Icon name="check" :size="13" /> 确认含显式标识</button>
            <button :class="{ on: item.override === 'no', red: item.override === 'no' }" @click="setOverride(item.override === 'no' ? null : 'no')"><Icon name="x" :size="13" /> 确认不含</button>
            <button v-if="item.override" @click="setOverride(null)">撤销</button>
          </div>
          <input
            class="input mt-8"
            style="width: 100%"
            maxlength="120"
            placeholder="改判理由（建议填写，如：右下角文字被 OCR 漏检 / 标识被裁切）"
            :value="reasonDraft"
            @input="onReasonInput"
          />
          <div class="tiny muted" style="margin-top: 5px">改判结论与理由会写入判定表 CSV，并保存在本机。</div>
        </section>

        <!-- 显式标识证据 -->
        <section class="block">
          <div class="block-title"><span>显式标识检测证据</span><span class="tiny muted">本地 OCR + 视觉复核</span></div>
          <div v-for="(e, i) in verdict.explicitEvidence" :key="i" class="evidence" :class="{ ok: e.ok === true, bad: e.ok === false }">
            <div class="row between">
              <span class="ev-src">{{ e.source === 'ocr' ? '本地 OCR' : e.source === 'ai' ? 'AI 视觉' : '人工复核' }}</span>
              <Icon :name="e.ok === true ? 'checkCircle' : e.ok === false ? 'alert' : 'edit'" :size="15" />
            </div>
            <div class="strong" style="margin-top: 4px">{{ e.text }}</div>
            <div class="small muted" style="line-height: 1.6">{{ e.detail }}</div>
          </div>
          <div v-if="!verdict.explicitEvidence.length" class="empty-inline">
            <Icon name="scan" :size="15" />
            <span v-if="item.ocrState === 'running'">本地 OCR 识别中（{{ Math.round((item.ocrProgress || 0) * 100) }}%）…</span>
            <span v-else-if="item.ocrState === 'idle'">尚未运行本地 OCR，可点击上方「运行本地 OCR」；「AI 视觉复核」为可选辅助证据。</span>
            <span v-else>OCR 与 AI 均未发现显式标识文字。</span>
          </div>

          <template v-if="item.ocr && item.ocr.hits.length">
            <div class="sub-title">OCR 关键词命中</div>
            <div v-for="(h, i) in item.ocr.hits" :key="i" class="hit-row">
              <span class="badge" :class="h.kind === 'ai-label' ? 'badge-bad' : h.kind === 'platform' ? 'badge-indigo' : 'badge-warn'">
                {{ h.kind === 'ai-label' ? 'AI 标识词' : h.kind === 'platform' ? '平台水印' : '疑似词' }}
              </span>
              <div class="grow">
                <div class="small strong">「{{ h.lineText }}」<span v-if="normalizedText(h.lineText) !== h.lineText.replace(/\s+/g, '')" class="tiny muted normalized-note">按易混淆字归一为「{{ normalizedText(h.lineText) }}」</span></div>
                <div class="tiny muted">
                  命中「{{ h.keyword }}」· 位置 {{ fmtPos(h.position) }} · 字高约 {{ pct(h.heightRatio) }}（{{ h.sizeOk ? '≥5% 达标' : '<5% 偏小' }}）· 置信度 {{ Math.round(h.confidence) }}%
                </div>
              </div>
            </div>
          </template>
          <div v-if="item.ocr && !item.ocr.ok && item.ocr.error" class="note-box warn mt-12">
            <Icon name="alert" :size="15" /><span>本地 OCR 未完成：{{ item.ocr.error }}</span>
          </div>

          <template v-if="item.ai">
            <div class="sub-title">AI 视觉复核结果</div>
            <div class="ai-card">
              <div class="row wrap">
                <span class="badge" :class="item.ai.result.hasExplicitLabel ? 'badge-indigo' : 'badge-outline'">
                  {{ item.ai.result.hasExplicitLabel ? '检出显式标识' : '未检出显式标识' }}
                </span>
                <span v-if="item.ai.result.labelText" class="small strong">“{{ item.ai.result.labelText }}”</span>
              </div>
              <div v-if="item.ai.result.hasExplicitLabel" class="tiny muted" style="margin-top: 6px">
                位置 {{ item.ai.result.position || '—' }} · 字高约 {{ pct(item.ai.result.heightRatio) }} · {{ item.ai.result.clear ? '清晰可辨' : '不够清晰' }}
              </div>
              <div class="small" style="margin-top: 6px; line-height: 1.6">{{ item.ai.result.reason }}</div>
              <div class="tiny muted" style="margin-top: 6px">{{ item.ai.model }} · {{ item.ai.latencyMs }} ms</div>
            </div>
          </template>
        </section>

        <!-- 隐式标识 -->
        <section class="block">
          <div class="block-title"><span>隐式标识（文件元数据）</span><span class="badge" :class="verdict.hasImplicit ? 'badge-ok' : 'badge-outline'">{{ verdict.hasImplicit ? '已检出' : '未检出' }}</span></div>
          <template v-if="report && report.labels.length">
            <div v-for="(l, li) in report.labels" :key="li" class="label-card">
              <div class="row between wrap">
                <span class="badge" :class="l.scheme === 'xmp-tc260' ? 'badge-indigo' : 'badge-warn'">{{ SCHEME_LABEL[l.scheme] || l.scheme }}</span>
                <span class="badge" :class="l.valid ? 'badge-ok' : 'badge-bad'">{{ l.valid ? '字段校验通过' : '字段校验未通过' }}</span>
              </div>
              <div class="tiny muted mt-4">字段名：<span class="mono">{{ l.fieldName }}</span> · 存储形式：{{ l.wrapped ? '外层包装（AIGC 对象）' : '内层字段对象' }}<span v-if="l.namespace"> · 命名空间 {{ l.namespace }}</span></div>
              <div v-if="l.issues.length" class="note-box bad mt-8"><Icon name="alert" :size="14" /><span>{{ l.issues.join('；') }}</span></div>
              <table class="kv-table mt-8">
                <tbody>
                  <tr v-for="k in FIELD_ORDER" :key="k" :class="{ miss: !l.fields[k] }">
                    <td class="k">{{ FIELD_LABEL[k] }} <span class="mono tiny">{{ k }}</span></td>
                    <td class="v">{{ k === 'Label' ? labelText(l.fields[k]) : (l.fields[k] || '未填写') }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="verdict.integrity" class="note-box mt-12" :class="verdict.integrity.match ? 'ok' : 'bad'">
              <Icon :name="verdict.integrity.match ? 'shield' : 'alert'" :size="16" />
              <div>
                <div class="strong">{{ verdict.integrity.match ? '完整性校验通过' : '完整性校验不匹配' }}</div>
                <div class="tiny" style="word-break: break-all">ReservedCode1 内置 SHA-256 校验值：<span class="mono">{{ verdict.integrity.expected }}</span>；按当前字段重新计算：<span class="mono">{{ verdict.integrity.computed }}</span></div>
              </div>
            </div>
          </template>
          <div v-else class="empty-inline">
            <Icon name="layers" :size="15" />
            <span>未检出 XMP（TC260:AIGC / 其他方案）、EXIF UserComment 或 PNG 文本块中的 AIGC 隐式标识。</span>
          </div>
          <button v-if="report && report.labels.length" class="btn btn-xs btn-ghost mt-8" @click="showFields = !showFields">
            <Icon :name="showFields ? 'arrowUp' : 'arrowDown'" :size="13" />{{ showFields ? '收起字段明细' : '展开字段明细' }}
          </button>
        </section>

        <!-- 文件元数据 -->
        <section class="block">
          <div class="block-title"><span>文件其他元数据</span></div>
          <div v-if="report" class="row wrap" style="gap: 6px">
            <span class="badge badge-outline">EXIF {{ report.hasExif ? '有' : '无' }}</span>
            <span class="badge badge-outline">XMP {{ report.hasXmp ? '有' : '无' }}</span>
            <span class="badge badge-outline">C2PA {{ report.c2pa ? '有' : '无' }}</span>
            <span class="badge badge-outline">SHA-256 <span class="mono">{{ item.sha.slice(0, 12) }}…</span></span>
          </div>
          <template v-if="report">
            <div v-for="(t, i) in report.traces" :key="'t' + i" class="trace-row">
              <span class="badge badge-indigo">{{ t.kind === 'c2pa' ? 'C2PA' : t.kind === 'generation-params' ? '生成参数' : t.kind === 'iptc-digital-source' ? 'IPTC' : '线索' }}</span>
              <div class="grow">
                <div class="small strong">{{ t.title }}</div>
                <div class="tiny muted" style="word-break: break-word">{{ t.detail }}</div>
              </div>
            </div>
            <div v-if="report.notes.length" class="mt-8">
              <div v-for="(n, i) in report.notes" :key="i" class="tiny muted" style="margin-top: 3px">· {{ n }}</div>
            </div>
            <template v-if="report.fields.length">
              <button class="btn btn-xs btn-ghost mt-8" @click="showMeta = !showMeta">
                <Icon :name="showMeta ? 'arrowUp' : 'arrowDown'" :size="13" />{{ showMeta ? '收起元数据字段' : `查看元数据字段（${report.fields.length}）` }}
              </button>
              <table v-if="showMeta" class="kv-table mt-8">
                <tbody>
                  <tr v-for="(f, i) in report.fields" :key="i">
                    <td class="k">{{ f.key }}</td>
                    <td class="v">{{ f.value }}{{ f.truncated ? '…' : '' }}</td>
                  </tr>
                </tbody>
              </table>
            </template>
          </template>
        </section>

        <p class="tiny muted" style="margin-top: 18px; line-height: 1.6">
          检测结论由本地元数据解析与 PaddleOCR 离线 OCR 综合得出，可选的 AI 视觉复核仅作辅助证据；结论仅供合规自查参考，不自动定性，如遇争议以人工查看原图为准，可用上方「人工复核改判」并填写理由。
        </p>
      </div>
    </aside>
  </Teleport>
</template>

<style scoped>
.preview-wrap {
  border-radius: 12px; overflow: hidden; background: var(--line-2);
  display: flex; align-items: center; justify-content: center; max-height: 240px; border: 1px solid var(--line);
}
.preview-wrap img { max-height: 240px; width: auto; object-fit: contain; }
.verdict-card { margin-top: 14px; padding: 14px 14px 14px; border-radius: 13px; border: 1px solid var(--line); background: var(--card-2); }
.verdict-card.compliant { background: linear-gradient(180deg, var(--ok-bg-1), var(--ok-bg-2)); border-color: var(--ok-line); }
.verdict-card.noncompliant { background: linear-gradient(180deg, var(--bad-bg-1), var(--bad-bg-2)); border-color: var(--bad-line); }
.verdict-card.uncertain { background: linear-gradient(180deg, var(--warn-bg-1), var(--warn-bg-2)); border-color: var(--warn-line); }
.verdict-text { font-family: var(--serif); font-weight: 700; font-size: 17px; margin-top: 10px; line-height: 1.4; }
.reason-list { margin-top: 8px; display: flex; flex-direction: column; gap: 5px; }
.reason-list li { display: flex; gap: 7px; font-size: 13px; line-height: 1.6; color: var(--ink-2); }
.reason-list .bullet { width: 5px; height: 5px; border-radius: 50%; background: var(--red); margin-top: 8px; flex: none; }
.note-list { margin-top: 8px; display: flex; flex-direction: column; gap: 5px; }
.note-list li { display: flex; gap: 6px; font-size: 12px; line-height: 1.55; color: var(--muted); }
.note-list .ico { margin-top: 2px; flex: none; }
.block { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line-2); }
.block-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-family: var(--serif); font-weight: 700; font-size: 15px; margin-bottom: 10px; }
.sub-title { font-size: 12px; font-weight: 600; color: var(--muted); letter-spacing: 0.06em; margin: 14px 0 6px; }
.evidence { padding: 11px 12px; border-radius: 11px; background: var(--paper-2); border: 1px solid var(--line-2); margin-bottom: 8px; }
.evidence.ok { background: var(--green-soft); border-color: var(--ok-line); }
.evidence.ok .row .ico { color: var(--green); }
.evidence.bad { background: var(--red-soft); border-color: var(--bad-line); }
.evidence.bad .row .ico { color: var(--red); }
.ev-src { font-size: 11.5px; font-weight: 600; letter-spacing: 0.08em; color: var(--muted); }
.hit-row { display: flex; align-items: flex-start; gap: 9px; padding: 9px 0; border-top: 1px dashed var(--line-2); }
.hit-row:first-of-type { border-top: 0; }
.normalized-note { font-weight: 400; margin-left: 6px; }
.ai-card { padding: 12px; border-radius: 11px; background: var(--indigo-soft); border: 1px solid var(--note-indigo-line); }
.label-card { padding: 12px; border-radius: 12px; background: var(--card-2); border: 1px solid var(--line-2); }
.label-card + .label-card { margin-top: 10px; }
.trace-row { display: flex; gap: 9px; align-items: flex-start; padding: 8px 0; border-top: 1px dashed var(--line-2); }
.trace-row:first-of-type { border-top: 0; }
.empty-inline { display: flex; gap: 8px; align-items: flex-start; font-size: 12.5px; color: var(--muted); padding: 10px 12px; border-radius: 10px; background: var(--paper-2); border: 1px dashed var(--line); line-height: 1.6; }
.empty-inline .ico { margin-top: 1px; flex: none; }
.block :deep(.seg) { flex-wrap: wrap; height: auto; }
</style>
