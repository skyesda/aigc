<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import Icon from '../components/Icon.vue'
import {
  SOURCE_OPTIONS,
  WORK_TYPES,
  PORTRAIT_OPTIONS,
  THIRD_PARTY_OPTIONS,
  assessWork,
  buildLedgerCsv,
  buildSampleWorks,
  emptyWork,
  isAiWork,
  sourceLabel,
  type RiskLevel,
  type SourceType,
  type WorkRecord,
} from '../lib/copyright'
import { addWork, projectName, removeWork, replaceWorks, updateWork, works } from '../lib/store'
import { downloadText, nowStamp, pushToast } from '../lib/ui'
import type { TabKey } from '../lib/nav'

const emit = defineEmits<{ (e: 'navigate', tab: TabKey): void }>()

const SOURCE_HINTS: Record<SourceType, string> = {
  self: '原创或自拍素材：留存原始文件与创作记录；若画面含可识别人物，请在下方确认肖像授权。',
  ai: 'AI 生成作品：需添加显式标识并写入隐式标识；请注明生成工具或模型名称，便于溯源。',
  cc0: 'CC0 / 公有领域：可自由使用，仍建议记录来源链接或数据集名称以便核查。',
  'cc-by': 'CC BY：发布时须署名原作者、注明许可协议并附协议链接。',
  'cc-by-sa': 'CC BY-SA：须署名原作者，改编后的衍生作品需以相同协议发布。',
  'cc-by-nc': 'CC BY-NC：仅限非商业使用；门店宣传、商品售卖等商业场景不可使用。',
  'cc-by-nd': 'CC BY-ND：禁止改编、混剪或二次创作，仅可原样使用。',
  stock: '图库授权：确认授权范围覆盖当前用途（是否含商用、是否允许修改）。',
  licensed: '书面授权：留存授权书原件，核对授权范围、地域与有效期。',
  unknown: '来源不明：高风险，不建议直接发布或商用，请追溯原始来源。',
}

/* ------------------------------ 统计与筛选 ------------------------------ */

interface Assessed {
  w: WorkRecord
  a: ReturnType<typeof assessWork>
}

const assessed = computed<Assessed[]>(() => works.value.map((w) => ({ w, a: assessWork(w) })))

const counts = computed(() => {
  const c = { total: works.value.length, 高: 0, 中: 0, 低: 0, ai: 0 }
  for (const { w, a } of assessed.value) {
    c[a.risk]++
    if (a.isAi) c.ai++
  }
  return c
})

const riskFilter = ref<'all' | RiskLevel>('all')
const keyword = ref('')
const RISK_FILTERS: { value: 'all' | RiskLevel; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: '高', label: '高风险' },
  { value: '中', label: '中风险' },
  { value: '低', label: '低风险' },
]

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  return assessed.value.filter(({ w, a }) => {
    if (riskFilter.value !== 'all' && a.risk !== riskFilter.value) return false
    if (!k) return true
    return [w.id, w.title, w.author, w.tool, w.sourceNote, w.license]
      .join(' ')
      .toLowerCase()
      .includes(k)
  })
})

const riskBadge = (r: RiskLevel) => (r === '高' ? 'badge-bad' : r === '中' ? 'badge-warn' : 'badge-ok')
const riskDot = (r: RiskLevel) => (r === '高' ? 'dot-high' : r === '中' ? 'dot-mid' : 'dot-low')
const findingIcon = (level: string) =>
  level === 'ok' ? 'checkCircle' : level === 'high' ? 'warning' : level === 'warn' ? 'alert' : 'info'

/* ------------------------------ 确认对话框 ------------------------------ */

const confirmState = reactive({
  open: false,
  title: '',
  desc: '',
  okText: '确认',
  danger: false,
  action: null as null | (() => void),
})

function askConfirm(opts: { title: string; desc: string; okText?: string; danger?: boolean; action: () => void }) {
  confirmState.open = true
  confirmState.title = opts.title
  confirmState.desc = opts.desc
  confirmState.okText = opts.okText || '确认'
  confirmState.danger = !!opts.danger
  confirmState.action = opts.action
}
function closeConfirm() {
  confirmState.open = false
  confirmState.action = null
}
function runConfirm() {
  const fn = confirmState.action
  confirmState.open = false
  confirmState.action = null
  fn?.()
}

/* ------------------------------ 新增 / 编辑表单 ------------------------------ */

const modalOpen = ref(false)
const editingId = ref<string | null>(null)
const form = reactive<WorkRecord>(emptyWork('W-000'))
const errors = reactive<Record<string, string>>({})

const liveAssess = computed(() => assessWork(form))
const liveTopIssue = computed(() => {
  const bad = liveAssess.value.findings.find((f) => f.level === 'high') || liveAssess.value.findings.find((f) => f.level === 'warn')
  return bad?.text || ''
})
const isAiForm = computed(() => form.sourceType === 'ai')
const sourceHint = computed(() => SOURCE_HINTS[form.sourceType] || '')

function clearErrors() {
  for (const k of Object.keys(errors)) delete errors[k]
}

function openAdd() {
  clearErrors()
  editingId.value = null
  Object.assign(form, emptyWork('W-000'))
  modalOpen.value = true
}

function openEdit(w: WorkRecord) {
  clearErrors()
  editingId.value = w.id
  Object.assign(form, emptyWork(w.id), JSON.parse(JSON.stringify(w)) as WorkRecord)
  modalOpen.value = true
}

function closeModal() {
  modalOpen.value = false
}

function validateForm(): boolean {
  clearErrors()
  if (!form.title.trim()) errors.title = '请填写作品名称'
  if (form.sourceType === 'unknown') {
    // 允许保存，但提示高风险；不阻断登记
  }
  if (form.thirdParty === 'yes' && !form.thirdPartyNote.trim()) {
    errors.thirdPartyNote = '请简要说明包含的第三方内容，便于评估使用边界'
  }
  return Object.keys(errors).length === 0
}

function saveForm() {
  if (!validateForm()) return
  const payload: Partial<WorkRecord> = {
    title: form.title.trim(),
    workType: form.workType,
    author: form.author.trim(),
    createdAt: form.createdAt,
    tool: form.tool.trim(),
    sourceType: form.sourceType,
    sourceNote: form.sourceNote.trim(),
    license: form.license.trim(),
    portraitAuth: form.portraitAuth,
    thirdParty: form.thirdParty,
    thirdPartyNote: form.thirdParty === 'none' ? '' : form.thirdPartyNote.trim(),
    explicitLabel: form.explicitLabel,
    implicitLabel: form.implicitLabel,
    licenseId: form.licenseId.trim(),
    notes: form.notes.trim(),
  }
  if (editingId.value) {
    updateWork(editingId.value, payload)
    pushToast(`已更新「${payload.title}」的登记信息`, 'ok')
  } else {
    const w = addWork(payload)
    pushToast(`已登记「${w.title}」（${w.id}），本地已自动保存`, 'ok')
  }
  modalOpen.value = false
}

function askDelete(w: WorkRecord) {
  askConfirm({
    title: '删除这条登记记录？',
    desc: `将从台账中移除「${w.title || w.id}」（${w.id}），删除后无法恢复，已导出的文件不受影响。`,
    okText: '删除',
    danger: true,
    action: () => {
      removeWork(w.id)
      pushToast(`已删除 ${w.id}`, 'info')
    },
  })
}

function askClearAll() {
  askConfirm({
    title: '清空全部台账？',
    desc: `将删除全部 ${works.value.length} 条作品登记记录，操作不可恢复，建议先导出登记表 CSV 留档。`,
    okText: '清空台账',
    danger: true,
    action: () => {
      works.value = []
      pushToast('台账已清空', 'info')
    },
  })
}

/* ------------------------------ 示例与导出 ------------------------------ */

function loadSamples() {
  const apply = () => {
    replaceWorks(buildSampleWorks(), projectName.value)
    riskFilter.value = 'all'
    keyword.value = ''
    pushToast('已载入 4 条示例作品，可体验风险自查与登记表导出', 'ok')
  }
  if (works.value.length) {
    askConfirm({
      title: '载入示例数据？',
      desc: '将用 4 条示例作品覆盖当前台账内容，当前数据不会保留，建议先导出登记表 CSV 留档。',
      okText: '覆盖并载入',
      action: apply,
    })
  } else apply()
}

function exportCsv() {
  if (!works.value.length) {
    pushToast('暂无可导出的登记记录', 'warn')
    return
  }
  downloadText(buildLedgerCsv(works.value), `AIGC作品版权登记表_${nowStamp()}.csv`, 'text/csv;charset=utf-8')
  pushToast(`已导出登记表 CSV（${works.value.length} 条，可用 Excel / WPS 打开）`, 'ok')
}

/* ------------------------------ 交互细节 ------------------------------ */

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (confirmState.open) closeConfirm()
  else if (modalOpen.value) closeModal()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

const labelOptions = SOURCE_OPTIONS
const workTypeOptions = WORK_TYPES
</script>

<template>
  <div class="page ledger-page">
    <header class="page-head">
      <div>
        <div class="eyebrow">03 · 版权登记</div>
        <h1 class="page-title">每一份素材，都有来路。</h1>
        <p class="page-desc">
          逐件登记作品的生成工具、素材来源、授权许可与标识情况，本地规则引擎即时评估风险并给出整改建议，素材来源登记表可一键导出 CSV。
        </p>
      </div>
      <div class="head-actions">
        <button class="btn btn-soft" @click="loadSamples">
          <Icon name="layers" :size="16" />
          <span>载入示例</span>
        </button>
        <button class="btn btn-primary" @click="openAdd">
          <Icon name="plus" :size="16" />
          <span>新增作品</span>
        </button>
      </div>
    </header>

    <!-- 台账概览 -->
    <div class="ledger-top">
      <section class="card project-card">
        <div class="project-head">
          <div class="field grow">
            <label class="label" for="project-name">
              <Icon name="ledger" :size="14" />
              <span>台账 / 项目名称</span>
              <span class="opt">自动保存到本机</span>
            </label>
            <input id="project-name" v-model="projectName" class="input project-input" maxlength="40" placeholder="例如：品牌视觉素材 · AIGC 自查" />
          </div>
        </div>
        <div class="metric-row">
          <div class="metric">
            <span class="m-num">{{ counts.total }}</span>
            <span class="m-lab">登记作品</span>
          </div>
          <div class="metric m-high">
            <span class="m-num">{{ counts['高'] }}</span>
            <span class="m-lab">高风险</span>
          </div>
          <div class="metric m-mid">
            <span class="m-num">{{ counts['中'] }}</span>
            <span class="m-lab">中风险</span>
          </div>
          <div class="metric m-low">
            <span class="m-num">{{ counts['低'] }}</span>
            <span class="m-lab">低风险</span>
          </div>
          <div class="metric m-ai">
            <span class="m-num">{{ counts.ai }}</span>
            <span class="m-lab">AI 生成</span>
          </div>
        </div>
        <div class="project-foot">
          <span class="tiny muted">风险等级由本地规则引擎根据标识、素材来源、肖像授权与第三方内容综合判定，仅作自查参考。</span>
          <button class="btn btn-ghost btn-xs" @click="emit('navigate', 'guide')">
            <span>查看自查规则</span>
            <Icon name="right" :size="13" />
          </button>
        </div>
      </section>
    </div>

    <!-- 工具栏 -->
    <div class="ledger-toolbar">
      <div class="filter-group">
        <button
          v-for="f in RISK_FILTERS"
          :key="f.value"
          class="fchip"
          :class="{ on: riskFilter === f.value }"
          @click="riskFilter = f.value"
        >
          <span>{{ f.label }}</span>
          <span class="fcount">{{ f.value === 'all' ? counts.total : counts[f.value] }}</span>
        </button>
      </div>
      <div class="search-wrap">
        <input v-model="keyword" class="input input-sm search-input" type="search" placeholder="搜索作品名称 / 编号 / 作者 / 工具" />
      </div>
      <div class="export-group">
        <button class="btn btn-primary btn-sm" @click="exportCsv">
          <Icon name="download" :size="15" />
          <span>导出素材来源登记表 CSV</span>
        </button>
      </div>
    </div>

    <!-- 空状态 -->
    <section v-if="!works.length" class="card empty-card">
      <div class="empty-state">
        <Icon name="ledger" :size="34" />
        <div class="t">台账还是空的</div>
        <p class="small muted empty-desc">
          从第一件作品开始登记：写清它由什么工具生成、素材来自哪里、是否已加显式与隐式标识。<br />
          也可以先载入 4 条示例数据，快速体验风险自查与导出。
        </p>
        <div class="empty-actions">
          <button class="btn btn-primary" @click="openAdd">
            <Icon name="plus" :size="16" />
            <span>新增第一件作品</span>
          </button>
          <button class="btn btn-soft" @click="loadSamples">
            <Icon name="layers" :size="16" />
            <span>载入示例数据</span>
          </button>
        </div>
      </div>
    </section>

    <!-- 作品列表 -->
    <template v-else>
      <div v-if="!filtered.length" class="card empty-card">
        <div class="empty-state">
          <Icon name="filter" :size="30" />
          <div class="t">没有符合条件的作品</div>
          <p class="small muted">试试切换风险筛选或清空搜索关键词。</p>
          <button class="btn btn-soft btn-sm" @click="riskFilter = 'all'; keyword = ''">重置筛选</button>
        </div>
      </div>

      <div class="ledger-list">
        <article v-for="{ w, a } in filtered" :key="w.id" class="card work-card" :class="riskDot(a.risk)">
          <div class="wc-bar" aria-hidden="true"></div>
          <div class="wc-main">
            <div class="wc-hd">
              <div class="wc-title-wrap">
                <span class="wc-id mono">{{ w.id }}</span>
                <h3 class="wc-title serif">{{ w.title || '（未命名作品）' }}</h3>
              </div>
              <div class="wc-hd-right">
                <span class="badge badge-lg" :class="riskBadge(a.risk)">
                  <span class="dot-sm" :class="riskDot(a.risk)"></span>
                  风险：{{ a.risk }}
                </span>
                <button class="icon-btn" title="编辑登记信息" aria-label="编辑登记信息" @click="openEdit(w)">
                  <Icon name="edit" :size="16" />
                </button>
                <button class="icon-btn danger" title="删除记录" aria-label="删除记录" @click="askDelete(w)">
                  <Icon name="trash" :size="16" />
                </button>
              </div>
            </div>

            <div class="wc-meta">
              <span class="meta-cell"><b>类型</b>{{ w.workType || '—' }}</span>
              <span class="meta-cell"><b>作者</b>{{ w.author || '未填写' }}</span>
              <span class="meta-cell"><b>日期</b><span class="mono">{{ w.createdAt || '—' }}</span></span>
              <span class="meta-cell"><b>来源</b><span class="badge badge-outline src-badge" :class="{ ai: a.isAi }">{{ sourceLabel(w.sourceType) }}</span></span>
              <span class="meta-cell"><b>工具/模型</b>{{ w.tool || '—' }}</span>
            </div>

            <div class="wc-labels">
              <span class="badge" :class="w.explicitLabel ? 'badge-ok' : (a.isAi ? 'badge-bad' : 'badge-outline')">
                <Icon :name="w.explicitLabel ? 'check' : 'x'" :size="12" />
                显式标识{{ w.explicitLabel ? '已添加' : '未添加' }}
              </span>
              <span class="badge" :class="w.implicitLabel ? 'badge-ok' : (a.isAi ? 'badge-bad' : 'badge-outline')">
                <Icon :name="w.implicitLabel ? 'check' : 'x'" :size="12" />
                隐式标识{{ w.implicitLabel ? '已写入' : '未写入' }}
              </span>
              <span v-if="w.licenseId" class="badge badge-indigo mono">
                <Icon name="stamp" :size="12" />
                编号 {{ w.licenseId }}
              </span>
              <span v-if="w.portraitAuth === 'no'" class="badge badge-bad"><Icon name="warning" :size="12" />肖像未授权</span>
              <span v-else-if="w.portraitAuth === 'unknown'" class="badge badge-warn"><Icon name="alert" :size="12" />肖像待核实</span>
              <span v-if="w.thirdParty === 'yes'" class="badge badge-warn"><Icon name="alert" :size="12" />含第三方内容</span>
              <span v-else-if="w.thirdParty === 'unknown'" class="badge badge-warn"><Icon name="alert" :size="12" />第三方待核实</span>
              <span v-if="isAiWork(w) && !w.explicitLabel && !w.implicitLabel" class="badge badge-red">双标识缺失</span>
            </div>

            <div class="wc-body">
              <div class="wc-col">
                <div class="col-label"><Icon name="scale" :size="13" /><span>本地规则核查</span></div>
                <ul class="findings">
                  <li v-for="(f, i) in a.findings" :key="i" :class="'f-' + f.level">
                    <Icon :name="findingIcon(f.level)" :size="14" />
                    <span>{{ f.text }}</span>
                  </li>
                </ul>
              </div>
              <div v-if="a.suggestions.length || w.sourceNote || w.notes" class="wc-col wc-col-side">
                <div v-if="a.suggestions.length" class="side-block">
                  <div class="col-label"><Icon name="stamp" :size="13" /><span>整改建议</span></div>
                  <ol class="suggestions">
                    <li v-for="(s, i) in a.suggestions" :key="i">{{ s }}</li>
                  </ol>
                </div>
                <div v-if="w.sourceNote || w.notes" class="side-notes">
                  <p v-if="w.sourceNote" class="mini-note"><b>来源说明</b>{{ w.sourceNote }}</p>
                  <p v-if="w.notes" class="mini-note"><b>备注</b>{{ w.notes }}</p>
                </div>
              </div>
            </div>
          </div>
        </article>
      </div>

      <div class="ledger-foot">
        <span class="tiny muted">
          共 {{ works.length }} 条登记 · 数据仅保存在本机浏览器（localStorage），不会上传；导出 CSV 后可归档到作业提交目录。
        </span>
        <button class="btn btn-ghost btn-xs danger-text" @click="askClearAll">
          <Icon name="trash" :size="13" />
          <span>清空台账</span>
        </button>
      </div>
    </template>

    <div class="note-box redline-note">
      <Icon name="shield" :size="15" />
      <span>红线声明：本工具用于登记、自查与<strong>写入</strong>标识，不提供任何去除标识、去除元数据或去除水印的功能。</span>
    </div>

    <!-- 新增 / 编辑作品弹窗 -->
    <Teleport to="body">
      <div v-if="modalOpen" class="backdrop" @click.self="closeModal">
      <div class="modal work-modal" role="dialog" aria-modal="true" :aria-label="editingId ? '编辑作品登记' : '新增作品登记'">
        <div class="modal-hd">
          <div class="row">
            <h2 class="modal-title">{{ editingId ? '编辑作品登记' : '新增作品登记' }}</h2>
            <span v-if="editingId" class="badge badge-outline mono">{{ editingId }}</span>
          </div>
          <button class="icon-btn" aria-label="关闭" @click="closeModal"><Icon name="x" :size="18" /></button>
        </div>

        <div class="modal-bd work-form">
          <section class="form-sec">
            <div class="sec-hd"><span class="section-tag">01</span><span class="sec-title">基本信息</span></div>
            <div class="fgrid">
              <div class="field span2">
                <label class="label" for="f-title">作品名称 <span class="req">必填</span></label>
                <input id="f-title" v-model="form.title" class="input" :class="{ invalid: errors.title }" maxlength="60" placeholder="例如：黎黄陂路老街插画 · 主视觉" />
                <span v-if="errors.title" class="err">{{ errors.title }}</span>
              </div>
              <div class="field">
                <label class="label" for="f-type">作品类型</label>
                <select id="f-type" v-model="form.workType" class="select">
                  <option v-for="t in workTypeOptions" :key="t" :value="t">{{ t }}</option>
                </select>
              </div>
              <div class="field">
                <label class="label" for="f-author">作者 / 权利人</label>
                <input id="f-author" v-model="form.author" class="input" maxlength="30" placeholder="姓名或团队名称" />
              </div>
              <div class="field">
                <label class="label" for="f-date">创作 / 登记日期</label>
                <input id="f-date" v-model="form.createdAt" class="input" type="date" />
              </div>
              <div class="field">
                <label class="label" for="f-tool">
                  制作工具 / 模型
                  <span v-if="isAiForm" class="req">AI 作品建议填写</span>
                </label>
                <input id="f-tool" v-model="form.tool" class="input" maxlength="60" placeholder="如：图像生成模型 / 手绘 + 数码绘制" />
              </div>
            </div>
          </section>

          <section class="form-sec">
            <div class="sec-hd"><span class="section-tag">02</span><span class="sec-title">素材来源与授权</span></div>
            <div class="fgrid">
              <div class="field">
                <label class="label" for="f-source">素材来源类型</label>
                <select id="f-source" v-model="form.sourceType" class="select">
                  <option v-for="o in labelOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                </select>
              </div>
              <div class="field">
                <label class="label" for="f-license">授权 / 许可协议</label>
                <input id="f-license" v-model="form.license" class="input" maxlength="60" placeholder="如：CC BY 4.0 / 图库授权编号 / 自有" />
              </div>
              <div class="note-box span2" :class="form.sourceType === 'unknown' ? 'bad' : 'indigo'">
                <Icon :name="form.sourceType === 'unknown' ? 'alert' : 'info'" :size="14" />
                <span>{{ sourceHint }}</span>
              </div>
              <div class="field span2">
                <label class="label" for="f-srcnote">素材来源说明 <span class="opt">链接、作者、平台或生成提示词要点</span></label>
                <textarea id="f-srcnote" v-model="form.sourceNote" class="textarea" rows="2" maxlength="300" placeholder="记录来源链接、原作者署名、授权凭证编号或提示词要点，便于日后核查"></textarea>
              </div>
              <div class="field">
                <label class="label" for="f-portrait">肖像授权</label>
                <select id="f-portrait" v-model="form.portraitAuth" class="select">
                  <option v-for="o in PORTRAIT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
                </select>
              </div>
              <div class="field">
                <label class="label" for="f-third">第三方作品 / 商标</label>
                <select id="f-third" v-model="form.thirdParty" class="select">
                  <option v-for="o in THIRD_PARTY_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
                </select>
              </div>
              <div v-if="form.thirdParty !== 'none'" class="field span2">
                <label class="label" for="f-thirdnote">第三方内容说明</label>
                <textarea
                  id="f-thirdnote"
                  v-model="form.thirdPartyNote"
                  class="textarea"
                  :class="{ invalid: errors.thirdPartyNote }"
                  rows="2"
                  maxlength="200"
                  placeholder="说明画面中包含的他人作品、商标、建筑或卡通形象，以及拟采取的授权/规避措施"
                ></textarea>
                <span v-if="errors.thirdPartyNote" class="err">{{ errors.thirdPartyNote }}</span>
              </div>
            </div>
          </section>

          <section class="form-sec">
            <div class="sec-hd"><span class="section-tag">03</span><span class="sec-title">AIGC 标识情况</span></div>
            <div class="label-switches">
              <label class="switch-card">
                <input v-model="form.explicitLabel" type="checkbox" />
                <span class="track"></span>
                <span class="switch-text">
                  <b>已添加显式标识</b>
                  <small>画面边角可见“人工智能生成合成 / AI 生成”等文字，字高不低于最短边 5%</small>
                </span>
              </label>
              <label class="switch-card">
                <input v-model="form.implicitLabel" type="checkbox" />
                <span class="track"></span>
                <span class="switch-text">
                  <b>已写入隐式标识</b>
                  <small>文件元数据（如 XMP）中已写入 AIGC 隐式标识及 ProduceID</small>
                </span>
              </label>
            </div>
            <div class="fgrid">
              <div class="field span2">
                <label class="label" for="f-lid">隐式标识编号 <span class="opt">ProduceID，可留空</span></label>
                <input id="f-lid" v-model="form.licenseId" class="input mono" maxlength="80" placeholder="使用「标识写入」写入后，此处可填 SAIG-… 编号" />
              </div>
              <div class="field span2">
                <label class="label" for="f-notes">备注</label>
                <textarea id="f-notes" v-model="form.notes" class="textarea" rows="2" maxlength="200" placeholder="其他需要说明的发布计划、整改安排或存档位置"></textarea>
              </div>
            </div>
            <div class="live-risk" :class="'lr-' + liveAssess.risk">
              <span class="badge" :class="riskBadge(liveAssess.risk)">当前评估：{{ liveAssess.risk }}风险</span>
              <span class="tiny">{{ liveTopIssue || '未发现明显风险项，继续保持规范登记。' }}</span>
            </div>
          </section>
        </div>

        <div class="modal-ft">
          <button class="btn btn-ghost" @click="closeModal">取消</button>
          <button class="btn btn-primary" @click="saveForm">
            <Icon name="check" :size="16" />
            <span>{{ editingId ? '保存修改' : '保存登记' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>

    <!-- 确认对话框 -->
    <Teleport to="body">
      <div v-if="confirmState.open" class="backdrop confirm-backdrop" @click.self="closeConfirm">
      <div class="confirm-box" role="alertdialog" aria-modal="true">
        <span class="confirm-ico" :class="{ danger: confirmState.danger }">
          <Icon :name="confirmState.danger ? 'warning' : 'info'" :size="22" />
        </span>
        <h3 class="confirm-title serif">{{ confirmState.title }}</h3>
        <p class="confirm-desc">{{ confirmState.desc }}</p>
        <div class="confirm-actions">
          <button class="btn btn-ghost" @click="closeConfirm">取消</button>
          <button class="btn" :class="confirmState.danger ? 'btn-danger-solid' : 'btn-primary'" @click="runConfirm">
            {{ confirmState.okText }}
          </button>
        </div>
      </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ledger-top { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; margin-bottom: 16px; }

/* 台账概览 */
.project-card { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
.project-input { font-family: var(--serif); font-size: 17px; font-weight: 700; height: 42px; background: var(--card-2); letter-spacing: 0.01em; }
.metric-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); border: 1px solid var(--line-2); border-radius: 12px; background: var(--card-2); overflow: hidden; }
.metric { padding: 11px 6px 10px; display: flex; flex-direction: column; align-items: center; gap: 2px; border-left: 1px solid var(--line-2); }
.metric:first-child { border-left: 0; }
.m-num { font-family: var(--serif); font-size: 24px; font-weight: 700; line-height: 1.15; font-variant-numeric: tabular-nums; }
.m-lab { font-size: 11px; color: var(--muted); letter-spacing: 0.06em; white-space: nowrap; }
.m-high .m-num { color: var(--red); }
.m-mid .m-num { color: var(--amber); }
.m-low .m-num { color: var(--green); }
.m-ai .m-num { color: var(--indigo); }
.project-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.project-foot .tiny { flex: 1; line-height: 1.55; }

.dot-sm { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none; }
.badge .dot-sm.dot-high { background: var(--red); }
.badge .dot-sm.dot-mid { background: var(--amber); }
.badge .dot-sm.dot-low { background: var(--green); }

/* 工具栏 */
.ledger-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.filter-group { display: inline-flex; background: var(--hover-soft); padding: 3px; border-radius: 10px; gap: 2px; }
.fchip { height: 30px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; font-size: 12.5px; color: var(--ink-2); display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; transition: background 0.15s, color 0.15s, box-shadow 0.15s; cursor: pointer; }
.fchip:hover { color: var(--ink); }
.fchip.on { background: var(--seg-on-bg); color: var(--ink); font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18); }
.fcount { font-family: var(--mono); font-size: 11px; color: var(--muted); background: var(--code-bg); border-radius: 999px; padding: 1px 5px; min-width: 18px; text-align: center; line-height: 1.5; }
.fchip.on .fcount { background: var(--red-soft); color: var(--red-ink); }
.search-wrap { flex: 1 1 180px; min-width: 140px; max-width: 270px; }
.search-input { background: var(--card); }
.export-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-left: auto; }

/* 空状态 */
.empty-card { margin-bottom: 14px; }
.empty-desc { line-height: 1.75; max-width: 480px; }
.empty-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; margin-top: 8px; }

/* 作品卡片 */
.ledger-list { display: flex; flex-direction: column; gap: 12px; }
.work-card { position: relative; display: flex; overflow: hidden; transition: box-shadow 0.18s ease, border-color 0.18s ease; }
.work-card:hover { box-shadow: var(--shadow); }
.wc-bar { flex: none; width: 4px; background: var(--green); }
.work-card.dot-high { border-color: var(--bad-line); }
.work-card.dot-high .wc-bar { background: var(--red); }
.work-card.dot-mid .wc-bar { background: var(--amber); }
.work-card.dot-low .wc-bar { background: var(--green); }
.wc-main { flex: 1; min-width: 0; padding: 15px 18px 16px; display: flex; flex-direction: column; gap: 10px; }
.wc-hd { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.wc-title-wrap { display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap; min-width: 0; }
.wc-id { font-size: 11.5px; color: var(--muted); letter-spacing: 0.05em; background: var(--card-2); border: 1px solid var(--line-2); padding: 2px 6px; border-radius: 5px; white-space: nowrap; }
.wc-title { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.35; letter-spacing: 0.01em; word-break: break-word; }
.wc-hd-right { display: flex; align-items: center; gap: 3px; flex: none; }
.icon-btn.danger:hover { color: var(--red); background: var(--red-soft); }
.wc-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12.5px; color: var(--ink-2); }
.meta-cell { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.meta-cell b { font-weight: 500; color: var(--faint); font-size: 11.5px; letter-spacing: 0.04em; }
.src-badge { height: 21px; font-size: 11.5px; padding: 0 7px; }
.src-badge.ai { background: var(--indigo-soft); color: var(--indigo); border-color: transparent; }
.wc-labels { display: flex; flex-wrap: wrap; gap: 6px; }
.wc-body { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 14px 24px; border-top: 1px dashed var(--line-2); padding-top: 11px; margin-top: 2px; }
.wc-col { min-width: 0; }
.col-label { display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.1em; color: var(--muted); margin-bottom: 6px; }
.findings { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.findings li { display: flex; align-items: flex-start; gap: 7px; font-size: 13px; line-height: 1.55; color: var(--ink-2); }
.findings li .ico { margin-top: 2px; flex: none; color: var(--faint); }
.findings li.f-ok .ico { color: var(--green); }
.findings li.f-warn .ico { color: var(--amber); }
.findings li.f-info .ico { color: var(--indigo); }
.findings li.f-high .ico { color: var(--red); }
.findings li.f-high { color: var(--red-ink); font-weight: 500; }
.suggestions { margin: 0; padding-left: 17px; font-size: 12.5px; line-height: 1.65; color: var(--ink-2); display: flex; flex-direction: column; gap: 3px; }
.suggestions li::marker { color: var(--red); font-family: var(--mono); font-size: 11px; }
.side-notes { margin-top: 9px; display: flex; flex-direction: column; gap: 4px; }
.mini-note { margin: 0; font-size: 12px; color: var(--muted); line-height: 1.55; word-break: break-word; }
.mini-note b { color: var(--faint); font-weight: 500; margin-right: 6px; font-size: 11.5px; }

.ledger-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin: 14px 0 4px; }
.ledger-foot .tiny { flex: 1; min-width: 200px; line-height: 1.55; }
.danger-text { color: var(--red-ink); }
.danger-text:hover { background: var(--red-soft); }
.redline-note { margin-top: 12px; }

/* 表单弹窗 */
.work-modal { max-width: 760px; }
.work-form { display: flex; flex-direction: column; gap: 20px; }
.form-sec { display: flex; flex-direction: column; gap: 11px; }
.sec-hd { display: flex; align-items: center; gap: 8px; }
.sec-title { font-family: var(--serif); font-size: 15px; font-weight: 700; letter-spacing: 0.02em; }
.fgrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px 14px; }
.span2 { grid-column: span 2; }
.req { font-size: 10.5px; font-weight: 600; color: var(--red-ink); background: var(--red-soft); padding: 1px 5px; border-radius: 4px; letter-spacing: 0.02em; }

.label-switches { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.switch-card { position: relative; display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 11px; background: var(--input-bg); cursor: pointer; transition: border-color 0.15s, background 0.15s; }
.switch-card:has(input:checked) { border-color: var(--ok-soft-line); background: var(--ok-soft-card); }
.switch-card input { position: absolute; opacity: 0; pointer-events: none; }
.switch-card .track { flex: none; width: 36px; height: 20px; margin-top: 1px; border-radius: 999px; background: var(--switch-track); position: relative; transition: background 0.18s; }
.switch-card .track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--track-knob); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.18s; }
.switch-card input:checked + .track { background: var(--green); }
.switch-card input:checked + .track::after { transform: translateX(16px); }
.switch-card input:focus-visible + .track { outline: 2px solid var(--red); outline-offset: 2px; }
.switch-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.switch-text b { font-size: 13px; font-weight: 600; color: var(--ink); }
.switch-text small { font-size: 11.5px; color: var(--muted); line-height: 1.5; }

.live-risk { display: flex; align-items: center; gap: 9px; padding: 9px 11px; border-radius: 10px; background: var(--card-2); border: 1px dashed var(--line); flex-wrap: wrap; }
.live-risk .tiny { flex: 1; min-width: 190px; color: var(--muted); line-height: 1.5; }
.live-risk.lr-高 { background: var(--note-bad-bg); border-color: var(--note-bad-line); }
.live-risk.lr-中 { background: var(--note-warn-bg); border-color: var(--note-warn-line); }

/* 确认对话框 */
.backdrop.confirm-backdrop { z-index: 80; }
.confirm-box { width: 100%; max-width: 400px; background: var(--card); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow-lg); padding: 22px 22px 18px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; animation: slideUp 0.18s ease; }
.confirm-ico { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--indigo-soft); color: var(--indigo); margin-bottom: 2px; }
.confirm-ico.danger { background: var(--red-soft); color: var(--red); }
.confirm-title { margin: 0; font-size: 18px; font-weight: 700; }
.confirm-desc { margin: 0; font-size: 13px; color: var(--muted); line-height: 1.65; }
.confirm-actions { display: flex; gap: 10px; width: 100%; margin-top: 10px; }
.confirm-actions .btn { flex: 1; }

@media (max-width: 1020px) {
  .ledger-top { grid-template-columns: 1fr; }
  .wc-body { grid-template-columns: 1fr; }
  .export-group { margin-left: 0; }
}

@media (max-width: 920px) {
  .project-card { padding: 15px; }
  .project-input { font-size: 16px; }
  .project-foot { align-items: flex-start; flex-direction: column; gap: 6px; }
  .m-num { font-size: 20px; }
  .m-lab { font-size: 10px; letter-spacing: 0; }
  .metric { padding: 9px 3px 8px; }
  .ledger-toolbar { gap: 8px; }
  .filter-group { width: 100%; overflow-x: auto; }
  .fchip { flex: 1; justify-content: center; height: 32px; }
  .search-wrap { flex: 1 1 100%; max-width: none; }
  .export-group { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; gap: 8px; }
  .export-group .btn { width: 100%; }
  .wc-main { padding: 13px 12px 14px; gap: 9px; }
  .wc-hd { gap: 8px; }
  .wc-title { font-size: 16.5px; }
  .wc-meta { gap: 5px 12px; font-size: 12px; }
  .wc-body { padding-top: 10px; gap: 12px; }
  .work-card .icon-btn { width: 34px; height: 34px; }
  .fgrid { grid-template-columns: 1fr; gap: 10px; }
  .span2 { grid-column: auto; }
  .label-switches { grid-template-columns: 1fr; }
  .modal-ft { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .modal-ft .btn-primary { grid-column: span 2; }
  .backdrop.confirm-backdrop { align-items: center; padding: 22px; }
  .confirm-box { max-width: 340px; border-radius: 18px; }
}
</style>

