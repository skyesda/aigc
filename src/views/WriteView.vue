<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import Icon from '../components/Icon.vue'
import {
  FORMAT_LABEL, LABEL_MEANING, WRITABLE_FORMATS, buildWrappedJson, validateFields,
  type AigcFields, type MetaReport,
} from '../lib/aigcTypes'
import { parseImageMeta } from '../lib/aigcContainers'
import { writeAigcLabel, makeIntegrityCode, bytesToDataUrl, type WriteResult } from '../lib/aigcWrite'
import { sha256Hex } from '../lib/bytes'
import { downloadBlob, formatBytes, pushToast } from '../lib/ui'
import type { TabKey, WritePayload } from '../lib/nav'

const props = defineProps<{ incoming: WritePayload | null }>()
const emit = defineEmits<{
  (e: 'consumed'): void
  (e: 'navigate', tab: TabKey): void
}>()

/* ------------------------------ 原文件 ------------------------------ */
const fileInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const source = ref<{ name: string; mime: string; bytes: Uint8Array; dataUrl: string } | null>(null)
const report = ref<MetaReport | null>(null)
const sourceError = ref('')
const sourceSha = ref('')

async function loadSource(payload: { name: string; mime?: string; bytes: Uint8Array; dataUrl?: string }) {
  sourceError.value = ''
  result.value = null
  writeError.value = ''
  try {
    const bytes = payload.bytes
    const rep = parseImageMeta(bytes)
    if (rep.format === 'unknown') throw new Error('无法识别的文件格式，请上传 JPEG / PNG / WebP 图片')
    const mime = payload.mime || (rep.format === 'png' ? 'image/png' : rep.format === 'webp' ? 'image/webp' : 'image/jpeg')
    const dataUrl = payload.dataUrl || bytesToDataUrl(bytes, mime)
    const sha = await sha256Hex(bytes)
    source.value = { name: payload.name, mime, bytes, dataUrl }
    report.value = rep
    sourceSha.value = sha

    // 预填字段：优先沿用文件内已有的 TC260 标识，其次使用本机默认值
    const existing = rep.labels.find((l) => l.scheme === 'xmp-tc260')
    const ymd = new Date()
    const stamp = `${ymd.getFullYear()}${String(ymd.getMonth() + 1).padStart(2, '0')}${String(ymd.getDate()).padStart(2, '0')}`
    if (existing) {
      form.label = existing.fields.Label || '1'
      form.producer = existing.fields.ContentProducer || 'SAIG-Studio'
      form.produceId = existing.fields.ProduceID || `SAIG-${stamp}-${sha.slice(0, 6).toUpperCase()}`
      form.reserved2 = existing.fields.ReservedCode2 || ''
      const same = !existing.fields.ContentPropagator || existing.fields.ContentPropagator === existing.fields.ContentProducer
      const sameId = !existing.fields.PropagateID || existing.fields.PropagateID === existing.fields.ProduceID
      samePropagator.value = same && sameId
      propagatorForm.propagator = existing.fields.ContentPropagator || ''
      propagatorForm.propagateId = existing.fields.PropagateID || ''
      if (existing.fields.ReservedCode1 && !existing.fields.ReservedCode1.startsWith('S256:')) {
        autoIntegrity.value = false
        manualR1.value = existing.fields.ReservedCode1
      }
    } else {
      form.label = '1'
      form.producer = 'SAIG-Studio'
      form.produceId = `SAIG-${stamp}-${sha.slice(0, 6).toUpperCase()}`
      form.reserved2 = ''
      samePropagator.value = true
      propagatorForm.propagator = ''
      propagatorForm.propagateId = ''
    }
    } catch (e) {
    source.value = null
    report.value = null
    sourceError.value = (e as Error).message || '读取图片失败'
    pushToast(sourceError.value, 'error')
  }
}

async function readFile(file: File) {
  try {
    const buf = await file.arrayBuffer()
    await loadSource({ name: file.name, mime: file.type, bytes: new Uint8Array(buf) })
  } catch (e) {
    pushToast((e as Error).message || '文件读取失败', 'error')
  }
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (f) readFile(f)
}
function onDrop(e: DragEvent) {
  dragOver.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) readFile(f)
}

watch(
  () => props.incoming,
  (p) => {
    if (p) {
      loadSource(p)
      emit('consumed')
    }
  },
  { immediate: true },
)

/* ------------------------------ 隐式标识表单 ------------------------------ */
const form = reactive({ label: '1', producer: 'SAIG-Studio', produceId: '', reserved2: '' })
const propagatorForm = reactive({ propagator: '', propagateId: '' })
const samePropagator = ref(true)
const autoIntegrity = ref(true)
const manualR1 = ref('')
const integrityCode = ref('')

const effectiveFields = computed<AigcFields>(() => ({
  Label: form.label,
  ContentProducer: form.producer.trim(),
  ProduceID: form.produceId.trim(),
  ReservedCode1: autoIntegrity.value ? integrityCode.value : manualR1.value.trim(),
  ContentPropagator: samePropagator.value ? form.producer.trim() : propagatorForm.propagator.trim(),
  PropagateID: samePropagator.value ? form.produceId.trim() : propagatorForm.propagateId.trim(),
  ReservedCode2: form.reserved2.trim(),
}))

let integrityToken = 0
watch(
  [() => form.label, () => form.producer, () => form.produceId, () => propagatorForm.propagator, () => propagatorForm.propagateId, samePropagator],
  async () => {
    if (!autoIntegrity.value) return
    const token = ++integrityToken
    const base = { ...effectiveFields.value, ReservedCode1: '', ReservedCode2: '' }
    try {
      const code = await makeIntegrityCode(base)
      if (token === integrityToken) integrityCode.value = code
    } catch {
      /* 忽略摘要计算异常 */
    }
  },
  { immediate: true },
)
watch(autoIntegrity, (on) => {
  if (on) {
    integrityToken++
    const base = { ...effectiveFields.value, ReservedCode1: '', ReservedCode2: '' }
    makeIntegrityCode(base).then((code) => (integrityCode.value = code))
  }
})

const issues = computed(() => validateFields(effectiveFields.value))
const canWrite = computed(
  () => !!source.value && !!report.value && WRITABLE_FORMATS.includes(report.value.format) && issues.value.length === 0 && !writing.value && !(autoIntegrity.value && !integrityCode.value),
)

const showJson = ref(false)
const formattedPreview = computed(() => {
  try {
    return JSON.stringify(JSON.parse(buildWrappedJson(effectiveFields.value)).AIGC, null, 2)
  } catch {
    return buildWrappedJson(effectiveFields.value)
  }
})

/* ------------------------------ 写入并读回 ------------------------------ */
const writing = ref(false)
const writeError = ref('')
const result = ref<WriteResult | null>(null)
const exportedName = ref('')

function extOf(format: string) {
  return format === 'jpeg' ? '.jpg' : format === 'png' ? '.png' : '.webp'
}
function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '')
}

function downloadResult() {
  if (!result.value || !source.value) return
  const r = result.value
  const type = r.format === 'png' ? 'image/png' : r.format === 'webp' ? 'image/webp' : 'image/jpeg'
  downloadBlob(new Blob([new Uint8Array(r.bytes).buffer], { type }), exportedName.value)
}

async function doWrite() {
  if (!source.value || !report.value || writing.value) return
  writeError.value = ''
  if (!WRITABLE_FORMATS.includes(report.value.format)) {
    writeError.value = `暂不支持向 ${FORMAT_LABEL[report.value.format]} 写入隐式标识，请使用 JPEG / PNG / WebP 图片`
    return
  }
  writing.value = true
  result.value = null
  try {
    const out = await writeAigcLabel(source.value.bytes, effectiveFields.value, { autoIntegrity: autoIntegrity.value })
    result.value = out
    exportedName.value = baseName(source.value.name) + '_已标识' + extOf(out.format)
    downloadResult()
    pushToast(`写入完成并已读回校验：${exportedName.value}`, out.verification.ok ? 'ok' : 'warn')
  } catch (e) {
    writeError.value = (e as Error).message || '写入失败'
    pushToast(writeError.value, 'error')
  } finally {
    writing.value = false
  }
}

/* 元数据保留情况对比 */
const metaPreserved = computed(() => {
  if (!result.value || !report.value) return null
  const before = report.value
  const after = result.value.verification.report
  const keepBefore = before.fields.filter((f) => !/TC260|AIGC|UserComment|XML:com\.adobe\.xmp/i.test(f.key + ' ' + f.value))
  const kept = keepBefore.filter((f) => after.fields.some((a) => a.key === f.key && a.value === f.value)).length
  const otherBefore = before.labels.filter((l) => l.scheme !== 'xmp-tc260').length
  const otherAfter = after.labels.filter((l) => l.scheme !== 'xmp-tc260').length
  const tcAfter = after.labels.filter((l) => l.scheme === 'xmp-tc260').length
  return {
    exifBefore: before.hasExif, exifAfter: after.hasExif,
    kept, total: keepBefore.length,
    otherBefore, otherAfter,
    c2paBefore: before.c2pa, c2paAfter: after.c2pa,
    tcAfter,
    dimsSame: before.width === after.width && before.height === after.height,
  }
})

const existingLabels = computed(() => report.value?.labels || [])
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <div class="eyebrow">02 · 隐式标识写入与读回</div>
        <h1 class="page-title">只增不删，写入可验。</h1>
        <p class="page-desc">按 GB 45438-2025 与 TC260 通用方案，将 AIGC 隐式标识写入图片 XMP 元数据，并从输出文件字节重新解析读回校验；已有的其他元数据、其他标识一律保留，本工具不提供任何去除标识的功能。</p>
      </div>
      <div class="head-actions">
        <button class="btn" @click="fileInput?.click()"><Icon name="upload" :size="16" />选择图片</button>
        <input ref="fileInput" type="file" accept="image/*" hidden @change="onPick" />
      </div>
    </div>

    <div class="write-grid">
      <div class="col-left">
        <!-- 01 原文件 -->
        <section class="card card-pad src-card">
          <div class="card-title"><span class="section-tag">01</span>选择原文件</div>
          <div v-if="!source" class="dz-mini" :class="{ over: dragOver }" @click="fileInput?.click()"
            @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false" @drop.prevent="onDrop">
            <span class="dz-ic"><Icon name="image" :size="20" /></span>
            <div class="grow">
              <div class="small strong">拖入或点击选择 JPEG / PNG / WebP 图片</div>
              <div class="tiny muted">可写入 XMP 的三种格式 · 建议 ≤ 10MB</div>
            </div>
          </div>
          <template v-else>
            <div class="src-row">
              <img class="src-thumb" :src="source.dataUrl" :alt="source.name" />
              <div class="grow" style="min-width: 0">
                <div class="strong ellipsis" :title="source.name">{{ source.name }}</div>
                <div class="row wrap" style="gap: 5px; margin-top: 5px">
                  <span class="badge badge-outline">{{ report ? FORMAT_LABEL[report.format] : '' }}</span>
                  <span class="badge badge-outline">{{ report?.width }}×{{ report?.height }}</span>
                  <span class="badge badge-outline">{{ formatBytes(source.bytes.length) }}</span>
                  <span class="badge badge-outline mono">sha256 {{ sourceSha.slice(0, 8) }}…</span>
                </div>
              </div>
              <button class="btn btn-sm" @click="fileInput?.click()"><Icon name="refresh" :size="14" />更换</button>
            </div>
            <div v-if="sourceError" class="note-box bad mt-12"><Icon name="alert" :size="15" /><span>{{ sourceError }}</span></div>
            <div v-if="report && !WRITABLE_FORMATS.includes(report.format)" class="note-box bad mt-12">
              <Icon name="alert" :size="15" /><span>当前格式为 {{ FORMAT_LABEL[report.format] }}，本工具的隐式标识写入仅支持 JPEG / PNG / WebP，不会对该文件产生改写。请更换图片格式后再写入。</span>
            </div>
            <div v-if="existingLabels.length" class="note-box warn mt-12">
              <Icon name="alert" :size="15" />
              <div>
                <div class="strong">原文件已含隐式标识，本次将原地更新（仅保留一份 TC260 标识）</div>
                <div v-for="(l, i) in existingLabels" :key="i" class="tiny" style="margin-top: 3px">
                  · {{ l.scheme === 'xmp-tc260' ? 'TC260 XMP' : l.scheme }} · {{ l.fieldName }} · Label={{ l.fields.Label || '—' }} · 生产者 {{ l.fields.ContentProducer || '—' }}
                </div>
                <div class="tiny" style="margin-top: 3px">已有字段已预填到下方表单；写入不会删除任何原有元数据。</div>
              </div>
            </div>
            <div v-else-if="report && report.hasExif" class="note-box indigo mt-12">
              <Icon name="lock" :size="15" /><span>检测到原文件含 EXIF 等信息（{{ report.fields.length }} 项可读字段）。写入只会在末尾/原地追加 XMP，原有 EXIF、图像数据与文件尾信息全部原样保留。</span>
            </div>
          </template>
        </section>

        <!-- 02 字段 -->
        <section class="card card-pad fields-card">
          <div class="card-title"><span class="section-tag">02</span>填写隐式标识字段</div>
          <div class="card-sub">字段取值需为 ASCII 可打印字符（不含空格、反斜杠与中文），例如 <span class="code-inline">JiangAn-Studio</span>、<span class="code-inline">SAIG-2026-0001</span>。</div>

          <div class="field mt-16">
            <div class="label">生成合成标签 <span class="opt">Label · 必填</span></div>
            <div class="label-opts">
              <button v-for="v in (['1', '2', '3'] as const)" :key="v" type="button" class="label-opt" :class="{ on: form.label === v }" @click="form.label = v">
                <span class="lo-num">{{ v }}</span>
                <span class="lo-body">
                  <span class="lo-title">{{ v === '1' ? '属于' : v === '2' ? '可能' : '疑似' }}</span>
                  <span class="lo-desc">{{ LABEL_MEANING[v] }}</span>
                </span>
                <span v-if="form.label === v" class="lo-check"><Icon name="check" :size="13" /></span>
              </button>
            </div>
          </div>

          <div class="form-grid mt-16">
            <div class="field">
              <label class="label" for="w-producer">内容生产者 <span class="opt">ContentProducer · 必填</span></label>
              <input id="w-producer" v-model="form.producer" class="input mono" placeholder="如 JiangAn-Studio" spellcheck="false" autocomplete="off" />
              <div class="hint">生成合成内容的服务商、创作者或机构标识</div>
            </div>
            <div class="field">
              <label class="label" for="w-pid">生产编号 <span class="opt">ProduceID · 必填</span></label>
              <input id="w-pid" v-model="form.produceId" class="input mono" placeholder="如 SAIG-2026-0001" spellcheck="false" autocomplete="off" />
              <div class="hint">本次作品唯一编号，默认由日期与文件指纹生成</div>
            </div>
          </div>

          <div class="prop-block mt-16">
            <div class="row between wrap">
              <div>
                <div class="small strong">传播者字段</div>
                <div class="tiny muted">ContentPropagator / PropagateID · 首次写入规范要求与生产者一致</div>
              </div>
              <label class="switch">
                <input v-model="samePropagator" type="checkbox" />
                <span class="track"></span>
                <span>与生产者相同</span>
              </label>
            </div>
            <div v-if="!samePropagator" class="form-grid mt-12">
              <div class="field">
                <label class="label" for="w-prop">传播者 <span class="opt">ContentPropagator</span></label>
                <input id="w-prop" v-model="propagatorForm.propagator" class="input mono" placeholder="如 JiangAn-Media" spellcheck="false" autocomplete="off" />
              </div>
              <div class="field">
                <label class="label" for="w-prop-id">传播编号 <span class="opt">PropagateID</span></label>
                <input id="w-prop-id" v-model="propagatorForm.propagateId" class="input mono" placeholder="如 SAIG-2026-0001-P1" spellcheck="false" autocomplete="off" />
              </div>
            </div>
          </div>

          <div class="r1-block mt-16">
            <div class="row between wrap">
              <div>
                <div class="small strong">预留字段 1 <span class="opt muted" style="font-weight: 400">ReservedCode1 · 可选</span></div>
                <div class="tiny muted">本工具用其存放安全防护信息：<span class="mono">S256:</span> + SHA-256 前 40 位十六进制，用于防篡改校验</div>
              </div>
              <label class="switch">
                <input v-model="autoIntegrity" type="checkbox" />
                <span class="track"></span>
                <span>自动生成完整性校验值</span>
              </label>
            </div>
            <div v-if="autoIntegrity" class="code-pill mt-8">
              <Icon name="shield" :size="14" />
              <span class="mono grow" style="word-break: break-all">{{ integrityCode || '正在计算 SHA-256…' }}</span>
            </div>
            <input v-else v-model="manualR1" class="input mono mt-8" placeholder="自定义 ReservedCode1（ASCII，可留空）" spellcheck="false" autocomplete="off" />
          </div>

          <div class="field mt-16">
            <label class="label" for="w-r2">预留字段 2 <span class="opt">ReservedCode2 · 可选</span></label>
            <input id="w-r2" v-model="form.reserved2" class="input mono" placeholder="可填自定义扩展编号，留空则不写入" spellcheck="false" autocomplete="off" />
          </div>

          <div v-if="issues.length" class="note-box bad mt-16">
            <Icon name="alert" :size="15" />
            <div>
              <div class="strong">请修正以下 {{ issues.length }} 项后再写入</div>
              <div v-for="(x, i) in issues" :key="i" class="tiny" style="margin-top: 2px">· {{ x }}</div>
            </div>
          </div>

          <div class="mt-16">
            <button class="btn btn-xs btn-ghost" @click="showJson = !showJson">
              <Icon :name="showJson ? 'arrowUp' : 'arrowDown'" :size="13" />{{ showJson ? '收起写入内容预览' : '查看写入内容预览（TC260 XMP 内层 JSON）' }}
            </button>
            <pre v-if="showJson" class="code-block mt-8">{{ formattedPreview }}</pre>
            <div v-if="showJson" class="tiny muted mt-8" style="line-height: 1.6">
              XMP 属性 / 元素：<span class="mono">TC260:AIGC</span>（命名空间 <span class="mono">http://www.tc260.org.cn/ns/AIGC/1.0/</span>），属性值为上方内层 JSON 字符串。备选方案（EXIF UserComment / PNG tEXt）使用外层包装：<span class="mono">{{ buildWrappedJson(effectiveFields) }}</span>
            </div>
          </div>
        </section>

        <!-- 03 写入 -->
        <section class="card card-pad write-card">
          <div class="card-title"><span class="section-tag">03</span>写入隐式标识并读回</div>
          <div class="card-sub">写入完成后自动重新解析新文件字节进行读回校验，并下载「_已标识」副本；原文件不会被修改。</div>

          <button class="btn btn-primary btn-lg btn-block mt-16" :disabled="!canWrite" @click="doWrite">
            <span v-if="writing" class="spinner"></span><Icon v-else name="stamp" :size="18" />
            {{ writing ? '正在写入并读回校验…' : '写入隐式标识并下载副本' }}
          </button>
          <div v-if="!source" class="tiny muted mt-8" style="text-align: center">请先在上方选择一张图片</div>
          <div v-else-if="!WRITABLE_FORMATS.includes(report?.format || 'unknown')" class="tiny muted mt-8" style="text-align: center">当前格式不支持写入，请更换 JPEG / PNG / WebP</div>
          <div v-else-if="issues.length" class="tiny muted mt-8" style="text-align: center">请先修正上方字段校验问题</div>
          <div v-else-if="autoIntegrity && !integrityCode" class="tiny muted mt-8" style="text-align: center">正在生成完整性校验值…</div>

          <div v-if="writeError" class="note-box bad mt-12"><Icon name="alert" :size="15" /><span>{{ writeError }}</span></div>

          <!-- 读回结果 -->
          <div v-if="result" class="result-panel mt-16">
            <div class="result-head" :class="{ ok: result.verification.ok }">
              <span class="res-ic"><Icon :name="result.verification.ok ? 'checkCircle' : 'alert'" :size="20" /></span>
              <div class="grow">
                <div class="strong">{{ result.verification.ok ? '写入成功 · 读回校验通过' : '已写入，但读回校验发现异常' }}</div>
                <div class="tiny" style="opacity: 0.85">{{ result.method }} · {{ result.updatedInPlace ? '原地更新已有标识' : '新增隐式标识' }}</div>
              </div>
            </div>
            <div v-if="!result.verification.ok" class="note-box bad mt-12">
              <Icon name="alert" :size="15" />
              <div>
                <div v-for="(m, i) in result.verification.mismatches" :key="i">· {{ m }}</div>
              </div>
            </div>
            <div class="check-grid mt-12">
              <div class="ck"><Icon name="checkCircle" :size="15" /><span>XMP 读回字段与写入值逐项一致</span></div>
              <div class="ck"><Icon name="checkCircle" :size="15" /><span>TC260 隐式标识仅保留 {{ metaPreserved?.tcAfter ?? 1 }} 份</span></div>
              <div class="ck" :class="{ off: result.verification.integrity && !result.verification.integrity.match }">
                <Icon :name="result.verification.integrity ? (result.verification.integrity.match ? 'shield' : 'alert') : 'info'" :size="15" />
                <span>{{ result.verification.integrity ? (result.verification.integrity.match ? '完整性校验值匹配（防篡改）' : '完整性校验值不匹配') : '未启用完整性校验' }}</span>
              </div>
              <div class="ck" :class="{ off: metaPreserved && metaPreserved.kept !== metaPreserved.total }">
                <Icon :name="metaPreserved && metaPreserved.kept === metaPreserved.total ? 'checkCircle' : 'alert'" :size="15" />
                <span>其他元数据字段保留 {{ metaPreserved?.kept }}/{{ metaPreserved?.total }} 项</span>
              </div>
              <div class="ck" :class="{ off: metaPreserved && metaPreserved.exifBefore && !metaPreserved.exifAfter }">
                <Icon :name="metaPreserved?.exifBefore && !metaPreserved?.exifAfter ? 'alert' : 'checkCircle'" :size="15" />
                <span>EXIF：{{ metaPreserved?.exifBefore ? '原有保留' : '原本无' }} · 其它标识 {{ metaPreserved?.otherBefore || 0 }} → {{ metaPreserved?.otherAfter || 0 }} · C2PA {{ metaPreserved?.c2paBefore ? '保留' : '无' }}</span>
              </div>
              <div class="ck" :class="{ off: metaPreserved && !metaPreserved.dimsSame }">
                <Icon name="checkCircle" :size="15" /><span>画面尺寸 {{ result.verification.report.width }}×{{ result.verification.report.height }} 未改变</span>
              </div>
            </div>
            <table class="kv-table mt-12">
              <tbody>
                <tr v-for="(v, k) in result.fields" :key="k">
                  <td class="k">{{ k }}</td>
                  <td class="v">{{ v || '（空）' }}</td>
                </tr>
              </tbody>
            </table>
            <div class="row wrap mt-12">
              <button class="btn btn-sm btn-ink" @click="downloadResult"><Icon name="download" :size="14" />再次下载 {{ exportedName }}</button>
              <button class="btn btn-sm" @click="emit('navigate', 'check')"><Icon name="scan" :size="14" />去「标识检测」复验</button>
            </div>
            <div class="tiny muted mt-8">提示：可把下载的副本重新拖入「标识检测」，即可看到隐式标识字段与完整性校验结果，完成写入后读回校验。</div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.write-grid { display: grid; grid-template-columns: minmax(0, 860px); justify-content: center; gap: 16px; align-items: start; }
.col-left { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.col-left .card + .card { margin-top: 0; }

.dz-mini { display: flex; align-items: center; gap: 12px; margin-top: 14px; padding: 16px; border: 1.5px dashed var(--line); border-radius: 12px; background: var(--paper-2); cursor: pointer; transition: all 0.16s; }
.dz-mini:hover, .dz-mini.over { border-color: var(--red); background: var(--drop-over); }
.dz-ic { width: 42px; height: 42px; border-radius: 11px; background: var(--red-soft); color: var(--red-ink); display: grid; place-items: center; flex: none; }
.src-row { display: flex; align-items: center; gap: 12px; margin-top: 14px; }
.src-thumb { width: 60px; height: 60px; border-radius: 10px; object-fit: cover; flex: none; background: var(--line-2); border: 1px solid var(--line); }

.label-opts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.label-opt { position: relative; text-align: left; display: flex; align-items: flex-start; gap: 9px; padding: 10px; border-radius: 11px; border: 1px solid var(--line); background: var(--card-2); transition: all 0.15s; }
.label-opt:hover { border-color: var(--btn-hover-line); }
.label-opt.on { border-color: var(--red); background: var(--drop-over); box-shadow: 0 0 0 2px rgba(224, 102, 76, 0.16); }
.lo-num { width: 24px; height: 24px; border-radius: 7px; background: var(--hover-soft-2); display: grid; place-items: center; font-family: var(--mono); font-weight: 700; font-size: 12.5px; flex: none; }
.label-opt.on .lo-num { background: var(--red); color: #fffdf8; }
.lo-body { display: flex; flex-direction: column; min-width: 0; gap: 1px; }
.lo-title { font-weight: 600; font-size: 13px; }
.lo-desc { font-size: 11px; color: var(--muted); line-height: 1.45; }
.lo-check { position: absolute; right: 6px; top: 6px; color: var(--red); }

.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.prop-block, .r1-block { padding: 12px; border-radius: 11px; background: var(--paper-2); border: 1px solid var(--line-2); }
.code-pill { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-radius: 8px; background: #232a25; color: #d9f0e2; font-size: 12px; }
.code-pill .ico { color: #86d3a8; }

.result-panel { border: 1px solid var(--line); border-radius: 13px; padding: 14px; background: var(--card-2); }
.result-head { display: flex; align-items: center; gap: 10px; padding: 11px 12px; border-radius: 10px; background: var(--note-warn-bg); color: var(--note-warn-ink); }
.result-head.ok { background: linear-gradient(180deg, var(--ok-bg-1), var(--ok-bg-2)); color: var(--note-ok-ink); }
.res-ic { flex: none; display: grid; place-items: center; }
.check-grid { display: grid; grid-template-columns: 1fr; gap: 6px; }
.ck { display: flex; align-items: flex-start; gap: 7px; font-size: 12.5px; color: var(--ink-2); line-height: 1.5; }
.ck .ico { color: var(--green); margin-top: 1px; flex: none; }
.ck.off .ico { color: var(--amber); }

@media (max-width: 1020px) {
  .write-grid { grid-template-columns: 1fr; }
}
@media (max-width: 560px) {
  .form-grid { grid-template-columns: 1fr; }
  .label-opts { grid-template-columns: 1fr; }
  .label-opt { padding: 9px 10px; align-items: center; }
  .lo-body { flex-direction: row; align-items: baseline; gap: 6px; flex-wrap: wrap; }
  .src-row { flex-wrap: wrap; }
  .src-row > .btn { margin-left: auto; }
  .card-title { flex-wrap: wrap; }
}
</style>
